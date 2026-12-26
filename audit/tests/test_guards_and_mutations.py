"""Guard efficacy + mutation tests: each guard must pass clean fixture AND catch injected bugs."""
import json
import os
import shutil
import sys
import tempfile
import unittest

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, 'tool', 'guards'))
sys.path.insert(0, os.path.join(REPO, 'tool', 'lib'))

import run_guards
import arch_guard
from tests.fixture_site import build_fixture_site, render_page, landmarks_for, PAGES


class TestGuardsAndMutations(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix='audit_fixture_')
        self.site = os.path.join(self.tmp, 'site')
        build_fixture_site(self.site)

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def read(self, name):
        return open(os.path.join(self.site, name), encoding='utf-8').read()

    def write(self, name, text):
        open(os.path.join(self.site, name), 'w', encoding='utf-8').write(text)

    def guard_ok(self, gname):
        s = run_guards.run_all_guards(self.site)
        row = next(r for r in s['results'] if r['name'] == gname)
        return row['ok'], row['failures'], s

    def assert_caught(self, gname, hint=None):
        ok, fails, _ = self.guard_ok(gname)
        self.assertFalse(ok, f'expected {gname} to catch injected bug, but it passed!')
        if hint:
            self.assertTrue(any(hint.lower() in f.lower() for f in fails), f'expected hint {hint!r} in {fails[:3]}')

    def test_01_clean_fixture_passes_all_6_guards_and_g5_reads_html_bodies(self):
        s = run_guards.run_all_guards(self.site)
        self.assertEqual(s['guard_count'], 6)
        self.assertEqual(s['failed'], 0, s['results'])
        g5 = next(r for r in s['results'] if r['name'] == 'G5_bundle_and_js_syntax')
        # Regression guard for G5 dict-keys bug: scanning real HTML bodies yields many scripts;
        # scanning dict keys (filenames) yielded ~0 scripts.
        self.assertGreaterEqual(g5['metrics']['unique_scripts_checked'], 10, g5['metrics'])

    def test_02_duplicate_id_caught_by_g1(self):
        h = self.read('index.html').replace('id="faq"', 'id="heroTitle"')
        self.write('index.html', h)
        self.assert_caught('G1_html_integrity', 'duplicate')

    def test_03_broken_cross_page_anchor_caught_by_g1(self):
        self.write('index.html', self.read('index.html').replace('</body>', '<a href="brand.html#missingAnchor99">bad</a></body>'))
        self.assert_caught('G1_html_integrity', 'broken cross-page anchor')

    def test_04_nested_a_caught_by_g1(self):
        self.write('index.html', self.read('index.html').replace('</body>', '<a href="index.html"><a href="index.html">nested</a></a></body>'))
        self.assert_caught('G1_html_integrity', 'nested')

    def test_05_external_script_src_caught_by_g1_and_g3(self):
        self.write('index.html', self.read('index.html').replace('</body>', '<script src="https://cdn.example.com/x.js"></script></body>'))
        self.assert_caught('G1_html_integrity', 'external script')
        self.assert_caught('G3_arch_decoupling_privacy_xss', 'external')

    def test_06_brand_missing_six_handdrawn_cards_caught_by_g1(self):
        import re
        h = re.sub(r'<article class="m-card">.*?</article>', '', self.read('brand.html'))
        self.write('brand.html', h)
        self.assert_caught('G1_html_integrity', '6 hand-drawn cards')

    def test_07_shared_nav_tampering_caught_by_g1(self):
        self.write('blueprint.html', self.read('blueprint.html').replace('data-zh="蓝图"', 'data-zh="改过的导航"'))
        self.assert_caught('G1_html_integrity', 'top navigation links differ')

    def test_08_undefined_css_var_caught_by_g2(self):
        with open(os.path.join(self.site, 'assets', 'site.aaaaaaaaaaaaaaaa.css'), 'a', encoding='utf-8') as f:
            f.write('\n.bad{color:var(--token-that-does-not-exist);}\n')
        self.assert_caught('G2_css_custom_props', 'undefined CSS custom properties')

    def test_09_target_blank_without_noopener_caught_by_g3(self):
        self.write('index.html', self.read('index.html').replace('</body>', '<a href="https://example.com" target="_blank">link</a></body>'))
        self.assert_caught('G3_arch_decoupling_privacy_xss', 'noopener')

    def test_10_bundle_decoupling_leak_caught_by_g3(self):
        # index.html must never load the heavy playground bundle
        self.write('index.html', self.read('index.html').replace('</body>', '<script src="assets/playground.1111111111111111.js"></script></body>'))
        self.assert_caught('G3_arch_decoupling_privacy_xss', 'decoupled')

    def test_11_web_version_attr_tamper_caught_by_g4(self):
        self.write('index.html', self.read('index.html').replace('data-web-seq="1"', 'data-web-seq="9"'))
        self.assert_caught('G4_fingerprint_alignment', 'data-web-seq')

    def test_12_unpublished_sha_leak_caught_by_g4(self):
        fake_sha = 'a' * 64
        self.write('download.html', self.read('download.html').replace('<code id="shaHashText">pending</code>', f'<code id="shaHashText">{fake_sha}</code>'))
        self.assert_caught('G4_fingerprint_alignment', 'pre-release')

    def test_13_g5_catches_inline_script_syntax_error(self):
        self.write('index.html', self.read('index.html').replace('</body>', '<script>const broken = ;</script></body>'))
        self.assert_caught('G5_bundle_and_js_syntax', 'syntax error')

    def test_14_g5_catches_external_js_syntax_error(self):
        p = os.path.join(self.site, 'assets', 'site.aaaaaaaaaaaaaaaa.js')
        open(p, 'w', encoding='utf-8').write('function { broken syntax (\n')
        self.assert_caught('G5_bundle_and_js_syntax', 'syntax error')

    def test_15_g5_catches_invalid_json_block(self):
        self.write('index.html', self.read('index.html').replace('</body>', '<script type="application/json">{not valid json</script></body>'))
        self.assert_caught('G5_bundle_and_js_syntax', 'invalid JSON')

    def test_16_boot_script_after_stylesheet_caught_by_g6(self):
        h = self.read('index.html')
        import tests.fixture_site as fx
        h2 = h.replace(fx.BOOT_JS, '').replace('<link rel="stylesheet" href="assets/site.aaaaaaaaaaaaaaaa.css">',
                                               '<link rel="stylesheet" href="assets/site.aaaaaaaaaaaaaaaa.css">' + fx.BOOT_JS)
        self.write('index.html', h2)
        self.assert_caught('G6_G7_head_boot_offline_privacy', 'AFTER')

    def test_17_third_party_tracker_caught_by_g6(self):
        self.write('index.html', self.read('index.html').replace('</head>', '<!-- hm.baidu.com --></head>'))
        self.assert_caught('G6_G7_head_boot_offline_privacy', 'analytics')

    def test_18_source_invariants_graceful_when_src_not_present(self):
        # Pure deployed-site checkout (no src/playground/controller.js) must not crash.
        self.assertEqual(arch_guard._source_invariants(os.path.join(self.site, 'nonexistent_root')), [])


if __name__ == '__main__':
    unittest.main()
