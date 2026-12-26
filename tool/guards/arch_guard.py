"""
Guard 3 · Architecture Decoupling, Mock Isolation, XSS & Privacy Guard
Verifies source-level invariants in src/ AND built multi-page output (local assets allowed, external scripts forbidden).
"""
import os
import re
from bs4 import BeautifulSoup

PURE_MODULES = [
    'src/core/event-bus.mjs',
    'src/core/prng.mjs',
    'src/core/raf-batcher.mjs',
    'src/core/store.mjs',
    'src/core/text-safety.mjs',
    'src/playground/catalog.mjs',
    'src/playground/protocol.mjs',
    'src/playground/metrics.mjs',
    'src/playground/sampling.mjs',
    'src/playground/rich-text.mjs',
    'src/playground/sessions.mjs',
    'src/modules/guard/logic.mjs',
    'src/modules/commits/logic.mjs',
    'src/modules/theme-i18n/logic.mjs',
    'src/modules/releases/logic.mjs',
    'src/modules/market/logic.mjs',
]


def _source_invariants(root_dir):
    failures = []
    ctrl = open(os.path.join(root_dir, 'src/playground/controller.js'), encoding='utf-8').read()
    adapters = open(os.path.join(root_dir, 'src/playground/engine-adapters.mjs'), encoding='utf-8').read()

    for rel in PURE_MODULES:
        src = open(os.path.join(root_dir, rel), encoding='utf-8').read()
        clean = re.sub(r'/\*[\s\S]*?\*/|//[^\n]*', '', src)
        for forbidden in ('document.', 'window.', 'localStorage', 'sessionStorage', 'HTMLElement', 'XMLHttpRequest'):
            if forbidden in clean:
                failures.append(f'pure module {rel} references browser-only {forbidden}')
        if 'import(' in clean:
            failures.append(f'pure module {rel} performs dynamic runtime import()')

    if '@mlc-ai/web-llm' in ctrl or 'jsdelivr' in ctrl or 'unpkg' in ctrl:
        failures.append('controller.js bypasses adapter layer with direct CDN URL reference')

    if 'window.OllamaxPlayground' not in ctrl:
        failures.append('window.OllamaxPlayground API missing')
    gate_fn = ctrl.find('function testHooksAllowed()')
    mock_idx = ctrl.find('api.__enableMockForTests = function')
    if gate_fn == -1 or mock_idx == -1:
        failures.append('testHooksAllowed or api.__enableMockForTests missing')
    else:
        if 'pgtest=1' not in ctrl[gate_fn:gate_fn + 300] and '__OLLAMAX_TEST_HOOKS__' not in ctrl[gate_fn:gate_fn + 300]:
            failures.append('testHooksAllowed does not check explicit pgtest query flag or test hook flag')
        mock_head = ctrl[mock_idx:mock_idx + 200]
        if 'testHooksAllowed()' not in mock_head or 'return false' not in mock_head:
            failures.append('api.__enableMockForTests does not refuse (return false) when testHooksAllowed() is false')
    if '模拟引擎生成的测试回答' in adapters.split('export function createMockAdapter')[0]:
        failures.append('production engine adapters contain canned mock reply text (fabrication risk!)')

    del_idx = adapters.find('async function deleteCache(targetModelId')
    del_block = adapters[del_idx:del_idx + 3200]
    if "indexOf('webllm')" not in del_block:
        failures.append('deleteCache sweep is not restricted to webllm* cache domain names!')
    if 'localStorage.clear()' in ctrl:
        failures.append('controller calls localStorage.clear() (would wipe theme/i18n/fingerprint settings!)')

    if 'confirmModelArmed' not in ctrl or 'confirmClearArmed' not in ctrl:
        failures.append('two-stage confirmation flags missing from destructive actions')

    ctrl_clean = re.sub(r'/\*[\s\S]*?\*/|//[^\n]*', '', ctrl)
    if 'innerHTML' in ctrl_clean or 'outerHTML' in ctrl_clean or 'insertAdjacentHTML' in ctrl_clean:
        failures.append('controller.js uses HTML string injection API — DOM must be built via createElement/textContent only')

    rel_page_path = os.path.join(root_dir, 'src/modules/releases/releases-page.js')
    if os.path.isfile(rel_page_path):
        rel_clean = re.sub(r'/\*[\s\S]*?\*/|//[^\n]*', '', open(rel_page_path, encoding='utf-8').read())
        for bad_api in ('innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write'):
            if bad_api in rel_clean:
                failures.append(f'releases-page.js uses HTML string injection API {bad_api} — DOM must use createElement/textContent')
    for mkt_rel in ('src/modules/market/market-page.js',):
        mkt_path = os.path.join(root_dir, mkt_rel)
        if os.path.isfile(mkt_path):
            mkt_clean = re.sub(r'/\*[\s\S]*?\*/|//[^\n]*', '', open(mkt_path, encoding='utf-8').read())
            for bad_api in ('innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write'):
                if bad_api in mkt_clean:
                    failures.append(f'{os.path.basename(mkt_rel)} uses HTML string injection API {bad_api} — DOM must use createElement/textContent')
            if mkt_rel.endswith('market-page.js') and ('fetch(' in mkt_clean or 'XMLHttpRequest' in mkt_clean):
                failures.append('market-page.js performs runtime network requests — the ModelScope snapshot must be embedded at build time (CORS-safe, offline-safe)')
    if re.search(r'\beval\s*\(', ctrl_clean) or 'new Function(' in ctrl_clean:
        failures.append('controller.js uses eval( or new Function(')

    if "credentials: 'omit'" not in adapters:
        failures.append('fetch requests do not omit cookies (credentials: omit missing)')

    mod_dir = os.path.join(root_dir, 'src/modules')
    for base_dir, _, names in os.walk(mod_dir):
        for n in names:
            if n.endswith(('.js', '.mjs')):
                txt = open(os.path.join(base_dir, n), encoding='utf-8').read()
                clean = re.sub(r'/\*[\s\S]*?\*/|//[^\n]*', '', txt)
                if 'localStorage.clear()' in clean:
                    failures.append(f'authored module {n} calls localStorage.clear()')
                if re.search(r'\beval\s*\(', clean) or 'new Function(' in clean:
                    failures.append(f'authored module {n} uses eval( or new Function(')
    return failures


