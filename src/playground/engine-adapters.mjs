import { RUNTIME_CDN_URLS, WEBLLM_VERSION, HF_MIRRORS, findRecordInAppConfig, buildAppConfig, buildWasmCandidateUrls, WASM_METADATA } from './catalog.mjs';
import { createSSEParser, createThinkSplitter, parseChatCompletionDelta, normalizeLocalEndpoint, isEngineStaleError } from './protocol.mjs';
import { createPromptStreamNormalizer } from './sampling.mjs';

/**
 * Ollamax Playground · Decoupled Engine Adapters
 * All three adapters share ONE contract:
 *   kind, isMock, checkSupport(), load(target, opts), isReady(), chat(opts),
 *   hasCache(modelId, appConfig), deleteCache(modelId, appConfig), unload(), dispose()
 * onDelta always receives normalized { content, reasoning } deltas (think tags separated).
 */

function windowOrGlobalAbortController(g) {
  if (typeof AbortController === 'function') return new AbortController();
  if (g && typeof g.AbortController === 'function') return new g.AbortController();
  return null;
}

function nowMs(deps) {
  return deps && typeof deps.now === 'function' ? deps.now() : Date.now();
}

function makeAbortError() {
  const e = new Error('aborted');
  e.name = 'AbortError';
  return e;
}

function throwIfAborted(signal) {
  if (signal && signal.aborted) throw makeAbortError();
}

function clamp01(v) {
  const n = Number(v);
  return isNaN(n) ? 0 : (n < 0 ? 0 : (n > 1 ? 1 : n));
}

export function createTimeoutImport(importFn, url, timeoutMs, signal) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timerRef = null;
    const cleanup = () => {
      if (timerRef !== null) { clearTimeout(timerRef); timerRef = null; }
      if (signal && typeof signal.removeEventListener === 'function') signal.removeEventListener('abort', onSigAbort);
    };
    const onSigAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(makeAbortError());
    };
    if (signal) {
      if (signal.aborted) { onSigAbort(); return; }
      signal.addEventListener('abort', onSigAbort, { once: true });
    }
    timerRef = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('runtime import timed out after ' + timeoutMs + 'ms: ' + url));
    }, timeoutMs);
    Promise.resolve()
      .then(() => {
        throwIfAborted(signal);
        return importFn(url);
      })
      .then(
        (mod) => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve(mod);
        },
        (err) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(err);
        }
      );
  });
}

export function loadRuntimeHedged(importFn, urls, timeoutMs = 60000, signal, hedgeDelayMs) {
  const list = (urls && urls.length ? urls : RUNTIME_CDN_URLS).slice();
  // Staggered hedge: try primary CDN alone first; only start backup CDNs if primary stalls.
  // Avoids downloading 3x6.8MB copies simultaneously on healthy home WiFi.
  const staggerMs = typeof hedgeDelayMs === 'number' && hedgeDelayMs >= 0
    ? hedgeDelayMs
    : Math.min(2500, Math.max(15, Math.floor(timeoutMs * 0.25)));
  const hedgeCtrl = (typeof AbortController === 'function') ? new AbortController() : null;
  const combinedSignal = hedgeCtrl ? hedgeCtrl.signal : signal;
  const onOuterAbort = () => { if (hedgeCtrl) hedgeCtrl.abort(); };
  if (signal && hedgeCtrl) {
    if (signal.aborted) hedgeCtrl.abort();
    else signal.addEventListener('abort', onOuterAbort, { once: true });
  }
  const timers = [];
  const deferreds = list.map(() => {
    let resolveFn = null;
    let rejectFn = null;
    const promise = new Promise((res, rej) => { resolveFn = res; rejectFn = rej; });
    return { promise, resolve: resolveFn, reject: rejectFn };
  });
  let finished = false;
  const clearAllTimers = () => {
    while (timers.length) clearTimeout(timers.pop());
  };
  const cancelAll = () => {
    finished = true;
    clearAllTimers();
    if (combinedSignal && typeof combinedSignal.removeEventListener === 'function') {
      combinedSignal.removeEventListener('abort', onCombinedAbort);
    }
    if (hedgeCtrl) hedgeCtrl.abort();
    if (signal && hedgeCtrl && typeof signal.removeEventListener === 'function') {
      signal.removeEventListener('abort', onOuterAbort);
    }
  };
  const onCombinedAbort = () => {
    if (finished) return;
    clearAllTimers();
    for (let i = 0; i < deferreds.length; i++) deferreds[i].reject(makeAbortError());
  };
  if (combinedSignal) {
    if (combinedSignal.aborted) onCombinedAbort();
    else combinedSignal.addEventListener('abort', onCombinedAbort, { once: true });
  }
  deferreds.forEach((d, i) => {
    const launch = () => {
      if (finished || (combinedSignal && combinedSignal.aborted)) return;
      createTimeoutImport(importFn, list[i], timeoutMs, combinedSignal).then(d.resolve, d.reject);
    };
    if (i === 0 || staggerMs === 0) launch();
    else timers.push(setTimeout(launch, i * staggerMs));
  });
  const promises = deferreds.map((d) => d.promise);
  if (typeof Promise.any === 'function') {
    return Promise.any(promises).then((v) => { cancelAll(); return v; }, (e) => { cancelAll(); throw e; });
  }
  return promises[0].then((v) => { cancelAll(); return v; }, (e) => { cancelAll(); throw e; });
}

function defaultImportModule(url) {
  return import(url);
}

function buildWorkerSource(runtimeUrls, bootTimeoutMs) {
  const safeUrls = JSON.stringify(runtimeUrls || RUNTIME_CDN_URLS);
  const timeout = String(bootTimeoutMs || 60000);
  return [
    'const URLS = ' + safeUrls + ';',
    'const BOOT_TIMEOUT_MS = ' + timeout + ';',
    'let handler = null;',
    'const queue = [];',
    'function __wrapOllamaxGpuDevice(dev) {',
    '  try {',
    '    if (dev && dev.lost && typeof dev.lost.then === "function") {',
    '      dev.lost.then(function (info) {',
    '        var r = info && info.reason ? String(info.reason) : "";',
    '        if (r !== "destroyed") {',
    '          try { self.postMessage({ kind: "initProgressCallback", uuid: "", content: { __ollamaxDeviceLost: true, reason: r, message: info && info.message ? String(info.message) : "" } }); } catch (_) {}',
    '        }',
    '      });',
    '    }',
    '  } catch (_) {}',
    '  return dev;',
    '}',
    'try {',
    '  if (typeof GPUAdapter !== "undefined" && GPUAdapter.prototype && typeof GPUAdapter.prototype.requestDevice === "function" && !GPUAdapter.prototype.__ollamaxLostHook) {',
    '    var __origReqDev = GPUAdapter.prototype.requestDevice;',
    '    GPUAdapter.prototype.requestDevice = function () { return __origReqDev.apply(this, arguments).then(__wrapOllamaxGpuDevice); };',
    '    GPUAdapter.prototype.__ollamaxLostHook = true;',
    '  }',
    '} catch (_) {}',
    'self.onmessage = function (e) { if (handler) handler.onmessage(e); else queue.push(e); };',
    'function withTimeout(p, ms, label) {',
    '  return new Promise(function (resolve, reject) {',
    '    var done = false;',
    '    var t = setTimeout(function () { if (!done) { done = true; reject(new Error("boot timeout: " + label)); } }, ms);',
    '    p.then(function (v) { if (!done) { done = true; clearTimeout(t); resolve(v); } }, function (e) { if (!done) { done = true; clearTimeout(t); reject(e); } });',
    '  });',
    '}',
    'var HEDGE_STEP_MS = Math.min(2500, Math.max(250, Math.floor(BOOT_TIMEOUT_MS * 0.04)));',
    'var staggerTimers = [];',
    'function clearStaggerTimers() { for (var i = 0; i < staggerTimers.length; i++) clearTimeout(staggerTimers[i]); staggerTimers.length = 0; }',
    'var bootPromises = URLS.map(function (u, i) {',
    '  return new Promise(function (resolve, reject) {',
    '    function launch() { withTimeout(import(u), BOOT_TIMEOUT_MS, u).then(resolve, reject); }',
    '    if (i === 0) launch(); else staggerTimers.push(setTimeout(launch, i * HEDGE_STEP_MS));',
    '  });',
    '});',
    'Promise.any(bootPromises).then(function (m) {',
    '  clearStaggerTimers();',
    '  handler = new m.WebWorkerMLCEngineHandler();',
    '  for (var i = 0; i < queue.length; i++) handler.onmessage(queue[i]);',
    '  queue.length = 0;',
    '}).catch(function (err) {',
    '  clearStaggerTimers();',
    '  setTimeout(function () { throw (err || new Error("Worker runtime boot failed")); }, 0);',
    '});'
  ].join('\n');
}

/**
 * Streams a WebLLM / OpenAI-like async-iterable or delta callback stream into normalized output.
 */
function createStreamCollector(onDelta, nowFn) {
  const splitter = createThinkSplitter();
  const startAt = nowFn();
  let firstTokenAt = null;
  let firstContentAt = null;
  let lastTokenAt = null;
  let fullContent = '';
  let fullReasoning = '';
  let events = 0;

  function pushParts(contentPart, reasoningPart) {
    const textC = contentPart || '';
    const textR = reasoningPart || '';
    if (!textC && !textR) return;
    events += 1;
    const now = nowFn();
    if (firstTokenAt === null) firstTokenAt = now - startAt;
    lastTokenAt = now - startAt;
    if (textC && firstContentAt === null) firstContentAt = now - startAt;
    fullContent += textC;
    fullReasoning += textR;
    if (typeof onDelta === 'function') onDelta({ content: textC, reasoning: textR });
  }

  function feedWebLLMDelta(delta) {
    if (!delta) return;
    const rawC = typeof delta.content === 'string' ? delta.content : '';
    const rawR = (typeof delta.reasoning_content === 'string' ? delta.reasoning_content : '') ||
      (typeof delta.reasoning === 'string' ? delta.reasoning : '');
    const split = splitter.feed(rawC);
    pushParts(split.content, rawR + split.reasoning);
  }

  function finish() {
    const tail = splitter.end();
    pushParts(tail.content, tail.reasoning);
    return {
      text: fullContent,
      reasoning: fullReasoning,
      chunks: events,
      ttftMs: firstTokenAt,
      firstContentMs: firstContentAt,
      elapsedMs: nowFn() - startAt,
      lastTokenAt: lastTokenAt === null ? null : Math.round(lastTokenAt)
    };
  }

  return Object.freeze({ feedWebLLMDelta, finish });
}


