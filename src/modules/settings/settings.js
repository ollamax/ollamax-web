/* Ollamax Settings page (#settings hash view) */
(function () {
  'use strict';
  var view = document.getElementById('settings');
  if (!view) return;
  var root = document.documentElement;
  var PANES = ['appearance', 'version', 'storage'];
  var PANE_KEY = 'ollamax-set-pane';
  var lastSiteHash = '';
  var lastSiteScrollY = 0;
  var currentPane = 'appearance';
  var settingsOpen = false;

  function t(zh, en) { return window.OllamaxI18n && window.OllamaxI18n.lang === 'en' ? en : zh; }
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

  function copyText(str, done) {
    function fb() {
      var ta = document.createElement('textarea');
      ta.value = str; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); } catch (e) {}
      document.body.removeChild(ta);
      done();
    }
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(str).then(done, fb);
    else fb();
  }

  /* ---------- Pane switching ---------- */
  function setPane(name, focusTab) {
    if (PANES.indexOf(name) === -1) name = 'appearance';
    currentPane = name;
    lsSet(PANE_KEY, name);
    PANES.forEach(function (p) {
      var btn = document.getElementById('setTab-' + p);
      var pane = document.getElementById('setPane-' + p);
      if (btn) {
        var on = p === name;
        btn.classList.toggle('on', on);
        btn.setAttribute('aria-selected', on ? 'true' : 'false');
        btn.setAttribute('tabindex', on ? '0' : '-1');
        if (on && focusTab) btn.focus();
      }
      if (pane) pane.hidden = p !== name;
    });
  }

  PANES.forEach(function (p, idx) {
    var btn = document.getElementById('setTab-' + p);
    if (!btn) return;
    btn.addEventListener('click', function () { setPane(p); });
    btn.addEventListener('keydown', function (e) {
      var next = null;
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') next = PANES[(idx + 1) % PANES.length];
      if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') next = PANES[(idx - 1 + PANES.length) % PANES.length];
      if (next) { e.preventDefault(); setPane(next, true); }
    });
  });

  /* ---------- Theme controls ---------- */
  function syncThemeUI() {
    var mode = window.OllamaxTheme ? window.OllamaxTheme.getMode() : 'system';
    view.querySelectorAll('[data-theme-opt]').forEach(function (b) {
      var on = b.getAttribute('data-theme-opt') === mode;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
  }
  view.querySelectorAll('[data-theme-opt]').forEach(function (b) {
    b.addEventListener('click', function () {
      if (window.OllamaxTheme) window.OllamaxTheme.set(b.getAttribute('data-theme-opt'));
      syncThemeUI();
    });
  });
  window.addEventListener('ollamax:themechange', syncThemeUI);

  /* ---------- Language controls ---------- */
  function syncLangUI() {
    var mode = window.OllamaxI18n ? window.OllamaxI18n.mode : 'system';
    var lang = window.OllamaxI18n ? window.OllamaxI18n.lang : 'zh';
    view.querySelectorAll('[data-lang-opt]').forEach(function (b) {
      var on = b.getAttribute('data-lang-opt') === mode;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    var cur = document.getElementById('setLangCur');
    if (cur) {
      var name = lang === 'zh' ? t('简体中文', 'Simplified Chinese') : 'English';
      cur.textContent = mode === 'system' ? t('当前生效：', 'Active: ') + name + t('（跟随系统）', ' (System)') : t('当前生效：', 'Active: ') + name;
    }
  }
  view.querySelectorAll('[data-lang-opt]').forEach(function (b) {
    b.addEventListener('click', function () {
      if (window.OllamaxI18n) window.OllamaxI18n.set(b.getAttribute('data-lang-opt'));
      syncLangUI();
    });
  });
  document.addEventListener('ollamax:langchange', syncLangUI);

  /* ---------- Update status & fingerprint ---------- */
  var fpCur = document.getElementById('setFpCur');
  var curBuildId = root.getAttribute('data-build-id') || '';

  function shortId(id) { return id ? id.slice(0, 12) : '—'; }

  function renderUpdateState(d) {
    if (!d) return;
    var badge = document.getElementById('setUpdBadge');
    var srvLine = document.getElementById('setSrvLine');
    var reloadBtn = document.getElementById('setReloadBtn');
    var dotRail = document.getElementById('railUpdDot');
    if (!badge) return;
    badge.setAttribute('data-state', d.status);
    var map = {
      'idle': t('待检查', 'Pending'),
      'checking': t('正在检查…', 'Checking…'),
      'latest': t('已是最新', 'Up to date'),
      'ready': t('新版本已就绪 · 刷新后生效', 'New build ready · applies on refresh'),
      'pending-edge': t('新版本传播中 · 稍后自动重试', 'Rolling out · retrying automatically'),
      'offline': t('离线 / 本地预览', 'Offline / local file'),
      'error': t('暂时无法连接服务器', 'Server unreachable right now')
    };
    badge.textContent = map[d.status] || d.status;
    if (dotRail) dotRail.hidden = d.status !== 'ready';
    if (srvLine) {
      var txt = '';
      if (d.serverBuildId) txt = t('服务端指纹：', 'Server fingerprint: ') + shortId(d.serverBuildId);
      else if (d.status === 'checking') txt = t('正在读取服务端构建指纹', 'Reading server build fingerprint');
      else txt = t('自动静默比对，不强制刷新当前页面', 'Silent background check, never force-reloads this page');
      srvLine.textContent = txt;
    }
    if (reloadBtn) {
      var ready = d.status === 'ready';
      reloadBtn.classList.toggle('btn-accent', ready);
      reloadBtn.textContent = ready ? t('立即启用新版本', 'Apply new build now') : t('刷新页面', 'Reload page');
    }
  }

  function renderCurrentState() {
    if (window.OllamaxUpdate && window.OllamaxUpdate.state) renderUpdateState(window.OllamaxUpdate.state);
  }
  window.addEventListener('ollamax:updatestate', function (e) { renderUpdateState(e.detail); });
  document.addEventListener('ollamax:langchange', function () { syncThemeUI(); syncLangUI(); renderCurrentState(); });

  if (fpCur) fpCur.textContent = shortId(curBuildId);
  var copyFpBtn = document.getElementById('setCopyFpBtn');
  if (copyFpBtn) copyFpBtn.addEventListener('click', function () {
    copyText(curBuildId, function () {
      var old = copyFpBtn.textContent;
      copyFpBtn.textContent = t('已复制', 'Copied');
      setTimeout(function () { copyFpBtn.textContent = old; }, 1200);
    });
  });

  var checkBtn = document.getElementById('setCheckBtn');
  var checkNote = document.getElementById('setCheckNote');
  if (checkBtn) checkBtn.addEventListener('click', function () {
    if (!window.OllamaxUpdate) return;
    checkBtn.disabled = true;
    checkBtn.textContent = t('检查中…', 'Checking…');
    if (checkNote) checkNote.textContent = '';
    window.OllamaxUpdate.check(true).then(function (st) {
      checkBtn.disabled = false;
      checkBtn.textContent = t('立即检查', 'Check now');
      renderUpdateState(st);
      if (checkNote) {
        var notes = {
          'latest': t('已核对服务端指纹，与当前页面完全一致。', 'Verified against server fingerprint — identical.'),
          'ready': t('新构建已静默预取到浏览器缓存。你可以直接刷新页面，或点击右侧「立即启用新版本」。', 'New build is cached in the background. Refresh whenever you like, or apply it now.'),
          'offline': t('当前处于离线或本地文件模式，未发起网络请求。', 'Offline or local file mode — no network requests made.'),
          'pending-edge': t('服务端已标记新构建，页面缓存仍在更新，稍后刷新即可。', 'Server is rolling out the new build; refresh shortly.'),
          'error': t('暂时未能连接到服务器，稍后自动重试。', 'Could not reach the server right now; will retry automatically.')
        };
        checkNote.textContent = notes[st.status] || '';
      }
    });
  });

  var reloadBtn = document.getElementById('setReloadBtn');
  if (reloadBtn) reloadBtn.addEventListener('click', function () {
    if (window.OllamaxUpdate) window.OllamaxUpdate.applyNow();
    else location.reload();
  });

  // Two-step confirm for destructive reset buttons (reverts after 4s)
  function twoStep(btn, labelFn, action) {
    if (!btn) return;
    var armed = false, timer = null;
    function reset() {
      armed = false;
      if (timer) clearTimeout(timer);
      btn.classList.remove('armed');
      btn.textContent = labelFn();
    }
    document.addEventListener('ollamax:langchange', reset);
    btn.addEventListener('click', function () {
      if (!armed) {
        armed = true;
        btn.classList.add('armed');
        btn.textContent = t('再点一次确认', 'Click again to confirm');
        timer = setTimeout(reset, 4000);
      } else {
        if (timer) clearTimeout(timer);
        reset();
        action(btn);
      }
    });
  }

  twoStep(document.getElementById('setResetPrefsBtn'), function () { return t('恢复默认', 'Reset to default'); }, function (btn) {
    if (window.OllamaxTheme) window.OllamaxTheme.reset();
    if (window.OllamaxI18n) window.OllamaxI18n.reset();
    syncThemeUI(); syncLangUI();
    btn.textContent = t('已恢复默认', 'Reset done');
    setTimeout(function () { btn.textContent = t('恢复默认', 'Reset to default'); }, 1500);
  });

  twoStep(document.getElementById('setDeepCleanBtn'), function () { return t('深度清理并刷新', 'Deep clean & reload'); }, function (btn) {
    btn.textContent = t('正在清理…', 'Cleaning…');
    if (window.OllamaxUpdate) window.OllamaxUpdate.cleanCacheAndReload();
  });

  /* ---------- Routing (#settings hash view) ---------- */
  function scrollToHashTarget(hash, instant) {
    var id = (hash || '').replace(/^#/, '');
    var html = root;
    var prevBehavior = html.style.scrollBehavior;
    if (instant) html.style.scrollBehavior = 'auto';
    if (!id || id === 'top') {
      window.scrollTo(0, 0);
    } else {
      var el = document.getElementById(id);
      if (el) {
        var nav = document.getElementById('gnav');
        var navH = nav ? nav.getBoundingClientRect().height : 52;
        var y = el.getBoundingClientRect().top + window.pageYOffset - navH - 12;
        window.scrollTo(0, Math.max(0, y));
      }
    }
    if (instant) requestAnimationFrame(function () { html.style.scrollBehavior = prevBehavior; });
  }

  function enterSettings() {
    // Chromium fires popstate synchronously AND hashchange asynchronously on location.hash change.
    // Guard idempotency so one navigation never runs enterSettings twice (avoids pane reset & double scroll).
    if (settingsOpen && document.body.classList.contains('is-settings') && !view.hidden) return;
    leaveSeq++;
    var h = location.hash;
    if (h && h !== '#settings') lastSiteHash = h;
    settingsOpen = true;
    document.body.classList.add('is-settings');
    view.hidden = false;
    var sb = document.getElementById('settingsBtn');
    if (sb) { sb.classList.add('is-active'); sb.setAttribute('aria-current', 'page'); }

    // Close open mobile menu / desktop flyout via a tagged internal Escape (must not trigger our own Esc-to-leave)
    window.__ollamaxInternalEsc = true;
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    window.__ollamaxInternalEsc = false;

    var saved = lsGet(PANE_KEY);
    setPane(PANES.indexOf(saved) !== -1 ? saved : currentPane);
    syncThemeUI(); syncLangUI(); renderCurrentState();
    scrollToHashTarget('#top', true);
  }

  var leaveSeq = 0;

  // Replace hash URL via history API so browser native fragment jump never races our pixel restore.
  function replaceHashNoScroll(hash) {
    try {
      if (window.history && typeof window.history.replaceState === 'function') {
        window.history.replaceState(window.history.state || null, '', hash);
        return true;
      }
    } catch (_) { /* fall back to location.hash */ }
    return false;
  }

  function leaveSettings(targetHash) {
    if (!settingsOpen && document.body.classList.contains('is-settings') === false) return;
    leaveSeq++;
    var seq = leaveSeq;
    settingsOpen = false;
    document.body.classList.remove('is-settings');
    view.hidden = true;
    var sb = document.getElementById('settingsBtn');
    if (sb) { sb.classList.remove('is-active'); sb.removeAttribute('aria-current'); }
    var targetY = (typeof lastSiteScrollY === 'number' && isFinite(lastSiteScrollY)) ? lastSiteScrollY : 0;
    function restorePixels() {
      var html = root, prev = html.style.scrollBehavior;
      html.style.scrollBehavior = 'auto';
      window.scrollTo(0, targetY);
      requestAnimationFrame(function () { html.style.scrollBehavior = prev; });
    }
    var cur0 = targetHash || '';
    // Restore synchronously once main#top is unhidden so callers observe restored scroll immediately (no rAF starvation race).
    if (cur0 === lastSiteHash || (!cur0 && !lastSiteHash)) restorePixels();
    requestAnimationFrame(function () {
      if (seq !== leaveSeq) return;
      var cur = targetHash || '';
      if (cur === lastSiteHash || (!cur && !lastSiteHash)) {
        restorePixels();
        // Second frame guard protects against browser native fragment/history scroll settling after popstate.
        requestAnimationFrame(function () {
          if (seq !== leaveSeq) return;
          restorePixels();
        });
      } else {
        scrollToHashTarget(cur || '#top', true);
      }
    });
  }

  function onHashChange() {
    var h = location.hash;
    if (h === '#settings') enterSettings();
    else if (settingsOpen) leaveSettings(h);
  }

  window.addEventListener('hashchange', onHashChange);
  window.addEventListener('popstate', onHashChange);

  // Capture pre-navigation hash + scroll position before hash flips to #settings
  document.querySelectorAll('a[href="#settings"]').forEach(function (a) {
    a.addEventListener('click', function (e) {
      e.preventDefault();
      if (location.hash !== '#settings') {
        var h = location.hash;
        lastSiteHash = (h && h !== '#top') ? h : '';
        lastSiteScrollY = window.pageYOffset || 0;
        location.hash = '#settings';
      } else {
        enterSettings();
      }
    });
  });

  var backBtn = document.getElementById('settingsBackBtn');
  if (backBtn) backBtn.addEventListener('click', function (e) {
    e.preventDefault();
    var dest = lastSiteHash || '#top';
    if (location.hash !== dest) {
      if (!replaceHashNoScroll(dest)) location.hash = dest;
    }
    leaveSettings(dest);
  });

  var pill = document.getElementById('buildPill');
  if (pill) pill.addEventListener('click', function () {
    setPane('version');
    if (location.hash !== '#settings') {
      lastSiteHash = location.hash && location.hash !== '#top' ? location.hash : '';
      lastSiteScrollY = window.pageYOffset || 0;
      location.hash = '#settings';
    } else enterSettings();
  });

  document.addEventListener('keydown', function (e) {
    if (window.__ollamaxInternalEsc) return;
    if ((e.metaKey || e.ctrlKey) && e.key === ',') {
      e.preventDefault();
      if (location.hash !== '#settings') {
        lastSiteHash = location.hash && location.hash !== '#top' ? location.hash : '';
        lastSiteScrollY = window.pageYOffset || 0;
        location.hash = '#settings';
      }
    } else if (e.key === 'Escape' && location.hash === '#settings') {
      e.preventDefault();
      var dest = lastSiteHash || '#top';
      if (location.hash !== dest) {
        if (!replaceHashNoScroll(dest)) location.hash = dest;
      }
      leaveSettings(dest);
    }
  });

  // Deep-link on initial load (e.g. user opens .../#settings directly)
  if (location.hash === '#settings') {
    // hide immediately during parse before first paint
    document.body.classList.add('is-settings');
    view.hidden = false;
    settingsOpen = true;
    var savedInit = lsGet(PANE_KEY);
    setPane(PANES.indexOf(savedInit) !== -1 ? savedInit : 'appearance');
    syncThemeUI(); syncLangUI(); renderCurrentState();
    window.scrollTo(0, 0);
    window.addEventListener('load', function () { if (location.hash === '#settings') window.scrollTo(0, 0); });
  }

  window.OllamaxSettings = { open: function (pane) {
    if (location.hash === '#settings') {
      if (!settingsOpen) enterSettings();
      if (pane) setPane(pane);
    } else {
      if (pane) setPane(pane);
      lastSiteHash = location.hash && location.hash !== '#top' ? location.hash : '';
      lastSiteScrollY = window.pageYOffset || 0;
      location.hash = '#settings';
    }
  } };
})();
