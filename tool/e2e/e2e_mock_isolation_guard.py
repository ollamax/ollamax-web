import re
"""E2E lane: Mock gate isolation without test flags, fingerprint alignment with version.json, live silent prefetch + next-refresh swap + stale-edge protection."""
import json
import sys
import os
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'lib'))
from playwright.sync_api import sync_playwright
from test_server import RunningServer, SiteState
from e2e_base import LaneResult, CHROMIUM, ROOT

R = LaneResult('e2e_mock_isolation_guard')
RAW = open(f'{ROOT}/dist/playground.html', encoding='utf-8').read()
VER = json.load(open(f'{ROOT}/version.json', encoding='utf-8'))

FP_A = 'aaaaaaaaaaaaaaa1'
FP_B = 'bbbbbbbbbbbbbbb2'


def make_html(build_id, marker_text=None):
    import re
    s = re.sub(r'data-build-id="[^"]*"', f'data-build-id="{build_id}"', RAW, count=1)
    # Keep <meta name="ollamax-build-id"> content consistent with <html data-build-id> so all fingerprint carriers agree.
    s = re.sub(r'(<meta\s+name="ollamax-build-id"\s+content=")[^"]*(")', lambda mm: mm.group(1) + build_id + mm.group(2), s, count=1)
    if marker_text:
        # Marker in DOM body (immune to i18n rewriting document.title on boot).
        marker_html = f'<span id="pgBuildTestMarker" style="display:none">{marker_text}</span>'
        s = s.replace('</body>', marker_html + '</body>', 1)
        assert marker_html in s, 'marker insertion failed'
    return s


