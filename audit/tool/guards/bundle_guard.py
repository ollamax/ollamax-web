"""
Guard 5 · ESM Bundler Determinism, Cycle Detection & Inline + External JS Syntax Guard
"""
import json
import os
import subprocess
import sys
import tempfile
from bs4 import BeautifulSoup, MarkupResemblesLocatorWarning
import warnings
warnings.filterwarnings('ignore', category=MarkupResemblesLocatorWarning)

NODE_BIN = os.environ.get('NODE_BIN') or __import__('shutil').which('node') or 'node'


def _collect_page_scripts(soup, site_root, js_codes, js_names, seen_external, failures):
    json_blocks_checked = 0
    for s in soup.find_all('script'):
        src = s.get('src')
        if src:
            if src in seen_external:
                continue
            seen_external.add(src)
            p = os.path.normpath(os.path.join(site_root, src.lstrip('./')))
            if os.path.isfile(p):
                js_codes.append(open(p, encoding='utf-8').read())
                js_names.append(src)
            else:
                failures.append(f'external script missing on disk: {src}')
            continue
        t = (s.get('type') or '').lower()
        code = s.get_text()
        if t in ('application/json', 'application/ld+json'):
            try:
                json.loads(code)
                json_blocks_checked += 1
            except Exception as ex:
                failures.append(f'JSON <script> block is invalid JSON: {ex}')
        else:
            js_codes.append(code)
            js_names.append('inline')
    return json_blocks_checked


def _run_checks(html_texts, root_dir, site_root):
    sys.path.insert(0, os.path.join(root_dir, 'tool/lib'))
    from bundle_esm import bundle_esm

    failures = []
    src = os.path.join(root_dir, 'src')
    entries = [
        os.path.join(src, 'core/event-bus.mjs'),
        os.path.join(src, 'core/store.mjs'),
        os.path.join(src, 'core/raf-batcher.mjs'),
        os.path.join(src, 'playground/catalog.mjs'),
        os.path.join(src, 'playground/protocol.mjs'),
    ]
    if all(os.path.isfile(p) for p in entries):
        b1 = bundle_esm(entries, 'TestBundle', src)
        b2 = bundle_esm(entries, 'TestBundle', src)
    else:
        with tempfile.TemporaryDirectory() as td_probe:
            os.makedirs(os.path.join(td_probe, 'm'), exist_ok=True)
            open(os.path.join(td_probe, 'm', 'leaf.mjs'), 'w').write('export const n = 2;\n')
            open(os.path.join(td_probe, 'm', 'top.mjs'), 'w').write("import { n } from './leaf.mjs';\nexport const v = n + 1;\n")
            pe1 = [os.path.join(td_probe, 'm', 'top.mjs')]
            b1 = bundle_esm(pe1, 'TestBundle', td_probe)
            b2 = bundle_esm(pe1, 'TestBundle', td_probe)
    if b1 != b2:
        failures.append('bundle_esm output is not deterministic across two runs!')

    with tempfile.TemporaryDirectory() as td:
        open(os.path.join(td, 'a.mjs'), 'w').write("import { b } from './b.mjs'; export const a = 1 + (b||0);\n")
        open(os.path.join(td, 'b.mjs'), 'w').write("import { a } from './a.mjs'; export const b = 2;\n")
        try:
            bundle_esm([os.path.join(td, 'a.mjs')], 'CycleTest', td)
            failures.append('bundle_esm did NOT reject circular dependency!')
        except Exception:
            pass

    esm_files = []
    for base_dir, _, names in os.walk(src):
        for n in sorted(names):
            if n.endswith('.mjs'):
                esm_files.append(os.path.join(base_dir, n))
    esm_payload = [{'path': p, 'code': open(p, encoding='utf-8').read()} for p in sorted(esm_files)]

    js_codes, js_names, seen_external = [], [], set()
    json_blocks = 0
    for item in html_texts:
        soup = item if isinstance(item, BeautifulSoup) else BeautifulSoup(item, 'lxml')
        json_blocks += _collect_page_scripts(soup, site_root, js_codes, js_names, seen_external, failures)

    payload = {'esm': esm_payload, 'scripts': js_codes}
    vm_all = (
        "const vm=require('vm');let r='';process.stdin.setEncoding('utf8');"
        "process.stdin.on('data',d=>r+=d);process.stdin.on('end',()=>{"
        "const o=JSON.parse(r),esmErrs=[],scriptErrs=[];"
        "for(const it of o.esm){try{new vm.SourceTextModule(it.code,{identifier:it.path});}catch(e){esmErrs.push(it.path+': '+e.message);}}"
        "o.scripts.forEach((c,i)=>{try{new vm.Script(c,{filename:'script_'+i+'.js'});}catch(e){scriptErrs.push({i:i,err:e.message});}});"
        "process.stdout.write(JSON.stringify({esmErrs,scriptErrs}));});"
    )
    pe = subprocess.run([NODE_BIN, '--experimental-vm-modules', '--no-warnings', '-e', vm_all], input=json.dumps(payload), capture_output=True, text=True, timeout=15)
    if pe.returncode != 0:
        failures.append(f'vm batch runner failed: {pe.stderr[:200]}')
    else:
        parsed = json.loads(pe.stdout or '{}')
        for msg in parsed.get('esmErrs', []):
            failures.append(f'native ESM syntax error: {msg}')
        for item in parsed.get('scriptErrs', []):
            nm = js_names[item['i']] if item['i'] < len(js_names) else f'#{item["i"]}'
            failures.append(f"script [{nm}] syntax error (V8 vm.Script): {item['err']}")
    return failures, {
        'pages_scanned': len(html_texts),
        'unique_scripts_checked': len(js_codes),
        'external_unique_files': len(seen_external),
        'json_script_blocks_checked': json_blocks,
        'esm_modules_checked': len(esm_payload),
        'bundle_bytes': len(b1),
    }


def check(html_text, root_dir, soup=None, site_root=None):
    site_root = site_root or os.path.join(root_dir, 'dist')
    return _run_checks([soup or html_text], root_dir, site_root)


def check_site(html_texts, root_dir, site_root):
    return _run_checks(list(html_texts), root_dir, site_root)