function attachUsageMetrics(res, usage) {
  res.usage = usage || null;
  if (usage && typeof usage === 'object') {
    if (Number.isFinite(usage.prompt_tokens)) res.promptTokens = usage.prompt_tokens;
    if (Number.isFinite(usage.completion_tokens)) res.completionTokens = usage.completion_tokens;
    if (Number.isFinite(usage.total_tokens)) res.totalTokens = usage.total_tokens;
    const extra = usage.extra && typeof usage.extra === 'object' ? usage.extra : null;
    if (extra) {
      if (Number.isFinite(extra.prefill_tokens_per_s)) res.prefillTps = Math.round(extra.prefill_tokens_per_s * 10) / 10;
      if (Number.isFinite(extra.decode_tokens_per_s)) res.decodeTps = Math.round(extra.decode_tokens_per_s * 10) / 10;
      if (Number.isFinite(extra.time_to_first_token_s)) res.engineTtftMs = Math.round(extra.time_to_first_token_s * 1000);
    }
  }
  // Honest fallback estimates from wall-clock when server/engine does not expose extra breakdown.
  if (typeof res.decodeTps !== 'number' && Number.isFinite(res.completionTokens) && res.completionTokens > 0) {
    if (res.completionTokens >= 2 && Number.isFinite(res.lastTokenAt) && res.ttftMs !== null && res.ttftMs !== undefined && res.lastTokenAt > res.ttftMs) {
      // Inter-token span between first and last token covers (N - 1) decode intervals,
      // excluding trailing usage-chunk / RPC round-trip tail latency.
      const spanSec = (res.lastTokenAt - res.ttftMs) / 1000;
      if (spanSec > 0.015) {
        res.decodeTps = Math.round(((res.completionTokens - 1) / spanSec) * 10) / 10;
        res.decodeEstimateMethod = 'inter-token-span';
      }
    }
    if (typeof res.decodeTps !== 'number') {
      const decodeSec = Math.max(0.01, ((res.elapsedMs || 0) - (res.ttftMs || 0)) / 1000);
      if (decodeSec > 0.02) {
        res.decodeTps = Math.round((res.completionTokens / decodeSec) * 10) / 10;
        res.decodeEstimateMethod = 'wall-clock';
      }
    }
  }
  if (typeof res.prefillTps !== 'number' && Number.isFinite(res.promptTokens) && res.promptTokens > 0 && res.ttftMs && res.ttftMs > 20) {
    res.prefillTps = Math.round((res.promptTokens * 1000) / res.ttftMs * 10) / 10;
  }
  if (typeof res.decodeTps === 'number') res.tokensPerSec = res.decodeTps;
  return res;
}

function hasWasmMagicBytes(buf) {
  if (!buf || typeof buf.byteLength !== 'number' || buf.byteLength < 100000) return false;
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  return u8.length > 4 && u8[0] === 0x00 && u8[1] === 0x61 && u8[2] === 0x73 && u8[3] === 0x6d;
}

async function computeSha256Sri(buf, g) {
  const cryptoObj = (g && g.crypto) || (typeof globalThis !== 'undefined' ? globalThis.crypto : null);
  if (!cryptoObj || !cryptoObj.subtle || typeof cryptoObj.subtle.digest !== 'function') return null;
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const digest = await cryptoObj.subtle.digest('SHA-256', bytes);
  const u8 = new Uint8Array(digest);
  const B64 = (g && g.btoa) || (typeof btoa === 'function' ? btoa : null);
  if (typeof B64 !== 'function') return null;
  let bin = '';
  for (let i = 0; i < u8.length; i++) bin += String.fromCharCode(u8[i]);
  return 'sha256-' + B64(bin);
}

/**
 * Pre-fetches the WebLLM WASM kernel across 3 domestic-friendly CDNs with:
 *  - Cache Storage lookup under 'webllm/wasm' (cross-mirror reuse: any mirror hit is re-keyed to primary URL)
 *  - staggered hedge download (single primary first; backups only on stall so healthy WiFi downloads once)
 *  - streaming byte progress, \0asm magic check and SHA-256 SRI check per mirror
 *  - Cache.put under primary URL so WebLLM's own fetchWasmSource() hits cache and never re-downloads.
 * Gracefully skips (non-fatal) when Cache API or crypto.subtle unavailable — caller falls back to native reload.
 */
async function prefetchWasmKernel(targetModelId, appConfig, opts, deps, g, nowFn) {
  const fetchImpl = deps.fetch || (g.fetch ? g.fetch.bind(g) : null);
  if (opts.prefetchWasm === false || typeof fetchImpl !== 'function') return { skipped: true };
  if (typeof g.Request !== 'function' || typeof g.Response !== 'function') return { skipped: true };
  const cachesApi = deps.caches !== undefined ? deps.caches : g.caches;
  if (!cachesApi || typeof cachesApi.open !== 'function') return { skipped: true };

  let cacheStore = null;
  try { cacheStore = await cachesApi.open('webllm/wasm'); } catch (_) { cacheStore = null; }
  if (!cacheStore || typeof cacheStore.match !== 'function' || typeof cacheStore.put !== 'function') {
    return { skipped: true, reason: 'cache-store-incomplete' };
  }

  const signal = opts.signal;
  throwIfAborted(signal);
  const wasmMirrorKey = (opts.configOpts && opts.configOpts.wasmMirrorKey) || (appConfig && opts.wasmMirrorKey) || 'gcore';
  const candidates = buildWasmCandidateUrls(targetModelId, appConfig, wasmMirrorKey);
  if (!candidates.length) return { skipped: true, reason: 'unknown-wasm' };
  const primaryUrl = candidates[0].url;
  const meta = WASM_METADATA[targetModelId] || null;

  async function verifyBuffer(buf) {
    if (!hasWasmMagicBytes(buf)) return false;
    const expectedSri = (appConfig && findRecordInAppConfig(appConfig, targetModelId) && findRecordInAppConfig(appConfig, targetModelId).integrity && findRecordInAppConfig(appConfig, targetModelId).integrity.model_lib) || (meta && meta.sri) || null;
    if (!expectedSri) return true;
    const actual = await computeSha256Sri(buf, g);
    if (!actual) return true; // subtle.digest unavailable: magic + WebLLM native verify still apply
    return actual === expectedSri;
  }

  // 1. Cache-first check across ALL mirrors (switching mirrors never re-downloads a kernel already on disk).
  for (const cand of candidates) {
    try {
      const hit = await cacheStore.match(new g.Request(cand.url));
      if (!hit) continue;
      const buf = await hit.arrayBuffer();
      if (await verifyBuffer(buf)) {
        if (cand.url !== primaryUrl) {
          try { await cacheStore.put(new g.Request(primaryUrl), new g.Response(buf, { status: 200, headers: { 'Content-Type': 'application/wasm' } })); } catch (_) { /* ignore */ }
        }
        return { cached: true, bytes: buf.byteLength, url: cand.url, mirrorKey: cand.key };
      }
    } catch (_) { /* try next candidate */ }
  }

  // 2. Staggered hedge download across mirrors, streaming byte counter & SRI verification.
  const hedgeCtrl = (typeof AbortController === 'function') ? new AbortController() : null;
  const hedgeSignal = hedgeCtrl ? hedgeCtrl.signal : signal;
  const onOuterAbort = () => { if (hedgeCtrl) { try { hedgeCtrl.abort(); } catch (_) { /* ignore */ } } };
  if (signal && hedgeCtrl) {
    if (signal.aborted) hedgeCtrl.abort();
    else signal.addEventListener('abort', onOuterAbort, { once: true });
  }
  const timers = [];
  let settled = false;
  const onBytes = typeof opts.onBytes === 'function' ? opts.onBytes : null;
  const cleanHedge = () => {
    settled = true;
    while (timers.length) clearTimeout(timers.pop());
    if (signal && hedgeCtrl && typeof signal.removeEventListener === 'function') signal.removeEventListener('abort', onOuterAbort);
  };

  async function fetchOne(cand) {
    const res = await fetchImpl(cand.url, { signal: hedgeSignal, mode: 'cors', credentials: 'omit' });
    if (!res || !res.ok) throw new Error('wasm http ' + (res && res.status) + ' from ' + cand.key);
    let buf = null;
    const totalHeader = Number(res.headers && typeof res.headers.get === 'function' ? res.headers.get('content-length') : 0) || (meta && meta.wasmBytes) || 0;
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const parts = [];
      let loaded = 0;
      let lastEmit = 0;
      while (true) {
        throwIfAborted(hedgeSignal);
        const r = await reader.read();
        if (r.done) break;
        if (r.value && r.value.byteLength) {
          parts.push(r.value);
          loaded += r.value.byteLength;
          const t = nowFn();
          if (onBytes && (t - lastEmit >= 80 || (totalHeader && loaded >= totalHeader))) {
            lastEmit = t;
            onBytes({ loadedBytes: loaded, totalBytes: totalHeader || loaded, url: cand.url, mirrorKey: cand.key });
          }
        }
      }
      buf = new Uint8Array(loaded);
      let off = 0;
      for (const part of parts) { buf.set(part, off); off += part.byteLength; }
      buf = buf.buffer;
    } else {
      buf = await res.arrayBuffer();
      if (onBytes) onBytes({ loadedBytes: buf.byteLength, totalBytes: totalHeader || buf.byteLength, url: cand.url, mirrorKey: cand.key });
    }
    if (!(await verifyBuffer(buf))) throw new Error('wasm magic or SRI mismatch from ' + cand.key);
    return { buf, cand };
  }

  const hedgeDelayMs = typeof opts.hedgeDelayMs === 'number' ? opts.hedgeDelayMs : 3500;
  const promises = candidates.map((cand, i) => new Promise((resolve, reject) => {
    const launch = () => {
      if (settled) return;
      fetchOne(cand).then(
        (v) => { if (settled) return; cleanHedge(); if (hedgeCtrl) { try { hedgeCtrl.abort(); } catch (_) {} } resolve(v); },
        (e) => { if (settled) return; reject(e); }
      );
    };
    if (i === 0 || hedgeDelayMs <= 0) launch();
    else timers.push(setTimeout(launch, i * hedgeDelayMs));
  }));

  let winner;
  try {
    winner = await Promise.any(promises);
  } finally {
    cleanHedge();
    if (hedgeCtrl) { try { hedgeCtrl.abort(); } catch (_) { /* ignore */ } }
  }
  throwIfAborted(signal);
  try {
    await cacheStore.put(new g.Request(primaryUrl), new g.Response(winner.buf, { status: 200, headers: { 'Content-Type': 'application/wasm' } }));
  } catch (_) { /* Cache.put quota or opaque restrictions: WebLLM fetch can still stream it */ }
  return { cached: false, bytes: winner.buf.byteLength, url: winner.cand.url, mirrorKey: winner.cand.key };
}

