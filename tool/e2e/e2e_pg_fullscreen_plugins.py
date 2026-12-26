"""E2E lane FULLSCREEN & PLUGINS:
- Fullscreen chat overlay: 100dvh coverage, body scroll lock, Esc exits, menu Esc layering.
- Kimi-style composer: roomy centered 780px column, 2px focus ring, empty-send muted state,
  quick model / engine / thinking pills (real sampling state), tucked shelf shortcuts.
- Deep links: ?engine=, ?model=, ?fs=1 and cross-page handoff from blueprint CTA.
- 8 viewports fullscreen overflow & control bounds audit, EN zero-CJK inside fullscreen.
- Blueprint "Everything is a plugin" philosophy section: DeepSeek Harness & Cordis dashed credit,
  engine slot switching (accent, specs, deep link), real SVG hot-plug transform & reconnect,
  EN i18n and dark/light themes, narrow-to-wide responsive bounds, zero external requests on load.
"""
import sys
import os
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'lib'))
from playwright.sync_api import sync_playwright
from test_server import RunningServer
from e2e_base import LaneResult, CHROMIUM

R = LaneResult('e2e_pg_fullscreen_plugins')

CJK_SCAN = r'''(rootSel, extraSel) => {
  const root = document.querySelector(rootSel);
  if (!root) return -999;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const bad = [];
  let n;
  while ((n = walker.nextNode())) {
    const t = (n.nodeValue || '').trim();
    if (!t || !/[一-龥]/.test(t)) continue;
    const p = n.parentElement;
    if (!p) continue;
    if (p.closest('script,style,code,pre,.pg-msg,.pg-think-body,[data-nolang]' + (extraSel ? ',' + extraSel : ''))) continue;
    if (p.closest('[hidden]')) continue;
    bad.push(t.slice(0, 40));
  }
  return bad.length ? bad : 0;
}'''


