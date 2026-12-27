#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Ollamax multi-page — interaction / responsive / cross-page stress matrix (B-H, >1000 checks, shardable)."""
import json, os, re, sys, time
from playwright.sync_api import sync_playwright

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'lib'))
from e2e_base import CHROMIUM as BROWSER_PATH  # noqa: E402

ROOT = os.environ.get('OLLAMAX_ROOT') or os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DIST = os.path.join(ROOT, 'dist')
_ST_VJ = json.load(open(os.path.join(DIST, 'version.json'), encoding='utf-8'))
_ST_META = json.load(open(os.path.join(ROOT, 'src', 'data', 'installer_meta.json'), encoding='utf-8'))
ST_TAG = _ST_VJ['tag']
ST_WV = _ST_VJ['webVersion']
ST_INST_SHA = (_ST_VJ.get('installerSha256') or '').lower()
ST_PREV_SHA = (_ST_META.get('previousPublishedInstallerSha256') or '').lower()
ST_PREV_TAG = _ST_META.get('previousPublishedTag') or ST_TAG
OUT_JSON = os.path.join(ROOT, 'tool/reports/stress_results.json')
PAGES_ALL = ['index.html', 'playground.html', 'market.html', 'download.html', 'blueprint.html', 'brand.html', 'settings.html', 'releases.html']
PAGE_SLUG = {
    'index.html': 'home', 'playground.html': 'playground', 'market.html': 'market', 'download.html': 'download',
    'blueprint.html': 'blueprint', 'brand.html': 'brand', 'settings.html': 'settings', 'releases.html': 'releases',
}
NAV7 = [('index.html', 'home'), ('playground.html', 'playground'), ('market.html', 'market'), ('download.html', 'download'), ('blueprint.html', 'blueprint'), ('brand.html', 'brand'), ('releases.html', 'releases')]

RESULTS = []

def check(section, name, cond, detail=''):
    ok = bool(cond)
    RESULTS.append({'section': section, 'name': name, 'ok': ok, 'detail': str(detail)[:500]})
    print(('PASS ' if ok else 'FAIL ') + f'[{section}] {name}' + ((' :: ' + str(detail)[:240]) if (detail and not ok) else ''), flush=False)

def open_page(browser, w, h, page='index.html', **ctx_kwargs):
    ctx_kwargs.setdefault('locale', 'zh-CN')
    ctx = browser.new_context(viewport={'width': w, 'height': h}, device_scale_factor=1, **ctx_kwargs)
    pg = ctx.new_page()
    errs = {'page': [], 'console': [], 'req': []}
    pg.on('pageerror', lambda e: errs['page'].append(str(e)))
    pg.on('console', lambda m: errs['console'].append(m.text) if m.type == 'error' else None)
    def on_req(r):
        u = r.url
        if not (u.startswith('file://') or u.startswith('data:') or u.startswith('blob:')):
            errs['req'].append(u)
    pg.on('request', on_req)
    pg.goto('file://' + os.path.join(DIST, page), wait_until='domcontentloaded')
    try:
        pg.evaluate("document.documentElement.style.scrollBehavior='auto'")
    except Exception:
        pass
    pg.wait_for_timeout(350)
    return ctx, pg, errs

def assert_clean(section, tag, errs):
    check(section, f'{tag} 零页面错误', len(errs['page']) == 0, errs['page'][:3])
    check(section, f'{tag} 零控制台错误', len(errs['console']) == 0, errs['console'][:3])
    check(section, f'{tag} 零外部请求', len(errs['req']) == 0, errs['req'][:3])

def nav_h(pg):
    return pg.evaluate("() => { const n = document.querySelector('#gnav'); return n ? n.getBoundingClientRect().height : 51; }")

def settle_scroll(pg, timeout_ms=2000):
    t0 = time.time(); last = None; stable = 0
    while (time.time() - t0) * 1000 < timeout_ms:
        y = pg.evaluate('window.scrollY')
        if last is not None and abs(y - last) < 0.6:
            stable += 1
            if stable >= 3:
                return y
        else:
            stable = 0
        last = y
        pg.wait_for_timeout(80)
    return last

# ---------------------------------------------------------------- B. mobile menu
def test_mobile_menu(browser, viewports):
    S = 'mobile-menu'
    for w, h in viewports:
        tag = f'{w}x{h}'
        ctx, pg, errs = open_page(browser, w, h, page='index.html')
        btn = pg.locator('#mobileMenuBtn')
        vis = btn.is_visible()
        check(S, f'{tag} 菜单按钮可见', vis)
        if not vis:
            ctx.close(); continue
        btn.click()
        try:
            pg.wait_for_function("() => { const p = document.querySelector('#mobilePanel'); return p && parseFloat(getComputedStyle(p).opacity) >= 0.98; }", timeout=2500)
        except Exception:
            pass
        pg.wait_for_timeout(60)
        st = pg.evaluate('''() => {
          const panel = document.querySelector('#mobilePanel');
          const pr = panel.getBoundingClientRect();
          const cs = getComputedStyle(panel);
          const btn = document.querySelector('#mobileMenuBtn');
          const br = btn.getBoundingClientRect();
          const cur = document.querySelector('#gnavCurtain');
          const cr = cur.getBoundingClientRect();
          const links = [...panel.querySelectorAll('a')].filter(a => { const r = a.getBoundingClientRect(); return r.width > 1 && r.height > 1; });
          return {
            open: document.querySelector('#gnav').classList.contains('mobile-open'),
            aria: btn.getAttribute('aria-expanded'),
            bodyOverflow: document.body.style.overflow,
            panel: { l: pr.left, r: pr.right, t: pr.top, b: pr.bottom, w: pr.width, h: pr.height, sw: panel.scrollWidth, cw: panel.clientWidth, sh: panel.scrollHeight, ch: panel.clientHeight, vis: cs.visibility, op: cs.opacity, oy: cs.overflowY },
            btn: { l: br.left, r: br.right, t: br.top, b: br.bottom },
            nLinks: links.length,
            curtain: { open: cur.classList.contains('open'), l: cur.getBoundingClientRect().left, t: cr.top, w: cr.width, h: cr.height },
            vw: innerWidth, vh: innerHeight
          };
        }''')
        ok_open = st['open'] and st['aria'] == 'true' and st['bodyOverflow'] == 'hidden' and st['panel']['vis'] == 'visible' and float(st['panel']['op']) > 0.9
        check(S, f'{tag} 菜单可打开', ok_open, st)
        check(S, f'{tag} 面板不超出视口', st['panel']['l'] >= -1 and st['panel']['r'] <= st['vw'] + 1 and st['panel']['t'] >= 0 and st['panel']['b'] <= st['vh'] + 1, st['panel'])
        check(S, f'{tag} 面板无横向溢出', st['panel']['sw'] <= st['panel']['cw'] + 1, st['panel'])
        check(S, f'{tag} 按钮在视口内', st['btn']['l'] >= 0 and st['btn']['r'] <= st['vw'] and st['btn']['t'] >= 0 and st['btn']['b'] <= st['vh'], st['btn'])
        check(S, f'{tag} 幕布已开启', st['curtain']['open'] and st['curtain']['w'] >= st['vw'] - 1 and st['curtain']['h'] >= st['vh'] - 1, st['curtain'])
        check(S, f'{tag} 菜单链接存在({st["nLinks"]})', st['nLinks'] >= 10, st['nLinks'])
        if st['panel']['sh'] > st['panel']['ch'] + 2:
            sc_pair = pg.evaluate('''() => { const p = document.querySelector('#mobilePanel'); const m = Math.max(0, p.scrollHeight - p.clientHeight); p.scrollTop = p.scrollHeight; const v = p.scrollTop; p.scrollTop = 0; return [v, m]; }''')
            sc = sc_pair[0]
            check(S, f'{tag} 短屏菜单可纵向滚动(scrollTop={sc}/max={sc_pair[1]})', sc >= 1 and abs(sc - sc_pair[1]) <= 2, sc_pair)
        reached = pg.evaluate('''() => {
          const p = document.querySelector('#mobilePanel');
          const links = [...p.querySelectorAll('a')];
          const a = links[links.length - 1];
          a.scrollIntoView({block: 'nearest'});
          const ar = a.getBoundingClientRect(), pr = p.getBoundingClientRect();
          p.scrollTop = 0;
          return { inY: ar.top >= pr.top - 1 && ar.bottom <= pr.bottom + 1, inX: ar.left >= pr.left - 1 && ar.right <= pr.right + 1, h: ar.height };
        }''')
        check(S, f'{tag} 最后一项链接可滚动可见', reached['inY'] and reached['inX'] and reached['h'] >= 24, reached)

        # Cross-page mobile link -> lands on brand.html, menu closed, scroll unlocked, top unlocked
        pg.locator('#mobilePanel a[href="brand.html"]').first.click()
        try:
            pg.wait_for_url('**/brand.html', timeout=6000)
        except Exception:
            pass
        pg.wait_for_timeout(350)
        after = pg.evaluate('''() => {
          const nav = document.querySelector('#gnav').getBoundingClientRect().height;
          const m = document.querySelector('#manifesto');
          return { path: location.pathname, open: document.querySelector('#gnav').classList.contains('mobile-open'), overflow: document.body.style.overflow, y: window.pageYOffset, top: m ? m.getBoundingClientRect().top : -1, nav: nav, page: document.documentElement.getAttribute('data-page') };
        }''')
        check(S, f'{tag} 移动菜单跨页跳到手稿页 brand.html', after['path'].endswith('/brand.html') and after['page'] == 'brand', after)
        check(S, f'{tag} 跨页后菜单关闭、不锁滚动、从页首正常布局', (not after['open']) and after['overflow'] == '' and abs(after['y']) < 5 and after['top'] > after['nav'], after)

        # Same-page deep anchor from mobile panel on brand.html (#origin) closes menu and lands below fixed nav
        pg.locator('#mobileMenuBtn').click()
        pg.wait_for_timeout(320)
        pg.locator('#mobilePanel a[href="brand.html#origin"]').first.click()
        try:
            pg.wait_for_function("() => { const nav = document.querySelector('#gnav').getBoundingClientRect().height; const top = document.querySelector('#origin').getBoundingClientRect().top; return top >= nav - 2 && top <= nav + 90; }", timeout=6000)
        except Exception:
            pass
        pg.wait_for_timeout(100)
        anc = pg.evaluate('''() => {
          const nav = document.querySelector('#gnav').getBoundingClientRect().height;
          const r = document.querySelector('#origin').getBoundingClientRect();
          return { open: document.querySelector('#gnav').classList.contains('mobile-open'), hash: location.hash, top: r.top, nav: nav, overflow: document.body.style.overflow };
        }''')
        check(S, f'{tag} 点 #origin 深度锚点菜单关闭且不遮挡', (not anc['open']) and anc['hash'] == '#origin' and anc['overflow'] == '' and anc['nav'] <= anc['top'] <= anc['nav'] + 90, anc)

        # Back to index.html for Esc & data-open-view & resize checks
        pg.goto('file://' + os.path.join(DIST, 'index.html'), wait_until='domcontentloaded')
        pg.evaluate("document.documentElement.style.scrollBehavior='auto'")
        pg.wait_for_timeout(300)
        btn = pg.locator('#mobileMenuBtn')
        btn.click(); pg.wait_for_timeout(300); pg.keyboard.press('Escape'); pg.wait_for_timeout(250)
        esc = pg.evaluate("() => ({ open: document.querySelector('#gnav').classList.contains('mobile-open'), focus: document.activeElement && document.activeElement.id, exp: document.querySelector('#mobileMenuBtn').getAttribute('aria-expanded') })")
        check(S, f'{tag} Esc 关闭菜单并还焦点', (not esc['open']) and esc['exp'] == 'false' and esc['focus'] == 'mobileMenuBtn', esc)

        btn.click(); pg.wait_for_timeout(320)
        pg.locator('#mobilePanel a[data-open-view="store"]').click()
        try:
            pg.wait_for_function("() => { const nav = document.querySelector('#gnav').getBoundingClientRect().height; const top = document.querySelector('#stage').getBoundingClientRect().top; return document.querySelector('#st-store').getAttribute('aria-selected') === 'true' && top >= nav - 2 && top <= nav + 70; }", timeout=4500)
        except Exception:
            pass
        ov = pg.evaluate('''() => {
          const nav = document.querySelector('#gnav').getBoundingClientRect().height;
          const s = document.querySelector('#stage').getBoundingClientRect();
          return { open: document.querySelector('#gnav').classList.contains('mobile-open'), sel: document.querySelector('#st-store').getAttribute('aria-selected'), active: document.querySelector('.wb-view.active').id, stageTop: s.top, nav: nav };
        }''')
        check(S, f'{tag} 菜单「模型商店预览」直达并切到 store', (not ov['open']) and ov['sel'] == 'true' and ov['active'] == 'wb-store' and ov['nav'] - 2 <= ov['stageTop'] <= ov['nav'] + 70, ov)

        if w <= 900:
            btn = pg.locator('#mobileMenuBtn')
            btn.click(); pg.wait_for_timeout(260)
            pg.set_viewport_size({'width': 1200, 'height': 700}); pg.wait_for_timeout(400)
            rs = pg.evaluate("() => ({ open: document.querySelector('#gnav').classList.contains('mobile-open'), overflow: document.body.style.overflow, menuVis: getComputedStyle(document.querySelector('#mobileMenuBtn')).display })")
            check(S, f'{tag} 放大到 1200 自动关闭菜单', (not rs['open']) and rs['overflow'] == '' and rs['menuVis'] == 'none', rs)
        assert_clean(S, tag, errs)
        ctx.close()

