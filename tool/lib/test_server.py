"""
Ollamax Test Tool · Isolated Local HTTP Server (Multi-Page Edition)
Threaded HTTP/1.1 server on 127.0.0.1:0 (ephemeral port -> zero port collision across parallel workers).
Serves multi-page dist/ files, clean extensionless routes (/download -> download.html), and assets/*.
Preserves dynamic HTML / version.json overrides and custom route hooks (fault injection, SSE mocking).
"""
import http.server
import json
import mimetypes
import os
import threading
import urllib.parse

ROOT = os.environ.get('OLLAMAX_ROOT') or os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DIST = os.path.join(ROOT, 'dist')

MIME_MAP = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.ico': 'image/x-icon',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.txt': 'text/plain; charset=utf-8',
    '.md': 'text/plain; charset=utf-8',
}


class SiteState:
    def __init__(self, html_path=None, version_path=None, site_root=None):
        self.lock = threading.Lock()
        self.site_root = site_root or DIST
        self.html_path = html_path or os.path.join(self.site_root, 'index.html')
        self.version_path = version_path or os.path.join(self.site_root, 'version.json')
        self.html_override = None
        self.version_override = None  # (status, content_type, body_bytes, extra_headers) or callable
        self.custom_handler = None    # fn(path, method, body, headers) -> None or (status, ctype, bytes, headers)
        self.requests = []

    def set_html(self, html_text):
        with self.lock:
            self.html_override = html_text.encode('utf-8') if isinstance(html_text, str) else html_text

    def set_version(self, data_or_none, status=200, content_type='application/json'):
        with self.lock:
            if data_or_none is None:
                self.version_override = None
            elif callable(data_or_none) or isinstance(data_or_none, tuple):
                self.version_override = data_or_none
            elif isinstance(data_or_none, (bytes, str)):
                b = data_or_none.encode('utf-8') if isinstance(data_or_none, str) else data_or_none
                self.version_override = (status, content_type, b, {})
            else:
                self.version_override = (status, content_type, json.dumps(data_or_none).encode('utf-8'), {})


class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def _state(self):
        return self.server.site_state

    def _respond(self, status, ctype, body, extra=None):
        if isinstance(body, str):
            body = body.encode('utf-8')
        try:
            self.send_response(status)
            self.send_header('Content-Type', ctype)
            self.send_header('Content-Length', str(len(body)))
            self.send_header('Cache-Control', 'no-store')
            for k, v in (extra or {}).items():
                self.send_header(k, v)
            self.end_headers()
            if self.command != 'HEAD':
                self.wfile.write(body)
            self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            pass

    @staticmethod
    def _read_file(p):
        with open(p, 'rb') as f:
            return f.read()

    @staticmethod
    def _ctype(p):
        ext = os.path.splitext(p)[1].lower()
        return MIME_MAP.get(ext) or mimetypes.guess_type(p)[0] or 'application/octet-stream'

    def _serve_static(self, st, clean_path):
        rel = urllib.parse.unquote(clean_path).lstrip('/')
        parts = [x for x in rel.split('/') if x not in ('', '.')]
        if '..' in parts:
            self._respond(403, 'text/plain; charset=utf-8', b'forbidden')
            return True
        rel_clean = '/'.join(parts)
        sroot = st.site_root
        candidates = []
        if not rel_clean:
            candidates.append(os.path.join(sroot, 'index.html'))
        else:
            full = os.path.join(sroot, rel_clean)
            if os.path.isfile(full):
                candidates.append(full)
            elif clean_path.endswith('/'):
                candidates.append(os.path.join(sroot, rel_clean, 'index.html'))
            elif not os.path.splitext(rel_clean)[1]:
                candidates.append(os.path.join(sroot, rel_clean + '.html'))
        for c in candidates:
            if os.path.isfile(c):
                self._respond(200, self._ctype(c), self._read_file(c))
                return True
        return False

    def _dispatch(self):
        st = self._state()
        clean_path = self.path.split('?')[0]
        body = b''
        if self.command in ('POST', 'PUT', 'PATCH'):
            length = int(self.headers.get('Content-Length') or 0)
            if length:
                body = self.rfile.read(length)
        with st.lock:
            st.requests.append((self.command, self.path, body[:2000], dict(self.headers)))
            custom = st.custom_handler
            v_over = st.version_override
            h_over = st.html_override
            hp, vp = st.html_path, st.version_path

        if custom:
            res = custom(clean_path, self.command, body, dict(self.headers))
            if res is not None:
                status, ctype, payload, hdrs = res
                self._respond(status, ctype, payload, hdrs)
                return

        if clean_path in ('/', '/index.html', '/index.htm') and h_over is not None:
            self._respond(200, 'text/html; charset=utf-8', h_over)
            return

        if clean_path == '/version.json':
            if v_over is not None:
                if callable(v_over):
                    res = v_over(self)
                    status, ctype, payload, hdrs = res
                    self._respond(status, ctype, payload, hdrs)
                else:
                    status, ctype, payload, hdrs = v_over
                    self._respond(status, ctype, payload, hdrs)
            else:
                vfile = vp if os.path.isfile(vp) else os.path.join(st.site_root, 'version.json')
                self._respond(200, 'application/json; charset=utf-8', self._read_file(vfile))
            return

        if self.command in ('GET', 'HEAD') and self._serve_static(st, clean_path):
            return

        # Legacy fallback for root-level .json fixtures
        if clean_path.endswith('.json'):
            cand = os.path.join(ROOT, clean_path.lstrip('/'))
            if os.path.isfile(cand) and '..' not in clean_path:
                self._respond(200, 'application/json; charset=utf-8', self._read_file(cand))
                return
        self._respond(404, 'text/plain; charset=utf-8', b'not found')

    def do_GET(self):
        self._dispatch()

    def do_HEAD(self):
        self._dispatch()

    def do_POST(self):
        self._dispatch()

    def log_message(self, *args):
        pass


class RunningServer:
    def __init__(self, state=None):
        self.state = state or SiteState()
        self.httpd = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        self.httpd.daemon_threads = True
        self.httpd.site_state = self.state
        self.base_url = f'http://127.0.0.1:{self.httpd.server_address[1]}'
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)

    def __enter__(self):
        self.thread.start()
        return self

    def __exit__(self, *exc):
        try:
            self.httpd.shutdown()
            self.httpd.server_close()
        except Exception:
            pass

    def stop(self):
        try:
            self.httpd.shutdown()
            self.httpd.server_close()
        except Exception:
            pass


def start_server(state=None):
    s = RunningServer(state)
    s.thread.start()
    return s
