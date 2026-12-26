"""
Guard 1 · Multi-Page HTML Structure, Cross-Page Link & Anchor/SVG/A11y Integrity
"""
from collections import Counter
import os
import re
from bs4 import BeautifulSoup

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
DEFAULT_SITE = os.path.join(ROOT, 'dist')

PAGE_LANDMARKS = {
    'index.html': ['stage', 'wbWindow', 'faq', 'heroTitle', 'homeCommitList'],
    'playground.html': ['playground', 'pgLoadBtn', 'pgInput'],
    'market.html': ['mktGrid', 'mktSearch', 'mktUpload', 'mktManifestFile', 'mktPackFile', 'mktSpec', 'mktSyncMeta', 'mktDetail', 'mktToast'],
    'download.html': ['download', 'hashToggle', 'hashBody'],
    'blueprint.html': ['engine', 'agent', 'blueprint', 'commits', 'commitList'],
    'brand.html': ['manifesto', 'origin'],
    'settings.html': ['settings', 'setTab-appearance', 'setPane-storage'],
    'releases.html': ['curBuildCard', 'lookupSection', 'rlSearchInput', 'rlTimeline', 'rlSearchForm', 'webCatalogData', 'versionPolicy'],
}


def _nested_a_found(html_text):
    clean = re.sub(r'<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?</\1>', '', html_text, flags=re.I)
    depth = 0
    for m in re.finditer(r'</?a\b[^>]*>', clean, re.I):
        tok = m.group(0)
        if tok.lower().startswith('</'):
            depth = max(0, depth - 1)
        elif not tok.endswith('/>'):
            depth += 1
            if depth > 1:
                return True
    return False


