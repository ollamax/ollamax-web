/* Ollamax Plugin Market page controller — ModelScope-backed desktop plugin store.
   ES5-style, createElement/textContent only, zero HTML injection, zero runtime network calls. */
(function () {
  'use strict';
  var NS = window.OllamaxMarket;
  var grid = document.getElementById('mktGrid');
  if (!NS || !grid) return;

  var root = document.documentElement;

  function q(id) { return document.getElementById(id); }
  function currentLang() {
    if (window.OllamaxI18n && window.OllamaxI18n.lang) return window.OllamaxI18n.lang;
    return root.getAttribute('data-lang') === 'en' ? 'en' : 'zh';
  }
  function t(zh, en) { return currentLang() === 'zh' ? zh : en; }
  function h(tag, cls, text) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined && text !== null) el.textContent = String(text);
    return el;
  }
  function clear(node) {
    while (node && node.firstChild) node.removeChild(node.firstChild);
  }
  function safeText(value) {
    var s = value === undefined || value === null ? '' : String(value);
    if (currentLang() === 'en' && NS.hasCJK(s)) return '—';
    return s;
  }
  function toast(msg) {
    var el = q('mktToast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('is-on');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('is-on'); }, 2400);
  }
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
  function copyText(text, okZh, okEn) {
    function done(ok) { toast(ok ? t(okZh, okEn) : t('复制失败，请手动选择文本', 'Copy failed — select the text manually')); }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(legacyCopy(text)); });
    } else {
      done(legacyCopy(text));
    }
  }

  /* ---------- Snapshot state ---------- */
  var dataEl = q('marketIndexData');
  var parsed = { ok: false, snapshot: null, errors: ['snapshot data missing'] };
  try {
    parsed = NS.parseSnapshot(dataEl ? dataEl.textContent : '');
  } catch (e) {
    parsed = { ok: false, snapshot: null, errors: [String(e && e.message || e)] };
  }
  var snapshot = parsed.ok ? parsed.snapshot : null;
  var index = snapshot ? snapshot.index : {};
  var plugins = snapshot ? NS.safeIndexPlugins(snapshot) : [];
  var state = { query: '', category: 'all', onlyFeatured: false, sort: 'featured', selected: null };
  var upload = {
    manifestFile: null, manifest: null, manifestErrors: [], manifestWarnings: [],
    manifestSyntaxError: '', manifestReadError: false,
    packFile: null, sha256: '', entry: null, entryError: '', hashError: false,
    busy: false, seq: 0
  };
  var toastTimer = null;
  var lastFocused = null;

  /* ---------- Shared helpers ---------- */
  function findPlugin(name) {
    for (var i = 0; i < plugins.length; i++) {
      if (plugins[i].name === name) return plugins[i];
    }
    return null;
  }
  function clearFilters() {
    state.query = '';
    state.category = 'all';
    state.onlyFeatured = false;
    state.sort = 'featured';
    var s = q('mktSearch'); if (s) s.value = '';
    var f = q('mktOnlyFeatured'); if (f) f.checked = false;
    var so = q('mktSort'); if (so) so.value = 'featured';
    renderChips();
    renderGrid();
  }

  /* ---------- Hero stats & sync meta ---------- */
  function renderStats() {
    var box = q('mktStats');
    if (!box) return;
    clear(box);
    var sum = NS.summarizeMarket(snapshot);
    var cells = [
      ['total', String(sum.total), t('插件总数', 'Plugins')],
      ['categories', String(sum.categories), t('分类', 'Categories')],
      ['featured', String(sum.featured), t('精选', 'Featured')],
      ['size', NS.formatBytes(sum.totalBytes), t('插件包总大小', 'Package size')]
    ];
    for (var i = 0; i < cells.length; i++) {
      var cell = h('div', 'mkt-stat-cell');
      cell.setAttribute('data-mkt-stat', cells[i][0]);
      cell.appendChild(h('span', 'mkt-stat-num', cells[i][1]));
      cell.appendChild(h('span', 'mkt-stat-lbl', cells[i][2]));
      box.appendChild(cell);
    }
  }
  function renderSyncMeta() {
    var rev = q('mktRev');
    if (rev) rev.textContent = snapshot && snapshot.revisionShort ? snapshot.revisionShort : '—';
    var at = q('mktSyncedAt');
    if (at) {
      var iso = snapshot && snapshot.syncedAt ? String(snapshot.syncedAt) : '';
      at.textContent = iso ? iso.replace('T', ' ').replace('Z', ' UTC') : '—';
    }
    var ds = q('mktDatasetLink'); if (ds) ds.setAttribute('href', NS.MARKET_DATASET_URL);
    var ix = q('mktIndexLink'); if (ix) ix.setAttribute('href', NS.MARKET_RAW_INDEX_URL);
  }

  /* ---------- Category chips ---------- */
  function categoryChipLabel(id) {
    if (id === 'all') return t('全部', 'All');
    return NS.categoryLabel(index, id, currentLang());
  }
  function renderChips() {
    var box = q('mktChips');
    if (!box) return;
    clear(box);
    var cats = snapshot ? NS.listCategories(snapshot) : [];
    var allBtn = h('button', 'mkt-chip' + (state.category === 'all' ? ' is-active' : ''));
    allBtn.type = 'button';
    allBtn.setAttribute('data-mkt-cat', 'all');
    allBtn.setAttribute('aria-pressed', state.category === 'all' ? 'true' : 'false');
    allBtn.textContent = categoryChipLabel('all') + ' ' + plugins.length;
    allBtn.addEventListener('click', function () { state.category = 'all'; renderChips(); renderGrid(); });
    box.appendChild(allBtn);
    for (var i = 0; i < cats.length; i++) {
      (function (c) {
        var on = state.category === c.id;
        var b = h('button', 'mkt-chip' + (on ? ' is-active' : ''));
        b.type = 'button';
        b.setAttribute('data-mkt-cat', c.id);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
        b.textContent = categoryChipLabel(c.id) + ' ' + c.count;
        b.addEventListener('click', function () {
          state.category = c.id;
          renderChips();
          renderGrid();
        });
        box.appendChild(b);
      })(cats[i]);
    }
  }

  /* ---------- Catalog grid ---------- */
  function renderResultCount(count) {
    var el = q('mktResultCount');
    if (!el) return;
    if (count === plugins.length) {
      el.textContent = t('共 ' + plugins.length + ' 个插件', plugins.length + (plugins.length === 1 ? ' plugin' : ' plugins'));
    } else {
      el.textContent = t('筛选出 ' + count + ' / ' + plugins.length + ' 个插件', 'Showing ' + count + ' of ' + plugins.length + ' plugins');
    }
  }
  function renderEmpty(title, desc) {
    var box = h('div', 'mkt-empty');
    box.appendChild(h('p', 'mkt-empty-title', title));
    box.appendChild(h('p', 'mkt-empty-desc', desc));
    var btn = h('button', 'mkt-mini-btn', t('清除筛选', 'Clear filters'));
    btn.type = 'button';
    btn.addEventListener('click', clearFilters);
    box.appendChild(btn);
    grid.appendChild(box);
  }
  function buildCard(p, lang) {
    var cat = NS.pluginCategory(p);
    var latest = NS.latestVersion(p);
    var info = NS.packageInfoForVersion(snapshot, latest);
    var card = h('article', 'mkt-card accent-' + NS.categoryAccent(cat));
    card.setAttribute('data-plugin-id', p.name);
    card.setAttribute('data-category', cat);

    var top = h('div', 'mkt-card-top');
    var icon = h('div', 'mkt-card-icon mono', NS.categoryIcon(cat));
    icon.setAttribute('aria-hidden', 'true');
    icon.setAttribute('data-nolang', '');
    top.appendChild(icon);
    var badges = h('div', 'mkt-card-badges');
    if (NS.isFeaturedPlugin(p)) {
      badges.appendChild(h('span', 'mkt-badge mkt-badge-featured', t('精选', 'Featured')));
    }
    badges.appendChild(h('span', 'mkt-badge mkt-badge-cat', NS.categoryLabel(index, cat, lang)));
    top.appendChild(badges);
    card.appendChild(top);

    card.appendChild(h('h3', 'mkt-card-name', NS.pluginDisplayTitle(p, lang)));
    var idEl = h('p', 'mkt-card-id mono', p.name);
    idEl.setAttribute('data-nolang', '');
    card.appendChild(idEl);
    var desc = NS.pluginDisplayDescription(p, lang);
    card.appendChild(h('p', 'mkt-card-desc', desc || t('暂无描述', 'No description yet')));

    var tags = h('div', 'mkt-card-tags');
    if (latest) tags.appendChild(h('span', 'mkt-tag mono', 'v' + latest.version));
    if (cat) tags.appendChild(h('span', 'mkt-tag', NS.categoryLabel(index, cat, lang)));
    if (info.size > 0) tags.appendChild(h('span', 'mkt-tag', NS.formatBytes(info.size)));
    card.appendChild(tags);

    var meta = h('div', 'mkt-card-meta');
    meta.appendChild(h('span', 'mkt-card-author', p.author ? safeText(p.author) : t('社区作者', 'Community author')));
    meta.appendChild(h('span', 'mkt-card-date mono', latest ? NS.formatUnixDate(latest.publishTimestamp) : '—'));
    card.appendChild(meta);

    var foot = h('div', 'mkt-card-foot');
    var actions = h('div', 'mkt-card-actions');
    var dlUrl = latest && latest.source ? NS.sanitizeHttpsUrl(latest.source.url) : '';
    if (dlUrl) {
      var a = h('a', 'mkt-btn-primary', t('下载 .7z', 'Download .7z'));
      a.setAttribute('href', dlUrl);
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener');
      actions.appendChild(a);
    } else {
      var disabled = h('span', 'mkt-btn-disabled', t('暂无下载地址', 'No download URL'));
      actions.appendChild(disabled);
    }
    var detailBtn = h('button', 'mkt-btn-mini', t('详情', 'Details'));
    detailBtn.type = 'button';
    detailBtn.setAttribute('data-mkt-detail', p.name);
    detailBtn.addEventListener('click', function () { openDetail(p.name); });
    actions.appendChild(detailBtn);
    foot.appendChild(actions);
    card.appendChild(foot);
    return card;
  }
  function renderGrid() {
    if (!grid) return;
    clear(grid);
    if (!parsed.ok || !snapshot) {
      renderResultCount(0);
      renderEmpty(t('索引快照不可用', 'Index snapshot unavailable'), (parsed.errors || []).join('；') || t('请稍后重试。', 'Please try again later.'));
      return;
    }
    var list = NS.filterPlugins(plugins, state);
    renderResultCount(list.length);
    if (!list.length) {
      renderEmpty(t('没有找到匹配的插件', 'No plugins match'), t('试试更换关键词，或清除分类与精选筛选。', 'Try another keyword or clear the category and featured filters.'));
      return;
    }
    var lang = currentLang();
    for (var i = 0; i < list.length; i++) grid.appendChild(buildCard(list[i], lang));
  }

  /* ---------- Detail modal ---------- */
  function detailRow(labelZh, labelEn, value, mono) {
    var row = h('div', 'mkt-detail-row');
    row.appendChild(h('span', 'mkt-detail-label', t(labelZh, labelEn)));
    var v = h('span', 'mkt-detail-value' + (mono ? ' mono' : ''), value);
    if (mono) v.setAttribute('data-nolang', '');
    row.appendChild(v);
    return row;
  }
  function copyBtn(labelZh, labelEn, text) {
    var b = h('button', 'mkt-btn-mini', t(labelZh, labelEn));
    b.type = 'button';
    b.addEventListener('click', function () {
      copyText(text, '已复制到剪贴板', 'Copied to clipboard');
    });
    return b;
  }
  function renderDetail() {
    var modal = q('mktDetail');
    var body = q('mktDetailBody');
    var titleEl = q('mktDetailTitle');
    if (!modal || !body || !titleEl) return;
    var p = state.selected ? findPlugin(state.selected) : null;
    if (!p) { closeDetail(); return; }
    var lang = currentLang();
    titleEl.textContent = NS.pluginDisplayTitle(p, lang);
    clear(body);
    var desc = NS.pluginDisplayDescription(p, lang);
    body.appendChild(h('p', 'mkt-detail-desc', desc || t('暂无描述', 'No description yet')));

    var latest = NS.latestVersion(p);
    var info = NS.packageInfoForVersion(snapshot, latest);
    var cat = NS.pluginCategory(p);
    var dlUrl = latest && latest.source ? NS.sanitizeHttpsUrl(latest.source.url) : '';
    var sha = info.sha256 || '';
    var gridEl = h('div', 'mkt-detail-grid');
    gridEl.appendChild(detailRow('插件 ID', 'Plugin ID', p.name, true));
    gridEl.appendChild(detailRow('分类', 'Category', NS.categoryLabel(index, cat, lang), false));
    gridEl.appendChild(detailRow('最新版本', 'Latest version', latest ? latest.version : '—', true));
    gridEl.appendChild(detailRow('作者', 'Author', p.author ? safeText(p.author) : '—', false));
    gridEl.appendChild(detailRow('Ollamax 版本范围', 'Ollamax range', latest && latest.engines ? latest.engines.ollamax : '—', true));
    gridEl.appendChild(detailRow('发布时间', 'Published', latest ? NS.formatUnixDate(latest.publishTimestamp) : '—', true));
    gridEl.appendChild(detailRow('插件包', 'Package', info.filename || '—', true));
    gridEl.appendChild(detailRow('插件包大小', 'Package size', NS.formatBytes(info.size), false));
    var labels = NS.pluginLabels(p);
    var labelText = labels.length ? labels.map(function (x) { return NS.labelLabel(index, x, lang); }).join(', ') : '—';
    gridEl.appendChild(detailRow('标签', 'Labels', labelText, false));
    body.appendChild(gridEl);

    var shaBlock = h('div', 'mkt-detail-block');
    shaBlock.appendChild(h('span', 'mkt-detail-label', t('SHA-256 校验值', 'SHA-256 digest')));
    var shaCode = h('code', 'mkt-detail-code mono', sha || '—');
    shaCode.setAttribute('data-nolang', '');
    shaBlock.appendChild(shaCode);
    body.appendChild(shaBlock);

    var urlBlock = h('div', 'mkt-detail-block');
    urlBlock.appendChild(h('span', 'mkt-detail-label', t('下载地址', 'Download URL')));
    var urlCode = h('code', 'mkt-detail-code mono', dlUrl || '—');
    urlCode.setAttribute('data-nolang', '');
    urlBlock.appendChild(urlCode);
    body.appendChild(urlBlock);

    var actions = h('div', 'mkt-detail-actions');
    if (dlUrl) {
      var a = h('a', 'mkt-btn-primary', t('下载 .7z 插件包', 'Download .7z package'));
      a.setAttribute('href', dlUrl);
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener');
      actions.appendChild(a);
    }
    actions.appendChild(copyBtn('复制插件 ID', 'Copy plugin ID', p.name));
    if (sha) actions.appendChild(copyBtn('复制 SHA-256', 'Copy SHA-256', sha));
    if (dlUrl) actions.appendChild(copyBtn('复制下载地址', 'Copy download URL', dlUrl));
    body.appendChild(actions);

    var versions = NS.sortedVersions(p);
    if (versions.length > 1) {
      var vh = h('h3', 'mkt-detail-subhead', t('全部版本', 'All versions'));
      body.appendChild(vh);
      var ul = h('ul', 'mkt-detail-versions');
      for (var i = 0; i < versions.length; i++) {
        (function (ver) {
          var vi = NS.packageInfoForVersion(snapshot, ver);
          var li = h('li', 'mkt-detail-version');
          var meta = h('span', 'mkt-detail-version-meta mono', 'v' + ver.version + ' · ' + NS.formatUnixDate(ver.publishTimestamp) + ' · ' + NS.shortHash(vi.sha256));
          meta.setAttribute('data-nolang', '');
          li.appendChild(meta);
          var vurl = ver.source ? NS.sanitizeHttpsUrl(ver.source.url) : '';
          if (vurl) {
            var va = h('a', 'mkt-btn-mini', t('下载', 'Download'));
            va.setAttribute('href', vurl);
            va.setAttribute('target', '_blank');
            va.setAttribute('rel', 'noopener');
            li.appendChild(va);
          }
          ul.appendChild(li);
        })(versions[i]);
      }
      body.appendChild(ul);
    }
  }
  function openDetail(name) {
    if (!findPlugin(name)) return;
    state.selected = name;
    lastFocused = document.activeElement;
    var modal = q('mktDetail');
    if (!modal) return;
    renderDetail();
    modal.hidden = false;
    root.classList.add('mkt-modal-open');
    var close = q('mktDetailClose');
    if (close && close.focus) close.focus();
  }
  function closeDetail() {
    state.selected = null;
    var modal = q('mktDetail');
    if (modal) modal.hidden = true;
    root.classList.remove('mkt-modal-open');
    if (lastFocused && lastFocused.focus) {
      try { lastFocused.focus(); } catch (e) {}
    }
    lastFocused = null;
  }

  /* ---------- Upload validator / index entry builder ---------- */
  function readTextFile(file) {
    if (file.text) return file.text();
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result || '')); };
      r.onerror = function () { reject(new Error('read failed')); };
      r.readAsText(file);
    });
  }
  function sha256File(file, cb) {
    var called = false;
    function done(err, hex) { if (called) return; called = true; cb(err, hex); }
    function fallback() {
      var r = new FileReader();
      r.onload = function () {
        try { done(null, NS.sha256Hex(new Uint8Array(r.result))); } catch (e) { done(e); }
      };
      r.onerror = function () { done(new Error('read failed')); };
      r.readAsArrayBuffer(file);
    }
    if (window.crypto && window.crypto.subtle && file.arrayBuffer) {
      file.arrayBuffer().then(function (buf) {
        return window.crypto.subtle.digest('SHA-256', buf);
      }).then(function (digest) {
        var bytes = new Uint8Array(digest);
        var hex = '';
        for (var i = 0; i < bytes.length; i++) hex += ('0' + bytes[i].toString(16)).slice(-2);
        done(null, hex);
      }, function () { fallback(); });
    } else {
      fallback();
    }
  }
  function packNameInvalid() {
    return !!(upload.packFile && !NS.PACKAGE_FILENAME_PATTERN.test(upload.packFile.name));
  }
  function uploadStatusModel() {
    if (upload.busy) return { cls: 'is-warn', text: t('正在本地计算 SHA-256…', 'Computing SHA-256 locally…') };
    if (upload.manifestReadError) return { cls: 'is-err', text: t('无法读取清单文件。', 'Could not read the manifest file.') };
    if (upload.manifestSyntaxError) return { cls: 'is-err', text: t('清单不是合法 JSON：', 'Manifest is not valid JSON: ') + upload.manifestSyntaxError };
    if (upload.manifestErrors && upload.manifestErrors.length) {
      return { cls: 'is-err', text: t('清单校验未通过：', 'Manifest validation failed: ') + upload.manifestErrors.join(currentLang() === 'zh' ? '；' : '; ') };
    }
    if (packNameInvalid()) {
      return { cls: 'is-err', text: t('插件包文件名必须是小写安全字符，并匹配 <id>-<version>.7z，例如 ollamax-calculator-0.1.0.7z。', 'Package filename must use lowercase safe characters and match <id>-<version>.7z, e.g. ollamax-calculator-0.1.0.7z.') };
    }
    if (upload.hashError) return { cls: 'is-err', text: t('计算 SHA-256 失败，请重新选择插件包。', 'Could not compute SHA-256 — please choose the package again.') };
    if (upload.entryError) return { cls: 'is-err', text: t('生成索引条目失败：', 'Could not build the index entry: ') + upload.entryError };
    if (upload.manifest && !upload.packFile) {
      return { cls: 'is-ok', text: t('清单校验通过：', 'Manifest valid: ') + upload.manifest.id + ' · v' + upload.manifest.version + t('。请继续选择 .7z 插件包。', '. Now choose the .7z package.') };
    }
    if (upload.manifest && upload.packFile && upload.entry) {
      var v = upload.entry.versions[0];
      var warnN = upload.manifestWarnings ? upload.manifestWarnings.length : 0;
      var warnTxt = warnN ? (currentLang() === 'zh' ? '（含 ' + warnN + ' 条提醒）' : ' (' + warnN + (warnN === 1 ? ' warning)' : ' warnings)')) : '';
      return { cls: 'is-ok', text: t('校验通过：', 'Validation passed: ') + upload.entry.name + ' · v' + v.version + ' · SHA-256 ' + NS.shortHash(v.source.sha256) + warnTxt };
    }
    if (!upload.manifestFile && upload.packFile) {
      return { cls: 'is-warn', text: t('已选择插件包 ' + upload.packFile.name + '，请继续选择 ollamax.plugin.json 清单。', 'Package selected: ' + upload.packFile.name + '. Now choose the ollamax.plugin.json manifest.') };
    }
    return { cls: '', text: t('请选择清单文件与 .7z 插件包开始校验。', 'Choose a manifest file and a .7z package to start validation.') };
  }
  function renderUploadSummary() {
    var box = q('mktUploadSummary');
    var pre = q('mktUploadEntry');
    var hint = q('mktUploadHint');
    var entry = upload.entry;
    if (!entry) {
      if (box) { clear(box); box.hidden = true; }
      if (pre) { pre.textContent = ''; pre.hidden = true; }
      if (hint) hint.hidden = false;
      return;
    }
    if (hint) hint.hidden = true;
    if (pre) {
      pre.textContent = NS.formatIndexEntry(entry);
      pre.hidden = false;
    }
    if (!box) return;
    clear(box);
    var v = entry.versions[0];
    var filename = NS.packageFilenameFromUrl(v.source.url);
    var size = upload.packFile ? upload.packFile.size : 0;
    var rows = [
      [t('插件 ID', 'Plugin ID'), entry.name, true],
      [t('版本', 'Version'), v.version, true],
      [t('分类', 'Category'), NS.categoryLabel(index, entry.metadata.category, currentLang()), false],
      [t('插件包', 'Package'), filename, true],
      [t('插件包大小', 'Package size'), NS.formatBytes(size), false],
      [t('SHA-256', 'SHA-256'), NS.shortHash(v.source.sha256), true]
    ];
    for (var i = 0; i < rows.length; i++) {
      var row = h('div', 'mkt-upload-sum-row');
      row.appendChild(h('span', 'mkt-upload-sum-label', rows[i][0]));
      var val = h('span', 'mkt-upload-sum-value' + (rows[i][2] ? ' mono' : ''), rows[i][1]);
      if (rows[i][2]) val.setAttribute('data-nolang', '');
      row.appendChild(val);
      box.appendChild(row);
    }
    if (upload.manifestWarnings && upload.manifestWarnings.length) {
      var wr = h('div', 'mkt-upload-sum-row is-warn');
      wr.appendChild(h('span', 'mkt-upload-sum-label', t('提醒', 'Warnings')));
      wr.appendChild(h('span', 'mkt-upload-sum-value', upload.manifestWarnings.join('; ')));
      box.appendChild(wr);
    }
    box.hidden = false;
  }
  function renderUpload() {
    var statusEl = q('mktUploadStatus');
    if (statusEl) {
      var model = uploadStatusModel();
      statusEl.textContent = model.text;
      statusEl.className = 'mkt-status-line' + (model.cls ? ' ' + model.cls : '');
    }
    var dl = q('mktDownloadEntryBtn');
    var cp = q('mktCopyEntryBtn');
    if (dl) dl.disabled = !upload.entry;
    if (cp) cp.disabled = !upload.entry;
    renderUploadSummary();
  }
  function tryStartHash(seq) {
    if (seq !== upload.seq) return;
    if (!upload.manifest || (upload.manifestErrors && upload.manifestErrors.length) || !upload.packFile || packNameInvalid()) {
      renderUpload();
      return;
    }
    upload.busy = true;
    upload.hashError = false;
    upload.entry = null;
    upload.entryError = '';
    renderUpload();
    sha256File(upload.packFile, function (err, hex) {
      if (seq !== upload.seq) return;
      upload.busy = false;
      if (err) {
        upload.hashError = true;
        renderUpload();
        return;
      }
      upload.sha256 = hex;
      try {
        upload.entry = NS.buildIndexEntry(upload.manifest, {
          filename: upload.packFile.name,
          sha256: hex
        });
        upload.entryError = '';
      } catch (e) {
        upload.entry = null;
        upload.entryError = String(e && e.message || e);
      }
      renderUpload();
    });
  }
  function onUploadInputsChanged() {
    var mf = q('mktManifestFile') ? (q('mktManifestFile').files && q('mktManifestFile').files[0]) || null : null;
    var pf = q('mktPackFile') ? (q('mktPackFile').files && q('mktPackFile').files[0]) || null : null;
    upload.seq++;
    var seq = upload.seq;
    upload.manifestFile = mf;
    upload.packFile = pf;
    upload.manifest = null;
    upload.manifestErrors = [];
    upload.manifestWarnings = [];
    upload.manifestSyntaxError = '';
    upload.manifestReadError = false;
    upload.sha256 = '';
    upload.entry = null;
    upload.entryError = '';
    upload.hashError = false;
    upload.busy = false;
    if (!mf) {
      renderUpload();
      return;
    }
    renderUpload();
    readTextFile(mf).then(function (text) {
      if (seq !== upload.seq) return;
      var manifest;
      try {
        manifest = JSON.parse(text);
      } catch (e) {
        upload.manifestSyntaxError = String(e && e.message || e);
        renderUpload();
        return;
      }
      var result = NS.validateManifest(manifest);
      upload.manifest = manifest;
      upload.manifestErrors = result.errors || [];
      upload.manifestWarnings = result.warnings || [];
      tryStartHash(seq);
    }, function () {
      if (seq !== upload.seq) return;
      upload.manifestReadError = true;
      renderUpload();
    });
  }
  function downloadEntry() {
    if (!upload.entry) return;
    var text = NS.formatIndexEntry(upload.entry);
    var blob = new Blob([text], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'index-entry.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
    toast(t('已下载 index-entry.json', 'Downloaded index-entry.json'));
  }
  function publishStepsText() {
    var entryText = upload.entry ? NS.formatIndexEntry(upload.entry).trim() : '<生成的 index 条目>';
    if (currentLang() === 'zh') {
      return [
        'Ollamax 插件发布步骤',
        '1. 准备 ollamax.plugin.json 与插件资源目录。',
        '2. 运行：ollamax-market pack --dir <dir> --out packages/<id>-<version>.7z',
        '3. 把下方条目并入魔搭数据集 index.json 的 plugins 数组：',
        entryText,
        '4. 在魔搭数据集上传插件包与 index.json：',
        '   https://www.modelscope.cn/datasets/jfjijiogkijijg/ollamax-plugins/files'
      ].join('\n');
    }
    return [
      'Ollamax plugin publishing steps',
      '1. Prepare ollamax.plugin.json and your plugin resource directory.',
      '2. Run: ollamax-market pack --dir <dir> --out packages/<id>-<version>.7z',
      '3. Merge the entry below into the plugins array of the ModelScope index.json:',
      entryText,
      '4. Upload the package and index.json to the ModelScope dataset:',
      '   https://www.modelscope.cn/datasets/jfjijiogkijijg/ollamax-plugins/files'
    ].join('\n');
  }

  /* ---------- Wiring ---------- */
  function renderAll() {
    renderStats();
    renderSyncMeta();
    renderChips();
    renderGrid();
    if (state.selected) renderDetail();
    renderUpload();
  }
  function bind() {
    var search = q('mktSearch');
    if (search) search.addEventListener('input', function () { state.query = search.value || ''; renderGrid(); });
    var feat = q('mktOnlyFeatured');
    if (feat) feat.addEventListener('change', function () { state.onlyFeatured = !!feat.checked; renderGrid(); });
    var sort = q('mktSort');
    if (sort) sort.addEventListener('change', function () { state.sort = sort.value || 'featured'; renderGrid(); });
    var mf = q('mktManifestFile');
    if (mf) mf.addEventListener('change', onUploadInputsChanged);
    var pf = q('mktPackFile');
    if (pf) pf.addEventListener('change', onUploadInputsChanged);
    var dl = q('mktDownloadEntryBtn');
    if (dl) dl.addEventListener('click', downloadEntry);
    var cpEntry = q('mktCopyEntryBtn');
    if (cpEntry) cpEntry.addEventListener('click', function () {
      if (upload.entry) copyText(NS.formatIndexEntry(upload.entry), '索引条目已复制', 'Index entry copied');
    });
    var cpSteps = q('mktCopyStepsBtn');
    if (cpSteps) cpSteps.addEventListener('click', function () {
      copyText(publishStepsText(), '发布步骤已复制', 'Publish steps copied');
    });
    var cpManifest = q('mktCopyManifest');
    if (cpManifest) cpManifest.addEventListener('click', function () {
      var pre = q('mktManifestTemplate');
      copyText(pre ? pre.textContent : '', '清单模板已复制', 'Manifest template copied');
    });
    var closeBtn = q('mktDetailClose');
    if (closeBtn) closeBtn.addEventListener('click', closeDetail);
    var backdrop = q('mktDetailBackdrop');
    if (backdrop) backdrop.addEventListener('click', closeDetail);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && state.selected) closeDetail();
    });
    document.addEventListener('ollamax:langchange', function () {
      var te = q('mktToast');
      if (te) { te.classList.remove('is-on'); te.textContent = ''; }
      renderAll();
    });
  }

  window.OllamaxMarketApp = {
    getState: function () {
      return { query: state.query, category: state.category, onlyFeatured: state.onlyFeatured, sort: state.sort, selected: state.selected };
    },
    getUi: function () { return this.getState(); },
    getSnapshot: function () { return snapshot; },
    getPlugins: function () { return plugins; },
    getCatalog: function () { return plugins; },
    getFiltered: function () { return snapshot ? NS.filterPlugins(plugins, state) : []; },
    getUploadEntry: function () { return upload.entry; },
    getUploadState: function () {
      return {
        manifestLoaded: !!upload.manifestFile, manifestValid: !!upload.manifest && upload.manifestErrors.length === 0,
        packLoaded: !!upload.packFile, busy: upload.busy, entry: upload.entry,
        sha256: upload.sha256, errors: upload.manifestErrors.slice(), syntaxError: upload.manifestSyntaxError
      };
    },
    openDetail: openDetail,
    closeDetail: closeDetail,
    clearFilters: clearFilters
  };

  bind();
  renderAll();
})();