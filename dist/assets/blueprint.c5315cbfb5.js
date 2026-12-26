(function () {
  'use strict';
  if (typeof window === "undefined") return;
  var __nsReg = Object.create(null);
  function __req(k) { if (!__nsReg[k]) throw new Error("Missing bundled module: " + k); return __nsReg[k]; }
  // ---- module: core/text-safety.mjs ----
  __nsReg["core/text-safety.mjs"] = (function () {
    /**
     * Ollamax Core · Pure text & URL safety utilities
     * Zero DOM dependency so identical functions run in Node unit tests and in the browser.
     */
    
    function sanitizeText(input, maxChars = 8000) {
      let s = input === null || input === undefined ? '' : String(input);
      // Strip C0 control characters except \t (\x09) and \n (\x0a); strip \r for uniform newlines.
      s = s.replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
      if (typeof maxChars === 'number' && maxChars >= 0) {
        const chars = Array.from(s);
        if (chars.length > maxChars) s = chars.slice(0, maxChars).join('');
      }
      return s;
    }
    
    function isSafeHttpUrl(url) {
      if (typeof url !== 'string' || !url) return false;
      try {
        const u = new URL(url);
        return u.protocol === 'https:' || u.protocol === 'http:';
      } catch (_) {
        return false;
      }
    }
    
    function isLocalHttpUrl(url) {
      if (!isSafeHttpUrl(url)) return false;
      try {
        const host = new URL(url).hostname.toLowerCase();
        return host === '127.0.0.1' || host === 'localhost' || host === '[::1]' || host === '::1';
      } catch (_) {
        return false;
      }
    }
    
    function safeGithubCommitUrl(candidate, sha) {
      const fallback = 'https://github.com/ollamax/ollamax/commit/' + sha;
      if (typeof candidate !== 'string' || !candidate.startsWith('https://github.com/')) return fallback;
      if (/["'\s<>]/.test(candidate)) return fallback;
      return candidate;
    }
    
    function splitCommitMessage(message) {
      const clean = String(message || '').replace(/\r/g, '');
      const nl = clean.indexOf('\n');
      const title = (nl === -1 ? clean : clean.slice(0, nl)).trim();
      const bodyRaw = nl === -1 ? '' : clean.slice(nl + 1).replace(/^\s+|\s+$/g, '').replace(/\n{3,}/g, '\n\n');
      const body = bodyRaw.length > 6000 ? bodyRaw.slice(0, 6000) + '\n…' : bodyRaw;
      return { title, body };
    }
    
    function parsePrNumber(title) {
      if (typeof title !== 'string') return null;
      const m = title.match(/\(#(\d+)\)\s*$/);
      return m ? m[1] : null;
    }
    return { sanitizeText: sanitizeText, isSafeHttpUrl: isSafeHttpUrl, isLocalHttpUrl: isLocalHttpUrl, safeGithubCommitUrl: safeGithubCommitUrl, splitCommitMessage: splitCommitMessage, parsePrNumber: parsePrNumber };
  })();
  // ---- module: modules/commits/logic.mjs ----
  __nsReg["modules/commits/logic.mjs"] = (function () {
    var __m = __req("core/text-safety.mjs"); var safeGithubCommitUrl = __m.safeGithubCommitUrl, parsePrNumber = __m.parsePrNumber;
    /**
     * Pure commit-list normalization, rate-limit backoff and TTL decisions.
     * Behavior matches the production commits.js contract 1:1 because commits.js calls these.
     */
    function normalizeCommitList(list, maxItems = 10) {
      if (!Array.isArray(list)) return null;
      const limit = typeof maxItems === 'number' && maxItems > 0 ? maxItems : 10;
      const out = [];
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        if (!c || typeof c !== 'object' || typeof c.sha !== 'string' || !/^[0-9a-f]{7,40}$/i.test(c.sha)) continue;
        const msg = typeof c.message === 'string' ? c.message : (c.commit && c.commit.message);
        if (typeof msg !== 'string' || !msg.trim()) continue;
        const date = c.date || (c.commit && ((c.commit.author && c.commit.author.date) || (c.commit.committer && c.commit.committer.date))) || '';
        const author = typeof c.author === 'string' ? c.author :
          ((c.author && c.author.login) || (c.commit && c.commit.author && c.commit.author.name) || 'contributor');
        const urlCandidate = typeof c.url === 'string' && c.url.indexOf('https://github.com/') === 0 ? c.url :
          (typeof c.html_url === 'string' ? c.html_url : '');
        out.push({
          sha: c.sha,
          message: msg,
          date: typeof date === 'string' ? date : '',
          author: String(author),
          url: safeGithubCommitUrl(urlCandidate, c.sha)
        });
      }
      return out.length ? out.slice(0, limit) : null;
    }
    
    function computeCooldown(opts, nowMs) {
      const o = opts || {};
      const now = typeof nowMs === 'number' ? nowMs : Date.now();
      const remaining = o.remaining === null || o.remaining === undefined ? null : String(o.remaining);
      const isRateLimit = o.status === 403 || o.status === 429 || remaining === '0';
      if (!isRateLimit) return { isRateLimit: false, until: 0 };
      const resetSec = parseInt(String(o.resetHeader || ''), 10);
      const retryAfterSec = parseInt(String(o.retryAfterHeader || ''), 10);
      let until = !isNaN(resetSec) && resetSec * 1000 > now
        ? resetSec * 1000
        : now + (!isNaN(retryAfterSec) ? retryAfterSec * 1000 : 15 * 60 * 1000);
      until = Math.min(until, now + 60 * 60 * 1000);
      return { isRateLimit: true, until };
    }
    
    function computeManualCooldownLeft(lastManualAt, cooldownMs, nowMs) {
      const last = Number(lastManualAt) || 0;
      return Math.max(0, last + cooldownMs - (typeof nowMs === 'number' ? nowMs : Date.now()));
    }
    
    function isCacheExpired(fetchedAt, ttlMs, nowMs) {
      const now = typeof nowMs === 'number' ? nowMs : Date.now();
      return now - (Number(fetchedAt) || 0) >= ttlMs;
    }
    
    function extractPrNumber(title) {
      return parsePrNumber(title);
    }
    
    function relativeTimeSpec(iso, nowMs) {
      const ts = Date.parse(iso || '');
      if (isNaN(ts)) return null;
      const now = typeof nowMs === 'number' ? nowMs : Date.now();
      const sec = Math.round((ts - now) / 1000);
      const abs = Math.abs(sec);
      let unit = 'second';
      let div = 1;
      if (abs >= 86400) { unit = 'day'; div = 86400; }
      else if (abs >= 3600) { unit = 'hour'; div = 3600; }
      else if (abs >= 60) { unit = 'minute'; div = 60; }
      return { unit, value: Math.round(sec / div), absSeconds: abs };
    }
    return { normalizeCommitList: normalizeCommitList, computeCooldown: computeCooldown, computeManualCooldownLeft: computeManualCooldownLeft, isCacheExpired: isCacheExpired, extractPrNumber: extractPrNumber, relativeTimeSpec: relativeTimeSpec };
  })();
  window.OllamaxCommitLogic = {
    sanitizeText: __req("core/text-safety.mjs").sanitizeText,
    isSafeHttpUrl: __req("core/text-safety.mjs").isSafeHttpUrl,
    isLocalHttpUrl: __req("core/text-safety.mjs").isLocalHttpUrl,
    safeGithubCommitUrl: __req("core/text-safety.mjs").safeGithubCommitUrl,
    splitCommitMessage: __req("core/text-safety.mjs").splitCommitMessage,
    parsePrNumber: __req("core/text-safety.mjs").parsePrNumber,
    normalizeCommitList: __req("modules/commits/logic.mjs").normalizeCommitList,
    computeCooldown: __req("modules/commits/logic.mjs").computeCooldown,
    computeManualCooldownLeft: __req("modules/commits/logic.mjs").computeManualCooldownLeft,
    isCacheExpired: __req("modules/commits/logic.mjs").isCacheExpired,
    extractPrNumber: __req("modules/commits/logic.mjs").extractPrNumber,
    relativeTimeSpec: __req("modules/commits/logic.mjs").relativeTimeSpec
  };
})();
;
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

;
/* Ollamax Blueprint — Interactive engine-slot & hot-plug philosophy demo.
   Philosophy credit: inspired by DeepSeek Harness (built on Cordis plugin architecture).
   Pure DOM manipulation (textContent / classList only, zero innerHTML). */
(function () {
  'use strict';
  var card = document.getElementById('dshpCard');
  if (!card) return;

  var SLOTS = {
    webllm: {
      accent: 'accent-amber',
      file: 'slot://webllm.engine',
      v1: 'WebLLM · WebGPU adapter',
      v2: 'ModelScope CDN · Qwen3 0.6B–4B',
      v3: 'on-device · 0 cloud prompts',
      url: 'playground.html?engine=webllm&fs=1'
    },
    localhttp: {
      accent: 'accent-blue',
      file: 'slot://localhttp.bridge',
      v1: 'OpenAI HTTP · SSE streaming',
      v2: '127.0.0.1:11434 /v1 · Ollama / vLLM',
      v3: 'direct browser → local API',
      url: 'playground.html?engine=localhttp'
    },
    builtin: {
      accent: 'accent-green',
      file: 'slot://chrome.prompt',
      v1: 'window.LanguageModel · Prompt API',
      v2: 'Chrome managed weights (Nano)',
      v3: '0 download by page · on-device',
      url: 'playground.html?engine=builtin&fs=1'
    }
  };

  var state = { slot: 'webllm', plugged: true };
  var slotBtns = card.querySelectorAll('[data-dshp-slot]');
  var winTitle = document.getElementById('dshpWinTitle');
  var v1 = document.getElementById('dshpSpecV1');
  var v2 = document.getElementById('dshpSpecV2');
  var v3 = document.getElementById('dshpSpecV3');
  var tryLink = document.getElementById('dshpTryLink');
  var plugBadge = document.getElementById('dshpPlugBadge');
  var unplugBtn = document.getElementById('dshpUnplugBtn');
  var unplugText = document.getElementById('dshpUnplugText');
  var slotMeta = document.getElementById('dshpSlotMeta');
  var win = document.getElementById('dshpWindow');
  var flipTimer = null;

  function isEn() {
    return document.documentElement.getAttribute('data-lang') === 'en';
  }

  function setBilingualText(el, zh, en) {
    if (!el) return;
    el.setAttribute('data-zh', zh);
    el.setAttribute('data-en', en);
    el.textContent = isEn() ? en : zh;
  }

  function applyAccent(accentClass) {
    card.classList.remove('accent-amber', 'accent-blue', 'accent-green');
    card.classList.add(accentClass);
  }

  function renderSlot(key, animate) {
    if (!SLOTS[key]) key = 'webllm';
    state.slot = key;
    var s = SLOTS[key];
    for (var i = 0; i < slotBtns.length; i++) {
      var on = slotBtns[i].getAttribute('data-dshp-slot') === key;
      slotBtns[i].classList.toggle('is-active', on);
      slotBtns[i].setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    applyAccent(s.accent);
    if (winTitle) winTitle.textContent = s.file;
    if (v1) v1.textContent = s.v1;
    if (v2) v2.textContent = s.v2;
    if (v3) v3.textContent = s.v3;
    if (tryLink) tryLink.setAttribute('href', s.url);

    if (animate && win) {
      win.classList.remove('dshp-flip');
      try { void win.offsetWidth; } catch (_) {}
      win.classList.add('dshp-flip');
      if (flipTimer) clearTimeout(flipTimer);
      flipTimer = setTimeout(function () { win.classList.remove('dshp-flip'); }, 420);
    }
  }

  function renderPlugState() {
    card.classList.toggle('is-unplugged', !state.plugged);
    if (win) win.classList.toggle('is-unplugged', !state.plugged);
    if (plugBadge) plugBadge.textContent = state.plugged ? (isEn() ? 'Plugged in' : '已插入') : (isEn() ? 'Unplugged' : '已拔出');
    setBilingualText(unplugText,
      state.plugged ? '拔出试试（模拟热插拔）' : '重新插回槽位',
      state.plugged ? 'Unplug it (hot-swap demo)' : 'Plug back into slot');
    if (unplugBtn) unplugBtn.setAttribute('aria-pressed', state.plugged ? 'false' : 'true');
    if (slotMeta) slotMeta.textContent = state.plugged ? 'status: connected · ready' : 'status: standby · released';
  }

  for (var i = 0; i < slotBtns.length; i++) {
    slotBtns[i].addEventListener('click', function () {
      renderSlot(this.getAttribute('data-dshp-slot'), true);
    });
  }
  if (unplugBtn) {
    unplugBtn.addEventListener('click', function () {
      state.plugged = !state.plugged;
      renderPlugState();
    });
  }
  document.addEventListener('ollamax:langchange', function () {
    renderPlugState();
  });

  renderSlot('webllm', false);
  renderPlugState();
})();