export function createWebLLMAdapter(options = {}) {
  const deps = options.deps || {};
  const g = deps.globals || globalThis;
  const fetchImpl = deps.fetch || (g.fetch ? g.fetch.bind(g) : null);
  const nowFn = () => nowMs(deps);

  let engine = null;
  let worker = null;
  let workerBlobUrl = null;
  let webllmMod = null;
  let appConfig = null;
  let modelId = null;
  let ready = false;
  let loading = false;
  let disposed = false;
  let activeLoadCleanup = null;
  let activeLoadPromise = null;
  let activeLoadAborted = false;
  let loadSeq = 0;
  let activeLoadSeq = 0;
  let generation = 0;
  let loadedSignature = '';
  let workerPoisoned = false;
  let chatTail = Promise.resolve();
  let unloadTail = Promise.resolve();
  let activeChatEngine = null;

  function withDeadline(promise, ms, makeErr) {
    let timer = null;
    const timeoutP = new Promise((_, reject) => {
      timer = setTimeout(() => {
        try { reject(typeof makeErr === 'function' ? makeErr() : new Error(String(makeErr || 'operation timed out'))); }
        catch (e) { reject(e); }
      }, ms);
    });
    return Promise.race([promise, timeoutP]).finally(() => { if (timer) clearTimeout(timer); });
  }

  function makeLoadSignature(targetModelId, opts) {
    const c = (opts && opts.configOpts) || {};
    const mirror = c.hfMirrorKey || 'modelscope';
    const ctx = (c.contextWindow !== undefined && c.contextWindow !== null) ? String(c.contextWindow) : '';
    return String(targetModelId || '') + '|' + String(mirror) + '|' + ctx;
  }

  // Tears down a specific (engine, worker, blobUrl) tuple AFTER unloading VRAM, never touching
  // closure state that may already belong to a newer generation.
  async function teardownEnginePair(targetEng, targetW, targetUrl) {
    if (engine === targetEng) engine = null;
    if (worker === targetW) { worker = null; workerBlobUrl = null; }
    if (targetEng) {
      try { targetEng.interruptGenerate(); } catch (_) {}
      try {
        await withDeadline(Promise.resolve().then(() => targetEng.unload()), 5000, () => new Error('engine unload timed out'));
      } catch (_) { /* best-effort unload before worker termination */ }
    }
    if (targetW) { try { targetW.terminate(); } catch (_) {} }
    if (targetUrl && targetUrl !== workerBlobUrl && g.URL && typeof g.URL.revokeObjectURL === 'function') {
      try { g.URL.revokeObjectURL(targetUrl); } catch (_) {}
    }
  }

  function enqueueUnload(fn) {
    const next = unloadTail.then(fn, fn);
    unloadTail = next.then(() => {}, () => {});
    return next;
  }

  function handleUnexpectedDeviceLost(report, srcWorker, srcEngine) {
    if (worker !== srcWorker || engine !== srcEngine) return; // stale worker notification
    workerPoisoned = true;
    ready = false;
    modelId = null;
    loadedSignature = '';
    if (typeof options.onDeviceLost === 'function') {
      try { options.onDeviceLost({ reason: (report && report.reason) || '', message: (report && report.message) || '' }); } catch (_) {}
    }
  }

  async function ensureRuntime(timeoutMs = 60000, signal) {
    if (webllmMod && webllmMod.WebWorkerMLCEngine) return webllmMod;
    const importFn = deps.importModule || defaultImportModule;
    const urls = options.runtimeUrls || RUNTIME_CDN_URLS;
    const mod = await loadRuntimeHedged(importFn, urls, timeoutMs, signal);
    const candidate = (mod && mod.WebWorkerMLCEngine) ? mod : (mod && mod.default && mod.default.WebWorkerMLCEngine ? mod.default : mod);
    if (!candidate || typeof candidate.WebWorkerMLCEngine !== 'function') {
      throw new Error('WebLLM module loaded but WebWorkerMLCEngine export missing');
    }
    if (signal && signal.aborted) throw makeAbortError();
    webllmMod = candidate;
    return webllmMod;
  }

  function ensureWorkerClean() {
    if (worker) {
      try { worker.terminate(); } catch (_) { /* ignore */ }
      worker = null;
    }
    if (workerBlobUrl && g.URL && g.URL.revokeObjectURL) {
      try { g.URL.revokeObjectURL(workerBlobUrl); } catch (_) { /* ignore */ }
      workerBlobUrl = null;
    }
  }

  async function checkSupport() {
    const gpu = options.navigatorGpu !== undefined ? options.navigatorGpu : (g.navigator ? g.navigator.gpu : null);
    if (!gpu || typeof gpu.requestAdapter !== 'function') {
      return {
        supported: false,
        reason: 'no-webgpu',
        hasShaderF16: false,
        info: null,
        maxBufferMB: null
      };
    }
    try {
      const adapter = await gpu.requestAdapter();
      if (!adapter) {
        return {
          supported: false,
          reason: 'no-adapter',
          hasShaderF16: false,
          info: null,
          maxBufferMB: null
        };
      }
      let info = {};
      try {
        info = adapter.info || (typeof adapter.requestAdapterInfo === 'function' ? await adapter.requestAdapterInfo() : {});
      } catch (_) { info = {}; }
      const feats = adapter.features;
      const hasF16 = !!(feats && typeof feats.has === 'function' && feats.has('shader-f16'));
      const maxBufferBytes = Number(adapter.limits && adapter.limits.maxBufferSize) || 0;
      return {
        supported: true,
        reason: 'ok',
        hasShaderF16: hasF16,
        info: {
          vendor: info.vendor || '',
          architecture: info.architecture || '',
          device: info.device || '',
          description: info.description || ''
        },
        maxBufferMB: maxBufferBytes ? Math.round((maxBufferBytes / (1024 * 1024)) * 10) / 10 : null
      };
    } catch (err) {
      return {
        supported: false,
        reason: 'adapter-error',
        hasShaderF16: false,
        info: null,
        error: String((err && err.message) || err)
      };
    }
  }

  function load(targetModelId, opts = {}) {
    // Self-healing latch: if the in-flight load is already aborted/cleaning up, chain onto its settlement
    // instead of throwing a misleading "already in progress" on a fast cancel-then-retry click.
    if (loading && activeLoadAborted && activeLoadPromise) {
      const settledOld = activeLoadPromise.catch(() => {});
      return settledOld.then(() => {
        if (loading) throw new Error('model load already in progress');
        return startLoad(targetModelId, opts);
      });
    }
    if (loading) return Promise.reject(new Error('model load already in progress'));
    return startLoad(targetModelId, opts);
  }

  function startLoad(targetModelId, opts = {}) {
    const myLoadSeq = ++loadSeq;
    activeLoadSeq = myLoadSeq;
    const p = runLoad(targetModelId, opts, myLoadSeq);
    activeLoadPromise = p;
    activeLoadAborted = false;
    p.then(() => {}, () => {}).then(() => {
      if (activeLoadPromise === p) activeLoadPromise = null;
    });
    return p;
  }

  async function runLoad(targetModelId, opts = {}, myLoadSeq = 0) {
    disposed = false; // Allow clean revival on an explicit fresh load
    throwIfAborted(opts.signal);
    if (loading) throw new Error('model load already in progress');

    const nextSignature = makeLoadSignature(targetModelId, opts);
    if (isReady() && modelId === targetModelId && worker) {
      if (!opts.configOpts || loadedSignature === nextSignature) {
        return { ok: true, alreadyLoaded: true, modelId, cachedAtStart: true };
      }
    }

    // Strictly unload any previous engine/worker before creating a new one (never overlap two Workers)
    if (engine || worker || workerPoisoned) {
      await unload();
      throwIfAborted(opts.signal);
    }

    loading = true;
    const myGen = ++generation;
    const startedAt = nowFn();
    const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : () => {};
    let maxReportedProgress = 0;
    const emitLoadProgress = (payload, mapped) => {
      if (myGen !== generation) return; // Never emit stale progress from a superseded load
      const m = clamp01(mapped);
      if (m < maxReportedProgress) return;
      maxReportedProgress = m;
      onProgress(Object.assign({}, payload, { progress: m, elapsedMs: nowFn() - startedAt }));
    };
    let ac = opts.appConfig || null;

    let abortedByCaller = false;
    let raceSettled = false;
    let localWorker = null;
    let localBlobUrl = null;
    let localEngine = null;
    let rejectRace = null;

    const abortPromise = new Promise((_, reject) => { rejectRace = reject; });
    abortPromise.catch(() => { /* handled by Promise.race */ });

    const triggerAbort = (errObj) => {
      if (raceSettled) return;
      raceSettled = true;
      abortedByCaller = true;
      activeLoadAborted = true;
      if (myGen === generation) {
        ready = false;
        modelId = null;
        loadedSignature = '';
      }
      try { rejectRace(errObj); } catch (_) { /* ignore */ }
    };

    const onAbort = () => triggerAbort(makeAbortError());
    const timeoutMs = opts.timeoutMs || 900000;
    let timeoutHandle = null;
    timeoutHandle = setTimeout(() => {
      triggerAbort(new Error('model load timed out after ' + timeoutMs + 'ms'));
    }, timeoutMs);

    const hedgeCtrl = windowOrGlobalAbortController(g);
    const myLoadCleanup = () => triggerAbort(makeAbortError());
    activeLoadCleanup = myLoadCleanup;

    try {
      if (opts.signal) {
        if (opts.signal.aborted) onAbort();
        else opts.signal.addEventListener('abort', onAbort);
      }
      throwIfAborted(opts.signal);

      if (typeof deps.createWorker === 'function') {
        localWorker = deps.createWorker();
      } else {
        const code = buildWorkerSource(options.runtimeUrls || RUNTIME_CDN_URLS, options.bootTimeoutMs || 60000);
        const blob = new g.Blob([code], { type: 'text/javascript' });
        localBlobUrl = g.URL.createObjectURL(blob);
        localWorker = new g.Worker(localBlobUrl, { type: 'module' });
      }
      worker = localWorker;
      workerBlobUrl = localBlobUrl;
      localWorker.addEventListener('error', (ev) => {
        if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
        const msg = String((ev && ev.message) || 'unknown worker error');
        if (myGen === generation && !raceSettled) {
          triggerAbort(new Error('Worker runtime boot failed: ' + msg));
        }
      });

      const modPromise = ensureRuntime(opts.runtimeTimeoutMs || 60000, hedgeCtrl ? hedgeCtrl.signal : undefined);
      modPromise.catch(() => { /* handled via createEngineAndReload race */ });

      const createEngineAndReload = async () => {
        const mod = await modPromise;
        if (abortedByCaller || myGen !== generation) throw makeAbortError();
        if (!ac) {
          if (typeof mod.prebuiltAppConfig !== 'undefined') {
            ac = buildAppConfig(mod.prebuiltAppConfig, opts.configOpts || {});
          } else if (appConfig) {
            ac = appConfig;
          }
        }
        if (!ac || !ac.model_list || !ac.model_list.length) {
          throw new Error('appConfig could not be built for WebLLMAdapter.load');
        }
        appConfig = ac;
        const wasmSignal = hedgeCtrl ? hedgeCtrl.signal : opts.signal;
        let lastWasmEmitMs = 0;
        try {
          emitLoadProgress({ stage: 'wasm', text: 'Preparing WASM kernel…', stageLabelZh: '准备推理内核', stageLabelEn: 'Preparing WASM kernel' }, 0.005);
          const wres = await prefetchWasmKernel(targetModelId, ac, Object.assign({}, opts, {
            signal: wasmSignal,
            wasmMirrorKey: (opts.configOpts && opts.configOpts.wasmMirrorKey) || 'gcore',
            onBytes: (info) => {
              const total = info.totalBytes || (WASM_METADATA[targetModelId] && WASM_METADATA[targetModelId].wasmBytes) || 0;
              const frac = total > 0 ? info.loadedBytes / total : 0;
              const now = nowFn();
              if (now - lastWasmEmitMs >= 90 || (total && info.loadedBytes >= total)) {
                lastWasmEmitMs = now;
                emitLoadProgress({
                  stage: 'wasm',
                  stageLabelZh: '下载/校验 WASM 推理内核',
                  stageLabelEn: 'Loading WASM kernel',
                  mirrorKey: info.mirrorKey,
                  loadedBytes: info.loadedBytes,
                  totalBytes: total,
                  cached: false,
                  text: 'Fetching WASM kernel ' + (total ? Math.round((info.loadedBytes / total) * 100) + '%' : '') + ' (' + info.mirrorKey + ')'
                }, 0.005 + 0.055 * frac);
              }
            }
          }), deps, g, nowFn);
          if (wres && wres.cached) {
            emitLoadProgress({ stage: 'wasm', cached: true, loadedBytes: wres.bytes, totalBytes: wres.bytes, text: 'WASM kernel loaded from local cache', stageLabelZh: '内核已命中本地缓存', stageLabelEn: 'WASM kernel from local cache' }, 0.06);
          } else if (wres && wres.bytes) {
            emitLoadProgress({ stage: 'wasm', cached: false, loadedBytes: wres.bytes, totalBytes: wres.bytes, text: 'WASM kernel verified & cached', stageLabelZh: '内核校验通过', stageLabelEn: 'WASM kernel verified' }, 0.06);
          }
        } catch (wErr) {
          if (abortedByCaller || myGen !== generation || (opts.signal && opts.signal.aborted) || (wErr && wErr.name === 'AbortError')) throw makeAbortError();
          emitLoadProgress({ stage: 'wasm', fallback: true, text: 'Kernel prefetch fallback to engine loader: ' + String((wErr && wErr.message) || wErr).slice(0, 90) }, 0.06);
        }

        if (abortedByCaller || myGen !== generation) throw makeAbortError();
        const eng = new mod.WebWorkerMLCEngine(localWorker, {
          appConfig: ac,
          logLevel: options.logLevel || 'WARN',
          initProgressCallback: (report) => {
            const p = report || {};
            if (p.__ollamaxDeviceLost) {
              handleUnexpectedDeviceLost(p, localWorker, eng);
              return;
            }
            const txt = String(p.text || '');
            const mShard = txt.match(/cache\[(\d+)\/(\d+)\]/i) || txt.match(/\[(\d+)\/(\d+)\]/);
            const isCompile = /compil|shader|compile/i.test(txt) && !/Fetch/i.test(txt);
            emitLoadProgress({
              stage: isCompile ? 'compile' : 'weights',
              stageLabelZh: isCompile ? '编译 WebGPU 着色器' : '下载模型权重分片',
              stageLabelEn: isCompile ? 'Compiling shaders' : 'Fetching model shards',
              text: txt,
              shardCurrent: mShard ? Number(mShard[1]) : null,
              shardTotal: mShard ? Number(mShard[2]) : null
            }, 0.06 + 0.94 * clamp01(p.progress));
          }
        });
        localEngine = eng;
        engine = eng;
        if (abortedByCaller || myGen !== generation) throw makeAbortError();
        emitLoadProgress({ stage: 'weights', text: 'Reloading model…' }, 0.06);
        await eng.reload(targetModelId);
        if (abortedByCaller || myGen !== generation) {
          // Late completion from an aborted/superseded generation: clean ONLY this local engine
          try { await eng.unload(); } catch (_) { /* ignore */ }
          throw makeAbortError();
        }
      };

      await Promise.race([createEngineAndReload(), abortPromise]);
      raceSettled = true;
      if (abortedByCaller || (opts.signal && opts.signal.aborted) || myGen !== generation) throw makeAbortError();
      modelId = targetModelId;
      ready = true;
      workerPoisoned = false;
      loadedSignature = nextSignature;
      let cachedAtStart = null;
      try { cachedAtStart = await hasCache(targetModelId); } catch (_) { cachedAtStart = null; }
      if (abortedByCaller || myGen !== generation) throw makeAbortError();
      return { ok: true, modelId, appConfig: ac, elapsedMs: nowFn() - startedAt, cachedAtStart };
    } catch (err) {
      raceSettled = true;
      if (myGen === generation) {
        ready = false;
        modelId = null;
        loadedSignature = '';
      }
      // Clean ONLY this generation's captured references (never touch a newer generation's engine)
      await teardownEnginePair(localEngine, localWorker, localBlobUrl);
      throw err;
    } finally {
      if (timeoutHandle) clearTimeout(timeoutHandle);
      if (opts.signal && typeof opts.signal.removeEventListener === 'function') {
        try { opts.signal.removeEventListener('abort', onAbort); } catch (_) { /* ignore */ }
      }
      if (hedgeCtrl) { try { hedgeCtrl.abort(); } catch (_) { /* ignore */ } }
      // loading belongs to activeLoadSeq (NOT generation, which unload() bumps to invalidate stale callbacks):
      // always release our own latch on settle so cancel/unload can never wedge adapter into "load already in progress".
      if (activeLoadSeq === myLoadSeq) {
        loading = false;
        activeLoadSeq = 0;
      }
      if (activeLoadCleanup === myLoadCleanup) activeLoadCleanup = null;
    }
  }

  function isReady() {
    return !disposed && ready && !workerPoisoned && !!engine && !!worker;
  }

  function matchesTarget(targetModelId, opts) {
    if (!isReady() || modelId !== targetModelId) return false;
    if (opts && opts.configOpts && loadedSignature) {
      return loadedSignature === makeLoadSignature(targetModelId, opts);
    }
    return true;
  }

  async function verifyHealth(targetModelId, timeoutMs = 3500) {
    if (!isReady()) return false;
    if (!engine || typeof engine.tokenize !== 'function') return isReady();
    const activeEng = engine;
    try {
      await withDeadline(
        Promise.resolve().then(() => activeEng.tokenize('ok', targetModelId || modelId)),
        timeoutMs,
        () => new Error('engine health check timed out')
      );
      return isReady();
    } catch (_) {
      if (engine === activeEng) {
        ready = false;
        modelId = null;
        loadedSignature = '';
        workerPoisoned = true;
      }
      return false;
    }
  }

  function stop() {
    try {
      const target = activeChatEngine || engine;
      if (target && typeof target.interruptGenerate === 'function') target.interruptGenerate();
    } catch (_) { /* ignore */ }
  }

  function chat(opts = {}) {
    const run = () => chatOnce(opts);
    const next = chatTail.then(run, run);
    chatTail = next.then(() => {}, () => {});
    return next;
  }

  async function chatOnce(opts = {}) {
    if (!isReady()) throw new Error('WebLLM model not loaded');
    throwIfAborted(opts.signal);
    const activeEng = engine;
    const collector = createStreamCollector(opts.onDelta, nowFn);
    let aborted = false;
    const onAbort = () => {
      aborted = true;
      try { activeEng.interruptGenerate(); } catch (_) { /* ignore */ }
    };
    if (opts.signal) {
      if (opts.signal.aborted) { onAbort(); }
      else opts.signal.addEventListener('abort', onAbort, { once: true });
    }
    activeChatEngine = activeEng;
    let emittedChars = 0;
    try {
      const messages = opts.messages || [];
      const params = {
        messages,
        stream: true,
        stream_options: { include_usage: true },
        temperature: typeof opts.temperature === 'number' ? opts.temperature : 0.6,
        max_tokens: opts.maxTokens || 256
      };
      if (typeof opts.topP === 'number' && isFinite(opts.topP)) params.top_p = opts.topP;
      // WebLLM GPU penalty kernel only activates when repetition_penalty !== 1.0 or presence_penalty !== 0.0.
      // Omit neutral values so no penalty fields enter the request config at all.
      if (typeof opts.repetitionPenalty === 'number' && isFinite(opts.repetitionPenalty) && opts.repetitionPenalty > 0 && opts.repetitionPenalty !== 1) {
        params.repetition_penalty = opts.repetitionPenalty;
      }
      if (typeof opts.presencePenalty === 'number' && isFinite(opts.presencePenalty) && opts.presencePenalty !== 0) {
        params.presence_penalty = opts.presencePenalty;
      }
      if (Number.isInteger(opts.seed) && opts.seed >= 0) params.seed = opts.seed;
      if (opts.extraBody && typeof opts.extraBody === 'object') params.extra_body = opts.extraBody;
      if (opts.enableThinking === false) params.extra_body = Object.assign({}, params.extra_body || {}, { enable_thinking: false });
      if (opts.latencyBreakdown) params.extra_body = Object.assign({}, params.extra_body || {}, { enable_latency_breakdown: true });
      if (opts.responseFormat && typeof opts.responseFormat === 'object') params.response_format = opts.responseFormat;

      const initTimeoutMs = opts.chatInitTimeoutMs || 45000;
      const stream = await withDeadline(
        Promise.resolve().then(() => activeEng.chat.completions.create(params)),
        initTimeoutMs,
        () => new Error('engine stream timed out (init)')
      );
      const it = stream[Symbol.asyncIterator]();
      let lastUsage = null;
      let lastFinishReason = null;
      const rawParts = [];
      let firstStep = true;
      while (true) {
        if (aborted) break;
        const timeoutMs = firstStep ? (opts.ttftTimeoutMs || 180000) : (opts.streamIdleTimeoutMs || 60000);
        let step;
        try {
          step = await withDeadline(
            Promise.resolve().then(() => it.next()),
            timeoutMs,
            () => new Error('engine stream timed out / engine stopped responding')
          );
        } catch (stepErr) {
          if (aborted || (opts.signal && opts.signal.aborted)) break;
          try { if (it && typeof it.return === 'function') it.return().catch(() => {}); } catch (_) {}
          throw stepErr;
        }
        firstStep = false;
        if (aborted) break;
        if (!step || step.done) break;
        const chunk = step.value;
        if (chunk && chunk.usage) lastUsage = chunk.usage;
        const ch0 = chunk && chunk.choices && chunk.choices[0];
        if (ch0) {
          if (ch0.finish_reason) lastFinishReason = ch0.finish_reason;
          const delta = ch0.delta;
          if (delta && typeof delta.content === 'string' && delta.content) rawParts.push(delta.content);
          const beforeLen = collector.chars ? collector.chars() : 0;
          collector.feedWebLLMDelta(delta || {});
          if (typeof collector.chars === 'function') emittedChars += Math.max(0, collector.chars() - beforeLen);
          else emittedChars += (delta && ((delta.content && delta.content.length) || (delta.reasoning_content && delta.reasoning_content.length))) || 0;
        }
      }
      const res = attachUsageMetrics(collector.finish(), lastUsage);
      res.aborted = aborted;
      res.finishReason = res.aborted ? 'abort' : lastFinishReason;
      // WebLLM `finishReply` stores `this.outputMessage` (including inline <think> or empty-thinking prefix).
      // On normal finish (no trailing partial UTF-8), concatenated delta.content equals that stored string.
      res.kvRaw = res.aborted ? '' : rawParts.join('');
      res.emittedChars = emittedChars;
      return res;
    } catch (err) {
      if (aborted || (opts.signal && opts.signal.aborted)) {
        const res = collector.finish();
        res.aborted = true;
        res.finishReason = 'abort';
        res.kvRaw = '';
        return res;
      }
      // Mark engine stale immediately so UI never keeps claiming a broken engine is ready
      if (isEngineStaleError(err) || /timed out|stalled/i.test(String((err && err.message) || err || ''))) {
        if (engine === activeEng) {
          ready = false;
          modelId = null;
          loadedSignature = '';
          workerPoisoned = true;
        }
      }
      throw err;
    } finally {
      if (activeChatEngine === activeEng) activeChatEngine = null;
      if (opts.signal && typeof opts.signal.removeEventListener === 'function') {
        opts.signal.removeEventListener('abort', onAbort);
      }
    }
  }

  async function hasCache(targetModelId, ac) {
    try {
      const mod = await ensureRuntime();
      if (typeof mod.hasModelInCache !== 'function') return false;
      // Check current config plus every known weight source (ModelScope / HF Official / hf-mirror),
      // so models cached under a previous mirror or browser session are still recognized.
      const candidates = [];
      const pushCfg = (c) => {
        if (c && findRecordInAppConfig(c, targetModelId) && candidates.indexOf(c) === -1) candidates.push(c);
      };
      pushCfg(ac || appConfig);
      pushCfg(appConfig);
      if (mod.prebuiltAppConfig) {
        for (const key of Object.keys(HF_MIRRORS)) {
          try { pushCfg(buildAppConfig(mod.prebuiltAppConfig, { hfMirrorKey: key })); } catch (_) { /* skip */ }
        }
      }
      for (const cfg of candidates) {
        try {
          if (await mod.hasModelInCache(targetModelId, cfg)) return true;
        } catch (_) { /* try next candidate config */ }
      }
      return false;
    } catch (_) {
      return false;
    }
  }

  async function deleteCache(targetModelId, ac) {
    // Step 1: unload VRAM before deleting files from Cache Storage.
    await unload();
    const mod = await ensureRuntime();
    let cfg = ac || appConfig;
    if (!cfg && mod.prebuiltAppConfig) {
      try { cfg = buildAppConfig(mod.prebuiltAppConfig, {}); } catch (_) { cfg = null; }
    }
    if (cfg && typeof mod.deleteModelAllInfoInCache === 'function') {
      try { await mod.deleteModelAllInfoInCache(targetModelId, cfg); } catch (_) { /* continue to cache sweep */ }
    }

    // Step 2: origin/mirror-agnostic sweep limited strictly to webllm* cache domains & this model's tags.
    // Works even if weights were downloaded under a different mirror or in an earlier browser session.
    let record = cfg ? findRecordInAppConfig(cfg, targetModelId) : null;
    if (!record) {
      // Fallback descriptor from known catalog model IDs if appConfig was unavailable:
      const cleanId = String(targetModelId || '');
      if (cleanId.indexOf('Qwen3-') !== 0) return { ok: false, deletedEntries: 0, detail: 'unrecognized model id' };
      record = {
        cacheTag: cleanId,
        wasmFileName: cleanId.replace('-MLC', '') + '_cs1k-webgpu.wasm'
      };
    }
    let swept = 0;
    const cachesApi = deps.caches || (g.caches && typeof g.caches.keys === 'function' ? g.caches : null);
    if (cachesApi && record) {
      try {
        const keys = await cachesApi.keys();
        for (const name of keys) {
          if (typeof name !== 'string' || name.indexOf('webllm') !== 0) continue;
          try {
            const cache = await cachesApi.open(name);
            const reqs = await cache.keys();
            for (const req of reqs) {
              const url = typeof req === 'string' ? req : (req && req.url) || '';
              const matches = (record.cacheTag && url.indexOf(record.cacheTag) !== -1) ||
                (record.wasmFileName && url.indexOf(record.wasmFileName) !== -1);
              if (matches) {
                try {
                  const deleted = await cache.delete(req);
                  if (deleted !== false) swept += 1;
                } catch (_) { /* ignore single entry failure */ }
              }
            }
          } catch (_) { /* ignore single cache failure */ }
        }
      } catch (_) { /* cache storage unavailable (e.g. file:// origin) */ }
    }
    return { ok: true, deletedEntries: swept };
  }

  function unload() {
    ready = false;
    modelId = null;
    loadedSignature = '';
    workerPoisoned = false;
    generation += 1;
    if (activeLoadPromise) activeLoadAborted = true;
    if (activeLoadCleanup) { try { activeLoadCleanup(); } catch (_) {} }
    const inflightLoad = activeLoadPromise;
    const targetEng = engine;
    const targetW = worker;
    const targetUrl = workerBlobUrl;
    engine = null;
    worker = null;
    workerBlobUrl = null;
    return enqueueUnload(() => {
      const waitPrev = inflightLoad ? inflightLoad.catch(() => {}) : Promise.resolve();
      return waitPrev.then(() => teardownEnginePair(targetEng, targetW, targetUrl)).then(
        () => ({ ok: true }),
        () => ({ ok: true })
      );
    });
  }

  function dispose() {
    disposed = true;
    ready = false;
    modelId = null;
    loadedSignature = '';
    workerPoisoned = false;
    generation += 1;
    if (activeLoadPromise) activeLoadAborted = true;
    if (activeLoadCleanup) { try { activeLoadCleanup(); } catch (_) {} }
    const inflightLoad = activeLoadPromise;
    const targetEng = engine;
    const targetW = worker;
    const targetUrl = workerBlobUrl;
    engine = null;
    worker = null;
    workerBlobUrl = null;
    return enqueueUnload(() => {
      const waitPrev = inflightLoad ? inflightLoad.catch(() => {}) : Promise.resolve();
      return waitPrev.then(() => teardownEnginePair(targetEng, targetW, targetUrl)).then(
        () => undefined,
        () => undefined
      );
    });
  }

  function getAppConfig() {
    return appConfig;
  }

  async function tokenize(text) {
    try {
      if (engine && typeof engine.tokenize === 'function') return await engine.tokenize(String(text || ''), modelId || undefined);
    } catch (_) { /* tokenizer bridge optional */ }
    return null;
  }

  async function runtimeStats() {
    try {
      if (engine && typeof engine.runtimeStatsText === 'function') return String(await engine.runtimeStatsText() || '');
    } catch (_) { /* optional */ }
    return '';
  }

  return Object.freeze({
    kind: 'webllm',
    isMock: false,
    checkSupport,
    load,
    isReady,
    matchesTarget,
    verifyHealth,
    getAppConfig,
    chat,
    stop,
    interrupt: stop,
    hasCache,
    deleteCache,
    unload,
    dispose,
    tokenize,
    runtimeStats
  });
}

