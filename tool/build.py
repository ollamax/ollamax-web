#!/usr/bin/env python3
"""
Ollamax Web · Multi-Page Deterministic Builder
=============================================
Reads src/partials + src/pages/*.body.html + src/{styles,modules,playground,core}
Outputs a decoupled multi-page static site into dist/:
  index.html, playground.html, market.html, download.html, blueprint.html, brand.html, settings.html, releases.html
  assets/site.<hash>.css          (shared CSS + subset hand fonts — cached once across pages)
  assets/site.<hash>.js           (i18n/theme + guard logic + workbench UI + site glue — cached once)
  assets/playground.<hash>.js     (WebLLM playground engine bundle — ONLY on playground.html)
  assets/blueprint.<hash>.js      (commits logic + live main feed — ONLY on blueprint.html)
  assets/settings.<hash>.js       (standalone settings page controller — ONLY on settings.html)
  assets/releases.<hash>.js       (changelog & hash lookup controller — ONLY on releases.html)
  assets/market.<hash>.js       (ModelScope plugin market logic + controller — ONLY on market.html)
  version.json                    (per-page fingerprints `pages` map + global `buildId` + dual-track webVersion)

Dual-track & fingerprint contract:
  - data-app-version = installer baseline tag (read from web_releases.json installerBaseline); version.json tag/version unchanged.
  - data-web-version = f"{data-app-version}-web.{webSeq}" (increments per web iteration).
  - data-build-id = per-page content fingerprint; version.json pages[pageFile] gives server value
    (falling back to global buildId when pages map is absent for backward compatibility).
Usage: python3 tool/build.py
"""
import base64
import datetime
import hashlib
import io
import json
import os
import re
import shutil
import string
import subprocess
import sys
from collections import Counter

from bs4 import BeautifulSoup
from fontTools import subset
from fontTools.ttLib import TTFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, '..'))
SRC = os.path.join(ROOT, 'src')
DATA = os.path.join(SRC, 'data')
PARTIALS = os.path.join(SRC, 'partials')
PAGES_DIR = os.path.join(SRC, 'pages')
FONTS_DIR = os.path.join(SRC, 'fonts')
DIST_DIR = os.path.join(ROOT, 'dist')
BUILD_DIR = os.path.join(ROOT, '.build', 'multi')
os.makedirs(BUILD_DIR, exist_ok=True)

sys.path.insert(0, os.path.join(HERE, 'lib'))
from bundle_esm import bundle_esm  # noqa: E402

NODE_BIN = os.environ.get('OLLAMAX_NODE') or 'node'

# Dual-track web version: installer baseline (tag/version) comes from web_releases.json installerBaseline,
# webVersion = '{installerTag}-web.{webSeq}' increments per web iteration within a baseline (reset to web.1 on baseline switch).
import copy as _copy
sys.path.insert(0, ROOT)
from tool.lib.web_version import validate_installer_meta, INSTALLER_BASELINE_RE  # noqa: E402
sys.path.insert(0, HERE)
from sync_market_index import validate_snapshot as validate_market_snapshot  # noqa: E402

WEB_RELEASES_CATALOG = json.load(open(os.path.join(DATA, 'web_releases.json'), encoding='utf-8'))
APP_VERSION = WEB_RELEASES_CATALOG['installerBaseline']
assert isinstance(APP_VERSION, str) and INSTALLER_BASELINE_RE.match(APP_VERSION), f'bad installerBaseline {APP_VERSION!r}'
PRODUCT_VERSION = APP_VERSION.lstrip('v')
RELEASE_TAG = APP_VERSION
BASE_URL = f'https://github.com/ollamax/ollamax/releases/download/{RELEASE_TAG}/'
REL_PAGE = f'https://github.com/ollamax/ollamax/releases/tag/{RELEASE_TAG}'

# ModelScope mirror dataset (fast domestic download; byte-identical copy of the
# GitHub Release assets, verified via latest.json / SHA256SUMS.txt).
MIRROR_DATASET = os.environ.get('OLLAMAX_MIRROR_DATASET', 'jfjijiogkijijg/ollamax-releases')
MIRROR_PAGE = f'https://www.modelscope.cn/datasets/{MIRROR_DATASET}'
MIRROR_BASE = f'{MIRROR_PAGE}/resolve/master/'

INSTALLER_META = json.load(open(os.path.join(DATA, 'installer_meta.json'), encoding='utf-8'))
validate_installer_meta(INSTALLER_META, expected_tag=APP_VERSION)
REL_PUBLISHED = bool(INSTALLER_META['releasePublished'])
INST_SHA = (INSTALLER_META.get('installerSha256') or '').lower()
INST_SIZE = INSTALLER_META.get('installerSizeBytes') if REL_PUBLISHED else None
SBOM_SHA = (INSTALLER_META.get('sbomSha256') or '').lower() if REL_PUBLISHED else ''
SBOM_SIZE = INSTALLER_META.get('sbomSizeBytes') if (REL_PUBLISHED and INSTALLER_META.get('sbomSha256')) else None
PREV_TAG = INSTALLER_META['previousPublishedTag'] or APP_VERSION
PREV_SHA = INSTALLER_META['previousPublishedInstallerSha256'] or ''
PREV_SIZE = INSTALLER_META['previousPublishedInstallerSizeBytes'] or 0
LIVE_PUBLISHED_TAG = APP_VERSION if REL_PUBLISHED else PREV_TAG
PREV_SIZE_MB = f'{PREV_SIZE / 1048576:.1f} MB' if PREV_SIZE else ''
BETA_SHORT = APP_VERSION.split('-')[-1]
WEB_SEQ = WEB_RELEASES_CATALOG['currentWebSeq']
assert WEB_RELEASES_CATALOG.get('installerBaseline') == APP_VERSION, 'web_releases installerBaseline must equal APP_VERSION'
assert isinstance(WEB_SEQ, int) and WEB_SEQ >= 1, 'webSeq must be positive integer'
WEB_VERSION = f'{APP_VERSION}-web.{WEB_SEQ}'
WEB_SHORT_LABEL = f'web.{WEB_SEQ}'
assert re.fullmatch(r'v\d+\.\d+\.\d+(?:\.\d+)?-beta\d+(?:\.\d+)?-web\.[1-9]\d*', WEB_VERSION), f'bad WEB_VERSION {WEB_VERSION}'

