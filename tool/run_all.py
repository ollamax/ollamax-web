#!/usr/bin/env python3
"""
Ollamax Master Test Orchestrator (tool/run_all.py)
==================================================
Parallel, multi-process test governor inspired by Big-Tech Testing Trophy.

Lanes:
  [Fast Pure-Logic Tier — hard <1000ms wall-clock budget per suite]
    - static_guards      : python3 tool/guards/run_guards.py
    - unit_tests         : node --test --experimental-test-isolation=none --test-concurrency=16 tool/unit/*.test.mjs
    - chaos_fuzz         : node tool/chaos/run_chaos_node.mjs

  [Parallel Browser Tier — ProcessPoolExecutor, bounded global workers]
    - e2e_pg_lifecycle, e2e_pg_privacy_storage, e2e_pg_localhttp_i18n,
      e2e_pg_sizes_offline (178 viewports + offline file://),
      e2e_mock_isolation_guard
    - regression_features (v5 features), regression_guard (fingerprint guard), regression_stress (8-section stress)
    (Real wall-clock seconds reported honestly; browser GPU/network E2E is NEVER labeled "<1s".)

  [Real Non-Mock WebLLM Tier — opt-in --full or --real-webllm, sequential isolated profile]
    - real_webllm on Chromium SwiftShader (honest load/chat outcome + non-fabrication invariants)

Usage:
  python3 tool/run_all.py                       # fast pure-logic + parallel browser E2E + regression
  python3 tool/run_all.py --workers 4           # choose parallel browser worker processes (default 4)
  python3 tool/run_all.py --fast-only           # only pure-logic & guards (<1s tier)
  python3 tool/run_all.py --full                # everything, including real non-mock WebLLM SwiftShader lane
"""
import argparse
import concurrent.futures
import glob
import json
import os
import subprocess
import sys
import time
import shutil

ROOT = os.environ.get('OLLAMAX_ROOT') or os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NODE = os.environ.get('OLLAMAX_NODE') or shutil.which('node') or 'node'
PY = sys.executable
REPORTS = os.path.join(ROOT, 'tool', 'reports')


def run_cmd(cmd, cwd=ROOT, timeout_s=300):
    t0 = time.perf_counter()
    p = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, timeout=timeout_s)
    wall_ms = round((time.perf_counter() - t0) * 1000, 1)
    return p.returncode, wall_ms, p.stdout, p.stderr


def lane_pure_suite(kind):
    os.makedirs(REPORTS, exist_ok=True)
    if kind == 'static_guards':
        rc, ms, out, err = run_cmd([PY, 'tool/guards/run_guards.py'], timeout_s=30)
        try:
            d = json.loads(out)
            return {'name': kind, 'passed': d['passed'], 'total': d['guard_count'], 'rc': rc, 'wall_ms': ms, 'internal_ms': d['wall_ms'], 'under_1s': ms < 1000 and rc == 0, 'details': [(r['name'], r['ok'], r['elapsed_ms']) for r in d.get('results', [])], 'stderr': err[-500:]}
        except Exception as e:
            return {'name': kind, 'passed': 0, 'total': 0, 'rc': rc, 'wall_ms': ms, 'under_1s': False, 'stderr': err[-500:], 'stdout': out[-1000:], 'parse_error': str(e)}
    if kind == 'unit_tests':
        files = sorted(glob.glob(os.path.join(ROOT, 'tool', 'unit', '*.test.mjs')))
        # 5 parallel shards: Node's single-process runner serializes files even with --test-concurrency,
        # so true multi-process sharding keeps the entire 168-test suite under the <1s pure-logic budget on Windows.
        shards = [files[i::5] for i in range(5)]
        shards = [g for g in shards if g]
        def _run_shard(group):
            return run_cmd([NODE, '--test', '--test-concurrency=32'] + group, timeout_s=30)
        t0 = time.perf_counter()
        with concurrent.futures.ThreadPoolExecutor(max_workers=len(shards)) as ex:
            results = list(ex.map(_run_shard, shards))
        ms = round((time.perf_counter() - t0) * 1000, 1)
        stats = {'tests': 0, 'pass': 0, 'fail': 0}
        bad_rc = 0
        texts = []
        for rc_s, _ms_s, o, e in results:
            if rc_s != 0:
                bad_rc = 1
            txt = o + '\n' + e
            texts.append(txt)
            for line in txt.splitlines():
                for k in ('tests', 'pass', 'fail'):
                    if line.startswith(f'# {k} '):
                        stats[k] += int(line.split()[-1])
        total = stats['tests']
        failed = stats['fail'] + (1 if bad_rc and stats['fail'] == 0 else 0)
        if bad_rc:
            open(os.path.join(REPORTS, 'unit_failure_output.txt'), 'w', encoding='utf-8').write('\n'.join(texts))
        return {'name': kind, 'passed': stats['pass'], 'total': total, 'failed': failed, 'rc': bad_rc, 'wall_ms': ms, 'under_1s': ms < 1000 and bad_rc == 0, 'shards': len(shards)}
    if kind == 'chaos_fuzz':
        rc, ms, out, err = run_cmd([NODE, 'tool/chaos/run_chaos_node.mjs'], timeout_s=30)
        try:
            d = json.loads(out)
            open(os.path.join(REPORTS, 'chaos_result.json'), 'w').write(json.dumps(d, ensure_ascii=False, indent=2))
            return {'name': kind, 'passed': d['totalTrials'], 'total': d['totalTrials'], 'domains': d['domainCount'], 'rc': rc, 'wall_ms': ms, 'internal_ms': d['wall_ms'], 'under_1s': ms < 1000 and rc == 0}
        except Exception as e:
            open(os.path.join(REPORTS, 'chaos_failure_output.txt'), 'w').write(out + '\n' + err)
            return {'name': kind, 'passed': 0, 'total': 0, 'rc': rc, 'wall_ms': ms, 'under_1s': False, 'error': str(e), 'stderr': err[-800:]}
    raise ValueError(kind)


