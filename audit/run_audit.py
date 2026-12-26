#!/usr/bin/env python3
"""Unified self-contained audit runner: unit/mutation/CLI tests + 6 static guards on clean fixture."""
import argparse
import json
import os
import shutil
import sys
import tempfile
import time
import unittest

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.join(ROOT, 'tool', 'guards'))


def main():
    ap = argparse.ArgumentParser(description='Run Ollamax open-source audit suite')
    ap.add_argument('--site', default=None, help='Optional path to an unpacked Ollamax site directory to run all 6 guards against')
    args = ap.parse_args()

    t0 = time.perf_counter()
    loader = unittest.TestLoader()
    suite = loader.discover(os.path.join(ROOT, 'tests'), pattern='test_*.py', top_level_dir=ROOT)
    runner = unittest.TextTestRunner(verbosity=2, stream=sys.stderr)
    res = runner.run(suite)

    import run_guards
    from tests.fixture_site import build_fixture_site
    tmp_site = tempfile.mkdtemp(prefix='audit_selftest_site_')
    try:
        build_fixture_site(tmp_site)
        fixture_guards = run_guards.run_all_guards(tmp_site)
    finally:
        shutil.rmtree(tmp_site, ignore_errors=True)

    summary = {
        'unit_tests_run': res.testsRun,
        'unit_tests_ok': res.wasSuccessful() and fixture_guards['failed'] == 0,
        'unit_failures': len(res.failures) + len(res.errors),
        'fixture_guards_passed': fixture_guards['passed'],
        'fixture_guards_total': fixture_guards['guard_count'],
        'fixture_guards_wall_ms': fixture_guards['wall_ms'],
        'external_site_guards': None,
        'wall_s': round(time.perf_counter() - t0, 3),
    }
    all_ok = summary['unit_tests_ok'] and fixture_guards['failed'] == 0
    if args.site:
        site_guards = run_guards.run_all_guards(os.path.abspath(args.site))
        summary['external_site_guards'] = {
            'site': os.path.abspath(args.site), 'passed': site_guards['passed'],
            'total': site_guards['guard_count'], 'wall_ms': site_guards['wall_ms'],
            'failures_sample': [r['failures'][:3] for r in site_guards['results'] if not r['ok']],
        }
        all_ok = all_ok and site_guards['failed'] == 0
    summary['ok'] = all_ok
    print('\nAUDIT_SUMMARY ' + json.dumps(summary, ensure_ascii=False))
    return 0 if all_ok else 1


if __name__ == '__main__':
    sys.exit(main())