/**
 * Local OpenAI-compatible endpoint adapter (Ollama / Ollamax local HTTP server).
 * Uses credentials:'omit', streaming UTF-8 TextDecoder, spec SSE parsing, think-tag splitting.
 */
export function createLocalHttpAdapter(options = {}) {
  const deps = options.deps || {};
  const g = deps.globals || globalThis;
  const fetchImpl = deps.fetch || (g.fetch ? g.fetch.bind(g) : null);
  const nowFn = () => nowMs(deps);

  let endpoint = null;
  let modelName = options.defaultModelName || 'qwen3:0.6b';
  let ready = false;
  let activeController = null;

  async function checkSupport() {
    return { supported: true, reason: 'local-http', hasShaderF16: false, info: null };
  }

  async function load(targetUrl, opts = {}) {
    throwIfAborted(opts.signal);
    const norm = normalizeLocalEndpoint(targetUrl);
    if (!norm.ok) throw new Error('invalid endpoint: ' + norm.error);
    endpoint = norm;
    if (opts.modelName && String(opts.modelName).trim()) modelName = String(opts.modelName).trim();
    ready = true;
    return { ok: true, modelId: modelName, baseUrl: norm.baseUrl, isLocalhost: norm.isLocalhost, elapsedMs: 0 };
  }

  function isReady() {
    return ready && !!endpoint;
  }

  async function chat(opts = {}) {
    if (!isReady()) throw new Error('local endpoint not loaded');
    if (!fetchImpl) throw new Error('fetch unavailable in this environment');
    throwIfAborted(opts.signal);

    const collector = createStreamCollector(opts.onDelta, nowFn);
    const sse = createSSEParser();
    const decoder = new TextDecoder('utf-8');
    let sawDone = false;
    let aborted = false;

    let lastUsage = null;
    let lastFinishReason = null;
    const body = {
      model: opts.modelName || modelName,
      messages: opts.messages || [],
      stream: true,
      temperature: typeof opts.temperature === 'number' ? opts.temperature : 0.7,
      max_tokens: opts.maxTokens || 256
    };
    if (typeof opts.topP === 'number' && isFinite(opts.topP)) body.top_p = opts.topP;
    // Omit strictly neutral penalties (presence=0, repetition=1.0) so local servers keep default fused samplers.
    if (typeof opts.presencePenalty === 'number' && isFinite(opts.presencePenalty) && opts.presencePenalty !== 0) body.presence_penalty = opts.presencePenalty;
    if (typeof opts.repetitionPenalty === 'number' && isFinite(opts.repetitionPenalty) && opts.repetitionPenalty > 0 && opts.repetitionPenalty !== 1) body.repetition_penalty = opts.repetitionPenalty;
    body.stream_options = { include_usage: true };
    if (Number.isInteger(opts.seed) && opts.seed >= 0) body.seed = opts.seed;
    if (opts.enableThinking === false) body.think = false;
    if (opts.responseFormat && typeof opts.responseFormat === 'object') body.response_format = opts.responseFormat;

    const ctrl = opts.signal ? null : new AbortController();
    activeController = ctrl;
    const signalToPass = opts.signal || (ctrl ? ctrl.signal : undefined);

    function handlePayload(payload) {
      if (!payload) return;
      const trimmed = payload.trim();
      if (!trimmed) return;
      if (trimmed === '[DONE]') { sawDone = true; return; }
      if (sawDone) return;
      let json;
      try {
        json = JSON.parse(trimmed);
        if (json && json.usage) lastUsage = json.usage;
        if (json && Array.isArray(json.choices) && json.choices[0] && json.choices[0].finish_reason) {
          lastFinishReason = json.choices[0].finish_reason;
        }
        const d = parseChatCompletionDelta(json);
        collector.feedWebLLMDelta({ content: d.content, reasoning_content: d.reasoning });
      } catch (_) { /* single malformed frame must never kill the stream */ }
    }

    try {
      const res = await fetchImpl(endpoint.baseUrl + '/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        body: JSON.stringify(body),
        signal: signalToPass,
        mode: 'cors',
        credentials: 'omit',
        referrerPolicy: 'no-referrer'
      });

      if (!res.ok) {
        let detail = '';
        try { detail = (await res.text()).slice(0, 240); } catch (_) { /* ignore */ }
        const httpErr = new Error('http ' + res.status + (detail ? ': ' + detail : ''));
        httpErr.status = res.status;
        httpErr.httpStatus = res.status;
        throw httpErr;
      }

      const contentType = (res.headers && typeof res.headers.get === 'function' ? res.headers.get('content-type') : '') || '';
      if (res.body && typeof res.body.getReader === 'function' && contentType.indexOf('application/json') === -1) {
        const reader = res.body.getReader();
        while (true) {
          if (signalToPass && signalToPass.aborted) {
            aborted = true;
            try { await reader.cancel(); } catch (_) { /* ignore */ }
            break;
          }
          const { done, value } = await reader.read();
          if (signalToPass && signalToPass.aborted) {
            aborted = true;
            try { await reader.cancel(); } catch (_) { /* ignore */ }
            break;
          }
          if (done) break;
          const text = decoder.decode(value, { stream: true });
          const payloads = sse.feed(text);
          for (const p of payloads) handlePayload(p);
          if (sawDone) {
            try { await reader.cancel(); } catch (_) { /* ignore */ }
            break;
          }
        }
        const tailDecode = decoder.decode();
        if (tailDecode) {
          for (const p of sse.feed(tailDecode)) handlePayload(p);
        }
        for (const p of sse.end()) handlePayload(p);
      } else {
        const json = await res.json();
        const msg = json && Array.isArray(json.choices) && json.choices[0] && json.choices[0].message;
        if (msg) collector.feedWebLLMDelta({ content: msg.content || '', reasoning_content: msg.reasoning_content || msg.reasoning || '' });
      }

      const result = attachUsageMetrics(collector.finish(), lastUsage);
      result.aborted = aborted || !!(signalToPass && signalToPass.aborted);
      result.finishReason = result.aborted ? 'abort' : lastFinishReason;
      return result;
    } catch (err) {
      if (aborted || (signalToPass && signalToPass.aborted) || (err && err.name === 'AbortError' && opts.signal)) {
        const result = collector.finish();
        result.aborted = true;
        return result;
      }
      throw err;
    } finally {
      activeController = null;
    }
  }

  async function listModels(opts = {}) {
    if (!fetchImpl) throw new Error('fetch unavailable');
    const rawUrl = opts.endpointUrl || (endpoint && endpoint.baseUrl) || '';
    const norm = normalizeLocalEndpoint(rawUrl);
    if (!norm.ok) throw new Error('invalid endpoint: ' + norm.error);
    const ctrl = new AbortController();
    const timeoutMs = opts.timeoutMs || 4500;
    const timer = setTimeout(() => { try { ctrl.abort(); } catch (_) {} }, timeoutMs);
    const onOuter = () => { try { ctrl.abort(); } catch (_) {} };
    if (opts.signal) {
      if (opts.signal.aborted) onOuter();
      else opts.signal.addEventListener('abort', onOuter, { once: true });
    }
    try {
      const res = await fetchImpl(norm.baseUrl + '/models', {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: ctrl.signal,
        mode: 'cors',
        credentials: 'omit',
        referrerPolicy: 'no-referrer'
      });
      if (!res.ok) {
        const e = new Error('http ' + res.status);
        e.httpStatus = res.status;
        throw e;
      }
      const data = await res.json();
      let list = [];
      if (data && Array.isArray(data.data)) list = data.data.map((it) => (typeof it === 'string' ? it : (it && (it.id || it.name)) || ''));
      else if (data && Array.isArray(data.models)) list = data.models.map((it) => (typeof it === 'string' ? it : (it && (it.name || it.model)) || ''));
      const seen = [];
      for (const raw of list) {
        const name = String(raw || '').trim().slice(0, 120);
        if (name && !/\s/.test(name) && seen.indexOf(name) === -1) seen.push(name);
      }
      return { ok: true, models: seen.slice(0, 64), baseUrl: norm.baseUrl };
    } finally {
      clearTimeout(timer);
      if (opts.signal && typeof opts.signal.removeEventListener === 'function') opts.signal.removeEventListener('abort', onOuter);
    }
  }

  async function hasCache() { return false; }

  async function deleteCache() {
    return { ok: false, deletedEntries: 0, detail: 'remote-or-local-server-model-managed-by-host' };
  }

  async function unload() {
    ready = false;
  }

  async function dispose() {
    ready = false;
    endpoint = null;
  }

  return Object.freeze({
    kind: 'localhttp',
    isMock: false,
    checkSupport,
    load,
    isReady,
    chat,
    listModels,
    hasCache,
    deleteCache,
    unload,
    dispose
  });
}

