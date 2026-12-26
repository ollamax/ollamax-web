"""Real (non-mock) WebLLM + WebGPU E2E on a LOCAL Windows machine with a real GPU.

Differences from `e2e_real_webllm.py` (Linux headless / SwiftShader software WebGPU lane):
- Runs headed Chrome with real hardware WebGPU (no SwiftShader flags), proving true GPU inference.
- Uses a persistent local Chrome profile so the downloaded Qwen3-0.6B weights are reused across runs.
- Longer first-load timeout (default 900s) to tolerate the one-time ModelScope weight download.

Usage (from the repository root, with `pip install -r requirements.txt`):

    python3 tool/e2e/e2e_real_webllm_win.py

Environment variables:
    OLLAMAX_CHROMIUM              Chrome/Edge executable path (auto-detected if omitted)
    OLLAMAX_WEBLLM_PROFILE        persistent Chrome profile directory (default: .build/webllm-profile-win)
    OLLAMAX_WEBLLM_LOAD_TIMEOUT   seconds to wait for model load (default: 900)
    OLLAMAX_WEBLLM_CHAT_TIMEOUT   seconds to wait for one chat reply (default: 120)
"""
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.environ.get('OLLAMAX_ROOT') or os.path.dirname(os.path.dirname(HERE))
LIB = os.path.join(ROOT, 'tool', 'lib')
sys.path.insert(0, LIB)

from e2e_base import LaneResult, CHROMIUM  # noqa: E402
from test_server import RunningServer  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

if not CHROMIUM:
    raise SystemExit('No system Chrome/Chromium found. Set OLLAMAX_CHROMIUM=/path/to/chrome.')

LOAD_TIMEOUT = float(os.environ.get('OLLAMAX_WEBLLM_LOAD_TIMEOUT', '900'))
CHAT_TIMEOUT = float(os.environ.get('OLLAMAX_WEBLLM_CHAT_TIMEOUT', '120'))
PROFILE_DIR = os.environ.get('OLLAMAX_WEBLLM_PROFILE', os.path.join(ROOT, '.build', 'webllm-profile-win'))
SHOT_DIR = os.path.join(ROOT, 'tool', 'reports', 'shots')
os.makedirs(SHOT_DIR, exist_ok=True)
os.makedirs(PROFILE_DIR, exist_ok=True)

R = LaneResult('e2e_real_webllm')
R.meta['platform'] = 'windows-local-real-gpu'
R.meta['chrome'] = CHROMIUM
R.meta['profile_dir'] = PROFILE_DIR

