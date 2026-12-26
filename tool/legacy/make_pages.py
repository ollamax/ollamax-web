#!/usr/bin/env python3

raise SystemExit('Archived legacy one-off splitter. It predates web.X dual-track versioning. Edit src/partials/* or src/pages/* directly and run python3 tool/build.py.')
"""
Split the original monolithic src/template.html into clean multi-page source partials and page bodies.
Reads authoritative DOM blocks once via lxml, rewrites cross-page links, and writes:
  src/partials/{sprite,header,footer}.html
  src/pages/{index,playground,download,blueprint,brand,settings}.body.html
  src/pages/pages.json
Run this whenever you intentionally re-seed from a monolithic template; afterwards edit src/partials and src/pages directly.
"""
import copy
import json
import os
import re
from lxml import html, etree

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
SRC = os.path.join(ROOT, 'src')
PARTIALS = os.path.join(SRC, 'partials')
PAGES_DIR = os.path.join(SRC, 'pages')
os.makedirs(PARTIALS, exist_ok=True)
os.makedirs(PAGES_DIR, exist_ok=True)

t = open(os.path.join(SRC, 'template.html'), encoding='utf-8').read()
doc = html.fromstring(t)


def ser(el):
    s = html.tostring(el, encoding='unicode')
    # drop empty trailing comment nodes is fine; keep compact, readable formatting
    return s.strip()


def by_id(i):
    return doc.get_element_by_id(i)


# ---- 1. Icon sprite (the <svg> wrapping symbol#i-download) ----
sym_dl = doc.xpath('//symbol[@id="i-download"]')[0]
svg_sprite = sym_dl.getparent().getparent()  # <defs> -> <svg>
assert svg_sprite.tag == 'svg', f'expected svg got {svg_sprite.tag}'
open(os.path.join(PARTIALS, 'sprite.html'), 'w', encoding='utf-8').write(ser(svg_sprite) + '\n')

# ---- 2. Shared header ----
orig_theme = ser(by_id('themeBtn'))
orig_settings = by_id('settingsBtn')
orig_settings.set('href', 'settings.html')
orig_settings_str = ser(orig_settings)
orig_menubtn = ser(by_id('mobileMenuBtn'))
gh_anchor = None
for a in doc.xpath('//header[@id="gnav"]//div[contains(@class,"gnav-actions")]/a'):
    if 'github.com' in (a.get('href') or ''):
        gh_anchor = ser(a)
        break
assert gh_anchor, 'GitHub nav anchor not found'

header_html = f'''<header class="gnav" id="gnav">
  <div class="gnav-sheet" id="gnavSheet">
    <div class="gnav-bar">
      <a class="gnav-brand" href="index.html" aria-label="Ollamax 首页" data-aria-zh="Ollamax 首页" data-aria-en="Ollamax home">
        {{{{BRAND_MARK}}}}
        <span class="gnav-word">ollama<span class="wx">x</span></span>
      </a>
      <a class="gnav-ver" href="download.html" data-rel-tag="{{{{APP_VERSION}}}}" data-title-zh="当前安装包版本 {{{{APP_VERSION}}}}" data-title-en="Current installer version {{{{APP_VERSION}}}}" title="当前安装包版本 {{{{APP_VERSION}}}}">beta1</a>
      <ul class="gnav-links" role="list">
        <li><a class="gnav-link" href="index.html" data-nav="home" data-zh="首页" data-en="Home">首页</a></li>
        <li><a class="gnav-link" href="playground.html" data-nav="playground" data-zh="在线试玩" data-en="Playground">在线试玩</a></li>
        <li><a class="gnav-link" href="download.html" data-nav="download" data-zh="下载" data-en="Download">下载</a></li>
        <li><a class="gnav-link" href="blueprint.html" data-nav="blueprint" data-zh="技术蓝图" data-en="Blueprint">技术蓝图</a></li>
        <li><a class="gnav-link" href="brand.html" data-nav="brand" data-zh="手稿与品牌" data-en="Manifesto">手稿与品牌</a></li>
      </ul>
      <div class="gnav-actions">
        {gh_anchor}
        {orig_theme}
        <button type="button" class="icon-btn lang-quick-btn" id="langQuickBtn" data-nolang aria-label="Switch to English" title="English"><span id="langQuickTxt">EN</span></button>
        {orig_settings_str}
        <a class="btn btn-amber btn-sm gnav-dl" href="{{{{DL_URL}}}}" download="OllamaxSetup.exe"><span data-zh="下载安装包" data-en="Download">下载安装包</span></a>
        {orig_menubtn}
      </div>
    </div>
  </div>
  <nav id="mobilePanel" class="mobile-panel" aria-label="移动端导航" data-aria-zh="移动端导航" data-aria-en="Mobile navigation">
    <div class="m-group">
      <p class="m-label" data-zh="页面" data-en="Pages">页面</p>
      <div class="m-links">
        <a href="index.html" data-nav="home" data-zh="首页" data-en="Home">首页</a>
        <a href="playground.html" data-nav="playground" data-zh="免下载在线试玩（WebGPU）" data-en="Play in browser (WebGPU)">免下载在线试玩（WebGPU）</a>
        <a href="download.html" data-nav="download" data-zh="下载与完整性校验" data-en="Download & verification">下载与完整性校验</a>
        <a href="blueprint.html" data-nav="blueprint" data-zh="技术蓝图与引擎架构" data-en="Blueprint & engine architecture">技术蓝图与引擎架构</a>
        <a href="brand.html" data-nav="brand" data-zh="手绘手稿与名字由来" data-en="Hand-drawn manifesto & name origin">手绘手稿与名字由来</a>
        <a href="index.html?view=store#stage" data-open-view="store" data-zh="直达预览：模型商店工作台" data-en="Quick view: Model Store workbench">直达预览：模型商店工作台</a>
      </div>
    </div>
    <div class="m-group">
      <p class="m-label" data-zh="深入与社区" data-en="Explore & community">深入与社区</p>
      <div class="m-links">
        <a href="blueprint.html#commits" data-zh="main 最新提交动态" data-en="Latest commits on main">main 最新提交动态</a>
        <a href="brand.html#origin" data-zh="名字由来 olla + ma + x" data-en="Name origin olla + ma + x">名字由来 olla + ma + x</a>
        <a class="m-set-link" href="settings.html" data-zh="设置（外观 / 语言 / 缓存）" data-en="Settings (theme / language / cache)">设置（外观 / 语言 / 缓存）</a>
        <a href="https://github.com/ollamax/ollamax" target="_blank" rel="noopener noreferrer">GitHub ↗</a>
        <a href="https://ollama.com/" target="_blank" rel="noopener noreferrer" data-zh="上游 Ollama 官网 ↗" data-en="Upstream Ollama ↗">上游 Ollama 官网 ↗</a>
      </div>
    </div>
    <a class="btn btn-amber btn-lg m-dl" href="{{{{DL_URL}}}}" download="OllamaxSetup.exe"><span data-zh="下载 Windows 安装包" data-en="Download Windows installer">下载 Windows 安装包</span></a>
  </nav>
</header>
<div class="gnav-curtain" id="gnavCurtain" aria-hidden="true"></div>'''
open(os.path.join(PARTIALS, 'header.html'), 'w', encoding='utf-8').write(header_html + '\n')

