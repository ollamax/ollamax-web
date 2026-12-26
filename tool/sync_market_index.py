#!/usr/bin/env python3
"""Sync the Ollamax plugin market index snapshot from the ModelScope dataset.

ModelScope's dataset endpoints do not send CORS headers, so a static GitHub Pages
site cannot fetch them directly from the browser. This tool pulls the canonical
`index.json` plus the dataset file tree (sizes + revision) and stores a validated,
same-origin snapshot at `src/data/market_index.json` which `tool/build.py` embeds
into `market.html`.

Design notes
------------
* Standard library only; works on Windows, Linux and GitHub Actions.
* Only rewrites the snapshot when the dataset content actually changed, so a
  scheduled GitHub Actions run produces no commit / deploy when nothing changed.
* `syncedAt` is preserved when unchanged; `--best-effort` keeps the existing
  snapshot on network or upstream errors (used by the scheduled workflow).
* Validation mirrors the desktop format-1 market index contract: localized
  title/description, unique plugin names, known categories/labels, semver
  versions, HTTPS source URLs and 64-hex SHA-256 digests.

Usage
-----
  python3 tool/sync_market_index.py
  python3 tool/sync_market_index.py --out src/data/market_index.json --best-effort
  python3 tool/sync_market_index.py --check-only src/data/market_index.json
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import urllib.parse
import urllib.request
from datetime import datetime, timezone

DATASET = 'jfjijiogkijijg/ollamax-plugins'
BRANCH = 'master'
DATASET_URL = f'https://www.modelscope.cn/datasets/{DATASET}'
INDEX_URL = f'https://www.modelscope.cn/datasets/{DATASET}/resolve/{BRANCH}/index.json'
TREE_URL = (
    f'https://www.modelscope.cn/api/v1/datasets/{DATASET}/repo/tree'
    f'?Revision={BRANCH}&Root=&Recursive=true'
)
SNAPSHOT_SCHEMA = 'ollamax-market-snapshot/v1'
ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
DEFAULT_OUT = os.path.join(ROOT, 'src', 'data', 'market_index.json')

SEMVER_RE = re.compile(r'^\d+\.\d+\.\d+(?:\.\d+)?$')
SHA256_RE = re.compile(r'^[0-9a-f]{64}$')
PACKAGE_RE = re.compile(r'^[a-z0-9][a-z0-9._-]*\.7z$')


class SyncError(RuntimeError):
    pass


def _http_json(url: str, timeout: int = 25):
    req = urllib.request.Request(
        url,
        headers={
            'User-Agent': 'OllamaxMarketSync/1.0 (+https://github.com/ollamax/ollamax-web)',
            'Accept': 'application/json, */*',
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        data = resp.read()
    try:
        return json.loads(data.decode('utf-8'))
    except Exception as exc:  # noqa: BLE001
        raise SyncError(f'non-JSON response from {url}: {exc}') from exc


def _is_localized(value) -> bool:
    return (
        isinstance(value, dict)
        and isinstance(value.get('zh'), str) and bool(value['zh'].strip())
        and isinstance(value.get('en'), str) and bool(value['en'].strip())
    )


def _package_name_from_url(url: str) -> str:
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme != 'https' or not parsed.netloc:
        return ''
    parts = [p for p in parsed.path.split('/') if p]
    if len(parts) < 2 or parts[-2] != 'packages':
        return ''
    return parts[-1]


def validate_index(raw) -> list[str]:
    errors: list[str] = []
    if not isinstance(raw, dict):
        return ['index must be a JSON object']
    if raw.get('format') != 1:
        errors.append(f"unsupported index format: {raw.get('format')!r} (expected 1)")
    for field in ('title', 'description'):
        if not _is_localized(raw.get(field)):
            errors.append(f'{field} must carry non-empty en/zh strings')
    meta = raw.get('metadata')
    if not isinstance(meta, dict):
        errors.append('metadata must be an object')
        meta = {}
    categories = meta.get('categories') if isinstance(meta.get('categories'), dict) else {}
    labels = meta.get('labels') if isinstance(meta.get('labels'), dict) else {}
    if not categories:
        errors.append('metadata.categories must be a non-empty object')
    for cid, centry in categories.items():
        if not isinstance(cid, str) or not cid.strip() or not _is_localized(
            centry.get('title') if isinstance(centry, dict) else None
        ):
            errors.append(f'metadata.categories[{cid!r}].title must be localized')
    for lid, lentry in labels.items():
        if not isinstance(lid, str) or not lid.strip() or not _is_localized(
            lentry.get('title') if isinstance(lentry, dict) else None
        ):
            errors.append(f'metadata.labels[{lid!r}].title must be localized')

    plugins = raw.get('plugins')
    if not isinstance(plugins, list) or not plugins:
        errors.append('plugins must be a non-empty array')
        return errors
    seen_names: set[str] = set()
    for idx, p in enumerate(plugins):
        tag = f'plugins[{idx}]'
        if not isinstance(p, dict):
            errors.append(f'{tag} must be an object')
            continue
        name = p.get('name')
        if not isinstance(name, str) or not name.strip():
            errors.append(f'{tag}.name is required')
        elif name in seen_names:
            errors.append(f'duplicate plugin name: {name}')
        else:
            seen_names.add(name)
            tag = f'plugins[{idx}]({name})'
        for field in ('title', 'description'):
            if not _is_localized(p.get(field)):
                errors.append(f'{tag}.{field} must carry non-empty en/zh strings')
        pmeta = p.get('metadata') if isinstance(p.get('metadata'), dict) else {}
        cat = pmeta.get('category')
        if not isinstance(cat, str) or cat not in categories:
            errors.append(f'{tag}.metadata.category {cat!r} is not declared in metadata.categories')
        plabels = pmeta.get('labels', [])
        if not isinstance(plabels, list):
            errors.append(f'{tag}.metadata.labels must be an array when present')
        else:
            for lab in plabels:
                if lab not in labels:
                    errors.append(f'{tag}.metadata.labels references undeclared label {lab!r}')
        versions = p.get('versions')
        if not isinstance(versions, list) or not versions:
            errors.append(f'{tag}.versions must be a non-empty array')
            continue
        seen_versions: set[str] = set()
        for v_idx, ver in enumerate(versions):
            vtag = f'{tag}.versions[{v_idx}]'
            if not isinstance(ver, dict):
                errors.append(f'{vtag} must be an object')
                continue
            v = ver.get('version')
            if not isinstance(v, str) or not SEMVER_RE.match(v):
                errors.append(f'{vtag}.version {v!r} is not a valid 3/4-part SemVer')
            elif v in seen_versions:
                errors.append(f'{vtag}.version duplicate {v}')
            else:
                seen_versions.add(v)
            ts = ver.get('publishTimestamp')
            if not isinstance(ts, int) or ts <= 0:
                errors.append(f'{vtag}.publishTimestamp must be a positive unix timestamp')
            src = ver.get('source')
            if not isinstance(src, dict):
                errors.append(f'{vtag}.source must be an object')
            else:
                if src.get('type') != 'https':
                    errors.append(f'{vtag}.source.type must be "https"')
                url = src.get('url')
                if not isinstance(url, str) or not url.startswith('https://'):
                    errors.append(f'{vtag}.source.url must be an https URL')
                elif not _package_name_from_url(url):
                    errors.append(f'{vtag}.source.url must point at .../packages/<file>.7z')
                elif not PACKAGE_RE.match(_package_name_from_url(url)):
                    errors.append(f'{vtag}.source.url package filename has unsafe characters')
                sha = src.get('sha256')
                if not isinstance(sha, str) or not SHA256_RE.match(sha.lower()):
                    errors.append(f'{vtag}.source.sha256 must be a 64-hex digest')
            eng = ver.get('engines')
            if not isinstance(eng, dict) or not isinstance(eng.get('ollamax'), str) or not eng['ollamax'].strip():
                errors.append(f'{vtag}.engines.ollamax is required')
    return errors


def build_snapshot(raw_index, tree_data, synced_at: str) -> dict:
    """Combine the canonical index with tree metadata into a snapshot wrapper."""
    errors = validate_index(raw_index)
    if errors:
        raise SyncError('upstream index failed validation: ' + '; '.join(errors[:8]))

    files = []
    latest = {}
    if isinstance(tree_data, dict):
        data = tree_data.get('Data') if isinstance(tree_data.get('Data'), dict) else tree_data
        if isinstance(data, dict):
            files = data.get('Files') if isinstance(data.get('Files'), list) else []
            latest = data.get('LatestCommitter') if isinstance(data.get('LatestCommitter'), dict) else {}

    files_by_path = {}
    for f in files:
        if isinstance(f, dict) and isinstance(f.get('Path'), str):
            files_by_path[f['Path']] = f

    revision = ''
    for path in ('index.json', 'README.md', '.gitattributes'):
        f = files_by_path.get(path)
        if f and isinstance(f.get('Revision'), str) and len(f['Revision']) >= 7:
            revision = f['Revision']
            break
    if not revision and isinstance(latest.get('ShortId'), str):
        revision = latest['ShortId']
    if not revision:
        raise SyncError('could not determine dataset revision from tree API')

    packages: dict[str, dict] = {}
    for p in raw_index['plugins']:
        for ver in p['versions']:
            filename = _package_name_from_url(ver['source']['url'])
            tree_file = files_by_path.get(f'packages/{filename}')
            if tree_file is None:
                raise SyncError(f'index references package missing from dataset tree: packages/{filename}')
            api_sha = str(tree_file.get('Sha256') or '').lower()
            expected_sha = ver['source']['sha256'].lower()
            if api_sha and api_sha != expected_sha:
                raise SyncError(
                    f'package hash mismatch for {filename}: index={expected_sha} api={api_sha}'
                )
            size = tree_file.get('Size')
            if not isinstance(size, int) or size < 0:
                raise SyncError(f'package {filename} has invalid size: {size!r}')
            packages[filename] = {
                'size': size,
                'sha256': expected_sha,
                'isLfs': bool(tree_file.get('IsLFS')),
            }

    committed_at = latest.get('CommittedDate') if isinstance(latest.get('CommittedDate'), int) else 0
    return {
        'schema': SNAPSHOT_SCHEMA,
        'dataset': DATASET,
        'branch': BRANCH,
        'datasetUrl': DATASET_URL,
        'indexUrl': INDEX_URL,
        'revision': revision,
        'revisionShort': revision[:8],
        'revisionTitle': str(latest.get('Title') or ''),
        'committedAt': committed_at,
        'syncedAt': synced_at,
        'packages': packages,
        'index': raw_index,
    }


def validate_snapshot(snapshot) -> list[str]:
    errors: list[str] = []
    if not isinstance(snapshot, dict):
        return ['snapshot must be a JSON object']
    if snapshot.get('schema') != SNAPSHOT_SCHEMA:
        errors.append(f"unsupported snapshot schema: {snapshot.get('schema')!r}")
    if snapshot.get('dataset') != DATASET:
        errors.append(f"unexpected dataset: {snapshot.get('dataset')!r}")
    if snapshot.get('indexUrl') != INDEX_URL:
        errors.append(f"unexpected indexUrl: {snapshot.get('indexUrl')!r}")
    if not isinstance(snapshot.get('revision'), str) or len(snapshot['revision']) < 7:
        errors.append('snapshot.revision missing')
    if not isinstance(snapshot.get('syncedAt'), str) or not snapshot['syncedAt']:
        errors.append('snapshot.syncedAt missing')
    errors.extend(validate_index(snapshot.get('index')))
    packages = snapshot.get('packages')
    if not isinstance(packages, dict) or not packages:
        errors.append('snapshot.packages must be a non-empty object')
    else:
        for name, info in packages.items():
            if not PACKAGE_RE.match(str(name)):
                errors.append(f'snapshot.packages has unsafe filename {name!r}')
            if not isinstance(info, dict) or not isinstance(info.get('size'), int) or info['size'] < 0:
                errors.append(f'snapshot.packages[{name!r}].size invalid')
            if not isinstance(info, dict) or not SHA256_RE.match(str(info.get('sha256') or '')):
                errors.append(f'snapshot.packages[{name!r}].sha256 invalid')
    return errors


def _content_key(snapshot: dict):
    """Everything except syncedAt: used to decide whether a rewrite is needed."""
    return {
        k: snapshot.get(k)
        for k in ('schema', 'dataset', 'branch', 'datasetUrl', 'indexUrl', 'revision',
                  'revisionShort', 'revisionTitle', 'committedAt', 'packages', 'index')
    }


def now_iso() -> str:
    return datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')


def sync(out_path: str, timeout: int = 25, best_effort: bool = False, force: bool = False) -> int:
    existing = None
    if os.path.isfile(out_path):
        try:
            existing = json.load(open(out_path, encoding='utf-8'))
        except Exception:  # noqa: BLE001
            existing = None

    try:
        raw_index = _http_json(INDEX_URL, timeout=timeout)
        tree_data = _http_json(TREE_URL, timeout=timeout)
        synced_at = now_iso()
        if existing and isinstance(existing.get('syncedAt'), str) and existing['syncedAt']:
            synced_at = existing['syncedAt']
        snapshot = build_snapshot(raw_index, tree_data, synced_at)
        if existing and _content_key(existing) == _content_key(snapshot) and not force:
            print(f'market snapshot unchanged ({out_path})')
            return 0
        if existing and _content_key(existing) == _content_key(snapshot) and existing.get('syncedAt'):
            snapshot['syncedAt'] = existing['syncedAt']
        else:
            snapshot['syncedAt'] = now_iso()
        errors = validate_snapshot(snapshot)
        if errors:
            raise SyncError('generated snapshot invalid: ' + '; '.join(errors[:8]))
        os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
        with open(out_path, 'w', encoding='utf-8', newline='\n') as f:
            json.dump(snapshot, f, ensure_ascii=False, indent=2)
            f.write('\n')
        plugins = len(snapshot['index']['plugins'])
        print(f"market snapshot written: {out_path} · {plugins} plugins · rev {snapshot['revisionShort']} · syncedAt {snapshot['syncedAt']}")
        return 0
    except Exception as exc:  # noqa: BLE001
        if best_effort:
            print(f'WARN: market sync failed, keeping existing snapshot: {exc}', file=sys.stderr)
            return 0
        print(f'ERROR: market sync failed: {exc}', file=sys.stderr)
        return 1


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description='Sync Ollamax plugin index snapshot from ModelScope.')
    ap.add_argument('--out', default=DEFAULT_OUT, help='snapshot output path (default: src/data/market_index.json)')
    ap.add_argument('--timeout', type=int, default=25, help='per-request timeout seconds')
    ap.add_argument('--best-effort', action='store_true', help='exit 0 and keep old snapshot if sync fails')
    ap.add_argument('--force', action='store_true', help='rewrite snapshot even if content is unchanged')
    ap.add_argument('--check-only', metavar='PATH', help='validate an existing snapshot file and exit')
    args = ap.parse_args(argv)

    if args.check_only:
        try:
            snap = json.load(open(args.check_only, encoding='utf-8'))
        except Exception as exc:  # noqa: BLE001
            print(f'ERROR: cannot read snapshot: {exc}', file=sys.stderr)
            return 1
        errs = validate_snapshot(snap)
        if errs:
            print('ERROR: invalid snapshot:\n  - ' + '\n  - '.join(errs[:20]), file=sys.stderr)
            return 1
        print(f"OK: {args.check_only} · {len(snap['index']['plugins'])} plugins · rev {snap.get('revisionShort')}")
        return 0

    return sync(args.out, timeout=args.timeout, best_effort=args.best_effort, force=args.force)


if __name__ == '__main__':
    raise SystemExit(main())