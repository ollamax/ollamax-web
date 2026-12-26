#!/usr/bin/env python3
"""
Ollamax Web · Deterministic Modular -> Single-File Builder
Reads ONLY src/ + fonts; bundles pure .mjs namespaces via bundle_esm.py, runs node --check
on every script block, subsets hand-lettered fonts, emits self-contained HTML + version.json.
Usage: python3 tool/build.py
"""
import base64
import datetime
import hashlib
import io
import json
import os
import re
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
FONTS_DIR = os.path.join(ROOT, '.build', 'fonts')
OUT_PATH = os.path.join(ROOT, 'ollamax-web-preview-latest.html')
VM_PATH = os.path.join(ROOT, 'version.json')
BUILD_DIR = os.path.join(ROOT, '.build', 'v6')
os.makedirs(BUILD_DIR, exist_ok=True)

sys.path.insert(0, os.path.join(HERE, 'lib'))
from bundle_esm import bundle_esm  # noqa: E402

NODE_BIN = os.environ.get('OLLAMAX_NODE') or 'node'

APP_VERSION = 'v0.0.0.1-beta1'
PRODUCT_VERSION = APP_VERSION.lstrip('v')
RELEASE_TAG = APP_VERSION
BASE_URL = f'https://github.com/ollamax/ollamax/releases/download/{RELEASE_TAG}/'
REL_PAGE = f'https://github.com/ollamax/ollamax/releases/tag/{RELEASE_TAG}'


def read_text(rel):
    return open(os.path.join(SRC, rel), encoding='utf-8').read()


def node_check(label, code):
    p = os.path.join(BUILD_DIR, 'check_' + re.sub(r'[^a-zA-Z0-9_.-]', '_', label))
    with open(p, 'w', encoding='utf-8') as f:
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


