"""Guard mutation self-test (multi-page edition): inject 14 classes of violations and assert guards catch EVERY one."""
import json
import os
import re
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, '..', '..'))
DIST = os.path.join(ROOT, 'dist')
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(ROOT, 'tool', 'lib'))

import html_guard, css_guard, arch_guard, version_guard, bundle_guard
from bundle_esm import bundle_esm
from bs4 import BeautifulSoup

HTML = open(os.path.join(DIST, 'index.html'), encoding='utf-8').read()
VP = os.path.join(DIST, 'version.json')
VM = json.load(open(VP, encoding='utf-8'))
ALL_PAGES = {f: open(os.path.join(DIST, f), encoding='utf-8').read() for f in os.listdir(DIST) if f.endswith('.html')}
ALL_IDS = {f: set(el['id'] for el in BeautifulSoup(t, 'lxml').find_all(attrs={'id': True})) for f, t in ALL_PAGES.items()}


def main():
    results = []

    def expect_caught(name, failures):
        ok = isinstance(failures, list) and len(failures) > 0
        results.append({'mutation': name, 'caught': ok, 'sample_failure': (failures[0] if failures else None)})
        print(f"  {'PASS' if ok else 'FAIL'} guard caught [{name}] -> {(failures[0] if failures else 'NOT CAUGHT!')[:120]}")

    clean_f, _ = html_guard.check(HTML, page_file='index.html', all_ids_by_page=ALL_IDS, site_root=DIST)
    results.append({'mutation': 'baseline_html_guard_clean', 'caught': len(clean_f) == 0, 'sample_failure': str(clean_f[:2]) if clean_f else None})
    print(f"  {'PASS' if len(clean_f)==0 else 'FAIL'} baseline html_guard clean on multi-page index.html (failures={clean_f[:2]})")

    body_off = HTML.index('<body')
    m = re.search(r'(?<![-\w])id="([^"]+)"', HTML[body_off:])
    abs_end = body_off + m.end()
    bad_id = HTML[:abs_end] + f' id="{m.group(1)}"' + HTML[abs_end:]
    expect_caught('M1a duplicate id attribute within same tag', html_guard.check(bad_id, page_file='index.html', all_ids_by_page=ALL_IDS, site_root=DIST)[0])
    bad_id2 = HTML.replace('</body>', f'<div id="{m.group(1)}"></div></body>', 1)
    expect_caught('M1b two distinct elements share same id', html_guard.check(bad_id2, page_file='index.html', all_ids_by_page=ALL_IDS, site_root=DIST)[0])

    bad_ext = HTML.replace('<head>', '<head><script src="https://evil-cdn.example.com/x.js"></script>', 1)
    expect_caught('M2 remote external script src', arch_guard.check(bad_ext, ROOT, site_root=DIST)[0])

    bad_wv = HTML.replace('<html ', '<html data-web-version="1.2.3" ', 1)
    expect_caught('M3 legacy data-web-version attribute', version_guard.check(bad_wv, VP, page_file='index.html')[0])

    with tempfile.TemporaryDirectory() as td:
        fake_vj = os.path.join(td, 'version.json')
        vj = json.loads(json.dumps(VM))
        cur = vj['pages']['index.html']
        vj['pages']['index.html'] = '0' * 16 if cur != '0' * 16 else 'f' * 16
        json.dump(vj, open(fake_vj, 'w'))
        expect_caught('M4 version.json pages[index.html] fingerprint mismatch', version_guard.check(HTML, fake_vj, page_file='index.html')[0])

    bad_css = HTML.replace('</head>', '<style>:root { --pg-mutant-probe: var(--ollamax-nonexistent-token-xyz); }</style></head>', 1)
    expect_caught('M5 undefined CSS custom property reference', css_guard.check(bad_css, site_root=DIST)[0])

    bad_js = HTML.replace('</body>', '<script>function broken( {</script></body>', 1)
    expect_caught('M6 invalid inline JS syntax', bundle_guard.check(bad_js, ROOT, site_root=DIST)[0])

    bad_blank = HTML.replace('</body>', '<a href="https://example.com" target="_blank">bad</a></body>', 1)
    expect_caught('M7 target=_blank missing noopener', arch_guard.check(bad_blank, ROOT, site_root=DIST)[0])

    with tempfile.TemporaryDirectory() as td:
        open(os.path.join(td, 'a.mjs'), 'w').write("import { b } from './b.mjs'; export const a = 1;\n")
        open(os.path.join(td, 'b.mjs'), 'w').write("import { a } from './a.mjs'; export const b = 2;\n")
        try:
            bundle_esm([os.path.join(td, 'a.mjs')], 'CycleProbe', td)
            caught_cycle = False
        except Exception:
            caught_cycle = True
        results.append({'mutation': 'M8 circular ESM import rejected by bundler', 'caught': caught_cycle, 'sample_failure': 'bundler threw on cycle' if caught_cycle else 'cycle NOT rejected'})
        print(f"  {'PASS' if caught_cycle else 'FAIL'} bundler rejected circular dependency")

    bad_link = HTML.replace('</body>', '<a href="ghost-page.html">go</a></body>', 1)
    expect_caught('M9 cross-page link to nonexistent page', html_guard.check(bad_link, page_file='index.html', all_ids_by_page=ALL_IDS, site_root=DIST)[0])

    bad_cross_anchor = HTML.replace('</body>', '<a href="brand.html#no-such-card-anchor">go</a></body>', 1)
    expect_caught('M10 cross-page link with dead anchor on target page', html_guard.check(bad_cross_anchor, page_file='index.html', all_ids_by_page=ALL_IDS, site_root=DIST)[0])

    bad_nest = HTML.replace('</body>', '<a href="download.html">outer<a href="brand.html">inner</a></a></body>', 1)
    expect_caught('M11 nested <a> inside <a>', html_guard.check(bad_nest, page_file='index.html', all_ids_by_page=ALL_IDS, site_root=DIST)[0])

    real_pg_bundle = next(x for x in os.listdir(os.path.join(DIST, 'assets')) if x.startswith('playground.') and x.endswith('.js'))
    fake_pg_ref = HTML.replace('</body>', f'<script src="assets/{real_pg_bundle}"></script></body>', 1)
    m12_f = arch_guard.check(fake_pg_ref, ROOT, site_root=DIST)[0]
    assert any('must stay decoupled per page' in x for x in m12_f), f'M12 did not hit decoupling rule specifically: {m12_f}'
    expect_caught('M12 non-playground page loads real playground JS bundle (decoupling rule)', m12_f)

    soup_brand = BeautifulSoup(ALL_PAGES['brand.html'], 'lxml')
    for c in soup_brand.select('.m-card')[2:]:
        c.decompose()
    expect_caught('M13 losing hand-drawn manifesto cards on brand.html', html_guard.check(str(soup_brand), page_file='brand.html', all_ids_by_page=ALL_IDS, site_root=DIST)[0])

    bad_local_src = HTML.replace('</body>', '<script src="assets/this-bundle-does-not-exist-404.js"></script></body>', 1)
    expect_caught('M14 missing local JS asset 404 reference', html_guard.check(bad_local_src, page_file='index.html', all_ids_by_page=ALL_IDS, site_root=DIST)[0])

    # M15: webVersion in version.json does not match webSeq (e.g. web.99 while webSeq=1)
    with tempfile.TemporaryDirectory() as td:
        fake_vj2 = os.path.join(td, 'version.json')
        vj2 = json.loads(json.dumps(VM))
        vj2['webVersion'] = vj2['tag'] + '-web.99'
        json.dump(vj2, open(fake_vj2, 'w'))
        expect_caught('M15 version.json webVersion inconsistent with webSeq', version_guard.check(HTML, fake_vj2, page_file='index.html')[0])

    # M16: webSeq is string instead of positive integer (type confusion)
    with tempfile.TemporaryDirectory() as td:
        fake_vj3 = os.path.join(td, 'version.json')
        vj3 = json.loads(json.dumps(VM))
        vj3['webSeq'] = '1'
        json.dump(vj3, open(fake_vj3, 'w'))
        expect_caught('M16 version.json webSeq string type confusion', version_guard.check(HTML, fake_vj3, page_file='index.html')[0])

    # M17: non-releases page loads releases bundle (bundle isolation)
    real_rel_bundle = next(x for x in os.listdir(os.path.join(DIST, 'assets')) if x.startswith('releases.') and x.endswith('.js'))
    fake_rel_ref = HTML.replace('</body>', f'<script src="assets/{real_rel_bundle}"></script></body>', 1)
    m17_f = arch_guard.check(fake_rel_ref, ROOT, site_root=DIST)[0]
    assert any('releases lookup bundle' in x for x in m17_f), f'M17 did not hit releases decoupling rule: {m17_f}'
    expect_caught('M17 non-releases page loads releases bundle (decoupling)', m17_f)

    # M18a / M18b: download page installer SHA-256 integrity & pre-release honesty
    DL_HTML = ALL_PAGES['download.html']
    DL_CUR_SHA = (VM.get('installerSha256') or '').lower()
    with tempfile.TemporaryDirectory() as td:
        vj_p = os.path.join(td, 'version.json')
        json.dump(VM, open(vj_p, 'w'))
        m_fake_sha = re.sub(r'(<code\b[^>]*\bid="shaHashText"[^>]*>)([^<]*)(</code>)',
                            lambda m: m.group(1) + ('b' * 64) + m.group(3), DL_HTML, count=1)
        expect_caught('M18a download page shows fake/unbacked 64-hex installer SHA-256', version_guard.check(m_fake_sha, vj_p, page_file='download.html')[0])

        m_dom_sha = re.sub(r'(\bdata-installer-sha=")[^"]*(")', lambda m: m.group(1) + ('c' * 64) + m.group(2), DL_HTML, count=1)
        expect_caught('M18b download section data-installer-sha diverges from version.json', version_guard.check(m_dom_sha, vj_p, page_file='download.html')[0])

        # M18c: corrupt version.json claiming installerSha256 when installerReleasePublished=false (or flip published flag without hash)
        vj_bad = json.loads(json.dumps(VM))
        vj_bad['installerSha256'] = 'd' * 64
        json.dump(vj_bad, open(vj_p, 'w'))
        expect_caught('M18c version.json carries installerSha256 while releasePublished=false', version_guard.check(DL_HTML, vj_p, page_file='download.html')[0])

    # Pure Python version engine & installer_meta honesty invariants (same-process, no subprocess spawn)
    sys.path.insert(0, os.path.join(ROOT, 'tool', 'lib'))
    import copy as _copy
    from web_version import load_catalog, prepare_catalog_for_bump, validate_installer_meta, validate_catalog
    from datetime import datetime
    cat = load_catalog(os.path.join(ROOT, 'src', 'data', 'web_releases.json'))
    meta = json.load(open(os.path.join(ROOT, 'src', 'data', 'installer_meta.json'), encoding='utf-8'))
    def raises(fn):
        try:
            fn()
        except ValueError:
            return True
        return False
    eng_checks = []
    eng_checks.append(('current real installer_meta.json validates against catalog baseline', True if (validate_installer_meta(meta, cat['installerBaseline'])) else False))
    pre_meta = dict(meta, releasePublished=False, installerSha256=None, installerSizeBytes=None, sbomSha256=None, sbomSizeBytes=None, previousPublishedTag=meta.get('previousPublishedTag') if meta.get('previousPublishedTag') != cat['installerBaseline'] else 'v0.0.0.1-prevcheck', previousPublishedInstallerSha256=meta.get('previousPublishedInstallerSha256') or 'a' * 64, previousPublishedInstallerSizeBytes=meta.get('previousPublishedInstallerSizeBytes') or 1000000)
    eng_checks.append(('valid pre-release installer_meta passes', True if (validate_installer_meta(pre_meta, cat['installerBaseline'])) else False))
    eng_checks.append(('rejects stale SHA-256 on unpublished releasePublished=false', raises(lambda: validate_installer_meta(dict(pre_meta, installerSha256='a6ee08691969597a74b42f3d70d0303c20571fb99b528bc69b34f7470675e464')))))
    eng_checks.append(('rejects previousPublishedTag equal to unpublished installerTag', raises(lambda: validate_installer_meta(dict(pre_meta, previousPublishedTag=pre_meta['installerTag'])))))
    eng_checks.append(('rejects missing previousPublishedInstallerSizeBytes', raises(lambda: validate_installer_meta(dict(pre_meta, previousPublishedInstallerSizeBytes=None)))))
    eng_checks.append(('rejects published meta with null sha/size', raises(lambda: validate_installer_meta({'schema': 'ollamax-installer-meta/v1', 'installerTag': meta['installerTag'], 'releasePublished': True, 'installerSha256': None, 'installerSizeBytes': None}))))
    eng_checks.append(('rejects installerTag mismatch with catalog baseline', raises(lambda: validate_installer_meta(meta, 'v0.0.0.1-otherbase99'))))
    eng_checks.append(('valid published installer_meta with verified sha/size passes', validate_installer_meta({'schema': 'ollamax-installer-meta/v1', 'installerTag': cat['installerBaseline'], 'releasePublished': True, 'installerSha256': 'c' * 64, 'installerSizeBytes': 12345678}, cat['installerBaseline']) or True))
    eng_checks.append(('rejects published installer_meta with non-64-hex sha', raises(lambda: validate_installer_meta({'schema': 'ollamax-installer-meta/v1', 'installerTag': cat['installerBaseline'], 'releasePublished': True, 'installerSha256': 'abcd', 'installerSizeBytes': 12345678}))))

    cat_before = _copy.deepcopy(cat)
    nxt = prepare_catalog_for_bump(cat, [{'type': 'fix', 'zh': '修复测试', 'en': 'fix test'}], last_built_vj={'webVersion': cat['releases'][0]['version'], 'buildId': 'e' * 16, 'pages': {'index.html': 'a' * 16}}, installer_tag='v0.0.0.1-beta99')
    eng_checks.append(('prepare_catalog_for_bump input immutability', cat == cat_before))
    eng_checks.append(('baseline switch resets webSeq=1 and sets installerBaseline', nxt['installerBaseline'] == 'v0.0.0.1-beta99' and nxt['currentWebSeq'] == 1 and nxt['releases'][0]['webSeq'] == 1 and nxt['releases'][0]['version'] == 'v0.0.0.1-beta99-web.1' and nxt['releases'][0]['isLiveBuild'] is True))
    eng_checks.append(('baseline switch seals previous live build preserving webSeq=1 (cross-baseline duplicate webSeq allowed)', validate_catalog(nxt) and len({r['id'] for r in nxt['releases']}) == len(nxt['releases'])))
    prev_sealed = [r for r in nxt['releases'] if r['version'] == cat['releases'][0]['version']][0]
    eng_checks.append(('baseline switch seals prior live buildId/pages and isLiveBuild=false', prev_sealed['isLiveBuild'] is False and prev_sealed['buildId'] == 'e' * 16 and prev_sealed['pages'] == {'index.html': 'a' * 16}))
    eng_checks.append(('rejects malformed installer_tag and leaves catalog intact', raises(lambda: prepare_catalog_for_bump(cat, [{'type': 'fix', 'zh': 'x'}], installer_tag='beta3')) and cat == cat_before))
    same_base = prepare_catalog_for_bump(cat, [{'type': 'feat', 'zh': '同基线', 'en': 'same base'}])
    eng_checks.append(('same-baseline bump still increments webSeq without reset', same_base['installerBaseline'] == cat['installerBaseline'] and same_base['currentWebSeq'] == cat['currentWebSeq'] + 1))

    for label, ok in eng_checks:
        results.append({'mutation': 'PY_ENGINE ' + label, 'caught': bool(ok), 'sample_failure': None if ok else label})
        print(f"  {'PASS' if ok else 'FAIL'} PY_ENGINE {label}")

    caught_n = sum(1 for r in results if r['caught'])
    os.makedirs(os.path.join(ROOT, 'tool/reports'), exist_ok=True)
    out = {'suite': 'guard_mutation_self_test', 'passed': caught_n, 'total': len(results), 'ok': caught_n == len(results), 'results': results}
    json.dump(out, open(os.path.join(ROOT, 'tool/reports/guard_mutation_self_test.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
    print(f"GUARD MUTATION SELF-TEST: {caught_n}/{len(results)} passed")
    return 0 if out['ok'] else 1


if __name__ == '__main__':
    sys.exit(main())
