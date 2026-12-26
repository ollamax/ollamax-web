(function () {
  'use strict';
  if (typeof window === "undefined") return;
  var __nsReg = Object.create(null);
  function __req(k) { if (!__nsReg[k]) throw new Error("Missing bundled module: " + k); return __nsReg[k]; }
  // ---- module: modules/theme-i18n/logic.mjs ----
  __nsReg["modules/theme-i18n/logic.mjs"] = (function () {
    /**
     * Pure theme & language resolution (shared by browser i18n.js and Node unit tests).
     */
    function normalizeThemeMode(m) {
      return m === 'light' || m === 'dark' || m === 'system' ? m : 'system';
    }
    
    function resolveTheme(mode, systemPrefersDark) {
      const m = normalizeThemeMode(mode);
      return m === 'system' ? (systemPrefersDark ? 'dark' : 'light') : m;
    }
    
    function normalizeLangMode(m) {
      return m === 'zh' || m === 'en' || m === 'system' ? m : 'system';
    }
    
    function detectLangFromNavigator(navLike) {
      const nav = navLike || {};
      const n = (nav.languages && nav.languages[0]) || nav.language || 'zh';
      return String(n).toLowerCase().indexOf('zh') === 0 ? 'zh' : 'en';
    }
    
    function resolveLang(mode, detectedLang) {
      const m = normalizeLangMode(mode);
      if (m === 'zh' || m === 'en') return m;
      return detectedLang === 'en' ? 'en' : 'zh';
    }
    
    function resolveLangFromContext(mode, navLike) {
      return resolveLang(mode, detectLangFromNavigator(navLike));
    }
    return { normalizeThemeMode: normalizeThemeMode, resolveTheme: resolveTheme, normalizeLangMode: normalizeLangMode, detectLangFromNavigator: detectLangFromNavigator, resolveLang: resolveLang, resolveLangFromContext: resolveLangFromContext };
  })();
  window.OllamaxThemeI18nLogic = {
    normalizeThemeMode: __req("modules/theme-i18n/logic.mjs").normalizeThemeMode,
    resolveTheme: __req("modules/theme-i18n/logic.mjs").resolveTheme,
    normalizeLangMode: __req("modules/theme-i18n/logic.mjs").normalizeLangMode,
    detectLangFromNavigator: __req("modules/theme-i18n/logic.mjs").detectLangFromNavigator,
    resolveLang: __req("modules/theme-i18n/logic.mjs").resolveLang,
    resolveLangFromContext: __req("modules/theme-i18n/logic.mjs").resolveLangFromContext
  };
})();
;
(function () {
  'use strict';
  if (typeof window === "undefined") return;
  var __nsReg = Object.create(null);
  function __req(k) { if (!__nsReg[k]) throw new Error("Missing bundled module: " + k); return __nsReg[k]; }
  // ---- module: modules/guard/logic.mjs ----
  __nsReg["modules/guard/logic.mjs"] = (function () {
    /**
     * Pure build-fingerprint guard logic (FSM decisions, beacon validation, cache preflight).
     * Executed by Node unit/fuzz tests AND by browser version_guard.js via window.OllamaxGuardLogic.
     */
    
    const GUARD_BUILD_ID_MIN_LEN = 6;
    
    const GUARD_STATUSES = ['idle', 'checking', 'latest', 'ready', 'pending-edge', 'offline', 'error'];
    
    function isValidBuildId(id) {
      return typeof id === 'string' && id.length >= GUARD_BUILD_ID_MIN_LEN;
    }
    
    function buildBeaconUrl(locationHref, nowMs) {
      const now = typeof nowMs === 'number' ? nowMs : Date.now();
      const u = new URL('version.json', locationHref);
      const cur = new URL(locationHref);
      cur.searchParams.forEach((v, k) => {
        if (k !== 'v' && k !== '_t') u.searchParams.set(k, v);
      });
      u.searchParams.set('_t', String(now));
      return u.href;
    }
    
    function parseBeaconText(txt) {
      if (typeof txt !== 'string') throw new Error('beacon not text');
      const s = txt.replace(/^\s+/, '');
      if (s.charAt(0) !== '{') throw new Error('beacon not json');
      let data;
      try {
        data = JSON.parse(s);
      } catch (_) {
        throw new Error('bad beacon json');
      }
      if (!data || typeof data !== 'object' || !isValidBuildId(data.buildId)) {
        throw new Error('bad beacon schema');
      }
      return data.buildId;
    }
    
    function stripHtmlComments(htmlText) {
      return String(htmlText || '').replace(/<!--[\s\S]*?-->/g, '');
    }
    
    function resolveBeaconBuildId(data, pageKey) {
      if (!data || typeof data !== 'object') return null;
      if (pageKey && data.pages && typeof data.pages === 'object') {
        const p = data.pages[pageKey];
        if (isValidBuildId(p)) return p;
      }
      return isValidBuildId(data.buildId) ? data.buildId : null;
    }
    
    function parseBeaconForPage(txt, pageKey) {
      parseBeaconText(txt);
      const data = JSON.parse(String(txt).replace(/^\s+/, ''));
      return resolveBeaconBuildId(data, pageKey);
    }
    
    function extractBuildIdFromHtml(htmlText) {
      if (typeof htmlText !== 'string' || !htmlText) return null;
      const clean = stripHtmlComments(htmlText);
      const tag = clean.match(/<html\b[^>]*>/i);
      if (!tag) return null;
      const attr = tag[0].match(/\bdata-build-id\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
      if (!attr) return null;
      const value = attr[1] !== undefined ? attr[1] : (attr[2] !== undefined ? attr[2] : attr[3]);
      return isValidBuildId(value) ? value : null;
    }
    
    function beginCheckStatus(currentStatus) {
      return currentStatus === 'ready' ? 'ready' : 'checking';
    }
    
    function classifyServerBeacon(opts) {
      const localBuildId = opts.localBuildId;
      const serverId = opts.serverId;
      const currentStatus = opts.currentStatus;
      const currentServerBuildId = opts.currentServerBuildId;
      if (serverId === localBuildId && currentStatus !== 'ready') {
        return { nextStatus: 'latest', serverBuildId: serverId, shouldPrefetch: false, clearPrefetchedKey: false };
      }
      if (currentStatus === 'ready' && (serverId === localBuildId || serverId === currentServerBuildId)) {
        if (serverId === localBuildId) {
          return { nextStatus: 'latest', serverBuildId: serverId, shouldPrefetch: false, clearPrefetchedKey: true };
        }
        return { nextStatus: 'ready', serverBuildId: serverId, shouldPrefetch: false, clearPrefetchedKey: false };
      }
      return { nextStatus: currentStatus, serverBuildId: serverId, shouldPrefetch: true, clearPrefetchedKey: false };
    }
    
    function classifyPrefetchedBuild(opts) {
      const localBuildId = opts.localBuildId;
      const expectedId = opts.expectedId;
      const rawFoundId = opts.foundId;
      const foundId = isValidBuildId(rawFoundId) ? rawFoundId : null;
      const prevServerBuildId = opts.prevServerBuildId || null;
    
      if (foundId && foundId !== localBuildId && (!expectedId || foundId === expectedId)) {
        return { status: 'ready', serverBuildId: foundId, ready: true, storeReadyKey: foundId, removeReadyKey: false };
      }
      const serverBuildId = (expectedId && expectedId !== localBuildId) ? expectedId : (foundId || prevServerBuildId);
      const status = (expectedId && expectedId !== localBuildId) ? 'pending-edge' : (foundId === localBuildId ? 'latest' : 'pending-edge');
      return { status, serverBuildId, ready: false, storeReadyKey: null, removeReadyKey: false };
    }
    
    function restoreInitialReadyState(localBuildId, persistedReadyId) {
      if (!persistedReadyId) return { status: null, serverBuildId: null, removeKey: false };
      if (persistedReadyId === localBuildId) return { status: null, serverBuildId: null, removeKey: true };
      if (isValidBuildId(persistedReadyId)) return { status: 'ready', serverBuildId: persistedReadyId, removeKey: false };
      return { status: null, serverBuildId: null, removeKey: true };
    }
    
    function classifyErrorStatus(currentStatus, online) {
      const status = currentStatus === 'ready' ? 'ready' : (online === false ? 'offline' : 'error');
      return { status };
    }
    return { GUARD_BUILD_ID_MIN_LEN: GUARD_BUILD_ID_MIN_LEN, GUARD_STATUSES: GUARD_STATUSES, isValidBuildId: isValidBuildId, buildBeaconUrl: buildBeaconUrl, parseBeaconText: parseBeaconText, stripHtmlComments: stripHtmlComments, resolveBeaconBuildId: resolveBeaconBuildId, parseBeaconForPage: parseBeaconForPage, extractBuildIdFromHtml: extractBuildIdFromHtml, beginCheckStatus: beginCheckStatus, classifyServerBeacon: classifyServerBeacon, classifyPrefetchedBuild: classifyPrefetchedBuild, restoreInitialReadyState: restoreInitialReadyState, classifyErrorStatus: classifyErrorStatus };
  })();
  window.OllamaxGuardLogic = {
    GUARD_BUILD_ID_MIN_LEN: __req("modules/guard/logic.mjs").GUARD_BUILD_ID_MIN_LEN,
    GUARD_STATUSES: __req("modules/guard/logic.mjs").GUARD_STATUSES,
    isValidBuildId: __req("modules/guard/logic.mjs").isValidBuildId,
    buildBeaconUrl: __req("modules/guard/logic.mjs").buildBeaconUrl,
    parseBeaconText: __req("modules/guard/logic.mjs").parseBeaconText,
    stripHtmlComments: __req("modules/guard/logic.mjs").stripHtmlComments,
    resolveBeaconBuildId: __req("modules/guard/logic.mjs").resolveBeaconBuildId,
    parseBeaconForPage: __req("modules/guard/logic.mjs").parseBeaconForPage,
    extractBuildIdFromHtml: __req("modules/guard/logic.mjs").extractBuildIdFromHtml,
    beginCheckStatus: __req("modules/guard/logic.mjs").beginCheckStatus,
    classifyServerBeacon: __req("modules/guard/logic.mjs").classifyServerBeacon,
    classifyPrefetchedBuild: __req("modules/guard/logic.mjs").classifyPrefetchedBuild,
    restoreInitialReadyState: __req("modules/guard/logic.mjs").restoreInitialReadyState,
    classifyErrorStatus: __req("modules/guard/logic.mjs").classifyErrorStatus
  };
})();
;
/* Ollamax global theme & i18n controller (ES5, single source of truth) */
(function () {
  'use strict';
  var root = document.documentElement;
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) {} }

  /* ---------- Theme: light | dark | system ---------- */
  var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function logic() { return window.OllamaxThemeI18nLogic || null; }
  function validTheme(m) { var L = logic(); return L ? L.normalizeThemeMode(m) : (m === 'light' || m === 'dark' || m === 'system' ? m : 'system'); }
  function effTheme(mode) { var L = logic(); return L ? L.resolveTheme(mode, !!(mq && mq.matches)) : (mode === 'system' ? (mq && mq.matches ? 'dark' : 'light') : mode); }
  function paintTheme(mode, persist) {
    mode = validTheme(mode);
    var eff = effTheme(mode);
    root.setAttribute('data-theme', eff);
    root.setAttribute('data-theme-mode', mode);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', eff === 'dark' ? '#14120f' : '#f7f6f4');
    if (persist) lsSet('ollamax-theme', mode);
    window.dispatchEvent(new CustomEvent('ollamax:themechange', { detail: { mode: mode, theme: eff } }));
  }
  window.OllamaxTheme = {
    getMode: function () { return root.getAttribute('data-theme-mode') || validTheme(lsGet('ollamax-theme')); },
    getTheme: function () { return root.getAttribute('data-theme') || 'light'; },
    set: function (mode) { paintTheme(mode, true); },
    reset: function () { lsDel('ollamax-theme'); paintTheme('system', false); },
    toggle: function () { paintTheme(this.getTheme() === 'dark' ? 'light' : 'dark', true); }
  };
  if (mq) {
    var onMq = function () { if (window.OllamaxTheme.getMode() === 'system') paintTheme('system', false); };
    if (mq.addEventListener) mq.addEventListener('change', onMq);
    else if (mq.addListener) mq.addListener(onMq);
  }
  paintTheme(lsGet('ollamax-theme') || 'system', false);

  /* ---------- Language: zh | en (mode: system | zh | en) ---------- */
  function detectLang() { var L = logic(); if (L) return L.detectLangFromNavigator(navigator); var n = (navigator.languages && navigator.languages[0]) || navigator.language || 'zh'; return String(n).toLowerCase().indexOf('zh') === 0 ? 'zh' : 'en'; }
  function validMode(m) { var L = logic(); return L ? L.normalizeLangMode(m) : (m === 'zh' || m === 'en' || m === 'system' ? m : 'system'); }
  function skipEl(el) { return !!(el.closest && el.closest('[data-nolang]')); }

  function applyLang(lang) {
    lang = lang === 'en' ? 'en' : 'zh';
    I18n.lang = lang;
    root.setAttribute('lang', lang === 'zh' ? 'zh-CN' : 'en');
    root.setAttribute('data-lang', lang);

    document.querySelectorAll('[data-zh]').forEach(function (el) {
      if (skipEl(el)) return;
      var v = el.getAttribute(lang === 'zh' ? 'data-zh' : 'data-en');
      if (v === null) return;
      if (el.tagName === 'META') el.setAttribute('content', v);
      else el.textContent = v;
    });
    document.querySelectorAll('[data-ph-zh]').forEach(function (el) {
      if (!skipEl(el)) el.setAttribute('placeholder', el.getAttribute(lang === 'zh' ? 'data-ph-zh' : 'data-ph-en') || '');
    });
    document.querySelectorAll('[data-aria-zh]').forEach(function (el) {
      if (!skipEl(el)) el.setAttribute('aria-label', el.getAttribute(lang === 'zh' ? 'data-aria-zh' : 'data-aria-en') || '');
    });
    document.querySelectorAll('[data-title-zh]').forEach(function (el) {
      if (!skipEl(el)) el.setAttribute('title', el.getAttribute(lang === 'zh' ? 'data-title-zh' : 'data-title-en') || '');
    });

    if (window.OllamaxSyncMockLang) {
      try { window.OllamaxSyncMockLang(lang); } catch (e) {}
    }
    document.dispatchEvent(new CustomEvent('ollamax:langchange', { detail: { lang: lang, mode: I18n.mode } }));
  }

  var I18n = {
    lang: 'zh',
    mode: 'system',
    detect: detectLang,
    t: function (zh, en) { return this.lang === 'zh' ? zh : en; },
    apply: applyLang,
    set: function (mode) {
      this.mode = validMode(mode);
      lsSet('ollamax-lang', this.mode);
      var lang = this.mode === 'system' ? detectLang() : this.mode;
      applyLang(lang);
    },
    reset: function () { lsDel('ollamax-lang'); this.mode = 'system'; this.set('system'); lsDel('ollamax-lang'); }
  };
  window.OllamaxI18n = I18n;
  I18n.mode = validMode(lsGet('ollamax-lang') || 'system');
  I18n.lang = I18n.mode === 'system' ? detectLang() : I18n.mode;
  applyLang(I18n.lang);
})();

