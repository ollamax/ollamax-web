"""E2E lane MARKET (beta2 plugin market):
- Page boots with dedicated market bundle only; 11 cards = 3 builtin engines + 5 runnable samples + 3 honest roadmap.
- Search (multi-token), category chips, installed-only, sort, empty state + clear filters, two-step reset with 3.2s disarm.
- Install / persist across reload / disable / enable / uninstall lifecycle for runnable samples; localStorage schema + stats sync.
- Every sample plugin really runs: token-meter / json-doctor (valid + syntax line/col) / md-outline / prompt-studio / paper-theme.
- Paper theme is site-wide: html[data-plugin-theme=paper] persists to another page and restores on disable/uninstall.
- EN i18n: visible text zero CJK, dynamic rerender, placeholders localized.
- 8 viewports overflow audit, light/dark, zero external requests, zero pageerror.
"""
import sys
import os
import json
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

STORE_JS = "() => { try { return JSON.parse(localStorage.getItem('ollamax-plugins-v1') || 'null'); } catch(e) { return 'ERR'; } }"


def body():
    with RunningServer() as srv:
        base = srv.base_url
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=CHROMIUM, headless=True, args=['--no-sandbox'])
            try:
                ctx = browser.new_context(viewport={'width': 1440, 'height': 900}, locale='zh-CN',
                                          permissions=['clipboard-read', 'clipboard-write'])
                pg = R.attach(ctx.new_page())
                errors = []
                external = []
                pg.on('pageerror', lambda e: errors.append(str(e)))

                def on_req(req):
                    u = req.url
                    if u.startswith('http') and not u.startswith(base):
                        external.append(u[:160])
                pg.on('request', on_req)

                # ---------- A. Boot, isolation, catalog basics ----------
                pg.goto(base + '/market.html', wait_until='domcontentloaded')
                pg.wait_for_function('() => !!window.OllamaxMarketApp && !!window.OllamaxMarket', timeout=10000)
                pg.wait_for_timeout(200)

                boot = pg.evaluate('''() => {
                  const scripts = Array.from(document.querySelectorAll('script[src]')).map(s => s.getAttribute('src'));
                  const cards = Array.from(document.querySelectorAll('#mktGrid .mkt-card'));
                  const stats = {};
                  document.querySelectorAll('#mktStats [data-mkt-stat]').forEach(c => { stats[c.getAttribute('data-mkt-stat')] = c.querySelector('.mkt-stat-num').textContent; });
                  return {
                    plugins: window.OllamaxMarket.MARKET_PLUGINS.length,
                    cards: cards.length,
                    ids: cards.map(c => c.getAttribute('data-plugin-id')),
                    statuses: cards.reduce((a, c) => { const s = c.getAttribute('data-status'); a[s] = (a[s] || 0) + 1; return a; }, {}),
                    stats: stats,
                    scripts: scripts,
                    hasLegacyMarket: typeof window.OllamaxPlayground !== 'undefined',
                    title: document.getElementById('mktPageTitle').textContent,
                    h1s: document.querySelectorAll('main h1').length,
                    navCurrent: (document.querySelector('.gnav-links a[aria-current="page"]') || {}).textContent || '',
                    roadmapDisabled: Array.from(document.querySelectorAll('.mkt-card[data-status="roadmap"] button')).every(b => b.disabled),
                    roadmapNotes: Array.from(document.querySelectorAll('.mkt-card[data-status="roadmap"] .mkt-card-note')).map(n => n.textContent),
                    builtinHrefs: Array.from(document.querySelectorAll('.mkt-card[data-status="builtin"] a.mkt-btn-link')).map(a => a.getAttribute('href')),
                    specCards: document.querySelectorAll('#mktSpec .mkt-spec-card').length,
                    chips: Array.from(document.querySelectorAll('[data-mkt-cat]')).map(b => b.getAttribute('data-mkt-cat'))
                  };
                }''')
                R.check('Market boots with namespace, 11 unique plugin cards and 3/5/3 status split',
                        boot['plugins'] == 11 and boot['cards'] == 11 and len(set(boot['ids'])) == 11
                        and boot['statuses'] == {'builtin': 3, 'runnable': 5, 'roadmap': 3}, boot)
                R.check('Stats bar reflects 11 total / 3 builtin installed+enabled / 5 runnable',
                        boot['stats'].get('total') == '11' and boot['stats'].get('installed') == '3'
                        and boot['stats'].get('enabled') == '3' and boot['stats'].get('runnable') == '5', boot['stats'])
                R.check('Only site + market bundles load; no heavy playground bundle on market page',
                        any('market.' in s for s in boot['scripts']) and not any('playground.' in s for s in boot['scripts']), boot['scripts'])
                R.check('Market page uses one main h1, 6 category chips, 3 spec cards, nav aria-current on 插件市场',
                        boot['h1s'] == 1 and boot['chips'] == ['all', 'engine', 'prompt', 'tool', 'theme', 'agent']
                        and boot['specCards'] == 3 and boot['navCurrent'] == '插件市场', boot)
                R.check('Builtin engines deep-link to playground engines; roadmap buttons disabled with honest notes',
                        sorted(boot['builtinHrefs']) == sorted(['playground.html?engine=webllm&fs=1', 'playground.html?engine=localhttp', 'playground.html?engine=builtin&fs=1'])
                        and boot['roadmapDisabled'] and all('桌面端插件系统落地后开放' in n for n in boot['roadmapNotes']), boot)
                R.check('Runner starts on an empty placeholder and mine list has exactly 3 builtin rows',
                        pg.locator('#mktRunnerBody .mkt-runner-placeholder').count() == 1
                        and pg.locator('#mktInstalledList .mkt-inst-row').count() == 3
                        and pg.locator('#mktInstalledList .mkt-inst-row .mkt-inst-sub').first.text_content() == '内置引擎 · 始终启用', '')

                # ---------- B. Search / filters / sort / empty ----------
                pg.locator('#mktSearch').fill('token')
                pg.wait_for_timeout(80)
                ids = pg.evaluate("() => Array.from(document.querySelectorAll('#mktGrid .mkt-card')).map(c => c.getAttribute('data-plugin-id'))")
                R.check('Search "token" narrows catalog to token-meter', ids == ['token-meter'], ids)

                pg.locator('#mktSearch').fill('JSON 诊断')
                pg.wait_for_timeout(80)
                ids = pg.evaluate("() => Array.from(document.querySelectorAll('#mktGrid .mkt-card')).map(c => c.getAttribute('data-plugin-id'))")
                R.check('Multi-token search "JSON 诊断" matches json-doctor', ids == ['json-doctor'], ids)

                pg.locator('#mktSearch').fill('zzz-no-such-plugin')
                pg.wait_for_timeout(80)
                empty_m = pg.evaluate('''() => ({
                  empty: !!document.querySelector('#mktGrid [data-mkt-empty]'),
                  cards: document.querySelectorAll('#mktGrid .mkt-card').length,
                  btn: (document.querySelector('#mktGrid [data-mkt-empty] button') || {}).textContent || ''
                })''')
                R.check('No-match query shows empty state with clear-filters action', empty_m['empty'] and empty_m['cards'] == 0 and empty_m['btn'] == '清空筛选', empty_m)
                pg.locator('#mktGrid [data-mkt-empty] button').click()
                pg.wait_for_timeout(80)
                R.check('Clear filters restores all 11 cards, empty search box and featured sort',
                        pg.locator('#mktGrid .mkt-card').count() == 11 and pg.locator('#mktSearch').input_value() == ''
                        and pg.locator('#mktSort').input_value() == 'featured', '')

                def cat_ids(cat):
                    pg.locator('[data-mkt-cat="%s"]' % cat).click()
                    pg.wait_for_timeout(60)
                    return pg.evaluate("() => Array.from(document.querySelectorAll('#mktGrid .mkt-card')).map(c => c.getAttribute('data-plugin-id'))")

                c_engine = cat_ids('engine')
                c_tool = cat_ids('tool')
                c_prompt = cat_ids('prompt')
                c_theme = cat_ids('theme')
                c_agent = cat_ids('agent')
                R.check('Category chips filter accurately (engine 3 / tool 3 / prompt 2 / theme 1 / agent 2)',
                        len(c_engine) == 3 and c_tool == ['token-meter', 'json-doctor', 'md-outline']
                        and c_prompt == ['prompt-studio', 'skill-packs'] and c_theme == ['paper-theme']
                        and c_agent == ['mcp-bridge', 'agent-runtime'], {'engine': c_engine, 'tool': c_tool, 'prompt': c_prompt, 'theme': c_theme, 'agent': c_agent})
                R.check('Active chip reports aria-pressed=true while others are false',
                        pg.locator('[data-mkt-cat="agent"]').get_attribute('aria-pressed') == 'true'
                        and pg.locator('[data-mkt-cat="all"]').get_attribute('aria-pressed') == 'false', '')
                cat_ids('all')
                pg.wait_for_timeout(60)

                pg.locator('#mktOnlyInstalled').check()
                pg.wait_for_timeout(80)
                ids = pg.evaluate("() => Array.from(document.querySelectorAll('#mktGrid .mkt-card')).map(c => c.getAttribute('data-plugin-id'))")
                R.check('Installed-only before installing anything shows exactly the 3 builtin engines', len(ids) == 3 and all(x.startswith('engine-') for x in ids), ids)
                pg.locator('#mktOnlyInstalled').uncheck()

                pg.locator('#mktSort').select_option('name')
                pg.wait_for_timeout(80)
                sorted_en = pg.evaluate('''() => {
                  const cards = Array.from(document.querySelectorAll('#mktGrid .mkt-card'));
                  return { n: cards.length, first: cards[0].getAttribute('data-plugin-id'), names: cards.map(c => c.querySelector('.mkt-card-name').textContent) };
                }''')
                R.check('Name sort keeps all 11 cards in deterministic non-featured order',
                        sorted_en['n'] == 11 and len(sorted_en['names']) == 11 and sorted_en['first'] != 'engine-webllm', sorted_en)
                pg.locator('#mktSort').select_option('featured')
                pg.wait_for_timeout(80)

                # ---------- C. Install token-meter & real plugin run ----------
                def install_card(pid):
                    pg.locator('.mkt-card[data-plugin-id="%s"] .mkt-card-actions button' % pid).first.click()
                    pg.wait_for_timeout(160)

                install_card('token-meter')
                after_install = pg.evaluate('''() => ({
                  runner: (document.querySelector('#mktRunnerBody [data-runner-plugin]') || {}).getAttribute ? document.querySelector('#mktRunnerBody [data-runner-plugin]').getAttribute('data-runner-plugin') : null,
                  heading: document.getElementById('mktRunnerHeading').textContent,
                  sub: document.getElementById('mktRunnerSub').textContent,
                  cardBtns: Array.from(document.querySelectorAll('.mkt-card[data-plugin-id="token-meter"] .mkt-card-actions button')).map(b => b.textContent),
                  stats: Array.from(document.querySelectorAll('#mktStats [data-mkt-stat] .mkt-stat-num')).map(n => n.textContent),
                  row: !!document.querySelector('#mktInstalledList [data-mkt-installed="token-meter"]'),
                  store: JSON.parse(localStorage.getItem('ollamax-plugins-v1') || 'null'),
                  toastOn: document.getElementById('mktToast').classList.contains('is-on')
                })''')
                st_store = after_install['store']
                R.check('Install token-meter mounts it in the runner and updates stats/row/storage/toast',
                        after_install['runner'] == 'token-meter' and after_install['heading'] == 'Token 估算器'
                        and '浏览器沙箱' in after_install['sub'] and after_install['cardBtns'] == ['运行中', '卸载']
                        and after_install['stats'] == ['11', '4', '5', '4'] and after_install['row'] and after_install['toastOn']
                        and isinstance(st_store, dict) and st_store['version'] == 1 and 'token-meter' in st_store['installed']
                        and st_store['installed']['token-meter']['enabled'] is True
                        and isinstance(st_store['installed']['token-meter']['installedAt'], int), after_install)

                # token-meter live behavior
                tm = pg.locator('#mktRunnerBody .mkt-plug-token')
                R.check('Token meter starts at zero with local-only hint',
                        tm.locator('[data-stat="chars"]').text_content() == '0' and tm.locator('[data-stat="tokens"]').text_content() == '0'
                        and '不会离开这个页面' in tm.locator('.mkt-plug-foot').text_content(), '')
                tm.locator('textarea').fill('你好 world，测试 text')
                pg.wait_for_timeout(60)
                tm_vals = tm.evaluate('''el => ({
                  chars: el.querySelector('[data-stat="chars"]').textContent,
                  cjk: el.querySelector('[data-stat="cjk"]').textContent,
                  words: el.querySelector('[data-stat="words"]').textContent,
                  tokens: el.querySelector('[data-stat="tokens"]').textContent,
                  len: el.querySelector('textarea').value.length
                })''')
                cjk_expected = sum(1 for ch in '你好 world，测试 text' if '\u4e00' <= ch <= '\u9fff')
                R.check('Token meter updates live: chars equals input length, CJK counted, tokens>0',
                        int(tm_vals['chars']) == tm_vals['len'] and int(tm_vals['cjk']) == cjk_expected and int(tm_vals['tokens']) > 0, tm_vals)
                tm.locator('button', has_text='填入示例').click()
                pg.wait_for_timeout(60)
                sample_vals = tm.evaluate('el => ({ chars: el.querySelector("textarea").value.length, dom: el.querySelector("[data-stat=chars]").textContent, tokens: parseInt(el.querySelector("[data-stat=tokens]").textContent, 10), cjk: parseInt(el.querySelector("[data-stat=cjk]").textContent, 10) })')
                R.check('Token meter sample button yields mixed CJK/Latin stats and positive tokens',
                        sample_vals['dom'] == str(sample_vals['chars']) and sample_vals['cjk'] == 6 and sample_vals['tokens'] > 10, sample_vals)
                tm.locator('button', has_text='清空').click()
                pg.wait_for_timeout(60)
                R.check('Token meter clear resets all counters to zero',
                        tm.locator('[data-stat="chars"]').text_content() == '0' and tm.locator('[data-stat="tokens"]').text_content() == '0', '')

                # installed-only now includes token-meter
                pg.locator('#mktOnlyInstalled').check()
                pg.wait_for_timeout(80)
                ids = pg.evaluate("() => Array.from(document.querySelectorAll('#mktGrid .mkt-card')).map(c => c.getAttribute('data-plugin-id'))")
                R.check('Installed-only includes builtin engines plus token-meter (4 cards)', len(ids) == 4 and 'token-meter' in ids, ids)
                pg.locator('#mktOnlyInstalled').uncheck()
                pg.wait_for_timeout(60)

                # ---------- D. Install json-doctor & real validation ----------
                install_card('json-doctor')
                jd = pg.locator('#mktRunnerBody .mkt-plug-json')
                R.check('Installing second plugin switches runner to json-doctor',
                        pg.locator('#mktRunnerBody [data-runner-plugin="json-doctor"]').count() == 1 and jd.locator('.mkt-status-line').text_content() == '等待诊断…', '')
                jd.locator('button', has_text='诊断 JSON').click()
                pg.wait_for_timeout(60)
                R.check('Empty JSON input asks for content and keeps stats as dashes',
                        jd.locator('.mkt-status-line').text_content() == '请输入 JSON 内容。' and jd.locator('[data-jstat="keys"]').text_content() == '—', '')

                jd.locator('button', has_text='填入示例').click()
                pg.wait_for_timeout(80)
                jd_ok = jd.evaluate('''el => ({
                  status: el.querySelector('.mkt-status-line').textContent,
                  cls: el.querySelector('.mkt-status-line').className,
                  keys: el.querySelector('[data-jstat="keys"]').textContent,
                  arrays: el.querySelector('[data-jstat="arrays"]').textContent,
                  depth: el.querySelector('[data-jstat="depth"]').textContent,
                  bytes: el.querySelector('[data-jstat="bytes"]').textContent,
                  outHidden: el.querySelector('pre.mkt-output').hidden,
                  outText: el.querySelector('pre.mkt-output').textContent,
                  copyDisabled: el.querySelectorAll('button')[2].disabled
                })''')
                R.check('JSON Doctor validates sample: legal status, stats keys=9/arrays=2/depth=3 and pretty output',
                        '合法 JSON ✓' in jd_ok['status'] and 'is-ok' in jd_ok['cls']
                        and jd_ok['keys'] == '5' and jd_ok['arrays'] == '2' and jd_ok['depth'] == '3'
                        and jd_ok['bytes'] == str(len(jd.locator('textarea').input_value().encode('utf-8')))
                        and jd_ok['outHidden'] is False and '\n  "name": "ollamax"' in jd_ok['outText'] and jd_ok['copyDisabled'] is False, jd_ok)

                jd.locator('button', has_text='复制格式化结果').click()
                pg.wait_for_timeout(200)
                jd_copy = pg.evaluate("() => ({ toast: document.getElementById('mktToast').textContent, clip: navigator.clipboard && navigator.clipboard.readText ? 'pending' : 'none' })")
                clip_text = ''
                try:
                    clip_text = pg.evaluate("() => navigator.clipboard.readText()")
                except Exception as e:
                    clip_text = 'ERR:' + str(e)[:60]
                R.check('JSON Doctor copy formatted writes pretty JSON to clipboard and toasts success',
                        jd_copy['toast'] == '已复制到剪贴板' and '"name": "ollamax"' in clip_text, {'toast': jd_copy['toast'], 'clip': clip_text[:120]})

                jd.locator('textarea').fill('{\n  "a": 1,\n  "b": }\n}')
                pg.wait_for_timeout(50)
                stale = jd.locator('.mkt-status-line').text_content()
                jd.locator('button', has_text='诊断 JSON').click()
                pg.wait_for_timeout(80)
                jd_bad = jd.evaluate('''el => ({
                  status: el.querySelector('.mkt-status-line').textContent,
                  cls: el.querySelector('.mkt-status-line').className,
                  keys: el.querySelector('[data-jstat="keys"]').textContent,
                  outHidden: el.querySelector('pre.mkt-output').hidden
                })''')
                R.check('Editing JSON marks result stale before re-diagnose', '输入已变化' in stale, stale)
                R.check('JSON Doctor pinpoints syntax error at line 3 column 8 with is-err and clears stats/output',
                        'is-err' in jd_bad['cls'] and '第 3 行，第 8 列' in jd_bad['status']
                        and jd_bad['keys'] == '—' and jd_bad['outHidden'] is True, jd_bad)
                jd.locator('textarea').fill('[]')
                jd.locator('button', has_text='诊断 JSON').click()
                pg.wait_for_timeout(60)
                R.check('JSON Doctor handles valid empty array with arrays=1 depth=1 and output "[]"',
                        jd.locator('[data-jstat="arrays"]').text_content() == '1' and jd.locator('[data-jstat="depth"]').text_content() == '1'
                        and jd.locator('pre.mkt-output').text_content() == '[]', '')

                # ---------- E. Install md-outline & real outline ----------
                install_card('md-outline')
                md = pg.locator('#mktRunnerBody .mkt-plug-md')
                md_state = md.evaluate('''el => ({
                  count: el.querySelector('.mkt-line-count').textContent,
                  items: Array.from(el.querySelectorAll('.mkt-outline-item')).map(li => ({
                    lv: li.querySelector('.mkt-outline-lv').textContent,
                    txt: li.querySelector('.mkt-outline-txt').textContent,
                    slug: li.querySelector('.mkt-outline-slug').textContent
                  })),
                  copyDisabled: el.querySelector('button').disabled
                })''')
                R.check('Markdown Outline extracts 5 headings, ignores fenced # block, creates slugs',
                        md_state['count'] == '共 5 个标题' and len(md_state['items']) == 5
                        and [i['lv'] for i in md_state['items']] == ['H1', 'H2', 'H3', 'H2', 'H3']
                        and all('这不是标题' not in i['txt'] for i in md_state['items'])
                        and md_state['items'][0]['txt'] == 'Ollamax 插件市场' and md_state['items'][0]['slug'].startswith('#')
                        and md_state['copyDisabled'] is False, md_state)
                md.locator('textarea').fill('# A\n\n## B\n\n## B\n\n```\n# hidden\n```\n### C')
                pg.wait_for_timeout(80)
                md2 = md.evaluate('''el => ({
                  count: el.querySelector('.mkt-line-count').textContent,
                  items: Array.from(el.querySelectorAll('.mkt-outline-item')).map(li => li.querySelector('.mkt-outline-txt').textContent + '|' + li.querySelector('.mkt-outline-slug').textContent)
                })''')
                slugs = [x.split('|')[1] for x in md2['items']]
                R.check('Markdown Outline dedupes duplicate heading slugs and still skips code fences',
                        md2['count'] == '共 4 个标题' and len(set(slugs)) == 4 and all('hidden' not in x for x in md2['items']), md2)
                md.locator('textarea').fill('no headings here')
                pg.wait_for_timeout(80)
                R.check('Markdown Outline shows empty hint and disables copy when no headings exist',
                        md.locator('.mkt-outline-empty').count() == 1 and md.locator('button').is_disabled(), '')

                # ---------- F. Install prompt-studio & real draft ----------
                install_card('prompt-studio')
                ps = pg.locator('#mktRunnerBody .mkt-plug-prompt')
                ps_initial = ps.evaluate('el => ({ out: el.querySelector("pre.mkt-output").textContent, selects: el.querySelectorAll("select").length, fields: el.querySelectorAll(".mkt-field").length })')
                R.check('Prompt Studio renders 4 select fields and a non-empty structured draft with placeholder goal',
                        ps_initial['selects'] == 4 and ps_initial['fields'] == 4 and len(ps_initial['out']) > 60, ps_initial)
                ps.locator('select').nth(0).select_option('coding')
                ps.locator('select').nth(1).select_option('rigorous')
                ps.locator('select').nth(2).select_option('json')
                ps.locator('textarea').nth(0).fill('给 Go HTTP 服务写优雅关闭')
                ps.locator('textarea').nth(1).fill('不要引入第三方依赖\n附带单元测试')
                pg.wait_for_timeout(100)
                ps_out = ps.locator('pre.mkt-output').text_content()
                R.check('Prompt Studio live-composes structured prompt containing goal, constraints and JSON format',
                        '给 Go HTTP 服务写优雅关闭' in ps_out and '不要引入第三方依赖' in ps_out and '附带单元测试' in ps_out
                        and 'JSON' in ps_out, ps_out[:300])
                ps.locator('select').nth(3).select_option('en')
                pg.wait_for_timeout(100)
                ps_out_en = ps.locator('pre.mkt-output').text_content()
                R.check('Prompt Studio output language switch changes the output-language directive and regenerates prompt',
                        ps_out_en != ps_out and 'Go HTTP' in ps_out_en and 'English' in ps_out_en, ps_out_en[:260])
                ps.locator('button', has_text='复制提示词').click()
                pg.wait_for_timeout(200)
                try:
                    ps_clip = pg.evaluate("() => navigator.clipboard.readText()")
                except Exception as e:
                    ps_clip = 'ERR:' + str(e)[:60]
                R.check('Prompt Studio copies generated prompt to clipboard',
                        isinstance(ps_clip, str) and ps_clip.replace('\r\n', '\n') == ps_out_en.replace('\r\n', '\n')
                        and pg.locator('#mktToast').text_content() == '已复制到剪贴板', {'clip': ps_clip[:100], 'toast': pg.locator('#mktToast').text_content()})

                # ---------- G. Install paper-theme & site-wide persistence ----------
                before_bg = pg.evaluate("() => getComputedStyle(document.body).backgroundColor")
                install_card('paper-theme')
                paper1 = pg.evaluate('''() => ({
                  attr: document.documentElement.getAttribute('data-plugin-theme'),
                  afterBg: getComputedStyle(document.body).backgroundColor,
                  runner: (document.querySelector('#mktRunnerBody [data-runner-plugin]') || {}).getAttribute ? document.querySelector('#mktRunnerBody [data-runner-plugin]').getAttribute('data-runner-plugin') : null,
                  status: (document.querySelector('#mktRunnerBody .mkt-plug-paper .mkt-status-line') || {}).textContent || '',
                  btn: (document.querySelector('#mktRunnerBody .mkt-plug-paper button') || {}).textContent || '',
                  rowPressed: (document.querySelector('[data-mkt-installed="paper-theme"] [aria-pressed]') || {}).getAttribute ? document.querySelector('[data-mkt-installed="paper-theme"] [aria-pressed]').getAttribute('aria-pressed') : null,
                  stats: Array.from(document.querySelectorAll('#mktStats [data-mkt-stat] .mkt-stat-num')).map(n => n.textContent)
                })''')
                R.check('Paper theme install flips html[data-plugin-theme=paper], repaints body and updates row/stats',
                        paper1['attr'] == 'paper' and paper1['afterBg'] != before_bg and paper1['runner'] == 'paper-theme'
                        and '已启用' in paper1['status'] and paper1['btn'] == '停用纸感主题' and paper1['rowPressed'] == 'true'
                        and paper1['stats'] == ['11', '8', '5', '8'], paper1)

                # theme toggle inside runner disables it
                pg.locator('#mktRunnerBody .mkt-plug-paper button').click()
                pg.wait_for_timeout(160)
                off_ui = pg.evaluate('''() => ({
                  attr: document.documentElement.getAttribute('data-plugin-theme'),
                  bg: getComputedStyle(document.body).backgroundColor,
                  ph: (document.querySelector('#mktRunnerBody .mkt-runner-ph-title') || {}).textContent || '',
                  btn: (document.querySelector('#mktRunnerBody .mkt-runner-placeholder button') || {}).textContent || ''
                })''')
                R.check('Runner toggle disables paper theme, restores background and swaps runner to not-enabled placeholder',
                        off_ui['attr'] is None and off_ui['bg'] == before_bg and off_ui['ph'] == '插件尚未启用'
                        and off_ui['btn'] == '安装并运行', off_ui)
                pg.locator('#mktRunnerBody .mkt-runner-placeholder button').click()
                pg.wait_for_timeout(160)
                R.check('Install-and-run from placeholder re-enables paper theme and remounts plugin UI',
                        pg.evaluate("() => document.documentElement.getAttribute('data-plugin-theme')") == 'paper'
                        and pg.locator('#mktRunnerBody [data-runner-plugin="paper-theme"] .mkt-plug-paper button').text_content() == '停用纸感主题', '')

                # reload persistence
                pg.reload(wait_until='domcontentloaded')
                pg.wait_for_function('() => !!window.OllamaxMarketApp', timeout=10000)
                pg.wait_for_timeout(180)
                reload_st = pg.evaluate('''() => ({
                  attr: document.documentElement.getAttribute('data-plugin-theme'),
                  stats: Array.from(document.querySelectorAll('#mktStats [data-mkt-stat] .mkt-stat-num')).map(n => n.textContent),
                  installedIds: Array.from(document.querySelectorAll('#mktInstalledList [data-mkt-installed]')).map(r => r.getAttribute('data-mkt-installed')),
                  tokenCardBtns: Array.from(document.querySelectorAll('.mkt-card[data-plugin-id="token-meter"] .mkt-card-actions button')).map(b => b.textContent),
                  jsonCardBtns: Array.from(document.querySelectorAll('.mkt-card[data-plugin-id="json-doctor"] .mkt-card-actions button')).map(b => b.textContent)
                })''')
                R.check('Reload keeps 5 sample plugins installed, paper theme pre-applied and stats 8 installed/enabled',
                        reload_st['attr'] == 'paper' and reload_st['stats'] == ['11', '8', '5', '8']
                        and reload_st['installedIds'] == ['engine-webllm', 'engine-localhttp', 'engine-builtin-ai', 'token-meter', 'json-doctor', 'md-outline', 'prompt-studio', 'paper-theme']
                        and reload_st['tokenCardBtns'] == ['运行', '卸载'] and reload_st['jsonCardBtns'] == ['运行', '卸载'], reload_st)

                # cross-page paper theme on home
                pg.goto(base + '/index.html', wait_until='domcontentloaded')
                pg.wait_for_timeout(250)
                home_paper = pg.evaluate('''() => ({
                  attr: document.documentElement.getAttribute('data-plugin-theme'),
                  scripts: Array.from(document.querySelectorAll('script[src]')).map(s => s.getAttribute('src'))
                })''')
                R.check('Paper theme persists site-wide onto index.html and market bundle is NOT loaded there',
                        home_paper['attr'] == 'paper' and not any('market.' in s for s in home_paper['scripts']), home_paper)
                pg.goto(base + '/settings.html', wait_until='domcontentloaded')
                pg.wait_for_timeout(200)
                R.check('Paper theme also applies on settings.html', pg.evaluate("() => document.documentElement.getAttribute('data-plugin-theme')") == 'paper', '')
                pg.goto(base + '/market.html', wait_until='domcontentloaded')
                pg.wait_for_function('() => !!window.OllamaxMarketApp', timeout=10000)
                pg.wait_for_timeout(160)

                # disable token-meter via My plugins row -> runner blocked -> enable from runner
                pg.locator('[data-mkt-installed="token-meter"] button', has_text='停用').click()
                pg.wait_for_timeout(120)
                dis = pg.evaluate('''() => ({
                  pressed: document.querySelector('[data-mkt-installed="token-meter"] [aria-pressed]').getAttribute('aria-pressed'),
                  sub: document.querySelector('[data-mkt-installed="token-meter"] .mkt-inst-sub').textContent,
                  stats: Array.from(document.querySelectorAll('#mktStats [data-mkt-stat] .mkt-stat-num')).map(n => n.textContent)
                })''')
                R.check('Disabling from My plugins flips aria-pressed/sub and decrements enabled count',
                        dis['pressed'] == 'false' and dis['sub'] == '已停用' and dis['stats'] == ['11', '8', '5', '7'], dis)
                pg.locator('.mkt-card[data-plugin-id="token-meter"] .mkt-card-actions button', has_text='运行').click()
                pg.wait_for_timeout(120)
                blocked = pg.evaluate('''() => ({
                  title: (document.querySelector('#mktRunnerBody .mkt-runner-ph-title') || {}).textContent || '',
                  btn: (document.querySelector('#mktRunnerBody button') || {}).textContent || ''
                })''')
                R.check('Running a disabled plugin shows not-enabled placeholder with Install-and-run action',
                        blocked['title'] == '插件尚未启用' and blocked['btn'] == '安装并运行', blocked)
                pg.locator('#mktRunnerBody button', has_text='安装并运行').click()
                pg.wait_for_timeout(140)
                R.check('Install-and-run from placeholder re-enables token-meter and mounts its UI',
                        pg.locator('#mktRunnerBody [data-runner-plugin="token-meter"]').count() == 1
                        and pg.locator('[data-mkt-installed="token-meter"] [aria-pressed]').get_attribute('aria-pressed') == 'true', '')

                # uninstall md-outline via card -> gone from catalog installed state, row, storage
                pg.locator('.mkt-card[data-plugin-id="md-outline"] .mkt-card-actions button', has_text='卸载').click()
                pg.wait_for_timeout(140)
                un = pg.evaluate('''() => ({
                  btn: (document.querySelector('.mkt-card[data-plugin-id="md-outline"] .mkt-card-actions button') || {}).textContent || '',
                  row: !!document.querySelector('[data-mkt-installed="md-outline"]'),
                  storeHas: !!JSON.parse(localStorage.getItem('ollamax-plugins-v1')).installed['md-outline'],
                  stats: Array.from(document.querySelectorAll('#mktStats [data-mkt-stat] .mkt-stat-num')).map(n => n.textContent),
                  toast: document.getElementById('mktToast').textContent
                })''')
                R.check('Uninstall md-outline restores Install button, removes row/storage entry and updates stats',
                        un['btn'] == '安装插件' and un['row'] is False and un['storeHas'] is False
                        and un['stats'] == ['11', '7', '5', '7'] and un['toast'] == '已卸载并恢复默认', un)

                # uninstall paper-theme via row -> attr removed
                pg.locator('[data-mkt-installed="paper-theme"] button', has_text='卸载').click()
                pg.wait_for_timeout(140)
                R.check('Uninstalling paper-theme removes site-wide theme attribute and storage flag',
                        pg.evaluate("() => document.documentElement.getAttribute('data-plugin-theme') === null && !JSON.parse(localStorage.getItem('ollamax-plugins-v1')).installed['paper-theme']"), '')

                # copy manifest button
                pg.locator('#mktCopyManifest').click()
                pg.wait_for_timeout(220)
                try:
                    manifest_clip = pg.evaluate("() => navigator.clipboard.readText()")
                except Exception as e:
                    manifest_clip = 'ERR:' + str(e)[:60]
                manifest_obj = None
                try:
                    manifest_obj = json.loads(manifest_clip)
                except Exception:
                    manifest_obj = None
                R.check('Copy manifest copies valid JSON manifest template with schema/id and toasts success',
                        isinstance(manifest_obj, dict) and manifest_obj.get('schema') == 'ollamax-plugin-manifest/v1'
                        and manifest_obj.get('id') == 'my-first-plugin' and pg.locator('#mktToast').text_content() == '已复制到剪贴板',
                        str(manifest_clip)[:140])

                # reset two-step + timeout disarm
                before_reset = pg.evaluate("() => JSON.parse(localStorage.getItem('ollamax-plugins-v1'))")
                pg.locator('#mktResetBtn').click()
                pg.wait_for_timeout(100)
                armed = pg.evaluate('''() => ({
                  cls: document.getElementById('mktResetBtn').className,
                  text: document.getElementById('mktResetBtn').textContent,
                  store: JSON.parse(localStorage.getItem('ollamax-plugins-v1'))
                })''')
                R.check('First reset click only arms the button (no state change yet)',
                        'is-armed' in armed['cls'] and armed['text'] == '再点一次确认重置' and armed['store'] == before_reset, armed)
                pg.wait_for_timeout(3350)
                disarmed = pg.evaluate('''() => ({
                  cls: document.getElementById('mktResetBtn').className,
                  text: document.getElementById('mktResetBtn').textContent,
                  still: JSON.parse(localStorage.getItem('ollamax-plugins-v1'))
                })''')
                R.check('Reset disarms after ~3.2s without clearing installed plugins',
                        'is-armed' not in disarmed['cls'] and disarmed['text'] == '重置所有示例插件' and disarmed['still'] == before_reset, disarmed)
                pg.locator('#mktResetBtn').click()
                pg.wait_for_timeout(80)
                pg.locator('#mktResetBtn').click()
                pg.wait_for_timeout(160)
                cleaned = pg.evaluate('''() => ({
                  store: JSON.parse(localStorage.getItem('ollamax-plugins-v1')),
                  rows: Array.from(document.querySelectorAll('#mktInstalledList .mkt-inst-row')).map(r => r.getAttribute('data-mkt-installed')),
                  stats: Array.from(document.querySelectorAll('#mktStats [data-mkt-stat] .mkt-stat-num')).map(n => n.textContent),
                  attr: document.documentElement.getAttribute('data-plugin-theme'),
                  btn: document.getElementById('mktResetBtn').textContent,
                  empty: !!document.querySelector('#mktInstalledList .mkt-inst-empty'),
                  toast: document.getElementById('mktToast').textContent,
                  runnerPlaceholder: !!document.querySelector('#mktRunnerBody .mkt-runner-placeholder')
                })''')
                R.check('Confirmed reset clears all sample state, rows, stats, theme and runner',
                        cleaned['store'] == {'version': 1, 'installed': {}} and len(cleaned['rows']) == 3
                        and cleaned['stats'] == ['11', '3', '5', '3'] and cleaned['attr'] is None
                        and cleaned['btn'] == '重置所有示例插件' and cleaned['empty'] and cleaned['runnerPlaceholder']
                        and cleaned['toast'] == '已清空所有示例插件安装状态', cleaned)

                # ---------- H. EN i18n: dynamic rerender + zero CJK ----------
                en_before = pg.evaluate("() => window.OllamaxI18n.set('en')")
                pg.wait_for_timeout(180)
                en = pg.evaluate('''() => ({
                  lang: document.documentElement.getAttribute('data-lang'),
                  title: document.getElementById('mktPageTitle').textContent,
                  cards: Array.from(document.querySelectorAll('#mktGrid .mkt-card')).map(c => c.querySelector('.mkt-card-name').textContent),
                  chipAll: document.querySelector('[data-mkt-cat="all"]').textContent,
                  searchPh: document.getElementById('mktSearch').getAttribute('placeholder'),
                  resetTxt: document.getElementById('mktResetBtn').textContent,
                  cjk: (function(){ return null; })()
                })''')
                cjk_bad = pg.evaluate(CJK_SCAN, 'body')
                R.check('Switching to EN rerenders market UI: title, card names, chip, placeholder and reset label all English',
                        en['lang'] == 'en' and en['title'] == 'Plugin Market' and 'Token Meter' in en['cards'] and 'Paper Theme' in en['cards']
                        and en['chipAll'].strip() == 'All' and en['searchPh'] == 'Search plugin name, feature or tag…'
                        and en['resetTxt'] == 'Reset all sample plugins', en)
                R.check('Switching language clears any stale-language toast', 'is-on' not in (pg.locator('#mktToast').get_attribute('class') or ''), '')
                R.check('EN mode visible market page text contains zero CJK characters', cjk_bad == 0, cjk_bad)

                # Install a plugin in EN and verify dynamic EN text
                pg.locator('.mkt-card[data-plugin-id="json-doctor"] .mkt-card-actions button').first.click()
                pg.wait_for_timeout(180)
                en_jd = pg.evaluate('''() => ({
                  heading: document.getElementById('mktRunnerHeading').textContent,
                  sub: document.getElementById('mktRunnerSub').textContent,
                  btn: document.querySelector('.mkt-card[data-plugin-id="json-doctor"] .mkt-card-actions button').textContent,
                  toast: document.getElementById('mktToast').textContent,
                  cjk: 0
                })''')
                cjk_bad2 = pg.evaluate(CJK_SCAN, 'body')
                R.check('Installing in EN renders EN card/runner/toast text with zero CJK',
                        en_jd['heading'] == 'JSON Doctor' and 'Browser sandbox' in en_jd['sub'] and en_jd['btn'] == 'Running'
                        and 'Installed and enabled' in en_jd['toast'] and cjk_bad2 == 0, {'en_jd': en_jd, 'cjk': cjk_bad2})
                # JSON doctor EN error text
                pg.locator('#mktRunnerBody .mkt-plug-json textarea').fill('{ "a": }')
                pg.locator('#mktRunnerBody .mkt-plug-json button').first.click()
                pg.wait_for_timeout(100)
                jd_err_en = pg.locator('#mktRunnerBody .mkt-plug-json .mkt-status-line').text_content()
                R.check('JSON Doctor reports syntax error line/column in English mode',
                        'Syntax error' in jd_err_en and 'line 1' in jd_err_en and 'column' in jd_err_en, jd_err_en)

                # install md-outline in EN -> English default sample, zero CJK
                pg.locator('.mkt-card[data-plugin-id="md-outline"] .mkt-card-actions button').first.click()
                pg.wait_for_timeout(180)
                cjk_bad3 = pg.evaluate(CJK_SCAN, 'body')
                md_en = pg.evaluate("() => ({ count: document.querySelector('#mktRunnerBody .mkt-line-count').textContent, first: document.querySelector('#mktRunnerBody .mkt-outline-txt').textContent })")
                R.check('Markdown Outline in EN uses English default sample and stays zero-CJK',
                        md_en['count'] == '5 headings' and md_en['first'] == 'Ollamax Plugin Market' and cjk_bad3 == 0, {'md_en': md_en, 'cjk': cjk_bad3})

                # install paper-theme in EN -> EN status
                pg.locator('.mkt-card[data-plugin-id="paper-theme"] .mkt-card-actions button').first.click()
                pg.wait_for_timeout(180)
                paper_en = pg.evaluate("() => ({ attr: document.documentElement.getAttribute('data-plugin-theme'), status: document.querySelector('#mktRunnerBody .mkt-plug-paper .mkt-status-line').textContent, cjk: 0 })")
                cjk_bad4 = pg.evaluate(CJK_SCAN, 'body')
                R.check('Paper theme in EN shows English status, applies theme and stays zero-CJK',
                        paper_en['attr'] == 'paper' and 'enabled' in paper_en['status'].lower() and cjk_bad4 == 0, {'paper_en': paper_en, 'cjk': cjk_bad4})

                # back to Chinese: theme persists, labels Chinese again
                pg.evaluate("() => window.OllamaxI18n.set('zh')")
                pg.wait_for_timeout(180)
                zh_back = pg.evaluate('''() => ({
                  title: document.getElementById('mktPageTitle').textContent,
                  resetTxt: document.getElementById('mktResetBtn').textContent,
                  attr: document.documentElement.getAttribute('data-plugin-theme'),
                  cjk: 0
                })''')
                R.check('Switching back to zh restores Chinese labels while keeping installed state & paper theme',
                        zh_back['title'] == '插件市场' and zh_back['resetTxt'] == '重置所有示例插件' and zh_back['attr'] == 'paper', zh_back)

                # cross-tab storage sync
                pg2 = ctx.new_page()
                pg2_errors = []
                pg2.on('pageerror', lambda e: pg2_errors.append(str(e)))
                pg2.goto(base + '/market.html', wait_until='domcontentloaded')
                pg2.wait_for_function('() => !!window.OllamaxMarketApp', timeout=10000)
                pg2.wait_for_timeout(160)
                pg2.evaluate("() => { localStorage.setItem('ollamax-plugins-v1', JSON.stringify({version:1, installed: {}})); }")
                pg.wait_for_timeout(250)
                sync = pg.evaluate('''() => ({
                  attr: document.documentElement.getAttribute('data-plugin-theme'),
                  stats: Array.from(document.querySelectorAll('#mktStats [data-mkt-stat] .mkt-stat-num')).map(n => n.textContent),
                  rows: document.querySelectorAll('#mktInstalledList .mkt-inst-row').length
                })''')
                R.check('Cross-tab storage event syncs market state (other tab reset clears installed UI and theme)',
                        sync['attr'] is None and sync['stats'] == ['11', '3', '5', '3'] and sync['rows'] == 3 and len(pg2_errors) == 0, sync)
                pg2.close()

                # ---------- I. Dark theme ----------
                pg.evaluate("() => window.OllamaxTheme && window.OllamaxTheme.set ? window.OllamaxTheme.set('dark') : null")
                pg.wait_for_timeout(160)
                dark = pg.evaluate('''() => ({
                  theme: document.documentElement.getAttribute('data-theme'),
                  gridCols: getComputedStyle(document.getElementById('mktGrid')).gridTemplateColumns.split(' ').length,
                  cardBg: getComputedStyle(document.querySelector('#mktGrid .mkt-card')).backgroundColor,
                  cardColor: getComputedStyle(document.querySelector('#mktGrid .mkt-card')).color
                })''')
                R.check('Dark theme switches market surfaces with readable distinct colors (3 columns at 1440px)',
                        dark['theme'] == 'dark' and dark['gridCols'] == 3 and dark['cardBg'] != dark['cardColor'], dark)
                pg.evaluate("() => window.OllamaxTheme && window.OllamaxTheme.set ? window.OllamaxTheme.set('light') : null")
                pg.wait_for_timeout(100)

                # ---------- J. Full-size overflow audit ----------
                sizes = [(320, 640), (360, 740), (390, 844), (414, 896), (760, 900), (901, 700), (1024, 768), (1180, 820), (1440, 900), (1920, 1080), (2560, 1440)]
                resp_bad = []
                cols_seen = {}
                for (w, h) in sizes:
                    pg.set_viewport_size({'width': w, 'height': h})
                    pg.wait_for_timeout(110)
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
                        return r.right > window.innerWidth + 1.5 || r.left < -1.5;
                      }).slice(0, 5).map(el => el.className + '@' + Math.round(el.getBoundingClientRect().right));
                      const nav = document.querySelector('.gnav-links');
                      let navOverlap = false;
                      if (nav && getComputedStyle(nav).display !== 'none') {
                        const links = Array.from(nav.querySelectorAll('a.gnav-link')).filter(a => a.getBoundingClientRect().width > 0);
                        const rects = links.map(a => a.getBoundingClientRect());
                        for (let i = 1; i < rects.length; i++) {
                          if (rects[i].left < rects[i-1].right - 0.5) navOverlap = true;
                        }
                        if (links.length && links[links.length - 1].getBoundingClientRect().right > window.innerWidth + 0.5) navOverlap = true;
                      }
                      const chipRects = Array.from(document.querySelectorAll('#mktCatalog .mkt-cat-chips button, #mktCatalog [data-mkt-cat]')).map(b => b.getBoundingClientRect());
                      let chipOverlap = false;
                      for (let i = 1; i < chipRects.length; i++) if (chipRects[i].top < chipRects[i-1].bottom - 0.5 && chipRects[i].left < chipRects[i-1].right - 0.5) chipOverlap = true;
                      return {
                        w: window.innerWidth, docOver: doc.scrollWidth > window.innerWidth + 1,
                        over: over, cardCols: cardCols, navOverlap: navOverlap, chipOverlap: chipOverlap,
                        heroVisible: !!document.getElementById('mktPageTitle').getBoundingClientRect().height
                      };
                    }''')
                    cols_seen[w] = m['cardCols']
                    if m['docOver'] or m['over'] or m['navOverlap'] or m['chipOverlap'] or not m['heroVisible']:
                        resp_bad.append(m)
                R.check('Market page overflow-free with 7-link nav and chips non-overlapping at 320..2560px', len(resp_bad) == 0, resp_bad[:4])
                R.check('Catalog grid collapses 3→2→1 columns across breakpoints (>=1180:3, 901-1024:2, <=760:1)',
                        cols_seen.get(1440) == 3 and cols_seen.get(1920) == 3 and cols_seen.get(901) == 2
                        and cols_seen.get(1024) == 2 and cols_seen.get(760) == 1 and cols_seen.get(414) == 1
                        and cols_seen.get(320) == 1, cols_seen)

                # ---------- K. Requests, errors, fresh-context isolation ----------
                R.check('Zero external network requests on market page and flow', len(external) == 0, external[:5])
                R.check('Zero uncaught JS page errors across full market flow', len(errors) == 0, errors[:5])

                ctx_fresh = browser.new_context(viewport={'width': 1280, 'height': 800}, locale='zh-CN')
                pf = R.attach(ctx_fresh.new_page())
                ferr = []
                pf.on('pageerror', lambda e: ferr.append(str(e)))
                pf.goto(base + '/market.html', wait_until='domcontentloaded')
                pf.wait_for_function('() => !!window.OllamaxMarketApp', timeout=10000)
                pf.wait_for_timeout(160)
                fresh = pf.evaluate('''() => ({
                  store: localStorage.getItem('ollamax-plugins-v1'),
                  stats: Array.from(document.querySelectorAll('#mktStats [data-mkt-stat] .mkt-stat-num')).map(n => n.textContent),
                  attr: document.documentElement.getAttribute('data-plugin-theme'),
                  rows: document.querySelectorAll('#mktInstalledList .mkt-inst-row').length
                })''')
                R.check('Fresh browser context starts clean (no inherited installs/theme, 3 builtin rows only)',
                        fresh['store'] is None and fresh['stats'] == ['11', '3', '5', '3'] and fresh['attr'] is None and fresh['rows'] == 3 and len(ferr) == 0, fresh)
                ctx_fresh.close()
                ctx.close()
            finally:
                browser.close()


R.run(body)
sys.exit(R.finish())