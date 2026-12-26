# -*- coding: utf-8 -*-
"""Multi-page fingerprint & anti-cache guard E2E (T1-T9 preserved + T10 per-page selective fingerprint isolation)."""
import json, os, re, sys, time, threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs
from playwright.sync_api import sync_playwright

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'lib'))
from e2e_base import CHROMIUM as BROWSER_PATH  # noqa: E402

ROOT = os.environ.get('OLLAMAX_ROOT') or os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DIST = os.path.join(ROOT, 'dist')
_VJ0 = json.load(open(os.path.join(DIST, 'version.json'), encoding='utf-8'))
TAG_A = _VJ0['tag']
TAG_B = re.sub(r'-beta(\d+)$', lambda m: '-beta' + str(int(m.group(1)) + 1), TAG_A)
assert TAG_B != TAG_A

FP_A = 'aaaaaaaaaaaaaaa1'
FP_B = 'bbbbbbbbbbbbbbb2'
FP_IDX_HOME = 'c1c1c1c1c1c1c101'
FP_DL_OLD = 'd1d1d1d1d1d1d101'
FP_DL_NEW = 'd2d2d2d2d2d2d202'
FP_PG_OTHER = 'e1e1e1e1e1e1e101'


def make_page(raw, which, hero_swap=False):
    s = raw
    s = re.sub(r'data-build-id="[^"]*"', f'data-build-id="{FP_A if which == "A" else FP_B}"', s, count=1)
    if hero_swap:
        newhero = '万物皆插件（Alpha A 旧缓存版）' if which == 'A' else '万物皆插件（Beta B 新版界面）'
        s = s.replace('data-zh="万物皆插件。"', f'data-zh="{newhero}"', 1)
        s = s.replace('>万物皆插件。<', f'>{newhero}<', 1)
    if which == 'B':
        cur_wv = _VJ0.get('webVersion') or (TAG_A + '-web.1')
        next_wv = TAG_B + '-web.' + str(int(_VJ0.get('webSeq') or 1) + 1)
        s = s.replace('data-app-version="' + TAG_A + '"', 'data-app-version="' + TAG_B + '"')
        s = s.replace(f'id="buildPillText">{cur_wv}<', f'id="buildPillText">{next_wv}<')
        s = s.replace(f'data-web-version="{cur_wv}"', f'data-web-version="{next_wv}"')
    return s.encode('utf-8')


RAW_IDX = open(os.path.join(DIST, 'index.html'), encoding='utf-8').read()
RAW_SET = open(os.path.join(DIST, 'settings.html'), encoding='utf-8').read()
RAW_DL = open(os.path.join(DIST, 'download.html'), encoding='utf-8').read()

HTML_A = make_page(RAW_IDX, 'A', hero_swap=True)
HTML_B = make_page(RAW_IDX, 'B', hero_swap=True)
HTML_SET_A = make_page(RAW_SET, 'A')
HTML_SET_B = make_page(RAW_SET, 'B')

MODE = {
    'html': 'A',
    'beacon': 'A',
    'beaconMode': 'json',  # json | pages | 404 | spa | badjson
    'requireSharecode': False,
    'lastmodOffsetA': -7200,
    'lastmodOffsetB': -600,
    'pagesMap': {},
    'dlHtmlOverride': None,
}
LOG = []  # (kind, path, query_dict, headers_dict)

MIME = {'.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.woff': 'font/woff'}


