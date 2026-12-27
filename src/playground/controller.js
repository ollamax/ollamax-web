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