/**
 * Deterministic Mock adapter for contract tests, UI E2E and chaos suites.
 * Always flagged isMock: true so UI renders a visible MOCK badge when used.
 */
export function createMockAdapter(config = {}) {
  const cfg = Object.assign({
    loadMs: 120,
    intervalMs: 10,
    reply: '这是模拟引擎生成的测试回答。用于验证 Playground 的进度、流式、中断与隐私控制，不连接云端。',
    failLoadMessage: null,
    failChatMessage: null,
    gpuLostOnChat: false,
    supportOverride: null,
    latencyJitter: 0
  }, config);

  const timers = [];
  let ready = false;
  let modelId = null;
  let loading = false;
  let interrupted = false;
  let cacheMap = new Set();
  const calls = [];

  function later(fn, ms) {
    const t = setTimeout(() => {
      const idx = timers.indexOf(t);
      if (idx >= 0) timers.splice(idx, 1);
      fn();
    }, Math.max(0, ms));
    timers.push(t);
    return t;
  }

  function clearAllTimers() {
    while (timers.length) clearTimeout(timers.pop());
  }

  async function checkSupport() {
    if (cfg.supportOverride) return cfg.supportOverride;
    return { supported: true, reason: 'mock', hasShaderF16: true, info: { vendor: 'mock', architecture: 'test', description: 'Mock Adapter' }, maxBufferMB: 8192 };
  }

  function load(targetModelId, opts = {}) {
    calls.push({ op: 'load', modelId: targetModelId, at: Date.now() });
    if (loading) return Promise.reject(new Error('mock load in progress'));
    loading = true;
    interrupted = false;
    const signal = opts.signal;
    const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : () => {};

    return new Promise((resolve, reject) => {
      let finished = false;
      const cleanup = () => {
        if (signal && signal.removeEventListener) signal.removeEventListener('abort', onAbort);
      };
      const onAbort = () => {
        if (finished) return;
        finished = true;
        loading = false;
        clearAllTimers();
        cleanup();
        calls.push({ op: 'abort-load', at: Date.now() });
        reject(makeAbortError());
      };
      if (signal) {
        if (signal.aborted) { onAbort(); return; }
        signal.addEventListener('abort', onAbort, { once: true });
      }

      onProgress({ progress: 0.01, text: '[mock] preparing weights…' });
      const steps = 10;
      for (let i = 1; i <= steps; i++) {
        later(() => {
          if (finished) return;
          onProgress({ progress: (i / steps) * 0.85, text: '[mock] Fetching param cache[' + i + '/10]: ' + Math.round(i * 10) + '%' });
        }, (cfg.loadMs * 0.7 * i) / steps);
      }
      later(() => {
        if (finished) return;
        onProgress({ progress: 0.92, text: '[mock] Compiling WebGPU shaders…' });
      }, cfg.loadMs * 0.85);
      later(() => {
        if (finished) return;
        finished = true;
        loading = false;
        cleanup();
        if (cfg.failLoadMessage) {
          reject(new Error(cfg.failLoadMessage));
          return;
        }
        ready = true;
        modelId = targetModelId;
        cacheMap.add(targetModelId);
        onProgress({ progress: 1, text: '[mock] Ready' });
        resolve({ ok: true, modelId, elapsedMs: cfg.loadMs });
      }, cfg.loadMs);
    });
  }

  function isReady() { return ready; }

  async function chat(opts = {}) {
    calls.push({ op: 'chat', messagesLength: (opts.messages || []).length, at: Date.now() });
    if (!ready) throw new Error('mock model not loaded');
    const signal = opts.signal;
    const onDelta = typeof opts.onDelta === 'function' ? opts.onDelta : () => {};
    const startedAt = nowMs(null);

    if (cfg.failChatMessage) throw new Error(cfg.failChatMessage);

    if (opts.burstMode || cfg.burstMode) {
      // Burst 120 deltas in one synchronous burst to verify RAF frame batching in E2E.
      const total = opts.burstCount || 120;
      for (let i = 0; i < total; i++) {
        onDelta({ content: '字' + (i % 10), reasoning: '' });
      }
      return { text: '', reasoning: '', chunks: total, ttftMs: 0, elapsedMs: nowMs(null) - startedAt, aborted: false, completionTokens: total, decodeTps: total * 10, promptTokens: 8 };
    }

    const replyTokens = cfg.tokens || Array.from(cfg.reply);
    const reasoningTokens = (opts.enableThinking === false) ? [] : (cfg.reasoning ? Array.from(cfg.reasoning) : []);
    interrupted = false;
    return new Promise((resolve, reject) => {
      let idx = 0;
      let rIdx = 0;
      let finished = false;
      let ttftMs = null;
      const onAbort = () => {
        if (finished) return;
        finished = true;
        interrupted = true;
        clearAllTimers();
        calls.push({ op: 'interrupt-chat', at: Date.now() });
        resolve({
          text: replyTokens.slice(0, idx).join(''),
          reasoning: reasoningTokens.slice(0, rIdx).join(''),
          chunks: idx + rIdx,
          ttftMs,
          elapsedMs: nowMs(null) - startedAt,
          aborted: true
        });
      };
      if (signal) {
        if (signal.aborted) { onAbort(); return; }
        signal.addEventListener('abort', onAbort, { once: true });
      }
      function step() {
        if (finished) return;
        if (cfg.gpuLostOnChat && idx === 3) {
          finished = true;
          if (signal && signal.removeEventListener) signal.removeEventListener('abort', onAbort);
          // Real WebGPU mapAsync failure rejects with DOMException name 'OperationError' (NOT 'AbortError',
          // which denotes user cancellation and would mask device-loss recovery flow).
          const err = new Error("Failed to execute 'mapAsync' on 'GPUBuffer': A valid external Instance reference no longer exists.");
          err.name = 'OperationError';
          reject(err);
          return;
        }
        if (rIdx < reasoningTokens.length) {
          if (ttftMs === null) ttftMs = nowMs(null) - startedAt;
          onDelta({ content: '', reasoning: reasoningTokens[rIdx] });
          rIdx += 1;
          later(step, cfg.intervalMs);
          return;
        }
        if (idx < replyTokens.length) {
          if (ttftMs === null) ttftMs = nowMs(null) - startedAt;
          onDelta({ content: replyTokens[idx], reasoning: '' });
          idx += 1;
          later(step, cfg.intervalMs);
        } else {
          finished = true;
          if (signal && signal.removeEventListener) signal.removeEventListener('abort', onAbort);
          const doneMs = nowMs(null);
          const el = doneMs - startedAt;
          const compTok = idx + rIdx;
          const promptEst = Math.max(1, Math.ceil(((opts.messages || []).reduce((s, m) => s + String((m && m.content) || '').length, 0)) / 3));
          const decSec = Math.max(0.01, (el - (ttftMs || 0)) / 1000);
          resolve({
            text: replyTokens.slice(0, idx).join(''),
            reasoning: reasoningTokens.slice(0, rIdx).join(''),
            chunks: idx + rIdx,
            ttftMs,
            elapsedMs: el,
            aborted: false,
            promptTokens: promptEst,
            completionTokens: compTok,
            decodeTps: Math.round((compTok / decSec) * 10) / 10,
            usage: { prompt_tokens: promptEst, completion_tokens: compTok, total_tokens: promptEst + compTok }
          });
        }
      }
      later(step, cfg.intervalMs);
    });
  }

  async function hasCache(id) {
    return cacheMap.has(id);
  }

  async function deleteCache(id) {
    calls.push({ op: 'deleteCacheRequest', modelId: id, at: Date.now() });
    await unload();
    cacheMap.delete(id);
    calls.push({ op: 'deleteCache', modelId: id, at: Date.now() });
    return { ok: true, deletedEntries: 12 };
  }

  async function unload() {
    calls.push({ op: 'unload', at: Date.now() });
    ready = false;
    modelId = null;
  }

  async function dispose() {
    clearAllTimers();
    ready = false;
    modelId = null;
  }

  function resetCalls() { calls.length = 0; }

  // Mutate simulation config in place without resetting model readiness (for mid-session fault injection tests).
  function setConfig(patch) {
    if (patch && typeof patch === 'object') Object.assign(cfg, patch);
    return true;
  }

  return Object.freeze({
    kind: 'mock',
    isMock: true,
    checkSupport,
    load,
    isReady,
    chat,
    hasCache,
    deleteCache,
    unload,
    dispose,
    setConfig,
    calls,
    resetCalls
  });
}

