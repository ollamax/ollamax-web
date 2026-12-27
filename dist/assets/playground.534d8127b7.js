(function () {
  'use strict';
  if (typeof window === "undefined") return;
  var __nsReg = Object.create(null);
  function __req(k) { if (!__nsReg[k]) throw new Error("Missing bundled module: " + k); return __nsReg[k]; }
  // ---- module: core/event-bus.mjs ----
  __nsReg["core/event-bus.mjs"] = (function () {
    /**
     * Ollamax Core · EventBus (typed-by-convention, error-isolated pub/sub)
     * - on() returns an unsubscribe function (prevents listener leaks on teardown).
     * - once() auto-detaches before invoking the handler (re-entrancy safe).
     * - emit() isolates listener exceptions so one faulty subscriber never breaks others.
     */
    function createEventBus(options = {}) {
      const onError = typeof options.onError === 'function' ? options.onError : null;
      const topics = new Map();
    
      function off(topic, fn) {
        const set = topics.get(topic);
        if (!set) return false;
        const removed = set.delete(fn);
        if (set.size === 0) topics.delete(topic);
        return removed;
      }
    
      function on(topic, fn) {
        if (typeof fn !== 'function') throw new TypeError('listener must be a function');
        let set = topics.get(topic);
        if (!set) {
          set = new Set();
          topics.set(topic, set);
        }
        set.add(fn);
        return () => off(topic, fn);
      }
    
      function once(topic, fn) {
        const wrapped = (payload) => {
          off(topic, wrapped);
          fn(payload);
        };
        return on(topic, wrapped);
      }
    
      function emit(topic, payload) {
        const set = topics.get(topic);
        if (!set || set.size === 0) return 0;
        const listeners = Array.from(set);
        let delivered = 0;
        for (const fn of listeners) {
          if (!set.has(fn)) continue;
          try {
            fn(payload);
            delivered += 1;
          } catch (err) {
            if (onError) {
              try { onError(err, topic, fn); } catch (_) { /* error reporter must never throw */ }
            }
          }
        }
        return delivered;
      }
    
      function clear(topic) {
        if (topic === undefined) topics.clear();
        else topics.delete(topic);
      }
    
      function listenerCount(topic) {
        const set = topics.get(topic);
        return set ? set.size : 0;
      }
    
      return Object.freeze({ on, once, off, emit, clear, listenerCount });
    }
    return { createEventBus: createEventBus };
  })();
  // ---- module: core/store.mjs ----
  __nsReg["core/store.mjs"] = (function () {
    /**
     * Ollamax Core · Immutable Store with selector subscriptions
     * - State is never mutated in place: patch()/set() produce a new top-level reference.
     * - Subscribers with a selector only fire when their selected slice changes (equalityFn).
     */
    
    function shallowEqual(a, b) {
      if (Object.is(a, b)) return true;
      if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) return false;
      const ka = Object.keys(a);
      const kb = Object.keys(b);
      if (ka.length !== kb.length) return false;
      for (let i = 0; i < ka.length; i++) {
        const k = ka[i];
        if (!Object.prototype.hasOwnProperty.call(b, k) || !Object.is(a[k], b[k])) return false;
      }
      return true;
    }
    
    function createStore(initialState) {
      if (typeof initialState !== 'object' || initialState === null || Array.isArray(initialState)) {
        throw new TypeError('store initialState must be a plain object');
      }
      let state = Object.freeze({ ...initialState });
      const listeners = new Set();
    
      function getState() {
        return state;
      }
    
      function setState(updaterOrPartial) {
        const partial = typeof updaterOrPartial === 'function'
          ? updaterOrPartial(state)
          : updaterOrPartial;
        if (partial === undefined || partial === null) return state;
        if (typeof partial !== 'object' || Array.isArray(partial)) {
          throw new TypeError('store updater must return a partial plain object');
        }
        let changed = false;
        for (const k of Object.keys(partial)) {
          if (!Object.is(state[k], partial[k])) { changed = true; break; }
        }
        if (!changed) return state;
        const next = Object.freeze({ ...state, ...partial });
        state = next;
        for (const entry of Array.from(listeners)) {
          entry.check(next, state);
        }
        return state;
      }
    
      function subscribe(listener, options = {}) {
        if (typeof listener !== 'function') throw new TypeError('subscriber must be a function');
        const selector = typeof options.selector === 'function' ? options.selector : (s) => s;
        const equals = typeof options.equals === 'function' ? options.equals : shallowEqual;
        const entry = {
          lastSelected: selector(state),
          check(next, prev) {
            const selected = selector(next);
            if (!equals(this.lastSelected, selected)) {
              this.lastSelected = selected;
              listener(selected, selector(prev));
            }
          }
        };
        listeners.add(entry);
        if (options.immediate) listener(entry.lastSelected, undefined);
        return () => { listeners.delete(entry); };
      }
    
      function reset(nextInitial) {
        state = Object.freeze({ ...nextInitial });
        listeners.clear();
      }
    
      return Object.freeze({
        getState,
        setState,
        subscribe,
        listenerCount: () => listeners.size,
        reset
      });
    }
    return { shallowEqual: shallowEqual, createStore: createStore };
  })();
  // ---- module: core/raf-batcher.mjs ----
  __nsReg["core/raf-batcher.mjs"] = (function () {
    /**
     * Ollamax Core · Frame Batcher & Stream Smoother
     * Used for token streaming: 100 SSE chunks arriving in one frame collapse into ONE DOM append.
     */
    
    function createFrameBatcher(flushFn, scheduler = {}) {
      if (typeof flushFn !== 'function') throw new TypeError('flushFn must be a function');
      const raf = scheduler.requestAnimationFrame || ((fn) => setTimeout(() => fn(Date.now()), 16));
      const caf = scheduler.cancelAnimationFrame || ((id) => clearTimeout(id));
    
      let handle = null;
      let queued = 0;
      let flushCount = 0;
    
      function flushNow() {
        if (handle !== null) {
          caf(handle);
          handle = null;
        }
        if (queued <= 0) return false;
        const count = queued;
        queued = 0;
        flushCount += 1;
        flushFn(count);
        return true;
      }
    
      function schedule(count = 1) {
        queued += count;
        if (handle === null) {
          handle = raf(() => {
            handle = null;
            if (queued > 0) {
              const n = queued;
              queued = 0;
              flushCount += 1;
              flushFn(n);
            }
          });
        }
      }
    
      function cancel() {
        if (handle !== null) {
          caf(handle);
          handle = null;
        }
        queued = 0;
      }
    
      return Object.freeze({
        schedule,
        flushNow,
        cancel,
        pendingCount: () => queued,
        flushCount: () => flushCount,
        isScheduled: () => handle !== null
      });
    }
    
    /**
     * StreamSmoother: absorbs bursty token arrivals and releases characters at a smooth,
     * backlog-adaptive cadence. Pure tick(now) -> slice, deterministic for unit tests.
     */
    function createStreamSmoother(options = {}) {
      const baseCharsPerSec = options.baseCharsPerSec || 90;
      const maxLagMs = options.maxLagMs || 450;
      const minStepChars = options.minStepChars || 1;
    
      let buffer = '';
      let lastTickAt = null;
      let carry = 0;
    
      function push(text) {
        if (text) buffer += String(text);
      }
    
      function pendingLength() {
        return Array.from(buffer).length;
      }
    
      function clear() {
        buffer = '';
        carry = 0;
        lastTickAt = null;
      }
    
      function tick(nowMs) {
        if (!buffer) { lastTickAt = nowMs; carry = 0; return ''; }
        if (lastTickAt === null) lastTickAt = nowMs;
        const dt = Math.max(0, Math.min(200, nowMs - lastTickAt));
        lastTickAt = nowMs;
    
        const chars = Array.from(buffer);
        const n = chars.length;
        const lagSec = Math.min(n / baseCharsPerSec, maxLagMs / 1000 + dt / 1000);
        const targetRemaining = (maxLagMs / 1000) * baseCharsPerSec;
        // Release fast enough to drain excess backlog within maxLagMs.
        const rate = Math.max(baseCharsPerSec, (n - targetRemaining) / Math.max(lagSec, 0.05), minStepChars / 0.016);
        carry += rate * (dt / 1000);
        let step = Math.floor(carry);
        if (dt === 0 && n > 0) step = Math.max(step, 0);
        carry -= step;
        step = Math.max(0, Math.min(step, n));
    
        if (step === 0) return '';
        const slice = chars.slice(0, step).join('');
        buffer = chars.slice(step).join('');
        return slice;
      }
    
      function drain() {
        const rest = buffer;
        buffer = '';
        carry = 0;
        return rest;
      }
    
      return Object.freeze({ push, tick, drain, clear, pendingLength });
    }
    return { createFrameBatcher: createFrameBatcher, createStreamSmoother: createStreamSmoother };
  })();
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
  // ---- module: core/prng.mjs ----
  __nsReg["core/prng.mjs"] = (function () {
    /**
     * Ollamax Core · Deterministic PRNG (mulberry32)
     * Every chaos/fuzz test carries a seed; failures can be reproduced 100% by seed.
     */
    function createPRNG(seed) {
      let a = (seed >>> 0) || 0x9e3779b9;
      function next() {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      }
      function int(min, maxInclusive) {
        return min + Math.floor(next() * (maxInclusive - min + 1));
      }
      function pick(arr) {
        return arr[int(0, arr.length - 1)];
      }
      function chance(p) {
        return next() < p;
      }
      return Object.freeze({ next, int, pick, chance });
    }
    return { createPRNG: createPRNG };
  })();
  // ---- module: playground/catalog.mjs ----
  __nsReg["playground/catalog.mjs"] = (function () {
    /**
     * Ollamax Playground · Model & CDN Catalog (pure data & pure builders)
     * All IDs, VRAM numbers, WASM byte sizes & SRI sha256 verified against
     * @mlc-ai/web-llm@0.2.89 prebuiltAppConfig, live WASM downloads (\0asm + sha256),
     * and ModelScope ndarray-cache.json sums.
     */
    
    const WEBLLM_VERSION = '0.2.89';
    
    const RUNTIME_CDN_URLS = Object.freeze([
      'https://gcore.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.89/lib/index.js',
      'https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.89/lib/index.js',
      'https://fastly.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.89/lib/index.js'
    ]);
    
    const MODEL_VARIANTS = Object.freeze({
      q4f16: Object.freeze({
        key: 'q4f16',
        modelId: 'Qwen3-0.6B-q4f16_1-MLC',
        labelZh: 'Qwen3 0.6B · 均衡量化 q4f16',
        labelEn: 'Qwen3 0.6B · Balanced q4f16',
        weightsBytes: 335372288,
        weightsMiB: 319.83,
        approxDownloadMB: 352,
        vramMB: 1403.34,
        contextWindow: 4096,
        requiresShaderF16: true
      }),
      q4f32: Object.freeze({
        key: 'q4f32',
        modelId: 'Qwen3-0.6B-q4f32_1-MLC',
        labelZh: 'Qwen3 0.6B · 兼容模式 q4f32',
        labelEn: 'Qwen3 0.6B · Compatibility q4f32',
        weightsBytes: 335372288,
        weightsMiB: 319.83,
        approxDownloadMB: 352,
        vramMB: 1924.98,
        contextWindow: 4096,
        requiresShaderF16: false
      })
    });
    
    const DEFAULT_HF_MIRROR = 'modelscope';
    const DEFAULT_WASM_MIRROR = 'gcore';
    const DEFAULT_MODEL_FAMILY_KEY = 'qwen3-0.6b';
    
    const HF_MIRRORS = Object.freeze({
      modelscope: Object.freeze({ key: 'modelscope', kind: 'modelscope', labelZh: '魔搭 ModelScope', labelEn: 'ModelScope', origin: 'https://modelscope.cn/models' }),
      official: Object.freeze({ key: 'official', kind: 'hf', labelZh: 'HF 官方', labelEn: 'HF Official', origin: 'https://huggingface.co' }),
      mirror: Object.freeze({ key: 'mirror', kind: 'hf', labelZh: 'hf-mirror', labelEn: 'hf-mirror', origin: 'https://hf-mirror.com' })
    });
    
    const WASM_MIRRORS = Object.freeze({
      gcore: Object.freeze({ key: 'gcore', labelZh: 'Gcore 加速', labelEn: 'Gcore', base: 'https://gcore.jsdelivr.net/gh/mlc-ai/binary-mlc-llm-libs@main/web-llm-models/' }),
      cdnjs: Object.freeze({ key: 'cdnjs', labelZh: 'jsDelivr', labelEn: 'jsDelivr', base: 'https://cdn.jsdelivr.net/gh/mlc-ai/binary-mlc-llm-libs@main/web-llm-models/' }),
      fastly: Object.freeze({ key: 'fastly', labelZh: 'Fastly', labelEn: 'Fastly', base: 'https://fastly.jsdelivr.net/gh/mlc-ai/binary-mlc-llm-libs@main/web-llm-models/' })
    });
    
    const WASM_METADATA = Object.freeze({
      "Qwen3-0.6B-q4f16_1-MLC": Object.freeze({"sri": "sha256-snd5f/8SQLqrpngre6Zxg0+GECK5KDyT/LS7fAbQNz0=", "wasmBytes": 6561594, "relPath": "v0_2_87/base/Qwen3-0.6B-q4f16_1_cs1k-webgpu.wasm"}),
      "Qwen3-0.6B-q4f32_1-MLC": Object.freeze({"sri": "sha256-YTxOjXlIzzVcAz6GGLeSXDHvNB/cbsOK77sQVAJLk/c=", "wasmBytes": 6440711, "relPath": "v0_2_87/base/Qwen3-0.6B-q4f32_1_cs1k-webgpu.wasm"}),
      "Qwen3-1.7B-q4f16_1-MLC": Object.freeze({"sri": "sha256-Nj9Nu3ifBRjlIpXR9GhdLWH+rkrE4qapViHkrylFC9c=", "wasmBytes": 6589747, "relPath": "v0_2_87/base/Qwen3-1.7B-q4f16_1_cs1k-webgpu.wasm"}),
      "Qwen3-1.7B-q4f32_1-MLC": Object.freeze({"sri": "sha256-VdJHmNvAC8OrigXrlPtIM9N2DG3pEfjyZMP24oIBT6s=", "wasmBytes": 6467624, "relPath": "v0_2_87/base/Qwen3-1.7B-q4f32_1_cs1k-webgpu.wasm"}),
      "Qwen3-4B-q4f16_1-MLC": Object.freeze({"sri": "sha256-Kvw5ntAdiuZBvqwFKFZ8jOIujJxyA7oIJ8ROE8Yr6Zw=", "wasmBytes": 6874869, "relPath": "v0_2_87/base/Qwen3-4B-q4f16_1_cs1k-webgpu.wasm"}),
      "Qwen3-4B-q4f32_1-MLC": Object.freeze({"sri": "sha256-9tjGx1tQrtEYnzZGw6OKBt8W/gX0JT1/UaO8+TavSFk=", "wasmBytes": 6732810, "relPath": "v0_2_87/base/Qwen3-4B-q4f32_1_cs1k-webgpu.wasm"})
    });
    
    const MODEL_FAMILIES = Object.freeze([
      Object.freeze({
        key: 'qwen3-0.6b',
        titleZh: 'Qwen3 0.6B',
        titleEn: 'Qwen3 0.6B',
        paramsLabel: '0.6B',
        tierZh: '极速轻量 · 默认推荐',
        tierEn: 'Ultra-fast · Default',
        descZh: '默认首选 · 推理响应最快，适合日常问答与流畅流式体验',
        descEn: 'Default pick · fastest latency for everyday chat',
        layers: 28,
        kvHeads: 8,
        headDim: 128,
        variants: MODEL_VARIANTS
      }),
      (function () {
        const v16 = Object.freeze({
          key: 'q4f16',
          modelId: 'Qwen3-1.7B-q4f16_1-MLC',
          labelZh: 'Qwen3 1.7B · 均衡量化 q4f16',
          labelEn: 'Qwen3 1.7B · Balanced q4f16',
          weightsBytes: 968001536,
          weightsMiB: 923.16,
          approxDownloadMB: 988,
          vramMB: 2036.66,
          contextWindow: 4096,
          requiresShaderF16: true,
          wasmBytes: 6589747,
          sriModelLib: 'sha256-Nj9Nu3ifBRjlIpXR9GhdLWH+rkrE4qapViHkrylFC9c='
        });
        const v32 = Object.freeze({
          key: 'q4f32',
          modelId: 'Qwen3-1.7B-q4f32_1-MLC',
          labelZh: 'Qwen3 1.7B · 兼容模式 q4f32',
          labelEn: 'Qwen3 1.7B · Compatibility q4f32',
          weightsBytes: 968001536,
          weightsMiB: 923.16,
          approxDownloadMB: 988,
          vramMB: 2635.44,
          contextWindow: 4096,
          requiresShaderF16: false,
          wasmBytes: 6467624,
          sriModelLib: 'sha256-VdJHmNvAC8OrigXrlPtIM9N2DG3pEfjyZMP24oIBT6s='
        });
        return Object.freeze({
          key: 'qwen3-1.7b',
          titleZh: 'Qwen3 1.7B',
          titleEn: 'Qwen3 1.7B',
          paramsLabel: '1.7B',
          tierZh: '进阶均衡',
          tierEn: 'Balanced Pro',
          descZh: '推理质量与速度均衡 · 复杂问答与代码理解更稳',
          descEn: 'Balanced quality & speed · stronger reasoning & code',
          layers: 28,
          kvHeads: 8,
          headDim: 128,
          variants: Object.freeze({ q4f16: v16, q4f32: v32 })
        });
      })(),
      (function () {
        const v16 = Object.freeze({
          key: 'q4f16',
          modelId: 'Qwen3-4B-q4f16_1-MLC',
          labelZh: 'Qwen3 4B · 均衡量化 q4f16',
          labelEn: 'Qwen3 4B · Balanced q4f16',
          weightsBytes: 2262920192,
          weightsMiB: 2158.09,
          approxDownloadMB: 2285,
          vramMB: 3431.59,
          contextWindow: 4096,
          requiresShaderF16: true,
          wasmBytes: 6874869,
          sriModelLib: 'sha256-Kvw5ntAdiuZBvqwFKFZ8jOIujJxyA7oIJ8ROE8Yr6Zw='
        });
        const v32 = Object.freeze({
          key: 'q4f32',
          modelId: 'Qwen3-4B-q4f32_1-MLC',
          labelZh: 'Qwen3 4B · 兼容模式 q4f32',
          labelEn: 'Qwen3 4B · Compatibility q4f32',
          weightsBytes: 2262920192,
          weightsMiB: 2158.09,
          approxDownloadMB: 2285,
          vramMB: 4327.71,
          contextWindow: 4096,
          requiresShaderF16: false,
          wasmBytes: 6732810,
          sriModelLib: 'sha256-9tjGx1tQrtEYnzZGw6OKBt8W/gX0JT1/UaO8+TavSFk='
        });
        return Object.freeze({
          key: 'qwen3-4b',
          titleZh: 'Qwen3 4B',
          titleEn: 'Qwen3 4B',
          paramsLabel: '4B',
          tierZh: '旗舰质量',
          tierEn: 'Flagship Quality',
          descZh: '本页最高质量档位 · 逻辑、写作与代码能力最强，显存占用更高',
          descEn: 'Highest quality on this page · best logic, writing & code',
          layers: 36,
          kvHeads: 8,
          headDim: 128,
          variants: Object.freeze({ q4f16: v16, q4f32: v32 })
        });
      })()
    ]);
    
    function normalizeModelFamilyKey(key) {
      return MODEL_FAMILIES.some((f) => f.key === key) ? key : DEFAULT_MODEL_FAMILY_KEY;
    }
    
    function getModelFamily(key) {
      const k = normalizeModelFamilyKey(key);
      return MODEL_FAMILIES.find((f) => f.key === k) || MODEL_FAMILIES[0];
    }
    
    function resolveModelVariant(opts = {}) {
      const hasF16 = !!opts.hasShaderF16;
      const requestedKey = opts.preferredKey || 'auto';
      const fam = opts.familyKey || opts.modelFamilyKey
        ? getModelFamily(opts.familyKey || opts.modelFamilyKey)
        : getModelFamily(DEFAULT_MODEL_FAMILY_KEY);
      const variants = fam.variants;
      const familyKey = fam.key;
      if (requestedKey === 'q4f16') {
        if (!hasF16) {
          return { key: 'q4f32', requestedKey, familyKey, reason: 'fallback-no-f16', modelId: variants.q4f32.modelId, variant: variants.q4f32 };
        }
        return { key: 'q4f16', requestedKey, familyKey, reason: 'manual', modelId: variants.q4f16.modelId, variant: variants.q4f16 };
      }
      if (requestedKey === 'q4f32') {
        return { key: 'q4f32', requestedKey, familyKey, reason: 'manual', modelId: variants.q4f32.modelId, variant: variants.q4f32 };
      }
      const autoKey = hasF16 ? 'q4f16' : 'q4f32';
      return {
        key: autoKey,
        requestedKey: 'auto',
        familyKey,
        reason: hasF16 ? 'auto-f16' : 'auto-f32-compat',
        modelId: variants[autoKey].modelId,
        variant: variants[autoKey]
      };
    }
    
    function normalizeHfMirror(key) {
      return Object.prototype.hasOwnProperty.call(HF_MIRRORS, key) ? key : DEFAULT_HF_MIRROR;
    }
    
    function normalizeWasmMirror(key) {
      return Object.prototype.hasOwnProperty.call(WASM_MIRRORS, key) ? key : DEFAULT_WASM_MIRROR;
    }
    
    function normalizeContextWindow(value) {
      const n = Number(value);
      return [1024, 2048, 4096].includes(n) ? n : 4096;
    }
    
    function describeDownloadSize(variant) {
      const mb = variant && Number(variant.approxDownloadMB);
      if (!Number.isFinite(mb) || mb <= 0) return { zh: '', en: '' };
      if (mb >= 1000) {
        const gb = (mb / 1000).toFixed(2);
        return { zh: '约 ' + gb + ' GB', en: '~' + gb + ' GB' };
      }
      return { zh: '约 ' + Math.round(mb) + ' MB', en: '~' + Math.round(mb) + ' MB' };
    }
    
    function repoNameFromModelUrl(modelUrl) {
      const u = new URL(modelUrl);
      const parts = u.pathname.split('/').filter(Boolean);
      return parts.slice(0, 2).join('/');
    }
    
    function wasmRelPathFromLibUrl(modelLibUrl) {
      const marker = 'web-llm-models/';
      const idx = String(modelLibUrl).indexOf(marker);
      if (idx >= 0) return String(modelLibUrl).slice(idx + marker.length);
      return new URL(modelLibUrl).pathname.replace(/^\//, '');
    }
    
    function buildModelBaseUrl(repo, hfMirrorKey) {
      const m = HF_MIRRORS[normalizeHfMirror(hfMirrorKey)];
      if (m.kind === 'modelscope') {
        return m.origin + '/' + repo + '/resolve/master';
      }
      return m.origin + '/' + repo;
    }
    
    function hasSubtleDigest() {
      try {
        return typeof globalThis !== 'undefined' && !!(globalThis.crypto && globalThis.crypto.subtle && typeof globalThis.crypto.subtle.digest === 'function');
      } catch (_) {
        return false;
      }
    }
    
    function buildModelRecord(baseRecord, opts = {}) {
      const hfMirror = normalizeHfMirror(opts.hfMirrorKey);
      const wasmMirror = normalizeWasmMirror(opts.wasmMirrorKey);
      const repo = repoNameFromModelUrl(baseRecord.model);
      const relWasm = wasmRelPathFromLibUrl(baseRecord.model_lib);
      const wasmFile = relWasm.split('/').pop();
      const ctx = normalizeContextWindow(opts.contextWindow || (baseRecord.overrides && baseRecord.overrides.context_window_size) || 4096);
      const overrides = Object.assign({}, baseRecord.overrides || {}, { context_window_size: ctx });
      const rec = {
        model: buildModelBaseUrl(repo, hfMirror),
        local_id: baseRecord.model_id,
        model_id: baseRecord.model_id,
        model_lib: WASM_MIRRORS[wasmMirror].base + relWasm,
        vram_required_MB: baseRecord.vram_required_MB,
        low_resource_required: baseRecord.low_resource_required !== false,
        overrides,
        wasmFileName: wasmFile,
        cacheTag: repo.split('/')[1] || baseRecord.model_id
      };
      if (Array.isArray(baseRecord.required_features) && baseRecord.required_features.length) {
        rec.required_features = baseRecord.required_features.slice();
      }
      const meta = WASM_METADATA[baseRecord.model_id];
      if (meta && opts.enableSri !== false && hasSubtleDigest()) {
        rec.integrity = { model_lib: meta.sri, onFailure: 'error' };
      }
      return rec;
    }
    
    function buildWasmCandidateUrls(modelIdOrRecord, appConfig, preferredMirrorKey) {
      let rel = '';
      if (modelIdOrRecord && typeof modelIdOrRecord === 'object') {
        if (modelIdOrRecord.model_lib) rel = wasmRelPathFromLibUrl(modelIdOrRecord.model_lib);
        else if (modelIdOrRecord.model_id && WASM_METADATA[modelIdOrRecord.model_id]) rel = WASM_METADATA[modelIdOrRecord.model_id].relPath;
      } else if (typeof modelIdOrRecord === 'string') {
        const rec = appConfig ? findRecordInAppConfig(appConfig, modelIdOrRecord) : null;
        if (rec && rec.model_lib) rel = wasmRelPathFromLibUrl(rec.model_lib);
        else if (WASM_METADATA[modelIdOrRecord]) rel = WASM_METADATA[modelIdOrRecord].relPath;
      }
      if (!rel) return [];
      const first = normalizeWasmMirror(preferredMirrorKey);
      const order = [first].concat(Object.keys(WASM_MIRRORS).filter((k) => k !== first));
      return order.map((k) => ({ key: k, url: WASM_MIRRORS[k].base + rel, labelEn: WASM_MIRRORS[k].labelEn }));
    }
    
    function buildAppConfig(prebuiltAppConfig, opts = {}) {
      const prebuiltList = (prebuiltAppConfig && prebuiltAppConfig.model_list) || [];
      const built = [];
      for (const fam of MODEL_FAMILIES) {
        for (const key of ['q4f16', 'q4f32']) {
          const id = fam.variants[key].modelId;
          const base = prebuiltList.find((r) => r.model_id === id);
          if (base) built.push(buildModelRecord(base, opts));
        }
      }
      if (built.length === 0) throw new Error('Qwen3-0.6B records missing from prebuiltAppConfig');
      return {
        model_list: built,
        cacheBackend: 'cache',
        reuseWebGPUDevice: true
      };
    }
    
    function findRecordInAppConfig(appConfig, modelId) {
      if (!appConfig || !Array.isArray(appConfig.model_list)) return null;
      return appConfig.model_list.find((r) => r.model_id === modelId) || null;
    }
    return { WEBLLM_VERSION: WEBLLM_VERSION, RUNTIME_CDN_URLS: RUNTIME_CDN_URLS, MODEL_VARIANTS: MODEL_VARIANTS, DEFAULT_HF_MIRROR: DEFAULT_HF_MIRROR, DEFAULT_WASM_MIRROR: DEFAULT_WASM_MIRROR, DEFAULT_MODEL_FAMILY_KEY: DEFAULT_MODEL_FAMILY_KEY, HF_MIRRORS: HF_MIRRORS, WASM_MIRRORS: WASM_MIRRORS, WASM_METADATA: WASM_METADATA, MODEL_FAMILIES: MODEL_FAMILIES, normalizeModelFamilyKey: normalizeModelFamilyKey, getModelFamily: getModelFamily, resolveModelVariant: resolveModelVariant, normalizeHfMirror: normalizeHfMirror, normalizeWasmMirror: normalizeWasmMirror, normalizeContextWindow: normalizeContextWindow, describeDownloadSize: describeDownloadSize, buildModelBaseUrl: buildModelBaseUrl, buildModelRecord: buildModelRecord, buildWasmCandidateUrls: buildWasmCandidateUrls, buildAppConfig: buildAppConfig, findRecordInAppConfig: findRecordInAppConfig };
  })();
  // ---- module: playground/protocol.mjs ----
  __nsReg["playground/protocol.mjs"] = (function () {
    /**
     * Ollamax Playground · Pure streaming & conversation protocol primitives.
     * Zero network / DOM / globals required -> directly unit-tested in Node (<1s).
     */
    
    const THINK_OPEN = '<think>';
    const THINK_CLOSE = '</think>';
    
    /**
     * Spec-compliant incremental SSE parser.
     * Buffers partial lines across arbitrary TCP chunk boundaries, handles CRLF/LF/CR,
     * ignores ':' heartbeat comments, accumulates multi-line data fields per event block,
     * and dispatches on blank lines. feed() returns raw data payload strings (caller parses JSON).
     */
    function createSSEParser() {
      // Streaming single-pass scanner: each non-held character is inspected exactly once.
      // A CR at the end of a chunk is held (pendingCR) until the next non-empty chunk or end(),
      // preserving exact CRLF / lone-CR semantics without rescanning the unterminated line.
      let lineParts = [];
      let dataLines = [];
      let pendingCR = false;
    
      function dispatchIfReady() {
        if (dataLines.length === 0) return null;
        const payload = dataLines.length === 1 ? dataLines[0] : dataLines.join('\n');
        dataLines = [];
        return payload;
      }
    
      function handleLine(line, out) {
        if (line === '') {
          const payload = dispatchIfReady();
          if (payload !== null) out.push(payload);
          return;
        }
        if (line.charAt(0) === ':') return; // SSE comment / heartbeat
        const colon = line.indexOf(':');
        const field = colon === -1 ? line : line.slice(0, colon);
        let value = colon === -1 ? '' : line.slice(colon + 1);
        if (value.charAt(0) === ' ') value = value.slice(1);
        if (field === 'data') dataLines.push(value);
      }
    
      function finishCurrentLine(out) {
        const line = lineParts.length === 0 ? '' : (lineParts.length === 1 ? lineParts[0] : lineParts.join(''));
        lineParts = [];
        handleLine(line, out);
      }
    
      function feed(chunkText) {
        if (chunkText === null || chunkText === undefined) return [];
        const s = String(chunkText);
        const len = s.length;
        const out = [];
        const hadHeldCR = pendingCR;
        if (hadHeldCR && len > 0) {
          pendingCR = false;
          finishCurrentLine(out);
        }
        let i = (hadHeldCR && len > 0 && s.charCodeAt(0) === 10) ? 1 : 0;
        let segStart = i;
        while (i < len) {
          const code = s.charCodeAt(i);
          if (code === 10) {
            if (i > segStart) lineParts.push(s.slice(segStart, i));
            finishCurrentLine(out);
            i += 1;
            segStart = i;
          } else if (code === 13) {
            if (i === len - 1) {
              if (i > segStart) lineParts.push(s.slice(segStart, i));
              pendingCR = true;
              segStart = len;
              break;
            }
            if (i > segStart) lineParts.push(s.slice(segStart, i));
            finishCurrentLine(out);
            i += (s.charCodeAt(i + 1) === 10) ? 2 : 1;
            segStart = i;
          } else {
            i += 1;
          }
        }
        if (len > segStart) lineParts.push(s.slice(segStart, len));
        return out;
      }
    
      function end() {
        const out = [];
        if (pendingCR) {
          pendingCR = false;
          // Original behavior: trailing '\r' is stripped at EOF, remaining partial line handled, then dataLines flushed.
          // finishCurrentLine handles the line before CR; if lineParts empty, do not synthesize extra blank line.
          if (lineParts.length > 0) finishCurrentLine(out);
        } else if (lineParts.length > 0) {
          finishCurrentLine(out);
        }
        const tailPayload = dispatchIfReady();
        if (tailPayload !== null) out.push(tailPayload);
        return out;
      }
    
      function reset() {
        lineParts = [];
        dataLines = [];
        pendingCR = false;
      }
    
      return Object.freeze({ feed, end, reset });
    }
    
    /**
     * ThinkSplitter: separates inline <think>...</think> blocks from assistant content.
     * Handles tags split across arbitrary stream chunk boundaries via a tail holdback buffer.
     * Input arriving via delta.reasoning_content / delta.reasoning can bypass this (already reasoning).
     */
    function createThinkSplitter() {
      let mode = 'answer';
      let pending = '';
    
      function feed(text) {
        if (text) pending += String(text);
        let reasoning = '';
        let content = '';
        let i = 0;
    
        while (i < pending.length) {
          const target = mode === 'answer' ? THINK_OPEN : THINK_CLOSE;
          const ch = pending.charAt(i);
          if (ch === '<') {
            const slice = pending.slice(i);
            if (slice.startsWith(target)) {
              mode = mode === 'answer' ? 'think' : 'answer';
              i += target.length;
              continue;
            }
            // If remaining tail is a proper prefix of the active tag, hold it for the next chunk.
            if (slice.length < target.length && target.startsWith(slice)) {
              break;
            }
          }
          if (mode === 'think') reasoning += ch;
          else content += ch;
          i += 1;
        }
        pending = pending.slice(i);
        return { reasoning, content, mode };
      }
    
      function end() {
        const prevMode = mode;
        const tail = pending;
        pending = '';
        mode = 'answer';
        const out = prevMode === 'think'
          ? { reasoning: tail, content: '', mode: 'answer' }
          : { reasoning: '', content: tail, mode: 'answer' };
        return out;
      }
    
      return Object.freeze({ feed, end });
    }
    
    function parseChatCompletionDelta(obj) {
      try {
        if (!obj || typeof obj !== 'object') return { content: '', reasoning: '', finishReason: null, doneMarker: false };
        if (obj.done === true && !obj.choices && !obj.message) {
          return { content: '', reasoning: '', finishReason: 'stop', doneMarker: true };
        }
        const choice = Array.isArray(obj.choices) ? obj.choices[0] : null;
        const delta = (choice && choice.delta) || obj.message || {};
        const content = typeof delta.content === 'string' ? delta.content : '';
        const r1 = typeof delta.reasoning_content === 'string' ? delta.reasoning_content : '';
        const r2 = !r1 && typeof delta.reasoning === 'string' ? delta.reasoning : '';
        const r3 = !r1 && !r2 && typeof delta.thinking === 'string' ? delta.thinking : '';
        return {
          content,
          reasoning: r1 || r2 || r3,
          finishReason: (choice && choice.finish_reason) || (obj.done ? 'stop' : null),
          doneMarker: obj.done === true && !content && !r1 && !r2 && !r3
        };
      } catch (_) {
        return { content: '', reasoning: '', finishReason: null, doneMarker: false };
      }
    }
    
    function buildContextMessages(history, opts = {}) {
      const systemPrompt = opts.systemPrompt ? String(opts.systemPrompt) : '';
      const maxChars = Math.max(200, opts.maxChars || 4800);
      const maxTurns = Math.max(1, opts.maxTurns || 12);
      const maxNonSystem = maxTurns * 2;
    
      const nonSystem = (Array.isArray(history) ? history : [])
        .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim().length > 0)
        .slice(-maxNonSystem)
        .map((m) => ({ role: m.role, content: m.content }));
    
      // Ensure conversation begins with a user turn (ChatML convention).
      while (nonSystem.length > 1 && nonSystem[0].role !== 'user') nonSystem.shift();
    
      const budgetForNonSystem = Math.max(200, maxChars - (systemPrompt ? systemPrompt.length + 1 : 0));
    
      function totalNonSystemChars() {
        let s = 0;
        for (const m of nonSystem) s += m.content.length;
        return s;
      }
    
      // Drop oldest turns (in user+assistant pairs when possible) until under budget.
      let guard = 0;
      while (nonSystem.length > 1 && totalNonSystemChars() > budgetForNonSystem && guard < 10000) {
        guard += 1;
        nonSystem.shift();
        while (nonSystem.length > 1 && nonSystem[0].role === 'assistant') nonSystem.shift();
      }
    
      // If the single remaining newest turn is still too large, truncate preserving head + tail.
      if (nonSystem.length >= 1 && totalNonSystemChars() > budgetForNonSystem) {
        const last = nonSystem[nonSystem.length - 1];
        if (budgetForNonSystem >= 64) {
          const keep = budgetForNonSystem - 6;
          const head = Math.floor(keep * 0.55);
          const tail = keep - head;
          last.content = last.content.slice(0, head) + '\n…\n' + last.content.slice(-tail);
        } else {
          last.content = last.content.slice(0, budgetForNonSystem);
        }
      }
    
      const out = [];
      if (systemPrompt && maxChars >= systemPrompt.length + 1) {
        out.push({ role: 'system', content: systemPrompt });
      } else if (systemPrompt) {
        out.push({ role: 'system', content: systemPrompt.slice(0, maxChars) });
      }
      for (const m of nonSystem) out.push({ role: m.role, content: m.content });
      return out;
    }
    
    function normalizeLocalEndpoint(rawUrl) {
      const input = String(rawUrl || '').trim();
      if (!input) return { ok: false, error: 'empty', baseUrl: '', isLocalhost: false };
      const withProto = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(input) ? input : 'http://' + input;
      let u;
      try {
        u = new URL(withProto);
      } catch (_) {
        return { ok: false, error: 'invalid-url', baseUrl: '', isLocalhost: false };
      }
      if (u.protocol !== 'http:' && u.protocol !== 'https:') {
        return { ok: false, error: 'unsupported-protocol', baseUrl: '', isLocalhost: false };
      }
      if (u.username || u.password) {
        return { ok: false, error: 'embedded-credentials', baseUrl: '', isLocalhost: false };
      }
      let path = u.pathname.replace(/\/+$/, '');
      path = path.replace(/\/chat\/completions$/, '');
      if (!path) path = '/v1';
      const host = u.hostname.toLowerCase();
      const isLocalhost = host === '127.0.0.1' || host === 'localhost' || host === '[::1]' || host === '::1';
      return {
        ok: true,
        baseUrl: u.origin + path,
        isLocalhost,
        origin: u.origin,
        error: null
      };
    }
    
    /**
     * True when an error means the WebLLM engine's internal model/session is gone or unusable
     * even though a UI/adapter flag might still claim it is loaded.
     * Note: WebWorkerMLCEngine rejects RPC promises with `err.toString()` (a plain string),
     * e.g. "Error: Object has already been disposed" or "ModelNotLoadedError: ...".
     */
    function isEngineStaleError(err) {
      let s = '';
      let name = '';
      try { s = String((err && (err.message || err.stack)) || err || ''); } catch (_) { s = ''; }
      try { name = err && err.name ? String(err.name) : ''; } catch (_) { name = ''; }
      const text = s + ' ' + name;
      return /Object has already been disposed|already been disposed|ModelNotLoadedError|WorkerEngineModelNotLoadedError|not loaded before trying to complete|SpecifiedModelNotFoundError|Chunk generator in worker should be instantiated|UnknownMessageKindError|Uknown msg kind|Unknown msg kind|model not loaded|engine stream (?:timed out|stalled)|engine stopped responding|return from a unknown uuid/i.test(text);
    }
    
    function normalizeGenerationError(err, context = {}) {
      let msg = 'unknown';
      let shortMsg = 'unknown';
      let name = '';
      try { msg = String((err && (err.stack || err.message)) || err || 'unknown'); } catch (_) { msg = '[unprintable error]'; }
      try { shortMsg = String((err && err.message) || err || 'unknown'); } catch (_) { shortMsg = '[unprintable error]'; }
      try { name = err && err.name ? String(err.name) : ''; } catch (_) { name = ''; }
      if (shortMsg.length > 300) shortMsg = shortMsg.slice(0, 300) + '…';
      if (context && typeof context !== 'object') context = {};
    
      if (context.abortedByUser === true) {
        return { kind: 'abort', recoverable: false, aborted: true, messageZh: '已停止生成', messageEn: 'Generation stopped', detail: shortMsg };
      }
    
      if (/mapAsync|GPUBuffer|external Instance|Device is lost|device lost|GPUDevice|device_lost|out of memory|VK_ERROR_DEVICE_LOST|allocation failed|device is destroyed/i.test(msg)) {
        return {
          kind: 'gpu-lost',
          recoverable: true,
          aborted: false,
          messageZh: '显卡会话中断（可能是显存不足或驱动重置）。模型权重仍缓存在本机，点击「重新加载」无需重新下载即可恢复，或切换本地端点。',
          messageEn: 'GPU session interrupted (low VRAM or driver reset). Model weights remain cached locally — reload instantly without re-downloading, or switch to a local endpoint.',
          detail: shortMsg
        };
      }
    
      if (isEngineStaleError(err)) {
        return {
          kind: 'engine-stale',
          recoverable: true,
          aborted: false,
          messageZh: '模型会话已在后台被系统释放或显卡连接中断（当前显示未就绪）。模型权重仍缓存在本机，可自动重新加载并继续，无需重新下载。',
          messageEn: 'Model session was released in the background or the GPU link dropped (marked not ready). Weights remain cached locally — auto-reload resumes without re-downloading.',
          detail: shortMsg
        };
      }
    
      let httpStatus = 0;
      try {
        const rawSt = err && (typeof err.status === 'number' ? err.status : (typeof err.httpStatus === 'number' ? err.httpStatus : 0));
        if (rawSt) httpStatus = rawSt;
      } catch (_) { httpStatus = 0; }
      if (!httpStatus) {
        const mHttp = shortMsg.match(/\bhttp\s+(\d{3})\b/i);
        if (mHttp) httpStatus = Number(mHttp[1]);
      }
    
      if (httpStatus === 429 || (!httpStatus && /too many requests|rate.?limit/i.test(shortMsg))) {
        return {
          kind: 'rate-limit',
          recoverable: true,
          aborted: false,
          messageZh: '推理请求被限流（HTTP 429）：请求过于频繁或额度不足，请稍候几秒重试，或切换模型/推理方式。',
          messageEn: 'Inference rate limited (HTTP 429): too many requests or quota exhausted. Wait a moment and retry, or switch model/mode.',
          detail: shortMsg
        };
      }
    
      if (httpStatus === 401 || httpStatus === 403) {
        return {
          kind: 'auth-required',
          recoverable: true,
          aborted: false,
          messageZh: context.phase === 'loading'
            ? '模型下载被拒绝（HTTP ' + httpStatus + '）：模型可能需授权访问或当前镜像受限，可切换模型镜像源后重试。'
            : '本地端点拒绝访问（HTTP ' + httpStatus + '）：请检查服务的 API 鉴权与跨域（CORS）配置后重试。',
          messageEn: context.phase === 'loading'
            ? 'Model download rejected (HTTP ' + httpStatus + '). Switch the model mirror and retry.'
            : 'Local endpoint rejected the request (HTTP ' + httpStatus + '). Check server API auth and CORS settings.',
          detail: shortMsg
        };
      }
    
      if (httpStatus === 404) {
        return {
          kind: 'not-found',
          recoverable: true,
          aborted: false,
          messageZh: context.phase === 'loading'
            ? '未找到模型权重（HTTP 404）：当前镜像可能尚未收录该模型版本，可切换模型镜像源重试。'
            : '端点找不到指定模型（HTTP 404）：请确认本地已拉取该模型（如 ollama pull qwen3:0.6b）且模型名拼写正确。',
          messageEn: context.phase === 'loading'
            ? 'Model weights not found (HTTP 404) on this mirror. Switch the model mirror and retry.'
            : 'Model not found on the endpoint (HTTP 404). Pull the model first (e.g. ollama pull qwen3:0.6b) or check its name.',
          detail: shortMsg
        };
      }
    
      if (httpStatus >= 500 && httpStatus < 600) {
        return {
          kind: 'server-error',
          recoverable: true,
          aborted: false,
          messageZh: '推理端点内部错误（HTTP ' + httpStatus + '）：本地引擎异常或显存不足，请查看端点日志、重启服务或稍候重试。',
          messageEn: 'Inference server error (HTTP ' + httpStatus + '): the backend engine crashed or ran out of memory. Check its logs and retry.',
          detail: shortMsg
        };
      }
    
      let errCode = '';
      try { errCode = String((err && err.code) || (err && err.cause && err.cause.code) || ''); } catch (_) { errCode = ''; }
      const netProbe = shortMsg + ' ' + errCode;
      if (/Failed to fetch|NetworkError|network error|network is unreachable|ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|fetch failed|Load failed|SocketError|Connection reset/i.test(netProbe) || (name === 'TypeError' && context.phase === 'chat' && /fetch|network|socket|connect/i.test(shortMsg))) {
        return {
          kind: 'network',
          recoverable: true,
          aborted: false,
          messageZh: context.phase === 'loading'
            ? '模型或运行库下载失败：网络中断或跨域受限。可切换模型权重源（魔搭 / hf-mirror 镜像 / HF 官方）或推理库源后重试。'
            : '无法连接本地推理端点：请确认 Ollamax / Ollama 已启动、端口正确且已允许跨域（CORS）访问。',
          messageEn: context.phase === 'loading'
            ? 'Model or runtime download failed (network or CORS). Switch weight source (ModelScope / hf-mirror / HF Official) or runtime source and retry.'
            : 'Cannot reach the local endpoint: make sure Ollamax / Ollama is running, the port is correct, and CORS is enabled.',
          detail: shortMsg
        };
      }
    
      if (name === 'AbortError' && context.phase === 'loading') {
        return {
          kind: 'load-failed',
          recoverable: true,
          aborted: false,
          messageZh: '模型加载超时或被中断，可重试加载（已下载分片会命中本地缓存）。',
          messageEn: 'Model load timed out or was interrupted. Retry — completed shards are cached locally.',
          detail: shortMsg
        };
      }
    
      return {
        kind: context.phase === 'loading' ? 'load-failed' : 'runtime-error',
        recoverable: true,
        aborted: false,
        messageZh: (context.phase === 'loading' ? '模型加载失败：' : '推理出错：') + shortMsg,
        messageEn: (context.phase === 'loading' ? 'Model load failed: ' : 'Inference error: ') + shortMsg,
        detail: msg.slice(0, 600)
      };
    }
    
    /**
     * Predict WebLLM KV-cache reuse for the upcoming chat request, mirroring WebLLM
     * `preparePrefillInput` + `compareConversationObject` semantics (v0.2.89):
     *  - reuse is disabled when previous finish_reason is 'abort' or 'length'
     *  - system message must be unchanged
     *  - `oldConv.messages` must equal `newConv.messages` (input minus last user message)
     * prevConv: null | { modelKey, systemPrompt, nonSystem: [{role, content}], finishReason, aborted }
     */
    function planWebLlmKvReuse(prevConv, nextMessages, opts = {}) {
      const mk = (reuse, reason, zh, en, reusedChars, reusedCount) => ({
        reuse: !!reuse, reason, labelZh: zh, labelEn: en,
        reusedChars: reusedChars || 0, reusedCount: reusedCount || 0
      });
      if (!opts || opts.enabled !== true) {
        return mk(false, 'not-webllm', '非显卡引擎', 'Non-WebLLM engine');
      }
      const list = Array.isArray(nextMessages) ? nextMessages : [];
      let nextSys = '';
      const nextNonSys = [];
      for (let i = 0; i < list.length; i++) {
        const m = list[i] || {};
        if (m.role === 'system') nextSys = String(m.content || '');
        else nextNonSys.push({ role: String(m.role || ''), content: String(m.content || '') });
      }
      // WebLLM `getConversationFromChatCompletionRequest` excludes input[last] as the new prompt
      const historical = nextNonSys.length > 0 ? nextNonSys.slice(0, nextNonSys.length - 1) : [];
    
      if (!prevConv || prevConv.modelKey !== opts.modelKey) {
        return mk(false, 'cold', '全量预填上下文', 'Full context prefill');
      }
      if (prevConv.aborted === true || prevConv.finishReason === 'abort') {
        return mk(false, 'prev-abort', '上轮已停止 · 重建 KV', 'Prev. turn stopped · KV rebuild');
      }
      if (prevConv.finishReason === 'length') {
        return mk(false, 'prev-length', '上轮达长度上限 · 重建 KV', 'Prev. hit max_tokens · KV rebuild');
      }
      if ((prevConv.systemPrompt || '') !== nextSys) {
        return mk(false, 'system-changed', '系统提示词变更 · 重建 KV', 'System prompt changed · KV rebuild');
      }
      const prevNonSys = Array.isArray(prevConv.nonSystem) ? prevConv.nonSystem : [];
      if (historical.length !== prevNonSys.length) {
        return mk(false, 'history-trimmed', '上下文窗口裁剪 · 重建 KV', 'Context trimmed · KV rebuild');
      }
      let reusedChars = nextSys.length;
      for (let i = 0; i < prevNonSys.length; i++) {
        const a = prevNonSys[i] || {};
        const b = historical[i];
        if (String(a.role || '') !== b.role || String(a.content || '') !== b.content) {
          return mk(false, 'history-changed', '历史消息已编辑 · 重建 KV', 'History edited · KV rebuild');
        }
        reusedChars += b.content.length;
      }
      return mk(true, 'kv-reuse', 'KV 缓存复用 · 免重算', 'KV cache hit · no re-prefill', reusedChars, prevNonSys.length);
    }
    return { createSSEParser: createSSEParser, createThinkSplitter: createThinkSplitter, parseChatCompletionDelta: parseChatCompletionDelta, buildContextMessages: buildContextMessages, normalizeLocalEndpoint: normalizeLocalEndpoint, isEngineStaleError: isEngineStaleError, normalizeGenerationError: normalizeGenerationError, planWebLlmKvReuse: planWebLlmKvReuse };
  })();
  // ---- module: playground/metrics.mjs ----
  __nsReg["playground/metrics.mjs"] = (function () {
    /**
     * Ollamax Playground · Pure Metrics, VRAM Fit, Context Budget & Rate Meters
     * Zero DOM / storage / network side effects. Every estimator is explicitly labeled
     * and superseded by exact engine `usage` telemetry whenever available.
     */
    
    function clampNum(v, lo, hi, fallback) {
      const n = Number(v);
      if (!Number.isFinite(n)) return fallback;
      return Math.min(hi, Math.max(lo, n));
    }
    
    function round2(n) {
      return Math.round(n * 100) / 100;
    }
    
    /**
     * KV cache math (fp16, K and V each 2 bytes/element):
     * bytes_per_token = 2 (K,V) * layers * kvHeads * headDim * 2 (bytes/fp16)
     * Non-KV baseline = official WebLLM vram_required_MB - KV(base context_window_size).
     * Hence at the model's default context window, totalMiB equals official vram_required_MB exactly.
     */
    function estimateVramBreakdown(variant, family, contextWindow) {
      const v = variant || {};
      const f = family || {};
      const baseCtx = clampNum(v.contextWindow, 256, 65536, 4096);
      const ctx = clampNum(contextWindow, 256, 65536, baseCtx);
      const layers = clampNum(f.layers, 1, 200, 28);
      const kvHeads = clampNum(f.kvHeads, 1, 64, 8);
      const headDim = clampNum(f.headDim, 16, 512, 128);
      const kvBytesPerToken = 2 * layers * kvHeads * headDim * 2;
      const kvMiBAtCtx = (kvBytesPerToken * ctx) / 1048576;
      const kvMiBAtBase = (kvBytesPerToken * baseCtx) / 1048576;
      const baseVram = Number(v.vramMB) || 0;
      const nonKvBaseMiB = Math.max(0, baseVram - kvMiBAtBase);
      const totalMiB = round2(nonKvBaseMiB + kvMiBAtCtx);
      return {
        contextWindow: ctx,
        kvBytesPerToken,
        kvMiB: round2(kvMiBAtCtx),
        nonKvBaseMiB: round2(nonKvBaseMiB),
        weightsMiB: Number(v.weightsMiB) || 0,
        totalMiB,
        totalGB: round2(totalMiB / 1024)
      };
    }
    
    /**
     * Honest device-fit advisory (WebGPU deliberately hides exact VRAM, so we classify by
     * known model footprint + GPU limits + form factor, never fake a free-VRAM reading).
     */
    function evaluateModelFit(variant, family, opts = {}) {
      const v = variant || {};
      const supported = opts.supported !== false;
      const isMobile = !!opts.isMobile;
      const br = estimateVramBreakdown(v, family, opts.contextWindow || v.contextWindow || 4096);
      const easyCap = isMobile ? 2100 : 2300;
      const modCap = isMobile ? 2700 : 3300;
      let level = br.totalMiB <= easyCap ? 'easy' : (br.totalMiB <= modCap ? 'moderate' : 'demanding');
      let labelZh = '';
      let labelEn = '';
      let adviceZh = '';
      let adviceEn = '';
    
      if (!supported) {
        level = 'unsupported';
        labelZh = '无 WebGPU';
        labelEn = 'No WebGPU';
        adviceZh = '当前环境无法使用显卡推理，可改用「本地端点直连」（Ollama / llama.cpp 等，无需 WebGPU）。';
        adviceEn = 'WebGPU unavailable here. Use Local Endpoint mode (Ollama / llama.cpp — no WebGPU required).';
      } else if (v.requiresShaderF16 && opts.hasShaderF16 === false) {
        level = 'fallback';
        labelZh = '自动切 q4f32';
        labelEn = 'Auto q4f32';
        adviceZh = '此显卡不支持 shader-f16 扩展，加载时将自动采用兼容精度 q4f32。';
        adviceEn = 'GPU lacks shader-f16; q4f32 compatibility precision will be used automatically.';
      } else if (level === 'easy') {
        labelZh = isMobile ? '手机友好' : '轻松驾驭';
        labelEn = isMobile ? 'Mobile friendly' : 'Comfortable';
        adviceZh = '预估显存占用 ' + br.totalMiB + ' MB（其中 KV 缓存 ' + br.kvMiB + ' MB），适合本机直接体验。';
        adviceEn = 'Estimated VRAM ~' + br.totalMiB + ' MB (KV cache ' + br.kvMiB + ' MB). Well suited for this device.';
      } else if (level === 'moderate') {
        labelZh = '均衡可跑';
        labelEn = 'Balanced fit';
        adviceZh = '预估显存约 ' + br.totalMiB + ' MB，建议独立显卡或 ≥16GB 统一内存设备运行；若卡顿可降上下文或切 q4f16。';
        adviceEn = 'Estimated VRAM ~' + br.totalMiB + ' MB. Recommended on discrete GPUs or ≥16GB unified memory.';
      } else {
        labelZh = '高显存需求';
        labelEn = 'High VRAM';
        adviceZh = '预估显存约 ' + (br.totalMiB / 1024).toFixed(2) + ' GB，建议 ≥6GB 独显；显存不足可切 1K/2K 上下文或本地端点运行。';
        adviceEn = 'Estimated VRAM ~' + (br.totalMiB / 1024).toFixed(2) + ' GB (recommend ≥6GB VRAM). Reduce context to 1K/2K or use a local endpoint.';
      }
      return {
        level,
        totalMiB: br.totalMiB,
        kvMiB: br.kvMiB,
        totalGB: br.totalGB,
        labelZh,
        labelEn,
        adviceZh,
        adviceEn
      };
    }
    
    /**
     * Fast heuristic token estimator (BPE approximation for Qwen-family tokenizers).
     * Explicitly an estimate until exact `usage.prompt_tokens` is returned by the engine.
     */
    function estimateTokens(text) {
      if (text === null || text === undefined) return 0;
      const str = String(text);
      if (!str || !str.trim()) return 0;
      const cap = Math.min(str.length, 32000);
      const sample = cap < str.length ? str.slice(0, cap) : str;
      const cjkMatches = sample.match(/[㐀-鿿豈-﫿＀-￯가-힯]/g);
      const cjkCount = cjkMatches ? cjkMatches.length : 0;
      const rest = sample.replace(/[㐀-鿿豈-﫿＀-￯가-힯]/g, ' ');
      const words = rest.match(/[A-Za-z0-9]+/g) || [];
      let latinTokens = 0;
      for (let i = 0; i < words.length; i++) latinTokens += Math.max(1, Math.ceil(words[i].length / 4));
      const punctMatches = rest.match(/[^\sA-Za-z0-9]/g);
      const punctTokens = (punctMatches ? punctMatches.length : 0) * 0.75;
      const est = cjkCount * 0.85 + latinTokens + punctTokens;
      const scaled = cap < str.length ? (est * str.length) / cap : est;
      return Math.max(1, Math.round(scaled));
    }
    
    function estimateMessagesTokens(messages) {
      if (!Array.isArray(messages)) return 0;
      let sum = 0;
      for (let i = 0; i < messages.length; i++) {
        const m = messages[i];
        if (!m || typeof m.content !== 'string') continue;
        // Historical assistant reasoning is stripped by Qwen3 chat template
        // (strip_reasoning_in_history: true), so do not count past reasoning in prompt budget.
        sum += estimateTokens(m.content) + (m.contextPrefix ? estimateTokens(m.contextPrefix) : 0) + 4;
      }
      return sum;
    }
    
    function computeContextBudget(opts = {}) {
      const contextWindow = clampNum(opts.contextWindow, 256, 65536, 4096);
      const maxTokens = clampNum(opts.maxTokens, 16, contextWindow, 256);
      const completionReserve = Math.min(maxTokens, Math.max(16, Math.floor(contextWindow * 0.5)));
      let promptTokens;
      let exact = false;
      if (Number.isFinite(opts.exactPromptTokens) && opts.exactPromptTokens > 0) {
        promptTokens = Math.round(opts.exactPromptTokens);
        exact = true;
      } else {
        promptTokens = estimateMessagesTokens(opts.history) + (opts.systemPrompt ? estimateTokens(opts.systemPrompt) + 4 : 0) + 2;
      }
      const usedWithReserve = promptTokens + completionReserve;
      const rawRatio = usedWithReserve / contextWindow;
      const ratio = Math.max(0, Math.min(1, rawRatio));
      const level = rawRatio >= 1 ? 'overflow' : (rawRatio >= 0.88 ? 'danger' : (rawRatio >= 0.7 ? 'warn' : 'ok'));
      return {
        promptTokens,
        completionReserve,
        contextWindow,
        totalUsed: usedWithReserve,
        ratio,
        promptRatio: Math.max(0, Math.min(1, promptTokens / contextWindow)),
        reserveRatio: Math.max(0, Math.min(1, completionReserve / contextWindow)),
        level,
        exact,
        fits: usedWithReserve <= contextWindow
      };
    }
    
    /**
     * Non-mutating turn-pair history planner for the NEXT request only.
     * Never drops messages from UI state; keeps whole user↔assistant pairs and preserves message refs.
     */
    function planHistoryTrim(opts = {}) {
      const contextWindow = clampNum(opts.contextWindow, 256, 65536, 4096);
      const maxTokens = clampNum(opts.maxTokens, 16, contextWindow, 256);
      const completionReserve = Math.min(maxTokens, Math.max(16, Math.floor(contextWindow * 0.5)));
      const sysTokens = opts.systemPrompt ? estimateTokens(opts.systemPrompt) + 6 : 0;
      const budgetTokens = Math.max(128, Math.floor(contextWindow * 0.92) - completionReserve - sysTokens);
    
      let work = (Array.isArray(opts.history) ? opts.history : []).filter(
        (m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim().length > 0
      );
      const originalLen = work.length;
      while (work.length > 1 && work[0].role !== 'user') work = work.slice(1);
    
      let guard = 0;
      while (work.length > 1 && estimateMessagesTokens(work) > budgetTokens && guard < 2000) {
        guard += 1;
        if (work[0] && work[0].role === 'user') {
          work = work.slice(1);
          if (work.length > 1 && work[0] && work[0].role === 'assistant') work = work.slice(1);
        } else {
          work = work.slice(1);
        }
        while (work.length > 1 && work[0].role !== 'user') work = work.slice(1);
      }
      const droppedMessages = Math.max(0, originalLen - work.length);
      return {
        kept: work,
        droppedMessages,
        droppedTurns: Math.ceil(droppedMessages / 2),
        keptTokens: estimateMessagesTokens(work) + sysTokens
      };
    }
    
    /**
     * Rolling-window download rate meter (bytes/sec), immune to out-of-order callback bursts.
     */
    function createRateMeter(windowMs = 2000) {
      const span = clampNum(windowMs, 200, 30000, 2000);
      let samples = [];
      let lastRate = 0;
      function sample(totalBytes, nowMs) {
        const b = Math.max(0, Number(totalBytes) || 0);
        const t = Number(nowMs) || 0;
        if (samples.length && t < samples[samples.length - 1].t) return { bytes: b, bytesPerSec: lastRate };
        samples.push({ t, b });
        while (samples.length > 2 && t - samples[0].t > span) samples.shift();
        const first = samples[0];
        const dt = t - first.t;
        if (dt >= 120) {
          const delta = Math.max(0, b - first.b);
          lastRate = (delta * 1000) / dt;
        }
        return { bytes: b, bytesPerSec: lastRate };
      }
      return {
        sample,
        reset() {
          samples = [];
          lastRate = 0;
        }
      };
    }
    
    /**
     * Token throughput meter (decode tok/s): sliding window + whole-decode average.
     */
    function createThroughputMeter(windowMs = 2000) {
      const span = clampNum(windowMs, 300, 20000, 2000);
      let events = [];
      let total = 0;
      let firstAt = null;
      let lastAt = 0;
      function add(count, nowMs) {
        const n = Math.max(0, Number(count) || 0);
        const t = Number(nowMs) || 0;
        if (n <= 0) return;
        if (firstAt === null) firstAt = t;
        lastAt = Math.max(lastAt, t);
        total += n;
        events.push({ t, n });
        while (events.length > 1 && t - events[1].t > span) events.shift();
      }
      function snapshot(nowMs) {
        const t = Number(nowMs) || lastAt || 0;
        const totalSpanMs = firstAt !== null ? Math.max(0, t - firstAt) : 0;
        const avgTps = totalSpanMs >= 80 ? (total * 1000) / totalSpanMs : 0;
        let windowTps = avgTps;
        if (events.length >= 2) {
          const spanActual = t - events[0].t;
          if (spanActual >= 250) windowTps = (events.reduce((acc, e) => acc + e.n, 0) * 1000) / spanActual;
        }
        return { windowTps, avgTps, totalTokens: total };
      }
      return {
        add,
        snapshot,
        reset() {
          events = [];
          total = 0;
          firstAt = null;
          lastAt = 0;
        }
      };
    }
    
    function medianOf(arr) {
      if (!arr.length) return null;
      const a = arr.slice().sort((x, y) => x - y);
      const mid = Math.floor(a.length / 2);
      return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
    }
    
    function summarizeBenchmark(runs) {
      const okRuns = (Array.isArray(runs) ? runs : []).filter((r) => r && r.ok !== false);
      const nums = (key) => okRuns.map((r) => Number(r[key])).filter((n) => Number.isFinite(n) && n >= 0);
      const decodes = nums('decodeTps');
      return {
        count: Array.isArray(runs) ? runs.length : 0,
        okCount: okRuns.length,
        medianTtftMs: medianOf(nums('ttftMs')),
        medianPrefillTps: medianOf(nums('prefillTps')),
        medianDecodeTps: medianOf(decodes),
        minDecodeTps: decodes.length ? Math.min(...decodes) : null,
        maxDecodeTps: decodes.length ? Math.max(...decodes) : null,
        medianCompletionTokens: medianOf(nums('completionTokens'))
      };
    }
    return { estimateVramBreakdown: estimateVramBreakdown, evaluateModelFit: evaluateModelFit, estimateTokens: estimateTokens, estimateMessagesTokens: estimateMessagesTokens, computeContextBudget: computeContextBudget, planHistoryTrim: planHistoryTrim, createRateMeter: createRateMeter, createThroughputMeter: createThroughputMeter, summarizeBenchmark: summarizeBenchmark };
  })();
  // ---- module: playground/sampling.mjs ----
  __nsReg["playground/sampling.mjs"] = (function () {
    /**
     * Ollamax Playground · Sampling presets, parameter validation, XGrammar JSON Schema builders
     * Verified against @mlc-ai/web-llm@0.2.89 source & Qwen3 official generation_config.
     * Pure module: no DOM, no storage, no network.
     */
    
    const QWEN_SAMPLING_PRESETS = Object.freeze([
      Object.freeze({
        key: 'qwen3-think',
        labelZh: '官方思考推荐',
        labelEn: 'Official Thinking',
        descZh: 'Qwen3 官方思考推荐：T=0.6, TopP=0.95',
        descEn: 'Qwen3 recommended thinking: T=0.6, TopP=0.95',
        enableThinking: true,
        temperature: 0.6,
        topP: 0.95,
        repetitionPenalty: 1.0,
        presencePenalty: 0
      }),
      Object.freeze({
        key: 'qwen3-nonthink',
        labelZh: '官方非思考极速',
        labelEn: 'Fast Non-Thinking',
        descZh: 'Qwen3 官方非思考推荐：T=0.7, TopP=0.8，直答更快',
        descEn: 'Qwen3 non-thinking: T=0.7, TopP=0.8 for direct answers',
        enableThinking: false,
        temperature: 0.7,
        topP: 0.8,
        repetitionPenalty: 1.0,
        presencePenalty: 0
      }),
      Object.freeze({
        key: 'precise',
        labelZh: '严谨代码',
        labelEn: 'Precise Code',
        descZh: '低随机性适合代码与逻辑推导',
        descEn: 'Low randomness for code & logic',
        enableThinking: true,
        temperature: 0.3,
        topP: 0.9,
        repetitionPenalty: 1.05,
        presencePenalty: 0
      }),
      Object.freeze({
        key: 'creative',
        labelZh: '创意写作',
        labelEn: 'Creative',
        descZh: '更高多样性与表达张力',
        descEn: 'Higher diversity & expressive range',
        enableThinking: false,
        temperature: 1.0,
        topP: 0.95,
        repetitionPenalty: 1.1,
        presencePenalty: 0.3
      }),
      Object.freeze({
        key: 'balanced',
        labelZh: '均衡通用',
        labelEn: 'Balanced',
        descZh: '日常问答通用折中',
        descEn: 'Everyday general-purpose balance',
        enableThinking: true,
        temperature: 0.7,
        topP: 0.95,
        repetitionPenalty: 1.0,
        presencePenalty: 0
      })
    ]);
    
    const DEFAULT_SAMPLING = Object.freeze({
      presetKey: 'qwen3-think',
      enableThinking: true,
      temperature: 0.6,
      topP: 0.95,
      repetitionPenalty: 1.0,
      presencePenalty: 0,
      seed: null
    });
    
    function getSamplingPreset(key) {
      return QWEN_SAMPLING_PRESETS.find((p) => p.key === key) || null;
    }
    
    function applySamplingPreset(key, current) {
      const p = getSamplingPreset(key);
      const cur = current || DEFAULT_SAMPLING;
      if (!p) return Object.assign({}, cur, { presetKey: key === 'custom' ? 'custom' : (cur.presetKey || 'custom') });
      return {
        presetKey: p.key,
        enableThinking: typeof p.enableThinking === 'boolean' ? p.enableThinking : cur.enableThinking !== false,
        temperature: p.temperature,
        topP: p.topP,
        repetitionPenalty: p.repetitionPenalty,
        presencePenalty: p.presencePenalty,
        seed: cur.seed !== undefined ? cur.seed : null
      };
    }
    
    function applySamplingField(field, rawValue, current) {
      const cur = current || DEFAULT_SAMPLING;
      const next = {
        presetKey: 'custom',
        enableThinking: cur.enableThinking !== false,
        temperature: cur.temperature,
        topP: cur.topP,
        repetitionPenalty: cur.repetitionPenalty,
        presencePenalty: cur.presencePenalty,
        seed: cur.seed !== undefined ? cur.seed : null
      };
      if (field === 'enableThinking') {
        next.enableThinking = !!rawValue;
        // Apply Qwen official pair for chosen mode so thinking never lands on greedy repetition traps.
        next.temperature = next.enableThinking ? 0.6 : 0.7;
        next.topP = next.enableThinking ? 0.95 : 0.8;
        next.presetKey = next.enableThinking ? 'qwen3-think' : 'qwen3-nonthink';
        return next;
      }
      if (field === 'seed') {
        if (rawValue === '' || rawValue === null || rawValue === undefined) next.seed = null;
        else {
          const s = Math.floor(Number(rawValue));
          next.seed = Number.isFinite(s) && s >= 0 ? Math.min(2147483647, s) : null;
        }
        return next;
      }
      const map = { temperature: [0, 2], topP: [0.01, 1], repetitionPenalty: [0.5, 2], presencePenalty: [-2, 2] };
      const r = map[field];
      if (!r) return next;
      if (rawValue === '' || rawValue === null || rawValue === undefined) return next;
      const n = Number(rawValue);
      next[field] = Number.isFinite(n) ? Math.round(Math.min(r[1], Math.max(r[0], n)) * 100) / 100 : cur[field];
      return next;
    }
    
    function sanitizeSampling(input = {}, enableThinking) {
      const warnings = [];
      const tempRaw = Number(input.temperature);
      const topRaw = Number(input.topP);
      const repRaw = Number(input.repetitionPenalty);
      const presRaw = Number(input.presencePenalty);
      const temperature = Number.isFinite(tempRaw) ? Math.min(2, Math.max(0, tempRaw)) : 0.6;
      const topP = Number.isFinite(topRaw) ? Math.min(1, Math.max(0.01, topRaw)) : 0.95;
      const repetitionPenalty = Number.isFinite(repRaw) ? Math.min(2, Math.max(0.5, repRaw)) : 1.0;
      const presencePenalty = Number.isFinite(presRaw) ? Math.min(2, Math.max(-2, presRaw)) : 0;
      if (Number.isFinite(tempRaw) && tempRaw !== temperature) warnings.push('temp-clamped');
      if (Number.isFinite(topRaw) && topRaw !== topP) warnings.push('topp-clamped');
      if (enableThinking !== false && temperature < 0.05) warnings.push('greedy-thinking');
      let seed = null;
      if (input.seed !== null && input.seed !== undefined && input.seed !== '') {
        const s = Math.floor(Number(input.seed));
        if (Number.isFinite(s) && s >= 0) seed = Math.min(2147483647, s);
      }
      return {
        values: {
          temperature: Math.round(temperature * 100) / 100,
          topP: Math.round(topP * 100) / 100,
          repetitionPenalty: Math.round(repetitionPenalty * 100) / 100,
          presencePenalty: Math.round(presencePenalty * 100) / 100,
          seed
        },
        warnings
      };
    }
    
    /**
     * Build OpenAI-compatible extra request params for WebLLM 0.2.89 (and adapters that forward them).
     * Verified facts from lib/index.js:
     * - enable_thinking is read from `request.extra_body?.enable_thinking` (NOT top-level).
     * - repetition_penalty, presence_penalty, seed are native request fields.
     * - top_k and min_p are NOT supported in WebLLM 0.2.89 — intentionally omitted.
     */
    function buildSamplingRequestExtras(opts = {}) {
      const clean = sanitizeSampling(opts, opts.enableThinking).values;
      const ctx = Number.isFinite(Number(opts.contextWindow)) ? Number(opts.contextWindow) : 4096;
      const maxTokens = Math.min(8192, Math.max(16, Math.floor(Number(opts.maxTokens) || 256)));
      const out = {
        temperature: clean.temperature,
        top_p: clean.topP,
        repetition_penalty: clean.repetitionPenalty,
        presence_penalty: clean.presencePenalty,
        max_tokens: Math.min(maxTokens, Math.max(16, ctx))
      };
      if (clean.seed !== null) out.seed = clean.seed;
      const extraBody = {};
      if (opts.enableThinking === false) extraBody.enable_thinking = false;
      if (opts.latencyBreakdown) extraBody.enable_latency_breakdown = true;
      if (Object.keys(extraBody).length) out.extra_body = extraBody;
      if (opts.responseFormat && typeof opts.responseFormat === 'object') {
        out.response_format = opts.responseFormat;
      }
      return out;
    }
    
    const JSON_OUTPUT_PRESETS = Object.freeze({
      off: Object.freeze({
        key: 'off',
        labelZh: '纯文本对话（默认）',
        labelEn: 'Plain text (default)',
        schema: null,
        promptHintZh: '',
        promptHintEn: ''
      }),
      json_object: Object.freeze({
        key: 'json_object',
        labelZh: 'JSON 模式（保证合法 JSON）',
        labelEn: 'JSON mode (valid JSON)',
        schema: null,
        promptHintZh: '请只输出一个合法的 JSON 对象，不要包含任何解释性文字或 Markdown 代码块标记。',
        promptHintEn: 'Return only a single valid JSON object with no prose or Markdown fences.'
      }),
      contact: Object.freeze({
        key: 'contact',
        labelZh: 'Schema 预设 · 名片信息提取',
        labelEn: 'Schema preset · Contact',
        schema: Object.freeze({
          type: 'object',
          properties: Object.freeze({
            name: Object.freeze({ type: 'string' }),
            role: Object.freeze({ type: 'string' }),
            skills: Object.freeze({ type: 'array', items: Object.freeze({ type: 'string' }) }),
            summary: Object.freeze({ type: 'string' })
          }),
          required: Object.freeze(['name', 'role', 'skills'])
        }),
        promptHintZh: '请从下面内容提取人物信息并按 Schema 输出 JSON：',
        promptHintEn: 'Extract person details from the text below as JSON matching the schema:'
      }),
      sentiment: Object.freeze({
        key: 'sentiment',
        labelZh: 'Schema 预设 · 情感分类',
        labelEn: 'Schema preset · Sentiment',
        schema: Object.freeze({
          type: 'object',
          properties: Object.freeze({
            sentiment: Object.freeze({ type: 'string', enum: Object.freeze(['positive', 'neutral', 'negative']) }),
            confidence: Object.freeze({ type: 'number', minimum: 0, maximum: 1 }),
            reason: Object.freeze({ type: 'string' })
          }),
          required: Object.freeze(['sentiment', 'confidence'])
        }),
        promptHintZh: '请判断下面文本的情感倾向并按 Schema 输出 JSON：',
        promptHintEn: 'Classify the sentiment of the text below as JSON matching the schema:'
      }),
      custom: Object.freeze({
        key: 'custom',
        labelZh: '自定义 JSON Schema',
        labelEn: 'Custom JSON Schema',
        schema: undefined,
        promptHintZh: '',
        promptHintEn: ''
      })
    });
    
    const DEFAULT_JSON_SCHEMA_TEXT = JSON.stringify(JSON_OUTPUT_PRESETS.contact.schema, null, 2);
    
    function listJsonPresetKeys() {
      return ['off', 'json_object', 'contact', 'sentiment', 'custom'];
    }
    
    function getJsonPreset(key) {
      return Object.prototype.hasOwnProperty.call(JSON_OUTPUT_PRESETS, key) ? JSON_OUTPUT_PRESETS[key] : JSON_OUTPUT_PRESETS.off;
    }
    
    /**
     * Verified WebLLM 0.2.89 contract:
     * - type 'json_object' WITHOUT schema -> built-in JSON grammar
     * - type 'json_object' WITH schema (JSON-stringified string!) -> XGrammar compileJSONSchema
     * - OpenAI's `type: 'json_schema'` is rejected by WebLLM, so we never emit it.
     */
    function buildJsonResponseFormat(presetKey, customSchemaText) {
      const key = listJsonPresetKeys().includes(presetKey) ? presetKey : 'off';
      if (key === 'off') return { ok: true, responseFormat: null, errorZh: '', errorEn: '' };
      if (key === 'json_object') return { ok: true, responseFormat: { type: 'json_object' }, errorZh: '', errorEn: '' };
      const preset = JSON_OUTPUT_PRESETS[key];
      if (preset && preset.schema) {
        return { ok: true, responseFormat: { type: 'json_object', schema: JSON.stringify(preset.schema) }, errorZh: '', errorEn: '' };
      }
      const raw = String(customSchemaText || '').trim();
      if (!raw || raw.length > 16000) {
        return { ok: false, responseFormat: null, errorZh: '自定义 Schema 为空或超过 16KB 上限。', errorEn: 'Custom JSON Schema is empty or exceeds the 16KB limit.' };
      }
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch (err) {
        return { ok: false, responseFormat: null, errorZh: 'Schema JSON 解析失败：' + String((err && err.message) || err).slice(0, 120), errorEn: 'Schema JSON parse error: ' + String((err && err.message) || err).slice(0, 120) };
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { ok: false, responseFormat: null, errorZh: 'Schema 根节点必须是 JSON 对象（不能是数组或标量）。', errorEn: 'Schema root must be a JSON object (not an array or scalar).' };
      }
      if (!parsed.type && !parsed.enum && !parsed.anyOf && !parsed.oneOf && !parsed.allOf && !parsed.$ref) {
        return { ok: false, responseFormat: null, errorZh: 'Schema 需包含 type（如 "object"）、enum 或组合类型字段，XGrammar 才能编译。', errorEn: 'Schema needs type (e.g. "object"), enum, or a composition keyword for XGrammar to compile.' };
      }
      return { ok: true, responseFormat: { type: 'json_object', schema: JSON.stringify(parsed) }, errorZh: '', errorEn: '' };
    }
    
    /**
     * Chrome built-in Prompt API has yielded cumulative strings in some versions and deltas in others.
     * This normalizer handles both without duplicating or dropping characters.
     */
    /**
     * Stateful streaming normalizer for Chrome Prompt API (handles BOTH cumulative & delta specs).
     * Naive per-chunk prefix matching drops repeated tokens (e.g. delta '哈哈' after '哈哈').
     * This state machine buffers at most 4 non-empty pieces while uncommitted:
     * - Cumulative candidate stays viable ONLY while every new piece strictly extends the previous piece as a prefix.
     * - Same-length or non-prefix arrival immediately locks DELTA and flushes buffered pieces losslessly.
     * - Once lookahead (4) or end() confirms strict prefix growth (>=2 pieces), locks CUMULATIVE.
     * - Once locked, mode never flips mid-stream; subsequent chunks emit O(delta) slices.
     */
    function createPromptStreamNormalizer() {
      let mode = null; // null -> 'delta' | 'cumulative'
      let pieces = [];
      let prevPiece = '';
      let cumViable = true;
      let cumPrev = '';
      let acc = '';
    
      function emitDelta(d) {
        if (d) acc += d;
        return d || '';
      }
    
      function flushAsDelta() {
        const d = emitDelta(pieces.join(''));
        pieces = [];
        return d;
      }
    
      function flushAsCumulative() {
        let d = '';
        let prev = '';
        for (const p of pieces) {
          d += p.startsWith(prev) ? p.slice(prev.length) : p;
          prev = p;
        }
        pieces = [];
        cumPrev = prev;
        return emitDelta(d);
      }
    
      function push(chunk) {
        let piece = '';
        if (typeof chunk === 'string') piece = chunk;
        else if (chunk && typeof chunk.text === 'string') piece = chunk.text;
    
        if (mode === 'delta') {
          if (!piece) return { delta: '', next: acc, mode };
          return { delta: emitDelta(piece), next: acc, mode };
        }
        if (mode === 'cumulative') {
          if (!piece) return { delta: '', next: acc, mode };
          const d = piece.startsWith(cumPrev) ? piece.slice(cumPrev.length) : piece;
          cumPrev = piece;
          return { delta: emitDelta(d), next: acc, mode };
        }
    
        // Uncommitted buffering phase: ignore empty pieces (no info in either protocol).
        if (!piece) return { delta: '', next: acc, mode };
        if (pieces.length === 0) {
          pieces.push(piece);
          prevPiece = piece;
          return { delta: '', next: acc, mode };
        }
        cumViable = cumViable && piece.length > prevPiece.length && piece.startsWith(prevPiece);
        pieces.push(piece);
        prevPiece = piece;
        if (!cumViable) {
          mode = 'delta';
          return { delta: flushAsDelta(), next: acc, mode };
        }
        if (pieces.length >= 4) {
          mode = 'cumulative';
          return { delta: flushAsCumulative(), next: acc, mode };
        }
        return { delta: '', next: acc, mode };
      }
    
      function end() {
        if (mode === 'delta') return { delta: '', next: acc, mode };
        if (mode === 'cumulative') return { delta: '', next: acc, mode };
        if (!pieces.length) return { delta: '', next: acc, mode: 'delta' };
        if (cumViable && pieces.length >= 2) {
          mode = 'cumulative';
          return { delta: flushAsCumulative(), next: acc, mode };
        }
        mode = 'delta';
        return { delta: flushAsDelta(), next: acc, mode };
      }
    
      return { push, end, getMode: () => mode };
    }
    return { QWEN_SAMPLING_PRESETS: QWEN_SAMPLING_PRESETS, DEFAULT_SAMPLING: DEFAULT_SAMPLING, getSamplingPreset: getSamplingPreset, applySamplingPreset: applySamplingPreset, applySamplingField: applySamplingField, sanitizeSampling: sanitizeSampling, buildSamplingRequestExtras: buildSamplingRequestExtras, JSON_OUTPUT_PRESETS: JSON_OUTPUT_PRESETS, DEFAULT_JSON_SCHEMA_TEXT: DEFAULT_JSON_SCHEMA_TEXT, listJsonPresetKeys: listJsonPresetKeys, getJsonPreset: getJsonPreset, buildJsonResponseFormat: buildJsonResponseFormat, createPromptStreamNormalizer: createPromptStreamNormalizer };
  })();
  // ---- module: playground/rich-text.mjs ----
  __nsReg["playground/rich-text.mjs"] = (function () {
    /**
     * Ollamax Playground · Safe Rich-Text AST, Math AST & Code Tokenizers (pure ESM, DOM-free)
     * Produces plain data ASTs only — the controller renders them with createElement + textContent.
     * Zero HTML string injection surface; linear-time scanning with bounded inputs (no ReDoS).
     */
    
    const MAX_MD_CHARS = 80000;
    const MAX_INLINE_CHARS = 16000;
    const MAX_BLOCKS = 600;
    const MAX_MATH_LEN = 2400;
    const MAX_MATH_NODES = 2000;
    const MAX_HL_CHARS = 80000;
    
    function safeSlice(str, max) {
      return typeof str === 'string' ? str.slice(0, max) : '';
    }
    
    function countCh(s, ch) {
      let n = 0;
      for (let i = 0; i < s.length; i++) if (s[i] === ch) n++;
      return n;
    }
    
    function findBacktickClose(s, from, run) {
      let j = from;
      while (j < s.length) {
        if (s[j] === '`') {
          let r = 1;
          while (j + r < s.length && s[j + r] === '`') r++;
          if (r === run) return j;
          j += r;
        } else {
          j++;
        }
      }
      return -1;
    }
    
    function isCurrencyDollar(s, i) {
      // "$5 ", "$10.50," at price positions must never open inline math (LLMs mix prices and formulas constantly).
      return /^\$\d+(?:[.,]\d+)?(?=\s|$|[,.!?;:，。！？、；：)\]）】」》])/.test(s.slice(i, i + 20));
    }
    
    function findInlineMathClose(s, from) {
      const lim = Math.min(s.length, from + 900);
      for (let j = from; j < lim; j++) {
        if (s[j] === '\\') {
          j += 1;
          continue;
        }
        if (s[j] === '$') {
          const before = s[j - 1];
          const after = j + 1 < s.length ? s[j + 1] : '';
          const afterIsDigit = after >= '0' && after <= '9';
          // Currency safety: never jump over an inner unescaped '$' to pair distant prices/formulas
          return (before && !/\s/.test(before) && !afterIsDigit) ? j : -1;
        }
      }
      return -1;
    }
    
    function parseInlineTokens(input, depth = 0) {
      const s = safeSlice(input, MAX_INLINE_CHARS);
      const out = [];
      let buf = '';
      let i = 0;
      const flushText = () => {
        if (buf) {
          out.push({ type: 'text', text: buf });
          buf = '';
        }
      };
      const isAlnum = (ch) => !!ch && /[A-Za-z0-9]/.test(ch);
    
      while (i < s.length) {
        const ch = s[i];
        if (ch === '\\' && i + 1 < s.length && /[\\`*_{}[\]()#+\-.!~>$|]/.test(s[i + 1])) {
          buf += s[i + 1];
          i += 2;
          continue;
        }
        if (ch === '`') {
          let run = 1;
          while (i + run < s.length && s[i + run] === '`') run++;
          const end = findBacktickClose(s, i + run, run);
          if (end > i + run) {
            let inner = s.slice(i + run, end).replace(/\s*\n\s*/g, ' ');
            if (inner.length >= 2 && inner[0] === ' ' && inner[inner.length - 1] === ' ' && inner.trim()) {
              inner = inner.slice(1, -1);
            }
            if (inner.length > 0) {
              flushText();
              out.push({ type: 'code', text: inner });
              i = end + run;
              continue;
            }
          }
          buf += '`'.repeat(run);
          i += run;
          continue;
        }
        if (depth < 4) {
          if ((ch === '*' || ch === '_') && s[i + 1] === ch) {
            const close = s.indexOf(ch + ch, i + 2);
            if (close > i + 2) {
              flushText();
              const inner = s.slice(i + 2, close);
              out.push({ type: 'strong', text: inner, children: parseInlineTokens(inner, depth + 1) });
              i = close + 2;
              continue;
            }
          }
          if (ch === '~' && s[i + 1] === '~') {
            const close = s.indexOf('~~', i + 2);
            if (close > i + 2) {
              flushText();
              const inner = s.slice(i + 2, close);
              out.push({ type: 'del', text: inner, children: parseInlineTokens(inner, depth + 1) });
              i = close + 2;
              continue;
            }
          }
          if (ch === '[') {
            const mid = s.indexOf('](', i + 1);
            if (mid > i + 1 && mid - i < 300) {
              const close = s.indexOf(')', mid + 2);
              if (close > mid + 2) {
                const label = s.slice(i + 1, mid);
                const url = s.slice(mid + 2, close).trim();
                if (/^https?:\/\/[^\s<>"'`]+$/i.test(url)) {
                  flushText();
                  out.push({ type: 'link', text: label, href: url });
                  i = close + 1;
                  continue;
                }
              }
            }
          }
          if (ch === 'h' && (s.startsWith('https://', i) || s.startsWith('http://', i))) {
            const prevCh = i > 0 ? s[i - 1] : '';
            if (!prevCh || /[\s(（\[「>「'"]/.test(prevCh)) {
              const m = /^https?:\/\/[^\s<>"'`），。！？、；：（）「」【】《》‘’“”]+/.exec(s.slice(i, i + 600));
              if (m) {
                let url = m[0];
                while (url.length > 9 && /[.,;:!?，。！？、；：]$/.test(url)) url = url.slice(0, -1);
                while (url.endsWith(')') && countCh(url, ')') > countCh(url, '(')) url = url.slice(0, -1);
                flushText();
                out.push({ type: 'link', text: url, href: url });
                i += url.length;
                continue;
              }
            }
          }
          if (ch === '$' && s[i + 1] && s[i + 1] !== '$' && !/\s/.test(s[i + 1]) && !isCurrencyDollar(s, i)) {
            const mclose = findInlineMathClose(s, i + 2);
            if (mclose > i + 1) {
              flushText();
              out.push({ type: 'math', text: s.slice(i + 1, mclose), display: false });
              i = mclose + 1;
              continue;
            }
          }
          if ((ch === '*' || ch === '_') && s[i + 1] && s[i + 1] !== ch && !/\s/.test(s[i + 1])) {
            const prevCh = i > 0 ? s[i - 1] : '';
            if (!(ch === '_' && isAlnum(prevCh))) {
              const close = s.indexOf(ch, i + 1);
              if (close > i + 1 && !/\s/.test(s[close - 1])) {
                if (!(ch === '_' && isAlnum(s[close + 1]))) {
                  flushText();
                  const inner = s.slice(i + 1, close);
                  out.push({ type: 'em', text: inner, children: parseInlineTokens(inner, depth + 1) });
                  i = close + 1;
                  continue;
                }
              }
            }
          }
        }
        buf += ch;
        i += 1;
      }
      flushText();
      return out;
    }
    
    function parseTableSeparator(line) {
      if (!line || line.indexOf('|') < 0) return null;
      const t = line.trim().replace(/^\|/, '').replace(/\|$/, '');
      const cells = t.split('|');
      if (!cells.length || cells.length > 32) return null;
      const align = [];
      for (const c of cells) {
        const s = c.trim();
        if (!/^:?-{3,}:?$/.test(s)) return null;
        const l = s[0] === ':';
        const r = s[s.length - 1] === ':';
        align.push(l && r ? 'center' : r ? 'right' : l ? 'left' : null);
      }
      return align;
    }
    
    function isTableSeparator(line) {
      return !!parseTableSeparator(line);
    }
    
    function splitTableRow(line) {
      const raw = line.trim().replace(/^\|/, '').replace(/\|$/, '');
      const parts = [];
      let cur = '';
      let inCode = false;
      for (let i = 0; i < raw.length; i++) {
        const ch = raw[i];
        if (ch === '\\' && raw[i + 1] === '|') {
          cur += '|';
          i += 1;
          continue;
        }
        if (ch === '`') inCode = !inCode;
        if (ch === '|' && !inCode) {
          parts.push(cur.trim().slice(0, 400));
          cur = '';
        } else {
          cur += ch;
        }
      }
      parts.push(cur.trim().slice(0, 400));
      return parts.slice(0, 32);
    }
    
    function isFenceStart(line) {
      const m = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)?.*$/.exec(line);
      if (!m) return null;
      return { char: m[1][0], len: m[1].length, lang: (m[2] || '').toLowerCase().replace(/[^a-z0-9+#._-]/g, '').slice(0, 24) };
    }
    
    function isFenceClose(line, fence) {
      const re = new RegExp('^ {0,3}\\' + fence.char + '{' + fence.len + ',}\\s*$');
      return re.test(line);
    }
    
    function isHrLine(line) {
      return /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line);
    }
    
    function listLineMatch(line) {
      return /^(\s{0,12})(?:(\d{1,4})[.)]|([-*+]))\s+(.+)$/.exec(line);
    }
    
    function startsSpecialBlock(lines, idx) {
      const l = lines[idx];
      if (/^\s*$/.test(l)) return true;
      if (isFenceStart(l)) return true;
      if (/^ {0,3}#{1,6}\s+/.test(l)) return true;
      if (/^ {0,3}>\s?/.test(l)) return true;
      if (/^ {0,3}\$\$/.test(l)) return true;
      if (/^ {0,3}(?:[-*+]|\d{1,4}[.)])\s+/.test(l)) return true;
      if (l.indexOf('|') >= 0 && idx + 1 < lines.length && isTableSeparator(lines[idx + 1])) return true;
      if (isHrLine(l)) return true;
      return false;
    }
    
    function extractTaskPrefix(text) {
      const m = /^\[([ xX])\]\s+([\s\S]*)$/.exec(text);
      if (!m) return { checked: null, text };
      return { checked: m[1] === 'x' || m[1] === 'X', text: m[2] };
    }
    
    function parseListBlock(lines, startIdx, baseIndent, ordered, depth) {
      const items = [];
      const itemDetails = [];
      let i = startIdx;
      const itemRe = ordered ? /^(\s{0,12})\d{1,4}[.)]\s+(.+)$/ : /^(\s{0,12})[-*+]\s+(.+)$/;
    
      while (i < lines.length && items.length < 120) {
        const im = itemRe.exec(lines[i]);
        if (!im || im[1].length !== baseIndent) break;
        const tk = extractTaskPrefix(im[2]);
        let itemText = tk.text.trim().slice(0, 1000);
        const childLines = [];
        i += 1;
    
        while (i < lines.length) {
          const ln = lines[i];
          if (/^\s*$/.test(ln)) {
            let k = i + 1;
            while (k < lines.length && /^\s*$/.test(lines[k])) k++;
            const nextM = k < lines.length ? listLineMatch(lines[k]) : null;
            const nextIndent = nextM ? nextM[1].length : -1;
            if (nextM && nextIndent >= baseIndent) {
              i += 1;
              continue;
            }
            break;
          }
          const leadM = /^(\s*)/.exec(ln)[1].length;
          const nestedItemM = listLineMatch(ln);
          if (nestedItemM && nestedItemM[1].length > baseIndent) {
            childLines.push(ln);
            i += 1;
            continue;
          }
          if (leadM > baseIndent && childLines.length > 0) {
            childLines.push(ln);
            i += 1;
            continue;
          }
          const anyItem = listLineMatch(ln);
          if (anyItem) break; // sibling or different-type list handled by outer parser
          if (startsSpecialBlock(lines, i)) break;
          itemText = (itemText + ' ' + ln.trim()).slice(0, 1000);
          i += 1;
        }
    
        let children = [];
        if (childLines.length && depth < 3) {
          // Dedent child lines by minimum indentation of non-blank lines
          let minIndent = 999;
          for (const cl of childLines) {
            if (!/^\s*$/.test(cl)) minIndent = Math.min(minIndent, /^(\s*)/.exec(cl)[1].length);
          }
          const basePad = minIndent === 999 ? 2 : minIndent;
          const dedented = childLines.map((cl) => cl.slice(Math.min(basePad, /^(\s*)/.exec(cl)[1].length)));
          children = parseMarkdownBlocks(dedented.join('\n'), depth + 1).filter((b) => b.type === 'list');
        }
        items.push(itemText);
        itemDetails.push({ checked: tk.checked, children });
      }
      return { list: { type: 'list', ordered, items, start: ordered ? startNum(lines[startIdx]) : 1, itemDetails }, nextIndex: i };
    }
    
    function startNum(line) {
      const m = /^\s*(\d{1,4})[.)]\s+/.exec(line || '');
      const n = m ? parseInt(m[1], 10) : 1;
      return Number.isFinite(n) && n >= 1 && n <= 999999 ? n : 1;
    }
    
    function parseMarkdownBlocks(input, depth = 0) {
      const text = safeSlice(input, MAX_MD_CHARS);
      const lines = text.split(/\r?\n/).slice(0, 2400);
      const blocks = [];
      let i = 0;
      while (i < lines.length && blocks.length < MAX_BLOCKS) {
        const line = lines[i];
        if (/^\s*$/.test(line)) {
          i += 1;
          continue;
        }
        const fence = isFenceStart(line);
        if (fence) {
          i += 1;
          const codeLines = [];
          let closed = false;
          while (i < lines.length && codeLines.length < 1200) {
            if (isFenceClose(lines[i], fence)) {
              closed = true;
              i += 1;
              break;
            }
            codeLines.push(lines[i]);
            i += 1;
          }
          blocks.push({ type: 'code', lang: fence.lang, code: codeLines.join('\n'), closed });
          continue;
        }
        if (/^ {0,3}\$\$/.test(line)) {
          const first = line.trim().slice(2);
          const parts = [];
          let mathClosed = false;
          if (first.endsWith('$$') && first.length >= 2) {
            parts.push(first.slice(0, -2));
            mathClosed = true;
            i += 1;
          } else {
            if (first) parts.push(first);
            i += 1;
            while (i < lines.length && parts.length < 200) {
              const endIdx = lines[i].indexOf('$$');
              if (endIdx >= 0) {
                parts.push(lines[i].slice(0, endIdx));
                mathClosed = true;
                i += 1;
                break;
              }
              parts.push(lines[i]);
              i += 1;
            }
          }
          blocks.push({ type: 'math', text: parts.join('\n').trim(), display: true, closed: mathClosed });
          continue;
        }
        const hm = /^ {0,3}(#{1,6})\s+(.+)$/.exec(line);
        if (hm) {
          const cleanText = hm[2].replace(/\s+#+\s*$/, '').trim();
          blocks.push({ type: 'heading', level: hm[1].length, text: cleanText.slice(0, 600) });
          i += 1;
          continue;
        }
        if (isHrLine(line)) {
          blocks.push({ type: 'hr' });
          i += 1;
          continue;
        }
        if (line.indexOf('|') >= 0 && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
          const headers = splitTableRow(line);
          const align = parseTableSeparator(lines[i + 1]) || [];
          i += 2;
          const rows = [];
          while (i < lines.length && lines[i].indexOf('|') >= 0 && !/^\s*$/.test(lines[i]) && rows.length < 80) {
            const row = splitTableRow(lines[i]);
            const norm = [];
            for (let c = 0; c < headers.length; c++) norm.push(c < row.length ? row[c] : '');
            rows.push(norm);
            i += 1;
          }
          blocks.push({ type: 'table', headers, rows, align });
          continue;
        }
        if (/^ {0,3}>\s?/.test(line)) {
          const ql = [];
          while (i < lines.length && /^ {0,3}>\s?/.test(lines[i]) && ql.length < 200) {
            ql.push(lines[i].replace(/^ {0,3}>\s?/, ''));
            i += 1;
          }
          const qText = ql.join('\n');
          const qb = { type: 'quote', text: qText };
          if (depth < 3 && ql.some((x) => /^\s*>/.test(x) || /^\s*$/.test(x))) {
            qb.children = parseMarkdownBlocks(qText, depth + 1);
          }
          blocks.push(qb);
          continue;
        }
        const lm = listLineMatch(line);
        if (lm && lm[1].length <= 3) {
          const ordered = lm[2] !== undefined;
          const r = parseListBlock(lines, i, lm[1].length, ordered, depth);
          blocks.push(r.list);
          i = r.nextIndex > i ? r.nextIndex : i + 1;
          continue;
        }
        const pl = [];
        while (i < lines.length && pl.length < 120) {
          if (pl.length > 0 && startsSpecialBlock(lines, i)) break;
          if (/^\s*$/.test(lines[i])) break;
          pl.push(lines[i].slice(0, 2000));
          i += 1;
        }
        if (pl.length) blocks.push({ type: 'para', lines: pl });
        else i += 1;
      }
      return blocks;
    }
    
    /**
     * Extract a JSON candidate string even when wrapped in ```json fences.
     */
    function extractJsonCandidate(text) {
      const s = String(text || '').trim();
      if (!s) return '';
      const fence = /^```(?:json|JSON)?\s*([\s\S]*?)\s*```$/.exec(s);
      return (fence ? fence[1] : s).trim();
    }
    
    function formatJsonSafe(text) {
      try {
        const parsed = JSON.parse(extractJsonCandidate(text));
        if (!parsed || typeof parsed !== 'object') return { ok: false, pretty: String(text || '') };
        return { ok: true, pretty: JSON.stringify(parsed, null, 2) };
      } catch (err) {
        return { ok: false, pretty: String(text || '') };
      }
    }
    
    function looksLikeJson(text) {
      const s = extractJsonCandidate(text);
      return (s.startsWith('{') && s.endsWith('}')) || (s.startsWith('[') && s.endsWith(']'));
    }
    
    /**
     * Pure tokenizer for pretty-printed JSON — returns typed slices for safe <span> coloring.
     */
    function tokenizeJsonHighlight(text) {
      const s = safeSlice(text, 120000);
      const out = [];
      let i = 0;
      let plain = '';
      const flushPlain = () => {
        if (plain) {
          out.push({ type: 'punct', text: plain });
          plain = '';
        }
      };
      while (i < s.length) {
        const ch = s[i];
        if (ch === '"') {
          flushPlain();
          let j = i + 1;
          while (j < s.length) {
            if (s[j] === '\\') j += 2;
            else if (s[j] === '"') {
              j += 1;
              break;
            } else j += 1;
          }
          const raw = s.slice(i, j);
          let k = j;
          while (k < s.length && s[k] === ' ') k += 1;
          out.push({ type: s[k] === ':' ? 'key' : 'string', text: raw });
          i = j;
          continue;
        }
        if ((ch >= '0' && ch <= '9') || (ch === '-' && i + 1 < s.length && s[i + 1] >= '0' && s[i + 1] <= '9')) {
          flushPlain();
          const m = /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(s.slice(i, i + 40));
          const num = m ? m[0] : ch;
          out.push({ type: 'number', text: num });
          i += num.length;
          continue;
        }
        if (s.startsWith('true', i) || s.startsWith('false', i) || s.startsWith('null', i)) {
          flushPlain();
          const lit = s.startsWith('false', i) ? 'false' : (s.startsWith('null', i) ? 'null' : 'true');
          out.push({ type: 'literal', text: lit });
          i += lit.length;
          continue;
        }
        plain += ch;
        i += 1;
      }
      flushPlain();
      return out;
    }
    
    /* ------------------------------------------------------------------------- *
     *  Code Syntax Highlighter (lossless token slices, linear state machine)
     * ------------------------------------------------------------------------- */
    
    function kwSet(words) {
      return new Set(words.split(/\s+/).filter(Boolean));
    }
    
    const KW = {
      python: kwSet('def return if elif else for while in not and or is None True False class import from as with try except finally raise yield lambda pass break continue async await global nonlocal assert match case del delattr isinstance hasattr getattr setattr super print len range self'),
      js: kwSet('const let var function return if else for while do switch case default break continue new delete typeof instanceof in of class extends super this null undefined true false import export from as async await try catch finally throw yield static get set interface type implements public private readonly protected abstract enum namespace declare void never unknown any string number boolean symbol bigint object satisfies keyof infer is asserts override module require NaN Infinity console window document Math JSON Promise Array Object String Number Boolean Set Map WeakMap Date RegExp Error'),
      c: kwSet('int char float double void long short unsigned signed struct union enum typedef static const volatile extern register inline auto if else for while do switch case default break continue return goto sizeof bool true false nullptr NULL class public private protected virtual override template typename namespace using include define nullptr_t new delete this operator friend constexpr noexcept mutable explicit final'),
      cpp: kwSet('int char float double void long short unsigned signed struct union enum typedef static const volatile extern register inline auto if else for while do switch case default break continue return goto sizeof bool true false nullptr NULL class public private protected virtual override template typename namespace using include define new delete this operator friend constexpr noexcept mutable explicit final cout cin std string vector map set unordered_map'),
      java: kwSet('int char float double void long short boolean byte var class interface extends implements public private protected static final abstract synchronized volatile transient native strictfp if else for while do switch case default break continue return new instanceof this super null true false import package try catch finally throw throws enum record sealed permits String System Override'),
      go: kwSet('package import func var const type struct interface map chan if else for range switch case default break continue return go defer select fallthrough goto iota nil true false string int int8 int16 int32 int64 uint uint8 uint16 uint32 uint64 float32 float64 bool byte rune error append make new len cap copy delete panic recover close'),
      rust: kwSet('fn let mut const static struct enum trait impl for in while loop match if else return break continue use pub mod crate self Self super where async await move ref Box Vec Option Some None Result Ok Err String str bool u8 u16 u32 u64 usize i8 i16 i32 i64 isize f32 f64 true false type unsafe extern dyn'),
      csharp: kwSet('using namespace class struct interface enum public private protected internal static readonly const virtual override abstract sealed partial async await void int string bool float double decimal var object new return if else for foreach in while do switch case default break continue true false null this base try catch finally throw throw nameof typeof get set init where Task List Dictionary Console'),
      sql: kwSet('select SELECT from FROM where WHERE group GROUP by BY order ORDER limit LIMIT offset OFFSET insert INSERT into INTO values VALUES update UPDATE set SET delete DELETE join JOIN left LEFT right RIGHT inner INNER outer OUTER full FULL cross CROSS on ON as AS and AND or OR not NOT null NULL is IS in IN like LIKE between BETWEEN exists EXISTS create CREATE table TABLE view VIEW index INDEX drop DROP alter ALTER primary PRIMARY key KEY foreign FOREIGN references REFERENCES distinct DISTINCT union UNION all ALL having HAVING count COUNT sum SUM avg AVG max MAX min MIN asc ASC desc DESC begin BEGIN commit COMMIT rollback ROLLBACK true TRUE false FALSE case CASE when WHEN then THEN end END'),
      bash: kwSet('if then fi else elif for in do done while until case esac function select time coproc return exit break continue echo printf read export local readonly declare unset shift eval exec source alias trap set cd pwd mkdir rm cp mv cat grep sed awk curl wget'),
      css: kwSet('important inherit initial unset revert auto none block inline flex grid absolute relative fixed sticky static hidden visible solid dotted dashed border box-shadow color background margin padding width height font-size font-weight display position transform transition'),
      yaml: kwSet('true false null yes no on off True False Null Yes No On Off')
    };
    
    function normalizeLangKey(lang) {
      const l = String(lang || '').toLowerCase().trim().replace(/^language-/, '').replace(/^\./, '');
      if (!l) return '';
      if (l === 'py' || l === 'python' || l === 'py3') return 'python';
      if (['js', 'javascript', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'typescript', 'node'].includes(l)) return 'js';
      if (l === 'cpp' || l === 'c++' || l === 'cc' || l === 'cxx' || l === 'hpp') return 'cpp';
      if (l === 'c' || l === 'h') return 'c';
      if (l === 'java') return 'java';
      if (l === 'cs' || l === 'c#' || l === 'csharp') return 'csharp';
      if (l === 'go' || l === 'golang') return 'go';
      if (l === 'rs' || l === 'rust') return 'rust';
      if (l === 'sql' || l === 'mysql' || l === 'postgresql') return 'sql';
      if (['sh', 'bash', 'shell', 'zsh', 'console', 'terminal'].includes(l)) return 'bash';
      if (l === 'json' || l === 'jsonc' || l === 'json5') return 'json';
      if (['html', 'xml', 'svg', 'vue', 'svelte', 'markup'].includes(l)) return 'html';
      if (l === 'css' || l === 'scss' || l === 'less') return 'css';
      if (l === 'yaml' || l === 'yml' || l === 'toml' || l === 'ini') return 'yaml';
      if (l === 'kotlin' || l === 'kt' || l === 'swift' || l === 'php') return 'java';
      return '';
    }
    
    function isIdentStart(ch) {
      return !!ch && /[A-Za-z_$ -￿]/.test(ch);
    }
    
    function isIdentChar(ch) {
      return !!ch && /[A-Za-z0-9_$ -￿]/.test(ch);
    }
    
    function scanQuotedString(s, start, quote) {
      let j = start + 1;
      while (j < s.length) {
        if (s[j] === '\\') {
          j += 2;
          continue;
        }
        if (s[j] === quote) return j + 1;
        j++;
      }
      return j;
    }
    
    function scanNumber(s, start) {
      const m = /^(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d+)?)/.exec(s.slice(start, start + 64));
      return m ? m[0].length : 1;
    }
    
    function tokenizeCStyle(s, profileKey) {
      const keywords = KW[profileKey];
      const caseInsensitive = profileKey === 'sql';
      const out = [];
      let i = 0;
      let plain = '';
      const flush = () => { if (plain) { out.push({ type: 'pl', text: plain }); plain = ''; } };
    
      while (i < s.length) {
        const ch = s[i];
        const ch2 = s[i + 1] || '';
        if (profileKey === 'bash' && ch === '$' && (isIdentStart(ch2) || ch2 === '{')) {
          flush();
          let j = i + 1;
          if (s[j] === '{') {
            while (j < s.length && s[j] !== '}') j++;
            j = Math.min(s.length, j + 1);
          } else {
            while (j < s.length && isIdentChar(s[j])) j++;
          }
          out.push({ type: 'var', text: s.slice(i, j) });
          i = j;
          continue;
        }
        if ((profileKey === 'bash' || profileKey === 'python') && ch === '#') {
          flush();
          let j = i;
          while (j < s.length && s[j] !== '\n') j++;
          out.push({ type: 'com', text: s.slice(i, j) });
          i = j;
          continue;
        }
        if (profileKey === 'sql' && ch === '-' && ch2 === '-') {
          flush();
          let j = i;
          while (j < s.length && s[j] !== '\n') j++;
          out.push({ type: 'com', text: s.slice(i, j) });
          i = j;
          continue;
        }
        if (profileKey === 'yaml' && ch === '#') {
          flush();
          let j = i;
          while (j < s.length && s[j] !== '\n') j++;
          out.push({ type: 'com', text: s.slice(i, j) });
          i = j;
          continue;
        }
        if (ch === '/' && ch2 === '/') {
          flush();
          let j = i + 2;
          while (j < s.length && s[j] !== '\n') j++;
          out.push({ type: 'com', text: s.slice(i, j) });
          i = j;
          continue;
        }
        if (ch === '/' && ch2 === '*') {
          flush();
          const end = s.indexOf('*/', i + 2);
          const j = end < 0 ? s.length : end + 2;
          out.push({ type: 'com', text: s.slice(i, j) });
          i = j;
          continue;
        }
        if (profileKey === 'python' && (s.startsWith('"""', i) || s.startsWith("'''", i))) {
          flush();
          const tri = s.slice(i, i + 3);
          const end = s.indexOf(tri, i + 3);
          const j = end < 0 ? s.length : end + 3;
          out.push({ type: 'str', text: s.slice(i, j) });
          i = j;
          continue;
        }
        if (ch === '"' || ch === "'" || (ch === '`' && (profileKey === 'js' || profileKey === 'bash' || profileKey === 'go'))) {
          flush();
          const j = scanQuotedString(s, i, ch);
          const raw = s.slice(i, j);
          let type = 'str';
          if (profileKey === 'json') type = raw.endsWith('"') && /^\s*:/.test(s.slice(j)) ? 'attr' : 'str';
          out.push({ type, text: raw });
          i = j;
          continue;
        }
        if ((ch >= '0' && ch <= '9') || (ch === '.' && s[i + 1] >= '0' && s[i + 1] <= '9')) {
          flush();
          const len = scanNumber(s, i);
          out.push({ type: 'num', text: s.slice(i, i + len) });
          i += len;
          continue;
        }
        if (isIdentStart(ch)) {
          let j = i + 1;
          while (j < s.length && isIdentChar(s[j])) j++;
          const word = s.slice(i, j);
          const lookup = caseInsensitive ? word.toLowerCase() : word;
          let afterIdx = j;
          while (afterIdx < s.length && s[afterIdx] === ' ') afterIdx++;
          i = j;
          if (keywords && keywords.has(lookup)) {
            flush();
            out.push({ type: 'kw', text: word });
          } else if (profileKey === 'yaml' && s[afterIdx] === ':') {
            flush();
            out.push({ type: 'attr', text: word });
          } else if (s[afterIdx] === '(') {
            flush();
            out.push({ type: 'fn', text: word });
          } else {
            plain += word;
          }
          continue;
        }
        plain += ch;
        i++;
      }
      flush();
      return out;
    }
    
    function tokenizeCss(s) {
      const out = [];
      let i = 0;
      let plain = '';
      const flush = () => { if (plain) { out.push({ type: 'pl', text: plain }); plain = ''; } };
      while (i < s.length) {
        const ch = s[i];
        if (ch === '/' && s[i + 1] === '*') {
          flush();
          const end = s.indexOf('*/', i + 2);
          const j = end < 0 ? s.length : end + 2;
          out.push({ type: 'com', text: s.slice(i, j) });
          i = j;
          continue;
        }
        if (ch === '"' || ch === "'") {
          flush();
          const j = scanQuotedString(s, i, ch);
          out.push({ type: 'str', text: s.slice(i, j) });
          i = j;
          continue;
        }
        if (ch === '#') {
          const m = /^#[0-9a-fA-F]{3,8}\b/.exec(s.slice(i, i + 12));
          if (m) {
            flush();
            out.push({ type: 'num', text: m[0] });
            i += m[0].length;
            continue;
          }
        }
        if ((ch >= '0' && ch <= '9') || (ch === '.' && s[i + 1] >= '0' && s[i + 1] <= '9')) {
          flush();
          const m = /^(?:\d*\.?\d+)(?:px|rem|em|%|vh|vw|s|ms|deg|fr|ch)?/i.exec(s.slice(i, i + 24));
          const t = m ? m[0] : ch;
          out.push({ type: 'num', text: t });
          i += t.length;
          continue;
        }
        if (isIdentStart(ch) || ch === '-') {
          let j = i + 1;
          while (j < s.length && (isIdentChar(s[j]) || s[j] === '-')) j++;
          const word = s.slice(i, j);
          let k = j;
          while (k < s.length && s[k] === ' ') k++;
          if (s[k] === ':') {
            flush();
            out.push({ type: 'attr', text: word });
            i = j;
            continue;
          }
          if (KW.css.has(word.toLowerCase())) {
            flush();
            out.push({ type: 'kw', text: word });
            i = j;
            continue;
          }
          plain += word;
          i = j;
          continue;
        }
        plain += ch;
        i++;
      }
      flush();
      return out;
    }
    
    function tokenizeMarkup(s) {
      const out = [];
      let i = 0;
      let plain = '';
      const flush = () => { if (plain) { out.push({ type: 'pl', text: plain }); plain = ''; } };
      while (i < s.length) {
        if (s.startsWith('<!--', i)) {
          flush();
          const end = s.indexOf('-->', i + 4);
          const j = end < 0 ? s.length : end + 3;
          out.push({ type: 'com', text: s.slice(i, j) });
          i = j;
          continue;
        }
        if (s[i] === '<') {
          let j = i + 1;
          let quote = '';
          while (j < s.length) {
            const c = s[j];
            if (quote) {
              if (c === quote) quote = '';
            } else if (c === '"' || c === "'") {
              quote = c;
            } else if (c === '>') {
              j++;
              break;
            }
            j++;
          }
          flush();
          const tagText = s.slice(i, j);
          // Tokenize tag name + attributes inside tagText without HTML interpretation
          const m = /^(<\/?)([A-Za-z0-9:_-]+)?([\s\S]*?)(>?)$/.exec(tagText);
          if (m) {
            if (m[1]) out.push({ type: 'pl', text: m[1] });
            if (m[2]) out.push({ type: 'kw', text: m[2] });
            const attrs = m[3] || '';
            let k = 0;
            let p = '';
            const fp = () => { if (p) { out.push({ type: 'pl', text: p }); p = ''; } };
            while (k < attrs.length) {
              const ac = attrs[k];
              if (ac === '"' || ac === "'") {
                fp();
                const e = scanQuotedString(attrs, k, ac);
                out.push({ type: 'str', text: attrs.slice(k, e) });
                k = e;
                continue;
              }
              if (/[A-Za-z_]/.test(ac)) {
                let e = k + 1;
                while (e < attrs.length && /[A-Za-z0-9:_-]/.test(attrs[e])) e++;
                const w = attrs.slice(k, e);
                let q = e;
                while (q < attrs.length && attrs[q] === ' ') q++;
                if (attrs[q] === '=') {
                  fp();
                  out.push({ type: 'attr', text: w });
                } else {
                  p += w;
                }
                k = e;
                continue;
              }
              p += ac;
              k++;
            }
            fp();
            if (m[4]) out.push({ type: 'pl', text: m[4] });
          } else {
            out.push({ type: 'pl', text: tagText });
          }
          i = j;
          continue;
        }
        plain += s[i];
        i++;
      }
      flush();
      return out;
    }
    
    /**
     * Lossless tokenizer: concatenating all token `.text` values ALWAYS equals `String(code)`.
     */
    function tokenizeCodeHighlight(code, lang) {
      const s = String(code == null ? '' : code);
      const key = normalizeLangKey(lang);
      if (!s) return [];
      if (!key || s.length > MAX_HL_CHARS) return [{ type: 'pl', text: s }];
      if (key === 'json') {
        return tokenizeJsonHighlight(s).map((t) => ({
          type: t.type === 'string' ? 'str' : t.type === 'number' ? 'num' : t.type === 'literal' ? 'kw' : t.type === 'key' ? 'attr' : 'pl',
          text: t.text
        }));
      }
      if (key === 'css') return tokenizeCss(s);
      if (key === 'html') return tokenizeMarkup(s);
      return tokenizeCStyle(s, key);
    }
    
    /* ------------------------------------------------------------------------- *
     *  LaTeX -> MathML Core AST (pure data, no DOM, bounded, XSS-safe)
     * ------------------------------------------------------------------------- */
    
    function mnode(tag, text, children, attrs) {
      const n = { tag };
      if (text !== undefined && text !== '') n.text = String(text);
      if (attrs) n.attrs = attrs;
      if (children && children.length) n.children = children;
      return n;
    }
    
    function mrow(children) {
      if (!children || children.length === 0) return mnode('mrow', '', []);
      if (children.length === 1) return children[0];
      return mnode('mrow', undefined, children);
    }
    
    const TEX_GREEK_LOWER = {
      alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ϵ', varepsilon: 'ε',
      zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ', lambda: 'λ',
      mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', varpi: 'ϖ', rho: 'ρ', sigma: 'σ', tau: 'τ',
      upsilon: 'υ', phi: 'ϕ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω'
    };
    
    const TEX_GREEK_UPPER = {
      Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ',
      Upsilon: 'Υ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω'
    };
    
    const TEX_SYMBOLS_MO = {
      times: '×', cdot: '·', div: '÷', pm: '±', mp: '∓', le: '≤', leq: '≤', ge: '≥', geq: '≥',
      ne: '≠', neq: '≠', approx: '≈', equiv: '≡', sim: '∼', propto: '∝', simeq: '≃', cong: '≅',
      to: '→', rightarrow: '→', longrightarrow: '⟶', leftarrow: '←', gets: '←',
      Rightarrow: '⇒', Longrightarrow: '⟹', Leftarrow: '⇐', Leftrightarrow: '⇔', iff: '⇔',
      mapsto: '↦', infty: '∞', in: '∈', notin: '∉', subset: '⊂', subseteq: '⊆', supset: '⊃',
      supseteq: '⊇', cup: '∪', cap: '∩', setminus: '∖', emptyset: '∅', varnothing: '∅',
      forall: '∀', exists: '∃', land: '∧', wedge: '∧', lor: '∨', vee: '∨', neg: '¬',
      lnot: '¬', perp: '⊥', parallel: '∥', mid: '|', therefore: '∴', because: '∵',
      cdots: '⋯', ldots: '…', dots: '…', vdots: '⋮', ddots: '⋱',
      circ: '∘', star: '⋆', ast: '∗', bullet: '∙', oplus: '⊕', otimes: '⊗', odot: '⊙',
      angle: '∠', triangle: '△', square: '□'
    };
    
    const TEX_FUNC_MI = new Set([
      'sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan',
      'sinh', 'cosh', 'tanh', 'log', 'ln', 'lg', 'exp', 'max', 'min', 'arg',
      'det', 'deg', 'gcd', 'dim', 'ker', 'hom', 'mod'
    ]);
    
    const TEX_BIGOP = {
      sum: { sym: '∑', limits: 'underover' },
      prod: { sym: '∏', limits: 'underover' },
      bigcup: { sym: '⋃', limits: 'underover' },
      bigcap: { sym: '⋂', limits: 'underover' },
      lim: { sym: 'lim', limits: 'underover' },
      limsup: { sym: 'lim sup', limits: 'underover' },
      liminf: { sym: 'lim inf', limits: 'underover' },
      int: { sym: '∫', limits: 'subsup' },
      iint: { sym: '∬', limits: 'subsup' },
      iiint: { sym: '∭', limits: 'subsup' },
      oint: { sym: '∮', limits: 'subsup' }
    };
    
    function isMoChar(ch) {
      return /[+\-=<>*/,;:!|()[\]/]/.test(ch);
    }
    
    /**
     * Parse LaTeX subset into MathML Core AST.
     * Every text leaf goes through controller `textContent`, never HTML.
     */
    function parseMathToTree(input) {
      const s = safeSlice(input, MAX_MATH_LEN).replace(/\r?\n/g, ' ');
      let pos = 0;
      let nodes = 0;
      let aborted = false;
    
      const bump = () => {
        nodes += 1;
        if (nodes > MAX_MATH_NODES || pos > s.length + 8) aborted = true;
      };
    
      function skipSpaces() {
        while (pos < s.length && /\s/.test(s[pos])) pos++;
      }
    
      function readCommandName() {
        // s[pos] === '\\'
        pos += 1;
        if (pos >= s.length) return { name: '\\', raw: '\\' };
        if (!/[A-Za-z]/.test(s[pos])) {
          const ch = s[pos];
          pos += 1;
          return { name: ch, raw: '\\' + ch };
        }
        const start = pos;
        while (pos < s.length && /[A-Za-z]/.test(s[pos])) pos++;
        const name = s.slice(start, pos);
        return { name, raw: '\\' + name };
      }
    
      function parseGroupSeq(stopAtBrace, depth) {
        const out = [];
        while (pos < s.length && !aborted && depth < 16) {
          skipSpaces();
          if (pos >= s.length) break;
          const ch = s[pos];
          if (stopAtBrace && ch === '}') {
            pos += 1;
            break;
          }
          if (ch === '}') {
            // unmatched closing brace: emit literally, never break
            pos += 1;
            bump();
            out.push(mnode('mo', '}'));
            continue;
          }
          if (ch === '^' || ch === '_') {
            // orphan script without base: keep attached to an empty base atom
            const scripts = readScripts(depth + 1);
            if (scripts) {
              bump();
              out.push(mnode(scripts.tag, undefined, scripts.nodes));
            }
            continue;
          }
          out.push(parseSingleAtom(depth));
        }
        return out;
      }
    
      function readDelimToken() {
        skipSpaces();
        if (pos >= s.length) return '';
        if (s[pos] === '\\') {
          const name = readCommandName().name;
          const map = { langle: '⟨', rangle: '⟩', lbrace: '{', rbrace: '}', vert: '|', Vert: '‖', lceil: '⌈', rceil: '⌉', lfloor: '⌊', rfloor: '⌋', '.': '' };
          if (map[name] !== undefined) return map[name];
          return name.length === 1 ? name : '';
        }
        const ch = s[pos];
        pos += 1;
        return ch === '.' ? '' : ch;
      }
    
      function parseLeftInnerSeq(depth) {
        const out = [];
        while (pos < s.length && !aborted && depth < 16) {
          skipSpaces();
          if (pos >= s.length) break;
          if (s.startsWith('\\right', pos) && !/[A-Za-z]/.test(s[pos + 6] || '')) {
            pos += 6;
            return { nodes: out, closeDelim: readDelimToken() };
          }
          if (s[pos] === '}') {
            pos += 1;
            out.push(mnode('mo', '}'));
            continue;
          }
          if (s[pos] === '^' || s[pos] === '_') {
            const scripts = readScripts(depth + 1);
            if (scripts) {
              bump();
              out.push(mnode(scripts.sub && scripts.sup ? 'msubsup' : scripts.sub ? 'msub' : 'msup', undefined, scripts.sub && scripts.sup ? [mnode('mrow', ''), scripts.sub, scripts.sup] : [mnode('mrow', ''), scripts.sub || scripts.sup]));
            }
            continue;
          }
          out.push(parseSingleAtom(depth));
        }
        return { nodes: out, closeDelim: '' };
      }
    
      function readRequiredGroupNodes(depth) {
        skipSpaces();
        if (pos < s.length && s[pos] === '{') {
          pos += 1;
          return parseGroupSeq(true, depth + 1);
        }
        return [parseSingleAtom(depth + 1, false)];
      }
    
      function readScripts(depth) {
        let sub = null;
        let sup = null;
        for (let guard = 0; guard < 4; guard++) {
          skipSpaces();
          if (pos < s.length && s[pos] === '_') {
            pos += 1;
            if (sub === null) sub = mrow(readRequiredGroupNodes(depth + 1));
          } else if (pos < s.length && s[pos] === '^') {
            pos += 1;
            if (sup === null) sup = mrow(readRequiredGroupNodes(depth + 1));
          } else if (pos < s.length && s[pos] === "'") {
            pos += 1;
            const p = mnode('mo', '′');
            sup = sup ? mnode('mrow', undefined, [sup, p]) : p;
          } else {
            break;
          }
        }
        if (sub === null && sup === null) return null;
        return { sub, sup };
      }
    
      function attachScripts(base, depth) {
        const scripts = readScripts(depth);
        if (!scripts) return base;
        const isLimitsBase = base && base.attrs && base.attrs['data-limits'];
        const limitsMode = base && base.tag === 'mo' ? (isLimitsBase || 'underover') : 'subsup';
        if (limitsMode === 'underover') {
          if (scripts.sub && scripts.sup) {
            bump();
            return mnode('munderover', undefined, [stripLimitsAttr(base), scripts.sub, scripts.sup]);
          }
          if (scripts.sub) {
            bump();
            return mnode('munder', undefined, [stripLimitsAttr(base), scripts.sub]);
          }
          bump();
          return mnode('mover', undefined, [stripLimitsAttr(base), scripts.sup]);
        }
        if (scripts.sub && scripts.sup) {
          bump();
          return mnode('msubsup', undefined, [stripLimitsAttr(base), scripts.sub, scripts.sup]);
        }
        if (scripts.sub) {
          bump();
          return mnode('msub', undefined, [stripLimitsAttr(base), scripts.sub]);
        }
        bump();
        return mnode('msup', undefined, [stripLimitsAttr(base), scripts.sup]);
      }
    
      function stripLimitsAttr(n) {
        if (!n || !n.attrs) return n;
        const copy = { tag: n.tag };
        if (n.text !== undefined) copy.text = n.text;
        if (n.children) copy.children = n.children;
        const a = Object.assign({}, n.attrs);
        delete a['data-limits'];
        if (Object.keys(a).length) copy.attrs = a;
        return copy;
      }
    
      function parseCommandBase(depth) {
        const cmd = readCommandName();
        const name = cmd.name;
    
        if (name === 'frac' || name === 'dfrac' || name === 'tfrac' || name === 'binom') {
          const num = mrow(readRequiredGroupNodes(depth + 1));
          const den = mrow(readRequiredGroupNodes(depth + 1));
          bump();
          if (name === 'binom') {
            return mnode('mrow', undefined, [mnode('mo', '(', undefined, { stretchy: 'true' }), mnode('mfrac', undefined, [num, den], { linethickness: '0px' }), mnode('mo', ')', undefined, { stretchy: 'true' })]);
          }
          return mnode('mfrac', undefined, [num, den]);
        }
    
        if (name === 'sqrt') {
          skipSpaces();
          let index = null;
          if (pos < s.length && s[pos] === '[') {
            const close = s.indexOf(']', pos + 1);
            if (close > pos) {
              const subSrc = s.slice(pos + 1, close);
              pos = close + 1;
              index = mrow(parseMathSubString(subSrc));
            }
          }
          const body = mrow(readRequiredGroupNodes(depth + 1));
          bump();
          return index ? mnode('mroot', undefined, [body, index]) : mnode('msqrt', undefined, [body]);
        }
    
        if (name === 'text' || name === 'textrm' || name === 'mbox') {
          const children = readRawBraceText();
          bump();
          return mnode('mtext', children.join(''));
        }
    
        if (name === 'mathrm' || name === 'operatorname') {
          const children = readRawBraceText();
          bump();
          return mnode('mi', children.join(''), undefined, { mathvariant: 'normal' });
        }
    
        if (name === 'mathbf' || name === 'boldsymbol') {
          const children = readRawBraceText();
          bump();
          return mnode('mtext', children.join(''), undefined, { mathvariant: 'bold' });
        }
    
        if (name === 'hat' || name === 'bar' || name === 'vec' || name === 'tilde' || name === 'overline' || name === 'dot') {
          const body = mrow(readRequiredGroupNodes(depth + 1));
          const sym = name === 'hat' ? '^' : name === 'bar' || name === 'overline' ? '¯' : name === 'vec' ? '→' : name === 'tilde' ? '~' : '˙';
          bump();
          return mnode('mover', undefined, [body, mnode('mo', sym)], name === 'overline' ? undefined : undefined);
        }
    
        if (name === 'sum' || name === 'prod' || name === 'bigcup' || name === 'bigcap' || name === 'lim' || name === 'limsup' || name === 'liminf') {
          const info = TEX_BIGOP[name];
          bump();
          const attrs = { 'data-limits': 'underover' };
          if (name === 'lim' || name === 'limsup' || name === 'liminf') attrs.mathvariant = 'normal';
          return mnode('mo', info.sym, undefined, attrs);
        }
    
        if (name === 'int' || name === 'iint' || name === 'iiint' || name === 'oint') {
          bump();
          return mnode('mo', TEX_BIGOP[name].sym, undefined, { 'data-limits': 'subsup' });
        }
    
        if (TEX_FUNC_MI.has(name)) {
          bump();
          return mnode('mi', name, undefined, { mathvariant: 'normal' });
        }
    
        if (Object.prototype.hasOwnProperty.call(TEX_GREEK_LOWER, name)) {
          bump();
          return mnode('mi', TEX_GREEK_LOWER[name]);
        }
        if (Object.prototype.hasOwnProperty.call(TEX_GREEK_UPPER, name)) {
          bump();
          return mnode('mo', TEX_GREEK_UPPER[name]);
        }
        if (Object.prototype.hasOwnProperty.call(TEX_SYMBOLS_MO, name)) {
          bump();
          return mnode('mo', TEX_SYMBOLS_MO[name]);
        }
    
        // Escaped special char
        if (/^[{}%$&#_^|\\,;:!]$/.test(name)) {
          if (name === ',' || name === ';' || name === '!' || name === ':') {
            bump();
            return mnode('mspace', undefined, undefined, { width: '0.22em' });
          }
          bump();
          if ('{}|'.includes(name)) return mnode('mo', name === '|' ? '|' : name);
          return mnode('mtext', name);
        }
    
        // left / right handled by caller, here treat as transparent marker
        if (name === 'left' || name === 'right' || name === 'big' || name === 'Big' || name === 'bigg' || name === 'Bigg') {
          return mnode('mrow', '');
        }
        if (name === 'displaystyle' || name === 'textstyle') return mnode('mrow', '');
    
        bump();
        return mnode('mtext', cmd.raw);
      }
    
      function readRawBraceText() {
        skipSpaces();
        if (pos >= s.length || s[pos] !== '{') {
          if (pos < s.length) return [s[pos++]];
          return [''];
        }
        pos += 1;
        let depthB = 1;
        const start = pos;
        while (pos < s.length && depthB > 0) {
          if (s[pos] === '\\' && pos + 1 < s.length) {
            pos += 2;
            continue;
          }
          if (s[pos] === '{') depthB++;
          else if (s[pos] === '}') {
            depthB--;
            if (depthB === 0) break;
          }
          pos++;
        }
        const inner = s.slice(start, pos);
        if (pos < s.length && s[pos] === '}') pos++;
        return [inner.replace(/\\([{}%$&#_])/g, '$1')];
      }
    
      function parseSingleAtom(depth, allowScripts) {
        const fin = (n) => (allowScripts === false ? n : attachScripts(n, depth + 1));
        if (aborted || pos >= s.length) return mnode('mrow', '');
        const ch = s[pos];
    
        if (ch === '{') {
          pos += 1;
          const inner = parseGroupSeq(true, depth + 1);
          bump();
          return fin(mrow(inner), depth + 1);
        }
    
        if (ch === '\\') {
          if (s.startsWith('\\left', pos) && !/[A-Za-z]/.test(s[pos + 5] || '')) {
            pos += 5;
            const openDelim = readDelimToken();
            const inner = parseLeftInnerSeq(depth + 1);
            const parts = [];
            if (openDelim) parts.push(mnode('mo', openDelim, undefined, { stretchy: 'true' }));
            for (const n of inner.nodes) parts.push(n);
            if (inner.closeDelim) parts.push(mnode('mo', inner.closeDelim, undefined, { stretchy: 'true' }));
            bump();
            return fin(mrow(parts), depth + 1);
          }
          const base = parseCommandBase(depth + 1);
          return fin(base, depth + 1);
        }
    
        if (ch === '(' || ch === ')' || ch === '[' || ch === ']') {
          pos += 1;
          bump();
          return mnode('mo', ch, undefined, { stretchy: 'true' });
        }
    
        if (/[0-9]/.test(ch)) {
          const start = pos;
          while (pos < s.length && /[0-9]/.test(s[pos])) pos++;
          if (pos < s.length && s[pos] === '.' && pos + 1 < s.length && /[0-9]/.test(s[pos + 1])) {
            pos += 1;
            while (pos < s.length && /[0-9]/.test(s[pos])) pos++;
          }
          bump();
          const n = mnode('mn', s.slice(start, pos));
          return fin(n, depth + 1);
        }
    
        if (/[A-Za-z]/.test(ch)) {
          pos += 1;
          bump();
          return fin(mnode('mi', ch), depth + 1);
        }
    
        pos += 1;
        bump();
        if (isMoChar(ch) || '+-=<>*/' .includes(ch)) {
          return fin(mnode('mo', ch), depth + 1);
        }
        return fin(mnode('mtext', ch), depth + 1);
      }
    
      function parseMathSubString(sub) {
        const subTree = parseMathToTree(sub);
        return subTree && subTree.children ? subTree.children : [];
      }
    
      const top = parseGroupSeq(false, 0);
      return mnode('mrow', undefined, top);
    }
    return { parseInlineTokens: parseInlineTokens, parseMarkdownBlocks: parseMarkdownBlocks, extractJsonCandidate: extractJsonCandidate, formatJsonSafe: formatJsonSafe, looksLikeJson: looksLikeJson, tokenizeJsonHighlight: tokenizeJsonHighlight, tokenizeCodeHighlight: tokenizeCodeHighlight, parseMathToTree: parseMathToTree };
  })();
  // ---- module: playground/sessions.mjs ----
  __nsReg["playground/sessions.mjs"] = (function () {
    /**
     * Ollamax Playground · Pure multi-session state helpers, branching & export
     * Pure functions: never touch DOM, localStorage, or global state.
     */
    
    const SESSION_BUNDLE_SCHEMA = 'ollamax-pg-sessions/v1';
    
    function cleanStr(v, max) {
      return typeof v === 'string' ? v.slice(0, max) : '';
    }
    
    function createSessionId(nowMs) {
      // Fixed-width base36 timestamp (8 chars) + fixed-width 6-char random suffix (36^6 = 2.18B space).
      // Avoids variable-width suffixes (which could drop to 1 char with ~2.78% probability and cause length/parse flakiness).
      const base = Math.max(0, Math.floor(Number(nowMs) || 0)).toString(36).padStart(8, '0');
      const rnd = Math.floor(Math.random() * 2176782336).toString(36).padStart(6, '0');
      return 's-' + base + '-' + rnd;
    }
    
    function normalizeSessionTitle(text, fallback) {
      const raw = String(text || '').replace(/[#>`*_`]/g, '').replace(/\s+/g, ' ').trim();
      const fb = fallback || '新对话';
      if (!raw) return fb.slice(0, 32);
      return raw.length > 24 ? raw.slice(0, 24) + '…' : raw;
    }
    
    function createChatSession(opts = {}) {
      const now = Math.max(0, Math.floor(Number(opts.now) || Date.now()));
      const title = normalizeSessionTitle(opts.title || '', opts.fallbackTitle || '新对话');
      return {
        id: cleanStr(opts.id, 80) || createSessionId(now),
        title,
        customTitle: !!opts.customTitle,
        createdAt: now,
        updatedAt: now,
        messages: Array.isArray(opts.messages) ? opts.messages.slice() : []
      };
    }
    
    function deriveSessionTitleFromMessages(messages, fallback) {
      if (!Array.isArray(messages)) return fallback || '新对话';
      for (let i = 0; i < messages.length; i++) {
        const m = messages[i];
        if (m && m.role === 'user' && typeof m.content === 'string' && m.content.trim()) {
          return normalizeSessionTitle(m.content, fallback);
        }
      }
      return fallback || '新对话';
    }
    
    function cloneMessageData(m) {
      const role = m && m.role === 'user' ? 'user' : 'assistant';
      const out = {
        role,
        content: cleanStr(m && m.content, 8000),
        reasoning: cleanStr(m && m.reasoning, 2000)
      };
      if (m && typeof m.contextPrefix === 'string' && m.contextPrefix) {
        out.contextPrefix = cleanStr(m.contextPrefix, 6000);
      }
      if (m && role === 'assistant' && typeof m.kvRaw === 'string' && m.kvRaw) {
        out.kvRaw = cleanStr(m.kvRaw, 48000);
      }
      if (m && role === 'assistant' && typeof m.finishReason === 'string' && m.finishReason) {
        out.finishReason = cleanStr(m.finishReason, 24);
      }
      return out;
    }
    
    /**
     * Edit user turn at `userIndex`: keep turns strictly before it, replace with edited user input.
     * Caller removes DOM bubbles from `removedFromIndex` onward and sends `nextHistory` to model.
     */
    function truncateForUserEdit(history, userIndex, newText, contextPrefix) {
      const h = Array.isArray(history) ? history : [];
      const idx = Math.floor(Number(userIndex));
      const text = String(newText || '').trim();
      if (!Number.isFinite(idx) || idx < 0 || idx >= h.length || !h[idx] || h[idx].role !== 'user') {
        return { ok: false, reason: 'bad-index', nextHistory: h.slice(), removedFromIndex: h.length, removedCount: 0, newMessage: null };
      }
      if (!text) {
        return { ok: false, reason: 'empty', nextHistory: h.slice(), removedFromIndex: h.length, removedCount: 0, newMessage: null };
      }
      const newMessage = { role: 'user', content: text, reasoning: '' };
      const ctx = String(contextPrefix || '');
      if (ctx) newMessage.contextPrefix = ctx.slice(0, 6000);
      return {
        ok: true,
        nextHistory: h.slice(0, idx).concat([newMessage]),
        removedFromIndex: idx,
        removedCount: h.length - idx,
        newMessage
      };
    }
    
    /**
     * Regenerate assistant turn at `assistantIndex`: drop assistant message and anything after it,
     * keeping its preceding user prompt as the last history item to resend.
     */
    function truncateForAssistantRegenerate(history, assistantIndex) {
      const h = Array.isArray(history) ? history : [];
      const idx = Math.floor(Number(assistantIndex));
      if (!Number.isFinite(idx) || idx <= 0 || idx >= h.length || !h[idx] || h[idx].role !== 'assistant') {
        return { ok: false, reason: 'bad-index', nextHistory: h.slice(), removedFromIndex: h.length, removedCount: 0 };
      }
      const kept = h.slice(0, idx);
      // Ensure last kept message is a user message (standard chat completion requirement).
      while (kept.length > 0 && kept[kept.length - 1].role !== 'user') kept.pop();
      if (!kept.length) {
        return { ok: false, reason: 'no-user-before', nextHistory: h.slice(), removedFromIndex: h.length, removedCount: 0 };
      }
      return {
        ok: true,
        nextHistory: kept,
        removedFromIndex: kept.length,
        removedCount: h.length - kept.length
      };
    }
    
    /**
     * Delete a turn: deleting a user message also removes its paired assistant reply.
     */
    function removeConversationTurn(history, index) {
      const h = Array.isArray(history) ? history : [];
      const idx = Math.floor(Number(index));
      if (!Number.isFinite(idx) || idx < 0 || idx >= h.length) {
        return { nextHistory: h.slice(), removedIndices: [] };
      }
      const removedIndices = [idx];
      if (h[idx] && h[idx].role === 'user' && h[idx + 1] && h[idx + 1].role === 'assistant') {
        removedIndices.push(idx + 1);
      }
      const nextHistory = h.filter((_, i) => removedIndices.indexOf(i) === -1);
      return { nextHistory, removedIndices };
    }
    
    function escapeMdHeading(s) {
      return String(s || '').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Ollamax';
    }
    
    function buildSessionMarkdown(session, labels = {}) {
      const title = escapeMdHeading(session && session.title);
      const userLabel = labels.user || '用户';
      const assistantLabel = labels.assistant || 'Ollamax';
      const thinkLabel = labels.thinking || '思考过程';
      const when = session && session.updatedAt ? new Date(session.updatedAt).toISOString() : '';
      const lines = ['# ' + title, '', '> Ollamax Web Playground · 100% local conversation export' + (when ? ' · ' + when : ''), ''];
      const msgs = (session && Array.isArray(session.messages)) ? session.messages : [];
      for (const m of msgs) {
        if (!m) continue;
        lines.push('## ' + (m.role === 'user' ? userLabel : assistantLabel), '');
        if (m.role === 'assistant' && m.reasoning) {
          lines.push('> **' + thinkLabel + '**');
          String(m.reasoning).split(/\r?\n/).forEach((ln) => lines.push('> ' + ln));
          lines.push('');
        }
        lines.push(String(m.content || ''), '', '---', '');
      }
      return lines.join('\n');
    }
    
    function serializeSessionsBundle(sessions, activeId, limits = {}) {
      const maxSessions = limits.maxSessions || 16;
      const maxMsgs = limits.maxMessages || 48;
      const list = (Array.isArray(sessions) ? sessions : []).slice(0, maxSessions).map((s) => {
        const msgs = (Array.isArray(s.messages) ? s.messages : []).slice(-maxMsgs).map(cloneMessageData);
        return {
          id: cleanStr(s.id, 80),
          title: cleanStr(s.title, 64),
          customTitle: !!s.customTitle,
          createdAt: Number(s.createdAt) || 0,
          updatedAt: Number(s.updatedAt) || 0,
          messages: msgs
        };
      });
      let payload = { schema: SESSION_BUNDLE_SCHEMA, activeId: cleanStr(activeId, 80), sessions: list };
      let str = JSON.stringify(payload);
      // Bound worst-case storage footprint to ~180KB so quota never overflows unexpectedly.
      while (str.length > 180000 && payload.sessions.length > 1) {
        payload = Object.assign({}, payload, { sessions: payload.sessions.slice(0, -1) });
        str = JSON.stringify(payload);
      }
      return str;
    }
    
    function parseSessionsBundle(raw) {
      if (!raw || typeof raw !== 'string') return { ok: false, sessions: [], activeId: '' };
      try {
        const obj = JSON.parse(raw);
        if (!obj || typeof obj !== 'object' || !Array.isArray(obj.sessions)) {
          return { ok: false, sessions: [], activeId: '' };
        }
        const sessions = [];
        for (const s of obj.sessions.slice(0, 16)) {
          if (!s || typeof s !== 'object' || !Array.isArray(s.messages)) continue;
          const cleanMsgs = [];
          for (const m of s.messages.slice(-48)) {
            if (!m || (m.role !== 'user' && m.role !== 'assistant') || typeof m.content !== 'string') continue;
            cleanMsgs.push(cloneMessageData(m));
          }
          sessions.push({
            id: cleanStr(s.id, 80) || createSessionId(s.createdAt || Date.now()),
            title: normalizeSessionTitle(s.title || '', '新对话'),
            customTitle: !!s.customTitle,
            createdAt: Number(s.createdAt) || Date.now(),
            updatedAt: Number(s.updatedAt) || Date.now(),
            messages: cleanMsgs
          });
        }
        const activeId = cleanStr(obj.activeId, 80);
        return { ok: true, sessions, activeId };
      } catch (_) {
        return { ok: false, sessions: [], activeId: '' };
      }
    }
    return { SESSION_BUNDLE_SCHEMA: SESSION_BUNDLE_SCHEMA, createSessionId: createSessionId, normalizeSessionTitle: normalizeSessionTitle, createChatSession: createChatSession, deriveSessionTitleFromMessages: deriveSessionTitleFromMessages, cloneMessageData: cloneMessageData, truncateForUserEdit: truncateForUserEdit, truncateForAssistantRegenerate: truncateForAssistantRegenerate, removeConversationTurn: removeConversationTurn, buildSessionMarkdown: buildSessionMarkdown, serializeSessionsBundle: serializeSessionsBundle, parseSessionsBundle: parseSessionsBundle };
  })();
  // ---- module: playground/engine-adapters.mjs ----
  __nsReg["playground/engine-adapters.mjs"] = (function () {
    var __m = __req("playground/catalog.mjs"); var RUNTIME_CDN_URLS = __m.RUNTIME_CDN_URLS, WEBLLM_VERSION = __m.WEBLLM_VERSION, HF_MIRRORS = __m.HF_MIRRORS, findRecordInAppConfig = __m.findRecordInAppConfig, buildAppConfig = __m.buildAppConfig, buildWasmCandidateUrls = __m.buildWasmCandidateUrls, WASM_METADATA = __m.WASM_METADATA;
    var __m = __req("playground/protocol.mjs"); var createSSEParser = __m.createSSEParser, createThinkSplitter = __m.createThinkSplitter, parseChatCompletionDelta = __m.parseChatCompletionDelta, normalizeLocalEndpoint = __m.normalizeLocalEndpoint, isEngineStaleError = __m.isEngineStaleError;
    var __m = __req("playground/sampling.mjs"); var createPromptStreamNormalizer = __m.createPromptStreamNormalizer;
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
    
    function createTimeoutImport(importFn, url, timeoutMs, signal) {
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
    
    function loadRuntimeHedged(importFn, urls, timeoutMs = 60000, signal, hedgeDelayMs) {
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
    
    function createWebLLMAdapter(options = {}) {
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
    function createLocalHttpAdapter(options = {}) {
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
    function createMockAdapter(config = {}) {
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
    function createBuiltinPromptAdapter(options = {}) {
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
    return { createTimeoutImport: createTimeoutImport, loadRuntimeHedged: loadRuntimeHedged, createWebLLMAdapter: createWebLLMAdapter, createLocalHttpAdapter: createLocalHttpAdapter, createMockAdapter: createMockAdapter, createBuiltinPromptAdapter: createBuiltinPromptAdapter };
  })();
  window.OllamaxPG = {
    createEventBus: __req("core/event-bus.mjs").createEventBus,
    shallowEqual: __req("core/store.mjs").shallowEqual,
    createStore: __req("core/store.mjs").createStore,
    createFrameBatcher: __req("core/raf-batcher.mjs").createFrameBatcher,
    createStreamSmoother: __req("core/raf-batcher.mjs").createStreamSmoother,
    sanitizeText: __req("core/text-safety.mjs").sanitizeText,
    isSafeHttpUrl: __req("core/text-safety.mjs").isSafeHttpUrl,
    isLocalHttpUrl: __req("core/text-safety.mjs").isLocalHttpUrl,
    safeGithubCommitUrl: __req("core/text-safety.mjs").safeGithubCommitUrl,
    splitCommitMessage: __req("core/text-safety.mjs").splitCommitMessage,
    parsePrNumber: __req("core/text-safety.mjs").parsePrNumber,
    createPRNG: __req("core/prng.mjs").createPRNG,
    WEBLLM_VERSION: __req("playground/catalog.mjs").WEBLLM_VERSION,
    RUNTIME_CDN_URLS: __req("playground/catalog.mjs").RUNTIME_CDN_URLS,
    MODEL_VARIANTS: __req("playground/catalog.mjs").MODEL_VARIANTS,
    DEFAULT_HF_MIRROR: __req("playground/catalog.mjs").DEFAULT_HF_MIRROR,
    DEFAULT_WASM_MIRROR: __req("playground/catalog.mjs").DEFAULT_WASM_MIRROR,
    DEFAULT_MODEL_FAMILY_KEY: __req("playground/catalog.mjs").DEFAULT_MODEL_FAMILY_KEY,
    HF_MIRRORS: __req("playground/catalog.mjs").HF_MIRRORS,
    WASM_MIRRORS: __req("playground/catalog.mjs").WASM_MIRRORS,
    WASM_METADATA: __req("playground/catalog.mjs").WASM_METADATA,
    MODEL_FAMILIES: __req("playground/catalog.mjs").MODEL_FAMILIES,
    normalizeModelFamilyKey: __req("playground/catalog.mjs").normalizeModelFamilyKey,
    getModelFamily: __req("playground/catalog.mjs").getModelFamily,
    resolveModelVariant: __req("playground/catalog.mjs").resolveModelVariant,
    normalizeHfMirror: __req("playground/catalog.mjs").normalizeHfMirror,
    normalizeWasmMirror: __req("playground/catalog.mjs").normalizeWasmMirror,
    normalizeContextWindow: __req("playground/catalog.mjs").normalizeContextWindow,
    describeDownloadSize: __req("playground/catalog.mjs").describeDownloadSize,
    buildModelBaseUrl: __req("playground/catalog.mjs").buildModelBaseUrl,
    buildModelRecord: __req("playground/catalog.mjs").buildModelRecord,
    buildWasmCandidateUrls: __req("playground/catalog.mjs").buildWasmCandidateUrls,
    buildAppConfig: __req("playground/catalog.mjs").buildAppConfig,
    findRecordInAppConfig: __req("playground/catalog.mjs").findRecordInAppConfig,
    createSSEParser: __req("playground/protocol.mjs").createSSEParser,
    createThinkSplitter: __req("playground/protocol.mjs").createThinkSplitter,
    parseChatCompletionDelta: __req("playground/protocol.mjs").parseChatCompletionDelta,
    buildContextMessages: __req("playground/protocol.mjs").buildContextMessages,
    normalizeLocalEndpoint: __req("playground/protocol.mjs").normalizeLocalEndpoint,
    isEngineStaleError: __req("playground/protocol.mjs").isEngineStaleError,
    normalizeGenerationError: __req("playground/protocol.mjs").normalizeGenerationError,
    planWebLlmKvReuse: __req("playground/protocol.mjs").planWebLlmKvReuse,
    estimateVramBreakdown: __req("playground/metrics.mjs").estimateVramBreakdown,
    evaluateModelFit: __req("playground/metrics.mjs").evaluateModelFit,
    estimateTokens: __req("playground/metrics.mjs").estimateTokens,
    estimateMessagesTokens: __req("playground/metrics.mjs").estimateMessagesTokens,
    computeContextBudget: __req("playground/metrics.mjs").computeContextBudget,
    planHistoryTrim: __req("playground/metrics.mjs").planHistoryTrim,
    createRateMeter: __req("playground/metrics.mjs").createRateMeter,
    createThroughputMeter: __req("playground/metrics.mjs").createThroughputMeter,
    summarizeBenchmark: __req("playground/metrics.mjs").summarizeBenchmark,
    QWEN_SAMPLING_PRESETS: __req("playground/sampling.mjs").QWEN_SAMPLING_PRESETS,
    DEFAULT_SAMPLING: __req("playground/sampling.mjs").DEFAULT_SAMPLING,
    getSamplingPreset: __req("playground/sampling.mjs").getSamplingPreset,
    applySamplingPreset: __req("playground/sampling.mjs").applySamplingPreset,
    applySamplingField: __req("playground/sampling.mjs").applySamplingField,
    sanitizeSampling: __req("playground/sampling.mjs").sanitizeSampling,
    buildSamplingRequestExtras: __req("playground/sampling.mjs").buildSamplingRequestExtras,
    JSON_OUTPUT_PRESETS: __req("playground/sampling.mjs").JSON_OUTPUT_PRESETS,
    DEFAULT_JSON_SCHEMA_TEXT: __req("playground/sampling.mjs").DEFAULT_JSON_SCHEMA_TEXT,
    listJsonPresetKeys: __req("playground/sampling.mjs").listJsonPresetKeys,
    getJsonPreset: __req("playground/sampling.mjs").getJsonPreset,
    buildJsonResponseFormat: __req("playground/sampling.mjs").buildJsonResponseFormat,
    createPromptStreamNormalizer: __req("playground/sampling.mjs").createPromptStreamNormalizer,
    parseInlineTokens: __req("playground/rich-text.mjs").parseInlineTokens,
    parseMarkdownBlocks: __req("playground/rich-text.mjs").parseMarkdownBlocks,
    extractJsonCandidate: __req("playground/rich-text.mjs").extractJsonCandidate,
    formatJsonSafe: __req("playground/rich-text.mjs").formatJsonSafe,
    looksLikeJson: __req("playground/rich-text.mjs").looksLikeJson,
    tokenizeJsonHighlight: __req("playground/rich-text.mjs").tokenizeJsonHighlight,
    tokenizeCodeHighlight: __req("playground/rich-text.mjs").tokenizeCodeHighlight,
    parseMathToTree: __req("playground/rich-text.mjs").parseMathToTree,
    SESSION_BUNDLE_SCHEMA: __req("playground/sessions.mjs").SESSION_BUNDLE_SCHEMA,
    createSessionId: __req("playground/sessions.mjs").createSessionId,
    normalizeSessionTitle: __req("playground/sessions.mjs").normalizeSessionTitle,
    createChatSession: __req("playground/sessions.mjs").createChatSession,
    deriveSessionTitleFromMessages: __req("playground/sessions.mjs").deriveSessionTitleFromMessages,
    cloneMessageData: __req("playground/sessions.mjs").cloneMessageData,
    truncateForUserEdit: __req("playground/sessions.mjs").truncateForUserEdit,
    truncateForAssistantRegenerate: __req("playground/sessions.mjs").truncateForAssistantRegenerate,
    removeConversationTurn: __req("playground/sessions.mjs").removeConversationTurn,
    buildSessionMarkdown: __req("playground/sessions.mjs").buildSessionMarkdown,
    serializeSessionsBundle: __req("playground/sessions.mjs").serializeSessionsBundle,
    parseSessionsBundle: __req("playground/sessions.mjs").parseSessionsBundle,
    createTimeoutImport: __req("playground/engine-adapters.mjs").createTimeoutImport,
    loadRuntimeHedged: __req("playground/engine-adapters.mjs").loadRuntimeHedged,
    createWebLLMAdapter: __req("playground/engine-adapters.mjs").createWebLLMAdapter,
    createLocalHttpAdapter: __req("playground/engine-adapters.mjs").createLocalHttpAdapter,
    createMockAdapter: __req("playground/engine-adapters.mjs").createMockAdapter,
    createBuiltinPromptAdapter: __req("playground/engine-adapters.mjs").createBuiltinPromptAdapter
  };
})();
;
/**
 * Ollamax Playground Controller (SOTA Multi-Backend Studio)
 * Loaded ONLY by playground.html as an ES5 IIFE reading window.OllamaxPG.
 * Pure logic lives in bundle modules (catalog, metrics, sampling, rich-text, sessions, protocol).
 * UI DOM is built strictly with createElement / textContent / Text nodes (never markup strings).
 */
(function () {
  'use strict';

  var PG = window.OllamaxPG || {};
  var rootEl = document.getElementById('playground');
  if (!rootEl || !PG.createMockAdapter) return;

  var CHAT_STORAGE_KEY = 'ollamax-pg-chat-v1';
  var PERSIST_PREF_KEY = 'ollamax-pg-persist-pref';
  var SESSIONS_KEY = 'ollamax-pg-sessions-v1';
  var DANGER_CONFIRM_MS = 4000;
  var DEFAULT_SYS_PROMPT = 'You are Ollamax Assistant running locally on the user device. Answer accurately, concisely and helpfully.';
  var MAX_ATTACH_BYTES = 65536;
  var MAX_ATTACH_FILES = 3;

  function $(id) { return document.getElementById(id); }
  function curLang() {
    return (window.OllamaxI18n && window.OllamaxI18n.lang) || 'zh';
  }
  function t(zh, en) { return curLang() === 'en' ? en : zh; }
  function lsGetRaw(k) {
    try { return window.localStorage.getItem(k); } catch (_) { return null; }
  }
  function lsSetRaw(k, v) {
    try { window.localStorage.setItem(k, v); return true; } catch (_) { return false; }
  }
  function lsDel(k) {
    try { window.localStorage.removeItem(k); } catch (_) { /* ignore */ }
  }
  function setBilingual(el, zh, en) {
    if (!el) return;
    el.setAttribute('data-zh', String(zh));
    el.setAttribute('data-en', String(en));
    el.textContent = curLang() === 'en' ? String(en) : String(zh);
  }
  function setAriaBilingual(el, zh, en) {
    if (!el) return;
    el.setAttribute('data-aria-zh', String(zh));
    el.setAttribute('data-aria-en', String(en));
    el.setAttribute('aria-label', curLang() === 'en' ? String(en) : String(zh));
  }
  function makeEl(tag, className, text) {
    var el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null) el.textContent = String(text);
    return el;
  }
  function makeBilingualBtn(textZh, textEn, className, onClick) {
    var b = makeEl('button', className, curLang() === 'en' ? textEn : textZh);
    b.type = 'button';
    setBilingual(b, textZh, textEn);
    if (onClick) b.addEventListener('click', onClick);
    return b;
  }
  function safeNumber(n, fallback) {
    var v = Number(n);
    return isFinite(v) ? v : fallback;
  }

  function createStore(init) {
    var state = Object.assign({}, init);
    return {
      getState: function () { return state; },
      setState: function (patch) {
        if (patch && typeof patch === 'object') Object.assign(state, patch);
        return state;
      }
    };
  }

  var els = {};
  [
    'pgInput', 'pgLoadBtn', 'pgLoadBtnText', 'pgCancelLoadBtn', 'pgProgressBox', 'pgProgressPct',
    'pgProgressBar', 'pgProgressFill', 'pgProgressText', 'pgSkeleton', 'pgUnloadBtn', 'pgSendBtn',
    'pgSendIco', 'pgStopIco', 'pgMockBadge', 'pgClearChatBtn', 'pgClearChatText', 'pgDeleteModelBtn',
    'pgDeleteModelText', 'pgConnectLocalBtn', 'pgConnectLocalText', 'pgEndpointInput', 'pgLocalModelInput',
    'pgLocalPanel', 'pgWebgpuPanel', 'pgModeLocal', 'pgModeWebgpu', 'pgRemoteWarn', 'pgErrorLive',
    'pgInfoBanner', 'pgPersistChat', 'pgMaxTokens', 'pgWelcome', 'pgModeNote', 'pgGpuBox', 'pgGpuDot',
    'pgGpuTitle', 'pgGpuDetail', 'pgSwitchLocalInline', 'pgSpecWeights', 'pgSpecVram', 'pgSpecCtx',
    'pgVariantReason', 'pgCheckCacheBtn', 'pgStorageInfo', 'pgStatusPill', 'pgStatusDot', 'pgStatusText',
    'pgCacheBadge', 'pgMetrics', 'pgMessageList', 'pgSectionErrorSlot', 'pgMessages', 'pgScrollBottomBtn',
    'pgModeBuiltin', 'pgBuiltinPanel', 'pgBuiltinStatus', 'pgBuiltinCheckBtn', 'pgBuiltinCheckText',
    'pgSharedLoadCard', 'pgContextWindow', 'pgVramWeightsBar', 'pgVramKvBar', 'pgFitLabel', 'pgFitAdvice',
    'pgLocalModelList', 'pgLocalModelChips', 'pgFetchLocalModelsBtn', 'pgFetchLocalModelsText',
    'pgEnableThinking', 'pgTemp', 'pgTempVal', 'pgTopP', 'pgTopPVal', 'pgRepPen', 'pgRepPenVal',
    'pgPresPen', 'pgPresPenVal', 'pgSeedInput', 'pgSamplingWarn', 'pgJsonMode', 'pgJsonCustomWrap',
    'pgJsonSchema', 'pgJsonHint', 'pgSystemPrompt', 'pgNewChatBtn', 'pgSessionSelect', 'pgDeleteSessionBtn',
    'pgDeleteSessionText', 'pgExportMdBtn', 'pgExportJsonBtn', 'pgImportBtn', 'pgImportFileInput',
    'pgContextFill', 'pgContextLabel', 'pgContextNotice', 'pgTokenSourceBadge', 'pgAttachBtn', 'pgKvBadge', 'pgLatencyBreakdown',
    'pgAttachInput', 'pgAttachChips', 'pgMobileQuickBar',
    'pgMobileFamily', 'pgMobileLoadBtn', 'pgRail',
    'pgFsToggleBtn', 'pgFsToggleText', 'pgFsModelHint', 'pgQuickMenu', 'pgQuickModelBtn', 'pgQuickModelLabel',
    'pgQuickThinkBtn', 'pgQuickThinkLabel', 'pgShelfSlotLabel', 'pgShelfModelBtn', 'pgShelfTuneBtn',
    'pgComposerBox', 'pgSamplingDetails'
  ].forEach(function (id) {
    els[id] = $(id);
  });
  var stageEl = rootEl.querySelector('.pg-stage');
  var fsChat = false;
  var quickMenuOpen = false;

  var adapters = { webllm: null, localhttp: null, builtin: null, mock: null };
  var supportPromise = null;
  var builtinSupportPromise = null;
  var loadAbortCtrl = null;
  var chatAbortCtrl = null;
  var lastLoadAbortByUser = false;
  var activeTurn = null;
  var liveStreamingText = '';
  var exactPromptTokens = null;
  var tokenizeTimer = null;
  var mobileTab = 'chat';
  var pendingAttachments = [];
  var liveErrorBoxes = [];
  var rowMap = [];
  var dangerTimers = { model: null, clear: null, session: null };
  var newSessionArmedTimer = null;

  var webllmPrevConv = (typeof window.WeakMap === 'function') ? new window.WeakMap() : null;
  var lastKvPlan = null;

  var stats = {
    deltaEvents: 0, domFlushes: 0, loadCount: 0, sendCount: 0,
    errors: 0, aborts: 0, cacheDeletes: 0, attachmentsAdded: 0
  };

  var initialSampling = Object.assign({}, PG.DEFAULT_SAMPLING);
  var initialSession = PG.createChatSession({});
  var store = createStore({
    mode: 'webllm',
    modelFamilyKey: PG.DEFAULT_MODEL_FAMILY_KEY,
    preferredVariant: 'auto',
    hfMirrorKey: PG.DEFAULT_HF_MIRROR,
    wasmMirrorKey: PG.DEFAULT_WASM_MIRROR,
    contextWindow: 4096,
    maxTokens: 1024,
    sampling: initialSampling,
    jsonMode: 'off',
    jsonCustomText: PG.DEFAULT_JSON_SCHEMA_TEXT,
    latencyBreakdown: false,
    systemPrompt: '',
    persistChat: lsGetRaw(PERSIST_PREF_KEY) === '1',
    autoScroll: true,
    phase: 'idle',
    progress: 0,
    progressText: '',
    support: null,
    supportChecked: false,
    builtinSupport: null,
    cachedMap: {},
    errorInfo: null,
    infoBanner: null,
    isMock: false,
    confirmModelArmed: false,
    confirmClearArmed: false,
    confirmSessionArmed: false,
    sessionCount: 1,
    activeSessionId: initialSession.id
  });

  var sessions = [initialSession];
  function activeSession() {
    var s = store.getState();
    for (var i = 0; i < sessions.length; i++) {
      if (sessions[i].id === s.activeSessionId) return sessions[i];
    }
    if (!sessions.length) {
      var ns = PG.createChatSession({});
      sessions.push(ns);
      store.setState({ activeSessionId: ns.id });
      return ns;
    }
    store.setState({ activeSessionId: sessions[0].id });
    return sessions[0];
  }
  function activeMessages() { return activeSession().messages; }
  function sessById(id) {
    for (var i = 0; i < sessions.length; i++) if (sessions[i].id === id) return sessions[i];
    return null;
  }
  function syncSessionMeta(sess) {
    if (!sess) return;
    if (!sess.customTitle) sess.title = PG.deriveSessionTitleFromMessages(sess.messages);
    sess.updatedAt = Date.now();
    store.setState({ sessionCount: sessions.length, activeSessionId: store.getState().activeSessionId });
  }

  function persistIfEnabled() {
    var s = store.getState();
    if (!s.persistChat) return;
    var arr = activeMessages().map(function (m) {
      return { role: m.role, content: m.content || '', reasoning: m.reasoning || '' };
    });
    lsSetRaw(CHAT_STORAGE_KEY, JSON.stringify(arr));
    lsSetRaw(SESSIONS_KEY, PG.serializeSessionsBundle(sessions, s.activeSessionId));
  }

  function loadPersistedSessions() {
    if (!store.getState().persistChat) return;
    var restored = false;
    var bundleRaw = lsGetRaw(SESSIONS_KEY);
    if (bundleRaw) {
      try {
        var parsed = PG.parseSessionsBundle(bundleRaw);
        if (parsed && parsed.ok && parsed.sessions && parsed.sessions.length) {
          sessions = parsed.sessions;
          var aid = parsed.activeId;
          if (!sessById(aid)) aid = sessions[0].id;
          store.setState({ activeSessionId: aid });
          restored = true;
        }
      } catch (_) { restored = false; }
    }
    if (!restored) {
      var legacyRaw = lsGetRaw(CHAT_STORAGE_KEY);
      if (legacyRaw) {
        try {
          var arr = JSON.parse(legacyRaw);
          if (Array.isArray(arr) && arr.length) {
            var sess = PG.createChatSession({});
            for (var i = 0; i < arr.length; i++) {
              var m = arr[i];
              if (m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string') {
                sess.messages.push({ role: m.role, content: m.content, reasoning: m.reasoning || '' });
              }
            }
            if (sess.messages.length) {
              sess.title = PG.deriveSessionTitleFromMessages(sess.messages);
              sessions = [sess];
              store.setState({ activeSessionId: sess.id });
            }
          }
        } catch (_) { /* ignore malformed storage */ }
      }
    }
    store.setState({ sessionCount: sessions.length });
  }

  /* ---------- Pure variant & sampling helpers ---------- */
  function currentFamily() { return PG.getModelFamily(store.getState().modelFamilyKey); }
  function currentVariant() {
    var s = store.getState();
    var hasF16 = !!(s.support && s.support.hasShaderF16);
    if (s.isMock && (!s.support || s.support.reason === 'mock')) hasF16 = true;
    return PG.resolveModelVariant({
      hasShaderF16: hasF16,
      preferredKey: s.preferredVariant,
      familyKey: s.modelFamilyKey
    });
  }
  function isMobileDevice() {
    try {
      return (navigator.maxTouchPoints > 0 && /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent)) || window.innerWidth < 768;
    } catch (_) { return false; }
  }
  function currentModelId() {
    var s = store.getState();
    if (s.mode === 'localhttp') {
      return (els.pgLocalModelInput && els.pgLocalModelInput.value.trim()) || 'local-model';
    }
    if (s.mode === 'builtin' && !s.isMock) return 'chrome-builtin-gemini-nano';
    return currentVariant().modelId;
  }
  function effectiveSystemPrompt() {
    var s = store.getState();
    var custom = s.systemPrompt || (els.pgSystemPrompt ? els.pgSystemPrompt.value.trim() : '');
    return custom || DEFAULT_SYS_PROMPT;
  }

  /* ---------- Adapter management ---------- */
  function activeAdapter() {
    var s = store.getState();
    if (s.isMock) {
      if (!adapters.mock) adapters.mock = PG.createMockAdapter({ intervalMs: 12 });
      return adapters.mock;
    }
    if (s.mode === 'localhttp') {
      if (!adapters.localhttp) adapters.localhttp = PG.createLocalHttpAdapter();
      return adapters.localhttp;
    }
    if (s.mode === 'builtin') return ensureBuiltinAdapter();
    return ensureWebllmAdapter();
  }
  var teardownChain = Promise.resolve();
  var loadTicketSeq = 0;
  var healthCheckInFlight = false;

  function onWebllmDeviceLost() {
    if (webllmPrevConv) { try { webllmPrevConv = new window.WeakMap(); } catch (_) {} }
    lastKvPlan = null;
    exactPromptTokens = null;
    var s = store.getState();
    if (s.mode !== 'webllm' || s.isMock) return;
    if (s.phase === 'generating') {
      store.setState({
        infoBanner: {
          zh: '检测到显卡会话中断，正在尝试恢复本地推理（权重保留在本机缓存）…',
          en: 'GPU session interrupted — recovering local inference (weights remain cached locally)…'
        }
      });
      renderAll();
      return;
    }
    if (s.phase === 'loading' || s.phase === 'deleting') return;
    loadTicketSeq += 1;
    store.setState({
      phase: 'idle',
      progress: 0,
      infoBanner: {
        zh: '显卡会话已被系统回收（模型权重仍保留在本机缓存）。下次发送消息会自动重新加载并继续，无需重新下载。',
        en: 'GPU session was reclaimed by the system (weights remain cached locally). Sending a message will auto-reload and continue — no re-download needed.'
      }
    });
    renderAll();
  }

  function ensureWebllmAdapter() {
    if (!adapters.webllm) {
      if (typeof testHooksAllowed === 'function' && testHooksAllowed() && typeof window.__ollamaxTestWebllmAdapterFactory === 'function') {
        try {
          var testAdapter = window.__ollamaxTestWebllmAdapterFactory({ onDeviceLost: onWebllmDeviceLost });
          if (testAdapter) { adapters.webllm = testAdapter; return adapters.webllm; }
        } catch (_) {}
      }
      adapters.webllm = PG.createWebLLMAdapter({ onDeviceLost: onWebllmDeviceLost });
    }
    return adapters.webllm;
  }

  // Always await & terminate old WebLLM Worker (releasing VRAM) before dropping references, so orphan
  // Workers never accumulate and compete for GPU memory in the background.
  function teardownWebllmAdapter() {
    var old = adapters.webllm;
    adapters.webllm = null;
    if (webllmPrevConv) { try { webllmPrevConv = new window.WeakMap(); } catch (_) {} }
    lastKvPlan = null;
    exactPromptTokens = null;
    if (!old) return teardownChain;
    var runDispose = function () {
      try { return Promise.resolve(old.dispose()); } catch (_) { return Promise.resolve(); }
    };
    teardownChain = teardownChain.then(runDispose, runDispose);
    return teardownChain;
  }
  function ensureBuiltinAdapter() {
    if (!adapters.builtin) adapters.builtin = PG.createBuiltinPromptAdapter();
    return adapters.builtin;
  }
  // Pure read-only accessor: NEVER instantiate a WebLLM adapter (which spawns a Worker / fetches the 6.8MB runtime)
  // merely to ask isReady() or invalidateHistory() or render a badge.
  function peekActiveAdapter() {
    var s = store.getState();
    if (s.isMock) return adapters.mock || null;
    if (s.mode === 'localhttp') return adapters.localhttp || null;
    if (s.mode === 'builtin') return adapters.builtin || null;
    return adapters.webllm || null;
  }

  function activeAdapterReadySafe() {
    try { var a = peekActiveAdapter(); return !!(a && a.isReady && a.isReady()); } catch (_) { return false; }
  }

  function selectedModelMatchesReady() {
    try {
      var s = store.getState();
      if (s.isMock || s.mode === 'localhttp') return activeAdapterReadySafe();
      if (s.mode !== 'webllm') return false;
      var adapter = peekActiveAdapter();
      if (!adapter || !adapter.isReady || !adapter.isReady()) return false;
      if (typeof adapter.matchesTarget === 'function') {
        var ctxNorm = PG.normalizeContextWindow ? PG.normalizeContextWindow(s.contextWindow) : s.contextWindow;
        return adapter.matchesTarget(currentModelId(), { configOpts: { hfMirrorKey: s.hfMirrorKey, contextWindow: ctxNorm } });
      }
      return true;
    } catch (_) { return false; }
  }

  function computeHasModelReady(s) {
    if (!s) s = store.getState();
    if (s.phase === 'ready' || s.phase === 'generating') return activeAdapterReadySafe();
    if (s.mode === 'webllm' && s.phase === 'error') {
      var kind = s.errorInfo ? s.errorInfo.kind : '';
      if (kind === 'engine-stale' || kind === 'gpu-lost') return false;
      return selectedModelMatchesReady();
    }
    return false;
  }

  /* ---------- Zero-network support checks ---------- */
  function ensureSupportChecked(force) {
    if (supportPromise && !force) return supportPromise;
    var s = store.getState();
    var adapterForCheck = s.isMock ? activeAdapter() : ensureWebllmAdapter();
    supportPromise = Promise.resolve().then(function () { return adapterForCheck.checkSupport(); }).then(function (info) {
      store.setState({ support: info, supportChecked: true });
      renderAll();
      return info;
    }, function () {
      var fallback = { supported: false, reason: 'adapter-error', hasShaderF16: false };
      store.setState({ support: fallback, supportChecked: true });
      renderAll();
      return fallback;
    });
    return supportPromise;
  }

  function checkBuiltinSupportExplicit(force) {
    if (builtinSupportPromise && !force) return builtinSupportPromise;
    var adapter = ensureBuiltinAdapter();
    setBilingual(els.pgBuiltinStatus, '正在检测本机 Chrome 内置模型可用性（纯本地查询）…', 'Checking built-in AI availability (local query only)…');
    builtinSupportPromise = Promise.resolve().then(function () { return adapter.checkSupport(); }).then(function (info) {
      store.setState({ builtinSupport: info });
      renderBuiltinStatus(info, false);
      return info;
    }, function () {
      var info = { supported: false, availability: 'unavailable', reason: 'check-failed' };
      store.setState({ builtinSupport: info });
      renderBuiltinStatus(info, false);
      return info;
    });
    return builtinSupportPromise;
  }

  function renderBuiltinStatus(info, readyNow) {
    var adapter = (store.getState().mode === 'builtin' || s_modeIsBuiltin()) ? ensureBuiltinAdapter() : null;
    var loaded = false;
    try { loaded = !!(adapter && s_modeIsBuiltin() && adapter.isReady()); } catch (_) { loaded = false; }
    if (readyNow || loaded) {
      setBilingual(els.pgBuiltinStatus,
        '内置模型已就绪！完全在你的设备上运行，不经过任何网络。',
        'Built-in model is ready! Running 100% on-device with zero network.');
      return;
    }
    if (!info) {
      setBilingual(els.pgBuiltinStatus,
        '点击「检测可用性」查看本机 Chrome 内置模型状态（检测不发起网络请求）。',
        'Click Check Availability to inspect Chrome built-in AI (zero network requests).');
      return;
    }
    var av = info.availability || '';
    if (info.supported || av === 'available') {
      setBilingual(els.pgBuiltinStatus,
        '本机内置模型已可用，点击下方「下载并加载模型」（实际无需下载权重）即可开聊。',
        'Built-in model is available. Click Load below (no weight download needed) to start.');
    } else if (av === 'downloadable' || av === 'after-download') {
      setBilingual(els.pgBuiltinStatus,
        '浏览器支持内置模型，但首次使用需由 Chrome 下载约 2GB 的官方端侧模型（浏览器自身管理）。点击加载即可触发下载。',
        'Supported, but Chrome needs to download its official on-device model first. Click Load to let the browser handle it.');
    } else if (av === 'downloading') {
      setBilingual(els.pgBuiltinStatus, 'Chrome 正在后台下载内置模型，点击加载查看实时进度。', 'Chrome is downloading the built-in model. Click Load to watch progress.');
    } else {
      setBilingual(els.pgBuiltinStatus,
        '当前浏览器未开放内置 Prompt API（通常需 Chrome 138+ 桌面版并在设置中启用内置 AI）。可改用 WebGPU 本地推理。',
        'Prompt API is not exposed in this browser (requires desktop Chrome 138+ with built-in AI enabled). Try WebGPU instead.');
    }
  }
  function s_modeIsBuiltin() { return store.getState().mode === 'builtin'; }

  /* ---------- Model load / unload / recover / delete ---------- */
  function abortLoad(byUser) {
    lastLoadAbortByUser = !!byUser;
    if (loadAbortCtrl) { try { loadAbortCtrl.abort(); } catch (_) {} }
  }

  function loadModel() {
    var s = store.getState();
    if (s.phase === 'loading' || s.phase === 'deleting') return Promise.resolve({ ok: false, reason: 'busy' });
    if (s.mode === 'localhttp' && !s.isMock) return connectLocal();
    if (s.mode === 'builtin' && !s.isMock) return doLoadBuiltin();

    if (!s.isMock && (!s.supportChecked || !s.support)) {
      return ensureSupportChecked(false).then(function () { return loadModel(); });
    }
    if (!s.isMock && s.support && !s.support.supported) {
      store.setState({
        infoBanner: {
          zh: '当前浏览器未启用 WebGPU，无法执行显卡推理。可开启硬件加速后刷新，或改用本地端点直连（无需 WebGPU）。',
          en: 'WebGPU is not enabled in this browser. Enable hardware acceleration or switch to Local endpoint (no WebGPU needed).'
        }
      });
      renderAll();
      return Promise.resolve({ ok: false, reason: 'webgpu-unsupported' });
    }
    return doLoadModel();
  }

  function doLoadModel() {
    var sel = currentVariant();
    var s = store.getState();
    var isWebLlmReal = s.mode === 'webllm' && !s.isMock;

    // Idempotent when already loaded with matching model/context/mirror and healthy engine
    if (isWebLlmReal && s.phase === 'ready' && selectedModelMatchesReady()) {
      return Promise.resolve({ ok: true, alreadyLoaded: true, modelId: sel.modelId });
    }

    loadAbortCtrl = new window.AbortController();
    var loadSignal = loadAbortCtrl.signal; // capture local signal so later loads cannot redirect aborts
    var myTicket = ++loadTicketSeq;
    lastLoadAbortByUser = false;
    stats.loadCount += 1;
    store.setState({
      phase: 'loading', progress: 0.01,
      progressText: t('准备运行时与模型…', 'Preparing runtime & model…'),
      errorInfo: null, infoBanner: null
    });
    removeStreamErrorBoxes();
    renderAll();

    function safeProgress(p) {
      if (!p || loadSignal.aborted || myTicket !== loadTicketSeq) return;
      var prog = typeof p === 'number' ? p : p.progress;
      var pr = Math.max(0, Math.min(1, safeNumber(prog, 0)));
      var cur = store.getState().progress || 0;
      if (pr < cur && pr < 0.995) pr = cur;
      var txt = typeof p === 'object' && p.text ? String(p.text) : '';
      store.setState({ progress: pr, progressText: txt });
      renderProgress();
    }

    var opts = {
      signal: loadSignal,
      configOpts: {
        hfMirrorKey: s.hfMirrorKey,
        wasmMirrorKey: s.wasmMirrorKey,
        contextWindow: PG.normalizeContextWindow(s.contextWindow)
      },
      onProgress: safeProgress
    };

    // Strictly dispose previous WebLLM adapter (awaiting Worker termination) before loading a fresh one
    var prep = isWebLlmReal
      ? teardownWebllmAdapter().then(function () {
          if (loadSignal.aborted || myTicket !== loadTicketSeq) {
            var e = new Error('Model load superseded or cancelled');
            e.name = 'AbortError';
            throw e;
          }
          return ensureWebllmAdapter();
        })
      : Promise.resolve(activeAdapter());

    return prep.then(function (adapter) {
      return adapter.load(sel.modelId, opts);
    }).then(function () {
      if (loadSignal.aborted || myTicket !== loadTicketSeq || store.getState().phase === 'deleting') return { ok: false };
      var cmap = Object.assign({}, store.getState().cachedMap);
      cmap[sel.modelId] = true;
      if (webllmPrevConv && adapters.webllm) webllmPrevConv.delete(adapters.webllm);
      lastKvPlan = null;
      store.setState({ phase: 'ready', progress: 1, cachedMap: cmap, errorInfo: null, infoBanner: null });
      renderAll();
      return { ok: true, modelId: sel.modelId };
    }).catch(function (err) {
      if (!loadSignal.aborted && myTicket !== loadTicketSeq) return { ok: false, reason: 'superseded' };
      if (myTicket !== loadTicketSeq) return { ok: false, reason: 'superseded' };
      var info = PG.normalizeGenerationError(err, { abortedByUser: lastLoadAbortByUser, phase: 'loading' });
      var readyNow = selectedModelMatchesReady();
      if (info.kind === 'abort') {
        stats.aborts += 1;
        store.setState({
          phase: readyNow ? 'ready' : 'idle', progress: 0,
          infoBanner: {
            zh: '已取消模型加载；已下载的分片仍保留在本地缓存中。',
            en: 'Model loading cancelled; completed shards remain in local cache.'
          }
        });
      } else {
        stats.errors += 1;
        store.setState({ phase: 'error', progress: 0, errorInfo: info, infoBanner: null });
      }
      renderAll();
      return { ok: false, info: info };
    });
  }

  function doLoadBuiltin() {
    var adapter = ensureBuiltinAdapter();
    var s = store.getState();
    loadAbortCtrl = new window.AbortController();
    lastLoadAbortByUser = false;
    stats.loadCount += 1;
    store.setState({ phase: 'loading', progress: 0.02, errorInfo: null, infoBanner: null });
    renderAll();

    return adapter.load('gemini-nano', {
      temperature: s.sampling.temperature,
      topK: 40,
      systemPrompt: effectiveSystemPrompt(),
      signal: loadAbortCtrl.signal,
      onProgress: function (p) {
        var v = typeof p === 'number' ? p : (p && (p.loaded || p.progress)) || 0;
        var cur = store.getState().progress || 0;
        var pr = Math.max(cur, Math.min(0.99, safeNumber(v, 0.1)));
        store.setState({ progress: pr });
        renderProgress();
      }
    }).then(function () {
      if (webllmPrevConv && adapters.webllm) webllmPrevConv.delete(adapters.webllm);
      lastKvPlan = null;
      store.setState({ phase: 'ready', progress: 1, errorInfo: null, infoBanner: null });
      renderBuiltinStatus(null, true);
      renderAll();
      return { ok: true, modelId: 'chrome-builtin-gemini-nano' };
    }).catch(function (err) {
      var info = PG.normalizeGenerationError(err, { abortedByUser: lastLoadAbortByUser, phase: 'loading' });
      if (info.kind === 'abort') {
        store.setState({ phase: 'idle', progress: 0, infoBanner: { zh: '已取消内置模型初始化。', en: 'Built-in model initialization cancelled.' } });
      } else {
        stats.errors += 1;
        store.setState({ phase: 'error', progress: 0, errorInfo: info });
      }
      renderAll();
      return { ok: false, info: info };
    });
  }

  function connectLocal() {
    var ep = els.pgEndpointInput ? els.pgEndpointInput.value : '';
    var mn = els.pgLocalModelInput ? els.pgLocalModelInput.value : '';
    store.setState({ phase: 'loading', errorInfo: null, infoBanner: null });
    renderAll();
    return ensureLocalAdapter().load(ep, { modelName: mn, signal: null }).then(function (res) {
      if (res && res.isLocalhost === false) {
        store.setState({
          infoBanner: {
            zh: '已连接非本机网络端点：你的消息会发送到该地址。',
            en: 'Connected to a non-localhost endpoint: prompts are sent to that network address.'
          }
        });
      }
      if (webllmPrevConv && adapters.webllm) webllmPrevConv.delete(adapters.webllm);
      lastKvPlan = null;
      store.setState({ phase: 'ready', progress: 1, errorInfo: null });
      renderAll();
      return { ok: true, modelId: mn || (res && res.modelId) };
    }).catch(function (err) {
      var info = PG.normalizeGenerationError(err, { abortedByUser: false, phase: 'loading' });
      info = Object.assign({}, info, {
        messageZh: '无法连接本地端点：' + (info.detail || '') + '。请确认地址形如 http://127.0.0.1:11434/v1 且服务已启动并允许跨域。',
        messageEn: 'Cannot connect to local endpoint: ' + (info.detail || '') + '. Verify URL like http://127.0.0.1:11434/v1, service running and CORS enabled.'
      });
      store.setState({ phase: 'error', errorInfo: info });
      renderAll();
      return { ok: false, info: info };
    });
  }
  function ensureLocalAdapter() {
    if (!adapters.localhttp) adapters.localhttp = PG.createLocalHttpAdapter();
    return adapters.localhttp;
  }

  function fetchLocalModelsList() {
    var ep = els.pgEndpointInput ? els.pgEndpointInput.value : '';
    var adapter = ensureLocalAdapter();
    setBilingual(els.pgFetchLocalModelsText, '正在拉取…', 'Fetching…');
    els.pgFetchLocalModelsBtn.disabled = true;
    return adapter.listModels({ endpointUrl: ep }).then(function (res) {
      els.pgFetchLocalModelsBtn.disabled = false;
      setBilingual(els.pgFetchLocalModelsText, '拉取可用模型列表', 'Fetch available models');
      var list = (res && res.models) || [];
      var dl = els.pgLocalModelList;
      var chips = els.pgLocalModelChips;
      while (dl && dl.firstChild) dl.removeChild(dl.firstChild);
      while (chips && chips.firstChild) chips.removeChild(chips.firstChild);
      for (var i = 0; i < list.length; i++) {
        var name = String(list[i]);
        if (dl) {
          var opt = document.createElement('option');
          opt.value = name;
          dl.appendChild(opt);
        }
        if (chips) {
          (function (modelName) {
            var chip = makeEl('button', 'pg-local-chip', modelName);
            chip.type = 'button';
            chip.setAttribute('data-nolang', '');
            chip.title = modelName;
            chip.addEventListener('click', function () {
              if (els.pgLocalModelInput) els.pgLocalModelInput.value = modelName;
            });
            chips.appendChild(chip);
          })(name);
        }
      }
      if (chips) chips.hidden = list.length === 0;
      if (!list.length) {
        store.setState({
          infoBanner: {
            zh: '端点可连接，但 /models 返回了空列表。可手动在上方填写模型名称后连接。',
            en: 'Endpoint reachable, but /models returned an empty list. You can type a model name manually and connect.'
          }
        });
      } else {
        store.setState({
          infoBanner: {
            zh: '从服务端实时拉取到 ' + list.length + ' 个可用模型，点击下方标签可直接选用。',
            en: 'Fetched ' + list.length + ' live models from the server. Click a chip below to select one.'
          }
        });
        if (els.pgLocalModelInput && list.indexOf(els.pgLocalModelInput.value.trim()) < 0) {
          els.pgLocalModelInput.value = String(list[0]);
        }
      }
      renderAll();
      return { ok: true, models: list };
    }).catch(function (err) {
      els.pgFetchLocalModelsBtn.disabled = false;
      setBilingual(els.pgFetchLocalModelsText, '拉取可用模型列表', 'Fetch available models');
      if (els.pgLocalModelChips) {
        while (els.pgLocalModelChips.firstChild) els.pgLocalModelChips.removeChild(els.pgLocalModelChips.firstChild);
        els.pgLocalModelChips.hidden = true;
      }
      var msg = err && err.message ? String(err.message) : 'network error';
      store.setState({
        infoBanner: {
          zh: '拉取模型列表失败：' + msg + '（不会伪造模型列表，请确认端点地址与跨域设置）',
          en: 'Failed to fetch model list: ' + msg + ' (no fake list shown; check endpoint URL and CORS)'
        }
      });
      renderAll();
      return { ok: false };
    });
  }

  function unloadModel() {
    var s = store.getState();
    if (s.phase === 'generating') stopChat();
    loadTicketSeq += 1;
    store.setState({ phase: 'idle', progress: 0, errorInfo: null });
    renderAll();
    var isWebLlmReal = s.mode === 'webllm' && !s.isMock;
    var p = isWebLlmReal
      ? teardownWebllmAdapter()
      : Promise.resolve().then(function () {
          var adapter = activeAdapter();
          return adapter.unload().then(function () {
            if (adapter.invalidateHistory) adapter.invalidateHistory();
          });
        });
    return p.then(function () {
      exactPromptTokens = null;
      var note = s.mode === 'builtin'
        ? { zh: '已释放内置模型会话句柄，随时可以重新加载。', en: 'Built-in model session released; reload anytime.' }
        : { zh: '已释放显存占用；模型权重仍保留在本地浏览器缓存中，下次加载无需重新下载。', en: 'VRAM freed; model weights remain in browser cache for instant reload without re-downloading.' };
      store.setState({ infoBanner: note });
      renderAll();
      return { ok: true };
    }, function (err) {
      store.setState({ errorInfo: PG.normalizeGenerationError(err) });
      renderAll();
      return { ok: false };
    });
  }

  function recoverGpuSession(opts) {
    var s = store.getState();
    var silent = !!(opts && opts.silent === true);
    if (s.phase === 'generating') stopChat();
    loadTicketSeq += 1;
    supportPromise = null;
    var keepBanner = s.infoBanner && !silent ? s.infoBanner : null;
    if (s.isMock) {
      store.setState({ errorInfo: null, phase: 'idle', infoBanner: keepBanner });
    } else {
      store.setState({ errorInfo: null, phase: 'idle', progress: 0, infoBanner: keepBanner });
    }
    clearErrorSlot();
    removeStreamErrorBoxes();
    renderAll();
    if (s.isMock) return loadModel();
    return teardownWebllmAdapter().then(function () {
      return loadModel();
    });
  }

  function isBrowserManagedModelCacheError(err) {
    return err && err.code === 'BROWSER_MANAGED_MODEL_CACHE';
  }

  function performDeleteModel() {
    store.setState({ phase: 'deleting', errorInfo: null });
    renderAll();
    var s = store.getState();

    if (s.mode === 'builtin' && !s.isMock) {
      var bAdapter = ensureBuiltinAdapter();
      bAdapter.unload();
      // Browser built-in weights belong to Chrome — explain honestly instead of claiming deletion.
      store.setState({
        phase: 'idle', progress: 0,
        infoBanner: {
          zh: '内置模型的权重由 Chrome 浏览器统一管理，本站绝不删除浏览器系统组件；已为你释放本会话占用。若要删除内置模型文件，请在 Chrome 设置 → 系统 → AI 模型中清除。',
          en: 'Built-in model weights are managed by Chrome itself; we never delete browser system files. Session handles were released. To free disk space, clear AI model files in Chrome Settings → System.'
        }
      });
      renderAll();
      return Promise.resolve({ ok: true, browserManaged: true });
    }

    var modelId = currentModelId();
    var deleter = (s.isMock || s.mode === 'localhttp')
      ? Promise.resolve({ deletedEntries: 0, simulated: s.isMock })
      : adapters.webllm
        ? adapters.webllm.deleteCache(modelId, adapters.webllm.getAppConfig ? adapters.webllm.getAppConfig() : undefined)
        : ensureWebllmAdapter().deleteCache(modelId);

    return Promise.resolve(deleter).then(function (res) {
      var cmap = Object.assign({}, store.getState().cachedMap);
      cmap[modelId] = false;
      var adapterToUnload = peekActiveAdapter();
      var unloadJob = (!store.getState().isMock && store.getState().mode === 'webllm')
        ? teardownWebllmAdapter()
        : Promise.resolve(adapterToUnload && adapterToUnload.unload ? adapterToUnload.unload() : null);
      return unloadJob.then(function () {
        stats.cacheDeletes += 1;
        exactPromptTokens = null;
        store.setState({
          phase: 'idle', progress: 0, cachedMap: cmap, errorInfo: null,
          infoBanner: {
            zh: s.isMock
              ? '模拟模式下已释放会话（模拟权重未写入磁盘）。'
              : '已删除「' + modelId + '」对应的浏览器缓存条目。其他模型的缓存未受影响。',
            en: s.isMock
              ? 'Mock session released (no model weights were stored on disk).'
              : 'Browser cache entries for "' + modelId + '" were deleted. Other models remain untouched.'
          }
        });
        renderAll();
        return { ok: true, result: res };
      });
    }).catch(function (err) {
      var msg = err && err.message ? err.message : String(err);
      store.setState({
        phase: 'idle',
        infoBanner: {
          zh: '删除模型缓存未完成：' + msg,
          en: 'Model cache cleanup did not complete: ' + msg
        }
      });
      renderAll();
      return { ok: false, error: err };
    });
  }

  /* ---------- Two-stage confirmation (4s auto-disarm) ---------- */
  function clearDangerTimer(kind) {
    if (dangerTimers[kind]) {
      clearTimeout(dangerTimers[kind]);
      dangerTimers[kind] = null;
    }
  }
  function twoStageConfirm(kind, onConfirm) {
    var field = kind === 'model' ? 'confirmModelArmed' : (kind === 'session' ? 'confirmSessionArmed' : 'confirmClearArmed');
    var s = store.getState();
    if (!s[field]) {
      var patch = {};
      patch[field] = true;
      store.setState(patch);
      clearDangerTimer(kind);
      dangerTimers[kind] = setTimeout(function () {
        dangerTimers[kind] = null;
        var disarm = {};
        disarm[field] = false;
        store.setState(disarm);
        renderAll();
      }, DANGER_CONFIRM_MS);
      renderAll();
      return Promise.resolve({ armed: true });
    }
    clearDangerTimer(kind);
    var disarmPatch = {};
    disarmPatch[field] = false;
    store.setState(disarmPatch);
    return Promise.resolve().then(onConfirm).then(function (res) {
      renderAll();
      return res;
    });
  }

  function performClearChat() {
    var adapter = peekActiveAdapter();
    if (adapter && adapter.invalidateHistory) adapter.invalidateHistory();
    var sess = activeSession();
    sess.messages = [];
    sess.title = PG.deriveSessionTitleFromMessages([]);
    liveStreamingText = '';
    exactPromptTokens = null;
    if (store.getState().persistChat) {
      persistIfEnabled();
    } else {
      lsDel(CHAT_STORAGE_KEY);
      lsDel(SESSIONS_KEY);
    }
    renderSessionToDom();
    renderAll();
    return Promise.resolve({ ok: true });
  }

  /* ---------- Rich text & Markdown DOM builders (zero innerHTML) ---------- */
  function appendInlineTokens(parent, tokens) {
    for (var i = 0; i < tokens.length; i++) {
      var tk = tokens[i];
      if (!tk) continue;
      if (tk.type === 'code') {
        parent.appendChild(makeEl('code', 'pg-inline-code', tk.text));
      } else if (tk.type === 'math') {
        parent.appendChild(buildMathDom(tk.text || '', false));
      } else if (tk.type === 'strong') {
        var st = makeEl('strong', '');
        appendInlineTokens(st, tk.children || [{ type: 'text', text: tk.text }]);
        parent.appendChild(st);
      } else if (tk.type === 'em') {
        var em = makeEl('em', '');
        appendInlineTokens(em, tk.children || [{ type: 'text', text: tk.text }]);
        parent.appendChild(em);
      } else if (tk.type === 'del') {
        var dl = makeEl('del', '');
        appendInlineTokens(dl, tk.children || [{ type: 'text', text: tk.text }]);
        parent.appendChild(dl);
      } else if (tk.type === 'link') {
        var href = String(tk.href || '');
        if (/^https?:\/\//i.test(href)) {
          var a = makeEl('a', '', tk.text || href);
          a.href = href;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          parent.appendChild(a);
        } else {
          parent.appendChild(document.createTextNode(tk.text || ''));
        }
      } else {
        parent.appendChild(document.createTextNode(tk.text || ''));
      }
    }
  }

  function renderJsonHighlighted(parent, rawText) {
    var fmt = PG.formatJsonSafe(rawText);
    var codeText = fmt && fmt.ok ? fmt.pretty : rawText;
    var tokens = PG.tokenizeJsonHighlight(codeText) || [];
    var pre = makeEl('pre', 'pg-code-pre');
    var code = makeEl('code', 'pg-json-code');
    for (var i = 0; i < tokens.length; i++) {
      var tk = tokens[i];
      var cls = 'pg-jtok';
      if (tk.type === 'key') cls += ' pg-jtok-key';
      else if (tk.type === 'string' || tk.type === 'str') cls += ' pg-jtok-str';
      else if (tk.type === 'number' || tk.type === 'num') cls += ' pg-jtok-num';
      else if (tk.type === 'literal' || tk.type === 'boolean' || tk.type === 'null') cls += ' pg-jtok-lit';
      code.appendChild(makeEl('span', cls, tk.text));
    }
    pre.appendChild(code);
    return pre;
  }

  var MATHML_NS = 'http://www.w3.org/1998/Math/MathML';
  var MATH_ATTR_ALLOW = { stretchy: 1, mathvariant: 1, width: 1, linethickness: 1 };

  function buildMathDomFromAst(node) {
    if (!node || !node.tag) return document.createElementNS(MATHML_NS, 'mrow');
    var el = document.createElementNS(MATHML_NS, node.tag);
    if (node.attrs) {
      var keys = Object.keys(node.attrs);
      for (var k = 0; k < keys.length; k++) {
        var ak = keys[k];
        if (MATH_ATTR_ALLOW[ak] && ak.indexOf('on') !== 0) {
          el.setAttribute(ak, String(node.attrs[ak]));
        }
      }
    }
    if (node.children && node.children.length) {
      for (var i = 0; i < node.children.length; i++) el.appendChild(buildMathDomFromAst(node.children[i]));
    }
    if (node.text !== undefined && node.text !== '') {
      el.appendChild(document.createTextNode(String(node.text)));
    }
    return el;
  }

  function buildMathDom(tex, display) {
    var wrap = makeEl(display ? 'div' : 'span', display ? 'pg-math-block' : 'pg-math-inline');
    try {
      var tree = PG.parseMathToTree(tex);
      var math = document.createElementNS(MATHML_NS, 'math');
      math.setAttribute('display', display ? 'block' : 'inline');
      math.setAttribute('alttext', String(tex || '').slice(0, 500));
      math.appendChild(buildMathDomFromAst(tree));
      wrap.appendChild(math);
    } catch (_) {
      wrap.appendChild(document.createTextNode(tex || ''));
    }
    return wrap;
  }

  function codeTokClass(type) {
    if (type === 'kw') return 'pg-jtok pg-code-kw';
    if (type === 'str' || type === 'string') return 'pg-jtok pg-jtok-str';
    if (type === 'num' || type === 'number') return 'pg-jtok pg-jtok-num';
    if (type === 'com') return 'pg-jtok pg-code-com';
    if (type === 'fn') return 'pg-jtok pg-code-fn';
    if (type === 'attr' || type === 'key') return 'pg-jtok pg-jtok-key';
    if (type === 'var') return 'pg-jtok pg-code-var';
    if (type === 'literal') return 'pg-jtok pg-jtok-lit';
    return '';
  }

  function appendHighlightedCode(codeEl, codeStr, lang) {
    var tokens = (typeof PG.tokenizeCodeHighlight === 'function') ? PG.tokenizeCodeHighlight(codeStr, lang) : null;
    if (!tokens || !tokens.length) {
      if (codeStr) codeEl.appendChild(document.createTextNode(codeStr));
      return;
    }
    for (var i = 0; i < tokens.length; i++) {
      var tk = tokens[i];
      if (!tk || !tk.text) continue;
      var cls = codeTokClass(tk.type);
      if (cls) codeEl.appendChild(makeEl('span', cls, tk.text));
      else codeEl.appendChild(document.createTextNode(tk.text));
    }
  }

  function buildCodeCard(b) {
    var codeStr = b.code || '';
    var lang = b.lang || '';
    var card = makeEl('div', 'pg-code-card');
    card.setAttribute('data-lang', lang);
    var head = makeEl('div', 'pg-code-head');
    var left = makeEl('div', 'pg-code-head-left');
    left.appendChild(makeEl('span', 'pg-code-lang', lang || 'code'));
    var lineCount = codeStr ? codeStr.split('\n').length : 0;
    left.appendChild(makeEl('span', 'pg-code-lines', String(lineCount) + ' lines'));
    head.appendChild(left);

    var right = makeEl('div', 'pg-code-head-right');
    (function (cardRef, codeRef) {
      var wrapBtn = makeBilingualBtn('换行', 'Wrap', 'pg-code-wrap-btn', function () {
        var on = !cardRef.classList.contains('is-wrapped');
        cardRef.classList.toggle('is-wrapped', on);
        wrapBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
        setBilingual(wrapBtn, on ? '取消换行' : '换行', on ? 'No wrap' : 'Wrap');
      });
      wrapBtn.setAttribute('aria-pressed', 'false');
      right.appendChild(wrapBtn);
      var copyBtn = makeBilingualBtn('复制代码', 'Copy code', 'pg-code-copy', function () {
        copyTextToClipboard(codeRef, copyBtn);
      });
      right.appendChild(copyBtn);
    })(card, codeStr);
    head.appendChild(right);
    card.appendChild(head);

    var pre = makeEl('pre', 'pg-code-pre');
    var codeEl = makeEl('code', 'pg-code-body');
    appendHighlightedCode(codeEl, codeStr, lang);
    pre.appendChild(codeEl);
    card.appendChild(pre);
    return card;
  }

  function alignClass(a) {
    if (a === 'left') return 'pg-align-left';
    if (a === 'center') return 'pg-align-center';
    if (a === 'right') return 'pg-align-right';
    return '';
  }

  function buildTableMarkdown(b) {
    var headers = b.headers || [];
    var rows = b.rows || [];
    var lines = ['| ' + headers.join(' | ') + ' |'];
    lines.push('| ' + headers.map(function () { return '---'; }).join(' | ') + ' |');
    for (var i = 0; i < rows.length; i++) {
      var cells = [];
      for (var j = 0; j < headers.length; j++) cells.push(String(rows[i][j] !== undefined ? rows[i][j] : ''));
      lines.push('| ' + cells.join(' | ') + ' |');
    }
    return lines.join('\n');
  }

  function buildBlockElement(b) {
    if (!b || !b.type) return makeEl('div', '');
    if (b.type === 'code') {
      return buildCodeCard(b);
    }
    if (b.type === 'heading') {
      var tag = b.level <= 1 ? 'h3' : (b.level === 2 ? 'h3' : (b.level === 3 ? 'h4' : 'h5'));
      var h = makeEl(tag, 'pg-h pg-h-l' + Math.min(6, Math.max(1, b.level || 1)));
      appendInlineTokens(h, PG.parseInlineTokens(b.text || ''));
      return h;
    }
    if (b.type === 'list') {
      var listEl = makeEl(b.ordered ? 'ol' : 'ul', 'pg-list');
      if (b.ordered && b.start && b.start !== 1) listEl.setAttribute('start', String(b.start));
      var items = b.items || [];
      for (var j = 0; j < items.length; j++) {
        var li = makeEl('li', '');
        var detail = (b.itemDetails && b.itemDetails[j]) || null;
        if (detail && detail.checked !== null && detail.checked !== undefined) {
          li.className = 'pg-task-li';
          var cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.className = 'pg-task-check';
          cb.disabled = true;
          cb.checked = !!detail.checked;
          cb.setAttribute('aria-checked', detail.checked ? 'true' : 'false');
          li.appendChild(cb);
        }
        appendInlineTokens(li, PG.parseInlineTokens(String(items[j])));
        if (detail && detail.children && detail.children.length) {
          for (var n = 0; n < detail.children.length; n++) {
            var subB = detail.children[n];
            if (!subB || (subB.type !== 'list')) continue;
            li.appendChild(buildBlockElement(subB));
          }
        }
        listEl.appendChild(li);
      }
      return listEl;
    }
    if (b.type === 'quote') {
      var bq = makeEl('blockquote', '');
      if (b.children && b.children.length) {
        for (var q = 0; q < b.children.length; q++) bq.appendChild(buildBlockElement(b.children[q]));
      } else {
        var qlines = String(b.text || '').split('\n');
        for (var qk = 0; qk < qlines.length; qk++) {
          if (qk > 0) bq.appendChild(makeEl('br', ''));
          appendInlineTokens(bq, PG.parseInlineTokens(qlines[qk]));
        }
      }
      return bq;
    }
    if (b.type === 'hr') {
      return makeEl('hr', '');
    }
    if (b.type === 'math') {
      return buildMathDom(b.text || '', true);
    }
    if (b.type === 'table') {
      var headers = b.headers || [];
      var align = b.align || [];
      var outer = makeEl('div', 'pg-table-block');
      var bar = makeEl('div', 'pg-table-bar');
      var caption = makeEl('span', 'pg-table-caption');
      var rowsN = (b.rows || []).length;
      setBilingual(caption, String(headers.length) + ' 列 · ' + String(rowsN) + ' 行', String(headers.length) + ' cols · ' + String(rowsN) + ' rows');
      bar.appendChild(caption);
      (function (bRef) {
        var tCopy = makeBilingualBtn('复制表格', 'Copy table', 'pg-table-copy', function () {
          copyTextToClipboard(buildTableMarkdown(bRef), tCopy);
        });
        bar.appendChild(tCopy);
      })(b);
      outer.appendChild(bar);

      var tw = makeEl('div', 'pg-table-wrap');
      var table = makeEl('table', '');
      var thead = makeEl('thead', '');
      var htr = makeEl('tr', '');
      headers.forEach(function (cellText, ci) {
        var th = makeEl('th', alignClass(align[ci]));
        appendInlineTokens(th, PG.parseInlineTokens(String(cellText)));
        htr.appendChild(th);
      });
      thead.appendChild(htr);
      table.appendChild(thead);
      var tbody = makeEl('tbody', '');
      (b.rows || []).forEach(function (row) {
        var tr = makeEl('tr', '');
        for (var cIdx = 0; cIdx < headers.length; cIdx++) {
          var td = makeEl('td', alignClass(align[cIdx]));
          var val = cIdx < row.length ? row[cIdx] : '';
          appendInlineTokens(td, PG.parseInlineTokens(String(val)));
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
      tw.appendChild(table);
      outer.appendChild(tw);
      return outer;
    }
    var lines = b.lines || (b.text !== undefined ? [b.text] : []);
    var p = makeEl('p', '');
    for (var k = 0; k < lines.length; k++) {
      if (k > 0) p.appendChild(makeEl('br', ''));
      appendInlineTokens(p, PG.parseInlineTokens(String(lines[k])));
    }
    return p;
  }

  function buildRichFragment(text, preferJson) {
    var wrap = makeEl('div', 'pg-rich');
    if (!text) return wrap;

    if (preferJson || PG.looksLikeJson(text)) {
      var fmt = PG.formatJsonSafe(text);
      if (fmt && fmt.ok) {
        var bar = makeEl('div', 'pg-json-toolbar');
        var copyBtn = makeBilingualBtn('复制 JSON', 'Copy JSON', 'pg-json-btn', function () {
          copyTextToClipboard(text, copyBtn);
        });
        bar.appendChild(copyBtn);
        wrap.appendChild(bar);
        wrap.appendChild(renderJsonHighlighted(wrap, text));
        return wrap;
      }
    }

    var blocks = PG.parseMarkdownBlocks(text) || [];
    for (var i = 0; i < blocks.length; i++) {
      var b = blocks[i];
      if (!b || !b.type) continue;
      wrap.appendChild(buildBlockElement(b));
    }
    if (!wrap.childNodes.length) wrap.appendChild(document.createTextNode(text));
    return wrap;
  }

  function blockStreamKey(b) {
    if (!b) return '';
    if (b.type === 'code') return 'c:' + (b.lang || '') + ':' + (b.closed ? '1' : '0') + ':' + (b.code || '');
    if (b.type === 'para') return 'p:' + (b.lines || []).join('\n');
    if (b.type === 'heading') return 'h' + (b.level || 1) + ':' + (b.text || '');
    if (b.type === 'hr') return 'hr';
    if (b.type === 'math') return 'm:' + (b.closed ? '1' : '0') + ':' + (b.text || '');
    if (b.type === 'quote' && (!b.children || !b.children.length)) return 'q:' + (b.text || '');
    return 'j:' + JSON.stringify(b);
  }

  /**
   * Incremental live Markdown renderer for streaming turns:
   * Forward-only block parser guarantees blocks [0 .. n-2] never mutate once block n exists.
   * We cache completed block DOM nodes by key and only rebuild the changed tail (usually 1 block).
   */
  function renderLiveRichMarkdown(turn) {
    var blocks = PG.parseMarkdownBlocks(turn.rawText) || [];
    if (!turn.liveRich || !turn.liveRich.parentNode) {
      var liveRich = makeEl('div', 'pg-rich pg-rich-live');
      turn.liveRich = liveRich;
      turn.liveDoms = [];
      turn.liveKeys = [];
      if (turn.plainWrap && turn.plainWrap.parentNode) turn.plainWrap.parentNode.removeChild(turn.plainWrap);
      if (turn.richContainer && turn.richContainer !== liveRich && turn.richContainer.parentNode) {
        turn.richContainer.parentNode.removeChild(turn.richContainer);
      }
      turn.richContainer = liveRich;
      turn.bubble.insertBefore(liveRich, turn.cursor);
    }
    var container = turn.liveRich;
    var prevDoms = turn.liveDoms || [];
    var prevKeys = turn.liveKeys || [];

    var firstChanged = 0;
    var maxSame = blocks.length - 1;
    while (firstChanged < maxSame && firstChanged < prevKeys.length && prevKeys[firstChanged] === blockStreamKey(blocks[firstChanged])) {
      firstChanged += 1;
    }

    while (container.childNodes.length > firstChanged) {
      container.removeChild(container.lastChild);
    }
    var nextDoms = prevDoms.slice(0, firstChanged);
    var nextKeys = prevKeys.slice(0, firstChanged);
    for (var i = firstChanged; i < blocks.length; i++) {
      var el = buildBlockElement(blocks[i]);
      container.appendChild(el);
      nextDoms.push(el);
      nextKeys.push(blockStreamKey(blocks[i]));
    }
    turn.liveDoms = nextDoms;
    turn.liveKeys = nextKeys;
    if (!blocks.length) {
      container.appendChild(document.createTextNode(turn.rawText));
    }
  }

  function copyTextToClipboard(text, btn) {
    var done = function () {
      if (!btn) return;
      setBilingual(btn, '已复制 ✓', 'Copied ✓');
      setTimeout(function () {
        var origZh = btn.getAttribute('data-orig-zh') || '复制';
        var origEn = btn.getAttribute('data-orig-en') || 'Copy';
        setBilingual(btn, origZh, origEn);
      }, 1400);
    };
    if (btn) {
      var curZh = btn.getAttribute('data-zh') || '复制';
      var curEn = btn.getAttribute('data-en') || 'Copy';
      if (!btn.getAttribute('data-orig-zh')) {
        btn.setAttribute('data-orig-zh', curZh);
        btn.setAttribute('data-orig-en', curEn);
      }
    }
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(text).then(done, function () { fallbackCopy(text); done(); });
    } else {
      fallbackCopy(text);
      done();
    }
  }

  function fallbackCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.className = 'pg-sr-only';
      document.body.appendChild(ta);
      ta.select();
      if (document.execCommand) document.execCommand('copy');
      document.body.removeChild(ta);
    } catch (_) { /* ignore */ }
  }

  /* ---------- Bubble builders ---------- */
  function createMetaRow(isUser) {
    var meta = makeEl('div', 'pg-msg-meta');
    var span = makeEl('span', '');
    if (isUser) setBilingual(span, '你', 'You');
    else setBilingual(span, 'Ollamax 本地推理', 'Ollamax Local AI');
    meta.appendChild(span);
    return { meta: meta, label: span };
  }

  function appendAttachmentTags(bubble, m) {
    if (!m.contextPrefix) return;
    var lines = String(m.contextPrefix).split('\n');
    for (var i = 0; i < lines.length; i++) {
      var match = /^\[Attachment:\s*([^\]]+)\]/.exec(lines[i]);
      if (match) {
        var tag = makeEl('div', 'pg-attach-tag', '📎 ' + match[1]);
        tag.setAttribute('data-nolang', '');
        bubble.appendChild(tag);
      }
    }
  }

  function makeActionBar(entry) {
    var bar = makeEl('div', 'pg-msg-actions');
    var copyBtn = makeBilingualBtn('复制', 'Copy', 'pg-act-btn', function () {
      copyTextToClipboard(entry.kind === 'user' ? (entry.userData ? entry.userData.content : '') : (entry.rawText || ''), copyBtn);
    });
    bar.appendChild(copyBtn);
    if (entry.kind === 'user') {
      var editBtn = makeBilingualBtn('编辑重发', 'Edit & resend', 'pg-act-btn', function () { openUserEditEditor(entry); });
      bar.appendChild(editBtn);
      var udelBtn = makeBilingualBtn('删除', 'Delete', 'pg-act-btn is-danger', function () { deleteSingleTurn(entry); });
      bar.appendChild(udelBtn);
    } else {
      var regenBtn = makeBilingualBtn('重新生成', 'Regenerate', 'pg-act-btn', function () { regenerateFromAssistant(entry); });
      bar.appendChild(regenBtn);
      var delBtn = makeBilingualBtn('删除', 'Delete', 'pg-act-btn is-danger', function () { deleteSingleTurn(entry); });
      bar.appendChild(delBtn);
    }
    entry.bar = bar;
    return bar;
  }

  function appendUserBubble(contentText, userData) {
    var root = makeEl('div', 'pg-msg pg-msg-user');
    root.setAttribute('data-role', 'user');
    root.setAttribute('data-testid', 'pg-user-msg');
    var cm = createMetaRow(true);
    root.appendChild(cm.meta);
    var bubble = makeEl('div', 'pg-bubble');
    appendAttachmentTags(bubble, userData || { content: contentText });
    root.appendChild(bubble);
    var entry = { kind: 'user', root: root, bubble: bubble, textNode: bubble.querySelector('.pg-user-text-node') || null, userData: userData || { content: contentText, contextPrefix: null } };
    var txtSpan = document.createElement('span');
    txtSpan.textContent = contentText;
    bubble.appendChild(txtSpan);
    entry.textNode = txtSpan.firstChild;
    var bar = makeActionBar(entry);
    root.appendChild(bar);
    els.pgMessageList.appendChild(root);
    els.pgWelcome.hidden = true;
    return entry;
  }

  function makeThinkDetails() {
    var details = makeEl('details', 'pg-think');
    details.hidden = true;
    var summary = makeEl('summary', '');
    setBilingual(summary, '思考过程', 'Reasoning');
    details.appendChild(summary);
    var body = makeEl('div', 'pg-think-body');
    details.appendChild(body);
    return { details: details, summary: summary, body: body };
  }

  function createAssistantShell(forLive) {
    var root = makeEl('div', 'pg-msg pg-msg-assistant');
    root.setAttribute('data-role', 'assistant');
    var cm = createMetaRow(false);
    root.appendChild(cm.meta);

    var think = makeThinkDetails();
    root.appendChild(think.details);

    var indicator = makeEl('div', 'pg-thinking-pill');
    indicator.appendChild(makeEl('span', 'pg-t-dot'));
    indicator.appendChild(makeEl('span', 'pg-t-dot'));
    indicator.appendChild(makeEl('span', 'pg-t-dot'));
    var label = makeEl('span', 'pg-thinking-label');
    setBilingual(label, '正在思考…', 'Thinking…');
    indicator.appendChild(label);

    var bubble = makeEl('div', 'pg-bubble');
    var plainWrap = makeEl('span', 'pg-plain-wrap');
    var textNode = document.createTextNode('');
    plainWrap.appendChild(textNode);
    bubble.appendChild(plainWrap);
    var cursor = makeEl('span', 'pg-cursor');
    cursor.setAttribute('aria-hidden', 'true');
    bubble.appendChild(cursor);

    var turn = {
      root: root, metaSpan: cm.label, bubble: bubble,
      plainWrap: plainWrap, textNode: textNode, cursor: cursor,
      indicator: indicator, think: think.details, thinkSummary: think.summary, thinkBody: think.body,
      thinkTextNode: document.createTextNode(''),
      pendingPlain: '', pendingThink: '',
      rawText: '', rawReasoning: '',
      richContainer: null, finished: false,
      userToggledThink: false, programmaticOpen: false, userWantsOpen: false, stopped: false, errorBox: null
    };
    turn.thinkBody.appendChild(turn.thinkTextNode);

    think.details.addEventListener('toggle', function () {
      if (turn.think.open !== turn.programmaticOpen) {
        turn.userToggledThink = true;
        turn.userWantsOpen = turn.think.open;
      }
    });

    root.appendChild(indicator);
    root.appendChild(bubble);
    turn.actionBarHolder = null;
    if (!forLive) {
      turn.indicator.hidden = true;
      turn.cursor.hidden = true;
    }
    return turn;
  }

  function syncThinkVisibility(turn) {
    var hasR = turn.rawReasoning.length > 0 || turn.thinkTextNode.data.length > 0;
    turn.think.hidden = !hasR;
    if (!turn.userToggledThink) {
      var wantOpen = !turn.finished && turn.rawText.length === 0;
      if (turn.think.open !== wantOpen) {
        turn.programmaticOpen = wantOpen;
        turn.think.open = wantOpen;
      }
    } else if (turn.think.open !== turn.userWantsOpen) {
      turn.programmaticOpen = turn.userWantsOpen;
      turn.think.open = turn.userWantsOpen;
    }
  }

  function appendAssistantShell(turn) {
    els.pgMessageList.appendChild(turn.root);
    var idx = activeMessages().length;
    rowMap[idx] = { root: turn.root, kind: 'assistant', turn: turn, entry: { kind: 'assistant', root: turn.root, turn: turn } };
    els.pgWelcome.hidden = activeMessages().length > 0 || turn.rawText.length > 0 || turn.rawReasoning.length > 0;
  }

  function finalizeAssistantVisuals(turn, fullContent, fullReasoning) {
    turn.finished = true;
    turn.rawText = fullContent || turn.rawText || '';
    turn.rawReasoning = fullReasoning || turn.rawReasoning || '';
    turn.indicator.hidden = true;
    turn.cursor.hidden = true;
    turn.bubble.classList.add('is-rich');

    if (turn.plainWrap.parentNode) turn.plainWrap.parentNode.removeChild(turn.plainWrap);
    if (turn.richContainer && turn.richContainer.parentNode) turn.richContainer.parentNode.removeChild(turn.richContainer);
    var jsonModeOn = store.getState().jsonMode !== 'off';
    var rich = buildRichFragment(turn.rawText, jsonModeOn);
    turn.richContainer = rich;
    // Insert rich body before cursor (cursor stays hidden at end)
    turn.bubble.insertBefore(rich, turn.cursor);
    syncThinkVisibility(turn);

    if (!turn.actionBarHolder) {
      turn.actionBarHolder = makeActionBar({ kind: 'assistant', root: turn.root, turn: turn, rawText: turn.rawText });
      turn.root.appendChild(turn.actionBarHolder);
    } else {
      var entry = { kind: 'assistant', root: turn.root, turn: turn, rawText: turn.rawText };
      var newBar = makeActionBar(entry);
      turn.root.replaceChild(newBar, turn.actionBarHolder);
      turn.actionBarHolder = newBar;
    }
  }

  function renderCompletedAssistantInList(m) {
    var turn = createAssistantShell(false);
    if (m.reasoning) {
      turn.thinkTextNode.appendData(m.reasoning);
      turn.rawReasoning = m.reasoning;
    }
    finalizeAssistantVisuals(turn, m.content || '', m.reasoning || '');
    syncThinkVisibility(turn);
    els.pgMessageList.appendChild(turn.root);
    var idx = activeMessages().indexOf(m);
    if (idx < 0) idx = activeMessages().length - 1;
    rowMap[idx] = { root: turn.root, kind: 'assistant', turn: turn };
    return turn;
  }

  function clearErrorSlot() {
    while (els.pgMessageList.childNodes.length === 0) break;
    liveErrorBoxes = [];
  }

  function isStaleLikeKind(kind) {
    return kind === 'gpu-lost' || kind === 'engine-stale';
  }

  var streamErrorBoxes = [];

  function removeStreamErrorBoxes() {
    for (var i = 0; i < streamErrorBoxes.length; i++) {
      var b = streamErrorBoxes[i];
      if (b && b.parentNode) b.parentNode.removeChild(b);
    }
    streamErrorBoxes = [];
    liveErrorBoxes = [];
  }

  function errorMessageFor(info) {
    var kind = info && info.kind ? info.kind : 'unknown';
    var detail = (info && info.detail) ? String(info.detail) : '';
    if (kind === 'engine-stale') {
      return {
        zh: '模型会话在后台被系统释放（模型已切换为未就绪状态，不会误报「已就绪」）。权重仍保留在本机缓存，点击重试可免下载自动重新加载。',
        en: 'Model session was released in the background (status marked not ready — no false green pill). Weights remain cached locally; retry reloads without re-downloading.'
      };
    }
    if (kind === 'gpu-lost') {
      return {
        zh: '显卡设备丢失（GPU device lost）。模型权重仍在本地缓存，点击下方按钮即可重新建立显卡会话。',
        en: 'WebGPU device was lost. Your model weights are still cached locally — click below to rebuild the GPU session.'
      };
    }
    if (kind === 'rate-limit') {
      return {
        zh: '触发限流（HTTP 429）：本地/远端服务请求过于频繁，请稍等几秒再试。',
        en: 'Rate limited (HTTP 429): too many requests in a short time. Please wait a moment and retry.'
      };
    }
    if (kind === 'context-overflow') {
      return {
        zh: '对话超出当前上下文窗口。可以开启上下文预算自动裁剪、缩短输入，或在上方增大上下文长度。',
        en: 'Context window exceeded. Enable context trimming, shorten input, or raise context length.'
      };
    }
    return {
      zh: '推理请求未完成：' + detail.slice(0, 180),
      en: 'Generation failed: ' + detail.slice(0, 180)
    };
  }

  function buildErrorBox(info, onClose) {
    var em = errorMessageFor(info);
    var box = makeEl('div', 'pg-error-box');
    box.setAttribute('data-pg-stream-error', '1');
    var span = makeEl('span', '');
    setBilingual(span, em.zh, em.en);
    box.appendChild(span);
    if (info && isStaleLikeKind(info.kind)) {
      var btn = makeBilingualBtn('自动重载模型并继续（免重下权重）', 'Auto-reload model & resume (no re-download)', '', recoverGpuSession);
      btn.id = 'pgRecoverGpuBtn';
      btn.setAttribute('data-testid', 'pg-recover-gpu-btn');
      box.appendChild(btn);
    }
    streamErrorBoxes.push(box);
    liveErrorBoxes.push({ el: span, zh: em.zh, en: em.en });
    return box;
  }

  function renderSessionToDom() {
    var list = els.pgMessageList;
    while (list.firstChild) list.removeChild(list.firstChild);
    rowMap = [];
    var msgs = activeMessages();
    for (var i = 0; i < msgs.length; i++) {
      var m = msgs[i];
      if (m.role === 'user') {
        var e = appendUserBubble(m.content || '', m);
        rowMap[i] = { root: e.root, kind: 'user', entry: e };
      } else if (m.role === 'assistant') {
        renderCompletedAssistantInList(m);
      }
    }
    els.pgWelcome.hidden = msgs.length > 0;
    updateContextMeter();
  }

  function removeDomRowsFrom(fromIdx, count) {
    var removed = 0;
    for (var k = 0; k < count; k++) {
      var r = rowMap[fromIdx];
      if (r && r.root && r.root.parentNode) {
        r.root.parentNode.removeChild(r.root);
        removed += 1;
      }
      rowMap.splice(fromIdx, 1);
    }
    return removed;
  }

  /* ---------- Edit, regenerate, delete turn ---------- */
  function ensureIdleForAction() {
    if (store.getState().phase === 'generating') {
      store.setState({
        infoBanner: { zh: '当前正在生成回复，请先点击停止按钮再编辑或重新生成。', en: 'Please stop the current generation before editing or regenerating.' }
      });
      renderAll();
      return false;
    }
    return true;
  }

  function openUserEditEditor(entry) {
    if (!ensureIdleForAction()) return;
    if (entry.editor) return;
    var box = makeEl('div', 'pg-edit-box');
    var ta = makeEl('textarea', 'pg-edit-area');
    ta.value = (entry.userData && entry.userData.content) || '';
    ta.setAttribute('data-nolang', '');
    var row = makeEl('div', 'pg-edit-actions');
    var cancelBtn = makeBilingualBtn('取消', 'Cancel', 'pg-act-btn', function () {
      if (box.parentNode) box.parentNode.removeChild(box);
      entry.editor = null;
      entry.bubble.hidden = false;
      if (entry.bar) entry.bar.hidden = false;
    });
    var okBtn = makeBilingualBtn('保存并重新生成', 'Save & resend', 'pg-act-btn', function () {
      var txt = ta.value.trim();
      if (!txt) return;
      commitUserEdit(entry, txt);
    });
    row.appendChild(cancelBtn);
    row.appendChild(okBtn);
    box.appendChild(ta);
    box.appendChild(row);
    entry.editor = box;
    entry.bubble.hidden = true;
    if (entry.bar) entry.bar.hidden = true;
    entry.root.insertBefore(box, entry.bar || null);
    ta.focus();
  }

  function commitUserEdit(entry, newText) {
    var sess = activeSession();
    var h = sess.messages;
    var idx = h.indexOf(entry.userData);
    if (idx < 0 && entry.root && entry.root.parentNode) {
      // fallback by DOM position among message rows
      for (var i = 0; i < rowMap.length; i++) {
        if (rowMap[i] && rowMap[i].entry === entry) { idx = i; break; }
      }
    }
    if (idx < 0) return { ok: false, reason: 'not-found' };
    var ctxPrefix = (entry.userData && entry.userData.contextPrefix) || undefined;
    var ed = PG.truncateForUserEdit(h, idx, newText, ctxPrefix);
    if (!ed || !ed.ok) return { ok: false };
    var totalAfter = h.length;
    var cutCount = totalAfter - ed.removedFromIndex;
    removeDomRowsFrom(ed.removedFromIndex, cutCount);
    sess.messages = ed.nextHistory;
    var userMsg = ed.nextHistory[ed.nextHistory.length - 1];
    var newEntry = appendUserBubble(userMsg.content, userMsg);
    rowMap[sess.messages.length - 1] = { root: newEntry.root, kind: 'user', entry: newEntry };
    syncSessionMeta(sess);
    var adapter = peekActiveAdapter();
    if (adapter && adapter.invalidateHistory) adapter.invalidateHistory();
    persistIfEnabled();
    renderAll();
    return runAssistantStreamForSession(sess.id);
  }

  function regenerateFromAssistant(entry) {
    if (!ensureIdleForAction()) return Promise.resolve({ ok: false, reason: 'busy' });
    var sess = activeSession();
    var h = sess.messages;
    var ai = -1;
    for (var i = 0; i < h.length; i++) {
      if (rowMap[i] && rowMap[i].root === entry.root) { ai = i; break; }
    }
    if (ai < 0 || h[ai].role !== 'assistant') return Promise.resolve({ ok: false, reason: 'not-assistant' });
    var g = PG.truncateForAssistantRegenerate(h, ai);
    if (!g || !g.ok) return Promise.resolve({ ok: false, reason: g && g.reason });
    removeDomRowsFrom(g.removedFromIndex, h.length - g.removedFromIndex);
    sess.messages = g.nextHistory;
    syncSessionMeta(sess);
    var adapter = peekActiveAdapter();
    if (adapter && adapter.invalidateHistory) adapter.invalidateHistory();
    persistIfEnabled();
    renderAll();
    return runAssistantStreamForSession(sess.id);
  }

  function deleteSingleTurn(entry) {
    if (!ensureIdleForAction()) return Promise.resolve({ ok: false });
    var sess = activeSession();
    var h = sess.messages;
    var idx = -1;
    for (var i = 0; i < h.length; i++) {
      if (rowMap[i] && rowMap[i].root === entry.root) { idx = i; break; }
    }
    if (idx < 0) return Promise.resolve({ ok: false });
    var targetIndices = [idx];
    // Deleting a user message also removes its immediately following assistant answer so turns stay paired
    if (h[idx].role === 'user' && h[idx + 1] && h[idx + 1].role === 'assistant') targetIndices.push(idx + 1);
    var next = [];
    for (var j = 0; j < h.length; j++) if (targetIndices.indexOf(j) < 0) next.push(h[j]);
    removeDomRowsFrom(idx, targetIndices.length);
    sess.messages = next;
    syncSessionMeta(sess);
    var adapter = peekActiveAdapter();
    if (adapter && adapter.invalidateHistory) adapter.invalidateHistory();
    persistIfEnabled();
    renderAll();
    return Promise.resolve({ ok: true, removed: targetIndices.length });
  }

  /* ---------- Multi-session management ---------- */
  function switchSession(id) {
    if (!sessById(id)) return false;
    if (store.getState().phase === 'generating') stopChat();
    var adapter = adapters.builtin;
    if (adapter && adapter.invalidateHistory) adapter.invalidateHistory();
    store.setState({ activeSessionId: id, infoBanner: null, confirmSessionArmed: false });
    liveStreamingText = '';
    exactPromptTokens = null;
    renderSessionToDom();
    persistIfEnabled();
    renderAll();
    return true;
  }

  function createNewSession() {
    if (store.getState().phase === 'generating') stopChat();
    var cur = activeSession();
    // Reuse current empty session instead of piling up blank sessions
    if (cur.messages.length === 0) {
      els.pgInput.focus();
      return cur.id;
    }
    var ns = PG.createChatSession({});
    sessions.push(ns);
    var adapter = adapters.builtin;
    if (adapter && adapter.invalidateHistory) adapter.invalidateHistory();
    store.setState({ activeSessionId: ns.id, sessionCount: sessions.length, confirmSessionArmed: false, infoBanner: null });
    liveStreamingText = '';
    exactPromptTokens = null;
    renderSessionToDom();
    persistIfEnabled();
    renderAll();
    if (els.pgInput) els.pgInput.focus();
    return ns.id;
  }

  function performDeleteSession() {
    var s = store.getState();
    var id = s.activeSessionId;
    for (var i = 0; i < sessions.length; i++) {
      if (sessions[i].id === id) {
        sessions.splice(i, 1);
        break;
      }
    }
    if (!sessions.length) sessions.push(PG.createChatSession({}));
    var nextId = sessions[sessions.length - 1].id;
    var adapter = adapters.builtin;
    if (adapter && adapter.invalidateHistory) adapter.invalidateHistory();
    store.setState({ activeSessionId: nextId, sessionCount: sessions.length, confirmSessionArmed: false });
    liveStreamingText = '';
    exactPromptTokens = null;
    persistIfEnabled();
    renderSessionToDom();
    renderAll();
    return Promise.resolve({ ok: true });
  }

  function downloadTextFile(filename, text, mime) {
    try {
      var blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { try { URL.revokeObjectURL(url); } catch (_) {} }, 1500);
      return true;
    } catch (_) { return false; }
  }

  function exportMarkdownFile() {
    var md = PG.buildSessionMarkdown(activeSession());
    downloadTextFile('ollamax-chat-' + activeSession().id + '.md', md, 'text/markdown;charset=utf-8');
    store.setState({ infoBanner: { zh: '已导出当前会话为 Markdown 文件。', en: 'Exported current session as a Markdown file.' } });
    renderAll();
    return md;
  }

  function exportBundleJsonText() {
    return PG.serializeSessionsBundle(sessions, store.getState().activeSessionId);
  }

  function importBundleJson(text) {
    var parsed = PG.parseSessionsBundle(text);
    if (!parsed || !parsed.ok) {
      store.setState({
        infoBanner: { zh: '导入失败：备份文件格式不正确或已损坏（不会覆盖现有会话）。', en: 'Import failed: invalid or corrupted backup file (existing chats were not overwritten).' }
      });
      renderAll();
      return { ok: false };
    }
    var incoming = parsed.sessions || [];
    if (!incoming.length) {
      store.setState({ infoBanner: { zh: '备份文件中没有可导入的会话。', en: 'No sessions found in the backup file.' } });
      renderAll();
      return { ok: false };
    }
    // Merge with unique ids (rename colliding ids)
    var existingIds = {};
    sessions.forEach(function (s) { existingIds[s.id] = true; });
    incoming.forEach(function (s) {
      var sid = s.id;
      while (existingIds[sid]) sid = sid + '-' + Math.random().toString(36).slice(2, 6);
      s.id = sid;
      existingIds[sid] = true;
    });
    sessions = sessions.concat(incoming);
    var targetId = incoming[0].id;
    store.setState({ activeSessionId: targetId, sessionCount: sessions.length });
    persistIfEnabled();
    renderSessionToDom();
    store.setState({ infoBanner: { zh: '成功导入 ' + incoming.length + ' 个会话（已保留现有会话）。', en: 'Imported ' + incoming.length + ' session(s) alongside your existing chats.' } });
    renderAll();
    return { ok: true, count: incoming.length };
  }

  function renderSessionSelect() {
    var sel = els.pgSessionSelect;
    if (!sel) return;
    var s = store.getState();
    while (sel.firstChild) sel.removeChild(sel.firstChild);
    for (var i = 0; i < sessions.length; i++) {
      var sess = sessions[i];
      var opt = document.createElement('option');
      opt.value = sess.id;
      var label = sess.title || t('新对话', 'New chat');
      if (label.length > 22) label = label.slice(0, 22) + '…';
      opt.textContent = label;
      if (sess.id === s.activeSessionId) opt.selected = true;
      sel.appendChild(opt);
    }
  }

  /* ---------- File attachments (local only, zero upload) ---------- */
  function handleAttachFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    var added = 0;
    var chain = Promise.resolve();
    files.forEach(function (f) {
      chain = chain.then(function () {
        if (pendingAttachments.length >= MAX_ATTACH_FILES) return null;
        if (f.size > MAX_ATTACH_BYTES) {
          store.setState({
            infoBanner: {
              zh: '附件「' + f.name + '」超过 64 KB 上限，已跳过（防止小模型上下文溢出）。',
              en: 'Attachment "' + f.name + '" exceeds the 64 KB limit and was skipped to protect context budget.'
            }
          });
          renderAll();
          return null;
        }
        return f.text().then(function (text) {
          pendingAttachments.push({ name: String(f.name || 'file.txt'), size: f.size, content: String(text || '') });
          added += 1;
          stats.attachmentsAdded += 1;
        });
      });
    });
    return chain.then(function () {
      renderAttachChips();
      if (added > 0 && els.pgInput) els.pgInput.focus();
      return pendingAttachments.length;
    });
  }

  function renderAttachChips() {
    var wrap = els.pgAttachChips;
    if (!wrap) return;
    while (wrap.firstChild) wrap.removeChild(wrap.firstChild);
    wrap.hidden = pendingAttachments.length === 0;
    pendingAttachments.forEach(function (item, idx) {
      var chip = makeEl('span', 'pg-attach-chip');
      var name = makeEl('span', 'pg-attach-name', item.name + ' (' + Math.round(item.size / 102.4) / 10 + ' KB)');
      name.setAttribute('data-nolang', '');
      name.title = item.name;
      chip.appendChild(name);
      var rm = makeEl('button', 'pg-attach-rm', '×');
      rm.type = 'button';
      rm.setAttribute('data-nolang', '');
      setAriaBilingual(rm, '移除附件', 'Remove attachment');
      rm.addEventListener('click', function () {
        pendingAttachments.splice(idx, 1);
        renderAttachChips();
      });
      chip.appendChild(rm);
      wrap.appendChild(chip);
    });
  }

  function consumeAttachmentPrefix() {
    if (!pendingAttachments.length) return null;
    var parts = [];
    pendingAttachments.forEach(function (a) {
      parts.push('[Attachment: ' + a.name + ']\n```\n' + a.content + '\n```');
    });
    pendingAttachments = [];
    renderAttachChips();
    return parts.join('\n\n');
  }

  /* ---------- Context budget & exact tokenization ---------- */
  function buildEnrichedHistory(h) {
    return (h || []).filter(function (m) {
      return m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string';
    }).map(function (m) {
      var out = {
        role: m.role,
        content: (m.contextPrefix ? m.contextPrefix + '\n\n' : '') + m.content
      };
      if (m.role === 'assistant' && typeof m.kvRaw === 'string' && m.kvRaw) out.kvRaw = m.kvRaw;
      if (m.role === 'assistant' && typeof m.finishReason === 'string' && m.finishReason) out.finishReason = m.finishReason;
      return out;
    });
  }

  function updateContextMeter() {
    var s = store.getState();
    var ctxWin = PG.normalizeContextWindow(s.contextWindow);
    var msgs = activeMessages();
    var enriched = buildEnrichedHistory(msgs);
    var sys = effectiveSystemPrompt();
    var draftInput = els.pgInput ? els.pgInput.value : '';
    var budgetHistory = enriched.slice();
    if (draftInput && draftInput.trim()) budgetHistory.push({ role: 'user', content: draftInput.trim() });
    var exactForBudget = (exactPromptTokens !== null && draftInput && draftInput.trim()) ? exactPromptTokens : undefined;
    var budget = PG.computeContextBudget({
      history: budgetHistory,
      systemPrompt: sys,
      contextWindow: ctxWin,
      maxTokens: s.maxTokens,
      exactPromptTokens: exactForBudget
    });
    var pct = Math.max(0, Math.min(100, Math.round((budget.ratio || 0) * 100)));
    els.pgContextFill.style.width = pct + '%';
    els.pgContextFill.style.backgroundColor = pct >= 88 ? 'var(--pg-danger)' : (pct >= 70 ? 'var(--amber)' : 'var(--pg-ok)');
    var label = (budget.exact ? '' : '~') + (budget.totalUsed || budget.promptTokens || 0) + ' / ' + ctxWin + ' tok (' + pct + '%)';
    els.pgContextLabel.textContent = label;
    if (els.pgTokenSourceBadge) {
      els.pgTokenSourceBadge.hidden = false;
      setBilingual(els.pgTokenSourceBadge, budget.exact ? '精确分词' : '估算 Token', budget.exact ? 'Exact tokens' : 'Est. tokens');
    }
    syncKvBadge();
    return budget;
  }

  function scheduleExactTokenCount() {
    if (tokenizeTimer) clearTimeout(tokenizeTimer);
    tokenizeTimer = setTimeout(function () {
      exactPromptTokens = null;
      var s = store.getState();
      var draft = els.pgInput ? els.pgInput.value.trim() : '';
      if (!draft || s.mode !== 'webllm') { updateContextMeter(); return; }
      var adapter = peekActiveAdapter();
      if (!adapter || !adapter.isReady || !adapter.isReady() || typeof adapter.tokenize !== 'function') { updateContextMeter(); return; }
      Promise.resolve(adapter.tokenize(draft)).then(function (res) {
        var n = Array.isArray(res) ? res.length : (res && (res.length || (res.tokens && res.tokens.length))) || 0;
        if (n > 0 && els.pgInput && els.pgInput.value.trim() === draft) {
          exactPromptTokens = n;
          updateContextMeter();
        }
      }).catch(function () { updateContextMeter(); });
    }, 240);
  }

  /* ---------- Main chat turn loop ---------- */
  function buildModelContextMessages(historyArr) {
    var s = store.getState();
    var ctxWin = PG.normalizeContextWindow(s.contextWindow);
    var sys = effectiveSystemPrompt();
    var enriched = buildEnrichedHistory(historyArr);
    var plan = PG.planHistoryTrim({
      history: enriched,
      systemPrompt: sys,
      contextWindow: ctxWin,
      maxTokens: s.maxTokens
    });
    var isWllm = s.mode === 'webllm';
    var toCtxMsg = function (m) {
      var c = m.content;
      // WebLLM's internal conversation stores raw outputMessage (with <think> / empty-think prefix).
      // Sending the exact same string back on subsequent turns is what allows KV cache prefix reuse.
      if (isWllm && m.role === 'assistant' && typeof m.kvRaw === 'string' && m.kvRaw) c = m.kvRaw;
      return { role: m.role, content: c };
    };
    var kept = (plan && plan.kept) ? plan.kept.map(toCtxMsg) : enriched.map(toCtxMsg);
    while (kept.length > 1 && kept[0].role !== 'user') kept.shift();
    var dropped = (plan && plan.droppedTurns) || 0;
    if (dropped > 0) {
      setBilingual(els.pgContextNotice,
        '为保证上下文不溢出，本次请求已将最早 ' + dropped + ' 段对话移出模型上下文（聊天记录本身完整保留）。',
        dropped + ' earlier message(s) were left out of this request context to fit the window (full chat history is still preserved locally).');
      els.pgContextNotice.hidden = false;
    } else {
      els.pgContextNotice.hidden = true;
    }
    if (s.mode === 'builtin') return { messages: kept, systemPrompt: sys };
    var out = [];
    if (sys) out.push({ role: 'system', content: sys });
    return { messages: out.concat(kept), systemPrompt: sys };
  }

  function buildChatRequestParams(ctxInfo) {
    var s = store.getState();
    var sp = s.sampling || PG.DEFAULT_SAMPLING;
    var rf = PG.buildJsonResponseFormat(s.jsonMode, s.jsonCustomText);
    var responseFormat = rf && rf.ok ? rf.responseFormat : null;
    // Local OpenAI servers commonly accept { type: 'json_object' } but not WebLLM's stringified `schema` field.
    if (s.mode === 'localhttp' && responseFormat) responseFormat = { type: 'json_object' };

    return {
      messages: ctxInfo.messages,
      systemPrompt: ctxInfo.systemPrompt,
      temperature: sp.temperature,
      topP: sp.topP,
      repetitionPenalty: sp.repetitionPenalty,
      presencePenalty: sp.presencePenalty,
      seed: (sp.seed !== null && sp.seed !== undefined && sp.seed !== '') ? Number(sp.seed) : undefined,
      maxTokens: s.maxTokens,
      enableThinking: sp.enableThinking !== false,
      extraBody: { enable_thinking: sp.enableThinking !== false },
      responseFormat: responseFormat,
      modelName: els.pgLocalModelInput ? els.pgLocalModelInput.value.trim() : undefined,
      latencyBreakdown: !!s.latencyBreakdown
    };
  }

  function currentKvModelKey() {
    var s = store.getState();
    if (s.mode !== 'webllm') return s.mode || 'mode';
    try { return String(currentModelId() || s.modelFamilyKey || 'webllm') + ':' + (s.preferredVariant || 'auto'); } catch (_) {
      return String(s.modelFamilyKey || 'webllm');
    }
  }

  function extractNonSysForKv(messages) {
    var out = [];
    (messages || []).forEach(function (m) {
      if (m && (m.role === 'user' || m.role === 'assistant')) {
        out.push({ role: m.role, content: String(m.content || '') });
      }
    });
    return out;
  }

  function syncKvBadge() {
    if (!els.pgKvBadge) return;
    var s = store.getState();
    if (s.mode !== 'webllm') {
      els.pgKvBadge.hidden = true;
      return;
    }
    els.pgKvBadge.hidden = false;
    var plan = lastKvPlan;
    if (!plan) {
      els.pgKvBadge.className = 'pg-kv-badge';
      els.pgKvBadge.setAttribute('data-kv-state', 'idle');
      els.pgKvBadge.setAttribute('data-kv-reason', 'none');
      setBilingual(els.pgKvBadge, 'KV 缓存 · 待首轮', 'KV cache · cold');
      els.pgKvBadge.title = curLang() === 'en'
        ? 'First turn runs full prefill. Later turns reuse KV cache when history and finish reason allow.'
        : '首轮执行全量预填；后续轮次在上轮正常结束且历史连续时自动复用 KV 缓存。';
      return;
    }
    els.pgKvBadge.setAttribute('data-kv-reason', plan.reason || '');
    if (plan.reuse) {
      els.pgKvBadge.className = 'pg-kv-badge is-hit';
      els.pgKvBadge.setAttribute('data-kv-state', 'reuse');
      setBilingual(els.pgKvBadge, 'KV 缓存命中 · 免重算', 'KV cache hit · reused');
      var tipZh = '本轮复用了前面 ' + (plan.reusedCount || 0) + ' 条历史消息（共 ' + (plan.reusedChars || 0) + ' 字符）的 KV 计算结果，无需重新 prefill。';
      var tipEn = 'Reused KV cache for ' + (plan.reusedCount || 0) + ' prior message(s) (' + (plan.reusedChars || 0) + ' chars) — full context re-prefill skipped.';
      els.pgKvBadge.title = curLang() === 'en' ? tipEn : tipZh;
    } else {
      els.pgKvBadge.className = 'pg-kv-badge is-rebuild';
      els.pgKvBadge.setAttribute('data-kv-state', plan.reason === 'cold' ? 'cold' : 'rebuild');
      setBilingual(els.pgKvBadge, plan.labelZh, plan.labelEn);
      els.pgKvBadge.title = curLang() === 'en'
        ? 'Engine rebuilds KV cache for this turn (' + plan.reason + '). WebLLM resets KV when previous finish_reason is abort/length, or system/history differs.'
        : '本轮需重建 KV 缓存（原因：' + plan.reason + '）。WebLLM 在上轮中止/达到长度上限、系统提示词变化或历史变化时会重置 KV。';
    }
  }

  function sendText(text, opts) {
    opts = opts || {};
    var s = store.getState();
    if (s.phase === 'generating' || s.phase === 'loading') return Promise.resolve({ ok: false, reason: 'busy' });

    var value = (typeof text === 'string' ? text : (els.pgInput ? els.pgInput.value : '')).trim();
    if (!value) return Promise.resolve({ ok: false, reason: 'empty' });

    if (s.jsonMode === 'custom') {
      var jcheck = PG.buildJsonResponseFormat('custom', s.jsonCustomText || (els.pgJsonSchema ? els.pgJsonSchema.value : ''));
      if (!jcheck || !jcheck.ok) {
        store.setState({
          infoBanner: {
            zh: '自定义 JSON Schema 无效：' + (jcheck && jcheck.errorZh ? jcheck.errorZh : '格式错误') + '，请修正后再发送。',
            en: 'Custom JSON Schema is invalid: ' + (jcheck && jcheck.errorEn ? jcheck.errorEn : 'syntax error') + '. Fix it before sending.'
          }
        });
        renderAll();
        return Promise.resolve({ ok: false, reason: 'invalid-json-schema' });
      }
    }

    var sess = activeSession();
    var ctxPrefix = consumeAttachmentPrefix();
    var userMsg = { role: 'user', content: value, reasoning: '' };
    if (ctxPrefix) userMsg.contextPrefix = ctxPrefix;
    sess.messages.push(userMsg);
    syncSessionMeta(sess);

    if (els.pgInput && typeof text !== 'string') els.pgInput.value = '';
    if (els.pgInput && typeof text === 'string') els.pgInput.value = '';
    autoResizeInput();
    var sentEntry = appendUserBubble(value, userMsg);
    rowMap[sess.messages.length - 1] = { root: sentEntry.root, kind: 'user', entry: sentEntry };
    els.pgInfoBanner.hidden = true;
    store.setState({ infoBanner: null });
    persistIfEnabled();
    stats.sendCount += 1;

    // Auto-load model if not ready OR loaded model/context/mirror does not match current selection
    if (!selectedModelMatchesReady()) {
      store.setState({ infoBanner: { zh: '正在为你自动加载所选模型，完成后立即开始回答…', en: 'Loading the selected model automatically — your reply will start as soon as it is ready…' } });
      renderAll();
      return loadModel().then(function (r) {
        if (!r || !r.ok) return { ok: false, reason: 'load-failed' };
        store.setState({ infoBanner: null });
        renderAll();
        return runAssistantStreamForSession(sess.id, opts);
      });
    }
    return runAssistantStreamForSession(sess.id, opts);
  }

  function runAssistantStreamForSession(sessId, opts) {
    opts = opts || {};
    var sess = sessById(sessId);
    if (!sess) return Promise.resolve({ ok: false, reason: 'no-session' });

    var isViewingThisSession = function () { return store.getState().activeSessionId === sessId; };
    var adapter = activeAdapter();
    chatAbortCtrl = new window.AbortController();
    var abortedByUser = false;

    store.setState({ phase: 'generating', errorInfo: null });
    liveStreamingText = '';
    els.pgErrorLive.textContent = '';
    removeStreamErrorBoxes();
    renderAll();

    var turn = createAssistantShell(true);
    activeTurn = turn;
    if (isViewingThisSession()) {
      els.pgMessageList.appendChild(turn.root);
      rowMap[sess.messages.length] = { root: turn.root, kind: 'assistant', turn: turn };
      els.pgWelcome.hidden = true;
      scrollToBottom(true);
    }

    var ctxInfo = buildModelContextMessages(sess.messages);
    var params = buildChatRequestParams(ctxInfo);
    params.signal = chatAbortCtrl.signal;
    params.burstMode = !!opts.burstMode;

    var isWebLlmMode = store.getState().mode === 'webllm';
    var kvModelKey = currentKvModelKey();
    var prevConvRec = (webllmPrevConv && isWebLlmMode) ? webllmPrevConv.get(adapter) : null;
    var nonSysSent = extractNonSysForKv(params.messages);
    if (isWebLlmMode && typeof PG.planWebLlmKvReuse === 'function') {
      lastKvPlan = PG.planWebLlmKvReuse(prevConvRec || null, params.messages, { enabled: true, modelKey: kvModelKey });
      syncKvBadge();
    }

    var lastFlushAt = 0;
    var MIN_FLUSH_INTERVAL_MS = 45;
    var batcher = PG.createFrameBatcher(function flush() {
      lastFlushAt = Date.now();
      stats.domFlushes += 1;
      var jsonModeOn = store.getState().jsonMode !== 'off';
      if (turn.pendingThink) {
        turn.thinkTextNode.appendData(turn.pendingThink);
        turn.pendingThink = '';
      }
      if (turn.rawText.trim().length > 0 && !jsonModeOn) {
        turn.pendingPlain = '';
        renderLiveRichMarkdown(turn);
      } else if (turn.pendingPlain) {
        turn.textNode.appendData(turn.pendingPlain);
        turn.pendingPlain = '';
      }
      if (turn.rawReasoning || turn.rawText.length === 0) {
        syncThinkVisibility(turn);
      }
      turn.indicator.hidden = (turn.rawText.length > 0 || turn.rawReasoning.length > 0);
      if (turn.rawText.length > 0 && turn.think.open && !turn.userToggledThink) {
        turn.programmaticOpen = false;
        turn.think.open = false;
      }
      if (isViewingThisSession() && store.getState().autoScroll && els.pgMessages) {
        try { els.pgMessages.scrollTop = 100000000; } catch (_) {}
        if (els.pgScrollBottomBtn) els.pgScrollBottomBtn.hidden = true;
      }
    }, {
      requestAnimationFrame: function (cb) {
        var elapsed = Date.now() - lastFlushAt;
        var delay = elapsed >= MIN_FLUSH_INTERVAL_MS ? 0 : (MIN_FLUSH_INTERVAL_MS - elapsed);
        return window.setTimeout(function () {
          lastFlushAt = Date.now();
          cb(lastFlushAt);
        }, delay);
      },
      cancelAnimationFrame: function (id) { window.clearTimeout(id); }
    });

    params.onDelta = function (d) {
      if (!d) return;
      if (typeof d === 'string') d = { content: d, reasoning: '' };
      var dc = d.content ? String(d.content) : '';
      var dr = d.reasoning ? String(d.reasoning) : '';
      stats.deltaEvents += 1;
      if (dc) {
        turn.rawText += dc;
        if (store.getState().jsonMode !== 'off') turn.pendingPlain += dc;
        liveStreamingText = turn.rawText;
      }
      if (dr) {
        turn.rawReasoning += dr;
        turn.pendingThink += dr;
      }
      batcher.schedule(1);
    };

    var startTs = Date.now();
    return adapter.chat(params).then(function (res) {
      batcher.flushNow();
      batcher.cancel();
      var fullContent = turn.rawText || (res && res.text) || '';
      var fullReasoning = turn.rawReasoning || (res && res.reasoning) || '';
      var wasAborted = !!(res && res.aborted) || abortedByUser || (chatAbortCtrl && chatAbortCtrl.signal.aborted);

      if (wasAborted) {
        stats.aborts += 1;
        turn.stopped = true;
      }
      var assistantMsg = { role: 'assistant', content: fullContent, reasoning: fullReasoning };
      if (res && typeof res.kvRaw === 'string' && res.kvRaw && !wasAborted) assistantMsg.kvRaw = res.kvRaw;
      if (res && res.finishReason) assistantMsg.finishReason = res.finishReason;
      else if (wasAborted) assistantMsg.finishReason = 'abort';
      if (isWebLlmMode && webllmPrevConv) {
        // Engine's internal conversation appends the assistant outputMessage after this turn's input.
        var engineNonSys = nonSysSent.concat([{ role: 'assistant', content: assistantMsg.kvRaw || assistantMsg.content }]);
        webllmPrevConv.set(adapter, {
          modelKey: kvModelKey,
          systemPrompt: ctxInfo.systemPrompt || '',
          nonSystem: engineNonSys,
          finishReason: assistantMsg.finishReason || (wasAborted ? 'abort' : 'stop'),
          aborted: wasAborted
        });
      }
      if (fullContent.trim() || fullReasoning.trim() || wasAborted) {
        if (turn.textNode && !turn.textNode.data && fullContent) turn.textNode.data = fullContent;
        if (turn.thinkTextNode && !turn.thinkTextNode.data && fullReasoning) turn.thinkTextNode.data = fullReasoning;
        sess.messages.push(assistantMsg);
      } else if (turn.root && turn.root.parentNode) {
        turn.root.parentNode.removeChild(turn.root);
      }
      syncSessionMeta(sess);
      if (turn.root && turn.root.parentNode && (fullContent.trim() || fullReasoning.trim() || wasAborted)) {
        if (!turn.textNode.data && fullContent) turn.textNode.data = fullContent;
        finalizeAssistantVisuals(turn, fullContent, fullReasoning);
      }
      if (adapter.invalidateHistory && store.getState().mode === 'builtin' && (wasAborted || !fullContent)) {
        adapter.invalidateHistory();
      }
      liveStreamingText = '';
      activeTurn = null;
      exactPromptTokens = null;
      persistIfEnabled();
      store.setState({
        phase: 'ready',
        lastTps: (res && res.decodeTps) || (res && res.tokensPerSec) || 0,
        lastTtft: (res && res.ttftMs) || (res && res.engineTtftMs) || (Date.now() - startTs)
      });
      renderAll();
      updateContextMeter();
      return { ok: true, text: fullContent, aborted: wasAborted };
    }).catch(function (err) {
      // Retry at most once per user send: never loop endlessly reloading a broken session.
      return handleStreamFailure(err, !opts.__autoRetried);
    });

    function presentFinalStreamError(info, partialText, partialReasoning) {
      stats.errors += 1;
      removeStreamErrorBoxes();
      if (partialText.trim() || partialReasoning.trim()) {
        sess.messages.push({ role: 'assistant', content: partialText, reasoning: partialReasoning, finishReason: 'length' });
        if (turn.root && turn.root.parentNode) finalizeAssistantVisuals(turn, partialText, partialReasoning);
      } else if (turn.root && turn.root.parentNode) {
        turn.root.parentNode.removeChild(turn.root);
      }
      if (activeTurn === turn) activeTurn = null;
      liveStreamingText = '';
      store.setState({ phase: 'error', errorInfo: info });
      var em = errorMessageFor(info);
      setBilingual(els.pgErrorLive, em.zh, em.en);
      if (isViewingThisSession()) {
        var box = buildErrorBox(info);
        if (turn.root && turn.root.parentNode) {
          turn.root.appendChild(box);
        } else {
          els.pgMessageList.appendChild(box);
        }
      }
      syncSessionMeta(sess);
      persistIfEnabled();
      renderAll();
    }

    function handleStreamFailure(err, allowAutoRetry) {
      batcher.flushNow();
      batcher.cancel();
      var partialText = turn.rawText;
      var partialReasoning = turn.rawReasoning;
      var info = PG.normalizeGenerationError(err, { abortedByUser: abortedByUser, phase: 'generating' });
      var curSt = store.getState();
      var userCancelled = abortedByUser || (chatAbortCtrl && chatAbortCtrl.signal && chatAbortCtrl.signal.aborted);

      // Seamless self-heal: stale/disposed/ModelNotLoaded session -> auto rebuild from local cache & replay once.
      // Never push a duplicate user message (user message already exists in sess.messages).
      if (allowAutoRetry && isWebLlmMode && !curSt.isMock && info.kind !== 'abort' && !userCancelled &&
          isStaleLikeKind(info.kind) && !partialText.trim() && !partialReasoning.trim()) {
        if (turn.root && turn.root.parentNode) turn.root.parentNode.removeChild(turn.root);
        delete rowMap[sess.messages.length];
        if (activeTurn === turn) activeTurn = null;
        liveStreamingText = '';
        els.pgErrorLive.textContent = '';
        removeStreamErrorBoxes();
        if (webllmPrevConv) { try { webllmPrevConv.delete(adapter); } catch (_) {} }
        lastKvPlan = null;
        exactPromptTokens = null;
        stats.autoRecoveries = (stats.autoRecoveries || 0) + 1;
        var prevBanner = curSt.infoBanner;
        store.setState({
          phase: 'idle',
          errorInfo: null,
          infoBanner: {
            zh: '模型会话在后台被系统释放（权重仍缓存在本机）。正在自动重新加载并继续回答，无需重新下载…',
            en: 'Model session was released in the background (weights still cached locally). Auto-reloading and continuing your reply — no re-download needed…'
          }
        });
        renderAll();
        return recoverGpuSession({ silent: true }).then(function (r) {
          if (r && r.ok) {
            store.setState({ infoBanner: prevBanner || null, errorInfo: null });
            renderAll();
            return runAssistantStreamForSession(sess.id, Object.assign({}, opts, { __autoRetried: true }));
          }
          var finalInfo = (r && r.info) || info;
          presentFinalStreamError(finalInfo, partialText, partialReasoning);
          return { ok: false, error: finalInfo };
        });
      }

      if (isWebLlmMode && !curSt.isMock && info.kind !== 'abort' && isStaleLikeKind(info.kind)) {
        // Tear down broken engine & drop KV history cache so future turns never reuse a dead session
        if (webllmPrevConv) { try { webllmPrevConv.delete(adapter); } catch (_) {} }
        lastKvPlan = null;
        void teardownWebllmAdapter();
      } else if (isWebLlmMode && webllmPrevConv) {
        webllmPrevConv.set(adapter, {
          modelKey: kvModelKey,
          systemPrompt: ctxInfo.systemPrompt || '',
          nonSystem: nonSysSent,
          finishReason: info.kind === 'abort' ? 'abort' : 'length',
          aborted: true
        });
      }

      if (info.kind === 'abort') {
        stats.aborts += 1;
        if (partialText.trim() || partialReasoning.trim()) {
          sess.messages.push({ role: 'assistant', content: partialText, reasoning: partialReasoning, finishReason: 'abort' });
        }
        if (turn.root && turn.root.parentNode) finalizeAssistantVisuals(turn, partialText, partialReasoning);
        liveStreamingText = '';
        if (activeTurn === turn) activeTurn = null;
        store.setState({ phase: computeHasModelReady(store.getState()) ? 'ready' : 'idle' });
        syncSessionMeta(sess);
        persistIfEnabled();
        renderAll();
        return { ok: false, error: info };
      }

      presentFinalStreamError(info, partialText, partialReasoning);
      return { ok: false, error: info };
    }
  }

  function stopChat() {
    var s = store.getState();
    if (s.phase !== 'generating') return false;
    if (activeTurn) activeTurn.stopped = true;
    if (chatAbortCtrl) {
      try { chatAbortCtrl.abort(); } catch (_) {}
    }
    try {
      var adapter = peekActiveAdapter();
      if (adapter && typeof adapter.stop === 'function') adapter.stop();
      else if (adapter && typeof adapter.interrupt === 'function') adapter.interrupt();
    } catch (_) {}
    return true;
  }

  /* ---------- Mode / model / sampling setters ---------- */
  function setMode(m) {
    if (['webllm', 'localhttp', 'builtin'].indexOf(m) < 0) return false;
    var s = store.getState();
    if (s.mode === m) { renderAll(); return true; }
    if (s.phase === 'generating') stopChat();
    var nextPhase = 'idle';
    try {
      if (s.mode === 'webllm' && adapters.webllm && adapters.webllm.isReady()) nextPhase = 'idle';
    } catch (_) {}
    store.setState({
      mode: m, phase: nextPhase, progress: 0, errorInfo: null, infoBanner: null,
      confirmModelArmed: false, confirmClearArmed: false
    });
    renderAll();
    if (m === 'builtin') {
      // Local availability check only (zero network requests)
      Promise.resolve(ensureBuiltinAdapter().checkSupport()).then(function (info) {
        store.setState({ builtinSupport: info });
        renderBuiltinStatus(info, false);
      }).catch(function () {});
    }
    return true;
  }

  function setModelFamily(key) {
    var s = store.getState();
    var nk = PG.normalizeModelFamilyKey ? PG.normalizeModelFamilyKey(key) : key;
    var fam = PG.getModelFamily(nk);
    if (!fam || fam.key === s.modelFamilyKey) { renderAll(); return; }
    if (s.phase === 'generating') stopChat();
    loadTicketSeq += 1;
    exactPromptTokens = null;
    store.setState({ modelFamilyKey: fam.key, phase: 'idle', progress: 0, errorInfo: null });
    renderAll();
    if (!s.isMock) void teardownWebllmAdapter().then(function () { renderAll(); });
  }

  function setContextWindow(ctx) {
    var n = PG.normalizeContextWindow(ctx);
    var s0 = store.getState();
    if (n === s0.contextWindow) {
      store.setState({ contextWindow: n });
      renderAll();
      updateContextMeter();
      return;
    }
    if (s0.phase === 'generating') stopChat();
    store.setState({ contextWindow: n });
    if (adapters.webllm && !s0.isMock && s0.phase !== 'deleting') {
      // Context size is baked into KV cache at engine load time -> dispose old Worker & reload on next send.
      loadTicketSeq += 1;
      store.setState({ phase: 'idle', progress: 0, errorInfo: null });
      void teardownWebllmAdapter();
    }
    renderAll();
    updateContextMeter();
  }

  function applyPreferredVariant(k) {
    var key = ['auto', 'q4f16', 'q4f32'].indexOf(k) >= 0 ? k : 'auto';
    var s = store.getState();
    if (s.preferredVariant === key) { renderAll(); return; }
    if (s.phase === 'generating') stopChat();
    if (!s.isMock) loadTicketSeq += 1;
    store.setState({ preferredVariant: key, phase: s.isMock ? s.phase : 'idle', progress: s.isMock ? s.progress : 0, errorInfo: null });
    renderAll();
    if (!s.isMock) void teardownWebllmAdapter();
  }

  function applyHfMirror(k) {
    var key = PG.normalizeHfMirror(k);
    var s = store.getState();
    if (s.hfMirrorKey === key) { renderAll(); return; }
    if (s.phase === 'generating') stopChat();
    store.setState({ hfMirrorKey: key });
    if (!s.isMock && s.mode === 'webllm' && (s.phase === 'ready' || s.phase === 'generating')) {
      loadTicketSeq += 1;
      store.setState({
        phase: 'idle',
        progress: 0,
        infoBanner: { zh: '模型权重下载源已切换，下次加载将使用新源。', en: 'Weight download mirror updated; next load will use the new mirror.' }
      });
      void teardownWebllmAdapter();
    }
    renderAll();
  }

  function setSamplingField(field, value) {
    var s = store.getState();
    var next = PG.applySamplingField(field, value, s.sampling);
    applySamplingState(next);
    return next;
  }

  function applySamplingPreset(key) {
    var next = PG.applySamplingPreset(key, store.getState().sampling);
    applySamplingState(next);
    return next;
  }

  function applySamplingState(next) {
    store.setState({ sampling: Object.assign({}, next) });
    if (store.getState().mode === 'builtin' && adapters.builtin && adapters.builtin.invalidateHistory) {
      adapters.builtin.invalidateHistory();
    }
    renderSamplingControls();
    renderAll();
  }

  function syncSliderFill(el) {
    if (!el) return;
    var min = safeNumber(el.min, 0);
    var max = safeNumber(el.max, 1);
    var val = safeNumber(el.value, min);
    var pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
    pct = Math.max(0, Math.min(100, pct));
    el.style.background = 'linear-gradient(to right, var(--amber) 0%, var(--amber) ' + pct + '%, transparent ' + pct + '%, transparent 100%)';
  }

  function renderSamplingControls() {
    var s = store.getState();
    var sp = s.sampling || PG.DEFAULT_SAMPLING;

    var presets = rootEl.querySelectorAll('[data-pg-preset]');
    for (var i = 0; i < presets.length; i++) {
      var b = presets[i];
      var on = b.getAttribute('data-pg-preset') === sp.presetKey;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    }

    els.pgEnableThinking.checked = sp.enableThinking !== false;
    if (els.pgLatencyBreakdown) els.pgLatencyBreakdown.checked = !!s.latencyBreakdown;
    var pairs = [
      ['pgTemp', 'pgTempVal', sp.temperature, 2],
      ['pgTopP', 'pgTopPVal', sp.topP, 2],
      ['pgRepPen', 'pgRepPenVal', sp.repetitionPenalty, 2],
      ['pgPresPen', 'pgPresPenVal', sp.presencePenalty, 1]
    ];
    pairs.forEach(function (row) {
      var input = els[row[0]];
      var out = els[row[1]];
      if (input && document.activeElement !== input) input.value = String(row[2]);
      if (out) out.textContent = Number(row[2]).toFixed(row[3]);
      if (input) syncSliderFill(input);
    });
    if (els.pgSeedInput) {
      var seedStr = sp.seed === null || sp.seed === undefined ? '' : String(sp.seed);
      if (document.activeElement !== els.pgSeedInput || els.pgSeedInput.value !== seedStr) els.pgSeedInput.value = seedStr;
    }

    var san = PG.sanitizeSampling(sp, sp.enableThinking !== false);
    if (san && san.warnings && san.warnings.indexOf('greedy-thinking') >= 0) {
      els.pgSamplingWarn.hidden = false;
      setBilingual(els.pgSamplingWarn,
        '提示：思考模式下温度过低（<0.3）容易导致循环重复，Qwen 官方建议思考模式使用温度 0.6、TopP 0.95。',
        'Tip: temperature below 0.3 in thinking mode can cause repetition loops. Qwen officially recommends T=0.6 and TopP=0.95 for thinking.');
    } else {
      els.pgSamplingWarn.hidden = true;
    }

    if (els.pgJsonMode && els.pgJsonMode.value !== s.jsonMode) els.pgJsonMode.value = s.jsonMode;
    els.pgJsonCustomWrap.hidden = s.jsonMode !== 'custom';
    if (els.pgJsonSchema && document.activeElement !== els.pgJsonSchema) {
      if (els.pgJsonSchema.value !== s.jsonCustomText) els.pgJsonSchema.value = s.jsonCustomText;
    }
    if (s.jsonMode !== 'off') {
      var jr = PG.buildJsonResponseFormat(s.jsonMode, s.jsonCustomText);
      els.pgJsonHint.hidden = false;
      if (jr && jr.ok) {
        setBilingual(els.pgJsonHint,
          'JSON 约束已启用：引擎会使用约束解码保证输出可解析（WebLLM 使用 XGrammar）。',
          'JSON constraint enabled: constrained decoding guarantees valid JSON output (via XGrammar on WebLLM).');
      } else {
        setBilingual(els.pgJsonHint,
          'Schema 语法有误：' + ((jr && jr.errorZh) || '无法解析'),
          'Schema syntax error: ' + ((jr && jr.errorEn) || 'unparseable'));
      }
    } else {
      els.pgJsonHint.hidden = true;
    }
  }

  /* ---------- Rendering main UI ---------- */
  function renderGpuBox() {
    var s = store.getState();
    var box = els.pgGpuBox;
    var dot = els.pgGpuDot;
    box.className = 'pg-gpu-box';
    dot.className = 'pg-gpu-dot';
    els.pgSwitchLocalInline.hidden = true;

    if (s.supportChecked && s.support) {
      if (s.support.supported) {
        var f16 = s.support.hasShaderF16;
        box.classList.add(f16 ? 'is-ok' : 'is-warn');
        dot.classList.add(f16 ? 'is-ok' : 'is-warn');
        setBilingual(els.pgGpuTitle,
          f16 ? 'WebGPU 可用 · 支持 shader-f16' : 'WebGPU 可用 · 兼容模式 (shader-f32)',
          f16 ? 'WebGPU ready · shader-f16 supported' : 'WebGPU ready · f32 compatibility mode');
        setBilingual(els.pgGpuDetail,
          f16 ? '将自动优先选择更快的 q4f16 精度。' : '已自动为你回退到 q4f32 兼容精度（无需担心画质损失）。',
          f16 ? 'Fast q4f16 precision will be preferred automatically.' : 'Automatically using compatible q4f32 precision.');
      } else {
        box.classList.add('is-bad');
        dot.classList.add('is-bad');
        setBilingual(els.pgGpuTitle, '当前环境未启用 WebGPU', 'WebGPU not available');
        setBilingual(els.pgGpuDetail,
          '浏览器未开放 WebGPU。你仍可直连本地 Ollama / vLLM 端点，或试试 Chrome 内置 AI。',
          'WebGPU is unavailable here. Connect to a local Ollama / vLLM endpoint or try Chrome built-in AI instead.');
        els.pgSwitchLocalInline.hidden = false;
      }
    } else {
      setBilingual(els.pgGpuTitle, '正在检测显卡支持…', 'Checking WebGPU support…');
      setBilingual(els.pgGpuDetail, '本地检测，不会发起网络请求。', 'Checked locally with zero network requests.');
    }
  }

  function renderFamilyAndVariant() {
    var s = store.getState();
    var fam = currentFamily();
    var sel = currentVariant();
    var v = sel.variant || {};
    var ctxWin = PG.normalizeContextWindow(s.contextWindow);

    var famBtns = rootEl.querySelectorAll('[data-pg-family]');
    for (var i = 0; i < famBtns.length; i++) {
      var b = famBtns[i];
      var on = b.getAttribute('data-pg-family') === fam.key;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    if (els.pgMobileFamily && els.pgMobileFamily.value !== fam.key) els.pgMobileFamily.value = fam.key;

    var variantBtns = rootEl.querySelectorAll('[data-pg-variant]');
    for (var j = 0; j < variantBtns.length; j++) {
      var vb = variantBtns[j];
      var von = vb.getAttribute('data-pg-variant') === s.preferredVariant;
      vb.classList.toggle('is-active', von);
      vb.setAttribute('aria-pressed', von ? 'true' : 'false');
    }

    var dlMB = v.approxDownloadMB || Math.round((v.weightsBytes || 0) / (1024 * 1024));
    els.pgSpecWeights.textContent = dlMB >= 1024 ? (dlMB / 1024).toFixed(2) + ' GB' : dlMB + ' MB';
    els.pgSpecCtx.textContent = ctxWin >= 1024 ? (ctxWin / 1024) + 'K' : String(ctxWin);
    if (els.pgContextWindow && els.pgContextWindow.value !== String(ctxWin)) els.pgContextWindow.value = String(ctxWin);

    var vram = PG.estimateVramBreakdown(v, fam, ctxWin);
    els.pgSpecVram.textContent = (vram.totalGB || (vram.totalMiB / 1024)).toFixed(2) + ' GB';

    // VRAM stacked bar scaled to ~8GB reference ceiling (honest relative proportions)
    var refMiB = 8192;
    var wPct = Math.max(2, Math.min(100, (vram.weightsMiB / refMiB) * 100));
    var kPct = Math.max(0.5, Math.min(100 - wPct, (vram.kvMiB / refMiB) * 100));
    els.pgVramWeightsBar.style.width = wPct + '%';
    els.pgVramKvBar.style.width = kPct + '%';

    var fit = PG.evaluateModelFit(v, fam, {
      supported: s.support ? s.support.supported !== false : true,
      isMobile: isMobileDevice(),
      hasShaderF16: s.support ? s.support.hasShaderF16 !== false : true,
      contextWindow: ctxWin
    });
    els.pgFitLabel.className = 'pg-fit-pill fit-' + (fit.level || 'easy');
    setBilingual(els.pgFitLabel, fit.labelZh || '轻松运行', fit.labelEn || 'Easy fit');
    setBilingual(els.pgFitAdvice, fit.adviceZh || '', fit.adviceEn || '');

    var mirrorNames = { modelscope: t('魔搭 ModelScope', 'ModelScope'), mirror: 'hf-mirror', official: 'Hugging Face' };
    var keyLabel = sel.key === 'q4f32' ? 'q4f32' : 'q4f16';
    var vramDetail = (curLang() === 'en' ? 'Weights ' : '权重 ') + Math.round(vram.weightsMiB) + ' MiB + KV ' + Math.round(vram.kvMiB) + ' MiB ≈ ' + (vram.totalGB || 0).toFixed(2) + ' GB';
    var reasonZh = '当前精度 ' + keyLabel + '（' + sel.modelId + '）· 权重源：' + mirrorNames[s.hfMirrorKey] + ' · ' + vramDetail + '（含上下文 ' + ctxWin + ' KV 显存）。';
    var reasonEn = 'Precision ' + keyLabel + ' (' + sel.modelId + ') · Source: ' + mirrorNames[s.hfMirrorKey] + ' · ' + vramDetail + ' (includes KV cache for ' + ctxWin + ' tokens).';
    if (sel.reason === 'auto-f32-compat') {
      reasonZh = '你的显卡不支持 shader-f16，已自动回退 q4f32 兼容精度。' + reasonZh;
      reasonEn = 'Your GPU lacks shader-f16, so q4f32 compatibility precision is selected. ' + reasonEn;
    } else if (s.preferredVariant === 'auto') {
      reasonZh = '已根据显卡能力自动选择 ' + keyLabel + '。' + reasonZh;
      reasonEn = 'Auto-selected ' + keyLabel + ' for your GPU. ' + reasonEn;
    }
    setBilingual(els.pgVariantReason, reasonZh, reasonEn);

    var hfBtns = rootEl.querySelectorAll('[data-pg-hfmirror]');
    for (var h = 0; h < hfBtns.length; h++) {
      var hon = hfBtns[h].getAttribute('data-pg-hfmirror') === s.hfMirrorKey;
      hfBtns[h].classList.toggle('is-active', hon);
      hfBtns[h].setAttribute('aria-pressed', hon ? 'true' : 'false');
    }
    var wmBtns = rootEl.querySelectorAll('[data-pg-wasmirror]');
    for (var w = 0; w < wmBtns.length; w++) {
      var won = wmBtns[w].getAttribute('data-pg-wasmirror') === s.wasmMirrorKey;
      wmBtns[w].classList.toggle('is-active', won);
      wmBtns[w].setAttribute('aria-pressed', won ? 'true' : 'false');
    }
  }

  function renderCacheBadge() {
    var s = store.getState();
    var mid = currentModelId();
    var cached = !!s.cachedMap[mid];
    els.pgCacheBadge.hidden = !cached || (s.mode !== 'webllm' && !s.isMock);
    if (cached) {
      els.pgCacheBadge.classList.add('is-cached');
      if (s.isMock) setBilingual(els.pgCacheBadge, 'Mock 就绪（未写缓存）', 'Mock ready (no weights cached)');
      else setBilingual(els.pgCacheBadge, '已缓存于本机', 'Cached locally');
    } else {
      els.pgCacheBadge.classList.remove('is-cached');
    }
  }

  function renderProgress() {
    var s = store.getState();
    var loading = s.phase === 'loading' && !(s.mode === 'localhttp' && !s.isMock);
    els.pgProgressBox.hidden = !loading;
    if (!loading) return;
    var pct = Math.max(0, Math.min(100, Math.round((s.progress || 0) * 100)));
    els.pgProgressPct.textContent = pct + '%';
    els.pgProgressFill.style.width = pct + '%';
    els.pgProgressBar.setAttribute('aria-valuenow', String(pct));
    els.pgProgressText.textContent = s.progressText || (s.mode === 'builtin' ? 'Initializing Chrome built-in model…' : 'Loading…');
    els.pgSkeleton.hidden = !loading;
  }

  function renderDangerButtons() {
    var s = store.getState();
    // Model delete
    var mArmed = s.confirmModelArmed;
    els.pgDeleteModelBtn.classList.toggle('is-confirm', mArmed);
    setBilingual(els.pgDeleteModelText, mArmed ? '再点一次确认删除权重' : '删除模型权重', mArmed ? 'Click again to confirm' : 'Delete weights');
    // Clear chat
    var cArmed = s.confirmClearArmed;
    els.pgClearChatBtn.classList.toggle('is-confirm', cArmed);
    setBilingual(els.pgClearChatText, cArmed ? '再点一次确认清空（不可撤销）' : '清空当前会话记录', cArmed ? 'Click again to clear (irreversible)' : 'Clear current chat');
    // Delete session
    if (els.pgDeleteSessionBtn) {
      els.pgDeleteSessionBtn.classList.toggle('is-confirm', s.confirmSessionArmed);
      setBilingual(els.pgDeleteSessionText, s.confirmSessionArmed ? '确认删除会话？' : '删除此会话', s.confirmSessionArmed ? 'Confirm delete?' : 'Delete session');
    }
  }

  function renderAll() {
    var s = store.getState();
    var mode = s.mode;

    els.pgModeWebgpu.classList.toggle('is-active', mode === 'webllm');
    els.pgModeWebgpu.setAttribute('aria-pressed', mode === 'webllm' ? 'true' : 'false');
    els.pgModeLocal.classList.toggle('is-active', mode === 'localhttp');
    els.pgModeLocal.setAttribute('aria-pressed', mode === 'localhttp' ? 'true' : 'false');
    els.pgModeBuiltin.classList.toggle('is-active', mode === 'builtin');
    els.pgModeBuiltin.setAttribute('aria-pressed', mode === 'builtin' ? 'true' : 'false');

    els.pgWebgpuPanel.hidden = mode !== 'webllm';
    els.pgLocalPanel.hidden = mode !== 'localhttp';
    els.pgBuiltinPanel.hidden = mode !== 'builtin';
    els.pgSharedLoadCard.hidden = mode === 'localhttp';
    els.pgCheckCacheBtn.hidden = mode === 'builtin';

    if (mode === 'webllm') {
      setBilingual(els.pgModeNote,
        'WebGPU 直接调用本机显卡推理，Qwen3 权重从国内镜像下载后保存在浏览器缓存，对话绝不上传云端。',
        'WebGPU runs Qwen3 directly on your GPU. Weights download from fast mirrors into browser cache; prompts never touch a cloud server.');
    } else if (mode === 'localhttp') {
      setBilingual(els.pgModeNote,
        '直连你本机或局域网运行的 Ollama / vLLM / LM Studio（OpenAI 兼容接口），浏览器直接发请求，不经任何中转服务器。',
        'Connect directly to Ollama / vLLM / LM Studio on your machine or LAN via OpenAI-compatible HTTP. Browser talks straight to it.');
    } else {
      setBilingual(els.pgModeNote,
        '调用 Chrome 内置 Prompt API（Gemini Nano）。模型权重由浏览器自带管理，本页不下载权重文件，聊天完全在设备端完成。',
        'Uses Chrome\'s built-in Prompt API (Gemini Nano). Weights are managed by the browser itself — this page downloads zero weights and runs 100% on-device.');
    }

    // Status pill (honest: reflects real engine liveness, never claims ready on a stale/disposed session)
    var hasModelReady = computeHasModelReady(s);
    var statusClass = 'st-idle';
    var zhText = '模型未加载', enText = 'Model not loaded';
    if (s.phase === 'loading') {
      statusClass = 'st-loading'; zhText = '模型加载中…'; enText = 'Loading model…';
    } else if (s.phase === 'generating') {
      statusClass = 'st-generating'; zhText = '正在本地生成…'; enText = 'Generating locally…';
    } else if (hasModelReady) {
      statusClass = 'st-ready';
      var famShort = s.isMock ? 'Mock 引擎' : (mode === 'builtin' ? 'Gemini Nano (内置)' : (mode === 'localhttp' ? currentModelId() : currentFamily().paramsLabel + ' 已就绪'));
      var famShortEn = s.isMock ? 'Mock engine' : (mode === 'builtin' ? 'Built-in Gemini Nano' : (mode === 'localhttp' ? currentModelId() : currentFamily().paramsLabel + ' ready'));
      zhText = famShort; enText = famShortEn;
    } else if (s.phase === 'error') {
      if (isStaleLikeKind(s.errorInfo && s.errorInfo.kind)) {
        statusClass = 'st-idle'; zhText = '模型已释放 · 待重载'; enText = 'Session released · Reload';
      } else {
        statusClass = 'st-error'; zhText = '加载/运行出错'; enText = 'Engine error';
      }
    } else if (s.phase === 'deleting') {
      statusClass = 'st-deleting'; zhText = '正在清理缓存…'; enText = 'Clearing cache…';
    }
    els.pgStatusDot.className = 'pg-status-dot ' + statusClass;
    setBilingual(els.pgStatusText, zhText, enText);

    // Load / Unload buttons
    var showLoadBtn = !hasModelReady || s.phase === 'loading';
    els.pgLoadBtn.hidden = !showLoadBtn;
    els.pgUnloadBtn.hidden = !hasModelReady;
    els.pgLoadBtn.disabled = s.phase === 'loading' || s.phase === 'deleting';
    var weightsCached = mode !== 'builtin' && !!s.cachedMap[currentModelId()];
    var loadZh = mode === 'builtin' ? '加载内置模型（免权重下载）' : (weightsCached ? '从本机缓存加载模型（免下载）' : '下载并加载模型');
    var loadEn = mode === 'builtin' ? 'Load built-in model (no download)' : (weightsCached ? 'Load from local cache (no download)' : 'Download & load model');
    setBilingual(els.pgLoadBtnText, loadZh, loadEn);

    // Mobile load button mirrors state
    if (els.pgMobileLoadBtn) {
      els.pgMobileLoadBtn.disabled = s.phase === 'loading' || s.phase === 'deleting';
      if (hasModelReady) setBilingual(els.pgMobileLoadBtn, '已就绪 · 开聊', 'Ready · Chat');
      else if (s.phase === 'loading') setBilingual(els.pgMobileLoadBtn, '加载中 ' + Math.round((s.progress || 0) * 100) + '%', 'Loading ' + Math.round((s.progress || 0) * 100) + '%');
      else setBilingual(els.pgMobileLoadBtn, mode === 'webllm' ? '加载模型' : '连接模型', mode === 'webllm' ? 'Load model' : 'Connect');
    }

    els.pgMockBadge.hidden = !s.isMock;
    renderGpuBox();
    renderFamilyAndVariant();
    renderCacheBadge();
    renderProgress();
    renderDangerButtons();
    renderSamplingControls();
    renderSessionSelect();
    renderBuiltinStatus(s.builtinSupport, false);

    // Info banner
    if (s.infoBanner) {
      els.pgInfoBanner.hidden = false;
      setBilingual(els.pgInfoBanner, s.infoBanner.zh, s.infoBanner.en);
    } else {
      els.pgInfoBanner.hidden = true;
    }

    // Error banner in info area when in error state without stream bubble
    if (s.phase === 'error' && s.errorInfo && !s.infoBanner) {
      els.pgInfoBanner.hidden = false;
      var em = errorMessageFor(s.errorInfo);
      setBilingual(els.pgInfoBanner, em.zh, em.en);
    }

    // Composer & send button
    var busyGen = s.phase === 'generating';
    els.pgSendBtn.classList.toggle('is-stop', busyGen);
    els.pgSendIco.toggleAttribute('hidden', busyGen);
    els.pgStopIco.toggleAttribute('hidden', !busyGen);
    setAriaBilingual(els.pgSendBtn, busyGen ? '停止生成' : '发送消息', busyGen ? 'Stop generation' : 'Send message');
    els.pgPersistChat.checked = s.persistChat;

    // Metrics strip
    var tps = s.lastTps ? Number(s.lastTps).toFixed(1) : '0.0';
    var ttft = s.lastTtft ? Math.round(s.lastTtft) + 'ms' : '—';
    els.pgMetrics.textContent = (mode === 'builtin' ? 'On-device' : (mode === 'localhttp' ? 'Local HTTP' : 'WebGPU')) + ' · ' + ttft + ' · ' + tps + ' tok/s';

    // Live error refresh for lang changes
    for (var i = 0; i < liveErrorBoxes.length; i++) {
      var le = liveErrorBoxes[i];
      if (le.el && le.el.parentNode) le.el.textContent = curLang() === 'en' ? le.en : le.zh;
    }

    // Mobile layout visibility (desktop always shows both rail & stage!)
    syncFsToggleLabel();
    syncQuickControls();
    syncScrollFade();
    applyMobileTabVisibility();
    syncKvBadge();
  }

  function applyMobileTabVisibility() { /* Rail and stage stay in normal flow on all viewports */ }

  function autoResizeInput() {
    var ta = els.pgInput;
    if (!ta) return;
    var maxH = fsChat ? 220 : 156;
    var minH = fsChat ? 60 : 52;
    ta.style.height = 'auto';
    ta.style.height = Math.min(maxH, Math.max(minH, ta.scrollHeight)) + 'px';
  }

  function syncFsToggleLabel() {
    if (!els.pgFsToggleBtn || !els.pgFsToggleText) return;
    els.pgFsToggleBtn.setAttribute('aria-pressed', fsChat ? 'true' : 'false');
    setBilingual(els.pgFsToggleText, fsChat ? '退出全屏' : '全屏对话', fsChat ? 'Exit fullscreen' : 'Fullscreen');
    els.pgFsToggleBtn.setAttribute('data-title-zh', fsChat ? '退出全屏对话（快捷键 Esc）' : '进入全屏对话（Esc 退出）');
    els.pgFsToggleBtn.setAttribute('data-title-en', fsChat ? 'Exit fullscreen chat (Esc)' : 'Enter fullscreen chat (Esc to exit)');
    els.pgFsToggleBtn.setAttribute('title', curLang() === 'en'
      ? (fsChat ? 'Exit fullscreen chat (Esc)' : 'Enter fullscreen chat (Esc to exit)')
      : (fsChat ? '退出全屏对话（快捷键 Esc）' : '进入全屏对话（Esc 退出）'));
  }

  function setFullscreenChat(on) {
    var next = !!on;
    if (fsChat === next) { syncFsToggleLabel(); return fsChat; }
    fsChat = next;
    closeQuickMenu();
    if (document.body) document.body.classList.toggle('pg-fs-lock', fsChat);
    if (stageEl) stageEl.classList.toggle('pg-fs', fsChat);
    rootEl.classList.toggle('pg-fs-active', fsChat);
    syncFsToggleLabel();
    autoResizeInput();
    updateContextMeter();
    syncScrollFade();
    if (fsChat) {
      if (els.pgInput) { try { els.pgInput.focus({ preventScroll: true }); } catch (_) { els.pgInput.focus(); } }
      if (store.getState().autoScroll !== false) scrollToBottom(true);
    } else if (els.pgFsToggleBtn) {
      try { els.pgFsToggleBtn.focus({ preventScroll: true }); } catch (_) {}
    }
    return fsChat;
  }

  function closeQuickMenu() {
    if (!quickMenuOpen) return;
    quickMenuOpen = false;
    if (els.pgQuickMenu) els.pgQuickMenu.hidden = true;
    if (els.pgQuickModelBtn) els.pgQuickModelBtn.setAttribute('aria-expanded', 'false');
  }

  function toggleQuickMenu(force) {
    var next = typeof force === 'boolean' ? force : !quickMenuOpen;
    quickMenuOpen = next;
    if (els.pgQuickMenu) els.pgQuickMenu.hidden = !next;
    if (els.pgQuickModelBtn) els.pgQuickModelBtn.setAttribute('aria-expanded', next ? 'true' : 'false');
    syncQuickControls();
    return quickMenuOpen;
  }

  function syncScrollFade() {
    var m = els.pgMessages;
    if (!m) return;
    m.classList.toggle('pg-can-scroll', m.scrollHeight > m.clientHeight + 8);
  }

  function pulseCard(el) {
    var card = el && (el.closest('.pg-card') || el);
    if (!card || !card.classList) return;
    card.classList.remove('pg-flash');
    try { void card.offsetWidth; } catch (_) {}
    card.classList.add('pg-flash');
    setTimeout(function () { if (card.classList) card.classList.remove('pg-flash'); }, 1200);
  }

  function syncQuickControls() {
    var s = store.getState();
    var narrowBar = (window.innerWidth || 1280) <= 380;
    var famLabels = { 'qwen3-0.6b': 'Qwen3 0.6B', 'qwen3-1.7b': 'Qwen3 1.7B', 'qwen3-4b': 'Qwen3 4B' };
    var famShort = { 'qwen3-0.6b': '0.6B', 'qwen3-1.7b': '1.7B', 'qwen3-4b': '4B' };
    if (els.pgQuickModelLabel) els.pgQuickModelLabel.textContent = (narrowBar ? (famShort[s.modelFamilyKey] || '0.6B') : (famLabels[s.modelFamilyKey] || 'Qwen3'));
    if (els.pgFsModelHint) {
      els.pgFsModelHint.textContent = s.mode === 'localhttp' ? 'Local HTTP' : (s.mode === 'builtin' ? 'Built-in AI' : (famLabels[s.modelFamilyKey] || 'Qwen3'));
    }

    var qf = rootEl.querySelectorAll('[data-pg-qfam]');
    for (var i = 0; i < qf.length; i++) {
      var onFam = qf[i].getAttribute('data-pg-qfam') === s.modelFamilyKey;
      qf[i].classList.toggle('is-active', onFam);
      qf[i].setAttribute('aria-pressed', onFam ? 'true' : 'false');
    }
    var qm = rootEl.querySelectorAll('[data-pg-qmode]');
    for (var j = 0; j < qm.length; j++) {
      var onMode = qm[j].getAttribute('data-pg-qmode') === s.mode;
      qm[j].classList.toggle('is-active', onMode);
      qm[j].setAttribute('aria-pressed', onMode ? 'true' : 'false');
    }

    var thinkOn = !(s.sampling && s.sampling.enableThinking === false);
    if (els.pgQuickThinkBtn) {
      els.pgQuickThinkBtn.setAttribute('aria-pressed', thinkOn ? 'true' : 'false');
      els.pgQuickThinkBtn.classList.toggle('is-active', thinkOn);
    }
    setBilingual(els.pgQuickThinkLabel, (narrowBar ? '思考' : (thinkOn ? '思考 · 开' : '思考 · 关')), (narrowBar ? 'Think' : (thinkOn ? 'Think · on' : 'Think · off')));

    if (els.pgShelfSlotLabel) {
      if (s.mode === 'localhttp') setBilingual(els.pgShelfSlotLabel, '引擎槽位 · 本地 OpenAI 端点', 'Engine slot · Local OpenAI API');
      else if (s.mode === 'builtin') setBilingual(els.pgShelfSlotLabel, '引擎槽位 · Chrome 内置 AI', 'Engine slot · Chrome Built-in AI');
      else setBilingual(els.pgShelfSlotLabel, '引擎槽位 · WebGPU 显卡直跑', 'Engine slot · WebGPU GPU');
    }

    if (els.pgSendBtn) {
      var busy = s.phase === 'generating';
      var emptyInput = !(els.pgInput && (els.pgInput.value || '').trim());
      els.pgSendBtn.classList.toggle('is-empty', !busy && emptyInput);
    }
  }

  function scrollToBottom(force) {
    var m = els.pgMessages;
    if (!m) return;
    if (force || store.getState().autoScroll) {
      m.scrollTop = m.scrollHeight;
      els.pgScrollBottomBtn.hidden = true;
      store.setState({ autoScroll: true });
    }
  }

  function updateRemoteWarn() {
    var raw = els.pgEndpointInput ? els.pgEndpointInput.value.trim() : '';
    var show = false;
    try {
      var u = new window.URL(raw);
      if (u.protocol === 'http:' || u.protocol === 'https:') {
        var h = u.hostname.toLowerCase();
        var isLocal = h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]' || h === '0.0.0.0';
        show = !isLocal;
      }
    } catch (_) { show = false; }
    els.pgRemoteWarn.hidden = !show;
  }

  /* ---------- Wiring events ---------- */
  els.pgModeWebgpu.addEventListener('click', function () { setMode('webllm'); });
  els.pgModeLocal.addEventListener('click', function () { setMode('localhttp'); });
  els.pgModeBuiltin.addEventListener('click', function () { setMode('builtin'); });
  els.pgSwitchLocalInline.addEventListener('click', function () { setMode('localhttp'); });

  Array.prototype.forEach.call(rootEl.querySelectorAll('[data-pg-family]'), function (b) {
    b.addEventListener('click', function () { setModelFamily(b.getAttribute('data-pg-family')); });
  });
  Array.prototype.forEach.call(rootEl.querySelectorAll('[data-pg-variant]'), function (b) {
    b.addEventListener('click', function () {
      applyPreferredVariant(b.getAttribute('data-pg-variant') || 'auto');
    });
  });
  Array.prototype.forEach.call(rootEl.querySelectorAll('[data-pg-hfmirror]'), function (b) {
    b.addEventListener('click', function () {
      applyHfMirror(b.getAttribute('data-pg-hfmirror'));
    });
  });
  Array.prototype.forEach.call(rootEl.querySelectorAll('[data-pg-wasmirror]'), function (b) {
    b.addEventListener('click', function () {
      store.setState({ wasmMirrorKey: PG.normalizeWasmMirror(b.getAttribute('data-pg-wasmirror')) });
      renderAll();
    });
  });
  Array.prototype.forEach.call(rootEl.querySelectorAll('[data-pg-preset]'), function (b) {
    b.addEventListener('click', function () { applySamplingPreset(b.getAttribute('data-pg-preset')); });
  });
  Array.prototype.forEach.call(rootEl.querySelectorAll('[data-pg-prompt-zh]'), function (b) {
    b.addEventListener('click', function () {
      var text = curLang() === 'en' ? (b.getAttribute('data-pg-prompt-en') || '') : (b.getAttribute('data-pg-prompt-zh') || '');
      void sendText(text);
    });
  });

  els.pgLoadBtn.addEventListener('click', function () { void loadModel(); });
  els.pgUnloadBtn.addEventListener('click', function () { void unloadModel(); });
  els.pgCancelLoadBtn.addEventListener('click', function () { abortLoad(true); });
  els.pgConnectLocalBtn.addEventListener('click', function () { void connectLocal(); });
  if (els.pgFetchLocalModelsBtn) els.pgFetchLocalModelsBtn.addEventListener('click', function () { void fetchLocalModelsList(); });
  if (els.pgBuiltinCheckBtn) els.pgBuiltinCheckBtn.addEventListener('click', function () { void checkBuiltinSupportExplicit(true); });
  els.pgCheckCacheBtn.addEventListener('click', function () { void checkCacheExplicitly(); });
  els.pgDeleteModelBtn.addEventListener('click', function () { void twoStageConfirm('model', performDeleteModel); });
  els.pgClearChatBtn.addEventListener('click', function () { void twoStageConfirm('clear', performClearChat); });
  if (els.pgDeleteSessionBtn) els.pgDeleteSessionBtn.addEventListener('click', function () { void twoStageConfirm('session', performDeleteSession); });

  els.pgEndpointInput.addEventListener('input', updateRemoteWarn);
  els.pgEndpointInput.addEventListener('change', updateRemoteWarn);

  els.pgContextWindow.addEventListener('change', function () {
    setContextWindow(parseInt(els.pgContextWindow.value, 10));
  });

  els.pgPersistChat.addEventListener('change', function () {
    var on = !!els.pgPersistChat.checked;
    store.setState({ persistChat: on });
    if (on) {
      lsSetRaw(PERSIST_PREF_KEY, '1');
      persistIfEnabled();
    } else {
      lsDel(PERSIST_PREF_KEY);
      lsDel(CHAT_STORAGE_KEY);
      lsDel(SESSIONS_KEY);
    }
    renderAll();
  });

  els.pgMaxTokens.addEventListener('change', function () {
    var n = parseInt(els.pgMaxTokens.value, 10);
    if (!isNaN(n) && n >= 64 && n <= 4096) {
      store.setState({ maxTokens: n });
    } else {
      els.pgMaxTokens.value = String(store.getState().maxTokens);
    }
    updateContextMeter();
  });

  // Sampling sliders & controls
  els.pgEnableThinking.addEventListener('change', function () {
    setSamplingField('enableThinking', !!els.pgEnableThinking.checked);
  });
  if (els.pgLatencyBreakdown) {
    els.pgLatencyBreakdown.addEventListener('change', function () {
      store.setState({ latencyBreakdown: !!els.pgLatencyBreakdown.checked });
    });
  }
  [['pgTemp', 'temperature'], ['pgTopP', 'topP'], ['pgRepPen', 'repetitionPenalty'], ['pgPresPen', 'presencePenalty']].forEach(function (pair) {
    els[pair[0]].addEventListener('input', function () {
      setSamplingField(pair[1], els[pair[0]].value);
    });
  });
  els.pgSeedInput.addEventListener('input', function () {
    setSamplingField('seed', els.pgSeedInput.value);
  });
  els.pgJsonMode.addEventListener('change', function () {
    store.setState({ jsonMode: els.pgJsonMode.value || 'off' });
    renderSamplingControls();
  });
  els.pgJsonSchema.addEventListener('input', function () {
    store.setState({ jsonCustomText: els.pgJsonSchema.value });
    renderSamplingControls();
  });
  els.pgSystemPrompt.addEventListener('input', function () {
    store.setState({ systemPrompt: els.pgSystemPrompt.value });
    if (adapters.builtin && adapters.builtin.invalidateHistory) adapters.builtin.invalidateHistory();
    updateContextMeter();
  });

  // Sessions & import/export
  els.pgSessionSelect.addEventListener('change', function () { switchSession(els.pgSessionSelect.value); });
  els.pgNewChatBtn.addEventListener('click', function () { createNewSession(); });
  els.pgExportMdBtn.addEventListener('click', function () { exportMarkdownFile(); });
  els.pgExportJsonBtn.addEventListener('click', function () {
    downloadTextFile('ollamax-sessions-backup.json', exportBundleJsonText(), 'application/json;charset=utf-8');
    store.setState({ infoBanner: { zh: '已导出全部会话的 JSON 备份文件。', en: 'Exported JSON backup of all sessions.' } });
    renderAll();
  });
  els.pgImportBtn.addEventListener('click', function () { if (els.pgImportFileInput) els.pgImportFileInput.click(); });
  els.pgImportFileInput.addEventListener('change', function () {
    var f = els.pgImportFileInput.files && els.pgImportFileInput.files[0];
    if (!f) return;
    f.text().then(function (txt) { importBundleJson(txt); }).catch(function () {
      store.setState({ infoBanner: { zh: '读取备份文件失败。', en: 'Failed to read backup file.' } });
      renderAll();
    });
    els.pgImportFileInput.value = '';
  });

  // Attachments
  els.pgAttachBtn.addEventListener('click', function () { if (els.pgAttachInput) els.pgAttachInput.click(); });
  els.pgAttachInput.addEventListener('change', function () {
    void handleAttachFiles(els.pgAttachInput.files);
    els.pgAttachInput.value = '';
  });

  // Mobile quick bar
  if (els.pgMobileFamily) els.pgMobileFamily.addEventListener('change', function () { setModelFamily(els.pgMobileFamily.value); });
  if (els.pgMobileLoadBtn) {
    els.pgMobileLoadBtn.addEventListener('click', function () {
      var hasReady = activeAdapterReadySafe();
      if (hasReady) {
        var m = els.pgMessages;
        if (m && m.scrollIntoView) m.scrollIntoView({ block: 'nearest' });
        if (els.pgInput) els.pgInput.focus();
        return;
      }
      void loadModel();
    });
  }

  // Input / keyboard / scroll
  els.pgInput.addEventListener('input', function () {
    autoResizeInput();
    updateContextMeter();
    scheduleExactTokenCount();
    if (els.pgSendBtn) {
      var b = store.getState().phase === 'generating';
      els.pgSendBtn.classList.toggle('is-empty', !b && !(els.pgInput.value || '').trim());
    }
  });
  els.pgInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      void sendText();
    }
  });
  els.pgSendBtn.addEventListener('click', function () {
    if (store.getState().phase === 'generating') stopChat();
    else void sendText();
  });
  els.pgMessages.addEventListener('scroll', function () {
    var m = els.pgMessages;
    var away = (m.scrollHeight - m.scrollTop - m.clientHeight) > 60;
    store.setState({ autoScroll: !away });
    els.pgScrollBottomBtn.hidden = !away;
    syncScrollFade();
  });
  els.pgScrollBottomBtn.addEventListener('click', function () { scrollToBottom(true); });

  // Fullscreen chat, quick model/engine popover, thinking pill & tucked shelf actions
  if (els.pgFsToggleBtn) {
    els.pgFsToggleBtn.addEventListener('click', function () { setFullscreenChat(!fsChat); });
  }
  if (els.pgQuickModelBtn) {
    els.pgQuickModelBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      toggleQuickMenu(!quickMenuOpen);
    });
  }
  (function wireQuickOptions() {
    var qf = rootEl.querySelectorAll('[data-pg-qfam]');
    for (var i = 0; i < qf.length; i++) {
      qf[i].addEventListener('click', function () {
        var key = this.getAttribute('data-pg-qfam');
        closeQuickMenu();
        if (store.getState().mode !== 'webllm') setMode('webllm');
        setModelFamily(key);
      });
    }
    var qm = rootEl.querySelectorAll('[data-pg-qmode]');
    for (var j = 0; j < qm.length; j++) {
      qm[j].addEventListener('click', function () {
        var m = this.getAttribute('data-pg-qmode');
        closeQuickMenu();
        setMode(m);
        if (m === 'localhttp') {
          if (fsChat) setFullscreenChat(false);
          setTimeout(function () { if (els.pgEndpointInput) els.pgEndpointInput.focus(); }, 80);
        } else if (fsChat) {
          if (els.pgInput) { try { els.pgInput.focus({ preventScroll: true }); } catch (_) {} }
        }
      });
    }
  })();
  if (els.pgQuickThinkBtn) {
    els.pgQuickThinkBtn.addEventListener('click', function () {
      var sp = store.getState().sampling || {};
      setSamplingField('enableThinking', !(sp.enableThinking !== false));
      syncQuickControls();
    });
  }
  if (els.pgShelfModelBtn) {
    els.pgShelfModelBtn.addEventListener('click', function () {
      if (fsChat) { toggleQuickMenu(true); return; }
      closeQuickMenu();
      var activeCard = rootEl.querySelector('[data-pg-family].is-active') || rootEl.querySelector('[data-pg-family]');
      if (activeCard) {
        try { activeCard.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (_) { activeCard.scrollIntoView(); }
        pulseCard(activeCard);
      }
    });
  }
  if (els.pgShelfTuneBtn) {
    els.pgShelfTuneBtn.addEventListener('click', function () {
      closeQuickMenu();
      if (fsChat) setFullscreenChat(false);
      var det = els.pgSamplingDetails || $('pgSamplingDetails');
      if (det) {
        det.open = true;
        try { det.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (_) { det.scrollIntoView(); }
        pulseCard(det);
      }
    });
  }
  document.addEventListener('click', function (e) {
    if (!quickMenuOpen) return;
    var box = els.pgComposerBox || rootEl.querySelector('.pg-composer-box');
    if (box && !box.contains(e.target)) closeQuickMenu();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (quickMenuOpen) {
      closeQuickMenu();
      if (els.pgQuickModelBtn) { try { els.pgQuickModelBtn.focus({ preventScroll: true }); } catch (_) {} }
      return;
    }
    if (fsChat) setFullscreenChat(false);
  });
  window.addEventListener('pagehide', function () {
    if (document.body) document.body.classList.remove('pg-fs-lock');
  });

  // Returning from background (tab switch / screen lock / mobile app switch): verify engine is still alive.
  // Browsers often reclaim GPU devices or unload contexts under memory pressure while hidden.
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState !== 'visible' || healthCheckInFlight) return;
    var s = store.getState();
    if (s.mode !== 'webllm' || s.isMock || s.phase !== 'ready' || !adapters.webllm) return;
    var adapter = adapters.webllm;
    if (typeof adapter.verifyHealth !== 'function') return;
    healthCheckInFlight = true;
    Promise.resolve(adapter.verifyHealth(currentModelId(), 3500)).then(function (ok) {
      healthCheckInFlight = false;
      var cur = store.getState();
      if (!ok && cur.mode === 'webllm' && !cur.isMock && cur.phase === 'ready' && adapters.webllm === adapter) {
        lastKvPlan = null;
        store.setState({
          phase: 'idle',
          progress: 0,
          infoBanner: {
            zh: '页面在后台时显卡会话已被系统释放（权重仍保留在本机缓存）。发送消息会自动重新加载并继续。',
            en: 'GPU session was reclaimed while this tab was in background (weights remain cached locally). Sending a message will auto-reload and continue.'
          }
        });
        renderAll();
      }
    }, function () { healthCheckInFlight = false; });
  });

  window.addEventListener('resize', function () { applyMobileTabVisibility(); syncScrollFade(); syncQuickControls(); });
  document.addEventListener('ollamax:langchange', function () {
    renderAll();
    updateContextMeter();
    renderAttachChips();
    // Rebuild rich markdown blocks so inline code / buttons labels stay in current language
    var list = els.pgMessageList;
    if (list && activeMessages().length) {
      if (store.getState().phase !== 'generating') renderSessionToDom();
    }
  });

  function checkCacheExplicitly() {
    var s = store.getState();
    if (s.mode !== 'webllm' || s.isMock) {
      setBilingual(els.pgCacheBadge, s.isMock ? '模拟会话' : '非 WebGPU 模式', s.isMock ? 'Mock session' : 'Not WebGPU mode');
      els.pgCacheBadge.hidden = false;
      return Promise.resolve(false);
    }
    var adapter = ensureWebllmAdapter();
    var sel = currentVariant();
    setBilingual(els.pgCacheBadge, '正在查询缓存…', 'Checking cache…');
    els.pgCacheBadge.hidden = false;
    els.pgCacheBadge.classList.remove('is-cached');
    return adapter.hasCache(sel.modelId, adapter.getAppConfig ? adapter.getAppConfig() : undefined).then(function (has) {
      var cmap = Object.assign({}, store.getState().cachedMap);
      cmap[sel.modelId] = !!has;
      store.setState({ cachedMap: cmap });
      renderCacheBadge();
      store.setState({
        infoBanner: has
          ? { zh: '检测到所选精度模型已缓存在本机浏览器，重新加载无需重新下载权重。', en: 'Selected model variant is cached in this browser — reload skips downloading weights.' }
          : { zh: '本机尚未缓存当前所选模型与精度，首次加载需下载权重（由所选镜像源提供）。', en: 'This model and precision are not cached yet; first load downloads weights from your selected mirror.' }
      });
      renderAll();
      return has;
    }).catch(function () {
      store.setState({ infoBanner: { zh: '当前环境不支持直接查询浏览器模型缓存。', en: 'Browser model cache cannot be queried in this environment.' } });
      renderAll();
      return false;
    });
  }

  /* ---------- Snapshot & public API ---------- */
  function snapshot() {
    var s = store.getState();
    var msgs = activeMessages();
    var lastU = null, lastA = '';
    for (var i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i].role === 'assistant' && lastA === '') lastA = msgs[i].content || '';
      if (msgs[i].role === 'user' && lastU === null) lastU = msgs[i].content || '';
    }
    if (s.phase === 'generating' && liveStreamingText) lastA = liveStreamingText;
    var hasModelReady = computeHasModelReady(s);

    return {
      mode: s.mode,
      phase: s.phase,
      modelId: currentModelId(),
      modelFamilyKey: s.modelFamilyKey,
      variantKey: currentVariant().key,
      preferredVariant: s.preferredVariant,
      hfMirrorKey: s.hfMirrorKey,
      wasmMirrorKey: s.wasmMirrorKey,
      contextWindow: PG.normalizeContextWindow(s.contextWindow),
      maxTokens: s.maxTokens,
      progress: s.progress || 0,
      messageCount: msgs.length,
      lastUserMessage: lastU,
      lastAssistantMessage: lastA,
      persistChat: s.persistChat,
      autoScroll: s.autoScroll,
      supportChecked: s.supportChecked,
      support: s.support,
      isMock: s.isMock,
      confirmModelArmed: s.confirmModelArmed,
      confirmClearArmed: s.confirmClearArmed,
      hasModelReady: hasModelReady,
      errorKind: s.errorInfo ? s.errorInfo.kind : null,
      sampling: Object.assign({}, s.sampling),
      enableThinking: !!(s.sampling && s.sampling.enableThinking !== false),
      jsonMode: s.jsonMode,
      sessionCount: sessions.length,
      activeSessionId: s.activeSessionId,
      fullscreenChat: fsChat
    };
  }

  var api = {
    getState: snapshot,
    stats: stats,
    loadModel: loadModel,
    unloadModel: unloadModel,
    recoverGpuSession: recoverGpuSession,
    deleteModel: function () { return twoStageConfirm('model', performDeleteModel); },
    clearChat: function () { return twoStageConfirm('clear', performClearChat); },
    send: sendText,
    stop: stopChat,
    setMode: setMode,
    setFullscreenChat: setFullscreenChat,
    setVariant: function (k) { applyPreferredVariant(k); },
    setModelFamily: setModelFamily,
    setContextWindow: setContextWindow,
    setHfMirror: function (k) { applyHfMirror(k); },
    setWasmMirror: function (k) { store.setState({ wasmMirrorKey: PG.normalizeWasmMirror(k) }); renderAll(); },
    setSamplingField: setSamplingField,
    applySamplingPreset: applySamplingPreset,
    setJsonMode: function (modeKey, customText) {
      store.setState({
        jsonMode: modeKey || 'off',
        jsonCustomText: typeof customText === 'string' ? customText : store.getState().jsonCustomText
      });
      renderSamplingControls();
      return store.getState().jsonMode;
    },
    setSystemPrompt: function (text) {
      store.setState({ systemPrompt: String(text || '') });
      if (els.pgSystemPrompt) els.pgSystemPrompt.value = store.getState().systemPrompt;
      if (adapters.builtin && adapters.builtin.invalidateHistory) adapters.builtin.invalidateHistory();
      updateContextMeter();
    },
    checkBuiltinSupport: checkBuiltinSupportExplicit,
    fetchLocalModels: fetchLocalModelsList,
    newSession: createNewSession,
    switchSession: switchSession,
    deleteSession: function () { return twoStageConfirm('session', performDeleteSession); },
    exportMarkdown: exportMarkdownFile,
    exportBundleJson: exportBundleJsonText,
    importBundleJson: importBundleJson,
    checkCache: checkCacheExplicitly
  };

  function testHooksAllowed() {
    return window.__OLLAMAX_TEST_HOOKS__ === true || /[?&]pgtest=1(&|$)/.test(window.location.search);
  }

  api.__enableMockForTests = function (cfg) {
    if (!testHooksAllowed()) return false;
    if (adapters.mock) { try { void adapters.mock.dispose(); } catch (_) {} }
    adapters.mock = PG.createMockAdapter(cfg || { intervalMs: 12 });
    supportPromise = null;
    store.setState({ isMock: true, phase: 'idle', errorInfo: null, infoBanner: null });
    return ensureSupportChecked(false).then(function () { return true; });
  };

  api.__setMockConfigForTests = function (patch) {
    if (!testHooksAllowed()) return false;
    if (!adapters.mock) return false;
    if (typeof adapters.mock.setConfig !== 'function') return false;
    return adapters.mock.setConfig(patch || {});
  };

  api.__disableMockForTests = function () {
    if (!testHooksAllowed()) return false;
    if (adapters.mock) { try { void adapters.mock.dispose(); } catch (_) {} }
    adapters.mock = null;
    supportPromise = null;
    store.setState({ isMock: false, phase: 'idle', errorInfo: null, infoBanner: null });
    return ensureSupportChecked(false).then(function () { return true; });
  };

  window.OllamaxPlayground = api;

  // Initial boot — privacy default is memory-only; only restore if user opted in earlier.
  if (els.pgJsonSchema) els.pgJsonSchema.value = PG.DEFAULT_JSON_SCHEMA_TEXT;
  store.setState({ jsonCustomText: PG.DEFAULT_JSON_SCHEMA_TEXT });
  loadPersistedSessions();
  renderSessionToDom();
  renderAll();
  updateRemoteWarn();
  updateContextMeter();
  autoResizeInput();

  // Declarative deep links: ?engine=webllm|localhttp|builtin, ?model=qwen3-0.6b, ?fs=1
  try {
    var bootQp = new URLSearchParams(window.location.search);
    var bootModel = bootQp.get('model');
    if (bootModel) setModelFamily(bootModel);
    var bootEng = bootQp.get('engine');
    if (bootEng === 'webllm' || bootEng === 'localhttp' || bootEng === 'builtin') setMode(bootEng);
    if (bootQp.get('fs') === '1') setFullscreenChat(true);
  } catch (_) {}

  // Lazy local WebGPU capability probe (zero network requests — pure navigator.gpu / adapter query)
  var supportScheduled = false;
  function scheduleSupportCheck() {
    if (supportScheduled) return;
    supportScheduled = true;
    setTimeout(function () { void ensureSupportChecked(false); }, 120);
  }
  if (typeof window.IntersectionObserver === 'function') {
    var io = new window.IntersectionObserver(function (entries) {
      for (var i = 0; i < entries.length; i++) {
        if (entries[i].isIntersecting) {
          scheduleSupportCheck();
          try { io.disconnect(); } catch (_) {}
          break;
        }
      }
    }, { rootMargin: '800px' });
    try { io.observe(rootEl); } catch (_) { scheduleSupportCheck(); }
  }
  setTimeout(function () { scheduleSupportCheck(); }, 400);
})();
