/* Ollamax releases.html controller — dual-track changelog & build hash lookup.
   Strict DOM construction via createElement/textContent only (zero innerHTML injection). */
(function () {
  'use strict';

  var L = window.OllamaxReleaseLogic;
  var timelineEl = document.getElementById('rlTimeline');
  if (!L || !timelineEl) return;

  var root = document.documentElement;
  var dataEl = document.getElementById('webCatalogData');
  var rawCatalog = {};
  try { rawCatalog = JSON.parse(dataEl ? dataEl.textContent : '{}') || {}; } catch (e) { rawCatalog = {}; }

  var pageFile = root.getAttribute('data-page-file') || 'releases.html';
  var ownPageBuildId = (root.getAttribute('data-build-id') || '').toLowerCase();
  var ownWebVersion = root.getAttribute('data-web-version') || '';
  var appBaseline = root.getAttribute('data-app-version') || rawCatalog.installerBaseline || '';

  var siblingPages = {};
  if (rawCatalog.livePages && typeof rawCatalog.livePages === 'object') {
    for (var k in rawCatalog.livePages) {
      if (Object.prototype.hasOwnProperty.call(rawCatalog.livePages, k) && typeof rawCatalog.livePages[k] === 'string') {
        siblingPages[k] = rawCatalog.livePages[k].toLowerCase();
      }
    }
  }
  var fullLivePages = {};
  for (var k1 in siblingPages) fullLivePages[k1] = siblingPages[k1];
  fullLivePages[pageFile] = ownPageBuildId;
  var ownGlobalBuildId = L.computeGlobalBuildId(fullLivePages);

  var norm = L.resolveLiveBuildInCatalog(rawCatalog, {
    pages: fullLivePages,
    currentPage: pageFile,
    currentPageBuildId: ownPageBuildId,
    globalBuildId: ownGlobalBuildId
  });

  var inputEl = document.getElementById('rlSearchInput');
  var clearBtn = document.getElementById('rlSearchClearBtn');
  var formEl = document.getElementById('rlSearchForm');
  var resultCountEl = document.getElementById('rlResultCount');
  var emptyEl = document.getElementById('rlEmpty');
  var filterBtns = Array.prototype.slice.call(document.querySelectorAll('[data-rl-filter]'));
  var sampleHashesEl = document.getElementById('rlSampleHashes');

  var statusBanner = document.getElementById('serverStatusBanner');
  var statusText = document.getElementById('serverStatusText');
  var serverWebVerEl = document.getElementById('serverWebVersionVal');
  var reloadBtn = document.getElementById('reloadLatestBtn');
  var feedbackEl = document.getElementById('rlCopyFeedback');

  var validFilters = L.FILTER_TYPES || ['all', 'release', 'archive', 'fix', 'perf', 'feat', 'improve', 'arch'];
  var state = { query: '', filter: 'all' };
  var serverInfo = { state: 'pending', webVersion: '', tag: '', buildId: '', pageBuildId: '', stale: false, msgZh: '', msgEn: '' };
  var lastMatches = [];
  var expandedNewer = {};

  function isEn() {
    return (window.OllamaxI18n && window.OllamaxI18n.lang === 'en') || root.getAttribute('data-lang') === 'en' || root.getAttribute('lang') === 'en';
  }
  function t(zh, en) { return isEn() ? en : zh; }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }

  function copyText(str, cb) {
    var finished = false;
    function finish(ok) {
      if (finished) return;
      finished = true;
      cb(ok);
    }
    function fb() {
      var ok = false;
      try {
        var ta = document.createElement('textarea');
        ta.value = str;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.top = '-9999px';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch (e) { ok = false; }
      finish(ok);
    }
    if (navigator.clipboard && window.isSecureContext) {
      try {
        navigator.clipboard.writeText(str).then(function () { finish(true); }, fb);
      } catch (e) { fb(); }
    } else {
      fb();
    }
  }

  var fbTimer = null;
  function flashFeedback(ok) {
    if (!feedbackEl) return;
    feedbackEl.textContent = ok
      ? t('已复制到剪贴板，可直接粘贴到 Issue 或对话中。', 'Copied to clipboard — ready to paste into an issue or chat.')
      : t('浏览器限制了自动复制，请手动选中上方哈希文本复制。', 'Browser blocked clipboard access; please select and copy the hash manually.');
    if (fbTimer) clearTimeout(fbTimer);
    fbTimer = setTimeout(function () { if (feedbackEl) feedbackEl.textContent = ''; }, 3200);
  }

  function btn(label, cls, onClick) {
    var b = el('button', cls, label);
    b.setAttribute('type', 'button');
    b.addEventListener('click', onClick);
    return b;
  }

  function reasonLabel(r) {
    if (!r) return '';
    var h = r.hash ? (r.hash.length > 20 ? r.hash.slice(0, 18) + '…' : r.hash) : '';
    if (r.field === 'buildId') return t('全局指纹 buildId: ', 'Global buildId: ') + h;
    if (r.field === 'pageBuildId') return t('按页指纹 ', 'Page hash ') + r.page + ': ' + h;
    if (r.field === 'zipSha256') return t('离线 Zip SHA-256: ', 'Zip SHA-256: ') + h;
    if (r.field === 'indexSha256') return t('index.html SHA-256: ', 'index.html SHA-256: ') + h;
    if (r.field === 'versionExact') return t('精确版本号: ', 'Exact version: ') + r.text;
    if (r.field === 'version') return t('版本号匹配: ', 'Version match: ') + r.text;
    if (r.field === 'zipFile') return t('离线包文件名: ', 'Zip filename: ') + r.text;
    return t('更新日志正文关键词', 'Changelog keyword');
  }

  function typeLabel(tp) {
    var mapZh = { feat: '新功能', fix: '修复', perf: '性能', improve: '优化', arch: '架构' };
    var mapEn = { feat: 'Feature', fix: 'Fix', perf: 'Perf', improve: 'Improve', arch: 'Arch' };
    return (isEn() ? mapEn : mapZh)[tp] || tp;
  }

  function buildSampleChips() {
    if (!sampleHashesEl) return;
    while (sampleHashesEl.firstChild) sampleHashesEl.removeChild(sampleHashesEl.firstChild);
    var entries = norm.entries;
    var latestWithBid = null, latestWithPage = null, latestWithZip = null;
    for (var i = 0; i < entries.length; i++) {
      var e = entries[i];
      if (!latestWithBid && e.buildId) latestWithBid = e;
      if (!latestWithPage && e.pages && e.pages['download.html']) latestWithPage = e;
      if (!latestWithZip && e.zipSha256) latestWithZip = e;
    }
    var samples = [];
    if (latestWithBid) samples.push({ label: 'buildId ' + latestWithBid.buildId.slice(0, 10), q: latestWithBid.buildId });
    if (latestWithPage) samples.push({ label: 'download ' + latestWithPage.pages['download.html'].slice(0, 8), q: latestWithPage.pages['download.html'] });
    if (latestWithZip) samples.push({ label: 'Zip ' + latestWithZip.zipSha256.slice(0, 10), q: latestWithZip.zipSha256 });
    samples.slice(0, 3).forEach(function (s) {
      var c = btn(s.label, 'rl-chip mono', function () { applyQuery(s.q, true); });
      c.setAttribute('data-rl-dynamic-sample', s.q.slice(0, 12));
      c.title = t('点击填入并检索：', 'Click to search: ') + s.q;
      sampleHashesEl.appendChild(c);
    });
  }

  function renderStatusBanner() {
    if (!statusBanner || !statusText) return;
    statusBanner.setAttribute('data-state', serverInfo.state);
    statusText.textContent = isEn() ? (serverInfo.msgEn || serverInfo.msgZh) : serverInfo.msgZh;
    if (serverWebVerEl) serverWebVerEl.textContent = serverInfo.webVersion || (serverInfo.state === 'pending' ? t('检测中…', 'Checking…') : '—');
    if (reloadBtn) reloadBtn.hidden = !serverInfo.stale;
  }

  function checkServer() {
    if (location.protocol !== 'http:' && location.protocol !== 'https:') {
      serverInfo.state = 'offline';
      serverInfo.msgZh = '当前通过本地文件直接打开（离线模式）：下方展示的版本与哈希均来自此文件内置的真实构建信息。';
      serverInfo.msgEn = 'Opened directly from local file (offline): all versions and hashes shown below come from this file’s embedded build metadata.';
      renderStatusBanner();
      return Promise.resolve(serverInfo);
    }
    serverInfo.state = 'pending';
    serverInfo.msgZh = '正在与服务器 version.json 比对当前页面指纹…';
    serverInfo.msgEn = 'Comparing current page fingerprint with server version.json…';
    renderStatusBanner();

    var url;
    try {
      var u = new URL('version.json', document.baseURI || location.href);
      u.searchParams.set('_rl', String(Date.now()));
      url = u.href;
    } catch (e) {
      serverInfo.state = 'offline';
      serverInfo.msgZh = '无法构造版本信标地址，已展示本地构建指纹。';
      serverInfo.msgEn = 'Could not build beacon URL; showing local build fingerprints.';
      renderStatusBanner();
      return Promise.resolve(serverInfo);
    }

    return fetch(url, { method: 'GET', cache: 'no-store', credentials: 'same-origin', headers: { Accept: 'application/json' } })
      .then(function (res) {
        if (!res.ok) throw new Error('http ' + res.status);
        return res.json();
      })
      .then(function (vj) {
        if (!vj || typeof vj !== 'object') throw new Error('bad json');
        serverInfo.webVersion = typeof vj.webVersion === 'string' ? vj.webVersion : (vj.tag || '');
        serverInfo.tag = typeof vj.tag === 'string' ? vj.tag : '';
        serverInfo.buildId = typeof vj.buildId === 'string' ? vj.buildId : '';
        var sp = (vj.pages && typeof vj.pages === 'object') ? vj.pages[pageFile] : vj.buildId;
        serverInfo.pageBuildId = typeof sp === 'string' ? sp.toLowerCase() : '';
        var pageStale = !!(serverInfo.pageBuildId && ownPageBuildId && serverInfo.pageBuildId !== ownPageBuildId);
        var verNewer = !!(serverInfo.webVersion && ownWebVersion && serverInfo.webVersion !== ownWebVersion && serverInfo.webVersion.indexOf(appBaseline + '-web.') === 0 && parseInt(serverInfo.webVersion.slice((appBaseline + '-web.').length), 10) > parseInt(ownWebVersion.slice((appBaseline + '-web.').length), 10));
        serverInfo.stale = pageStale || verNewer;
        if (serverInfo.stale) {
          serverInfo.state = 'stale';
          serverInfo.msgZh = '你当前打开的是旧构建（' + (ownWebVersion || '旧编号') + '），服务端已更新到 ' + (serverInfo.webVersion || '新版本') + '。你遇到的 Bug 可能已在新版修复——后台正在静默预取新版，下次刷新即生效。';
          serverInfo.msgEn = 'This tab is on an older build (' + (ownWebVersion || 'legacy') + '); server is now at ' + (serverInfo.webVersion || 'a newer build') + '. Your bug may already be fixed — silent prefetch is updating in the background and a refresh switches over.';
          try { if (window.OllamaxUpdate && typeof window.OllamaxUpdate.check === 'function') window.OllamaxUpdate.check(true); } catch (e0) {}
        } else {
          serverInfo.state = 'fresh';
          serverInfo.msgZh = '✓ 当前打开的页面与服务端指纹完全一致（' + (ownWebVersion || '') + '），无需更新。';
          serverInfo.msgEn = '✓ You are viewing the exact build currently served by the server (' + (ownWebVersion || '') + '). No update needed.';
        }
        renderStatusBanner();
        return serverInfo;
      })
      .catch(function () {
        serverInfo.state = 'offline';
        serverInfo.stale = false;
        serverInfo.msgZh = '暂时无法读取服务端 version.json（离线或网络受限）：下方仍完整展示本构建内置的真实历史档案与指纹。';
        serverInfo.msgEn = 'Server version.json is unreachable right now: the full local ledger and embedded build hashes below are still available.';
        renderStatusBanner();
        return serverInfo;
      });
  }

  function renderNewerBox(entry) {
    var nf = L.summarizeNewerFixes(entry, norm);
    if (!nf.newerCount) {
      return el('p', 'rl-latest-note', t('✓ 这是当前最新的网页编号版本。如需确认自己是否正在运行它，请比对上方本页指纹。', '✓ Latest numbered web release. Compare the page fingerprint above to verify you are running it.'));
    }
    var box = el('div', 'rl-newer-box');
    var newerListPreview = nf.newerVersions.slice().reverse().slice(0, 3).join(', ') + (nf.newerCount > 3 ? '…' : '');
    var headTxt = t(
      '在此构建之后，已有 ' + nf.newerCount + ' 个更新的网页版本（' + newerListPreview + '），累计 ' + nf.totalChanges + ' 项变更，其中修复/性能改进共 ' + nf.fixOrPerfCount + ' 项。',
      'Since this build, ' + nf.newerCount + ' newer web version(s) shipped (' + newerListPreview + ') with ' + nf.totalChanges + ' total changes, including ' + nf.fixOrPerfCount + ' fix/performance improvements.'
    );
    box.appendChild(el('p', 'rl-newer-title', headTxt));

    if (nf.fixItems.length) {
      var orderedFixes = nf.fixItems.slice().reverse();
      var showAll = !!expandedNewer[entry.id];
      var limit = showAll ? orderedFixes.length : Math.min(3, orderedFixes.length);
      var ul = el('ul', 'rl-newer-list');
      for (var i = 0; i < limit; i++) {
        var it = orderedFixes[i];
        var li = el('li');
        li.appendChild(el('span', 'rl-newer-ver mono', '[' + it.version + ']'));
        li.appendChild(el('span', 'rl-newer-ver-txt', isEn() ? it.en : it.zh));
        ul.appendChild(li);
      }
      box.appendChild(ul);
      if (nf.fixItems.length > 3) {
        box.appendChild(btn(
          showAll ? t('收起后续修复列表', 'Show fewer fixes') : t('展开全部 ' + nf.fixItems.length + ' 条后续修复与性能改进', 'Show all ' + nf.fixItems.length + ' subsequent fixes & perf improvements'),
          'rl-inline-toggle',
          function () { expandedNewer[entry.id] = !showAll; render(); }
        ));
      }
    }
    return box;
  }

  function fpLine(label, value, extraNote, allowSearch) {
    var row = el('div', 'rl-fp-line');
    row.appendChild(el('span', 'rl-fp-k', label));
    var valWrap = el('div', 'rl-fp-val');
    if (value) {
      valWrap.appendChild(el('code', 'mono', value));
      valWrap.appendChild(btn(t('复制', 'Copy'), 'rl-mini-btn', function () {
        var self = this;
        copyText(value, function (ok) {
          flashFeedback(ok);
          if (ok) {
            var prev = t('复制', 'Copy');
            self.textContent = t('已复制', 'Copied');
            setTimeout(function () { self.textContent = prev; }, 1200);
          }
        });
      }));
      if (allowSearch) {
        valWrap.appendChild(btn(t('查它', 'Search'), 'rl-mini-btn', function () { applyQuery(value, true); }));
      }
    } else {
      valWrap.appendChild(el('span', '', extraNote || '—'));
    }
    row.appendChild(valWrap);
    return row;
  }

  function renderEntry(match) {
    var entry = match.entry;
    var reasons = match.reasons || [];
    var card = el('article', 'rl-entry' + (reasons.length ? ' is-hit' : '') + (entry.isLiveBuild ? ' is-live' : ''));
    card.setAttribute('data-entry-id', entry.id);
    card.setAttribute('data-kind', entry.kind);
    card.setAttribute('data-baseline', entry.baseline || '');
    card.setAttribute('id', 'entry-' + entry.id.replace(/[^a-zA-Z0-9_-]/g, '-'));

    var head = el('div', 'rl-entry-head');
    head.appendChild(el('span', 'rl-ver-badge mono', entry.displayShort || entry.shortVersion || entry.version));
    if (entry.version && entry.version !== (entry.displayShort || entry.shortVersion)) head.appendChild(el('span', 'rl-full-ver mono', entry.version));
    var isPriorBase = entry.kind === 'release' && entry.baseline && norm.installerBaseline && entry.baseline !== norm.installerBaseline;
    var kindText = entry.isLiveBuild ? t('当前网页编号', 'Current web release') : (entry.kind === 'release' ? (isPriorBase ? t('上一基线编号版', 'Prior baseline release') : t('历史编号版本', 'Past numbered release')) : t('编号前真实构建', 'Pre-numbering build'));
    head.appendChild(el('span', 'rl-kind-tag' + (entry.isLiveBuild ? ' is-cur' : ''), kindText));
    if (entry.timeText || entry.date) head.appendChild(el('time', 'rl-time', entry.timeText || entry.date));
    card.appendChild(head);

    card.appendChild(el('h3', 'rl-entry-title', isEn() ? entry.titleEn : entry.titleZh));
    card.appendChild(el('p', 'rl-entry-sum', isEn() ? entry.summaryEn : entry.summaryZh));

    if (reasons.length) {
      var rBox = el('div', 'rl-match-reasons');
      rBox.appendChild(el('strong', '', t('命中原因：', 'Match reason:')));
      reasons.forEach(function (r) { rBox.appendChild(el('span', 'rl-reason-chip mono', reasonLabel(r))); });
      card.appendChild(rBox);
    }

    var ul = el('ul', 'rl-changes');
    entry.changes.forEach(function (c) {
      var li = el('li');
      li.appendChild(el('span', 'rl-ctype rl-ct-' + c.type, typeLabel(c.type)));
      li.appendChild(el('span', 'rl-cbody', isEn() ? c.en : c.zh));
      ul.appendChild(li);
    });
    card.appendChild(ul);

    card.appendChild(renderNewerBox(entry));

    var fpBlock = el('div', 'rl-fp-block');
    fpBlock.appendChild(fpLine(t('全局指纹 buildId', 'Global buildId'), entry.buildId, t('该构建早于指纹信标，可用下方 index.html SHA-256 定位', 'Pre-beacon build — locate via index.html SHA-256 below'), true));
    if (entry.zipSha256) fpBlock.appendChild(fpLine('Zip SHA-256', entry.zipSha256, '', true));
    if (entry.indexSha256) fpBlock.appendChild(fpLine('index.html SHA-256', entry.indexSha256, '', true));
    if (entry.zipFile) fpBlock.appendChild(fpLine(t('离线 Zip 文件', 'Zip package'), entry.zipFile, '', false));

    var pKeys = Object.keys(entry.pages || {});
    if (pKeys.length) {
      var det = el('details', 'rl-pages-fold');
      det.appendChild(el('summary', '', t('各页面独立指纹（共 ' + pKeys.length + ' 个页面）', 'Per-page fingerprints (' + pKeys.length + ' pages)')));
      var inner = el('div', 'rl-pages-inner');
      pKeys.forEach(function (pk) {
        var r = el('div', 'rl-pg-row');
        r.appendChild(el('span', 'mono', pk));
        r.appendChild(el('code', 'mono', entry.pages[pk]));
        r.appendChild(btn(t('定位', 'Find'), 'rl-mini-btn', function () { applyQuery(entry.pages[pk], true); }));
        inner.appendChild(r);
      });
      det.appendChild(inner);
      fpBlock.appendChild(det);
    }
    card.appendChild(fpBlock);

    var foot = el('div', 'rl-entry-foot');
    var gh = el('a', 'rl-gh-link', t('基于此版本反馈问题（GitHub Issue）↗', 'Report an issue on this version (GitHub) ↗'));
    gh.setAttribute('href', 'https://github.com/ollamax/ollamax/issues/new');
    gh.setAttribute('target', '_blank');
    gh.setAttribute('rel', 'noopener noreferrer');
    foot.appendChild(gh);
    var qCopy = btn(t('复制此构建信息', 'Copy build info'), 'rl-mini-btn', function () {
      var txt = 'version=' + entry.version + ' buildId=' + (entry.buildId || 'n/a') + (entry.zipSha256 ? ' zipSha256=' + entry.zipSha256 : '');
      copyText(txt, function (ok) { flashFeedback(ok); });
    });
    foot.appendChild(qCopy);
    card.appendChild(foot);
    return card;
  }

  function syncUrl() {
    try {
      if (!window.history || !history.replaceState) return;
      var u = new URL(location.href);
      if (state.query) u.searchParams.set('q', inputEl.value.trim()); else u.searchParams.delete('q');
      if (state.filter !== 'all') u.searchParams.set('f', state.filter); else u.searchParams.delete('f');
      history.replaceState(history.state, '', u.pathname + u.search + u.hash);
    } catch (e) {}
  }

  function render() {
    var res = L.searchReleases(norm, state.query, state.filter);
    lastMatches = res.matches || [];
    filterBtns.forEach(function (b) {
      var on = b.getAttribute('data-rl-filter') === state.filter;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    if (clearBtn) clearBtn.hidden = !inputEl.value.length;

    while (timelineEl.firstChild) timelineEl.removeChild(timelineEl.firstChild);
    lastMatches.forEach(function (m) { timelineEl.appendChild(renderEntry(m)); });

    if (emptyEl) emptyEl.hidden = lastMatches.length !== 0;
    if (resultCountEl) {
      var arcCount = norm.entries.filter(function (e) { return e.kind === 'archive'; }).length;
      if (!state.query && state.filter === 'all') {
        resultCountEl.textContent = t(
          '共 ' + norm.entries.length + ' 个真实构建档案（' + (norm.entries.length - arcCount) + ' 个 web.X 编号版本 + ' + arcCount + ' 个编号前历史构建）',
          norm.entries.length + ' real build records (' + (norm.entries.length - arcCount) + ' numbered web.X + ' + arcCount + ' pre-numbering builds)'
        );
      } else {
        resultCountEl.textContent = t('命中 ' + lastMatches.length + ' / 共 ' + norm.entries.length + ' 个构建档案', 'Matched ' + lastMatches.length + ' of ' + norm.entries.length + ' build records');
      }
    }
  }

  function applyQuery(q, scrollToResults) {
    state.query = String(q == null ? '' : q);
    inputEl.value = state.query;
    render();
    syncUrl();
    if (scrollToResults) {
      try {
        var sec = document.getElementById('lookupSection');
        var navH = 56;
        if (sec) {
          var prev = root.style.scrollBehavior;
          root.style.scrollBehavior = 'auto';
          window.scrollTo(0, sec.getBoundingClientRect().top + window.pageYOffset - navH - 10);
          root.style.scrollBehavior = prev;
        }
      } catch (e) {}
    }
  }

  inputEl.addEventListener('input', function () {
    state.query = inputEl.value;
    render();
    syncUrl();
  });
  if (formEl) formEl.addEventListener('submit', function (e) {
    e.preventDefault();
    state.query = inputEl.value;
    render();
    syncUrl();
    if (lastMatches.length === 1) {
      try {
        var first = timelineEl.firstChild;
        if (first && first.scrollIntoView) first.scrollIntoView({ block: 'start', behavior: 'smooth' });
      } catch (e2) {}
    }
  });
  if (clearBtn) clearBtn.addEventListener('click', function () { applyQuery('', false); inputEl.focus(); });

  filterBtns.forEach(function (b) {
    b.addEventListener('click', function () {
      var f = b.getAttribute('data-rl-filter') || 'all';
      state.filter = validFilters.indexOf(f) !== -1 ? f : 'all';
      render();
      syncUrl();
    });
  });

  Array.prototype.slice.call(document.querySelectorAll('[data-rl-sample]')).forEach(function (chip) {
    chip.addEventListener('click', function () {
      applyQuery(chip.getAttribute('data-rl-sample') || '', false);
      inputEl.focus();
    });
  });

  var resetBtn = document.getElementById('rlResetFilterBtn');
  if (resetBtn) resetBtn.addEventListener('click', function () {
    state.filter = 'all';
    applyQuery('', false);
    inputEl.focus();
  });

  var cpPageBtn = document.getElementById('copyPageBuildBtn');
  if (cpPageBtn) cpPageBtn.addEventListener('click', function () { copyText(ownPageBuildId, flashFeedback); });
  var cpGlobalBtn = document.getElementById('copyGlobalBuildBtn');
  if (cpGlobalBtn) cpGlobalBtn.addEventListener('click', function () { copyText(ownGlobalBuildId, flashFeedback); });
  var lookupSelfBtn = document.getElementById('lookupSelfBtn');
  if (lookupSelfBtn) lookupSelfBtn.addEventListener('click', function () {
    state.filter = 'all';
    applyQuery(ownPageBuildId || ownGlobalBuildId, true);
  });
  if (reloadBtn) reloadBtn.addEventListener('click', function () {
    try { location.reload(); } catch (e) {}
  });

  var bugBtn = document.getElementById('copyBugReportBtn');
  function buildBugReportText() {
    return L.formatBugReport({
      webVersion: ownWebVersion,
      installerTag: appBaseline,
      pageBuildId: ownPageBuildId + ' (' + pageFile + ')',
      globalBuildId: ownGlobalBuildId,
      pageFile: pageFile,
      serverWebVersion: serverInfo.webVersion || (location.protocol === 'file:' ? '本地文件预览 / local file' : ''),
      staleText: serverInfo.stale ? '是 / YES — ' + (serverInfo.msgZh || '') : (serverInfo.state === 'fresh' ? '否（与服务端一致） / NO (matches server)' : (serverInfo.state === 'offline' ? '未知（离线或未比对） / Unknown' : '检测中 / checking'))
    }) + '\n\n--- 问题描述 / What happened ---\n';
  }
  if (bugBtn) bugBtn.addEventListener('click', function () {
    copyText(buildBugReportText(), flashFeedback);
  });

  var selfInit = { query: '', filter: 'all' };
  try {
    var sp0 = new URLSearchParams(location.search);
    selfInit.query = sp0.get('q') || '';
    var f0 = sp0.get('f') || 'all';
    selfInit.filter = validFilters.indexOf(f0) !== -1 ? f0 : 'all';
  } catch (e) {}
  state.query = selfInit.query;
  state.filter = selfInit.filter;
  inputEl.value = selfInit.query;

  var curPageFileEl = document.getElementById('curPageFile');
  if (curPageFileEl) curPageFileEl.textContent = pageFile;
  var curPageBidEl = document.getElementById('curPageBuildId');
  if (curPageBidEl) curPageBidEl.textContent = ownPageBuildId || '—';
  var curGlobalBidEl = document.getElementById('curGlobalBuildId');
  if (curGlobalBidEl) curGlobalBidEl.textContent = ownGlobalBuildId || '—';
  var curRunWebEl = document.getElementById('curRunWebVersion');
  if (curRunWebEl) curRunWebEl.textContent = ownWebVersion || '—';

  buildSampleChips();
  renderStatusBanner();
  render();
  checkServer();

  document.addEventListener('ollamax:langchange', function () {
    renderStatusBanner();
    render();
  });

  window.OllamaxReleases = {
    getState: function () {
      return {
        webVersion: ownWebVersion,
        appVersion: appBaseline,
        pageFile: pageFile,
        pageBuildId: ownPageBuildId,
        globalBuildId: ownGlobalBuildId,
        computedPages: fullLivePages,
        serverState: serverInfo.state,
        serverWebVersion: serverInfo.webVersion,
        stale: serverInfo.stale,
        query: state.query,
        filter: state.filter,
        resultCount: lastMatches.length,
        totalEntries: norm.entries.length,
        renderedCards: timelineEl.children.length,
        reasonsSummary: lastMatches.map(function (m) { return m.reasons.map(function (r) { return r.field + (r.page ? ':' + r.page : ''); }); })
      };
    },
    search: function (q, filter) {
      if (filter) state.filter = filter;
      applyQuery(q || '', false);
      return window.OllamaxReleases.getState();
    },
    bugReportText: buildBugReportText,
    recheckServer: checkServer
  };
})();
