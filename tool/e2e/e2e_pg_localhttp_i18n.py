"""E2E lane: Local HTTP endpoint mode (real progressive HTTP SSE chunks, LAN warning, URL safety, HTTP 429/404 UI mapping), theme/lang, settings route."""
import http.server
import json
import sys
import threading
import time
import os
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'lib'))
from playwright.sync_api import sync_playwright
from test_server import RunningServer
from e2e_base import LaneResult, CHROMIUM

R = LaneResult('e2e_pg_localhttp_i18n')


class StreamHandler(http.server.BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    mode = 'ok'

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'POST, GET, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type, Accept, Authorization')
        self.send_header('Access-Control-Max-Age', '600')
        self.send_header('Content-Length', '0')
        self.end_headers()

    def do_POST(self):
        length = int(self.headers.get('Content-Length') or 0)
        req = json.loads(self.rfile.read(length) or b'{}')
        self.server.last_body = req
        if StreamHandler.mode == 'http_429':
            body = b'{"error":"rate limited"}'
            self.send_response(429)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(body)))
            self.send_header('Access-Control-Allow-Origin', '*')
            self.end_headers()
            self.wfile.write(body)
            return
        if StreamHandler.mode == 'http_404':
            body = b'{"error":{"message":"model not found"}}'
            self.send_response(404)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(body)))
            self.send_header('Access-Control-Allow-Origin', '*')
            self.end_headers()
            self.wfile.write(body)
            return
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream; charset=utf-8')
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Transfer-Encoding', 'chunked')
        self.end_headers()

        def chunk_write(s):
            raw = s.encode('utf-8')
            self.wfile.write(('%x\r\n' % len(raw)).encode('ascii') + raw + b'\r\n')
            self.wfile.flush()

        events = [
            {'choices': [{'delta': {'reasoning_content': '第一步：理解用户输入。'}}]},
            {'choices': [{'delta': {'reasoning_content': '第二步：检索本地上下文。'}}]},
            {'choices': [{'delta': {'content': '这是来自'}}]},
            {'choices': [{'delta': {'content': '本地端点的'}}]},
            {'choices': [{'delta': {'content': '真实流式回复 🎉'}}]},
        ]
        for i, ev in enumerate(events):
            if i in (2, 4):
                # Split a UTF-8 multi-byte emoji / CJK sequence across two TCP chunks!
                data = ('data: ' + json.dumps(ev, ensure_ascii=False) + '\n\n').encode('utf-8')
                cut = len(data) - 3 if i == 4 else len(data) // 2
                for part in (data[:cut], data[cut:]):
                    raw_hex = ('%x\r\n' % len(part)).encode('ascii') + part + b'\r\n'
                    self.wfile.write(raw_hex)
                    self.wfile.flush()
                    time.sleep(0.02)
            else:
                chunk_write('data: ' + json.dumps(ev, ensure_ascii=False) + '\n\n')
                time.sleep(0.02)
        chunk_write('data: [DONE]\n\n')
        self.wfile.write(b'0\r\n\r\n')
        self.wfile.flush()
        self.close_connection = True

    def log_message(self, *a):
        pass


stream_srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), StreamHandler)
stream_srv.daemon_threads = True
sp_url = f'http://127.0.0.1:{stream_srv.server_address[1]}'
threading.Thread(target=stream_srv.serve_forever, daemon=True).start()

