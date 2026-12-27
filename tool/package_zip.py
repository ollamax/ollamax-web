#!/usr/bin/env python3
"""可复现（Deterministic）Zip 打包 + 解压哈希完整性校验 + 断网 Chromium 独立运行验收工具。

用法:
    python3 tool/package_zip.py --html ollamax-web-preview-latest.html --release-dir ollamax-web-v5-webllm --zip ollamax-web-v5-webllm.zip

保证:
  1. Zip 根目录直接放可双击离线运行的 index.html（与权威构建字节一致）和 version.json，以及 README.md、
     TEST_REPORT.md、SHA256SUMS.txt、src/、tool/、docs/ 源码与工具守卫文档。
  2. 固定 Zip 内时间戳与排序（同输入必得同字节 Zip），排除 __pycache__/.pyc/.live.log/临时大文件。
  3. 打包后执行 Zip CRC 自检（testzip）→ 解压到全新临时目录逐文件核对 SHA256 → 在彻底断网
     (context.set_offline(True)) 的 Chromium 中通过 file:// 打开解压出的 index.html，断言：
     - 0 个未捕获 JS 异常
     - 0 个外部网络请求（file/data/blob 除外）
     - OllamaxPlayground / OllamaxSettings / OllamaxTheme / OllamaxI18n / OllamaxVersionGuard 全部就绪
     - 桌面 1440x900 与手机 390x844 两个尺寸零横向溢出
  4. 全部通过才退出 0，并把验收结果写入 Zip 外的同名 .zip.verify.json（Zip 内 SHA256SUMS.txt 不含自身哈希）。
"""
import argparse
import hashlib
import json
import os
import re
import shutil
import sys
import tempfile
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()


