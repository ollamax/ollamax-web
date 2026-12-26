"""Real NON-MOCK end-to-end verification of ModelScope weights + Gcore runtime mirror.

Runs Chromium with SwiftShader software WebGPU on an ISOLATED, initially EMPTY persistent profile.
Never enables Mock and never uses ?pgtest=1 (uses public window.OllamaxPlayground API & real UI clicks).
Verifies:
  1. Default sources (ModelScope + Gcore) download real config & shards from modelscope.cn and reach `ready` (or honest error).
  2. Weights land in browser Cache Storage under ModelScope URLs (zero HF weight URLs required).
  3. Fresh page reload (load() NEVER called on new adapter): public checkCache() detects cached weights = true,
     and still true after switching selected weight source to HF Official (cross-source cache recognition).
  4. Real two-stage UI delete button (#pgDeleteModelBtn clicked twice) removes every cached ModelScope/HF shard & config
     for this variant from `webllm*` caches, while preserving a sentinel non-webllm cache entry.
"""
import os
import shutil
import sys
import tempfile
import time

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'lib'))
from playwright.sync_api import sync_playwright
from test_server import RunningServer
from e2e_base import LaneResult, CHROMIUM, ROOT

R = LaneResult('e2e_real_modelscope')
SHOT_DIR = os.path.join(ROOT, 'ollamax-playground-shots')
os.makedirs(SHOT_DIR, exist_ok=True)

LOAD_TIMEOUT_S = 240