with RunningServer() as srv, sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=CHROMIUM, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1280, 'height': 900}, locale='zh-CN')
    pg = R.attach(ctx.new_page())
    pg.set_default_timeout(6000)
    pg.set_default_navigation_timeout(30000)
    pg.goto(srv.base_url + '/playground.html', wait_until='domcontentloaded')
    pg.wait_for_function('() => !!window.OllamaxPlayground', timeout=8000)

    # Switch to localhttp via real UI tab click
    pg.locator('#pgModeLocal').click()
    pg.wait_for_timeout(100)
    R.check('clicking Local Endpoint tab switches mode=localhttp', R.state(pg)['mode'] == 'localhttp')
    R.check('local endpoint panel visible, WebGPU panel hidden', pg.locator('#pgLocalPanel').is_visible() and not pg.locator('#pgWebgpuPanel').is_visible())
    R.check('Mock is NOT active in real localhttp mode', R.state(pg)['isMock'] is False and not pg.locator('#pgMockBadge').is_visible())

    # Unsafe URL protocol rejected
    pg.locator('#pgEndpointInput').fill('javascript:alert(1)')
    pg.locator('#pgConnectLocalBtn').click()
    pg.wait_for_timeout(250)
    R.check('javascript: protocol endpoint rejected (never connects)', R.state(pg)['hasModelReady'] is False and R.state(pg)['mode'] == 'localhttp')

    # LAN non-localhost IP shows remote warning, localhost hides it
    pg.locator('#pgEndpointInput').fill('http://192.168.1.88:11434')
    pg.locator('#pgEndpointInput').dispatch_event('input')
    pg.wait_for_timeout(120)
    R.check('non-local LAN IP shows remote-access caution (#pgRemoteWarn)', pg.locator('#pgRemoteWarn').is_visible())
    pg.locator('#pgEndpointInput').fill('http://127.0.0.1:11434/v1/chat/completions')
    pg.locator('#pgEndpointInput').dispatch_event('input')
    pg.wait_for_timeout(120)
    R.check('localhost full endpoint URL hides remote caution', not pg.locator('#pgRemoteWarn').is_visible())

    # Connect to our real streaming endpoint and chat via real fetch + progressive HTTP chunks
    pg.locator('#pgEndpointInput').fill(sp_url)
    pg.locator('#pgEndpointInput').dispatch_event('input')
    pg.locator('#pgLocalModelInput').fill('qwen3:0.6b')
    pg.locator('#pgConnectLocalBtn').click()
    pg.wait_for_function('() => window.OllamaxPlayground.getState().hasModelReady === true', timeout=5000)
    R.check('local endpoint connect sets model ready (localhttp)', R.state(pg)['hasModelReady'] is True and R.state(pg)['mode'] == 'localhttp')

    pg.locator('#pgInput').fill('你好，本地端点！')
    pg.locator('#pgSendBtn').click()
    pg.wait_for_function('() => window.OllamaxPlayground.getState().phase === "ready" && window.OllamaxPlayground.getState().messageCount === 2', timeout=8000)
    st_lh = R.state(pg)
    R.check('real HTTP SSE reassembled across byte-split TCP chunks without corruption',
            st_lh['lastAssistantMessage'] == '这是来自本地端点的真实流式回复 🎉', f"got={st_lh['lastAssistantMessage']!r}")
    sent_req = getattr(stream_srv, 'last_body', None)
    R.check('POST body uses OpenAI chat schema with model/messages/stream:true',
            bool(sent_req) and sent_req.get('model') == 'qwen3:0.6b' and sent_req.get('stream') is True and len(sent_req.get('messages', [])) >= 1, f'req={sent_req}')

    # HTTP 429 -> UI surfaces rate-limit friendly error (new classification)
    StreamHandler.mode = 'http_429'
    pg.locator('#pgInput').fill('触发限流测试')
    pg.locator('#pgSendBtn').click()
    pg.wait_for_function('() => window.OllamaxPlayground.getState().errorKind !== null', timeout=6000)
    err_dom = pg.evaluate("() => { const e = document.getElementById('pgErrorLive'); const b = document.getElementById('pgInfoBanner'); return ((e && e.textContent) || '') + ' ' + ((b && b.textContent) || '') + ' ' + (document.getElementById('playground').innerText || ''); }")
    R.check('HTTP 429 classified as rate-limit in UI state', R.state(pg)['errorKind'] == 'rate-limit', f"errKind={R.state(pg)['errorKind']}")
    R.check('HTTP 429 shows Chinese rate-limit guidance in DOM (限流)', '限流' in err_dom, f'dom={err_dom[:200]}')

    # Switch back to WebGPU tab via UI
    pg.locator('#pgModeWebgpu').click()
    pg.wait_for_timeout(100)
    R.check('switching back to WebGPU tab restores mode', R.state(pg)['mode'] == 'webllm')

    # i18n switch to English -> no CJK residue inside Playground chrome (excluding chat bubbles & data-nolang)
    pg.evaluate('() => window.OllamaxI18n.set("en")')
    pg.wait_for_timeout(250)
    cjk_residue = pg.evaluate("""() => {
      const root = document.getElementById('playground');
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode(n) {
          let el = n.parentElement;
          while (el && el !== root) {
            if (el.matches('script,style,code,pre,.pg-msg,.pg-think-body,[data-nolang]') || el.hidden) return NodeFilter.FILTER_REJECT;
            el = el.parentElement;
          }
          if (!n.parentElement || n.parentElement.hidden || n.parentElement.closest('[hidden]')) return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        }
      });
      const bad = [];
      let node;
      while ((node = walker.nextNode())) {
        const t = node.nodeValue.trim();
        if (t && /[\\u3400-\\u9fff]/.test(t)) bad.push(t.slice(0, 60));
      }
      return bad;
    }""")
    R.check('English mode has zero untranslated CJK strings in Playground chrome', cjk_residue == [], f'residue={cjk_residue[:10]}')
    R.check('html lang updated to en', pg.evaluate('() => document.documentElement.lang.toLowerCase().startsWith("en")'))

    # Theme switch to dark via OllamaxTheme and verify localStorage + CSS var applied
    bg_light = pg.evaluate('() => getComputedStyle(document.body).backgroundColor')
    pg.evaluate('() => window.OllamaxTheme.set("dark")')
    pg.wait_for_timeout(200)
    bg_dark = pg.evaluate('() => getComputedStyle(document.body).backgroundColor')
    R.check('theme switch to dark changes rendered background & persists preference', bg_dark != bg_light and pg.evaluate("() => localStorage.getItem('ollamax-theme')") == 'dark', f'{bg_light} -> {bg_dark}')

    # Settings via real header link #settingsBtn -> standalone settings.html -> back to originating playground.html
    pg.locator('#settingsBtn').click()
    pg.wait_for_url('**/settings.html*', timeout=8000)
    pg.wait_for_timeout(250)
    R.check('clicking header settings button opens standalone settings.html (#settings visible)', 'settings.html' in pg.url and pg.locator('#settings').is_visible())
    R.check('dark theme & English language persist across page navigation into settings.html', pg.get_attribute('html', 'data-theme') == 'dark' and pg.get_attribute('html', 'lang').lower().startswith('en'))
    R.check('settings page has theme & language controls', pg.evaluate("() => document.getElementById('settings').querySelectorAll('button,input,select').length >= 4"))
    R.check('playground controller NOT bundled into settings.html (strict bundle decoupling)', pg.evaluate("() => typeof window.OllamaxPlayground === 'undefined'"))
    if pg.locator('#settingsBackBtn').count() > 0 and pg.locator('#settingsBackBtn').is_visible():
        pg.locator('#settingsBackBtn').click()
        pg.wait_for_url('**/playground.html*', timeout=8000)
        pg.wait_for_timeout(300)
        R.check('settings back button returns to originating playground page with theme/lang intact', pg.locator('#playground').is_visible() and pg.get_attribute('html', 'data-theme') == 'dark' and pg.get_attribute('html', 'lang').lower().startswith('en'))

    b.close()

stream_srv.shutdown()
sys.exit(R.finish())