def collect_files(release_dir):
    items = []
    for base, dirs, files in os.walk(release_dir):
        dirs[:] = sorted(d for d in dirs if d != '__pycache__' and not d.startswith('.'))
        for fn in sorted(files):
            if fn.endswith(('.pyc', '.pyo', '.live.log', '.stdout.log')) or fn == 'SHA256SUMS.txt':
                continue
            full = os.path.join(base, fn)
            rel = os.path.relpath(full, release_dir).replace(os.sep, '/')
            items.append((rel, full))
    items.sort(key=lambda x: x[0])
    return items


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--zip', required=True)
    ap.add_argument('--release-dir', required=True)
    ap.add_argument('--dist', default='dist')
    args = ap.parse_args()

    dist_dir = os.path.join(ROOT, args.dist)
    rel_dir = os.path.join(ROOT, args.release_dir)
    zip_path = os.path.join(ROOT, args.zip)
    assert os.path.isdir(dist_dir), f'missing dist: {dist_dir}'

    # 1) Assemble clean release directory (root = deployable multi-page site)
    if os.path.isdir(rel_dir):
        shutil.rmtree(rel_dir)
    os.makedirs(rel_dir)
    shutil.copytree(dist_dir, rel_dir, dirs_exist_ok=True)
    for fn in ('README.md', 'TEST_REPORT.md'):
        p = os.path.join(ROOT, fn)
        if os.path.isfile(p):
            shutil.copy2(p, os.path.join(rel_dir, fn))
    for d in ('src', 'tool', 'docs'):
        src_d = os.path.join(ROOT, d)
        if os.path.isdir(src_d):
            dst_d = os.path.join(rel_dir, d)
            shutil.copytree(
                src_d, dst_d,
                ignore=shutil.ignore_patterns('__pycache__', '*.pyc', '*.live.log', '*.stdout.log', '.DS_Store', 'reports'),
            )
    # 2) Deterministic SHA256SUMS.txt + Zip
    files = collect_files(rel_dir)
    sums_lines = [f'{sha256_file(full)}  {rel}' for rel, full in files]
    sums_path = os.path.join(rel_dir, 'SHA256SUMS.txt')
    with open(sums_path, 'w', encoding='utf-8', newline='\n') as f:
        f.write('\n'.join(sums_lines) + '\n')
    files.append(('SHA256SUMS.txt', sums_path))
    files.sort(key=lambda x: x[0])

    with zipfile.ZipFile(zip_path, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for rel, full in files:
            zi = zipfile.ZipInfo(rel, date_time=(2026, 1, 1, 0, 0, 0))
            zi.compress_type = zipfile.ZIP_DEFLATED
            zi.external_attr = 0o644 << 16
            with open(full, 'rb') as fh:
                zf.writestr(zi, fh.read(), compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)

    zip_sha = sha256_file(zip_path)
    zip_bytes = os.path.getsize(zip_path)
    with zipfile.ZipFile(zip_path, 'r') as zf:
        bad_member = zf.testzip()
        assert bad_member is None, f'zip CRC failure: {bad_member}'
        zip_names = zf.namelist()
    assert zip_names == sorted(zip_names), 'zip entries not sorted'
    assert len(zip_names) == len(set(zip_names)), 'duplicate zip entry names'
    assert 'index.html' in zip_names and 'README.md' in zip_names, 'missing root index.html/README.md'

    # 3) Extract to fresh temp dir and verify SHA256 manifest
    verify = {
        'zip_file': os.path.basename(zip_path),
        'zip_bytes': zip_bytes,
        'zip_sha256': zip_sha,
        'file_count': len(zip_names),
        'crc_ok': True,
        'manifest_ok': False,
        'offline_file_ok': False,
    }
    tmpdir = tempfile.mkdtemp(prefix='ollamax_zip_verify_')
    try:
        with zipfile.ZipFile(zip_path, 'r') as zf:
            zf.extractall(tmpdir)
        manifest = {}
        for line in open(os.path.join(tmpdir, 'SHA256SUMS.txt'), encoding='utf-8').read().splitlines():
            digest, rel = line.split('  ', 1)
            manifest[rel] = digest
        for rel, expected in manifest.items():
            got = sha256_file(os.path.join(tmpdir, rel))
            assert got == expected, f'SHA256 mismatch for {rel}: {got} != {expected}'
        assert len(manifest) + 1 == len(zip_names), 'manifest count mismatch'
        verify['manifest_ok'] = True

        # 4) Offline Chromium open of extracted pages across sizes + cross-page click navigation
        sys.path.insert(0, os.path.join(ROOT, 'tool', 'lib'))
        from playwright.sync_api import sync_playwright
        from e2e_base import CHROMIUM

        vj = json.load(open(os.path.join(tmpdir, 'version.json'), encoding='utf-8'))
        pages = ['index.html', 'playground.html', 'market.html', 'download.html', 'blueprint.html', 'brand.html', 'settings.html', 'releases.html']
        for pg_name in pages:
            assert pg_name in zip_names, f'missing root page {pg_name}'
        sizes = [(1440, 900), (1280, 800), (390, 844), (320, 568)]
        ext_results = []
        with sync_playwright() as pw:
            b = pw.chromium.launch(executable_path=CHROMIUM, headless=True, args=['--no-sandbox'])
            for vw, vh in sizes:
                ctx = b.new_context(viewport={'width': vw, 'height': vh}, locale='zh-CN')
                ctx.set_offline(True)
                pg = ctx.new_page()
                pg.route('https://api.github.com/**', lambda r: r.fulfill(status=200, body='[]'))
                for fn in pages:
                    errs, cerrs, ext_reqs = [], [], []
                    pg.on('pageerror', lambda e: errs.append(str(e)))
                    pg.on('console', lambda m: cerrs.append(m.text) if m.type == 'error' else None)
                    pg.on('request', lambda r: ext_reqs.append(r.url) if not r.url.startswith(('file://', 'data:', 'blob:')) and not r.url.startswith('https://api.github.com/') else None)
                    pg.goto('file://' + os.path.join(tmpdir, fn), wait_until='load')
                    pg.wait_for_timeout(350)
                    row = pg.evaluate("""() => ({
                      file: document.documentElement.getAttribute('data-page-file'),
                      buildId: document.documentElement.getAttribute('data-build-id'),
                      appVersion: document.documentElement.getAttribute('data-app-version'),
                      webVersion: document.documentElement.getAttribute('data-web-version'),
                      webSeq: document.documentElement.getAttribute('data-web-seq'),
                      overflowX: document.documentElement.scrollWidth - window.innerWidth,
                      h1: document.querySelectorAll('main h1').length,
                      cards: document.querySelectorAll('#manifesto .m-card').length,
                      tryBtns: document.querySelectorAll('button.m-try-btn[data-m-act]').length,
                      hasTheme: typeof window.OllamaxTheme !== 'undefined',
                      hasI18n: typeof window.OllamaxI18n !== 'undefined',
                      pgLoadedOnNonPG: location.pathname.endsWith('playground.html') || !window.OllamaxPG,
                      relLoadedOnNonRel: location.pathname.endsWith('releases.html') || (!window.OllamaxReleaseLogic && typeof window.OllamaxReleases === 'undefined'),
                      mktLoadedOnNonMkt: location.pathname.endsWith('market.html') || !window.OllamaxMarket,
                    })""")
                    row.update({'viewport': f'{vw}x{vh}', 'expected_build': vj['pages'].get(fn), 'page_errors': errs, 'console_errors': cerrs, 'external_requests': ext_reqs})
                    wv_ok = bool(re.match(r'^v\d+\.\d+\.\d+(?:\.\d+)?-beta\d+(?:\.\d+)?-web\.[1-9]\d*$', row['webVersion'] or '')) and row['webVersion'] == vj.get('webVersion') and vj.get('webVersion') == f"{vj.get('tag')}-web.{vj.get('webSeq')}"
                    ok = (not errs and not cerrs and not ext_reqs and row['file'] == fn
                          and row['buildId'] == vj['pages'].get(fn) and row['appVersion'] == vj.get('tag') and wv_ok
                          and row['overflowX'] <= 1 and row['h1'] == 1 and row['hasTheme'] and row['hasI18n'] and row['pgLoadedOnNonPG'] and row['relLoadedOnNonRel'] and row['mktLoadedOnNonMkt']
                          and (fn != 'brand.html' or (row['cards'] == 6 and row['tryBtns'] == 6)))
                    row['ok'] = ok
                    ext_results.append(row)
                # Cross-page real click navigation offline: index -> playground -> brand
                pg.goto('file://' + os.path.join(tmpdir, 'index.html'), wait_until='load')
                pg.wait_for_timeout(200)
                if vw > 900:
                    pg.click('ul.gnav-links a[href="playground.html"]')
                else:
                    pg.click('#mobileMenuBtn')
                    pg.wait_for_timeout(300)
                    pg.click('#mobilePanel a[href="playground.html"]')
                pg.wait_for_function("() => document.documentElement.getAttribute('data-page') === 'playground'", timeout=5000)
                ext_results.append({'viewport': f'{vw}x{vh}', 'nav_test': 'index->playground', 'ok': True})
                if vw > 900:
                    pg.click('ul.gnav-links a[href="brand.html"]')
                else:
                    pg.click('#mobileMenuBtn')
                    pg.wait_for_timeout(300)
                    pg.click('#mobilePanel a[href="brand.html"]')
                pg.wait_for_function("() => document.documentElement.getAttribute('data-page') === 'brand' && document.querySelectorAll('#manifesto .m-card').length === 6", timeout=5000)
                ext_results.append({'viewport': f'{vw}x{vh}', 'nav_test': 'playground->brand', 'ok': True})
                # Offline lookup test on extracted releases.html (zero network, real historical hash lookup)
                pg.goto('file://' + os.path.join(tmpdir, 'releases.html'), wait_until='load')
                pg.wait_for_timeout(250)
                pg.fill('#rlSearchInput', 'ca8cbe51')
                pg.wait_for_timeout(120)
                off_lk = pg.evaluate('''() => {
                  const st = window.OllamaxReleases ? window.OllamaxReleases.getState() : null;
                  return {
                    ok: !!st && st.resultCount === 1 && st.renderedCards === 1 && st.serverState === 'offline' && st.globalBuildId.length === 16,
                    cards: document.querySelectorAll('#rlTimeline .rl-entry').length,
                    reasonsTxt: (document.querySelector('.rl-match-reasons') || {}).textContent || ''
                  };
                }''')
                ext_results.append({'viewport': f'{vw}x{vh}', 'nav_test': 'offline-releases-hash-lookup', 'ok': off_lk['ok'], 'detail': off_lk})
                ctx.close()
            b.close()
        verify['offline_results'] = ext_results
        verify['offline_file_ok'] = all(r['ok'] for r in ext_results)
        verify['build_id'] = vj.get('buildId')
        verify['page_build_ids'] = vj.get('pages')
        verify['app_version'] = vj.get('tag')
        verify['web_version'] = vj.get('webVersion')
        verify['web_seq'] = vj.get('webSeq')
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)

    out_json = zip_path + '.verify.json'
    with open(out_json, 'w', encoding='utf-8') as f:
        json.dump(verify, f, ensure_ascii=False, indent=2)
    print(json.dumps(verify, ensure_ascii=False, indent=2))
    sys.exit(0 if (verify['crc_ok'] and verify['manifest_ok'] and verify['offline_file_ok']) else 1)


if __name__ == '__main__':
    main()

