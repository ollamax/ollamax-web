"""Pure dual-track web version helpers and release catalog bump engine."""
import copy
import hashlib
import json
import re
import zipfile
from datetime import datetime

INSTALLER_BASELINE_RE = re.compile(r'^v\d+\.\d+\.\d+(?:\.\d+)?-beta\d+(?:\.\d+)?$')
WEB_VERSION_RE = re.compile(r'^v\d+\.\d+\.\d+(?:\.\d+)?-beta\d+(?:\.\d+)?-web\.[1-9]\d*$')
CHANGE_TYPES = ('feat', 'improve', 'fix', 'perf', 'arch')


def format_web_version(installer_tag, web_seq):
    tag = str(installer_tag or '').strip()
    if not INSTALLER_BASELINE_RE.match(tag):
        raise ValueError(f'invalid installer baseline tag: {tag!r}')
    if not isinstance(web_seq, int) or isinstance(web_seq, bool) or web_seq < 1:
        raise ValueError(f'web_seq must be a positive integer, got {web_seq!r}')
    return f'{tag}-web.{web_seq}'


def is_valid_web_version(v, installer_tag=None):
    if not isinstance(v, str) or not WEB_VERSION_RE.match(v):
        return False
    if installer_tag is not None and not v.startswith(str(installer_tag) + '-web.'):
        return False
    return True


def compute_global_build_id(pages):
    if not isinstance(pages, dict) or not pages:
        return ''
    keys = sorted(str(k) for k in pages.keys() if pages[k])
    s = '\n'.join(f'{k}:{str(pages[k]).lower()}' for k in keys)
    return hashlib.sha256(s.encode('utf-8')).hexdigest()[:16]


HEX_64_RE = re.compile(r'^[0-9a-f]{64}$')


def load_catalog(path):
    with open(path, encoding='utf-8') as f:
        data = json.load(f)
    if data.get('schema') != 'ollamax-web-releases/v1':
        raise ValueError('unsupported web releases catalog schema')
    return data