# ---- 3. Shared footer (4 clean columns, all real page links) ----
footer_html = '''<footer class="site-footer">
  <div class="container">
    <div class="ftr-top">
      <div class="ftr-brand-col">
        <div class="ftr-brand">{{BRAND_MARK}}<span>ollamax</span></div>
        <p class="ftr-note" data-zh="基于 Ollama 深度修改的可插拔发行版。万物皆插件，把本地推理的选择权交还给你。" data-en="A pluggable distribution deeply rebuilt on Ollama. Everything is a plugin — local inference choices belong to you.">基于 Ollama 深度修改的可插拔发行版。万物皆插件，把本地推理的选择权交还给你。</p>
      </div>
      <div class="ftr-col">
        <h4 data-zh="产品" data-en="Product">产品</h4>
        <ul>
          <li><a href="download.html" data-zh="下载桌面客户端" data-en="Download app">下载桌面客户端</a></li>
          <li><a href="playground.html" data-zh="浏览器在线试玩" data-en="Play in browser">浏览器在线试玩</a></li>
          <li><a href="blueprint.html#blueprint" data-zh="功能蓝图与路线" data-en="Blueprint & roadmap">功能蓝图与路线</a></li>
          <li><a href="blueprint.html#commits" data-zh="main 提交动态" data-en="Commits on main">main 提交动态</a></li>
        </ul>
      </div>
      <div class="ftr-col">
        <h4 data-zh="开发者" data-en="Developers">开发者</h4>
        <ul>
          <li><a href="blueprint.html#engine" data-zh="可插拔推理引擎" data-en="Pluggable engines">可插拔推理引擎</a></li>
          <li><a href="blueprint.html#agent" data-zh="Agent 与本地端点" data-en="Agent & local API">Agent 与本地端点</a></li>
          <li><a href="https://github.com/ollamax/ollamax" target="_blank" rel="noopener noreferrer" data-zh="GitHub 仓库" data-en="GitHub repo">GitHub 仓库</a></li>
          <li><a href="https://github.com/ollamax/ollamax/issues" target="_blank" rel="noopener noreferrer" data-zh="Issues 反馈" data-en="Issues & feedback">Issues 反馈</a></li>
        </ul>
      </div>
      <div class="ftr-col">
        <h4 data-zh="品牌与支持" data-en="Brand & support">品牌与支持</h4>
        <ul>
          <li><a href="brand.html#manifesto" data-zh="核心主旨手稿" data-en="Manifesto sketches">核心主旨手稿</a></li>
          <li><a href="brand.html#origin" data-zh="名字由来" data-en="Name origin">名字由来</a></li>
          <li><a href="download.html#hashBody" data-zh="SHA-256 完整性校验" data-en="SHA-256 verification">SHA-256 完整性校验</a></li>
          <li><a href="{{SBOM_URL}}" target="_blank" rel="noopener noreferrer" data-zh="SBOM 物料清单" data-en="SBOM manifest">SBOM 物料清单</a></li>
          <li><a href="settings.html" data-zh="设置" data-en="Settings">设置</a></li>
        </ul>
      </div>
    </div>
    <div class="ftr-legal">
      <div data-zh="Ollamax 是基于 Ollama 的社区开源发行版，与 Ollama 官方无隶属或背书关系。Ollama 及相关标识权利归其各自权利人所有。" data-en="Ollamax is a community open-source distribution built on Ollama, with no affiliation or endorsement from official Ollama. Ollama and related marks belong to their respective owners.">Ollamax 是基于 Ollama 的社区开源发行版，与 Ollama 官方无隶属或背书关系。Ollama 及相关标识权利归其各自权利人所有。</div>
      <div class="ftr-legal-row">
        <span>© 2026 Ollamax Contributors · MIT License</span>
        <div class="ftr-legal-links">
          <button type="button" class="build-pill" id="buildPill" aria-label="查看版本与更新设置" data-aria-zh="查看版本与更新设置" data-aria-en="Open version and update settings"><span class="build-dot" aria-hidden="true"></span><span id="buildPillText">{{APP_VERSION}}</span></button>
          <a href="{{REL_PAGE}}" target="_blank" rel="noopener noreferrer">Release Notes</a>
          <a href="https://github.com/ollamax/ollamax" target="_blank" rel="noopener noreferrer">Source Code</a>
        </div>
      </div>
    </div>
  </div>
</footer>'''
open(os.path.join(PARTIALS, 'footer.html'), 'w', encoding='utf-8').write(footer_html + '\n')


