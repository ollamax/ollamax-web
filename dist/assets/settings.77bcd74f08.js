/* Ollamax standalone Settings page (settings.html) — no hash overlay routing */
(function () {
  'use strict';
  var view = document.getElementById('settings');
  if (!view) return;
  var root = document.documentElement;
  root.classList.remove('no-js');
  document.body.classList.remove('is-settings');
  view.hidden = false;

  var PANES = ['appearance', 'version', 'storage'];
  var PANE_KEY = 'ollamax-set-pane';
  var RETURN_KEY = 'ollamax-settings-return';
  var RESTORE_KEY = 'ollamax-restore-y';
  var currentPane = 'appearance';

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
    try {
      if (window.history && history.replaceState) {
        var u = new URL(location.href);
        u.searchParams.set('pane', name);
        history.replaceState(history.state, '', u.pathname + u.search + u.hash);
      }
    } catch (e) {}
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
      cur.setAttribute('data-nolang', '');
      var name = lang === 'zh' ? t('简体中文', 'Simplified Chinese') : 'English';
      cur.textContent = t('当前生效：', 'Active: ') + name + (mode === 'system' ? t('（跟随系统）', ' (System)') : '');
    }
  }
  view.querySelectorAll('[data-lang-opt]').forEach(function (b) {
    b.addEventListener('click', function () {
      if (window.OllamaxI18n) window.OllamaxI18n.set(b.getAttribute('data-lang-opt'));
      syncLangUI();
    });
  });
  document.addEventListener('ollamax:langchange', syncLangUI);

  var curBuildId = root.getAttribute('data-build-id') || '';
  function shortId(id) { return id ? id.slice(0, 12) : '—'; }
  var fpCur = document.getElementById('setFpCur');
  if (fpCur) { fpCur.textContent = shortId(curBuildId); fpCur.setAttribute('data-nolang', ''); }
  var lookupLink = document.getElementById('setLookupFpLink');
  if (lookupLink && curBuildId) lookupLink.setAttribute('href', 'releases.html?q=' + encodeURIComponent(curBuildId));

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
      if (d.serverBuildId) srvLine.textContent = t('服务端指纹：', 'Server fingerprint: ') + shortId(d.serverBuildId);
      else if (d.status === 'checking') srvLine.textContent = t('正在读取服务端构建指纹', 'Reading server build fingerprint');
      else srvLine.textContent = t('自动静默比对本页指纹，不强制刷新当前页面', 'Silent per-page check, never force-reloads this page');
    }
    if (reloadBtn) {
      var ready = d.status === 'ready';
      reloadBtn.classList.toggle('btn-accent', ready);
      reloadBtn.textContent = ready ? t('立即启用新版本', 'Apply new build now') : t('刷新页面', 'Reload page');
    }
  }
  window.addEventListener('ollamax:updatestate', function (e) { renderUpdateState(e.detail); });

  var copyFpBtn = document.getElementById('setCopyFpBtn');
  if (copyFpBtn) copyFpBtn.addEventListener('click', function () {
    copyText(curBuildId, function () {
      copyFpBtn.textContent = t('已复制', 'Copied');
      setTimeout(function () { copyFpBtn.textContent = t('复制', 'Copy'); }, 1200);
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
          'latest': t('已核对服务端本页指纹，与当前页面完全一致。', 'Verified server fingerprint for this page — identical.'),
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

  /* ---------- Standalone WebLLM model weights cache inspector & cleaner ---------- */
  function scanWebModels() {
    var info = document.getElementById('setWebModelsInfo');
    if (!info) return Promise.resolve();
    if (!window.caches || !caches.keys) {
      info.textContent = t('当前环境不支持 Cache Storage（如 file:// 离线预览）。', 'Cache Storage is unavailable in this context (e.g. file://).');
      return Promise.resolve();
    }
    info.textContent = t('正在扫描本机模型缓存…', 'Scanning local model caches…');
    return caches.keys().then(function (keys) {
      var mkeys = keys.filter(function (k) { return /^webllm/i.test(k); });
      if (!mkeys.length) {
        info.textContent = t('当前浏览器没有已缓存的网页模型权重（0 MB）。', 'No web model weights cached in this browser (0 MB).');
        return;
      }
      return Promise.all(mkeys.map(function (k) {
        return caches.open(k).then(function (c) { return c.keys(); }).then(function (reqs) {
          var bytes = 0, files = 0;
          return Promise.all(reqs.map(function (r) {
            files += 1;
            return c.match(r).then(function (res) {
              var len = res && res.headers && res.headers.get('content-length');
              if (len && isFinite(Number(len))) bytes += Number(len);
              return null;
            }).catch(function () {});
          })).then(function () { return { bytes: bytes, files: files }; });
        }).catch(function () { return { bytes: 0, files: 0 }; });
      })).then(function (parts) {
        var bytes = parts.reduce(function (a, p) { return a + p.bytes; }, 0);
        var files = parts.reduce(function (a, p) { return a + p.files; }, 0);
        var mb = (bytes / (1024 * 1024)).toFixed(1);
        info.textContent = t(
          '发现 ' + mkeys.length + ' 个网页模型缓存（' + files + ' 个文件' + (bytes ? '，约 ' + mb + ' MB' : '') + '），只存在本机浏览器中。',
          'Found ' + mkeys.length + ' web model cache(s) (' + files + ' files' + (bytes ? ', ~' + mb + ' MB' : '') + '), stored only in this browser.'
        );
      });
    }).catch(function () {
      info.textContent = t('读取缓存列表失败。', 'Could not read cache list.');
    });
  }

  var refreshModelsBtn = document.getElementById('setRefreshModelsBtn');
  if (refreshModelsBtn) refreshModelsBtn.addEventListener('click', function () { scanWebModels(); });
  twoStep(document.getElementById('setClearWebModelsBtn'), function () { return t('删除网页模型缓存', 'Delete web models'); }, function (btn) {
    btn.textContent = t('正在删除…', 'Deleting…');
    if (!window.caches || !caches.keys) {
      btn.textContent = t('不可用', 'Unavailable');
      return;
    }
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return /^webllm/i.test(k); }).map(function (k) { return caches.delete(k); }));
    }).then(function () {
      scanWebModels().then(function () {
        btn.textContent = t('已删除模型', 'Models deleted');
        setTimeout(function () { btn.textContent = t('删除网页模型缓存', 'Delete web models'); }, 1800);
      });
    });
  });

  /* ---------- Back navigation & Escape ---------- */
  var backInFlight = false;
  function goBack() {
    if (backInFlight) return;
    backInFlight = true;
    var retHref = new URL('index.html', document.baseURI || location.href).href;
    var retY = 0;
    try {
      var raw = sessionStorage.getItem(RETURN_KEY);
      if (raw) {
        var obj = JSON.parse(raw);
        if (obj && obj.href) {
          retHref = obj.href;
          retY = Number(obj.y) || 0;
        }
      }
      sessionStorage.setItem(RESTORE_KEY, String(retY));
    } catch (e) {}
    var hasReturnRecord = false;
    try { hasReturnRecord = !!sessionStorage.getItem(RETURN_KEY); } catch (e) {}
    if (history.length > 1 && hasReturnRecord) {
      var navigated = false;
      window.addEventListener('pagehide', function () { navigated = true; }, { once: true });
      history.back();
      setTimeout(function () {
        if (!navigated && document.getElementById('settings')) location.href = retHref;
      }, 800);
      return;
    }
    location.href = retHref;
  }

  var backBtn = document.getElementById('settingsBackBtn');
  if (backBtn) backBtn.addEventListener('click', function (e) {
    e.preventDefault();
    goBack();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && !window.__ollamaxInternalEsc) {
      var paneOpen = document.querySelector('#settings .m-confirm-open');
      if (paneOpen) return;
      e.preventDefault();
      goBack();
    }
  });

  document.addEventListener('ollamax:langchange', function () {
    syncThemeUI(); syncLangUI();
    if (window.OllamaxUpdate && window.OllamaxUpdate.state) renderUpdateState(window.OllamaxUpdate.state);
  });

  /* Initial pane from ?pane= or saved preference */
  var initPane = 'appearance';
  try {
    var qp = new URLSearchParams(location.search).get('pane');
    if (qp && PANES.indexOf(qp) !== -1) initPane = qp;
    else {
      var saved = lsGet(PANE_KEY);
      if (saved && PANES.indexOf(saved) !== -1) initPane = saved;
    }
  } catch (e) {}
  setPane(initPane);
  syncThemeUI(); syncLangUI();
  if (window.OllamaxUpdate && window.OllamaxUpdate.state) renderUpdateState(window.OllamaxUpdate.state);
  scanWebModels();

  window.OllamaxSettings = {
    open: function (pane) { setPane(pane || currentPane); },
    currentPane: function () { return currentPane; },
    goBack: goBack
  };
})();