def save_catalog(data, path):
    with open(path, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write('\n')


def release_base_of(entry, default_base):
    b = entry.get('baseline')
    if isinstance(b, str) and INSTALLER_BASELINE_RE.match(b):
        return b
    v = entry.get('version') or ''
    m = re.match(r'^(v\d+\.\d+\.\d+(?:\.\d+)?-beta\d+(?:\.\d+)?)-web\.', v)
    if m:
        return m.group(1)
    return default_base


def validate_catalog(catalog):
    baseline = catalog.get('installerBaseline')
    if not isinstance(baseline, str) or not INSTALLER_BASELINE_RE.match(baseline):
        raise ValueError(f'invalid installerBaseline {baseline!r}')
    seq = catalog.get('currentWebSeq')
    if not isinstance(seq, int) or isinstance(seq, bool) or seq < 1:
        raise ValueError(f'currentWebSeq must be >=1 int, got {seq!r}')
    releases = catalog.get('releases')
    if not isinstance(releases, list) or not releases:
        raise ValueError('catalog.releases must be a non-empty list')
    live_items = [r for r in releases if r.get('isLiveBuild')]
    if len(live_items) != 1:
        raise ValueError(f'expected exactly 1 isLiveBuild release, got {len(live_items)}')
    live = live_items[0]
    if release_base_of(live, baseline) != baseline:
        raise ValueError('live release baseline does not equal catalog installerBaseline')
    if live.get('webSeq') != seq or live.get('version') != format_web_version(baseline, seq):
        raise ValueError('live release entry version/webSeq does not match currentWebSeq/installerBaseline')

    seen_key = set()
    seen_id = set()
    seen_ver = set()
    seen_lin = set()
    for r in releases:
        rb = release_base_of(r, baseline)
        if not isinstance(rb, str) or not INSTALLER_BASELINE_RE.match(rb):
            raise ValueError(f'invalid release baseline {rb!r}')
        s = r.get('webSeq')
        if not isinstance(s, int) or isinstance(s, bool) or s < 1:
            raise ValueError(f'invalid release webSeq {s!r}')
        if (rb, s) in seen_key:
            raise ValueError(f'duplicate (baseline, webSeq) pair: ({rb}, {s})')
        seen_key.add((rb, s))
        if r.get('version') != format_web_version(rb, s):
            raise ValueError(f'release version mismatch for baseline {rb}: {r.get("version")!r}')
        if r['version'] in seen_ver:
            raise ValueError(f'duplicate release version {r["version"]!r}')
        seen_ver.add(r['version'])
        if r.get('id') in seen_id or not isinstance(r.get('id'), str) or not r.get('id'):
            raise ValueError(f'duplicate or invalid release id {r.get("id")!r}')
        seen_id.add(r.get('id'))
        lin = r.get('lineageOrder')
        if lin is not None:
            if not isinstance(lin, int) or isinstance(lin, bool) or lin < 1 or lin in seen_lin:
                raise ValueError(f'duplicate or invalid lineageOrder {lin!r}')
            seen_lin.add(lin)
        if not isinstance(r.get('changes'), list) or not r['changes']:
            raise ValueError(f'release {r.get("version")} must have at least one changelog item')
    ids_arc = [a.get('id') for a in catalog.get('archive', []) if isinstance(a, dict)]
    if len(ids_arc) != len(set(ids_arc)) or (set(ids_arc) & seen_id):
        raise ValueError('duplicate archive/release ids')
    return True


def validate_installer_meta(meta, expected_tag=None):
    if not isinstance(meta, dict):
        raise ValueError('installer_meta must be an object')
    if meta.get('schema') != 'ollamax-installer-meta/v1':
        raise ValueError('installer_meta schema must be ollamax-installer-meta/v1')
    tag = meta.get('installerTag')
    if not isinstance(tag, str) or not INSTALLER_BASELINE_RE.match(tag):
        raise ValueError(f'installer_meta.installerTag invalid: {tag!r}')
    if expected_tag is not None and tag != expected_tag:
        raise ValueError(f'installer_meta.installerTag ({tag}) != expected installer tag ({expected_tag})')
    pub = meta.get('releasePublished')
    if not isinstance(pub, bool):
        raise ValueError('installer_meta.releasePublished must be boolean')

    sha = meta.get('installerSha256')
    size = meta.get('installerSizeBytes')
    s_sha = meta.get('sbomSha256')
    s_size = meta.get('sbomSizeBytes')

    def _valid_sha(v):
        return isinstance(v, str) and bool(HEX_64_RE.match(v.lower()))

    if pub:
        if not _valid_sha(sha):
            raise ValueError('releasePublished=true requires a 64-hex installerSha256')
        if not isinstance(size, int) or isinstance(size, bool) or size <= 0:
            raise ValueError('releasePublished=true requires positive integer installerSizeBytes')
        if s_sha is not None and s_sha != '' and not _valid_sha(s_sha):
            raise ValueError('sbomSha256 must be 64-hex when set')
        if s_size is not None and (not isinstance(s_size, int) or isinstance(s_size, bool) or s_size <= 0):
            raise ValueError('sbomSizeBytes must be positive integer when set')
    else:
        # HARD INVARIANT: pre-release metadata must NEVER carry a concrete hash/size
        # (prevents accidentally reusing the previous baseline's SHA-256 to verify a new installer).
        for k, v in (('installerSha256', sha), ('sbomSha256', s_sha), ('installerSizeBytes', size), ('sbomSizeBytes', s_size)):
            if v not in (None, ''):
                raise ValueError(f'releasePublished=false requires {k} to be null/empty (got {v!r}); never reuse an old build hash')
        prev_tag = meta.get('previousPublishedTag')
        if not isinstance(prev_tag, str) or not INSTALLER_BASELINE_RE.match(prev_tag) or prev_tag == tag:
            raise ValueError(f'pre-release meta requires a valid distinct previousPublishedTag, got {prev_tag!r}')
        prev_sha = meta.get('previousPublishedInstallerSha256')
        prev_size = meta.get('previousPublishedInstallerSizeBytes')
        if not _valid_sha(prev_sha):
            raise ValueError('pre-release meta requires previousPublishedInstallerSha256 (64 hex) so fallback download is verifiable')
        if not isinstance(prev_size, int) or isinstance(prev_size, bool) or prev_size <= 0:
            raise ValueError('pre-release meta requires positive integer previousPublishedInstallerSizeBytes')
    return True


def _ensure_lineage_orders(releases):
    # Returns max lineage number; assigns deterministic positive integer lineageOrder to any missing entries.
    have = [r for r in releases if isinstance(r.get('lineageOrder'), int) and not isinstance(r.get('lineageOrder'), bool) and r.get('lineageOrder') >= 1]
    if not have:
        ordered = sorted(releases, key=lambda r: (r.get('webSeq') or 0, str(r.get('version') or '')))
        for idx, r in enumerate(ordered, 1):
            r['lineageOrder'] = idx
        return len(releases)
    used = {r['lineageOrder'] for r in have}
    mx = max(used)
    missing = [r for r in releases if r not in have]
    missing.sort(key=lambda r: (r.get('webSeq') or 0, str(r.get('version') or '')))
    for r in missing:
        mx += 1
        r['lineageOrder'] = mx
    return mx


def prepare_catalog_for_bump(catalog, items, last_built_vj=None, title_zh=None, title_en=None,
                             zip_path=None, now=None, installer_tag=None):
    validate_catalog(catalog)
    if installer_tag is not None:
        installer_tag = str(installer_tag).strip()
        if not INSTALLER_BASELINE_RE.match(installer_tag):
            raise ValueError(f'invalid installer_tag {installer_tag!r}; expected e.g. v0.0.0.1-beta2')
    clean_items = []
    for it in items or []:
        if not isinstance(it, dict):
            raise ValueError('changelog item must be a dict')
        t = it.get('type', 'improve')
        if t not in CHANGE_TYPES:
            raise ValueError(f'invalid change type {t!r}; allowed: {CHANGE_TYPES}')
        zh = str(it.get('zh', '')).strip()
        en = str(it.get('en', '')).strip() or zh
        if not zh:
            raise ValueError('changelog item zh text must not be empty')
        clean_items.append({'type': t, 'zh': zh, 'en': en})
    if not clean_items:
        raise ValueError('at least one changelog item (--item or --zh/--en) is required')

    dt = now or datetime.now().astimezone()
    date_iso = dt.strftime('%Y-%m-%d')
    time_text = dt.strftime('%Y-%m-%d %H:%M')

    nxt = copy.deepcopy(catalog)
    old_base = nxt['installerBaseline']
    old_live = next(r for r in nxt['releases'] if r.get('isLiveBuild'))
    max_lin = _ensure_lineage_orders(nxt['releases'])

    old_live['isLiveBuild'] = False
    old_live['baseline'] = release_base_of(old_live, old_base)
    if 'timeText' not in old_live or not old_live['timeText']:
        old_live['timeText'] = time_text
    old_live['sealedAt'] = time_text
    if isinstance(last_built_vj, dict) and last_built_vj.get('webVersion') == old_live['version']:
        if isinstance(last_built_vj.get('pages'), dict) and last_built_vj['pages']:
            old_live['pages'] = {str(k): str(v) for k, v in last_built_vj['pages'].items()}
        if last_built_vj.get('buildId'):
            old_live['buildId'] = str(last_built_vj['buildId'])
        if last_built_vj.get('zipFile'):
            old_live['zipFile'] = str(last_built_vj['zipFile'])
        if last_built_vj.get('zipSha256'):
            old_live['zipSha256'] = str(last_built_vj['zipSha256'])

    if zip_path:
        b = open(zip_path, 'rb').read()
        old_live['zipFile'] = zip_path.split('/')[-1]
        old_live['zipSha256'] = hashlib.sha256(b).hexdigest()
        with zipfile.ZipFile(zip_path) as zf:
            if 'index.html' in zf.namelist():
                old_live['indexSha256'] = hashlib.sha256(zf.read('index.html')).hexdigest()

    baseline_reset = bool(installer_tag and installer_tag != old_base)
    new_base = installer_tag if installer_tag else old_base
    next_seq = 1 if baseline_reset else (nxt['currentWebSeq'] + 1)

    existing_ids = {r.get('id') for r in nxt['releases']}
    cand_id = f'web-{next_seq}'
    if cand_id in existing_ids:
        beta_m = re.search(r'beta\d+(?:\.\d+)?', new_base)
        beta_label = beta_m.group(0) if beta_m else 'base'
        cand_id = f'{beta_label}-web-{next_seq}'
    if cand_id in existing_ids:
        cand_id = f'{new_base}-web-{next_seq}'.lower()

    new_version = format_web_version(new_base, next_seq)
    tz = title_zh or clean_items[0]['zh'][:60]
    te = title_en or clean_items[0]['en'][:60]
    sum_zh = f'客户端基线切换至 {new_base}，-web.X 重置为 web.{next_seq}。' if baseline_reset else f'{tz}（{new_base} 第 {next_seq} 次网页迭代）'
    sum_en = f'Installer baseline switched to {new_base}; -web.X resets to web.{next_seq}.' if baseline_reset else f'{te} ({new_base} web iteration #{next_seq})'
    new_entry = {
        'id': cand_id,
        'kind': 'release',
        'baseline': new_base,
        'lineageOrder': max_lin + 1,
        'webSeq': next_seq,
        'version': new_version,
        'shortVersion': f'web.{next_seq}',
        'label': new_version,
        'date': date_iso,
        'timeText': time_text,
        'isMultiPage': True,
        'isLiveBuild': True,
        'title': {'zh': tz, 'en': te},
        'summary': {'zh': sum_zh, 'en': sum_en},
        'buildId': None,
        'pages': None,
        'zipFile': None,
        'zipSha256': None,
        'indexSha256': None,
        'changes': clean_items,
    }
    nxt['installerBaseline'] = new_base
    nxt['releases'].insert(0, new_entry)
    nxt['currentWebSeq'] = next_seq
    nr = nxt.get('numberingRule')
    if isinstance(nr, dict):
        nr['format'] = '{installerTag}-web.{webSeq}'
        nr['noteZh'] = f'客户端基线 {new_base} 对应 GitHub 安装包 Release tag；同一客户端基线内网页每次迭代递增 -web.X，切换客户端基线时 -web.X 重置为 web.1 并将旧基线现役构建完整封存（旧编号版永久可按全名或哈希反查，裸写 web.X 优先命中当前基线）。哈希 buildId 由页面内容计算，精确定位每一次构建。'
        nr['noteEn'] = f'Installer baseline {new_base} matches the GitHub installer Release tag. Within one baseline web iterations increment -web.X; switching baseline resets -web.X to web.1 and seals the previous live build intact. Bare web.X prefers the current baseline; hashes pinpoint exact builds.'
    validate_catalog(nxt)
    return nxt