# ---------------------------------------------------------------- C. desktop top-nav direct links (key kept 'desktop-flyout' for run_all shard spec)
def test_flyouts(browser, viewports):
    S = 'desktop-flyout'
    for w, h in viewports:
        tag = f'{w}x{h}'
        ctx, pg, errs = open_page(browser, w, h, page='index.html')
        check(S, f'{tag} 桌面端移动菜单按钮隐藏', not pg.locator('#mobileMenuBtn').is_visible())
        base_geo = pg.evaluate('''() => {
          const links = [...document.querySelectorAll('ul.gnav-links a.gnav-link')];
          const br = document.querySelector('.gnav-brand').getBoundingClientRect();
          const ar = document.querySelector('.gnav-actions').getBoundingClientRect();
          const navR = document.querySelector('#gnav').getBoundingClientRect();
          const lrs = links.map(a => { const r = a.getBoundingClientRect(); return { href: a.getAttribute('href'), l: r.left, r: r.right, w: r.width, h: r.height }; });
          let overlap = 0;
          for (let i = 0; i < lrs.length - 1; i++) if (lrs[i].r > lrs[i+1].l + 0.5) overlap++;
          const isVis = el => { for (let p = el; p && p !== document; p = p.parentElement) { const cs = getComputedStyle(p); if (cs.display === 'none' || cs.visibility === 'hidden') return false; } const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
          const allUses = [...document.querySelectorAll('.gnav-bar use')].length;
          const uses = [...document.querySelectorAll('.gnav-bar use')].filter(isVis).map(u => u.getBBox()).filter(b => b.width > 0 && b.height > 0);
          return {
            n: links.length, hrefs: lrs.map(x => x.href), lrs, brandR: br.right, actL: ar.left, navB: navR.bottom,
            overlap, menuBtnW: document.querySelector('#mobileMenuBtn').getBoundingClientRect().width,
            firstL: lrs.length ? lrs[0].l : 0, lastR: lrs.length ? lrs[lrs.length - 1].r : 0,
            allUses: document.querySelectorAll('.gnav-bar use').length, goodUses: uses.length, visUsesN: [...document.querySelectorAll('.gnav-bar use')].filter(isVis).length, sw: document.documentElement.scrollWidth, iw: innerWidth
          };
        }''')
        want_hrefs = [x[0] for x in NAV7]
        check(S, f'{tag} 顶栏恰好 7 个直链且目标正确', base_geo['n'] == 7 and base_geo['hrefs'] == want_hrefs, base_geo['hrefs'])
        check(S, f'{tag} 废除 mega 下拉触发器（data-flyout=0）', pg.evaluate("() => document.querySelectorAll('[data-flyout]').length") == 0)
        check(S, f'{tag} 7 直链互不重叠且不与品牌/按钮组重叠', base_geo['overlap'] == 0 and base_geo['firstL'] >= base_geo['brandR'] - 0.5 and base_geo['lastR'] <= base_geo['actL'] + 0.5, base_geo)
        check(S, f'{tag} 7 直链均有可点击宽高且在顶栏内', all(x['w'] >= 30 and x['h'] >= 24 for x in base_geo['lrs']), base_geo['lrs'])
        check(S, f'{tag} 顶栏可见 SVG use 图标全部正常渲染', base_geo['visUsesN'] > 0 and base_geo['goodUses'] == base_geo['visUsesN'], (base_geo['goodUses'], base_geo['visUsesN']))
        check(S, f'{tag} 首屏无横向溢出', base_geo['sw'] <= base_geo['iw'] + 1, (base_geo['sw'], base_geo['iw']))

        # Walk through all 5 direct links via real clicks
        for idx, (file_name, slug) in enumerate(NAV7):
            sel = f'ul.gnav-links a.gnav-link[href="{file_name}"]'
            pg.click(sel)
            try:
                pg.wait_for_url('**/' + file_name, timeout=8000)
            except Exception:
                pass
            pg.wait_for_timeout(180)
            st = pg.evaluate('''() => {
              const navB = document.querySelector('#gnav').getBoundingClientRect().bottom;
              const h1 = document.querySelector('h1');
              const h1r = h1 ? h1.getBoundingClientRect() : { top: -1, width: 0 };
              const cur = [...document.querySelectorAll('ul.gnav-links a.gnav-link[aria-current="page"]')].map(a => a.getAttribute('href'));
              const allU = [...document.querySelectorAll('use')];
              const brokenRefs = allU.filter(u => { const h = u.getAttribute('href') || u.getAttribute('xlink:href') || ''; if (!h) return true; try { const frag = new URL(h, document.baseURI).hash.slice(1); return !frag || !document.getElementById(frag); } catch(e) { return true; } }).length;
              const isVis = el => { for (let p = el; p && p !== document; p = p.parentElement) { const cs = getComputedStyle(p); if (cs.display === 'none' || cs.visibility === 'hidden') return false; } return true; };
              const uses = allU.filter(u => isVis(u.closest('svg') || u)).map(u => { try { const b = u.getBBox(); return b.width > 0 && b.height > 0; } catch(e) { return false; } });
              const links = [...document.querySelectorAll('ul.gnav-links a.gnav-link')].map(a => a.getAttribute('href'));
              return { page: document.documentElement.getAttribute('data-page'), file: document.documentElement.getAttribute('data-page-file'), cur, h1Top: h1r.top, h1W: h1r.width, navB, sw: document.documentElement.scrollWidth, iw: innerWidth, usesN: uses.length, brokenRefs, usesBad: brokenRefs + uses.filter(x => !x).length, links };
            }''')
            check(S, f'{tag} 点击顶栏第{idx+1}链落到 {slug} 页', st['page'] == slug and st['file'] == file_name, st)
            check(S, f'{tag} {slug} 页 aria-current 恰好在自身链接', st['cur'] == [file_name], st['cur'])
            check(S, f'{tag} {slug} 页 H1 不被固定顶栏遮挡且无横向溢出', st['h1W'] > 20 and st['h1Top'] >= st['navB'] - 1 and st['sw'] <= st['iw'] + 1, (st['h1Top'], st['navB'], st['sw'], st['iw']))
            check(S, f'{tag} {slug} 页顶栏 7 直链集合一致', sorted(st['links']) == sorted(want_hrefs), st['links'])
            check(S, f'{tag} {slug} 页全页 SVG use 引用无失效', st['usesN'] > 0 and st['usesBad'] == 0, (st['usesBad'], st['usesN']))

        # Quick language button in shared header works on last visited page (brand.html) and persists on navigation
        l0 = pg.evaluate("() => OllamaxI18n.lang")
        pg.click('#langQuickBtn'); pg.wait_for_timeout(100)
        l1 = pg.evaluate("() => OllamaxI18n.lang")
        pg.click('ul.gnav-links a.gnav-link[href="download.html"]')
        pg.wait_for_url('**/download.html', timeout=8000); pg.wait_for_timeout(150)
        l2 = pg.evaluate("() => OllamaxI18n.lang")
        check(S, f'{tag} 顶栏语言快捷切换跨页保持生效', l0 != l1 and l1 == l2, (l0, l1, l2))
        pg.click('#langQuickBtn'); pg.wait_for_timeout(80)

        # Settings button from a non-home page opens settings.html and back returns
        pg.click('#settingsBtn')
        pg.wait_for_url('**/settings.html**', timeout=8000); pg.wait_for_timeout(150)
        on_set = pg.evaluate("() => [document.documentElement.getAttribute('data-page'), typeof window.OllamaxSettings !== 'undefined']")
        pg.go_back(wait_until='domcontentloaded'); pg.wait_for_timeout(150)
        back_file = pg.evaluate("() => document.documentElement.getAttribute('data-page-file')")
        check(S, f'{tag} 顶栏设置入口进 settings.html 且后退返回原页', on_set == ['settings', True] and back_file == 'download.html', (on_set, back_file))
        assert_clean(S, tag, errs)
        ctx.close()

