"""E2E lane MARKET (Ollamax × ModelScope desktop plugin store):
- Boots with dedicated market bundle only; embedded ModelScope snapshot (7 real plugins, 5 categories, 2 featured).
- Cards expose real download URLs from the dataset index, category/featured badges, localized titles/descriptions.
- Search, category chips, featured-only, sort, empty state + clear filters.
- Detail modal: full metadata, SHA-256, copy ID/SHA/URL, download link, Escape/backdrop close.
- EN i18n rerenders ALL dynamic market text with zero visible CJK; switching back restores zh.
- Local upload studio: validates ollamax.plugin.json, refuses invalid manifests / bad pack filenames,
  computes SHA-256 (WebCrypto/pure fallback), builds exact format-1 index entry, downloads index-entry.json,
  copies entry & publish steps, accepts UI/contributes manifests, surfaces unknown-field warnings.
- Legacy browser-sandbox demo state (`ollamax-plugins-v1` / paper theme) is fully retired.
- 11 viewports overflow audit, light/dark, zero external network requests, zero page errors.
"""
import sys
import os
import json
import hashlib
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'lib'))
from playwright.sync_api import sync_playwright
from test_server import RunningServer
from e2e_base import LaneResult, CHROMIUM

R = LaneResult('e2e_market')

CJK_SCAN = r'''(rootSel) => {
  const root = document.querySelector(rootSel);
  if (!root) return -999;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const bad = [];
  let n;
  while ((n = walker.nextNode())) {
    const t = (n.nodeValue || '').trim();
    if (!t || !/[一-龥]/.test(t)) continue;
    const p = n.parentElement;
    if (!p) continue;
    if (p.closest('script,style,code,pre,textarea,[data-nolang],[hidden],.mono')) continue;
    const cs = getComputedStyle(p);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    bad.push(t.slice(0, 40));
  }
  return bad.length ? bad : 0;
}'''

CALC_MANIFEST = {
    'id': 'ollamax/calculator', 'name': '计算器', 'version': '0.1.0',
    'description': 'Deterministic math and unit conversion tool running out-of-process with no network access.',
    'capabilities': ['tool'], 'entry': 'bin/calc', 'engines': {'ollamax': '>=0.0.0.1 <1.0.0'},
    'license': 'MIT', 'homepage': 'https://github.com/ollamax/ollamax', 'author': 'Ollamax'
}
UI_MANIFEST = {
    'id': 'ollamax/ui-demo', 'name': 'UI 演示插件', 'version': '1.0.0',
    'description': '演示插件化界面：自定义设置分区、侧栏页面与样式注入，全部在沙箱 iframe 中运行。',
    'capabilities': ['ui'], 'entry': 'ui/page.html', 'engines': {'ollamax': '*'},
    'contributes': {'ui': {'pages': [{'id': 'demo', 'entry': 'ui/page.html'}]}}
}
CALC_PACK = b'7z\xbc\xaf\x27\x1c\x00\x04' + b'ollamax-calculator-fixture' * 8
CALC_PACK_NAME = 'ollamax-calculator-0.1.0.7z'
UI_PACK = b'7z\xbc\xaf\x27\x1c\x00\x04' + b'ollamax-ui-demo-fixture' * 10
UI_PACK_NAME = 'ollamax-ui-demo-1.0.0.7z'
CALC_PACK_SHA = hashlib.sha256(CALC_PACK).hexdigest()
UI_PACK_SHA = hashlib.sha256(UI_PACK).hexdigest()
SNAPSHOT = json.load(open(os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))),
                                      'src', 'data', 'market_index.json'), encoding='utf-8'))


def manifest_buffer(obj):
    return {'name': 'ollamax.plugin.json', 'mimeType': 'application/json',
            'buffer': json.dumps(obj, ensure_ascii=False).encode('utf-8')}


def pack_buffer(name, data):
    return {'name': name, 'mimeType': 'application/x-7z-compressed', 'buffer': data}


