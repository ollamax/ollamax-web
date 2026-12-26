/**
 * Ollamax Playground · Sampling presets, parameter validation, XGrammar JSON Schema builders
 * Verified against @mlc-ai/web-llm@0.2.89 source & Qwen3 official generation_config.
 * Pure module: no DOM, no storage, no network.
 */

export const QWEN_SAMPLING_PRESETS = Object.freeze([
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

export const DEFAULT_SAMPLING = Object.freeze({
  presetKey: 'qwen3-think',
  enableThinking: true,
  temperature: 0.6,
  topP: 0.95,
  repetitionPenalty: 1.0,
  presencePenalty: 0,
  seed: null
});

export function getSamplingPreset(key) {
  return QWEN_SAMPLING_PRESETS.find((p) => p.key === key) || null;
}

export function applySamplingPreset(key, current) {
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

export function applySamplingField(field, rawValue, current) {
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

export function sanitizeSampling(input = {}, enableThinking) {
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
export function buildSamplingRequestExtras(opts = {}) {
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

export const JSON_OUTPUT_PRESETS = Object.freeze({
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

export const DEFAULT_JSON_SCHEMA_TEXT = JSON.stringify(JSON_OUTPUT_PRESETS.contact.schema, null, 2);

export function listJsonPresetKeys() {
  return ['off', 'json_object', 'contact', 'sentiment', 'custom'];
}

export function getJsonPreset(key) {
  return Object.prototype.hasOwnProperty.call(JSON_OUTPUT_PRESETS, key) ? JSON_OUTPUT_PRESETS[key] : JSON_OUTPUT_PRESETS.off;
}

/**
 * Verified WebLLM 0.2.89 contract:
 * - type 'json_object' WITHOUT schema -> built-in JSON grammar
 * - type 'json_object' WITH schema (JSON-stringified string!) -> XGrammar compileJSONSchema
 * - OpenAI's `type: 'json_schema'` is rejected by WebLLM, so we never emit it.
 */
export function buildJsonResponseFormat(presetKey, customSchemaText) {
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
export function createPromptStreamNormalizer() {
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
