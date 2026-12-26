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
export function estimateVramBreakdown(variant, family, contextWindow) {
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
export function evaluateModelFit(variant, family, opts = {}) {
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
export function estimateTokens(text) {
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

export function estimateMessagesTokens(messages) {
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

export function computeContextBudget(opts = {}) {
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
export function planHistoryTrim(opts = {}) {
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
export function createRateMeter(windowMs = 2000) {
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
export function createThroughputMeter(windowMs = 2000) {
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

export function summarizeBenchmark(runs) {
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