# ---------------------------------------------------------------- D. workbench (on index.html — full original assertions preserved)
VIEW_AUDIT_JS = r'''() => {
  const wb = document.querySelector('#wbWindow').getBoundingClientRect();
  const view = document.querySelector('.wb-view.active');
  const issues = [];
  if (!view) return ['NO_ACTIVE_VIEW'];
  if (view.hidden) issues.push('ACTIVE_VIEW_HIDDEN');
  const vr = view.getBoundingClientRect();
  if (vr.left < wb.left - 2 || vr.right > wb.right + 2) issues.push(`VIEW_OUT left=${(vr.left-wb.left).toFixed(1)} right=${(vr.right-wb.right).toFixed(1)}`);
  if (view.scrollWidth > view.clientWidth + 2) issues.push(`VIEW_SCROLLW ${view.scrollWidth}>${view.clientWidth}`);
  const vis = el => { const cs = getComputedStyle(el); const r = el.getBoundingClientRect(); return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0.5 && r.height > 0.5; };
  const offenders = [];
  view.querySelectorAll('*').forEach(el => {
    if (el.closest('svg')) return;
    if (!vis(el)) return;
    const cs = getComputedStyle(el);
    const txt = (el.innerText || '').trim();
    if (cs.textOverflow !== 'ellipsis' && (cs.overflowX === 'hidden' || cs.overflowX === 'clip') && el.scrollWidth > el.clientWidth + 2 && txt) {
      offenders.push('CLIPPED_SELF ' + el.tagName + '.' + String(el.className).slice(0, 40) + ' sw=' + el.scrollWidth + ' cw=' + el.clientWidth);
    }
    const r = el.getBoundingClientRect();
    if (r.left < wb.left - 3 || r.right > wb.right + 3) {
      let p = el.parentElement, scroller = false;
      while (p && p !== document.body) {
        const pcs = getComputedStyle(p);
        if (pcs.overflowX === 'auto' || pcs.overflowX === 'scroll') { scroller = true; break; }
        p = p.parentElement;
      }
      if (!scroller) offenders.push('OUT ' + el.tagName + '.' + String(el.className).slice(0, 40) + ' L=' + Math.round(r.left - wb.left) + ' R=' + Math.round(r.right - wb.right));
    }
  });
  const seen = new Set();
  for (const o of offenders) { if (!seen.has(o)) { seen.add(o); issues.push(o); } }
  return issues.slice(0, 12);
}'''

def audit_view(pg):
    try:
        return pg.evaluate(VIEW_AUDIT_JS)
    except Exception as e:
        return ['AUDIT_EX ' + str(e)[:120]]

def thumb_check(pg, key):
    try:
        pg.evaluate("""async (key) => {
          const btn = document.querySelector('.st-tab[data-tab="' + key + '"]');
          const th = document.getElementById('stageThumb');
          if (!btn || !th) return;
          const t0 = performance.now();
          let stable = 0, prev = null;
          while (performance.now() - t0 < 3500) {
            await new Promise(r => requestAnimationFrame(r));
            await new Promise(r => setTimeout(r, 60));
            const a = btn.getBoundingClientRect(), b = th.getBoundingClientRect();
            const err = Math.max(Math.abs(b.left-a.left), Math.abs(b.right-a.right), Math.abs(b.width-a.width), Math.abs(b.top-a.top));
            const sig = b.left.toFixed(2)+','+b.width.toFixed(2);
            stable = (prev === sig) ? stable + 1 : 0;
            prev = sig;
            if (err <= 1.2 && stable >= 2) return true;
          }
          return false;
        }""", key)
    except Exception:
        pass
    return pg.evaluate('''(key) => {
      const t = document.querySelector('.st-tab[data-tab="' + key + '"]').getBoundingClientRect();
      const th = document.querySelector('#stageThumb').getBoundingClientRect();
      return { dl: Math.abs(th.left - t.left), dr: Math.abs(th.right - t.right), dw: Math.abs(th.width - t.width), dt: Math.abs(th.top - t.top) };
    }''', key)

def test_workbench(browser, geometry_viewports, full_viewports):
    S = 'workbench'
    for w, h in geometry_viewports:
        tag = f'{w}x{h}'
        full = (w, h) in full_viewports
        ctx, pg, errs = open_page(browser, w, h, page='index.html')
        pg.evaluate("document.querySelector('#stage').scrollIntoView({block:'start'})")
        pg.wait_for_timeout(250)
        for key in ['chat', 'engine', 'store', 'api']:
            pg.locator(f'.st-tab[data-tab="{key}"]').click()
            pg.wait_for_timeout(760)
            st = pg.evaluate('''(key) => {
              const sel = [...document.querySelectorAll('.st-tab')].filter(b => b.getAttribute('aria-selected') === 'true').map(b => b.dataset.tab);
              const active = [...document.querySelectorAll('.wb-view')].filter(v => v.classList.contains('active') && !v.hidden).map(v => v.id);
              const wb = document.querySelector('#wbWindow').getBoundingClientRect();
              const st = document.querySelector('#stage').getBoundingClientRect();
              const seg = document.querySelector('#stageTabs').getBoundingClientRect();
              const pill = document.querySelector('#stageStatusPill').getBoundingClientRect();
              return { sel, active, wb: { l: wb.left, r: wb.right, t: wb.top, b: wb.bottom, w: wb.width }, st: { l: st.left, r: st.right }, seg: { l: seg.left, r: seg.right, t: seg.top, b: seg.bottom }, pill: { l: pill.left, r: pill.right, t: pill.top, b: pill.bottom } };
            }''', key)
            check(S, f'{tag} {key} 视图切换正确', st['sel'] == [key] and st['active'] == ['wb-' + key], st)
            th = thumb_check(pg, key)
            check(S, f'{tag} {key} 滑块对齐', th['dl'] <= 1.6 and th['dr'] <= 1.6 and th['dw'] <= 1.6 and th['dt'] <= 1.6, th)
            check(S, f'{tag} {key} 工作台不超舞台', st['wb']['l'] >= st['st']['l'] - 2 and st['wb']['r'] <= st['st']['r'] + 2, st)
            seg, pill = st['seg'], st['pill']
            overlap = not (seg['r'] <= pill['l'] + 0.5 or pill['r'] <= seg['l'] + 0.5 or seg['b'] <= pill['t'] + 0.5 or pill['b'] <= seg['t'] + 0.5)
            check(S, f'{tag} {key} 顶部控件不重叠', not overlap, {'seg': seg, 'pill': pill})
            vi = audit_view(pg)
            check(S, f'{tag} {key} 视图内容无越界/裁切', len(vi) == 0, vi)
            if not full:
                continue
            if key == 'chat':
                before = pg.locator('#chatStream .msg').count()
                pg.fill('#chatInput', '测试消息：在窄屏下介绍 Ollamax。')
                pg.locator('.send-btn').click()
                pg.wait_for_timeout(120)
                typing_ok = pg.evaluate("() => { const all = document.querySelectorAll('#chatStream .msg-ai .typing-p'); const last = all[all.length - 1]; return last ? last.textContent.trim().length > 0 : false; }")
                pg.wait_for_timeout(900)
                after = pg.locator('#chatStream .msg').count()
                reply = pg.evaluate("() => { const all = document.querySelectorAll('#chatStream .msg-ai .typing-p'); const last = all[all.length - 1]; return last ? last.textContent : ''; }")
                check(S, f'{tag} 对话发送并收到本地回复', after == before + 2 and typing_ok and len(reply) > 12 and '…' not in reply, {'before': before, 'after': after, 'reply': reply[:60]})
                vi2 = audit_view(pg)
                check(S, f'{tag} 对话追加后不溢出', len(vi2) == 0, vi2)
                pg.locator('#langEn').click(); pg.wait_for_timeout(200)
                en = pg.evaluate("() => ({ ph: document.querySelector('#chatInput').placeholder, en: document.querySelector('#langEn').classList.contains('on'), zh: document.querySelector('#langZh').classList.contains('on'), side: document.querySelector('#sideEngineName').textContent })")
                check(S, f'{tag} 工作台切英文', ('Message' in en['ph']) and en['en'] and (not en['zh']), en)
                pg.locator('#langZh').click(); pg.wait_for_timeout(180)
                zh = pg.evaluate("() => ({ ph: document.querySelector('#chatInput').placeholder, zh: document.querySelector('#langZh').classList.contains('on') })")
                check(S, f'{tag} 工作台切回中文', ('消息' in zh['ph'] or '本地' in zh['ph']) and zh['zh'], zh)
                pg.locator('#st-chat').focus(); pg.keyboard.press('ArrowRight'); pg.wait_for_timeout(500)
                ks = pg.evaluate("() => ({ sel: document.querySelector('.st-tab[aria-selected=\"true\"]').dataset.tab, focus: document.activeElement.dataset.tab })")
                check(S, f'{tag} 方向键切换标签页', ks['sel'] == 'engine' and ks['focus'] == 'engine', ks)
                pg.keyboard.press('ArrowLeft'); pg.wait_for_timeout(500)
                ks2 = pg.evaluate("() => document.querySelector('.st-tab[aria-selected=\"true\"]').dataset.tab")
                check(S, f'{tag} 方向键切回对话', ks2 == 'chat', ks2)
            if key == 'engine':
                logs0 = pg.locator('#engLog div').count()
                pg.locator('[data-pick-eng="cuda"]').click(); pg.wait_for_timeout(450)
                e1 = pg.evaluate("() => ({ active: document.querySelector('#engSlots .eng-slot.is-active').dataset.eng, logs: document.querySelectorAll('#engLog div').length, perf: document.querySelector('#perfEngine').textContent, pill: document.querySelector('#stageStatusText').textContent })")
                check(S, f'{tag} 引擎槽切到 CUDA', e1['active'] == 'cuda' and e1['logs'] > logs0 and 'CUDA' in e1['perf'] and 'CUDA' in e1['pill'], e1)
                pg.locator('[data-pick-eng="custom"]').click(); pg.wait_for_timeout(350)
                e2 = pg.evaluate("() => ({ active: document.querySelector('#engSlots .eng-slot.is-active').dataset.eng, perf: document.querySelector('#perfEngine').textContent })")
                check(S, f'{tag} 引擎槽切到魔改引擎', e2['active'] == 'custom' and 'CUSTOM' in e2['perf'], e2)
                pg.evaluate('''() => { const s = document.querySelector('#ctxSlider'); s.value = s.max; s.dispatchEvent(new Event('input', { bubbles: true })); }''')
                pg.wait_for_timeout(150)
                c1 = pg.evaluate("() => ({ ctx: document.querySelector('#ctxVal').textContent, kv: document.querySelector('#kvVal').textContent })")
                check(S, f'{tag} 上下文滑块拉满并计算 KV', '131,072' in c1['ctx'] and 'VRAM' in c1['kv'] and '8.0' in c1['kv'], c1)
                pg.locator('#kvSsdSwitch').click(); pg.wait_for_timeout(150)
                c2 = pg.evaluate("() => document.querySelector('#kvVal').textContent")
                check(S, f'{tag} SSD KV 卸载开关切到 SSD', 'SSD' in c2, c2)
                pg.locator('#kvSsdSwitch').click(); pg.wait_for_timeout(120)
                vi2 = audit_view(pg)
                check(S, f'{tag} 引擎交互后不溢出', len(vi2) == 0, vi2)
            if key == 'store':
                pg.locator('.src-chip[data-src="hf"]').click(); pg.wait_for_timeout(150)
                b1 = pg.evaluate("() => ({ show: document.querySelector('#storeBanner').classList.contains('show'), txt: document.querySelector('#storeBanner').textContent })")
                check(S, f'{tag} 切 HF 源诚实提示规划', b1['show'] and 'Hugging Face' in b1['txt'], b1)
                pg.locator('.src-chip[data-src="ms"]').click(); pg.wait_for_timeout(120)
                b2 = pg.evaluate("() => document.querySelector('#storeBanner').classList.contains('show')")
                check(S, f'{tag} 切回魔搭隐藏提示', not b2, b2)
                pg.fill('#storeSearch', 'qwen'); pg.wait_for_timeout(180)
                sf = pg.evaluate('''() => { const rows = [...document.querySelectorAll('#modelList .model-row')]; const shown = rows.filter(r => getComputedStyle(r).display !== 'none'); return { total: rows.length, shown: shown.length, names: shown.map(r => (r.querySelector('.mr-name') || {}).textContent || '') }; }''')
                check(S, f'{tag} 商店搜索过滤生效', 0 < sf['shown'] < sf['total'], sf)
                pg.fill('#storeSearch', ''); pg.wait_for_timeout(150)
                first = pg.locator('#modelList .model-row').first
                dl = first.locator('.primary-dl')
                dl.click(); pg.wait_for_timeout(520)
                d1 = first.evaluate('''(row) => ({ txt: row.querySelector('.primary-dl').textContent.trim(), show: row.querySelector('.dl-progress').classList.contains('show'), pct: parseInt(row.querySelector('.dl-pct').textContent)} )''')
                check(S, f'{tag} 下载开始并显示进度', d1['txt'] == '暂停' and d1['show'] and d1['pct'] > 0, d1)
                dl.click(); pg.wait_for_timeout(180)
                d2 = first.evaluate('''(row) => ({ txt: row.querySelector('.primary-dl').textContent.trim(), state: row.querySelector('.dl-state').textContent, pct: parseInt(row.querySelector('.dl-pct').textContent) })''')
                check(S, f'{tag} 下载暂停保存断点', d2['txt'] == '继续' and '断点' in d2['state'], d2)
                dl.click(); pg.wait_for_timeout(420)
                d3 = first.evaluate('''(row) => ({ txt: row.querySelector('.primary-dl').textContent.trim(), pct: parseInt(row.querySelector('.dl-pct').textContent) })''')
                check(S, f'{tag} 下载继续增长', d3['txt'] == '暂停' and d3['pct'] >= d2['pct'], {'d2': d2, 'd3': d3})
                vi2 = audit_view(pg)
                check(S, f'{tag} 商店交互后不溢出', len(vi2) == 0, vi2)
                if w == 390:
                    t0 = time.time(); done = False
                    while time.time() - t0 < 12:
                        stt = first.locator('.primary-dl').text_content().strip()
                        if stt == '使用模型':
                            done = True; break
                        pg.wait_for_timeout(300)
                    check(S, f'{tag} 下载完成变为使用模型', done, first.locator('.primary-dl').text_content())
                    if done:
                        first.locator('.primary-dl').click(); pg.wait_for_timeout(600)
                        u = pg.evaluate("() => ({ tab: document.querySelector('.st-tab[aria-selected=\"true\"]').dataset.tab, pill: document.querySelector('#stageStatusText').textContent, pillOn: [...document.querySelectorAll('#wbWindow .mpill.on')].map(b => b.dataset.model) })")
                        check(S, f'{tag} 使用模型回对话并加载', u['tab'] == 'chat' and '已加载' in u['pill'] and any('qwen2.5:7b' in m for m in u['pillOn']), u)
                else:
                    try:
                        if first.locator('.primary-dl').text_content().strip() == '暂停':
                            first.locator('.primary-dl').click(); pg.wait_for_timeout(100)
                    except Exception:
                        pass
            if key == 'api':
                k0 = pg.locator('#apiKeyTail').text_content().strip()
                pg.locator('#regenKeyBtn').click(); pg.wait_for_timeout(220)
                k1 = pg.locator('#apiKeyTail').text_content().strip()
                check(S, f'{tag} 换密钥符合 13 位规则', k1 != k0 and re.match(r'^[A-Za-z0-9]{13}$', k1) is not None, {'before': k0, 'after': k1})
                pg.locator('#lanSwitch').click(); pg.wait_for_timeout(220)
                a1 = pg.evaluate("() => ({ host: document.querySelector('#apiHostText').textContent, on: document.querySelector('#lanSwitch').getAttribute('aria-checked'), code: document.querySelector('#apiCodeBlock').textContent })")
                check(S, f'{tag} 局域网开关联动地址', a1['host'] == '0.0.0.0' and a1['on'] == 'true' and '192.168.1.88' in a1['code'] and ('sk-' + k1) in a1['code'], {'host': a1['host'], 'on': a1['on']})
                for cfg, musts in [('claude', ['ANTHROPIC_BASE_URL']), ('codex', ['model']), ('openai', ['"base_url"', '192.168.1.88'])]:
                    pg.locator(f'.ctab[data-cfg="{cfg}"]').click(); pg.wait_for_timeout(200)
                    cv = pg.evaluate("() => ({ code: document.querySelector('#apiCodeBlock').textContent, fn: document.querySelector('#codeFileName').textContent })")
                    check(S, f'{tag} API 配置切到 {cfg}', all(m in cv['code'] for m in musts) and len(cv['code']) > 30, {'must': musts, 'fn': cv['fn'], 'head': cv['code'][:80]})
                pg.locator('.ctab[data-cfg="claude"]').click(); pg.wait_for_timeout(150)
                pg.locator('#copyCfgBtn').click(); pg.wait_for_timeout(220)
                cp = pg.locator('#copyCfgBtn').text_content().strip()
                check(S, f'{tag} 复制配置有反馈', '已复制' in cp, cp)
                pg.locator('#copyKeyBtn').click(); pg.wait_for_timeout(220)
                ck = pg.locator('#copyKeyBtn').text_content().strip()
                check(S, f'{tag} 复制密钥有反馈', '已复制' in ck, ck)
                vi2 = audit_view(pg)
                check(S, f'{tag} API 交互后不溢出', len(vi2) == 0, vi2)
        assert_clean(S, tag, errs)
        ctx.close()

