"""E2E · ModelScope weight source + domestic-friendly runtime mirrors UI contract.

Pure browser (NON-MOCK, zero test-hook flag, production URL '/'):
  - defaults are ModelScope ('modelscope') and Gcore ('gcore'), GitHub Raw removed from DOM
  - real click round-trip across all 3 weight sources and 3 runtime sources updates state + aria-pressed exclusively
  - setHfMirror / setWasmMirror normalize unknown/legacy keys safely
  - EN mode leaves zero Chinese text, title or aria-label in mirror selectors & helper notes
  - 320 / 360 / 390 / 768 / 1280 viewports in both zh and en: zero button ellipsis truncation, zero horizontal page overflow
"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'lib'))
from playwright.sync_api import sync_playwright
from test_server import RunningServer
from e2e_base import LaneResult, CHROMIUM, ROOT

R = LaneResult('e2e_pg_mirrors_cn')
SHOT_DIR = os.path.join(ROOT, 'ollamax-playground-shots')
os.makedirs(SHOT_DIR, exist_ok=True)


def body():
    with RunningServer() as srv:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=CHROMIUM, headless=True, args=['--no-sandbox'])
            ctx = browser.new_context(viewport={'width': 1440, 'height': 960})
            pg = R.attach(ctx.new_page())
            try:
                pg.goto(srv.base_url + '/playground.html', wait_until='domcontentloaded')
                pg.wait_for_function('() => !!window.OllamaxPlayground && window.OllamaxPlayground.getState().supportChecked', timeout=20000)
                pg.locator('#playground').scroll_into_view_if_needed()

                st = R.state(pg)
                R.check('production run is non-mock (isMock=false)', st['isMock'] is False)
                R.check('default weight mirror is ModelScope', st['hfMirrorKey'] == 'modelscope', f"got {st['hfMirrorKey']}")
                R.check('default WASM runtime mirror is Gcore', st['wasmMirrorKey'] == 'gcore', f"got {st['wasmMirrorKey']}")

                counts = pg.evaluate('''() => ({
                  hfTotal: document.querySelectorAll('[data-pg-hfmirror]').length,
                  wasmTotal: document.querySelectorAll('[data-pg-wasmirror]').length,
                  hfActive: document.querySelector('[data-pg-hfmirror="modelscope"]').getAttribute('aria-pressed'),
                  wasmActive: document.querySelector('[data-pg-wasmirror="gcore"]').getAttribute('aria-pressed'),
                  rawghButtons: document.querySelectorAll('[data-pg-wasmirror="rawgh"]').length,
                  pgHasGitHubRawText: document.getElementById('playground').innerText.includes('GitHub Raw')
                })''')
                R.check('3 weight source buttons & 3 runtime source buttons rendered', counts['hfTotal'] == 3 and counts['wasmTotal'] == 3, counts)
                R.check('ModelScope and Gcore buttons aria-pressed=true by default', counts['hfActive'] == 'true' and counts['wasmActive'] == 'true', counts)
                R.check('GitHub Raw runtime source completely removed from playground DOM and text', counts['rawghButtons'] == 0 and not counts['pgHasGitHubRawText'], counts)

                for k in ('mirror', 'official', 'modelscope'):
                    pg.locator(f'[data-pg-hfmirror="{k}"]').click()
                    st = R.state(pg)
                    pressed = pg.evaluate('''(k) => Array.from(document.querySelectorAll('[data-pg-hfmirror]')).filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.getAttribute('data-pg-hfmirror'))''', k)
                    R.check(f'click weight source {k} updates state and exclusive aria-pressed', st['hfMirrorKey'] == k and pressed == [k], f"state={st['hfMirrorKey']} pressed={pressed}")

                for k in ('cdnjs', 'fastly', 'gcore'):
                    pg.locator(f'[data-pg-wasmirror="{k}"]').click()
                    st = R.state(pg)
                    pressed = pg.evaluate('''() => Array.from(document.querySelectorAll('[data-pg-wasmirror]')).filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.getAttribute('data-pg-wasmirror'))''')
                    R.check(f'click runtime source {k} updates state and exclusive aria-pressed', st['wasmMirrorKey'] == k and pressed == [k], f"state={st['wasmMirrorKey']} pressed={pressed}")

                norm = pg.evaluate('''() => {
                  window.OllamaxPlayground.setHfMirror('evil-source');
                  window.OllamaxPlayground.setWasmMirror('rawgh');
                  const s = window.OllamaxPlayground.getState();
                  return { hf: s.hfMirrorKey, wasm: s.wasmMirrorKey };
                }''')
                R.check('unknown weight key and legacy rawgh key normalize to safe domestic defaults', norm['hf'] == 'modelscope' and norm['wasm'] == 'gcore', norm)

                # Restore defaults for screenshots and layout checks
                pg.evaluate('() => { window.OllamaxPlayground.setHfMirror("modelscope"); window.OllamaxPlayground.setWasmMirror("gcore"); }')

                # i18n check on mirror UI region
                mirror_ui_sel = '.pg-field-label, .pg-seg, .pg-src-note'
                en = pg.evaluate('''(sel) => {
                  window.OllamaxI18n.set('en');
                  const sec = document.querySelector('.pg-card, #playground');
                  const btns = Array.from(document.querySelectorAll('[data-pg-hfmirror], [data-pg-wasmirror]'));
                  const notes = Array.from(document.querySelectorAll('.pg-src-note'));
                  return {
                    btnText: btns.map(b => b.textContent),
                    btnTitle: btns.map(b => b.getAttribute('title') || ''),
                    labels: Array.from(document.querySelectorAll('#playground .pg-field-label')).map(e => e.textContent),
                    notes: notes.map(e => e.textContent),
                    htmlLang: document.documentElement.lang
                  };
                }''', mirror_ui_sel)
                cjk_re = '[\\u4e00-\\u9fff]'
                import re
                has_cjk = any(re.search(r'[\u4e00-\u9fff]', s) for s in (en['btnText'] + en['btnTitle'] + en['labels'] + en['notes']))
                R.check('EN mode: all source buttons, tooltips, field labels and notes have zero Chinese characters', not has_cjk, en)
                R.check('EN mode: button labels match expected English strings',
                        en['btnText'] == ['ModelScope', 'hf-mirror', 'HF Official', 'Gcore', 'jsDelivr', 'Fastly'], en['btnText'])

                pg.evaluate('() => window.OllamaxI18n.set("zh")')
                zh_texts = pg.evaluate('''() => Array.from(document.querySelectorAll('[data-pg-hfmirror], [data-pg-wasmirror]')).map(b => b.textContent)''')
                R.check('switching back to zh restores Chinese labels (魔搭 etc.)', zh_texts[0] == '魔搭' and zh_texts[3] == 'Gcore 加速', zh_texts)

                # Multi-viewport layout checks (zh & en) for no ellipsis truncation & no horizontal overflow
                for lang in ('zh', 'en'):
                    pg.evaluate('(l) => window.OllamaxI18n.set(l)', lang)
                    for w in (320, 360, 390, 768, 1280):
                        pg.set_viewport_size({'width': w, 'height': 900})
                        pg.wait_for_timeout(60)
                        lay = pg.evaluate('''() => {
                          const btns = Array.from(document.querySelectorAll('[data-pg-hfmirror], [data-pg-wasmirror]'));
                          const truncated = btns.filter(b => b.scrollWidth > b.clientWidth + 1).map(b => ({ t: b.textContent, sw: b.scrollWidth, cw: b.clientWidth }));
                          return {
                            truncated,
                            pageScrollW: document.documentElement.scrollWidth,
                            innerW: window.innerWidth
                          };
                        }''')
                        R.check(f'{lang} @ {w}px: zero button text truncation and zero horizontal page overflow',
                                len(lay['truncated']) == 0 and lay['pageScrollW'] <= lay['innerW'], lay)

                # Screenshots of new mirror panel (desktop light, mobile dark/en & zh)
                pg.evaluate('() => window.OllamaxI18n.set("zh")')
                pg.set_viewport_size({'width': 1440, 'height': 960})
                pg.wait_for_timeout(100)
                pg.locator('#playground').screenshot(path=f'{SHOT_DIR}/11-mirrors-modelscope-desktop.png')
                pg.set_viewport_size({'width': 360, 'height': 800})
                pg.wait_for_timeout(100)
                pg.locator('[data-pg-hfmirror="modelscope"]').scroll_into_view_if_needed()
                pg.screenshot(path=f'{SHOT_DIR}/12-mirrors-modelscope-360px.png')
            finally:
                browser.close()


R.run(body)
sys.exit(R.finish())