def body():
    with RunningServer() as srv:
        base = srv.base_url
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=CHROMIUM, headless=True, args=['--no-sandbox'])
            try:
                ctx = browser.new_context(viewport={'width': 1440, 'height': 900}, locale='zh-CN',
                                          permissions=['clipboard-read', 'clipboard-write'], accept_downloads=True)
                pg = R.attach(ctx.new_page())
                errors = []
                external = []
                pg.on('pageerror', lambda e: errors.append(str(e)))

                def on_req(req):
                    u = req.url
                    if u.startswith('http') and not u.startswith(base):
                        external.append(u[:160])
                pg.on('request', on_req)

                # ---------- A. Boot, isolated bundle, embedded snapshot, real cards ----------
                pg.goto(base + '/market.html', wait_until='domcontentloaded')
                pg.wait_for_function('() => !!window.OllamaxMarketApp && !!window.OllamaxMarket && !!window.OllamaxMarketApp.getSnapshot()', timeout=10000)
                pg.wait_for_timeout(200)

                boot = pg.evaluate('''() => {
                  const scripts = Array.from(document.querySelectorAll('script[src]')).map(s => s.getAttribute('src'));
                  const cards = Array.from(document.querySelectorAll('#mktGrid .mkt-card'));
                  const stats = {};
                  document.querySelectorAll('#mktStats [data-mkt-stat]').forEach(c => { stats[c.getAttribute('data-mkt-stat')] = c.querySelector('.mkt-stat-num').textContent; });
                  const snap = window.OllamaxMarketApp.getSnapshot();
                  const embedded = document.getElementById('marketIndexData');
                  return {
                    plugins: window.OllamaxMarketApp.getPlugins().length,
                    cards: cards.length,
                    ids: cards.map(c => c.getAttribute('data-plugin-id')),
                    cats: cards.map(c => c.getAttribute('data-category')),
                    names: cards.map(c => c.querySelector('.mkt-card-name').textContent),
                    badgesFeatured: document.querySelectorAll('#mktGrid .mkt-badge-featured').length,
                    downloadHrefs: cards.map(c => (c.querySelector('.mkt-card-actions a.mkt-btn-primary') || {}).getAttribute ? c.querySelector('.mkt-card-actions a.mkt-btn-primary').getAttribute('href') : ''),
                    downloadTargets: cards.map(c => (c.querySelector('.mkt-card-actions a.mkt-btn-primary') || {}).getAttribute ? [c.querySelector('.mkt-card-actions a.mkt-btn-primary').getAttribute('target'), c.querySelector('.mkt-card-actions a.mkt-btn-primary').getAttribute('rel')] : []),
                    stats: stats,
                    chips: Array.from(document.querySelectorAll('#mktChips [data-mkt-cat]')).map(b => [b.getAttribute('data-mkt-cat'), b.textContent, b.getAttribute('aria-pressed')]),
                    scripts: scripts,
                    hasPlayground: typeof window.OllamaxPlayground !== 'undefined',
                    hasLegacyRunner: !!document.getElementById('mktRunnerBody'),
                    hasLegacyMine: !!document.getElementById('mktInstalledList'),
                    hasLegacyReset: !!document.getElementById('mktResetBtn'),
                    h1s: document.querySelectorAll('main h1').length,
                    navCurrent: (document.querySelector('.gnav-links a[aria-current="page"]') || {}).textContent || '',
                    snapshot: {schema: snap.schema, dataset: snap.dataset, revisionShort: snap.revisionShort, plugins: snap.index.plugins.length, format: snap.index.format, packages: Object.keys(snap.packages).length},
                    embeddedOk: !!embedded && JSON.parse(embedded.textContent).revision === snap.revision,
                    embeddedType: embedded ? embedded.getAttribute('type') : '',
                    rev: document.getElementById('mktRev').textContent,
                    syncedAt: document.getElementById('mktSyncedAt').textContent,
                    datasetHref: document.getElementById('mktDatasetLink').getAttribute('href'),
                    indexHref: document.getElementById('mktIndexLink').getAttribute('href'),
                    featuredNamesZh: cards.filter(c => c.querySelector('.mkt-badge-featured')).map(c => c.querySelector('.mkt-card-name').textContent),
                    installButtons: Array.from(document.querySelectorAll('#mktGrid button')).filter(b => /安装/.test(b.textContent)).length
                  };
                }''')
                R.check('Market boots with namespace + embedded ModelScope snapshot (7 real plugins, 7 packages)',
                        boot['plugins'] == 7 and boot['cards'] == 7 and len(set(boot['ids'])) == 7
                        and boot['snapshot'] == {'schema': 'ollamax-market-snapshot/v1', 'dataset': 'jfjijiogkijijg/ollamax-plugins',
                                                 'revisionShort': SNAPSHOT['revisionShort'], 'plugins': 7, 'format': 1, 'packages': 7}
                        and boot['embeddedOk'] and boot['embeddedType'] == 'application/json', boot)
                R.check('Stats bar reflects real snapshot: 7 plugins / 5 categories / 2 featured / 5.7 KB packages',
                        boot['stats'] == {'total': '7', 'categories': '5', 'featured': '2', 'size': '5.7 KB'}, boot['stats'])
                R.check('Only site + market bundles load (no playground / legacy browser sandbox)',
                        any('market.' in s for s in boot['scripts']) and not any('playground.' in s for s in boot['scripts'])
                        and not any('settings.' in s for s in boot['scripts']) and not any('releases.' in s for s in boot['scripts'])
                        and boot['hasPlayground'] is False and boot['hasLegacyRunner'] is False and boot['hasLegacyMine'] is False
                        and boot['hasLegacyReset'] is False and boot['installButtons'] == 0, boot)
                R.check('One main h1, nav aria-current on 插件市场 and 6 dynamic category chips with counts',
                        boot['h1s'] == 1 and boot['navCurrent'] == '插件市场'
                        and [c[0] for c in boot['chips']] == ['all', 'ui', 'tool', 'skill', 'mcp', 'sandbox']
                        and dict((c[0], c[1]) for c in boot['chips']) == {
                            'all': '全部 7', 'ui': '界面与主题 2', 'tool': '工具 2', 'skill': '技能包 1', 'mcp': 'MCP 连接器 1', 'sandbox': '沙盒 1'
                        }
                        and all(c[2] == 'false' for c in boot['chips'][1:]) and boot['chips'][0][2] == 'true', boot['chips'])
                R.check('Cards render real zh titles/descriptions, 2 featured badges and matching categories',
                        boot['names'][2] == '计算器' and boot['names'][1] == 'UI 演示插件' and boot['ids'] == ['ollamax/theme-amber', 'ollamax/ui-demo', 'ollamax/calculator', 'ollamax/mcp-bridge', 'ollamax/skills-pack', 'ollamax/syntax-lint', 'ollamax/terminal-sandbox']
                        and boot['badgesFeatured'] == 2 and sorted(boot['featuredNamesZh']) == ['UI 演示插件', '琥珀主题']
                        and boot['cats'] == ['ui', 'ui', 'tool', 'mcp', 'skill', 'tool', 'sandbox'], boot)
                expected_hrefs = []
                for p in sorted(SNAPSHOT['index']['plugins'], key=lambda q: 0 if 'featured' in q.get('metadata', {}).get('labels', []) else 1):
                    expected_hrefs.append(p['versions'][0]['source']['url'])
                R.check('Every card download link points at the real ModelScope package URL with safe target/rel',
                        boot['downloadHrefs'] == expected_hrefs
                        and all(t == ['_blank', 'noopener'] for t in boot['downloadTargets'])
                        and all(h.startswith('https://www.modelscope.cn/datasets/jfjijiogkijijg/ollamax-plugins/resolve/master/packages/') and h.endswith('.7z') for h in boot['downloadHrefs']),
                        boot['downloadHrefs'])
                R.check('Sync strip exposes revision, UTC synced time and ModelScope links',
                        boot['rev'] == SNAPSHOT['revisionShort'] and 'UTC' in boot['syncedAt']
                        and boot['datasetHref'] == 'https://www.modelscope.cn/datasets/jfjijiogkijijg/ollamax-plugins'
                        and boot['indexHref'] == 'https://www.modelscope.cn/datasets/jfjijiogkijijg/ollamax-plugins/resolve/master/index.json', boot)

                # ---------- B. Search / filters / sort / empty ----------
                pg.locator('#mktSearch').fill('calculator')
                pg.wait_for_timeout(80)
                s1 = pg.evaluate('''() => ({
                  ids: Array.from(document.querySelectorAll('#mktGrid .mkt-card')).map(c => c.getAttribute('data-plugin-id')),
                  count: document.getElementById('mktResultCount').textContent
                })''')
                R.check('Search filters to calculator and updates live result count',
                        s1['ids'] == ['ollamax/calculator'] and s1['count'] == '筛选出 1 / 7 个插件', s1)

                pg.locator('#mktSearch').fill('mcp')
                pg.wait_for_timeout(80)
                s2 = pg.evaluate("() => Array.from(document.querySelectorAll('#mktGrid .mkt-card')).map(c => c.getAttribute('data-plugin-id'))")
                R.check('Search matches upstream descriptions (mcp → mcp-bridge)', s2 == ['ollamax/mcp-bridge'], s2)

                pg.locator('#mktSearch').fill('zzz-no-such-plugin')
                pg.wait_for_timeout(80)
                empty = pg.evaluate('''() => ({
                  empty: !!document.querySelector('#mktGrid .mkt-empty'),
                  title: (document.querySelector('#mktGrid .mkt-empty-title') || {}).textContent || '',
                  count: document.getElementById('mktResultCount').textContent
                })''')
                R.check('No-match query shows empty state with clear button and 0/7 count',
                        empty['empty'] and empty['title'] == '没有找到匹配的插件' and empty['count'] == '筛选出 0 / 7 个插件', empty)
                pg.locator('#mktGrid .mkt-empty button').click()
                pg.wait_for_timeout(80)
                cleared = pg.evaluate('''() => ({
                  n: document.querySelectorAll('#mktGrid .mkt-card').length,
                  q: document.getElementById('mktSearch').value,
                  count: document.getElementById('mktResultCount').textContent
                })''')
                R.check('Clear filters restores all 7 cards and empties search box',
                        cleared == {'n': 7, 'q': '', 'count': '共 7 个插件'}, cleared)

                pg.locator('#mktChips [data-mkt-cat="ui"]').click()
                pg.wait_for_timeout(80)
                ui_only = pg.evaluate("() => Array.from(document.querySelectorAll('#mktGrid .mkt-card')).map(c => c.getAttribute('data-plugin-id'))")
                R.check('Category chip ui filters to theme-amber + ui-demo',
                        ui_only == ['ollamax/theme-amber', 'ollamax/ui-demo'], ui_only)

                pg.locator('#mktSearch').fill('demo')
                pg.wait_for_timeout(80)
                combo = pg.evaluate("() => Array.from(document.querySelectorAll('#mktGrid .mkt-card')).map(c => c.getAttribute('data-plugin-id'))")
                R.check('Category + search combine (ui + demo → ui-demo)', combo == ['ollamax/ui-demo'], combo)
                pg.locator('#mktChips [data-mkt-cat="all"]').click()
                pg.locator('#mktSearch').fill('')
                pg.wait_for_timeout(80)

                pg.locator('#mktOnlyFeatured').check()
                pg.wait_for_timeout(80)
                feat = pg.evaluate('''() => ({
                  ids: Array.from(document.querySelectorAll('#mktGrid .mkt-card')).map(c => c.getAttribute('data-plugin-id')),
                  count: document.getElementById('mktResultCount').textContent
                })''')
                R.check('Featured-only checkbox leaves exactly 2 featured plugins',
                        feat['ids'] == ['ollamax/theme-amber', 'ollamax/ui-demo'] and feat['count'] == '筛选出 2 / 7 个插件', feat)
                pg.locator('#mktOnlyFeatured').uncheck()
                pg.wait_for_timeout(80)

                pg.locator('#mktSort').select_option('name')
                pg.wait_for_timeout(80)
                by_name = pg.evaluate("() => Array.from(document.querySelectorAll('#mktGrid .mkt-card')).map(c => c.getAttribute('data-plugin-id'))")
                R.check('Name A–Z sort orders by plugin id',
                        by_name == sorted(['ollamax/calculator', 'ollamax/mcp-bridge', 'ollamax/skills-pack', 'ollamax/syntax-lint',
                                           'ollamax/terminal-sandbox', 'ollamax/theme-amber', 'ollamax/ui-demo']), by_name)
                pg.locator('#mktSort').select_option('featured')
                pg.wait_for_timeout(80)
                by_feat = pg.evaluate("() => Array.from(document.querySelectorAll('#mktGrid .mkt-card')).map(c => c.getAttribute('data-plugin-id'))")
                R.check('Recommended sort puts featured plugins first in stable dataset order',
                        by_feat[:2] == ['ollamax/theme-amber', 'ollamax/ui-demo'] and by_feat[2] == 'ollamax/calculator', by_feat)

                # ---------- C. Detail modal ----------
                pg.locator('.mkt-card[data-plugin-id="ollamax/theme-amber"] [data-mkt-detail]').click()
                pg.wait_for_timeout(120)
                detail = pg.evaluate('''() => {
                  const modal = document.getElementById('mktDetail');
                  const rows = {};
                  document.querySelectorAll('#mktDetailBody .mkt-detail-row').forEach(r => { rows[r.querySelector('.mkt-detail-label').textContent] = r.querySelector('.mkt-detail-value').textContent; });
                  const codes = Array.from(document.querySelectorAll('#mktDetailBody .mkt-detail-code')).map(c => c.textContent);
                  const dl = document.querySelector('#mktDetailBody a.mkt-btn-primary');
                  return {
                    hidden: modal.hidden,
                    modalOpenClass: document.documentElement.classList.contains('mkt-modal-open'),
                    title: document.getElementById('mktDetailTitle').textContent,
                    desc: (document.querySelector('#mktDetailBody .mkt-detail-desc') || {}).textContent || '',
                    rows: rows, codes: codes,
                    dlHref: dl ? dl.getAttribute('href') : '', dlTarget: dl ? [dl.getAttribute('target'), dl.getAttribute('rel')] : []
                  };
                }''')
                theme = [p for p in SNAPSHOT['index']['plugins'] if p['name'] == 'ollamax/theme-amber'][0]
                theme_v = theme['versions'][0]
                R.check('Detail modal opens with full metadata, full SHA-256, URLs and locks page scroll',
                        detail['hidden'] is False and detail['modalOpenClass'] is True and detail['title'] == '琥珀主题'
                        and detail['rows'].get('插件 ID') == 'ollamax/theme-amber' and detail['rows'].get('分类') == '界面与主题'
                        and detail['rows'].get('最新版本') == '1.0.0' and detail['rows'].get('Ollamax 版本范围') == '*'
                        and detail['rows'].get('插件包') == 'ollamax-theme-amber-1.0.0.7z'
                        and detail['rows'].get('插件包大小') == '647 B' and detail['rows'].get('标签') == '精选'
                        and theme_v['source']['sha256'] in detail['codes']
                        and theme_v['source']['url'] in detail['codes']
                        and detail['dlHref'] == theme_v['source']['url'] and detail['dlTarget'] == ['_blank', 'noopener'], detail)

                pg.locator('#mktDetailBody button', has_text='复制插件 ID').click()
                pg.wait_for_timeout(160)
                clip_id = pg.evaluate("() => navigator.clipboard.readText()")
                R.check('Copy plugin ID writes exact id to clipboard and toasts', clip_id == 'ollamax/theme-amber' and pg.locator('#mktToast').text_content() == '已复制到剪贴板', clip_id)
                pg.locator('#mktDetailBody button', has_text='复制 SHA-256').click()
                pg.wait_for_timeout(160)
                clip_sha = pg.evaluate("() => navigator.clipboard.readText()")
                R.check('Copy SHA-256 writes full 64-hex digest', clip_sha == theme_v['source']['sha256'], clip_sha)
                pg.keyboard.press('Escape')
                pg.wait_for_timeout(120)
                closed = pg.evaluate("() => ({hidden: document.getElementById('mktDetail').hidden, cls: document.documentElement.classList.contains('mkt-modal-open')})")
                R.check('Escape closes detail modal and unlocks scroll', closed == {'hidden': True, 'cls': False}, closed)

                pg.locator('.mkt-card[data-plugin-id="ollamax/calculator"] [data-mkt-detail]').click()
                pg.wait_for_timeout(100)
                pg.locator('#mktDetailBackdrop').click(position={'x': 5, 'y': 5})
                pg.wait_for_timeout(100)
                R.check('Backdrop click closes detail modal', pg.evaluate("() => document.getElementById('mktDetail').hidden") is True, '')
                pg.locator('.mkt-card[data-plugin-id="ollamax/calculator"] [data-mkt-detail]').click()
                pg.wait_for_timeout(100)
                pg.locator('#mktDetailClose').click()
                pg.wait_for_timeout(100)
                R.check('Close button closes detail modal', pg.evaluate("() => document.getElementById('mktDetail').hidden") is True, '')

                # ---------- D. EN i18n: dynamic rerender + zero CJK ----------
                pg.evaluate("() => window.OllamaxI18n.set('en')")
                pg.wait_for_timeout(200)
                en = pg.evaluate('''() => ({
                  lang: document.documentElement.getAttribute('data-lang'),
                  title: document.getElementById('mktPageTitle').textContent,
                  names: Array.from(document.querySelectorAll('#mktGrid .mkt-card-name')).map(n => n.textContent),
                  descs: Array.from(document.querySelectorAll('#mktGrid .mkt-card-desc')).map(n => n.textContent),
                  chipAll: document.querySelector('#mktChips [data-mkt-cat="all"]').textContent,
                  chipCats: Array.from(document.querySelectorAll('#mktChips [data-mkt-cat]')).map(b => b.textContent),
                  ph: document.getElementById('mktSearch').getAttribute('placeholder'),
                  statLbls: Array.from(document.querySelectorAll('#mktStats .mkt-stat-lbl')).map(n => n.textContent),
                  status: document.getElementById('mktUploadStatus').textContent,
                  actions: Array.from(document.querySelectorAll('#mktUpload .mkt-upload-actions > *')).map(n => n.textContent.trim()),
                  heroCta: Array.from(document.querySelectorAll('.mkt-hero-actions a')).map(n => n.textContent),
                  specBtn: document.getElementById('mktCopyManifest').textContent,
                  dlBtn: document.querySelector('.mkt-card .mkt-btn-primary').textContent,
                  detailBtn: document.querySelector('.mkt-card [data-mkt-detail]').textContent
                })''')
                cjk_bad = pg.evaluate(CJK_SCAN, 'body')
                R.check('EN mode rerenders title, 7 card names/descriptions, chips, stats and buttons in English',
                        en['lang'] == 'en' and en['title'] == 'Plugin Market'
                        and en['names'] == ['Amber Theme', 'UI Demo Plugin', 'Calculator', 'MCP Bridge', 'Skills Pack', 'Syntax Lint', 'Terminal Sandbox']
                        and all('计算' not in d and '确定性' not in d for d in en['descs'])
                        and en['chipAll'] == 'All 7' and 'UI & Themes 2' in en['chipCats']
                        and en['ph'] == 'Search plugin name, ID, author or capability…'
                        and en['statLbls'] == ['Plugins', 'Categories', 'Featured', 'Package size']
                        and en['status'] == 'Choose a manifest file and a .7z package to start validation.'
                        and 'Download index-entry.json' in en['actions'] and 'Copy publish steps' in en['actions']
                        and en['heroCta'][1] == 'Publish a plugin' and en['specBtn'] == 'Copy manifest template'
                        and en['dlBtn'] == 'Download .7z' and en['detailBtn'] == 'Details', en)
                R.check('EN mode visible market text contains zero CJK characters', cjk_bad == 0, cjk_bad)

                pg.locator('.mkt-card[data-plugin-id="ollamax/ui-demo"] [data-mkt-detail]').click()
                pg.wait_for_timeout(120)
                en_detail = pg.evaluate('''() => {
                  const rows = {};
                  document.querySelectorAll('#mktDetailBody .mkt-detail-row').forEach(r => { rows[r.querySelector('.mkt-detail-label').textContent] = r.querySelector('.mkt-detail-value').textContent; });
                  return {
                    title: document.getElementById('mktDetailTitle').textContent,
                    desc: document.querySelector('#mktDetailBody .mkt-detail-desc').textContent,
                    rows: rows,
                    buttons: Array.from(document.querySelectorAll('#mktDetailBody .mkt-detail-actions > *')).map(b => b.textContent)
                  };
                }''')
                cjk_modal = pg.evaluate(CJK_SCAN, 'body')
                R.check('EN detail modal renders English metadata/buttons and stays zero-CJK',
                        en_detail['title'] == 'UI Demo Plugin' and 'Demonstrates pluggable UI' in en_detail['desc']
                        and en_detail['rows'].get('Category') == 'UI & Themes' and en_detail['rows'].get('Plugin ID') == 'ollamax/ui-demo'
                        and 'Download .7z package' in en_detail['buttons'] and 'Copy plugin ID' in en_detail['buttons']
                        and cjk_modal == 0, {'detail': en_detail, 'cjk': cjk_modal})
                pg.keyboard.press('Escape')
                pg.wait_for_timeout(80)
                pg.evaluate("() => window.OllamaxI18n.set('zh')")
                pg.wait_for_timeout(180)
                zh_back = pg.evaluate("() => ({title: document.getElementById('mktPageTitle').textContent, names: Array.from(document.querySelectorAll('#mktGrid .mkt-card-name')).map(n => n.textContent), status: document.getElementById('mktUploadStatus').textContent})")
                R.check('Switching back to zh restores Chinese UI and card titles',
                        zh_back['title'] == '插件市场' and zh_back['names'][2] == '计算器'
                        and zh_back['status'] == '请选择清单文件与 .7z 插件包开始校验。', zh_back)

                # ---------- E. Upload studio: validate, hash, build entry, download, copy ----------
                init_upload = pg.evaluate('''() => ({
                  dlDisabled: document.getElementById('mktDownloadEntryBtn').disabled,
                  cpDisabled: document.getElementById('mktCopyEntryBtn').disabled,
                  entryHidden: document.getElementById('mktUploadEntry').hidden,
                  summaryHidden: document.getElementById('mktUploadSummary').hidden,
                  hintHidden: document.getElementById('mktUploadHint').hidden
                })''')
                R.check('Upload studio starts with actions disabled and preview hidden',
                        init_upload == {'dlDisabled': True, 'cpDisabled': True, 'entryHidden': True, 'summaryHidden': True, 'hintHidden': False}, init_upload)

                pg.locator('#mktManifestFile').set_input_files(manifest_buffer(CALC_MANIFEST))
                pg.wait_for_function("() => /清单校验通过/.test(document.getElementById('mktUploadStatus').textContent)", timeout=5000)
                only_manifest = pg.evaluate('''() => ({
                  status: document.getElementById('mktUploadStatus').textContent,
                  cls: document.getElementById('mktUploadStatus').className,
                  dlDisabled: document.getElementById('mktDownloadEntryBtn').disabled,
                  hintHidden: document.getElementById('mktUploadHint').hidden
                })''')
                R.check('Valid manifest alone passes validation and prompts for the .7z package',
                        'ollamax/calculator' in only_manifest['status'] and '0.1.0' in only_manifest['status']
                        and 'is-ok' in only_manifest['cls'] and only_manifest['dlDisabled'] and only_manifest['hintHidden'] is False, only_manifest)

                pg.locator('#mktPackFile').set_input_files(pack_buffer('Bad Name.7z', CALC_PACK))
                pg.wait_for_timeout(160)
                bad_pack = pg.evaluate("() => ({status: document.getElementById('mktUploadStatus').textContent, cls: document.getElementById('mktUploadStatus').className, disabled: document.getElementById('mktDownloadEntryBtn').disabled})")
                R.check('Unsafe / non-matching package filename is rejected with an actionable error',
                        '插件包文件名必须是' in bad_pack['status'] and 'ollamax-calculator-0.1.0.7z' in bad_pack['status']
                        and 'is-err' in bad_pack['cls'] and bad_pack['disabled'], bad_pack)

                pg.locator('#mktPackFile').set_input_files(pack_buffer(CALC_PACK_NAME, CALC_PACK))
                pg.wait_for_function("() => window.OllamaxMarketApp.getUploadEntry() !== null", timeout=8000)
                pg.wait_for_timeout(100)
                up = pg.evaluate('''() => ({
                  status: document.getElementById('mktUploadStatus').textContent,
                  cls: document.getElementById('mktUploadStatus').className,
                  entry: window.OllamaxMarketApp.getUploadEntry(),
                  pre: document.getElementById('mktUploadEntry').textContent,
                  preHidden: document.getElementById('mktUploadEntry').hidden,
                  summaryHidden: document.getElementById('mktUploadSummary').hidden,
                  hintHidden: document.getElementById('mktUploadHint').hidden,
                  dlDisabled: document.getElementById('mktDownloadEntryBtn').disabled,
                  cpDisabled: document.getElementById('mktCopyEntryBtn').disabled,
                  rows: Array.from(document.querySelectorAll('#mktUploadSummary .mkt-upload-sum-row')).map(r => [r.querySelector('.mkt-upload-sum-label').textContent, r.querySelector('.mkt-upload-sum-value').textContent])
                })''')
                expected_entry = {
                    'name': 'ollamax/calculator',
                    'title': {'en': 'Calculator', 'zh': '计算器'},
                    'description': {
                        'en': 'Deterministic math and unit conversion tool running out-of-process with no network access.',
                        'zh': '确定性数学计算与单位换算工具，独立进程运行，不访问网络。'
                    },
                    'author': 'Ollamax', 'homepage': 'https://github.com/ollamax/ollamax',
                    'metadata': {'category': 'tool', 'labels': []},
                    'versions': [{
                        'version': '0.1.0', 'publishTimestamp': up['entry']['versions'][0]['publishTimestamp'] if up['entry'] else 0,
                        'source': {'type': 'https', 'url': 'https://www.modelscope.cn/datasets/jfjijiogkijijg/ollamax-plugins/resolve/master/packages/ollamax-calculator-0.1.0.7z', 'sha256': CALC_PACK_SHA},
                        'engines': {'ollamax': '>=0.0.0.1 <1.0.0'}
                    }]
                }
                pre_parsed = None
                try:
                    pre_parsed = json.loads(up['pre'])
                except Exception:
                    pre_parsed = None
                R.check('Manifest + .7z computes real SHA-256, builds exact format-1 index entry and enables actions',
                        up['entry'] == expected_entry and pre_parsed == expected_entry
                        and up['status'] == '校验通过：ollamax/calculator · v0.1.0 · SHA-256 ' + CALC_PACK_SHA[:12] + '…' + CALC_PACK_SHA[-6:]
                        and 'is-ok' in up['cls'] and up['preHidden'] is False and up['summaryHidden'] is False
                        and up['hintHidden'] is True and up['dlDisabled'] is False and up['cpDisabled'] is False
                        and ['插件 ID', 'ollamax/calculator'] in up['rows'] and ['版本', '0.1.0'] in up['rows']
                        and ['分类', '工具'] in up['rows'] and ['插件包', CALC_PACK_NAME] in up['rows']
                        and ['SHA-256', up['entry']['versions'][0]['source']['sha256'][:12] + '…' + up['entry']['versions'][0]['source']['sha256'][-6:]] in up['rows'],
                        {'entry': up['entry'], 'status': up['status'], 'rows': up['rows']})

                pg.locator('#mktCopyEntryBtn').click()
                pg.wait_for_timeout(160)
                clip_entry = pg.evaluate("() => navigator.clipboard.readText()")
                R.check('Copy index entry puts valid JSON entry on clipboard',
                        json.loads(clip_entry) == expected_entry and pg.locator('#mktToast').text_content() == '索引条目已复制', clip_entry[:160])

                with pg.expect_download() as dl_info:
                    pg.locator('#mktDownloadEntryBtn').click()
                dl = dl_info.value
                dl_path = dl.path()
                dl_text = open(dl_path, encoding='utf-8').read()
                R.check('Download index-entry.json exports the exact entry as a file',
                        dl.suggested_filename == 'index-entry.json' and json.loads(dl_text) == expected_entry
                        and pg.locator('#mktToast').text_content() == '已下载 index-entry.json', dl.suggested_filename)

                pg.locator('#mktCopyStepsBtn').click()
                pg.wait_for_timeout(160)
                steps_clip = pg.evaluate("() => navigator.clipboard.readText()")
                R.check('Copy publish steps includes pack command, generated entry and ModelScope upload URL',
                        'ollamax-market pack --dir' in steps_clip and expected_entry['name'] in steps_clip
                        and 'https://www.modelscope.cn/datasets/jfjijiogkijijg/ollamax-plugins/files' in steps_clip
                        and pg.locator('#mktToast').text_content() == '发布步骤已复制', steps_clip[:120])

                # Invalid JSON manifest
                pg.locator('#mktManifestFile').set_input_files({'name': 'ollamax.plugin.json', 'mimeType': 'application/json', 'buffer': b'{bad json'})
                pg.wait_for_function("() => /不是合法 JSON/.test(document.getElementById('mktUploadStatus').textContent)", timeout=5000)
                bad_json = pg.evaluate('''() => ({
                  status: document.getElementById('mktUploadStatus').textContent, cls: document.getElementById('mktUploadStatus').className,
                  entry: window.OllamaxMarketApp.getUploadEntry(), preHidden: document.getElementById('mktUploadEntry').hidden,
                  dlDisabled: document.getElementById('mktDownloadEntryBtn').disabled
                })''')
                R.check('Malformed manifest JSON is rejected, preview hides and entry clears',
                        '清单不是合法 JSON' in bad_json['status'] and 'is-err' in bad_json['cls']
                        and bad_json['entry'] is None and bad_json['preHidden'] and bad_json['dlDisabled'], bad_json)

                # Invalid schema manifest
                bad_manifest = dict(CALC_MANIFEST)
                bad_manifest.update({'id': 'BAD ID', 'version': '1.0', 'capabilities': ['quantum'], 'permissions': ['root'], 'entry': '../escape.sh', 'engines': {}})
                pg.locator('#mktManifestFile').set_input_files(manifest_buffer(bad_manifest))
                pg.wait_for_function("() => /清单校验未通过/.test(document.getElementById('mktUploadStatus').textContent)", timeout=5000)
                bad_schema = pg.evaluate("() => ({status: document.getElementById('mktUploadStatus').textContent, cls: document.getElementById('mktUploadStatus').className, disabled: document.getElementById('mktDownloadEntryBtn').disabled})")
                R.check('Schema-invalid manifest lists multiple precise errors and blocks download',
                        '清单校验未通过' in bad_schema['status'] and 'id must be' in bad_schema['status']
                        and 'version must be' in bad_schema['status'] and 'unknown capability "quantum"' in bad_schema['status']
                        and 'unknown permission "root"' in bad_schema['status'] and 'engines.ollamax is required' in bad_schema['status']
                        and 'is-err' in bad_schema['cls'] and bad_schema['disabled'], bad_schema)

                # UI + contributes manifest accepted with real 7z fixture
                pg.locator('#mktManifestFile').set_input_files(manifest_buffer(UI_MANIFEST))
                pg.locator('#mktPackFile').set_input_files(pack_buffer(UI_PACK_NAME, UI_PACK))
                pg.wait_for_function("() => { const e = window.OllamaxMarketApp.getUploadEntry(); return !!e && e.name === 'ollamax/ui-demo'; }", timeout=8000)
                ui_up = pg.evaluate('''() => ({
                  entry: window.OllamaxMarketApp.getUploadEntry(),
                  status: document.getElementById('mktUploadStatus').textContent,
                  rows: Array.from(document.querySelectorAll('#mktUploadSummary .mkt-upload-sum-row')).map(r => [r.querySelector('.mkt-upload-sum-label').textContent, r.querySelector('.mkt-upload-sum-value').textContent])
                })''')
                R.check('UI manifest with contributes + ui capability passes and generates ui-category entry',
                        ui_up['entry']['metadata']['category'] == 'ui' and ui_up['entry']['title'] == {'en': 'UI Demo Plugin', 'zh': 'UI 演示插件'}
                        and ui_up['entry']['versions'][0]['source']['sha256'] == UI_PACK_SHA
                        and ui_up['entry']['versions'][0]['source']['url'].endswith('/' + UI_PACK_NAME)
                        and '校验通过' in ui_up['status'] and ['分类', '界面与主题'] in ui_up['rows'], ui_up)

                # Unknown field warning
                warn_manifest = dict(CALC_MANIFEST)
                warn_manifest['futureField'] = 'experimental'
                pg.locator('#mktManifestFile').set_input_files(manifest_buffer(warn_manifest))
                pg.wait_for_function("() => window.OllamaxMarketApp.getUploadEntry() !== null && /提醒/.test(document.getElementById('mktUploadStatus').textContent)", timeout=8000)
                warn = pg.evaluate('''() => ({
                  status: document.getElementById('mktUploadStatus').textContent,
                  rows: Array.from(document.querySelectorAll('#mktUploadSummary .mkt-upload-sum-row')).map(r => [r.querySelector('.mkt-upload-sum-label').textContent, r.querySelector('.mkt-upload-sum-value').textContent]),
                  entry: window.OllamaxMarketApp.getUploadEntry()
                })''')
                R.check('Unknown manifest fields are warnings (not fatal) and shown in preview summary',
                        warn['entry'] is not None and '（含 1 条提醒）' in warn['status']
                        and any(r[0] == '提醒' and 'futureField' in r[1] for r in warn['rows']), warn)

                # Manifest template copy
                pg.locator('#mktCopyManifest').click()
                pg.wait_for_timeout(160)
                tpl_clip = pg.evaluate("() => navigator.clipboard.readText()")
                tpl_obj = json.loads(tpl_clip)
                R.check('Copy manifest template copies valid ollamax.plugin.json (no legacy schema field) and toasts',
                        tpl_obj.get('id') == 'ollamax/calculator' and tpl_obj.get('schema') is None
                        and tpl_obj.get('capabilities') == ['tool'] and tpl_obj.get('engines', {}).get('ollamax') == '>=0.0.0.1 <1.0.0'
                        and pg.locator('#mktToast').text_content() == '清单模板已复制', tpl_clip[:120])

                # ---------- F. EN upload studio + zero CJK ----------
                pg.evaluate("() => window.OllamaxI18n.set('en')")
                pg.wait_for_timeout(200)
                en_up = pg.evaluate('''() => ({
                  status: document.getElementById('mktUploadStatus').textContent,
                  rows: Array.from(document.querySelectorAll('#mktUploadSummary .mkt-upload-sum-row')).map(r => [r.querySelector('.mkt-upload-sum-label').textContent, r.querySelector('.mkt-upload-sum-value').textContent]),
                  buttons: Array.from(document.querySelectorAll('#mktUpload .mkt-upload-actions > *')).map(n => n.textContent.trim()),
                  specHonest: document.querySelector('.mkt-spec-honest').textContent,
                  flowTitles: Array.from(document.querySelectorAll('.mkt-flow-card h3')).map(n => n.textContent)
                })''')
                cjk_up = pg.evaluate(CJK_SCAN, 'body')
                R.check('EN upload studio rerenders status/summary/buttons English with zero CJK',
                        'Validation passed' in en_up['status'] and '1 warning' in en_up['status']
                        and ['Category', 'Tools'] in en_up['rows'] and ['Warnings', 'unknown field "futureField" — verify your Ollamax Desktop version accepts it'] in en_up['rows']
                        and 'Download index-entry.json' in en_up['buttons'] and 'Open ModelScope dataset' in en_up['buttons']
                        and en_up['flowTitles'] == ['Hosted on ModelScope', 'One shared index', 'Desktop installation']
                        and 'never executes plugin code' in en_up['specHonest'] and cjk_up == 0, {'en_up': en_up, 'cjk': cjk_up})
                pg.evaluate("() => window.OllamaxI18n.set('zh')")
                pg.wait_for_timeout(180)

                # ---------- G. Legacy paper theme demo is retired ----------
                pg.evaluate("() => localStorage.setItem('ollamax-plugins-v1', JSON.stringify({version:1, installed: {'paper-theme': {enabled: true, installedAt: 1}}}))")
                pg.reload(wait_until='domcontentloaded')
                pg.wait_for_function('() => !!window.OllamaxMarketApp && !!window.OllamaxMarketApp.getSnapshot()', timeout=10000)
                pg.wait_for_timeout(160)
                retired = pg.evaluate('''() => ({
                  attr: document.documentElement.getAttribute('data-plugin-theme'),
                  cards: document.querySelectorAll('#mktGrid .mkt-card').length,
                  hasRunner: !!document.getElementById('mktRunnerBody')
                })''')
                R.check('Legacy ollamax-plugins-v1 paper-theme state no longer affects the site', retired == {'attr': None, 'cards': 7, 'hasRunner': False}, retired)

                # ---------- H. Dark theme ----------
                pg.evaluate("() => window.OllamaxTheme && window.OllamaxTheme.set ? window.OllamaxTheme.set('dark') : null")
                pg.wait_for_timeout(160)
                dark = pg.evaluate('''() => ({
                  theme: document.documentElement.getAttribute('data-theme'),
                  gridCols: getComputedStyle(document.getElementById('mktGrid')).gridTemplateColumns.split(' ').length,
                  cardBg: getComputedStyle(document.querySelector('#mktGrid .mkt-card')).backgroundColor,
                  cardColor: getComputedStyle(document.querySelector('#mktGrid .mkt-card')).color,
                  modalBg: getComputedStyle(document.getElementById('mktDetail')).backgroundColor
                })''')
                R.check('Dark theme switches market surfaces with readable distinct colors (3 columns at 1440px)',
                        dark['theme'] == 'dark' and dark['gridCols'] == 3 and dark['cardBg'] != dark['cardColor'], dark)
                pg.evaluate("() => window.OllamaxTheme && window.OllamaxTheme.set ? window.OllamaxTheme.set('light') : null")
                pg.wait_for_timeout(100)

                # ---------- I. Mobile detail modal containment ----------
                pg.set_viewport_size({'width': 390, 'height': 844})
                pg.wait_for_timeout(120)
                pg.locator('.mkt-card[data-plugin-id="ollamax/calculator"] [data-mkt-detail]').click()
                pg.wait_for_timeout(120)
                mm = pg.evaluate('''() => {
                  const c = document.querySelector('#mktDetail .mkt-modal-card').getBoundingClientRect();
                  const b = document.getElementById('mktDetailBody');
                  return {left: c.left, right: c.right, top: c.top, bottom: c.bottom, vw: window.innerWidth, vh: window.innerHeight,
                          docOver: document.documentElement.scrollWidth > window.innerWidth + 1,
                          scrollable: b.scrollHeight >= b.clientHeight};
                }''')
                R.check('Mobile detail modal fits within 390px viewport with body scrollable',
                        mm['left'] >= -0.5 and mm['right'] <= mm['vw'] + 0.5 and mm['top'] >= -0.5 and mm['bottom'] <= mm['vh'] + 0.5
                        and mm['docOver'] is False and mm['scrollable'], mm)
                pg.keyboard.press('Escape')
                pg.wait_for_timeout(100)
                pg.set_viewport_size({'width': 1440, 'height': 900})
                pg.wait_for_timeout(100)

                # ---------- J. Full-size overflow audit ----------
                sizes = [(320, 640), (360, 740), (390, 844), (414, 896), (760, 900), (901, 700), (1024, 768), (1180, 820), (1440, 900), (1920, 1080), (2560, 1440)]
                resp_bad = []
                cols_seen = {}
                for (w, h) in sizes:
                    pg.set_viewport_size({'width': w, 'height': h})
                    pg.wait_for_timeout(100)
                    m = pg.evaluate('''() => {
                      const doc = document.documentElement;
                      const grid = document.getElementById('mktGrid');
                      const cols = getComputedStyle(grid).gridTemplateColumns;
                      const cardCols = cols && cols !== 'none' ? cols.split(' ').length : 0;
                      const over = Array.from(document.querySelectorAll('.mkt-main *')).filter(el => {
                        const r = el.getBoundingClientRect();
                        if (!r.width || !r.height) return false;
                        const cs = getComputedStyle(el);
                        if (cs.position === 'fixed' || cs.visibility === 'hidden' || cs.display === 'none') return false;
                        if (el.closest('.gnav-mobile-drawer, .gnav-mobile-menu, [hidden]')) return false;
                        if (el.closest('.mkt-spec-code, .mkt-detail-code, .mkt-upload-steps, .mkt-upload-summary, .mkt-detail-grid')) {
                          const p = el.closest('.mkt-spec-code, .mkt-detail-code, .mkt-upload-steps, .mkt-upload-summary, .mkt-detail-grid');
                          const pr = p.getBoundingClientRect();
                          return pr.right > window.innerWidth + 1.5 || pr.left < -1.5;
                        }
                        return r.right > window.innerWidth + 1.5 || r.left < -1.5;
                      }).slice(0, 5).map(el => (el.className || el.tagName) + '@' + Math.round(el.getBoundingClientRect().right));
                      const nav = document.querySelector('.gnav-links');
                      let navOverlap = false;
                      if (nav && getComputedStyle(nav).display !== 'none') {
                        const links = Array.from(nav.querySelectorAll('a.gnav-link')).filter(a => a.getBoundingClientRect().width > 0);
                        const rects = links.map(a => a.getBoundingClientRect());
                        for (let i = 1; i < rects.length; i++) if (rects[i].left < rects[i-1].right - 0.5) navOverlap = true;
                        if (links.length && links[links.length - 1].getBoundingClientRect().right > window.innerWidth + 0.5) navOverlap = true;
                      }
                      const chipRects = Array.from(document.querySelectorAll('#mktCatalog [data-mkt-cat]')).map(b => b.getBoundingClientRect());
                      let chipOverlap = false;
                      for (let i = 1; i < chipRects.length; i++) if (chipRects[i].top < chipRects[i-1].bottom - 0.5 && chipRects[i].left < chipRects[i-1].right - 0.5) chipOverlap = true;
                      const upload = document.getElementById('mktUpload');
                      const gridUpload = document.getElementById('mktUpload').querySelector('.mkt-upload-grid');
                      const uploadCols = getComputedStyle(gridUpload).gridTemplateColumns.split(' ').length;
                      return {
                        w: window.innerWidth, docOver: doc.scrollWidth > window.innerWidth + 1,
                        over: over, cardCols: cardCols, navOverlap: navOverlap, chipOverlap: chipOverlap,
                        heroVisible: !!document.getElementById('mktPageTitle').getBoundingClientRect().height,
                        uploadCols: uploadCols,
                        fileWidthOk: Array.from(document.querySelectorAll('.mkt-file')).every(i => i.getBoundingClientRect().width <= window.innerWidth - 32),
                        uploadVisible: upload.getBoundingClientRect().height > 100
                      };
                    }''')
                    cols_seen[w] = m['cardCols']
                    if m['docOver'] or m['over'] or m['navOverlap'] or m['chipOverlap'] or not m['heroVisible'] or not m['fileWidthOk'] or not m['uploadVisible']:
                        resp_bad.append(m)
                R.check('Market page overflow-free with 7-link nav/chips/upload/preview at 320..2560px', len(resp_bad) == 0, resp_bad[:4])
                R.check('Catalog grid collapses 3→2→1 columns across breakpoints (>=1180:3, 901-1024:2, <=760:1)',
                        cols_seen.get(1440) == 3 and cols_seen.get(1920) == 3 and cols_seen.get(2560) == 3
                        and cols_seen.get(901) == 2 and cols_seen.get(1024) == 2
                        and cols_seen.get(760) == 1 and cols_seen.get(414) == 1 and cols_seen.get(320) == 1, cols_seen)

                # ---------- K. Requests, errors, fresh-context isolation ----------
                R.check('Zero external network requests on market page and flow', len(external) == 0, external[:5])
                R.check('Zero uncaught JS page errors across full market flow', len(errors) == 0, errors[:5])

                ctx_fresh = browser.new_context(viewport={'width': 1280, 'height': 800}, locale='zh-CN')
                pf = R.attach(ctx_fresh.new_page())
                ferr = []
                pf.on('pageerror', lambda e: ferr.append(str(e)))
                pf.goto(base + '/market.html', wait_until='domcontentloaded')
                pf.wait_for_function('() => !!window.OllamaxMarketApp && !!window.OllamaxMarketApp.getSnapshot()', timeout=10000)
                pf.wait_for_timeout(160)
                fresh = pf.evaluate('''() => ({
                  store: localStorage.getItem('ollamax-plugins-v1'),
                  stats: Array.from(document.querySelectorAll('#mktStats [data-mkt-stat] .mkt-stat-num')).map(n => n.textContent),
                  cards: document.querySelectorAll('#mktGrid .mkt-card').length,
                  buttonsEnabled: !document.getElementById('mktDownloadEntryBtn').disabled,
                  attr: document.documentElement.getAttribute('data-plugin-theme')
                })''')
                R.check('Fresh browser context starts clean with 7 cards and no legacy state',
                        fresh == {'store': None, 'stats': ['7', '5', '2', '5.7 KB'], 'cards': 7, 'buttonsEnabled': False, 'attr': None}
                        and len(ferr) == 0, {'fresh': fresh, 'err': ferr})
                ctx_fresh.close()
                ctx.close()
            finally:
                browser.close()


R.run(body)
sys.exit(R.finish())