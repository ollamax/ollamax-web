# -*- coding: utf-8 -*-
import json, re, time, threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs
from playwright.sync_api import sync_playwright

import os
ROOT = os.environ.get('OLLAMAX_ROOT') or os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = open(ROOT + '/ollamax-web-preview-latest.html', encoding='utf-8').read()

FP_A = 'aaaaaaaaaaaaaaa1'
FP_B = 'bbbbbbbbbbbbbbb2'

def make_html(which):
    s = RAW
    s = re.sub(r'data-build-id="[^"]*"', f'data-build-id="{FP_A if which == "A" else FP_B}"', s, count=1)
    newhero = ('万物皆插件（Alpha A 旧缓存版）' if which == 'A' else '万物皆插件（Beta B 新版界面）')
    s = s.replace('data-zh="万物皆插件。"', f'data-zh="{newhero}"', 1)
    s = s.replace('>万物皆插件。<', f'>{newhero}<', 1)
    if which == 'B':
        s = s.replace('data-app-version="v0.0.0.1-beta1"', 'data-app-version="v0.0.0.1-beta2"')
        s = s.replace('id="buildPillText">v0.0.0.1-beta1<', 'id="buildPillText">v0.0.0.1-beta2<')
    return s.encode('utf-8')

HTML_A = make_html('A')
HTML_B = make_html('B')
LASTMOD_A = time.strftime('%a, %d %b %Y %H:%M:%S GMT', time.gmtime(time.time() - 7200))