def check(html_text, root_dir, soup=None, site_root=None, skip_source=False):
    failures = [] if skip_source else _source_invariants(root_dir)
    if soup is None:
        soup = BeautifulSoup(html_text, 'lxml')
    if site_root is None:
        cand = os.path.join(root_dir, 'dist')
        if os.path.isdir(cand):
            site_root = cand

    codes_to_scan = []
    for s in soup.find_all('script'):
        src = s.get('src')
        if src:
            if re.match(r'^(https?:)?//', src) or src.startswith(('data:', 'javascript:')):
                failures.append(f'external/remote <script src="{src}"> forbidden — must be local same-origin asset')
            elif site_root:
                p = os.path.normpath(os.path.join(site_root, src.lstrip('./')))
                if not p.startswith(os.path.normpath(site_root)):
                    failures.append(f'script src escapes site root: {src}')
                elif not os.path.isfile(p):
                    failures.append(f'local script src does not exist on disk: {src}')
                else:
                    codes_to_scan.append(open(p, encoding='utf-8').read())
        else:
            codes_to_scan.append(s.get_text())

    for code in codes_to_scan:
        if re.search(r'\beval\s*\(', code) or 'new Function(' in code:
            failures.append('eval( or new Function( found in page scripts (inline or bundled external)')

    bad_blank = [a.get('href') for a in soup.find_all('a', target='_blank') if 'noopener' not in (a.get('rel') or [])]
    if bad_blank:
        failures.append(f'target="_blank" without rel="noopener": {bad_blank[:5]}')

    html_tag = soup.find('html')
    pf = html_tag.get('data-page-file') if html_tag else ''
    loaded_js_names = [os.path.basename(s.get('src') or '') for s in soup.find_all('script', src=True)]
    pg_bundles = [n for n in loaded_js_names if n.startswith('playground.')]
    if pf and pf != 'playground.html' and pg_bundles:
        failures.append(f'{pf} loads heavy playground bundle {pg_bundles} — bundles must stay decoupled per page!')
    if pf == 'playground.html' and not pg_bundles:
        failures.append('playground.html does not load its playground bundle')
    rel_bundles = [n for n in loaded_js_names if n.startswith('releases.')]
    if pf and pf != 'releases.html' and rel_bundles:
        failures.append(f'{pf} loads releases lookup bundle {rel_bundles} — page bundles must stay decoupled!')
    if pf == 'releases.html' and not rel_bundles:
        failures.append('releases.html does not load its releases bundle')
    set_bundles = [n for n in loaded_js_names if n.startswith('settings.')]
    if pf and pf != 'settings.html' and set_bundles:
        failures.append(f'{pf} loads settings bundle {set_bundles} — page bundles must stay decoupled!')
    mkt_bundles = [n for n in loaded_js_names if n.startswith('market.')]
    if pf and pf != 'market.html' and mkt_bundles:
        failures.append(f'{pf} loads market bundle {mkt_bundles} — page bundles must stay decoupled!')
    if pf == 'market.html' and not mkt_bundles:
        failures.append('market.html does not load its market bundle')
    if pf == 'market.html':
        snap_el = soup.find('script', id='marketIndexData', attrs={'type': 'application/json'})
        if snap_el is None:
            failures.append('market.html missing embedded #marketIndexData snapshot')
        else:
            import json as _json
            try:
                snap = _json.loads(snap_el.get_text())
            except Exception as exc:  # noqa: BLE001
                failures.append(f'marketIndexData is invalid JSON: {exc}')
            else:
                if snap.get('schema') != 'ollamax-market-snapshot/v1':
                    failures.append('marketIndexData has unexpected snapshot schema')
                if snap.get('dataset') != 'jfjijiogkijijg/ollamax-plugins':
                    failures.append('marketIndexData points at unexpected dataset')
                idx = snap.get('index') or {}
                if idx.get('format') != 1 or not isinstance(idx.get('plugins'), list) or not idx.get('plugins'):
                    failures.append('marketIndexData index must be format 1 with at least one plugin')
                if not isinstance(snap.get('packages'), dict) or not snap.get('packages'):
                    failures.append('marketIndexData packages metadata missing')

    return failures, {'scripts_scanned_for_eval': len(codes_to_scan), 'page_file': pf}
