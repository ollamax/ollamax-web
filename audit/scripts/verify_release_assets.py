#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Ollamax installer SHA-256 offline/online verifier (pure stdlib, files never uploaded).

Three-way cross-verification supported: local file SHA-256 vs SHA256SUMS.txt
(local file or GitHub Release CDN URL, no api.github.com rate limit) vs
repo src/data/installer_meta.json. Never substitutes another release's hash.

Usage:
  python3 scripts/verify_release_assets.py --file ./OllamaxSetup.exe --tag v0.0.0.1-beta2
  python3 scripts/verify_release_assets.py --file ./OllamaxSetup.exe --sums-file ./SHA256SUMS.txt
  python3 scripts/verify_release_assets.py --file ./OllamaxSetup.exe --expected-sha <64hex>

Exit codes: 0 = all given references match; 1 = mismatch or fetch/parse failure; 2 = bad usage/missing file.
"""
import argparse
import hashlib
import json
import pathlib
import sys
import urllib.request

DEFAULT_REPO = 'ollamax/ollamax'
ASSET_NAME = 'OllamaxSetup.exe'
CHUNK = 4 * 1024 * 1024


def sha256_file(path):
    h = hashlib.sha256()
    with open(str(path), 'rb') as f:
        while True:
            b = f.read(CHUNK)
            if not b:
                break
            h.update(b)
    return h.hexdigest()


def parse_sha256sums(text):
    out = {}
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith('#'):
            continue
        parts = line.split()
        if len(parts) >= 2 and len(parts[0]) == 64 and all(c in '0123456789abcdefABCDEF' for c in parts[0]):
            fname = parts[-1].lstrip('*').strip()
            out[fname] = parts[0].lower()
    return out


def main():
    root = pathlib.Path(__file__).resolve().parents[1]
    ap = argparse.ArgumentParser(description='Offline/online SHA-256 verifier for Ollamax installer')
    ap.add_argument('--file', required=True, help='Path to downloaded OllamaxSetup.exe')
    ap.add_argument('--expected-sha', help='Expected SHA-256 hex (64 hex chars)')
    ap.add_argument('--tag', help='Release tag, e.g. v0.0.0.1-beta2 (fetches SHA256SUMS.txt via direct asset URL)')
    ap.add_argument('--repo', default=DEFAULT_REPO, help='GitHub owner/repo (default %(default)s)')
    ap.add_argument('--sums-file', help='Path to local SHA256SUMS.txt')
    ap.add_argument('--meta-file', default=str(root / 'src' / 'data' / 'installer_meta.json'), help='installer_meta.json path')
    ap.add_argument('--no-meta', action='store_true', help='Skip installer_meta.json cross-check')
    args = ap.parse_args()

    fpath = pathlib.Path(args.file)
    if not fpath.is_file():
        print('[FAIL] File not found: %s' % fpath, file=sys.stderr)
        return 2

    sources = {}
    if args.expected_sha:
        s = args.expected_sha.strip().lower()
        if len(s) != 64 or any(c not in '0123456789abcdef' for c in s):
            print('[FAIL] --expected-sha must be 64 hex chars', file=sys.stderr)
            return 2
        sources['--expected-sha'] = s

    if args.sums_file:
        sfile = pathlib.Path(args.sums_file)
        sums = parse_sha256sums(sfile.read_text(encoding='utf-8', errors='replace'))
        if ASSET_NAME not in sums:
            print('[FAIL] %s not listed in %s' % (ASSET_NAME, sfile), file=sys.stderr)
            return 2
        sources['local SHA256SUMS.txt'] = sums[ASSET_NAME]

    if args.tag:
        url = 'https://github.com/%s/releases/download/%s/SHA256SUMS.txt' % (args.repo, args.tag)
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'ollamax-installer-verifier/1.0'})
            with urllib.request.urlopen(req, timeout=30) as resp:
                txt = resp.read().decode('utf-8', errors='replace')
            sums = parse_sha256sums(txt)
            if ASSET_NAME not in sums:
                print('[FAIL] %s missing in remote SHA256SUMS.txt from %s' % (ASSET_NAME, url), file=sys.stderr)
                return 2
            sources['remote %s SHA256SUMS.txt' % args.tag] = sums[ASSET_NAME]
        except Exception as e:
            print('[FAIL] Could not fetch remote SHA256SUMS.txt (%s): %s' % (url, e), file=sys.stderr)
            return 2

    if not args.no_meta:
        mfile = pathlib.Path(args.meta_file)
        if mfile.is_file():
            meta = json.loads(mfile.read_text(encoding='utf-8'))
            if meta.get('releasePublished') and meta.get('installerTag') and (meta.get('installerSha256') or '').strip():
                sources['installer_meta.json (%s)' % meta['installerTag']] = meta['installerSha256'].lower()

    print('Computing local SHA-256 of %s (%d bytes) ...' % (fpath, fpath.stat().st_size))
    local_sha = sha256_file(fpath)
    print('LOCAL SHA-256: %s' % local_sha)

    if not sources:
        print('Unverified (no reference source given; pass --expected-sha, --sums-file, or --tag).')
        return 0

    all_ok = True
    for label, ref in sources.items():
        ok = (local_sha == ref.lower())
        print('  [%s] vs %s: %s' % ('MATCH' if ok else 'MISMATCH', label, ref))
        all_ok = all_ok and ok

    if all_ok:
        print('RESULT: PASS - all available reference hashes match byte-for-byte.')
        return 0
    print('RESULT: FAIL - file hash does not match! Do NOT run this installer; re-download from the official release.', file=sys.stderr)
    return 1


if __name__ == '__main__':
    sys.exit(main())
