# -*- coding: utf-8 -*-
import json, time, re, threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from playwright.sync_api import sync_playwright

import os
HTML_PATH = os.environ.get('OLLAMAX_LEGACY_HTML') or os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), 'ollamax-web-preview-latest.html')
HTML_BYTES = open(HTML_PATH, 'rb').read()
PAGE_HTML = HTML_BYTES.decode('utf-8')
m = re.search(r'data-build-id="([0-9a-f]{16})"', PAGE_HTML)
BUILD_ID = m.group(1)

PASS, FAIL = [], []

def check(cond, name, detail=''):
    if cond:
        PASS.append(name)
    else:
        FAIL.append((name, str(detail)))
        print('  FAIL:', name, '|', str(detail)[:300])

# Tiny real HTTP server for the page and version.json (no GitHub - Playwright intercepts GitHub)
STATE = {'html_hits': 0, 'beacon_hits': 0}
class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        path = self.path.split('?')[0]
        if path == '/version.json':
            STATE['beacon_hits'] += 1
            body = json.dumps({'schema': 'ollamax-build-fingerprint/v1', 'version': '0.0.0.1-beta1', 'tag': 'v0.0.0.1-beta1', 'buildId': BUILD_ID}).encode()
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers(); self.wfile.write(body)
            return
        STATE['html_hits'] += 1
        self.send_response(200)
        self.send_header('Content-Type', 'text/html; charset=utf-8')
        self.send_header('Cache-Control', 'no-cache')
        self.send_header('Content-Length', str(len(HTML_BYTES)))
        self.end_headers(); self.wfile.write(HTML_BYTES)

srv = ThreadingHTTPServer(('127.0.0.1', 0), H)
port = srv.server_address[1]
BASE = f'http://127.0.0.1:{port}/index.html'
threading.Thread(target=srv.serve_forever, daemon=True).start()