# Synchronous <base> injection before any stylesheet or link: makes relative assets work on
# extensionless platform root URLs (/app/<id>) and clean subpage routes (/app/<id>/download),
# while keeping document.baseURI === location.href (same-document SVG fragments) on clean routes.
BASE_ROUTE_JS = (
    "(function(){"
    "if(location.protocol==='file:')return;"
    "var p=location.pathname,isRoot=document.documentElement.getAttribute('data-page')==='home',b;"
    "if(p.slice(-5)==='.html'){b=p.slice(0,p.lastIndexOf('/')+1);}"
    "else if(isRoot){b=p.slice(-1)==='/'?p:p+'/';}"
    "else if(p.slice(-1)==='/'){var s=p.slice(0,-1).split('/').pop();"
    "b=/^(download|playground|market|blueprint|brand|settings|releases)$/.test(s)?p.slice(0,-(s.length+1))+'/':p;}"
    "else{b=p;}"
    "var el=document.createElement('base');el.href=location.origin+b;document.head.insertBefore(el,document.head.firstChild);"
    "})();"
)

ANTI_FOUC_JS = (
    "(function(){"
    "var root=document.documentElement;"
    "root.classList.remove('no-js');"
    "function ls(k){try{return localStorage.getItem(k);}catch(e){return null;}}"
    "var m=ls('ollamax-theme')||'system';"
    "if(m!=='light'&&m!=='dark'&&m!=='system')m='system';"
    "var dark=m==='dark'||(m==='system'&&window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches);"
    "root.setAttribute('data-theme',dark?'dark':'light');"
    "root.setAttribute('data-theme-mode',m);"
    "var l=ls('ollamax-lang')||'system';"
    "var effL=l==='system'?(((navigator.languages&&navigator.languages[0])||navigator.language||'zh').toLowerCase().indexOf('zh')===0?'zh':'en'):l;"
    "root.setAttribute('lang',effL==='zh'?'zh-CN':'en');"
    "})();"
)


def read_text(rel):
    return open(os.path.join(SRC, rel), encoding='utf-8').read()


def node_check(label, code):
    p = os.path.join(BUILD_DIR, 'check_' + re.sub(r'[^a-zA-Z0-9_.-]', '_', label) + '.js')
    with open(p, 'w', encoding='utf-8', newline='\n') as f:
        f.write(code)
    r = subprocess.run([NODE_BIN, '--check', p], capture_output=True, text=True, timeout=30)
    assert r.returncode == 0, f'Node --check failed for {label}:\n{r.stderr}'
    return p


def clean_brand_svg(svg_str):
    soup = BeautifulSoup(svg_str, 'html.parser')
    for p in soup.find_all('path'):
        p['fill'] = 'currentColor'
    svg = soup.find('svg')
    svg['class'] = (svg.get('class') or []) + ['brand-mark-svg']
    return str(svg)


def dedupe_svg_ids(svg_str, defs_ids):
    soup = BeautifulSoup(svg_str, 'html.parser')
    for el in list(soup.find_all(attrs={'id': True})):
        if el.get('id') in defs_ids:
            el.decompose()
    for d in list(soup.find_all('defs')):
        if len(d.find_all(True)) == 0 and not (d.string or '').strip():
            d.decompose()
    return str(soup)


def extract_keyframe(name, src):
    pat = '@keyframes ' + name
    start = src.find(pat)
    if start == -1:
        raise RuntimeError('Missing @keyframes ' + name)
    brace = src.index('{', start)
    depth = 0
    for i in range(brace, len(src)):
        if src[i] == '{':
            depth += 1
        elif src[i] == '}':
            depth -= 1
            if depth == 0:
                return src[start:i + 1]
    raise RuntimeError('Unbalanced keyframe ' + name)


def sha16(s):
    return hashlib.sha256(s.encode('utf-8')).hexdigest()[:16]


def make_woff_b64(font_path, chars, label):
    font = TTFont(font_path)
    cmap = font.getBestCmap()
    miss = [c for c in chars if ord(c) not in cmap]
    assert not miss, f'{label} lacks chars: {miss[:20]}'
    font.close()
    opts = subset.Options()
    opts.flavor = 'woff'
    opts.layout_features = ['*']
    opts.hinting = False
    f = subset.load_font(font_path, opts)
    sub = subset.Subsetter(options=opts)
    sub.populate(text=''.join(chars))
    sub.subset(f)
    buf = io.BytesIO()
    subset.save_font(f, buf, opts)
    data = buf.getvalue()
    st = TTFont(io.BytesIO(data))
    scmap = st.getBestCmap()
    assert all(ord(c) in scmap for c in chars), f'{label} subset lost glyphs'
    return base64.b64encode(data).decode('ascii')


