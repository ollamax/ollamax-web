"""E2E lane SOTA-1: Model families, context window -> real VRAM math, real sampling sliders/presets,
live local HTTP server POST-body verification (no fake parameters), /models live fetch & honest failure,
structured JSON response_format, and non-destructive context budget trimming.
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

R = LaneResult('e2e_pg_sota_models_sampling')


class SamplingServer(http.server.ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, *args, **kwargs):
        self.received = []
        self.models_mode = 'ok'
        self.reply_text = '收到本地测试回复。'
        self.lock = threading.Lock()
        super().__init__(*args, **kwargs)


class Handler(http.server.BaseHTTPRequestHandler):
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
            if self.server.models_mode == 'fail':
                body = b'{"error":"internal server error"}'
                self.send_response(500)
                self.send_header('Content-Type', 'application/json')
                self.send_header('Access-Control-Allow-Origin', '*')
                self.send_header('Content-Length', str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            body = json.dumps({'object': 'list', 'data': [{'id': 'qwen3:0.6b'}, {'id': 'qwen3:1.7b'}, {'id': 'qwen3:4b'}]}).encode('utf-8')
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
        with self.server.lock:
            self.server.received.append(req)
            reply = self.server.reply_text
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream; charset=utf-8')
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Transfer-Encoding', 'chunked')
        self.end_headers()

        def write_chunk(s):
            raw = s.encode('utf-8')
            self.wfile.write(('%x\r\n' % len(raw)).encode('ascii') + raw + b'\r\n')
            self.wfile.flush()

        for piece in (reply[:4], reply[4:11], reply[11:]):
            payload = json.dumps({'id': 'c1', 'object': 'chat.completion.chunk', 'created': 1, 'model': req.get('model', 'test'),
                                  'choices': [{'index': 0, 'delta': {'content': piece}, 'finish_reason': None}]}, ensure_ascii=False)
            write_chunk(f'data: {payload}\n\n')
        write_chunk('data: [DONE]\n\n')
        try:
            self.wfile.write(b'0\r\n\r\n')
            self.wfile.flush()
        except Exception:
            pass


def parse_gb(text):
    t = (text or '').strip().replace('GB', '').replace('MB', '').strip()
    v = float(t)
    return v / 1024 if 'MB' in (text or '') else v


def body():
    httpd = SamplingServer(('127.0.0.1', 0), Handler)
    ep_url = f'http://127.0.0.1:{httpd.server_address[1]}/v1'
    t = threading.Thread(target=httpd.serve_forever, daemon=True)
    t.start()

    with RunningServer() as srv:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=CHROMIUM, headless=True, args=['--no-sandbox'])
            try:
                ctx = browser.new_context(viewport={'width': 1440, 'height': 960}, locale='zh-CN')
                pg = R.attach(ctx.new_page())
                pg.goto(srv.base_url + '/playground.html', wait_until='domcontentloaded')
                pg.wait_for_function('() => !!window.OllamaxPlayground', timeout=10000)

                # 1. Model family switching updates modelId, weights size and VRAM bar
                w0 = parse_gb(pg.inner_text('#pgSpecWeights'))
                pg.locator('[data-pg-family="qwen3-1.7b"]').click()
                st = R.state(pg)
                w1 = parse_gb(pg.inner_text('#pgSpecWeights'))
                R.check('Clicking 1.7B family card updates familyKey, modelId and weight size', st['modelFamilyKey'] == 'qwen3-1.7b' and '1.7B' in st['modelId'] and w1 > w0 * 2, {'w0': w0, 'w1': w1, 'modelId': st['modelId']})
                R.check('Family card aria-pressed exclusive', pg.evaluate('() => Array.from(document.querySelectorAll("[data-pg-family]")).filter(b => b.getAttribute("aria-pressed") === "true").map(b => b.getAttribute("data-pg-family"))') == ['qwen3-1.7b'])

                pg.locator('[data-pg-family="qwen3-4b"]').click()
                w2 = parse_gb(pg.inner_text('#pgSpecWeights'))
                st = R.state(pg)
                R.check('Clicking 4B family card increases weights & modelId', st['modelFamilyKey'] == 'qwen3-4b' and '4B' in st['modelId'] and w2 > w1 * 2, {'w1': w1, 'w2': w2, 'modelId': st['modelId']})

                # Context window affects real KV VRAM estimate
                pg.locator('#pgContextWindow').select_option('1024')
                v_ctx1 = parse_gb(pg.inner_text('#pgSpecVram'))
                pg.locator('#pgContextWindow').select_option('4096')
                v_ctx4 = parse_gb(pg.inner_text('#pgSpecVram'))
                st_ctx = R.state(pg)
                R.check('Context window selector updates state and increases KV VRAM monotonically', st_ctx['contextWindow'] == 4096 and v_ctx4 > v_ctx1, {'ctx1024': v_ctx1, 'ctx4096': v_ctx4})

                pg.evaluate('() => window.OllamaxPlayground.setContextWindow(999999)')
                R.check('Out-of-whitelist context window normalizes to 4096', R.state(pg)['contextWindow'] == 4096)
                pg.evaluate('() => window.OllamaxPlayground.setContextWindow(1024)')
                R.check('Valid 1024 context window applies', R.state(pg)['contextWindow'] == 1024)
                pg.evaluate('() => window.OllamaxPlayground.setContextWindow(4096)')

                pg.locator('[data-pg-family="qwen3-0.6b"]').click()
                R.check('Switching back to default 0.6B restores default model family', R.state(pg)['modelFamilyKey'] == 'qwen3-0.6b')

                # 2. Presets, sliders & thinking toggle sync state and DOM
                pg.locator('[data-pg-preset="creative"]').click()
                s_cre = R.state(pg)['sampling']
                R.check('Creative preset updates presetKey, temperature and slider value',
                        s_cre['presetKey'] == 'creative' and s_cre['temperature'] == 1 and abs(float(pg.locator('#pgTemp').input_value()) - 1) < 1e-6, s_cre)

                # Creative preset itself is non-thinking (enableThinking=false) -> verify checkbox is unchecked first
                R.check('Creative preset is non-thinking and checkbox DOM reflects it', s_cre['enableThinking'] is False and pg.locator('#pgEnableThinking').is_checked() is False)
                pg.locator('#pgEnableThinking').check()
                s_th_on = R.state(pg)['sampling']
                R.check('Enabling thinking via checkbox applies official thinking preset & state', s_th_on['enableThinking'] is True and s_th_on['presetKey'] == 'qwen3-think' and s_th_on['temperature'] == 0.6, s_th_on)
                pg.locator('#pgEnableThinking').uncheck()
                s_th = R.state(pg)['sampling']
                R.check('Disabling thinking applies official non-thinking preset & state', s_th['enableThinking'] is False and s_th['presetKey'] == 'qwen3-nonthink' and s_th['temperature'] == 0.7, s_th)
                R.check('Thinking checkbox DOM reflects state', pg.locator('#pgEnableThinking').is_checked() is False)

                # Move real temperature, topP, presence sliders via DOM input events
                pg.evaluate('''() => {
                  const set = (id, v) => { const el = document.getElementById(id); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
                  set('pgTemp', '1.35');
                  set('pgTopP', '0.72');
                  set('pgPresPen', '0.6');
                  set('pgRepPen', '1.15');
                }''')
                pg.locator('#pgSeedInput').fill('42')
                pg.locator('#pgSeedInput').dispatch_event('input')
                s_sl = R.state(pg)['sampling']
                R.check('Manual slider & seed input sets presetKey=custom and exact values',
                        s_sl['presetKey'] == 'custom' and abs(s_sl['temperature'] - 1.35) < 1e-6 and abs(s_sl['topP'] - 0.72) < 1e-6 and abs(s_sl['presencePenalty'] - 0.6) < 1e-6 and s_sl['seed'] == 42, s_sl)
                R.check('Slider numeric output label updates live', pg.inner_text('#pgTempVal') == '1.35')

                # 3. Live local HTTP server end-to-end POST body check
                pg.locator('#pgModeLocal').click()
                R.check('Mode switch to localhttp shows panel & hides WebGPU panels',
                        R.state(pg)['mode'] == 'localhttp' and pg.locator('#pgLocalPanel').is_visible() and not pg.locator('#pgWebgpuPanel').is_visible() and not pg.locator('#pgSharedLoadCard').is_visible())
                pg.locator('#pgEndpointInput').fill(ep_url)
                pg.locator('#pgEndpointInput').dispatch_event('input')
                R.check('Loopback endpoint hides remote warning', pg.locator('#pgRemoteWarn').is_hidden())

                # Live /models fetch
                pg.locator('#pgFetchLocalModelsBtn').click()
                pg.wait_for_selector('#pgLocalModelChips:not([hidden]) .pg-local-chip', timeout=5000)
                chips = pg.locator('#pgLocalModelChips .pg-local-chip')
                R.check('/models fetch renders real model chips (3 models from server)', chips.count() == 3, f'count={chips.count()}')
                chips.nth(1).click()
                R.check('Clicking a fetched model chip fills local model input with server-returned id', pg.locator('#pgLocalModelInput').input_value() == 'qwen3:1.7b')

                # Failure path: never fake model list on server error
                httpd.models_mode = 'fail'
                pg.locator('#pgFetchLocalModelsBtn').click()
                pg.wait_for_function("() => { const b = document.getElementById('pgInfoBanner'); return !b.hidden && b.textContent.indexOf('失败') >= 0; }", timeout=6000)
                R.check('Failed /models fetch hides chips and shows honest failure banner (no fake list)',
                        pg.locator('#pgLocalModelChips').is_hidden() and '失败' in pg.inner_text('#pgInfoBanner'))
                httpd.models_mode = 'ok'

                # System prompt, maxTokens, JSON mode
                pg.evaluate('() => { document.getElementById("pgSystemDetails").open = true; }')
                pg.locator('#pgSystemPrompt').fill('You are a concise pirate. Reply in one sentence.')
                pg.locator('#pgSystemPrompt').dispatch_event('input')
                pg.locator('#pgMaxTokens').select_option('512')
                pg.locator('#pgJsonMode').select_option('contact')

                pg.locator('#pgConnectLocalBtn').click()
                pg.wait_for_function("() => window.OllamaxPlayground.getState().phase === 'ready' && window.OllamaxPlayground.getState().hasModelReady", timeout=8000)
                R.check('Connect local endpoint reaches ready state', R.state(pg)['hasModelReady'] is True)

                httpd.reply_text = '{"name":"Ada","role":"Engineer","skills":["python"]}'
                pg.locator('#pgInput').fill('Give me a JSON contact card for Ada')
                pg.locator('#pgSendBtn').click()
                pg.wait_for_function("() => window.OllamaxPlayground.getState().phase === 'ready' && window.OllamaxPlayground.getState().messageCount === 2", timeout=10000)
                pg.wait_for_timeout(80)

                with httpd.lock:
                    last_post = httpd.received[-1] if httpd.received else {}
                msgs = last_post.get('messages') or []
                non_system = [m for m in msgs if m.get('role') != 'system']
                R.check('POST model matches chip-selected local model', last_post.get('model') == 'qwen3:1.7b', last_post.get('model'))
                R.check('POST temperature/top_p/presence/repetition/seed match real UI slider & input values',
                        abs(last_post.get('temperature', 0) - 1.35) < 1e-6 and abs(last_post.get('top_p', 0) - 0.72) < 1e-6
                        and abs(last_post.get('presence_penalty', 0) - 0.6) < 1e-6 and abs(last_post.get('repetition_penalty', 0) - 1.15) < 1e-6
                        and last_post.get('seed') == 42, last_post)
                R.check('POST max_tokens matches selector (512)', last_post.get('max_tokens') == 512, last_post.get('max_tokens'))
                R.check('POST disables thinking flag for local server when thinking off', last_post.get('think') is False, last_post.get('think'))
                R.check('POST includes response_format json_object when JSON mode on', last_post.get('response_format', {}).get('type') == 'json_object', last_post.get('response_format'))
                R.check('POST includes system prompt from textarea at role=system', msgs and msgs[0].get('role') == 'system' and 'pirate' in msgs[0].get('content', ''), msgs[:1])
                R.check('POST last user message content matches typed prompt', bool(non_system) and non_system[-1].get('content') == 'Give me a JSON contact card for Ada', non_system[-1:] if non_system else None)

                # JSON syntax-highlighted bubble is lossless
                json_check = pg.evaluate('''() => {
                  const codes = document.querySelectorAll('#pgMessageList .pg-json-code');
                  if (!codes.length) return { found: false };
                  const last = codes[codes.length - 1];
                  const txt = last.textContent;
                  let parsed = null, err = null;
                  try { parsed = JSON.parse(txt); } catch (e) { err = String(e); }
                  return { found: true, parsed, err, keys: last.querySelectorAll('.pg-jtok-key').length, strs: last.querySelectorAll('.pg-jtok-str').length };
                }''')
                R.check('Assistant JSON response rendered as lossless syntax-highlighted JSON DOM',
                        json_check.get('found') and json_check.get('parsed', {}).get('name') == 'Ada' and json_check.get('keys', 0) >= 2 and json_check.get('strs', 0) >= 2, json_check)

                # 4. Non-destructive context trimming under tiny context window (Mock)
                pg2 = R.attach(ctx.new_page())
                pg2.goto(srv.base_url + '/playground.html?pgtest=1', wait_until='domcontentloaded')
                pg2.wait_for_function('() => !!window.OllamaxPlayground', timeout=10000)
                pg2.evaluate("() => window.OllamaxPlayground.__enableMockForTests({ loadMs: 15, intervalMs: 0, reasoning: '', reply: '简短回复' })")
                pg2.evaluate('() => { window.OllamaxPlayground.setContextWindow(1024); document.getElementById("pgMaxTokens").value = "512"; document.getElementById("pgMaxTokens").dispatchEvent(new Event("change")); }')
                pg2.evaluate('() => window.OllamaxPlayground.loadModel()')
                pg2.wait_for_function('() => window.OllamaxPlayground.getState().hasModelReady', timeout=6000)

                long_txt = '本地上下文压力测试段落，包含足够多的汉字与信息密度来触发真实的窗口预算裁剪逻辑。' * 16
                for i in range(6):
                    pg2.evaluate('(t) => window.OllamaxPlayground.send(t)', long_txt + f' 第{i}轮')
                    pg2.wait_for_function('(expected) => { const s = window.OllamaxPlayground.getState(); return s.phase === "ready" && s.messageCount === expected; }', arg=(i + 1) * 2, timeout=8000)

                trim_ui = pg2.evaluate('''() => {
                  const notice = document.getElementById('pgContextNotice');
                  const fill = document.getElementById('pgContextFill');
                  return { noticeVisible: !notice.hidden && notice.textContent.trim().length > 0, noticeText: notice.textContent, fillW: parseFloat(fill.style.width || '0'), count: window.OllamaxPlayground.getState().messageCount };
                }''')
                R.check('Context overflow triggers honest trim notice while full local chat history is kept (non-destructive)',
                        trim_ui['noticeVisible'] and trim_ui['count'] == 12 and 0 < trim_ui['fillW'] <= 100, trim_ui)
                R.check('Token source badge honestly says estimate when tokenizer is unavailable',
                        'Est.' in pg2.inner_text('#pgTokenSourceBadge') or '估算' in pg2.inner_text('#pgTokenSourceBadge'))
            finally:
                browser.close()
    httpd.shutdown()


R.run(body)
sys.exit(R.finish())
