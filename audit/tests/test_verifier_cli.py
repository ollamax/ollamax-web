"""Subprocess exit-code & hash-comparison tests for scripts/verify_release_assets.py."""
import hashlib
import os
import subprocess
import sys
import tempfile
import unittest

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRIPT = os.path.join(REPO, 'scripts', 'verify_release_assets.py')


class TestVerifierCLI(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix='verifier_cli_')
        self.fpath = os.path.join(self.tmp, 'OllamaxSetup.exe')
        self.data = b'Ollamax verifier test fixture payload bytes'
        open(self.fpath, 'wb').write(self.data)
        self.sha = hashlib.sha256(self.data).hexdigest()

    def run_cli(self, extra):
        return subprocess.run([sys.executable, SCRIPT, '--file', self.fpath] + extra,
                              capture_output=True, text=True, cwd='/')

    def test_01_expected_sha_match_exit_0(self):
        p = self.run_cli(['--expected-sha', self.sha, '--no-meta'])
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertIn('PASS', p.stdout)

    def test_02_expected_sha_mismatch_exit_1(self):
        bad = '0' * 64 if self.sha != '0' * 64 else '1' * 64
        p = self.run_cli(['--expected-sha', bad, '--no-meta'])
        self.assertEqual(p.returncode, 1)
        self.assertIn('FAIL', p.stderr)

    def test_03_local_sha256sums_binary_marker_supported(self):
        sfile = os.path.join(self.tmp, 'SHA256SUMS.txt')
        open(sfile, 'w').write(f'{self.sha}  OllamaxSetup.exe\n{"b"*64} *other.txt\n')
        p = self.run_cli(['--sums-file', sfile, '--no-meta'])
        self.assertEqual(p.returncode, 0, p.stderr)

    def test_04_invalid_expected_sha_format_exit_2(self):
        p = self.run_cli(['--expected-sha', '123'])
        self.assertEqual(p.returncode, 2)

    def test_05_missing_file_exit_2(self):
        p = subprocess.run([sys.executable, SCRIPT, '--file', os.path.join(self.tmp, 'nope.exe')],
                           capture_output=True, text=True, cwd='/')
        self.assertEqual(p.returncode, 2)


if __name__ == '__main__':
    unittest.main()