# ---- Helpers for body composition ----
OWNER = {
    'top': 'index.html',
    'stage': 'index.html',
    'faq': 'index.html',
    'playground': 'playground.html',
    'download': 'download.html',
    'engine': 'blueprint.html',
    'agent': 'blueprint.html',
    'blueprint': 'blueprint.html',
    'bp-roadmap': 'blueprint.html',
    'commits': 'blueprint.html',
    'manifesto': 'brand.html',
    'origin': 'brand.html',
    'settings': 'settings.html',
}


def crossify(root_el, current_file):
    for a in root_el.iter('a'):
        h = a.get('href') or ''
        if h.startswith('#') and len(h) > 1:
            target_id = h[1:]
            owner = OWNER.get(target_id)
            if owner and owner != current_file:
                a.set('href', owner + h)
                if a.get('data-open-hash'):
                    del a.attrib['data-open-hash']
    return root_el


def wrap_main(inner, cls=''):
    c = f' class="{cls}"' if cls else ''
    return f'<main id="top"{c}>\n{inner}\n</main>\n'


def page_head(crumb_zh, crumb_en, kicker, title_zh, title_en, sub_zh, sub_en, meta_html='', chips_html=''):
    meta_block = f'<div class="page-meta-pills">{meta_html}</div>' if meta_html else ''
    chips_block = f'<div class="page-chips">{chips_html}</div>' if chips_html else ''
    return f'''<section class="page-head">
  <div class="container page-head-in">
    <nav class="crumb" aria-label="Breadcrumb"><a href="index.html" data-zh="首页" data-en="Home">首页</a><span aria-hidden="true">/</span><span>{crumb_zh if crumb_zh == crumb_en else f'<span data-zh="{crumb_zh}" data-en="{crumb_en}">{crumb_zh}</span>'}</span></nav>
    <div class="page-kicker" data-nolang>{kicker}</div>
    <h1 data-zh="{title_zh}" data-en="{title_en}">{title_zh}</h1>
    <p class="page-sub" data-zh="{sub_zh}" data-en="{sub_en}">{sub_zh}</p>
    {meta_block}
    {chips_block}
  </div>
</section>'''


# ---- index.body.html ----
hero = copy.deepcopy(doc.xpath('//main/section[contains(@class,"hero")]')[0])
hero_inner = hero.xpath('./div[contains(@class,"hero-inner")]')[0]
for a in hero_inner.iter('a'):
    h = a.get('href') or ''
    if h == '#playground':
        a.set('href', 'playground.html')
    elif h == '#commits':
        a.set('href', 'blueprint.html#commits')
stage_el = copy.deepcopy(by_id('stage'))
prov_el = copy.deepcopy(doc.xpath('//main/section[contains(@class,"provenance")]')[0])
faq_el = copy.deepcopy(by_id('faq'))

hero_new = f'<section class="hero" aria-labelledby="heroTitle">\n{ser(hero_inner)}\n{ser(stage_el)}\n</section>'

pillars_html = '''<section class="home-sec" aria-labelledby="pillarsTitle">
  <div class="container">
    <div class="sec-top">
      <div>
        <div class="page-kicker" data-nolang>WHY OLLAMAX</div>
        <h2 id="pillarsTitle" data-zh="把选择权和显存，都还给你" data-en="Your engines. Your VRAM. Your rules.">把选择权和显存，都还给你</h2>
        <p class="sec-sub" data-zh="三句话讲清 Ollamax 和官方 Ollama 的不同。想深入哪一条，点进去只看那一页。" data-en="Three differences from upstream Ollama. Jump straight to the page that covers what you care about.">三句话讲清 Ollamax 和官方 Ollama 的不同。想深入哪一条，点进去只看那一页。</p>
      </div>
      <a class="sec-more" href="blueprint.html"><span data-zh="查看完整技术蓝图" data-en="Full technical blueprint">查看完整技术蓝图</span><span aria-hidden="true">→</span></a>
    </div>
    <div class="pillar-grid">
      <a class="pillar-card" href="blueprint.html#engine">
        <div class="pillar-ico" aria-hidden="true"><svg viewBox="0 0 24 24"><use href="#i-branch"></use></svg></div>
        <div class="pillar-kicker" data-nolang>01 · PLUGGABLE ENGINE</div>
        <h3 data-zh="推理引擎想换就换" data-en="Swap inference engines freely">推理引擎想换就换</h3>
        <p data-zh="主程序和 llama.cpp 解耦。官方原版、CUDA / Vulkan 编译版、魔改版甚至三元量化后端，替换引擎目录就能换。" data-en="App and llama.cpp are decoupled. Drop in upstream, CUDA/Vulkan builds, or a custom fork by pointing to another folder.">主程序和 llama.cpp 解耦。官方原版、CUDA / Vulkan 编译版、魔改版甚至三元量化后端，替换引擎目录就能换。</p>
        <span class="pillar-more" data-zh="看引擎解耦架构 →" data-en="Explore engine architecture →">看引擎解耦架构 →</span>
      </a>
      <a class="pillar-card" href="blueprint.html#agent">
        <div class="pillar-ico" aria-hidden="true"><svg viewBox="0 0 24 24"><use href="#i-sliders"></use></svg></div>
        <div class="pillar-kicker" data-nolang>02 · AGENT &amp; API</div>
        <h3 data-zh="本地 API 与 Agent 友好" data-en="Local API built for agents">本地 API 与 Agent 友好</h3>
        <p data-zh="兼容 OpenAI 接口习惯，支持局域网共享与密钥管理；主流 Agent 工具链填一个本地地址就能接上。" data-en="OpenAI-compatible endpoints, LAN sharing and API key controls — connect mainstream agent tooling in one address.">兼容 OpenAI 接口习惯，支持局域网共享与密钥管理；主流 Agent 工具链填一个本地地址就能接上。</p>
        <span class="pillar-more" data-zh="看端点与 Agent 说明 →" data-en="See API & agent details →">看端点与 Agent 说明 →</span>
      </a>
      <a class="pillar-card" href="playground.html">
        <div class="pillar-ico" aria-hidden="true"><svg viewBox="0 0 24 24"><use href="#i-play"></use></svg></div>
        <div class="pillar-kicker" data-nolang>03 · ZERO INSTALL</div>
        <h3 data-zh="不装软件，网页里直接跑" data-en="Run a model right here — no install">不装软件，网页里直接跑</h3>
        <p data-zh="WebGPU + WebLLM 在线试玩 Qwen3-0.6B。权重默认走魔搭源，推理在本机显卡完成，模型缓存可随时一键删除。" data-en="WebGPU + WebLLM running Qwen3-0.6B. Weights from ModelScope by default, inference on your GPU, deletable anytime.">WebGPU + WebLLM 在线试玩 Qwen3-0.6B。权重默认走魔搭源，推理在本机显卡完成，模型缓存可随时一键删除。</p>
        <span class="pillar-more" data-zh="立即打开在线试玩 →" data-en="Open the playground →">立即打开在线试玩 →</span>
      </a>
    </div>
  </div>
</section>'''

