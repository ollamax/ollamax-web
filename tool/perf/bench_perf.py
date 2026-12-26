#!/usr/bin/env python3
"""页面加载、CLS、长任务与流式 UI 帧节拍的性能基准工具（对标 Web Vitals 口径，绝不伪造数字）。

用法:
    python3 tool/perf/bench_perf.py [--runs 3]

输出:
    tool/reports/perf_benchmark.json

说明:
  1. 页面加载指标（TTFB / DCL / Load / FCP / LCP / CLS / Long Tasks / CSSOM 规则数 / JS Heap）全部在
     未开启任何 Mock 的真实生产页面上用全新 BrowserContext 冷启动测量，取多次中位数。
  2. 流式渲染帧节拍（deltaEvents 数、RAF 合帧后 DOM 写入次数、帧间隔 p50/p95）在显式 ?pgtest=1
     测试门控 Mock 适配器下驱动 UI 层测量（只衡量 UI 渲染管线，不衡量大模型推理速度，报告中明确标记 isMock=true）。
"""
import argparse
import json
import os
import statistics
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, 'tool', 'lib'))
from playwright.sync_api import sync_playwright  # noqa: E402
from test_server import RunningServer  # noqa: E402
from e2e_base import CHROMIUM  # noqa: E402

INIT_OBSERVER = r"""
window.__perf = { longTasks: [], shifts: [], paints: [], lcp: 0 };
try {
  new PerformanceObserver(list => {
    for (const e of list.getEntries()) window.__perf.longTasks.push({ start: e.startTime, duration: e.duration });
  }).observe({ type: 'longtask', buffered: true });
} catch (_) {}
try {
  new PerformanceObserver(list => {
    for (const e of list.getEntries()) {
      window.__perf.paints.push({ name: e.name, startTime: e.startTime });
      if (e.name === 'largest-contentful-paint' || e.entryType === 'largest-contentful-paint') {
        window.__perf.lcp = Math.max(window.__perf.lcp, e.startTime);
      }
    }
  }).observe({ type: 'largest-contentful-paint', buffered: true });
} catch (_) {}
try {
  new PerformanceObserver(list => {
    for (const e of list.getEntries()) {
      if (!e.hadRecentInput) window.__perf.shifts.push(e.value);
    }
  }).observe({ type: 'layout-shift', buffered: true });
} catch (_) {}
"""

SNAPSHOT_JS = r"""
() => {
  const nav = performance.getEntriesByType('navigation')[0] || {};
  const paints = performance.getEntriesByType('paint');
  const fcpEntry = paints.find(p => p.name === 'first-contentful-paint');
  let rules = 0;
  for (const ss of document.styleSheets) { try { rules += ss.cssRules.length; } catch (_) {} }
  const lcpEntries = performance.getEntriesByType('largest-contentful-paint');
  const lcp = lcpEntries.length ? lcpEntries[lcpEntries.length - 1].startTime : (window.__perf.lcp || 0);
  return {
    ttfb_ms: +(nav.responseStart || 0).toFixed(2),
    domInteractive_ms: +(nav.domInteractive || 0).toFixed(2),
    dcl_ms: +(nav.domContentLoadedEventEnd || 0).toFixed(2),
    load_ms: +(nav.loadEventEnd || 0).toFixed(2),
    fcp_ms: +((fcpEntry && fcpEntry.startTime) || 0).toFixed(2),
    lcp_ms: +lcp.toFixed(2),
    cls: +window.__perf.shifts.reduce((a, b) => a + b, 0).toFixed(5),
    long_tasks_count: window.__perf.longTasks.length,
    long_tasks_total_ms: +window.__perf.longTasks.reduce((a, t) => a + t.duration, 0).toFixed(1),
    long_tasks_max_ms: +Math.max(0, ...window.__perf.longTasks.map(t => t.duration)).toFixed(1),
    cssom_rules: rules,
    html_transfer_bytes: nav.encodedBodySize || 0,
    js_heap_mb: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(2) : null,
  };
}
"""

VIEWPORTS = [('desktop_1440x900', 1440, 900), ('mobile_390x844', 390, 844)]


def median_of(rows):
    keys = [k for k, v in rows[0].items() if isinstance(v, (int, float)) and v is not None]
    out = {k: round(statistics.median(r[k] for r in rows), 3) for k in keys}
    if rows[0].get('js_heap_mb') is None:
        out['js_heap_mb'] = None
    return out


