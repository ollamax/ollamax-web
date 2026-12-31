#!/usr/bin/env python3
"""Update src/data/installer_meta.json for the CURRENT web catalog installerBaseline.

Use this ONLY after GitHub Release assets are really published and verified against SHA256SUMS.txt.
Examples:
  python3 tool/release_meta.py --mark-published \
      --installer-sha256 <64hex> --installer-size <bytes> \
      [--sbom-sha256 <64hex> --sbom-size <bytes>] --source "SHA256SUMS.txt verified"
  python3 tool/release_meta.py --mark-unpublished   # back to honest pre-release mode (clears concrete hashes)
"""
import argparse
import json
import os
import sys

ROOT_DEFAULT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
sys.path.insert(0, ROOT_DEFAULT)

from tool.lib.web_version import load_catalog, validate_installer_meta  # noqa: E402


def main(argv=None):
    p = argparse.ArgumentParser(description='Update installer release metadata safely.')
    p.add_argument('--root', default=ROOT_DEFAULT)
    p.add_argument('--mark-published', action='store_true')
    p.add_argument('--mark-unpublished', action='store_true')
    p.add_argument('--installer-sha256', default=None)
    p.add_argument('--installer-size', type=int, default=None)
    p.add_argument('--sbom-sha256', default=None)
    p.add_argument('--sbom-size', type=int, default=None)
    p.add_argument('--previous-published-tag', default=None, help='optional explicit tag for previous fallback when needed')
    p.add_argument('--previous-published-sha256', default=None, help='optional explicit sha for previous fallback when needed')
    p.add_argument('--source', default=None, help='human-readable verification source note (e.g. SHA256SUMS.txt URL + date)')
    p.add_argument('--dry-run', action='store_true')
    args = p.parse_args(argv)

    root = os.path.abspath(args.root)
    cat = load_catalog(os.path.join(root, 'src', 'data', 'web_releases.json'))
    meta_path = os.path.join(root, 'src', 'data', 'installer_meta.json')
    meta = json.load(open(meta_path, encoding='utf-8'))
    validate_installer_meta(meta, cat['installerBaseline'])

    nxt = dict(meta)
    if args.mark_published == args.mark_unpublished:
        print('ERROR: specify exactly one of --mark-published or --mark-unpublished', file=sys.stderr)
        return 2

    if args.mark_published:
        nxt['releasePublished'] = True
        nxt['installerSha256'] = (args.installer_sha256 or '').lower() or None
        nxt['installerSizeBytes'] = args.installer_size
        nxt['sbomSha256'] = (args.sbom_sha256 or '').lower() or None
        nxt['sbomSizeBytes'] = args.sbom_size
        if args.source:
            nxt['verifiedSource'] = args.source
    else:
        prev_tag = args.previous_published_tag
        # Fallback to previousPublished* already in meta if present and distinct, else old current values
        fb_tag = prev_tag if prev_tag and prev_tag != nxt['installerTag'] else (meta.get('previousPublishedTag') if meta.get('previousPublishedTag') and meta.get('previousPublishedTag') != nxt['installerTag'] else None)
        fb_sha = meta.get('previousPublishedInstallerSha256') if fb_tag else None
        fb_size = meta.get('previousPublishedInstallerSizeBytes') if fb_tag else None
        if args.previous_published_sha256:
            fb_sha = args.previous_published_sha256
        nxt['releasePublished'] = False
        nxt['installerSha256'] = None
        nxt['installerSizeBytes'] = None
        nxt['sbomSha256'] = None
        nxt['sbomSizeBytes'] = None
        nxt['previousPublishedTag'] = fb_tag
        nxt['previousPublishedInstallerSha256'] = fb_sha
        nxt['previousPublishedInstallerSizeBytes'] = fb_size

    try:
        validate_installer_meta(nxt, cat['installerBaseline'])
    except ValueError as e:
        print(f'ERROR: {e}', file=sys.stderr)
        return 2

    if not args.dry_run:
        with open(meta_path, 'w', encoding='utf-8', newline='\n') as f:
            json.dump(nxt, f, ensure_ascii=False, indent=2)
            f.write('\n')
    print(json.dumps({'dryRun': args.dry_run, 'installerTag': nxt['installerTag'], 'releasePublished': nxt['releasePublished'], 'installerSha256': nxt['installerSha256']}, ensure_ascii=False))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