pg_spot_html = '''<section class="home-sec" aria-label="在线试玩">
  <div class="container">
    <div class="pg-spotlight">
      <div class="pg-spot-copy">
        <div class="page-kicker" data-nolang>BROWSER PLAYGROUND</div>
        <h2 data-zh="先别急着下载。现在就能聊一句试试。" data-en="Not ready to download? Talk to a model right now.">先别急着下载。现在就能聊一句试试。</h2>
        <p data-zh="全新独立的在线实验室页面：默认从 ModelScope 魔搭拉取 Qwen3-0.6B 权重，国内家庭宽带也能顺畅下载。全部推理在你的浏览器里完成，不经过我们的服务器——因为我们根本没有聊天服务器。" data-en="A dedicated playground page: pulls Qwen3-0.6B weights from ModelScope by default so home Wi-Fi in China works smoothly. All inference happens in your browser — we don't even have a chat server.">全新独立的在线实验室页面：默认从 ModelScope 魔搭拉取 Qwen3-0.6B 权重，国内家庭宽带也能顺畅下载。全部推理在你的浏览器里完成，不经过我们的服务器——因为我们根本没有聊天服务器。</p>
        <div class="pg-spot-btns">
          <a class="btn btn-amber btn-lg" href="playground.html" data-zh="进入网页试玩实验室" data-en="Open browser playground">进入网页试玩实验室</a>
          <a class="btn btn-outline btn-lg" href="download.html" data-zh="或下载 Windows 客户端" data-en="Or get the desktop app">或下载 Windows 客户端</a>
        </div>
      </div>
      <div class="pg-spec-card" data-nolang aria-label="Playground specs">
        <div class="pg-spec-row"><span>MODEL</span><b>Qwen3-0.6B · 4-bit</b></div>
        <div class="pg-spec-row"><span>WEIGHTS</span><b>ModelScope 魔搭</b></div>
        <div class="pg-spec-row"><span>RUNTIME</span><b>WebLLM · WebGPU</b></div>
        <div class="pg-spec-row"><span>PRIVACY</span><b>0 cloud upload</b></div>
      </div>
    </div>
  </div>
</section>'''

brand_teaser_html = '''<section class="home-sec" aria-labelledby="brandTeaserTitle">
  <div class="container">
    <div class="brand-teaser">
      <div class="bt-copy">
        <div class="page-kicker" data-nolang>FROM THE NOTEBOOK</div>
        <div class="bt-hand" id="brandTeaserTitle" data-zh="写在纸上的话，要算数。" data-en="Written on paper. Meant to be kept.">写在纸上的话，要算数。</div>
        <div class="bt-latin" data-nolang aria-hidden="true">Everything is a plugin.</div>
        <p data-zh="Ollamax 的名字拆开来是 olla + ma + x。我们把这句话、模型的分法、以及哪些功能还是手稿，都画成了六张纸卡。点进去看看哪几张已经是现货，哪几张还在图纸上。" data-en="Ollamax breaks down into olla + ma + x. We sketched the name, the engine slots, and what is still on paper into six cards — shipping builds vs roadmap notes.">Ollamax 的名字拆开来是 olla + ma + x。我们把这句话、模型的分法、以及哪些功能还是手稿，都画成了六张纸卡。点进去看看哪几张已经是现货，哪几张还在图纸上。</p>
        <div class="pg-spot-btns">
          <a class="btn btn-outline btn-lg" href="brand.html" data-zh="翻开六张手绘手稿" data-en="Read the six sketches">翻开六张手绘手稿</a>
          <a class="sec-more" href="brand.html#origin"><span data-zh="名字由来" data-en="Name origin">名字由来</span><span aria-hidden="true">→</span></a>
        </div>
      </div>
      <div class="bt-art" aria-hidden="true">
        <div class="bt-note">
          <span class="washi"></span>
          <div class="bt-ava">{{BRAND_MARK}}</div>
          <div class="bt-latin" style="font-size:24px">olla + ma + x</div>
        </div>
      </div>
    </div>
  </div>
</section>'''

