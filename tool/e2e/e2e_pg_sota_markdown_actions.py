"""E2E lane SOTA-2: Rich Markdown DOM rendering, XSS / javascript: link sanitization (no innerHTML),
lossless JSON highlight, custom JSON schema validation gate, user edit & resend truncation,
assistant regenerate without duplicating user bubbles, turn deletion, two-stage clear, EN i18n safety.
"""
import sys
import os
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'lib'))
from playwright.sync_api import sync_playwright
from test_server import RunningServer
from e2e_base import LaneResult, CHROMIUM

R = LaneResult('e2e_pg_sota_markdown_actions')

MD_REPLY = (
    '## 斐波那契实现\n\n'
    '下面是 **核心算法**，使用 `memoization` 优化，参考 [官网](https://ollama.com) 与 [恶意链接](javascript:window.__pwned=7)。\n\n'
    '```python\ndef fib(n):\n    if n < 2:\n        return n\n    return fib(n - 1) + fib(n - 2)\n```\n\n'
    '- 第一点：递归\n- 第二点：动态规划\n\n'
    '> 注意边界条件 n < 2。\n\n'
    '| 方案 | 复杂度 |\n|---|---|\n| 朴素递归 | O(2^n) |\n| 记忆化 | O(n) |\n\n'
    '<img src=x onerror="window.__pwned=99"><script>window.__pwned=100</script>'
)

JSON_REPLY = '{"name":"林晓","age":28,"tags":["design","ai"],"active":true}'


def last_user_bubble_btn(pg, label):
    return pg.locator('.pg-msg-user').last.locator('.pg-act-btn', has_text=label)


