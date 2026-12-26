"""E2E lane: 78-viewport responsive geometry matrix (ultra-narrow to 4K, breakpoint exacts, short landscape) + offline file:// test."""
import json
import sys
import os
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'lib'))
from playwright.sync_api import sync_playwright
from e2e_base import LaneResult, CHROMIUM, ROOT

R = LaneResult('e2e_pg_sizes_offline')
HTML_PATH = f'{ROOT}/dist/playground.html'

SIZES = [
    # Ultra narrow & small phones
    (280, 653), (300, 640), (320, 568), (320, 800), (360, 640), (360, 800),
    (375, 667), (375, 812), (390, 844), (393, 852), (412, 915), (414, 896), (430, 932),
    # Breakpoint exact boundaries (w-1, w, w+1)
    (479, 800), (480, 800), (481, 800),
    (639, 800), (640, 800), (641, 800),
    (719, 800), (720, 800), (721, 800),
    (767, 900), (768, 1024), (769, 900),
    (899, 800), (900, 800), (901, 800),
    (1023, 800), (1024, 768), (1025, 800),
    (1099, 820), (1100, 820), (1101, 820),
    (1199, 900), (1200, 900), (1201, 900),
    (1279, 900), (1280, 800), (1281, 900),
    # Short landscape phones / compact heights
    (568, 320), (640, 360), (667, 375), (740, 360), (844, 390), (896, 414), (1024, 500),
    # Tablets & laptops
    (800, 1280), (820, 1180), (1180, 820), (1280, 720), (1366, 768), (1440, 900), (1536, 864),
    # Desktop, ultrawide & 4K
    (1600, 900), (1680, 1050), (1920, 1080), (1920, 1200), (2560, 1080), (2560, 1440), (3440, 1440), (3840, 2160),
]
# Seeded PRNG random dimension fuzzing on top of exact breakpoint boundaries
seed = 0x5eed2026
def lcg():
    global seed
    seed = (seed * 1664525 + 1013904223) & 0xffffffff
    return seed
for _ in range(100):
    rw = 260 + (lcg() % (4000 - 260 + 1))
    rh = 300 + (lcg() % (2400 - 300 + 1))
    SIZES.append((rw, rh))
R.meta['viewport_count'] = len(SIZES)

