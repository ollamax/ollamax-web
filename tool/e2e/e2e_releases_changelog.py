"""E2E lane RELEASES CHANGELOG & DUAL-TRACK HASH LOOKUP (releases.html):
A. Boot, landmarks, dual-track version attributes, per-page bundle isolation (releases bundle only on releases.html).
B. Exhaustive real historical hash lookup: all 8 pre-numbering archives by buildId / indexSha256 / per-page hash / zip SHA-256.
C. Exact version ranking, orthogonal filters, empty state, clear/reset buttons, sample chips, URL query sync.
D. Multi-token AND search & DOM XSS injection safety; copy page hash / global hash / Markdown bug report clipboard.
E. Server beacon resilience via network interception: stale newer build, numeric webSeq compare (web.10 vs web.2),
   equal/old server version non-stale, fetch abort, malformed JSON, HTTP 500 — zero uncaught errors in all cases.
F. Live EN <-> ZH i18n re-render with query preservation and zero CJK leak; dark <-> light theme contrast.
G. Real cross-page user journeys from index nav, brand footer hash chip, settings fingerprint lookup button, go_back.
H. 17 responsive viewports (320..2560px) + 500-char continuous hash overflow stress.
I. Isolated CLI verification of tool/bump_web.py (dry-run non-mutation, real bump + sealing previous build & zip SHA-256,
   error exit codes leaving catalog untouched). NEVER touches real project files in temp tests.
"""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'lib'))
from playwright.sync_api import sync_playwright
from test_server import RunningServer
from e2e_base import LaneResult, CHROMIUM

ROOT = os.environ.get('OLLAMAX_ROOT') or os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
R = LaneResult('e2e_releases_changelog')

CJK_SCAN = r'''(sel) => {
  const root = document.querySelector(sel);
  if (!root) return -999;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const bad = [];
  let n;
  while ((n = walker.nextNode())) {
    const t = (n.nodeValue || '').trim();
    if (!t || !/[一-龥]/.test(t)) continue;
    const p = n.parentElement;
    if (!p || p.closest('script,style,code,pre,[data-nolang],[hidden],.mono')) continue;
    bad.push(t.slice(0, 40));
  }
  return bad.length ? bad : 0;
}'''

WEB_VER_RE = re.compile(r'^v\d+\.\d+\.\d+(?:\.\d+)?-beta\d+(?:\.\d+)?-web\.[1-9]\d*$')


def esc_attr(s):
    return str(s).replace('\\', '\\\\').replace('"', '\\"')


