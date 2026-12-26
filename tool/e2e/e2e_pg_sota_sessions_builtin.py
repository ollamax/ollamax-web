"""E2E lane SOTA-3:
- Multi-session create/switch/delete (two-stage), memory-only privacy default + opt-in persistence round-trip across reload
- Markdown & JSON export/import with non-destructive merge and corrupt-backup guard
- Text file attachment chips, removal, and end-to-end contextPrefix delivery to a real local HTTP SSE endpoint
- Chrome built-in Prompt API third engine via faithful window.LanguageModel injection at browser API boundary:
  cumulative chunk stream normalization, session rebuild on temperature change, JSON Schema responseConstraint,
  history invalidation + session.destroy() on clear, browser-managed weights honesty on Delete Model, zero external network.
"""
import http.server
import json
import sys
import threading

import os
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'lib'))
from playwright.sync_api import sync_playwright
from test_server import RunningServer
from e2e_base import LaneResult, CHROMIUM

R = LaneResult('e2e_pg_sota_sessions_builtin')


class AttachServer(http.server.ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, *a, **kw):
        self.received = []
        super().__init__(*a, **kw)


class AttachHandler(http.server.BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def log_message(self, *args):
        pass

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'POST, GET, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type, Accept')
        self.send_header('Content-Length', '0')
        self.end_headers()

    def do_GET(self):
        if self.path.startswith('/v1/models') or self.path.startswith('/api/tags'):
            body = json.dumps({'object': 'list', 'data': [{'id': 'test-local-model'}]}).encode('utf-8')
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Access-Control-Allow-Origin', '*')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        self.send_response(404)
        self.send_header('Content-Length', '0')
        self.end_headers()

    def do_POST(self):
        length = int(self.headers.get('Content-Length') or 0)
        req = json.loads(self.rfile.read(length) or b'{}')
        self.server.received.append(req)
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.send_header('Access-Control-Allow-Origin', '*')
        # Use chunked encoding to avoid Content-Length hang
        self.send_header('Transfer-Encoding', 'chunked')
        self.end_headers()
        payload = json.dumps({'choices': [{'index': 0, 'delta': {'content': '附件内容已收到'}}]}, ensure_ascii=False)
        for s in [f'data: {payload}\n\n', 'data: [DONE]\n\n']:
            raw = s.encode('utf-8')
            self.wfile.write(('%x\r\n' % len(raw)).encode('ascii') + raw + b'\r\n')
        self.wfile.write(b'0\r\n\r\n')
        self.wfile.flush()


FAKE_LM_JS = r'''() => {
  window.__fakeLM = { createCalls: [], streamCalls: [], destroyed: 0, availabilityCalls: 0, lastReply: '' };
  class FakeLanguageModel {
    static get defaultTemperature() { return 1; }
    static get defaultTopK() { return 3; }
    static async availability() { window.__fakeLM.availabilityCalls += 1; return 'available'; }
    static async create(opts = {}) {
      const rec = { temperature: opts.temperature, topK: opts.topK, initialPrompts: opts.initialPrompts ? JSON.parse(JSON.stringify(opts.initialPrompts)) : null, destroyed: false };
      window.__fakeLM.createCalls.push(rec);
      return {
        async *promptStreaming(input, callOpts = {}) {
          const out = '内置模型回答：' + String(input).slice(0, 16) + '。完毕。';
          window.__fakeLM.lastReply = out;
          window.__fakeLM.streamCalls.push({ input: String(input), responseConstraint: (callOpts && callOpts.responseConstraint) || null });
          // Emit Chrome-style CUMULATIVE chunks with awkward repeated 2-char step to stress normalizer
          for (let i = 2; i < out.length; i += 2) {
            if (callOpts && callOpts.signal && callOpts.signal.aborted) return;
            yield out.slice(0, i);
            await new Promise(r => setTimeout(r, 4));
          }
          yield out;
        },
        destroy() {
          if (!rec.destroyed) { rec.destroyed = true; window.__fakeLM.destroyed += 1; }
        }
      };
    }
  }
  window.LanguageModel = FakeLanguageModel;
}'''


