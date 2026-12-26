#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Ollamax v4 — interaction / responsive stress matrix."""
import json, os, re, sys, time
from playwright.sync_api import sync_playwright

ROOT = os.environ.get('OLLAMAX_ROOT') or os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
URL = 'file://' + os.path.join(ROOT, 'ollamax-web-preview-latest.html')
OUT_JSON = os.path.join(ROOT, 'tool/reports/stress_results.json')

RESULTS = []

def check(section, name, cond, detail=''):
    ok = bool(cond)
    RESULTS.append({'section': section, 'name': name, 'ok': ok, 'detail': str(detail)[:500]})
    print(('PASS ' if ok else 'FAIL ') + f'[{section}] {name}' + ((' :: ' + str(detail)[:240]) if (detail and not ok) else ''))

def open_page(browser, w, h, **ctx_kwargs):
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
    pg.goto(URL, wait_until='domcontentloaded')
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
    return pg.evaluate("() => { const n = document.querySelector('#gnav'); return n ? n.getBoundingClientRect().height : 50; }")

def scroll_to(pg, sel, block='start'):
    pg.evaluate("(sel) => { const el = document.querySelector(sel); if (el) el.scrollIntoView({block: arguments[1] || 'start'}); }", sel)

def settle_scroll(pg, timeout_ms=2800):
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
        pg.wait_for_timeout(90)
    return last

# ---------------------------------------------------------------- B. mobile menu
def test_mobile_menu(browser, viewports):
    S = 'mobile-menu'
    for w, h in viewports:
        tag = f'{w}x{h}'
        ctx, pg, errs = open_page(browser, w, h)
        btn = pg.locator('#mobileMenuBtn')
        vis = btn.is_visible()
        check(S, f'{tag} 菜单按钮可见', vis)
        if not vis:
            ctx.close(); continue
        btn.click()
        # Wait for CSS opacity transition to finish so settled open state is measured (not mid-fade 0.62).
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
            curtain: { open: cur.classList.contains('open'), l: cr.left, t: cr.top, w: cr.width, h: cr.height },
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
        # short viewport: scrollability
        if st['panel']['sh'] > st['panel']['ch'] + 2:
            sc_pair = pg.evaluate('''() => { const p = document.querySelector('#mobilePanel'); const m = Math.max(0, p.scrollHeight - p.clientHeight); p.scrollTop = p.scrollHeight; const v = p.scrollTop; p.scrollTop = 0; return [v, m]; }''')
            sc = sc_pair[0]
            check(S, f'{tag} 短屏菜单可纵向滚动(scrollTop={sc}/max={sc_pair[1]})', sc >= 1 and abs(sc - sc_pair[1]) <= 2, sc_pair)
        # last link can be reached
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
        # click anchor #manifesto
        pg.locator('#mobilePanel a[href="#manifesto"]').first.click()
        pg.wait_for_timeout(450)
        after = pg.evaluate('''() => {
          const nav = document.querySelector('#gnav').getBoundingClientRect().height;
          const r = document.querySelector('#manifesto').getBoundingClientRect();
          return { open: document.querySelector('#gnav').classList.contains('mobile-open'), hash: location.hash, top: r.top, nav: nav, overflow: document.body.style.overflow };
        }''')
        check(S, f'{tag} 点锚点后菜单关闭并定位核心主旨', (not after['open']) and after['hash'] == '#manifesto' and after['overflow'] == '' and after['nav'] + 2 <= after['top'] <= after['nav'] + 48, after)
        # Esc close + focus
        btn.click(); pg.wait_for_timeout(300); pg.keyboard.press('Escape'); pg.wait_for_timeout(250)
        esc = pg.evaluate("() => ({ open: document.querySelector('#gnav').classList.contains('mobile-open'), focus: document.activeElement && document.activeElement.id, exp: document.querySelector('#mobileMenuBtn').getAttribute('aria-expanded') })")
        check(S, f'{tag} Esc 关闭菜单并还焦点', (not esc['open']) and esc['exp'] == 'false' and esc['focus'] == 'mobileMenuBtn', esc)
        # data-open-view store
        btn.click(); pg.wait_for_timeout(300)
        pg.locator('#mobilePanel a[data-open-view="store"]').click()
        try:
            pg.evaluate("""async () => {
              const t0 = performance.now();
              let stable = 0, prev = null;
              while (performance.now() - t0 < 4000) {
                await new Promise(r => requestAnimationFrame(r));
                await new Promise(r => setTimeout(r, 60));
                const nav = document.querySelector('#gnav').getBoundingClientRect().height;
                const top = document.querySelector('#stage').getBoundingClientRect().top;
                const sig = top.toFixed(2);
                stable = (prev === sig) ? stable + 1 : 0;
                prev = sig;
                if (top >= nav - 2 && top <= nav + 70 && stable >= 2) return true;
              }
              return false;
            }""")
        except Exception:
            pass
        ov = pg.evaluate('''() => {
          const nav = document.querySelector('#gnav').getBoundingClientRect().height;
          const s = document.querySelector('#stage').getBoundingClientRect();
          return { open: document.querySelector('#gnav').classList.contains('mobile-open'), sel: document.querySelector('#st-store').getAttribute('aria-selected'), active: document.querySelector('.wb-view.active').id, stageTop: s.top, nav: nav };
        }''')
        check(S, f'{tag} 菜单「模型商店预览」跳转并切到 store', (not ov['open']) and ov['sel'] == 'true' and ov['active'] == 'wb-store' and ov['nav'] - 2 <= ov['stageTop'] <= ov['nav'] + 70, ov)
        # resize to desktop closes
        if w <= 900:
            btn.click(); pg.wait_for_timeout(250)
            pg.set_viewport_size({'width': 1200, 'height': 700}); pg.wait_for_timeout(400)
            rs = pg.evaluate("() => ({ open: document.querySelector('#gnav').classList.contains('mobile-open'), overflow: document.body.style.overflow, menuVis: getComputedStyle(document.querySelector('#mobileMenuBtn')).display })")
            check(S, f'{tag} 放大到 1200 自动关闭菜单', (not rs['open']) and rs['overflow'] == '' and rs['menuVis'] == 'none', rs)
        assert_clean(S, tag, errs)
        ctx.close()

