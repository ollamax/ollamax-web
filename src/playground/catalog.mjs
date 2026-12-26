/**
 * Ollamax Playground · Model & CDN Catalog (pure data & pure builders)
 * All IDs, VRAM numbers, WASM byte sizes & SRI sha256 verified against
 * @mlc-ai/web-llm@0.2.89 prebuiltAppConfig, live WASM downloads (\0asm + sha256),
 * and ModelScope ndarray-cache.json sums.
 */

export const WEBLLM_VERSION = '0.2.89';

export const RUNTIME_CDN_URLS = Object.freeze([
  'https://gcore.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.89/lib/index.js',
  'https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.89/lib/index.js',
  'https://fastly.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.89/lib/index.js'
]);

export const MODEL_VARIANTS = Object.freeze({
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

export const DEFAULT_HF_MIRROR = 'modelscope';
export const DEFAULT_WASM_MIRROR = 'gcore';
export const DEFAULT_MODEL_FAMILY_KEY = 'qwen3-0.6b';

export const HF_MIRRORS = Object.freeze({
  modelscope: Object.freeze({ key: 'modelscope', kind: 'modelscope', labelZh: '魔搭 ModelScope', labelEn: 'ModelScope', origin: 'https://modelscope.cn/models' }),
  official: Object.freeze({ key: 'official', kind: 'hf', labelZh: 'HF 官方', labelEn: 'HF Official', origin: 'https://huggingface.co' }),
  mirror: Object.freeze({ key: 'mirror', kind: 'hf', labelZh: 'hf-mirror', labelEn: 'hf-mirror', origin: 'https://hf-mirror.com' })
});

export const WASM_MIRRORS = Object.freeze({
  gcore: Object.freeze({ key: 'gcore', labelZh: 'Gcore 加速', labelEn: 'Gcore', base: 'https://gcore.jsdelivr.net/gh/mlc-ai/binary-mlc-llm-libs@main/web-llm-models/' }),
  cdnjs: Object.freeze({ key: 'cdnjs', labelZh: 'jsDelivr', labelEn: 'jsDelivr', base: 'https://cdn.jsdelivr.net/gh/mlc-ai/binary-mlc-llm-libs@main/web-llm-models/' }),
  fastly: Object.freeze({ key: 'fastly', labelZh: 'Fastly', labelEn: 'Fastly', base: 'https://fastly.jsdelivr.net/gh/mlc-ai/binary-mlc-llm-libs@main/web-llm-models/' })
});

export const WASM_METADATA = Object.freeze({
  "Qwen3-0.6B-q4f16_1-MLC": Object.freeze({"sri": "sha256-snd5f/8SQLqrpngre6Zxg0+GECK5KDyT/LS7fAbQNz0=", "wasmBytes": 6561594, "relPath": "v0_2_87/base/Qwen3-0.6B-q4f16_1_cs1k-webgpu.wasm"}),
  "Qwen3-0.6B-q4f32_1-MLC": Object.freeze({"sri": "sha256-YTxOjXlIzzVcAz6GGLeSXDHvNB/cbsOK77sQVAJLk/c=", "wasmBytes": 6440711, "relPath": "v0_2_87/base/Qwen3-0.6B-q4f32_1_cs1k-webgpu.wasm"}),
  "Qwen3-1.7B-q4f16_1-MLC": Object.freeze({"sri": "sha256-Nj9Nu3ifBRjlIpXR9GhdLWH+rkrE4qapViHkrylFC9c=", "wasmBytes": 6589747, "relPath": "v0_2_87/base/Qwen3-1.7B-q4f16_1_cs1k-webgpu.wasm"}),
  "Qwen3-1.7B-q4f32_1-MLC": Object.freeze({"sri": "sha256-VdJHmNvAC8OrigXrlPtIM9N2DG3pEfjyZMP24oIBT6s=", "wasmBytes": 6467624, "relPath": "v0_2_87/base/Qwen3-1.7B-q4f32_1_cs1k-webgpu.wasm"}),
  "Qwen3-4B-q4f16_1-MLC": Object.freeze({"sri": "sha256-Kvw5ntAdiuZBvqwFKFZ8jOIujJxyA7oIJ8ROE8Yr6Zw=", "wasmBytes": 6874869, "relPath": "v0_2_87/base/Qwen3-4B-q4f16_1_cs1k-webgpu.wasm"}),
  "Qwen3-4B-q4f32_1-MLC": Object.freeze({"sri": "sha256-9tjGx1tQrtEYnzZGw6OKBt8W/gX0JT1/UaO8+TavSFk=", "wasmBytes": 6732810, "relPath": "v0_2_87/base/Qwen3-4B-q4f32_1_cs1k-webgpu.wasm"})
});

export const MODEL_FAMILIES = Object.freeze([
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

export function normalizeModelFamilyKey(key) {
  return MODEL_FAMILIES.some((f) => f.key === key) ? key : DEFAULT_MODEL_FAMILY_KEY;
}

export function getModelFamily(key) {
  const k = normalizeModelFamilyKey(key);
  return MODEL_FAMILIES.find((f) => f.key === k) || MODEL_FAMILIES[0];
}

export function resolveModelVariant(opts = {}) {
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

export function normalizeHfMirror(key) {
  return Object.prototype.hasOwnProperty.call(HF_MIRRORS, key) ? key : DEFAULT_HF_MIRROR;
}

export function normalizeWasmMirror(key) {
  return Object.prototype.hasOwnProperty.call(WASM_MIRRORS, key) ? key : DEFAULT_WASM_MIRROR;
}

export function normalizeContextWindow(value) {
  const n = Number(value);
  return [1024, 2048, 4096].includes(n) ? n : 4096;
}

export function describeDownloadSize(variant) {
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

export function buildModelBaseUrl(repo, hfMirrorKey) {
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

export function buildModelRecord(baseRecord, opts = {}) {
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

export function buildWasmCandidateUrls(modelIdOrRecord, appConfig, preferredMirrorKey) {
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

export function buildAppConfig(prebuiltAppConfig, opts = {}) {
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

export function findRecordInAppConfig(appConfig, modelId) {
  if (!appConfig || !Array.isArray(appConfig.model_list)) return null;
  return appConfig.model_list.find((r) => r.model_id === modelId) || null;
}
