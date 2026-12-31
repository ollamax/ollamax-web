#!/usr/bin/env python3
"""Bump web version -web.X, seal previous build hashes into history, and prepend changelog.

Usage:
  python3 tool/bump_web.py --item "fix:修复了某问题|Fixed an issue"
  python3 tool/bump_web.py --zh "新增功能A" --en "Added feature A" --zh "修复B" --en "Fixed B"
  python3 tool/bump_web.py --item "perf:..." --zip ollamax-xxx.zip
  python3 tool/bump_web.py --root /tmp/testdir --dry-run ...
"""
import argparse
import json
import os
import sys
from datetime import datetime

ROOT_DEFAULT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
sys.path.insert(0, ROOT_DEFAULT)

from tool.lib.web_version import (  # noqa: E402
    CHANGE_TYPES, load_catalog, prepare_catalog_for_bump, save_catalog,
    validate_installer_meta,
)


def parse_item_arg(raw):
    t = 'improve'
    body = raw
    for ct in CHANGE_TYPES:
        prefix = ct + ':'
        if raw.lower().startswith(prefix):
            t = ct
            body = raw[len(prefix):]
            break
    if '|' in body:
        zh, en = body.split('|', 1)
    else:
        zh, en = body, body
    return {'type': t, 'zh': zh.strip(), 'en': en.strip()}


def main(argv=None):
    p = argparse.ArgumentParser(description='Bump Ollamax Web -web.X version and seal previous build hashes.')
    p.add_argument('--root', default=ROOT_DEFAULT, help='project root containing src/data and version.json')
    p.add_argument('--item', action='append', default=[], help='"[type:]中文|English" changelog item (repeatable)')
    p.add_argument('--zh', action='append', default=[], help='Chinese note (paired by order with --en)')
    p.add_argument('--en', action='append', default=[], help='English note (paired by order with --zh)')
    p.add_argument('--type', default='improve', choices=list(CHANGE_TYPES), help='type for --zh/--en notes')
    p.add_argument('--title-zh', default=None)
    p.add_argument('--title-en', default=None)
    p.add_argument('--zip', default=None, help='optional path to the previous release zip to seal zipSha256')
    p.add_argument('--installer-tag', default=None, help='switch installer baseline tag (e.g. v0.0.0.1-beta2) and reset -web.X to web.1')
    p.add_argument('--previous-published-tag', default=None, help='override known published fallback tag on baseline switch')
    p.add_argument('--previous-published-sha256', default=None, help='override known published fallback installer SHA-256')
    p.add_argument('--previous-published-size', type=int, default=None, help='override known published fallback installer byte size')
    p.add_argument('--dry-run', action='store_true', help='validate and print result without writing file')
    args = p.parse_args(argv)

    items = [parse_item_arg(s) for s in args.item]
    for i, zh in enumerate(args.zh):
        en = args.en[i] if i < len(args.en) else zh
        items.append({'type': args.type, 'zh': zh, 'en': en})

    root = os.path.abspath(args.root)
    cat_path = os.path.join(root, 'src', 'data', 'web_releases.json')
    vj_path = os.path.join(root, 'version.json')
    if not os.path.isfile(cat_path):
        print(f'ERROR: catalog not found: {cat_path}', file=sys.stderr)
        return 2
    cat = load_catalog(cat_path)
    vj = None
    if os.path.isfile(vj_path):
        try:
            with open(vj_path, encoding='utf-8') as f:
                vj = json.load(f)
        except Exception as e:
            print(f'WARN: failed reading version.json: {e}', file=sys.stderr)

    zip_path = None
    if args.zip:
        zip_path = args.zip if os.path.isabs(args.zip) else os.path.join(root, args.zip)
        if not os.path.isfile(zip_path):
            print(f'ERROR: zip not found: {zip_path}', file=sys.stderr)
            return 2

    meta_path = os.path.join(root, 'src', 'data', 'installer_meta.json')
    old_meta = None
    if os.path.isfile(meta_path):
        try:
            with open(meta_path, encoding='utf-8') as f:
                old_meta = json.load(f)
            validate_installer_meta(old_meta)
        except (ValueError, OSError) as e:
            print(f'ERROR: invalid installer_meta.json: {e}', file=sys.stderr)
            return 2

    old_base = cat['installerBaseline']
    will_switch = bool(args.installer_tag and args.installer_tag != old_base)
    next_meta = None
    if will_switch:
        if old_meta is None and not (args.previous_published_tag and args.previous_published_sha256 and args.previous_published_size):
            print('ERROR: installer_meta.json missing; provide --previous-published-tag/--previous-published-sha256/--previous-published-size', file=sys.stderr)
            return 2
        om = old_meta or {}
        prev_tag = args.previous_published_tag or (om['installerTag'] if om.get('releasePublished') else om.get('previousPublishedTag'))
        prev_sha = args.previous_published_sha256 or (om.get('installerSha256') if om.get('releasePublished') else om.get('previousPublishedInstallerSha256'))
        prev_size = args.previous_published_size or (om.get('installerSizeBytes') if om.get('releasePublished') else om.get('previousPublishedInstallerSizeBytes'))
        prev_s_sha = om.get('sbomSha256') if (om.get('releasePublished') and prev_tag == om.get('installerTag')) else None
        prev_s_size = om.get('sbomSizeBytes') if (om.get('releasePublished') and prev_tag == om.get('installerTag')) else None
        next_meta = {
            'schema': 'ollamax-installer-meta/v1',
            'installerTag': args.installer_tag,
            'releasePublished': False,
            'installerSha256': None,
            'installerSizeBytes': None,
            'sbomSha256': None,
            'sbomSizeBytes': None,
            'previousPublishedTag': prev_tag,
            'previousPublishedInstallerSha256': prev_sha.lower() if isinstance(prev_sha, str) else prev_sha,
            'previousPublishedInstallerSizeBytes': prev_size,
            'previousPublishedSbomSha256': prev_s_sha,
            'previousPublishedSbomSizeBytes': prev_s_size,
        }

    try:
        nxt = prepare_catalog_for_bump(
            cat, items, last_built_vj=vj, title_zh=args.title_zh, title_en=args.title_en,
            zip_path=zip_path, now=datetime.now().astimezone(), installer_tag=args.installer_tag,
        )
        if next_meta is not None:
            validate_installer_meta(next_meta, nxt['installerBaseline'])
        elif old_meta is not None:
            validate_installer_meta(old_meta, nxt['installerBaseline'])
    except (ValueError, OSError) as e:
        print(f'ERROR: {e}', file=sys.stderr)
        return 2

    if not args.dry_run:
        save_catalog(nxt, cat_path)
        if next_meta is not None:
            with open(meta_path, 'w', encoding='utf-8', newline='\n') as mf:
                json.dump(next_meta, mf, ensure_ascii=False, indent=2)
                mf.write('\n')
    sealed_prev = next((r['version'] for r in nxt['releases'] if not r.get('isLiveBuild')), None)
    out = {
        'dryRun': bool(args.dry_run),
        'installerBaseline': nxt['installerBaseline'],
        'baselineReset': will_switch,
        'version': nxt['releases'][0]['version'],
        'webSeq': nxt['currentWebSeq'],
        'sealedPrevious': sealed_prev,
        'itemCount': len(items),
    }
    print(json.dumps(out, ensure_ascii=False))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
