/* Ollamax main branch commits overview — live from GitHub API with cache, backoff & snapshot fallback */
(function () {
  'use strict';
  var API = 'https://api.github.com/repos/ollamax/ollamax/commits?sha=main&per_page=10';
  var CACHE_KEY = 'ollamax:commits:v1';
  var COOL_KEY = 'ollamax:commits-cooldown';
  var CACHE_TTL = 10 * 60 * 1000;      // 10 min: fresh cache -> zero GitHub requests (saves 60/h unauth quota)
  var MANUAL_COOLDOWN = 45 * 1000;      // manual refresh min gap
  var MANUAL_KEY = 'ollamax:commits-manual-at';
  var lastManualAt = Number(lsGet(MANUAL_KEY)) || 0;
  var openSet = {};
  var inflight = false;

  var listEl = document.getElementById('commitList');
  var statusEl = document.getElementById('cmStatus');
  var refreshBtn = document.getElementById('cmRefreshBtn');
  if (!listEl || !statusEl) return;

  function L() { return window.OllamaxCommitLogic || null; }
  function lsGet(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function t(zh, en) { return window.OllamaxI18n && window.OllamaxI18n.lang === 'en' ? en : zh; }
  function langTag() { return window.OllamaxI18n && window.OllamaxI18n.lang === 'en' ? 'en' : 'zh-CN'; }

  var snapData = { commits: [], fetchedAt: '' };
  try {
    var raw = JSON.parse(document.getElementById('commitsSnapshot').textContent);
    if (raw && Array.isArray(raw.commits)) snapData = raw;
  } catch (e) {}

  function normalize(list) { return L() ? L().normalizeCommitList(list, 10) : null; }

  function relTime(iso) {
    var ts = Date.parse(iso || '');
    if (isNaN(ts)) return '';
    var sec = Math.round((ts - Date.now()) / 1000);
    var abs = Math.abs(sec);
    var unit = 'second', div = 1;
    if (abs >= 86400) { unit = 'day'; div = 86400; }
    else if (abs >= 3600) { unit = 'hour'; div = 3600; }
    else if (abs >= 60) { unit = 'minute'; div = 60; }
    try { return new Intl.RelativeTimeFormat(langTag(), { numeric: 'auto' }).format(Math.round(sec / div), unit); }
    catch (e) { var m = Math.max(1, Math.round(abs / 60)); return t(m + ' 分钟前', m + ' min ago'); }
  }

  function fullTime(iso) {
    var d = new Date(iso || '');
    if (isNaN(d.getTime())) return iso || '';
    return d.toLocaleString(langTag(), { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  }

  var state = { source: 'snapshot', items: [], fetchedAt: snapData.fetchedAt || '', resetAt: 0, err: false };

  function renderList() {
    listEl.textContent = '';
    state.items.forEach(function (c) {
      var msg = c.message.replace(/\r/g, '');
      var nl = msg.indexOf('\n');
      var title = (nl === -1 ? msg : msg.slice(0, nl)).trim();
      var body = nl === -1 ? '' : msg.slice(nl).replace(/^\s+|\s+$/g, '').replace(/\n{3,}/g, '\n\n');
      var prNum = L() ? L().extractPrNumber(title) : null;

      var li = document.createElement('li');
      li.className = 'cm-item';

      var dot = document.createElement('span');
      dot.className = 'cm-node';
      dot.setAttribute('aria-hidden', 'true');
      li.appendChild(dot);

      var main = document.createElement('div');
      main.className = 'cm-main';

      var titleEl = document.createElement('a');
      titleEl.className = 'cm-title';
      titleEl.href = c.url;
      titleEl.target = '_blank';
      titleEl.rel = 'noopener noreferrer';
      titleEl.textContent = title;
      titleEl.title = title;
      main.appendChild(titleEl);

      var meta = document.createElement('div');
      meta.className = 'cm-meta';

      var shaBtn = document.createElement('button');
      shaBtn.type = 'button';
      shaBtn.className = 'cm-sha';
      shaBtn.textContent = c.sha.slice(0, 7);
      shaBtn.title = t('复制完整提交哈希 ', 'Copy full commit SHA ') + c.sha;
      shaBtn.addEventListener('click', function () {
        function ok() {
          shaBtn.textContent = t('已复制', 'Copied');
          shaBtn.classList.add('copied');
          setTimeout(function () { shaBtn.textContent = c.sha.slice(0, 7); shaBtn.classList.remove('copied'); }, 1300);
        }
        if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(c.sha).then(ok, ok);
        else ok();
      });
      meta.appendChild(shaBtn);

      var sep1 = document.createElement('span'); sep1.className = 'cm-sep'; sep1.textContent = '·'; meta.appendChild(sep1);
      var who = document.createElement('span'); who.className = 'cm-author'; who.textContent = c.author; meta.appendChild(who);
      var sep2 = document.createElement('span'); sep2.className = 'cm-sep'; sep2.textContent = '·'; meta.appendChild(sep2);
      var time = document.createElement('time');
      time.className = 'cm-time';
      time.setAttribute('datetime', c.date || '');
      time.title = fullTime(c.date);
      time.textContent = relTime(c.date);
      meta.appendChild(time);

      if (prNum) {
        var pr = document.createElement('a');
        pr.className = 'cm-pr';
        pr.href = 'https://github.com/ollamax/ollamax/pull/' + prNum;
        pr.target = '_blank';
        pr.rel = 'noopener noreferrer';
        pr.textContent = 'PR #' + prNum;
        meta.appendChild(pr);
      }

      main.appendChild(meta);

      if (body) {
        var more = document.createElement('button');
        more.type = 'button';
        more.className = 'cm-more';
        var isOpenInit = !!openSet[c.sha];
        more.setAttribute('aria-expanded', isOpenInit ? 'true' : 'false');
        more.textContent = isOpenInit ? t('收起正文详情', 'Hide commit notes') : t('展开正文详情', 'Show commit notes');
        var box = document.createElement('div');
        box.className = 'cm-body';
        box.hidden = !isOpenInit;
        box.textContent = body.length > 6000 ? body.slice(0, 6000) + '\n…' : body;
        more.addEventListener('click', function () {
          var open = more.getAttribute('aria-expanded') === 'true';
          openSet[c.sha] = !open;
          more.setAttribute('aria-expanded', open ? 'false' : 'true');
          more.textContent = open ? t('展开正文详情', 'Show commit notes') : t('收起正文详情', 'Hide commit notes');
          box.hidden = open;
        });
        main.appendChild(more);
        main.appendChild(box);
      }

      li.appendChild(main);
      listEl.appendChild(li);
    });
  }

  function clockHM(ts) {
    var d = new Date(ts);
    var h = d.getHours(), m = d.getMinutes();
    return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
  }

  function renderStatus() {
    statusEl.className = 'cm-status st-' + state.source;
    statusEl.textContent = '';
    var dot = document.createElement('span');
    dot.className = 'cm-sdot';
    dot.setAttribute('aria-hidden', 'true');
    statusEl.appendChild(dot);
    var span = document.createElement('span');
    if (state.source === 'live') {
      span.textContent = t('实时同步自 GitHub main', 'Live from GitHub main');
    } else if (state.source === 'cache') {
      var mins = Math.max(0, Math.floor((Date.now() - state.fetchedAt) / 60000));
      span.textContent = t('本地缓存 · ', 'Local cache · ') + (mins < 1 ? t('刚刚更新', 'just updated') : (mins + t(' 分钟前更新', ' min ago')));
    } else if (state.source === 'ratelimit') {
      span.textContent = t('GitHub 公共额度已用完 · 将于 ', 'GitHub API rate limit reached · resets ') + clockHM(state.resetAt) + t(' 恢复（展示已有记录）', ' (showing cached/snapshot commits)');
    } else if (state.source === 'offline') {
      span.textContent = t('离线 / 本地预览 · 展示构建时 main 快照', 'Offline / local preview · showing embedded main snapshot');
    } else if (state.source === 'stale') {
      span.textContent = t('暂未连上 GitHub · 展示最近可用记录', 'GitHub unreachable · showing latest cached/snapshot commits');
    } else {
      span.textContent = t('构建时真实快照 · 进入网站后可自动同步', 'Build-time snapshot · syncs automatically when served over HTTP');
    }
    statusEl.appendChild(span);

    if (refreshBtn) {
      var coolLeft = L() ? L().computeManualCooldownLeft(lastManualAt, MANUAL_COOLDOWN, Date.now()) : Math.max(0, lastManualAt + MANUAL_COOLDOWN - Date.now());
      if (inflight) { refreshBtn.disabled = true; refreshBtn.textContent = t('同步中…', 'Syncing…'); }
      else if (state.resetAt > Date.now()) { refreshBtn.disabled = true; refreshBtn.textContent = t('限流恢复后可用', 'Available after reset'); }
      else if (coolLeft > 0) { refreshBtn.disabled = true; refreshBtn.textContent = t('冷却 ', 'Wait ') + Math.ceil(coolLeft / 1000) + 's'; }
      else { refreshBtn.disabled = false; refreshBtn.textContent = t('刷新', 'Refresh'); }
    }
  }

  function cooldownUntil() {
    var c = lsGet(COOL_KEY);
    return c && c.until && c.until > Date.now() ? c.until : 0;
  }

  function fetchCommits(manual) {
    if (inflight || location.protocol === 'file:' || navigator.onLine === false) return;
    var now = Date.now();
    var cool = cooldownUntil();
    if (cool > now) { state.source = 'ratelimit'; state.resetAt = cool; renderStatus(); return; }
    if (manual && now - lastManualAt < MANUAL_COOLDOWN) { renderStatus(); return; }
    if (manual) { lastManualAt = now; lsSet(MANUAL_KEY, lastManualAt); }

    inflight = true;
    renderStatus();
    var ctrl = window.AbortController ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 9000) : null;

    fetch(API, {
      method: 'GET',
      mode: 'cors',
      credentials: 'omit',
      cache: 'default',
      referrerPolicy: 'no-referrer',
      headers: { Accept: 'application/vnd.github+json' },
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (res) {
      var cd = L().computeCooldown({
        status: res.status,
        remaining: res.headers.get('x-ratelimit-remaining'),
        resetHeader: res.headers.get('x-ratelimit-reset') || '',
        retryAfterHeader: res.headers.get('retry-after') || ''
      }, now);
      if (cd.isRateLimit) {
        lsSet(COOL_KEY, { until: cd.until });
        state.source = 'ratelimit';
        state.resetAt = cd.until;
        throw new Error('ratelimit');
      }
      if (!res.ok) throw new Error('http ' + res.status);
      return res.json();
    }).then(function (json) {
      var items = normalize(json);
      if (!items) throw new Error('bad payload');
      var ts = Date.now();
      state.items = items;
      state.fetchedAt = ts;
      state.source = 'live';
      state.resetAt = 0;
      lsSet(CACHE_KEY, { fetchedAt: ts, items: items });
    }).catch(function () {
      state.resetAt = cooldownUntil();
      if (state.resetAt > Date.now()) state.source = 'ratelimit';
      else state.source = state.items.length ? 'stale' : 'snapshot';
      state.err = state.source === 'stale';
    }).then(function () {
      if (timer) clearTimeout(timer);
      inflight = false;
      renderList();
      renderStatus();
    });
  }

  function boot() {
    var cached = lsGet(CACHE_KEY);
    var cItems = cached ? normalize(cached.items) : null;
    if (cItems) { state.items = cItems; state.fetchedAt = cached.fetchedAt || 0; state.source = 'cache'; }
    else { state.items = normalize(snapData.commits) || []; state.fetchedAt = Date.parse(snapData.fetchedAt) || 0; state.source = 'snapshot'; }

    state.resetAt = cooldownUntil();
    if (state.resetAt > Date.now()) state.source = 'ratelimit';

    renderList();
    renderStatus();

    if (location.protocol === 'file:' || navigator.onLine === false) {
      if (state.source !== 'ratelimit') state.source = 'offline';
      renderStatus();
      return;
    }
    if (state.source !== 'ratelimit' && (state.source === 'snapshot' || L().isCacheExpired(state.fetchedAt, CACHE_TTL, Date.now()))) {
      setTimeout(function () { fetchCommits(false); }, 1200);
    }
  }

  if (refreshBtn) refreshBtn.addEventListener('click', function () { fetchCommits(true); });
  window.addEventListener('online', function () {
    if (location.protocol !== 'file:' && state.source !== 'live') fetchCommits(false);
  });
  document.addEventListener('ollamax:langchange', function () { renderList(); renderStatus(); });
  setInterval(function () {
    if (document.visibilityState === 'visible') renderStatus();
  }, 30000);
  setInterval(function () {
    if (refreshBtn && refreshBtn.disabled && Date.now() - lastManualAt < MANUAL_COOLDOWN) renderStatus();
  }, 1000);

  boot();
  window.OllamaxCommits = {
    refresh: function () { fetchCommits(true); },
    forceRefresh: function () { lastManualAt = 0; lsSet(MANUAL_KEY, 0); fetchCommits(true); },
    state: state
  };
})();