def check(html_text, soup=None, page_file=None, all_ids_by_page=None, site_root=None):
    failures = []
    if soup is None:
        soup = BeautifulSoup(html_text, 'lxml')

    if page_file is None:
        htag = soup.find('html')
        page_file = (htag.get('data-page-file') if htag else None) or None

    ids = [el['id'] for el in soup.find_all(attrs={'id': True})]
    dup_ids = [k for k, v in Counter(ids).items() if v > 1]
    if dup_ids:
        failures.append(f'duplicate element IDs: {dup_ids[:10]}')
    id_set = set(ids)

    tag_scope = re.sub(r'<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?</\1>', '', html_text, flags=re.I)
    for tm in re.finditer(r'<([a-zA-Z][a-zA-Z0-9:-]*)([^>]*)>', tag_scope):
        raw_inner = tm.group(2)
        clean_inner = re.sub(r'"[^"]*"|\'[^\']*\'', ' V ', raw_inner)
        names = [n.lower() for n in re.findall(r'(?:^|\s)([a-zA-Z_:][a-zA-Z0-9_:-]*)\s*(?:=|$)', clean_inner)]
        if names.count('id') > 1:
            failures.append(f'duplicate id attribute inside single <{tm.group(1)}> tag (invalid HTML5)')
            break

    if _nested_a_found(html_text):
        failures.append('nested <a> inside <a> found (invalid HTML5 interactive content)')

    bad_anchors = [a['href'] for a in soup.find_all('a', href=True) if a['href'].startswith('#') and a['href'] != '#' and a['href'][1:] not in id_set]
    if bad_anchors:
        failures.append(f'broken in-page anchor hrefs: {bad_anchors[:10]}')

    if site_root is None and os.path.isdir(DEFAULT_SITE):
        site_root = DEFAULT_SITE
    cross_links_checked = 0
    for a in soup.find_all('a', href=True):
        href = a['href'].strip()
        if not href or href.startswith(('http://', 'https://', '//', 'mailto:', 'tel:', 'data:', '#')):
            continue
        rel_path, _, frag = href.partition('#')
        rel_path = rel_path.split('?')[0]
        rel_path = rel_path.lstrip('./')
        if not rel_path:
            target = 'index.html'
        elif rel_path.endswith('.html'):
            target = rel_path
        elif not os.path.splitext(rel_path)[1]:
            target = rel_path + '.html'
        else:
            target = rel_path
        cross_links_checked += 1
        if '/' in target:
            failures.append(f'sub-directory or suspicious relative page link {href} (pages must live flat in site root)')
            continue
        if all_ids_by_page is not None:
            if target not in all_ids_by_page:
                failures.append(f'broken cross-page link {href} -> target page {target} not in site')
            elif frag and frag not in all_ids_by_page[target]:
                failures.append(f'broken cross-page anchor {href} -> #{frag} missing on {target}')
        elif site_root:
            cand = os.path.join(site_root, rel_path)
            if not os.path.isfile(cand):
                failures.append(f'cross-page href {href} target file missing on disk: {cand}')

    for sc in soup.find_all('script', src=True):
        src = sc['src']
        if re.match(r'^(https?:)?//', src) or src.startswith('data:'):
            failures.append(f'external script src forbidden: {src}')
        elif site_root and not os.path.isfile(os.path.join(site_root, src.lstrip('./'))):
            failures.append(f'script src target missing on disk: {src}')
    for l in soup.find_all('link', href=True):
        href = l['href']
        if href.startswith('data:'):
            continue
        if re.match(r'^(https?:)?//', href):
            failures.append(f'external <link> resource forbidden: {href}')
        elif site_root and not os.path.isfile(os.path.join(site_root, href.lstrip('./'))):
            failures.append(f'<link> target missing on disk: {href}')

    bad_svg = []
    for u in soup.find_all('use'):
        h = u.get('href') or u.get('xlink:href') or ''
        if h.startswith('#') and h[1:] not in id_set:
            bad_svg.append('use:' + h)
    for tag in soup.find_all(True):
        for attr in ('fill', 'stroke', 'filter', 'clip-path', 'mask'):
            val = tag.get(attr)
            if isinstance(val, str):
                for m in re.findall(r'url\(#([^)]+)\)', val):
                    if m not in id_set:
                        bad_svg.append(f'{attr}:url(#{m})')
    if bad_svg:
        failures.append(f'broken SVG references (with <base>, same-document #id must exist locally): {bad_svg[:10]}')

    for attr in ('aria-controls', 'aria-labelledby', 'aria-describedby'):
        bad = []
        for el in soup.find_all(attrs={attr: True}):
            for ref in el[attr].split():
                if ref not in id_set:
                    bad.append(f'{attr}={ref}')
        if bad:
            failures.append(f'broken {attr}: {bad[:10]}')

    bad_labels = [l['for'] for l in soup.find_all('label') if l.get('for') and l['for'] not in id_set]
    if bad_labels:
        failures.append(f'<label for> pointing to nonexistent id: {bad_labels[:10]}')

    if soup.find('header', id='gnav') is None:
        failures.append('missing shared header#gnav')
    if soup.find('footer', class_='site-footer') is None:
        failures.append('missing shared footer.site-footer')

    if page_file and page_file in PAGE_LANDMARKS:
        for lid in PAGE_LANDMARKS[page_file]:
            if lid not in id_set:
                failures.append(f'{page_file} missing required landmark #{lid}')
        if page_file == 'brand.html' and len(soup.select('.m-card')) != 6:
            failures.append(f'brand.html must contain 6 hand-drawn cards (.m-card), found {len(soup.select(".m-card"))}')
        if page_file == 'settings.html':
            sec = soup.find(id='settings')
            if sec and sec.has_attr('hidden'):
                failures.append('settings.html #settings must NOT have hidden attribute (standalone settings page)')

    html_tag = soup.find('html')
    if not html_tag or not html_tag.get('lang'):
        failures.append('missing <html lang>')
    if not soup.find('meta', attrs={'name': 'viewport'}):
        failures.append('missing viewport meta')
    if not soup.find('title'):
        failures.append('missing <title>')
    return failures, {'element_ids': len(ids), 'anchors_checked': len(soup.find_all('a', href=True)), 'cross_links_checked': cross_links_checked, 'page_file': page_file}