home_cm_html = '''<section class="home-sec" aria-labelledby="homeCmTitle">
  <div class="container">
    <div class="sec-top">
      <div>
        <div class="page-kicker" data-nolang>LIVE FROM MAIN</div>
        <h2 id="homeCmTitle" data-zh="代码每天都在往前走" data-en="main moves fast. Here is where it stands.">代码每天都在往前走</h2>
        <p class="sec-sub" data-zh="官网不再硬编码某个旧版本的故事。这里直接摘取 main 分支最近的提交快照，完整动态在蓝图页实时拉取。" data-en="No hardcoded release story here — these are the latest main branch commits, with the full live feed on the blueprint page.">官网不再硬编码某个旧版本的故事。这里直接摘取 main 分支最近的提交快照，完整动态在蓝图页实时拉取。</p>
      </div>
      <a class="sec-more" href="blueprint.html#commits"><span data-zh="查看 main 完整提交动态" data-en="Full main commit feed">查看 main 完整提交动态</span><span aria-hidden="true">→</span></a>
    </div>
    <div class="home-cm-box" id="homeCommitList" data-nolang></div>
  </div>
</section>'''

final_cta_html = '''<section class="final-cta">
  <div class="container final-cta-in">
    <h2 data-zh="现在就用你自己的机器跑模型。" data-en="Run models on your own machine, today.">现在就用你自己的机器跑模型。</h2>
    <p><span data-zh="下载桌面版完整体验，或者先在浏览器里直接聊几句。版本统一为 " data-en="Get the full desktop app, or chat right in your browser. One aligned version: "></span><span data-zh="下载桌面版完整体验，或者先在浏览器里直接聊几句。版本统一为 " data-en=""></span><code data-nolang>{{APP_VERSION}}</code></p>
    <div class="final-cta-btns">
      <a class="btn btn-amber btn-lg" href="{{DL_URL}}" download="OllamaxSetup.exe" data-zh="下载 Windows 安装包" data-en="Download for Windows">下载 Windows 安装包</a>
      <a class="btn btn-outline btn-lg" href="playground.html" data-zh="免下载网页试玩" data-en="Play in browser">免下载网页试玩</a>
    </div>
  </div>
</section>'''
# Clean up duplicate span text in final CTA paragraph: build a clean single-span version
final_cta_html = '''<section class="final-cta">
  <div class="container final-cta-in">
    <h2 data-zh="现在就用你自己的机器跑模型。" data-en="Run models on your own machine, today.">现在就用你自己的机器跑模型。</h2>
    <p data-zh="下载桌面版完整体验，或者先在浏览器里直接聊几句。安装包版本与官网版本号保持一致。" data-en="Get the full desktop app, or chat right in your browser. Installer and site share one version number.">下载桌面版完整体验，或者先在浏览器里直接聊几句。安装包版本与官网版本号保持一致。</p>
    <div class="page-meta-pills" style="justify-content:center;margin:-10px 0 22px"><span class="meta-pill">{{APP_VERSION}} · Windows x64</span></div>
    <div class="final-cta-btns">
      <a class="btn btn-amber btn-lg" href="{{DL_URL}}" download="OllamaxSetup.exe" data-zh="下载 Windows 安装包" data-en="Download for Windows">下载 Windows 安装包</a>
      <a class="btn btn-outline btn-lg" href="playground.html" data-zh="免下载网页试玩" data-en="Play in browser">免下载网页试玩</a>
    </div>
  </div>
</section>'''

index_main = wrap_main('\n'.join([
    hero_new, ser(prov_el), pillars_html, pg_spot_html, brand_teaser_html, home_cm_html, ser(faq_el), final_cta_html
]))
open(os.path.join(PAGES_DIR, 'index.body.html'), 'w', encoding='utf-8').write(index_main)

# ---- playground.body.html ----
pg_main = wrap_main('\n'.join([
    page_head('在线试玩', 'Playground', 'WEBGPU · WEBLLM · MODELSCOPE',
              '浏览器里直接跑模型。', 'Run a model right in your browser.',
              '不用下载安装包。Qwen3-0.6B 直接在你的显卡上推理，模型权重默认从魔搭拉取，对话与权重只存在本机浏览器里，随时可以一键彻底删除。',
              'No installer needed. Qwen3-0.6B runs on your GPU, weights come from ModelScope by default, and both weights and chats stay in your browser — deletable anytime.',
              meta_html='<span class="meta-pill"><span class="dot-ok"></span>Qwen3-0.6B · 4-bit</span><span class="meta-pill">ModelScope 魔搭默认源</span><span class="meta-pill">0 云端上传</span>',
              chips_html='<a class="page-chip" href="#playground" data-zh="打开试玩台 ↓" data-en="Jump to playground ↓">打开试玩台 ↓</a><a class="page-chip" href="download.html" data-zh="下载桌面完整版" data-en="Get desktop app">下载桌面完整版</a><a class="page-chip" href="settings.html" data-zh="设置与缓存清理" data-en="Settings & cache">设置与缓存清理</a>'),
    ser(by_id('playground')),
    '''<section class="pg-note-strip"><div class="container"><div class="pg-note-grid">
      <div class="pg-note-item"><h3 data-zh="国内网络也友好" data-en="Friendly to networks in China">国内网络也友好</h3><p data-zh="权重默认源是 ModelScope 魔搭，推理 WASM 内核默认走 Gcore 加速节点，也可以手动切换镜像源对比速度。" data-en="Weights default to ModelScope and WASM kernels default to Gcore acceleration, with manual mirror switching available.">权重默认源是 ModelScope 魔搭，推理 WASM 内核默认走 Gcore 加速节点，也可以手动切换镜像源对比速度。</p></div>
      <div class="pg-note-item"><h3 data-zh="聊天和权重都不出本机" data-en="Chats and weights stay local">聊天和权重都不出本机</h3><p data-zh="对话只在当前页面内存中（除非你主动勾选保存）。模型权重缓存在浏览器 Cache Storage，不上传到任何远端。" data-en="Chats live in page memory unless you opt in to saving. Model weights sit in browser Cache Storage, never uploaded.">对话只在当前页面内存中（除非你主动勾选保存）。模型权重缓存在浏览器 Cache Storage，不上传到任何远端。</p></div>
      <div class="pg-note-item"><h3 data-zh="玩完可以彻底擦干净" data-en="Clean up completely when done">玩完可以彻底擦干净</h3><p data-zh="点试玩台上的「删除模型」即可移除权重；也可以去设置页「存储与缓存」单独管理网页模型缓存，不碰外观语言偏好。" data-en="Use Delete model in the playground, or manage web model caches under Settings → Storage without touching preferences.">点试玩台上的「删除模型」即可移除权重；也可以去设置页「存储与缓存」单独管理网页模型缓存，不碰外观语言偏好。</p></div>
    </div></div></section>'''
]))
open(os.path.join(PAGES_DIR, 'playground.body.html'), 'w', encoding='utf-8').write(pg_main)

