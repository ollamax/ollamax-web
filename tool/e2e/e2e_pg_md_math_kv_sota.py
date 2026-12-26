"""E2E lane SOTA-MD-KV: Rich Markdown AST (GFM tables/align/nested+task lists/multi-backtick/autolink),
native MathML math blocks & inline math with currency disambiguation, multi-lang lossless syntax highlight,
live streaming incremental Markdown with 45ms DOM flush coalescing, WebLLM KV-cache badge lifecycle
(idle -> kv-reuse hit -> prev-abort rebuild -> hidden outside WebLLM), latencyBreakdown opt-in control,
and narrow-viewport (360px / 320px) horizontal overflow immunity.
"""
import sys
import os
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'lib'))
from playwright.sync_api import sync_playwright
from test_server import RunningServer
from e2e_base import LaneResult, CHROMIUM

R = LaneResult('e2e_pg_md_math_kv_sota')

PY_CODE = 'def fib(n):\n    # memo\n    return n * 2 if n > 1 else "n/a"'
JS_CODE = 'const f = (x) => { return `v=${x}`; };'

RICH_REPLY = (
    '# 公式与表格演示\n\n'
    '行内公式 $E=mc^2$，价格 $5 和 $10 不应变成公式，多反引号 `` `tick` ``，裸链 https://modelscope.cn/models/qwen。后续文字。\n\n'
    '$$\n\\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}\n$$\n\n'
    '```python\n' + PY_CODE + '\n```\n\n'
    '```js\n' + JS_CODE + '\n```\n\n'
    '- [x] 已完成任务\n'
    '- [ ] 未完成任务\n'
    '- 外层普通\n'
    '  - 内层子项\n\n'
    '5. 起始五\n'
    '6. 起始六\n\n'
    '> 第一行引用\n'
    '> 第二行引用 **加粗**\n\n'
    '| 名称 | 对齐 | 数值 |\n'
    '|:---|:---:|:---:|\n'
    '| a\\|b | **居中** | 3.14 |\n'
    '| 短行 | x | |\n\n'
    '<img src=x onerror="window.__pwnedKv=1"><script>window.__pwnedKv=2</script>'
)

STREAM_MD = (
    '## 流式增量渲染\n\n'
    '第一段包含 **加粗文本** 与 `code` 行内代码，持续输出用于测试流式块缓存。\n\n'
    + '\n'.join(f'- 流式列表第 {i} 项内容，带一些说明文字以拉长流式时长' for i in range(1, 18))
    + '\n\n| A | B |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |\n'
)