# ---------------------------------------------------------------- E. manifesto (cards on brand.html + cross-page try actions)
M_AUDIT_JS = r'''() => {
  const sec = document.querySelector('#manifesto');
  const container = sec.querySelector('.container');
  const cards = [...sec.querySelectorAll('.m-card')];
  const vw = innerWidth;
  const issues = [];
  if (cards.length !== 6) issues.push('CARD_COUNT ' + cards.length);
  const xs = [];
  cards.forEach((c, i) => {
    const r = c.getBoundingClientRect();
    if (r.left < -1.5 || r.right > vw + 1.5) issues.push(`CARD_OUT ${i} l=${r.left.toFixed(1)} r=${r.right.toFixed(1)} vw=${vw}`);
    const gr = sec.querySelector('.m-grid').getBoundingClientRect();
    if (r.left < gr.left - 5 || r.right > gr.right + 5) issues.push(`CARD_OUT_GRID ${i} l=${(r.left-gr.left).toFixed(1)} r=${(r.right-gr.right).toFixed(1)}`);
    const cx = Math.round(r.left / 12);
    if (!xs.includes(cx)) xs.push(cx);
    if (c.scrollWidth > c.clientWidth + 2) issues.push(`CARD_SCROLLW ${i} ${c.scrollWidth}>${c.clientWidth}`);
    const tryBtn = c.querySelector('.m-try-btn');
    if (tryBtn) {
      const tr = tryBtn.getBoundingClientRect();
      if (tr.left < r.left - 2 || tr.right > r.right + 2) issues.push(`TRY_OUT ${i}`);
      const el = document.elementFromPoint(Math.min(vw - 2, Math.max(2, tr.left + tr.width / 2)), Math.min(innerHeight - 2, Math.max(2, (tr.top + tr.bottom) / 2)));
      if (tr.top >= 0 && tr.bottom <= innerHeight && (!el || !tryBtn.contains(el))) issues.push(`TRY_COVERED ${i} by ${el ? el.tagName + '.' + String(el.className).slice(0,30) : 'null'}`);
    }
    c.querySelectorAll('*').forEach(el => {
      if (el.closest('svg')) return;
      const cs = getComputedStyle(el); const rr = el.getBoundingClientRect();
      if (cs.display === 'none' || cs.visibility === 'hidden' || rr.width < 1 || rr.height < 1) return;
      if (rr.right > r.right + 3 || rr.left < r.left - 3) issues.push(`INNER_OUT ${i} ${el.tagName}.${String(el.className).slice(0,30)}`);
      if ((cs.overflowX === 'hidden' || cs.overflowX === 'clip') && el.scrollWidth > el.clientWidth + 2 && (el.innerText || '').trim()) issues.push(`INNER_CLIP ${i} ${el.tagName}.${String(el.className).slice(0,30)}`);
    });
  });
  const fb = [...sec.querySelectorAll('.m-filter-btn')];
  fb.forEach((b, i) => { const r = b.getBoundingClientRect(); if (r.left < -1 || r.right > vw + 1) issues.push(`FILTER_OUT ${i} l=${r.left.toFixed(1)} r=${r.right.toFixed(1)}`); });
  const headR = sec.querySelector('.m-head-right'); const hr = headR.getBoundingClientRect();
  if (hr.right > vw + 1 || hr.left < -1) issues.push('HEAD_RIGHT_OUT ' + hr.left.toFixed(1) + '..' + hr.right.toFixed(1));
  return { cols: xs.length, issues: issues.slice(0, 14), cards: cards.length };
}'''

