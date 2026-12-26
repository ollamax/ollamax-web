/* Ollamax Plugin Market page controller (ES5-style, createElement/textContent only, zero HTML injection) */
(function () {
  'use strict';
  var NS = window.OllamaxMarket;
  var root = document.documentElement;
  var grid = document.getElementById('mktGrid');
  if (!NS || !grid) return;

  var PLUGINS = NS.MARKET_PLUGINS || [];
  var BY_ID = {};
  PLUGINS.forEach(function (p) { BY_ID[p.id] = p; });
  var STORE_KEY = NS.PLUGIN_STATE_KEY;
  var PAPER_ID = 'paper-theme';

  function currentLang() {
    if (window.OllamaxI18n && window.OllamaxI18n.lang) return window.OllamaxI18n.lang;
    return root.getAttribute('data-lang') === 'en' ? 'en' : 'zh';
  }
  function t(zh, en) { return currentLang() === 'zh' ? zh : en; }

  function loadState() {
    var raw = null;
    try { raw = localStorage.getItem(STORE_KEY); } catch (e) {}
    return NS.normalizePluginState(raw);
  }
  var state = loadState();
  var ui = { query: '', category: 'all', onlyInstalled: false, sort: 'featured', activeId: null };
  var resetArmed = false;
  var resetTimer = null;
  var toastTimer = null;
  var mounted = null;

  function persist() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) {}
    applyPaperTheme();
  }

  function isInstalled(p) {
    if (!p) return false;
    if (p.status === 'builtin') return true;
    if (p.status === 'roadmap') return false;
    return NS.isPluginInstalled(state, p.id);
  }
  function isEnabled(p) {
    if (!p) return false;
    if (p.status === 'builtin') return true;
    if (p.status !== 'runnable') return false;
    return NS.isPluginEnabled(state, p.id);
  }
  function isPaperOn() {
    var p = BY_ID[PAPER_ID];
    return !!(p && isInstalled(p) && isEnabled(p));
  }
  function applyPaperTheme() {
    if (isPaperOn()) root.setAttribute('data-plugin-theme', 'paper');
    else root.removeAttribute('data-plugin-theme');
  }

  function h(tag, cls, text) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined && text !== null) el.textContent = String(text);
    return el;
  }
  function clear(node) {
    while (node && node.firstChild) node.removeChild(node.firstChild);
  }
  function toast(msg) {
    var el = document.getElementById('mktToast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('is-on');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('is-on'); }, 2200);
  }

  /* ---------- labels ---------- */
  function statusLabel(p) {
    if (p.status === 'builtin') return t('内置', 'Built-in');
    if (p.status === 'runnable') return t('可运行示例', 'Runnable sample');
    return t('规划中', 'Roadmap');
  }
  function categoryLabel(cat) {
    var m = {
      engine: ['推理引擎', 'Engine'],
      prompt: ['提示词', 'Prompt'],
      tool: ['工具', 'Tool'],
      theme: ['主题', 'Theme'],
      agent: ['Agent', 'Agent']
    };
    var x = m[cat] || [cat, cat];
    return t(x[0], x[1]);
  }
  function permLabel(p) {
    var perms = p.permissions || [];
    if (perms.indexOf('clipboard') >= 0) return t('权限：仅按需剪贴板', 'Permissions: clipboard on demand');
    if (perms.indexOf('local-only') >= 0) return t('权限：仅本机数据', 'Permissions: local data only');
    return t('权限：无额外权限', 'Permissions: none');
  }
  function runtimeLabel(p) {
    if (p.status === 'roadmap') return t('桌面端规划', 'Desktop roadmap');
    if (p.status === 'builtin') return t('内置引擎', 'Built-in engine');
    return t('浏览器沙箱', 'Browser sandbox');
  }

  /* ---------- copy ---------- */
  function legacyCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    var ok = false;
    try { ta.select(); ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }
  function copyText(text) {
    var done = function (ok) {
      toast(ok ? t('已复制到剪贴板', 'Copied to clipboard') : t('复制失败，请手动选择文本复制', 'Copy failed — select the text and copy manually'));
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(legacyCopy(text)); });
    } else {
      done(legacyCopy(text));
    }
  }

  /* ---------- plugin actions ---------- */
  function installPlugin(id, opts) {
    var p = BY_ID[id];
    if (!p || p.status !== 'runnable') return false;
    state = NS.installPlugin(state, id, Date.now());
    persist();
    renderStats();
    if (!opts || opts.toast !== false) toast(t('已安装并启用 · 状态仅保存在本机', 'Installed and enabled · stored locally only'));
    return true;
  }
  function uninstallPlugin(id) {
    var p = BY_ID[id];
    if (!p || p.status !== 'runnable') return false;
    state = NS.uninstallPlugin(state, id);
    if (ui.activeId === id) ui.activeId = null;
    persist();
    renderStats();
    renderCatalog();
    renderInstalled();
    renderRunner();
    toast(t('已卸载并恢复默认', 'Uninstalled and restored defaults'));
    return true;
  }
  function setEnabled(id, on) {
    var p = BY_ID[id];
    if (!p || p.status !== 'runnable' || !isInstalled(p)) return false;
    state = NS.setPluginEnabled(state, id, !!on);
    persist();
    renderStats();
    renderCatalog();
    renderInstalled();
    renderRunner();
    toast(on ? t('已启用', 'Enabled') : t('已停用', 'Disabled'));
    return true;
  }
  function togglePaperTheme() {
    if (isPaperOn()) {
      setEnabled(PAPER_ID, false);
    } else {
      if (!isInstalled(BY_ID[PAPER_ID])) installPlugin(PAPER_ID, { toast: false });
      setEnabled(PAPER_ID, true);
    }
  }
  function openRunner(id) {
    var p = BY_ID[id];
    if (!p || p.status !== 'runnable' || !isInstalled(p)) return;
    ui.activeId = id;
    renderRunner();
    var panel = document.getElementById('mktRunnerPanel');
    if (panel && panel.scrollIntoView) {
      try { panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (e) { panel.scrollIntoView(false); }
    }
  }

  /* ---------- render: stats ---------- */
  function renderStats() {
    var host = document.getElementById('mktStats');
    if (!host) return;
    var s = NS.summarizeCatalog(PLUGINS, state);
    var cells = [
      ['total', String(s.total), t('插件总数', 'Total plugins')],
      ['installed', String(s.installed), t('已安装', 'Installed')],
      ['runnable', String(s.runnable), t('可运行示例', 'Runnable samples')],
      ['enabled', String(s.enabled), t('已启用', 'Enabled')]
    ];
    clear(host);
    cells.forEach(function (c) {
      var cell = h('div', 'mkt-stat-cell');
      cell.setAttribute('data-mkt-stat', c[0]);
      cell.appendChild(h('strong', 'mkt-stat-num', c[1]));
      cell.appendChild(h('span', 'mkt-stat-lbl', c[2]));
      host.appendChild(cell);
    });
  }

  /* ---------- render: catalog cards ---------- */
  function actionButton(label, cls, onClick, disabled) {
    var b = h('button', cls, label);
    b.type = 'button';
    if (disabled) b.disabled = true;
    else b.addEventListener('click', onClick);
    return b;
  }

  function buildCard(p) {
    var card = h('article', 'mkt-card accent-' + (p.accent || 'amber'));
    card.setAttribute('data-plugin-id', p.id);
    card.setAttribute('data-status', p.status);
    card.setAttribute('data-category', p.category);

    var top = h('div', 'mkt-card-top');
    var icon = h('span', 'mkt-card-icon mono', p.icon || 'PL');
    icon.setAttribute('aria-hidden', 'true');
    top.appendChild(icon);
    var badges = h('div', 'mkt-card-badges');
    badges.appendChild(h('span', 'mkt-badge mkt-badge-status is-' + p.status, statusLabel(p)));
    badges.appendChild(h('span', 'mkt-badge mkt-badge-cat', categoryLabel(p.category)));
    top.appendChild(badges);
    card.appendChild(top);

    card.appendChild(h('h3', 'mkt-card-name', t(p.nameZh, p.nameEn)));
    card.appendChild(h('p', 'mkt-card-desc', t(p.descZh, p.descEn)));

    if (p.status === 'roadmap' && (p.noteZh || p.noteEn)) {
      card.appendChild(h('p', 'mkt-card-note', t(p.noteZh, p.noteEn)));
    }

    var tags = h('div', 'mkt-card-tags');
    (p.tags || []).forEach(function (tag) {
      tags.appendChild(h('span', 'mkt-tag', t(tag.zh, tag.en)));
    });
    card.appendChild(tags);

    var meta = h('div', 'mkt-card-meta');
    meta.appendChild(h('span', 'mkt-card-runtime', runtimeLabel(p)));
    meta.appendChild(h('span', 'mkt-card-ver mono', 'v' + p.version));
    card.appendChild(meta);

    var foot = h('div', 'mkt-card-foot');
    foot.appendChild(h('span', 'mkt-card-perm', permLabel(p)));
    var acts = h('div', 'mkt-card-actions');

    if (p.status === 'builtin') {
      var a = h('a', 'mkt-btn-primary mkt-btn-link', t(p.linkZh || '打开试玩页', p.linkEn || 'Open playground') + ' ↗');
      a.href = p.href || 'playground.html';
      acts.appendChild(a);
    } else if (p.status === 'roadmap') {
      acts.appendChild(actionButton(t('规划中 · 暂未开放', 'Roadmap · not yet open'), 'mkt-btn-disabled', null, true));
    } else if (!isInstalled(p)) {
      acts.appendChild(actionButton(t('安装插件', 'Install'), 'mkt-btn-primary', function () {
        installPlugin(p.id);
        ui.activeId = p.id;
        renderCatalog();
        renderInstalled();
        renderRunner();
        var panel = document.getElementById('mktRunnerPanel');
        if (panel && panel.scrollIntoView) { try { panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (e) {} }
      }));
    } else {
      var runCls = ui.activeId === p.id ? 'mkt-btn-primary is-running' : 'mkt-btn-primary';
      acts.appendChild(actionButton(ui.activeId === p.id ? t('运行中', 'Running') : t('运行', 'Run'), runCls, function () {
        openRunner(p.id);
        renderCatalog();
      }));
      acts.appendChild(actionButton(t('卸载', 'Remove'), 'mkt-btn-mini', function () { uninstallPlugin(p.id); }));
    }
    foot.appendChild(acts);
    card.appendChild(foot);
    return card;
  }

  function renderCatalog() {
    if (!grid) return;
    var installedIds = NS.listInstalledIds(state);
    var filtered = NS.filterCatalog(PLUGINS, {
      query: ui.query,
      category: ui.category,
      onlyInstalled: ui.onlyInstalled,
      installedIds: installedIds,
      sort: ui.sort,
      lang: currentLang()
    });
    clear(grid);
    if (!filtered.length) {
      var empty = h('div', 'mkt-empty');
      empty.setAttribute('data-mkt-empty', 'true');
      empty.appendChild(h('p', 'mkt-empty-title', t('没有匹配的插件', 'No matching plugins')));
      empty.appendChild(h('p', 'mkt-empty-desc', t('换个关键词或切回「全部」，也可以清空搜索与筛选。', 'Try another keyword or switch back to All, or clear the filters.')));
      var clearBtn = actionButton(t('清空筛选', 'Clear filters'), 'mkt-mini-btn', function () {
        ui.query = ''; ui.category = 'all'; ui.onlyInstalled = false; ui.sort = 'featured';
        var s = document.getElementById('mktSearch'); if (s) s.value = '';
        var c = document.getElementById('mktOnlyInstalled'); if (c) c.checked = false;
        var so = document.getElementById('mktSort'); if (so) so.value = 'featured';
        syncFilterControls();
        renderCatalog();
      });
      empty.appendChild(clearBtn);
      grid.appendChild(empty);
      return;
    }
    filtered.forEach(function (p) { grid.appendChild(buildCard(p)); });
  }

  /* ---------- render: my plugins ---------- */
  function buildManagedRow(p) {
    var row = h('div', 'mkt-inst-row');
    row.setAttribute('data-mkt-installed', p.id);
    var icon = h('span', 'mkt-inst-icon mono', p.icon || 'PL');
    icon.setAttribute('aria-hidden', 'true');
    row.appendChild(icon);
    var info = h('div', 'mkt-inst-info');
    info.appendChild(h('strong', 'mkt-inst-name', t(p.nameZh, p.nameEn)));
    var sub = p.status === 'builtin'
      ? t('内置引擎 · 始终启用', 'Built-in engine · always on')
      : (isEnabled(p) ? t('已启用 · 状态保存在本机', 'Enabled · stored locally') : t('已停用', 'Disabled'));
    info.appendChild(h('span', 'mkt-inst-sub', sub));
    row.appendChild(info);
    var acts = h('div', 'mkt-inst-actions');
    if (p.status === 'builtin') {
      var a = h('a', 'mkt-btn-mini mkt-btn-link', t('打开 ↗', 'Open ↗'));
      a.href = p.href || 'playground.html';
      acts.appendChild(a);
    } else {
      var on = isEnabled(p);
      var tgl = actionButton(on ? t('停用', 'Disable') : t('启用', 'Enable'), 'mkt-mini-btn' + (on ? '' : ' is-accent'), function () { setEnabled(p.id, !on); });
      tgl.setAttribute('aria-pressed', on ? 'true' : 'false');
      acts.appendChild(tgl);
      acts.appendChild(actionButton(t('卸载', 'Remove'), 'mkt-btn-mini is-danger', function () { uninstallPlugin(p.id); }));
    }
    row.appendChild(acts);
    return row;
  }

  function renderInstalled() {
    var host = document.getElementById('mktInstalledList');
    if (!host) return;
    clear(host);
    var anyRunnable = false;
    PLUGINS.forEach(function (p) {
      if (p.status === 'builtin') { host.appendChild(buildManagedRow(p)); return; }
      if (p.status === 'runnable' && isInstalled(p)) { anyRunnable = true; host.appendChild(buildManagedRow(p)); }
    });
    if (!anyRunnable) {
      var empty = h('p', 'mkt-inst-empty', t('还没有安装示例插件。在上方目录点「安装插件」，安装状态会保存在这台设备的浏览器里，卸载后可立即还原。', 'No sample plugins installed yet. Press Install above — install state is kept in this browser on this device and fully restored on removal.'));
      host.appendChild(empty);
    }
  }

  /* ---------- render: runner ---------- */
  function disposeRunner() {
    if (mounted && typeof mounted === 'function') {
      try { mounted(); } catch (e) {}
    }
    mounted = null;
  }

  function createCtx() {
    return {
      lang: currentLang(),
      t: t,
      h: h,
      copy: copyText,
      isPaperThemeOn: isPaperOn,
      togglePaperTheme: togglePaperTheme
    };
  }

  function renderRunner() {
    var body = document.getElementById('mktRunnerBody');
    var titleEl = document.getElementById('mktRunnerHeading');
    var subEl = document.getElementById('mktRunnerSub');
    if (!body) return;
    disposeRunner();
    clear(body);
    var p = ui.activeId ? BY_ID[ui.activeId] : null;
    if (titleEl) titleEl.textContent = p ? t(p.nameZh, p.nameEn) : t('插件试玩台', 'Plugin sandbox runner');
    if (subEl) {
      subEl.textContent = p
        ? t('浏览器沙箱 · 本地运行 · 零上传', 'Browser sandbox · runs locally · zero upload')
        : t('安装任意示例插件后，它会在这里真实运行', 'Install any sample plugin and it really runs right here');
    }
    if (!p) {
      var ph = h('div', 'mkt-runner-placeholder');
      ph.appendChild(h('p', 'mkt-runner-ph-title', t('从上方目录选一个示例插件', 'Pick a sample plugin from the catalog above')));
      ph.appendChild(h('p', 'mkt-runner-ph-desc', t('安装后会立即启用并在这里运行；每个插件都由真实逻辑驱动，可在「我的插件」里随时停用、卸载或重置。', 'Installing enables it and runs it here. Each one is driven by real logic and can be disabled, removed or reset under My plugins.')));
      body.appendChild(ph);
      return;
    }
    if (p.status !== 'runnable') {
      body.appendChild(h('p', 'mkt-runner-note', t('该插件仍在路线图中，暂不可运行。', 'This plugin is still on the roadmap and cannot run yet.')));
      return;
    }
    if (!isInstalled(p) || !isEnabled(p)) {
      var msg = h('div', 'mkt-runner-placeholder');
      msg.appendChild(h('p', 'mkt-runner-ph-title', t('插件尚未启用', 'Plugin is not enabled')));
      var btn = actionButton(t('安装并运行', 'Install and run'), 'mkt-btn-primary', function () {
        if (!isInstalled(p)) installPlugin(p.id, { toast: false });
        if (!isEnabled(p)) state = NS.setPluginEnabled(state, p.id, true);
        persist();
        renderCatalog(); renderInstalled(); renderRunner();
      });
      msg.appendChild(btn);
      body.appendChild(msg);
      return;
    }
    var mount = h('div', 'mkt-runner-mount');
    mount.setAttribute('data-runner-plugin', p.id);
    body.appendChild(mount);
    var ctx = createCtx();
    try {
      var out = p.run(ctx);
      if (out) mount.appendChild(out);
      if (typeof ctx.__dispose === 'function') mounted = ctx.__dispose;
    } catch (err) {
      var errBox = h('p', 'mkt-status-line is-err', t('插件运行出错：', 'Plugin error: ') + String(err && err.message || err));
      mount.appendChild(errBox);
    }
  }

  /* ---------- render: filter states ---------- */
  function syncFilterControls() {
    var chips = document.querySelectorAll('[data-mkt-cat]');
    Array.prototype.forEach.call(chips, function (chip) {
      var on = chip.getAttribute('data-mkt-cat') === ui.category;
      chip.classList.toggle('is-active', on);
      chip.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    var only = document.getElementById('mktOnlyInstalled');
    if (only) only.checked = ui.onlyInstalled;
  }

  function syncResetBtn() {
    var btn = document.getElementById('mktResetBtn');
    if (!btn) return;
    btn.textContent = resetArmed ? t('再点一次确认重置', 'Click again to confirm reset') : t('重置所有示例插件', 'Reset all sample plugins');
    btn.classList.toggle('is-armed', resetArmed);
  }

  function renderAll() {
    applyPaperTheme();
    renderStats();
    renderCatalog();
    renderInstalled();
    renderRunner();
    syncFilterControls();
    syncResetBtn();
  }

  /* ---------- static controls wiring ---------- */
  var search = document.getElementById('mktSearch');
  if (search) {
    search.addEventListener('input', function () {
      ui.query = search.value || '';
      renderCatalog();
    });
  }
  var sortSel = document.getElementById('mktSort');
  if (sortSel) {
    sortSel.addEventListener('change', function () {
      ui.sort = sortSel.value === 'name' ? 'name' : 'featured';
      renderCatalog();
    });
  }
  var onlyInstalled = document.getElementById('mktOnlyInstalled');
  if (onlyInstalled) {
    onlyInstalled.addEventListener('change', function () {
      ui.onlyInstalled = !!onlyInstalled.checked;
      renderCatalog();
    });
  }
  Array.prototype.forEach.call(document.querySelectorAll('[data-mkt-cat]'), function (chip) {
    chip.addEventListener('click', function () {
      ui.category = chip.getAttribute('data-mkt-cat') || 'all';
      syncFilterControls();
      renderCatalog();
    });
  });
  var resetBtn = document.getElementById('mktResetBtn');
  if (resetBtn) {
    resetBtn.addEventListener('click', function () {
      if (!resetArmed) {
        resetArmed = true;
        syncResetBtn();
        if (resetTimer) clearTimeout(resetTimer);
        resetTimer = setTimeout(function () { resetArmed = false; syncResetBtn(); }, 3200);
        return;
      }
      resetArmed = false;
      if (resetTimer) clearTimeout(resetTimer);
      state = NS.emptyPluginState();
      ui.activeId = null;
      persist();
      renderAll();
      toast(t('已清空所有示例插件安装状态', 'All sample plugin state cleared'));
    });
  }
  var copyManifestBtn = document.getElementById('mktCopyManifest');
  if (copyManifestBtn) {
    copyManifestBtn.addEventListener('click', function () {
      copyText(typeof NS.MANIFEST_TEMPLATE === 'string' ? NS.MANIFEST_TEMPLATE : '{}');
    });
  }

  /* ---------- cross-tab + language sync ---------- */
  window.addEventListener('storage', function (e) {
    if (e && e.key && e.key !== STORE_KEY) return;
    state = loadState();
    renderAll();
  });
  document.addEventListener('ollamax:langchange', function () {
    var toastEl = document.getElementById('mktToast');
    if (toastEl) { toastEl.classList.remove('is-on'); toastEl.textContent = ''; }
    resetArmed = false;
    if (resetTimer) clearTimeout(resetTimer);
    renderAll();
  });

  /* ---------- public API (kept separate from bundled module namespace) ---------- */
  window.OllamaxMarketApp = {
    getState: function () { return JSON.parse(JSON.stringify(state)); },
    getUi: function () {
      return { query: ui.query, category: ui.category, onlyInstalled: ui.onlyInstalled, sort: ui.sort, activeId: ui.activeId };
    },
    getCatalog: function () {
      return PLUGINS.map(function (p) {
        return { id: p.id, status: p.status, category: p.category, installed: isInstalled(p), enabled: isEnabled(p) };
      });
    },
    isPaperThemeOn: isPaperOn,
    install: function (id) { var ok = installPlugin(id, { toast: false }); if (ok) renderAll(); return ok; },
    uninstall: uninstallPlugin,
    setEnabled: setEnabled,
    togglePaperTheme: togglePaperTheme,
    runPlugin: function (id) {
      if (!isInstalled(BY_ID[id]) || !isEnabled(BY_ID[id])) return false;
      ui.activeId = id;
      renderRunner();
      renderCatalog();
      return true;
    },
    reset: function () {
      state = NS.emptyPluginState();
      ui.activeId = null;
      persist();
      renderAll();
      return true;
    }
  };

  applyPaperTheme();
  renderAll();
})();