def body():
    vj = json.load(open(os.path.join(ROOT, 'dist', 'version.json'), encoding='utf-8'))
    cat_raw = json.load(open(os.path.join(ROOT, 'src', 'data', 'web_releases.json'), encoding='utf-8'))
    baseline = vj['tag']
    live_rel = next(r for r in cat_raw['releases'] if r.get('isLiveBuild'))
    live_entry_id = live_rel['id']
    total_count = len(cat_raw['releases']) + len(cat_raw['archive'])
    rel_count = len(cat_raw['releases'])
    web_ver = vj['webVersion']
    cur_seq = vj['webSeq']
    archive_entries = cat_raw['archive']
    assert len(archive_entries) == 8, f'expected 8 real archives, got {len(archive_entries)}'

    with RunningServer() as srv:
        base = srv.base_url
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=CHROMIUM, headless=True, args=['--no-sandbox'])
            try:
                ctx = browser.new_context(viewport={'width': 1440, 'height': 900}, locale='zh-CN', permissions=['clipboard-read', 'clipboard-write'])
                # Force Chinese default for deterministic i18n assertions, without breaking langQuickBtn semantics
                pg = R.attach(ctx.new_page())
                ext_reqs = []
                console_errs = []
                pg.on('request', lambda req: ext_reqs.append(req.url) if not (req.url.startswith(base) or req.url.startswith('data:') or req.url.startswith('blob:')) else None)
                pg.on('console', lambda msg: console_errs.append(msg.text) if msg.type == 'error' else None)

                # ---------- A. Boot & bundle isolation ----------
                pg.goto(base + '/releases', wait_until='load')
                pg.wait_for_function('() => !!window.OllamaxReleases', timeout=10000)
                pg.wait_for_function("() => window.OllamaxReleases.getState().serverState !== 'pending'", timeout=8000)
                pg.evaluate("() => window.OllamaxI18n.set('zh')")
                pg.wait_for_timeout(80)

                st = pg.evaluate('() => window.OllamaxReleases.getState()')
                html_attrs = pg.evaluate('''() => ({
                  wv: document.documentElement.getAttribute('data-web-version'),
                  ws: document.documentElement.getAttribute('data-web-seq'),
                  av: document.documentElement.getAttribute('data-app-version'),
                  pf: document.documentElement.getAttribute('data-page-file'),
                  bid: document.documentElement.getAttribute('data-build-id'),
                  wvCount: document.querySelectorAll('[data-web-version]').length,
                  h1Count: document.querySelectorAll('h1').length,
                  h1Text: (document.querySelector('h1') || {}).textContent || '',
                  gnavTxt: (document.querySelector('ul.gnav-links a[href="releases.html"]') || {}).textContent || '',
                  ariaCur: (document.querySelector('ul.gnav-links a[href="releases.html"]') || {}).getAttribute('aria-current'),
                  gnavVerTxt: (document.querySelector('.gnav-ver') || {}).textContent || '',
                  scripts: Array.from(document.scripts).map(s => s.getAttribute('src') || ''),
                  hasRelLogic: typeof window.OllamaxReleaseLogic !== 'undefined',
                  h1Top: document.querySelector('h1').getBoundingClientRect().top,
                  headerBottom: (document.querySelector('header') || document.querySelector('.gnav') || {getBoundingClientRect:()=>({bottom:0})}).getBoundingClientRect().bottom
                })''')
                R.check('A1 clean URL /releases resolves to releases.html with single <h1> and active nav aria-current',
                        html_attrs['pf'] == 'releases.html' and html_attrs['h1Count'] == 1 and html_attrs['ariaCur'] == 'page' and len(html_attrs['h1Text']) > 2, html_attrs)
                R.check('A2 dual-track html attributes & unique data-web-version placement',
                        html_attrs['wv'] == web_ver and WEB_VER_RE.match(html_attrs['wv']) is not None and html_attrs['av'] == baseline and html_attrs['ws'] == str(cur_seq) and html_attrs['wvCount'] == 1, html_attrs)
                R.check('A3 releases JS bundle & pure logic loaded on releases.html',
                        html_attrs['hasRelLogic'] and any('releases.' in s and s.endswith('.js') for s in html_attrs['scripts']), html_attrs['scripts'])
                R.check('A4 initial catalog renders all real records (all numbered releases + 8 pre-numbering archives)',
                        st['resultCount'] == total_count and st['renderedCards'] == total_count and st['totalEntries'] == total_count and pg.locator('#rlTimeline .rl-entry').count() == total_count, st)
                R.check('A5 browser-side pure JS SHA-256 global buildId equals Python build version.json buildId',
                        st['globalBuildId'] == vj['buildId'] and st['pageBuildId'] == vj['pages']['releases.html'] and html_attrs['bid'] == vj['pages']['releases.html'],
                        {'browserGlobal': st['globalBuildId'], 'pyGlobal': vj['buildId'], 'pageBid': st['pageBuildId']})
                R.check('A6 live server beacon matches current build (state=fresh, stale=false, reload CTA hidden)',
                        st['serverState'] == 'fresh' and st['stale'] is False and st['serverWebVersion'] == web_ver
                        and pg.get_attribute('#serverStatusBanner', 'data-state') == 'fresh' and pg.locator('#reloadLatestBtn').is_hidden(),
                        {'serverState': st['serverState'], 'bannerState': pg.get_attribute('#serverStatusBanner', 'data-state')})
                R.check('A7 hero H1 not covered by fixed header at initial load', html_attrs['h1Top'] >= html_attrs['headerBottom'] - 2, html_attrs)

                # Bundle isolation on other 6 non-settings/non-releases pages + settings.html
                isolation_bad = []
                for p in ['index.html', 'download.html', 'playground.html', 'market.html', 'blueprint.html', 'brand.html', 'settings.html']:
                    tpage = ctx.new_page()
                    R.attach(tpage)
                    tpage.goto(base + '/' + p, wait_until='load')
                    iso = tpage.evaluate('''() => ({
                      logic: typeof window.OllamaxReleaseLogic,
                      ctrl: typeof window.OllamaxReleases,
                      relScript: Array.from(document.scripts).some(s => (s.getAttribute('src') || '').indexOf('releases.') !== -1)
                    })''')
                    if iso['logic'] != 'undefined' or iso['ctrl'] != 'undefined' or iso['relScript']:
                        isolation_bad.append({'page': p, 'iso': iso})
                    tpage.close()
                R.check('A8 releases logic & controller bundles NEVER load on the other 7 pages', isolation_bad == [], isolation_bad)

                # ---------- B. Exhaustive hash lookup across real archives ----------
                # DOM end-to-end via real input + form submit for 4 representative hash classes
                mdkv = next(a for a in archive_entries if a['buildId'] == '9c32d3c64d1d622f')
                nonhex_bid = next(a for a in archive_entries if a.get('buildId') and not re.match(r'^[0-9a-f]+$', a['buildId']))
                v4_early = next(a for a in archive_entries if not a.get('buildId'))
                ui_cases = [
                    ('global buildId prefix', mdkv['buildId'][:10], mdkv['id'], 'buildId'),
                    ('per-page hash prefix (download.html)', mdkv['pages']['download.html'][:10], mdkv['id'], 'pageBuildId:download.html'),
                    ('legacy non-hex composite buildId (v4.1.0+...)', nonhex_bid['buildId'], nonhex_bid['id'], 'buildId'),
                    ('pre-buildId archive index.html SHA-256 prefix', v4_early['indexSha256'][:12], v4_early['id'], 'indexSha256'),
                    ('full 64-hex zip SHA-256', mdkv['zipSha256'], mdkv['id'], 'zipSha256'),
                    ('composite buildId with # and leading v', '#v' + nonhex_bid['buildId'], nonhex_bid['id'], 'buildId'),
                ]
                for label, q, exp_id, exp_reason in ui_cases:
                    pg.fill('#rlSearchInput', q)
                    pg.press('#rlSearchInput', 'Enter')
                    pg.wait_for_timeout(50)
                    st_q = pg.evaluate('() => window.OllamaxReleases.getState()')
                    ids = pg.locator('#rlTimeline .rl-entry').evaluate_all('(els) => els.map(e => e.getAttribute("data-entry-id"))')
                    reason_txt = pg.locator('#rlTimeline .rl-match-reasons').first.text_content() if pg.locator('#rlTimeline .rl-match-reasons').count() else ''
                    R.check(f'B1 DOM search [{label}] {q[:28]}... hits exact owner & renders reason chip',
                            st_q['resultCount'] == 1 and ids == [exp_id] and st_q['renderedCards'] == 1 and st_q['reasonsSummary'][0][0] == exp_reason and len(reason_txt) > 0,
                            {'ids': ids, 'state': st_q})

                # Every archive x every stored hash type via live page API
                # Cleaner exhaustive JS-side loop using parsed embedded catalog (normalized by page):
                full_matrix = pg.evaluate('''(cat) => {
                  const raw = JSON.parse(document.getElementById('webCatalogData').textContent);
                  const fails = [];
                  let checks = 0;
                  for (const a of cat.archive) {
                    const targets = [];
                    if (a.buildId) targets.push(a.buildId);
                    if (a.zipSha256) targets.push(a.zipSha256);
                    if (a.indexSha256) targets.push(a.indexSha256);
                    for (const ph of Object.values(a.pages || {})) targets.push(ph);
                    for (const h of targets) {
                      for (const q of [h, h.slice(0, 16)]) {
                        const stRes = window.OllamaxReleases.search(q);
                        checks++;
                        const cardIds = Array.from(document.querySelectorAll('#rlTimeline .rl-entry')).map(e => e.getAttribute('data-entry-id'));
                        if (!cardIds.includes(a.id)) {
                          fails.push({ a: a.id, q, got: cardIds, apiFirst: stRes && stRes.resultCount });
                        }
                      }
                    }
                  }
                  return { checks, fails };
                }''', cat_raw)
                expected_hash_queries = 0
                for a in archive_entries:
                    n_targets = (1 if a.get('buildId') else 0) + (1 if a.get('zipSha256') else 0) + (1 if a.get('indexSha256') else 0) + len(a.get('pages') or {})
                    expected_hash_queries += n_targets * 2  # full + 16-char prefix
                R.check('B2 EVERY archive hash x full/prefix via live page search() + real DOM card rendering resolves to owner',
                        full_matrix['fails'] == [] and full_matrix['checks'] == expected_hash_queries and full_matrix['checks'] > 0,
                        {'gotChecks': full_matrix['checks'], 'expectedChecks': expected_hash_queries, 'fails': full_matrix['fails'][:5]})

                # Newer versions & fixes panel on old build
                pg.fill('#rlSearchInput', mdkv['pages']['download.html'][:8])
                pg.press('#rlSearchInput', 'Enter')
                pg.wait_for_timeout(50)
                newer_info = pg.evaluate('''(expVer) => {
                  const cards = document.querySelectorAll('#rlTimeline .rl-entry');
                  const first = cards[0];
                  const nb = first ? first.querySelector('.rl-newer-box') : null;
                  return {
                    cardCount: cards.length,
                    hasNewerBox: !!nb,
                    hasNewerVer: nb ? nb.textContent.indexOf(expVer) !== -1 : false,
                    fixLis: nb ? nb.querySelectorAll('.rl-newer-list li').length : 0,
                    hasLatestNote: !!(first && first.querySelector('.rl-latest-note'))
                  };
                }''', web_ver)
                R.check('B3 old build card shows "what changed/fixed since this build" newer box listing current webVersion & fix items',
                        newer_info['cardCount'] == 1 and newer_info['hasNewerBox'] and newer_info['hasNewerVer'] and newer_info['fixLis'] > 0 and not newer_info['hasLatestNote'],
                        newer_info)

                # Latest numbered release shows latest note, no newer box
                pg.fill('#rlSearchInput', f'web.{cur_seq}')
                pg.press('#rlSearchInput', 'Enter')
                pg.wait_for_timeout(50)
                w1_info = pg.evaluate('''(expLiveId) => {
                  const cards = document.querySelectorAll('#rlTimeline .rl-entry');
                  const top = cards[0] || null;
                  return {
                    count: cards.length,
                    firstId: top ? top.getAttribute('data-entry-id') : null,
                    topIsLive: !!(top && top.classList.contains('is-live')),
                    liveCardsCount: document.querySelectorAll('#rlTimeline .rl-entry.is-live').length,
                    hasLatestNote: !!(top && top.querySelector('.rl-latest-note')),
                    hasNewerBox: !!(top && top.querySelector('.rl-newer-box'))
                  };
                }''', live_entry_id)
                R.check('B4 bare web.<curSeq> ranks current baseline live entry #1 with latest note & no newer box',
                        w1_info['count'] >= 1 and w1_info['firstId'] == live_entry_id and w1_info['topIsLive'] and w1_info['hasLatestNote'] and not w1_info['hasNewerBox'], w1_info)

                # Cross-baseline disambiguation on sealed beta1-web.1
                pg.fill('#rlSearchInput', 'beta1-web.1')
                pg.press('#rlSearchInput', 'Enter')
                pg.wait_for_timeout(50)
                b1_info = pg.evaluate('''(curWv) => {
                  const cards = document.querySelectorAll('#rlTimeline .rl-entry');
                  const top = cards[0] || null;
                  const nb = top ? top.querySelector('.rl-newer-box') : null;
                  return {
                    firstId: top ? top.getAttribute('data-entry-id') : null,
                    badge: top ? (top.querySelector('.rl-ver-badge') || {}).textContent : '',
                    hasNewer: !!nb,
                    newerHasCur: nb ? nb.textContent.indexOf(curWv) !== -1 : false
                  };
                }''', web_ver)
                R.check('B5 cross-baseline query beta1-web.1 pins sealed v0.0.0.1-beta1-web.1 #1 with cross-baseline newer box listing current build',
                        b1_info['firstId'] == 'web-1' and b1_info['badge'] == 'beta1-web.1' and b1_info['hasNewer'] and b1_info['newerHasCur'], b1_info)
                pg.fill('#rlSearchInput', '61148917ff879293')
                pg.press('#rlSearchInput', 'Enter')
                pg.wait_for_timeout(50)
                old_bid_info = pg.evaluate('''() => {
                  const cards = document.querySelectorAll('#rlTimeline .rl-entry');
                  return { count: cards.length, firstId: cards[0] ? cards[0].getAttribute('data-entry-id') : null, notLive: cards[0] ? !cards[0].classList.contains('is-live') : false };
                }''')
                R.check('B6 sealed prior buildId 61148917ff879293 resolves uniquely to archived beta1-web.1 (not current live)',
                        old_bid_info['count'] == 1 and old_bid_info['firstId'] == 'web-1' and old_bid_info['notLive'], old_bid_info)
                # ---------- C. Filters, empty state, URL sync, samples ----------
                # First verify filter intersects with active query ('web.1' + archive -> 0); set query explicitly for test independence:
                pg.fill('#rlSearchInput', 'web.1')
                pg.dispatch_event('#rlSearchInput', 'input')
                pg.wait_for_timeout(40)
                pg.click('[data-rl-filter="archive"]')
                pg.wait_for_timeout(40)
                R.check('C0 orthogonal intersection: active query web.1 + filter=archive returns 0 (numbered web.1 is not archive)',
                        pg.evaluate('() => window.OllamaxReleases.getState().resultCount') == 0 and not pg.locator('#rlEmpty').is_hidden())
                pg.click('#rlSearchClearBtn')
                pg.wait_for_timeout(40)
                pg.click('[data-rl-filter="archive"]')
                pg.wait_for_timeout(50)
                R.check('C1 filter=archive shows all 8 pre-numbering builds and zero live numbered cards',
                        pg.evaluate('() => window.OllamaxReleases.getState().resultCount') == len(archive_entries)
                        and pg.locator('#rlTimeline .rl-entry[data-kind="archive"]').count() == len(archive_entries)
                        and pg.locator('#rlTimeline .rl-entry[data-kind="release"]').count() == 0)

                pg.click('[data-rl-filter="release"]')
                pg.wait_for_timeout(50)
                R.check('C2 filter=release shows only numbered release entries (both current & prior baselines)',
                        pg.evaluate('() => window.OllamaxReleases.getState().resultCount') == rel_count
                        and pg.locator('#rlTimeline .rl-entry[data-kind="release"]').count() == pg.evaluate('() => window.OllamaxReleases.getState().resultCount')
                        and pg.locator('#rlTimeline .rl-entry[data-kind="archive"]').count() == 0)

                pg.click('[data-rl-filter="all"]')
                pg.fill('#rlSearchInput', 'ca8cbe51')
                pg.press('#rlSearchInput', 'Enter')
                pg.wait_for_timeout(80)
                R.check('C3 non-empty query syncs ?q= into URL via history.replaceState', 'q=ca8cbe51' in pg.url, pg.url)

                pg2 = R.attach(ctx.new_page())
                pg2.goto(base + '/releases?q=ca8cbe51&f=archive', wait_until='load')
                pg2.wait_for_function('() => !!window.OllamaxReleases')
                pg2.wait_for_timeout(80)
                deep = pg2.evaluate('() => ({ st: window.OllamaxReleases.getState(), inputVal: document.getElementById("rlSearchInput").value })')
                R.check('C4 deep-link /releases?q=ca8cbe51&f=archive restores input, filter and result on fresh load',
                        deep['st']['query'] == 'ca8cbe51' and deep['st']['filter'] == 'archive' and deep['st']['resultCount'] == 1 and deep['inputVal'] == 'ca8cbe51', deep)
                pg2.close()

                pg.fill('#rlSearchInput', 'ca8cbe51 ' + 'nonexistenttokenxyz')
                pg.press('#rlSearchInput', 'Enter')
                pg.wait_for_timeout(60)
                R.check('C5 multi-token AND semantics + empty state appears + reset button restores full catalog',
                        pg.evaluate('() => window.OllamaxReleases.getState().resultCount') == 0 and not pg.locator('#rlEmpty').is_hidden() and pg.locator('#rlTimeline .rl-entry').count() == 0)
                pg.click('#rlResetFilterBtn')
                pg.wait_for_timeout(60)
                R.check('C5b #rlResetFilterBtn restores query="", filter=all, full timeline cards and hides empty state',
                        pg.input_value('#rlSearchInput') == '' and pg.evaluate('() => window.OllamaxReleases.getState().resultCount') == total_count and pg.locator('#rlEmpty').is_hidden())

                sample_btns = pg.locator('#rlSampleHashes button')
                R.check('C6 dynamic sample hash chips exist (>=3) and first sample chip triggers a real hit', sample_btns.count() >= 3)
                if sample_btns.count():
                    sample_btns.first.click()
                    pg.wait_for_timeout(80)
                    R.check('C6b clicking sample chip populates query and renders matching card(s)',
                            len(pg.input_value('#rlSearchInput')) >= 8 and pg.evaluate('() => window.OllamaxReleases.getState().resultCount') >= 1)
                pg.click('#rlSearchClearBtn')
                pg.wait_for_timeout(60)
                R.check('C7 clear button resets search input and shows full timeline',
                        pg.input_value('#rlSearchInput') == '' and pg.evaluate('() => window.OllamaxReleases.getState().resultCount') == total_count)

                pg.click('#lookupSelfBtn')
                pg.wait_for_timeout(80)
                R.check('C8 "locate this build" (#lookupSelfBtn) finds own current build in ledger',
                        pg.evaluate('() => window.OllamaxReleases.getState().resultCount') >= 1)

                # ---------- D. XSS & clipboard ----------
                xss_payloads = [
                    '<img src=x onerror="window.__xssFired=1">',
                    '<script>window.__xssFired=2</script>',
                    '"><svg onload="window.__xssFired=3">',
                    '<a href="javascript:window.__xssFired=4">click</a>',
                ]
                xss_bad = []
                for p in xss_payloads:
                    pg.fill('#rlSearchInput', p)
                    pg.press('#rlSearchInput', 'Enter')
                    pg.wait_for_timeout(40)
                    fired = pg.evaluate('''() => ({
                      fired: window.__xssFired || 0,
                      imgs: document.querySelectorAll('#rlTimeline img').length,
                      svgs: document.querySelectorAll('#rlTimeline svg').length,
                      scrs: document.querySelectorAll('#rlTimeline script').length
                    })''')
                    if fired['fired'] != 0 or fired['imgs'] or fired['svgs'] or fired['scrs']:
                        xss_bad.append({'p': p, 'res': fired})
                # Also XSS in URL param
                pg.goto(base + '/releases?q=%3Cscript%3Ewindow.__xssFired%3D9%3C%2Fscript%3E', wait_until='load')
                pg.wait_for_function('() => !!window.OllamaxReleases')
                pg.wait_for_timeout(60)
                url_xss = pg.evaluate('() => ({ fired: window.__xssFired || 0, val: document.getElementById("rlSearchInput").value })')
                R.check('D1 XSS payloads in search box and URL query never execute or inject DOM elements',
                        xss_bad == [] and url_xss['fired'] == 0 and url_xss['val'] == '<script>window.__xssFired=9</script>', {'xss_bad': xss_bad, 'url_xss': url_xss})

                pg.goto(base + '/releases', wait_until='load')
                pg.wait_for_function('() => window.OllamaxReleases && window.OllamaxReleases.getState().serverState !== "pending"')
                pg.click('#copyPageBuildBtn')
                pg.wait_for_timeout(150)
                try:
                    clip1 = pg.evaluate('() => navigator.clipboard.readText()')
                except Exception:
                    clip1 = ''
                pg.click('#copyGlobalBuildBtn')
                pg.wait_for_timeout(150)
                try:
                    clip2 = pg.evaluate('() => navigator.clipboard.readText()')
                except Exception:
                    clip2 = ''
                pg.click('#copyBugReportBtn')
                pg.wait_for_timeout(180)
                try:
                    clip3 = pg.evaluate('() => navigator.clipboard.readText()')
                except Exception:
                    clip3 = pg.evaluate('() => window.OllamaxReleases.bugReportText()')
                fb_txt = pg.text_content('#rlCopyFeedback') or ''
                R.check('D2 copy page hash, global hash, and structured Markdown bug report work with feedback',
                        clip1.strip() == vj['pages']['releases.html'] and clip2.strip() == vj['buildId']
                        and web_ver in clip3 and vj['buildId'] in clip3 and 'Bug Report' in clip3 and len(fb_txt.strip()) > 0,
                        {'clip1': clip1[:40], 'clip2': clip2[:40], 'clip3Head': clip3[:120], 'fb': fb_txt})

                # ---------- E. Beacon stale / offline / malformed / 500 / numeric webSeq ----------
                def test_beacon(label, responder, predicate_fn, detail_expect):
                    ctx_b = browser.new_context(viewport={'width': 1280, 'height': 800}, locale='zh-CN')
                    pb = R.attach(ctx_b.new_page())
                    perr = []
                    perr_cons = []
                    pb.on('pageerror', lambda e: perr.append(str(e)))
                    pb.on('console', lambda m: perr_cons.append(m.text) if m.type == 'error' else None)
                    pb.route('**/version.json*', responder)
                    pb.goto(base + '/releases', wait_until='load')
                    pb.wait_for_function('() => !!window.OllamaxReleases')
                    try:
                        pb.wait_for_function("() => window.OllamaxReleases.getState().serverState !== 'pending'", timeout=8000)
                    except Exception as e:
                        perr.append('beacon timeout: ' + str(e)[:100])
                    pb.wait_for_timeout(120)
                    sb = pb.evaluate('''() => ({
                      st: window.OllamaxReleases.getState(),
                      banner: document.getElementById('serverStatusBanner').getAttribute('data-state'),
                      reloadHidden: document.getElementById('reloadLatestBtn').hidden,
                      serverVerTxt: document.getElementById('serverWebVersionVal').textContent,
                      cards: document.querySelectorAll('#rlTimeline .rl-entry').length
                    })''')
                    # Chromium network stack itself logs native 'Failed to load resource' on aborted/5xx requests regardless of .catch();
                    # verify zero uncaught JS pageerrors AND zero application-level console.error calls beyond native network resource logs.
                    app_console_errs = [m for m in perr_cons if not ('Failed to load resource' in m or 'net::ERR_' in m)]
                    ok = predicate_fn(sb) and not perr and not app_console_errs
                    R.check(label, ok, {'banner': sb['banner'], 'reloadHidden': sb['reloadHidden'], 'stale': sb['st']['stale'], 'serverState': sb['st']['serverState'], 'serverWebVersion': sb['st']['serverWebVersion'], 'expect': detail_expect, 'pageerrors': perr, 'appConsoleErrors': app_console_errs, 'nativeNetLogs': len(perr_cons) - len(app_console_errs)})
                    ctx_b.close()

                next_ver = f'{baseline}-web.{cur_seq + 3}'

                def route_stale_new(route):
                    pj = dict(vj)
                    pj.update({'webVersion': next_ver, 'webSeq': cur_seq + 3, 'buildId': 'f' * 16,
                               'pages': dict(vj['pages'], **{'releases.html': 'e' * 16})})
                    route.fulfill(status=200, content_type='application/json', body=json.dumps(pj))

                test_beacon('E1 server has newer web.X + different page hash -> stale=true, banner data-state=stale, reload CTA visible',
                            route_stale_new,
                            lambda sb: sb['st']['stale'] is True and sb['st']['serverState'] == 'stale' and sb['banner'] == 'stale' and sb['reloadHidden'] is False and sb['serverVerTxt'] == next_ver,
                            next_ver)

                # Numeric compare: server advertises -web.10 while page is -web.1 (if curSeq==1) -> numeric not lexicographic
                s_ten = f'{baseline}-web.{cur_seq + 9}'  # e.g. web.10 when local web.1 -> string compare would get "10" vs "1" right only if length same; test web.2 vs web.10 semantics via route script check below
                def route_web10(route):
                    pj = dict(vj)
                    pj.update({'webVersion': f'{baseline}-web.{cur_seq + 9}', 'webSeq': cur_seq + 9, 'pages': dict(vj['pages'])})
                    route.fulfill(status=200, content_type='application/json', body=json.dumps(pj))
                test_beacon('E2 server newer ONLY by webSeq (page hash unchanged) -> stale=true via numeric webSeq compare',
                            route_web10,
                            lambda sb: sb['st']['stale'] is True and sb['st']['serverState'] == 'stale',
                            'numeric webSeq newer with identical page hash')

                def route_server_older(route):
                    # Server claims an older webSeq and same page hash -> user is on newer/equal local page, not stale
                    pj = dict(vj)
                    older_seq = max(1, cur_seq - 1) if cur_seq > 1 else cur_seq
                    pj.update({'webVersion': f'{baseline}-web.{older_seq}', 'webSeq': older_seq, 'pages': dict(vj['pages'])})
                    route.fulfill(status=200, content_type='application/json', body=json.dumps(pj))
                test_beacon('E3 server webVersion NOT newer and page hash identical -> stale=false (no false-positive stale banner)',
                            route_server_older,
                            lambda sb: sb['st']['stale'] is False and sb['st']['serverState'] == 'fresh' and sb['reloadHidden'] is True,
                            'stale=false')

                test_beacon('E4 version.json network abort -> graceful offline fallback, zero console/page errors, local lookup still works',
                            lambda route: route.abort('failed'),
                            lambda sb: sb['st']['serverState'] == 'offline' and sb['cards'] == total_count,
                            f'serverState=offline, cards={total_count}')

                test_beacon('E5 version.json malformed JSON -> graceful offline fallback without uncaught JSON.parse error',
                            lambda route: route.fulfill(status=200, content_type='application/json', body='{{{corrupted json!!!'),
                            lambda sb: sb['st']['serverState'] == 'offline' and sb['cards'] == total_count,
                            'serverState=offline')

                test_beacon('E6 version.json HTTP 500 -> graceful offline fallback, search unaffected',
                            lambda route: route.fulfill(status=500, body='Internal Server Error'),
                            lambda sb: sb['st']['serverState'] == 'offline' and sb['cards'] == total_count,
                            'serverState=offline')

                # ---------- F. Live i18n & theme ----------
                pg.goto(base + '/releases', wait_until='load')
                pg.wait_for_function('() => window.OllamaxReleases && window.OllamaxReleases.getState().serverState !== "pending"')
                pg.evaluate("() => window.OllamaxI18n.set('zh')")
                pg.evaluate("() => window.OllamaxTheme.set('light')")
                pg.fill('#rlSearchInput', 'ca8cbe51')
                pg.press('#rlSearchInput', 'Enter')
                pg.wait_for_timeout(60)
                zh_title = pg.text_content('#rlTimeline .rl-entry .rl-entry-title')
                zh_ctype = pg.text_content('#rlTimeline .rl-entry .rl-ctype')
                light_bg = pg.evaluate("() => getComputedStyle(document.querySelector('#rlTimeline .rl-entry')).backgroundColor")
                light_fg = pg.evaluate("() => getComputedStyle(document.querySelector('#rlTimeline .rl-entry .rl-entry-title')).color")

                # Real header language button click toggles to English
                lang_before = pg.evaluate('() => window.OllamaxI18n.lang')
                pg.click('#langQuickBtn')
                pg.wait_for_timeout(120)
                lang_after = pg.evaluate('() => window.OllamaxI18n.lang')
                en_state = pg.evaluate('() => window.OllamaxReleases.getState()')
                en_title = pg.text_content('#rlTimeline .rl-entry .rl-entry-title')
                en_ctype = pg.text_content('#rlTimeline .rl-entry .rl-ctype')
                cjk_lookup = pg.evaluate(CJK_SCAN, '#lookupSection')
                cjk_curcard = pg.evaluate(CJK_SCAN, '#curBuildCard')
                R.check('F1 #langQuickBtn switches ZH->EN live without reload; search query preserved and card titles/change types re-render in EN',
                        lang_before == 'zh' and lang_after == 'en' and en_state['query'] == 'ca8cbe51' and en_state['resultCount'] == 1
                        and en_title and en_title != zh_title and en_ctype and en_ctype != zh_ctype,
                        {'before': lang_before, 'after': lang_after, 'zhTitle': zh_title, 'enTitle': en_title, 'query': en_state['query']})
                R.check('F2 EN mode has zero leaked CJK text nodes in hero/status card or search/results section',
                        cjk_lookup == 0 and cjk_curcard == 0, {'lookupCJK': cjk_lookup, 'cardCJK': cjk_curcard})

                pg.click('#themeBtn')
                pg.wait_for_timeout(100)
                theme_after = pg.evaluate("() => document.documentElement.getAttribute('data-theme') || (document.documentElement.classList.contains('dark') ? 'dark' : '')")
                dark_bg = pg.evaluate("() => getComputedStyle(document.querySelector('#rlTimeline .rl-entry')).backgroundColor")
                dark_fg = pg.evaluate("() => getComputedStyle(document.querySelector('#rlTimeline .rl-entry .rl-entry-title')).color")
                R.check('F3 #themeBtn switches light -> dark and .rl-entry card background & foreground adapt distinctly',
                        light_bg != dark_bg and light_fg != dark_fg and dark_bg != dark_fg, {'lightBg': light_bg, 'darkBg': dark_bg, 'darkFg': dark_fg, 'theme': theme_after})

                pg.click('#langQuickBtn')  # back to ZH
                pg.wait_for_timeout(100)
                zh_back_title = pg.text_content('#rlTimeline .rl-entry .rl-entry-title')
                R.check('F4 switching EN->ZH restores Chinese changelog titles while keeping active query',
                        zh_back_title == zh_title and pg.evaluate('() => window.OllamaxReleases.getState().query') == 'ca8cbe51',
                        {'zh_back': zh_back_title})
                pg.evaluate("() => { window.OllamaxTheme.set('light'); window.OllamaxReleaseLogic; }")
                pg.evaluate("() => window.OllamaxReleases.search('')")

                # ---------- G. Cross-page user journeys ----------
                gp = R.attach(ctx.new_page())
                gp.goto(base + '/index.html', wait_until='load')
                gp.click('ul.gnav-links a.gnav-link[href="releases.html"]')
                gp.wait_for_function("() => document.documentElement.getAttribute('data-page-file') === 'releases.html' && !!window.OllamaxReleases")
                R.check('G1 clicking top nav "更新日志/Changelog" from index lands on releases.html with active nav & controller',
                        gp.get_attribute('ul.gnav-links a[href="releases.html"]', 'aria-current') == 'page' and gp.evaluate('() => window.OllamaxReleases.getState().resultCount') == total_count)

                gp.goto(base + '/brand.html', wait_until='load')
                gp.wait_for_function("() => { const a = document.getElementById('ftrBuildHash'); return a && a.textContent.indexOf('#') === 0 && a.textContent.length === 13; }", timeout=5000)
                brand_bid = gp.get_attribute('html', 'data-build-id')
                ftr_txt = gp.text_content('#ftrBuildHash')
                gp.locator('#ftrBuildHash').click()
                gp.wait_for_function("() => document.documentElement.getAttribute('data-page-file') === 'releases.html' && !!window.OllamaxReleases")
                gp.wait_for_timeout(120)
                ftr_journey = gp.evaluate('''(bbid) => ({
                  q: window.OllamaxReleases.getState().query,
                  rc: window.OllamaxReleases.getState().resultCount,
                  inputVal: document.getElementById('rlSearchInput').value,
                  liveVisible: !!document.querySelector('#rlTimeline .rl-entry.is-live')
                })''', brand_bid)
                R.check('G2 footer #shortHash on brand.html links to releases.html?q=<brand buildId> and auto-looks-up brand build',
                        ftr_txt == '#' + brand_bid[:12] and ftr_journey['q'] == brand_bid and ftr_journey['inputVal'] == brand_bid and ftr_journey['rc'] >= 1 and ftr_journey['liveVisible'],
                        {'ftrTxt': ftr_txt, 'journey': ftr_journey})

                # Deep link ?pane=version (used by #buildPill in footer) must open version pane with #setLookupFpLink visible
                gp.goto(base + '/settings.html?pane=version', wait_until='load')
                gp.wait_for_selector('#setLookupFpLink', state='attached')
                gp.wait_for_function("() => (document.getElementById('setLookupFpLink') || {}).getAttribute('href') !== 'releases.html'", timeout=5000)
                gp.wait_for_timeout(120)
                ver_pane_vis = gp.locator('#setPane-version').is_visible() and gp.locator('#setLookupFpLink').is_visible()
                R.check('G3a settings.html?pane=version deep link opens version panel and reveals #setLookupFpLink', ver_pane_vis,
                        {'paneVisible': gp.locator('#setPane-version').is_visible(), 'linkVisible': gp.locator('#setLookupFpLink').is_visible()})
                set_link_href = gp.get_attribute('#setLookupFpLink', 'href')
                gp.evaluate("() => document.getElementById('setLookupFpLink').scrollIntoView({block:'center'})")
                gp.locator('#setLookupFpLink').click()
                gp.wait_for_function("() => document.documentElement.getAttribute('data-page-file') === 'releases.html'")
                gp.wait_for_timeout(120)
                R.check('G3 settings version pane #setLookupFpLink jumps to releases.html?q=<curBuildId>',
                        set_link_href and set_link_href.startswith('releases.html?q=') and gp.evaluate('() => window.OllamaxReleases.getState().resultCount') >= 1,
                        {'href': set_link_href, 'url': gp.url})
                gp.go_back()
                gp.wait_for_timeout(200)
                R.check('G4 browser Back from releases.html returns cleanly to settings.html',
                        'settings.html' in gp.url and gp.evaluate("() => document.documentElement.getAttribute('data-page-file')") == 'settings.html', gp.url)
                gp.close()

                # ---------- H. Responsive across 17 viewports + long hash overflow ----------
                rpage = R.attach(ctx.new_page())
                resp_vps = [(320, 568), (360, 640), (375, 667), (390, 844), (412, 915), (480, 800), (540, 960), (640, 960), (768, 1024), (820, 1180), (901, 800), (1024, 768), (1181, 900), (1280, 800), (1440, 900), (1920, 1080), (2560, 1440)]
                resp_fail = []
                for w, h in resp_vps:
                    rpage.set_viewport_size({'width': w, 'height': h})
                    rpage.goto(base + '/releases', wait_until='load')
                    rpage.wait_for_function('() => !!window.OllamaxReleases')
                    m = rpage.evaluate('''() => {
                      const over = document.documentElement.scrollWidth > innerWidth + 1;
                      const h1 = document.querySelector('h1').getBoundingClientRect();
                      const inp = document.getElementById('rlSearchInput').getBoundingClientRect();
                      const cards = Array.from(document.querySelectorAll('#rlTimeline .rl-entry')).slice(0, 3).map(e => {
                        const r = e.getBoundingClientRect();
                        return { l: r.left, r: r.right, w: r.width };
                      });
                      return { over, h1L: h1.left, h1R: h1.right, inpW: inp.width, inpR: inp.right, cards, docW: document.documentElement.scrollWidth, vw: innerWidth };
                    }''')
                    bad = (m['over'] or m['h1L'] < -1 or m['h1R'] > w + 1 or m['inpW'] < 120 or m['inpR'] > w + 1
                           or any(c['l'] < -1 or c['r'] > w + 1 or c['w'] < 100 for c in m['cards']))
                    if bad:
                        resp_fail.append({'vp': (w, h), 'm': m})
                R.check('H1 17 viewports from 320px mobile to 2560px ultrawide have zero horizontal overflow, h1 & input & cards in bounds',
                        resp_fail == [], resp_fail)

                # Long 500-char unbroken hex input & hash value overflow check
                rpage.set_viewport_size({'width': 320, 'height': 640})
                rpage.evaluate("() => window.OllamaxReleases.search('" + 'a' * 500 + "')")
                rpage.wait_for_timeout(60)
                long_ok = rpage.evaluate('''() => document.documentElement.scrollWidth <= innerWidth + 1 && window.OllamaxReleases.getState().resultCount === 0''')
                rpage.evaluate("() => window.OllamaxReleases.search('')")
                rpage.wait_for_timeout(60)
                card_overflow_320 = rpage.evaluate('''() => {
                  const bad = [];
                  document.querySelectorAll('#rlTimeline .rl-entry').forEach(c => {
                    if (c.scrollWidth > c.clientWidth + 2 || c.getBoundingClientRect().right > innerWidth + 1) bad.push(c.getAttribute('data-entry-id'));
                  });
                  return { docOver: document.documentElement.scrollWidth > innerWidth + 1, badCards: bad };
                }''')
                R.check('H2 500-char unbroken hash query & long hash fingerprint rows never overflow 320px mobile viewport or card bounds',
                        long_ok and not card_overflow_320['docOver'] and card_overflow_320['badCards'] == [], {'card_overflow_320': card_overflow_320})
                rpage.close()

                R.check('X1 zero uncaught page errors across entire main browser flow', len(R.page_errors) == 0, R.page_errors[:5])
                R.check('X2 zero console.error messages across main flow (including stale/offline/intercepted beacon flows on main page)', len(console_errs) == 0, console_errs[:5])
                R.check('X3 zero external third-party network requests leaked to internet during local HTTP testing', len(ext_reqs) == 0, ext_reqs[:5])
                ctx.close()
            finally:
                browser.close()

    # ---------- I. Isolated bump_web.py CLI contract tests (temp copy only) ----------
    tmpdir = tempfile.mkdtemp(prefix='ollamax_bump_test_')
    try:
        os.makedirs(os.path.join(tmpdir, 'tool', 'lib'), exist_ok=True)
        os.makedirs(os.path.join(tmpdir, 'src', 'data'), exist_ok=True)
        shutil.copy2(os.path.join(ROOT, 'tool', 'bump_web.py'), os.path.join(tmpdir, 'tool', 'bump_web.py'))
        shutil.copy2(os.path.join(ROOT, 'tool', 'lib', 'web_version.py'), os.path.join(tmpdir, 'tool', 'lib', 'web_version.py'))
        shutil.copy2(os.path.join(ROOT, 'src', 'data', 'web_releases.json'), os.path.join(tmpdir, 'src', 'data', 'web_releases.json'))
        shutil.copy2(os.path.join(ROOT, 'src', 'data', 'installer_meta.json'), os.path.join(tmpdir, 'src', 'data', 'installer_meta.json'))
        shutil.copy2(os.path.join(ROOT, 'version.json'), os.path.join(tmpdir, 'version.json'))

        cat_file = os.path.join(tmpdir, 'src', 'data', 'web_releases.json')
        before_bytes = open(cat_file, 'rb').read()
        cli = [sys.executable, os.path.join(tmpdir, 'tool', 'bump_web.py'), '--root', tmpdir]

        # 1) --dry-run must not write catalog bytes
        r_dry = subprocess.run(cli + ['--dry-run', '--item', 'fix:测试修复A|Test fix A', '--item', 'perf:加速B|Perf B'], capture_output=True, text=True)
        dry_out = json.loads(r_dry.stdout.strip()) if r_dry.returncode == 0 and r_dry.stdout.strip().startswith('{') else {}
        after_dry = open(cat_file, 'rb').read()
        expected_next_seq = cur_seq + 1
        R.check('I1 bump_web.py --dry-run exits 0, previews next -web.<seq> JSON and does NOT mutate catalog file',
                r_dry.returncode == 0 and dry_out.get('dryRun') is True and dry_out.get('webSeq') == expected_next_seq
                and dry_out.get('version') == f'{baseline}-web.{expected_next_seq}' and after_dry == before_bytes,
                {'rc': r_dry.returncode, 'out': r_dry.stdout, 'err': r_dry.stderr})

        # 2) Invalid args must exit non-zero and leave file untouched
        real_zip = os.path.join(ROOT, 'ollamax-multipage-sota-md-kv.zip')
        if not os.path.isfile(real_zip):
            real_zip = os.path.join(tmpdir, 'fixture-seal.zip')
            with zipfile.ZipFile(real_zip, 'w') as _zf:
                _zf.writestr('README.txt', 'ollamax release seal fixture\n')
        r_bad_type = subprocess.run(cli + ['--item', 'fix:不应写入|Should not write', '--type', 'not-a-type', '--zh', 'x'], capture_output=True, text=True)
        r_bad_zip = subprocess.run(cli + ['--item', 'fix:x|y', '--zip', 'definitely_missing_nonexistent.zip'], capture_output=True, text=True)
        R.check('I2 bump_web.py invalid --type choice and nonexistent --zip exit code 2 and never touch catalog',
                r_bad_type.returncode == 2 and r_bad_zip.returncode == 2 and open(cat_file, 'rb').read() == before_bytes,
                {'rcType': r_bad_type.returncode, 'rcZip': r_bad_zip.returncode})

        # 3) Real bump with --zip seals previous live web.1 buildId + zipSha256 and prepends new live web.(cur+1)
        r_real = subprocess.run(cli + ['--item', 'fix:修复缓存一致性问题|Fixed cache consistency issue', '--item', 'feat:新增独立检索页|Added standalone lookup page', '--zip', real_zip], capture_output=True, text=True)
        new_cat = json.load(open(cat_file, encoding='utf-8'))
        new_vj = json.load(open(os.path.join(tmpdir, 'version.json'), encoding='utf-8'))
        rels = new_cat['releases']
        prev_live = next((x for x in rels if x.get('version') == web_ver), None)
        new_head = rels[0] if rels else {}
        import hashlib
        expected_zip_sha = hashlib.sha256(open(real_zip, 'rb').read()).hexdigest() if os.path.isfile(real_zip) else ''
        sealed_zip_ok = (prev_live.get('zipSha256') == expected_zip_sha) if expected_zip_sha and prev_live.get('zipSha256') else (prev_live.get('buildId') == new_vj['buildId'])
        all_dict_changes = all(isinstance(c, dict) and isinstance(c.get('zh'), str) and isinstance(c.get('en'), str) and 'type' in c for e in rels for c in e.get('changes', []))
        R.check('I3 real bump prepends web.(seq+1) as only isLiveBuild=true, seals previous version with prior buildId/zip hash, all changes {type,zh,en} dicts',
                r_real.returncode == 0 and len(rels) == len(cat_raw['releases']) + 1
                and new_head.get('version') == f'{baseline}-web.{expected_next_seq}' and new_head.get('isLiveBuild') is True and new_head.get('webSeq') == expected_next_seq
                and prev_live is not None and prev_live.get('isLiveBuild') is False and prev_live.get('buildId') == new_vj['buildId']
                and sealed_zip_ok and new_cat['currentWebSeq'] == expected_next_seq and all_dict_changes,
                {'rc': r_real.returncode, 'head': {k: new_head.get(k) for k in ('id', 'version', 'webSeq', 'isLiveBuild')},
                 'prevBuildId': prev_live.get('buildId') if prev_live else None, 'vjBuildId': new_vj['buildId'],
                 'prevZipSha': (prev_live.get('zipSha256') or '')[:16] if prev_live else None})

        # 4) Validate resulting temp catalog with real tool/lib/web_version.validate_catalog
        sys.path.insert(0, os.path.join(tmpdir, 'tool', 'lib'))
        try:
            import importlib
            import web_version as wv_mod
            importlib.reload(wv_mod)
            validated = wv_mod.validate_catalog(json.load(open(cat_file, encoding='utf-8')))
            R.check('I4 bumped catalog passes tool.lib.web_version.validate_catalog schema validator', bool(validated) or validated is None)
        except Exception as e:
            R.check('I4 bumped catalog passes tool.lib.web_version.validate_catalog schema validator', False, repr(e))
        finally:
            if sys.path[0] == os.path.join(tmpdir, 'tool', 'lib'):
                sys.path.pop(0)

        # 5) Fresh temp copy: --installer-tag v0.0.0.1-beta99 resets webSeq to 1, seals matching vj & syncs installer_meta.json
        tmp_b = tempfile.mkdtemp(prefix='ollamax_base_test_')
        try:
            os.makedirs(os.path.join(tmp_b, 'tool', 'lib'), exist_ok=True)
            os.makedirs(os.path.join(tmp_b, 'src', 'data'), exist_ok=True)
            shutil.copy2(os.path.join(ROOT, 'tool', 'bump_web.py'), os.path.join(tmp_b, 'tool', 'bump_web.py'))
            shutil.copy2(os.path.join(ROOT, 'tool', 'lib', 'web_version.py'), os.path.join(tmp_b, 'tool', 'lib', 'web_version.py'))
            shutil.copy2(os.path.join(ROOT, 'src', 'data', 'web_releases.json'), os.path.join(tmp_b, 'src', 'data', 'web_releases.json'))
            shutil.copy2(os.path.join(ROOT, 'src', 'data', 'installer_meta.json'), os.path.join(tmp_b, 'src', 'data', 'installer_meta.json'))
            shutil.copy2(os.path.join(ROOT, 'version.json'), os.path.join(tmp_b, 'version.json'))
            cli_b = [sys.executable, os.path.join(tmp_b, 'tool', 'bump_web.py'), '--root', tmp_b]
            r_sw = subprocess.run(cli_b + ['--installer-tag', 'v0.0.0.1-beta99', '--zip', real_zip, '--item', 'fix:beta99测试|beta99 test'], capture_output=True, text=True)
            sw_out = json.loads(r_sw.stdout.strip()) if r_sw.returncode == 0 else {}
            sw_cat = json.load(open(os.path.join(tmp_b, 'src', 'data', 'web_releases.json'), encoding='utf-8'))
            sw_meta = json.load(open(os.path.join(tmp_b, 'src', 'data', 'installer_meta.json'), encoding='utf-8'))
            sw_head = sw_cat['releases'][0]
            sw_prev = next((x for x in sw_cat['releases'] if x.get('version') == web_ver), None)
            ids_uniq = len({x['id'] for x in sw_cat['releases']}) == len(sw_cat['releases'])
            R.check('I5 --installer-tag resets webSeq=1 to new baseline, seals prior live buildId/current-pages/zipSha256, syncs pre-release installer_meta.json',
                    r_sw.returncode == 0 and sw_out.get('baselineReset') is True and sw_out.get('webSeq') == 1
                    and sw_cat['installerBaseline'] == 'v0.0.0.1-beta99' and sw_head['version'] == 'v0.0.0.1-beta99-web.1' and sw_head['isLiveBuild'] is True
                    and sw_prev is not None and sw_prev['isLiveBuild'] is False and sw_prev['buildId'] == vj['buildId']
                    and len(sw_prev.get('pages') or {}) == len(vj.get('pages') or {}) and len(sw_prev.get('pages') or {}) >= 7 and sw_prev.get('zipSha256') == expected_zip_sha
                    and sw_cat['currentWebSeq'] == 1 and ids_uniq
                    and sw_meta['installerTag'] == 'v0.0.0.1-beta99' and sw_meta['releasePublished'] is False and sw_meta['installerSha256'] is None
                    and sw_meta['previousPublishedTag'] and sw_meta['previousPublishedInstallerSha256'],
                    {'out': sw_out, 'meta': sw_meta, 'prevId': sw_prev.get('id') if sw_prev else None})

            # 6) Invalid installer tag exits 2 and never mutates files
            before_cat_b = open(os.path.join(tmp_b, 'src', 'data', 'web_releases.json'), 'rb').read()
            before_meta_b = open(os.path.join(tmp_b, 'src', 'data', 'installer_meta.json'), 'rb').read()
            r_bad_tag = subprocess.run(cli_b + ['--installer-tag', 'not-a-tag', '--item', 'fix:x|x'], capture_output=True, text=True)
            R.check('I6 invalid --installer-tag exits 2 leaving catalog & installer_meta untouched',
                    r_bad_tag.returncode == 2
                    and open(os.path.join(tmp_b, 'src', 'data', 'web_releases.json'), 'rb').read() == before_cat_b
                    and open(os.path.join(tmp_b, 'src', 'data', 'installer_meta.json'), 'rb').read() == before_meta_b)
            # 7) Mismatched version.json webVersion must NOT fabricate pages/buildId seal for the outgoing live build
            r_mm = subprocess.run(cli_b + ['--installer-tag', 'v0.0.0.1-beta100', '--item', 'fix:mismatch|mismatch'], capture_output=True, text=True)
            mm_cat = json.load(open(os.path.join(tmp_b, 'src', 'data', 'web_releases.json'), encoding='utf-8'))
            mm_prev = next((x for x in mm_cat['releases'] if x.get('version') == 'v0.0.0.1-beta99-web.1'), None)
            R.check("I7 mismatched version.json (different webVersion) is never sealed as prior live build fingerprints (honesty guard)",
                    r_mm.returncode == 0 and mm_prev is not None and mm_prev['isLiveBuild'] is False and not mm_prev.get('buildId'),
                    {'mm_prev': {'version': mm_prev.get('version') if mm_prev else None, 'buildId': mm_prev.get('buildId') if mm_prev else None}})
        finally:
            shutil.rmtree(tmp_b, ignore_errors=True)
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)

    R.meta['lane_target'] = 'releases.html + web_releases.json + bump_web.py dual-track contract'


R.run(body)
sys.exit(R.finish())