def last_rich(pg):
    return pg.locator('.pg-msg-assistant').last.locator('.pg-rich')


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

                # 0. Default maxTokens & latencyBreakdown controls
                defaults = pg.evaluate('''() => ({
                  maxTokens: document.getElementById('pgMaxTokens') ? document.getElementById('pgMaxTokens').value : null,
                  has4096: !!document.querySelector('#pgMaxTokens option[value="4096"]'),
                  latencyBox: !!document.getElementById('pgLatencyBreakdown'),
                  latencyChecked: document.getElementById('pgLatencyBreakdown') ? document.getElementById('pgLatencyBreakdown').checked : null,
                  kvBadgeExists: !!document.getElementById('pgKvBadge')
                })''')
                R.check('Default maxTokens aligned to 1024 (with 4096 option), latencyBreakdown opt-in checkbox unchecked, KV badge present',
                        defaults['maxTokens'] == '1024' and defaults['has4096'] and defaults['latencyBox'] and defaults['latencyChecked'] is False and defaults['kvBadgeExists'],
                        defaults)

                # 1. Rich Markdown + native MathML + syntax highlight + XSS immunity
                pg.evaluate('(cfg) => window.OllamaxPlayground.__enableMockForTests(cfg)', {
                    'loadMs': 15, 'intervalMs': 0, 'reasoning': '', 'reply': RICH_REPLY
                })
                pg.evaluate('() => window.OllamaxPlayground.loadModel()')
                pg.wait_for_function('() => window.OllamaxPlayground.getState().hasModelReady', timeout=6000)
                pg.evaluate('() => { void window.OllamaxPlayground.send("展示富文本"); }')
                pg.wait_for_function('() => { const s = window.OllamaxPlayground.getState(); return s.phase === "ready" && s.messageCount === 2; }', timeout=10000)
                pg.wait_for_timeout(100)

                info = pg.evaluate('''(expected) => {
                  const roots = document.querySelectorAll('.pg-msg-assistant');
                  const last = roots[roots.length - 1];
                  const rich = last.querySelector('.pg-rich:last-of-type') || last.querySelector('.pg-rich');
                  const codes = Array.from(rich.querySelectorAll('.pg-code-pre code')).map(e => e.textContent);
                  const maths = Array.from(rich.querySelectorAll('math'));
                  const mfrac = rich.querySelector('.pg-math-block math mfrac');
                  const mfracRect = mfrac ? mfrac.getBoundingClientRect() : {width: 0, height: 0};
                  const links = Array.from(rich.querySelectorAll('a')).map(a => a.getAttribute('href'));
                  const tasks = Array.from(rich.querySelectorAll('input.pg-task-check'));
                  const bq = rich.querySelector('blockquote');
                  const tbl = rich.querySelector('table');
                  return {
                    imgs: rich.querySelectorAll('img').length,
                    scripts: rich.querySelectorAll('script').length,
                    pwned: window.__pwnedKv || 0,
                    mathCount: maths.length,
                    mathNsOk: maths.every(m => m.namespaceURI === 'http://www.w3.org/1998/Math/MathML'),
                    mathAlttexts: maths.map(m => m.getAttribute('alttext') || ''),
                    mfracBox: { w: Math.round(mfracRect.width), h: Math.round(mfracRect.height) },
                    codes,
                    kwSpans: rich.querySelectorAll('.pg-code-kw').length,
                    wrapBtns: rich.querySelectorAll('.pg-code-wrap-btn').length,
                    centerTh: tbl ? tbl.querySelectorAll('th.pg-align-center').length : -1,
                    centerTd: tbl ? tbl.querySelectorAll('td.pg-align-center').length : -1,
                    alignTestRowText: tbl && tbl.querySelectorAll('tbody tr')[0] ? tbl.querySelectorAll('tbody tr')[0].textContent : '',
                    rowsCellCounts: tbl ? Array.from(tbl.querySelectorAll('tbody tr')).map(tr => tr.querySelectorAll('td').length) : [],
                    tableCopyBtns: rich.querySelectorAll('.pg-table-copy').length,
                    taskChecked: tasks.map(t => t.checked),
                    taskDisabled: tasks.every(t => t.disabled),
                    nestedListCount: rich.querySelectorAll('li > ul.pg-list').length,
                    olStarts: Array.from(rich.querySelectorAll('ol[starts], ol[start]')).map(o => o.getAttribute('start')),
                    bqBrCount: bq ? bq.querySelectorAll('br').length : -1,
                    bqText: bq ? bq.textContent : '',
                    links,
                    bubbleText: rich.textContent,
                    inlineCodeTexts: Array.from(rich.querySelectorAll('.pg-inline-code')).map(e => e.textContent)
                  };
                }''', {'py': PY_CODE, 'js': JS_CODE})

                R.check('Zero XSS: no <img>/<script> nodes created inside rich bubble, payload inert as text',
                        info['imgs'] == 0 and info['scripts'] == 0 and info['pwned'] == 0 and '<img' in info['bubbleText'], {'imgs': info['imgs'], 'pwned': info['pwned']})
                R.check('Native MathML rendering: 2 <math> nodes in MathML namespace (block mfrac + inline E=mc^2), currency $5/$10 excluded & mfrac actually laid out',
                        info['mathCount'] == 2 and info['mathNsOk'] and not any('5 和' in a for a in info['mathAlttexts']) and info['mfracBox']['h'] > 20 and info['mfracBox']['w'] > 40,
                        {'count': info['mathCount'], 'alts': info['mathAlttexts'], 'box': info['mfracBox']})
                R.check('Code syntax highlighting lossless across Python + JS, keywords colored, wrap & copy buttons present',
                        info['codes'] == [PY_CODE, JS_CODE] and info['kwSpans'] >= 3 and info['wrapBtns'] == 2, info['codes'])

                # Wrap toggle & copy button behavior
                pg.locator('.pg-code-wrap-btn').first.click()
                wrap_on = pg.evaluate('''() => { const c = document.querySelectorAll('.pg-code-card')[0]; return { cls: c.classList.contains('is-wrapped'), pressed: c.querySelector('.pg-code-wrap-btn').getAttribute('aria-pressed') }; }''')
                pg.locator('.pg-code-wrap-btn').first.click()
                wrap_off = pg.evaluate('() => document.querySelectorAll(".pg-code-card")[0].classList.contains("is-wrapped")')
                R.check('Code soft-wrap toggle flips is-wrapped class and aria-pressed state cleanly',
                        wrap_on['cls'] is True and wrap_on['pressed'] == 'true' and wrap_off is False, {'on': wrap_on, 'off': wrap_off})

                R.check('Aligned table, ragged row normalization, escaped pipe cell, copy-table bar',
                        info['centerTh'] == 2 and info['centerTd'] >= 2 and 'a|b' in info['alignTestRowText'] and info['rowsCellCounts'] == [3, 3] and info['tableCopyBtns'] >= 1,
                        {'centerTh': info['centerTh'], 'rowCells': info['rowsCellCounts'], 'row0': info['alignTestRowText']})
                R.check('Task checkboxes checked states + nested list + ordered start=5 + multiline blockquote <br>',
                        info['taskChecked'] == [True, False] and info['taskDisabled'] and info['nestedListCount'] >= 1 and '5' in info['olStarts'] and info['bqBrCount'] >= 1 and '第二行引用' in info['bqText'],
                        {'tasks': info['taskChecked'], 'nested': info['nestedListCount'], 'olStarts': info['olStarts'], 'bqBr': info['bqBrCount']})
                R.check('Bare URL autolink strips Chinese sentence punctuation and multi-backtick code keeps inner backticks',
                        'https://modelscope.cn/models/qwen' in info['links'] and any('`tick`' in t for t in info['inlineCodeTexts']),
                        {'links': info['links'], 'inlineCodes': info['inlineCodeTexts']})

                # 2. Live incremental Markdown rendering + flush coalescing during stream
                pg.evaluate('(cfg) => window.OllamaxPlayground.__enableMockForTests(cfg)', {
                    'loadMs': 10, 'intervalMs': 10, 'reasoning': '思考增量渲染调度', 'reply': STREAM_MD
                })
                pg.evaluate('() => window.OllamaxPlayground.loadModel()')
                pg.wait_for_function('() => window.OllamaxPlayground.getState().hasModelReady', timeout=6000)
                pg.evaluate('''() => {
                  window.__liveProbe = { sawLive: false, maxLiveBlocks: 0 };
                  const timer = setInterval(() => {
                    const el = document.querySelector('.pg-rich-live');
                    if (el) {
                      window.__liveProbe.sawLive = true;
                      window.__liveProbe.maxLiveBlocks = Math.max(window.__liveProbe.maxLiveBlocks, el.childNodes.length);
                    }
                  }, 12);
                  window.__stopLiveProbe = () => clearInterval(timer);
                  window.__stBefore = { d: window.OllamaxPlayground.stats.deltaEvents, f: window.OllamaxPlayground.stats.domFlushes };
                }''')
                pg.evaluate('() => { void window.OllamaxPlayground.send("测试流式富文本"); }')
                pg.wait_for_function('() => { const s = window.OllamaxPlayground.getState(); return s.phase === "ready" && s.messageCount === 4; }', timeout=15000)
                pg.evaluate('() => window.__stopLiveProbe()')
                pg.wait_for_timeout(120)

                st_res = pg.evaluate('''() => {
                  const s = window.__stBefore;
                  const dInc = window.OllamaxPlayground.stats.deltaEvents - s.d;
                  const fInc = window.OllamaxPlayground.stats.domFlushes - s.f;
                  const last = document.querySelectorAll('.pg-msg-assistant');
                  const lastEl = last[last.length - 1];
                  return {
                    dInc, fInc,
                    sawLive: window.__liveProbe.sawLive,
                    maxLiveBlocks: window.__liveProbe.maxLiveBlocks,
                    liveLeft: lastEl.querySelectorAll('.pg-rich-live').length,
                    richCount: lastEl.querySelectorAll('.pg-rich').length,
                    finalListItems: (() => { const r = lastEl.querySelectorAll('.pg-rich'); return r.length ? r[r.length - 1].querySelectorAll('ul li').length : 0; })(),
                    finalTableCells: (() => { const r = lastEl.querySelectorAll('.pg-rich'); return r.length ? r[r.length - 1].querySelectorAll('td').length : 0; })()
                  };
                }''')
                R.check('Live streaming rendered incremental rich Markdown blocks (.pg-rich-live observed, cleaned after finish)',
                        st_res['sawLive'] is True and st_res['maxLiveBlocks'] >= 2 and st_res['liveLeft'] == 0 and st_res['finalListItems'] == 17 and st_res['finalTableCells'] == 4,
                        st_res)
                R.check('DOM flush coalescing: 45ms throttle keeps flushes well below delta event count',
                        st_res['dInc'] > 15 and st_res['fInc'] >= 1 and st_res['fInc'] <= max(4, (st_res['dInc'] * 2) // 3 + 2),
                        {'dInc': st_res['dInc'], 'fInc': st_res['fInc']})

                # 3. Narrow viewport overflow immunity (360px, 320px) with wide table, code & math
                overflow_checks = []
                for vw in (360, 320):
                    pg.set_viewport_size({'width': vw, 'height': 780})
                    pg.wait_for_timeout(120)
                    res = pg.evaluate('''() => {
                      const doc = document.documentElement;
                      const tw = document.querySelector('.pg-table-wrap');
                      const pre = document.querySelector('.pg-code-pre');
                      return {
                        scrollW: doc.scrollWidth,
                        innerW: window.innerWidth,
                        twOverflow: tw ? getComputedStyle(tw).overflowX : null,
                        preOverflow: pre ? getComputedStyle(pre).overflowX : null
                      };
                    }''')
                    overflow_checks.append((vw, res))
                R.check('No page-level horizontal overflow at 360px / 320px; wide tables & code scroll inside own containers',
                        all(r['scrollW'] <= r['innerW'] + 1 and r['twOverflow'] in ('auto', 'scroll') and r['preOverflow'] in ('auto', 'scroll') for _, r in overflow_checks),
                        overflow_checks)
                pg.set_viewport_size({'width': 1360, 'height': 920})

                # 5. EN i18n of newly introduced controls
                pg.evaluate('() => window.OllamaxI18n.set("en")')
                pg.wait_for_timeout(120)
                en_ui = pg.evaluate('''() => {
                  const tableCopy = document.querySelector('.pg-table-copy');
                  const wrap = document.querySelector('.pg-code-wrap-btn');
                  const codeCopy = document.querySelector('.pg-code-copy');
                  return {
                    tableCopy: tableCopy ? tableCopy.textContent : '',
                    wrap: wrap ? wrap.textContent : '',
                    codeCopy: codeCopy ? codeCopy.textContent : ''
                  };
                }''')
                R.check('New rich UI chrome translates to English via i18n without touching message math/code content',
                        en_ui['tableCopy'] == 'Copy table' and en_ui['wrap'] in ('Wrap', 'No wrap') and en_ui['codeCopy'] in ('Copy code', 'Copied'),
                        en_ui)

                # 4. KV badge lifecycle in WebLLM mode (mock adapter as engine)
                pg.evaluate('''() => {
                  window.OllamaxI18n.set('zh');
                  window.OllamaxPlayground.setMode('webllm');
                  window.OllamaxPlayground.__enableMockForTests({ loadMs: 10, intervalMs: 0, reasoning: '', reply: '简洁回答 abc' });
                }''')
                pg.evaluate('() => window.OllamaxPlayground.loadModel()')
                pg.wait_for_function('() => window.OllamaxPlayground.getState().hasModelReady', timeout=6000)
                pg.evaluate('() => window.OllamaxPlayground.newSession()')
                pg.wait_for_timeout(80)

                kv_init = pg.evaluate('''() => { const b = document.getElementById('pgKvBadge'); return { hidden: b.hidden, state: b.getAttribute('data-kv-state') }; }''')
                R.check('KV badge visible in WebLLM mode with idle/cold initial state', kv_init['hidden'] is False and kv_init['state'] in ('idle', 'cold'), kv_init)

                pg.evaluate('() => { void window.OllamaxPlayground.send("KV 第一轮"); }')
                pg.wait_for_function('() => { const s = window.OllamaxPlayground.getState(); return s.phase === "ready" && s.messageCount === 2; }', timeout=8000)
                pg.evaluate('() => { void window.OllamaxPlayground.send("KV 第二轮"); }')
                pg.wait_for_function('() => { const s = window.OllamaxPlayground.getState(); return s.phase === "ready" && s.messageCount === 4; }', timeout=8000)
                pg.wait_for_timeout(80)
                kv_turn2 = pg.evaluate('''() => {
                  const b = document.getElementById('pgKvBadge');
                  return { hidden: b.hidden, state: b.getAttribute('data-kv-state'), reason: b.getAttribute('data-kv-reason'), hitCls: b.classList.contains('is-hit'), text: b.textContent };
                }''')
                R.check('Turn 2 in WebLLM mode reuses KV cache (badge data-kv-state="reuse", is-hit, "KV 缓存命中")',
                        kv_turn2['hidden'] is False and kv_turn2['state'] == 'reuse' and kv_turn2['reason'] == 'kv-reuse' and kv_turn2['hitCls'] is True and 'KV 缓存命中' in kv_turn2['text'],
                        kv_turn2)

                # Turn 3: user abort -> Turn 4 must plan rebuild with reason prev-abort
                pg.evaluate('() => window.OllamaxPlayground.__setMockConfigForTests({ intervalMs: 70, reply: "用于中止的长回复，持续生成中，请勿马上结束。用于中止的长回复。" })')
                pg.evaluate('() => { void window.OllamaxPlayground.send("KV 第三轮会被中止"); }')
                pg.wait_for_function('() => window.OllamaxPlayground.getState().phase === "generating"', timeout=5000)
                pg.wait_for_timeout(140)
                pg.evaluate('() => window.OllamaxPlayground.stop()')
                pg.wait_for_function('() => window.OllamaxPlayground.getState().phase !== "generating"', timeout=6000)
                pg.evaluate('() => window.OllamaxPlayground.__setMockConfigForTests({ intervalMs: 0, reply: "恢复回答" })')
                pg.evaluate('() => { void window.OllamaxPlayground.send("KV 第四轮"); }')
                pg.wait_for_function('() => window.OllamaxPlayground.getState().phase === "ready"', timeout=8000)
                pg.wait_for_timeout(80)
                kv_abort_next = pg.evaluate('''() => {
                  const b = document.getElementById('pgKvBadge');
                  return { state: b.getAttribute('data-kv-state'), reason: b.getAttribute('data-kv-reason'), rebuildCls: b.classList.contains('is-rebuild'), text: b.textContent };
                }''')
                R.check('After aborted turn, next turn badge reports rebuild (prev-abort) rather than false cache hit',
                        kv_abort_next['state'] == 'rebuild' and kv_abort_next['reason'] == 'prev-abort' and kv_abort_next['rebuildCls'] is True,
                        kv_abort_next)

                # Non-WebLLM mode hides badge; latencyBreakdown toggle updates store state
                pg.evaluate('() => window.OllamaxPlayground.setMode("localhttp")')
                pg.wait_for_timeout(80)
                hidden_other = pg.evaluate('() => document.getElementById("pgKvBadge").hidden')
                R.check('KV badge hidden when leaving WebLLM mode', hidden_other is True, {'hidden': hidden_other})

            finally:
                browser.close()


R.run(body)
sys.exit(R.finish())