def test_manifesto(browser, viewports, action_viewports):
    S = 'manifesto'
    brand_url = 'file://' + os.path.join(DIST, 'brand.html')
    index_url = 'file://' + os.path.join(DIST, 'index.html')

    for w, h in viewports:
        tag = f'{w}x{h}'
        ctx, pg, errs = open_page(browser, w, h, page='brand.html')
        pg.evaluate("document.querySelector('#manifesto').scrollIntoView({block:'start'})")
        pg.wait_for_timeout(1100)
        a = pg.evaluate(M_AUDIT_JS)
        expect_cols = 3 if w >= 1101 else (2 if w >= 721 else 1)
        check(S, f'{tag} 卡片列数={expect_cols}', a['cols'] == expect_cols and a['cards'] == 6, a)
        check(S, f'{tag} 卡片/筛选/按钮无越界裁切', len(a['issues']) == 0, a['issues'])
        mcards = pg.locator('#manifesto .m-card')
        for i in range(mcards.count()):
            mcards.nth(i).scroll_into_view_if_needed()
            pg.evaluate('(idx) => new Promise(resolve => { const c = document.querySelectorAll("#manifesto .m-card")[idx]; if (c.classList.contains("drawn")) resolve(); else { const t = setInterval(() => { if (c.classList.contains("drawn")) { clearInterval(t); resolve(); } }, 40); setTimeout(() => { clearInterval(t); resolve(); }, 3000); } })', i)
        pg.evaluate("document.querySelector('#manifesto').scrollIntoView({block:'start'})")
        pg.evaluate('() => new Promise(resolve => { const done = () => [...document.querySelectorAll("#manifesto .pen-l")].every(e => parseFloat(getComputedStyle(e).opacity) >= 0.9); if (done()) resolve(); else { const t = setInterval(() => { if (done()) { clearInterval(t); resolve(); } }, 50); setTimeout(() => { clearInterval(t); resolve(); }, 5000); } })')
        dr = pg.evaluate("() => { const cards = [...document.querySelectorAll('#manifesto .m-card')]; return { drawn: cards.filter(c => c.classList.contains('drawn')).length, pen: [...document.querySelectorAll('#manifesto .pen-l')].map(e => getComputedStyle(e).opacity).filter(o => parseFloat(o) < 0.9).length }; }")
        check(S, f'{tag} 手绘笔迹已画出', dr['drawn'] == 6 and dr['pen'] == 0, dr)
        pos0 = pg.evaluate("() => [...document.querySelectorAll('#manifesto .m-card')].map(c => [c.offsetLeft, c.offsetTop, c.offsetWidth, c.offsetHeight])")
        hand0 = pg.locator('#mFilterHand').text_content()
        for f, exp_dim, exp_hand in [('beta', 3, '现货'), ('plan', 3, '图纸'), ('all', 0, '六张')]:
            pg.locator(f'.m-filter-btn[data-filter="{f}"]').click(); pg.wait_for_timeout(220)
            fs = pg.evaluate('''(f) => ({
              on: [...document.querySelectorAll('.m-filter-btn.on')].map(b => b.dataset.filter),
              dim: [...document.querySelectorAll('#manifesto .m-card.is-dimmed')].map(c => c.dataset.mcard),
              dimStates: [...document.querySelectorAll('#manifesto .m-card.is-dimmed')].map(c => c.dataset.mstate),
              hand: document.querySelector('#mFilterHand').textContent,
              pos: [...document.querySelectorAll('#manifesto .m-card')].map(c => [c.offsetLeft, c.offsetTop, c.offsetWidth, c.offsetHeight])
            })''', f)
            cond_on = (fs['on'] == [f] and len(fs['dim']) == exp_dim)
            check(S, f'{tag} 筛选 {f} 高亮与压暗正确', cond_on, fs)
            if f == 'beta':
                check(S, f'{tag} 筛选 beta 只压暗规划卡', len(fs['dimStates']) == 3 and all(s == 'plan' or s == 'mixed' for s in fs['dimStates']), fs['dimStates'])
            check(S, f'{tag} 筛选 {f} 手书提示更新', exp_hand in fs['hand'] and fs['hand'] != (hand0 if f == 'beta' else ''), fs['hand'])
            check(S, f'{tag} 筛选 {f} 不塌网格', fs['pos'] == pos0, {'before': pos0[:2], 'after': fs['pos'][:2]})
        card4 = pg.locator('#manifesto .m-card[data-mcard="04"]')
        card4.scroll_into_view_if_needed(); pg.wait_for_timeout(500)
        k0 = card4.locator('.m-key-tail').text_content()
        hit = card4.locator('.m-key-hit')
        if hit.count() > 0:
            try:
                hit.click(timeout=3000)
            except Exception:
                hit.dispatch_event('click')
            pg.wait_for_timeout(250)
            k1 = card4.locator('.m-key-tail').text_content()
            hit_ok = re.match(r'^[A-Za-z0-9]{13}$', k1) is not None and k1 != k0
            box = card4.evaluate('''(card) => { const t = card.querySelector('.m-key-tail'); const tb = t.getBBox(); const rb = t.parentNode.getBBox(); return { textRight: tb.x + tb.width, parentRight: rb.x + rb.width }; }''')
            check(S, f'{tag} 密钥条点击换 13 位并放得下', hit_ok and box['textRight'] <= box['parentRight'] + 0.5, {'k0': k0, 'k1': k1, 'box': box})
        else:
            check(S, f'{tag} 密钥条可点击', False, 'no .m-key-hit')
        # Decoupling: brand.html must NOT load workbench/playground/commits modules
        dec = pg.evaluate("() => [typeof window.OllamaxPlayground, typeof window.OllamaxCommits, typeof window.OllamaxSettings]")
        check(S, f'{tag} 手稿页脚本解耦（无试玩/提交/设置模块）', dec == ['undefined', 'undefined', 'undefined'], dec)
        assert_clean(S, tag, errs)
        ctx.close()

    # 6 cross-page try action buttons — each navigates from brand.html to owning page and runs exact original action
    for w, h in action_viewports:
        tag = f'{w}x{h}'
        ctx, pg, errs = open_page(browser, w, h, page='brand.html')

        def click_try_on_brand(act):
            pg.goto(brand_url, wait_until='domcontentloaded')
            pg.evaluate("document.documentElement.style.scrollBehavior='auto'")
            loc = pg.locator(f'#manifesto .m-try-btn[data-m-act="{act}"]')
            loc.scroll_into_view_if_needed()
            pg.wait_for_timeout(120)
            loc.click()
            try:
                pg.wait_for_load_state('domcontentloaded', timeout=8000)
            except Exception:
                pass

        # ① lang-en
        click_try_on_brand('lang-en')
        try:
            pg.wait_for_function("() => { const nav = document.querySelector('#gnav').getBoundingClientRect().height; const t = document.querySelector('#stage').getBoundingClientRect().top; return window.OllamaxI18n.lang === 'en' && document.querySelector('.st-tab[aria-selected=\"true\"]').dataset.tab === 'chat' && t >= nav - 2 && t <= nav + 70; }", timeout=6500)
        except Exception:
            pass
        try:
            pg.wait_for_function("() => { const nav = document.querySelector('#gnav').getBoundingClientRect().height; const t = document.querySelector('#stage').getBoundingClientRect().top; return t >= nav - 2 && t <= nav + 70; }", timeout=5000)
        except Exception:
            pass
        settle_scroll(pg, 1000)
        st = pg.evaluate('''() => { const nav = document.querySelector('#gnav').getBoundingClientRect().height; const s = document.querySelector('#stage').getBoundingClientRect(); return { page: document.documentElement.getAttribute('data-page'), tab: document.querySelector('.st-tab[aria-selected="true"]').dataset.tab, lang: OllamaxI18n.lang, langOn: document.querySelector('#langEn').classList.contains('on'), top: s.top, nav: nav, cleanUrl: location.search.indexOf('try=') === -1 }; }''')
        check(S, f'{tag} 联动①跨页跳首页舞台切英文(chat + lang=en)', st['page'] == 'home' and st['tab'] == 'chat' and st['lang'] == 'en' and st['langOn'], st)
        check(S, f'{tag} 联动①舞台落点在顶栏下方且 URL 已清理 try 参数', st['nav'] - 2 <= st['top'] <= st['nav'] + 70 and st['cleanUrl'], st)

        # ② trace (on blueprint.html)
        click_try_on_brand('trace')
        try:
            pg.wait_for_url('**/blueprint.html*', timeout=8000)
            # Poll and sample atomically inside the page so we never cross a CDP turn into the pre-220ms empty window.
            st = pg.evaluate('''async () => {
              const start = performance.now();
              while (performance.now() - start < 8000) {
                const tc = document.querySelector('#traceCard');
                const nav = document.querySelector('#gnav').getBoundingClientRect().height;
                const act = tc ? tc.querySelectorAll('.active-step').length : 0;
                const r = tc ? tc.getBoundingClientRect() : { top: -9999 };
                if (document.documentElement.getAttribute('data-page') === 'blueprint' && tc && act >= 1 && location.search.indexOf('try=') === -1 && r.top >= 40 && r.top <= nav + 180) {
                  return { page: document.documentElement.getAttribute('data-page'), run: tc.classList.contains('run-mode'), top: r.top, nav: nav, active: act, cleanUrl: true };
                }
                await new Promise(r => setTimeout(r, 40));
              }
              const tc = document.querySelector('#traceCard');
              const nav = document.querySelector('#gnav').getBoundingClientRect().height;
              const r = tc ? tc.getBoundingClientRect() : { top: -1 };
              return { page: document.documentElement.getAttribute('data-page'), run: !!(tc && tc.classList.contains('run-mode')), top: r.top, nav: nav, active: tc ? tc.querySelectorAll('.active-step').length : 0, cleanUrl: location.search.indexOf('try=') === -1 };
            }''')
        except Exception:
            st = pg.evaluate('''() => { const nav = document.querySelector('#gnav').getBoundingClientRect().height; const tc = document.querySelector('#traceCard'); const r = tc.getBoundingClientRect(); return { page: document.documentElement.getAttribute('data-page'), run: tc.classList.contains('run-mode'), top: r.top, nav: nav, active: document.querySelectorAll('#traceCard .active-step').length, cleanUrl: location.search.indexOf('try=') === -1 }; }''')
        check(S, f'{tag} 联动②跨页跳蓝图重播 Agent 轨迹(run-mode + 活跃步骤)', st['page'] == 'blueprint' and st['run'] and st['active'] >= 1, st)
        check(S, f'{tag} 联动②轨迹卡定位在顶栏下方且不遮挡', st['top'] >= 40 and st['top'] <= st['nav'] + 180 and st['cleanUrl'], st)

        # ③ engine
        click_try_on_brand('engine')
        try:
            pg.wait_for_function("() => { const nav = document.querySelector('#gnav').getBoundingClientRect().height; const t = document.querySelector('#stage').getBoundingClientRect().top; return document.querySelector('.st-tab[aria-selected=\"true\"]').dataset.tab === 'engine' && t >= nav - 2 && t <= nav + 70; }", timeout=6500)
        except Exception:
            pass
        settle_scroll(pg, 1000)
        st = pg.evaluate('''() => { const nav = document.querySelector('#gnav').getBoundingClientRect().height; const s = document.querySelector('#stage').getBoundingClientRect(); return { tab: document.querySelector('.st-tab[aria-selected="true"]').dataset.tab, top: s.top, nav: nav, cleanUrl: location.search.indexOf('try=') === -1 }; }''')
        check(S, f'{tag} 联动③跨页跳引擎舱切到 engine 标签', st['tab'] == 'engine', st)
        check(S, f'{tag} 联动③舞台对齐顶栏下方且 URL 干净', st['nav'] - 2 <= st['top'] <= st['nav'] + 70 and st['cleanUrl'], st)

        # ④ key (read baseline key on fresh index.html first)
        pg.goto(index_url, wait_until='domcontentloaded'); pg.wait_for_timeout(200)
        k0 = pg.locator('#apiKeyTail').text_content().strip()
        click_try_on_brand('key')
        try:
            pg.wait_for_function("() => document.querySelector('.st-tab[aria-selected=\"true\"]').dataset.tab === 'api' && document.querySelector('#apiKeyTail').textContent.trim().length === 13", timeout=6500)
        except Exception:
            pass
        try:
            pg.wait_for_function("() => { const nav = document.querySelector('#gnav').getBoundingClientRect().height; const t = document.querySelector('#stage').getBoundingClientRect().top; return t >= nav - 2 && t <= nav + 70; }", timeout=5000)
        except Exception:
            pass
        settle_scroll(pg, 1000)
        st = pg.evaluate('''(k0) => { const nav = document.querySelector('#gnav').getBoundingClientRect().height; const s = document.querySelector('#stage').getBoundingClientRect(); const k = document.querySelector('#apiKeyTail').textContent.trim(); return { tab: document.querySelector('.st-tab[aria-selected="true"]').dataset.tab, top: s.top, nav: nav, key: k, changed: k !== k0 }; }''', k0)
        check(S, f'{tag} 联动④跨页切 API 标签并换新 13 位密钥', st['tab'] == 'api' and st['changed'] and re.match(r'^[A-Za-z0-9]{13}$', st['key']) is not None, st)
        check(S, f'{tag} 联动④舞台对齐顶栏下方', st['nav'] - 2 <= st['top'] <= st['nav'] + 70, st)

        # ⑤ store (start download progress)
        click_try_on_brand('store')
        try:
            pg.wait_for_function("() => { const row = document.querySelector('#modelList .model-row'); return document.querySelector('.st-tab[aria-selected=\"true\"]').dataset.tab === 'store' && row && row.querySelector('.dl-progress').classList.contains('show'); }", timeout=8000)
        except Exception:
            pass
        try:
            pg.wait_for_function("() => { const nav = document.querySelector('#gnav').getBoundingClientRect().height; const t = document.querySelector('#stage').getBoundingClientRect().top; return t >= nav - 2 && t <= nav + 70; }", timeout=5000)
        except Exception:
            pass
        settle_scroll(pg, 1000)
        st = pg.evaluate('''() => { const nav = document.querySelector('#gnav').getBoundingClientRect().height; const s = document.querySelector('#stage').getBoundingClientRect(); const row = document.querySelector('#modelList .model-row'); return { tab: document.querySelector('.st-tab[aria-selected="true"]').dataset.tab, top: s.top, nav: nav, show: row.querySelector('.dl-progress').classList.contains('show'), dlState: row.querySelector('.primary-dl').getAttribute('data-dl-state'), btn: row.querySelector('.primary-dl').textContent.trim() }; }''')
        check(S, f'{tag} 联动⑤跨页切商店并开始下载进度', st['tab'] == 'store' and st['show'] and st['dlState'] in ('running', 'paused', 'done'), st)
        check(S, f'{tag} 联动⑤舞台对齐顶栏下方', st['nav'] - 2 <= st['top'] <= st['nav'] + 70, st)
        try:
            row_btn = pg.locator('#modelList .model-row').first.locator('.primary-dl')
            if row_btn.text_content().strip() == '暂停':
                row_btn.click(); pg.wait_for_timeout(100)
        except Exception:
            pass

        # ⑥ blueprint section flash & scroll
        click_try_on_brand('blueprint')
        try:
            pg.wait_for_function("() => { const nav = document.querySelector('#gnav').getBoundingClientRect().height; const t = document.querySelector('#blueprint').getBoundingClientRect().top; return t >= nav - 2 && t <= nav + 70; }", timeout=6500)
        except Exception:
            pass
        st = pg.evaluate('''() => { const nav = document.querySelector('#gnav').getBoundingClientRect().height; const b = document.querySelector('#blueprint').getBoundingClientRect(); const board = document.querySelector('.bp-board'); return { page: document.documentElement.getAttribute('data-page'), top: b.top, nav: nav, boardW: board ? board.getBoundingClientRect().width : 0, cleanUrl: location.search.indexOf('try=') === -1 }; }''')
        check(S, f'{tag} 联动⑥跨页落到蓝图页蓝图区块', st['page'] == 'blueprint' and st['boardW'] > 100 and st['cleanUrl'], st)
        check(S, f'{tag} 联动⑥蓝图区块不被顶栏遮挡', st['nav'] - 2 <= st['top'] <= st['nav'] + 70, st)
        assert_clean(S, tag, errs)
        ctx.close()