# ---- download.body.html ----
dl_quick = '''<section class="home-sec" style="padding-top:6px;padding-bottom:24px">
  <div class="container">
    <div class="dl-quick">
      <div class="os-tabs" role="tablist" aria-label="选择操作系统" data-aria-zh="选择操作系统" data-aria-en="Choose operating system">
        <button type="button" class="os-tab-btn" role="tab" id="osTab-windows" data-os-tab="windows" aria-controls="osPanel-windows" aria-selected="true" tabindex="0"><span data-zh="Windows" data-en="Windows">Windows</span></button>
        <button type="button" class="os-tab-btn" role="tab" id="osTab-macos" data-os-tab="macos" aria-controls="osPanel-macos" aria-selected="false" tabindex="-1"><span data-zh="macOS" data-en="macOS">macOS</span></button>
        <button type="button" class="os-tab-btn" role="tab" id="osTab-linux" data-os-tab="linux" aria-controls="osPanel-linux" aria-selected="false" tabindex="-1"><span data-zh="Linux" data-en="Linux">Linux</span></button>
      </div>
      <div class="os-panel" role="tabpanel" id="osPanel-windows" aria-labelledby="osTab-windows">
        <div class="os-dl-row">
          <a class="btn btn-amber btn-lg" href="{{DL_URL}}" download="OllamaxSetup.exe" data-zh="下载 Windows 安装包" data-en="Download for Windows">下载 Windows 安装包</a>
          <a class="btn btn-outline" href="download.html#download" data-zh="查看版本详情与 SHA-256 ↓" data-en="Version details & SHA-256 ↓">查看版本详情与 SHA-256 ↓</a>
        </div>
        <p class="os-dl-note" data-zh="OllamaxSetup.exe · 25.5 MB（26,780,714 字节）· Windows x64 · 与安装包 tag 对齐的版本号。如果直连 GitHub 下载较慢，可以右键复制下载链接交给你的下载工具加速；文件一致性可用下方 SHA-256 核对。" data-en="OllamaxSetup.exe · 25.5 MB (26,780,714 bytes) · Windows x64 · aligned with the installer tag. If direct GitHub download is slow, copy the link into your download manager and verify SHA-256 below.">OllamaxSetup.exe · 25.5 MB（26,780,714 字节）· Windows x64 · 与安装包 tag 对齐的版本号。如果直连 GitHub 下载较慢，可以右键复制下载链接交给你的下载工具加速；文件一致性可用下方 SHA-256 核对。</p>
      </div>
      <div class="os-panel" role="tabpanel" id="osPanel-macos" aria-labelledby="osTab-macos" hidden>
        <p class="os-dl-note" style="margin-bottom:14px" data-zh="macOS 安装包尚未包含在本次预发布中，我们不会给你放一个假下载按钮。可以关注 main 分支进展，或者直接在浏览器里体验模型推理。" data-en="A macOS package is not part of this prerelease yet — we won't show a fake download button. Follow main or try the browser playground.">macOS 安装包尚未包含在本次预发布中，我们不会给你放一个假下载按钮。可以关注 main 分支进展，或者直接在浏览器里体验模型推理。</p>
        <div class="os-dl-row" style="margin-bottom:0">
          <a class="btn btn-outline" href="blueprint.html#commits" data-zh="看 main 构建进展" data-en="Track main commits">看 main 构建进展</a>
          <a class="btn btn-amber" href="playground.html" data-zh="先在网页直接试玩" data-en="Try in browser now">先在网页直接试玩</a>
        </div>
      </div>
      <div class="os-panel" role="tabpanel" id="osPanel-linux" aria-labelledby="osTab-linux" hidden>
        <p class="os-dl-note" style="margin-bottom:14px" data-zh="Linux 安装包尚未包含在本次预发布中。欢迎从 GitHub 获取源码自行构建，或先在网页试玩体验 Qwen3-0.6B 本地推理。" data-en="A Linux package is not part of this prerelease yet. Build from source on GitHub, or try Qwen3-0.6B in the playground.">Linux 安装包尚未包含在本次预发布中。欢迎从 GitHub 获取源码自行构建，或先在网页试玩体验 Qwen3-0.6B 本地推理。</p>
        <div class="os-dl-row" style="margin-bottom:0">
          <a class="btn btn-outline" href="https://github.com/ollamax/ollamax" target="_blank" rel="noopener noreferrer" data-zh="前往 GitHub 仓库 ↗" data-en="GitHub repository ↗">前往 GitHub 仓库 ↗</a>
          <a class="btn btn-amber" href="playground.html" data-zh="先在网页直接试玩" data-en="Try in browser now">先在网页直接试玩</a>
        </div>
      </div>
    </div>
  </div>
</section>'''
dl_main = wrap_main('\n'.join([
    page_head('下载', 'Download', 'DOWNLOAD · RELEASE',
              '下载 Ollamax。', 'Download Ollamax.',
              '开箱即用的中文本地 AI 工作台。官网版本号与 GitHub 安装包 tag 完全对齐，不再维护另一套网页版本号。',
              'A local AI workbench that speaks Chinese out of the box. The website and installer share one exact release tag — no separate web version number.',
              meta_html='<span class="meta-pill"><span class="dot-ok"></span>{{APP_VERSION}}</span><span class="meta-pill">Windows x64</span><span class="meta-pill">SHA-256 / SBOM</span>'),
    dl_quick,
    ser(by_id('download')),
]))
dl_main = crossify(etree.fromstring(dl_main.encode('utf-8')) if False else html.fromstring(dl_main), 'download.html')
# wrap back main properly
dl_main_str = ser(dl_main)
open(os.path.join(PAGES_DIR, 'download.body.html'), 'w', encoding='utf-8').write(dl_main_str + '\n')