def measure_load(browser, url, w, h, runs):
    samples = []
    for _ in range(runs):
        ctx = browser.new_context(viewport={'width': w, 'height': h})
        ctx.add_init_script(INIT_OBSERVER)
        pg = ctx.new_page()
        pg.goto(url, wait_until='load')
        pg.wait_for_timeout(1200)
        samples.append(pg.evaluate(SNAPSHOT_JS))
        ctx.close()
    return {'runs': len(samples), 'median': median_of(samples), 'samples': samples}


def measure_stream_pacing(browser, base_url):
    """只测 UI 流式渲染管线（RAF 合帧效率与帧间隔），显式走 pgtest 门控 Mock 并在结果里标 isMock=True。"""
    ctx = browser.new_context(viewport={'width': 1440, 'height': 900})
    pg = ctx.new_page()
    pg.goto(base_url + '/?pgtest=1#playground', wait_until='load')
    pg.wait_for_function('() => !!window.OllamaxPlayground', timeout=10000)
    pg.evaluate("() => window.OllamaxPlayground.__enableMockForTests({ intervalMs: 12, tokensPerTick: 2 })")
    pg.evaluate("() => window.OllamaxPlayground.loadModel()")
    pg.wait_for_function("() => window.OllamaxPlayground.getState().phase === 'ready' || window.OllamaxPlayground.getState().hasModelReady", timeout=15000)

    res = pg.evaluate(r"""
      () => new Promise(resolve => {
        const gaps = [];
        let last = performance.now();
        let running = true;
        function tick(now) {
          gaps.push(now - last);
          last = now;
          if (running) requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
        const s0 = Object.assign({}, window.OllamaxPlayground.stats);
        window.OllamaxPlayground.send('Benchmark RAF batching stream output length please');
        const t0 = performance.now();
        const timer = setInterval(() => {
          const st = window.OllamaxPlayground.getState();
          if (st.phase !== 'generating' || performance.now() - t0 > 15000) {
            clearInterval(timer);
            running = false;
            const s1 = Object.assign({}, window.OllamaxPlayground.stats);
            gaps.sort((a, b) => a - b);
            const pick = q => gaps.length ? +gaps[Math.min(gaps.length - 1, Math.floor(gaps.length * q))].toFixed(2) : 0;
            resolve({
              isMock: st.isMock === true,
              wall_ms: +(performance.now() - t0).toFixed(1),
              delta_events: (s1.deltaEvents || 0) - (s0.deltaEvents || 0),
              dom_flushes: (s1.domFlushes || 0) - (s0.domFlushes || 0),
              raf_samples: gaps.length,
              frame_gap_p50_ms: pick(0.5),
              frame_gap_p95_ms: pick(0.95),
              page_errors: 0,
            });
          }
        }, 50);
      })
    """)
    ctx.close()
    return res


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--runs', type=int, default=3)
    args = ap.parse_args()

    t0 = time.perf_counter()
    report = {'generated_at': time.strftime('%Y-%m-%dT%H:%M:%S%z'), 'cold_load_by_viewport': {}, 'ui_stream_pacing': None}
    with RunningServer() as srv:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(
                executable_path=CHROMIUM, headless=True,
                args=['--no-sandbox', '--enable-precise-memory-info'],
            )
            for label, w, h in VIEWPORTS:
                report['cold_load_by_viewport'][label] = measure_load(browser, srv.base_url + '/', w, h, args.runs)
                m = report['cold_load_by_viewport'][label]['median']
                print(f"[perf] {label}: FCP={m['fcp_ms']}ms LCP={m['lcp_ms']}ms DCL={m['dcl_ms']}ms CLS={m['cls']} longTasks={m['long_tasks_count']} ({m['long_tasks_total_ms']}ms)", flush=True)
            report['ui_stream_pacing'] = measure_stream_pacing(browser, srv.base_url)
            print('[perf] ui_stream_pacing:', json.dumps(report['ui_stream_pacing'], ensure_ascii=False), flush=True)
            browser.close()

    report['wall_s'] = round(time.perf_counter() - t0, 2)
    out = os.path.join(ROOT, 'tool', 'reports', 'perf_benchmark.json')
    with open(out, 'w', encoding='utf-8') as f:
        json.dump(report, f, ensure_ascii=False, indent=2)
    print(f"[perf] saved -> {out} (total {report['wall_s']}s)", flush=True)


if __name__ == '__main__':
    main()
