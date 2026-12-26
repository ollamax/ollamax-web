"""Deterministic minimal 7-page fixture site that passes ALL 6 Ollamax static guards.

Used by unit tests so the guard pack is self-contained and does not require 2.4MB of
prebuilt site assets to be committed to git. Also usable via CLI:
    python3 -m tests.fixture_site /tmp/ollamax_fixture_site
"""
import hashlib
import json
import os
import sys

PAGES = [
    'index.html', 'playground.html', 'download.html', 'blueprint.html',
    'brand.html', 'settings.html', 'releases.html',
]

NAV = (
    '<header id="gnav"><nav><ul class="gnav-links">'
    '<li><a href="index.html" data-zh="首页">首页</a></li>'
    '<li><a href="playground.html" data-zh="试玩">试玩</a></li>'
    '<li><a href="download.html" data-zh="下载">下载</a></li>'
    '<li><a href="blueprint.html" data-zh="蓝图">蓝图</a></li>'
    '<li><a href="brand.html" data-zh="品牌">品牌</a></li>'
    '<li><a href="settings.html" data-zh="设置">设置</a></li>'
    '<li><a href="releases.html" data-zh="版本">版本</a></li>'
    '</ul></nav></header>'
)
FOOTER = '<footer class="site-footer">Ollamax fixture footer</footer>'

CSS = ':root{--c:#111111;}\nbody{color:var(--c);margin:0;}\n.pg-sec [hidden]{display:none!important;}\n@media (prefers-reduced-motion: reduce){*{transition:none!important;}}\n'

COMMON_JS = (
    "(function(){document.documentElement.style.setProperty('--mx','0px');"
    "document.documentElement.style.setProperty('--my','0px');"
    "document.documentElement.style.setProperty('--fill','1');"
    "window.__fixtureToken=1+1;})();\n"
)

BOOT_JS = (
    "<script>try{var t=localStorage.getItem('ollamax-theme');var l=localStorage.getItem('ollamax-lang');"
    "document.documentElement.classList.remove('no-js');}catch(e){}</script>"
)


def _fp(name):
    return hashlib.sha256(('fixture:' + name).encode('utf-8')).hexdigest()[:16]


def landmarks_for(page):
    if page == 'index.html':
        return '<main><h1 id="heroTitle">Ollamax</h1><div id="stage"><div id="wbWindow"></div></div><section id="faq"></section><div id="homeCommitList"></div></main>'
    if page == 'playground.html':
        return '<main id="playground"><button id="pgLoadBtn">Load</button><textarea id="pgInput"></textarea></main>'
    if page == 'download.html':
        return '<main><section id="download" data-installer-sha="" data-installer-tag="v0.0.0.1-beta2"><code id="shaHashText">pending</code><button id="hashToggle">hash</button><div id="hashBody"></div></section></main>'
    if page == 'blueprint.html':
        return '<main><div id="blueprint"><div id="engine"></div><div id="agent"></div></div><section id="commits"><div id="commitList"></div></section></main>'
    if page == 'brand.html':
        cards = ''.join('<article class="m-card">card %d</article>' % i for i in range(1, 7))
        return '<main><section id="manifesto">' + cards + '</section><section id="origin"></section></main>'
    if page == 'settings.html':
        return '<main><section id="settings"><button id="setTab-appearance">appearance</button><div id="setPane-storage"></div></section></main>'
    if page == 'releases.html':
        return ('<main><div id="curBuildCard"></div><section id="lookupSection"><form id="rlSearchForm"><input id="rlSearchInput"></form></section>'
                '<div id="rlTimeline"></div><script type="application/json" id="webCatalogData">{"ok":true}</script><div id="versionPolicy"></div></main>')
    return '<main></main>'


def extra_scripts_for(page):
    s = ['<script src="assets/site.aaaaaaaaaaaaaaaa.js"></script>']
    if page == 'playground.html':
        s.append('<script src="assets/playground.1111111111111111.js"></script>')
    if page == 'releases.html':
        s.append('<script src="assets/releases.2222222222222222.js"></script>')
    if page == 'settings.html':
        s.append('<script src="assets/settings.3333333333333333.js"></script>')
    return ''.join(s)


def render_page(page, pages_map, vm):
    htag = (
        '<html lang="zh-CN" class="no-js" data-page="%s" data-page-file="%s" data-build-id="%s" '
        'data-web-version="%s" data-web-seq="%s" data-app-version="%s">'
    ) % (page.replace('.html', ''), page, pages_map[page], vm['webVersion'], vm['webSeq'], vm['tag'])
    head = (
        '<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
        '<title>Ollamax Fixture</title>' + BOOT_JS +
        '<link rel="stylesheet" href="assets/site.aaaaaaaaaaaaaaaa.css"></head>'
    )
    body = '<body>' + NAV + landmarks_for(page) + FOOTER + extra_scripts_for(page) + '</body>'
    return '<!DOCTYPE html>' + htag + head + body + '</html>'


def build_fixture_site(dest_dir):
    os.makedirs(os.path.join(dest_dir, 'assets'), exist_ok=True)
    vm = {
        'schema': 'ollamax-build-fingerprint/v1',
        'tag': 'v0.0.0.1-beta2',
        'productInstaller': 'v0.0.0.1-beta2',
        'version': '0.0.0.1-beta2',
        'webVersion': 'v0.0.0.1-beta2-web.1',
        'webSeq': 1,
        'installerReleasePublished': False,
        'installerSha256': None,
        'buildId': 'f' * 16,
        'pages': {p: _fp(p) for p in PAGES},
    }
    for name, digest in (
        ('site.aaaaaaaaaaaaaaaa.css', CSS),
        ('site.aaaaaaaaaaaaaaaa.js', COMMON_JS),
        ('playground.1111111111111111.js', COMMON_JS),
        ('releases.2222222222222222.js', COMMON_JS),
        ('settings.3333333333333333.js', COMMON_JS),
    ):
        with open(os.path.join(dest_dir, 'assets', name), 'w', encoding='utf-8') as f:
            f.write(digest)
    for p in PAGES:
        with open(os.path.join(dest_dir, p), 'w', encoding='utf-8') as f:
            f.write(render_page(p, vm['pages'], vm))
    with open(os.path.join(dest_dir, 'version.json'), 'w', encoding='utf-8') as f:
        json.dump(vm, f, ensure_ascii=False, indent=2)
    return dest_dir


if __name__ == '__main__':
    target = sys.argv[1] if len(sys.argv) > 1 else os.path.abspath('fixture_site_out')
    build_fixture_site(target)
    print(target)