GITHUB_API_RE = re.compile(r'^https://api\.github\.com/repos/ollamax/ollamax/commits')

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=(os.environ.get('OLLAMAX_CHROMIUM') or '/usr/local/bin/chromium'), args=['--no-sandbox'])

    # =====================================================================
    # 1. VERSION ALIGNMENT & STATIC INTEGRITY (HTTP + file://)
    # =====================================================================
    print('\n=== GROUP 1: Version alignment ===')
    ctx = browser.new_context(viewport={'width': 1440, 'height': 900}, locale='zh-CN')
    page = ctx.new_page()
    errs = []
    page.on('pageerror', lambda e: errs.append(str(e)))
    gh_calls = []
    def gh_block(route):
        gh_calls.append(route.request.url)
        route.fulfill(status=200, content_type='application/json', body='[]')
    page.route(GITHUB_API_RE, gh_block)
    page.goto(BASE, wait_until='load')
    page.wait_for_timeout(600)

    vinfo = page.evaluate("""() => ({
        attrApp: document.documentElement.getAttribute('data-app-version'),
        hasWebVerAttr: document.documentElement.hasAttribute('data-web-version'),
        anyWebVerAttr: !!document.querySelector('[data-web-version]'),
        buildId: document.documentElement.getAttribute('data-build-id'),
        pill: document.getElementById('buildPillText').textContent,
        hrefs: Array.from(document.querySelectorAll('a[href*="releases"]')).map(a => a.getAttribute('href')),
        title: document.title,
        metaDesc: (document.querySelector('meta[name="description"]') || {}).content || '',
        webVText: /Web\\s+v\\d/i.test(document.body.innerText),
        updateToast: !!document.getElementById('updateToast'),
        buildPanel: !!document.getElementById('buildPanel'),
        hardcodedB2: !!document.getElementById('beta2'),
        commitsSec: !!document.getElementById('commits'),
        cmItems: document.querySelectorAll('#commitList .cm-item').length,
        svgStaticOk: true
    })""")
    check(vinfo['attrApp'] == 'v0.0.0.1-beta1' and not vinfo['hasWebVerAttr'] and not vinfo['anyWebVerAttr'], 'web version attribute abolished & data-app-version set', vinfo)
    check(re.fullmatch(r'[0-9a-f]{16}', vinfo['buildId'] or '') is not None, 'data-build-id is pure 16-hex fingerprint', vinfo['buildId'])
    check(vinfo['pill'] == 'v0.0.0.1-beta1' and vinfo['buildId'] not in vinfo['pill'], 'footer pill shows aligned product version only', vinfo['pill'])
    check(len(vinfo['hrefs']) > 5 and all('v0.0.0.1-beta1' in h for h in vinfo['hrefs']), 'all release/download hrefs use single APP_VERSION source', vinfo['hrefs'])
    check(not vinfo['webVText'] and not vinfo['updateToast'] and not vinfo['buildPanel'] and not vinfo['hardcodedB2'], 'no Web v label / old modal toast / old build panel / hardcoded beta2 section')
    check(vinfo['commitsSec'] and vinfo['cmItems'] == 10, 'commits section present with 10 snapshot items at boot')
    check(len(errs) == 0, 'ZERO page errors on initial HTTP load (fault isolation verified)', errs)
    check(len(re.findall(r'<svg[^>]*\bviewBox=', PAGE_HTML)) >= 17, 'camelCase viewBox preserved in raw HTML (no BS lowercasing regression)')

    # GitHub auto-sync at ~1.2s fired once
    page.wait_for_timeout(1400)
    check(len(gh_calls) == 1, 'HTTP boot triggers exactly 1 background GitHub sync (empty live list falls back to snapshot)', gh_calls)

    # =====================================================================
    # 2. THEME: light / dark / system + live OS media change + topbar sync
    # =====================================================================
    print('\n=== GROUP 2: Theme modes & sync ===')
    page.evaluate("() => OllamaxSettings.open('appearance')")
    page.wait_for_timeout(250)
    page.click('[data-theme-opt="dark"]')
    th1 = page.evaluate("() => [document.documentElement.getAttribute('data-theme'), document.documentElement.getAttribute('data-theme-mode'), localStorage.getItem('ollamax-theme'), document.querySelector('[data-theme-opt=\"dark\"]').getAttribute('aria-checked'), getComputedStyle(document.body).backgroundColor]")
    check(th1[0] == 'dark' and th1[1] == 'dark' and th1[2] == 'dark' and th1[3] == 'true', 'explicit dark theme applies, persists & marks radio', th1)

    # OS media change should NOT override explicit dark
    page.emulate_media(color_scheme='light')
    page.wait_for_timeout(150)
    check(page.get_attribute('html', 'data-theme') == 'dark', 'explicit dark ignores OS light media change')

    # Switch to system while OS is light -> effective light
    page.click('[data-theme-opt="system"]')
    page.wait_for_timeout(150)
    st_sys = page.evaluate("() => [document.documentElement.getAttribute('data-theme'), document.documentElement.getAttribute('data-theme-mode'), localStorage.getItem('ollamax-theme')]")
    check(st_sys == ['light', 'system', 'system'], 'system theme mode resolves to OS light', st_sys)
    page.emulate_media(color_scheme='dark')
    page.wait_for_timeout(200)
    check(page.get_attribute('html', 'data-theme') == 'dark', 'system mode live-follows OS switching to dark')

    # Topbar #themeBtn toggles effective theme and updates settings card selection
    page.click('#themeBtn')
    page.wait_for_timeout(150)
    tbtn = page.evaluate("() => [OllamaxTheme.getMode(), document.documentElement.getAttribute('data-theme'), document.querySelector('[data-theme-opt=\"light\"]').classList.contains('on')]")
    check(tbtn[1] == 'light' and tbtn[2] is True, 'topbar #themeBtn switches to light and syncs settings radio card', tbtn)

    # =====================================================================
    # 3. LANGUAGE i18n: zh / en / system, workbench two-way sync, CJK residue
    # =====================================================================
    print('\n=== GROUP 3: Full-site i18n & CJK residue ===')
    # Switch to English via settings
    page.click('[data-lang-opt="en"]')
    page.wait_for_timeout(250)
    en_info = page.evaluate("""() => ({
        htmlLang: document.documentElement.lang,
        i18nLang: OllamaxI18n.lang,
        i18nMode: OllamaxI18n.mode,
        hero: document.getElementById('heroTitle').textContent,
        title: document.title,
        metaDesc: document.querySelector('meta[name="description"]').content,
        chatPh: document.getElementById('chatInput').getAttribute('placeholder'),
        themeAria: document.getElementById('themeBtn').getAttribute('aria-label'),
        wbEnOn: document.getElementById('langEn').classList.contains('on'),
        wbZhOn: document.getElementById('langZh').classList.contains('on'),
        setEnOn: document.querySelector('[data-lang-opt="en"]').getAttribute('aria-checked'),
        setZhOn: document.querySelector('[data-lang-opt="zh"]').classList.contains('on'),
        langStatusText: document.getElementById('setUpdBadge').textContent,
        curLangNote: document.getElementById('setLangCur').textContent,
        b1Store: document.querySelector('.mr-btn') ? document.querySelector('.mr-btn').textContent : '',
        manifestoSvgTexts: Array.from(document.querySelectorAll('#manifesto svg text')).map(t => t.textContent).slice(0, 20)
    })""")
    check(en_info['htmlLang'] == 'en' and en_info['i18nLang'] == 'en' and en_info['i18nMode'] == 'en', 'I18n.lang synced after switch to en', en_info['i18nLang'])
    check(en_info['hero'] == 'Everything is a plugin.' and 'Ollamax' in en_info['title'] and len(en_info['metaDesc']) > 20, 'hero H1, document.title, meta description switched to English', (en_info['hero'], en_info['title']))
    check('Message local model' in en_info['chatPh'] and len(en_info['themeAria']) > 2, 'input placeholder & aria-label switched to English', (en_info['chatPh'], en_info['themeAria']))
    check(en_info['wbEnOn'] and not en_info['wbZhOn'] and en_info['setEnOn'] == 'true' and not en_info['setZhOn'], 'workbench lang buttons & settings segmented control both reflect en', en_info)
    check('Active:' in en_info['curLangNote'] or 'Simplified' in en_info['curLangNote'] or 'English' in en_info['curLangNote'], 'settings language note rendered in English', en_info['curLangNote'])
    # Paper note wrap check (#origin .pc-hand-note not overflowing its card)
    ov = page.evaluate("""() => {
        const notes = Array.from(document.querySelectorAll('.pc-hand-note'));
        return notes.map(n => {
            const r = n.getBoundingClientRect(), p = n.parentElement.getBoundingClientRect();
            return {text: n.textContent.slice(0,30), w: r.width, pw: p.width, over: n.scrollWidth - n.clientWidth};
        });
    }""")
    # Leave settings to check main page CJK residue cleanly
    page.click('#settingsBackBtn')
    page.wait_for_timeout(300)
    check(page.evaluate("() => !document.body.classList.contains('is-settings') && document.getElementById('settings').hidden"), 'left settings back to main page')

    cjk_left = page.evaluate("""() => {
        const allow = new Set(['中文', '日本語', '万物皆插件']);
        const res = [];
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        let n;
        while ((n = walker.nextNode())) {
            const el = n.parentElement;
            if (!el || !el.offsetParent) continue;
            if (el.closest('script,style,code,pre,[data-nolang]')) continue;
            const t = n.textContent.trim();
            if (!t) continue;
            if (/[\\u3400-\\u9fff]/.test(t) && !allow.has(t)) res.push(t.slice(0, 60) + ' @' + el.tagName + '.' + (typeof el.className === 'string' ? el.className.slice(0,40) : ''));
        }
        return res;
    }""")
    check(len(cjk_left) == 0, 'English mode: zero non-whitelist Chinese text nodes visible on main page', cjk_left[:15])

    # Also check SVG visible text CJK in manifesto (except brand words)
    svg_cjk = page.evaluate("""() => {
        const allow = ['万物皆插件', 'ollamax', 'Ollamax', '中文', '日本語'];
        const bad = [];
        document.querySelectorAll('#manifesto svg text').forEach(t => {
            if (!t.offsetParent && t.getBoundingClientRect().width === 0) return;
            const s = t.textContent.trim();
            if (/[\\u3400-\\u9fff]/.test(s) && !allow.some(a => s === a)) bad.push(s);
        });
        return bad;
    }""")
    check(len(svg_cjk) == 0, 'English mode: manifesto SVG hand-lettering switched to English (no leftover CJK)', svg_cjk[:10])

    # Workbench #langZh click should switch GLOBAL site back to Chinese
    page.evaluate("() => document.getElementById('langZh').click()")
    page.wait_for_timeout(250)
    wb_sync = page.evaluate("""() => ({
        i18nLang: OllamaxI18n.lang, htmlLang: document.documentElement.lang,
        hero: document.getElementById('heroTitle').textContent,
        setZhOn: document.querySelector('[data-lang-opt="zh"]').classList.contains('on'),
        wbZhOn: document.getElementById('langZh').classList.contains('on'),
        ls: localStorage.getItem('ollamax-lang')
    })""")
    check(wb_sync['i18nLang'] == 'zh' and wb_sync['htmlLang'] == 'zh-CN' and wb_sync['hero'] == '万物皆插件。' and wb_sync['setZhOn'] and wb_sync['wbZhOn'] and wb_sync['ls'] == 'zh', 'workbench #langZh switches global site to Chinese & syncs settings UI & storage', wb_sync)

    # Persistence across reload + system language detection by browser locale
    page.evaluate("() => { OllamaxTheme.set('dark'); OllamaxI18n.set('en'); }")
    page.reload(wait_until='load')
    page.wait_for_timeout(300)
    persist = page.evaluate("() => [document.documentElement.lang, OllamaxI18n.lang, OllamaxI18n.mode, document.documentElement.getAttribute('data-theme'), OllamaxTheme.getMode()]")
    check(persist == ['en', 'en', 'en', 'dark', 'dark'], 'theme & language explicit choices survive page reload', persist)

    # system language follows navigator language in fresh contexts
    for loc, expLang, expHtml in [('zh-CN', 'zh', 'zh-CN'), ('en-US', 'en', 'en'), ('zh-TW', 'zh', 'zh-CN')]:
        c2 = browser.new_context(locale=loc)
        pg2 = c2.new_page()
        pg2.route(GITHUB_API_RE, lambda r: r.fulfill(status=200, body='[]'))
        pg2.goto(BASE, wait_until='load')
        v = pg2.evaluate("() => [OllamaxI18n.lang, OllamaxI18n.mode, document.documentElement.lang, OllamaxTheme.getMode()]")
        check(v[0] == expLang and v[1] == 'system' and v[2] == expHtml and v[3] == 'system', f'default system language follows locale {loc} -> {expLang}', v)
        c2.close()

    # =====================================================================
    # 4. SETTINGS ROUTING, PANES, KEYBOARD, BACK, SCROLL RESTORE, 2-STEP RESET
    # =====================================================================
    print('\n=== GROUP 4: Settings routing, keyboard & reset safety ===')
    c3 = browser.new_context(viewport={'width': 1280, 'height': 860}, locale='zh-CN')
    c3.add_init_script("localStorage.setItem('ollamax-theme','light');")
    p3 = c3.new_page()
    p3.route(GITHUB_API_RE, lambda r: r.fulfill(status=200, body='[]'))
    p3.goto(BASE + '#origin', wait_until='load')
    p3.wait_for_timeout(700)
    p3.evaluate("() => { document.documentElement.style.scrollBehavior='auto'; const y = document.getElementById('origin').getBoundingClientRect().top + scrollY - 60; window.scrollTo(0, y); }")
    scroll_before = p3.evaluate("() => scrollY")

    # Capture exact scrollY at the moment Ctrl+, opens settings (capture phase precedes settings.js bubble handler).
    # Sampling 100ms earlier races browser Scroll Anchoring when async WebGPU status boxes above #origin change height.
    p3.evaluate("window.addEventListener('keydown', function h(e){ if (e.ctrlKey && e.key === ',') { window.__yBeforeOpen = window.pageYOffset; window.removeEventListener('keydown', h, true); } }, true)")
    # Open via Ctrl+,
    p3.keyboard.press('Control+,')
    p3.wait_for_timeout(250)
    scroll_before = p3.evaluate("() => window.__yBeforeOpen")
    check(p3.evaluate("() => location.hash === '#settings' && document.body.classList.contains('is-settings') && !document.getElementById('settings').hidden"), 'Ctrl+, opens settings from scrolled section')

    # Keyboard ArrowRight on tab switches pane
    p3.focus('#setTab-appearance')
    p3.keyboard.press('ArrowRight')
    p3.wait_for_timeout(100)
    check(p3.evaluate("() => !document.getElementById('setPane-version').hidden && document.getElementById('setTab-version').getAttribute('aria-selected') === 'true'"), 'ArrowRight on tablist activates next pane (version)')

    # Escape leaves settings back to prior anchor & restores scroll position
    p3.keyboard.press('Escape')
    try:
        p3.wait_for_function(
            "(targetY) => location.hash === '#origin' && !document.body.classList.contains('is-settings') && Math.abs(scrollY - targetY) < 80",
            arg=scroll_before, timeout=5000
        )
    except Exception:
        pass
    esc_ret = p3.evaluate("() => [location.hash, document.body.classList.contains('is-settings'), Math.abs(scrollY - " + str(scroll_before) + ")]")
    check(esc_ret[0] == '#origin' and not esc_ret[1] and esc_ret[2] < 80, 'Escape returns from settings to prior anchor & restores scroll position', esc_ret)

    # Browser back after entering settings via gear click
    p3.evaluate("() => window.scrollTo(0, 300)")
    p3.click('#settingsBtn')
    p3.wait_for_timeout(250)
    p3.go_back()
    p3.wait_for_timeout(300)
    check(p3.evaluate("() => location.hash !== '#settings' && !document.body.classList.contains('is-settings') && getComputedStyle(document.querySelector('main#top')).display !== 'none'"), 'browser Back closes settings cleanly and restores main content')

    # Footer buildPill opens version pane directly
    p3.evaluate("() => window.scrollTo(0, document.body.scrollHeight)")
    p3.wait_for_timeout(150)
    p3.click('#buildPill')
    p3.wait_for_timeout(250)
    check(p3.evaluate("() => location.hash === '#settings' && !document.getElementById('setPane-version').hidden"), 'footer version pill opens settings directly on version pane')
    # Pane memory on reopen after leaving
    p3.click('#setTab-storage')
    p3.wait_for_timeout(100)
    p3.click('#settingsBackBtn')
    p3.wait_for_timeout(200)
    p3.click('#settingsBtn')
    p3.wait_for_timeout(200)
    check(p3.evaluate("() => !document.getElementById('setPane-storage').hidden"), 'settings remembers last active pane')

    # Two-step reset: first click does not reset, 4s timeout disarms, second click within window resets
    p3.evaluate("() => { OllamaxTheme.set('dark'); OllamaxI18n.set('en'); }")
    p3.click('#setTab-storage')
    p3.wait_for_timeout(100)
    p3.click('#setResetPrefsBtn')
    p3.wait_for_timeout(100)
    st_after1 = p3.evaluate("() => [OllamaxTheme.getMode(), OllamaxI18n.mode, document.getElementById('setResetPrefsBtn').classList.contains('armed')]")
    check(st_after1 == ['dark', 'en', True], 'reset prefs first click arms only (does not change theme/lang)', st_after1)

    # Deep clean first click arms only (no reload)
    p3.evaluate("() => { window.__aliveToken = 'still-here'; }")
    p3.click('#setDeepCleanBtn')
    p3.wait_for_timeout(200)
    check(p3.evaluate("() => window.__aliveToken === 'still-here'"), 'deep clean first click arms only without reloading page')

    # Reset second click resets to system defaults
    p3.click('#setResetPrefsBtn')
    p3.wait_for_timeout(200)
    st_after2 = p3.evaluate("() => [OllamaxTheme.getMode(), OllamaxI18n.mode, localStorage.getItem('ollamax-theme'), localStorage.getItem('ollamax-lang')]")
    check(st_after2[0] == 'system' and st_after2[1] == 'system' and st_after2[2] is None and st_after2[3] is None, 'reset prefs confirmed restores system defaults and clears storage keys', st_after2)
    c3.close()

    # Deep link file://#settings + zero external network requests
    fctx = browser.new_context(viewport={'width': 1280, 'height': 860}, locale='zh-CN')
    fp = fctx.new_page()
    ext = []
    fp.on('request', lambda r: ext.append(r.url) if not r.url.startswith(('file:', 'data:')) else None)
    fp.goto('file://' + HTML_PATH + '#settings', wait_until='load')
    fp.wait_for_timeout(1800)  # longer than commits 1.2s & guard 2.5s? guard is 2.5s - test below covers full
    fp.wait_for_timeout(1200)
    check(fp.evaluate("() => document.body.classList.contains('is-settings') && !document.getElementById('settings').hidden && OllamaxUpdate.state.status === 'offline'"), 'file:// deep link #settings opens settings & update guard stays offline')
    check(len(ext) == 0, 'file:// page makes zero external network requests (offline self-contained)', ext[:5])
    fctx.close()

    # =====================================================================
    # 5. COMMITS: LIVE 200, CACHE TTL, MANUAL COOLDOWN, RATE LIMIT, XSS, CLAMP
    # =====================================================================
    print('\n=== GROUP 5: GitHub commits API strategies ===')

    def make_commit(i, title, body='', author='dev-user', sha=None, mins_ago=30):
        sha = sha or f'{i:07d}abcdef0123456789abcdef0123456789abcdef'[:40]
        return {
            'sha': sha,
            'commit': {
                'message': title + ('\n\n' + body if body else ''),
                'author': {'name': author, 'date': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(time.time() - mins_ago * 60))},
                'committer': {'date': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(time.time() - mins_ago * 60))}
            },
            'author': {'login': author},
            'html_url': f'https://github.com/ollamax/ollamax/commit/{sha}',
            'commit_url_note': 'https://github.com/ollamax/ollamax/commit/' + sha
        }

    long_title = 'Feature: plugin architecture overhaul for third-party inference engines with secure sandboxed WASM runtime and hot-reload lifecycle management https://example.com/' + 'a' * 180 + ' (#99)'
    long_body = ('| Layer | Status | Notes |\n| --- | --- | --- |\n| core | ready | plugin host |\n') * 120  # ~6000 chars markdown table
    xss_title = 'Fix UI: <img src=x onerror="window.__xss=1"> & <script>window.__xss=2</script> sanitize (#77)'
    live_payload = [
        make_commit(1, long_title, long_body, author='plugin-author'),
        make_commit(2, xss_title, 'Short body', author='sec-reviewer'),
        make_commit(3, 'docs: update README for v0.0.0.1-beta1 (#26)', 'line1\nline2', author='doc-writer'),
    ] + [make_commit(i, f'chore(i{i}): maintenance commit message (#{100+i})', 'body ' + str(i), author='bot' if i % 2 else 'contributor') for i in range(4, 13)]

    # Scenario 5A: Live 200 + persistence TTL + XSS + long text + manual 45s cooldown across reload
    c5 = browser.new_context(viewport={'width': 1280, 'height': 860}, locale='zh-CN')
    c5.add_init_script("localStorage.setItem('ollamax-lang','zh'); localStorage.setItem('ollamax-theme','light');")
    p5 = c5.new_page()
    js_errs5 = []
    p5.on('pageerror', lambda e: js_errs5.append(str(e)))
    api_hits = []
    mode5 = {'code': 200, 'body': json.dumps(live_payload)}
    def gh_route5(route):
        api_hits.append(time.time())
        code = mode5['code']
        hdrs = {'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*'}
        if code in (403, 429):
            hdrs['x-ratelimit-remaining'] = '0'
            hdrs['x-ratelimit-reset'] = str(int(time.time()) + 600)
        body = json.dumps(live_payload) if code == 200 else json.dumps({'message': 'API rate limit exceeded'})
        route.fulfill(status=code, headers=hdrs, body=body)
    p5.route(GITHUB_API_RE, gh_route5)
    p5.goto(BASE, wait_until='load')
    # Auto boot fetch fires after 1200ms
    p5.wait_for_timeout(2000)
    lv = p5.evaluate("""() => ({
        src: OllamaxCommits.state.source,
        count: document.querySelectorAll('#commitList .cm-item').length,
        firstTitle: document.querySelector('#commitList .cm-title').textContent,
        prHref: (document.querySelector('#commitList .cm-pr') || {}).getAttribute('href'),
        stClass: document.getElementById('cmStatus').className,
        shaLen: document.querySelector('#commitList .cm-sha').textContent.length,
        scriptsInList: document.querySelectorAll('#commitList script, #commitList img').length,
        xss: window.__xss || 0,
        cacheKey: !!localStorage.getItem('ollamax:commits:v1')
    })""")
    check(lv['src'] == 'live' and lv['count'] == 10 and 'st-live' in lv['stClass'], 'live GitHub 200 updates list to 10 items with st-live status', lv)
    check(lv['prHref'] == 'https://github.com/ollamax/ollamax/pull/99' and lv['shaLen'] == 7, 'PR badge & 7-char short SHA parsed from commit message', (lv['prHref'], lv['shaLen']))
    check(lv['scriptsInList'] == 0 and lv['xss'] == 0 and '<script>' in lv['firstTitle'] or '<img' in (p5.locator('#commitList .cm-title').nth(1).text_content()), 'XSS payloads rendered as inert text (no script/img tags created)', lv)

    # Check long title clamped <= ~2.2 line heights and not overflowing
    dims = p5.evaluate("""() => {
        const t = document.querySelector('#commitList .cm-title').getBoundingClientRect();
        const item = document.querySelector('#commitList .cm-item').getBoundingClientRect();
        return {titleH: t.height, rightOver: Math.max(0, t.right - innerWidth), lineH: parseFloat(getComputedStyle(document.querySelector('#commitList .cm-title')).lineHeight)};
    }""")
    check(dims['titleH'] <= dims['lineH'] * 2.4 and dims['rightOver'] == 0, 'ultra-long commit title clamped to 2 lines and never overflows viewport', dims)

    # Expand 1st item, switch language, switch back -> stays expanded; long body scrolls inside max-height
    p5.locator('#commitList .cm-more').first.click()
    p5.evaluate("() => { OllamaxI18n.set('en'); }")
    p5.wait_for_timeout(150)
    exp_after_lang = p5.evaluate("""() => {
        const box = document.querySelector('#commitList .cm-body');
        const btn = document.querySelector('#commitList .cm-more');
        return {hidden: box.hidden, clientH: box.clientHeight, scrollH: box.scrollHeight, label: btn.textContent};
    }""")
    check(not exp_after_lang['hidden'] and exp_after_lang['label'] == 'Hide commit notes' and exp_after_lang['clientH'] <= 205 and exp_after_lang['scrollH'] > exp_after_lang['clientH'], 'expanded commit body survives language switch, translated toggle, scrolls inside 200px cap', exp_after_lang)
    p5.evaluate("() => { OllamaxI18n.set('zh'); }")
    p5.wait_for_timeout(150)

    # Reload page within TTL -> zero GitHub API requests!
    api_hits.clear()
    p5.reload(wait_until='load')
    p5.wait_for_timeout(1800)
    after_ttl = p5.evaluate("() => [OllamaxCommits.state.source, document.querySelectorAll('#commitList .cm-item').length]")
    check(len(api_hits) == 0 and after_ttl[0] == 'cache' and after_ttl[1] == 10, 'reload within 10-min TTL makes ZERO GitHub API calls (saves 60/hr quota)', {'apiHits': len(api_hits), 'st': after_ttl})

    # Manual refresh click triggers 1 request, sets 45s cooldown button disabled; reload page keeps cooldown!
    p5.click('#cmRefreshBtn')
    p5.wait_for_timeout(400)
    manual_hits = len(api_hits)
    cool_after_click = p5.evaluate("() => [document.getElementById('cmRefreshBtn').disabled, document.getElementById('cmRefreshBtn').textContent]")
    check(manual_hits == 1 and cool_after_click[0] and 's' in cool_after_click[1], 'manual #cmRefreshBtn click fetches once then enters 45s countdown cooldown', (manual_hits, cool_after_click))

    p5.reload(wait_until='load')
    p5.wait_for_timeout(1500)
    p5.click('#cmRefreshBtn', force=True) if not p5.is_disabled('#cmRefreshBtn') else None
    p5.wait_for_timeout(200)
    cool_persist = p5.evaluate("() => [document.getElementById('cmRefreshBtn').disabled, document.getElementById('cmRefreshBtn').textContent]")
    check(len(api_hits) == 1 and cool_persist[0], '45s manual cooldown persists across page reload (cannot spam refresh by F5)', {'apiHits': len(api_hits), 'btn': cool_persist})

    # Force API to rate limit 403 via forceRefresh (bypasses manual cooldown for testing server response)
    mode5['code'] = 403
    p5.evaluate("() => OllamaxCommits.forceRefresh()")
    p5.wait_for_timeout(700)
    rl = p5.evaluate("() => [OllamaxCommits.state.source, document.getElementById('cmStatus').textContent, document.getElementById('cmRefreshBtn').disabled, document.getElementById('cmRefreshBtn').textContent, document.querySelectorAll('#commitList .cm-item').length]")
    check(rl[0] == 'ratelimit' and rl[2] and rl[4] == 10, 'GitHub 403 rate limit marks ratelimit status, disables refresh, keeps 10 commits visible', rl)
    check('恢复' in rl[1], 'rate limit status shows recovery clock time in Chinese', rl[1])

    # Rate limit persists across reload -> zero new API calls on boot
    api_hits.clear()
    p5.reload(wait_until='load')
    p5.wait_for_timeout(1800)
    rl_reload = p5.evaluate("() => [OllamaxCommits.state.source, document.querySelectorAll('#commitList .cm-item').length]")
    check(len(api_hits) == 0 and rl_reload[0] == 'ratelimit' and rl_reload[1] == 10, 'rate-limit cooldown persists in localStorage: reload makes 0 API calls and still shows cached list', {'apiHits': len(api_hits), 'st': rl_reload})

    # 429 handling in fresh context
    c429 = browser.new_context(locale='zh-CN')
    p429 = c429.new_page()
    hits429 = []
    def r429(route):
        hits429.append(1)
        route.fulfill(status=429, headers={'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'retry-after': '120'}, body='{"message":"too fast"}')
    p429.route(GITHUB_API_RE, r429)
    p429.goto(BASE, wait_until='load')
    p429.wait_for_timeout(2200)
    st429 = p429.evaluate("() => [OllamaxCommits.state.source, OllamaxCommits.state.resetAt > Date.now(), document.querySelectorAll('#commitList .cm-item').length]")
    check(len(hits429) == 1 and st429[0] == 'ratelimit' and st429[1] and st429[2] == 10, 'HTTP 429 handled via retry-after fallback with list intact', st429)
    c429.close()

    # Network abort + 500 in fresh contexts fall back to stale/snapshot without errors
    for label, handler in [
        ('network abort', lambda r: r.abort('failed')),
        ('http 500', lambda r: r.fulfill(status=500, headers={'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*'}, body='{"message":"boom"}')),
        ('invalid json payload', lambda r: r.fulfill(status=200, headers={'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*'}, body='{"not":"an array"}')),
    ]:
        cf = browser.new_context(locale='zh-CN')
        pf = cf.new_page()
        errs_f = []
        pf.on('pageerror', lambda e: errs_f.append(str(e)))
        pf.route(GITHUB_API_RE, handler)
        pf.goto(BASE, wait_until='load')
        pf.wait_for_timeout(2200)
        stf = pf.evaluate("() => [OllamaxCommits.state.source, document.querySelectorAll('#commitList .cm-item').length]")
        check(len(errs_f) == 0 and stf[1] == 10 and stf[0] in ('stale', 'snapshot'), f'GitHub {label}: graceful fallback to 10 snapshot commits with 0 JS errors', stf)
        cf.close()

    check(len(js_errs5) == 0, '0 uncaught page errors during all commits stress scenarios', js_errs5)
    ctx.close(); c5.close()

    # =====================================================================
    # 6. BFCACHE & back-forward restore
    # =====================================================================
    print('\n=== GROUP 6: bfcache navigation ===')
    bctx = browser.new_context(viewport={'width': 1280, 'height': 860}, locale='zh-CN')
    bp = bctx.new_page()
    bp.route(GITHUB_API_RE, lambda r: r.fulfill(status=200, body='[]'))
    bp.goto(BASE, wait_until='load')
    bp.wait_for_timeout(500)
    bp.evaluate("() => { OllamaxTheme.set('dark'); OllamaxI18n.set('en'); window.__bfcMark = 'before-nav'; }")
    # Navigate to data URL? Use about:blank or same origin then back
    bp.goto(BASE + '?other=1', wait_until='load')
    bp.go_back(wait_until='domcontentloaded')
    bp.wait_for_function("() => typeof window.OllamaxTheme !== 'undefined' && typeof window.OllamaxI18n !== 'undefined'", timeout=15000)
    bp.wait_for_timeout(250)
    bfc = bp.evaluate("() => [window.__bfcMark || null, OllamaxTheme.getTheme(), OllamaxI18n.lang, document.body.classList.contains('is-settings')]")
    check(bfc[1] == 'dark' and bfc[2] == 'en' and not bfc[3], 'back-forward navigation preserves theme & language without stuck settings state', bfc)
    bctx.close()

    browser.close()

srv.shutdown()
print(f'\nRESULT: PASS={len(PASS)} FAIL={len(FAIL)}')
json.dump({'pass': len(PASS), 'fail': len(FAIL), 'failures': FAIL, 'passNames': PASS}, (os.makedirs(os.path.join(ROOT, 'tool', 'reports'), exist_ok=True) or open(os.path.join(ROOT, 'tool', 'reports', 'result_features.json'), 'w', encoding='utf-8')), ensure_ascii=False, indent=2)
if FAIL:
    raise SystemExit(1)

import sys as _sys
_sys.exit(1 if len(FAIL) else 0)
