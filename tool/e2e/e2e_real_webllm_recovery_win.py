"""Real (non-mock) WebLLM session recovery E2E on a LOCAL Windows machine with a real GPU.

Covers the exact failure mode reported on iPad screenshots:
  weights cached locally -> session released / unloaded -> UI still showed fake green ready dot ->
  sending produced `Object has already been disposed` then `ModelNotLoadedError`.

Here on real hardware WebGPU we verify:
  1) Load real model to ready and complete a real chat reply (non-mock).
  2) Unload / release the model: UI honestly drops ready state (hasModelReady=false, no fake green dot).
  3) Without manually clicking load again, send another message: controller auto-reloads from the
     local weight cache, generates a real non-empty reply, leaves zero disposed/ModelNotLoaded boxes,
     and issues ZERO external weight (.bin shard) network requests during recovery.

Usage (from repository root, on a Windows machine with WebGPU hardware):
    python3 tool/e2e/e2e_real_webllm_recovery_win.py
"""
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.environ.get('OLLAMAX_ROOT') or os.path.dirname(os.path.dirname(HERE))
LIB = os.path.join(ROOT, 'tool', 'lib')
sys.path.insert(0, LIB)

from e2e_base import LaneResult, CHROMIUM  # noqa: E402
from test_server import Handler, SiteState  # noqa: E402
import http.server  # noqa: E402
import threading  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

# Persistent CacheStorage/localStorage are keyed by Origin (scheme+host+port).
# Use a stable port so Qwen3 weights cached on the first run are reused on later runs.
FIXED_PORT = int(os.environ.get('OLLAMAX_WEBLLM_PORT', '18941'))

if not CHROMIUM:
    raise SystemExit('No system Chrome/Chromium found. Set OLLAMAX_CHROMIUM=/path/to/chrome.')

LOAD_TIMEOUT = float(os.environ.get('OLLAMAX_WEBLLM_LOAD_TIMEOUT', '900'))
CHAT_TIMEOUT = float(os.environ.get('OLLAMAX_WEBLLM_CHAT_TIMEOUT', '180'))
PROFILE_DIR = os.environ.get('OLLAMAX_WEBLLM_PROFILE', os.path.join(ROOT, '.build', 'webllm-profile-win'))
SHOT_DIR = os.path.join(ROOT, 'tool', 'reports', 'shots')
os.makedirs(SHOT_DIR, exist_ok=True)

R = LaneResult('e2e_real_webllm_recovery')
R.meta['platform'] = 'windows-local-real-gpu'
R.meta['chrome'] = CHROMIUM
R.meta['profile_dir'] = PROFILE_DIR


def wait_turn_idle(pg, prev_count, timeout_s):
    deadline = time.time() + timeout_s
    last = None
    while time.time() < deadline:
        st = R.state(pg)
        last = st
        if st['messageCount'] > prev_count and st['phase'] == 'ready' and st['lastAssistantMessage']:
            return st, True
        if st['phase'] == 'error' and st['errorKind'] and st['errorKind'] not in ('engine-stale', 'gpu-lost'):
            return st, False
        time.sleep(0.5)
    return last, False


class FixedServer:
    def __enter__(self):
        try:
            self.httpd = http.server.ThreadingHTTPServer(('127.0.0.1', FIXED_PORT), Handler)
        except OSError:
            self.httpd = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        self.httpd.daemon_threads = True
        self.httpd.site_state = SiteState()
        self.base_url = f'http://127.0.0.1:{self.httpd.server_address[1]}'
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()
        return self

    def __exit__(self, *exc):
        try:
            self.httpd.shutdown()
            self.httpd.server_close()
        except Exception:
            pass