# ---------------------------------------------------------------- F. misc across pages
def test_misc(browser, viewports):
    S = 'misc'
    for w, h in viewports:
        tag = f'{w}x{h}'
        # Theme on brand.html (#manifesto card cream paper + #originTitle)
        ctx, pg, errs = open_page(browser, w, h, page='brand.html')
        pg.locator('#themeBtn').click(); pg.wait_for_timeout(500)
        dk = pg.evaluate('''() => {
          const de = document.documentElement;
          const card = document.querySelector('#manifesto .m-card');
          const title = document.querySelector('#originTitle');
          const cs = getComputedStyle(card);
          return { theme: de.getAttribute('data-theme'), cardBg: cs.backgroundColor, cardColor: cs.color, titleColor: getComputedStyle(title).color, sw: de.scrollWidth, iw: innerWidth };
        }''')
        def rgb_lum(s):
            m = re.findall(r'[\d.]+', s or '')
            if len(m) < 3: return 0
            r, g, b = [float(x) / 255 for x in m[:3]]
            return 0.2126 * r + 0.7152 * g + 0.0722 * b
        check(S, f'{tag} 切暗色且手稿纸卡保持奶油纸色', dk['theme'] == 'dark' and dk['cardBg'] == 'rgb(255, 253, 248)' and rgb_lum(dk['cardColor']) < 0.25 and dk['sw'] <= dk['iw'] + 1, dk)
        check(S, f'{tag} 暗色正文标题为浅字', rgb_lum(dk['titleColor']) > 0.55, dk['titleColor'])
        pg.locator('#themeBtn').click(); pg.wait_for_timeout(400)
        lt = pg.evaluate("() => ({ theme: document.documentElement.getAttribute('data-theme'), sw: document.documentElement.scrollWidth, iw: innerWidth })")
        check(S, f'{tag} 切回亮色', lt['theme'] != 'dark' and lt['sw'] <= lt['iw'] + 1, lt)

        # FAQ on index.html
        pg.goto('file://' + os.path.join(DIST, 'index.html'), wait_until='domcontentloaded')
        pg.evaluate("document.documentElement.style.scrollBehavior='auto'; document.querySelector('#faq').scrollIntoView({block:'start'})"); pg.wait_for_timeout(500)
        pg.locator('.faq-q').nth(0).click()
        try:
            pg.wait_for_function("() => document.querySelectorAll('.faq-q')[0].nextElementSibling.getBoundingClientRect().height > 30", timeout=3000)
        except Exception:
            pass
        pg.wait_for_timeout(180)
        f1 = pg.evaluate('''() => { const b = document.querySelectorAll('.faq-q')[0]; const p = b.nextElementSibling; const r = b.getBoundingClientRect(); return { exp: b.getAttribute('aria-expanded'), h: p.getBoundingClientRect().height, sw: b.scrollWidth, cw: b.clientWidth, r: r.right, vw: innerWidth }; }''')
        check(S, f'{tag} 首页 FAQ 第一项展开且标题不裁切', f1['exp'] == 'true' and f1['h'] > 30 and f1['sw'] <= f1['cw'] + 1 and f1['r'] <= f1['vw'] + 1, f1)
        pg.locator('.faq-q').nth(1).click(); pg.wait_for_timeout(420)
        try:
            pg.wait_for_function("() => { const bs = document.querySelectorAll('.faq-q'); return bs[0].nextElementSibling.getBoundingClientRect().height < 1.2 && bs[1].nextElementSibling.getBoundingClientRect().height > 30; }", timeout=3000)
        except Exception:
            pass
        f2 = pg.evaluate('''() => { const bs = document.querySelectorAll('.faq-q'); return { e0: bs[0].getAttribute('aria-expanded'), e1: bs[1].getAttribute('aria-expanded'), h0: bs[0].nextElementSibling.getBoundingClientRect().height, h1: bs[1].nextElementSibling.getBoundingClientRect().height }; }''')
        check(S, f'{tag} 首页 FAQ 手风琴互斥展开', f2['e0'] == 'false' and f2['e1'] == 'true' and f2['h0'] < 2 and f2['h1'] > 30, f2)
        pg.locator('.faq-q').nth(1).click(); pg.wait_for_timeout(350)
        f3 = pg.evaluate("() => document.querySelectorAll('.faq-q')[1].getAttribute('aria-expanded')")
        check(S, f'{tag} 首页 FAQ 再点收起', f3 == 'false', f3)

        # Hash on download.html
        pg.goto('file://' + os.path.join(DIST, 'download.html'), wait_until='domcontentloaded')
        pg.evaluate("document.documentElement.style.scrollBehavior='auto'; document.querySelector('#download').scrollIntoView({block:'start'})"); pg.wait_for_timeout(450)
        pg.locator('#hashToggle').click(); pg.wait_for_timeout(450)
        hs = pg.evaluate('''() => { const hb = document.querySelector('#hashBody'); const r = hb.getBoundingClientRect(); const sha = document.querySelector('#shaHashText'); const sr = sha.getBoundingClientRect(); return { open: hb.classList.contains('open'), exp: document.querySelector('#hashToggle').getAttribute('aria-expanded'), h: r.height, sw: hb.scrollWidth, cw: hb.clientWidth, sha: sha.textContent.trim(), sr: sr.right, vw: innerWidth, ps: document.querySelector('#psCmdText').textContent }; }''')
        sha_ok = (hs['sha'].lower() == ST_INST_SHA) if ST_INST_SHA else (hs['sha'].lower().startswith('pending'))
        check(S, f'{tag} 下载页哈希区展开且 SHA 状态诚实（已发布为64hex/未发布为pending）且不裁切', hs['open'] and hs['exp'] == 'true' and hs['h'] > 40 and hs['sw'] <= hs['cw'] + 1 and hs['sr'] <= hs['vw'] + 1 and sha_ok and 'Get-FileHash' in hs['ps'], {k: hs[k] for k in ('open', 'h', 'sha')})
        if ST_INST_SHA:
            pg.locator('[data-copy-target="shaHashText"]').click(); pg.wait_for_timeout(250)
            cp = pg.locator('[data-copy-target="shaHashText"]').text_content()
            check(S, f'{tag} 复制官方 SHA 有反馈', '已复制' in cp, cp)
        else:
            sha_btn_dis = pg.locator('[data-copy-target="shaHashText"]').is_disabled()
            pg.locator('[data-copy-target="psCmdText"]').click(); pg.wait_for_timeout(250)
            cp_ps = pg.locator('[data-copy-target="psCmdText"]').text_content()
            check(S, f'{tag} 未发布时禁用哈希复制防误复制占位符，PowerShell 命令复制正常', sha_btn_dis and '已复制' in cp_ps, (sha_btn_dis, cp_ps))
        pg.locator('#hashToggle').click(); pg.wait_for_timeout(300)
        hc = pg.evaluate("() => ({ exp: document.querySelector('#hashToggle').getAttribute('aria-expanded'), open: document.querySelector('#hashBody').classList.contains('open') })")
        check(S, f'{tag} 哈希区可收起', hc['exp'] == 'false' and not hc['open'], hc)

        # Arch & trace on blueprint.html
        pg.goto('file://' + os.path.join(DIST, 'blueprint.html'), wait_until='domcontentloaded')
        pg.evaluate("document.documentElement.style.scrollBehavior='auto'; document.querySelector('#engine').scrollIntoView({block:'start'})"); pg.wait_for_timeout(400)
        pg.locator('.arch-tile[data-arch="3"]').click(); pg.wait_for_timeout(300)
        ar = pg.evaluate("() => ({ on: document.querySelector('.arch-tile.on').dataset.arch, detail: document.querySelector('#archDetail').textContent, sw: document.querySelector('#archDetail').scrollWidth, cw: document.querySelector('#archDetail').clientWidth })")
        check(S, f'{tag} 蓝图页架构插槽切到 3 号并联动三元详情', ar['on'] == '3' and '三元' in ar['detail'] and ar['sw'] <= ar['cw'] + 2, ar['on'])
        pg.evaluate("document.querySelector('#agent').scrollIntoView({block:'start'})"); pg.wait_for_timeout(450)
        pg.locator('#traceReplay').click(); pg.wait_for_timeout(800)
        tr = pg.evaluate("() => ({ run: document.querySelector('#traceCard').classList.contains('run-mode'), active: document.querySelectorAll('#traceCard .active-step').length, sw: document.querySelector('#traceCard').scrollWidth, cw: document.querySelector('#traceCard').clientWidth })")
        check(S, f'{tag} 蓝图页 Agent 轨迹重播启动且无横向溢出', tr['run'] and tr['active'] >= 1 and tr['sw'] <= tr['cw'] + 2, tr)

        # Desktop topbar 5 cross-page links never dead / never covered
        if w > 900:
            for file_name, slug in NAV7:
                pg.click(f'ul.gnav-links a.gnav-link[href="{file_name}"]')
                try:
                    pg.wait_for_url('**/' + file_name, timeout=8000)
                except Exception:
                    pass
                pg.wait_for_timeout(150)
                ok_nav = pg.evaluate("() => document.documentElement.getAttribute('data-page-file')") == file_name
                check(S, f'{tag} 顶栏跨页链接直达 {slug} 页面无死链', ok_nav, file_name)
        assert_clean(S, tag, errs)
        ctx.close()