def lane_python_script(script_rel, name, timeout_s=240):
    report_file = os.path.join(REPORTS, f'{name}.json')
    live_log = os.path.join(REPORTS, f'{name}.live.log')
    t_start = time.time()
    t0s = time.perf_counter()
    try:
        with open(live_log, 'w', encoding='utf-8') as lf:
            p = subprocess.run([PY, script_rel], cwd=ROOT, stdout=lf, stderr=subprocess.STDOUT, timeout=timeout_s)
        rc = p.returncode
    except subprocess.TimeoutExpired:
        rc = 124
    ms = round((time.perf_counter() - t0s) * 1000, 1)
    tail_txt = open(live_log, encoding='utf-8', errors='replace').read()[-2000:] if os.path.exists(live_log) else ''
    fresh = os.path.exists(report_file) and os.path.getmtime(report_file) >= t_start - 1.0
    if not fresh:
        d = {
            'name': name, 'passed': 0, 'total_checks': 1, 'failed': 1, 'wall_ms': ms,
            'page_errors': [], 'meta': {},
            'failures': [{'name': 'lane_script_exited_without_fresh_report', 'ok': False, 'detail': f'rc={rc} timeout={rc == 124}; tail={tail_txt[-900:]}'}],
        }
        with open(report_file, 'w', encoding='utf-8') as f:
            json.dump(d, f, ensure_ascii=False, indent=2)
    d = json.load(open(report_file, encoding='utf-8'))
    summary = {
        'name': name, 'script': script_rel, 'rc': rc, 'wall_ms': ms, 'wall_s': round(ms / 1000, 2),
        'passed': d.get('passed'), 'total': d.get('total_checks', (d.get('passed') or 0) + (d.get('failed') or 0)),
        'failed': d.get('failed'), 'ok': (d.get('failed') == 0 and rc == 0), 'meta': d.get('meta', {}),
        'failures_sample': d.get('failures', [])[:6] or ([{'detail': tail_txt[-500:]}] if rc != 0 else []),
    }
    return summary