def body():
    with RunningServer() as srv:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=CHROMIUM, headless=True, args=['--no-sandbox'])
            try:
                ctx = browser.new_context(viewport={'width': 1360, 'height': 920}, locale='zh-CN')
                pg = R.attach(ctx.new_page())
                pg.goto(srv.base_url + '/playground.html?pgtest=1', wait_until='domcontentloaded')
                pg.wait_for_function('() => !!window.OllamaxPlayground', timeout=10000)
                pg.evaluate('() => window.OllamaxI18n.set("zh")')
                pg.evaluate('(cfg) => window.OllamaxPlayground.__enableMockForTests(cfg)', {'loadMs': 20, 'intervalMs': 0, 'reasoning': '拆解问题：先确定语言与边界条件，再给出代码与复杂度。', 'reply': MD_REPLY})
                pg.evaluate('() => window.OllamaxPlayground.loadModel()')
                pg.wait_for_function('() => window.OllamaxPlayground.getState().hasModelReady', timeout=6000)

                # 1. Markdown rendering & XSS immunity
                pg.evaluate('() => { void window.OllamaxPlayground.send("用 Python 写斐波那契"); }')
                pg.wait_for_function('() => { const s = window.OllamaxPlayground.getState(); return s.phase === "ready" && s.messageCount === 2; }', timeout=10000)
                pg.wait_for_timeout(80)

                md = pg.evaluate('''() => {
                  const root = document.querySelectorAll('.pg-msg-assistant');
                  const last = root[root.length - 1];
                  const richs = last.querySelectorAll('.pg-rich');
                  const rich = richs[richs.length - 1];
                  return {
                    hasRich: !!rich,
                    h3: rich ? Array.from(rich.querySelectorAll('h3')).map(e => e.textContent) : [],
                    strong: rich ? Array.from(rich.querySelectorAll('strong')).map(e => e.textContent) : [],
                    inlineCode: rich ? Array.from(rich.querySelectorAll('.pg-inline-code')).map(e => e.textContent) : [],
                    codePre: rich ? Array.from(rich.querySelectorAll('.pg-code-pre code')).map(e => e.textContent) : [],
                    li: rich ? rich.querySelectorAll('ul li').length : 0,
                    quote: rich ? Array.from(rich.querySelectorAll('blockquote')).map(e => e.textContent) : [],
                    th: rich ? rich.querySelectorAll('table th').length : 0,
                    td: rich ? rich.querySelectorAll('table td').length : 0,
                    imgs: last.querySelectorAll('img, script, iframe').length,
                    jsLinks: last.querySelectorAll('a[href^="javascript:"]').length,
                    safeLinkRel: Array.from(last.querySelectorAll('a[href^="https://"]')).map(a => a.getAttribute('rel')),
                    text: rich ? rich.textContent : '',
                    thinkHidden: last.querySelector('.pg-think').hidden,
                    thinkOpen: last.querySelector('.pg-think').open,
                    thinkBody: last.querySelector('.pg-think-body').textContent,
                    pwned: window.__pwned || null
                  };
                }''')
                R.meta['markdown_render_sample'] = {'h3': md['h3'], 'li': md['li'], 'th': md['th']}
                R.check('Markdown renders rich DOM (heading, bold, inline code, code block, list, quote, table)',
                        md['hasRich'] and '斐波那契实现' in md['h3'] and '核心算法' in md['strong'] and 'memoization' in md['inlineCode']
                        and any('def fib(n):' in c for c in md['codePre']) and md['li'] == 2 and any('边界条件' in q for q in md['quote'])
                        and md['th'] == 2 and md['td'] == 4, md)
                R.check('XSS payloads inert: zero img/script elements, zero javascript: hrefs, window.__pwned untouched',
                        md['imgs'] == 0 and md['jsLinks'] == 0 and md['pwned'] is None and '<img src=x' in md['text'], md)
                R.check('External https link gets rel="noopener"', len(md['safeLinkRel']) >= 1 and all('noopener' in r for r in md['safeLinkRel']), md['safeLinkRel'])
                R.check('Reasoning rendered in details and auto-collapsed after answer', md['thinkHidden'] is False and md['thinkOpen'] is False and '拆解问题' in md['thinkBody'])

                # Copy code button gives real feedback
                pg.locator('.pg-code-copy').last.click()
                pg.wait_for_function('''() => {
                  const btns = Array.from(document.querySelectorAll('.pg-code-copy'));
                  return btns.length && btns[btns.length - 1].textContent.indexOf('已复制') >= 0;
                }''', timeout=3000)
                R.check('Copy code button gives live confirmation feedback', True)

                # 2. JSON mode + custom schema validation gate
                pg.evaluate('() => { window.OllamaxPlayground.setJsonMode("json_object"); window.OllamaxPlayground.__setMockConfigForTests({ reply: "' + JSON_REPLY.replace('"', '\\"') + '" }); }')
                pg.evaluate('() => { void window.OllamaxPlayground.send("给我 JSON"); }')
                pg.wait_for_function('() => { const s = window.OllamaxPlayground.getState(); return s.phase === "ready" && s.messageCount === 4; }', timeout=8000)
                pg.wait_for_timeout(50)
                jres = pg.evaluate('''() => {
                  const codes = document.querySelectorAll('.pg-msg-assistant .pg-json-code');
                  const last = codes[codes.length - 1];
                  return last ? { txt: last.textContent, keys: last.querySelectorAll('.pg-jtok-key').length } : null;
                }''')
                R.check('JSON mode renders highlighted JSON code block with >=3 key spans', bool(jres) and jres['keys'] >= 3 and '林晓' in jres['txt'], jres)

                pg.evaluate('() => window.OllamaxPlayground.setJsonMode("custom", "{ not valid json ")')
                cnt_before = R.state(pg)['messageCount']
                bad_send = pg.evaluate('() => window.OllamaxPlayground.send("invalid schema attempt")')
                pg.wait_for_timeout(80)
                st_bad = R.state(pg)
                R.check('Invalid custom JSON schema blocks send with clear error banner and zero new messages',
                        bad_send.get('ok') is False and bad_send.get('reason') == 'invalid-json-schema' and st_bad['messageCount'] == cnt_before and pg.locator('#pgInfoBanner').is_visible(), st_bad)
                pg.evaluate('() => window.OllamaxPlayground.setJsonMode("off")')

                # 3. Reset via two-stage UI clear
                pg.locator('#pgClearChatBtn').click()
                R.check('Clear button arms on first click without deleting messages', R.state(pg)['confirmClearArmed'] is True and R.state(pg)['messageCount'] > 0)
                pg.locator('#pgClearChatBtn').click()
                pg.wait_for_function('() => window.OllamaxPlayground.getState().messageCount === 0', timeout=5000)
                R.check('Second click clears messages and shows welcome card', R.state(pg)['messageCount'] == 0 and pg.locator('#pgWelcome').is_visible())

                # 4. Edit user message truncates future turns and resends cleanly
                pg.evaluate('() => window.OllamaxPlayground.__setMockConfigForTests({ reply: "第一版回复内容" })')
                pg.evaluate('() => { void window.OllamaxPlayground.send("原始问题一"); }')
                pg.wait_for_function('() => { const s = window.OllamaxPlayground.getState(); return s.phase === "ready" && s.messageCount === 2; }', timeout=8000)
                pg.evaluate('() => window.OllamaxPlayground.__setMockConfigForTests({ reply: "第二轮回复" })')
                pg.evaluate('() => { void window.OllamaxPlayground.send("后续问题二"); }')
                pg.wait_for_function('() => { const s = window.OllamaxPlayground.getState(); return s.phase === "ready" && s.messageCount === 4; }', timeout=8000)

                pg.evaluate('''() => {
                  const bars = Array.from(document.querySelectorAll('.pg-msg-user'));
                  const btn = Array.from(bars[0].querySelectorAll('.pg-act-btn')).find(b => b.getAttribute('data-zh') === '编辑重发');
                  if (!btn) throw new Error('edit button missing');
                  btn.click();
                }''')
                pg.wait_for_selector('.pg-edit-area', timeout=3000)
                pg.locator('.pg-edit-area').fill('编辑后的全新问题 A+')
                pg.locator('.pg-act-btn', has_text='保存并重新生成').click()
                pg.wait_for_function('() => { const s = window.OllamaxPlayground.getState(); return s.phase === "ready" && s.lastUserMessage === "编辑后的全新问题 A+" && s.messageCount === 2; }', timeout=8000)
                pg.wait_for_timeout(60)

                edit_info = pg.evaluate('''() => ({
                  users: document.querySelectorAll('.pg-msg-user').length,
                  assistants: document.querySelectorAll('.pg-msg-assistant').length,
                  bundle: window.OllamaxPlayground.exportBundleJson()
                })''')
                R.check('Edit & resend truncates following turns in both DOM and session state, appends one new user bubble',
                        edit_info['users'] == 1 and edit_info['assistants'] == 1 and '编辑后的全新问题 A+' in edit_info['bundle'] and '后续问题二' not in edit_info['bundle'], edit_info)

                # 5. Regenerate assistant from first answer drops later turns and never duplicates user bubble
                pg.evaluate('() => window.OllamaxPlayground.__setMockConfigForTests({ reply: "第二轮答案原文" })')
                pg.evaluate('() => { void window.OllamaxPlayground.send("第二轮问题"); }')
                pg.wait_for_function('() => { const s = window.OllamaxPlayground.getState(); return s.phase === "ready" && s.messageCount === 4; }', timeout=8000)

                pg.evaluate('''() => {
                  const bars = Array.from(document.querySelectorAll('.pg-msg-assistant'));
                  const btns = Array.from(bars[0].querySelectorAll('.pg-act-btn'));
                  const regen = btns.find(b => b.getAttribute('data-zh') === '重新生成');
                  regen.click();
                }''')
                pg.wait_for_function('() => { const s = window.OllamaxPlayground.getState(); return s.phase === "ready" && s.messageCount === 2 && s.lastAssistantMessage.length > 0; }', timeout=8000)
                pg.wait_for_timeout(60)
                regen_info = pg.evaluate('''() => ({
                  users: document.querySelectorAll('.pg-msg-user').length,
                  assistants: document.querySelectorAll('.pg-msg-assistant').length,
                  count: window.OllamaxPlayground.getState().messageCount,
                  lastA: window.OllamaxPlayground.getState().lastAssistantMessage
                })''')
                R.check('Regenerate from earlier assistant truncates later history and produces no duplicate user bubble',
                        regen_info['users'] == 1 and regen_info['assistants'] == 1 and regen_info['count'] == 2 and regen_info['lastA'] == '第二轮答案原文', regen_info)

                # 6. Delete turn removes pair cleanly
                pg.evaluate('() => { void window.OllamaxPlayground.send("要保留的第二轮"); }')
                pg.wait_for_function('() => { const s = window.OllamaxPlayground.getState(); return s.phase === "ready" && s.messageCount === 4; }', timeout=8000)
                pg.evaluate('''() => {
                  const firstUser = document.querySelectorAll('.pg-msg-user')[0];
                  const del = Array.from(firstUser.querySelectorAll('.pg-act-btn')).find(b => b.getAttribute('data-zh') === '删除');
                  del.click();
                }''')
                pg.wait_for_timeout(100)
                del_st = R.state(pg)
                R.check('Deleting a turn removes user+assistant pair and updates state & DOM',
                        del_st['messageCount'] == 2 and del_st['lastUserMessage'] == '要保留的第二轮' and pg.locator('.pg-msg-user').count() == 1, del_st)

                # 7. EN switch preserves Chinese user messages while translating action chrome
                pg.evaluate('() => window.OllamaxI18n.set("en")')
                pg.wait_for_timeout(120)
                en_check = pg.evaluate('''() => {
                  const u = document.querySelectorAll('.pg-msg-user')[0];
                  const btns = Array.from(u.querySelectorAll('.pg-act-btn')).map(b => b.textContent);
                  return { bubbleHasChinese: /[\\u4e00-\\u9fff]/.test(u.textContent), btns };
                }''')
                R.check('Language switch keeps user chat content untouched and translates message action labels',
                        en_check['bubbleHasChinese'] is True and 'Edit & resend' in en_check['btns'] and 'Copy' in en_check['btns'], en_check)
            finally:
                browser.close()


R.run(body)
sys.exit(R.finish())