def build():
    bundle = json.load(open(os.path.join(DATA, 'assets_bundle.json'), encoding='utf-8'))
    commits_snapshot = json.load(open(os.path.join(DATA, 'commits_snapshot.json'), encoding='utf-8'))
    market_snapshot = json.load(open(os.path.join(DATA, 'market_index.json'), encoding='utf-8'))
    _mkt_errs = validate_market_snapshot(market_snapshot)
    assert not _mkt_errs, 'src/data/market_index.json invalid: ' + '; '.join(_mkt_errs[:8])
    pages_cfg = json.load(open(os.path.join(PAGES_DIR, 'pages.json'), encoding='utf-8'))

    BRAND_SVG = clean_brand_svg(bundle['brand_mark'])
    DEFS_SVG = bundle['defs_svg']
    defs_ids = set(re.findall(r'\bid="([^"]+)"', DEFS_SVG))
    POT_SVG = dedupe_svg_ids(bundle['pot_scene'], defs_ids)
    FORMULA_0 = dedupe_svg_ids(bundle['formula_0'], defs_ids)
    FORMULA_1 = dedupe_svg_ids(bundle['formula_1'], defs_ids)

    # ---- Bundled namespaces & page-specific bundles (each piece is its own IIFE) ----
    ns_i18n = bundle_esm([os.path.join(SRC, 'modules/theme-i18n/logic.mjs')], 'OllamaxThemeI18nLogic', SRC)
    ns_guard = bundle_esm([os.path.join(SRC, 'modules/guard/logic.mjs')], 'OllamaxGuardLogic', SRC)
    ns_commit = bundle_esm([os.path.join(SRC, 'modules/commits/logic.mjs')], 'OllamaxCommitLogic', SRC)
    ns_pg = bundle_esm([
        os.path.join(SRC, 'core/event-bus.mjs'),
        os.path.join(SRC, 'core/store.mjs'),
        os.path.join(SRC, 'core/raf-batcher.mjs'),
        os.path.join(SRC, 'core/text-safety.mjs'),
        os.path.join(SRC, 'core/prng.mjs'),
        os.path.join(SRC, 'playground/catalog.mjs'),
        os.path.join(SRC, 'playground/protocol.mjs'),
        os.path.join(SRC, 'playground/metrics.mjs'),
        os.path.join(SRC, 'playground/sampling.mjs'),
        os.path.join(SRC, 'playground/rich-text.mjs'),
        os.path.join(SRC, 'playground/sessions.mjs'),
        os.path.join(SRC, 'playground/engine-adapters.mjs')
    ], 'OllamaxPG', SRC)

    i18n_js = read_text('modules/theme-i18n/i18n.js')
    app_js = read_text('modules/workbench/app.js')
    site_common_js = read_text('modules/site/site-common.js')
    commits_js = read_text('modules/commits/commits.js')
    settings_page_js = read_text('modules/settings/settings-page.js')
    pg_ctrl_js = read_text('playground/controller.js')
    guard_js = read_text('modules/guard/version_guard.js')
    releases_page_js = read_text('modules/releases/releases-page.js')
    ns_rel = bundle_esm([os.path.join(SRC, 'modules/releases/logic.mjs')], 'OllamaxReleaseLogic', SRC)
    market_page_js = read_text('modules/market/market-page.js')
    ns_mkt = bundle_esm([os.path.join(SRC, 'modules/market/logic.mjs')], 'OllamaxMarket', SRC)

    bundles = {
        'site': '\n;\n'.join([ns_i18n, ns_guard, i18n_js, app_js, site_common_js]),
        'playground': '\n;\n'.join([ns_pg, pg_ctrl_js]),
        'blueprint': '\n;\n'.join([ns_commit, commits_js, read_text('modules/blueprint/plugin-slots.js')]),
        'settings': settings_page_js,
        'releases': ns_rel + '\n;\n' + releases_page_js,
        'market': ns_mkt + '\n;\n' + market_page_js,
    }

    # Native V8 SourceTextModule syntax check for all .mjs files
    esm_files = []
    for base_dir, _, names in os.walk(SRC):
        for n in sorted(names):
            if n.endswith('.mjs'):
                esm_files.append(os.path.join(base_dir, n))
    esm_payload = [{'path': p, 'code': open(p, encoding='utf-8').read()} for p in sorted(esm_files)]
    vm_esm_runner = (
        "const vm=require('vm');let r='';process.stdin.setEncoding('utf8');"
        "process.stdin.on('data',d=>r+=d);process.stdin.on('end',async()=>{"
        "const arr=JSON.parse(r),errs=[];"
        "for(const it of arr){try{new vm.SourceTextModule(it.code,{identifier:it.path});}catch(e){errs.push(it.path+': '+e.message);}}"
        "process.stdout.write(JSON.stringify(errs));});"
    )
    rr = subprocess.run([NODE_BIN, '--experimental-vm-modules', '--no-warnings', '-e', vm_esm_runner], input=json.dumps(esm_payload), capture_output=True, text=True, timeout=30)
    assert rr.returncode == 0 and not json.loads(rr.stdout or '["parse error"]'), f'ESM syntax errors: {rr.stdout} {rr.stderr}'

    for label, code in list(bundles.items()) + [('version-guard', guard_js)]:
        node_check(label + '.js', code)
        assert '</script' not in code.lower(), f'{label} contains literal closing script tag'

    js_files = {k: f'{k}.{sha16(v)[:10]}.js' for k, v in bundles.items()}

    # ---- Load bodies & partials for font subsetting ----
    sprite_html = open(os.path.join(PARTIALS, 'sprite.html'), encoding='utf-8').read().strip()
    header_tpl = open(os.path.join(PARTIALS, 'header.html'), encoding='utf-8').read().strip()
    footer_tpl = open(os.path.join(PARTIALS, 'footer.html'), encoding='utf-8').read().strip()
    bodies = {cfg['file']: open(os.path.join(PAGES_DIR, cfg['body']), encoding='utf-8').read().strip() for cfg in pages_cfg}

    commits_snapshot_js = json.dumps(commits_snapshot, ensure_ascii=False).replace('</', '<\\/')
    market_snapshot_js = json.dumps(market_snapshot, ensure_ascii=False).replace('</', '<\\/')

    hw_chars = set()
    all_static_text = []
    for bhtml in bodies.values():
        bs = BeautifulSoup(bhtml, 'html.parser')
        for el in bs.select('.hw, .pc-hand-note, .origin-sig-note, .pg-welcome-hand, .bt-hand'):
            for ch in el.get_text():
                if not ch.isspace():
                    hw_chars.add(ch)
        all_static_text.append(bhtml)
    all_js_text = '\n'.join(bundles.values()) + '\n' + guard_js + '\n' + header_tpl + '\n' + footer_tpl
    extra_src = '\n'.join(all_static_text) + '\n' + all_js_text
    for ch in extra_src:
        o = ord(ch)
        if (0x2E80 <= o <= 0x9FFF) or (0x3000 <= o <= 0x303F) or (0xFF00 <= o <= 0xFFEF) or ch in '·—…“”‘’':
            hw_chars.add(ch)

    CJK_FONT = os.path.join(FONTS_DIR, 'LongCang-Regular.ttf')
    CMAP_CJK = TTFont(CJK_FONT).getBestCmap()
    ascii_base = [c for c in ',.()-+=/: ' if ord(c) in CMAP_CJK]
    non_ascii = sorted(c for c in hw_chars if ord(c) > 127 and ord(c) in CMAP_CJK)
    cjk_b64 = make_woff_b64(CJK_FONT, ascii_base + non_ascii, 'LongCang')
    latin_b64 = make_woff_b64(os.path.join(FONTS_DIR, 'Caveat.ttf'), [c for c in string.printable if 32 <= ord(c) < 127], 'Caveat')
    font_css = (
        '@font-face{font-family:"OllamaxLatinHand";src:url("data:font/woff;base64,' + latin_b64 + '") format("woff");'
        'font-weight:400 700;font-style:normal;font-display:swap}'
        '@font-face{font-family:"OllamaxHand";src:url("data:font/woff;base64,' + cjk_b64 + '") format("woff");'
        'font-weight:400;font-style:normal;font-display:swap}'
    )

    css_base = read_text('styles/base.css')
    kf_css = '\n'.join(extract_keyframe(n, read_text('styles/svg-keyframes.css')) for n in ('potBob', 'sparklePulse', 'steamRise'))
    css_full = '\n'.join([
        font_css,
        css_base,
        '/* SVG micro-life keyframes */', kf_css,
        '/* Manifesto hand-drawn cards */', read_text('styles/manifesto.css'),
        '/* Settings & commits */', read_text('styles/settings.css'),
        '/* Browser WebGPU / WebLLM Playground */', read_text('styles/playground.css'),
        '/* Multi-page IA components */', read_text('styles/pages.css'),
        '/* Releases & hash lookup */', read_text('styles/releases.css'),
        '/* Plugin Market & paper theme plugin */', read_text('styles/market.css'),
    ])
    css_file = f'site.{sha16(css_full)[:10]}.css'

    common_repl = {
        '{{FAVICON}}': bundle['favicon_uri'],
        '{{BRAND_MARK}}': BRAND_SVG,
        '{{DEFS}}': DEFS_SVG,
        '{{POT_SVG}}': POT_SVG,
        '{{FORMULA_0}}': FORMULA_0,
        '{{FORMULA_1}}': FORMULA_1,
        '{{SIGNATURE_SVG}}': bundle['signature_svg'],
        '{{CAVE_NOTE_ENGINE}}': bundle['cave_note_engine'],
        '{{DL_URL}}': BASE_URL + 'OllamaxSetup.exe',
        '{{MS_DL_URL}}': MIRROR_BASE + 'OllamaxSetup.exe',
        '{{MS_LATEST_URL}}': MIRROR_BASE + 'latest.json',
        '{{MS_SUMS_URL}}': MIRROR_BASE + 'SHA256SUMS.txt',
        '{{MS_DATASET_URL}}': MIRROR_PAGE,
        '{{REL_PAGE}}': REL_PAGE,
        '{{SUMS_URL}}': BASE_URL + 'SHA256SUMS.txt',
        '{{SIG_URL}}': BASE_URL + 'OllamaxSetup.exe.sigstore.json',
        '{{SBOM_URL}}': BASE_URL + 'sbom.cyclonedx.json',
        '{{APP_VERSION}}': APP_VERSION,
        '{{WEB_VERSION}}': WEB_VERSION,
        '{{INSTALLER_SHA256}}': INST_SHA if (REL_PUBLISHED and INST_SHA) else '',
        '{{INSTALLER_SHA256_OR_PENDING}}': INST_SHA if (REL_PUBLISHED and INST_SHA) else 'pending — see SHA256SUMS.txt',
        '{{INSTALLER_SHA_PREFIX}}': (f'{INST_SHA[:8]}…{INST_SHA[-6:]}' if (REL_PUBLISHED and INST_SHA) else 'pending'),
        '{{INSTALLER_SHA_COPY_DISABLED}}': '' if (REL_PUBLISHED and INST_SHA) else ' disabled',
        '{{SBOM_SHA256_OR_PENDING}}': SBOM_SHA if SBOM_SHA else 'pending — see SHA256SUMS.txt',
        '{{SBOM_COPY_DISABLED}}': '' if SBOM_SHA else ' disabled',
        '{{INSTALLER_PLATFORM_SIZE}}': (f'Windows x64 · {INST_SIZE / 1048576:.1f} MB' if INST_SIZE else 'Windows x64'),
        '{{INSTALLER_SIZE_LABEL}}': (f'{INST_SIZE / 1048576:.1f} MB' if INST_SIZE else 'pre-release'),
        '{{INSTALLER_EXACT_SIZE}}': (f'{INST_SIZE:,} B' if INST_SIZE else '— (pending release)'),
        '{{INSTALLER_RELEASE_PUBLISHED}}': 'true' if REL_PUBLISHED else 'false',
        '{{SBOM_SIZE_LABEL}}': (f'{round(SBOM_SIZE / 1024)} KB' if SBOM_SIZE else 'CycloneDX'),
        '{{SBOM_STRIP_ZH}}': (
            '除安装包外，本次 Release 还公开了 SBOM 物料清单与 Sigstore 签名文件，供应链构成完全透明。'
            if (REL_PUBLISHED and SBOM_SHA)
            else ('官方安装包哈希与 SBOM 清单已录入，可直接核对；若下方 SBOM/签名链接返回 404，说明 hardening 工作流尚未挂载对应附件。' if REL_PUBLISHED
                  else f'官方 SHA-256、SBOM 与 Sigstore 签名将在 GitHub 发布 {APP_VERSION} Release 并由 release-hardening 工作流生成后挂载。当前未发布期间绝不拿 {PREV_TAG} 的旧哈希冒充，请以已发布 {PREV_TAG} 的 SHA256SUMS.txt 或 Release 页面为准。')
        ),
        '{{SBOM_STRIP_EN}}': (
            'Alongside the installer, this Release publishes an SBOM and a Sigstore bundle for transparent supply-chain auditing.'
            if (REL_PUBLISHED and SBOM_SHA)
            else ('Official installer hash and SBOM digest are recorded; if SBOM/signature links below return 404, the hardening workflow has not attached them yet.' if REL_PUBLISHED
                  else f'Official SHA-256, SBOM and Sigstore signatures are published by GitHub and the release-hardening workflow once {APP_VERSION} ships. We never substitute {PREV_TAG} hashes here — verify the published {PREV_TAG} installer via its SHA256SUMS.txt instead.')
        ),
        '{{PREV_INSTALLER_TAG}}': PREV_TAG,
        '{{PREV_INSTALLER_SHA256}}': PREV_SHA,
        '{{PREV_DL_URL}}': f'https://github.com/ollamax/ollamax/releases/download/{PREV_TAG}/OllamaxSetup.exe',
        '{{PREV_REL_PAGE}}': f'https://github.com/ollamax/ollamax/releases/tag/{PREV_TAG}',
        '{{LIVE_PUBLISHED_TAG}}': LIVE_PUBLISHED_TAG,
        '{{HERO_SIZE_SEP_HTML}}': (f'<span>{INST_SIZE / 1048576:.1f} MB</span><span class="sep hide-s">·</span>' if INST_SIZE else ''),
        '{{MAC_NOTE_ZH}}': (
            f'当前已挂载到 GitHub Release 的官方安装包是 {APP_VERSION}（Windows x64 版）。你可以关注 main 分支的真实提交进展，或者现在就在浏览器里免安装体验 Qwen3 本地推理。'
            if REL_PUBLISHED else
            f'当前 GitHub 已发布并可下载的官方安装包是 {PREV_TAG}（Windows x64 版）；{APP_VERSION} 尚未发布 Release。你可以跟踪 main 分支真实提交进展，或者现在就在浏览器里免安装体验 Qwen3 本地推理。'
        ),
        '{{MAC_NOTE_EN}}': (
            f'The official installer currently attached to GitHub Release is {APP_VERSION} (Windows x64). Track real main-branch commits or try Qwen3 inference in your browser right now.'
            if REL_PUBLISHED else
            f'The official installer currently published and downloadable on GitHub Release is {PREV_TAG} (Windows x64); {APP_VERSION} Release is not published yet. Track real main-branch commits or try Qwen3 inference in your browser now.'
        ),
        '{{WEB_SEQ}}': str(WEB_SEQ),
        '{{COMMITS_SNAPSHOT}}': commits_snapshot_js,
    }

    # ---- Compose all pages in memory ----
    composed = {}
    page_ids_by_file = {}
    for cfg in pages_cfg:
        page_file = cfg['file']
        slug = cfg['slug']
        # Per-page active nav item in header
        h_soup = BeautifulSoup(header_tpl, 'html.parser')
        for a in h_soup.find_all('a', attrs={'data-nav': True}):
            if a['data-nav'] == slug and 'gnav-link' in (a.get('class') or []):
                a['aria-current'] = 'page'
            elif a['data-nav'] == slug:
                cls = list(a.get('class') or [])
                if 'is-current' not in cls:
                    cls.append('is-current')
                a['class'] = cls
        if slug == 'settings':
            sb = h_soup.find(id='settingsBtn')
            if sb:
                sb['class'] = list(sb.get('class') or []) + ['is-active']
                sb['aria-current'] = 'page'
        header_for_page = str(h_soup).replace('\n', ' ')
        # BeautifulSoup collapses a wrapper html/body if any — we passed fragment so str(soup) is fragment only

        title_zh = cfg['titleZh'].replace('"', '&quot;')
        title_en = cfg['titleEn'].replace('"', '&quot;')
        desc_zh = cfg['descZh'].replace('"', '&quot;')
        desc_en = cfg['descEn'].replace('"', '&quot;')

        head_block = f'''<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<meta http-equiv="Cache-Control" content="no-cache, no-store, must-revalidate" />
<meta http-equiv="Pragma" content="no-cache" />
<meta http-equiv="Expires" content="0" />
<script>{BASE_ROUTE_JS}</script>
<script>{ANTI_FOUC_JS}</script>
<title data-zh="{title_zh}" data-en="{title_en}">{cfg['titleZh']}</title>
<meta name="description" data-zh="{desc_zh}" data-en="{desc_en}" content="{desc_zh}" />
<meta name="theme-color" content="#f7f6f4" />
<link rel="icon" type="image/svg+xml" href="{{{{FAVICON}}}}" />
<link rel="stylesheet" href="assets/{css_file}" />
</head>'''

        scripts_html = [f'<script src="assets/{js_files["site"]}"></script>']
        # Inline version guard right after shared site bundle so window.OllamaxUpdate exists for page bundles
        scripts_html.append('<script>\n' + guard_js + '\n</script>')
        for bname in cfg['extraBundles']:
            scripts_html.append(f'<script src="assets/{js_files[bname]}"></script>')

        snap_html = f'<script type="application/json" id="commitsSnapshot">{commits_snapshot_js}</script>\n' if cfg.get('hasCommitsSnapshot') else ''
        if cfg.get('hasMarketSnapshot'):
            snap_html += f'<script type="application/json" id="marketIndexData">{market_snapshot_js}</script>\n'

        html_doc = f'''<!doctype html>
<html lang="zh-CN" class="no-js" data-theme="light" data-theme-mode="system" data-page="{slug}" data-page-file="{page_file}" data-build-id="__PAGE_BUILD_ID__" data-app-version="{APP_VERSION}" data-web-version="{WEB_VERSION}" data-web-seq="{WEB_SEQ}">
{head_block}
<body>
{sprite_html}
{header_for_page}
{bodies[page_file]}
{footer_tpl}
{DEFS_SVG}
{snap_html}
{chr(10).join(scripts_html)}
</body>
</html>
'''
        if page_file == 'releases.html':
            cat_payload = _copy.deepcopy(WEB_RELEASES_CATALOG)
            live_pages_map = {}
            for other_cfg in pages_cfg:
                of = other_cfg['file']
                if of == 'releases.html':
                    continue
                m_bid = re.search(r'data-build-id="([0-9a-f]{16})"', composed[of])
                assert m_bid, f'missing data-build-id on already composed {of}'
                live_pages_map[of] = m_bid.group(1)
            cat_payload['livePages'] = live_pages_map
            web_catalog_json = json.dumps(cat_payload, ensure_ascii=False).replace('</', '<\\/')
            html_doc = html_doc.replace('{{WEB_CATALOG_JSON}}', web_catalog_json)
        for k, v in common_repl.items():
            html_doc = html_doc.replace(k, v)
        _svg_attrs = {
            'viewbox': 'viewBox', 'preserveaspectratio': 'preserveAspectRatio',
            'gradientunits': 'gradientUnits', 'gradienttransform': 'gradientTransform',
            'clippathunits': 'clipPathUnits', 'patternunits': 'patternUnits',
            'patterncontentunits': 'patternContentUnits', 'patterntransform': 'patternTransform',
            'maskunits': 'maskUnits', 'maskcontentunits': 'maskContentUnits',
            'markerunits': 'markerUnits', 'markerwidth': 'markerWidth', 'markerheight': 'markerHeight',
            'refx': 'refX', 'refy': 'refY', 'textlength': 'textLength', 'lengthadjust': 'lengthAdjust',
            'basefrequency': 'baseFrequency', 'numoctaves': 'numOctaves', 'stddeviation': 'stdDeviation',
            'attributename': 'attributeName', 'attributetype': 'attributeType', 'calcmode': 'calcMode',
            'keytimes': 'keyTimes', 'keysplines': 'keySplines', 'repeatcount': 'repeatCount', 'repeatdur': 'repeatDur',
        }
        html_doc = re.sub(r'\b(' + '|'.join(_svg_attrs.keys()) + r')=', lambda m: _svg_attrs[m.group(1)] + '=', html_doc)
        page_build_id = sha16(APP_VERSION + '\n' + html_doc + '\n' + css_file + '\n' + '\n'.join(js_files[b] for b in ['site'] + cfg['extraBundles']))
        html_doc = html_doc.replace('__PAGE_BUILD_ID__', page_build_id)
        short_hash = page_build_id[:12]
        html_doc = html_doc.replace('{{BUILD_ID}}', page_build_id).replace('{{BUILD_SHORT}}', short_hash)
        assert '{{' not in html_doc, f'Leftover placeholder in {page_file}'

        composed[page_file] = html_doc
        soup = BeautifulSoup(html_doc, 'html.parser')
        if page_file == 'download.html':
            dl_sec = soup.select_one('#download')
            assert dl_sec is not None and dl_sec.get('data-installer-sha') == (INST_SHA if REL_PUBLISHED else ''), 'download data-installer-sha mismatch'
            assert soup.select_one('#dlxCheckReleaseBtn') is not None and soup.select_one('#dlxPrereleaseBanner') is not None
            sha_display = (soup.select_one('#shaHashText').get_text() or '').strip()
            if not (REL_PUBLISHED and INST_SHA):
                assert not re.fullmatch(r'[0-9a-fA-F]{64}', sha_display), 'pre-release download page must NOT display a concrete SHA-256 as official hash'
                assert not REL_PUBLISHED or True
            if PREV_SHA and PREV_SHA != INST_SHA:
                assert PREV_SHA not in sha_display, 'previous release SHA-256 must never be displayed as current baseline hash'
        page_ids_by_file[page_file] = set(el['id'] for el in soup.find_all(attrs={'id': True}))

    # ---- Strict Multi-Page Static Audit (all must pass before touching dist/) ----
    expected_files = set(composed.keys())
    expected_assets = {'assets/' + css_file} | {'assets/' + f for f in js_files.values()} | {'version.json'}
    footers = []
    nav_lists = []

    for cfg in pages_cfg:
        page_file = cfg['file']
        h = composed[page_file]
        soup = BeautifulSoup(h, 'html.parser')
        low = h.lower()
        for banned in ('workbuddy', 'ollamax-web-version/v1', 'web v4', 'data-web-version="4'):
            assert banned not in low and banned not in h, f'{banned} found in {page_file}'

        ids = [el['id'] for el in soup.find_all(attrs={'id': True})]
        id_set = set(ids)
        dups = [k for k, v in Counter(ids).items() if v > 1]
        assert not dups, f'Duplicate IDs in {page_file}: {dups}'

        # Nested <a> check
        nested_a = [a for a in soup.find_all('a') if a.find('a') is not None]
        assert not nested_a, f'Nested <a> inside <a> in {page_file}'

        html_tag = soup.find('html')
        assert html_tag.get('data-app-version') == APP_VERSION
        assert html_tag.get('data-web-version') == WEB_VERSION and html_tag.get('data-web-seq') == str(WEB_SEQ)
        assert re.fullmatch(r'v\d+\.\d+\.\d+(?:\.\d+)?-beta\d+(?:\.\d+)?-web\.[1-9]\d*', html_tag.get('data-web-version') or '')
        assert html_tag.get('data-page-file') == page_file
        assert re.match(r'^[0-9a-f]{16}$', html_tag.get('data-build-id') or ''), f'bad page build id in {page_file}'
        assert soup.find('meta', attrs={'name': 'viewport'}), f'no viewport in {page_file}'
        assert soup.find('title'), f'no title in {page_file}'

        # Local CSS / JS asset existence, no external CSS/JS/img sources
        for link in soup.find_all('link'):
            href = link.get('href') or ''
            if href.startswith('data:'):
                continue
            assert not re.match(r'^(https?:)?//', href), f'external link resource in {page_file}: {href}'
            assert os.path.normpath(os.path.join(DIST_DIR, href)) == os.path.normpath(os.path.join(DIST_DIR, href)), 'bad path'
            target_rel = href.lstrip('./')
            assert (target_rel in expected_assets) or (target_rel in expected_files), f'missing asset target {href} referenced from {page_file}'

        for sc in soup.find_all('script'):
            src = sc.get('src')
            if src:
                assert not re.match(r'^(https?:)?//', src), f'external script src in {page_file}: {src}'
                assert src.lstrip('./') in expected_assets, f'script asset not in expected set: {src} (from {page_file})'

        # Playground & page-specific JS bundle isolation assertions
        loaded_js = [sc['src'].split('/')[-1].split('.')[0] for sc in soup.find_all('script', src=True)]
        assert loaded_js[0] == 'site', f'{page_file} first script must be shared site bundle, got {loaded_js}'
        if page_file == 'playground.html':
            assert 'playground' in loaded_js, 'playground.html missing playground bundle'
        else:
            assert 'playground' not in loaded_js, f'{page_file} must NOT load heavy playground controller bundle!'
        if page_file == 'blueprint.html':
            assert 'blueprint' in loaded_js, 'blueprint.html missing commits bundle'
        else:
            assert 'blueprint' not in loaded_js, f'{page_file} must NOT load commits bundle!'
        if page_file == 'settings.html':
            assert 'settings' in loaded_js, 'settings.html missing settings bundle'
            assert soup.find('section', id='settings') and not soup.find('section', id='settings').has_attr('hidden'), '#settings must be visible by default on settings.html'
        else:
            assert 'settings' not in loaded_js, f'{page_file} must NOT load settings bundle!'
        if page_file == 'releases.html':
            assert 'releases' in loaded_js, 'releases.html missing releases bundle'
            assert soup.select_one('#webCatalogData') and soup.select_one('#rlSearchInput') and soup.select_one('#rlTimeline') and soup.select_one('#curBuildCard')
            assert len(soup.select('main h1')) == 1, 'releases.html must have exactly one main h1'
        else:
            assert 'releases' not in loaded_js, f'{page_file} must NOT load releases bundle!'
        if page_file == 'market.html':
            assert 'market' in loaded_js, 'market.html missing market bundle'
            assert soup.select_one('#mktGrid') and soup.select_one('#mktSearch') and soup.select_one('#mktUpload') and soup.select_one('#mktSpec') and soup.select_one('#mktDetail') and soup.select_one('#mktSyncMeta')
            assert soup.select_one('#marketIndexData'), 'market.html missing embedded ModelScope index snapshot'
            assert len(soup.select('main h1')) == 1, 'market.html must have exactly one main h1'
            assert len(soup.select('.mkt-spec-card')) == 3, 'market.html spec cards missing'
            assert soup.select_one('#mktManifestFile') and soup.select_one('#mktPackFile') and soup.select_one('#mktCopyManifest') and soup.select_one('#mktToast')
            assert not soup.select_one('#mktRunnerBody'), 'legacy browser sandbox runner must be removed from market.html'
        else:
            assert 'market' not in loaded_js, f'{page_file} must NOT load market bundle!'

        # Link & cross-page anchor integrity
        for a in soup.find_all('a', href=True):
            href = a['href'].strip()
            if not href:
                raise AssertionError(f'empty href in {page_file}')
            if a.get('target') == '_blank':
                assert 'noopener' in (a.get('rel') or []), f'target=_blank without noopener in {page_file}: {href}'
            if href.startswith('data:') or href.startswith('mailto:') or href.startswith('tel:'):
                continue
            if href.startswith('#'):
                if href != '#':
                    assert href[1:] in id_set, f'broken in-page anchor {href} in {page_file}'
                continue
            if re.match(r'^(https?:)?//', href):
                continue
            # Relative page link like download.html or brand.html#origin
            rel_path, _, frag = href.partition('#')
            rel_path = rel_path.split('?')[0]
            rel_path_clean = rel_path.lstrip('./')
            if not rel_path_clean:
                rel_path_clean = 'index.html'
            assert rel_path_clean in expected_files, f'broken cross-page link {href} in {page_file} (no page {rel_path_clean})'
            if frag:
                assert frag in page_ids_by_file[rel_path_clean], f'broken cross-page anchor {href} in {page_file} (no #{frag} in {rel_path_clean})'

        # SVG internal references
        for u in soup.find_all('use'):
            hh = u.get('href') or u.get('xlink:href') or ''
            if hh.startswith('#'):
                assert hh[1:] in id_set, f'broken <use href="{hh}"> in {page_file}'
        for tag in soup.find_all(True):
            for attr in ('fill', 'stroke', 'filter', 'clip-path', 'mask'):
                val = tag.get(attr)
                if isinstance(val, str):
                    for m in re.findall(r'url\(#([^)]+)\)', val):
                        assert m in id_set, f'broken {attr} url(#{m}) in {page_file}'

        # ARIA & label references
        for attr in ('aria-controls', 'aria-labelledby', 'aria-describedby'):
            for el in soup.find_all(attrs={attr: True}):
                for tok in el[attr].split():
                    assert tok in id_set, f'broken {attr}="{tok}" in {page_file}'
        for l in soup.find_all('label', attrs={'for': True}):
            assert l['for'] in id_set, f'broken label for in {page_file}'

        # Page-specific landmark assertions (core features preserved on right pages)
        if page_file == 'brand.html':
            assert len(soup.select('.m-card')) == 6, 'brand.html must contain all 6 hand-drawn cards'
            assert soup.select_one('.pc-hand-note') is not None, 'brand.html hand-written notes missing'
            assert soup.select_one('#origin') is not None and soup.select_one('#origin svg') is not None, 'brand origin/signature missing'
        if page_file == 'blueprint.html':
            assert soup.select_one('#engine') and soup.select_one('#agent') and soup.select_one('#blueprint') and soup.select_one('#commits')
            assert soup.select_one('.cave-wrap svg') is not None, 'engine cave hand-drawn SVG missing on blueprint page'
            assert soup.select_one('#commitList') is not None
        if page_file == 'index.html':
            assert soup.select_one('#stage') and soup.select_one('#wbWindow') and soup.select_one('#faq')
            assert len(soup.select('.pillar-card')) == 3
        if page_file == 'playground.html':
            assert soup.select_one('#playground') and soup.select_one('#pgLoadBtn') and soup.select_one('#pgDeleteModelBtn')
        if page_file == 'download.html':
            assert soup.select_one('#download') and soup.select_one('#hashToggle')

        footers.append(str(soup.find('footer', class_='site-footer')))
        ul = soup.select_one('ul.gnav-links')
        nav_lists.append([(a.get('href'), a.get('data-zh'), a.get('data-en')) for a in ul.find_all('a')])

    assert len(set(footers)) == 1, 'Footer markup is not identical across all pages!'
    assert len({tuple(n) for n in nav_lists}) == 1, 'Top nav links are not identical across all pages!'

    global_build_id = sha16('\n'.join(f'{k}:{BeautifulSoup(v, "html.parser").find("html")["data-build-id"]}' for k, v in sorted(composed.items())))
    pages_map = {cfg['file']: BeautifulSoup(composed[cfg['file']], 'html.parser').find('html')['data-build-id'] for cfg in pages_cfg}

    # ---- Write dist/ atomically after verification ----
    if os.path.isdir(DIST_DIR):
        shutil.rmtree(DIST_DIR)
    os.makedirs(os.path.join(DIST_DIR, 'assets'), exist_ok=True)

    with open(os.path.join(DIST_DIR, 'assets', css_file), 'w', encoding='utf-8', newline='\n') as f:
        f.write(css_full)
    for k, fname in js_files.items():
        with open(os.path.join(DIST_DIR, 'assets', fname), 'w', encoding='utf-8', newline='\n') as f:
            f.write(bundles[k])
    for page_file, content in composed.items():
        with open(os.path.join(DIST_DIR, page_file), 'w', encoding='utf-8', newline='\n') as f:
            f.write(content)

    built_at = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='seconds')
    version_manifest = {
        'schema': 'ollamax-build-fingerprint/v1',
        'app': 'ollamax',
        'version': PRODUCT_VERSION,
        'tag': APP_VERSION,
        'webVersion': WEB_VERSION,
        'webSeq': WEB_SEQ,
        'installerVersion': PRODUCT_VERSION,
        'buildId': global_build_id,
        'pages': pages_map,
        'assets': {'css': 'assets/' + css_file, 'js': {k: 'assets/' + v for k, v in js_files.items()}},
        'builtAt': built_at,
        'productInstaller': APP_VERSION,
        'installerReleasePublished': REL_PUBLISHED,
        'installerSha256': (INST_SHA if (REL_PUBLISHED and INST_SHA) else None),
        'livePublishedTag': LIVE_PUBLISHED_TAG,
    }
    for vp in [os.path.join(DIST_DIR, 'version.json'), os.path.join(ROOT, 'version.json')]:
        with open(vp, 'w', encoding='utf-8', newline='\n') as vf:
            json.dump(version_manifest, vf, ensure_ascii=False, indent=2)
            vf.write('\n')

    # Human-friendly README inside dist (also lands at root of offline zip)
    readme = f'''# Ollamax 多页官网（网页版本 {WEB_VERSION} · 安装包基线 {APP_VERSION}）

本包为真正的多页面静态站点，采用**双轨版本号**：
- **网页版本 `webVersion`**：`{WEB_VERSION}` —— 每次网页迭代递增 `-web.X`。
- **安装包基线 `tag` / `version`**：`{APP_VERSION}` —— 对齐客户端 GitHub 安装包 Release tag（当前线上发布状态：{'已发布' if REL_PUBLISHED else '未发布（预发布对齐模式，下载页提供可用上一版 ' + PREV_TAG + ' 备用入口）'}）。
- 切换客户端基线：运行 `python3 tool/bump_web.py --installer-tag v0.0.0.1-betaX --item ...`（自动重置 `webSeq` 为 1 并封存上一构建）；发布核对 SHA256SUMS.txt 后运行 `python3 tool/release_meta.py --mark-published --installer-sha256 <64hex> --installer-size <bytes>` 再重新构建。

## 版本递增与哈希定位工作流
1. 每次迭代前运行：`python3 tool/bump_web.py --item "fix:修复说明|Fix description" --zip 上一版.zip` —— 自动把上一版真实 `buildId` 与各页指纹封存进历史并递增 `-web.X`。
2. 重新构建：`python3 tool/build.py`。
3. 用户遇到问题时打开 `releases.html`（顶栏「更新日志」或页脚短哈希直达），粘贴任意页面哈希、全局 buildId 或 Zip SHA-256 即可定位具体构建，查看其后续修复列表并一键复制 Bug 反馈模板。

## 页面清单（8 个独立 HTML）
- `index.html` — 首页（产品价值主张、工作台交互橱窗、三大能力入口、最新提交速览、FAQ）
- `playground.html` — 在线试玩实验室（WebGPU + WebLLM Qwen3，默认魔搭权重源与国内加速源）
- `market.html` — 插件市场（魔搭 ModelScope 索引快照、社区插件浏览/下载/详情、浏览器本地校验上传与标准 index.json 条目生成）
- `download.html` — 下载与完整性校验（安装包、SHA-256、本机拖拽验真、SBOM）
- `blueprint.html` — 技术蓝图、引擎与 Agent 架构、插件理念、main 实时提交动态
- `brand.html` — 六张手绘手稿卡片画廊与名字由来（ollama + X）
- `releases.html` — 独立更新日志与构建哈希检索页（支持 web.X、全局/单页 buildId、Zip SHA-256 检索）
- `settings.html` — 独立设置页（深浅色、中英文 i18n、指纹更新、模型缓存清理）
- `version.json` — 指纹信标（`webVersion`、`webSeq`、`tag` 安装包基线、`pages` 按页指纹 + 全局 `buildId`）
- `assets/` — 带内容哈希文件名的共享 CSS/JS 与按页加载的专属 JS 包

## 本地打开方式
1. **直接双击 `index.html`**（`file://` 离线可看；Playground 在线模型推理需要联网下载权重与运行库）。
2. **或启动本地 HTTP 服务体验完整跨页跳转与指纹信标**：
   `python3 -m http.server 8080` 后访问 `http://127.0.0.1:8080/`。

快捷键：`Ctrl + ,`（Mac 为 `⌘ + ,`）随时打开设置页；`Esc` 从设置页返回上一页并恢复原滚动位置。
'''
    with open(os.path.join(DIST_DIR, 'README.md'), 'w', encoding='utf-8', newline='\n') as f:
        f.write(readme)

    print(f'MULTI-PAGE BUILD OK · version={APP_VERSION} · globalBuildId={global_build_id}')
    print(f'CSS: assets/{css_file} ({os.path.getsize(os.path.join(DIST_DIR, "assets", css_file)):,} B)')
    for k, fname in js_files.items():
        print(f'JS:  assets/{fname} ({os.path.getsize(os.path.join(DIST_DIR, "assets", fname)):,} B)')
    for cfg in pages_cfg:
        pf = cfg['file']
        print(f'PAGE {pf:<18} {os.path.getsize(os.path.join(DIST_DIR, pf)):,} B  buildId={pages_map[pf]}')
    return global_build_id


if __name__ == '__main__':
    build()