with FixedServer() as srv:
    with sync_playwright() as pw:
        ctx = pw.chromium.launch_persistent_context(
            PROFILE_DIR,
            executable_path=CHROMIUM,
            headless=False,
            viewport={'width': 1280, 'height': 960},
            args=['--no-sandbox', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
        )
        try:
            pg = ctx.pages[0] if ctx.pages else ctx.new_page()
            R.attach(pg)

            external_weight_requests = []
            track_weights = {'on': False}

            def on_request(req):
                if not track_weights['on']:
                    return
                u = req.url
                if u.startswith(srv.base_url) or u.startswith(('data:', 'blob:')):
                    return
                low = u.lower()
                if '.bin' in low or '/resolve/' in low and ('model' in low or 'qwen' in low):
                    external_weight_requests.append(u[:220])

            pg.on('request', on_request)

            pg.goto(srv.base_url + '/playground.html', wait_until='domcontentloaded')
            pg.wait_for_function('() => !!window.OllamaxPlayground', timeout=15000)
            pg.wait_for_function('() => window.OllamaxPlayground.getState().supportChecked === true', timeout=20000)
            R.check('real run starts non-mock and mock gate stays locked',
                    R.state(pg)['isMock'] is False and pg.evaluate("() => window.OllamaxPlayground.__enableMockForTests({})") is False)

            # Select cached q4f32 variant and cap output tokens for fast real-GPU verification
            vbtn = pg.locator('[data-pg-variant="q4f32"]')
            if vbtn.count():
                vbtn.first.click()
                pg.wait_for_timeout(500)
            if pg.locator('#pgMaxTokens').count():
                pg.locator('#pgMaxTokens').select_option('128')
            if pg.locator('#pgEnableThinking').count() and pg.locator('#pgEnableThinking').is_checked():
                pg.locator('#pgEnableThinking').uncheck()

            t_load0 = time.perf_counter()
            pg.evaluate('() => { window.OllamaxPlayground.loadModel(); return true; }')
            last_log = 0.0
            while True:
                st_l = R.state(pg)
                el = time.perf_counter() - t_load0
                if el - last_log >= 5:
                    last_log = el
                    print(f"[init-load] t={el:6.1f}s phase={st_l['phase']} progress={round((st_l.get('progress') or 0)*100,1)}% msg={st_l.get('progressText') or ''}", flush=True)
                if st_l['phase'] == 'ready':
                    break
                if st_l['phase'] == 'error':
                    raise RuntimeError('initial load error: ' + str(st_l.get('errorInfo') or st_l.get('errorKind')))
                if el > LOAD_TIMEOUT:
                    raise TimeoutError('initial load timeout after %.0fs' % LOAD_TIMEOUT)
                time.sleep(1.0)
            st_ready = R.state(pg)
            R.meta['initial_ready_s'] = round(time.perf_counter() - t_load0, 2)
            R.meta['initial_model_id'] = st_ready['modelId']
            R.check('initial real WebLLM load reached ready (non-mock)', st_ready['phase'] == 'ready' and st_ready['isMock'] is False and st_ready['hasModelReady'] is True)

            cnt0 = st_ready['messageCount']
            pg.evaluate("() => { window.OllamaxPlayground.send('Hi'); return true; }")
            st1, ok1 = wait_turn_idle(pg, cnt0, CHAT_TIMEOUT)
            R.meta['first_reply'] = (st1 or {}).get('lastAssistantMessage', '')[:200]
            R.check('first real GPU chat reply succeeded before unload',
                    ok1 and bool(((st1 or {}).get('lastAssistantMessage') or '').strip()) and not (st1 or {}).get('errorKind'))

            # Real unload: releases WebGPU / TVM handles & worker
            pg.evaluate('async () => { await window.OllamaxPlayground.unloadModel(); return true; }')
            pg.wait_for_timeout(800)
            st_un = R.state(pg)
            R.meta['after_unload_state'] = {k: st_un.get(k) for k in ('phase', 'hasModelReady', 'isMock', 'errorKind', 'progress')}
            unload_btn_text = pg.evaluate("() => { const b = document.querySelector('#pgLoadBtn') || Array.from(document.querySelectorAll('button')).find(x => /加载模型|恢复模型|重载模型/.test(x.textContent)); return b ? b.textContent.trim() : ''; }")
            R.meta['load_button_text_after_unload'] = unload_btn_text
            R.check('after unload, fake ready green dot is OFF and load button is actionable',
                    st_un['hasModelReady'] is False and st_un['phase'] not in ('ready', 'generating'),
                    f'st_un={st_un["phase"]} btn={unload_btn_text}')
            pg.locator('#playground').screenshot(path=os.path.join(SHOT_DIR, '13-real-webllm-after-unload-honest.png'))

            # Directly send without clicking load -> must auto-reload from local cache and answer
            external_weight_requests.clear()
            track_weights['on'] = True
            cnt_un = st_un['messageCount']
            t_rec0 = time.perf_counter()
            pg.evaluate("() => { window.OllamaxPlayground.send('Say OK in one short sentence.'); return true; }")
            st2, ok2 = wait_turn_idle(pg, cnt_un, CHAT_TIMEOUT)
            track_weights['on'] = False
            rec_s = round(time.perf_counter() - t_rec0, 2)
            st_final = R.state(pg)
            reply2 = (st2 or {}).get('lastAssistantMessage') or ''
            R.meta['recovery_elapsed_s'] = rec_s
            R.meta['recovered_reply'] = reply2[:300]
            R.meta['recovery_error_kind'] = (st2 or {}).get('errorKind')
            R.meta['external_weight_requests_during_recovery'] = external_weight_requests

            body_txt = pg.locator('#playground').inner_text()
            R.meta['has_disposed_text'] = 'Object has already been disposed' in body_txt
            R.meta['has_model_not_loaded_text'] = 'ModelNotLoadedError' in body_txt

            R.check('sending after unload auto-reloaded from cache and produced real reply',
                    ok2 and st_final['phase'] == 'ready' and st_final['hasModelReady'] is True and bool(reply2.strip()) and not st_final['errorKind'],
                    f'rec_s={rec_s} phase={st_final["phase"]} err={st_final["errorKind"]} reply={reply2[:80]!r}')
            R.check('zero Object-has-been-disposed or ModelNotLoadedError text in chat UI',
                    not R.meta['has_disposed_text'] and not R.meta['has_model_not_loaded_text'])
            R.check('recovery reused locally cached weights (0 external weight shard downloads)',
                    len(external_weight_requests) == 0, f'external_weight_requests={external_weight_requests[:5]}')
            R.check('still non-mock after full unload -> auto-reload -> chat cycle', st_final['isMock'] is False)

            pg.locator('#playground').screenshot(path=os.path.join(SHOT_DIR, '14-real-webllm-auto-recover-chat.png'))
        finally:
            ctx.close()

sys.exit(R.finish())