# ---- blueprint.body.html ----
bp_head = page_head('技术蓝图', 'Blueprint', 'ARCHITECTURE · ROADMAP · MAIN',
                    '架构、图纸与正在发生的事。', 'Architecture, sketches & live progress.',
                    '把「已经在 Beta 1 里能用的」和「还在手稿上的」放在同一套透明坐标里。这一页讲引擎、端点、路线图和 main 分支最新提交。',
                    'Shipping Beta 1 capabilities and paper-blueprint plans, side by side and honestly labeled. Engine slots, endpoints, roadmap, and live commits from main.',
                    chips_html='<a class="page-chip" href="#engine" data-zh="可插拔引擎" data-en="Engine slots">可插拔引擎</a><a class="page-chip" href="#agent" data-zh="Agent 与端点" data-en="Agent & API">Agent 与端点</a><a class="page-chip" href="#blueprint" data-zh="开源路线图" data-en="Roadmap">开源路线图</a><a class="page-chip" href="#commits" data-zh="main 提交动态" data-en="Main commits">main 提交动态</a>')
bs = copy.deepcopy(doc.xpath('//main/div[contains(@class,"band-stack")]')[0])
bp_main = wrap_main('\n'.join([
    bp_head,
    ser(crossify(bs, 'blueprint.html')),
    ser(crossify(copy.deepcopy(by_id('blueprint')), 'blueprint.html')),
    ser(crossify(copy.deepcopy(by_id('commits')), 'blueprint.html')),
]))
open(os.path.join(PAGES_DIR, 'blueprint.body.html'), 'w', encoding='utf-8').write(bp_main)

# ---- brand.body.html ----
brand_head = '''<section class="page-head" style="padding-bottom:8px">
  <div class="container page-head-in">
    <nav class="crumb" aria-label="Breadcrumb"><a href="index.html" data-zh="首页" data-en="Home">首页</a><span aria-hidden="true">/</span><span data-zh="手稿与品牌" data-en="Manifesto & brand">手稿与品牌</span></nav>
    <div class="page-kicker" data-nolang>SKETCHES · ORIGIN · ALPACA</div>
    <h1 data-zh="写在纸上的理由。" data-en="Reasons written on paper.">写在纸上的理由。</h1>
    <p class="page-sub" data-zh="这六张纸卡不是装饰，是我们判断功能成色的尺子。往下滑一点就能看到每一张手稿的笔迹动画，也能点筛选只看现货或只看图纸。" data-en="Six cards, not decoration — our yardstick for what is real versus planned. Scroll to watch the ink draw itself, or filter by shipping vs blueprint.">这六张纸卡不是装饰，是我们判断功能成色的尺子。往下滑一点就能看到每一张手稿的笔迹动画，也能点筛选只看现货或只看图纸。</p>
    <div class="bt-latin" style="margin-top:14px" data-nolang>Everything is a plugin.</div>
  </div>
</section>'''
brand_main = wrap_main('\n'.join([
    brand_head,
    ser(crossify(copy.deepcopy(by_id('manifesto')), 'brand.html')),
    ser(crossify(copy.deepcopy(by_id('origin')), 'brand.html')),
]))
open(os.path.join(PAGES_DIR, 'brand.body.html'), 'w', encoding='utf-8').write(brand_main)

# ---- settings.body.html ----
set_sec = copy.deepcopy(by_id('settings'))
if 'hidden' in set_sec.attrib:
    del set_sec.attrib['hidden']
for a in set_sec.iter('a'):
    if a.get('id') == 'settingsBackBtn':
        a.set('href', 'index.html')
# Update deep clean description honestly (model weights preserved)
for p in set_sec.iter('p'):
    zh = p.get('data-zh') or ''
    if '清除 Cache Storage 并预取最新页面后重新加载' in zh:
        p.set('data-zh', '当浏览器或代理缓存一直发旧页面时使用。清除非模型类的 Cache Storage 缓存并重新加载最新页面；你的外观、语言设置和已下载的网页模型权重都会保留。')
        p.set('data-en', 'Use when a browser or proxy keeps serving stale pages. Clears non-model cache entries and reloads fresh HTML; keeps your theme, language, and downloaded web model weights.')
        p.text = p.get('data-zh')

# Append WebLLM model cache management card inside storage pane
storage_pane = by_id('setPane-storage')  # original lookup ok (within doc); find inside copied set_sec
storage_pane = set_sec.get_element_by_id('setPane-storage')
content_div = None
for ch in storage_pane:
    if isinstance(ch.tag, str) and ch.get('class') == 'set-card':
        content_div = ch
