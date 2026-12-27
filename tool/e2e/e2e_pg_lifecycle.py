import re
"""E2E lane: Playground mock lifecycle, progress/skeleton, cancel, think stream/fold, stop, RAF burst coalescing, GPU-loss recovery."""
import sys
import os
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'lib'))
from playwright.sync_api import sync_playwright
from test_server import RunningServer
from e2e_base import LaneResult, CHROMIUM

R = LaneResult('e2e_pg_lifecycle')
MOCK_REPLY = '最终答案：万物皆插件，推理完全在本机浏览器内完成，对话不上传任何云端。'
MOCK_REASON = '正在拆解问题并评估本地缓存命中率。'


def wait_js(pg, js, timeout_ms=8000):
    pg.wait_for_function(js, timeout=timeout_ms)


def state(pg):
    return pg.evaluate('() => window.OllamaxPlayground.getState()')


with RunningServer() as srv, sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=CHROMIUM, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1280, 'height': 900}, locale='zh-CN')
    pg = R.attach(ctx.new_page())
    pg.set_default_timeout(6000)
    pg.set_default_navigation_timeout(30000)
    pg.goto(srv.base_url + '/playground.html?pgtest=1', wait_until='domcontentloaded')
    wait_js(pg, '() => !!window.OllamaxPlayground', 10000)

    # 0. Globals & build fingerprint invariants
    R.check('global ESM namespaces exposed on window', pg.evaluate(
        "() => ['OllamaxPG','OllamaxThemeI18nLogic','OllamaxGuardLogic','OllamaxPlayground'].every(k => typeof window[k] === 'object' && window[k] !== null)"
    ))
    bid = pg.get_attribute('html', 'data-build-id')
    R.check('multi-page bundle decoupling: commits & settings-page controllers NOT loaded on playground page', pg.evaluate("() => typeof window.OllamaxCommitLogic === 'undefined' && typeof window.OllamaxSettings === 'undefined'"))
    R.check('html data-build-id is 16-hex fingerprint', bool(bid) and len(bid) == 16, f'data-build-id={bid}')
    _wv = pg.get_attribute('html', 'data-web-version') or ''
    R.check('dual-track webVersion attribute matches baseline-web.<int> on playground', bool(re.fullmatch(r'v\d+\.\d+\.\d+(?:\.\d+)?-beta\d+(?:\.\d+)?-web\.[1-9]\d*', _wv)) and _wv.startswith(pg.get_attribute('html', 'data-app-version') + '-web.') and bool(re.fullmatch(r'v\d+\.\d+\.\d+(?:\.\d+)?-beta\d+(?:\.\d+)?', pg.get_attribute('html', 'data-app-version') or '')), f'data-web-version={_wv}')
    R.check('releases lookup logic NOT loaded on playground', pg.evaluate('() => typeof window.OllamaxReleaseLogic') == 'undefined')

    # Enable mock with generous 2200ms loadMs so progress sampling + cancel click never race completion
    ok = pg.evaluate(f"() => window.OllamaxPlayground.__enableMockForTests({{ loadMs: 2200, intervalMs: 12, reasoning: {MOCK_REASON!r}, reply: {MOCK_REPLY!r} }})")
    R.check('mock enabled only via test gate', ok is True and state(pg)['isMock'] is True)
    R.check('MOCK badge visibly rendered', pg.locator('#pgMockBadge').is_visible())

    # 1. Loading progress & skeleton visibility
    pg.evaluate('() => { void window.OllamaxPlayground.loadModel(); }')
    wait_js(pg, "() => window.OllamaxPlayground.getState().phase === 'loading'", 5000)
    R.check('loading phase active', state(pg)['phase'] == 'loading')
    R.check('progress bar container visible while loading', pg.locator('#pgProgressBox').is_visible())
    R.check('skeleton shimmer visible while loading', pg.locator('#pgSkeleton').is_visible())
    R.check('cancel-load button visible while loading', pg.locator('#pgCancelLoadBtn').is_visible())
    samples = []
    for _ in range(5):
        samples.append(state(pg)['progress'])
        pg.wait_for_timeout(40)
    R.check('progress monotonic non-decreasing in [0,1]', all(0 <= x <= 1 for x in samples) and all(b >= a - 1e-6 for a, b in zip(samples, samples[1:])), f'samples={samples}')

    # 2. Cancel load aborts cleanly back to idle & clears skeleton
    pg.locator('#pgCancelLoadBtn').click()
    wait_js(pg, "() => window.OllamaxPlayground.getState().phase !== 'loading'", 4000)
    st_cancel = state(pg)
    R.check('cancel load leaves ready=false & phase idle', st_cancel['hasModelReady'] is False and st_cancel['phase'] == 'idle', f'state={st_cancel}')
    R.check('skeleton hidden after cancel', not pg.locator('#pgSkeleton').is_visible())

    # 3. Full load to ready (still uses the same mock with loadMs=2200 -> completes well within 8s)
    pg.evaluate('() => { void window.OllamaxPlayground.loadModel(); }')
    wait_js(pg, "() => window.OllamaxPlayground.getState().phase === 'ready' && window.OllamaxPlayground.getState().hasModelReady === true", 9000)
    R.check('model ready after reload', state(pg)['hasModelReady'] is True)
    R.check('unload button visible in ready state', pg.locator('#pgUnloadBtn').is_visible())
    R.check('skeleton hidden when ready', not pg.locator('#pgSkeleton').is_visible())
    R.check('big reload primary button hidden once ready', not pg.locator('#pgLoadBtn').is_visible())

    # 4. Reasoning + content stream -> bubble, think details, auto-collapse on answer
    pg.locator('#pgInput').fill('请介绍一下本地推理')
    pg.locator('#pgSendBtn').click()
    try:
        wait_js(pg, "() => window.OllamaxPlayground.getState().phase === 'generating'", 3000)
        R.check('phase enters generating on send', True)
        stop_vis = pg.locator('#pgStopIco').is_visible()
        is_stop_cls = pg.locator('#pgSendBtn').evaluate("el => el.classList.contains('is-stop')")
        R.check('send button shows stop affordance during stream', stop_vis or is_stop_cls)
        pill_or_think = pg.evaluate("() => { const p = document.querySelector('.pg-thinking-pill'); return (p && !p.hidden) || document.querySelectorAll('.pg-think').length > 0; }")
        R.check('thinking pill or reasoning details present at start', pill_or_think is True)
    except Exception as e:
        R.check('phase enters generating on send', False, str(e))

    wait_js(pg, "() => { const s = window.OllamaxPlayground.getState(); return s.phase === 'ready' && s.lastUserMessage === '请介绍一下本地推理' && !!s.lastAssistantMessage; }", 12000)
    st_done = state(pg)
    R.check('assistant reply matches configured tokens (no truncation/duplication)', st_done['lastAssistantMessage'] == MOCK_REPLY, f"got={st_done['lastAssistantMessage']!r}")
    R.check('user message recorded once', st_done['lastUserMessage'] == '请介绍一下本地推理' and st_done['messageCount'] == 2, f"msgCount={st_done['messageCount']}")
    think_info = pg.evaluate("""() => {
      const ds = Array.from(document.querySelectorAll('.pg-think'));
      const last = ds[ds.length - 1];
      if (!last) return null;
      const body = last.querySelector('.pg-think-body');
      return { hidden: last.hidden, open: last.open, text: body ? body.textContent : '' };
    }""")
    R.check('reasoning rendered in dedicated details container', bool(think_info) and '拆解问题' in think_info['text'], f'think={think_info}')
    R.check('reasoning auto-collapses once answer arrives (and container visible)', bool(think_info) and think_info['hidden'] is False and think_info['open'] is False, f'think={think_info}')

    # 5. Burst 120 synchronous deltas -> exact deltaEvents vs domFlushes RAF coalescing counters
    pg.evaluate("() => window.OllamaxPlayground.__setMockConfigForTests({ intervalMs: 0, reasoning: '' })")
    d0 = pg.evaluate('() => Object.assign({}, window.OllamaxPlayground.stats)')
    pg.evaluate("() => { void window.OllamaxPlayground.send('burst', { burstMode: true }); }")
    wait_js(pg, "() => { const s = window.OllamaxPlayground.getState(); return s.phase === 'ready' && s.lastUserMessage === 'burst'; }", 10000)
    pg.wait_for_timeout(120)
    d1 = pg.evaluate('() => Object.assign({}, window.OllamaxPlayground.stats)')
    R.meta['stats_before_burst'] = d0
    R.meta['stats_after_burst'] = d1
    d_inc = d1['deltaEvents'] - d0['deltaEvents']
    f_inc = d1['domFlushes'] - d0['domFlushes']
    R.check('burst of 120 deltas coalesced into far fewer DOM flushes (RAF batching)', d_inc >= 120 and 1 <= f_inc <= max(4, d_inc // 10), f'deltaEvents +{d_inc}, domFlushes +{f_inc}')

    # 6. Stop generation mid-stream via Stop button click (setConfig keeps model loaded & ready!)
    pg.evaluate("() => window.OllamaxPlayground.__setMockConfigForTests({ burstMode: false, loadMs: 40, intervalMs: 80, reasoning: '', failChatMessage: null, gpuLostOnChat: false, reply: '这是一段足够长的流式回复文本，用于在生成中途点击停止按钮验证中断逻辑是否立即生效而不继续追加内容。'.repeat(6) })")
    R.check('model remains ready after setConfig fault-config update', state(pg)['hasModelReady'] is True and state(pg)['phase'] == 'ready')
    pg.locator('#pgInput').fill('长文本测试')
    pg.locator('#pgSendBtn').click()
    wait_js(pg, "() => window.OllamaxPlayground.getState().phase === 'generating'", 4000)
    pg.wait_for_timeout(200)
    pg.locator('#pgSendBtn').click()  # second click = stop while generating
    wait_js(pg, "() => window.OllamaxPlayground.getState().phase !== 'generating'", 4000)
    len_at_stop = len(state(pg)['lastAssistantMessage'] or '')
    pg.wait_for_timeout(350)
    len_after_wait = len(state(pg)['lastAssistantMessage'] or '')
    R.check('Stop click halts text growth immediately', len_at_stop > 0 and len_after_wait == len_at_stop, f'at_stop={len_at_stop}, later={len_after_wait}')

    # 7. GPU-lost fault injection -> gpu-lost errorKind + recover button -> clear fault via setConfig -> recover session
    pg.evaluate("() => window.OllamaxPlayground.__setMockConfigForTests({ loadMs: 40, intervalMs: 3, reasoning: '', reply: '恢复正常回答', failChatMessage: null, gpuLostOnChat: true })")
    pg.locator('#pgInput').fill('fault')
    pg.locator('#pgSendBtn').click()
    try:
        wait_js(pg, "() => window.OllamaxPlayground.getState().errorKind !== null", 6000)
        R.check('gpu-lost fault classified as gpu-lost (not generic abort/network)', state(pg)['errorKind'] == 'gpu-lost', f"errorKind={state(pg)['errorKind']}")
        R.check('recover GPU button rendered & visible on gpu-lost', pg.locator('[data-testid="pg-recover-gpu-btn"]').is_visible())
        # Clear simulated fault WITHOUT resetting store errorInfo or unloading state before clicking Recover
        pg.evaluate("() => window.OllamaxPlayground.__setMockConfigForTests({ gpuLostOnChat: false })")
        pg.locator('[data-testid="pg-recover-gpu-btn"]').click()
        wait_js(pg, "() => { const s = window.OllamaxPlayground.getState(); return s.hasModelReady === true && s.errorKind === null && s.phase === 'ready'; }", 8000)
        R.check('recover GPU session returns to ready with cleared error', state(pg)['errorKind'] is None and state(pg)['hasModelReady'] is True)
    except Exception as e:
        R.check('gpu-lost recovery flow', False, str(e))

    R.check('zero uncaught pageerror across entire lifecycle lane', len(R.page_errors) == 0, R.page_errors[:3])
    b.close()

sys.exit(R.finish())