;
(function () {
  'use strict';

  var root = document.documentElement;
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var reduceTransp = window.matchMedia && window.matchMedia('(prefers-reduced-transparency: reduce)').matches;
  var NAV_H = 50;

  function $(s, ctx) { return (ctx || document).querySelector(s); }
  function $$(s, ctx) { return Array.prototype.slice.call((ctx || document).querySelectorAll(s)); }

  /* ==========================================================
     1. Liquid Glass — SDF + Snell refraction optics (Chromium)
     Progressive layer: falls back to frosted blur elsewhere.
     ========================================================== */
  var LG = (function () {
    var canRefract = false;
    try {
      var ua = navigator.userAgent || '';
      var isChromium = /Chrome|Chromium|Edg|OPR/.test(ua) && !/Firefox/.test(ua);
      canRefract = isChromium && !reduceTransp && location.protocol !== 'file:' && typeof CSS !== 'undefined' && CSS.supports && CSS.supports('backdrop-filter', 'url(#lg-probe)');
    } catch (e) { canRefract = false; }

    if (canRefract) root.classList.add('lg-optics');
    var svgNS = 'http://www.w3.org/2000/svg';
    var defsRoot = null;
    var counter = 0;
    var registry = [];

    function ensureDefs() {
      if (defsRoot) return;
      var svg = document.createElementNS(svgNS, 'svg');
      svg.setAttribute('width', '120');
      svg.setAttribute('height', '120');
      svg.setAttribute('aria-hidden', 'true');
      svg.style.cssText = 'position:fixed;left:-500px;top:-500px;pointer-events:none';
      defsRoot = svg;
      document.body.appendChild(svg);
    }

    // Compute SDF refraction map: flat clear center, Snell-curved convex bevel at rim
    function makeMapDataURL(W, H, radius, bezel, maxShiftPx) {
      W = Math.max(4, Math.round(W));
      H = Math.max(4, Math.round(H));
      var canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      var ctx = canvas.getContext('2d');
      var img = ctx.createImageData(W, H);
      var data = img.data;
      var cx = W / 2, cy = H / 2;
      var hw = W / 2, hh = H / 2;
      var r = Math.min(radius, hw, hh);
      var ihw = Math.max(0, hw - r), ihh = Math.max(0, hh - r);

      function sd(x, y) {
        var qx = Math.abs(x - cx) - ihw;
        var qy = Math.abs(y - cy) - ihh;
        var mx = qx > 0 ? qx : 0, my = qy > 0 ? qy : 0;
        var m = qx > qy ? qx : qy;
        return Math.sqrt(mx * mx + my * my) + (m < 0 ? m : 0) - r;
      }

      var n = 1.5, k = 5.0;
      function snell(u) {
        var s = Math.pow(1 - u, 1.5) * k;
        var ti = Math.atan(s);
        var tt = Math.asin(Math.min(1, Math.sin(ti) / n));
        return Math.tan(ti - tt);
      }
      var maxB = snell(0) || 1;
      var filterScale = 2 * maxShiftPx;

      for (var y = 0; y < H; y++) {
        for (var x = 0; x < W; x++) {
          var d = sd(x + 0.5, y + 0.5);
          var inset = -d;
          var R = 128, G = 128, B = 0;
          if (inset > 0 && inset < bezel) {
            var u = inset / bezel;
            var b = snell(u) / maxB;
            var gx = sd(x + 1.5, y + 0.5) - sd(x - 0.5, y + 0.5);
            var gy = sd(x + 0.5, y + 1.5) - sd(x + 0.5, y - 0.5);
            var gl = Math.sqrt(gx * gx + gy * gy) || 1;
            var nx = gx / gl, ny = gy / gl;
            // Negative sign pulls samples inward -> convex magnifier
            R = Math.round(128 - nx * b * 127);
            G = Math.round(128 - ny * b * 127);
            B = Math.round(255 * (1 - u));
          }
          var idx = (y * W + x) * 4;
          data[idx] = R < 0 ? 0 : R > 255 ? 255 : R;
          data[idx + 1] = G < 0 ? 0 : G > 255 ? 255 : G;
          data[idx + 2] = B;
          data[idx + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
      return { url: canvas.toDataURL('image/png'), scale: filterScale };
    }

    function setupGlass(el) {
      if (el.dataset.lgInit === '1') return;
      el.dataset.lgInit = '1';

      // Wrap content in .lg-content and prepend optical layers
      var content = document.createElement('span');
      content.className = 'lg-content';
      while (el.firstChild) content.appendChild(el.firstChild);

      var blur = document.createElement('span');
      blur.className = 'lg-layer lg-blur';
      blur.setAttribute('aria-hidden', 'true');
      var lens = document.createElement('span');
      lens.className = 'lg-layer lg-lens';
      lens.setAttribute('aria-hidden', 'true');
      var spec = document.createElement('span');
      spec.className = 'lg-layer lg-spec';
      spec.setAttribute('aria-hidden', 'true');

      el.appendChild(lens);
      el.appendChild(blur);
      el.appendChild(spec);
      el.appendChild(content);
      el.classList.add('lg-enhanced');

      if (canRefract) {
        ensureDefs();
        var fid = 'lgf-' + (++counter);
        var filter = document.createElementNS(svgNS, 'filter');
        filter.setAttribute('id', fid);
        filter.setAttribute('filterUnits', 'userSpaceOnUse');
        filter.setAttribute('primitiveUnits', 'userSpaceOnUse');
        filter.setAttribute('x', '0');
        filter.setAttribute('y', '0');
        filter.setAttribute('color-interpolation-filters', 'sRGB');

        var feImg = document.createElementNS(svgNS, 'feImage');
        feImg.setAttribute('x', '0');
        feImg.setAttribute('y', '0');
        feImg.setAttribute('preserveAspectRatio', 'none');
        feImg.setAttribute('result', 'map');

        var feDisp = document.createElementNS(svgNS, 'feDisplacementMap');
        feDisp.setAttribute('in', 'SourceGraphic');
        feDisp.setAttribute('in2', 'map');
        feDisp.setAttribute('xChannelSelector', 'R');
        feDisp.setAttribute('yChannelSelector', 'G');

        filter.appendChild(feImg);
        filter.appendChild(feDisp);
        defsRoot.appendChild(filter);

        var state = { el: el, lens: lens, filter: filter, feImg: feImg, feDisp: feDisp, fid: fid, lastH: 0, cachedUrl: '', cachedScale: 20 };
        registry.push(state);

        var refresh = function () {
          var w = el.clientWidth, h = el.clientHeight;
          if (w < 4 || h < 4) return;
          var cs = getComputedStyle(el);
          var rad = parseFloat(cs.borderTopLeftRadius) || (h / 2);
          if (Math.abs(h - state.lastH) < 1 || !state.cachedUrl) {
            // Regenerate optical map only if height (curvature radius) changes
            var bezel = Math.min(h * 0.27, 15);
            var maxShift = Math.min(bezel * 0.62, 9.5);
            var res = makeMapDataURL(Math.round(w), Math.round(h), rad, bezel, maxShift);
            state.cachedUrl = res.url;
            state.cachedScale = res.scale;
            state.lastH = h;
            feImg.setAttribute('href', state.cachedUrl);
            feDisp.setAttribute('scale', String(state.cachedScale));
          } else {
            // Width changed: stretch cached map attributes to fill element (alpha=255 everywhere, 0 canvas cost)
          }
          // userSpaceOnUse: filter subregion & feImage must cover full element in CSS pixels
          feImg.setAttribute('x', '0');
          feImg.setAttribute('y', '0');
          feImg.setAttribute('width', String(Math.round(w)));
          feImg.setAttribute('height', String(Math.round(h)));
          filter.setAttribute('x', '0');
          filter.setAttribute('y', '0');
          filter.setAttribute('width', String(Math.round(w)));
          filter.setAttribute('height', String(Math.round(h)));
          var docBase = location.href.split('#')[0]; lens.style.backdropFilter = 'url(' + docBase + '#' + fid + ')';
          lens.style.webkitBackdropFilter = 'url(' + docBase + '#' + fid + ')';
          lens.classList.add('is-ready');
        };

        // Delay initial paint slightly so layout settles
        requestAnimationFrame(refresh);
        setTimeout(refresh, 250);

        if (typeof ResizeObserver !== 'undefined') {
          var ro = new ResizeObserver(function () { refresh(); });
          ro.observe(el);
        } else {
          window.addEventListener('resize', refresh);
        }
      }

      // Pointer-reactive specular highlight
      el.addEventListener('pointermove', function (e) {
        var r = el.getBoundingClientRect();
        if (!r.width || !r.height) return;
        var px = ((e.clientX - r.left) / r.width) * 100;
        var py = ((e.clientY - r.top) / r.height) * 100;
        el.style.setProperty('--mx', px.toFixed(1) + '%');
        el.style.setProperty('--my', py.toFixed(1) + '%');
      });
      el.addEventListener('pointerleave', function () {
        el.style.setProperty('--mx', '25%');
        el.style.setProperty('--my', '0%');
      });
    }

    $$('.lg').forEach(setupGlass);
    return { canRefract: canRefract, init: setupGlass };
  })();

  /* ==========================================================
     2. Theme Toggle (delegates to global OllamaxTheme)
     ========================================================== */
  var themeBtn = $('#themeBtn');
  if (themeBtn) {
    themeBtn.addEventListener('click', function () {
      if (window.OllamaxTheme) window.OllamaxTheme.toggle();
      else {
        var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
        root.setAttribute('data-theme', next);
        try { localStorage.setItem('ollamax-theme', next); } catch (e) {}
      }
    });
  }

  /* ==========================================================
     3. Apple-style Mega Flyout & Frosted Curtain + Mobile Menu
     ========================================================== */
  var gnav = $('#gnav');
  var flyoutsBox = $('#gnavFlyouts');
  var curtain = $('#gnavCurtain');
  var mobileMenuBtn = $('#mobileMenuBtn');
  var flyoutTriggers = $$('[data-flyout]', gnav);
  var panels = $$('.gnav-panel', gnav);
  var activeFlyout = null;
  var closeTimer = null;
  var mobileOpen = false;
  var suppressFocusOpen = false;

  function clearCloseTimer() { if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; } }

  function setFlyoutTriggersState(key) {
    flyoutTriggers.forEach(function (btn) {
      btn.setAttribute('aria-expanded', btn.getAttribute('data-flyout') === key ? 'true' : 'false');
    });
  }

  function openFlyout(key) {
    if (window.innerWidth <= 900) return;
    var target = $('#fp-' + key);
    if (!target) return;

    if (mobileOpen) closeMobileMenu();
    clearCloseTimer();

    var wasOpen = gnav.classList.contains('flyout-open') && activeFlyout !== null;

    panels.forEach(function (p) {
      var isT = p === target;
      p.classList.toggle('active', isT);
      if (isT) {
        p.classList.remove('anim-in');
        void p.offsetWidth; // restart stagger cascade
        p.classList.add('anim-in');
      } else {
        p.classList.remove('anim-in');
      }
    });

    // Measure target panel natural height (position:absolute with visibility:hidden still has layout box)
    var h = target.offsetHeight;
    if (wasOpen) {
      if (flyoutsBox) flyoutsBox.style.height = h + 'px';
    } else {
      if (flyoutsBox) flyoutsBox.style.transition = 'none';
      if (flyoutsBox) flyoutsBox.style.height = '0px';
      if (flyoutsBox) void flyoutsBox.offsetHeight;
      if (flyoutsBox) flyoutsBox.style.transition = '';
      if (flyoutsBox) flyoutsBox.style.height = h + 'px';
    }

    gnav.classList.add('flyout-open');
    curtain.classList.add('open');
    setFlyoutTriggersState(key);
    activeFlyout = key;
  }

  function closeFlyout(immediateFocus) {
    if (!gnav.classList.contains('flyout-open')) return;
    var prevKey = activeFlyout;
    clearCloseTimer();
    gnav.classList.remove('flyout-open');
    if (!mobileOpen) curtain.classList.remove('open');
    if (flyoutsBox) flyoutsBox.style.height = '0px';
    setFlyoutTriggersState(null);
    activeFlyout = null;

    var seq = (closeFlyout._seq = (closeFlyout._seq || 0) + 1);
    setTimeout(function () {
      if (closeFlyout._seq === seq && !gnav.classList.contains('flyout-open')) {
        panels.forEach(function (p) { p.classList.remove('active', 'anim-in'); });
      }
    }, 360);

    if (immediateFocus && prevKey) {
      var btn = $('[data-flyout="' + prevKey + '"]');
      if (btn) {
        suppressFocusOpen = true;
        btn.focus();
        suppressFocusOpen = false;
      }
    }
  }

  flyoutTriggers.forEach(function (btn) {
    var key = btn.getAttribute('data-flyout');
    btn.addEventListener('mouseenter', function () {
      clearCloseTimer();
      if (window.innerWidth > 900 && !gnav.classList.contains('mobile-open')) openFlyout(key);
    });
    btn.addEventListener('focus', function () {
      if (suppressFocusOpen) return;
      if (window.innerWidth > 900) openFlyout(key);
    });
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      openFlyout(key);
    });
  });

  $$('.gnav-links a.gnav-link').forEach(function (a) {
    a.addEventListener('mouseenter', function () { if (gnav.classList.contains('flyout-open')) closeFlyout(false); });
    a.addEventListener('focus', function () { if (gnav.classList.contains('flyout-open')) closeFlyout(false); });
  });

  gnav.addEventListener('mouseenter', clearCloseTimer);
  gnav.addEventListener('mouseleave', function () {
    if (mobileOpen) return;
    clearCloseTimer();
    closeTimer = setTimeout(function () { closeFlyout(false); }, 170);
  });

  // Close flyout when keyboard focus leaves header completely
  gnav.addEventListener('focusout', function (e) {
    setTimeout(function () {
      if (!gnav.contains(document.activeElement) && gnav.classList.contains('flyout-open')) closeFlyout(false);
    }, 20);
  });

  if (curtain) curtain.addEventListener('click', function () {
    closeFlyout(false);
    if (mobileOpen) closeMobileMenu();
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      if (gnav.classList.contains('flyout-open')) closeFlyout(true);
      if (mobileOpen) closeMobileMenu(true);
    }
  });

  document.addEventListener('click', function (e) {
    if (!gnav.contains(e.target)) {
      if (gnav.classList.contains('flyout-open')) closeFlyout(false);
      if (mobileOpen) closeMobileMenu(false);
    }
  });

  function openMobileMenu() {
    closeFlyout(false);
    mobileOpen = true;
    gnav.classList.add('mobile-open');
    curtain.classList.add('open');
    if (mobileMenuBtn) { mobileMenuBtn.setAttribute('aria-expanded', 'true'); mobileMenuBtn.setAttribute('aria-label', pick('关闭菜单', 'Close menu')); }
    document.body.style.overflow = 'hidden';
  }
  function closeMobileMenu(focusBack) {
    if (!mobileOpen) return;
    mobileOpen = false;
    gnav.classList.remove('mobile-open');
    if (!gnav.classList.contains('flyout-open')) curtain.classList.remove('open');
    if (mobileMenuBtn) { mobileMenuBtn.setAttribute('aria-expanded', 'false'); mobileMenuBtn.setAttribute('aria-label', pick('打开菜单', 'Open menu')); }
    document.body.style.overflow = '';
    if (focusBack && mobileMenuBtn) mobileMenuBtn.focus();
  }

  if (mobileMenuBtn) {
    mobileMenuBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      if (mobileOpen) closeMobileMenu(false); else openMobileMenu();
    });
  }

  // Every link inside the mobile panel closes the menu; same-page anchors get a deterministic smooth scroll
  $$('#mobilePanel a').forEach(function (a) {
    a.addEventListener('click', function (e) {
      var u = null, target = null;
      try {
        u = new URL(a.getAttribute('href') || '', document.baseURI || location.href);
        if (u.hash && u.hash.length > 1 && u.hash.charAt(0) === '#') target = document.getElementById(decodeURIComponent(u.hash.slice(1)));
      } catch (err) { target = null; }
      if (mobileOpen) closeMobileMenu(false);
      if (!target) return; // cross-page navigation: let browser navigate natively
      e.preventDefault();
      try { history.pushState(null, '', u.hash); } catch (err2) { location.hash = u.hash; }
      var aborted = false;
      var onUser = function () { aborted = true; };
      window.addEventListener('wheel', onUser, { passive: true, once: true });
      window.addEventListener('touchstart', onUser, { passive: true, once: true });
      var calcY = function () {
        var navH = gnav ? gnav.getBoundingClientRect().height : 51;
        return target.getBoundingClientRect().top + window.pageYOffset - (navH + 19);
      };
      var doScroll = function () { window.scrollTo({ top: Math.max(0, calcY()), behavior: reduceMotion ? 'auto' : 'smooth' }); };
      requestAnimationFrame(function () { doScroll(); });
      setTimeout(function () {
        window.removeEventListener('wheel', onUser);
        window.removeEventListener('touchstart', onUser);
        if (!aborted && !document.hidden && Math.abs(target.getBoundingClientRect().top - ((gnav ? gnav.getBoundingClientRect().height : 51) + 19)) > 40) doScroll();
      }, reduceMotion ? 80 : 620);
    });
  });

  window.addEventListener('resize', function () {
    if (window.innerWidth > 900 && mobileOpen) closeMobileMenu(false);
    if (window.innerWidth <= 900 && gnav.classList.contains('flyout-open')) closeFlyout(false);
  });

  /* ==========================================================
     4. Hero Stage Tabs + Sliding Liquid Glass Thumb
     ========================================================== */
  var stageTabsBox = $('#stageTabs');
  var stageThumb = $('#stageThumb');
  var stageTabBtns = $$('.st-tab', stageTabsBox);
  var stageViews = $$('.wb-view', $('#wbWindow'));
  var currentViewKey = 'chat';

  function moveStageThumb(noAnim) {
    var btn = $('.st-tab[aria-selected="true"]', stageTabsBox);
    if (!btn || !stageThumb) return;
    if (noAnim) stageThumb.classList.add('no-anim');
    var segRect = stageTabsBox.getBoundingClientRect();
    var btnRect = btn.getBoundingClientRect();
    var cs = window.getComputedStyle(stageTabsBox);
    var bl = parseFloat(cs.borderLeftWidth) || 0;
    var bt = parseFloat(cs.borderTopWidth) || 0;
    var x = (btnRect.left - segRect.left) - bl;
    var y = (btnRect.top - segRect.top) - bt;
    stageThumb.style.left = '0px';
    stageThumb.style.top = y.toFixed(2) + 'px';
    stageThumb.style.height = btnRect.height.toFixed(2) + 'px';
    stageThumb.style.width = btnRect.width.toFixed(2) + 'px';
    stageThumb.style.transform = 'translate3d(' + x.toFixed(2) + 'px, 0px, 0px)';
    if (noAnim) {
      void stageThumb.offsetWidth;
      stageThumb.classList.remove('no-anim');
    }
  }

  function switchStageTab(key, opts) {
    opts = opts || {};
    currentViewKey = key;
    stageTabBtns.forEach(function (b) {
      var on = b.getAttribute('data-tab') === key;
      b.setAttribute('aria-selected', on ? 'true' : 'false');
      b.setAttribute('tabindex', on ? '0' : '-1');
      if (on && opts.focus) b.focus();
    });
    stageViews.forEach(function (v) {
      var on = v.id === 'wb-' + key;
      v.classList.toggle('active', on);
      v.hidden = !on;
    });
    moveStageThumb(!!opts.instantThumb);
  }

  stageTabBtns.forEach(function (b, idx) {
    b.addEventListener('click', function () { switchStageTab(b.getAttribute('data-tab')); });
    b.addEventListener('keydown', function (e) {
      var next = null;
      if (e.key === 'ArrowRight') next = (idx + 1) % stageTabBtns.length;
      else if (e.key === 'ArrowLeft') next = (idx - 1 + stageTabBtns.length) % stageTabBtns.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = stageTabBtns.length - 1;
      if (next !== null) {
        e.preventDefault();
        switchStageTab(stageTabBtns[next].getAttribute('data-tab'), { focus: true });
      }
    });
  });

  window.addEventListener('resize', function () { moveStageThumb(true); });
  if (typeof ResizeObserver !== 'undefined') {
    var segRO = new ResizeObserver(function () { moveStageThumb(true); });
    if (stageTabsBox) segRO.observe(stageTabsBox);
  }
  // Font/load settle pass
  requestAnimationFrame(function () { moveStageThumb(true); });
  setTimeout(function () { moveStageThumb(true); }, 300);

  window.OllamaxSwitchStage = switchStageTab;

  // Links that jump to hero and open specific tab
  $$('[data-open-view]').forEach(function (link) {
    link.addEventListener('click', function (e) {
      var key = link.getAttribute('data-open-view');
      if (!$('#stage')) {
        e.preventDefault();
        location.href = new URL('index.html?view=' + encodeURIComponent(key) + '#stage', document.baseURI || location.href).href;
        return;
      }
      e.preventDefault();
      closeFlyout(false);
      if (mobileOpen) closeMobileMenu(false);
      switchStageTab(key);
      var stage = $('#stage');
      if (stage) {
        var top = stage.getBoundingClientRect().top + window.pageYOffset - (NAV_H + 14);
        window.scrollTo({ top: Math.max(0, top), behavior: reduceMotion ? 'auto' : 'smooth' });
      }
    });
  });

  /* ==========================================================
     5. Mock Workbench State (i18n, models, chat, engine, store, API)
     ========================================================== */
  var mockLang = (document.documentElement.getAttribute('lang') || 'zh-CN').toLowerCase().indexOf('zh') === 0 ? 'zh' : 'en';
  function pick(zh, en) { return mockLang === 'zh' ? zh : en; }
  var storeRenderers = [];

  function renderArchDetail() {
    var box = $('#archDetail');
    if (box && archDetails && archDetails.length) box.innerHTML = mockLang === 'zh' ? archDetails[currentArch].zh : archDetails[currentArch].en;
  }

  function applyMockLang(lang) {
    mockLang = lang === 'en' ? 'en' : 'zh';
    var w = $('#wbWindow');
    if (w) {
      $$('[data-zh]', w).forEach(function (el) {
        if (el.closest('[data-nolang]')) return;
        var v = el.getAttribute(mockLang === 'zh' ? 'data-zh' : 'data-en');
        if (v !== null && v !== undefined) el.textContent = v;
      });
      $$('[data-ph-zh]', w).forEach(function (el) {
        el.placeholder = el.getAttribute(mockLang === 'zh' ? 'data-ph-zh' : 'data-ph-en') || '';
      });
    }
    var lz = $('#langZh'), le = $('#langEn');
    if (lz && le) {
      lz.classList.toggle('on', mockLang === 'zh'); lz.setAttribute('aria-pressed', mockLang === 'zh' ? 'true' : 'false');
      le.classList.toggle('on', mockLang === 'en'); le.setAttribute('aria-pressed', mockLang === 'en' ? 'true' : 'false');
    }
    if (mobileMenuBtn) mobileMenuBtn.setAttribute('aria-label', mobileMenuBtn.getAttribute('aria-expanded') === 'true' ? pick('关闭菜单', 'Close menu') : pick('打开菜单', 'Open menu'));
    renderEngineUI(false);
    renderStoreBanner();
    storeRenderers.forEach(function (fn) { fn(); });
    renderArchDetail();
    renderApiCode();
    updateMFilterHand();
  }
  window.OllamaxSyncMockLang = applyMockLang;

  if ($('#langZh')) $('#langZh').addEventListener('click', function () {
    if (window.OllamaxI18n) window.OllamaxI18n.set('zh'); else applyMockLang('zh');
  });
  if ($('#langEn')) $('#langEn').addEventListener('click', function () {
    if (window.OllamaxI18n) window.OllamaxI18n.set('en'); else applyMockLang('en');
  });

  // Model selection (both sidebar pills and chat-top chips)
  var currentModel = 'qwen2.5:7b';
  function ensureModelChip(model) {
    var wrap = $('.chat-top .model-pills');
    if (!wrap) return;
    var exists = $$('.mpill', wrap).some(function (b) { return b.getAttribute('data-model') === model; });
    if (!exists) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mpill';
      btn.setAttribute('data-model', model);
      btn.textContent = model;
      var tag = $('.tag', wrap);
      wrap.insertBefore(btn, tag || null);
      btn.addEventListener('click', function () { setModel(model); });
    }
  }
  function setModel(model) {
    currentModel = model;
    ensureModelChip(model);
    $$('#wbWindow .mpill[data-model]').forEach(function (b) {
      b.classList.toggle('on', b.getAttribute('data-model') === model);
    });
    renderApiCode();
  }
  $$('#wbWindow .mpill[data-model]').forEach(function (b) {
    b.addEventListener('click', function () { setModel(b.getAttribute('data-model')); });
  });

  // Sidebar session selection
  $$('.wb-session').forEach(function (s) {
    s.addEventListener('click', function () {
      $$('.wb-session').forEach(function (x) { x.classList.remove('on'); });
      s.classList.add('on');
    });
  });

  // Chat stream (escaped textContent, simulated local inference)
  var chatStream = $('#chatStream');
  function scrollChatBottom() { if (chatStream) chatStream.scrollTop = chatStream.scrollHeight; }
  function brandAvatarHTML() {
    var m = $('.brand-mark-holder');
    var svg = $('.wb-tb-logo svg');
    return svg ? '<svg viewBox="' + svg.getAttribute('viewBox') + '"><path d="' + svg.querySelector('path').getAttribute('d') + '" fill="currentColor"/></svg>' : '';
  }

  if ($('#newChatBtn')) {
    $('#newChatBtn').addEventListener('click', function () {
      if (!chatStream) return;
      chatStream.innerHTML = '';
      var welcome = document.createElement('div');
      welcome.className = 'msg msg-ai';
      welcome.innerHTML = '<div class="ai-ava">' + brandAvatarHTML() + '</div><div class="ai-body"><p></p><div class="ai-meta"><span>' + pick('本地会话已就绪', 'Local session ready') + '</span><span>·</span><span>' + pick('不上传对话内容', 'Zero telemetry on chats') + '</span></div></div>';
      welcome.querySelector('p').textContent = pick('新的本地对话已开启。模型正在你的机器上待命，想处理什么？', 'Fresh local session ready. The model is running on your machine — what should we work on?');
      chatStream.appendChild(welcome);
      scrollChatBottom();
      var inp = $('#chatInput'); if (inp) inp.focus();
    });
  }

  if ($('#chatForm')) {
    $('#chatForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var inp = $('#chatInput');
      var txt = inp ? inp.value.trim() : '';
      if (!txt) { if (inp) inp.focus(); return; }
      inp.value = '';

      var u = document.createElement('div');
      u.className = 'msg msg-user';
      u.textContent = txt;
      chatStream.appendChild(u);

      var ai = document.createElement('div');
      ai.className = 'msg msg-ai';
      ai.innerHTML = '<div class="ai-ava">' + brandAvatarHTML() + '</div><div class="ai-body"><p class="typing-p"></p><div class="ai-meta"><span>' + pick('正在本地推理…', 'Running locally…') + '</span></div></div>';
      var tp = ai.querySelector('.typing-p');
      tp.textContent = '…';
      chatStream.appendChild(ai);
      scrollChatBottom();

      var engineLabel = currentEngine === 'cuda' ? 'CUDA 12.4' : (currentEngine === 'custom' ? pick('自定义引擎', 'custom engine') : 'llama.cpp');
      setTimeout(function () {
        var short = txt.length > 32 ? txt.slice(0, 32) + '…' : txt;
        tp.textContent = pick(
          '已在本地用 ' + currentModel + ' 处理你的请求（通过 ' + engineLabel + ' 后端）。预览模式下我只做演示回复；装上 Ollamax 后，这里就会跑你的真实模型。',
          'Processed locally with ' + currentModel + ' via ' + engineLabel + '. This preview simulates inference — download Ollamax to run the real weights on your GPU.'
        );
        var meta = ai.querySelector('.ai-meta span');
        if (meta) meta.textContent = pick('本地生成完成 · 0.8 s · 42.1 tok/s', 'Generated locally · 0.8 s · 42.1 tok/s');
        scrollChatBottom();
      }, reduceMotion ? 60 : 680);
    });
  }

  // --- Engine Bay ---
  var currentEngine = 'official';
  var engMeta = {
    official: { shortZh: 'llama.cpp', shortEn: 'llama.cpp', stageZh: '本地推理 · llama.cpp', stageEn: 'Local · llama.cpp', perf: 'CPU · 8T', logName: 'llama.cpp (official)' },
    cuda: { shortZh: 'llama.cpp (CUDA)', shortEn: 'llama.cpp (CUDA)', stageZh: '本地推理 · CUDA 12.4', stageEn: 'Local · CUDA 12.4', perf: 'CUDA 12.4', logName: 'llama.cpp-cuda12.4' },
    custom: { shortZh: '魔改 llama.cpp', shortEn: 'Custom llama.cpp', stageZh: '本地推理 · 魔改引擎', stageEn: 'Local · custom engine', perf: 'CUSTOM ABI', logName: 'llama-ternary (custom)' }
  };

  function renderEngineUI(logIt) {
    var meta = engMeta[currentEngine];
    $$('#engSlots .eng-slot').forEach(function (slot) {
      var key = slot.getAttribute('data-eng');
      var isA = key === currentEngine;
      slot.classList.toggle('is-active', isA);
      var btn = $('.eng-btn', slot);
      var tag = $('.eng-tag', slot);
      if (btn) {
        btn.disabled = isA;
        var zhTxt = isA ? '当前使用' : (key === 'custom' ? '加载这个目录' : '切换到此引擎');
        var enTxt = isA ? 'In use' : (key === 'custom' ? 'Load this folder' : 'Use this engine');
        btn.setAttribute('data-zh', zhTxt);
        btn.setAttribute('data-en', enTxt);
        btn.textContent = pick(zhTxt, enTxt);
      }
      if (tag) {
        tag.className = isA ? 'tag tag-built eng-tag' : 'tag tag-plan eng-tag';
        var tZh = isA ? '使用中' : (key === 'custom' ? '自定义' : '可替换');
        var tEn = isA ? 'Active' : (key === 'custom' ? 'Custom' : 'Ready');
        tag.setAttribute('data-zh', tZh);
        tag.setAttribute('data-en', tEn);
        tag.textContent = pick(tZh, tEn);
      }
    });

    var side = $('#sideEngineName'); if (side) side.textContent = pick(meta.shortZh, meta.shortEn);
    var perf = $('#perfEngine'); if (perf) perf.textContent = meta.perf;
    var st = $('#stageStatusText'); if (st) st.textContent = pick(meta.stageZh, meta.stageEn);

    if (logIt) {
      var log = $('#engLog');
      if (log) {
        var row = document.createElement('div');
        var t = new Date().toTimeString().slice(0, 8);
        var slotInput = $('.eng-slot[data-eng="' + currentEngine + '"] .eng-path');
        var p = slotInput ? slotInput.value : 'built-in';
        row.textContent = '[' + t + '] engine loaded -> ' + meta.logName + ' (' + p + ')';
        log.appendChild(row);
        while (log.children.length > 4) log.removeChild(log.firstChild);
      }
    }
  }

  $$('[data-pick-eng]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      currentEngine = btn.getAttribute('data-pick-eng');
      renderEngineUI(true);
    });
  });

  var ctxSlider = $('#ctxSlider');
  function updateCtx() {
    if (!ctxSlider) return;
    var v = parseInt(ctxSlider.value, 10);
    var pct = ((v - 4096) / (131072 - 4096)) * 100;
    ctxSlider.style.setProperty('--fill', pct.toFixed(2) + '%');
    $('#ctxVal').textContent = v.toLocaleString('en-US') + ' tokens';
    var gb = (v / 32768) * 2.0;
    var ssd = $('#kvSsdSwitch').getAttribute('aria-checked') === 'true';
    $('#kvVal').textContent = (ssd ? 'SSD ' : 'VRAM ') + '≈ ' + gb.toFixed(1) + ' GB';
  }
  if (ctxSlider) ctxSlider.addEventListener('input', updateCtx);

  var kvSwitch = $('#kvSsdSwitch');
  if (kvSwitch) {
    kvSwitch.addEventListener('click', function () {
      var on = kvSwitch.getAttribute('aria-checked') === 'true';
      on = !on;
      kvSwitch.setAttribute('aria-checked', on ? 'true' : 'false');
      var note = $('#kvSsdNote');
      var zhN = on
        ? '蓝图预览已开启：KV 缓存驻留固态硬盘，显存只留给当前推理计算。'
        : '显存只留给推理计算，KV 缓存驻留固态硬盘。可在蓝图中查看这项手稿目标。';
      var enN = on
        ? 'Roadmap preview on: KV cache lives on SSD so VRAM stays dedicated to compute.'
        : 'VRAM stays focused on compute while KV cache moves to SSD (roadmap item).';
      note.setAttribute('data-zh', zhN);
      note.setAttribute('data-en', enN);
      note.textContent = pick(zhN, enN);
      updateCtx();
    });
  }
  updateCtx();

  // --- Model Store (search, source honesty, multi-thread & resume preview) ---
  function renderStoreBanner() {
    var chip = $('.src-chip.on');
    var src = chip ? chip.getAttribute('data-src') : 'ms';
    var banner = $('#storeBanner');
    if (!banner) return;
    banner.setAttribute('data-nolang', '');
    if (src === 'ms') {
      banner.classList.remove('show');
    } else {
      var names = { hf: 'Hugging Face', hfm: pick('HF 镜像', 'HF Mirror'), ollama: pick('Ollama 官方源', 'Ollama Official') };
      banner.textContent = pick(
        '「' + names[src] + '」属于手稿多源规划，Beta 1 尚未内置。切回「ModelScope 魔搭」即可体验模型下载。',
        '"' + names[src] + '" is a multi-source roadmap item and is not built into Beta 1 yet. Switch back to "ModelScope" to try model downloads.'
      );
      banner.classList.add('show');
    }
  }

  $$('.src-chip').forEach(function (chip) {
    chip.addEventListener('click', function () {
      $$('.src-chip').forEach(function (c) { c.classList.remove('on'); });
      chip.classList.add('on');
      renderStoreBanner();
    });
  });

  var storeSearch = $('#storeSearch');
  if (storeSearch) {
    storeSearch.addEventListener('input', function () {
      var q = storeSearch.value.trim().toLowerCase();
      $$('#modelList .model-row').forEach(function (row) {
        var hay = ((row.getAttribute('data-keywords') || '') + ' ' + row.textContent).toLowerCase();
        row.style.display = (!q || hay.indexOf(q) !== -1) ? '' : 'none';
      });
    });
  }

  $$('#modelList .model-row').forEach(function (row) {
    var btn = $('.mr-btn', row);
    var progBox = $('.dl-progress', row);
    var segs = $$('.dl-seg-bar', row);
    var pctEl = $('.dl-pct', row);
    var spdEl = $('.dl-speed', row);
    var stEl = $('.dl-state', row);
    var state = { p: 0, timer: null, mode: 'idle' }; // idle | running | paused | done
    var modelName = btn.getAttribute('data-dl-name');
    [btn, stEl, spdEl].forEach(function (el) { if (el) el.setAttribute('data-nolang', ''); });

    function render() {
      pctEl.textContent = Math.floor(state.p) + '%';
      segs.forEach(function (s, i) {
        var localP = Math.max(0, Math.min(100, state.p - i * 25) / 25);
        s.style.transform = 'scaleX(' + localP.toFixed(3) + ')';
      });
      btn.setAttribute('data-dl-state', state.mode);
      if (state.mode === 'running') {
        btn.textContent = pick('暂停', 'Pause');
        stEl.textContent = pick('多线程下载中', 'Multi-thread downloading');
      } else if (state.mode === 'paused') {
        btn.textContent = pick('继续', 'Resume');
        stEl.textContent = pick('断点已保存 · 可从 ' + Math.floor(state.p) + '% 继续', 'Resume saved · continue from ' + Math.floor(state.p) + '%');
      } else if (state.mode === 'done') {
        btn.textContent = pick('使用模型', 'Use model');
        stEl.textContent = pick('SHA-256 校验通过', 'SHA-256 verified');
        spdEl.textContent = pick('已缓存到本地模型目录', 'Cached in local models folder');
      } else {
        btn.textContent = pick('下载', 'Download');
      }
    }

    function tick() {
      state.p += 2.2 + Math.random() * 3.4;
      if (state.p >= 100) {
        state.p = 100;
        clearInterval(state.timer);
        state.timer = null;
        state.mode = 'done';
      } else {
        spdEl.textContent = (18.4 + Math.random() * 8.2).toFixed(1) + ' MB/s · ' + pick('4 线程', '4 threads');
      }
      render();
    }

    btn.addEventListener('click', function () {
      var activeSrc = $('.src-chip.on').getAttribute('data-src');
      if (activeSrc !== 'ms') {
        renderStoreBanner();
        return;
      }
      if (state.mode === 'idle') {
        progBox.classList.add('show');
        state.mode = 'running';
        render();
        state.timer = setInterval(tick, 150);
      } else if (state.mode === 'running') {
        clearInterval(state.timer); state.timer = null;
        state.mode = 'paused';
        render();
      } else if (state.mode === 'paused') {
        state.mode = 'running';
        render();
        state.timer = setInterval(tick, 150);
      } else if (state.mode === 'done') {
        setModel(modelName);
        switchStageTab('chat');
        var st = $('#stageStatusText');
        if (st) st.textContent = pick('已加载 ', 'Loaded ') + modelName;
      }
    });
    storeRenderers.push(render);
    render();
  });

  // --- Local API: key rule sk- + 13 chars, LAN toggle, client configs ---
  var keyTail = 'a7K9m2Xq4Lz8P';
  var currentCfg = 'openai';
  var lastPlainCfg = '';

  function generateKeyTail() {
    var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    var out = '';
    try {
      var arr = new Uint32Array(13);
      (window.crypto || window.msCrypto).getRandomValues(arr);
      for (var i = 0; i < 13; i++) out += chars[arr[i] % chars.length];
    } catch (e) {
      for (var j = 0; j < 13; j++) out += chars[Math.floor(Math.random() * chars.length)];
    }
    return out;
  }

  function esc(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

  function renderApiCode() {
    var hostEl = $('#apiHostText');
    if (!hostEl) return;
    var lanOn = $('#lanSwitch').getAttribute('aria-checked') === 'true';
    var host = lanOn ? '0.0.0.0' : '127.0.0.1';
    hostEl.textContent = host;
    var cfgHost = lanOn ? '192.168.1.88' : '127.0.0.1';
    var base = 'http://' + cfgHost + ':11434';
    var key = 'sk-' + keyTail;
    var model = currentModel;
    var html = '', plain = '', fname = '';

    if (currentCfg === 'openai') {
      fname = 'config.json';
      plain = JSON.stringify({ model: model, base_url: base + '/v1', api_key: key }, null, 2);
      html =
        '{\n' +
        '  <span class="tk-key">"model"</span>: <span class="tk-str">"' + esc(model) + '"</span>,\n' +
        '  <span class="tk-key">"base_url"</span>: <span class="tk-str">"' + esc(base + '/v1') + '"</span>,\n' +
        '  <span class="tk-key">"api_key"</span>: <span class="tk-str">"' + esc(key) + '"</span>\n' +
        '}';
    } else if (currentCfg === 'claude') {
      fname = 'claude-code.env';
      var c1 = pick('# 手稿规划：将 Claude Code 指向本地兼容端点', '# Roadmap target: point Claude Code at your local endpoint');
      var c2 = pick('# 若局域网开关打开，base url 可换成本机局域网 IP（示例 192.168.1.88）', '# When LAN is on, replace with your LAN IP (example 192.168.1.88)');
      plain = c1 + '\nexport ANTHROPIC_BASE_URL="' + base + '"\nexport ANTHROPIC_AUTH_TOKEN="' + key + '"\nexport ANTHROPIC_MODEL="' + model + '"\n' + c2 + '\n';
      html =
        '<span class="tk-cmt">' + esc(c1) + '</span>\n' +
        'export <span class="tk-key">ANTHROPIC_BASE_URL</span>=<span class="tk-str">"' + esc(base) + '"</span>\n' +
        'export <span class="tk-key">ANTHROPIC_AUTH_TOKEN</span>=<span class="tk-str">"' + esc(key) + '"</span>\n' +
        'export <span class="tk-key">ANTHROPIC_MODEL</span>=<span class="tk-str">"' + esc(model) + '"</span>\n' +
        '<span class="tk-cmt">' + esc(c2) + '</span>';
    } else if (currentCfg === 'codex') {
      fname = 'config.toml';
      plain = 'model = "' + model + '"\nmodel_provider = "ollamax-local"\n\n[model_providers.ollamax-local]\nname = "Ollamax Local"\nbase_url = "' + base + '/v1"\nenv_key = "OLLAMAX_API_KEY"\n# OLLAMAX_API_KEY="' + key + '"\n';
      html =
        'model = <span class="tk-str">"' + esc(model) + '"</span>\n' +
        'model_provider = <span class="tk-str">"ollamax-local"</span>\n\n' +
        '<span class="tk-kw">[model_providers.ollamax-local]</span>\n' +
        'name = <span class="tk-str">"Ollamax Local"</span>\n' +
        'base_url = <span class="tk-str">"' + esc(base + '/v1') + '"</span>\n' +
        'env_key = <span class="tk-str">"OLLAMAX_API_KEY"</span>\n' +
        '<span class="tk-cmt"># OLLAMAX_API_KEY="' + esc(key) + '"</span>';
    } else {
      fname = 'chat.sh';
      plain = 'curl ' + base + '/v1/chat/completions \\\n  -H "Content-Type: application/json" \\\n  -H "Authorization: Bearer ' + key + '" \\\n  -d \'{"model": "' + model + '", "messages": [{"role": "user", "content": "你好"}]}\'\n';
      html =
        '<span class="tk-kw">curl</span> ' + esc(base) + '/v1/chat/completions \\\n' +
        '  -H <span class="tk-str">"Content-Type: application/json"</span> \\\n' +
        '  -H <span class="tk-str">"Authorization: Bearer ' + esc(key) + '"</span> \\\n' +
        '  -d <span class="tk-str">\'{"model": "' + esc(model) + '", "messages": [{"role": "user", "content": "你好"}]}\'</span>';
    }

    $('#codeFileName').textContent = fname;
    $('#apiCodeBlock').innerHTML = html;
    lastPlainCfg = plain;
  }

  var keyTailEl = $('#apiKeyTail');
  function syncKeyTail() { if (keyTailEl) keyTailEl.textContent = keyTail; }
  syncKeyTail();

  if ($('#regenKeyBtn')) {
    $('#regenKeyBtn').addEventListener('click', function () {
      keyTail = generateKeyTail();
      syncKeyTail();
      renderApiCode();
    });
  }

  if ($('#lanSwitch')) {
    $('#lanSwitch').addEventListener('click', function () {
      var on = $('#lanSwitch').getAttribute('aria-checked') === 'true';
      $('#lanSwitch').setAttribute('aria-checked', on ? 'false' : 'true');
      renderApiCode();
    });
  }

  $$('.ctab[data-cfg]').forEach(function (t) {
    t.addEventListener('click', function () {
      currentCfg = t.getAttribute('data-cfg');
      $$('.ctab[data-cfg]').forEach(function (x) {
        var on = x === t;
        x.classList.toggle('on', on);
        x.setAttribute('aria-selected', on ? 'true' : 'false');
      });
      renderApiCode();
    });
  });

  // Universal clipboard helper with non-HTTPS fallback
  function copyText(text, btn, labelOverride) {
    function done() {
      if (!btn) return;
      var old = btn.getAttribute('data-old-label') || btn.textContent;
      if (!btn.getAttribute('data-old-label')) btn.setAttribute('data-old-label', old);
      btn.textContent = labelOverride || (mockLang === 'en' ? 'Copied ✓' : '已复制 ✓');
      btn.classList.add('copied');
      clearTimeout(btn._copyTimer);
      btn._copyTimer = setTimeout(function () {
        btn.textContent = btn.getAttribute('data-old-label');
        btn.removeAttribute('data-old-label');
        btn.classList.remove('copied');
      }, 1600);
    }
    function fallbackCopy() {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;left:-9999px;top:0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch (e) {}
      document.body.removeChild(ta);
      done();
    }
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(done, fallbackCopy);
    } else {
      fallbackCopy();
    }
  }

  if ($('#copyKeyBtn')) $('#copyKeyBtn').addEventListener('click', function () { copyText('sk-' + keyTail, $('#copyKeyBtn')); });
  if ($('#copyCfgBtn')) $('#copyCfgBtn').addEventListener('click', function () { copyText(lastPlainCfg, $('#copyCfgBtn')); });
  $$('[data-copy-target]').forEach(function (b) {
    b.addEventListener('click', function () {
      var el = document.getElementById(b.getAttribute('data-copy-target'));
      if (el) copyText(el.textContent.trim(), b, pick('已复制 ✓', 'Copied ✓'));
    });
  });

  renderApiCode();

  /* ==========================================================
     6. Engine Bus Architecture Diagram
     ========================================================== */
  var archDetails = [
    {
      zh: '<strong>官方 llama.cpp：</strong>默认加载的官方构建。稳定性优先，适合日常对话和大多数 GGUF 模型；想折腾时随时切到旁边的插槽。',
      en: '<strong>Official llama.cpp:</strong> The default upstream build. Prioritizes stability for everyday chat and most GGUF models — swap to a side slot whenever you want to experiment.'
    },
    {
      zh: '<strong>CUDA 显卡加速版：</strong>面向 NVIDIA GPU 编译的 llama.cpp 后端，把矩阵计算放到显卡上跑，大模型 token 生成更流畅。',
      en: '<strong>CUDA accelerated build:</strong> llama.cpp compiled for NVIDIA GPUs, running matrix math on the GPU for faster token generation on larger models.'
    },
    {
      zh: '<strong>Vulkan / 纯 CPU 后端：</strong>给 AMD、Intel 显卡或暂时没有独显的机器多一条路。接口层不变，只换下面的后端实现。',
      en: '<strong>Vulkan / CPU-only backend:</strong> Another path for AMD, Intel graphics or machines without a discrete GPU. Same interface layer, different backend underneath.'
    },
    {
      zh: '<strong>魔改与三元构建：</strong>社区自编译或支持三元量化的实验性 llama.cpp。只要遵循引擎接口约定，就能插进同一个槽位运行。',
      en: '<strong>Custom & ternary builds:</strong> Community-compiled or ternary-quantized experimental llama.cpp builds. Any build following the engine interface contract plugs into the same slot.'
    }
  ];
  var currentArch = 0;
  $$('#archTiles .arch-tile').forEach(function (tile) {
    tile.addEventListener('click', function () {
      currentArch = parseInt(tile.getAttribute('data-arch'), 10) || 0;
      $$('#archTiles .arch-tile').forEach(function (t) { t.classList.toggle('on', t === tile); });
      $$('#archStems i').forEach(function (s, idx) { s.classList.toggle('on', idx === currentArch); });
      renderArchDetail();
    });
  });

  /* ==========================================================
     7. Agent Trace Replay
     ========================================================== */
  var traceCard = $('#traceCard');
  var traceTimers = [];
  function clearTraceTimers() { traceTimers.forEach(function (t) { clearTimeout(t); }); traceTimers = []; }

  function runTrace() {
    if (!traceCard) return;
    clearTraceTimers();
    var steps = $$('.tstep', traceCard);
    steps.forEach(function (st, i) {
      st.classList.remove('done', 'active-step');
      var node = $('.tnode', st);
      if (node) node.textContent = String(i + 1);
    });
    traceCard.classList.add('run-mode');

    if (reduceMotion) {
      steps.forEach(function (st, i) {
        st.classList.add('done');
        var node = $('.tnode', st);
        if (node) node.innerHTML = '<svg width="13" height="13" aria-hidden="true"><use href="#i-check"/></svg>';
      });
      traceCard.classList.remove('run-mode');
      return;
    }

    steps.forEach(function (st, i) {
      traceTimers.push(setTimeout(function () {
        steps.forEach(function (s) { s.classList.remove('active-step'); });
        st.classList.add('done', 'active-step');
        var node = $('.tnode', st);
        if (node) node.innerHTML = '<svg width="13" height="13" aria-hidden="true"><use href="#i-check"/></svg>';
      }, 220 + i * 680));
    });
    traceTimers.push(setTimeout(function () {
      steps.forEach(function (s) { s.classList.remove('active-step'); });
      traceCard.classList.remove('run-mode');
    }, 220 + steps.length * 680 + 250));
  }

  if ($('#traceReplay')) $('#traceReplay').addEventListener('click', runTrace);

  /* ==========================================================
     8. Hash Disclosure & FAQ Accordion
     ========================================================== */
  var hashToggle = $('#hashToggle'), hashBody = $('#hashBody');
  function setHashOpen(open) {
    if (!hashToggle || !hashBody) return;
    hashToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    hashBody.classList.toggle('open', open);
  }
  if (hashToggle) hashToggle.addEventListener('click', function () {
    setHashOpen(hashToggle.getAttribute('aria-expanded') !== 'true');
  });
  $$('[data-open-hash]').forEach(function (a) {
    a.addEventListener('click', function (e) {
      if (!$('#download')) return;
      e.preventDefault();
      closeFlyout(false);
      if (mobileOpen) closeMobileMenu(false);
      setHashOpen(true);
      var target = $('#download');
      if (target) {
        var top = target.getBoundingClientRect().top + window.pageYOffset - (NAV_H + 16);
        window.scrollTo({ top: top, behavior: reduceMotion ? 'auto' : 'smooth' });
      }
    });
  });

  var faqBtns = $$('.faq-q');
  function setFaq(btn, open) {
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    var panel = btn.nextElementSibling;
    if (!panel) return;
    if (open) panel.style.maxHeight = panel.scrollHeight + 'px';
    else panel.style.maxHeight = '0px';
  }
  faqBtns.forEach(function (btn) {
    btn.addEventListener('click', function () {
      var open = btn.getAttribute('aria-expanded') === 'true';
      faqBtns.forEach(function (b) { setFaq(b, false); });
      setFaq(btn, !open);
    });
  });
  window.addEventListener('resize', function () {
    faqBtns.forEach(function (b) {
      if (b.getAttribute('aria-expanded') === 'true') {
        var p = b.nextElementSibling;
        if (p) p.style.maxHeight = p.scrollHeight + 'px';
      }
    });
  });

  /* ==========================================================
     9. Scroll Reveal & Offscreen Animation Pause
     ========================================================== */
  if (!reduceMotion && typeof IntersectionObserver !== 'undefined') {
    root.classList.add('js-anim');
    var revealIO = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) {
          en.target.classList.add('in-view');
          if (en.target.closest('#manifesto')) en.target.classList.add('drawn');
          revealIO.unobserve(en.target);
        }
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -30px 0px' });
    $$('.reveal').forEach(function (el) { revealIO.observe(el); });

    var offIO = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) { en.target.classList.toggle('is-offscreen', !en.isIntersecting); });
    }, { threshold: 0.02 });
    ['#originBoard', '.hero-stage', '#manifesto'].forEach(function (sel) {
      var el = $(sel);
      if (el) offIO.observe(el);
    });

    var tracePlayed = false;
    if (traceCard) {
      var traceIO = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          if (en.isIntersecting && !tracePlayed) {
            tracePlayed = true;
            runTrace();
            traceIO.disconnect();
          }
        });
      }, { threshold: 0.35 });
      traceIO.observe(traceCard);
    }
  }

  // Initial state paint & thumb position after all DOM/layout settles
  /* ==========================================================
     Manifesto hand-drawn gallery — filter, SVG key & live links
     ========================================================== */
  $$('#manifesto .draw-scope').forEach(function (el) {
    if (!root.classList.contains('js-anim')) el.classList.add('drawn');
  });

  var mFilterBtns = $$('.m-filter-btn');
  var mCards = $$('.m-card', $('#manifesto'));
  var mFilterHand = $('#mFilterHand');
  var currentMFilter = 'all';
  var mFilterCopy = {
    all: ['六张手稿摊开看，成色标在右上角', 'Six hand-drawn notes, status marked top right'],
    beta: ['这三张已有现货打底，其余先压暗', 'Three backed by shipping builds; roadmap notes dimmed'],
    plan: ['这三张还在图纸上，我们不吹成现货', 'Three still on the blueprint — we never call them shipping']
  };
  function updateMFilterHand() {
    if (mFilterHand) mFilterHand.textContent = mockLang === 'zh' ? mFilterCopy[currentMFilter][0] : mFilterCopy[currentMFilter][1];
  }
  if (mFilterHand) mFilterHand.setAttribute('data-nolang', '');
  mFilterBtns.forEach(function (btn) {
    btn.addEventListener('click', function () {
      var f = btn.getAttribute('data-filter') || 'all';
      currentMFilter = f;
      mFilterBtns.forEach(function (b) {
        var on = b === btn;
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      mCards.forEach(function (c) {
        var st = c.getAttribute('data-mstate');
        var dim = (f === 'beta' && st === 'plan') || (f === 'plan' && st === 'mixed');
        c.classList.toggle('is-dimmed', dim);
      });
      updateMFilterHand();
    });
  });

  function flashTarget(el) {
    if (!el) return;
    el.classList.remove('spot-flash');
    void el.offsetWidth;
    el.classList.add('spot-flash');
  }
  function scrollPageToY(y) {
    window.scrollTo({ top: Math.max(0, y), behavior: reduceMotion ? 'auto' : 'smooth' });
  }
  function jumpToStage(key) {
    switchStageTab(key);
    var stage = $('#stage');
    if (!stage) return;
    var aborted = false;
    var onUser = function () { aborted = true; };
    window.addEventListener('wheel', onUser, { passive: true, once: true });
    window.addEventListener('touchstart', onUser, { passive: true, once: true });
    var targetY = function () { return stage.getBoundingClientRect().top + window.pageYOffset - (NAV_H + 14); };
    scrollPageToY(targetY());
    setTimeout(function () {
      window.removeEventListener('wheel', onUser);
      window.removeEventListener('touchstart', onUser);
      if (aborted || document.hidden || location.hash === '#settings') return;
      var nowTop = stage.getBoundingClientRect().top;
      if (Math.abs(nowTop - (NAV_H + 14)) > 16) scrollPageToY(targetY());
    }, reduceMotion ? 80 : 680);
  }

  function runTryAction(act) {
      var ownerPage = null, hashPart = '';
      if (act === 'lang-en' || act === 'engine' || act === 'key' || act === 'store') { ownerPage = 'index.html'; hashPart = '#stage'; }
      else if (act === 'trace') { ownerPage = 'blueprint.html'; hashPart = '#agent'; }
      else if (act === 'blueprint') { ownerPage = 'blueprint.html'; hashPart = '#blueprint'; }
      var targetReady = (hashPart === '#stage' && !!$('#stage')) || (hashPart === '#agent' && !!$('#traceCard')) || (hashPart === '#blueprint' && !!$('#blueprint'));
      if (ownerPage && !targetReady) {
        location.href = new URL(ownerPage + '?try=' + encodeURIComponent(act) + hashPart, document.baseURI || location.href).href;
        return;
      }
      if (act === 'lang-en') {
        if (window.OllamaxI18n) window.OllamaxI18n.set('en'); else applyMockLang('en');
        jumpToStage('chat');
        setTimeout(function () { flashTarget($('#wbWindow')); }, reduceMotion ? 30 : 520);
      } else if (act === 'engine') {
        jumpToStage('engine');
        setTimeout(function () { flashTarget($('#wbWindow')); }, reduceMotion ? 30 : 520);
      } else if (act === 'key') {
        jumpToStage('api');
        if ($('#regenKeyBtn')) $('#regenKeyBtn').click();
        setTimeout(function () { flashTarget($('#wbWindow')); }, reduceMotion ? 30 : 520);
      } else if (act === 'store') {
        jumpToStage('store');
        setTimeout(function () {
          flashTarget($('#wbWindow'));
          var storeBox = $('#wb-store');
          if (!storeBox) return;
          var dls = $$('.primary-dl', storeBox);
          for (var i = 0; i < dls.length; i++) {
            if (dls[i].getAttribute('data-dl-state') === 'idle' && !dls[i].disabled) {
              dls[i].click();
              break;
            }
          }
        }, reduceMotion ? 50 : 720);
      } else if (act === 'trace') {
        var tc = $('#traceCard');
        if (!tc) return;
        var ty = tc.getBoundingClientRect().top + window.pageYOffset - (NAV_H + 110);
        scrollPageToY(ty);
        setTimeout(function () {
          var nowTop = tc.getBoundingClientRect().top;
          if (Math.abs(nowTop - (NAV_H + 110)) > 24) scrollPageToY(tc.getBoundingClientRect().top + window.pageYOffset - (NAV_H + 110));
          runTrace(); flashTarget(tc);
        }, reduceMotion ? 40 : 360);
      } else if (act === 'blueprint') {
        var bp = $('#blueprint');
        if (!bp) return;
        var by = bp.getBoundingClientRect().top + window.pageYOffset - (NAV_H + 16);
        scrollPageToY(by);
        setTimeout(function () { flashTarget($('.bp-board') || bp); }, reduceMotion ? 30 : 520);
      }
  }
  window.OllamaxRunTryAction = runTryAction;
  $$('.m-try-btn').forEach(function (btn) {
    btn.addEventListener('click', function () { runTryAction(btn.getAttribute('data-m-act')); });
  });

  $$('.m-key-hit').forEach(function (hit) {
    hit.addEventListener('click', function (e) {
      e.stopPropagation();
      var card = hit.closest('.m-card');
      if (!card) return;
      var tail = $('.m-key-tail', card);
      if (tail) tail.textContent = generateKeyTail();
      var vis = $('.m-visual', card);
      if (vis) {
        vis.classList.remove('m-key-pop');
        void vis.offsetWidth;
        vis.classList.add('m-key-pop');
        setTimeout(function () { vis.classList.remove('m-key-pop'); }, 450);
      }
    });
  });

  applyMockLang(mockLang);
  window.addEventListener('load', function () { moveStageThumb(true); });
})();