GEOM_JS = """() => {
  const vw = window.innerWidth;
  const docOverflow = document.documentElement.scrollWidth > vw + 1;
  const pg = document.getElementById('playground');
  const pgRect = pg ? pg.getBoundingClientRect() : null;
  const outOfBounds = [];
  if (pg) {
    const els = pg.querySelectorAll('button, textarea, input, .pg-seg-btn');
    for (const el of els) {
      if (el.hidden || el.closest('[hidden]')) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      // Ignore intentionally horizontally scrollable chip strips
      let p = el.parentElement, inScrollX = false;
      while (p && p !== pg) {
        const ox = getComputedStyle(p).overflowX;
        if (ox === 'auto' || ox === 'scroll') { inScrollX = true; break; }
        p = p.parentElement;
      }
      if (!inScrollX && (r.left < -2 || r.right > vw + 2)) {
        outOfBounds.push((el.id || el.className || el.tagName) + ':' + Math.round(r.left) + '..' + Math.round(r.right));
      }
    }
    // Input must keep reasonable width and stay inside viewport
    const inp = document.getElementById('pgInput');
    if (inp) {
      const ir = inp.getBoundingClientRect();
      if (ir.width < 80) outOfBounds.push('pgInput-too-narrow:' + Math.round(ir.width));
    }
  }
  const h1 = document.querySelector('h1');
  return {
    vw, sw: document.documentElement.scrollWidth,
    docOverflow,
    pgOk: !!pgRect && pgRect.left >= -2 && pgRect.right <= vw + 2,
    outOfBounds: outOfBounds.slice(0, 6),
    h1Visible: !!(h1 && h1.getBoundingClientRect().width > 0 && (h1.textContent || '').trim().length > 0)
  };
}"""

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=CHROMIUM, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1440, 'height': 900}, locale='zh-CN')
    ctx.add_init_script('window.__OLLAMAX_TEST_HOOKS__ = true;')
    pg = R.attach(ctx.new_page())
    pg.goto('file://' + HTML_PATH, wait_until='load')
    pg.wait_for_function('() => !!window.OllamaxPlayground', timeout=8000)
    # Warm mock layout with loaded chat so responsive layout includes bubbles & details too
    pg.evaluate("() => { window.OllamaxPlayground.__enableMockForTests({ loadMs: 30, intervalMs: 1, reply: '响应式压测样本回答：布局应在所有宽度下保持完整不越界。' }); }")
    pg.evaluate('() => { void window.OllamaxPlayground.loadModel(); }')
    pg.wait_for_function('() => window.OllamaxPlayground.getState().phase === "ready"', timeout=5000)
    pg.evaluate("() => { void window.OllamaxPlayground.send('尺寸压测'); }")
    pg.wait_for_timeout(150)
    pg.evaluate('() => { window.OllamaxPlayground.setMode("localhttp"); }')
    pg.wait_for_timeout(50)

    overflow_sizes = []
    bounds_issues = []
    for (w, h) in SIZES:
        pg.set_viewport_size({'width': w, 'height': h})
        pg.evaluate('() => new Promise(r => requestAnimationFrame(() => r()))')
        g = pg.evaluate(GEOM_JS)
        if g['docOverflow'] or not g['pgOk'] or not g['h1Visible']:
            overflow_sizes.append({'size': (w, h), 'g': g})
        if g['outOfBounds']:
            bounds_issues.append({'size': (w, h), 'oob': g['outOfBounds']})

    R.check(f'zero horizontal document overflow across all {len(SIZES)} viewport sizes', overflow_sizes == [], f'overflow={overflow_sizes[:5]}')
    R.check(f'zero Playground controls out of viewport bounds across all {len(SIZES)} sizes', bounds_issues == [], f'bounds={bounds_issues[:5]}')

    # Repeat key matrix in English + dark theme to catch wider translated labels causing overflow!
    pg.evaluate('() => { window.OllamaxI18n.set("en"); window.OllamaxTheme.set("dark"); window.OllamaxPlayground.setMode("webllm"); }')
    pg.wait_for_timeout(150)
    en_sizes = [(280, 653), (320, 568), (375, 667), (390, 844), (640, 800), (768, 1024), (1024, 768), (1280, 800), (1440, 900), (1920, 1080), (2560, 1080), (844, 390)]
    en_overflow = []
    for (w, h) in en_sizes:
        pg.set_viewport_size({'width': w, 'height': h})
        pg.evaluate('() => new Promise(r => requestAnimationFrame(() => r()))')
        g = pg.evaluate(GEOM_JS)
        if g['docOverflow'] or not g['pgOk']:
            en_overflow.append({'size': (w, h), 'g': g})
    R.check(f'zero horizontal overflow in English + Dark across {len(en_sizes)} boundary viewports', en_overflow == [], f'enOverflow={en_overflow[:5]}')
    ctx.close()

    # True offline double-click test: file:// with network fully offline BEFORE navigation
    off_ctx = b.new_context(viewport={'width': 390, 'height': 844}, locale='zh-CN', offline=True)
    off_pg = R.attach(off_ctx.new_page())
    off_pg.set_default_navigation_timeout(30000)
    external_reqs = []
    off_pg.on('request', lambda req: external_reqs.append(req.url) if req.url.startswith(('http://', 'https://')) else None)
    off_pg.goto('file://' + HTML_PATH, wait_until='load')
    off_pg.wait_for_function('() => !!window.OllamaxPlayground', timeout=8000)
    R.check('offline file:// renders hero h1 and Playground section', off_pg.locator('h1').first.is_visible() and off_pg.locator('#playground').count() == 1)
    R.check('offline file:// makes ZERO external HTTP/HTTPS requests on load & render', external_reqs == [], f'external={external_reqs[:5]}')
    # Offline theme & settings interactions work via real file:// navigation to settings.html
    with off_pg.expect_navigation(wait_until='load', timeout=8000):
        off_pg.locator('#settingsBtn').click()
    off_pg.wait_for_timeout(200)
    R.check('standalone settings.html opens via file:// while completely offline', 'settings.html' in off_pg.url and off_pg.locator('#settings').is_visible())
    R.check('update guard reports offline and settings dot stays hidden offline', off_pg.evaluate('() => window.OllamaxUpdate.state.status') == 'offline' and not off_pg.locator('#settingsDot').is_visible())
    R.check('mobile 390px offline settings page has no horizontal overflow', off_pg.evaluate('() => document.documentElement.scrollWidth <= window.innerWidth + 1'))
    off_pg.goto('file://' + HTML_PATH, wait_until='load')
    R.check('mobile 390px offline playground page has no horizontal overflow after cross-page visit', off_pg.evaluate('() => document.documentElement.scrollWidth <= window.innerWidth + 1'))
    off_ctx.close()
    b.close()

sys.exit(R.finish())
