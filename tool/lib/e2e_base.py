"""Shared helpers for Ollamax Playwright E2E lanes (isolated contexts, pageerror tracking, structured JSON reports)."""
import json
import os
import sys
import time
import shutil

ROOT = os.environ.get('OLLAMAX_ROOT') or os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
def _resolve_chromium():
    """Resolve a Chromium/Chrome executable across Linux / macOS / Windows.

    Override with OLLAMAX_CHROMIUM=/path/to/chrome. Returns None so Playwright falls back
    to its bundled browser when no system Chrome is found.
    """
    env = os.environ.get('OLLAMAX_CHROMIUM')
    if env:
        return env
    candidates = [
        '/usr/local/bin/chromium', '/usr/bin/chromium', '/usr/bin/chromium-browser',
        '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/Applications/Chromium.app/Contents/MacOS/Chromium',
        r'C:\Program Files\Google\Chrome\Application\chrome.exe',
        r'C:\Program Files (x86)\Google\Chrome\Application\chrome.exe',
        r'C:\Program Files\Microsoft\Edge\Application\msedge.exe',
        r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe',
    ]
    for cand in candidates:
        if os.path.exists(cand):
            return cand
    for name in ('chromium', 'chromium-browser', 'google-chrome', 'chrome', 'msedge'):
        found = shutil.which(name)
        if found:
            return found
    return None


CHROMIUM = _resolve_chromium()


class LaneResult:
    def __init__(self, name):
        self.name = name
        self.checks = []
        self.page_errors = []
        self.meta = {}
        self.t0 = time.perf_counter()
        prev_hook = sys.excepthook
        def _save_and_reraise(exc_type, exc, tb):
            try:
                self.check('lane_unhandled_exception', False, f'{exc_type.__name__}: {exc}')
                self.save()
            except Exception:
                pass
            prev_hook(exc_type, exc, tb)
        sys.excepthook = _save_and_reraise

    def check(self, name, cond, detail=''):
        ok = bool(cond)
        self.checks.append({'name': name, 'ok': ok, 'detail': '' if ok else str(detail)[:500]})
        if not ok:
            print(f'  [FAIL] {self.name}: {name} :: {str(detail)[:240]}', flush=True)
        return ok

    def attach(self, pg):
        pg.on('pageerror', lambda e: self.page_errors.append(str(e)))
        return pg

    def state(self, pg):
        return pg.evaluate('() => window.OllamaxPlayground.getState()')

    def wait_state(self, pg, predicate_js, timeout_ms=10000, arg=None):
        """predicate_js receives getState() result plus optional arg -> truthy."""
        return pg.wait_for_function(
            '([predSrc, arg]) => { const st = window.OllamaxPlayground.getState(); return Boolean(eval(predSrc)(st, arg)); }',
            arg=[predicate_js, arg],
            timeout=timeout_ms,
        )

    def run(self, fn):
        try:
            fn()
        except Exception as e:
            import traceback as _tb
            tb = _tb.format_exc()
            self.check('lane_completed_without_unhandled_exception', False, tb[-900:])
            print(tb[-1500:], flush=True)

    def finish(self, extra=None):
        wall_ms = round((time.perf_counter() - self.t0) * 1000, 1)
        passed = sum(1 for c in self.checks if c['ok'])
        failed = [c for c in self.checks if not c['ok']]
        if self.page_errors:
            for pe in self.page_errors:
                failed.append({'name': 'uncaught_pageerror', 'ok': False, 'detail': pe[:400]})
        report = {
            'name': self.name,
            'passed': passed,
            'total_checks': len(self.checks),
            'failed': len(failed),
            'wall_ms': wall_ms,
            'page_errors': self.page_errors[:20],
            'meta': dict(self.meta, **(extra or {})),
            'failures': failed[:40],
            'checks': self.checks,
        }
        os.makedirs(os.path.join(ROOT, 'tool', 'reports'), exist_ok=True)
        out = os.path.join(ROOT, 'tool', 'reports', f'{self.name}.json')
        with open(out, 'w', encoding='utf-8') as f:
            json.dump(report, f, ensure_ascii=False, indent=2)
        print(f'LANE {self.name}: {passed}/{len(self.checks)} checks passed, failed={len(failed)}, wall_ms={wall_ms}', flush=True)
        return 0 if len(failed) == 0 else 1