def main():
    bundle = json.load(open(os.path.join(DATA, 'assets_bundle.json'), encoding='utf-8'))
    commits_snapshot = json.load(open(os.path.join(DATA, 'commits_snapshot.json'), encoding='utf-8'))

    BRAND_SVG = clean_brand_svg(bundle['brand_mark'])
    DEFS_SVG = bundle['defs_svg']
    defs_soup = BeautifulSoup(DEFS_SVG, 'html.parser')
    defs_ids = set(el['id'] for el in defs_soup.find_all(attrs={'id': True}))

    POT_SVG = dedupe_svg_ids(bundle['pot_scene'], defs_ids)
    FORMULA_0 = dedupe_svg_ids(bundle['formula_0'], defs_ids)
    FORMULA_1 = dedupe_svg_ids(bundle['formula_1'], defs_ids)

    # ---- CSS ----
    css_base = read_text('styles/base.css')
    kf_css = '\n'.join(extract_keyframe(n, read_text('styles/svg-keyframes.css')) for n in ('potBob', 'sparklePulse', 'steamRise'))
    manifesto_css = read_text('styles/manifesto.css')
    sc_css = read_text('styles/settings.css')
    pg_css = read_text('styles/playground.css')
    css_full = '\n'.join([
        css_base,
        '/* SVG micro-life keyframes */', kf_css,
        '/* Manifesto hand-drawn cards */', manifesto_css,
        '/* Settings & commits */', sc_css,
        '/* Browser WebGPU / WebLLM Playground */', pg_css
    ])

    # ---- Bundled pure ESM namespaces (must precede browser controllers) ----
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
        os.path.join(SRC, 'playground/engine-adapters.mjs')
    ], 'OllamaxPG', SRC)

    i18n_js = read_text('modules/theme-i18n/i18n.js')
    app_js = read_text('modules/workbench/app.js')
    commits_js = read_text('modules/commits/commits.js')
    settings_js = read_text('modules/settings/settings.js')
    pg_ctrl_js = read_text('playground/controller.js')
    guard_js = read_text('modules/guard/version_guard.js')

    all_scripts = [
        ('ns-i18n', ns_i18n),
        ('ns-guard', ns_guard),
        ('ns-commit', ns_commit),
        ('ns-pg', ns_pg),
        ('i18n.js', i18n_js),
        ('app.js', app_js),
        ('commits.js', commits_js),
        ('settings.js', settings_js),
        ('playground-controller.js', pg_ctrl_js),
        ('version-guard.js', guard_js)
    ]
    # Native .mjs syntax validation via V8 SourceTextModule (catches duplicate export, invalid module syntax)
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
    assert rr.returncode == 0, f'ESM vm runner crashed: {rr.stderr}'
    esm_errs = json.loads(rr.stdout or '[]')
    assert not esm_errs, 'Native ESM syntax errors found:\n' + '\n'.join(esm_errs)
    print(f'V8 SourceTextModule native ESM check passed for {len(esm_files)} .mjs source files')

    for label, code in all_scripts:
        node_check(label + '.js', code)
    print(f'Node --check passed for all {len(all_scripts)} inline script modules')

    # Safety: never emit literal closing script inside inline code (breaks HTML parser)
    for label, code in all_scripts:
        assert '</script' not in code.lower(), f'{label} contains literal </script>'

    tpl = read_text('template.html')
    commits_snapshot_js = json.dumps(commits_snapshot, ensure_ascii=False).replace('</', '<\\/')
    font_placeholder = '__FONT_FACE_DATA__'

    replacements = {
        '{{FAVICON}}': bundle['favicon_uri'],
        '{{CSS}}': css_full,
        '{{JS}}': '\n</script>\n<script>\n'.join([
            ns_i18n, ns_guard, ns_commit, ns_pg,
            i18n_js, app_js, commits_js, settings_js, pg_ctrl_js
        ]),
        '{{BRAND_MARK}}': BRAND_SVG,
        '{{DEFS}}': DEFS_SVG,
        '{{POT_SVG}}': POT_SVG,
        '{{FORMULA_0}}': FORMULA_0,
        '{{FORMULA_1}}': FORMULA_1,
        '{{SIGNATURE_SVG}}': bundle['signature_svg'],
        '{{CAVE_NOTE_ENGINE}}': bundle['cave_note_engine'],
        '{{DL_URL}}': BASE_URL + 'OllamaxSetup.exe',
        '{{REL_PAGE}}': REL_PAGE,
        '{{SUMS_URL}}': BASE_URL + 'SHA256SUMS.txt',
        '{{SIG_URL}}': BASE_URL + 'OllamaxSetup.exe.sigstore.json',
        '{{SBOM_URL}}': BASE_URL + 'sbom.cyclonedx.json',
        '{{FONT_FACE}}': font_placeholder,
    }

    html = tpl
    for k, v in replacements.items():
        assert k in html, 'Missing placeholder in template: ' + k
        html = html.replace(k, v)

    fingerprint_src = '\n---\n'.join([
        APP_VERSION, tpl, css_full, ns_i18n, ns_guard, ns_commit, ns_pg,
        i18n_js, app_js, commits_js, settings_js, pg_ctrl_js, guard_js,
        BRAND_SVG, commits_snapshot_js
    ])
    BUILD_ID = hashlib.sha256(fingerprint_src.encode('utf-8')).hexdigest()[:16]
    short_hash = BUILD_ID[:12]

    guard_tag = '\n<script>\n' + guard_js + '\n</script>\n</body>'
    assert html.count('</body>') == 1
    html = html.replace('</body>', guard_tag, 1)
    html = html.replace('{{APP_VERSION}}', APP_VERSION).replace('{{BUILD_ID}}', BUILD_ID).replace('{{BUILD_SHORT}}', short_hash)
    html = html.replace('{{COMMITS_SNAPSHOT}}', commits_snapshot_js)
    assert '{{' not in html, 'Leftover {{ placeholder!'

    # ---- Font subsetting ----
    soup = BeautifulSoup(html, 'html.parser')
    hw_chars = set()
    for el in soup.select('.hw, .pc-hand-note, .origin-sig-note, .pg-welcome-hand'):
        for ch in el.get_text():
            if not ch.isspace():
                hw_chars.add(ch)

    extra_src = html + '\n' + '\n'.join([i18n_js, app_js, commits_js, settings_js, guard_js, pg_ctrl_js])
    for ch in extra_src:
        o = ord(ch)
        if (0x2E80 <= o <= 0x9FFF) or (0x3000 <= o <= 0x303F) or (0xFF00 <= o <= 0xFFEF) or ch in '·—…“”‘’':
            hw_chars.add(ch)

    CJK_FONT = os.path.join(FONTS_DIR, 'LongCang-Regular.ttf')
    CMAP_CJK = TTFont(CJK_FONT).getBestCmap()
    ascii_base = [c for c in ',.()-+=/: ' if ord(c) in CMAP_CJK]
    non_ascii = sorted(c for c in hw_chars if ord(c) > 127 and ord(c) in CMAP_CJK)
    print('HW+site CJK supported unique chars:', len(non_ascii))

    def make_woff_b64(font_path, chars, label):
        font = TTFont(font_path)
        cmap = font.getBestCmap()
        miss = [c for c in chars if ord(c) not in cmap]
        assert not miss, f'{label} lacks chars: {miss}'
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
        print(label, 'woff size:', len(data), 'bytes')
        return base64.b64encode(data).decode('ascii')

    cjk_b64 = make_woff_b64(CJK_FONT, ascii_base + non_ascii, 'LongCang')
    latin_b64 = make_woff_b64(os.path.join(FONTS_DIR, 'Caveat.ttf'), [c for c in string.printable if 32 <= ord(c) < 127], 'Caveat')

    font_css = (
        '@font-face{font-family:"OllamaxLatinHand";src:url("data:font/woff;base64,' + latin_b64 + '") format("woff");'
        'font-weight:400 700;font-style:normal;font-display:block}'
        '@font-face{font-family:"OllamaxHand";src:url("data:font/woff;base64,' + cjk_b64 + '") format("woff");'
        'font-weight:400;font-style:normal;font-display:block}'
    )
    assert font_placeholder in html
    html = html.replace(font_placeholder, font_css)

    # ---- Static integrity audit ----
    soup2 = BeautifulSoup(html, 'html.parser')
    ids = [el['id'] for el in soup2.find_all(attrs={'id': True})]
    dups = [k for k, v in Counter(ids).items() if v > 1]
    assert not dups, 'Duplicate IDs found: ' + repr(dups)
    id_set = set(ids)

    bad_hrefs = [a['href'] for a in soup2.find_all('a', href=True) if a['href'].startswith('#') and a['href'][1:] not in id_set]
    assert not bad_hrefs, 'Broken anchor hrefs: ' + repr(bad_hrefs)

    bad_refs = []
    for u in soup2.find_all('use'):
        h = u.get('href') or u.get('xlink:href')
        if h and h.startswith('#') and h[1:] not in id_set:
            bad_refs.append('use:' + h)
    for tag in soup2.find_all(True):
        for attr in ('fill', 'stroke', 'filter', 'clip-path', 'mask'):
            val = tag.get(attr)
            if isinstance(val, str):
                for m in re.findall(r'url\(#([^)]+)\)', val):
                    if m not in id_set:
                        bad_refs.append(f'{attr}:{m}')
    assert not bad_refs, 'Broken SVG references: ' + repr(bad_refs)

    bad_aria = [el['aria-controls'] for el in soup2.find_all(attrs={'aria-controls': True}) if el['aria-controls'] not in id_set]
    assert not bad_aria, 'Broken aria-controls: ' + repr(bad_aria)

    assert not [s for s in soup2.find_all('script') if s.get('src')], 'External scripts present!'
    assert not [l for l in soup2.find_all('link') if l.get('href') and not l['href'].startswith('data:')], 'External links present!'
    assert not [i for i in soup2.find_all('img') if i.get('src') and not i['src'].startswith('data:')], 'External images present!'

    low = html.lower()
    assert 'workbuddy' not in low, 'WorkBuddy analytics string found!'
    assert 'data-web-version' not in html, 'Old data-web-version must be abolished!'
    assert 'Web v' not in html, 'Independent Web v label must be abolished!'
    assert 'ollamax-web-version/v1' not in html, 'Old web version schema must be abolished!'

    with open(OUT_PATH, 'w', encoding='utf-8') as f:
        f.write(html)

    built_at = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='seconds')
    version_manifest = {
        'schema': 'ollamax-build-fingerprint/v1',
        'app': 'ollamax',
        'version': PRODUCT_VERSION,
        'tag': APP_VERSION,
        'buildId': BUILD_ID,
        'builtAt': built_at,
        'productInstaller': APP_VERSION,
    }
    with open(VM_PATH, 'w', encoding='utf-8') as vf:
        json.dump(version_manifest, vf, ensure_ascii=False, indent=2)
        vf.write('\n')

    print('BUILD_ID:', BUILD_ID, 'APP_VERSION:', APP_VERSION)
    print('WROTE:', OUT_PATH, os.path.getsize(OUT_PATH), 'bytes')
    return BUILD_ID


if __name__ == '__main__':
    main()