def body():
    profile_dir = tempfile.mkdtemp(prefix='ollamax-ms-real-')
    R.meta['fresh_profile'] = True
    net_ms = []
    net_wasm = []
    net_ms_bad = []
    console_tail = []

    try:
        with RunningServer() as srv:
            with sync_playwright() as pw:
                ctx = pw.chromium.launch_persistent_context(
                    profile_dir,
                    executable_path=CHROMIUM,
                    headless=True,
                    viewport={'width': 1440, 'height': 960},
                    locale='zh-CN',
                    args=[
                        '--no-sandbox', '--enable-unsafe-webgpu', '--enable-features=Vulkan',
                        '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader', '--ignore-gpu-blocklist'
                    ],
                )
                try:
                    pg = R.attach(ctx.pages[0] if ctx.pages else ctx.new_page())

                    def on_response(resp):
                        u = resp.url
                        if 'modelscope.cn' in u or 'modelscope.ai' in u:
                            net_ms.append((resp.status, u[:160]))
                            if resp.status >= 400:
                                net_ms_bad.append((resp.status, u[:160]))
                        elif 'binary-mlc-llm-libs' in u and u.endswith('.wasm'):
                            net_wasm.append((resp.status, u[:160]))

                    pg.on('response', on_response)
                    pg.on('console', lambda m: console_tail.append(f'{m.type}:{m.text[:200]}') if m.type in ('error', 'warning') else None)

                    pg.goto(srv.base_url + '/playground.html', wait_until='domcontentloaded')
                    pg.wait_for_function('() => !!window.OllamaxPlayground && window.OllamaxPlayground.getState().supportChecked', timeout=25000)
                    st0 = R.state(pg)
                    R.check('real WebGPU adapter available & non-mock', st0['isMock'] is False and bool(st0['support'] and st0['support'].get('supported')), f"support={st0['support']}")
                    R.check('fresh browser profile defaults to ModelScope + Gcore without clicking anything',
                            st0['hfMirrorKey'] == 'modelscope' and st0['wasmMirrorKey'] == 'gcore', st0)

                    # Pin q4f32 variant deterministically (SwiftShader lacks shader-f16)
                    pg.locator('[data-pg-variant="q4f32"]').click()
                    pg.wait_for_timeout(150)
                    target_model = R.state(pg)['modelId']

                    # Seed sentinel non-webllm cache to prove privacy deletion leaves it untouched
                    pg.evaluate('''async () => {
                      const c = await caches.open('ollamax-sentinel-nonwebllm');
                      await c.put('https://sentinel.example/keep-me.png', new Response('keep'));
                    }''')

                    pg.evaluate('() => { void window.OllamaxPlayground.loadModel(); }')
                    t0 = time.time()
                    samples = []
                    last_p = -1
                    final_st = None
                    while time.time() - t0 < LOAD_TIMEOUT_S:
                        st = R.state(pg)
                        p = round(st.get('progress') or 0, 3)
                        if p != last_p and (len(samples) < 40 or p >= 0.99 or st['phase'] in ('ready', 'error')):
                            samples.append({'t_s': round(time.time() - t0, 1), 'phase': st['phase'], 'progress': p})
                            last_p = p
                        if st['phase'] in ('ready', 'error') and time.time() - t0 > 1.0:
                            final_st = st
                            break
                        pg.wait_for_timeout(1000)
                    load_elapsed = round(time.time() - t0, 1)
                    R.meta['load_elapsed_s'] = load_elapsed
                    R.meta['load_progress_samples'] = samples
                    R.meta['modelscope_requests_count'] = len(net_ms)
                    R.meta['modelscope_sample_urls'] = list(dict.fromkeys([u for _, u in net_ms]))[:12]
                    R.meta['wasm_requests'] = net_wasm[:10]

                    R.check('real non-mock load from ModelScope default source reaches `ready`', bool(final_st and final_st['phase'] == 'ready'),
                            f"terminal={final_st and {'phase': final_st['phase'], 'errorKind': final_st['errorKind']}} console_tail={console_tail[-8:]}")

                    if final_st and final_st['phase'] == 'ready':
                        R.check('no HTTP >=400 responses from ModelScope during download', len(net_ms_bad) == 0, net_ms_bad[:5])
                        R.check('weights were actually fetched over network from modelscope.cn (not pre-seeded profile)',
                                any('/models/mlc-ai/' in u and ('params_shard' in u or 'mlc-chat-config' in u) for _, u in net_ms),
                                net_ms[:8])
                        R.check('WASM kernel fetched from selected Gcore mirror',
                                any('gcore.jsdelivr.net' in u for _, u in net_wasm), net_wasm[:5])

                        cache_snapshot = pg.evaluate('''async () => {
                          const out = {};
                          for (const k of await caches.keys()) {
                            if (!k.startsWith('webllm')) continue;
                            out[k] = (await (await caches.open(k)).keys()).map(r => r.url);
                          }
                          return out;
                        }''')
                        all_cached_urls = [u for arr in cache_snapshot.values() for u in arr]
                        R.meta['cache_storage_counts_before_delete'] = {k: len(v) for k, v in cache_snapshot.items()}
                        R.check('ModelScope weight URLs exist in real browser Cache Storage (webllm*)',
                                any('modelscope.cn' in u and 'Qwen3-0.6B-q4f32_1-MLC' in u for u in all_cached_urls), all_cached_urls[:8])

                        pg.locator('#playground').screenshot(path=f'{SHOT_DIR}/13-modelscope-real-ready.png')

                        # Unload VRAM so fresh-page checkCache is pure cache metadata (no VRAM pressure on 4GB VM)
                        pg.evaluate('() => window.OllamaxPlayground.unloadModel()')
                        pg.wait_for_timeout(500)
                        pg.close()

                        # ---- Fresh page: adapter.load() NEVER called on this page -> cross-session & cross-source checkCache ----
                        pg2 = R.attach(ctx.new_page())
                        pg2.goto(srv.base_url + '/playground.html', wait_until='domcontentloaded')
                        pg2.wait_for_function('() => !!window.OllamaxPlayground && window.OllamaxPlayground.getState().supportChecked', timeout=25000)
                        st_fresh0 = R.state(pg2)
                        R.check('fresh page starts non-mock with model not loaded in memory', st_fresh0['isMock'] is False and st_fresh0['hasModelReady'] is False, st_fresh0)

                        found0 = pg2.evaluate('() => window.OllamaxPlayground.checkCache()')
                        R.check('fresh page (load never called) detects previously cached ModelScope weights via public checkCache()',
                                found0 is True, f'checkCache returned {found0}')

                        pg2.evaluate('() => window.OllamaxPlayground.setHfMirror("official")')
                        pg2.wait_for_timeout(100)
                        found_hf_selected = pg2.evaluate('() => window.OllamaxPlayground.checkCache()')
                        R.check('cross-source hasCache: switching selector to HF Official still recognizes ModelScope-cached weights',
                                found_hf_selected is True, f'checkCache returned {found_hf_selected}')

                        # Switch back to ModelScope for tidy UI, then real two-stage delete clicks
                        pg2.evaluate('() => window.OllamaxPlayground.setHfMirror("modelscope")')
                        pg2.locator('#pgDeleteModelBtn').scroll_into_view_if_needed()
                        pg2.locator('#pgDeleteModelBtn').click()
                        pg2.wait_for_timeout(150)
                        armed = R.state(pg2)['confirmModelArmed']
                        R.check('first click on delete button arms two-stage confirmation (does not delete immediately)', armed is True)
                        pg2.locator('#pgDeleteModelBtn').click()
                        pg2.wait_for_function('() => window.OllamaxPlayground.getState().phase !== "deleting"', timeout=45000)
                        pg2.wait_for_timeout(800)

                        after_cache = pg2.evaluate('''async () => {
                          const left = [];
                          for (const k of await caches.keys()) {
                            if (!k.startsWith('webllm')) continue;
                            for (const r of await (await caches.open(k)).keys()) {
                              if (r.url.includes('Qwen3-0.6B-q4f32_1-MLC') || r.url.includes('Qwen3-0.6B-q4f32_1_cs1k')) left.push(r.url);
                            }
                          }
                          const sentinel = await (await caches.open('ollamax-sentinel-nonwebllm')).match('https://sentinel.example/keep-me.png');
                          return { leftModelUrls: left, sentinelKept: !!sentinel };
                        }''')
                        R.meta['cache_left_after_delete_count'] = len(after_cache['leftModelUrls'])
                        R.check('two-stage UI delete removes ALL ModelScope shards/configs of this variant from real Cache Storage',
                                len(after_cache['leftModelUrls']) == 0, after_cache['leftModelUrls'][:8])
                        R.check('non-webllm sentinel cache entry survives model deletion untouched',
                                after_cache['sentinelKept'] is True, after_cache)

                        found_after = pg2.evaluate('() => window.OllamaxPlayground.checkCache()')
                        R.check('after deletion, checkCache() reports false (clean state)', found_after is False, f'returned {found_after}')
                    else:
                        R.meta['console_tail'] = console_tail[-25:]
                        R.meta['final_state'] = {k: final_st.get(k) for k in ('phase', 'progress', 'progressText', 'errorKind')} if final_st else None
                        pg.locator('#playground').screenshot(path=f'{SHOT_DIR}/13-modelscope-load-failed.png')
                        # Always record invariant: failed load never fabricates ready or fake cache
                        R.check('on failed load UI surfaces honest errorKind and does not claim ready', bool(final_st and final_st['phase'] == 'error' and final_st['errorKind']), final_st)
                finally:
                    ctx.close()
    finally:
        shutil.rmtree(profile_dir, ignore_errors=True)


R.run(body)
sys.exit(R.finish())