# ---------------------------------------------------------------- G. modes
def test_modes(browser):
    S = 'modes'
    for w, h in [(390, 844), (1440, 900)]:
        tag = f'reduced-motion-{w}x{h}'
        ctx, pg, errs = open_page(browser, w, h, page='brand.html', reduced_motion='reduce')
        rm = pg.evaluate('''() => ({
          mq: matchMedia('(prefers-reduced-motion: reduce)').matches,
          pen: [...document.querySelectorAll('#manifesto .pen-l')].map(e => parseFloat(getComputedStyle(e).opacity)),
          cards: [...document.querySelectorAll('#manifesto .m-card')].map(e => parseFloat(getComputedStyle(e).opacity)),
          sw: document.documentElement.scrollWidth, iw: innerWidth
        })''')
        check(S, f'{tag} 手稿页减弱动效下卡片与笔迹直接可见', rm['mq'] and min(rm['pen'] or [1]) > 0.98 and min(rm['cards']) > 0.98 and rm['sw'] <= rm['iw'] + 1, rm)
        loc = pg.locator('#manifesto .m-try-btn[data-m-act="lang-en"]')
        loc.scroll_into_view_if_needed(); pg.wait_for_timeout(100)
        loc.click()
        try:
            pg.wait_for_function("() => { const nav = document.querySelector('#gnav').getBoundingClientRect().height; const s = document.querySelector('#stage').getBoundingClientRect(); return window.OllamaxI18n && OllamaxI18n.lang === 'en' && document.querySelector('.st-tab[aria-selected=\"true\"]').dataset.tab === 'chat' && s.top >= nav - 2 && s.top <= nav + 70; }", timeout=5000)
        except Exception:
            pass
        st = pg.evaluate("() => { const nav = document.querySelector('#gnav').getBoundingClientRect().height; const s = document.querySelector('#stage').getBoundingClientRect(); return { tab: document.querySelector('.st-tab[aria-selected=\"true\"]').dataset.tab, top: s.top, nav: nav, lang: OllamaxI18n.lang }; }")
        check(S, f'{tag} 减弱动效下跨页联动立即生效并落位', st['tab'] == 'chat' and st['lang'] == 'en' and st['nav'] - 2 <= st['top'] <= st['nav'] + 70, st)
        pg.locator('.st-tab[data-tab="engine"]').click(); pg.wait_for_timeout(80)
        th = thumb_check(pg, 'engine')
        check(S, f'{tag} 减弱动效下滑块立即对齐', th['dl'] <= 1.6 and th['dr'] <= 1.6 and th['dw'] <= 1.6, th)
        pg.wait_for_timeout(1800)
        assert_clean(S, tag, errs)
        ctx.close()

    for w, h in [(390, 844), (1440, 900)]:
        tag = f'reduced-transparency-{w}x{h}'
        ctx, pg, errs = open_page(browser, w, h, page='index.html')
        try:
            cdp = ctx.new_cdp_session(pg)
            cdp.send('Emulation.setEmulatedMedia', {'features': [{'name': 'prefers-reduced-transparency', 'value': 'reduce'}]})
            pg.reload(wait_until='domcontentloaded'); pg.wait_for_timeout(450)
            rt = pg.evaluate('''() => {
              const mq = matchMedia('(prefers-reduced-transparency: reduce)').matches;
              const seg = document.querySelector('#stageTabs'); const cs = getComputedStyle(seg);
              return { mq, segVis: cs.visibility, sw: document.documentElement.scrollWidth, iw: innerWidth };
            }''')
            check(S, f'{tag} 减弱透明模式媒体查询生效且控件可见', rt['mq'] and rt['segVis'] == 'visible' and rt['sw'] <= rt['iw'] + 1, rt)
            pg.locator('.st-tab[data-tab="api"]').click(); pg.wait_for_timeout(760)
            th = thumb_check(pg, 'api')
            check(S, f'{tag} 减弱透明模式滑块对齐', th['dl'] <= 1.6 and th['dr'] <= 1.6 and th['dw'] <= 1.6, th)
            assert_clean(S, tag, errs)
        except Exception as e:
            check(S, f'{tag} 减弱透明模式可模拟', False, str(e)[:160])
        ctx.close()

    for w, h in [(1440, 900), (390, 844)]:
        tag = f'no-js-{w}x{h}'
        ctx, pg, errs = open_page(browser, w, h, page='brand.html', java_script_enabled=False)
        ns = pg.evaluate('''() => ({
          sw: document.documentElement.scrollWidth, iw: innerWidth,
          cards: [...document.querySelectorAll('#manifesto .m-card')].map(e => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return { w: r.width, h: r.height, op: parseFloat(cs.opacity), disp: cs.display }; }),
          links: document.querySelectorAll('ul.gnav-links a.gnav-link').length
        })''')
        ok_cards = ns['sw'] <= ns['iw'] + 1 and len(ns['cards']) == 6 and all(c['w'] > 50 and c['h'] > 50 and c['op'] > 0.95 and c['disp'] != 'none' for c in ns['cards'])
        check(S, f'{tag} 无 JS 时手稿页 6 卡完整可读不溢出', ok_cards, {'cardsN': len(ns['cards']), 'sw': ns['sw']})
        check(S, f'{tag} 无 JS 时顶栏 7 直链原生可用', ns['links'] == 7, ns['links'])
        pg.goto('file://' + os.path.join(DIST, 'index.html'), wait_until='domcontentloaded')
        st_ns = pg.evaluate("() => { const r = document.querySelector('#wbWindow').getBoundingClientRect(); const sw = document.documentElement.scrollWidth, iw = innerWidth; return { w: r.width, h: r.height, sw: sw, iw: iw }; }")
        check(S, f'{tag} 无 JS 时首页工作台 HTML 内容正常渲染不溢出', st_ns['w'] > 50 and st_ns['h'] > 50 and st_ns['sw'] <= st_ns['iw'] + 1, st_ns)
        assert_clean(S, tag, errs)
        ctx.close()

