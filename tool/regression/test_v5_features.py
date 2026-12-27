# -*- coding: utf-8 -*-
"""Multi-page feature regression: version alignment, decoupling, theme/i18n across pages, settings page, commits API, bfcache."""
import json, os, re, sys
from playwright.sync_api import sync_playwright

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'lib'))
from test_server import SiteState, start_server  # noqa: E402
from e2e_base import CHROMIUM as BROWSER_PATH  # noqa: E402

ROOT = os.environ.get('OLLAMAX_ROOT') or os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DIST = os.path.join(ROOT, 'dist')
CUR_TAG = json.load(open(os.path.join(DIST, 'version.json'), encoding='utf-8'))['tag']

srv = start_server(SiteState())
BASE = srv.base_url + '/'
# BROWSER_PATH resolved cross-platform in tool/lib/e2e_base.py

PASS, FAIL = [], []
def check(cond, name, detail=''):
    if cond:
        PASS.append(name)
    else:
        FAIL.append((name, str(detail)))
        print(f'  FAIL: {name} | {str(detail)[:400]}')

try:
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=BROWSER_PATH, args=['--no-sandbox'])
        ctx = browser.new_context(viewport={'width': 1280, 'height': 860}, locale='zh-CN')
        pg = ctx.new_page()

        # =================================================================
        print('=== Group 1: Dual-track web version, installer tag integrity & page/bundle decoupling ===')
        api_hits = []
        def gh_route_ok(route):
            api_hits.append(route.request.url)
            items = [{
                'sha': f'abcdef{i:07x}',
                'html_url': f'https://github.com/ollamax/ollamax/commit/abcdef{i:07x}',
                'commit': {'message': f'feat(core): live commit #{i}\n\nbody detail', 'author': {'date': '2026-12-24T08:00:00Z', 'name': 'dev'}}
            } for i in range(10)]
            route.fulfill(status=200, content_type='application/json', body=json.dumps(items))
        pg.route(re.compile(r'^https://api\.github\.com/repos/ollamax/ollamax/commits'), gh_route_ok)

        pg.goto(BASE + 'index.html', wait_until='domcontentloaded')
        pg.wait_for_timeout(2800)
        g1 = pg.evaluate("""() => ({
          appVer: document.documentElement.getAttribute('data-app-version'),
          webVer: document.documentElement.getAttribute('data-web-version'),
          webSeq: document.documentElement.getAttribute('data-web-seq'),
          hasRelLogic: typeof window.OllamaxReleaseLogic !== 'undefined',
          ftrHashHref: (document.getElementById('ftrBuildHash') || {}).getAttribute('href') || '',
          buildId: document.documentElement.getAttribute('data-build-id'),
          text: document.body.innerText,
          hrefs: [...document.querySelectorAll('a[href*="releases"]')].map(a => a.getAttribute('href')),
          pillTxt: (document.getElementById('buildPillText') || {}).textContent || '',
          homeCmCount: document.querySelectorAll('#homeCommitList .home-cm-row').length,
          hasCommitsSec: !!document.getElementById('commits'),
          hasCommitList: !!document.getElementById('commitList'),
          hasCommitsApi: typeof window.OllamaxCommits !== 'undefined',
          hasPgApi: typeof window.OllamaxPlayground !== 'undefined',
          hasSettingsApi: typeof window.OllamaxSettings !== 'undefined',
          scripts: [...document.querySelectorAll('script[src]')].map(s => s.getAttribute('src'))
        })""")
        gh_hrefs = [h for h in g1['hrefs'] if h.startswith('https://github.com/')]
        check(g1['appVer'] == CUR_TAG and len(gh_hrefs) >= 1 and all('/releases/' in h and CUR_TAG in h and '-web.' not in h for h in gh_hrefs),
              f'installer baseline data-app-version & GitHub Release links stay pure {CUR_TAG} (never polluted by -web.X)', gh_hrefs)
        wv = g1['webVer'] or ''
        ws = g1['webSeq'] or ''
        wv_ok = bool(re.fullmatch(r'v\d+\.\d+\.\d+(?:\.\d+)?-beta\d+(?:\.\d+)?-web\.[1-9]\d*', wv)) and ws.isdigit() and wv == f'{CUR_TAG}-web.{ws}'
        check(wv_ok and g1['pillTxt'] == wv and 'ollamax-web-version/v1' not in g1['text'] and not re.search(r'\bv4\.1\.0\b', g1['text']),
              'index.html dual-track webVersion (data-web-version + footer pill) matches tag-web.<int>', (wv, ws, g1['pillTxt']))
        check(g1['ftrHashHref'] == 'releases.html?q=' + g1['buildId'],
              'footer short hash link points directly to releases.html?q=<own page build hash>', g1['ftrHashHref'])
        check(g1['homeCmCount'] == 3, 'index.html renders 3 snapshot commits strip without #commits section', g1['homeCmCount'])
        check(g1['hasCommitsSec'] is False and g1['hasCommitList'] is False and g1['hasCommitsApi'] is False and g1['hasPgApi'] is False and g1['hasSettingsApi'] is False and not g1['hasRelLogic'],
              'Home page DOM is decoupled: NO commits, playground, settings, or releases lookup module loaded')
        check(not any('playground.' in s or 'blueprint.' in s or 'settings.' in s or 'releases.' in s for s in g1['scripts']) and any('site.' in s for s in g1['scripts']),
              'index.html loads ONLY shared site bundle (not playground/blueprint/settings/releases bundles)', g1['scripts'])
        check(len(api_hits) == 0, 'index.html stays silent on GitHub API during initial load (zero background API traffic)', api_hits)

        # Canonical SVG viewBox preserved in built HTML sources
        all_html = ''.join(open(os.path.join(DIST, f), encoding='utf-8').read() for f in os.listdir(DIST) if f.endswith('.html'))
        vb_count = len(re.findall(r'<svg[^>]*\bviewBox=', all_html))
        check(vb_count >= 40, f'canonical SVG viewBox attribute preserved in built HTML (count={vb_count})', vb_count)

        # Blueprint page owns full #commits section and syncs with GitHub API
        api_hits.clear()
        pg.goto(BASE + 'blueprint.html', wait_until='domcontentloaded')
        pg.wait_for_timeout(1600)
        g1b = pg.evaluate("""() => ({
          hasCommits: !!document.getElementById('commits'),
          cmCount: document.querySelectorAll('#commitList .cm-item').length,
          hasCommitsApi: typeof window.OllamaxCommits !== 'undefined',
          src: window.OllamaxCommits ? window.OllamaxCommits.state.source : null,
          scripts: [...document.querySelectorAll('script[src]')].map(s => s.getAttribute('src'))
        })""")
        check(g1b['hasCommits'] and g1b['cmCount'] == 10 and g1b['hasCommitsApi'] and g1b['src'] == 'live', 'blueprint.html renders #commits (10 items) and syncs live GitHub commits', g1b)
        check(len(api_hits) == 1 and 'sha=main' in api_hits[0] and 'per_page=10' in api_hits[0], 'blueprint.html issues exactly one sha=main&per_page=10 API call on load', api_hits)
        check(any('blueprint.' in s for s in g1b['scripts']) and not any('playground.' in s for s in g1b['scripts']), 'blueprint.html loads blueprint bundle only (no playground bundle)', g1b['scripts'])

        # =================================================================
        print('=== Group 2: Theme modes & cross-page persistence & settings radio cards ===')
        pg.goto(BASE + 'index.html', wait_until='domcontentloaded')
        pg.evaluate("() => OllamaxTheme.set('light')")
        th_light = pg.evaluate("() => [OllamaxTheme.getMode(), document.documentElement.getAttribute('data-theme'), localStorage.getItem('ollamax-theme'), getComputedStyle(document.body).backgroundColor]")
        check(th_light[0] == 'light' and th_light[1] == 'light' and th_light[2] == 'light' and th_light[3] != 'rgb(0, 0, 0)', 'light theme applied & persisted on index.html', th_light)
        pg.evaluate("() => OllamaxTheme.set('dark')")
        pg.wait_for_timeout(200)
        th_dark = pg.evaluate("() => [OllamaxTheme.getMode(), document.documentElement.getAttribute('data-theme'), localStorage.getItem('ollamax-theme')]")
        check(th_dark == ['dark', 'dark', 'dark'], 'dark theme applied & persisted on index.html', th_dark)

        # Follow OS dark
        pg.evaluate("() => OllamaxTheme.set('system')")
        pg.emulate_media(color_scheme='dark')
        try:
            pg.wait_for_function("() => document.documentElement.getAttribute('data-theme') === 'dark'", timeout=3000)
        except Exception:
            pass
        sys_dark = pg.evaluate("() => [OllamaxTheme.getMode(), document.documentElement.getAttribute('data-theme'), matchMedia('(prefers-color-scheme: dark)').matches]")
        check(sys_dark[:2] == ['system', 'dark'] and sys_dark[2] is True, 'system mode follows OS prefers-color-scheme dark', sys_dark)
        pg.emulate_media(color_scheme='light')
        pg.wait_for_timeout(200)

        # Cross-page to settings.html -> radio cards synced -> click light -> persists to download.html
        pg.evaluate("() => OllamaxTheme.set('dark')")
        pg.goto(BASE + 'settings.html?pane=appearance', wait_until='domcontentloaded')
        pg.wait_for_timeout(150)
        r_dark = pg.evaluate("() => ({ checked: document.querySelector('[data-theme-opt=\"dark\"]').getAttribute('aria-checked'), on: document.querySelector('[data-theme-opt=\"dark\"]').classList.contains('on'), paneVis: !document.getElementById('setPane-appearance').hidden })")
        check(r_dark['checked'] == 'true' and r_dark['on'] and r_dark['paneVis'], 'settings.html reflects dark theme radio card & ?pane=appearance deep link', r_dark)
        pg.click('[data-theme-opt="light"]')
        pg.wait_for_timeout(120)
        pg.goto(BASE + 'download.html', wait_until='domcontentloaded')
        cross_th = pg.evaluate("() => [OllamaxTheme.getMode(), document.documentElement.getAttribute('data-theme'), localStorage.getItem('ollamax-theme')]")
        check(cross_th == ['light', 'light', 'light'], 'theme chosen on settings.html persists across navigation to download.html', cross_th)

        # Topbar #themeBtn works on pages without settings module
        pg.click('#themeBtn')
        pg.wait_for_timeout(150)
        t_after_btn = pg.evaluate("() => OllamaxTheme.getTheme()")
        check(t_after_btn != 'light' or pg.evaluate("() => OllamaxTheme.getMode()") != 'light', '#themeBtn in shared header toggles theme on download.html', t_after_btn)
        pg.evaluate("() => OllamaxTheme.set('light')")

        # =================================================================
        print('=== Group 3: Full-site i18n across pages, zero CJK leak, SVG lettering ===')
        pg.goto(BASE + 'index.html', wait_until='domcontentloaded')
        pg.evaluate("() => { OllamaxTheme.set('light'); OllamaxI18n.set('zh'); }")
        hero_zh = pg.evaluate("() => document.getElementById('heroTitle').textContent")
        # Workbench language toggle syncs global i18n
        pg.click('#langEn')
        pg.wait_for_timeout(200)
        en_home = pg.evaluate("""() => ({
          lang: document.documentElement.lang,
          mode: OllamaxI18n.lang,
          hero: document.getElementById('heroTitle').textContent,
          heroEn: document.getElementById('heroTitle').getAttribute('data-en'),
          ph: document.getElementById('chatInput').placeholder,
          enOn: document.getElementById('langEn').classList.contains('on'),
          zhOn: document.getElementById('langZh').classList.contains('on'),
          ls: localStorage.getItem('ollamax-lang'),
          quickTxt: document.getElementById('langQuickTxt').textContent
        })""")
        check(en_home['mode'] == 'en' and en_home['lang'] == 'en' and en_home['hero'] == en_home['heroEn'] and en_home['hero'] != hero_zh, 'switching to English updates html lang & hero to data-en text', en_home)
        check(bool(en_home['ph']) and en_home['enOn'] and not en_home['zhOn'] and en_home['ls'] == 'en', 'workbench #langEn active state, input placeholder English & localStorage persisted', en_home['ph'])
        check(en_home['quickTxt'] == '中', 'topbar quick-lang label switches to 中 when in English mode', en_home['quickTxt'])

        # English mode CJK residue walker on index.html (exclude non-lang, brand proper nouns, toggle label)
        cjk_left = pg.evaluate("""() => {
          const bad = [];
          const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          while (walker.nextNode()) {
            const t = walker.currentNode;
            const p = t.parentElement;
            if (!p) continue;
            if (p.closest('script, style, noscript, code, pre, svg, [data-nolang], #langQuickBtn, #langZh, #langEn')) continue;
            const cs = getComputedStyle(p);
            const r = p.getBoundingClientRect();
            if (cs.display === 'none' || cs.visibility === 'hidden' || r.width === 0) continue;
            const m = t.textContent.match(/[\\u4e00-\\u9fff]+/g);
            if (m) for (const s of m) {
              if (s === '中' && p.closest('button')) continue;
              bad.push(p.tagName + '.' + String(p.className).slice(0,30) + ': ' + s);
            }
          }
          return bad.slice(0, 12);
        }""")
        check(len(cjk_left) == 0, 'English mode on index.html has ZERO untranslated CJK text nodes visible', cjk_left)

        # Topbar #langQuickBtn round trip -> then English persists to brand.html & playground.html
        pg.click('#langQuickBtn'); pg.wait_for_timeout(120)
        l_after_q1 = pg.evaluate("() => OllamaxI18n.lang")
        pg.click('#langQuickBtn'); pg.wait_for_timeout(120)
        l_after_q2 = pg.evaluate("() => OllamaxI18n.lang")
        check(l_after_q1 == 'zh' and l_after_q2 == 'en', '#langQuickBtn toggles zh <-> en reliably', (l_after_q1, l_after_q2))

        pg.goto(BASE + 'brand.html', wait_until='domcontentloaded')
        b_en = pg.evaluate("""() => {
          const nodes = [...document.querySelectorAll('#manifesto [data-en]')].slice(0, 40);
          const mismatched = nodes.filter(e => e.textContent !== e.getAttribute('data-en')).map(e => e.textContent.slice(0, 30));
          const texts = [...document.querySelectorAll('#manifesto svg text')].map(t => t.textContent.trim()).filter(Boolean);
          return { lang: OllamaxI18n.lang, mismatched, svgTexts: texts.length, sampleFonts: [...new Set([...document.querySelectorAll('#manifesto svg text')].map(t => getComputedStyle(t).fontFamily))] };
        }""")
        check(b_en['lang'] == 'en' and len(b_en['mismatched']) == 0, 'brand.html English mode applies all #manifesto data-en strings accurately', b_en['mismatched'])
        check(b_en['svgTexts'] >= 10, f'brand.html SVG hand-lettering text nodes present & rendered ({b_en["svgTexts"]})')

        # Settings page language radio cards in English
        pg.goto(BASE + 'settings.html?pane=appearance', wait_until='domcontentloaded')
        s_en = pg.evaluate("() => ({ enChecked: document.querySelector('[data-lang-opt=\"en\"]').getAttribute('aria-checked'), cur: document.getElementById('setLangCur').textContent })")
        check(s_en['enChecked'] == 'true', 'settings.html marks English language radio card checked in English mode', s_en)
        pg.click('[data-lang-opt="zh"]')
        pg.wait_for_timeout(120)
        pg.goto(BASE + 'index.html', wait_until='domcontentloaded')
        zh_back = pg.evaluate("() => ({ lang: document.documentElement.lang, mode: OllamaxI18n.lang, hero: document.getElementById('heroTitle').textContent })")
        check(zh_back['mode'] == 'zh' and zh_back['lang'].startswith('zh') and zh_back['hero'] == hero_zh, 'switching back to Chinese on settings.html restores Chinese on index.html', zh_back)

        # Follow OS locale on fresh contexts (no stored preference)
        for loc, exp_mode in [('en-US', 'en'), ('zh-CN', 'zh'), ('zh-TW', 'zh')]:
            c_sys = browser.new_context(locale=loc, viewport={'width': 1100, 'height': 800})
            psys = c_sys.new_page()
            psys.goto(BASE + 'index.html', wait_until='domcontentloaded')
            got_mode = psys.evaluate("() => OllamaxI18n.lang")
            check(got_mode == exp_mode, f'fresh visit with browser locale={loc} auto-selects language mode {exp_mode}', got_mode)
            c_sys.close()

        # =================================================================
        print('=== Group 4: Settings page cross-page routing, keyboard, scroll restore, 2-step resets, file:// ===')
        pg.goto(BASE + 'brand.html#origin', wait_until='domcontentloaded')
        pg.wait_for_timeout(500)
        scroll_before = pg.evaluate("""() => {
          document.documentElement.style.scrollBehavior = 'auto';
          const el = document.getElementById('origin');
          window.scrollTo(0, el.getBoundingClientRect().top + window.pageYOffset - 70 + 60);
          return window.pageYOffset;
        }""")
        pg.wait_for_timeout(120)
        scroll_before = pg.evaluate("() => window.pageYOffset")
        pg.keyboard.press('Control+,')
        pg.wait_for_url('**/settings.html**', timeout=6000)
        pg.wait_for_timeout(250)
        st_open = pg.evaluate("""() => ({
          path: location.pathname,
          settingsVis: (() => { const s = document.getElementById('settings'); const r = s.getBoundingClientRect(); return r.width > 10 && r.height > 10 && getComputedStyle(s).display !== 'none'; })(),
          bodyIsSettings: document.body.classList.contains('is-settings'),
          mainDisplay: getComputedStyle(document.querySelector('main#top')).display
        })""")
        check(st_open['path'].endswith('/settings.html') and st_open['settingsVis'] and not st_open['bodyIsSettings'] and st_open['mainDisplay'] != 'none',
              'Ctrl+, from brand.html#origin navigates to standalone settings.html cleanly', st_open)

        pg.focus('#setTab-appearance')
        pg.keyboard.press('ArrowRight')
        pg.wait_for_timeout(120)
        k_pane = pg.evaluate("() => ({ sel: document.querySelector('#setTab-version').getAttribute('aria-selected'), vis: !document.getElementById('setPane-version').hidden })")
        check(k_pane['sel'] == 'true' and k_pane['vis'], 'ArrowRight on settings tablist switches to version pane', k_pane)

        pg.keyboard.press('Escape')
        pg.wait_for_url('**/brand.html**', timeout=6000)
        pg.wait_for_timeout(900)
        back_state = pg.evaluate("() => ({ path: location.pathname, y: window.pageYOffset, hash: location.hash })")
        check(back_state['path'].endswith('/brand.html') and abs(back_state['y'] - scroll_before) < 100,
              f'Escape from settings.html returns to brand.html and restores scroll position (before={scroll_before:.0f}, after={back_state["y"]:.0f})', back_state)

        # Gear link -> settings.html -> browser go_back() -> returns to source page
        pg.goto(BASE + 'download.html', wait_until='domcontentloaded')
        pg.click('#settingsBtn')
        pg.wait_for_url('**/settings.html**', timeout=6000)
        pg.go_back(wait_until='domcontentloaded')
        pg.wait_for_timeout(200)
        check(pg.evaluate("() => location.pathname.endsWith('/download.html') && typeof OllamaxSettings === 'undefined'"), 'gear link enters settings.html and browser Back returns to download.html (no settings bundle on source page)')

        # Pane memory vs explicit ?pane= override
        pg.click('#settingsBtn')
        pg.wait_for_url('**/settings.html**', timeout=6000)
        pg.click('#setTab-storage'); pg.wait_for_timeout(100)
        pg.goto(BASE + 'settings.html', wait_until='domcontentloaded'); pg.wait_for_timeout(100)
        mem_pane = pg.evaluate("() => [localStorage.getItem('ollamax-set-pane'), document.getElementById('setPane-storage').hidden === false]")
        check(mem_pane == ['storage', True], 'settings.html remembers last active pane (storage) when opened without ?pane=', mem_pane)
        pg.goto(BASE + 'settings.html?pane=version', wait_until='domcontentloaded'); pg.wait_for_timeout(100)
        ov_pane = pg.evaluate("() => !document.getElementById('setPane-version').hidden")
        check(ov_pane, 'explicit ?pane=version URL deep link overrides remembered pane preference', ov_pane)

        # Footer #buildPill navigates to settings.html?pane=version
        pg.goto(BASE + 'download.html', wait_until='domcontentloaded')
        pg.click('#buildPill')
        pg.wait_for_url('**/settings.html?pane=version**', timeout=6000)
        pg.wait_for_timeout(120)
        check(pg.evaluate("() => !document.getElementById('setPane-version').hidden"), 'footer version pill on download.html opens settings.html?pane=version')

        # Two-step reset to defaults: first click arms only (no data loss), second confirms
        pg.goto(BASE + 'settings.html?pane=storage', wait_until='domcontentloaded')
        pg.evaluate("() => { OllamaxTheme.set('dark'); OllamaxI18n.set('en'); }")
        pg.click('#setResetPrefsBtn')
        pg.wait_for_timeout(100)
        arm1 = pg.evaluate("() => ({ armed: document.getElementById('setResetPrefsBtn').classList.contains('armed'), theme: localStorage.getItem('ollamax-theme'), lang: localStorage.getItem('ollamax-lang') })")
        check(arm1['armed'] and arm1['theme'] == 'dark' and arm1['lang'] == 'en', 'first click on Reset to default only arms confirmation without erasing preferences', arm1)
        pg.click('#setResetPrefsBtn')
        pg.wait_for_timeout(250)
        after_reset = pg.evaluate("() => [OllamaxTheme.getMode(), OllamaxI18n.mode, localStorage.getItem('ollamax-theme'), localStorage.getItem('ollamax-lang')]")
        check(after_reset[0] == 'system' and after_reset[1] == 'system' and after_reset[2] in (None, 'system') and after_reset[3] in (None, 'system'),
              'second click confirms reset -> restores system theme & system language mode', after_reset)

        # file:// standalone settings.html offline open
        ext_req = []
        c_file = browser.new_context(viewport={'width': 1280, 'height': 860})
        pf = c_file.new_page()
        pf.on('request', lambda r: ext_req.append(r.url) if not r.url.startswith(('file:', 'data:', 'blob:')) else None)
        pf.goto('file://' + os.path.join(DIST, 'settings.html'), wait_until='domcontentloaded')
        pf.wait_for_timeout(400)
        f_state = pf.evaluate("() => ({ vis: (() => { const s = document.getElementById('settings'); const r = s.getBoundingClientRect(); return r.width > 50 && r.height > 50; })(), st: OllamaxUpdate.state.status, online: typeof OllamaxSettings !== 'undefined' })")
        check(f_state['vis'] and f_state['st'] == 'offline' and f_state['online'] and len(ext_req) == 0,
              'settings.html opened directly via file:// works offline, status offline, zero external requests', (f_state, ext_req[:3]))
        c_file.close()

        # =================================================================
        print('=== Group 5: GitHub commits API strategies on blueprint.html + home decoupling ===')
        def goto_bp(route_setup=None):
            if route_setup is not None:
                route_setup()
            pg.goto(BASE + 'blueprint.html', wait_until='domcontentloaded')
            pg.wait_for_timeout(1500)

        # 5.1 Live 200 + XSS inert + expand survives language switch
        def r_live():
            pg.unroute(re.compile(r'^https://api\.github\.com/repos/ollamax/ollamax/commits'))
            items = [
                {'sha': '1234567890abcdef', 'html_url': 'https://github.com/ollamax/ollamax/commit/1234567890abcdef', 'commit': {'message': 'feat: <img src=x onerror="window.__xss=1">安全提交标题测试用来验证两行截断是否正常工作在多页解耦架构下依然保持两行限制不被破坏', 'author': {'date': '2026-12-24T08:00:00Z', 'name': 'A'}}},
                {'sha': 'abcdef1234567890', 'html_url': 'https://github.com/ollamax/ollamax/commit/abcdef1234567890', 'commit': {'message': 'fix: second commit\n\ncommit body details here', 'author': {'date': '2026-12-23T08:00:00Z', 'name': 'B'}}},
            ]
            def _r_live(route):
                route.fulfill(status=200, content_type='application/json', body=json.dumps(items))
            pg.route(re.compile(r'^https://api\.github\.com/repos/ollamax/ollamax/commits'), _r_live)
        r_live()
        pg.goto(BASE + 'blueprint.html', wait_until='domcontentloaded')
        pg.wait_for_timeout(1500)
        xss = pg.evaluate("() => ({ xss: window.__xss || 0, imgs: document.querySelectorAll('#commitList img').length, firstText: (document.querySelector('#commitList .cm-item') || {innerText:''}).innerText })")
        check(xss['xss'] == 0 and xss['imgs'] == 0, 'commit messages rendered as inert text (no HTML/XSS injection)', xss)
        check(len(xss['firstText']) > 10, 'commit list populated from live API response on blueprint.html')

        # 5.2 Offline network abort -> snapshot/stale fallback with 10 items, no pageerror
        errs_before = []
        pg.on('pageerror', lambda e: errs_before.append(str(e)))
        ctx2 = browser.new_context(viewport={'width': 1280, 'height': 860})
        p2 = ctx2.new_page()
        pe2 = []
        p2.on('pageerror', lambda e: pe2.append(str(e)))
        p2.route(re.compile(r'^https://api\.github\.com/repos/ollamax/ollamax/commits'), lambda route: route.abort('failed'))
        p2.goto(BASE + 'blueprint.html', wait_until='domcontentloaded')
        p2.wait_for_timeout(1800)
        s_fb = p2.evaluate("() => ({ src: window.OllamaxCommits.state.source, n: document.querySelectorAll('#commitList .cm-item').length, statusTxt: document.getElementById('cmStatus').textContent })")
        check(s_fb['n'] == 10 and s_fb['src'] in ('snapshot', 'stale', 'cache', 'ratelimit') and len(pe2) == 0,
              'network failure on blueprint.html falls back to 10 cached/snapshot commits without JS crash', (s_fb, pe2))
        ctx2.close()

        # 5.3 HTTP 403 rate limit -> ratelimit state & keeps snapshot items
        def make_fulfill(status_code, payload):
            def _h(route):
                route.fulfill(status=int(status_code), content_type='application/json', body=payload, headers={'x-ratelimit-remaining': '0', 'retry-after': '60'})
            return _h

        ctx3 = browser.new_context(viewport={'width': 1280, 'height': 860})
        p3 = ctx3.new_page()
        p3.route(re.compile(r'^https://api\.github\.com/repos/ollamax/ollamax/commits'), make_fulfill(403, '{"message":"API rate limit exceeded"}'))
        p3.goto(BASE + 'blueprint.html', wait_until='domcontentloaded')
        p3.wait_for_timeout(1800)
        s_rl = p3.evaluate("() => ({ src: window.OllamaxCommits.state.source, n: document.querySelectorAll('#commitList .cm-item').length, txt: document.getElementById('cmStatus').textContent })")
        check(s_rl['n'] == 10 and len(s_rl['txt']) > 0, 'HTTP 403 rate limit on blueprint.html keeps 10 snapshot items visible with status note', s_rl)
        ctx3.close()

        # 5.4 HTTP 500 -> fallback, non-array JSON -> fallback, 429 rate limit -> fallback
        for code, body in [(500, '{"message":"Internal Server Error"}'), (200, '{"not":"an array"}'), (429, '{"message":"Too Many Requests"}')]:
            c_tmp = browser.new_context(viewport={'width': 1280, 'height': 860})
            pt = c_tmp.new_page()
            pt.route(re.compile(r'^https://api\.github\.com/repos/ollamax/ollamax/commits'), make_fulfill(code, body))
            pt.goto(BASE + 'blueprint.html', wait_until='domcontentloaded')
            pt.wait_for_timeout(1800)
            n = pt.evaluate("() => document.querySelectorAll('#commitList .cm-item').length")
            check(n == 10, f'API response status={code} rate-limit/error/invalid payload falls back to 10 snapshot commits on blueprint.html', n)
            c_tmp.close()

        # 5.5 Unroute on main pg for cleanliness
        pg.unroute(re.compile(r'^https://api\.github\.com/repos/ollamax/ollamax/commits'))

        # =================================================================
        print('=== Group 6: Cross-page back-forward navigation preserves theme & language ===')
        pg.goto(BASE + 'index.html', wait_until='domcontentloaded')
        pg.evaluate("() => { OllamaxTheme.set('dark'); OllamaxI18n.set('en'); }")
        pg.click('ul.gnav-links a.gnav-link[href="brand.html"]')
        pg.wait_for_load_state('domcontentloaded')
        on_brand = pg.evaluate("() => document.documentElement.getAttribute('data-page')")
        pg.go_back(wait_until='domcontentloaded')
        pg.wait_for_timeout(200)
        bf = pg.evaluate("() => [document.documentElement.getAttribute('data-page'), OllamaxTheme.getTheme(), OllamaxI18n.lang, document.getElementById('heroTitle').textContent === document.getElementById('heroTitle').getAttribute('data-en')]")
        check(on_brand == 'brand' and bf[0] == 'home' and bf[1] == 'dark' and bf[2] == 'en' and bf[3] is True,
              'cross-page nav to brand.html then browser Back preserves dark theme, English language and hero translation', (on_brand, bf))

        ctx.close()
        browser.close()
except Exception as _exc:
    import traceback
    traceback.print_exc()
    FAIL.append(('unexpected_exception', repr(_exc)))
finally:
    srv.stop()

out = {'pass': len(PASS), 'fail': len(FAIL), 'passed': len(PASS), 'failed': len(FAIL), 'failures': FAIL, 'passNames': PASS, 'total_checks': len(PASS) + len(FAIL)}
os.makedirs(os.path.join(ROOT, 'tool/reports'), exist_ok=True)
json.dump(out, open(os.path.join(ROOT, 'tool/reports/result_features.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
print(f'\nFEATURES RESULT: PASS={len(PASS)} FAIL={len(FAIL)}')
sys.exit(1 if FAIL else 0)
