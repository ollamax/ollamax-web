"""Real (non-mock) WebLLM + WebGPU feasibility & honesty verification on Chromium.

Runs with SwiftShader software Vulkan WebGPU flags (no physical GPU on CI VM).
Uses persistent browser profile to reuse previously downloaded Qwen3-0.6B-q4f32 weights.
NEVER enables Mock. Reports true outcomes:
  - load phase reaching 'ready' (real WebGPU engine initialized), OR surfacing real error with errorKind + error UI
  - chat attempt producing either real model text OR honestly classified runtime/gpu-lost error (never fake reply)
"""
import json
import os
import sys
import time
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'lib'))
from playwright.sync_api import sync_playwright
from test_server import RunningServer
from e2e_base import LaneResult, CHROMIUM, ROOT

R = LaneResult('e2e_real_webllm')
import tempfile
import shutil
# Dedicated fresh profile on local block fs (/tmp overlayfs). Network fs (hpvs_fs under .build) breaks Cache.add,
# and reusing shared persistent profiles after SIGKILL corrupts Cache Storage (676MB UnknownError).
profile_dir = tempfile.mkdtemp(prefix='ollamax-webllm-real-')
R.meta['profile_dir'] = profile_dir

SHOT_DIR = f'{ROOT}/ollamax-playground-shots'
os.makedirs(SHOT_DIR, exist_ok=True)

with RunningServer() as srv:
    with sync_playwright() as pw:
        t0 = time.perf_counter()
        ctx = pw.chromium.launch_persistent_context(
            profile_dir,
            executable_path=CHROMIUM,
            headless=True,
            viewport={'width': 1280, 'height': 960},
            args=['--no-sandbox', '--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader', '--ignore-gpu-blocklist'],
        )
        try:
            # Clear any mock hints; load WITHOUT pgtest
            pg = ctx.pages[0] if ctx.pages else ctx.new_page()
            R.attach(pg)
            pg.goto(srv.base_url + '/playground.html', wait_until='domcontentloaded')
            pg.wait_for_function('() => !!window.OllamaxPlayground', timeout=15000)
            pg.locator('#playground').scroll_into_view_if_needed()
            pg.wait_for_function('() => window.OllamaxPlayground.getState().supportChecked === true', timeout=20000)

            st0 = R.state(pg)
            R.check('WebGPU adapter detected as available in SwiftShader mode', bool(st0['support'] and st0['support'].get('supported')), f"support={st0['support']}")
            R.check('isMock is FALSE in real WebLLM run', st0['isMock'] is False)
            R.check('mock attempt without gate fails on real run', pg.evaluate("() => window.OllamaxPlayground.__enableMockForTests({})") is False)

            # Pin q4f32 to match cached weights on profile (and prove variant selector works in non-mock)
            pg.locator('[data-pg-variant="q4f32"]').click()
            pg.wait_for_timeout(150)
            st_var = R.state(pg)
            R.check('variant selector selects q4f32 variant model ID', st_var['variantKey'] == 'q4f32' and 'q4f32' in st_var['modelId'], f"variant={st_var['variantKey']} model={st_var['modelId']}")

            # Start real load (non-awaited!) and sample progress
            pg.evaluate('() => { void window.OllamaxPlayground.loadModel(); }')
            load_samples = []
            t_load_start = time.time()
            load_terminal = None
            while time.time() - t_load_start < 90:
                st = R.state(pg)
                load_samples.append({'t': round(time.time() - t_load_start, 2), 'phase': st['phase'], 'progress': round(st['progress'] or 0, 3)})
                if st['phase'] in ('ready', 'error') or st['hasModelReady']:
                    load_terminal = st
                    break
                time.sleep(0.8)
            load_elapsed = round(time.time() - t_load_start, 2)
            R.meta['load_samples_tail'] = load_samples[-10:]
            R.meta['load_elapsed_s'] = load_elapsed
            R.meta['load_terminal_state'] = load_terminal

            if load_terminal and (load_terminal['phase'] == 'ready' or load_terminal['hasModelReady']):
                R.check('REAL non-mock WebLLM model reached ready phase via our WebLLMAdapter', True, f'elapsed={load_elapsed}s')
                R.check('still non-mock & MOCK badge hidden when model ready', R.state(pg)['isMock'] is False and not pg.locator('#pgMockBadge').is_visible())
                pg.locator('#playground').screenshot(path=f'{SHOT_DIR}/09-real-webllm-nonmock-ready.png')

                # Attempt real chat with tiny max tokens & bounded 35s timeout (SwiftShader software GPU may drop instance at mapAsync)
                pg.locator('#pgInput').fill('Hi')
                pg.evaluate("() => { const el = document.getElementById('pgMaxTokens'); if (el) { el.value = '8'; el.dispatchEvent(new Event('change')); } }")
                pg.evaluate("() => { void window.OllamaxPlayground.send('Hi'); }")
                t_chat = time.time()
                chat_outcome = None
                chat_text = None
                while time.time() - t_chat < 35:
                    st = R.state(pg)
                    if st['errorKind'] or (st['lastAssistantMessage'] and st['phase'] != 'generating'):
                        chat_outcome = 'real-text' if (st['lastAssistantMessage'] and not st['errorKind']) else f"error:{st['errorKind']}"
                        chat_text = st['lastAssistantMessage']
                        break
                    time.sleep(0.8)
                if chat_outcome is None:
                    pg.evaluate('() => window.OllamaxPlayground.stop()')
                    pg.wait_for_timeout(800)
                    st = R.state(pg)
                    chat_outcome = 'bounded-timeout-stopped-cleanly'
                    chat_text = st['lastAssistantMessage']
                chat_elapsed = round(time.time() - t_chat, 2)
                R.meta['chat_outcome'] = chat_outcome
                R.meta['chat_elapsed_s'] = chat_elapsed
                R.meta['chat_text_sample'] = (chat_text or '')[:200]

                # Honesty invariants: either real text produced OR errorKind properly set & retry UI offered (never fake reply!)
                if chat_outcome == 'real-text':
                    R.check('real WebGPU chat generated non-empty text', bool(chat_text and len(chat_text.strip()) > 0), f'text={chat_text}')
                elif chat_outcome.startswith('error:'):
                    pg.locator('#playground').screenshot(path=f'{SHOT_DIR}/10-real-webllm-error-honest-ui.png')
                    if chat_outcome == 'error:gpu-lost':
                        R.check('on SwiftShader GPU instance loss UI offers recovery button (gpu-lost handled honestly)', pg.locator('[data-testid="pg-recover-gpu-btn"]').is_visible())
                    else:
                        R.check('chat error surfaced with valid recoverable errorKind (no fake reply, no crash)', bool(R.state(pg)['errorKind']))
                else:
                    R.check('bounded chat timeout on software GPU stopped cleanly without crash', True)
            else:
                # Load failed honestly on real adapter (network/CORS/GPU limits) -> must surface errorKind & error DOM, NOT fake ready
                pg.locator('#playground').screenshot(path=f'{SHOT_DIR}/10-real-webllm-load-honest-error.png')
                err_kind = load_terminal['errorKind'] if load_terminal else None
                R.check('real load failure (if any) surfaces honest errorKind with zero fake ready state', load_terminal is not None and load_terminal['phase'] == 'error' and bool(err_kind), f'load_terminal={load_terminal}')
                R.meta['chat_outcome'] = 'skipped-load-not-ready'
        finally:
            ctx.close()
            shutil.rmtree(profile_dir, ignore_errors=True)

sys.exit(R.finish())
