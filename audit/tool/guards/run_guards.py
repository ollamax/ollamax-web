#!/usr/bin/env python3
"""
Ollamax Test Tool · Parallel Multi-Page Static & Architecture Guard Runner
Runs 6 guard lanes concurrently across ALL pages in dist/ + version.json.
Target: complete all 6 guard lanes well inside 1000ms including disk reads & subprocess startup.
"""
import concurrent.futures
import json
import os
import re
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, '..', '..'))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(ROOT, 'tool', 'lib'))

import html_guard
import css_guard
import arch_guard
import version_guard
import bundle_guard
import head_boot_guard

from bs4 import BeautifulSoup

EXPECTED_PAGES = {'index.html', 'playground.html', 'download.html', 'blueprint.html', 'brand.html', 'settings.html', 'releases.html'}


def run_all_guards(site_dir=None):
    t0_total = time.perf_counter()
    site_dir = site_dir or os.path.join(ROOT, 'dist')
    version_path = os.path.join(site_dir, 'version.json')

    t_pre = time.perf_counter()
    html_files = sorted(f for f in os.listdir(site_dir) if f.endswith('.html'))
    page_texts = {}
    soups = {}
    for f in html_files:
        txt = open(os.path.join(site_dir, f), encoding='utf-8').read()
        page_texts[f] = txt
        soups[f] = BeautifulSoup(txt, 'lxml')
    vm = json.load(open(version_path, encoding='utf-8'))
    all_ids_by_page = {f: set(el['id'] for el in soups[f].find_all(attrs={'id': True})) for f in html_files}

    css_text = ''
    js_text = ''
    seen_js = set()
    seen_css = set()
    for f in html_files:
        s = soups[f]
        for l in s.find_all('link', href=True):
            if 'stylesheet' not in (l.get('rel') or []):
                continue
            href = l['href']
            if href not in seen_css:
                seen_css.add(href)
                p = os.path.join(site_dir, href)
                if os.path.isfile(p):
                    css_text += '\n' + open(p, encoding='utf-8').read()
        for sc in s.find_all('script', src=True):
            src = sc['src']
            if src not in seen_js:
                seen_js.add(src)
                p = os.path.join(site_dir, src)
                if os.path.isfile(p):
                    js_text += '\n' + open(p, encoding='utf-8').read()
    preload_ms = round((time.perf_counter() - t_pre) * 1000, 2)

    def g1():
        fails = []
        if set(html_files) != EXPECTED_PAGES:
            fails.append(f'expected 7 multi-page HTML files {sorted(EXPECTED_PAGES)}, found {html_files}')
        metrics_pages = []
        navs, footers = [], []
        for f in html_files:
            ff, m = html_guard.check(page_texts[f], soup=soups[f], page_file=f, all_ids_by_page=all_ids_by_page, site_root=site_dir)
            fails.extend([f'{f}: {x}' for x in ff])
            metrics_pages.append(m)
            navs.append([(a.get('href'), a.get('data-zh')) for a in soups[f].select('ul.gnav-links a')])
            footers.append(str(soups[f].find('footer', class_='site-footer')))
        if len(set(map(tuple, navs))) > 1:
            fails.append('top navigation links differ across pages (header is not shared!)')
        if len(set(footers)) > 1:
            fails.append('footer markup differs across pages (footer is not shared!)')
        return fails, {'pages': len(html_files), 'links_total': sum(m['anchors_checked'] for m in metrics_pages), 'cross_links_total': sum(m['cross_links_checked'] for m in metrics_pages)}

    def g2():
        sample = '<html><head>' + ''.join(
            m.group(0) for f in html_files for m in re.finditer(r'<style\b[^>]*>[\s\S]*?</style>', page_texts[f])
        ) + '</head><body></body></html>'
        return css_guard.check(sample, css_text=css_text, js_text=js_text)

    def g3():
        fails = []
        # Run source invariants once via a lightweight direct check on first page, and DOM checks per page
        ff_src = arch_guard._source_invariants(ROOT)
        fails.extend(ff_src)
        for f in html_files:
            # DOM-only portion (reuse arch_guard.check but source invariants are idempotent & fast)
            ff, _ = arch_guard.check(page_texts[f], ROOT, soup=soups[f], site_root=site_dir, skip_source=True)
            fails.extend([f'{f}: {x}' for x in ff])
        for jsf in os.listdir(os.path.join(site_dir, 'assets')):
            if jsf.endswith('.js'):
                code = open(os.path.join(site_dir, 'assets', jsf), encoding='utf-8').read()
                if re.search(r'\beval\s*\(', code) or 'new Function(' in code:
                    fails.append(f'dist/assets/{jsf} contains eval( or new Function(')
        return fails, {'pages_checked': len(html_files), 'js_bundles_checked': sum(1 for x in os.listdir(os.path.join(site_dir, 'assets')) if x.endswith('.js'))}

    def g4():
        fails = []
        per_page_ids = {}
        for f in html_files:
            ff, m = version_guard.check(page_texts[f], version_path, page_file=f)
            fails.extend([f'{f}: {x}' for x in ff])
            per_page_ids[f] = m['buildId']
        pm = vm.get('pages') or {}
        if set(pm.keys()) != set(html_files):
            fails.append(f'version.json pages keys {sorted(pm.keys())} != HTML pages {sorted(html_files)}')
        if len(set(per_page_ids.values())) != len(per_page_ids):
            fails.append(f'page buildIds are not unique per page (pages map is fake/aliased!): {per_page_ids}')
        for f in html_files:
            if pm.get(f) != per_page_ids[f]:
                fails.append(f'version.json pages[{f}] ({pm.get(f)}) != {f} data-build-id ({per_page_ids[f]})')
        return fails, {'globalBuildId': vm.get('buildId'), 'pageCount': len(pm), 'distinctPageFingerprints': len(set(pm.values()))}

    def g5():
        # Pass HTML strings (page_texts.values()), NEVER dict keys (filenames) — regression-tested in tests/!
        return bundle_guard.check_site(list(page_texts.values()), ROOT, site_dir)

    def g6():
        fails = []
        metas = []
        for f in html_files:
            ff, m = head_boot_guard.check(page_texts[f], site_root=site_dir)
            fails.extend([f'{f}: {x}' for x in ff])
            metas.append(m)
        return fails, {'pages_checked': len(html_files), 'all_boot_before_css': all(m.get('head_script_before_style_and_css_link') for m in metas)}

    tasks = [
        ('G1_html_integrity', g1),
        ('G2_css_custom_props', g2),
        ('G3_arch_decoupling_privacy_xss', g3),
        ('G4_fingerprint_alignment', g4),
        ('G5_bundle_and_js_syntax', g5),
        ('G6_G7_head_boot_offline_privacy', g6),
    ]

    def run_one(item):
        name, fn = item
        t0 = time.perf_counter()
        try:
            failures, metrics = fn()
        except Exception as e:
            import traceback
            failures, metrics = [f'guard raised exception: {type(e).__name__}: {e}\n{traceback.format_exc()[-400:]}'], {}
        dt_ms = round((time.perf_counter() - t0) * 1000, 2)
        return {'name': name, 'ok': len(failures) == 0, 'failures': failures[:20], 'metrics': metrics, 'elapsed_ms': dt_ms}

    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
        futs = [ex.submit(run_one, it) for it in tasks]
        results = [fu.result() for fu in futs]

    wall_ms = round((time.perf_counter() - t0_total) * 1000, 2)
    return {
        'suite': 'static_guards_multipage',
        'site_dir': site_dir,
        'guard_count': len(results),
        'passed': sum(1 for r in results if r['ok']),
        'failed': sum(1 for r in results if not r['ok']),
        'preload_ms': preload_ms,
        'wall_ms': wall_ms,
        'under_1s_budget': wall_ms < 1000,
        'results': results,
    }


if __name__ == '__main__':
    args = [a for a in sys.argv[1:] if a != '--site']
    site = os.environ.get('OLLAMAX_SITE_DIR') or (args[0] if args else None)
    s = run_all_guards(site)
    print(json.dumps(s, ensure_ascii=False, indent=2))
    sys.exit(0 if s['failed'] == 0 else 1)