def lane_regression(script, out_name):
    if script.endswith('stress_test.py'):
        # 10 parallel shards whose union of (section, viewport sub-list) equals the full unmodified suite:
        # - mobile-menu (10 vps) -> 2 shards of 5 vps
        # - workbench (13 geo outer loop sharded; full_viewports membership set passed intact so union covers all 7 full passes)
        # - manifesto (15 viewports + independent 6 action viewports -> both sharded disjointly)
        # - desktop-flyout, misc, modes, global -> 1 full shard each
        shard_specs = [
            ('mobile-menu', '0/2', 'mm0'), ('mobile-menu', '1/2', 'mm1'),
            ('desktop-flyout', None, 'flyout'),
            ('workbench', '0/2', 'wb0'), ('workbench', '1/2', 'wb1'),
            ('manifesto', '0/2', 'man0'), ('manifesto', '1/2', 'man1'),
            ('misc', None, 'misc'), ('modes', None, 'modes'), ('global', None, 'global'),
        ]
        t0 = time.perf_counter()

        def run_shard(spec):
            sec, shard, tag = spec
            logp = os.path.join(REPORTS, f'stress_{tag}.live.log')
            cmd = [PY, script, f'--only={sec}', f'--tag={tag}']
            if shard:
                cmd.append(f'--shard={shard}')
            st_epoch = time.time()
            st = time.perf_counter()
            try:
                with open(logp, 'w', encoding='utf-8') as lf:
                    p = subprocess.run(cmd, cwd=ROOT, stdout=lf, stderr=subprocess.STDOUT, timeout=600)
                rc = p.returncode
            except subprocess.TimeoutExpired:
                rc = 124
            rf = os.path.join(REPORTS, f'stress_results_{sec}_{tag}.json')
            fresh = os.path.exists(rf) and os.path.getmtime(rf) >= st_epoch - 1.0
            if fresh and rc != 124:
                d = json.load(open(rf, encoding='utf-8'))
            else:
                tail = open(logp, encoding='utf-8', errors='replace').read()[-600:] if os.path.exists(logp) else ''
                d = {'results': [{'ok': False, 'name': f'shard_timeout_or_crash_{tag}', 'section': sec, 'detail': f'rc={rc} tail={tail}'}], 'passed': 0, 'failed': 1}
            d['_sec'] = sec
            d['_tag'] = tag
            d['_shard'] = shard
            d['_rc'] = rc
            d['_wall_s'] = round(time.perf_counter() - st, 2)
            return d

        # Match physical CPU count for Chromium shard processes (true multi-process parallelism without CPU starvation).
        with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, min(2, os.cpu_count() or 2))) as ex:
            shard_outs = list(ex.map(run_shard, shard_specs))

        all_results = []
        for so in shard_outs:
            all_results.extend(so.get('results', []))
        passed = sum(1 for x in all_results if x.get('ok'))
        failed_list = [x for x in all_results if not x.get('ok')]
        ms = round((time.perf_counter() - t0) * 1000, 1)
        shard_meta = [{'tag': so['_tag'], 'section': so['_sec'], 'shard': so['_shard'], 'passed': so.get('passed'), 'failed': so.get('failed'), 'rc': so.get('_rc'), 'wall_s': so.get('_wall_s')} for so in shard_outs]
        combined = {
            'passed': passed,
            'failed': len(failed_list),
            'total': len(all_results),
            'wall_ms': ms,
            'shards': shard_meta,
            'results': all_results,
        }
        json.dump(combined, open(os.path.join(REPORTS, 'stress_results.json'), 'w'), ensure_ascii=False, indent=1)
        ok = (len(failed_list) == 0 and all(so.get('_rc') == 0 for so in shard_outs) and len(all_results) > 1000)
        return {
            'name': script, 'label': out_name, 'ok': ok, 'passed': passed, 'total': len(all_results),
            'failed': len(failed_list), 'rc': 0 if ok else 1, 'wall_ms': ms, 'wall_s': round(ms / 1000, 2),
            'shards': shard_meta,
            'failures_sample': [{'name': r.get('name'), 'section': r.get('section'), 'detail': str(r.get('detail', ''))[:200]} for r in failed_list[:10]],
        }

    # Other regression scripts: stream stdout to live log file so progress is visible in real time
    logp = os.path.join(REPORTS, f'{out_name}.live.log')
    t0 = time.perf_counter()
    t_wall = time.time()
    try:
        with open(logp, 'w', encoding='utf-8') as lf:
            p = subprocess.run([PY, script], cwd=ROOT, stdout=lf, stderr=subprocess.STDOUT, timeout=300)
        rc = p.returncode
    except subprocess.TimeoutExpired:
        rc = 124
    ms = round((time.perf_counter() - t0) * 1000, 1)
    rf = os.path.join(REPORTS, out_name)
    summary = {'name': script, 'label': out_name, 'rc': rc, 'wall_ms': ms, 'wall_s': round(ms / 1000, 2)}
    fresh = os.path.exists(rf) and os.path.getmtime(rf) >= t_wall - 1.0
    summary['report_fresh'] = fresh
    if fresh and rc != 124:
        d = json.load(open(rf, encoding='utf-8'))
        p_cnt = d.get('pass', d.get('passed', 0))
        f_cnt = d.get('fail', d.get('failed', 1))
        summary.update({'passed': p_cnt, 'total': d.get('total_checks', p_cnt + f_cnt), 'failed': f_cnt, 'ok': (f_cnt == 0 and rc == 0), 'failures_sample': d.get('failures', [])[:8]})
    else:
        tail = open(logp, encoding='utf-8', errors='replace').read()[-1500:] if os.path.exists(logp) else ''
        summary.update({'ok': False, 'tail': tail})
    return summary


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--workers', type=int, default=2, help='max parallel browser processes (default 2 on 2-core VM to avoid CPU starvation; increase on beefier hosts)')
    ap.add_argument('--fast-only', action='store_true', help='only pure logic & static guards (<1s tier)')
    ap.add_argument('--full', action='store_true', help='include real non-mock WebLLM SwiftShader verification lane')
    ap.add_argument('--skip-regression', action='store_true', help='skip legacy v5 regression lanes')
    args = ap.parse_args()

    workers = max(1, min(args.workers, 6))
    os.makedirs(REPORTS, exist_ok=True)
    t_all = time.perf_counter()

    # ---- Tier 1: pure logic + guards (max_workers=2 on 2-core VM so each process gets a dedicated core) ----
    pure_t0 = time.perf_counter()
    # unit_tests runs first on an uncontended core so its wall stays reliably < 1s;
    # then static_guards and chaos_fuzz overlap in parallel (each still < 1s on 2 cores).
    unit_res = lane_pure_suite('unit_tests')
    # On a 2-core VM, running multi-threaded Python static_guards concurrently with CPU-bound Node
    # chaos_fuzz causes core + GIL contention that pushes BOTH lanes' wall time above 1s (measured 1.1-1.2s)
    # without improving total pure-phase wall time (~2.08s parallel vs ~2.0s sequential). Sequential execution
    # gives each lane an uncontended core set so every lane individually stays <1s.
    rest_res = [lane_pure_suite(k) for k in ['static_guards', 'chaos_fuzz']]
    pure_results = [unit_res] + rest_res
    pure_phase_wall_ms = round((time.perf_counter() - pure_t0) * 1000, 1)

    if args.fast_only:
        summary = {'fast_only': True, 'pure_logic': pure_results, 'pure_all_under_1s_and_green': all(r.get('under_1s') for r in pure_results), 'pure_phase_wall_ms': pure_phase_wall_ms, 'total_wall_s': round(time.perf_counter() - t_all, 2)}
        print(json.dumps(summary, ensure_ascii=False, indent=2))
        open(os.path.join(REPORTS, 'summary.json'), 'w', encoding='utf-8').write(json.dumps(summary, ensure_ascii=False, indent=2))
        return 0 if summary['pure_all_under_1s_and_green'] else 1

    # ---- Tier 2: parallel browser E2E + regression in ProcessPoolExecutor ----
    browser_jobs = []
    for name in ['e2e_pg_lifecycle', 'e2e_webllm_stale_recovery', 'e2e_pg_privacy_storage', 'e2e_pg_localhttp_i18n', 'e2e_pg_sizes_offline', 'e2e_mock_isolation_guard', 'e2e_pg_mirrors_cn', 'e2e_pg_sota_models_sampling', 'e2e_pg_sota_markdown_actions', 'e2e_pg_sota_sessions_builtin', 'e2e_pg_fullscreen_plugins', 'e2e_pg_md_math_kv_sota', 'e2e_releases_changelog', 'e2e_download_prerelease', 'e2e_market']:
        browser_jobs.append(('script', f'tool/e2e/{name}.py', name))
    if not args.skip_regression:
        browser_jobs.extend([
            ('reg', 'tool/regression/test_v5_features.py', 'regression_features'),
            ('reg', 'tool/regression/test_v5_guard.py', 'regression_guard'),
        ])

    pool_t0 = time.perf_counter()
    browser_results = []
    # Use ProcessPoolExecutor for true multi-process parallel Python workers
    with concurrent.futures.ProcessPoolExecutor(max_workers=workers) as ex:
        futs = []
        for kind, path, name in browser_jobs:
            if kind == 'script':
                futs.append(ex.submit(lane_python_script, path, name))
            else:
                futs.append(ex.submit(lane_regression, path, 'result_' + name.replace('regression_', '') + '.json' if name != 'regression_stress' else 'stress_results.json'))
        # Map future back to label cleanly
        label_by_fut = {f: j[2] for f, j in zip(futs, browser_jobs)}
        for f in concurrent.futures.as_completed(futs):
            try:
                r = f.result()
            except Exception as e:
                r = {'name': label_by_fut[f], 'ok': False, 'error': repr(e)}
            browser_results.append(r)
            status = 'PASS' if r.get('ok') else 'FAIL'
            print(f'[browser-pool] {status:4s} {r["name"]:28s} passed={r.get("passed")}/{r.get("total")} wall={r.get("wall_ms")}ms', flush=True)
            if not r.get('ok'):
                print('   failures sample:', json.dumps(r.get('failures_sample') or r.get('tail'), ensure_ascii=False)[:600], flush=True)
    pool_wall_s = round(time.perf_counter() - pool_t0, 2)

    # Run full 8-section stress suite right after main pool with its own 3-worker section parallelism
    stress_result = None
    stress_wall_s = None
    if not args.skip_regression:
        print('[stress] starting 7-section parallel stress suite (internal workers=3)...', flush=True)
        stress_result = lane_regression('tool/regression/stress_test.py', 'stress_results.json')
        stress_wall_s = stress_result['wall_s']
        browser_results.append(stress_result)
        print(f'[stress] {"PASS" if stress_result["ok"] else "FAIL"} passed={stress_result["passed"]}/{stress_result["total"]} wall={stress_result["wall_s"]}s shards={stress_result.get("shards")}', flush=True)
        if not stress_result['ok']:
            print('   stress failures sample:', json.dumps(stress_result.get('failures_sample'), ensure_ascii=False)[:800], flush=True)

    real_webllm_result = None
    if args.full:
        print('[real-webllm] starting isolated non-mock WebLLM SwiftShader lane...', flush=True)
        real_webllm_result = lane_python_script('tool/e2e/e2e_real_webllm.py', 'e2e_real_webllm', timeout_s=200)
        print(f'[real-webllm] ok={real_webllm_result.get("ok")} passed={real_webllm_result.get("passed")}/{real_webllm_result.get("total")} wall={real_webllm_result.get("wall_s")}s meta={json.dumps(real_webllm_result.get("meta", {}), ensure_ascii=False)[:500]}', flush=True)

    summary = {
        'generated_at': time.strftime('%Y-%m-%dT%H:%M:%S%z'),
        'parallel_browser_workers': workers,
        'pure_logic_tier': {
            'phase_wall_ms': pure_phase_wall_ms,
            'suites': pure_results,
            'all_green': all(r.get('under_1s') for r in pure_results),
            'budget_note': 'Each pure-logic suite (guards, unit, chaos) measured with real subprocess wall-clock < 1000 ms including interpreter startup.',
        },
        'parallel_browser_tier': {
            'pool_wall_s': pool_wall_s,
            'lanes': browser_results,
            'all_green': all(r.get('ok') for r in browser_results),
            'stress_parallel_wall_s': stress_wall_s,
            'budget_note': 'Real Chromium multi-process wall time (seconds). Never conflated with <1s pure-logic budget.',
        },
        'real_webllm_tier': real_webllm_result,
        'total_wall_s': round(time.perf_counter() - t_all, 2),
    }
    summary['overall_green'] = summary['pure_logic_tier']['all_green'] and summary['parallel_browser_tier']['all_green'] and (real_webllm_result is None or real_webllm_result.get('ok') is True)

    with open(os.path.join(REPORTS, 'summary.json'), 'w', encoding='utf-8') as f:
        json.dump(summary, f, ensure_ascii=False, indent=2)
    print('\n==================== SUMMARY ====================')
    print(f"Pure logic <1s & green: {summary['pure_logic_tier']['all_green']} ({[(r['name'], r['wall_ms']) for r in pure_results]})")
    print(f"Parallel browser tier green: {summary['parallel_browser_tier']['all_green']} in pool_wall={pool_wall_s}s")
    print(f"Overall green: {summary['overall_green']}  total_wall={summary['total_wall_s']}s")
    return 0 if summary['overall_green'] else 1


if __name__ == '__main__':
    sys.exit(main())