# ---------------------------------------------------------------- C. desktop flyout
def test_flyouts(browser, viewports):
    S = 'desktop-flyout'
    for w, h in viewports:
        tag = f'{w}x{h}'
        ctx, pg, errs = open_page(browser, w, h)
        menu_vis = pg.locator('#mobileMenuBtn').is_visible()
        check(S, f'{tag} 桌面端菜单按钮隐藏', not menu_vis)
        keys = pg.evaluate("() => [...document.querySelectorAll('[data-flyout]')].map(b => b.getAttribute('data-flyout'))")
        check(S, f'{tag} 下拉触发器存在({keys})', len(keys) >= 2, keys)
        for i, key in enumerate(keys):
            trg = pg.locator(f'[data-flyout="{key}"]')
            trg.hover(); pg.wait_for_timeout(550)
            st = pg.evaluate('''(key) => {
              const g = document.querySelector('#gnav');
              const f = document.querySelector('#gnavFlyouts');
              const p = document.querySelector('#fp-' + key);
              const fr = f.getBoundingClientRect(), pr = p.getBoundingClientRect();
              const cur = document.querySelector('#gnavCurtain'); const cr = cur.getBoundingClientRect();
              const active = [...document.querySelectorAll('.gnav-panel')].filter(x => x.classList.contains('active')).map(x => x.id);
              const links = [...p.querySelectorAll('a')].map(a => a.getBoundingClientRect()).filter(r => r.width > 1 && r.height > 1);
              let badLinks = 0;
              for (const r of links) { if (r.left < pr.left - 1 || r.right > pr.right + 1) badLinks++; }
              return {
                open: g.classList.contains('flyout-open'), aria: document.querySelector('[data-flyout="' + key + '"]').getAttribute('aria-expanded'),
                active, pVis: getComputedStyle(p).visibility, pH: pr.height, pT: pr.top, pB: pr.bottom, pL: pr.left, pR: pr.right, pSW: p.scrollWidth, pCW: p.clientWidth,
                fH: fr.height, nLinks: links.length, badLinks,
                curtain: cur.classList.contains('open') && cr.width >= innerWidth - 1 && cr.height >= innerHeight - 1,
                vw: innerWidth, vh: innerHeight
              };
            }''', key)
            ok = st['open'] and st['aria'] == 'true' and st['active'] == ['fp-' + key] and st['pVis'] == 'visible' and st['pH'] > 80
            check(S, f'{tag} 下拉 {key} 展开', ok, st)
            check(S, f'{tag} 下拉 {key} 面板不超视口', st['pL'] >= -1 and st['pR'] <= st['vw'] + 1 and st['pT'] >= 0 and st['pB'] <= st['vh'] + 1, st)
            check(S, f'{tag} 下拉 {key} 内容无横向裁切', st['pSW'] <= st['pCW'] + 1 and st['badLinks'] == 0, st)
            check(S, f'{tag} 下拉 {key} 幕布开启', st['curtain'])
            if i == 0:
                pg.keyboard.press('Escape'); pg.wait_for_timeout(500)
                cl = pg.evaluate('''(key) => ({ open: document.querySelector('#gnav').classList.contains('flyout-open'), focus: document.activeElement && document.activeElement.getAttribute('data-flyout'), aria: document.querySelector('[data-flyout="' + key + '"]').getAttribute('aria-expanded'), cur: document.querySelector('#gnavCurtain').classList.contains('open') })''', key)
                check(S, f'{tag} Esc 关闭下拉并还焦点', (not cl['open']) and cl['focus'] == key and cl['aria'] == 'false' and (not cl['cur']), cl)
            elif i == 1:
                pg.mouse.move(20, h - 30)
                try:
                    pg.wait_for_function("() => !document.querySelector('#gnav').classList.contains('flyout-open') && !document.querySelector('#gnavCurtain').classList.contains('open')", timeout=3500)
                except Exception:
                    pass
                pg.wait_for_timeout(60)
                cl = pg.evaluate("() => ({ open: document.querySelector('#gnav').classList.contains('flyout-open'), cur: document.querySelector('#gnavCurtain').classList.contains('open') })")
                check(S, f'{tag} 鼠标移出关闭下拉', (not cl['open']) and (not cl['cur']), cl)
            else:
                pg.keyboard.press('Escape'); pg.wait_for_timeout(450)
        # last: trigger click opens, click curtain closes
        last = keys[-1]
        pg.locator(f'[data-flyout="{last}"]').click(); pg.wait_for_timeout(500)
        opened = pg.evaluate("() => document.querySelector('#gnav').classList.contains('flyout-open')")
        pg.locator('#gnavCurtain').click(position={'x': 10, 'y': h - 20}) if False else pg.mouse.click(w // 2, h - 30)
        pg.wait_for_timeout(500)
        closed = pg.evaluate("() => document.querySelector('#gnav').classList.contains('flyout-open')")
        check(S, f'{tag} 点击下拉后点幕布可关闭', opened and (not closed), {'opened': opened, 'closed': closed})
        assert_clean(S, tag, errs)
        ctx.close()

# ---------------------------------------------------------------- D. workbench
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

def wait_thumb_settled(pg, key):
    try:
        pg.evaluate("""async (key) => {
          const btn = document.querySelector('.st-tab[data-tab="' + key + '"]');
          const th = document.getElementById('stageThumb');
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

def thumb_check(pg, key):
    wait_thumb_settled(pg, key)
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
        ctx, pg, errs = open_page(browser, w, h)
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
            # ---- chat flow ----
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
                # keyboard tabs
                pg.locator('#st-chat').focus(); pg.keyboard.press('ArrowRight'); pg.wait_for_timeout(500)
                ks = pg.evaluate("() => ({ sel: document.querySelector('.st-tab[aria-selected=\"true\"]').dataset.tab, focus: document.activeElement.dataset.tab })")
                check(S, f'{tag} 方向键切换标签页', ks['sel'] == 'engine' and ks['focus'] == 'engine', ks)
                pg.keyboard.press('ArrowLeft'); pg.wait_for_timeout(500)
                ks2 = pg.evaluate("() => document.querySelector('.st-tab[aria-selected=\"true\"]').dataset.tab")
                check(S, f'{tag} 方向键切回对话', ks2 == 'chat', ks2)
            # ---- engine flow ----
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
            # ---- store flow ----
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
                    # let it finish (max ~9s)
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
                    # stop timer
                    try:
                        if first.locator('.primary-dl').text_content().strip() == '暂停':
                            first.locator('.primary-dl').click(); pg.wait_for_timeout(100)
                    except Exception:
                        pass
            # ---- api flow ----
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
                # copy key
                pg.locator('#copyKeyBtn').click(); pg.wait_for_timeout(220)
                ck = pg.locator('#copyKeyBtn').text_content().strip()
                check(S, f'{tag} 复制密钥有反馈', '已复制' in ck, ck)
                vi2 = audit_view(pg)
                check(S, f'{tag} API 交互后不溢出', len(vi2) == 0, vi2)
        assert_clean(S, tag, errs)
        ctx.close()

# ---------------------------------------------------------------- E. manifesto
M_AUDIT_JS = r'''() => {
  const sec = document.querySelector('#manifesto');
  const container = sec.querySelector('.container');
  const cards = [...sec.querySelectorAll('.m-card')];
  const cr = container.getBoundingClientRect(), vw = innerWidth;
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
      // hit test center
      const el = document.elementFromPoint(Math.min(vw - 2, Math.max(2, tr.left + tr.width / 2)), Math.min(innerHeight - 2, Math.max(2, (tr.top + tr.bottom) / 2)));
      if (tr.top >= 0 && tr.bottom <= innerHeight && (!el || !tryBtn.contains(el))) issues.push(`TRY_COVERED ${i} by ${el ? el.tagName + '.' + String(el.className).slice(0,30) : 'null'}`);
    }
    // card inner element clipping
    c.querySelectorAll('*').forEach(el => {
      if (el.closest('svg')) return;
      const cs = getComputedStyle(el); const rr = el.getBoundingClientRect();
      if (cs.display === 'none' || cs.visibility === 'hidden' || rr.width < 1 || rr.height < 1) return;
      if (rr.right > r.right + 3 || rr.left < r.left - 3) issues.push(`INNER_OUT ${i} ${el.tagName}.${String(el.className).slice(0,30)}`);
      if ((cs.overflowX === 'hidden' || cs.overflowX === 'clip') && el.scrollWidth > el.clientWidth + 2 && (el.innerText || '').trim()) issues.push(`INNER_CLIP ${i} ${el.tagName}.${String(el.className).slice(0,30)}`);
    });
  });
  // filter buttons fit
  const fb = [...sec.querySelectorAll('.m-filter-btn')];
  fb.forEach((b, i) => { const r = b.getBoundingClientRect(); if (r.left < -1 || r.right > vw + 1) issues.push(`FILTER_OUT ${i} l=${r.left.toFixed(1)} r=${r.right.toFixed(1)}`); });
  const headR = sec.querySelector('.m-head-right'); const hr = headR.getBoundingClientRect();
  if (hr.right > vw + 1 || hr.left < -1) issues.push('HEAD_RIGHT_OUT ' + hr.left.toFixed(1) + '..' + hr.right.toFixed(1));
  const items = sec.querySelectorAll('.m-card');
  const uniq = new Set();
  return { cols: xs.length, issues: issues.slice(0, 14), cards: cards.length };
}'''

def m_audit(pg):
    return pg.evaluate(M_AUDIT_JS)

def test_manifesto(browser, viewports, action_viewports):
    S = 'manifesto'
    for w, h in viewports:
        tag = f'{w}x{h}'
        ctx, pg, errs = open_page(browser, w, h)
        pg.evaluate("document.querySelector('#manifesto').scrollIntoView({block:'start'})")
        pg.wait_for_timeout(1100)
        a = m_audit(pg)
        expect_cols = 3 if w >= 1101 else (2 if w >= 721 else 1)
        check(S, f'{tag} 卡片列数={expect_cols}', a['cols'] == expect_cols and a['cards'] == 6, a)
        check(S, f'{tag} 卡片/筛选/按钮无越界裁切', len(a['issues']) == 0, a['issues'])
        # drawn lines: keep each card in view until its own IntersectionObserver frame fires
        # (IO coalesces to the latest frame state, so a 160ms flyby can miss a card under CPU contention).
        mcards = pg.locator('#manifesto .m-card')
        for i in range(mcards.count()):
            mcards.nth(i).scroll_into_view_if_needed()
            pg.evaluate('(idx) => new Promise(resolve => { const c = document.querySelectorAll("#manifesto .m-card")[idx]; if (c.classList.contains("drawn")) resolve(); else { const t = setInterval(() => { if (c.classList.contains("drawn")) { clearInterval(t); resolve(); } }, 40); setTimeout(() => { clearInterval(t); resolve(); }, 3000); } })', i)
        pg.evaluate("document.querySelector('#manifesto').scrollIntoView({block:'start'})")
        pg.evaluate('() => new Promise(resolve => { const done = () => [...document.querySelectorAll("#manifesto .pen-l")].every(e => parseFloat(getComputedStyle(e).opacity) >= 0.9); if (done()) resolve(); else { const t = setInterval(() => { if (done()) { clearInterval(t); resolve(); } }, 50); setTimeout(() => { clearInterval(t); resolve(); }, 5000); } })')
        dr = pg.evaluate("() => { const cards = [...document.querySelectorAll('#manifesto .m-card')]; return { drawn: cards.filter(c => c.classList.contains('drawn')).length, pen: [...document.querySelectorAll('#manifesto .pen-l')].map(e => getComputedStyle(e).opacity).filter(o => parseFloat(o) < 0.9).length }; }")
        check(S, f'{tag} 手绘笔迹已画出', dr['drawn'] == 6 and dr['pen'] == 0, dr)
        # filter cycle
        pos0 = pg.evaluate("() => [...document.querySelectorAll('#manifesto .m-card')].map(c => [c.offsetLeft, c.offsetTop, c.offsetWidth, c.offsetHeight])")
        hand0 = pg.locator('#mFilterHand').text_content()
        for f, exp_dim, exp_hand in [('beta', 3, '现货'), ('plan', 3, '图纸'), ('all', 0, '六张')]:
            pg.locator(f'.m-filter-btn[data-filter="{f}"]').click(); pg.wait_for_timeout(220)
            fs = pg.evaluate('''(f) => ({
              on: [...document.querySelectorAll('.m-filter-btn.on')].map(b => b.dataset.filter),
              aria: [...document.querySelectorAll('.m-filter-btn')].map(b => b.getAttribute('aria-pressed')),
              dim: [...document.querySelectorAll('#manifesto .m-card.is-dimmed')].map(c => c.dataset.mcard),
              dimStates: [...document.querySelectorAll('#manifesto .m-card.is-dimmed')].map(c => c.dataset.mstate),
              op: [...document.querySelectorAll('#manifesto .m-card')].map(c => parseFloat(getComputedStyle(c).opacity)),
              hand: document.querySelector('#mFilterHand').textContent,
              pos: [...document.querySelectorAll('#manifesto .m-card')].map(c => [c.offsetLeft, c.offsetTop, c.offsetWidth, c.offsetHeight])
            })''', f)
            check(S, f'{tag} 筛选 {f} 高亮与压暗正确', fs['on'] == [f] and fs['dim'] and len(fs['dim']) == exp_dim if exp_dim else fs['on'] == [f] and len(fs['dim']) == 0, fs)
            if f == 'beta':
                check(S, f'{tag} 筛选 beta 只压暗规划卡', len(fs['dimStates']) == 3 and all(s == 'plan' or s == 'mixed' for s in fs['dimStates']), fs['dimStates'])
            check(S, f'{tag} 筛选 {f} 手书提示更新', exp_hand in fs['hand'] and fs['hand'] != (hand0 if f == 'beta' else ''), fs['hand'])
            check(S, f'{tag} 筛选 {f} 不塌网格', fs['pos'] == pos0, {'before': pos0[:2], 'after': fs['pos'][:2]})
        # key hit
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
            # ensure text fits the white 13-char chip in SVG
            box = card4.evaluate('''(card) => { const svg = card.querySelector('.m-visual svg'); const t = card.querySelector('.m-key-tail'); const chip = card.querySelectorAll('rect')[card.querySelectorAll('rect').length ? 0 : 0]; const tb = t.getBBox(); const rb = t.parentNode.getBBox(); return { textRight: tb.x + tb.width, parentRight: rb.x + rb.width, parentW: rb.width }; }''')
            check(S, f'{tag} 密钥条点击换 13 位并放得下', hit_ok and box['textRight'] <= box['parentRight'] + 0.5, {'k0': k0, 'k1': k1, 'box': box})
        else:
            check(S, f'{tag} 密钥条可点击', False, 'no .m-key-hit')
        assert_clean(S, tag, errs)
        ctx.close()

    # 6 live action buttons
    for w, h in action_viewports:
        tag = f'{w}x{h}'
        ctx, pg, errs = open_page(browser, w, h)
        nh = nav_h(pg)
        # lang-en
        pg.locator('#manifesto .m-try-btn[data-m-act="lang-en"]').click()
        pg.wait_for_timeout(120)
        try:
            pg.wait_for_function("() => { const nav = document.querySelector('#gnav').getBoundingClientRect().height; const t = document.querySelector('#stage').getBoundingClientRect().top; return t >= nav - 2 && t <= nav + 70 && document.querySelector('#wbWindow').classList.contains('spot-flash'); }", timeout=4500)
        except Exception: pass
        settle_scroll(pg, timeout_ms=1200)
        st = pg.evaluate('''() => { const nav = document.querySelector('#gnav').getBoundingClientRect().height; const s = document.querySelector('#stage').getBoundingClientRect(); return { tab: document.querySelector('.st-tab[aria-selected="true"]').dataset.tab, lang: document.querySelector('#langEn').classList.contains('on'), top: s.top, nav: nav, flash: document.querySelector('#wbWindow').classList.contains('spot-flash') }; }''')
        check(S, f'{tag} 联动① 切英文并跳到舞台', st['tab'] == 'chat' and st['lang'] and st['nav'] - 2 <= st['top'] <= st['nav'] + 70 and st['flash'], st)
        pg.locator('#langZh').click(); pg.wait_for_timeout(200)
        # trace
        pg.locator('#manifesto .m-try-btn[data-m-act="trace"]').click()
        pg.wait_for_timeout(120)
        try:
            pg.wait_for_function("() => { const nav = document.querySelector('#gnav').getBoundingClientRect().height; const tc = document.querySelector('#traceCard'); const t = tc.getBoundingClientRect().top; return tc.classList.contains('run-mode') && t >= 40 && t <= nav + 180; }", timeout=4500)
        except Exception: pass
        settle_scroll(pg, timeout_ms=1200)
        st = pg.evaluate('''() => { const nav = document.querySelector('#gnav').getBoundingClientRect().height; const tc = document.querySelector('#traceCard'); const r = tc.getBoundingClientRect(); return { run: tc.classList.contains('run-mode'), top: r.top, nav: nav, active: document.querySelectorAll('#traceCard .active-step').length }; }''')
        check(S, f'{tag} 联动② 重播 Agent 轨迹并定位', st['run'] and st['top'] >= 40 and st['top'] <= st['nav'] + 180 and st['active'] >= 1, st)
        # engine
        pg.locator('#manifesto .m-try-btn[data-m-act="engine"]').click()
        pg.wait_for_timeout(120)
        try:
            pg.wait_for_function("() => { const nav = document.querySelector('#gnav').getBoundingClientRect().height; const t = document.querySelector('#stage').getBoundingClientRect().top; return t >= nav - 2 && t <= nav + 70; }", timeout=4500)
        except Exception: pass
        settle_scroll(pg, timeout_ms=1200)
        st = pg.evaluate('''() => { const nav = document.querySelector('#gnav').getBoundingClientRect().height; const s = document.querySelector('#stage').getBoundingClientRect(); return { tab: document.querySelector('.st-tab[aria-selected="true"]').dataset.tab, top: s.top, nav: nav }; }''')
        check(S, f'{tag} 联动③ 跳引擎舱', st['tab'] == 'engine' and st['nav'] - 2 <= st['top'] <= st['nav'] + 70, st)
        # key
        k0 = pg.locator('#apiKeyTail').text_content().strip()
        pg.locator('#manifesto .m-try-btn[data-m-act="key"]').click()
        pg.wait_for_timeout(120)
        try:
            pg.wait_for_function("() => { const nav = document.querySelector('#gnav').getBoundingClientRect().height; const t = document.querySelector('#stage').getBoundingClientRect().top; return t >= nav - 2 && t <= nav + 70; }", timeout=4500)
        except Exception: pass
        settle_scroll(pg, timeout_ms=1200)
        st = pg.evaluate('''(k0) => { const nav = document.querySelector('#gnav').getBoundingClientRect().height; const s = document.querySelector('#stage').getBoundingClientRect(); const k = document.querySelector('#apiKeyTail').textContent.trim(); return { tab: document.querySelector('.st-tab[aria-selected="true"]').dataset.tab, top: s.top, nav: nav, key: k, changed: k !== k0 }; }''', k0)
        check(S, f'{tag} 联动④ 切 API 并换密钥', st['tab'] == 'api' and st['changed'] and re.match(r'^[A-Za-z0-9]{13}$', st['key']) is not None and st['nav'] - 2 <= st['top'] <= st['nav'] + 70, st)
        # store
        pg.locator('#manifesto .m-try-btn[data-m-act="store"]').click()
        pg.wait_for_timeout(120)
        try:
            pg.wait_for_function("() => { const nav = document.querySelector('#gnav').getBoundingClientRect().height; const t = document.querySelector('#stage').getBoundingClientRect().top; return t >= nav - 2 && t <= nav + 70; }", timeout=4500)
        except Exception: pass
        settle_scroll(pg, timeout_ms=1200)
        st = pg.evaluate('''() => { const nav = document.querySelector('#gnav').getBoundingClientRect().height; const s = document.querySelector('#stage').getBoundingClientRect(); const row = document.querySelector('#modelList .model-row'); return { tab: document.querySelector('.st-tab[aria-selected="true"]').dataset.tab, top: s.top, nav: nav, show: row.querySelector('.dl-progress').classList.contains('show'), btn: row.querySelector('.primary-dl').textContent.trim() }; }''')
        check(S, f'{tag} 联动⑤ 切商店并开始下载', st['tab'] == 'store' and st['show'] and st['btn'] in ('暂停', '继续', '使用模型') and st['nav'] - 2 <= st['top'] <= st['nav'] + 70, st)
        # stop download
        try:
            row_btn = pg.locator('#modelList .model-row').first.locator('.primary-dl')
            if row_btn.text_content().strip() == '暂停':
                row_btn.click(); pg.wait_for_timeout(100)
        except Exception:
            pass
        # blueprint
        pg.locator('#manifesto .m-try-btn[data-m-act="blueprint"]').click()
        pg.wait_for_timeout(120)
        try:
            pg.wait_for_function("() => { const nav = document.querySelector('#gnav').getBoundingClientRect().height; const t = document.querySelector('#blueprint').getBoundingClientRect().top; return t >= nav - 2 && t <= nav + 70; }", timeout=4500)
        except Exception: pass
        settle_scroll(pg, timeout_ms=1200)
        st = pg.evaluate('''() => { const nav = document.querySelector('#gnav').getBoundingClientRect().height; const b = document.querySelector('#blueprint').getBoundingClientRect(); const board = document.querySelector('.bp-board'); return { top: b.top, nav: nav, flash: board ? board.classList.contains('spot-flash') : false }; }''')
        check(S, f'{tag} 联动⑥ 跳开源蓝图对照', st['nav'] - 2 <= st['top'] <= st['nav'] + 70 and st['flash'], st)
        assert_clean(S, tag, errs)
        ctx.close()

# ---------------------------------------------------------------- F. theme / faq / hash / arch / trace / anchors
def test_misc(browser, viewports):
    S = 'misc'
    for w, h in viewports:
        tag = f'{w}x{h}'
        ctx, pg, errs = open_page(browser, w, h)
        nh = nav_h(pg)
        # theme dark/light
        pg.locator('#themeBtn').click(); pg.wait_for_timeout(500)
        dk = pg.evaluate('''() => {
          const de = document.documentElement;
          const card = document.querySelector('#manifesto .m-card');
          const title = document.querySelector('#originTitle');
          const cs = getComputedStyle(card);
          return { theme: de.getAttribute('data-theme'), cardBg: cs.backgroundColor, cardColor: cs.color, titleColor: getComputedStyle(title).color, htmlBg: getComputedStyle(document.body).backgroundColor || getComputedStyle(de).backgroundColor, sw: de.scrollWidth, iw: innerWidth };
        }''')
        def rgb_lum(s):
            m = re.findall(r'[\d.]+', s or '')
            if len(m) < 3: return 0
            r, g, b = [float(x) / 255 for x in m[:3]]
            return 0.2126 * r + 0.7152 * g + 0.0722 * b
        check(S, f'{tag} 切暗色且纸卡保持奶油纸色', dk['theme'] == 'dark' and dk['cardBg'] == 'rgb(255, 253, 248)' and rgb_lum(dk['cardColor']) < 0.25 and dk['sw'] <= dk['iw'] + 1, dk)
        check(S, f'{tag} 暗色正文为浅字', rgb_lum(dk['titleColor']) > 0.55, dk['titleColor'])
        pg.locator('#themeBtn').click(); pg.wait_for_timeout(400)
        lt = pg.evaluate("() => ({ theme: document.documentElement.getAttribute('data-theme'), sw: document.documentElement.scrollWidth, iw: innerWidth })")
        check(S, f'{tag} 切回亮色', lt['theme'] != 'dark' and lt['sw'] <= lt['iw'] + 1, lt)
        # FAQ
        pg.evaluate("document.querySelector('#faq').scrollIntoView({block:'start'})"); pg.wait_for_timeout(500)
        pg.locator('.faq-q').nth(0).click(); pg.wait_for_timeout(420)
        f1 = pg.evaluate('''() => { const b = document.querySelectorAll('.faq-q')[0]; const p = b.nextElementSibling; const r = b.getBoundingClientRect(); return { exp: b.getAttribute('aria-expanded'), h: p.getBoundingClientRect().height, sw: b.scrollWidth, cw: b.clientWidth, rw: r.width, r: r.right, vw: innerWidth }; }''')
        check(S, f'{tag} FAQ 第一项展开且标题不裁切', f1['exp'] == 'true' and f1['h'] > 30 and f1['sw'] <= f1['cw'] + 1 and f1['r'] <= f1['vw'] + 1, f1)
        pg.locator('.faq-q').nth(1).click(); pg.wait_for_timeout(420)
        try:
            pg.evaluate("""async () => {
              const t0 = performance.now();
              let stable = 0, prev = null;
              while (performance.now() - t0 < 3000) {
                await new Promise(r => requestAnimationFrame(r));
                await new Promise(r => setTimeout(r, 60));
                const bs = document.querySelectorAll('.faq-q');
                const h0 = bs[0].nextElementSibling.getBoundingClientRect().height;
                const h1 = bs[1].nextElementSibling.getBoundingClientRect().height;
                const sig = h0.toFixed(2)+','+h1.toFixed(2);
                stable = (prev === sig) ? stable + 1 : 0;
                prev = sig;
                if (h0 < 1.2 && h1 > 30 && stable >= 2) return true;
              }
              return false;
            }""")
        except Exception:
            pass
        f2 = pg.evaluate('''() => { const bs = document.querySelectorAll('.faq-q'); return { e0: bs[0].getAttribute('aria-expanded'), e1: bs[1].getAttribute('aria-expanded'), h0: bs[0].nextElementSibling.getBoundingClientRect().height, h1: bs[1].nextElementSibling.getBoundingClientRect().height }; }''')
        check(S, f'{tag} FAQ 手风琴互斥展开', f2['e0'] == 'false' and f2['e1'] == 'true' and f2['h0'] < 2 and f2['h1'] > 30, f2)
        pg.locator('.faq-q').nth(1).click(); pg.wait_for_timeout(350)
        f3 = pg.evaluate("() => document.querySelectorAll('.faq-q')[1].getAttribute('aria-expanded')")
        check(S, f'{tag} FAQ 再点收起', f3 == 'false', f3)
        # hash
        pg.evaluate("document.querySelector('#download').scrollIntoView({block:'start'})"); pg.wait_for_timeout(450)
        pg.locator('#hashToggle').click(); pg.wait_for_timeout(450)
        hs = pg.evaluate('''() => { const hb = document.querySelector('#hashBody'); const r = hb.getBoundingClientRect(); const sha = document.querySelector('#shaHashText'); const sr = sha.getBoundingClientRect(); return { open: hb.classList.contains('open'), exp: document.querySelector('#hashToggle').getAttribute('aria-expanded'), h: r.height, sw: hb.scrollWidth, cw: hb.clientWidth, sha: sha.textContent.trim(), sr: sr.right, vw: innerWidth, ps: document.querySelector('#psCmdText').textContent }; }''')
        check(S, f'{tag} 哈希区展开且 SHA 完整', hs['open'] and hs['exp'] == 'true' and hs['h'] > 40 and hs['sw'] <= hs['cw'] + 1 and hs['sr'] <= hs['vw'] + 1 and re.match(r'^[a-f0-9]{64}$', hs['sha']) is not None and 'Get-FileHash' in hs['ps'], {k: hs[k] for k in ('open', 'h', 'sw', 'cw', 'sr', 'sha')})
        pg.locator('[data-copy-target="shaHashText"]').click(); pg.wait_for_timeout(250)
        cp = pg.locator('[data-copy-target="shaHashText"]').text_content()
        check(S, f'{tag} 复制 SHA 有反馈', '已复制' in cp, cp)
        pg.locator('#hashToggle').click(); pg.wait_for_timeout(300)
        hc = pg.evaluate("() => ({ exp: document.querySelector('#hashToggle').getAttribute('aria-expanded'), open: document.querySelector('#hashBody').classList.contains('open') })")
        check(S, f'{tag} 哈希区可收起', hc['exp'] == 'false' and not hc['open'], hc)
        # arch
        pg.evaluate("document.querySelector('#engine').scrollIntoView({block:'start'})"); pg.wait_for_timeout(400)
        pg.locator('.arch-tile[data-arch="3"]').click(); pg.wait_for_timeout(300)
        ar = pg.evaluate("() => ({ on: document.querySelector('.arch-tile.on').dataset.arch, detail: document.querySelector('#archDetail').textContent, sw: document.querySelector('#archDetail').scrollWidth, cw: document.querySelector('#archDetail').clientWidth })")
        check(S, f'{tag} 架构插槽切到 3 号并联动', ar['on'] == '3' and '三元' in ar['detail'] and ar['sw'] <= ar['cw'] + 2, {'on': ar['on'], 'len': len(ar['detail'])})
        # trace replay starts
        pg.evaluate("document.querySelector('#agent').scrollIntoView({block:'start'})"); pg.wait_for_timeout(450)
        pg.locator('#traceReplay').click(); pg.wait_for_timeout(800)
        tr = pg.evaluate("() => ({ run: document.querySelector('#traceCard').classList.contains('run-mode'), active: document.querySelectorAll('#traceCard .active-step').length, sw: document.querySelector('#traceCard').scrollWidth, cw: document.querySelector('#traceCard').clientWidth })")
        check(S, f'{tag} Agent 轨迹重播启动', tr['run'] and tr['active'] >= 1 and tr['sw'] <= tr['cw'] + 2, tr)
        # anchors desktop
        if w > 900:
            nlinks = pg.evaluate("() => [...document.querySelectorAll('.gnav-links a.gnav-link[href^=\"#\"]')].map(a => a.getAttribute('href'))")
            bad = []
            for href in nlinks:
                pg.evaluate("document.querySelector('.gnav-links a[href=\"%s\"]').click()" % href)
                pg.wait_for_timeout(650)
                a = pg.evaluate('''(href) => { const nav = document.querySelector('#gnav').getBoundingClientRect().height; const t = document.querySelector(href); const r = t.getBoundingClientRect(); return { top: r.top, nav: nav, hash: location.hash }; }''', href)
                if not (a['nav'] + 2 <= a['top'] <= a['nav'] + 46) or a['hash'] != href:
                    bad.append({'href': href, **a})
            check(S, f'{tag} 顶栏 {len(nlinks)} 个锚点均不被固定顶栏遮挡', len(bad) == 0, bad)
        assert_clean(S, tag, errs)
        ctx.close()

# ---------------------------------------------------------------- G. modes
def test_modes(browser):
    S = 'modes'
    # reduced motion
    for w, h in [(390, 844), (1440, 900)]:
        tag = f'reduced-motion-{w}x{h}'
        ctx, pg, errs = open_page(browser, w, h, reduced_motion='reduce')
        rm = pg.evaluate('''() => ({
          mq: matchMedia('(prefers-reduced-motion: reduce)').matches,
          reveal: [...document.querySelectorAll('.reveal')].map(e => parseFloat(getComputedStyle(e).opacity)),
          pen: [...document.querySelectorAll('#manifesto .pen-l')].map(e => parseFloat(getComputedStyle(e).opacity)),
          cards: [...document.querySelectorAll('#manifesto .m-card')].map(e => parseFloat(getComputedStyle(e).opacity)),
          sw: document.documentElement.scrollWidth, iw: innerWidth
        })''')
        check(S, f'{tag} 减弱动效下内容直接可见', rm['mq'] and min(rm['reveal']) > 0.98 and min(rm['pen']) > 0.98 and min(rm['cards']) > 0.98 and rm['sw'] <= rm['iw'] + 1, {'mq': rm['mq'], 'minReveal': min(rm['reveal']), 'minPen': min(rm['pen']), 'minCards': min(rm['cards'])})
        pg.evaluate("document.querySelector('#stage').scrollIntoView({block:'start'})"); pg.wait_for_timeout(150)
        pg.locator('.st-tab[data-tab="engine"]').click(); pg.wait_for_timeout(80)
        th = thumb_check(pg, 'engine')
        check(S, f'{tag} 减弱动效下滑块仍立即对齐', th['dl'] <= 1.6 and th['dr'] <= 1.6 and th['dw'] <= 1.6, th)
        pg.locator('#manifesto .m-try-btn[data-m-act="lang-en"]').click(); pg.wait_for_timeout(220)
        st = pg.evaluate("() => { const nav = document.querySelector('#gnav').getBoundingClientRect().height; const s = document.querySelector('#stage').getBoundingClientRect(); return { tab: document.querySelector('.st-tab[aria-selected=\"true\"]').dataset.tab, top: s.top, nav: nav, lang: document.querySelector('#langEn').classList.contains('on') }; }")
        check(S, f'{tag} 减弱动效下联动词即时生效', st['tab'] == 'chat' and st['lang'] and st['nav'] - 2 <= st['top'] <= st['nav'] + 70, st)
        pg.wait_for_timeout(2100)
        assert_clean(S, tag, errs)
        ctx.close()
    # reduced transparency via CDP
    for w, h in [(390, 844), (1440, 900)]:
        tag = f'reduced-transparency-{w}x{h}'
        ctx, pg, errs = open_page(browser, w, h)
        try:
            cdp = ctx.new_cdp_session(pg)
            cdp.send('Emulation.setEmulatedMedia', {'features': [{'name': 'prefers-reduced-transparency', 'value': 'reduce'}]})
            pg.reload(wait_until='domcontentloaded'); pg.wait_for_timeout(450)
            rt = pg.evaluate('''() => {
              const mq = matchMedia('(prefers-reduced-transparency: reduce)').matches;
              const seg = document.querySelector('#stageTabs'); const cs = getComputedStyle(seg);
              const pill = document.querySelector('#stageStatusPill'); const ps = getComputedStyle(pill);
              const gn = document.querySelector('.gnav-bar'); const gs = getComputedStyle(gn);
              return { mq, segBg: cs.backgroundColor, pillBg: ps.backgroundColor, gnavBg: gs.backgroundColor, segVis: cs.visibility, sw: document.documentElement.scrollWidth, iw: innerWidth };
            }''')
            check(S, f'{tag} 减弱透明模式媒体查询生效且控件可见', rt['mq'] and rt['segVis'] == 'visible' and rt['sw'] <= rt['iw'] + 1, rt)
            pg.locator('.st-tab[data-tab="api"]').click(); pg.wait_for_timeout(760)
            th = thumb_check(pg, 'api')
            check(S, f'{tag} 减弱透明模式滑块对齐', th['dl'] <= 1.6 and th['dr'] <= 1.6 and th['dw'] <= 1.6, th)
            assert_clean(S, tag, errs)
        except Exception as e:
            check(S, f'{tag} 减弱透明模式可模拟', False, str(e)[:160])
        ctx.close()
    # no-JS fallback
    for w, h in [(1440, 900), (390, 844)]:
        tag = f'no-js-{w}x{h}'
        ctx, pg, errs = open_page(browser, w, h, java_script_enabled=False)
        ns = pg.evaluate('''() => ({
          sw: document.documentElement.scrollWidth, iw: innerWidth,
          cards: [...document.querySelectorAll('#manifesto .m-card')].map(e => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return { w: r.width, h: r.height, op: parseFloat(cs.opacity), vis: cs.visibility, disp: cs.display }; }),
          reveals: [...document.querySelectorAll('.reveal')].map(e => parseFloat(getComputedStyle(e).opacity)),
          stage: (() => { const r = document.querySelector('#wbWindow').getBoundingClientRect(); return { w: r.width, h: r.height }; })(),
          hiddenPanels: [...document.querySelectorAll('.wb-view')].filter(v => getComputedStyle(v).display === 'none').length
        })''')
        ok = ns['sw'] <= ns['iw'] + 1 and len(ns['cards']) == 6 and all(c['w'] > 50 and c['h'] > 50 and c['op'] > 0.95 and c['disp'] != 'none' for c in ns['cards']) and min(ns['reveals']) > 0.95
        check(S, f'{tag} 无 JS 时内容完整可读不溢出', ok, {'sw': ns['sw'], 'iw': ns['iw'], 'minReveal': min(ns['reveals']), 'card0': ns['cards'][0], 'stage': ns['stage'], 'hiddenViews': ns['hiddenPanels']})
        ctx.close()

# ---------------------------------------------------------------- H. global content audit
def test_global(browser):
    S = 'global'
    ctx, pg, errs = open_page(browser, 1440, 900)
    g = pg.evaluate('''() => {
      const links = [...document.querySelectorAll('a[href]')].map(a => a.getAttribute('href'));
      const http = links.filter(h => /^https?:/i.test(h));
      const hosts = [...new Set(http.map(h => { try { return new URL(h).host; } catch(e) { return 'BAD:' + h; } }))];
      const badAnchors = links.filter(h => h.startsWith('#') && h.length > 1 && !document.querySelector(h));
      const extAssets = [...document.querySelectorAll('script[src], link[href^="http"], img[src^="http"], iframe, video[src], audio[src]')].length;
      const html = document.documentElement.outerHTML;
      return { nLinks: links.length, nHttp: http.length, hosts, badAnchors, extAssets, placeholders: (html.match(/\\{\\{[A-Z_0-9]+\\}\\}/g) || []).slice(0, 5), workbuddy: /workbuddy/i.test(html), title: document.title, lang: document.documentElement.lang, fav: !!document.querySelector('link[rel="icon"]'), desc: (document.querySelector('meta[name="description"]') || {}).content || '', scripts: document.querySelectorAll('script').length, styles: document.querySelectorAll('style').length };
    }''')
    allowed = {'github.com', 'modelscope.cn', 'www.modelscope.cn', 'ollama.com'}
    check(S, '所有外链仅指向已核对域名', all(h in allowed for h in g['hosts']), g['hosts'])
    check(S, '所有页内锚点均存在', len(g['badAnchors']) == 0, g['badAnchors'])
    check(S, '无外链脚本/图片/字体/iframe', g['extAssets'] == 0, g['extAssets'])
    check(S, '无未替换占位符与 WorkBuddy 残留', len(g['placeholders']) == 0 and (not g['workbuddy']), {'ph': g['placeholders'], 'wb': g['workbuddy']})
    check(S, '标题/描述/语言/favicon 完整', bool(g['title']) and len(g['desc']) > 20 and g['lang'] == 'zh-CN' and g['fav'], {'title': g['title'], 'desc': len(g['desc'])})
    # exact verified URLs present
    want = [
      'https://github.com/ollamax/ollamax',
      'https://github.com/ollamax/ollamax/releases/tag/v0.0.0.1-beta1',
      'https://github.com/ollamax/ollamax/releases/download/v0.0.0.1-beta1/OllamaxSetup.exe',
      'https://github.com/ollamax/ollamax/releases/download/v0.0.0.1-beta1/SHA256SUMS.txt',
      'https://github.com/ollamax/ollamax/releases/download/v0.0.0.1-beta1/sbom.cyclonedx.json'
    ]
    hrefs = pg.evaluate("() => [...document.querySelectorAll('a[href]')].map(a => a.getAttribute('href'))")
    miss = [u for u in want if u not in hrefs]
    check(S, '关键链接与已核对 HTTP 200 地址一致', len(miss) == 0, miss)
    check(S, 'SHA-256 与版本信息一致', 'a6ee08691969597a74b42f3d70d0303c20571fb99b528bc69b34f7470675e464' in pg.content() and 'v0.0.0.1-beta1' in pg.content() and '26,780,714' in pg.content(), '')
    # active view only one on load
    v0 = pg.evaluate("() => ({ active: [...document.querySelectorAll('.wb-view')].filter(v => !v.hidden).map(v => v.id), total: document.querySelectorAll('.wb-view').length })")
    check(S, '初始仅展示对话视图', v0['active'] == ['wb-chat'] and v0['total'] == 4, v0)
    assert_clean(S, '1440x900', errs)
    ctx.close()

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
    with sync_playwright() as pw:
        b = pw.chromium.launch(executable_path=(os.environ.get('OLLAMAX_CHROMIUM') or '/usr/local/bin/chromium'), args=['--no-sandbox'])
        mobile_vps = [(900, 800), (768, 1024), (640, 800), (390, 844), (360, 800), (320, 568), (280, 653), (844, 390), (667, 375), (568, 320)] if not quick else [(900, 800), (390, 844), (320, 568), (568, 320)]
        flyout_vps = [(1440, 900), (1280, 800), (1101, 800), (1024, 768), (901, 800)] if not quick else [(1440, 900), (901, 800)]
        wb_geo = [(1440, 900), (1024, 768), (900, 800), (768, 1024), (640, 800), (430, 932), (390, 844), (375, 667), (360, 800), (320, 568), (844, 390), (667, 375), (568, 320)]
        wb_full = [(1440, 900), (900, 800), (640, 800), (390, 844), (320, 568), (844, 390), (568, 320)] if not quick else [(390, 844), (320, 568)]
        m_vps = [(1440, 900), (1101, 800), (1100, 800), (900, 800), (768, 1024), (721, 900), (720, 900), (640, 800), (430, 932), (390, 844), (360, 800), (320, 568), (280, 653), (844, 390), (568, 320)] if not quick else [(1440, 900), (1100, 800), (720, 900), (390, 844), (320, 568)]
        m_act = [(1440, 900), (900, 800), (640, 800), (390, 844), (320, 568), (568, 320)] if not quick else [(390, 844), (320, 568)]
        misc_vps = [(1440, 900), (900, 800), (640, 800), (390, 844), (360, 800), (320, 568)] if not quick else [(1440, 900), (390, 844)]
        if not only or only == 'mobile-menu': print('=== B mobile menu ===', flush=True); test_mobile_menu(b, shard_list(mobile_vps))
        if not only or only == 'desktop-flyout': print('=== C desktop flyout ===', flush=True); test_flyouts(b, flyout_vps)
        if not only or only == 'workbench': print('=== D workbench ===', flush=True); test_workbench(b, shard_list(wb_geo), shard_list(wb_full))
        if not only or only == 'manifesto': print('=== E manifesto ===', flush=True); test_manifesto(b, shard_list(m_vps), shard_list(m_act))
        if not only or only == 'misc': print('=== F misc ===', flush=True); test_misc(b, misc_vps)
        if not only or only == 'modes': print('=== G modes ===', flush=True); test_modes(b)
        if not only or only == 'global': print('=== H global ===', flush=True); test_global(b)
        b.close()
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