with RunningServer() as srv, sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=CHROMIUM, args=['--no-sandbox'])

    # 1. NO ?pgtest=1 and NO __OLLAMAX_TEST_HOOKS__ -> mock must refuse to enable!
    ctx = b.new_context(viewport={'width': 1280, 'height': 900})
    pg = R.attach(ctx.new_page())
    pg.set_default_timeout(6000)
    pg.set_default_navigation_timeout(30000)
    pg.goto(srv.base_url + '/playground.html', wait_until='domcontentloaded')
    pg.wait_for_function('() => !!window.OllamaxPlayground', timeout=8000)
    res = pg.evaluate("() => { const r = window.OllamaxPlayground.__enableMockForTests({}); return { r, isMock: window.OllamaxPlayground.getState().isMock }; }")
    R.check('without ?pgtest=1 or test hook flag, __enableMockForTests returns false', res['r'] is False, f'res={res}')
    R.check('isMock stays false when mock activation rejected', res['isMock'] is False)
    R.check('MOCK badge is hidden in normal production mode', not pg.locator('#pgMockBadge').is_visible())

    # Version.json alignment from live server fetch
    vj = pg.evaluate("() => fetch('/version.json', { cache: 'no-store', credentials: 'omit' }).then(r => r.json())")
    bid = pg.get_attribute('html', 'data-build-id')
    R.check('live version.json pages[playground.html] equals HTML page data-build-id', vj.get('pages', {}).get('playground.html') == bid and len(bid) == 16 and len(vj.get('buildId', '')) == 16, f'vj={vj} vs {bid}')
    R.check('version.json tag/version align with installer baseline AND dual-track webVersion/webSeq present', re.fullmatch(r'v\d+\.\d+\.\d+(?:\.\d+)?-beta\d+(?:\.\d+)?', vj.get('tag') or '') is not None and vj.get('version') == vj.get('tag', '').lstrip('v') and vj.get('schema') == 'ollamax-build-fingerprint/v1' and isinstance(vj.get('webSeq'), int) and vj.get('webVersion') == f"{vj.get('tag')}-web.{vj.get('webSeq')}" and re.fullmatch(r'v\d+\.\d+\.\d+(?:\.\d+)?-beta\d+(?:\.\d+)?-web\.[1-9]\d*', vj.get('webVersion', '')) is not None, f'vj={vj}')
    R.check('single html data-web-version attribute matching version.json webVersion', pg.evaluate("() => document.querySelectorAll('html[data-web-version]').length") == 1 and pg.get_attribute('html', 'data-web-version') == vj.get('webVersion'))
    ctx.close()

    # 1b. Explicit test hook flag (without query string) allows mock cleanly
    ctx_hook = b.new_context(viewport={'width': 1280, 'height': 900})
    ctx_hook.add_init_script('window.__OLLAMAX_TEST_HOOKS__ = true;')
    pg_h = R.attach(ctx_hook.new_page())
    pg_h.set_default_navigation_timeout(30000)
    pg_h.goto(srv.base_url + '/playground.html', wait_until='domcontentloaded')
    pg_h.wait_for_function('() => !!window.OllamaxPlayground', timeout=8000)
    ok_h = pg_h.evaluate("() => window.OllamaxPlayground.__enableMockForTests({})")
    R.check('window.__OLLAMAX_TEST_HOOKS__=true explicitly unlocks mock without query param', ok_h is True and R.state(pg_h)['isMock'] is True)
    ctx_hook.close()

    # 2. Silent fingerprint mismatch -> prefetch new build in background -> next manual refresh gets new UI
    HTML_A = make_html(FP_A, 'OLLAMAX_HERO_MARK_A')
    HTML_B = make_html(FP_B, 'OLLAMAX_HERO_MARK_B')
    st = SiteState()
    st.set_html(HTML_A)
    st.set_version({'schema': 'ollamax-build-fingerprint/v1', 'version': VER['version'], 'tag': VER['tag'], 'buildId': FP_A})

    with RunningServer(st) as fsrv:
        ctx2 = b.new_context(viewport={'width': 1280, 'height': 900})
        pg2 = R.attach(ctx2.new_page())
        pg2.set_default_navigation_timeout(30000)
        url_before = fsrv.base_url + '/'
        pg2.goto(url_before, wait_until='domcontentloaded')
        pg2.wait_for_function('() => !!window.OllamaxPlayground', timeout=8000)
        R.check('initial page shows build A marker', pg2.locator('#pgBuildTestMarker').text_content() == 'OLLAMAX_HERO_MARK_A' and pg2.get_attribute('html', 'data-build-id') == FP_A)
        R.check('initial settings update dot is hidden when fingerprints match', not pg2.locator('#settingsDot').is_visible())

        # Switch server to build B while page stays open (simulates new deployment)
        st.set_html(HTML_B)
        st.set_version({'schema': 'ollamax-build-fingerprint/v1', 'version': VER['version'], 'tag': VER['tag'], 'buildId': FP_B})

        # Trigger online event (resets MIN_GAP & runs immediate check like a reconnecting client)
        pg2.evaluate("() => window.dispatchEvent(new Event('online'))")
        try:
            pg2.wait_for_function("() => !document.getElementById('settingsDot').hidden", timeout=8000)
            dot_shown = True
        except Exception:
            dot_shown = False
        R.check('fingerprint mismatch triggers background prefetch and lights update dot (#settingsDot)', dot_shown)
        R.check('page was NOT force-reloaded mid-session (still showing build A DOM)', pg2.get_attribute('html', 'data-build-id') == FP_A and pg2.locator('#pgBuildTestMarker').text_content() == 'OLLAMAX_HERO_MARK_A')
        R.check('address bar URL unchanged by update guard', pg2.url == url_before, f'url={pg2.url}')

        # Manual refresh now -> serves new build B and shows new UI!
        pg2.reload(wait_until='domcontentloaded')
        pg2.wait_for_function('() => !!window.OllamaxPlayground', timeout=8000)
        R.check('manual refresh loads new build B fingerprint & new hero UI', pg2.get_attribute('html', 'data-build-id') == FP_B and pg2.locator('#pgBuildTestMarker').text_content() == 'OLLAMAX_HERO_MARK_B')

        # Edge-poisoning guard: beacon says FP_C but server HTML edge cache still returns old HTML_A (mismatched build)
        st.set_html(HTML_A)
        st.set_version({'schema': 'ollamax-build-fingerprint/v1', 'version': VER['version'], 'tag': VER['tag'], 'buildId': 'ccccccccccccccc3'})
        pg2.evaluate("() => { sessionStorage.removeItem('ollamax:prefetched-build'); window.dispatchEvent(new Event('online')); }")
        pg2.wait_for_timeout(1800)
        # If prefetched HTML doesn't carry beacon fingerprint, guard must NOT mark ready (dot must be false or revert after failed verify)
        ready_now = pg2.evaluate("() => !document.getElementById('settingsDot').hidden && sessionStorage.getItem('ollamax:prefetched-build') !== null")
        R.check('stale HTML behind matching-intent beacon never falsely marked as ready (poisoned-prefetch guard)', ready_now is False, f'ready_now={ready_now}')
        ctx2.close()

    b.close()

sys.exit(R.finish())