/**
 * Chrome Built-in Prompt API adapter (window.LanguageModel · on-device Gemini Nano).
 * Real browser-managed local model: zero server upload, zero fake inference.
 * Handles both cumulative and delta promptStreaming chunk formats across Chrome versions.
 */
export function createBuiltinPromptAdapter(options = {}) {
  const deps = options.deps || {};
  const g = deps.globals || globalThis;
  const nowFn = () => nowMs(deps);

  let session = null;
  let ready = false;
  let loading = false;
  let modelId = null;
  let fedHistory = [];
  let fedSystem = '';
  let fedDirty = false;
  let lastAvailability = 'unavailable';
  let fedTemperature = null;
  let fedTopK = null;

  function LM_SAFE_TOPK() {
    const LM = getLM();
    return (LM && LM.defaultTopK) || 3;
  }

  function getLM() {
    if (options.LanguageModel !== undefined) return options.LanguageModel;
    if (deps.LanguageModel !== undefined) return deps.LanguageModel;
    return (g && g.LanguageModel) ? g.LanguageModel : null;
  }

  function normalizeAvailability(raw) {
    const v = String(raw || '').toLowerCase();
    if (v === 'available' || v === 'readily') return 'available';
    if (v === 'downloadable' || v === 'after-download') return 'downloadable';
    if (v === 'downloading') return 'downloading';
    return 'unavailable';
  }

  async function checkSupport() {
    const LM = getLM();
    if (!LM || typeof LM.create !== 'function') {
      return { supported: false, reason: 'no-prompt-api', availability: 'unavailable', hasShaderF16: false, info: null, maxBufferMB: null };
    }
    let raw = 'available';
    try {
      raw = typeof LM.availability === 'function' ? await LM.availability() : 'available';
    } catch (_) {
      return { supported: false, reason: 'availability-error', availability: 'unavailable', hasShaderF16: false, info: null, maxBufferMB: null };
    }
    const availability = normalizeAvailability(raw);
    lastAvailability = availability;
    const supported = availability !== 'unavailable';
    return {
      supported,
      reason: supported ? 'ok' : 'builtin-unavailable',
      availability,
      hasShaderF16: false,
      info: { description: 'Chrome Built-in AI (Gemini Nano)' },
      maxBufferMB: null
    };
  }

  function destroySessionSync() {
    if (session) {
      try {
        if (typeof session.destroy === 'function') session.destroy();
        else if (typeof session.close === 'function') session.close();
      } catch (_) { /* ignore */ }
    }
    session = null;
  }

  function signatureOf(msgs) {
    return (Array.isArray(msgs) ? msgs : []).map((m) => m.role + ':' + String(m.content || '').length + ':' + String(m.content || '').slice(0, 200)).join('|');
  }

  function buildInitialPrompts(systemPrompt, priorMessages) {
    const arr = [];
    if (systemPrompt) arr.push({ role: 'system', content: String(systemPrompt).slice(0, 4000) });
    for (const m of priorMessages || []) {
      if (m && (m.role === 'user' || m.role === 'assistant') && m.content) {
        arr.push({ role: m.role, content: String(m.content).slice(0, 8000) });
      }
    }
    return arr;
  }

  async function createFreshSession(systemPrompt, priorMessages, opts = {}) {
    const LM = getLM();
    if (!LM || typeof LM.create !== 'function') throw new Error('chrome-builtin-prompt-api-unavailable');
    destroySessionSync();
    fedSystem = systemPrompt || '';
    fedHistory = (priorMessages || []).map((m) => ({ role: m.role, content: m.content }));
    fedDirty = false;

    const createOpts = {};
    const prompts = buildInitialPrompts(fedSystem, fedHistory);
    if (prompts.length) createOpts.initialPrompts = prompts;
    if (typeof opts.temperature === 'number') {
      createOpts.temperature = Math.min(2, Math.max(0, opts.temperature));
      createOpts.topK = Number(opts.topK || LM.defaultTopK) || 3;
      fedTemperature = createOpts.temperature;
      fedTopK = createOpts.topK;
    } else {
      fedTemperature = null;
      fedTopK = null;
    }
    const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
    createOpts.monitor = (m) => {
      try {
        m.addEventListener('downloadprogress', (e) => {
          if (onProgress) {
            const loaded = Number(e && e.loaded) || 0;
            const total = Number(e && e.total) || 0;
            onProgress({ progress: total > 0 ? loaded / total : loaded, loadedBytes: loaded, totalBytes: total });
          }
        });
      } catch (_) { /* monitor optional */ }
    };
    session = await LM.create(createOpts);
    ready = !!session;
    return session;
  }

  async function load(target, opts = {}) {
    if (loading) throw new Error('builtin model load already in progress');
    throwIfAborted(opts.signal);
    const sup = await checkSupport();
    if (!sup.supported) {
      const err = new Error('Chrome built-in model unavailable (' + sup.reason + ')');
      err.code = 'BUILTIN_UNAVAILABLE';
      throw err;
    }
    if (ready && session) {
      modelId = modelId || 'chrome-builtin-gemini-nano';
      return { ok: true, alreadyLoaded: true, modelId, availability: sup.availability };
    }
    loading = true;
    try {
      let lastP = 0;
      await createFreshSession(opts.systemPrompt || '', [], {
        temperature: opts.temperature,
        onProgress: (info) => {
          const frac = Math.min(1, Math.max(0, Number(info.progress) || 0));
          if (frac < lastP) return;
          lastP = frac;
          if (opts.onProgress) {
            opts.onProgress({
              progress: 0.02 + 0.96 * frac,
              stage: 'builtin',
              loadedBytes: info.loadedBytes,
              totalBytes: info.totalBytes,
              text: 'Chrome built-in model download ' + Math.round(frac * 100) + '%'
            });
          }
        }
      });
      modelId = (typeof target === 'string' && target) || 'chrome-builtin-gemini-nano';
      if (opts.onProgress) opts.onProgress({ progress: 1, stage: 'builtin', text: 'Chrome built-in model ready' });
      return { ok: true, modelId, availability: sup.availability, needsBrowserDownload: sup.availability !== 'available' };
    } finally {
      loading = false;
    }
  }

  function isReady() {
    return ready;
  }

  function invalidateHistory() {
    // Immediately release the native Prompt API session so prior chat context never lingers
    // in browser AI memory after Clear / Edit / Regenerate / Session switch.
    // Model stays loaded (ready=true); next chat() lazily builds a fresh session.
    destroySessionSync();
    fedHistory = [];
    fedDirty = true;
  }

  async function chat(opts = {}) {
    if (!ready) throw new Error('Chrome built-in model not loaded');
    throwIfAborted(opts.signal);
    const messages = (Array.isArray(opts.messages) ? opts.messages : []).filter(
      (m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.length > 0
    );
    let lastIdx = -1;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'user') { lastIdx = i; break; }
    }
    if (lastIdx < 0) throw new Error('builtin chat requires a user message');

    const sysPrompt = typeof opts.systemPrompt === 'string' ? opts.systemPrompt : '';
    const beforeLast = messages.slice(0, lastIdx);
    const lastUserText = messages[lastIdx].content;
    const collector = createStreamCollector(opts.onDelta, nowFn);
    let aborted = false;
    const onAbort = () => { aborted = true; fedDirty = true; };
    if (opts.signal) {
      if (opts.signal.aborted) { onAbort(); throw makeAbortError(); }
      opts.signal.addEventListener('abort', onAbort, { once: true });
    }

    try {
      const reqTemp = typeof opts.temperature === 'number' ? Math.min(2, Math.max(0, opts.temperature)) : null;
      const reqTopK = reqTemp !== null ? (Number(opts.topK || LM_SAFE_TOPK()) || 3) : null;
      const needRebuild = fedDirty || sysPrompt !== fedSystem || signatureOf(beforeLast) !== signatureOf(fedHistory) || reqTemp !== fedTemperature || reqTopK !== fedTopK;
      if (needRebuild || !session) {
        await createFreshSession(sysPrompt, beforeLast, { temperature: opts.temperature, topK: opts.topK });
      }
      const responseFormat = opts.responseFormat && typeof opts.responseFormat === 'object' ? opts.responseFormat : null;
      const promptCallOpts = {};
      if (opts.signal) promptCallOpts.signal = opts.signal;
      // responseConstraint requires JSON Schema (not { type: 'json_object' }) in Chrome Prompt API.
      if (responseFormat && typeof responseFormat.schema === 'string') {
        try { promptCallOpts.responseConstraint = JSON.parse(responseFormat.schema); } catch (_) { /* skip invalid */ }
      }
      const stream = session.promptStreaming(lastUserText, promptCallOpts);
      const normalizer = createPromptStreamNormalizer();
      let full = '';
      let firstChunkAt = null;
      const startedAt = nowFn();
      for await (const chunk of stream) {
        if (aborted) break;
        if (firstChunkAt === null) firstChunkAt = nowFn() - startedAt;
        const norm = normalizer.push(chunk);
        full = norm.next;
        if (norm.delta) collector.feedWebLLMDelta({ content: norm.delta, reasoning: '' });
      }
      const endNorm = normalizer.end();
      full = endNorm.next;
      if (endNorm.delta) collector.feedWebLLMDelta({ content: endNorm.delta, reasoning: '' });
      const res = collector.finish();
      if (!res.ttftMs && firstChunkAt !== null) res.ttftMs = firstChunkAt;
      res.aborted = aborted;
      const compTok = Math.max(1, Math.ceil(full.length / 2));
      const decSec = Math.max(0.01, (res.elapsedMs - (res.ttftMs || 0)) / 1000);
      if (full.length) res.decodeTps = Math.round((compTok / decSec) * 10) / 10;
      if (!aborted) {
        fedHistory = beforeLast.concat([
          { role: 'user', content: lastUserText },
          { role: 'assistant', content: full }
        ]);
        fedSystem = sysPrompt;
        fedDirty = false;
      } else {
        fedDirty = true;
      }
      return res;
    } catch (err) {
      fedDirty = true;
      if (aborted || (opts.signal && opts.signal.aborted) || (err && err.name === 'AbortError')) {
        const res = collector.finish();
        res.aborted = true;
        return res;
      }
      throw err;
    } finally {
      if (opts.signal && typeof opts.signal.removeEventListener === 'function') {
        opts.signal.removeEventListener('abort', onAbort);
      }
    }
  }

  async function hasCache() {
    return lastAvailability === 'available';
  }

  async function deleteCache() {
    // Browser-managed Gemini Nano weights are part of Chrome itself — never touch them.
    return { ok: true, deletedEntries: 0, detail: 'browser-managed-model-weights-not-touched' };
  }

  async function unload() {
    destroySessionSync();
    ready = false;
    modelId = null;
    fedHistory = [];
    fedDirty = false;
  }

  async function dispose() {
    await unload();
  }

  return Object.freeze({
    kind: 'builtin',
    isMock: false,
    checkSupport,
    load,
    isReady,
    chat,
    hasCache,
    deleteCache,
    unload,
    dispose,
    invalidateHistory
  });
}
