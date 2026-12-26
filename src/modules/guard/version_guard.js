/* Ollamax silent build-fingerprint guard
   - Compares local data-build-id with server fingerprint (version.json, fallback HTML parse)
   - On mismatch: prefetches latest HTML into browser HTTP cache via fetch(url, { cache: 'reload' })
   - Verifies prefetched HTML really carries the new fingerprint before marking 'ready'
   - NEVER changes address bar, NEVER auto-reloads, NEVER shows modal banners. */
(function () {
  'use strict';
  function L() { return window.OllamaxGuardLogic; }
  var root = document.documentElement;
  var BUILD_ID = root.getAttribute('data-build-id') || '';
  var APP_VERSION = root.getAttribute('data-app-version') || (root.getAttribute('data-web-version') || '').replace(/-web\.\d+$/, '');
  var WEB_VERSION = root.getAttribute('data-web-version') || APP_VERSION;
  var PAGE_KEY = root.getAttribute('data-page-file') || (location.pathname.split('/').pop() || 'index.html');
  var MIN_GAP = 90 * 1000;
  var TIMER_GAP = 180 * 1000;

  var state = {
    status: location.protocol === 'file:' ? 'offline' : 'idle',
    buildId: BUILD_ID,
    version: APP_VERSION,
    webVersion: WEB_VERSION,
    serverBuildId: null,
    checkedAt: 0,
    lastError: ''
  };
  var inflight = null;
  var lastRunAt = 0;
  var readyKey = 'ollamax:prefetched-build';

  try {
    var prevReady = sessionStorage.getItem(readyKey);
    var initReady = L().restoreInitialReadyState(BUILD_ID, prevReady);
    if (initReady.removeKey) sessionStorage.removeItem(readyKey);
    if (initReady.status === 'ready') {
      state.status = 'ready';
      state.serverBuildId = initReady.serverBuildId;
    }
  } catch (e) {}

  function emit() {
    var dot = document.getElementById('settingsDot');
    if (dot) dot.hidden = state.status !== 'ready';
    var sb = document.getElementById('settingsBtn');
    if (sb) sb.classList.toggle('has-update', state.status === 'ready');
    var pill = document.getElementById('buildPill');
    if (pill) pill.classList.toggle('has-update', state.status === 'ready');
    var snapshot = {};
    for (var k in state) if (Object.prototype.hasOwnProperty.call(state, k)) snapshot[k] = state[k];
    window.dispatchEvent(new CustomEvent('ollamax:updatestate', { detail: snapshot }));
  }

  function beaconUrl() {
    var u = new URL('version.json', document.baseURI || location.href);
    var sp = new URLSearchParams(location.search);
    sp.forEach(function (v, k) { u.searchParams.set(k, v); });
    return L().buildBeaconUrl(u.href, Date.now());
  }

  function extractBuildId(htmlText) { return L().extractBuildIdFromHtml(htmlText); }

  function fetchPageBuild(mode) {
    return fetch(location.href, {
      method: 'GET',
      cache: mode,
      credentials: 'same-origin',
      headers: { Accept: 'text/html' }
    }).then(function (res) {
      if (!res.ok) throw new Error('page http ' + res.status);
      return res.text();
    }).then(extractBuildId);
  }

  function prefetchIntoCache(expectedId) {
    return fetchPageBuild('reload').then(function (foundId) {
      var r = L().classifyPrefetchedBuild({
        localBuildId: BUILD_ID,
        expectedId: expectedId,
        foundId: foundId,
        prevServerBuildId: state.serverBuildId
      });
      state.serverBuildId = r.serverBuildId;
      state.status = r.status;
      try {
        if (r.storeReadyKey) sessionStorage.setItem(readyKey, r.storeReadyKey);
        else if (r.removeReadyKey) sessionStorage.removeItem(readyKey);
      } catch (e) {}
      return r.ready;
    });
  }

  function runCheck(manual) {
    if (inflight) return inflight;
    if (location.protocol === 'file:') { state.status = 'offline'; emit(); return Promise.resolve(state); }
    if (navigator.onLine === false) { state.status = 'offline'; emit(); return Promise.resolve(state); }
    if (!manual && document.visibilityState === 'hidden') return Promise.resolve(state);
    var now = Date.now();
    if (!manual && now - lastRunAt < MIN_GAP) return Promise.resolve(state);
    lastRunAt = now;

    inflight = Promise.resolve().then(function () {
      state.status = L().beginCheckStatus(state.status);
      state.lastError = '';
      emit();
      return fetch(beaconUrl(), {
        method: 'GET',
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { Accept: 'application/json' }
      }).then(function (res) {
        if (!res.ok) throw new Error('beacon http ' + res.status);
        return res.text();
      }).then(function (txt) {
        return L().parseBeaconForPage(txt, PAGE_KEY);
      }).catch(function (beaconErr) {
        return fetchPageBuild('no-cache').then(function (pageId) {
          if (!pageId) throw beaconErr;
          return pageId;
        });
      });
    }).then(function (serverId) {
      state.checkedAt = Date.now();
      var prevServerBuildId = state.serverBuildId;
      var decision = L().classifyServerBeacon({
        localBuildId: BUILD_ID,
        serverId: serverId,
        currentStatus: state.status,
        currentServerBuildId: prevServerBuildId
      });
      state.serverBuildId = decision.serverBuildId;
      if (decision.clearPrefetchedKey) {
        try { sessionStorage.removeItem(readyKey); } catch (e) {}
      }
      if (!decision.shouldPrefetch) {
        state.status = decision.nextStatus;
        return state.status === 'ready';
      }
      return prefetchIntoCache(serverId);
    }).then(function () {}, function (err) {
      state.checkedAt = Date.now();
      state.status = L() ? L().classifyErrorStatus(state.status, navigator.onLine).status : (navigator.onLine ? 'error' : 'offline');
      state.lastError = err && err.message ? String(err.message) : 'network';
    }).then(function () {
      inflight = null;
      emit();
      return state;
    });

    return inflight;
  }

  function cleanCacheAndReload() {
    var tasks = [];
    if (window.caches && caches.keys) {
      tasks.push(caches.keys().then(function (keys) {
        return Promise.all(keys.map(function (k) { return /webllm/i.test(k) ? Promise.resolve(false) : caches.delete(k); }));
      }).catch(function () {}));
    }
    if (navigator.serviceWorker && navigator.serviceWorker.getRegistrations) {
      tasks.push(navigator.serviceWorker.getRegistrations().then(function (regs) {
        return Promise.all(regs.map(function (r) { return r.unregister(); }));
      }).catch(function () {}));
    }
    return Promise.all(tasks).then(function () {
      return fetchPageBuild('reload').catch(function () { return null; });
    }).then(function () {
      location.reload();
    });
  }

  window.OllamaxUpdate = {
    buildId: BUILD_ID,
    pageKey: PAGE_KEY,
    version: APP_VERSION,
    webVersion: WEB_VERSION,
    state: state,
    check: function (manual) { return runCheck(manual !== false); },
    applyNow: function () { location.reload(); },
    cleanCacheAndReload: cleanCacheAndReload
  };

  emit();
  setTimeout(function () { runCheck(false); }, 2500);
  setInterval(function () { runCheck(false); }, TIMER_GAP);
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') runCheck(false);
  });
  window.addEventListener('pageshow', function (ev) {
    if (ev.persisted) { lastRunAt = 0; runCheck(false); }
  });
  window.addEventListener('online', function () { lastRunAt = 0; runCheck(false); });
})();