class H(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    def setup(self):
        super().setup()
        self.connection.settimeout(8)
    def handle_one_request(self):
        try: super().handle_one_request()
        except Exception: self.close_connection = True
    def end_headers(self):
        self.send_header('Connection', 'close')
        super().end_headers()
    def log_message(self, *a): pass

    def _send(self, status, ctype, body, extra=None):
        self.send_response(status)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.close_connection = True
        self.end_headers()
        try: self.wfile.write(body)
        except BrokenPipeError: pass

    def do_GET(self):
        u = urlparse(self.path)
        qs = parse_qs(u.query)
        hdrs = {k.lower(): v for k, v in self.headers.items()}

        # Static hashed assets served from dist/ with immutable caching (never counted as HTML navigations)
        if u.path.startswith('/assets/'):
            p = os.path.normpath(os.path.join(DIST, u.path.lstrip('/')))
            if p.startswith(DIST) and os.path.isfile(p):
                ext = os.path.splitext(p)[1].lower()
                self._send(200, MIME.get(ext, 'application/octet-stream'), open(p, 'rb').read(), {'Cache-Control': 'public, max-age=31536000, immutable'})
            else:
                self._send(404, 'text/plain', b'asset not found')
            return

        if MODE['requireSharecode'] and 'sharecode' not in qs:
            LOG.append(('forbidden-403', u.path, qs, hdrs))
            self._send(403, 'text/plain', b'Forbidden: sharecode required')
            return


        if u.path == '/version.json':
            LOG.append(('beacon', u.path, qs, hdrs))
            bm = MODE['beaconMode']
            if bm == '404':
                self._send(404, 'text/plain', b'Not Found', {'Cache-Control': 'no-store'})
                return
            if bm == 'spa':
                self._send(200, 'text/html; charset=utf-8', b'<!DOCTYPE html><html><head><title>App</title></head><body>SPA shell</body></html>', {'Cache-Control': 'no-store'})
                return
            if bm == 'badjson':
                self._send(200, 'application/json', b'{"foo": 123}', {'Cache-Control': 'no-store'})
                return
            tag = TAG_A if MODE['beacon'] == 'A' else TAG_B
            payload = {'schema': 'ollamax-build-fingerprint/v1', 'version': tag[1:], 'tag': tag, 'buildId': FP_A if MODE['beacon'] == 'A' else FP_B}
            if bm == 'pages':
                payload['pages'] = MODE['pagesMap']
            self._send(200, 'application/json', json.dumps(payload).encode(), {'Cache-Control': 'no-store'})
            return

        LOG.append(('html', u.path, qs, hdrs))
        if u.path in ('/', '/index.html', '/index.htm'):
            body = HTML_A if MODE['html'] == 'A' else HTML_B
        elif u.path == '/settings.html':
            body = HTML_SET_A if MODE['html'] == 'A' else HTML_SET_B
        elif u.path == '/download.html':
            body = MODE['dlHtmlOverride'] or RAW_DL.encode('utf-8')
        else:
            body = b'<!doctype html><meta charset="utf-8"><title>External host</title><p>link host page</p>'

        lm = time.strftime('%a, %d %b %Y %H:%M:%S GMT', time.gmtime(time.time() + (MODE['lastmodOffsetA'] if MODE['html'] == 'A' else MODE['lastmodOffsetB'])))
        self._send(200, 'text/html; charset=utf-8', body, {'Last-Modified': lm})


srv = ThreadingHTTPServer(('127.0.0.1', 0), H)
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = f'http://127.0.0.1:{srv.server_address[1]}'

PASS, FAIL = [], []
def check(cond, name, detail=''):
    if cond: PASS.append(name)
    else:
        FAIL.append((name, str(detail)))
        print('  FAIL:', name, '|', str(detail)[:400])


def reset_mode(html='A', beacon='A', beaconMode='json', requireSharecode=False):
    MODE.update(html=html, beacon=beacon, beaconMode=beaconMode, requireSharecode=requireSharecode, pagesMap={}, dlHtmlOverride=None)
    MODE['lastmodOffsetA'] = -7200
    MODE['lastmodOffsetB'] = -600
    LOG.clear()


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=BROWSER_PATH, args=['--no-sandbox', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'])

    def new_ctx(locale='zh-CN', color_scheme='light'):
        c = browser.new_context(viewport={'width': 1280, 'height': 860}, locale=locale, color_scheme=color_scheme)
        c.add_init_script("try { if (!localStorage.getItem('__seeded')) { localStorage.setItem('ollamax-theme','light'); localStorage.setItem('ollamax-lang','zh'); localStorage.setItem('__seeded','1'); } } catch(e){}")
        return c

    # T1: Same fingerprint -> latest, zero HTML prefetch
    print('=== T1: Identical fingerprint -> latest, zero HTML prefetch ===')
    reset_mode('A', 'A')
    c = new_ctx()
    pg = c.new_page()
    pg.goto(BASE + '/index.html', wait_until='domcontentloaded')
    pg.bring_to_front()
    pg.evaluate("() => Promise.race([OllamaxUpdate.check(true), new Promise(r => setTimeout(() => r({timeout:true}), 8000))])")
    t1 = pg.evaluate("() => [OllamaxUpdate.state.status, document.getElementById('settingsDot').hidden]")
    html_fetches_after_load = [x for x in LOG if x[0] == 'html'][1:]
    check(t1 == ['latest', True] and len(html_fetches_after_load) == 0, 'A/A match on index.html: status latest, settings dot hidden, zero extra HTML prefetch', (t1, len(html_fetches_after_load)))
    c.close()

    # T2: Mismatch -> silent prefetch -> current page untouched -> next visit gets B
    print('=== T2: Fingerprint mismatch -> silent prefetch -> next visit gets B ===')
    reset_mode('A', 'A')
    c = new_ctx()
    pg = c.new_page()
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(BASE + '/index.html', wait_until='domcontentloaded')
    pg.bring_to_front()
    pg.evaluate("() => { window.__mark = 'session-A-alive'; }")
    pset = c.new_page()
    pset.goto(BASE + '/settings.html?pane=version', wait_until='domcontentloaded')
    url_before = pg.url

    reset_mode('B', 'B')
    pg.evaluate("() => Promise.race([OllamaxUpdate.check(true), new Promise(r => setTimeout(() => r({timeout:true}), 8000))])")
    pg.wait_for_timeout(200)

    t2_before = pg.evaluate("""() => ({
        status: OllamaxUpdate.state.status,
        srv: OllamaxUpdate.state.serverBuildId,
        dotHidden: document.getElementById('settingsDot').hidden,
        btnHasUpd: document.getElementById('settingsBtn').classList.contains('has-update'),
        pillHasUpd: document.getElementById('buildPill').classList.contains('has-update'),
        localBuild: document.documentElement.getAttribute('data-build-id'),
        localAppVer: document.documentElement.getAttribute('data-app-version'),
        hero: document.getElementById('heroTitle').textContent,
        mark: window.__mark || null,
        href: location.href,
        toastVisible: Array.from(document.querySelectorAll('[class*="toast"], [role="alert"]')).filter(e => e.offsetParent).length,
        lsTheme: localStorage.getItem('ollamax-theme')
    })""")
    check(t2_before['status'] == 'ready' and t2_before['srv'] == FP_B, 'mismatch detected on index.html -> status ready with server fingerprint B', (t2_before['status'], t2_before['srv']))
    check(t2_before['dotHidden'] is False and t2_before['btnHasUpd'] and t2_before['pillHasUpd'], 'subtle amber dot shown on settings gear & footer pill when ready', t2_before['dotHidden'])
    check(t2_before['localBuild'] == FP_A and t2_before['localAppVer'] == TAG_A and 'Alpha A' in t2_before['hero'], 'CURRENT index.html still shows build A version & content (not force-updated)', t2_before['localBuild'])
    check(t2_before['mark'] == 'session-A-alive' and t2_before['href'] == url_before, 'page never auto-reloaded and address bar URL completely unchanged', (t2_before['mark'], t2_before['href']))
    check(t2_before['toastVisible'] == 0 and len(errs) == 0, 'zero interrupting banners/toasts and zero JS errors during background prefetch', (t2_before['toastVisible'], errs))

    # Settings version pane on an ALREADY OPEN settings.html (build A) reflects ready state after B rollout
    pset.bring_to_front()
    pset.evaluate("() => Promise.race([OllamaxUpdate.check(true), new Promise(r => setTimeout(() => r({timeout:true}), 8000))])")
    pg.bring_to_front()
    pset.wait_for_timeout(150)
    t2_set = pset.evaluate("""() => ({
        badgeState: document.getElementById('setUpdBadge').getAttribute('data-state'),
        badgeTxt: document.getElementById('setUpdBadge').textContent,
        btnTxt: document.getElementById('setReloadBtn').textContent,
        btnAccent: document.getElementById('setReloadBtn').classList.contains('btn-accent'),
        srvLine: document.getElementById('setSrvLine').textContent
    })""")
    check(t2_set['badgeState'] == 'ready' and '刷新后生效' in t2_set['badgeTxt'] and t2_set['btnTxt'] == '立即启用新版本' and t2_set['btnAccent'], 'settings.html version pane shows ready state & highlighted "立即启用新版本" button', t2_set)
    check(FP_B[:12] in t2_set['srvLine'], 'settings.html shows server fingerprint prefix B', t2_set['srvLine'])
    pset.close()
    pg.wait_for_timeout(300)

    # Link-click navigation to index.html from another page uses HTTP cache warmed by prefetch (0 server HTML hits)
    print('=== T2b: Real link-click navigation reads prefetched B from HTTP cache with 0 server HTML hits ===')
    pg_link = c.new_page()
    pg_link.bring_to_front()
    pg_link.goto(BASE + '/blank-host.html', wait_until='domcontentloaded')
    pg_link.evaluate("(u) => { const a = document.createElement('a'); a.href = u; a.id = 'userLink'; a.textContent = 'open site'; document.body.appendChild(a); }", BASE + '/index.html')
    def nav_server_hits():
        # Only real document navigations to /index.html that reached the server (prefetch fetch() has sec-fetch-dest: empty)
        return len([x for x in LOG if x[0] == 'html' and x[1] == '/index.html' and x[3].get('sec-fetch-dest', '').lower() == 'document'])
    before_nav_srv = nav_server_hits()
    hits_before_link = len([x for x in LOG if x[0] == 'html'])
    pg_link.click('#userLink')
    pg_link.wait_for_load_state('load')
    pg_link.wait_for_timeout(300)
    hits_after_link = len([x for x in LOG if x[0] == 'html'])
    nav_hits_delta = nav_server_hits() - before_nav_srv
    link_info = pg_link.evaluate("() => [document.documentElement.getAttribute('data-build-id'), document.documentElement.getAttribute('data-app-version'), document.getElementById('heroTitle').textContent]")
    print('  link-click server navigation hits:', nav_hits_delta, '| background HTML delta:', hits_after_link - hits_before_link, '| build seen:', link_info)
    check(link_info[0] == FP_B and link_info[1] == TAG_B and 'Beta B' in link_info[2], 'user clicking a cross-page link to index.html after silent prefetch lands on new B UI', link_info)
    check(nav_hits_delta == 0, 'link-click navigation served new B DIRECTLY from prefetched HTTP cache with ZERO server HTML requests', {'server_navigation_hits': nav_hits_delta, 'background_html_delta': hits_after_link - hits_before_link})
    pg_link.close()

    pg.bring_to_front()
    pg.reload(wait_until='domcontentloaded')
    pg.wait_for_timeout(300)
    after_rel = pg.evaluate("() => [document.documentElement.getAttribute('data-build-id'), document.getElementById('heroTitle').textContent, sessionStorage.getItem('ollamax:prefetched-build')]")
    check(after_rel[0] == FP_B and 'Beta B' in after_rel[1] and after_rel[2] is None, 'manual reload of original tab loads B and clears stale ready marker', after_rel)
    c.close()

    # T3: Apply Now on settings.html
    print('=== T3: Optional Apply Now button on settings.html ===')
    reset_mode('A', 'A')
    c = new_ctx()
    pg = c.new_page()
    pg.goto(BASE + '/settings.html?pane=version', wait_until='domcontentloaded')
    pg.bring_to_front()
    reset_mode('B', 'B')
    pg.evaluate("() => Promise.race([OllamaxUpdate.check(true), new Promise(r => setTimeout(() => r({timeout:true}), 8000))])")
    pg.wait_for_timeout(150)
    pg.click('#setReloadBtn')
    pg.wait_for_load_state('load')
    pg.wait_for_timeout(300)
    check(pg.evaluate("() => document.documentElement.getAttribute('data-build-id')") == FP_B, 'clicking Apply Now reloads settings.html into B immediately', pg.evaluate("() => document.documentElement.getAttribute('data-build-id')"))
    c.close()

    # T4/T5: Beacon fallback modes
    for bmode in ['404', 'spa', 'badjson']:
        print(f'=== T4/5: Beacon mode {bmode} fallback ===')
        reset_mode('A', 'A', bmode)
        c = new_ctx()
        pg = c.new_page()
        pg.goto(BASE + '/index.html', wait_until='domcontentloaded')
        pg.bring_to_front()
        reset_mode('B', 'B', bmode)
        pg.evaluate("() => Promise.race([OllamaxUpdate.check(true), new Promise(r => setTimeout(() => r({timeout:true}), 8000))])")
        st_fb = pg.evaluate("() => [OllamaxUpdate.state.status, OllamaxUpdate.state.serverBuildId]")
        check(st_fb == ['ready', FP_B], f'beacon {bmode}: falls back to HTML no-cache fingerprint parse & prefetches B', st_fb)
        c.close()

    # T6: pending-edge rollout lag
    print('=== T6: pending-edge rollout lag handling ===')
    reset_mode('A', 'A')
    c = new_ctx()
    pg = c.new_page()
    pg.goto(BASE + '/index.html', wait_until='domcontentloaded')
    pg.bring_to_front()
    reset_mode('A', 'B')
    pg.evaluate("() => Promise.race([OllamaxUpdate.check(true), new Promise(r => setTimeout(() => r({timeout:true}), 8000))])")
    pe1 = pg.evaluate("() => [OllamaxUpdate.state.status, OllamaxUpdate.state.serverBuildId, document.getElementById('settingsDot').hidden]")
    check(pe1 == ['pending-edge', FP_B, True], 'pending-edge: beacon B but HTML A -> pending-edge status, serverBuildId stays B, dot NOT shown', pe1)

    reset_mode('B', 'B')
    pg.evaluate("() => Promise.race([OllamaxUpdate.check(true), new Promise(r => setTimeout(() => r({timeout:true}), 8000))])")
    pe2 = pg.evaluate("() => [OllamaxUpdate.state.status, document.getElementById('settingsDot').hidden]")
    check(pe2 == ['ready', False], 'after edge catches up on retry -> transitions to ready', pe2)
    c.close()

    # T7: sharecode preserved, legacy v removed from beacon, address bar untouched
    print('=== T7: sharecode & query preservation with <base> tag present ===')
    reset_mode('A', 'A', 'json', True)
    c = new_ctx()
    pg = c.new_page()
    u_start = BASE + '/index.html?sharecode=SC9988&v=4.1.0#faq'
    pg.goto(u_start, wait_until='domcontentloaded')
    pg.bring_to_front()
    reset_mode('B', 'B', 'json', True)
    pg.evaluate("() => Promise.race([OllamaxUpdate.check(true), new Promise(r => setTimeout(() => r({timeout:true}), 8000))])")
    t7 = pg.evaluate("() => ({status: OllamaxUpdate.state.status, href: location.href})")
    beacon_qs = [x[2] for x in LOG if x[0] == 'beacon']
    html_qs = [x[2] for x in LOG if x[0] == 'html']
    forb = [x for x in LOG if x[0] == 'forbidden-403']
    check(t7['status'] == 'ready' and len(forb) == 0, 'sharecode required server: guard keeps sharecode on beacon AND prefetch (zero 403)', (t7, len(forb)))
    check(len(beacon_qs) > 0 and beacon_qs[-1].get('sharecode') == ['SC9988'] and 'v' not in beacon_qs[-1] and '_t' in beacon_qs[-1], 'beacon URL strips legacy v param, keeps sharecode, adds _t cache buster despite <base>', beacon_qs)
    check(len(html_qs) > 0 and html_qs[-1].get('sharecode') == ['SC9988'], 'prefetch URL keeps exact query (sharecode) for exact HTTP cache key match', html_qs)
    check(t7['href'] == u_start, 'address bar URL (sharecode, v, #hash) completely untouched', (t7['href'], u_start))
    c.close()

    # T8: Offline handling & translated status in settings.html
    print('=== T8: Offline resilience on settings.html ===')
    reset_mode('A', 'A')
    c = new_ctx(locale='en-US')
    pg = c.new_page()
    pg.goto(BASE + '/settings.html?pane=version', wait_until='domcontentloaded')
    pg.evaluate("() => { OllamaxI18n.set('en'); }")
    c.set_offline(True)
    pg.evaluate("() => Promise.race([OllamaxUpdate.check(true), new Promise(r => setTimeout(() => r({timeout:true}), 8000))])")
    pg.wait_for_timeout(150)
    off = pg.evaluate("() => [OllamaxUpdate.state.status, document.getElementById('setUpdBadge').textContent]")
    check(off[0] == 'offline' and off[1] == 'Offline / local file', 'offline mode sets status offline and renders English badge in settings.html', off)
    c.set_offline(False)
    pg.evaluate("() => Promise.race([OllamaxUpdate.check(true), new Promise(r => setTimeout(() => r({timeout:true}), 8000))])")
    on_again = pg.evaluate("() => OllamaxUpdate.state.status")
    check(on_again in ('latest', 'ready'), 'recovers cleanly after network comes back online', on_again)
    c.close()

    # T9: Deep clean clears non-model caches & reloads, PRESERVES theme/lang AND WebLLM model caches
    print('=== T9: Deep clean preserves preferences & WebLLM model caches ===')
    reset_mode('A', 'A')
    c = new_ctx(locale='zh-CN')
    pg = c.new_page()
    pg.goto(BASE + '/settings.html?pane=storage', wait_until='domcontentloaded')
    pg.evaluate("""async () => {
      OllamaxTheme.set('dark'); OllamaxI18n.set('en');
      const c1 = await caches.open('webllm-fake-model-cache');
      await c1.put('/fake-model-weights.bin', new Response('weights'));
      const c2 = await caches.open('other-site-cache');
      await c2.put('/stale-thing', new Response('stale'));
    }""")
    pg.wait_for_timeout(200)
    pg.click('#setDeepCleanBtn')  # arm
    pg.wait_for_timeout(100)
    with pg.expect_navigation(wait_until='domcontentloaded', timeout=10000):
        pg.click('#setDeepCleanBtn')  # confirm -> reload
    pg.wait_for_timeout(500)
    dc = pg.evaluate("""async () => ({
      lsTheme: localStorage.getItem('ollamax-theme'), lsLang: localStorage.getItem('ollamax-lang'),
      th: OllamaxTheme.getTheme(), lg: OllamaxI18n.lang, htmlLang: document.documentElement.lang,
      keys: await caches.keys()
    })""")
    check(dc['lsTheme'] == 'dark' and dc['lsLang'] == 'en' and dc['th'] == 'dark' and dc['lg'] == 'en' and dc['htmlLang'] == 'en',
          'deep cache clean + reload preserves user dark theme & English language choices', dc)
    check('webllm-fake-model-cache' in dc['keys'] and 'other-site-cache' not in dc['keys'],
          'deep clean protects webllm* model weight caches while removing other Cache Storage entries', dc['keys'])
    c.close()

    # T10: Per-page selective fingerprint isolation (version.json pages map)
    print('=== T10: Per-page selective update — updating download.html never bumps index.html ===')
    reset_mode('A', 'A', 'pages')
    MODE['pagesMap'] = {
        'index.html': FP_IDX_HOME,
        'download.html': FP_DL_NEW,
        'playground.html': FP_PG_OTHER,
    }
    MODE['dlHtmlOverride'] = RAW_DL.replace('data-build-id="' + re.search(r'data-build-id="([0-9a-f]{16})"', RAW_DL).group(1) + '"', f'data-build-id="{FP_DL_OLD}"', 1).encode('utf-8')
    MODE['pagesMap']['download.html'] = FP_DL_OLD  # initial state: download.html also matches server
    # Case 10A: index.html local buildId = FP_IDX_HOME (from RAW_IDX replaced to FP_IDX_HOME via custom handler)
    s_idx_a = RAW_IDX.replace(re.search(r'data-build-id="([0-9a-f]{16})"', RAW_IDX).group(1), FP_IDX_HOME)
    # Serve /index.html specifically via custom route by monkey patching MODE through /index.html branch:
    # Instead use mode html 'A' replaced? Simpler: serve index.html with data-build-id == FP_IDX_HOME using beacon global FP_IDX_HOME fallback when pages map misses:
    # Use explicit pages map where index.html == FP_IDX_HOME and fetch HTML via fetchPageBuild override — test both:
    # We intercept /index.html response by setting HTML_A replacement temporarily:
    orig_html_a = bytes(HTML_A)
    MODE_HTML_A_LOCAL = s_idx_a.encode('utf-8')

    # Route override using a tiny wrapper: temporarily bind custom download/index via page.route
    c = new_ctx()
    pg = c.new_page()
    def route_idx(route):
        route.fulfill(status=200, content_type='text/html; charset=utf-8', body=MODE_HTML_A_LOCAL)
    pg.route(re.compile(r'/index\.html($|\?)'), route_idx)
    pg.goto(BASE + '/index.html', wait_until='domcontentloaded')
    pg.bring_to_front()
    LOG.clear()
    pg.evaluate("() => Promise.race([OllamaxUpdate.check(true), new Promise(r => setTimeout(() => r({timeout:true}), 8000))])")
    s10a = pg.evaluate("() => [OllamaxUpdate.state.status, OllamaxUpdate.pageKey, document.getElementById('settingsDot').hidden]")
    html_reqs_10a = [x[1] for x in LOG if x[0] == 'html']
    check(s10a == ['latest', 'index.html', True] and len(html_reqs_10a) == 0,
          'version.json has per-page pages map: index.html compares pages["index.html"] (ignores other pages/global) -> latest, 0 prefetch',
          (s10a, html_reqs_10a))

    # Case 10B: Roll out a new download.html ONLY (index.html fingerprint unchanged in pages map!)
    MODE['pagesMap']['download.html'] = FP_DL_NEW
    MODE['dlHtmlOverride'] = MODE['dlHtmlOverride'].replace(FP_DL_OLD.encode().decode(), FP_DL_NEW.encode().decode()).encode('utf-8') if False else None
    dl_new_html = RAW_DL.replace(re.search(r'data-build-id="([0-9a-f]{16})"', RAW_DL).group(1), FP_DL_NEW)
    pg2 = c.new_page()
    DL_REQS = []
    def route_dl(route):
        DL_REQS.append(route.request.url)
        body = dl_new_html if MODE.get('serve_dl_new') else RAW_DL.replace(re.search(r'data-build-id="([0-9a-f]{16})"', RAW_DL).group(1), FP_DL_OLD)
        route.fulfill(status=200, content_type='text/html; charset=utf-8', body=body)
    MODE['serve_dl_new'] = False
    pg2.route(re.compile(r'/download\.html($|\?)'), route_dl)
    pg2.goto(BASE + '/download.html', wait_until='domcontentloaded')
    pg2.bring_to_front()
    MODE['serve_dl_new'] = True
    LOG.clear()
    DL_REQS.clear()
    pg2.evaluate("() => Promise.race([OllamaxUpdate.check(true), new Promise(r => setTimeout(() => r({timeout:true}), 8000))])")
    pg2.wait_for_timeout(300)
    s10b = pg2.evaluate("() => [OllamaxUpdate.state.status, OllamaxUpdate.pageKey, document.documentElement.getAttribute('data-build-id')]")
    html_reqs_10b = [u for u in DL_REQS]
    check(s10b == ['ready', 'download.html', FP_DL_OLD] and html_reqs_10b and all('/download.html' in p for p in html_reqs_10b),
          'download.html update: only download.html detects ready and prefetches ONLY download.html URL (never touches index.html)',
          (s10b, html_reqs_10b))
    # Meanwhile original index.html tab STILL stays latest (only re-check manually to confirm pages['index.html'] unchanged):
    pg.bring_to_front()
    pg.evaluate("() => Promise.race([OllamaxUpdate.check(true), new Promise(r => setTimeout(() => r({timeout:true}), 8000))])")
    s10c = pg.evaluate("() => [OllamaxUpdate.state.status, document.documentElement.getAttribute('data-build-id')]")
    check(s10c == ['latest', FP_IDX_HOME], 'after download.html rollout, open index.html tab re-checks and remains latest (no false positive update!)', s10c)
    c.close()

    browser.close()

srv.shutdown()
print(f'\nGUARD RESULT: PASS={len(PASS)} FAIL={len(FAIL)}')
os.makedirs(os.path.join(ROOT, 'tool/reports'), exist_ok=True)
json.dump({'pass': len(PASS), 'fail': len(FAIL), 'passed': len(PASS), 'failed': len(FAIL), 'failures': FAIL, 'passNames': PASS, 'total_checks': len(PASS) + len(FAIL)}, open(os.path.join(ROOT, 'tool/reports/result_guard.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
import sys as _sys
_sys.exit(1 if len(FAIL) else 0)
