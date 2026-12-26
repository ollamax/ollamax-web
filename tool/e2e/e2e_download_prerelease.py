#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Release-state-agnostic E2E lane for download page SHA-256 honesty & live release verification.

Works BOTH when the current checkout is in pre-release mode AND after the installer Release is published:
1. Verifies the live dist/download.html + HTTP version.json always agree with src/data/installer_meta.json.
2. Builds TWO real official pages via tool/build.py in an isolated temp directory:
   - simulated pre-release build (--mark-unpublished)
   - simulated published build (--mark-published with deterministic test digests)
   and serves them from memory via test_server custom_handler. Zero GitHub network calls (GitHub API intercepted locally).
3. Exercises all local WebCrypto SHA-256 verification branches and all live Release API response branches,
   plus release_meta.py CLI safety and full published-mode build.py assertions.
"""
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.request

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
sys.path.insert(0, os.path.join(ROOT, 'tool', 'lib'))
from e2e_base import LaneResult, CHROMIUM  # noqa: E402
from test_server import SiteState, start_server  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

R = LaneResult('e2e_download_prerelease')

META = json.load(open(os.path.join(ROOT, 'src', 'data', 'installer_meta.json'), encoding='utf-8'))
VJ = json.load(open(os.path.join(ROOT, 'dist', 'version.json'), encoding='utf-8'))
CUR_TAG = META['installerTag']
PREV_TAG = META['previousPublishedTag']
PREV_SHA = (META.get('previousPublishedInstallerSha256') or '').lower()
CUR_PUB = bool(META.get('releasePublished'))
CUR_SHA = (META.get('installerSha256') or '').lower() if CUR_PUB else ''
assert CUR_TAG and PREV_TAG and CUR_TAG != PREV_TAG

BYTES_PREV = b'Ollamax simulated previous published installer payload (for prevSha branch)'
SHA_PREV_LOCAL = hashlib.sha256(BYTES_PREV).hexdigest()
BYTES_B2 = b'Ollamax simulated current installer bytes for official digest verification'
SHA_B2 = hashlib.sha256(BYTES_B2).hexdigest()
BYTES_SBOM = b'Ollamax CycloneDX SBOM simulated payload'
SHA_SBOM = hashlib.sha256(BYTES_SBOM).hexdigest()
BYTES_BAD = b'Tampered or unrelated file bytes that match neither current nor previous installer'
SHA_BAD = hashlib.sha256(BYTES_BAD).hexdigest()


def build_sim_pages():
    """Build real pre-release & published download.html in isolated temp dirs."""
    htmls = {}
    for mode in ('pre', 'pub'):
        tmpd = tempfile.mkdtemp(prefix=f'ollamax_sim_{mode}_')
        try:
            os.makedirs(os.path.join(tmpd, 'tool', 'lib'), exist_ok=True)
            shutil.copy2(os.path.join(ROOT, 'tool', 'build.py'), os.path.join(tmpd, 'tool', 'build.py'))
            shutil.copy2(os.path.join(ROOT, 'tool', 'release_meta.py'), os.path.join(tmpd, 'tool', 'release_meta.py'))
            shutil.copy2(os.path.join(ROOT, 'tool', 'sync_market_index.py'), os.path.join(tmpd, 'tool', 'sync_market_index.py'))
            for fn in os.listdir(os.path.join(ROOT, 'tool', 'lib')):
                if fn.endswith('.py'):
                    shutil.copy2(os.path.join(ROOT, 'tool', 'lib', fn), os.path.join(tmpd, 'tool', 'lib', fn))
            shutil.copytree(os.path.join(ROOT, 'src'), os.path.join(tmpd, 'src'))
            try:
                os.symlink(os.path.join(ROOT, '.build'), os.path.join(tmpd, '.build'))
            except OSError:
                shutil.copytree(os.path.join(ROOT, '.build'), os.path.join(tmpd, '.build'))
            rm_script = os.path.join(tmpd, 'tool', 'release_meta.py')
            if mode == 'pre':
                cmd = [sys.executable, rm_script, '--root', tmpd, '--mark-unpublished']
            else:
                cmd = [sys.executable, rm_script, '--root', tmpd, '--mark-published',
                       '--installer-sha256', SHA_B2, '--installer-size', '27123456',
                       '--sbom-sha256', SHA_SBOM, '--sbom-size', '612345', '--source', 'simulated verified SHA256SUMS']
            r_meta = subprocess.run(cmd, capture_output=True, text=True)
            assert r_meta.returncode == 0, r_meta.stderr
            r_b = subprocess.run([sys.executable, os.path.join(tmpd, 'tool', 'build.py')], capture_output=True, text=True, timeout=120)
            assert r_b.returncode == 0, f'build.py failed for {mode}: {r_b.stderr[-500:]}'
            htmls[mode] = open(os.path.join(tmpd, 'dist', 'download.html'), encoding='utf-8').read()
            if mode == 'pub':
                dv = json.load(open(os.path.join(tmpd, 'dist', 'version.json'), encoding='utf-8'))
                htmls['pub_vj'] = dv
        finally:
            shutil.rmtree(tmpd, ignore_errors=True)
    return htmls['pre'], htmls['pub'], htmls['pub_vj']


def run():
    pre_html, pub_html, pub_vj = build_sim_pages()
    R.check('M0 isolated build.py produces BOTH valid pre-release and published download.html with matching version.json',
            f'data-installer-tag="{CUR_TAG}"' in pre_html and CUR_TAG in pub_html
            and pub_vj.get('installerReleasePublished') is True and pub_vj.get('installerSha256') == SHA_B2
            and pub_vj.get('livePublishedTag') == CUR_TAG, {'pub_vj_tag': pub_vj.get('tag')})

    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=CHROMIUM, args=['--no-sandbox'])
        state = SiteState()
        pre_shaswap_html = pre_html.replace(f'data-prev-sha="{PREV_SHA}"', f'data-prev-sha="{SHA_PREV_LOCAL}"', 1)

        def custom_handler(path, method, body, headers):
            if path.endswith('/sim_pre.html'):
                return (200, 'text/html; charset=utf-8', pre_html.encode('utf-8'), {})
            if path.endswith('/sim_pre_prev.html'):
                return (200, 'text/html; charset=utf-8', pre_shaswap_html.encode('utf-8'), {})
            if path.endswith('/sim_pub.html'):
                return (200, 'text/html; charset=utf-8', pub_html.encode('utf-8'), {})
            return None

        state.custom_handler = custom_handler
        srv = start_server(state)
        try:
            base = srv.base_url
            vj_http = json.loads(urllib.request.urlopen(base + '/version.json').read().decode('utf-8'))
            R.check('V0 HTTP version.json is internally consistent with installer_meta releasePublished state',
                    vj_http['tag'] == CUR_TAG and vj_http['webVersion'] == f"{CUR_TAG}-web.{vj_http['webSeq']}"
                    and vj_http.get('installerReleasePublished') is CUR_PUB
                    and ((vj_http.get('installerSha256') or '').lower() == CUR_SHA if CUR_PUB else vj_http.get('installerSha256') is None)
                    and vj_http.get('livePublishedTag') == (CUR_TAG if CUR_PUB else PREV_TAG), vj_http.get('installerSha256'))

            ctx = b.new_context(viewport={'width': 1440, 'height': 900}, locale='zh-CN')
            # ---- A. Live current dist/download.html matches its own releasePublished state ----
            pg_live = R.attach(ctx.new_page())
            pg_live.goto(base + '/download.html', wait_until='load')
            pg_live.wait_for_timeout(150)
            live_st = pg_live.evaluate('''() => {
              const dl = document.getElementById('download');
              const vis = el => !!el && !el.hidden && getComputedStyle(el).display !== 'none';
              return {
                sha: document.getElementById('shaHashText').textContent.trim().toLowerCase(),
                shaAttr: dl.getAttribute('data-installer-sha'),
                pubAttr: dl.getAttribute('data-release-published'),
                shaCopyDis: document.querySelector('[data-copy-target="shaHashText"]').disabled,
                bannerVis: vis(document.getElementById('dlxPrereleaseBanner')),
                verVis: vis(document.getElementById('dlxHashVerifiedBadge')),
                pendVis: vis(document.getElementById('dlxHashPendingBadge'))
              };
            }''')
            if CUR_PUB:
                R.check('LIVE-P published dist download page shows official SHA, enables copy, hides pre-release banner, shows verified badge',
                        live_st['sha'] == CUR_SHA and live_st['shaAttr'] == CUR_SHA and live_st['pubAttr'] == 'true'
                        and not live_st['shaCopyDis'] and not live_st['bannerVis'] and live_st['verVis'] and not live_st['pendVis'], live_st)
            else:
                R.check('LIVE-P pre-release dist download page hides official SHA, disables hash copy, shows honest banner & pending badge',
                        live_st['sha'].startswith('pending') and live_st['shaAttr'] == '' and live_st['pubAttr'] == 'false'
                        and live_st['shaCopyDis'] and live_st['bannerVis'] and not live_st['verVis'] and live_st['pendVis'], live_st)

            # ---- A2. Out-of-the-box preinstalled engine matrix (desktop / EN / 390px mobile) ----
            oob_zh = pg_live.evaluate('''() => {
              const sec = document.getElementById('dlxOob');
              const vis = el => !!el && !el.hidden && getComputedStyle(el).display !== 'none';
              return {
                vis: vis(sec),
                statusState: (document.getElementById('dlxOobStatus') || {}).getAttribute('data-state'),
                cards: [...document.querySelectorAll('.dlx-oob-card')].map(c => ({
                  id: c.getAttribute('data-engine'),
                  name: (c.querySelector('.dlx-oob-name') || {}).textContent.trim(),
                  size: (c.querySelector('.dlx-oob-size') || {}).textContent.trim(),
                  verify: (c.querySelector('.dlx-oob-verify') || {}).textContent.trim()
                })),
                overflow: document.documentElement.scrollWidth - window.innerWidth
              };
            }''')
            exp_oob = [
                ('vulkan', 'Vulkan', '77 MB'), ('cuda12', 'CUDA 12.4', '1.4 GB'), ('cuda13', 'CUDA 13.5', '817 MB'),
                ('rocm', 'ROCm 10.0', '2.1 GB'), ('sycl', 'Intel SYCL', '544 MB'), ('cpu', 'CPU', '70 MB'),
            ]
            got_oob = [(c['id'], c['name'], c['size']) for c in oob_zh['cards']]
            R.check('LIVE-OOB 1440px shows all 6 preinstalled engines with exact sizes, pending-next-installer honesty pill and zero overflow',
                    oob_zh['vis'] and got_oob == exp_oob and oob_zh['statusState'] == 'next'
                    and all('实机通过' in c['verify'] for c in oob_zh['cards']) and oob_zh['overflow'] <= 1, oob_zh)

            pg_live.evaluate('window.OllamaxI18n && window.OllamaxI18n.set("en");')
            pg_live.wait_for_timeout(80)
            oob_en = pg_live.evaluate('''() => {
              const sec = document.getElementById('dlxOob');
              const txt = sec ? sec.innerText : '';
              let cjk = 0;
              for (const ch of txt) { const cp = ch.codePointAt(0); if (cp >= 0x3400 && cp <= 0x9fff) cjk++; }
              return { cjk, heading: (document.getElementById('dlxOobHeading') || {}).textContent || '', status: (document.getElementById('dlxOobStatus') || {}).textContent.trim() };
            }''')
            R.check('LIVE-OOB English mode renders zero CJK in the engine section and keeps honest main/next-installer status',
                    oob_en['cjk'] == 0 and 'Full power on install' in oob_en['heading'] and 'Merged to main' in oob_en['status'], oob_en)

            pg_live.evaluate('window.OllamaxI18n && window.OllamaxI18n.set("zh");')
            pg_live.set_viewport_size({'width': 390, 'height': 844})
            pg_live.wait_for_timeout(120)
            oob_m = pg_live.evaluate('''() => {
              const grid = document.querySelector('.dlx-oob-grid');
              const cards = [...document.querySelectorAll('.dlx-oob-card')];
              return {
                overflow: document.documentElement.scrollWidth - window.innerWidth,
                cardOverflow: cards.filter(c => { const r = c.getBoundingClientRect(); return r.right > window.innerWidth + 1 || r.left < -1; }).length,
                cols: grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : 0
              };
            }''')
            R.check('LIVE-OOB 390px mobile collapses engine grid to one column with zero horizontal overflow',
                    oob_m['overflow'] <= 1 and oob_m['cardOverflow'] == 0 and oob_m['cols'] == 1, oob_m)
            pg_live.close()

            # ---- B. Full pre-release simulation page (/sim_pre.html) ----
            pg = R.attach(ctx.new_page())
            ext_reqs, gh_api_calls = [], []
            pg.on('request', lambda r: (ext_reqs.append(r.url) if not r.url.startswith(base) and not r.url.startswith('data:') else None))
            def route_api(route):
                gh_api_calls.append(route.request.url)
                route.fulfill(status=404, content_type='application/json', body='{"message":"Not Found"}')
            pg.route('https://api.github.com/**', route_api)
            pg.goto(base + '/sim_pre.html', wait_until='networkidle')
            pg.evaluate('window.OllamaxTheme && window.OllamaxTheme.set("light"); window.OllamaxI18n && window.OllamaxI18n.set("zh");')
            pg.wait_for_timeout(80)

            st0 = pg.evaluate('''() => {
              const dl = document.getElementById('download');
              const banner = document.getElementById('dlxPrereleaseBanner');
              const vis = el => !!el && !el.hidden && getComputedStyle(el).display !== 'none';
              return {
                tag: dl.getAttribute('data-installer-tag'), shaAttr: dl.getAttribute('data-installer-sha'),
                pubAttr: dl.getAttribute('data-release-published'), prevShaAttr: dl.getAttribute('data-prev-sha'),
                bannerState: banner.getAttribute('data-state'), bannerVis: vis(banner), bannerTxt: banner.textContent,
                checkBtnVis: vis(document.getElementById('dlxCheckReleaseBtn')),
                prevLink: (banner.querySelector('.dlx-prev-dl-btn') || {}).href || '',
                shaText: document.getElementById('shaHashText').textContent.trim(),
                shaCopyDis: document.querySelector('[data-copy-target="shaHashText"]').disabled,
                sbomCopyDis: document.querySelector('[data-copy-target="sbomHashText"]').disabled,
                pendBadgeVis: vis(document.getElementById('dlxHashPendingBadge')),
                verBadgeVis: vis(document.getElementById('dlxHashVerifiedBadge')),
                liveStatusHidden: document.getElementById('dlxLiveReleaseStatus').hidden
              };
            }''')
            prev_dl_expect = f'https://github.com/ollamax/ollamax/releases/download/{PREV_TAG}/OllamaxSetup.exe'
            R.check('P1 pre-release page load issues ZERO external requests and ZERO GitHub API calls (no load-time rate-limit trap)',
                    ext_reqs == [] and gh_api_calls == [], {'ext': ext_reqs[:3], 'api': gh_api_calls[:3]})
            R.check('P2 pre-release banner visible naming both target & fallback tags; check button outside banner & visible; status hidden initially',
                    st0['tag'] == CUR_TAG and st0['pubAttr'] == 'false' and st0['bannerState'] == 'false' and st0['bannerVis']
                    and CUR_TAG in st0['bannerTxt'] and PREV_TAG in st0['bannerTxt']
                    and st0['checkBtnVis'] and st0['liveStatusHidden'], st0)
            R.check('P3 fallback prev download button points to real published prevTag installer',
                    st0['prevLink'] == prev_dl_expect, st0['prevLink'])
            R.check('P4 pre-release hash panel shows pending (never prev sha/size), disables hash & sbom copy, shows pending badge only',
                    st0['shaAttr'] == '' and st0['prevShaAttr'] == PREV_SHA and not re.search(r'[a-f0-9]{64}', st0['shaText'])
                    and 'pending' in st0['shaText'].lower() and PREV_SHA not in st0['shaText']
                    and st0['shaCopyDis'] and st0['sbomCopyDis'] and st0['pendBadgeVis'] and not st0['verBadgeVis'], st0)

            pg.locator('#dlVerifyInput').set_input_files({'name': 'unrelated.bin', 'mimeType': 'application/octet-stream', 'buffer': BYTES_BAD})
            pg.wait_for_function("['prev','ok','bad'].includes(document.getElementById('dlVerifyResult').getAttribute('data-result'))", timeout=5000)
            vr_unrec = pg.evaluate('''() => ({
              result: document.getElementById('dlVerifyResult').getAttribute('data-result'),
              cls: document.getElementById('dlVerifyResult').className,
              hashShown: document.getElementById('dlVerifyHashText').textContent.trim(),
              msg: document.getElementById('dlVerifyStatus').textContent
            })''')
            R.check('U1 unpublished local upload of unrelated file shows real SHA-256 + neutral prev state (never false red, never fake green)',
                    vr_unrec['result'] == 'prev' and 'is-prev' in vr_unrec['cls'] and 'is-bad' not in vr_unrec['cls'] and 'is-ok' not in vr_unrec['cls']
                    and vr_unrec['hashShown'] == SHA_BAD and 'SHA256SUMS.txt' in vr_unrec['msg'], vr_unrec)

            pg2 = R.attach(ctx.new_page())
            pg2.goto(base + '/sim_pre_prev.html', wait_until='load')
            pg2.locator('#dlVerifyInput').set_input_files({'name': 'prev-installer.bin', 'mimeType': 'application/octet-stream', 'buffer': BYTES_PREV})
            pg2.wait_for_function("['prev','ok','bad'].includes(document.getElementById('dlVerifyResult').getAttribute('data-result'))", timeout=5000)
            vr_prev_hit = pg2.evaluate('''() => ({
              result: document.getElementById('dlVerifyResult').getAttribute('data-result'),
              msg: document.getElementById('dlVerifyStatus').textContent
            })''')
            R.check('U2 file matching previousPublishedInstallerSha256 -> amber is-prev identifying prevTag (never mistaken for current ok)',
                    vr_prev_hit['result'] == 'prev' and PREV_TAG in vr_prev_hit['msg'] and CUR_TAG in vr_prev_hit['msg'], vr_prev_hit)
            pg2.close()

            pg.unroute('https://api.github.com/**', route_api)
            api_queue = []
            api_queue_spec = []
            def route_queue(rt):
                item = api_queue.pop(0) if api_queue else {'status': 404, 'body': '{"message":"Not Found"}'}
                body = item['body'] if isinstance(item['body'], str) else json.dumps(item['body'])
                rt.fulfill(status=item['status'], content_type='application/json', body=body)
            pg.route('https://api.github.com/**', route_queue)

            def click_and_state(expect_state):
                api_queue.append(api_queue_spec.pop(0))
                pg.locator('#dlxCheckReleaseBtn').click()
                pg.wait_for_function(
                    f"document.getElementById('dlxLiveReleaseStatus').getAttribute('data-live-state') === {json.dumps(expect_state)}",
                    timeout=6000)
                pg.wait_for_function("!document.getElementById('dlxCheckReleaseBtn').disabled", timeout=6000)
                return pg.evaluate('''() => ({
                  state: document.getElementById('dlxLiveReleaseStatus').getAttribute('data-live-state'),
                  msg: document.getElementById('dlxLiveReleaseStatus').textContent,
                  bannerState: document.getElementById('dlxPrereleaseBanner').getAttribute('data-state'),
                  bannerDisp: getComputedStyle(document.getElementById('dlxPrereleaseBanner')).display,
                  shaText: document.getElementById('shaHashText').textContent.trim(),
                  shaCopyDis: document.querySelector('[data-copy-target="shaHashText"]').disabled,
                  pubAttr: document.getElementById('download').getAttribute('data-release-published'),
                  sizeExact: (document.getElementById('dlxSizeExact') || {}).textContent || ''
                })''')

            api_queue_spec = [{'status': 404, 'body': {'message': 'Not Found'}}]
            s404 = click_and_state('unpublished')
            R.check('R1 404 -> unpublished, banner kept, SHA still pending, cites 404 & prevTag',
                    s404['state'] == 'unpublished' and s404['bannerState'] == 'false' and s404['bannerDisp'] != 'none'
                    and '404' in s404['msg'] and PREV_TAG in s404['msg'] and 'pending' in s404['shaText'] and s404['shaCopyDis'], s404)

            api_queue_spec = [{'status': 403, 'body': {'message': 'API rate limit exceeded'}}]
            s403 = click_and_state('ratelimited')
            R.check('R2 403 rate limit -> ratelimited (explicitly explains not "Release missing"), banner kept',
                    s403['state'] == 'ratelimited' and ('限流' in s403['msg'] or 'rate limit' in s403['msg'].lower())
                    and '不代表' in s403['msg'] and s403['bannerState'] == 'false', s403)

            api_queue_spec = [{'status': 200, 'body': [{'not': 'release object'}]}]
            s_arr = click_and_state('error')
            R.check('R3 HTTP 200 array payload -> error (schema validated, never crashes)',
                    s_arr['state'] == 'error' and '格式' in s_arr['msg'] and s_arr['bannerState'] == 'false', s_arr)

            api_queue_spec = [{'status': 200, 'body': {'tag_name': CUR_TAG, 'html_url': 'https://evil.example.com/phish', 'assets': [{'name': 'SHA256SUMS.txt', 'size': 120}]}}]
            s_part = click_and_state('partial')
            R.check('R4 Release object without OllamaxSetup.exe -> partial, reports asset count honestly',
                    s_part['state'] == 'partial' and '1' in s_part['msg'] and CUR_TAG in s_part['msg'] and s_part['bannerState'] == 'false', s_part)

            api_queue_spec = [{'status': 200, 'body': {'tag_name': CUR_TAG, 'html_url': f'https://github.com/ollamax/ollamax/releases/tag/{CUR_TAG}',
                                                     'assets': [{'name': 'OllamaxSetup.exe', 'size': 27123456}, {'name': 'SHA256SUMS.txt', 'size': 200}]}}]
            s_nh = click_and_state('published_nohash')
            sbom_txt_nh = pg.locator('.dlx-sbom-p').text_content()
            R.check('R5 published_nohash keeps SHA pending & copy disabled, reports missing SBOM honestly, check button STAYS clickable for re-check',
                    s_nh['state'] == 'published_nohash' and s_nh['shaText'].startswith('pending') and s_nh['shaCopyDis']
                    and s_nh['sizeExact'] == '27,123,456 B' and '未挂载' in sbom_txt_nh and pg.locator('#dlxCheckReleaseBtn').is_visible(),
                    {'s': s_nh, 'sbomP': sbom_txt_nh})

            api_queue_spec = [{'status': 200, 'body': {
                'tag_name': CUR_TAG, 'html_url': f'https://github.com/ollamax/ollamax/releases/tag/{CUR_TAG}',
                'assets': [
                    {'name': 'OllamaxSetup.exe', 'digest': 'sha256:' + SHA_B2.upper(), 'size': 27123456},
                    {'name': 'sbom.cyclonedx.json', 'digest': 'sha256:' + SHA_SBOM, 'size': 612345},
                    {'name': 'SHA256SUMS.txt', 'size': 300},
                    {'name': 'OllamaxSetup.exe.sigstore.json', 'size': 8600}
                ]}}]
            s_pub = click_and_state('published')
            vis_after = pg.evaluate('''() => {
              const vis = el => !!el && !el.hidden && getComputedStyle(el).display !== 'none';
              return {
                bannerVis: vis(document.getElementById('dlxPrereleaseBanner')),
                verBadgeVis: vis(document.getElementById('dlxHashVerifiedBadge')),
                pendBadgeVis: vis(document.getElementById('dlxHashPendingBadge')),
                sbomTxt: document.getElementById('sbomHashText').textContent.trim(),
                sbomCopyDis: document.querySelector('[data-copy-target="sbomHashText"]').disabled,
                checkStillVis: vis(document.getElementById('dlxCheckReleaseBtn'))
              };
            }''')
            sbom_txt_pub = pg.locator('.dlx-sbom-p').text_content()
            R.check('R6 published: official SHA+SBOM synced, copy enabled, banner hidden, check button still re-checkable, badges & supply-chain text truthful',
                    s_pub['state'] == 'published' and s_pub['shaText'].lower() == SHA_B2 and not s_pub['shaCopyDis']
                    and s_pub['bannerState'] == 'true' and not vis_after['bannerVis'] and vis_after['verBadgeVis'] and not vis_after['pendBadgeVis']
                    and s_pub['pubAttr'] == 'true' and s_pub['sizeExact'] == '27,123,456 B'
                    and vis_after['sbomTxt'].lower() == SHA_SBOM and not vis_after['sbomCopyDis'] and vis_after['checkStillVis']
                    and 'SHA256SUMS.txt 已挂载' in sbom_txt_pub and 'SBOM 已挂载' in sbom_txt_pub and 'Sigstore 已挂载' in sbom_txt_pub,
                    {'s': s_pub, 'vis': vis_after})

            pg.locator('#dlVerifyInput').set_input_files({'name': 'OllamaxSetup.exe', 'mimeType': 'application/octet-stream', 'buffer': BYTES_B2})
            pg.wait_for_function("document.getElementById('dlVerifyResult').getAttribute('data-result') === 'ok'", timeout=5000)
            vr_ok = pg.evaluate('''() => ({ r: document.getElementById('dlVerifyResult').getAttribute('data-result'), cls: document.getElementById('dlVerifyResult').className, h: document.getElementById('dlVerifyHashText').textContent.trim() })''')
            R.check('U3 after digest known, matching file verifies GREEN is-ok via real WebCrypto',
                    vr_ok['r'] == 'ok' and 'is-ok' in vr_ok['cls'] and vr_ok['h'] == SHA_B2, vr_ok)

            pg.locator('#dlVerifyInput').set_input_files({'name': 'tampered.exe', 'mimeType': 'application/octet-stream', 'buffer': BYTES_BAD})
            pg.wait_for_function("document.getElementById('dlVerifyResult').getAttribute('data-result') === 'bad'", timeout=5000)
            vr_bad = pg.evaluate('''() => ({ r: document.getElementById('dlVerifyResult').getAttribute('data-result'), cls: document.getElementById('dlVerifyResult').className, msg: document.getElementById('dlVerifyStatus').textContent })''')
            R.check('U4 after digest known, mismatching non-prev file verifies RED is-bad',
                    vr_bad['r'] == 'bad' and 'is-bad' in vr_bad['cls'] and ('不匹配' in vr_bad['msg'] or '不符' in vr_bad['msg']), vr_bad)

            pg.evaluate('window.OllamaxI18n.set("en"); window.OllamaxTheme.set("dark");')
            pg.wait_for_timeout(60)
            i18n_st = pg.evaluate('''() => ({
              lang: window.OllamaxI18n.lang, theme: document.documentElement.getAttribute('data-theme'),
              bg: getComputedStyle(document.body).backgroundColor,
              statusEn: document.getElementById('dlVerifyStatus').textContent,
              liveEn: document.getElementById('dlxLiveReleaseStatus').textContent
            })''')
            R.check('I18n English + true dark theme keeps dynamically updated strings in English',
                    i18n_st['lang'] == 'en' and i18n_st['theme'] == 'dark' and i18n_st['bg'] == 'rgb(20, 18, 15)'
                    and 'SHA-256 mismatch' in i18n_st['statusEn'] and 'Release is published' in i18n_st['liveEn'], i18n_st)
            pg.close()

            # ---- C. Fresh official published page load (/sim_pub.html) ----
            pg_pub = R.attach(ctx.new_page())
            pg_pub.goto(base + '/sim_pub.html', wait_until='load')
            pg_pub.wait_for_timeout(100)
            sha_init = pg_pub.locator('#shaHashText').text_content().strip().lower()
            pg_pub.locator('#dlVerifyInput').set_input_files({'name': 'OllamaxSetup.exe', 'mimeType': 'application/octet-stream', 'buffer': BYTES_B2})
            pg_pub.wait_for_function("document.getElementById('dlVerifyResult').getAttribute('data-result') === 'ok'", timeout=5000)
            pg_pub.locator('#dlVerifyInput').set_input_files({'name': 'other.exe', 'mimeType': 'application/octet-stream', 'buffer': BYTES_BAD})
            pg_pub.wait_for_function("document.getElementById('dlVerifyResult').getAttribute('data-result') === 'bad'", timeout=5000)
            R.check('PUB-S static published build initializes SHA from installer_meta and classifies ok/bad correctly on fresh load without API click',
                    sha_init == SHA_B2, sha_init)
            pg_pub.close()
            ctx.close()
        finally:
            srv.stop()

        # ---- D. release_meta.py safety on isolated copy ----
        tmpd = tempfile.mkdtemp(prefix='ollamax_rel_cli_')
        try:
            os.makedirs(os.path.join(tmpd, 'tool', 'lib'), exist_ok=True)
            shutil.copy2(os.path.join(ROOT, 'tool', 'release_meta.py'), os.path.join(tmpd, 'tool', 'release_meta.py'))
            for fn in os.listdir(os.path.join(ROOT, 'tool', 'lib')):
                if fn.endswith('.py'):
                    shutil.copy2(os.path.join(ROOT, 'tool', 'lib', fn), os.path.join(tmpd, 'tool', 'lib', fn))
            shutil.copytree(os.path.join(ROOT, 'src', 'data'), os.path.join(tmpd, 'src', 'data'))
            r_unp = subprocess.run([sys.executable, os.path.join(tmpd, 'tool', 'release_meta.py'), '--root', tmpd, '--mark-unpublished'],
                                   capture_output=True, text=True)
            m_unp = json.load(open(os.path.join(tmpd, 'src', 'data', 'installer_meta.json'), encoding='utf-8'))
            r_bad = subprocess.run([sys.executable, os.path.join(tmpd, 'tool', 'release_meta.py'), '--root', tmpd,
                                    '--mark-published', '--installer-sha256', 'not-64-hex', '--installer-size', '0'],
                                   capture_output=True, text=True)
            m_after = json.load(open(os.path.join(tmpd, 'src', 'data', 'installer_meta.json'), encoding='utf-8'))
            R.check('M1 release_meta.py supports clean --mark-unpublished rollback with valid prevTag fallback',
                    r_unp.returncode == 0 and m_unp['releasePublished'] is False and m_unp['installerSha256'] is None and m_unp['previousPublishedTag'],
                    {'rc_unp': r_unp.returncode, 'err': r_unp.stderr[-200:]})
            R.check('M2 bogus --mark-published exits non-zero and never mutates installer_meta.json',
                    r_bad.returncode != 0 and m_after == m_unp, {'rc': r_bad.returncode})
            meta_real = json.load(open(os.path.join(ROOT, 'src', 'data', 'installer_meta.json'), encoding='utf-8'))
            R.check('M3 real repository installer_meta.json untouched by tests',
                    meta_real['releasePublished'] == CUR_PUB and (meta_real.get('installerSha256') or '') == (META.get('installerSha256') or ''))
        finally:
            shutil.rmtree(tmpd, ignore_errors=True)

        b.close()


if __name__ == '__main__':
    R.run(run)
    sys.exit(R.finish())
