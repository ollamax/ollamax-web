"""Release metadata & dual-track -web.X lineage engine tests (in-process + real CLI entrypoints)."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timezone

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, REPO)

from tool.lib.web_version import (  # noqa: E402
    format_web_version, load_catalog, prepare_catalog_for_bump, save_catalog,
    validate_catalog, validate_installer_meta,
)
from tool import release_meta, bump_web  # noqa: E402


class TestReleaseEngine(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix='rel_engine_')
        self.root = os.path.join(self.tmp, 'proj')
        os.makedirs(os.path.join(self.root, 'src', 'data'))
        for fn in ('web_releases.json', 'installer_meta.json'):
            shutil.copy2(os.path.join(REPO, 'src', 'data', fn), os.path.join(self.root, 'src', 'data', fn))
        shutil.copy2(os.path.join(REPO, 'version.json'), os.path.join(self.root, 'version.json'))
        self.cat_path = os.path.join(self.root, 'src', 'data', 'web_releases.json')
        self.meta_path = os.path.join(self.root, 'src', 'data', 'installer_meta.json')

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_01_shipped_catalog_and_meta_validate(self):
        cat = load_catalog(os.path.join(REPO, 'src', 'data', 'web_releases.json'))
        self.assertTrue(validate_catalog(cat))
        self.assertEqual(cat['installerBaseline'], 'v0.0.0.1-beta2')
        live = [r for r in cat['releases'] if r.get('isLiveBuild')][0]
        self.assertEqual(live['version'], 'v0.0.0.1-beta2-web.1')
        sealed = next(r for r in cat['releases'] if r.get('id') == 'web-1')
        self.assertEqual(sealed['baseline'], 'v0.0.0.1-beta1')
        self.assertNotEqual(sealed.get('lineageOrder'), live.get('lineageOrder'))
        meta = json.load(open(os.path.join(REPO, 'src', 'data', 'installer_meta.json'), encoding='utf-8'))
        self.assertTrue(validate_installer_meta(meta, 'v0.0.0.1-beta2'))

    def test_02_pre_release_meta_refuses_reusing_old_hash(self):
        meta = json.load(open(self.meta_path, encoding='utf-8'))
        meta.update({'releasePublished': False, 'installerSha256': 'a' * 64, 'installerSizeBytes': 123})
        with self.assertRaises(ValueError):
            validate_installer_meta(meta)

    def test_03_pre_release_meta_requires_distinct_verifiable_fallback(self):
        meta = json.load(open(self.meta_path, encoding='utf-8'))
        meta.update({'releasePublished': False, 'installerSha256': None, 'installerSizeBytes': None,
                     'sbomSha256': None, 'sbomSizeBytes': None, 'previousPublishedTag': meta['installerTag']})
        with self.assertRaises(ValueError):
            validate_installer_meta(meta)

    def test_04_published_meta_requires_valid_sha_and_positive_size(self):
        meta = json.load(open(self.meta_path, encoding='utf-8'))
        meta.update({'releasePublished': True, 'installerSha256': 'not-hex', 'installerSizeBytes': 0})
        with self.assertRaises(ValueError):
            validate_installer_meta(meta)

    def test_05_format_web_version_rejects_bool_and_zero(self):
        for bad in (True, False, 0, -1):
            with self.assertRaises(ValueError):
                format_web_version('v0.0.0.1-beta2', bad)

    def test_06_bump_web_cli_baseline_switch_resets_seq_and_seals_prev(self):
        rc = bump_web.main(['--root', self.root, '--installer-tag', 'v0.0.0.1-beta3',
                            '--zh', '切换到 beta3 基线', '--en', 'Switch to beta3 baseline'])
        self.assertEqual(rc, 0)
        cat = load_catalog(self.cat_path)
        self.assertTrue(validate_catalog(cat))
        self.assertEqual(cat['installerBaseline'], 'v0.0.0.1-beta3')
        self.assertEqual(cat['currentWebSeq'], 1)
        live = [r for r in cat['releases'] if r['isLiveBuild']][0]
        self.assertEqual(live['version'], 'v0.0.0.1-beta3-web.1')
        # Cross-baseline web.1 collision must NOT reuse id 'web-1' (already owned by beta1-web.1)
        self.assertNotEqual(live['id'], 'web-1')
        # Previous live beta2-web.1 sealed with real page fingerprints from version.json
        prev_live = next(r for r in cat['releases'] if r['version'] == 'v0.0.0.1-beta2-web.1')
        self.assertFalse(prev_live['isLiveBuild'])
        self.assertIsInstance(prev_live.get('pages'), dict)
        self.assertTrue(prev_live['pages'].get('index.html'))
        self.assertEqual(prev_live['buildId'], json.load(open(os.path.join(self.root, 'version.json')))['buildId'])
        # New baseline metadata: honest pre-release with beta2 fallback sha preserved
        meta = json.load(open(self.meta_path, encoding='utf-8'))
        self.assertFalse(meta['releasePublished'])
        self.assertIsNone(meta['installerSha256'])
        self.assertEqual(meta['previousPublishedTag'], 'v0.0.0.1-beta2')
        self.assertEqual(meta['previousPublishedInstallerSha256'], '72f2f9bfc57f86c1cc17e6b864debea6dc510611f70d83aec581f961b746b5d2')
        self.assertTrue(validate_installer_meta(meta, 'v0.0.0.1-beta3'))

    def test_07_release_meta_mark_published_rollback_and_bogus_atomicity(self):
        # Switch to beta3 first so installer_meta is pre-release
        self.assertEqual(release_meta.main(['--root', self.root, '--mark-unpublished', '--previous-published-tag', 'v0.0.0.1-beta1']), 0)
        # Since current meta was beta2 published, --mark-unpublished moves it to pre-release with prevTag beta1
        m1 = json.load(open(self.meta_path, encoding='utf-8'))
        self.assertFalse(m1['releasePublished'])
        good_sha = 'ab' * 32
        rc = release_meta.main(['--root', self.root, '--mark-published', '--installer-sha256', good_sha,
                                '--installer-size', '27123456', '--sbom-sha256', 'cd' * 32, '--sbom-size', '600700',
                                '--source', 'unit test verified SHA256SUMS'])
        self.assertEqual(rc, 0)
        m2 = json.load(open(self.meta_path, encoding='utf-8'))
        self.assertTrue(m2['releasePublished'] and m2['installerSha256'] == good_sha)
        # Bogus mark-published must exit non-zero AND leave bytes untouched
        before = open(self.meta_path, 'rb').read()
        bad_rc = release_meta.main(['--root', self.root, '--mark-published', '--installer-sha256', 'bad', '--installer-size', '0'])
        after = open(self.meta_path, 'rb').read()
        self.assertNotEqual(bad_rc, 0)
        self.assertEqual(before, after)
        # Rollback to unpublished clears concrete hash while retaining fallback
        self.assertEqual(release_meta.main(['--root', self.root, '--mark-unpublished']), 0)
        m3 = json.load(open(self.meta_path, encoding='utf-8'))
        self.assertFalse(m3['releasePublished'])
        self.assertIsNone(m3['installerSha256'])

    def test_08_subprocess_cli_dry_run_and_isolation(self):
        before = open(self.cat_path, 'rb').read()
        p = subprocess.run([sys.executable, os.path.join(REPO, 'tool', 'bump_web.py'), '--root', self.root,
                            '--item', 'fix:修复某问题|Fix an issue', '--dry-run'], capture_output=True, text=True, cwd='/')
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertEqual(before, open(self.cat_path, 'rb').read())
        out = json.loads(p.stdout.strip().splitlines()[-1])
        self.assertFalse(out['baselineReset'])
        self.assertEqual(out['webSeq'], 2)


if __name__ == '__main__':
    unittest.main()