assert content_div is not None
card2 = '''<h2 class="set-group-title" data-zh="网页试玩模型（WebLLM）" data-en="Web Playground Models">网页试玩模型（WebLLM）</h2>
<div class="set-card">
  <div class="set-row">
    <div class="set-row-txt">
      <strong data-zh="本机模型权重缓存" data-en="Local model weights cache">本机模型权重缓存</strong>
      <p id="setWebModelsInfo">正在扫描本机模型缓存…</p>
    </div>
    <button type="button" class="set-btn" id="setRefreshModelsBtn" data-zh="刷新" data-en="Refresh">刷新</button>
  </div>
  <div class="set-row">
    <div class="set-row-txt">
      <strong data-zh="单独删除网页模型" data-en="Delete web models only">单独删除网页模型</strong>
      <p data-zh="只清理浏览器 Cache Storage 里 webllm 开头的模型权重，不影响外观与语言偏好，也不会动桌面客户端的模型目录。" data-en="Removes only webllm* model caches from browser Cache Storage. Keeps theme/language settings and desktop model folders untouched.">只清理浏览器 Cache Storage 里 webllm 开头的模型权重，不影响外观与语言偏好，也不会动桌面客户端的模型目录。</p>
    </div>
    <button type="button" class="set-btn set-btn-warn" id="setClearWebModelsBtn" data-nolang>删除网页模型缓存</button>
  </div>
</div>'''
frag = html.fragment_fromstring(card2, create_parent='div')
idx = list(storage_pane).index(content_div) + 1
for i, el in enumerate(frag):
    storage_pane.insert(idx + i, el)

settings_main = wrap_main(ser(set_sec), cls='settings-main')
open(os.path.join(PAGES_DIR, 'settings.body.html'), 'w', encoding='utf-8').write(settings_main)

# ---- pages.json ----
pages_cfg = [
    {
        'slug': 'home', 'file': 'index.html', 'body': 'index.body.html',
        'titleZh': 'Ollamax — 万物皆插件。基于 Ollama 深度修改的本地推理发行版',
        'titleEn': 'Ollamax — Everything is a plugin. Local inference, rebuilt on Ollama.',
        'descZh': 'Ollamax 是基于 Ollama 深度修改的开源社区发行版：可插拔推理引擎、ModelScope 魔搭模型源、原生中文界面，还能免下载在浏览器里直接跑模型。',
        'descEn': 'Ollamax is an open-source community distribution built on Ollama: pluggable inference engines, ModelScope sources, native Chinese UI, and a zero-install browser playground.',
        'extraBundles': [], 'hasCommitsSnapshot': True,
    },
    {
        'slug': 'playground', 'file': 'playground.html', 'body': 'playground.body.html',
        'titleZh': '在线试玩 — Ollamax 浏览器本地推理实验室',
        'titleEn': 'Playground — Ollamax Browser Local Inference Lab',
        'descZh': '无需下载安装包，在浏览器里通过 WebGPU + WebLLM 直接运行 Qwen3-0.6B。默认魔搭权重源与国内加速推理库，对话不上云，模型缓存一键可删。',
        'descEn': 'Run Qwen3-0.6B locally in your browser via WebGPU + WebLLM. ModelScope weights and fast kernel mirrors by default, private chats, one-click cache cleanup.',
        'extraBundles': ['playground'], 'hasCommitsSnapshot': False,
    },
    {
        'slug': 'download', 'file': 'download.html', 'body': 'download.body.html',
        'titleZh': '下载 Ollamax — Windows 安装包与完整性校验',
        'titleEn': 'Download Ollamax — Windows Installer & Verification',
        'descZh': '下载 Ollamax Windows x64 安装包，版本号与安装包 tag 完全对齐。查看 SHA-256、SBOM 与 Release 签名信息。',
        'descEn': 'Download Ollamax for Windows x64, with version numbers aligned to the installer tag. SHA-256, SBOM, and release links included.',
        'extraBundles': [], 'hasCommitsSnapshot': False,
    },
    {
        'slug': 'blueprint', 'file': 'blueprint.html', 'body': 'blueprint.body.html',
        'titleZh': '技术蓝图 — Ollamax 引擎架构、路线图与 main 提交动态',
        'titleEn': 'Blueprint — Ollamax Engine Architecture, Roadmap & Main Commits',
        'descZh': '了解 Ollamax 可插拔 llama.cpp 引擎架构、KV 缓存 SSD 迁移蓝图、Agent 与本地端点规划，并查看 GitHub main 分支最新提交动态。',
        'descEn': 'Pluggable llama.cpp architecture, KV-cache SSD offload roadmap, Agent and local API plans, and live main branch commit history.',
        'extraBundles': ['blueprint'], 'hasCommitsSnapshot': True,
    },
    {
        'slug': 'brand', 'file': 'brand.html', 'body': 'brand.body.html',
        'titleZh': '手稿与名字由来 — Ollamax 品牌与手绘卡片画廊',
        'titleEn': 'Manifesto & Name Origin — Ollamax Sketches',
        'descZh': '六张手绘纸卡与 olla + ma + x 的名字由来：为什么 Ollama 拆成 Olla 和 X，为什么万物皆插件。',
        'descEn': 'Six hand-drawn cards and the story behind olla + ma + x: why everything is a plugin, sketched on paper.',
        'extraBundles': [], 'hasCommitsSnapshot': False,
    },
    {
        'slug': 'settings', 'file': 'settings.html', 'body': 'settings.body.html',
        'titleZh': '设置 — Ollamax 外观、语言、版本与缓存',
        'titleEn': 'Settings — Ollamax Appearance, Language, Updates & Storage',
        'descZh': '设置 Ollamax 官网外观深浅色、中英文语言、查看构建指纹静默更新状态，并管理或清理本机网页模型缓存。',
        'descEn': 'Configure theme, language, build fingerprint updates, and local web model cache cleanup. Stored only in your browser.',
        'extraBundles': ['settings'], 'hasCommitsSnapshot': False,
    },
]
json.dump(pages_cfg, open(os.path.join(PAGES_DIR, 'pages.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=2)

for p in pages_cfg:
    sz = os.path.getsize(os.path.join(PAGES_DIR, p['body']))
    print(f"page {p['file']:<18} body={sz:,} B")
print('partials + page bodies written OK')
