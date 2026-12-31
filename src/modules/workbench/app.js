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
      ai.innerHTML = '<div class="ai-ava">' + brandAvatarHTML() + '</div><div class="ai-body"><p class="typing-p"></p><div class="ai-meta"><span>' + pick('正在生成演示回复…', 'Generating preview reply…') + '</span></div></div>';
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
        if (meta) meta.textContent = pick('模拟预览完成 · 指标为示意值非实测', 'Simulated preview complete · illustrative metrics, not measured');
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

  // --- Local API: key rule sk- + 24-128 chars (generates 24), LAN toggle, client configs ---
  var keyTail = 'a7K9m2Xq4Lz8Pa3B6c1N9v5R';
  var currentCfg = 'openai';
  var lastPlainCfg = '';

  function generateKeyTail() {
    var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    var out = '';
    try {
      var arr = new Uint32Array(24);
      (window.crypto || window.msCrypto).getRandomValues(arr);
      for (var i = 0; i < 24; i++) out += chars[arr[i] % chars.length];
    } catch (e) {
      for (var j = 0; j < 24; j++) out += chars[Math.floor(Math.random() * chars.length)];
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