;
/* Ollamax multi-page shared site glue (cross-page nav, quick lang, clean URLs, SVG fragment safety) */
(function () {
  'use strict';
  var root = document.documentElement;
  var pageName = root.getAttribute('data-page') || 'home';
  var isSettingsPage = pageName === 'settings';
  var RETURN_KEY = 'ollamax-settings-return';
  var RESTORE_KEY = 'ollamax-restore-y';

  /* 0. Site-wide plugin effects: paper-theme plugin repaints every page when enabled in browser-local state */
  var PLUGIN_STORE_KEY = 'ollamax-plugins-v1';
  function syncPluginTheme() {
    var on = false;
    try {
      var raw = localStorage.getItem(PLUGIN_STORE_KEY);
      if (raw) {
        var st = JSON.parse(raw);
        var entry = st && st.installed && st.installed['paper-theme'];
        on = !!(entry && entry.enabled === true);
      }
    } catch (e) {}
    if (on) root.setAttribute('data-plugin-theme', 'paper');
    else root.removeAttribute('data-plugin-theme');
  }
  syncPluginTheme();
  window.addEventListener('storage', function (e) {
    if (!e || !e.key || e.key === PLUGIN_STORE_KEY) syncPluginTheme();
  });
  function settingsUrl(extraQuery) {
    var u = new URL('settings.html', document.baseURI || location.href);
    if (extraQuery) u.search = extraQuery;
    return u.href;
  }

  function rememberReturn() {
    if (isSettingsPage) return;
    try {
      sessionStorage.setItem(RETURN_KEY, JSON.stringify({ href: location.href, y: window.pageYOffset || 0 }));
    } catch (e) {}
  }

  /* 1. Quick language toggle in top bar (zh <-> en) */
  var langBtn = document.getElementById('langQuickBtn');
  var langTxt = document.getElementById('langQuickTxt');
  function syncLangQuick() {
    var lang = window.OllamaxI18n ? window.OllamaxI18n.lang : (root.getAttribute('data-lang') || 'zh');
    if (langTxt) langTxt.textContent = lang === 'zh' ? 'EN' : '中';
    if (langBtn) {
      langBtn.setAttribute('aria-label', lang === 'zh' ? 'Switch to English' : '切换到中文');
      langBtn.setAttribute('title', lang === 'zh' ? 'English' : '中文');
    }
  }
  if (langBtn) {
    langBtn.addEventListener('click', function () {
      var lang = window.OllamaxI18n ? window.OllamaxI18n.lang : (root.getAttribute('lang') === 'en' ? 'en' : 'zh');
      if (window.OllamaxI18n) window.OllamaxI18n.set(lang === 'zh' ? 'en' : 'zh');
      syncLangQuick();
    });
    document.addEventListener('ollamax:langchange', syncLangQuick);
    syncLangQuick();
  }

  /* 2. Settings entry recording + global Ctrl/Cmd + , shortcut */
  document.addEventListener('click', function (e) {
    if (isSettingsPage) return;
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a) return;
    var href = a.getAttribute('href') || '';
    if (/settings\.html($|[?#])/.test(href)) rememberReturn();
  }, true);

  document.addEventListener('keydown', function (e) {
    if ((e.metaKey || e.ctrlKey) && e.key === ',') {
      if (isSettingsPage) return;
      e.preventDefault();
      rememberReturn();
      location.href = settingsUrl('');
    }
  });

  var pill = document.getElementById('buildPill');
  if (pill && !isSettingsPage) {
    pill.addEventListener('click', function (e) {
      e.preventDefault();
      rememberReturn();
      location.href = settingsUrl('?pane=version');
    });
  }

  /* Footer per-page hash link -> releases.html lookup (keeps static footer identical across pages) */
  var ftrHash = document.getElementById('ftrBuildHash');
  if (ftrHash) {
    var ownBid = root.getAttribute('data-build-id') || '';
    if (/^[0-9a-f]{12,64}$/i.test(ownBid)) {
      ftrHash.textContent = '#' + ownBid.slice(0, 12);
      ftrHash.setAttribute('href', 'releases.html?q=' + encodeURIComponent(ownBid));
    } else {
      ftrHash.textContent = 'build';
    }
  }

  /* 3. Restore exact scroll position when returning back from settings page */
  if (!isSettingsPage) {
    var restoreY = null;
    try {
      var rawY = sessionStorage.getItem(RESTORE_KEY);
      if (rawY !== null) {
        sessionStorage.removeItem(RESTORE_KEY);
        var n = parseFloat(rawY);
        if (isFinite(n) && n >= 0) restoreY = n;
      }
    } catch (e) {}
    if (restoreY !== null) {
      var doRestore = function () {
        var prev = root.style.scrollBehavior;
        root.style.scrollBehavior = 'auto';
        window.scrollTo(0, restoreY);
        requestAnimationFrame(function () { root.style.scrollBehavior = prev; });
      };
      doRestore();
      if (document.readyState !== 'complete') {
        window.addEventListener('load', function () {
          requestAnimationFrame(function () { requestAnimationFrame(doRestore); });
        }, { once: true });
      }
    }
  }

  /* 4. Deep links into specific UI states */
  if (location.hash === '#hashBody' || location.hash === '#hashToggle') {
    var ht = document.getElementById('hashToggle');
    if (ht && ht.getAttribute('aria-expanded') !== 'true') ht.click();
  }

  function applyQueryView() {
    try {
      var sp = new URLSearchParams(location.search);
      var t = sp.get('try');
      if (t && typeof window.OllamaxRunTryAction === 'function') {
        var u = new URL(location.href);
        u.searchParams.delete('try');
        u.searchParams.delete('view');
        u.hash = '';
        history.replaceState(history.state, '', u.pathname + u.search);
        window.OllamaxRunTryAction(t);
        return;
      }
      var v = sp.get('view');
      if (v && ['chat', 'engine', 'store', 'api'].indexOf(v) !== -1 && window.OllamaxSwitchStage) {
        window.OllamaxSwitchStage(v);
        if (location.hash === '#stage') {
          var st = document.getElementById('stage');
          if (st) {
            var nav = document.getElementById('gnav');
            var navH = nav ? nav.getBoundingClientRect().height : 56;
            var prev = root.style.scrollBehavior;
            root.style.scrollBehavior = 'auto';
            window.scrollTo(0, st.getBoundingClientRect().top + window.pageYOffset - navH - 14);
            root.style.scrollBehavior = prev;
          }
        }
      }
    } catch (e) {}
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', applyQueryView);
  else applyQueryView();

  /* 5. SVG fragment references vs <base> mismatch (root path without trailing slash) */
  function fixSvgFragments() {
    var docUrl = location.href.split('#')[0];
    if (document.baseURI.split('#')[0] === docUrl) return;
    document.querySelectorAll('use[href^="#"]').forEach(function (u) {
      u.setAttribute('href', docUrl + u.getAttribute('href'));
    });
    ['fill', 'stroke', 'filter', 'clip-path', 'mask'].forEach(function (attr) {
      document.querySelectorAll('[' + attr + '*="url(#"]').forEach(function (el) {
        el.setAttribute(attr, el.getAttribute(attr).replace(/url\(#([^)]+)\)/g, function (_, id) {
          return 'url(' + docUrl + '#' + id + ')';
        }));
      });
    });
  }
  fixSvgFragments();

  /* 6. Progressive clean-URL navigation on HTTP(S) (file:// keeps native .html relative links) */
  if (location.protocol === 'http:' || location.protocol === 'https:') {
    document.addEventListener('click', function (e) {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
      if (!a || a.target === '_blank' || a.hasAttribute('download')) return;
      var raw = a.getAttribute('href') || '';
      if (raw.charAt(0) === '#' || /^(https?:|mailto:|tel:|data:)/i.test(raw)) return;
      var u;
      try { u = new URL(raw, document.baseURI || location.href); } catch (err) { return; }
      if (u.origin !== location.origin || !/\.html$/i.test(u.pathname)) return;
      if (location.hostname === '127.0.0.1' || location.hostname === 'localhost') return;
      u.pathname = u.pathname.replace(/\/index\.html$/, '/').replace(/\.html$/, '');
      e.preventDefault();
      location.href = u.href;
    });
  }

  /* 6b. Download OS tab switcher (progressive, keyboard accessible) */
  var osTabs = Array.prototype.slice.call(document.querySelectorAll('.os-tab-btn[data-os-tab]'));
  if (osTabs.length) {
    var setOs = function (key, focus) {
      osTabs.forEach(function (b) {
        var on = b.getAttribute('data-os-tab') === key;
        b.setAttribute('aria-selected', on ? 'true' : 'false');
        b.setAttribute('tabindex', on ? '0' : '-1');
        b.classList.toggle('on', on);
        if (on && focus) b.focus();
        var panel = document.getElementById('osPanel-' + b.getAttribute('data-os-tab'));
        if (panel) panel.hidden = !on;
      });
    };
    var osNoteEl = document.getElementById('dlxAutoOsText');
    var setBilingText = function (el, zh, en) {
      if (!el) return;
      el.setAttribute('data-zh', zh);
      el.setAttribute('data-en', en);
      el.textContent = (window.OllamaxI18n && window.OllamaxI18n.lang === 'en') ? en : zh;
    };
    var osLabels = { windows: 'Windows', macos: 'macOS', linux: 'Linux' };
    var applyOsNote = function (key, auto) {
      if (!osNoteEl || !osLabels[key]) return;
      var label = osLabels[key];
      if (auto) {
        setBilingText(osNoteEl,
          '已识别你的设备可能是 ' + label + '，已为你切换到对应面板（手动切换可查看其他平台）。',
          'Detected ' + label + ' on this device — switched to the matching tab for you.');
      } else {
        setBilingText(osNoteEl,
          '当前查看：' + label + ' · 点击上方标签可切换平台。',
          'Viewing: ' + label + ' · Switch tabs above to inspect other platforms.');
      }
    };
    osTabs.forEach(function (b, idx) {
      b.addEventListener('click', function () { setOs(b.getAttribute('data-os-tab')); applyOsNote(b.getAttribute('data-os-tab'), false); });
      b.addEventListener('keydown', function (e) {
        var n = null;
        if (e.key === 'ArrowRight') n = (idx + 1) % osTabs.length;
        if (e.key === 'ArrowLeft') n = (idx - 1 + osTabs.length) % osTabs.length;
        if (n !== null) { e.preventDefault(); setOs(osTabs[n].getAttribute('data-os-tab'), true); applyOsNote(osTabs[n].getAttribute('data-os-tab'), false); }
      });
    });
    if (osNoteEl) {
      var ua = (navigator.userAgent || '') + ' ' + (navigator.platform || '');
      var isMobileUA = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
      var detected = '';
      if (/Windows/i.test(ua)) detected = 'windows';
      else if (/Macintosh|Mac OS X|MacIntel/i.test(ua)) detected = 'macos';
      else if (/Linux|X11|CrOS/i.test(ua)) detected = 'linux';
      if (isMobileUA) {
        setBilingText(osNoteEl,
          '正在使用手机浏览？可先把直链发到 Windows 电脑下载，或直接用网页版试玩。',
          'On a phone or tablet? Send the link to your Windows PC, or use the web playground directly.');
      } else if (detected && detected !== 'windows') {
        setOs(detected, false);
        applyOsNote(detected, true);
      }
    }
  }

  /* 6c. Download page local SHA-256 verifier (100% on-device via crypto.subtle, zero upload)
        Official digest is driven by installer_meta.json (empty while release is unpublished — NEVER hardcoded to an older release),
        and can be refreshed on demand by clicking #dlxCheckReleaseBtn (zero external requests on page load). */
  var dlSection = document.getElementById('download');
  var verifyInput = document.getElementById('dlVerifyInput');
  var verifyDrop = document.getElementById('dlVerifyDrop');
  var vrBox = document.getElementById('dlVerifyResult');
  var vrStatus = document.getElementById('dlVerifyStatus');
  var vrSize = document.getElementById('dlVerifySize');
  var vrHash = document.getElementById('dlVerifyHashText');

  var biText = function (el, zh, en) {
    if (!el) return;
    el.setAttribute('data-zh', zh);
    el.setAttribute('data-en', en);
    var lang = (window.OllamaxI18n && window.OllamaxI18n.lang === 'en') ? 'en' : 'zh';
    el.textContent = lang === 'en' ? en : zh;
  };
  var isHex64 = function (v) { return /^[0-9a-f]{64}$/.test(String(v || '').toLowerCase()); };
  var safeGhReleaseUrl = function (u) {
    return typeof u === 'string' && u.indexOf('https://github.com/ollamax/ollamax/releases/') === 0 ? u : '';
  };

  var installerTag = (dlSection && dlSection.getAttribute('data-installer-tag')) || (dlSection ? (dlSection.getAttribute('data-tag') || '') : '') || (document.documentElement.getAttribute('data-app-version') || '');
  var prevTag = (dlSection && dlSection.getAttribute('data-prev-tag')) || '';
  var prevSha = (dlSection && dlSection.getAttribute('data-prev-sha') || '').toLowerCase();
  if (!isHex64(prevSha)) prevSha = '';
  var domOfficialSha = (dlSection && dlSection.getAttribute('data-installer-sha') || '').toLowerCase();
  if (!isHex64(domOfficialSha)) domOfficialSha = '';
  var liveOfficialSha = '';
  var liveOfficialSbomSha = '';

  var currentExpectedSha = function () { return liveOfficialSha || domOfficialSha; };

  var syncHashPanelUi = function () {
    var effSha = currentExpectedSha();
    var shaTextEl = document.getElementById('shaHashText');
    var shaPrefixEl = document.getElementById('dlxShaPrefixText');
    var shaCopyBtn = document.querySelector('[data-copy-target="shaHashText"]');
    if (shaTextEl) shaTextEl.textContent = effSha || 'pending — see SHA256SUMS.txt';
    if (shaPrefixEl) shaPrefixEl.textContent = effSha ? (effSha.slice(0, 8) + '…' + effSha.slice(-6)) : 'pending';
    if (shaCopyBtn) shaCopyBtn.disabled = !effSha;

    var sbomTextEl = document.getElementById('sbomHashText');
    var sbomCopyBtn = document.querySelector('[data-copy-target="sbomHashText"]');
    if (sbomTextEl && liveOfficialSbomSha) sbomTextEl.textContent = liveOfficialSbomSha;
    if (sbomCopyBtn) sbomCopyBtn.disabled = !(isHex64(sbomTextEl ? sbomTextEl.textContent : '') || isHex64(liveOfficialSbomSha));

    if (dlSection) dlSection.setAttribute('data-live-sha', effSha);
  };
  syncHashPanelUi();

  if (verifyInput && verifyDrop && vrBox && vrStatus) {
    var toHex = function (buf) {
      var b = new Uint8Array(buf), s = '';
      for (var i = 0; i < b.length; i++) s += (b[i] < 16 ? '0' : '') + b[i].toString(16);
      return s;
    };
    var vrMode = function (mode) {
      vrBox.classList.remove('is-ok', 'is-bad', 'is-prev');
      vrBox.setAttribute('data-result', mode || '');
      if (mode === 'ok') vrBox.classList.add('is-ok');
      else if (mode === 'bad') vrBox.classList.add('is-bad');
      else if (mode === 'prev') vrBox.classList.add('is-prev');
    };
    var verifyFile = function (file) {
      if (!file) return;
      vrBox.hidden = false;
      vrMode('');
      vrBox.setAttribute('data-result', 'computing');
      if (vrHash) vrHash.textContent = '';
      if (vrSize) vrSize.textContent = file.size ? (file.size / 1048576).toFixed(2) + ' MB (' + file.size.toLocaleString('en-US') + ' B)' : '';
      if (file.size > 512 * 1048576) {
        biText(vrStatus, '文件超过 512 MB，请在终端用 Get-FileHash 校验', 'File exceeds 512 MB — use Get-FileHash in terminal');
        vrMode('bad');
        return;
      }
      if (!(window.crypto && window.crypto.subtle && typeof file.arrayBuffer === 'function')) {
        biText(vrStatus, '当前环境不支持本地哈希计算，请复制 PowerShell 命令校验', 'Web Crypto unavailable here — use the PowerShell command');
        vrMode('bad');
        return;
      }
      biText(vrStatus, '正在本机计算 SHA-256…', 'Computing SHA-256 locally…');
      file.arrayBuffer().then(function (buf) {
        return window.crypto.subtle.digest('SHA-256', buf);
      }).then(function (digest) {
        var hex = toHex(digest);
        if (vrHash) vrHash.textContent = hex;
        var expected = currentExpectedSha();
        var isCurrentTagPub = !!(dlSection && dlSection.getAttribute('data-release-published') === 'true');
        if (expected && hex === expected) {
          biText(vrStatus, 'SHA-256 完全匹配 · 与官方 ' + installerTag + ' 安装包一致 ✓', 'SHA-256 matches official ' + installerTag + ' installer ✓');
          vrMode('ok');
        } else if (prevSha && hex === prevSha) {
          biText(vrStatus, '这是已发布的 ' + prevTag + ' 安装包，不是当前页面校验目标 ' + installerTag + (isCurrentTagPub ? '' : '（beta 预发布期线上可下载的仍是 ' + prevTag + '）'), 'This is the published ' + prevTag + ' installer, not the target ' + installerTag + ' build');
          vrMode('prev');
        } else if (!expected) {
          biText(vrStatus, '已在本机算出 SHA-256（见下方）。' + installerTag + ' 官方哈希尚未录入，请对照 SHA256SUMS.txt 核对，或点上方「检测 Release 是否已发布」自动同步', 'Local SHA-256 computed below. Official ' + installerTag + ' digest not recorded yet — compare with SHA256SUMS.txt or click "Check Release" above');
          vrMode('prev');
        } else {
          biText(vrStatus, '哈希不一致 · 与官方 ' + installerTag + ' 指纹不符，请勿运行并重新下载', 'SHA-256 mismatch with official ' + installerTag + ' — do not run, re-download');
          vrMode('bad');
        }
      }).catch(function () {
        biText(vrStatus, '读取文件失败，请重试或使用 PowerShell 校验', 'Could not read file — retry or use PowerShell');
        vrMode('bad');
      });
    };
    verifyInput.addEventListener('change', function () {
      if (verifyInput.files && verifyInput.files[0]) verifyFile(verifyInput.files[0]);
    });
    ['dragenter', 'dragover'].forEach(function (ev) {
      verifyDrop.addEventListener(ev, function (e) { e.preventDefault(); verifyDrop.classList.add('is-drag'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      verifyDrop.addEventListener(ev, function (e) { e.preventDefault(); verifyDrop.classList.remove('is-drag'); });
    });
    verifyDrop.addEventListener('drop', function (e) {
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) verifyFile(e.dataTransfer.files[0]);
    });
  }

  /* 6d. Download page on-demand GitHub Release check (runs ONLY on explicit user click; zero load-time API calls) */
  var checkBtn = document.getElementById('dlxCheckReleaseBtn');
  var liveStatus = document.getElementById('dlxLiveReleaseStatus');
  var preBanner = document.getElementById('dlxPrereleaseBanner');
  if (checkBtn && liveStatus && dlSection) {
    var apiUrl = dlSection.getAttribute('data-api-url') || ('https://api.github.com/repos/ollamax/ollamax/releases/tags/' + encodeURIComponent(installerTag));
    var setLiveState = function (st, zh, en) {
      liveStatus.hidden = false;
      liveStatus.setAttribute('data-live-state', st);
      biText(liveStatus, zh, en);
      dlSection.setAttribute('data-live-check-state', st);
    };
    var assetDigest = function (a) {
      if (!a || typeof a.digest !== 'string') return '';
      var m = /^sha256:([0-9a-f]{64})$/i.exec(a.digest);
      return m ? m[1].toLowerCase() : '';
    };
    checkBtn.addEventListener('click', function () {
      if (checkBtn.disabled) return;
      checkBtn.disabled = true;
      biText(checkBtn, '正在向 GitHub 查询 Release…', 'Querying GitHub Releases…');
      var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var timer = setTimeout(function () { try { if (ctrl) ctrl.abort(); } catch (e0) {} }, 8000);
      var opts = { method: 'GET', cache: 'no-store', headers: { Accept: 'application/vnd.github+json' } };
      if (ctrl) opts.signal = ctrl.signal;
      fetch(apiUrl, opts).then(function (res) {
        clearTimeout(timer);
        var code = res.status;
        if (code === 404) {
          setLiveState('unpublished',
            'GitHub 上尚未发布 ' + installerTag + ' Release（HTTP 404）。当前线上最新可下载安装包仍是 ' + prevTag + '，可直接用上方「下载 ' + prevTag + '」按钮获取，或查看 Release 列表页。',
            installerTag + ' Release is not published on GitHub yet (HTTP 404). The latest downloadable installer is still ' + prevTag + ' — use the "' + prevTag + ' download" button above or check the Releases page.');
          return null;
        }
        if (code === 403 || code === 429) {
          setLiveState('ratelimited',
            'GitHub API 限流中（HTTP ' + code + '，共享出口 IP 常见），这不代表 Release 不存在。请直接点「发布说明 ↗」或上方 Release 链接在浏览器中人工核对。',
            'GitHub API rate limit hit (HTTP ' + code + ', common on shared IPs). This does NOT mean the Release is missing — open the Release page link directly to verify.');
          return null;
        }
        if (!res.ok) {
          setLiveState('error', 'GitHub 返回异常状态 HTTP ' + code + '，请稍后重试或直接打开 Release 页面查看。', 'GitHub returned HTTP ' + code + '. Retry later or open the Release page directly.');
          return null;
        }
        return res.json().then(function (data) {
          if (!data || typeof data !== 'object' || Array.isArray(data)) {
            setLiveState('error', 'GitHub 返回的数据格式异常，请直接打开 Release 页面核对。', 'Unexpected GitHub API payload — open the Release page directly to verify.');
            return;
          }
          var assets = Array.isArray(data.assets) ? data.assets : [];
          var names = assets.map(function (a) { return a && typeof a.name === 'string' ? a.name : ''; });
          var hasExe = names.indexOf('OllamaxSetup.exe') !== -1;
          var hasSums = names.indexOf('SHA256SUMS.txt') !== -1;
          var hasSbom = names.indexOf('sbom.cyclonedx.json') !== -1;
          var hasSig = names.indexOf('OllamaxSetup.exe.sigstore.json') !== -1;
          var tagLabel = typeof data.tag_name === 'string' ? data.tag_name : installerTag;
          var htmlUrl = safeGhReleaseUrl(data.html_url) || ('https://github.com/ollamax/ollamax/releases/tag/' + encodeURIComponent(installerTag));

          var relLinkA = document.getElementById('dlxLiveReleasePageLink');
          if (relLinkA) relLinkA.setAttribute('href', htmlUrl);

          if (!hasExe) {
            setLiveState('partial',
              tagLabel + ' Release 已创建，但附件中暂未找到 OllamaxSetup.exe（可能正在上传）。已挂载附件数：' + assets.length + '，请稍后再检测。',
              tagLabel + ' Release exists, but OllamaxSetup.exe asset is not attached yet (upload may be in progress). Total assets: ' + assets.length + '. Check again shortly.');
            return;
          }

          var exeAsset = assets.filter(function (a) { return a && a.name === 'OllamaxSetup.exe'; })[0];
          var exeSha = assetDigest(exeAsset);
          var exeSize = (exeAsset && typeof exeAsset.size === 'number' && exeAsset.size > 0) ? exeAsset.size : 0;
          if (exeSha) liveOfficialSha = exeSha;
          var sbomAsset = assets.filter(function (a) { return a && a.name === 'sbom.cyclonedx.json'; })[0];
          var sbomSha = assetDigest(sbomAsset);
          if (sbomSha) liveOfficialSbomSha = sbomSha;

          domOfficialSha = '';
          syncHashPanelUi();

          var sizeLabel = exeSize ? (exeSize / 1048576).toFixed(1) + ' MB' : '';
          var exactEl = document.getElementById('dlxSizeExact');
          if (exactEl && exeSize) exactEl.textContent = exeSize.toLocaleString('en-US') + ' B';
          var btnSizeEl = document.querySelector('.dlx-primary-btn .dlx-btn-size');
          if (btnSizeEl && sizeLabel) btnSizeEl.textContent = sizeLabel;
          var platSizeEl = document.getElementById('dlxPlatformSize');
          if (platSizeEl && sizeLabel) platSizeEl.textContent = 'Windows x64 · ' + sizeLabel;

          if (preBanner) preBanner.setAttribute('data-state', 'true');
          dlSection.setAttribute('data-release-published', 'true');
          var pubBadge = document.getElementById('dlxHashVerifiedBadge');
          var pendBadge = document.getElementById('dlxHashPendingBadge');
          if (pubBadge && (exeSha || hasSums)) pubBadge.setAttribute('data-state', 'true');
          if (pendBadge && exeSha) pendBadge.setAttribute('data-state', 'true');
          if (pendBadge && !exeSha) {
            pendBadge.setAttribute('data-state', 'false');
            biText(pendBadge, 'Release 已发布，但 GitHub 未提供 asset digest，请以 SHA256SUMS.txt 为准', 'Release published, but no asset digest returned — compare against SHA256SUMS.txt');
          }

          var supplyZh = '附件实况：SHA256SUMS.txt ' + (hasSums ? '已挂载 ✓' : '未挂载') + '、SBOM ' + (hasSbom ? '已挂载 ✓' : '未挂载（待 hardening 工作流补齐）') + '、Sigstore ' + (hasSig ? '已挂载 ✓' : '未挂载');
          var supplyEn = 'Live assets: SHA256SUMS.txt ' + (hasSums ? 'present' : 'not attached') + ', SBOM ' + (hasSbom ? 'present' : 'not attached (awaiting hardening workflow)') + ', Sigstore ' + (hasSig ? 'present' : 'not attached');

          var sbomP = document.querySelector('.dlx-sbom-p');
          if (sbomP) biText(sbomP,
            '官方哈希已同步。' + supplyZh + '。点下方链接可直达对应 Release 附件。',
            'Official digest synced. ' + supplyEn + '.');

          var sbomLink = document.getElementById('dlxSbomSizeLink');
          if (sbomLink && sbomAsset && typeof sbomAsset.size === 'number') sbomLink.textContent = 'SBOM (' + Math.round(sbomAsset.size / 1024) + ' KB) ↗';

          if (exeSha) {
            setLiveState('published',
              '✓ ' + installerTag + ' Release 已在 GitHub 发布！官方 SHA-256 已从 Release asset digest 同步到本页（可直接拖入安装包验真）。' + supplyZh + '（若页面未自动刷新，可手动刷新一次获取服务端最新静态清单。）',
              '✓ ' + installerTag + ' Release is published on GitHub! Official SHA-256 synced from Release asset digest into this page. ' + supplyEn + '.');
          } else {
            setLiveState('published_nohash',
              installerTag + ' Release 已挂载安装包（' + (sizeLabel || '大小未知') + '），但 GitHub 未返回 asset digest。请点击 SHA256SUMS.txt 链接人工核对哈希。' + supplyZh,
              installerTag + ' Release has the installer (' + (sizeLabel || 'size unknown') + '), but GitHub returned no asset digest. Verify against SHA256SUMS.txt directly. ' + supplyEn);
          }
          window.__ollamaxLastCheckedTag = tagLabel;
        });
      }).catch(function () {
        clearTimeout(timer);
        setLiveState('error',
          '连接 GitHub API 失败或超时（本机网络受限/跨域波动），Release 状态未改变。请直接点「发布说明 ↗」在浏览器中打开核对。',
          'Could not reach GitHub API (network/timeout). Release status unchanged — open "Release notes ↗" directly to verify.');
      }).then(function () {
        checkBtn.disabled = false;
        biText(checkBtn, '重新检测 Release 状态', 'Re-check Release status');
      });
    });
  }

  /* 7. Home page latest-3 main commits strip (local snapshot only, zero extra API calls) */
  var hcList = document.getElementById('homeCommitList');
  if (hcList) {
    var hcSnapEl = document.getElementById('commitsSnapshot');
    var hcItems = [];
    try {
      var hcRaw = JSON.parse(hcSnapEl ? hcSnapEl.textContent : '{"commits":[]}');
      if (hcRaw && Array.isArray(hcRaw.commits)) hcItems = hcRaw.commits.slice(0, 3);
    } catch (e) {}
    hcList.innerHTML = '';
    if (!hcItems.length) {
      var emptyP = document.createElement('div');
      emptyP.className = 'home-cm-row';
      var sp = document.createElement('span');
      sp.className = 'home-cm-msg';
      sp.setAttribute('data-zh', '暂未获取到提交快照，前往 GitHub 查看最新动态');
      sp.setAttribute('data-en', 'Snapshot unavailable — view latest commits on GitHub');
      sp.textContent = sp.getAttribute(window.OllamaxI18n && window.OllamaxI18n.lang === 'en' ? 'data-en' : 'data-zh');
      emptyP.appendChild(sp);
      hcList.appendChild(emptyP);
    } else {
      hcItems.forEach(function (c) {
        var a = document.createElement('a');
        a.className = 'home-cm-row';
        a.href = c.url || 'https://github.com/ollamax/ollamax/commits/main';
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.setAttribute('data-nolang', '');
        var dot = document.createElement('span');
        dot.className = 'home-cm-dot';
        dot.setAttribute('aria-hidden', 'true');
        var msg = document.createElement('span');
        msg.className = 'home-cm-msg';
        msg.textContent = String(c.message || '').split('\n')[0];
        var sha = document.createElement('code');
        sha.className = 'home-cm-sha';
        sha.textContent = String(c.sha || '').slice(0, 7);
        var dt = document.createElement('time');
        dt.className = 'home-cm-date';
        dt.setAttribute('datetime', c.date || '');
        dt.textContent = String(c.date || '').slice(0, 10);
        a.appendChild(dot); a.appendChild(msg); a.appendChild(sha); a.appendChild(dt);
        hcList.appendChild(a);
      });
    }
  }
})();

