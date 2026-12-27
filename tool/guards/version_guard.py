"""
Guard 4 · Dual-Track Web Version & Per-Page Fingerprint Alignment Guard
Invariants:
  - Installer baseline stays pure: tag == productInstaller == version with v, matching beta tag.
  - Web iteration has its own dual-track version: webVersion == f"{tag}-web.{webSeq}" (webSeq >= 1 int).
  - HTML data-web-version / data-web-seq / data-app-version match version.json exactly (single occurrence).
  - Per-page fingerprints in pages[pf] match HTML data-build-id.
"""
import json
import re

WEB_VERSION_RE = re.compile(r'^v\d+\.\d+\.\d+(?:\.\d+)?-beta\d+(?:\.\d+)?-web\.[1-9]\d*$')
TAG_RE = re.compile(r'^v\d+\.\d+\.\d+(?:\.\d+)?-beta\d+(?:\.\d+)?$')


def check(html_text, version_path, page_file=None):
    failures = []
    vm = json.load(open(version_path, encoding='utf-8'))

    m_html = re.search(r'<html\b[^>]*\bdata-build-id="([^"]+)"', html_text)
    html_build_id = m_html.group(1) if m_html else None
    m_pf = re.search(r'<html\b[^>]*\bdata-page-file="([^"]+)"', html_text)
    pf = page_file or (m_pf.group(1) if m_pf else None)

    global_bid = vm.get('buildId')
    if not isinstance(global_bid, str) or not re.fullmatch(r'[0-9a-f]{16}', global_bid):
        failures.append(f'version.json global buildId invalid (want 16 hex): {global_bid!r}')

    pages_map = vm.get('pages') if isinstance(vm.get('pages'), dict) else None
    if pages_map and pf and pf in pages_map:
        expected = pages_map[pf]
        source = f'pages[{pf}]'
    else:
        expected = global_bid
        source = 'global'

    if not html_build_id or len(html_build_id) < 12:
        failures.append(f'HTML data-build-id missing or too short: {html_build_id!r}')
    elif html_build_id != expected:
        failures.append(f'HTML data-build-id ({html_build_id}) != version.json {source} ({expected})')

    if pages_map:
        for k, v in pages_map.items():
            if not isinstance(v, str) or not re.fullmatch(r'[0-9a-f]{16}', v):
                failures.append(f'version.json pages[{k}] invalid 16-hex fingerprint: {v!r}')

    if vm.get('schema') != 'ollamax-build-fingerprint/v1':
        failures.append(f'unexpected version.json schema: {vm.get("schema")}')

    tag = vm.get('tag') or ''
    if tag != (vm.get('productInstaller') or ''):
        failures.append(f'tag != productInstaller ({tag} vs {vm.get("productInstaller")})')
    if not TAG_RE.match(tag):
        failures.append(f'tag does not match installer release format: {tag}')
    if vm.get('version') != tag.lstrip('v'):
        failures.append(f'version field ({vm.get("version")}) not aligned with installer tag ({tag})')

    # Dual-track webVersion invariants (strictly coupled to tag + positive integer seq)
    wv = vm.get('webVersion')
    ws = vm.get('webSeq')
    if not isinstance(ws, int) or isinstance(ws, bool) or ws < 1:
        failures.append(f'version.json webSeq must be positive integer >= 1, got {ws!r}')
    if not isinstance(wv, str) or not WEB_VERSION_RE.match(wv):
        failures.append(f'version.json webVersion invalid (must be {{installerTag}}-web.<N>): {wv!r}')
    elif tag:
        expected_wv = f'{tag}-web.{ws}' if isinstance(ws, int) and not isinstance(ws, bool) else None
        if wv != expected_wv or wv == tag:
            failures.append(f'webVersion ({wv}) != tag-webSeq ({expected_wv}) or collapsed onto installer tag')

    m_htag = re.search(r'<html\b[^>]*>', html_text)
    htag_txt = m_htag.group(0) if m_htag else ''
    wv_attrs = re.findall(r'\bdata-web-version="([^"]*)"', htag_txt)
    ws_attrs = re.findall(r'\bdata-web-seq="([^"]*)"', htag_txt)
    av_attrs = re.findall(r'\bdata-app-version="([^"]*)"', htag_txt)
    if len(wv_attrs) != 1 or wv_attrs[0] != wv:
        failures.append(f'HTML data-web-version attrs {wv_attrs} invalid or != version.json webVersion ({wv})')
    if len(ws_attrs) != 1 or ws_attrs[0] != str(ws):
        failures.append(f'HTML data-web-seq attrs {ws_attrs} invalid or != version.json webSeq ({ws})')
    if len(av_attrs) != 1 or av_attrs[0] != tag:
        failures.append(f'HTML data-app-version attrs {av_attrs} != installer baseline tag ({tag})')

    low = html_text.lower()
    for banned in ('ollamax-web-version/v1', 'web v4', 'data-web-version="4'):
        if banned in low:
            failures.append(f'abolished independent web version marker present: {banned}')

    if "data-build-id" not in html_text:
        failures.append('missing data-build-id attribute for fingerprint beacon parser')

    # Download page installer-hash honesty contract:
    # Never display or verify against another release's SHA-256 when current baseline is unpublished.
    if pf == 'download.html':
        m_sec = re.search(r'<section\b[^>]*\bid="download"[^>]*>', html_text)
        sec_tag = m_sec.group(0) if m_sec else ''
        m_dsha = re.search(r'\bdata-installer-sha="([^"]*)"', sec_tag)
        dom_sha = m_dsha.group(1).lower() if m_dsha else None
        expected_sha = (vm.get('installerSha256') or '').lower()
        if not vm.get('installerReleasePublished', False):
            if expected_sha:
                failures.append('version.json has installerSha256 while installerReleasePublished is false')
            expected_sha = ''
        if dom_sha != expected_sha:
            failures.append(f'download section data-installer-sha ({dom_sha}) != version.json installerSha256 ({expected_sha})')
        m_shacode = re.search(r'<code\b[^>]*\bid="shaHashText"[^>]*>([^<]*)</code>', html_text)
        sha_disp = (m_shacode.group(1).strip() if m_shacode else '')
        if expected_sha:
            if sha_disp.lower() != expected_sha:
                failures.append('download #shaHashText does not equal verified installerSha256')
        else:
            if re.fullmatch(r'[0-9a-fA-F]{64}', sha_disp):
                failures.append('pre-release download page displays a concrete 64-hex SHA-256 not backed by installer_meta.json')

    return failures, {'buildId': html_build_id, 'pageKey': pf, 'expectedSource': source, 'tag': tag, 'webVersion': wv, 'webSeq': ws}