def body():
    with RunningServer() as srv:
        base = srv.base_url
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=CHROMIUM, headless=True, args=['--no-sandbox'])
            try:
                ctx = browser.new_context(viewport={'width': 1440, 'height': 900}, locale='zh-CN')
                pg = R.attach(ctx.new_page())
                errors = []
                pg.on('pageerror', lambda e: errors.append(str(e)))

                # ---------- A. Composer & fullscreen basics ----------
                pg.goto(base + '/playground.html?pgtest=1', wait_until='domcontentloaded')
                pg.wait_for_function('() => !!window.OllamaxPlayground', timeout=10000)
                pg.wait_for_timeout(150)
                init_st = pg.evaluate('''() => ({
                  fs: window.OllamaxPlayground.getState().fullscreenChat,
                  pressed: document.getElementById('pgFsToggleBtn').getAttribute('aria-pressed'),
                  label: document.getElementById('pgFsToggleText').textContent
                })''')
                R.check('Playground boots in normal mode with visible Fullscreen button',
                        init_st['fs'] is False and init_st['pressed'] == 'false' and init_st['label'] == '全屏对话', init_st)

                pg.locator('#pgFsToggleBtn').click()
                pg.wait_for_timeout(120)
                fs_m = pg.evaluate('''() => {
                  const st = document.querySelector('.pg-stage').getBoundingClientRect();
                  const inp = document.getElementById('pgInput').getBoundingClientRect();
                  const box = document.getElementById('pgComposerBox');
                  return {
                    state: window.OllamaxPlayground.getState().fullscreenChat,
                    pressed: document.getElementById('pgFsToggleBtn').getAttribute('aria-pressed'),
                    label: document.getElementById('pgFsToggleText').textContent,
                    bodyOverflow: getComputedStyle(document.body).overflow,
                    sx: st.x, sy: st.y, sw: st.width, sh: st.height,
                    iw: inp.width, ih: inp.height, icx: inp.x + inp.width / 2,
                    vw: window.innerWidth, vh: window.innerHeight,
                    docOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
                    radius: parseFloat(getComputedStyle(box).borderTopLeftRadius)
                  };
                }''')
                R.check('Fullscreen covers exact viewport and locks body scroll',
                        fs_m['state'] is True and fs_m['pressed'] == 'true' and fs_m['label'] == '退出全屏'
                        and abs(fs_m['sx']) < 1 and abs(fs_m['sy']) < 1
                        and abs(fs_m['sw'] - fs_m['vw']) <= 1.5 and abs(fs_m['sh'] - fs_m['vh']) <= 1.5
                        and fs_m['bodyOverflow'] == 'hidden' and fs_m['docOverflow'] is False, fs_m)
                R.check('Fullscreen composer uses wide centered 780px column and rounded 20px card',
                        fs_m['iw'] >= 600 and fs_m['ih'] >= 58 and abs(fs_m['icx'] - fs_m['vw'] / 2) < 4 and fs_m['radius'] >= 18, fs_m)

                # Esc closes quick menu first, keeps fullscreen
                pg.locator('#pgQuickModelBtn').click()
                R.check('Quick model button opens model/engine switcher popover',
                        pg.locator('#pgQuickMenu').is_visible() and pg.locator('#pgQuickModelBtn').get_attribute('aria-expanded') == 'true')
                pg.keyboard.press('Escape')
                pg.wait_for_timeout(60)
                R.check('First Esc closes popover without leaving fullscreen',
                        not pg.locator('#pgQuickMenu').is_visible() and pg.evaluate('() => window.OllamaxPlayground.getState().fullscreenChat') is True)

                # Quick family switch stays in fullscreen and syncs real state
                pg.locator('#pgQuickModelBtn').click()
                pg.locator('[data-pg-qfam="qwen3-1.7b"]').click()
                pg.wait_for_timeout(80)
                fam_st = pg.evaluate('''() => ({
                  fam: window.OllamaxPlayground.getState().modelFamilyKey,
                  label: document.getElementById('pgQuickModelLabel').textContent,
                  fs: window.OllamaxPlayground.getState().fullscreenChat,
                  menuHidden: document.getElementById('pgQuickMenu').hidden
                })''')
                R.check('Quick popover switches model family to 1.7B in fullscreen and closes itself',
                        fam_st['fam'] == 'qwen3-1.7b' and fam_st['label'] == 'Qwen3 1.7B' and fam_st['fs'] is True and fam_st['menuHidden'] is True, fam_st)

                # Quick thinking toggle links official T0.7 / topP 0.8 pair
                pg.locator('#pgQuickThinkBtn').click()
                pg.wait_for_timeout(80)
                th = pg.evaluate('''() => ({
                  checked: document.getElementById('pgEnableThinking').checked,
                  stateThink: window.OllamaxPlayground.getState().enableThinking,
                  label: document.getElementById('pgQuickThinkLabel').textContent,
                  pressed: document.getElementById('pgQuickThinkBtn').getAttribute('aria-pressed'),
                  temp: parseFloat(document.getElementById('pgTemp').value)
                })''')
                R.check('Quick thinking pill disables thinking and syncs checkbox, label and official T=0.7',
                        th['checked'] is False and th['stateThink'] is False and th['label'] == '思考 · 关' and th['pressed'] == 'false' and abs(th['temp'] - 0.7) < 1e-6, th)
                pg.locator('#pgQuickThinkBtn').click()
                pg.wait_for_timeout(60)
                R.check('Quick thinking pill re-enables thinking', pg.locator('#pgEnableThinking').is_checked() is True)

                # Empty send button muted, typing activates amber state
                pg.locator('#pgInput').fill('')
                R.check('Empty composer gives send button subtle muted is-empty state',
                        'is-empty' in (pg.locator('#pgSendBtn').get_attribute('class') or ''))
                pg.locator('#pgInput').fill('第一行\n第二行\n第三行\n第四行')
                h_grow = pg.evaluate('''() => ({
                  cls: document.getElementById('pgSendBtn').className,
                  h: document.getElementById('pgInput').getBoundingClientRect().height
                })''')
                R.check('Typing removes is-empty and auto-grows textarea beyond min height',
                        'is-empty' not in h_grow['cls'] and h_grow['h'] > 70, h_grow)

                # Real Mock load + generate inside fullscreen
                pg.evaluate('() => window.OllamaxPlayground.__enableMockForTests({ loadMs: 140, intervalMs: 8, reply: "全屏对话在本地流畅运行，数据不出设备。".repeat(14) })')
                pg.locator('#pgInput').fill('')
                pg.evaluate('() => window.OllamaxPlayground.loadModel()')
                pg.wait_for_function('() => window.OllamaxPlayground.getState().phase === "ready"', timeout=15000)
                pg.locator('#pgInput').fill('你好，全屏里的本地模型')
                pg.locator('#pgSendBtn').click()
                pg.wait_for_function('() => { const s = window.OllamaxPlayground.getState(); return s.messageCount >= 2 && s.phase !== "generating"; }', timeout=15000)
                fs_chat = pg.evaluate('''() => ({
                  bubbles: document.querySelectorAll('#pgMessageList .pg-msg').length,
                  welcomeHidden: document.getElementById('pgWelcome').hidden || getComputedStyle(document.getElementById('pgWelcome')).display === 'none',
                  fs: window.OllamaxPlayground.getState().fullscreenChat
                })''')
                R.check('Mock streaming works inside fullscreen and renders bubbles without exiting',
                        fs_chat['bubbles'] >= 2 and fs_chat['fs'] is True, fs_chat)

                # EN zero CJK inside fullscreen (excluding chat content & code)
                pg.evaluate('() => window.OllamaxI18n.set("en")')
                pg.wait_for_timeout(120)
                en_fs = pg.evaluate('''() => ({
                  toggle: document.getElementById('pgFsToggleText').textContent,
                  think: document.getElementById('pgQuickThinkLabel').textContent,
                  cjk: (''' + CJK_SCAN + ''')('#playground', '')
                })''')
                R.check('English in fullscreen shows Exit fullscreen and zero CJK UI strings',
                        en_fs['toggle'] == 'Exit fullscreen' and en_fs['think'] == 'Think · on' and en_fs['cjk'] == 0, en_fs)
                pg.evaluate('() => window.OllamaxI18n.set("zh")')
                pg.wait_for_timeout(100)

                # Shelf shortcut Tune parameters exits fullscreen and opens real details panel
                pg.locator('#pgShelfTuneBtn').click()
                pg.wait_for_function('''() => {
                  const d = document.getElementById('pgSamplingDetails');
                  const r = d.getBoundingClientRect();
                  return !window.OllamaxPlayground.getState().fullscreenChat && d.open && r.top < window.innerHeight;
                }''', timeout=5000)
                tune_st = pg.evaluate('''() => {
                  const d = document.getElementById('pgSamplingDetails');
                  const r = d.getBoundingClientRect();
                  return { fs: window.OllamaxPlayground.getState().fullscreenChat, open: d.open,
                           overflow: getComputedStyle(document.body).overflow, top: r.top, vh: window.innerHeight };
                }''')
                R.check('Shelf Tune parameters exits fullscreen, unlocks body and opens sampling panel',
                        tune_st['fs'] is False and tune_st['open'] is True and tune_st['overflow'] != 'hidden' and tune_st['top'] < tune_st['vh'], tune_st)

                # ---------- B. Deep links ----------
                pg.goto(base + '/playground.html?pgtest=1&engine=builtin&fs=1&model=qwen3-4b', wait_until='domcontentloaded')
                pg.wait_for_function('() => !!window.OllamaxPlayground', timeout=10000)
                dl_st = pg.evaluate('''() => ({
                  mode: window.OllamaxPlayground.getState().mode,
                  fam: window.OllamaxPlayground.getState().modelFamilyKey,
                  fs: window.OllamaxPlayground.getState().fullscreenChat,
                  builtinActive: document.querySelector('[data-pg-qmode="builtin"]').classList.contains('is-active')
                })''')
                R.check('Deep link ?engine=builtin&fs=1&model=qwen3-4b activates slot, size and fullscreen',
                        dl_st['mode'] == 'builtin' and dl_st['fam'] == 'qwen3-4b' and dl_st['fs'] is True and dl_st['builtinActive'] is True, dl_st)

                # ---------- C. Multi-size fullscreen sweep ----------
                sizes = [(320, 568), (360, 640), (390, 844), (768, 1024), (1024, 700), (1366, 768), (1920, 1080), (2560, 1080)]
                sweep_ok = True
                sweep_detail = []
                narrow_bar_checks = []
                for w, h in sizes:
                    pg.set_viewport_size({'width': w, 'height': h})
                    pg.goto(base + '/playground.html?pgtest=1', wait_until='domcontentloaded')
                    pg.wait_for_function('() => !!window.OllamaxPlayground', timeout=10000)
                    btn_vis = pg.locator('#pgFsToggleBtn').is_visible()
                    pg.evaluate('() => window.OllamaxPlayground.setFullscreenChat(true)')
                    pg.wait_for_timeout(80)
                    m = pg.evaluate('''() => {
                      const st = document.querySelector('.pg-stage').getBoundingClientRect();
                      const inp = document.getElementById('pgInput').getBoundingClientRect();
                      const snd = document.getElementById('pgSendBtn').getBoundingClientRect();
                      return { stW: st.width, stH: st.height, stX: st.x, stY: st.y,
                               iw: inp.width, ih: inp.height, ir: inp.right,
                               sndR: snd.right, sndB: snd.bottom,
                               vw: innerWidth, vh: innerHeight,
                               docOver: document.documentElement.scrollWidth > innerWidth + 1 };
                    }''')
                    ok = (btn_vis and abs(m['stW'] - w) <= 1.5 and abs(m['stH'] - h) <= 1.5 and abs(m['stX']) < 1 and abs(m['stY']) < 1
                          and m['iw'] >= 180 and m['ih'] >= 55 and m['ir'] <= w + 1 and m['sndR'] <= w + 1 and m['sndB'] <= h + 1 and not m['docOver'])
                    if w == 360:
                        m['enCjk'] = (pg.evaluate('() => { window.OllamaxI18n.set("en"); return null; }') or pg.evaluate('(' + CJK_SCAN + ')("#playground", "")'))
                        ok = ok and m['enCjk'] == 0
                        pg.evaluate('() => window.OllamaxI18n.set("zh")')
                    if w <= 380:
                        bar = pg.evaluate('''() => {
                          const ids = ['pgAttachBtn', 'pgQuickModelBtn', 'pgQuickThinkBtn', 'pgMaxTokens'];
                          const rects = ids.map(id => document.getElementById(id).getBoundingClientRect());
                          const tops = rects.map(r => Math.round(r.top));
                          const snd = document.getElementById('pgSendBtn').getBoundingClientRect();
                          const c1 = (rects[0].top + rects[0].bottom) / 2;
                          return { tops: tops, spread: Math.max(...tops) - Math.min(...tops), rightMax: Math.max(...rects.map(r => r.right)), sndCenterOff: Math.abs((snd.top + snd.bottom) / 2 - c1), vw: innerWidth };
                        }''')
                        bar_ok = bar['spread'] <= 2 and bar['rightMax'] <= w + 1 and bar['sndCenterOff'] <= 4
                        narrow_bar_checks.append({'w': w, 'ok': bar_ok, **bar})
                    if not ok:
                        sweep_ok = False
                    sweep_detail.append({'size': f'{w}x{h}', 'ok': bool(ok), 'iw': round(m['iw']), 'm': m if not ok else None})
                    pg.evaluate('() => window.OllamaxPlayground.setFullscreenChat(false)')
                R.check('Fullscreen sweep across 8 viewports (320..2560px): exact coverage, usable input/send, zero overflow, EN clean',
                        sweep_ok, sweep_detail)
                R.check('Fullscreen composer toolbar keeps all 4 controls on one row aligned with Send at 320px and 360px',
                        len(narrow_bar_checks) == 2 and all(x['ok'] for x in narrow_bar_checks), narrow_bar_checks)

                # ---------- D. Blueprint plugin philosophy & DeepSeek Harness credit ----------
                pg.set_viewport_size({'width': 1440, 'height': 900})
                ctx2 = browser.new_context(viewport={'width': 1440, 'height': 900}, locale='zh-CN')
                ctx2.route('https://api.github.com/**', lambda r: r.fulfill(status=200, content_type='application/json', body='[]'))
                bp = R.attach(ctx2.new_page())
                bp_errors = []
                bp.on('pageerror', lambda e: bp_errors.append(str(e)))
                ext_reqs = []
                bp.on('request', lambda r: ext_reqs.append(r.url) if r.url.startswith('http') and base not in r.url and '127.0.0.1' not in r.url and 'localhost' not in r.url and not r.url.startswith('https://api.github.com/') else None)
                bp.goto(base + '/blueprint.html', wait_until='domcontentloaded')
                bp.wait_for_timeout(350)
                R.check('Blueprint makes zero external asset/CDN requests on load (GitHub commits API stubbed offline)', len(ext_reqs) == 0, ext_reqs)

                scripts = bp.evaluate('() => Array.from(document.scripts).map(s => s.src.split("/").pop()).filter(Boolean)')
                R.check('Blueprint loads only site + blueprint JS bundles (never heavy playground controller)',
                        any(s.startswith('site.') for s in scripts) and any(s.startswith('blueprint.') for s in scripts) and not any('playground' in s for s in scripts), scripts)

                bp.locator('#plugin-philosophy').scroll_into_view_if_needed()
                bp.wait_for_timeout(150)
                cred = bp.evaluate('''() => {
                  const links = Array.from(document.querySelectorAll('#plugin-philosophy a.dshp-link'));
                  return {
                    title: document.getElementById('dshpTitle').textContent,
                    hrefs: links.map(a => a.href),
                    rels: links.map(a => a.rel),
                    targets: links.map(a => a.target),
                    dashed: links.every(a => getComputedStyle(a).textDecorationLine.includes('underline') && getComputedStyle(a).textDecorationStyle === 'dashed')
                  };
                }''')
                R.check('DeepSeek Harness & Cordis credit links exist with dashed underline and safe rel/target',
                        any('deepseek.com/harness' in h for h in cred['hrefs']) and any('cordiverse/cordis' in h for h in cred['hrefs'])
                        and all('noopener' in r and 'noreferrer' in r for r in cred['rels']) and all(t == '_blank' for t in cred['targets']) and cred['dashed'] is True, cred)

                # Slot switch to localhttp
                bp.locator('[data-dshp-slot="localhttp"]').click()
                bp.wait_for_timeout(120)
                s1 = bp.evaluate('''() => ({
                  active: document.querySelector('.dshp-slot.is-active').getAttribute('data-dshp-slot'),
                  cardAccentBlue: document.getElementById('dshpCard').classList.contains('accent-blue'),
                  title: document.getElementById('dshpWinTitle').textContent,
                  v2: document.getElementById('dshpSpecV2').textContent,
                  href: document.getElementById('dshpTryLink').getAttribute('href')
                })''')
                R.check('Clicking Local OpenAI slot updates active state, blue accent, specs and CTA deep link',
                        s1['active'] == 'localhttp' and s1['cardAccentBlue'] is True and s1['title'] == 'slot://localhttp.bridge'
                        and '11434' in s1['v2'] and 'engine=localhttp' in s1['href'], s1)

                # Hot-unplug demo -> real transform gap -> plug back
                bp.locator('#dshpUnplugBtn').click()
                bp.wait_for_function('''() => {
                  const t = getComputedStyle(document.querySelector('.dshp-plug-part')).transform;
                  const m = t.match(/matrix\\(([^)]+)\\)/);
                  const tx = m ? parseFloat(m[1].split(',')[4]) : 0;
                  return document.getElementById('dshpWindow').classList.contains('is-unplugged') && Math.abs(tx + 30) < 1.5;
                }''', timeout=5000)
                un = bp.evaluate('''() => {
                  const t = getComputedStyle(document.querySelector('.dshp-plug-part')).transform;
                  const m = t.match(/matrix\\(([^)]+)\\)/);
                  const tx = m ? parseFloat(m[1].split(',')[4]) : 0;
                  return {
                    cls: document.getElementById('dshpWindow').classList.contains('is-unplugged'),
                    cardCls: document.getElementById('dshpCard').classList.contains('is-unplugged'),
                    badge: document.getElementById('dshpPlugBadge').textContent,
                    pressed: document.getElementById('dshpUnplugBtn').getAttribute('aria-pressed'),
                    tx: tx
                  };
                }''')
                R.check('Unplug button pulls SVG plug out by ~30px and marks slot standby',
                        un['cls'] is True and un['cardCls'] is True and un['badge'] == '已拔出' and un['pressed'] == 'true' and abs(un['tx'] + 30) < 1.5, un)

                bp.locator('#dshpUnplugBtn').click()
                bp.wait_for_function('''() => {
                  const t = getComputedStyle(document.querySelector('.dshp-plug-part')).transform;
                  const m = t.match(/matrix\\(([^)]+)\\)/);
                  const tx = m ? parseFloat(m[1].split(',')[4]) : 0;
                  return !document.getElementById('dshpWindow').classList.contains('is-unplugged') && Math.abs(tx) < 1.5;
                }''', timeout=5000)
                re = bp.evaluate('''() => {
                  const t = getComputedStyle(document.querySelector('.dshp-plug-part')).transform;
                  const m = t.match(/matrix\\(([^)]+)\\)/);
                  const tx = m ? parseFloat(m[1].split(',')[4]) : 0;
                  return { unplugged: document.getElementById('dshpWindow').classList.contains('is-unplugged'),
                           badge: document.getElementById('dshpPlugBadge').textContent, tx: tx };
                }''')
                R.check('Plug back restores flush connection transform and connected badge',
                        re['unplugged'] is False and re['badge'] == '已插入' and abs(re['tx']) < 1.5, re)

                # Builtin slot then real CTA cross-page navigation
                bp.locator('[data-dshp-slot="builtin"]').click()
                bp.wait_for_timeout(100)
                s2 = bp.evaluate('''() => ({
                  green: document.getElementById('dshpCard').classList.contains('accent-green'),
                  v1: document.getElementById('dshpSpecV1').textContent,
                  href: document.getElementById('dshpTryLink').getAttribute('href')
                })''')
                R.check('Builtin slot switches to green accent, Prompt API runtime spec and builtin deep link',
                        s2['green'] is True and 'LanguageModel' in s2['v1'] and 'engine=builtin' in s2['href'] and 'fs=1' in s2['href'], s2)

                bp.locator('#dshpTryLink').click()
                bp.wait_for_url('**/playground.html?engine=builtin&fs=1', timeout=10000)
                bp.wait_for_function('() => !!window.OllamaxPlayground', timeout=10000)
                handoff = bp.evaluate('''() => ({ mode: window.OllamaxPlayground.getState().mode, fs: window.OllamaxPlayground.getState().fullscreenChat })''')
                R.check('Clicking Blueprint CTA navigates to playground in builtin engine fullscreen mode',
                        handoff['mode'] == 'builtin' and handoff['fs'] is True, handoff)

                # Blueprint EN i18n & dark/light & responsive widths
                bp.goto(base + '/blueprint.html', wait_until='domcontentloaded')
                bp.evaluate('() => window.OllamaxI18n.set("en")')
                bp.locator('#plugin-philosophy').scroll_into_view_if_needed()
                bp.locator('#dshpUnplugBtn').click()
                bp.wait_for_timeout(80)
                bp_en_un = bp.evaluate('''() => ({ txt: document.getElementById('dshpUnplugText').textContent, badge: document.getElementById('dshpPlugBadge').textContent })''')
                bp_en_cjk = bp.evaluate('(' + CJK_SCAN + ')("#plugin-philosophy", ".cm-list, #commitList")')
                R.check('Blueprint plugin section translates to EN dynamically with zero CJK leaks',
                        bp_en_un['txt'] == 'Plug back into slot' and bp_en_un['badge'] == 'Unplugged' and bp_en_cjk == 0,
                        {'state': bp_en_un, 'cjk': bp_en_cjk})
                bp.locator('#dshpUnplugBtn').click()

                bp.evaluate('() => { window.OllamaxI18n.set("zh"); window.OllamaxTheme.set("dark"); }')
                bp.wait_for_timeout(100)
                bp_dark_bg = bp.evaluate('() => getComputedStyle(document.getElementById("dshpCard")).backgroundColor')
                bp.evaluate('() => window.OllamaxTheme.set("light")')
                bp_light_bg = bp.evaluate('() => getComputedStyle(document.getElementById("dshpCard")).backgroundColor')
                R.check('Blueprint plugin card switches background cleanly between dark and light themes',
                        bp_dark_bg != bp_light_bg, {'dark': bp_dark_bg, 'light': bp_light_bg})

                bp_resp_ok = True
                bp_resp_bad = []
                for w, h in [(320, 640), (360, 800), (768, 900), (1024, 800), (1440, 900), (2560, 1200)]:
                    bp.set_viewport_size({'width': w, 'height': h})
                    bp.locator('#plugin-philosophy').scroll_into_view_if_needed()
                    m = bp.evaluate('''() => {
                      const c = document.getElementById('dshpCard').getBoundingClientRect();
                      const u = document.getElementById('dshpUnplugBtn').getBoundingClientRect();
                      return { docOver: document.documentElement.scrollWidth > innerWidth + 1,
                               cr: c.right, cw: c.width, ur: u.right, vw: innerWidth };
                    }''')
                    if m['docOver'] or m['cr'] > w + 1 or m['cw'] < 180 or m['ur'] > w + 1:
                        bp_resp_ok = False
                        bp_resp_bad.append({'w': w, 'm': m})
                R.check('Blueprint plugin card stays overflow-free and controls inside viewport at 320..2560px',
                        bp_resp_ok, bp_resp_bad)

                R.check('Zero uncaught JS page errors in Playground and Blueprint flows',
                        len(errors) == 0 and len(bp_errors) == 0, {'playground': errors[:3], 'blueprint': bp_errors[:3]})
                ctx2.close()
                ctx.close()
            finally:
                browser.close()


R.run(body)
sys.exit(R.finish())