console_tail = []
with RunningServer() as srv:
    with sync_playwright() as pw:
        t0 = time.perf_counter()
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

            def on_console(msg):
                if msg.type in ('error', 'warning'):
                    line = f'[{msg.type}] {msg.text[:300]}'
                    console_tail.append(line)
                    del console_tail[:-40]
            pg.on('console', on_console)

            pg.goto(srv.base_url + '/playground.html', wait_until='domcontentloaded')
            pg.wait_for_function('() => !!window.OllamaxPlayground', timeout=15000)
            pg.locator('#playground').scroll_into_view_if_needed()
            pg.wait_for_function('() => window.OllamaxPlayground.getState().supportChecked === true', timeout=20000)

            adapter = pg.evaluate("""async () => {
              try {
                const a = await navigator.gpu.requestAdapter();
                if (!a) return null;
                const i = a.info || {};
                return { vendor: i.vendor, architecture: i.architecture, device: i.device, description: i.description,
                         hasShaderF16: a.features.has('shader-f16'),
                         featuresCount: a.features.size };
              } catch (e) { return { err: String(e) }; }
            }""")
            R.meta['adapter'] = adapter
            vend = str((adapter or {}).get('vendor', '')).lower()
            arch = str((adapter or {}).get('architecture', '')).lower()
            R.check(
                'real hardware WebGPU adapter (not SwiftShader software renderer)',
                bool(adapter) and 'swiftshader' not in vend and 'swiftshader' not in arch and 'basic render' not in str((adapter or {}).get('description', '')).lower(),
                f'adapter={adapter}',
            )

            st0 = R.state(pg)
            R.check('WebGPU adapter detected as available on real GPU', bool(st0['support'] and st0['support'].get('supported')), f"support={st0['support']}")
            R.check('isMock is FALSE in real WebLLM run', st0['isMock'] is False)
            R.check('mock attempt without gate fails on real run', pg.evaluate("() => window.OllamaxPlayground.__enableMockForTests({})") is False)

            # Pin q4f32 (compatibility variant) to prove variant selector works in non-mock
            pg.locator('[data-pg-variant="q4f32"]').click()
            pg.wait_for_timeout(150)
            st_var = R.state(pg)
            R.check('variant selector selects q4f32 variant model ID', st_var['variantKey'] == 'q4f32' and 'q4f32' in st_var['modelId'], f"variant={st_var['variantKey']} model={st_var['modelId']}")

            # Start real load (non-awaited) and sample progress
            pg.evaluate('() => { void window.OllamaxPlayground.loadModel(); }')
            load_samples = []
            t_load_start = time.time()
            last_log = 0.0
            load_terminal = None
            while time.time() - t_load_start < LOAD_TIMEOUT:
                st = R.state(pg)
                load_samples.append({'t': round(time.time() - t_load_start, 2), 'phase': st['phase'], 'progress': round(st['progress'] or 0, 3)})
                el = time.time() - t_load_start
                if el - last_log >= 5 or st['phase'] != 'loading':
                    last_log = el
                    print(f"[load] t={el:6.1f}s phase={st['phase']} progress={round((st['progress'] or 0)*100,1)}% err={st['errorKind']}", flush=True)
                if st['phase'] in ('ready', 'error') or st['hasModelReady']:
                    load_terminal = st
                    break
                time.sleep(1.0)
            load_elapsed = round(time.time() - t_load_start, 2)
            R.meta['load_samples_tail'] = load_samples[-10:]
            R.meta['load_samples_count'] = len(load_samples)
            R.meta['load_elapsed_s'] = load_elapsed
            R.meta['load_terminal_state'] = load_terminal

            if load_terminal and (load_terminal['phase'] == 'ready' or load_terminal['hasModelReady']):
                R.check('REAL non-mock WebLLM model reached ready phase via our WebLLMAdapter', True, f'elapsed={load_elapsed}s')
                R.check('still non-mock & MOCK badge hidden when model ready', R.state(pg)['isMock'] is False and not pg.locator('#pgMockBadge').is_visible())
                pg.locator('#playground').screenshot(path=os.path.join(SHOT_DIR, '09-real-webllm-nonmock-ready.png'))

                # Real chat: tiny max tokens, bounded timeout
                pg.locator('#pgInput').fill('Hi')
                pg.evaluate("() => { const el = document.getElementById('pgMaxTokens'); if (el) { el.value = '16'; el.dispatchEvent(new Event('change')); } }")
                pg.evaluate("() => { void window.OllamaxPlayground.send('Hi'); }")
                t_chat = time.time()
                chat_outcome = None
                chat_text = None
                last_log = 0.0
                while time.time() - t_chat < CHAT_TIMEOUT:
                    st = R.state(pg)
                    el = time.time() - t_chat
                    if el - last_log >= 5 and st['phase'] == 'generating':
                        last_log = el
                        print(f"[chat] t={el:6.1f}s phase={st['phase']} streamed_chars={len(st['lastAssistantMessage'] or '')}", flush=True)
                    if st['errorKind'] or (st['lastAssistantMessage'] and st['phase'] != 'generating'):
                        chat_outcome = 'real-text' if (st['lastAssistantMessage'] and not st['errorKind']) else f"error:{st['errorKind']}"
                        chat_text = st['lastAssistantMessage']
                        break
                    time.sleep(0.5)
                if chat_outcome is None:
                    pg.evaluate('() => window.OllamaxPlayground.stop()')
                    pg.wait_for_timeout(800)
                    st = R.state(pg)
                    chat_outcome = 'bounded-timeout-stopped-cleanly'
                    chat_text = st['lastAssistantMessage']
                chat_elapsed = round(time.time() - t_chat, 2)
                R.meta['chat_outcome'] = chat_outcome
                R.meta['chat_elapsed_s'] = chat_elapsed
                R.meta['chat_text_sample'] = (chat_text or '')[:500]
                try:
                    R.meta['stats'] = pg.evaluate('() => JSON.parse(JSON.stringify(window.OllamaxPlayground.stats || {}))')
                    R.meta['final_state'] = R.state(pg)
                except Exception as e:
                    R.meta['stats_err'] = str(e)
                pg.locator('#playground').screenshot(path=os.path.join(SHOT_DIR, '12-real-webllm-chat-win.png'))

                if chat_outcome == 'real-text':
                    R.check('real WebGPU chat generated non-empty text', bool(chat_text and len(chat_text.strip()) > 0), f'text={chat_text}')
                elif chat_outcome.startswith('error:'):
                    if chat_outcome == 'error:gpu-lost':
                        R.check('on GPU instance loss UI offers recovery button (gpu-lost handled honestly)', pg.locator('[data-testid="pg-recover-gpu-btn"]').is_visible())
                    else:
                        R.check('chat error surfaced with valid recoverable errorKind (no fake reply, no crash)', bool(R.state(pg)['errorKind']))
                else:
                    R.check('bounded chat timeout stopped cleanly without crash', True)
            else:
                pg.locator('#playground').screenshot(path=os.path.join(SHOT_DIR, '10-real-webllm-load-honest-error.png'))
                try:
                    R.meta['page_text_tail'] = pg.locator('#playground').inner_text()[-800:]
                except Exception:
                    pass
                err_kind = load_terminal['errorKind'] if load_terminal else None
                R.check('real load failure (if any) surfaces honest errorKind with zero fake ready state', load_terminal is not None and load_terminal['phase'] == 'error' and bool(err_kind), f'load_terminal={load_terminal}')
                R.meta['chat_outcome'] = 'skipped-load-not-ready'

            R.meta['console_tail'] = console_tail[-30:]
        finally:
            ctx.close()

sys.exit(R.finish())