def body():
    attach_srv = AttachServer(('127.0.0.1', 0), AttachHandler)
    attach_ep = f'http://127.0.0.1:{attach_srv.server_address[1]}/v1'
    threading.Thread(target=attach_srv.serve_forever, daemon=True).start()

    with RunningServer() as srv:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=CHROMIUM, headless=True, args=['--no-sandbox'])
            try:
                # ---- Part 1: Sessions, persistence, export/import ----
                ctx = browser.new_context(viewport={'width': 1360, 'height': 920}, locale='zh-CN')
                pg = R.attach(ctx.new_page())
                pg.goto(srv.base_url + '/playground.html?pgtest=1', wait_until='domcontentloaded')
                pg.wait_for_function('() => !!window.OllamaxPlayground', timeout=10000)
                pg.evaluate('() => window.OllamaxI18n.set("zh")')
                pg.evaluate('() => window.OllamaxPlayground.__enableMockForTests({ loadMs: 15, intervalMs: 0, reasoning: "", reply: "会话测试回复" })')
                pg.evaluate('() => window.OllamaxPlayground.loadModel()')
                pg.wait_for_function('() => window.OllamaxPlayground.getState().hasModelReady', timeout=6000)

                pg.evaluate('() => { void window.OllamaxPlayground.send("主题一：苹果派怎么做"); }')
                pg.wait_for_function('() => { const s = window.OllamaxPlayground.getState(); return s.phase === "ready" && s.messageCount === 2; }', timeout=8000)
                s1_id = R.state(pg)['activeSessionId']
                ls_default = pg.evaluate("() => [localStorage.getItem('ollamax-pg-sessions-v1'), localStorage.getItem('ollamax-pg-chat-v1')]")
                R.check('Default multi-session chat writes ZERO localStorage entries (pure memory)', ls_default == [None, None], ls_default)

                pg.locator('#pgNewChatBtn').click()
                pg.wait_for_timeout(60)
                st_new = R.state(pg)
                R.check('New session button creates fresh empty session (sessionCount=2, welcome visible)',
                        st_new['sessionCount'] == 2 and st_new['messageCount'] == 0 and st_new['activeSessionId'] != s1_id and pg.locator('#pgWelcome').is_visible(), st_new)

                pg.evaluate('() => { void window.OllamaxPlayground.send("主题二：量子计算入门"); }')
                pg.wait_for_function('() => { const s = window.OllamaxPlayground.getState(); return s.phase === "ready" && s.messageCount === 2; }', timeout=8000)
                pg.locator('#pgSessionSelect').select_option(s1_id)
                pg.wait_for_timeout(80)
                st_sw1 = R.state(pg)
                R.check('Switching session restores session 1 messages and user bubbles in DOM',
                        st_sw1['lastUserMessage'] == '主题一：苹果派怎么做' and st_sw1['messageCount'] == 2 and pg.locator('.pg-msg-user').count() == 1 and '苹果派' in pg.locator('.pg-msg-user').first.inner_text(), st_sw1)

                pg.evaluate('() => document.getElementById("pgPersistChat").click()')
                pg.wait_for_timeout(60)
                ls_persisted = pg.evaluate("() => [localStorage.getItem('ollamax-pg-sessions-v1'), localStorage.getItem('ollamax-pg-chat-v1'), localStorage.getItem('ollamax-pg-persist-pref')]")
                R.check('Opt-in persistence writes sessions bundle + legacy chat array + pref flag',
                        bool(ls_persisted[0]) and bool(ls_persisted[1]) and ls_persisted[2] == '1', [bool(ls_persisted[0]), bool(ls_persisted[1]), ls_persisted[2]])

                pg.reload(wait_until='domcontentloaded')
                pg.wait_for_function('() => !!window.OllamaxPlayground', timeout=10000)
                pg.evaluate('() => window.OllamaxPlayground.__enableMockForTests({ loadMs: 15, intervalMs: 0, reasoning: "", reply: "刷新后回复" })')
                st_after_reload = R.state(pg)
                R.check('Reload restores opted-in sessions (count=2) with current messages intact',
                        st_after_reload['sessionCount'] == 2 and st_after_reload['messageCount'] == 2 and st_after_reload['lastUserMessage'] == '主题一：苹果派怎么做', st_after_reload)
                pg.locator('#pgPersistChat').evaluate('(el) => { if (el.checked) el.click(); }')

                # Two-stage session deletion
                cnt_before_del = R.state(pg)['sessionCount']
                pg.locator('#pgDeleteSessionBtn').click()
                R.check('Delete session first click arms only (session preserved)', R.state(pg)['sessionCount'] == cnt_before_del and pg.locator('#pgDeleteSessionBtn').get_attribute('class').find('is-confirm') >= 0)
                pg.locator('#pgDeleteSessionBtn').click()
                pg.wait_for_function('(c) => window.OllamaxPlayground.getState().sessionCount === c - 1', arg=cnt_before_del, timeout=5000)
                R.check('Second click deletes active session and auto-cleans armed state', R.state(pg)['sessionCount'] == cnt_before_del - 1)

                # Export MD and backup JSON round-trip
                md_out = pg.evaluate('() => window.OllamaxPlayground.exportMarkdown()')
                R.check('exportMarkdown returns valid Markdown containing session content', isinstance(md_out, str) and md_out.startswith('#') and len(md_out) > 40, str(md_out)[:80])
                imp = pg.evaluate('''() => {
                  const api = window.OllamaxPlayground;
                  const before = api.getState().sessionCount;
                  const bundle = api.exportBundleJson();
                  const good = api.importBundleJson(bundle);
                  const afterGood = api.getState().sessionCount;
                  const bad = api.importBundleJson('{ "corrupt": ');
                  return { before, goodOk: good.ok, afterGood, badOk: bad.ok, afterBad: api.getState().sessionCount };
                }''')
                R.check('Session JSON backup import merges non-destructively and rejects corrupt backup without mutation',
                        imp['goodOk'] is True and imp['afterGood'] == imp['before'] * 2 and imp['badOk'] is False and imp['afterBad'] == imp['afterGood'], imp)

                # ---- Part 2: File attachment end-to-end to real local endpoint ----
                pg.set_input_files('#pgAttachInput', {'name': 'launch-plan.txt', 'mimeType': 'text/plain', 'buffer': b'The secret code is BLUE-FALCON-77.'})
                pg.wait_for_timeout(120)
                R.check('Attaching a .txt file shows chip with file name', pg.locator('#pgAttachChips').is_visible() and 'launch-plan.txt' in pg.locator('#pgAttachChips').inner_text())
                pg.locator('#pgAttachChips .pg-attach-rm').first.click()
                pg.wait_for_timeout(40)
                R.check('Attachment remove button removes chip', pg.locator('#pgAttachChips').is_hidden())
                pg.set_input_files('#pgAttachInput', {'name': 'launch-plan.txt', 'mimeType': 'text/plain', 'buffer': b'The secret code is BLUE-FALCON-77.'})
                pg.wait_for_timeout(100)

                pg.locator('#pgNewChatBtn').click()
                pg.wait_for_function('() => window.OllamaxPlayground.getState().messageCount === 0', timeout=5000)
                pg.evaluate('() => window.OllamaxPlayground.__disableMockForTests()')
                pg.locator('#pgModeLocal').click()
                pg.locator('#pgEndpointInput').fill(attach_ep)
                pg.locator('#pgLocalModelInput').fill('test-local-model')
                pg.locator('#pgConnectLocalBtn').click()
                pg.wait_for_function('() => window.OllamaxPlayground.getState().hasModelReady && window.OllamaxPlayground.getState().mode === "localhttp"', timeout=6000)
                pg.locator('#pgInput').fill('What is the secret code?')
                pg.locator('#pgSendBtn').click()
                pg.wait_for_function('() => { const s = window.OllamaxPlayground.getState(); return s.phase === "ready" && s.messageCount === 2; }', timeout=8000)
                pg.wait_for_timeout(50)
                body_recv = attach_srv.received[-1] if attach_srv.received else {}
                msgs_recv = [m for m in (body_recv.get('messages') or []) if m.get('role') != 'system']
                last_user_recv = msgs_recv[-1]['content'] if msgs_recv else ''
                R.check('Attachment file content reaches model context (local HTTP POST) while chat stays clean',
                        'BLUE-FALCON-77' in last_user_recv and 'What is the secret code?' in last_user_recv and R.state(pg)['lastUserMessage'] == 'What is the secret code?' and pg.locator('#pgAttachChips').is_hidden(), last_user_recv[:200])
                ctx.close()

                # ---- Part 3: Chrome Built-in Prompt API third engine (injected standard boundary LanguageModel) ----
                ctx2 = browser.new_context(viewport={'width': 1360, 'height': 920}, locale='zh-CN')
                external_requests = []
                pg2 = R.attach(ctx2.new_page())
                pg2.on('request', lambda req: external_requests.append(req.url) if (req.url.startswith('http://') or req.url.startswith('https://')) and '127.0.0.1' not in req.url else None)
                pg2.goto(srv.base_url + '/playground.html', wait_until='domcontentloaded')
                pg2.wait_for_function('() => !!window.OllamaxPlayground', timeout=10000)
                pg2.evaluate('() => window.OllamaxI18n.set("zh")')
                pg2.evaluate(FAKE_LM_JS)

                pg2.locator('#pgModeBuiltin').click()
                R.check('Builtin mode button switches mode and reveals builtin panel & shared load controls',
                        R.state(pg2)['mode'] == 'builtin' and pg2.locator('#pgBuiltinPanel').is_visible() and pg2.locator('#pgSharedLoadCard').is_visible() and not pg2.locator('#pgWebgpuPanel').is_visible() and not pg2.locator('#pgLocalPanel').is_visible())

                pg2.locator('#pgLoadBtn').click()
                pg2.wait_for_function('() => { const s = window.OllamaxPlayground.getState(); return s.mode === "builtin" && s.phase === "ready" && s.hasModelReady; }', timeout=8000)
                R.check('Loading built-in model reaches ready without downloading weights (modelId gemini-nano)', R.state(pg2)['modelId'] == 'chrome-builtin-gemini-nano')

                # Change sampling temperature preset -> should rebuild native session with new temperature
                pg2.evaluate('() => window.OllamaxPlayground.setSamplingField("temperature", 0.3)')
                pg2.locator('#pgInput').fill('你好，内置模型，请自我介绍')
                pg2.locator('#pgSendBtn').click()
                pg2.wait_for_function('() => { const s = window.OllamaxPlayground.getState(); return s.phase === "ready" && s.messageCount === 2; }', timeout=8000)
                pg2.wait_for_timeout(60)

                b1 = pg2.evaluate('''() => ({
                  lastA: window.OllamaxPlayground.getState().lastAssistantMessage,
                  fakeLast: window.__fakeLM.lastReply,
                  createCount: window.__fakeLM.createCalls.length,
                  lastCreateTemp: window.__fakeLM.createCalls[window.__fakeLM.createCalls.length - 1].temperature,
                  hasSystemInitial: (window.__fakeLM.createCalls[window.__fakeLM.createCalls.length - 1].initialPrompts || []).some(p => p.role === 'system')
                })''')
                R.check('Cumulative Chrome Prompt API stream decoded losslessly into exact assistant text',
                        b1['lastA'] == b1['fakeLast'] and b1['lastA'].startswith('内置模型回答：') and b1['lastA'].endswith('完毕。'), b1)
                R.check('Temperature change triggers native session rebuild passing new temperature + system initialPrompts',
                        b1['lastCreateTemp'] == 0.3 and b1['hasSystemInitial'] is True and b1['createCount'] >= 2, b1)

                # JSON schema responseConstraint on builtin engine
                pg2.evaluate('() => window.OllamaxPlayground.setJsonMode("sentiment")')
                pg2.locator('#pgInput').fill('这部电影太棒了')
                pg2.locator('#pgSendBtn').click()
                pg2.wait_for_function('() => { const s = window.OllamaxPlayground.getState(); return s.phase === "ready" && s.messageCount === 4; }', timeout=8000)
                sc = pg2.evaluate('() => window.__fakeLM.streamCalls[window.__fakeLM.streamCalls.length - 1].responseConstraint')
                R.check('JSON sentiment preset passes native responseConstraint JSON Schema to promptStreaming',
                        isinstance(sc, dict) and sc.get('type') == 'object', sc)

                # History fed in initialPrompts on multi-turn native sessions; clearChat destroys session
                destroyed_before = pg2.evaluate('() => window.__fakeLM.destroyed')
                pg2.locator('#pgClearChatBtn').click()
                pg2.locator('#pgClearChatBtn').click()
                pg2.wait_for_function('() => window.OllamaxPlayground.getState().messageCount === 0', timeout=5000)
                pg2.wait_for_timeout(60)
                destroyed_after = pg2.evaluate('() => window.__fakeLM.destroyed')
                R.check('Clearing chat invalidates built-in session (destroy() called on native session)', destroyed_after > destroyed_before, {'before': destroyed_before, 'after': destroyed_after})

                # Browser-managed model weights honesty: Delete Model releases session and explains Chrome manages files
                pg2.evaluate('() => { window.OllamaxPlayground.deleteModel(); return window.OllamaxPlayground.deleteModel(); }')
                pg2.wait_for_timeout(120)
                b_del = pg2.evaluate('''() => ({
                  ready: window.OllamaxPlayground.getState().hasModelReady,
                  banner: document.getElementById('pgInfoBanner').textContent,
                  bannerHidden: document.getElementById('pgInfoBanner').hidden
                })''')
                R.check('Delete on built-in engine unloads session and honestly explains Chrome owns system weights (no fake cache deletion)',
                        b_del['ready'] is False and not b_del['bannerHidden'] and ('Chrome' in b_del['banner']) and ('设置' in b_del['banner']), b_del)

                # EN mode on builtin panel has zero CJK
                pg2.evaluate('() => { window.OllamaxPlayground.setMode("builtin"); window.OllamaxI18n.set("en"); }')
                pg2.wait_for_timeout(120)
                import re
                panel_text = pg2.locator('#pgBuiltinPanel').inner_text()
                R.check('Built-in panel English mode has zero Chinese characters', not re.search(r'[\u4e00-\u9fff]', panel_text), panel_text[:150])
                R.check('Entire built-in engine flow made ZERO external network requests', len(external_requests) == 0, external_requests[:5])
                ctx2.close()
            finally:
                browser.close()
    attach_srv.shutdown()


R.run(body)
sys.exit(R.finish())