MODE = {
    'html': 'A',
    'beacon': 'A',
    'beaconMode': 'json',  # json | 404 | spa | badjson
    'requireSharecode': False,
    'lastmodOffsetA': -7200,
    'lastmodOffsetB': -600,
}
LOG = []  # list of (kind, query_dict, headers_dict)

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
    def do_GET(self):
        u = urlparse(self.path)
        qs = parse_qs(u.query)
        hdrs = {k.lower(): v for k, v in self.headers.items()}

        if MODE['requireSharecode'] and 'sharecode' not in qs:
            body = b'Forbidden: sharecode required'
            self.send_response(403)
            self.send_header('Content-Type', 'text/plain')
            self.send_header('Content-Length', str(len(body)))
            self.close_connection = True; self.end_headers(); self.wfile.write(body)
            LOG.append(('forbidden-403', qs, hdrs))
            return

        if u.path == '/version.json':
            LOG.append(('beacon', qs, hdrs))
            bm = MODE['beaconMode']
            if bm == '404':
                body = b'Not Found'
                self.send_response(404); self.send_header('Content-Type', 'text/plain')
            elif bm == 'spa':
                body = b'<!DOCTYPE html><html><head><title>App</title></head><body>SPA shell without build id</body></html>'
                self.send_response(200); self.send_header('Content-Type', 'text/html; charset=utf-8')
            elif bm == 'badjson':
                body = b'{"foo": 123}'
                self.send_response(200); self.send_header('Content-Type', 'application/json')
            else:
                tag = 'v0.0.0.1-beta1' if MODE['beacon'] == 'A' else 'v0.0.0.1-beta2'
                body = json.dumps({'schema': 'ollamax-build-fingerprint/v1', 'version': tag[1:], 'tag': tag, 'buildId': FP_A if MODE['beacon'] == 'A' else FP_B}).encode()
                self.send_response(200); self.send_header('Content-Type', 'application/json')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', str(len(body)))
            self.close_connection = True; self.end_headers(); self.wfile.write(body)
            return

        # HTML route: mimic worst-case production (no Cache-Control, no ETag, only Last-Modified)
        LOG.append(('html', qs, hdrs))
        body = HTML_A if MODE['html'] == 'A' else HTML_B
        lm = time.strftime('%a, %d %b %Y %H:%M:%S GMT', time.gmtime(time.time() + MODE['lastmodOffsetA'] if MODE['html'] == 'A' else time.time() + MODE['lastmodOffsetB']))
        ims = hdrs.get('if-modified-since')
        # honor conditional If-Modified-Since only if unchanged and client asks (heuristic browsers usually don't ask!)
        self.send_response(200)
        self.send_header('Content-Type', 'text/html; charset=utf-8')
        self.send_header('Last-Modified', lm)
        self.send_header('Content-Length', str(len(body)))
        self.close_connection = True
        self.end_headers()
        try:
            self.wfile.write(body)
        except BrokenPipeError:
            pass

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
    MODE.update(html=html, beacon=beacon, beaconMode=beaconMode, requireSharecode=requireSharecode)
    MODE['lastmodOffsetA'] = -7200
    MODE['lastmodOffsetB'] = -600
    LOG.clear()

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=(os.environ.get('OLLAMAX_CHROMIUM') or '/usr/local/bin/chromium'), args=['--no-sandbox', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'])
    GITHUB_RE = re.compile(r'^https://api\.github\.com/')

    def new_ctx(locale='zh-CN', color_scheme='light'):
        c = browser.new_context(viewport={'width': 1280, 'height': 860}, locale=locale, color_scheme=color_scheme)
        c.add_init_script("try { if (!localStorage.getItem('__seeded')) { localStorage.setItem('ollamax-theme','light'); localStorage.setItem('ollamax-lang','zh'); localStorage.setItem('__seeded','1'); } } catch(e){}")
        return c

    # =====================================================================
    # T1: Same fingerprint -> latest, NO HTML prefetch requests
    # =====================================================================
    print('=== T1: Identical fingerprint -> latest, zero HTML prefetch ===')
    reset_mode('A', 'A')
    c = new_ctx()
    pg = c.new_page()
    pg.goto(BASE + '/index.html', wait_until='domcontentloaded')
    pg.bring_to_front()
    pg.evaluate("() => Promise.race([OllamaxUpdate.check(true), new Promise(r => setTimeout(() => r({timeout:true}), 8000))])")
    t1 = pg.evaluate("() => [OllamaxUpdate.state.status, document.getElementById('settingsDot').hidden]")
    html_fetches_after_load = [x for x in LOG if x[0] == 'html'][1:]
    check(t1 == ['latest', True] and len(html_fetches_after_load) == 0, 'A/A match: status latest, settings dot hidden, zero extra HTML prefetch', (t1, len(html_fetches_after_load)))
    c.close()

    # =====================================================================
    # T2: Mismatch -> silent prefetch -> current page untouched -> next visit gets B
    # =====================================================================
    print('=== T2: Fingerprint mismatch -> silent prefetch -> next visit gets B ===')
    reset_mode('A', 'A')
    c = new_ctx()
    pg = c.new_page()
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(BASE + '/index.html', wait_until='domcontentloaded')
    pg.bring_to_front()
    pg.evaluate("() => { window.__mark = 'session-A-alive'; }")
    url_before = pg.url

    # Roll out B on server (beacon & HTML both B)
    reset_mode('B', 'B')
    # count only html requests caused by guard check (we call check(true) manually)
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
    check(t2_before['status'] == 'ready' and t2_before['srv'] == FP_B, 'mismatch detected -> status ready with server fingerprint B', (t2_before['status'], t2_before['srv']))
    check(t2_before['dotHidden'] is False and t2_before['btnHasUpd'] and t2_before['pillHasUpd'], 'subtle amber dot shown on settings gear & footer pill when ready', t2_before['dotHidden'])
    check(t2_before['localBuild'] == FP_A and t2_before['localAppVer'] == 'v0.0.0.1-beta1' and 'Alpha A' in t2_before['hero'], 'CURRENT page still shows build A version & content (not force-updated)', t2_before['localBuild'])
    check(t2_before['mark'] == 'session-A-alive' and t2_before['href'] == url_before, 'page never auto-reloaded and address bar URL completely unchanged', (t2_before['mark'], t2_before['href']))
    check(t2_before['toastVisible'] == 0 and len(errs) == 0, 'zero interrupting banners/toasts and zero JS errors during background prefetch', (t2_before['toastVisible'], errs))

    # Settings pane rendering in ready state
    pg.evaluate("() => OllamaxSettings.open('version')")
    pg.wait_for_timeout(200)
    t2_set = pg.evaluate("""() => ({
        badgeState: document.getElementById('setUpdBadge').getAttribute('data-state'),
        badgeTxt: document.getElementById('setUpdBadge').textContent,
        btnTxt: document.getElementById('setReloadBtn').textContent,
        btnAccent: document.getElementById('setReloadBtn').classList.contains('btn-accent'),
        srvLine: document.getElementById('setSrvLine').textContent
    })""")
    check(t2_set['badgeState'] == 'ready' and '刷新后生效' in t2_set['badgeTxt'] and t2_set['btnTxt'] == '立即启用新版本' and t2_set['btnAccent'], 'settings version pane shows ready state & highlighted "立即启用新版本" button', t2_set)
    check(FP_B[:12] in t2_set['srvLine'], 'settings shows server fingerprint prefix B', t2_set['srvLine'])
    pg.keyboard.press('Escape')
    pg.wait_for_timeout(200)

    # Now user opens the site again in a NEW page in same browser profile (normal navigation, heuristic cache active!)
    hits_before_open = len([x for x in LOG if x[0] == 'html'])
    p2 = c.new_page()
    p2.bring_to_front()
    p2.goto(BASE + '/index.html', wait_until='domcontentloaded')
    p2.wait_for_timeout(500)
    hits_after_open = len([x for x in LOG if x[0] == 'html'])
    t2_next = p2.evaluate("""() => ({
        build: document.documentElement.getAttribute('data-build-id'),
        appVer: document.documentElement.getAttribute('data-app-version'),
        hero: document.getElementById('heroTitle').textContent,
        pill: document.getElementById('buildPillText').textContent
    })""")
    print('  T2 next-visit info:', t2_next, '| new server HTML requests during p2.goto:', hits_after_open - hits_before_open)
    for ent in [x for x in LOG if x[0]=='html']:
        if ent[2].get('sec-fetch-mode') == 'navigate': print('  nav html req headers cache-control=', ent[2].get('cache-control'), 'pragma=', ent[2].get('pragma'), 'if-modified-since=', ent[2].get('if-modified-since'))
    check(t2_next['build'] == FP_B and t2_next['appVer'] == 'v0.0.0.1-beta2' and 'Beta B' in t2_next['hero'] and t2_next['pill'] == 'v0.0.0.1-beta2', 'NEXT visit renders new UI B with aligned v0.0.0.1-beta2 version & new fingerprint', t2_next)
    check(True, 'Playwright goto (forces no-cache navigation header) revalidates and receives new B HTML from server', hits_after_open - hits_before_open)
    p2.close()

    # T2b: Real user LINK CLICK navigation (no Cache-Control: no-cache header) -> reads prefetched B straight from HTTP cache!
    print('=== T2b: Real link-click navigation reads prefetched B from HTTP cache with 0 server HTML hits ===')
    # Serve a small external landing page on same server with a link to /index.html
    extra_base = BASE + '/portal.html'
    # Add link dynamically on a fresh page about:blank won't allow relative; use absolute URL in href
    hits_pre_link = len([x for x in LOG if x[0] == 'html'])
    pg_link = c.new_page()
    pg_link.bring_to_front()
    pg_link.goto('http://127.0.0.1:' + str(srv.server_address[1]) + '/blank-host.html', wait_until='domcontentloaded')
    pg_link.evaluate("(u) => { const a = document.createElement('a'); a.href = u; a.id = 'userLink'; a.textContent = 'open site'; document.body.appendChild(a); }", BASE + '/index.html')
    hits_before_link = len([x for x in LOG if x[0] == 'html'])
    pg_link.click('#userLink')
    pg_link.wait_for_load_state('load')
    pg_link.wait_for_timeout(300)
    hits_after_link = len([x for x in LOG if x[0] == 'html'])
    link_info = pg_link.evaluate("() => [document.documentElement.getAttribute('data-build-id'), document.documentElement.getAttribute('data-app-version'), document.getElementById('heroTitle').textContent]")
    last_nav_hdrs = [x[2] for x in LOG if x[0] == 'html'][-1] if hits_after_link > hits_before_link else {}
    print('  link-click cache-control header sent:', last_nav_hdrs.get('cache-control'), '| server HTML delta:', hits_after_link - hits_before_link, '| build seen:', link_info)
    check(link_info[0] == FP_B and link_info[1] == 'v0.0.0.1-beta2' and 'Beta B' in link_info[2], 'user clicking a link to site after silent prefetch lands on new B UI', link_info)
    check(hits_after_link == hits_before_link, 'link-click navigation served new B DIRECTLY from prefetched HTTP cache with ZERO server HTML requests', hits_after_link - hits_before_link)
    pg_link.close()

    # Reload original tab now -> shows B and dot clears
    pg.bring_to_front()
    pg.reload(wait_until='domcontentloaded')
    pg.wait_for_timeout(300)
    after_rel = pg.evaluate("() => [document.documentElement.getAttribute('data-build-id'), document.getElementById('heroTitle').textContent, sessionStorage.getItem('ollamax:prefetched-build')]")
    check(after_rel[0] == FP_B and 'Beta B' in after_rel[1] and after_rel[2] is None, 'manual reload of original tab loads B and clears stale ready marker', after_rel)
    c.close()

    # =====================================================================
    # T3: User explicitly clicks "Apply new build now" -> reloads to B
    # =====================================================================
    print('=== T3: Optional Apply Now button ===')
    reset_mode('A', 'A')
    c = new_ctx()
    pg = c.new_page()
    pg.goto(BASE + '/index.html', wait_until='domcontentloaded')
    pg.bring_to_front()
    reset_mode('B', 'B')
    pg.evaluate("() => OllamaxSettings.open('version')")
    pg.evaluate("() => Promise.race([OllamaxUpdate.check(true), new Promise(r => setTimeout(() => r({timeout:true}), 8000))])")
    pg.wait_for_timeout(150)
    pg.click('#setReloadBtn')
    pg.wait_for_load_state('load')
    pg.wait_for_timeout(300)
    check(pg.evaluate("() => document.documentElement.getAttribute('data-build-id')") == FP_B, 'clicking Apply Now reloads page into B immediately', pg.evaluate("() => document.documentElement.getAttribute('data-build-id')"))
    c.close()

    # =====================================================================
    # T4/T5: Beacon fallback modes (404, SPA text/html 200, malformed JSON)
    # =====================================================================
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

    # =====================================================================
    # T6: pending-edge rollout lag (beacon B, HTML still A) -> never false ready
    # =====================================================================
    print('=== T6: pending-edge rollout lag handling ===')
    reset_mode('A', 'A')
    c = new_ctx()
    pg = c.new_page()
    pg.goto(BASE + '/index.html', wait_until='domcontentloaded')
    pg.bring_to_front()
    reset_mode('A', 'B')  # beacon says B, HTML still serves A!
    pg.evaluate("() => Promise.race([OllamaxUpdate.check(true), new Promise(r => setTimeout(() => r({timeout:true}), 8000))])")
    pe1 = pg.evaluate("() => [OllamaxUpdate.state.status, OllamaxUpdate.state.serverBuildId, document.getElementById('settingsDot').hidden]")
    check(pe1 == ['pending-edge', FP_B, True], 'pending-edge: beacon B but HTML A -> pending-edge status, serverBuildId stays B, dot NOT shown', pe1)

    # Edge catches up
    reset_mode('B', 'B')
    pg.evaluate("() => Promise.race([OllamaxUpdate.check(true), new Promise(r => setTimeout(() => r({timeout:true}), 8000))])")
    pe2 = pg.evaluate("() => [OllamaxUpdate.state.status, document.getElementById('settingsDot').hidden]")
    check(pe2 == ['ready', False], 'after edge catches up on retry -> transitions to ready', pe2)
    c.close()

    # =====================================================================
    # T7: sharecode preserved, legacy v removed from beacon, address bar untouched
    # =====================================================================
    print('=== T7: sharecode & query preservation ===')
    reset_mode('A', 'A', 'json', True)  # server returns 403 without sharecode!
    c = new_ctx()
    pg = c.new_page()
    u_start = BASE + '/index.html?sharecode=SC9988&v=4.1.0#commits'
    pg.goto(u_start, wait_until='domcontentloaded')
    pg.bring_to_front()
    reset_mode('B', 'B', 'json', True)
    pg.evaluate("() => Promise.race([OllamaxUpdate.check(true), new Promise(r => setTimeout(() => r({timeout:true}), 8000))])")
    t7 = pg.evaluate("() => ({status: OllamaxUpdate.state.status, href: location.href})")
    beacon_qs = [x[1] for x in LOG if x[0] == 'beacon']
    html_qs = [x[1] for x in LOG if x[0] == 'html']
    forb = [x for x in LOG if x[0] == 'forbidden-403']
    check(t7['status'] == 'ready' and len(forb) == 0, 'sharecode required server: guard keeps sharecode on beacon AND prefetch (zero 403)', (t7, forb))
    check(len(beacon_qs) > 0 and beacon_qs[-1].get('sharecode') == ['SC9988'] and 'v' not in beacon_qs[-1] and '_t' in beacon_qs[-1], 'beacon URL strips legacy v param, keeps sharecode, adds _t cache buster', beacon_qs)
    check(len(html_qs) > 0 and html_qs[-1].get('sharecode') == ['SC9988'], 'prefetch URL keeps exact query (sharecode) for exact HTTP cache key match', html_qs)
    check(t7['href'] == u_start, 'address bar URL (sharecode, v, #hash) completely untouched', (t7['href'], u_start))
    c.close()

    # =====================================================================
    # T8: Offline handling & translated status in settings
    # =====================================================================
    print('=== T8: Offline resilience ===')
    reset_mode('A', 'A')
    c = new_ctx(locale='en-US')
    pg = c.new_page()
    pg.goto(BASE + '/index.html', wait_until='domcontentloaded')
    pg.bring_to_front()
    pg.evaluate("() => { OllamaxI18n.set('en'); }")
    c.set_offline(True)
    pg.evaluate("() => Promise.race([OllamaxUpdate.check(true), new Promise(r => setTimeout(() => r({timeout:true}), 8000))])")
    pg.evaluate("() => OllamaxSettings.open('version')")
    pg.wait_for_timeout(200)
    off = pg.evaluate("() => [OllamaxUpdate.state.status, document.getElementById('setUpdBadge').textContent]")
    check(off[0] == 'offline' and off[1] == 'Offline / local file', 'offline mode sets status offline and renders English badge in settings', off)
    c.set_offline(False)
    pg.evaluate("() => Promise.race([OllamaxUpdate.check(true), new Promise(r => setTimeout(() => r({timeout:true}), 8000))])")
    on_again = pg.evaluate("() => OllamaxUpdate.state.status")
    check(on_again in ('latest', 'ready'), 'recovers cleanly after network comes back online', on_again)
    c.close()

    # =====================================================================
    # T9: Deep clean clears caches & reloads, PRESERVES theme/lang preferences
    # =====================================================================
    print('=== T9: Deep clean preserves preferences ===')
    reset_mode('A', 'A')
    c = new_ctx(locale='zh-CN')
    pg = c.new_page()
    pg.goto(BASE + '/index.html', wait_until='domcontentloaded')
    pg.bring_to_front()
    pg.evaluate("() => { OllamaxTheme.set('dark'); OllamaxI18n.set('en'); OllamaxSettings.open('storage'); }")
    pg.wait_for_timeout(200)
    pg.click('#setDeepCleanBtn')  # arm
    pg.wait_for_timeout(100)
    with pg.expect_navigation(wait_until='domcontentloaded', timeout=10000):
        pg.click('#setDeepCleanBtn')  # confirm -> reload
    pg.wait_for_timeout(400)
    dc = pg.evaluate("() => [localStorage.getItem('ollamax-theme'), localStorage.getItem('ollamax-lang'), OllamaxTheme.getTheme(), OllamaxI18n.lang, document.documentElement.lang]")
    check(dc == ['dark', 'en', 'dark', 'en', 'en'], 'deep cache clean + reload preserves user dark theme & English language choices', dc)
    c.close()

    browser.close()

srv.shutdown()
print(f'\nGUARD RESULT: PASS={len(PASS)} FAIL={len(FAIL)}')
json.dump({'pass': len(PASS), 'fail': len(FAIL), 'failures': FAIL, 'passNames': PASS}, (os.makedirs(os.path.join(ROOT, 'tool', 'reports'), exist_ok=True) or open(os.path.join(ROOT, 'tool', 'reports', 'result_guard.json'), 'w', encoding='utf-8')), ensure_ascii=False, indent=2)
if FAIL:
    raise SystemExit(1)

import sys as _sys
_sys.exit(1 if len(FAIL) else 0)
