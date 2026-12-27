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
export function createSSEParser() {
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
export function createThinkSplitter() {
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

export function parseChatCompletionDelta(obj) {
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

export function buildContextMessages(history, opts = {}) {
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

export function normalizeLocalEndpoint(rawUrl) {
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
export function isEngineStaleError(err) {
  let s = '';
  let name = '';
  try { s = String((err && (err.message || err.stack)) || err || ''); } catch (_) { s = ''; }
  try { name = err && err.name ? String(err.name) : ''; } catch (_) { name = ''; }
  const text = s + ' ' + name;
  return /Object has already been disposed|already been disposed|ModelNotLoadedError|WorkerEngineModelNotLoadedError|not loaded before trying to complete|SpecifiedModelNotFoundError|Chunk generator in worker should be instantiated|UnknownMessageKindError|Uknown msg kind|Unknown msg kind|model not loaded|engine stream (?:timed out|stalled)|engine stopped responding|return from a unknown uuid/i.test(text);
}

export function normalizeGenerationError(err, context = {}) {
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
export function planWebLlmKvReuse(prevConv, nextMessages, opts = {}) {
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