# ---------------------------------------------------------------- H. global content audit across all 8 pages (file:// + http:// clean & .html routes)
def test_global(browser):
    import sys as _s
    sys.path.insert(0, os.path.join(ROOT, 'tool/lib'))
    from test_server import SiteState, start_server  # noqa

    S = 'global'
    allowed = {'github.com', 'modelscope.cn', 'www.modelscope.cn', 'ollama.com', 'www.deepseek.com', 'deepseek.com'}

    # A. file:// static & DOM audit for each of the 8 pages
    for file_name in PAGES_ALL:
        ctx, pg, errs = open_page(browser, 1440, 900, page=file_name)
        g = pg.evaluate('''() => {
          const links = [...document.querySelectorAll('a[href]')].map(a => a.getAttribute('href'));
          const http = links.filter(h => /^https?:/i.test(h));
          const hosts = [...new Set(http.map(h => { try { return new URL(h).host; } catch(e) { return 'BAD:' + h; } }))];
          const badAnchors = [];
          for (const h of links) {
            if (h.startsWith('#') && h.length > 1) {
              try { if (!document.querySelector(h)) badAnchors.push(h); } catch(e) { badAnchors.push(h); }
            }
          }
          const extAssets = [...document.querySelectorAll('script[src^="http"], script[src^="//"], link[href^="http"], link[href^="//"], img[src^="http"], iframe, video[src], audio[src]')].length;
          const html = document.documentElement.outerHTML;
          const curLinks = [...document.querySelectorAll('ul.gnav-links a.gnav-link[aria-current="page"]')].map(a => a.getAttribute('href'));
          const navHrefs = [...document.querySelectorAll('ul.gnav-links a.gnav-link')].map(a => a.getAttribute('href'));
          return { hosts, badAnchors, extAssets, placeholders: (html.match(/\\{\\{[A-Z_0-9]+\\}\\}/g) || []).slice(0, 5), workbuddy: /workbuddy/i.test(html),
                   title: document.title, lang: document.documentElement.lang, fav: !!document.querySelector('link[rel="icon"]'), desc: (document.querySelector('meta[name="description"]') || {}).content || '',
                   file: document.documentElement.getAttribute('data-page-file'), appVer: document.documentElement.getAttribute('data-app-version'), webVer: document.documentElement.getAttribute('data-web-version'),
                   navHrefs, curLinks, hrefs: links };
        }''')
        check(S, f'{file_name} 外链仅指向已核对域名', all(h in allowed for h in g['hosts']), g['hosts'])
        check(S, f'{file_name} 页内 # 锚点全部存在', len(g['badAnchors']) == 0, g['badAnchors'])
        check(S, f'{file_name} 无外链脚本/图片/样式/iframe', g['extAssets'] == 0, g['extAssets'])
        check(S, f'{file_name} 无未替换占位符与 WorkBuddy 残留', len(g['placeholders']) == 0 and (not g['workbuddy']), g['placeholders'])
        check(S, f'{file_name} 标题/描述/语言/favicon 完整', bool(g['title']) and len(g['desc']) > 20 and g['lang'] == 'zh-CN' and g['fav'], {'title': g['title'], 'desc': len(g['desc'])})
        check(S, f'{file_name} data-page-file 与双轨版本契约一致（基线 + -web.X）', g['file'] == file_name and g['appVer'] == ST_TAG and g['webVer'] == ST_WV and bool(re.fullmatch(r'v\d+\.\d+\.\d+(?:\.\d+)?-beta\d+(?:\.\d+)?-web\.[1-9]\d*', g['webVer'] or '')) and g['webVer'].startswith(ST_TAG + '-web.'), (g['file'], g['appVer'], g['webVer']))
        check(S, f'{file_name} 顶栏 7 直链均为本包内 HTML 页面', sorted(g['navHrefs']) == sorted([x[0] for x in NAV7]), g['navHrefs'])
        cur_ok = (g['curLinks'] == [file_name]) if file_name != 'settings.html' else (len(g['curLinks']) == 0)
        check(S, f'{file_name} aria-current 当前页标识准确', cur_ok, g['curLinks'])
        assert_clean(S, 'file:' + file_name, errs)

        if file_name == 'index.html':
            v0 = pg.evaluate("() => ({ active: [...document.querySelectorAll('.wb-view')].filter(v => !v.hidden).map(v => v.id), total: document.querySelectorAll('.wb-view').length })")
            check(S, 'index.html 初始仅展示对话视图', v0['active'] == ['wb-chat'] and v0['total'] == 4, v0)
        if file_name == 'download.html':
            want = [
              f'https://github.com/ollamax/ollamax/releases/tag/{ST_TAG}',
              f'https://github.com/ollamax/ollamax/releases/download/{ST_TAG}/OllamaxSetup.exe',
              f'https://github.com/ollamax/ollamax/releases/download/{ST_TAG}/SHA256SUMS.txt',
              f'https://github.com/ollamax/ollamax/releases/download/{ST_TAG}/sbom.cyclonedx.json'
            ]
            check(S, '下载页包含全部当前基线 Release/SHA256SUMS/SBOM 精确链接', all(u in g['hrefs'] for u in want), [u for u in want if u not in g['hrefs']])
            if ST_INST_SHA:
                check(S, '已发布状态下下载页 SHA-256 与官方一致', ST_INST_SHA in pg.locator('#shaHashText').text_content().lower() and ST_TAG in pg.content())
            else:
                sha_now = pg.locator('#shaHashText').text_content().strip().lower()
                prev_url = f'https://github.com/ollamax/ollamax/releases/download/{ST_PREV_TAG}/OllamaxSetup.exe'
                check(S, '预发布状态下不展示旧版哈希/大小冒充，展示预发布横幅与可用上一版直链', 'pending' in sha_now and sha_now != ST_PREV_SHA and prev_url in g['hrefs'] and pg.locator('#dlxPrereleaseBanner').is_visible() and pg.locator('#dlxCheckReleaseBtn').is_visible())
        ctx.close()

    # B. Real HTTP server test: clean URLs + .html URLs, <base> resolution, version.json beacon 'latest'
    srv = start_server(SiteState())
    try:
        c = browser.new_context(viewport={'width': 1360, 'height': 860}, locale='zh-CN')
        p = c.new_page()
        http_bad = []
        ext_http = []
        p.on('response', lambda r: http_bad.append((r.url, r.status)) if r.status >= 400 else None)
        p.on('request', lambda r: ext_http.append(r.url) if not r.url.startswith(('http://127.0.0.1:', 'data:', 'blob:', 'https://api.github.com/')) else None)
        p.on('console', lambda m: http_bad.append(('console:' + m.text[:100], -1)) if m.type == 'error' else None)
        p.route('https://api.github.com/**', lambda route: route.fulfill(status=200, content_type='application/json', body='[]'))

        cases = [
            (srv.base_url + '/', 'index.html'),
            (srv.base_url + '/index.html', 'index.html'),
            (srv.base_url + '/download', 'download.html'),
            (srv.base_url + '/download.html', 'download.html'),
            (srv.base_url + '/playground', 'playground.html'),
            (srv.base_url + '/market', 'market.html'),
            (srv.base_url + '/market.html', 'market.html'),
            (srv.base_url + '/blueprint', 'blueprint.html'),
            (srv.base_url + '/brand', 'brand.html'),
            (srv.base_url + '/settings', 'settings.html'),
            (srv.base_url + '/releases', 'releases.html'),
            (srv.base_url + '/releases.html', 'releases.html'),
            (srv.base_url + '/releases?q=web.1', 'releases.html'),
        ]
        for url, expected_file in cases:
            before_bad = len(http_bad)
            resp = p.goto(url, wait_until='domcontentloaded')
            p.wait_for_timeout(150)
            d = p.evaluate('''() => ({
              file: document.documentElement.getAttribute('data-page-file'),
              basePath: new URL('assets/probe.css', document.baseURI).pathname,
              baseIndex: new URL('index.html', document.baseURI).pathname,
              sw: document.documentElement.scrollWidth, iw: innerWidth
            })''')
            check(S, f'HTTP 200: {url.replace(srv.base_url, "")} 返回正确页面 {expected_file}', resp is not None and resp.status == 200 and d['file'] == expected_file, (resp.status if resp else None, d['file']))
            check(S, f'<base> 相对资源解析正确 ({url.replace(srv.base_url, "")} -> {d["basePath"]})', d['basePath'] == '/assets/probe.css' and d['baseIndex'] == '/index.html', d)
            check(S, f'无横向溢出 ({url.replace(srv.base_url, "")})', d['sw'] <= d['iw'] + 1, (d['sw'], d['iw']))
            if expected_file != 'settings.html':
                try:
                    p.wait_for_function("() => window.OllamaxUpdate && OllamaxUpdate.state.status === 'latest'", timeout=8000)
                except Exception:
                    pass
                ustat = p.evaluate("() => OllamaxUpdate.state.status")
                check(S, f'version.json 按页指纹比对为 latest ({expected_file}): {ustat}', ustat == 'latest', ustat)
            else:
                try:
                    p.wait_for_function("() => window.OllamaxUpdate && OllamaxUpdate.state.status === 'latest'", timeout=8000)
                except Exception:
                    pass
                ustat = p.evaluate("() => OllamaxUpdate.state.status")
                check(S, f'version.json 按页指纹比对为 latest ({expected_file}): {ustat}', ustat == 'latest', ustat)
            check(S, f'加载后无新增 HTTP 4xx/5xx 或控制台错误 ({url.replace(srv.base_url, "")})', len(http_bad) == before_bad, http_bad[before_bad:before_bad + 4])
        check(S, 'HTTP 全程零外部第三方请求泄漏', len(ext_http) == 0, ext_http[:5])
        c.close()
    finally:
        srv.stop()

def main():
    quick = '--quick' in sys.argv
    only = None
    tag = ''
    shard = None
    for a in sys.argv:
        if a.startswith('--only='):
            only = a.split('=', 1)[1]
        elif a.startswith('--tag='):
            tag = a.split('=', 1)[1]
        elif a.startswith('--shard='):
            shard = a.split('=', 1)[1]
    shard = shard or os.environ.get('STRESS_SHARD') or ''
    shard_k, shard_n = None, None
    if shard and '/' in shard:
        kk, nn = shard.split('/', 1)
        shard_k, shard_n = int(kk), int(nn)
        assert 0 <= shard_k < shard_n, f'invalid shard {shard}'
    def shard_list(lst):
        if shard_k is None:
            return lst
        return list(lst)[shard_k::shard_n]
    t0 = time.time()
    try:
        with sync_playwright() as pw:
            b = pw.chromium.launch(executable_path=BROWSER_PATH, args=['--no-sandbox'])
            mobile_vps = [(900, 800), (768, 1024), (640, 800), (390, 844), (360, 800), (320, 568), (280, 653), (844, 390), (667, 375), (568, 320)] if not quick else [(900, 800), (390, 844), (320, 568), (568, 320)]
            flyout_vps = [(1440, 900), (1280, 800), (1101, 800), (1024, 768), (901, 800)] if not quick else [(1440, 900), (901, 800)]
            wb_geo = [(1440, 900), (1024, 768), (900, 800), (768, 1024), (640, 800), (430, 932), (390, 844), (375, 667), (360, 800), (320, 568), (844, 390), (667, 375), (568, 320)]
            wb_full = [(1440, 900), (900, 800), (640, 800), (390, 844), (320, 568), (844, 390), (568, 320)] if not quick else [(390, 844), (320, 568)]
            m_vps = [(1440, 900), (1101, 800), (1100, 800), (900, 800), (768, 1024), (721, 900), (720, 900), (640, 800), (430, 932), (390, 844), (360, 800), (320, 568), (280, 653), (844, 390), (568, 320)] if not quick else [(1440, 900), (1100, 800), (720, 900), (390, 844), (320, 568)]
            m_act = [(1440, 900), (900, 800), (640, 800), (390, 844), (320, 568), (568, 320)] if not quick else [(390, 844), (320, 568)]
            misc_vps = [(1440, 900), (900, 800), (640, 800), (390, 844), (360, 800), (320, 568)] if not quick else [(1440, 900), (390, 844)]
            if not only or only == 'mobile-menu': print('=== B mobile menu ===', flush=True); test_mobile_menu(b, shard_list(mobile_vps))
            if not only or only == 'desktop-flyout': print('=== C desktop direct links ===', flush=True); test_flyouts(b, flyout_vps)
            if not only or only == 'workbench':
                # Balanced interleaving: wb_full entries sit at even indices of wb_geo, so naive slicing puts all 7 in shard 0.
                # Permute deterministically so shard 0 gets 4 full passes + 3 basic-only, shard 1 gets 3 full passes + 3 basic-only,
                # with exact 1-to-1 partition of all 13 wb_geo viewports (zero duplication, zero loss).
                print('=== D workbench ===', flush=True)
                _non_full = [vp for vp in wb_geo if vp not in wb_full]
                _s0 = [wb_full[0], _non_full[0], wb_full[1], _non_full[1], wb_full[2], _non_full[2], wb_full[3]]
                _s1 = [wb_full[4], _non_full[3], wb_full[5], _non_full[4], wb_full[6], _non_full[5]]
                wb_geo_balanced = [v for pair in zip(_s0, _s1) for v in pair] + [_s0[-1]]
                assert sorted(wb_geo_balanced) == sorted(wb_geo)
                test_workbench(b, shard_list(wb_geo_balanced), wb_full)
            if not only or only == 'manifesto': print('=== E manifesto ===', flush=True); test_manifesto(b, shard_list(m_vps), shard_list(m_act))
            if not only or only == 'misc': print('=== F misc ===', flush=True); test_misc(b, misc_vps)
            if not only or only == 'modes': print('=== G modes ===', flush=True); test_modes(b)
            if not only or only == 'global': print('=== H global ===', flush=True); test_global(b)
            b.close()
    except Exception as e:
        import traceback; traceback.print_exc()
        RESULTS.append({'section': 'runner', 'name': 'unhandled_exception', 'ok': False, 'detail': str(e)[:400]})
    passed = sum(1 for r in RESULTS if r['ok'])
    failed = [r for r in RESULTS if not r['ok']]
    by_sec = {}
    for r in RESULTS:
        s = by_sec.setdefault(r['section'], [0, 0]); s[0 if r['ok'] else 1] += 1
    print('\n=== SUMMARY ===')
    for k, v in by_sec.items():
        print(f'  {k}: {v[0]} passed, {v[1]} failed')
    print(f'TOTAL: {passed}/{len(RESULTS)} passed, {len(failed)} failed, {time.time()-t0:.1f}s')
    for r in failed[:25]:
        print('  FAIL:', r['section'], '|', r['name'], '|', r['detail'][:300])
    suffix_parts = [p for p in [only, tag] if p]
    out_json = OUT_JSON if not suffix_parts else OUT_JSON.replace('.json', '_' + '_'.join(suffix_parts) + '.json')
    os.makedirs(os.path.dirname(out_json), exist_ok=True)
    json.dump({'results': RESULTS, 'passed': passed, 'failed': len(failed), 'seconds': round(time.time()-t0, 1)}, open(out_json, 'w'), ensure_ascii=False, indent=1)
    sys.exit(1 if failed else 0)

if __name__ == '__main__':
    main()
