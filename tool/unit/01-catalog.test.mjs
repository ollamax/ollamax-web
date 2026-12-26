import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  WEBLLM_VERSION, RUNTIME_CDN_URLS, MODEL_VARIANTS, HF_MIRRORS, WASM_MIRRORS,
  DEFAULT_HF_MIRROR, DEFAULT_WASM_MIRROR,
  resolveModelVariant, normalizeHfMirror, normalizeWasmMirror,
  buildModelRecord, buildAppConfig, buildModelBaseUrl, findRecordInAppConfig
} from '../../src/playground/catalog.mjs';

const BASE_PREBUILT = {
  model_list: [
    {
      model: 'https://huggingface.co/mlc-ai/Qwen3-0.6B-q4f16_1-MLC',
      model_id: 'Qwen3-0.6B-q4f16_1-MLC',
      model_lib: 'https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/main/web-llm-models/v0_2_87/base/Qwen3-0.6B-q4f16_1_cs1k-webgpu.wasm',
      vram_required_MB: 1403.34,
      low_resource_required: true,
      overrides: { context_window_size: 40960, max_batch_size: 1 }
    },
    {
      model: 'https://huggingface.co/mlc-ai/Qwen3-0.6B-q4f32_1-MLC',
      model_id: 'Qwen3-0.6B-q4f32_1-MLC',
      model_lib: 'https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/main/web-llm-models/v0_2_87/base/Qwen3-0.6B-q4f32_1_cs1k-webgpu.wasm',
      vram_required_MB: 1924.98,
      low_resource_required: true,
      overrides: { context_window_size: 40960 }
    }
  ]
};

describe('catalog.mjs · model variants & mirrors', () => {
  it('pins verified domestic-friendly WebLLM 0.2.89 CDN URLs (not +esm, no unpkg/rawgh)', () => {
    assert.equal(WEBLLM_VERSION, '0.2.89');
    assert.equal(RUNTIME_CDN_URLS.length, 3);
    const allowedHosts = new Set(['gcore.jsdelivr.net', 'cdn.jsdelivr.net', 'fastly.jsdelivr.net']);
    for (const u of RUNTIME_CDN_URLS) {
      assert.ok(u.includes('@mlc-ai/web-llm@0.2.89/lib/index.js'));
      assert.ok(!u.includes('+esm'));
      assert.ok(allowedHosts.has(new URL(u).host), 'unexpected CDN host: ' + u);
    }
    for (const m of Object.values(WASM_MIRRORS)) {
      assert.ok(!m.base.includes('raw.githubusercontent.com') && !m.base.includes('unpkg.com'), 'wasm base must avoid GitHub Raw / unpkg');
      assert.ok(m.base.startsWith('https://'));
    }
  });

  it('variant metadata matches verified shard bytes and VRAM budgets', () => {
    assert.equal(MODEL_VARIANTS.q4f16.weightsBytes, 335372288);
    assert.equal(MODEL_VARIANTS.q4f32.weightsBytes, 335372288);
    assert.equal(MODEL_VARIANTS.q4f16.requiresShaderF16, true);
    assert.equal(MODEL_VARIANTS.q4f32.requiresShaderF16, false);
    assert.equal(MODEL_VARIANTS.q4f16.contextWindow, 4096);
    assert.equal(MODEL_VARIANTS.q4f32.contextWindow, 4096);
  });

  it('auto selection picks q4f16 when shader-f16 exists else q4f32', () => {
    assert.equal(resolveModelVariant({ hasShaderF16: true, preferredKey: 'auto' }).key, 'q4f16');
    assert.equal(resolveModelVariant({ hasShaderF16: false, preferredKey: 'auto' }).key, 'q4f32');
    assert.equal(resolveModelVariant({ hasShaderF16: false }).key, 'q4f32');
  });

  it('manual q4f16 is safely downgraded when GPU lacks shader-f16', () => {
    const r = resolveModelVariant({ hasShaderF16: false, preferredKey: 'q4f16' });
    assert.equal(r.key, 'q4f32');
    assert.equal(r.requestedKey, 'q4f16');
    assert.equal(r.reason, 'fallback-no-f16');
    assert.equal(r.modelId, 'Qwen3-0.6B-q4f32_1-MLC');
  });

  it('manual q4f32 is respected even when f16 available; unknown preferred falls to auto', () => {
    assert.equal(resolveModelVariant({ hasShaderF16: true, preferredKey: 'q4f32' }).key, 'q4f32');
    assert.equal(resolveModelVariant({ hasShaderF16: true, preferredKey: 'garbage' }).key, 'q4f16');
  });

  it('mirror key normalizers whitelist known keys and fall back to domestic-first defaults', () => {
    assert.equal(DEFAULT_HF_MIRROR, 'modelscope');
    assert.equal(DEFAULT_WASM_MIRROR, 'gcore');
    assert.equal(normalizeHfMirror('modelscope'), 'modelscope');
    assert.equal(normalizeHfMirror('mirror'), 'mirror');
    assert.equal(normalizeHfMirror('official'), 'official');
    assert.equal(normalizeHfMirror('evil'), 'modelscope');
    assert.equal(normalizeHfMirror(undefined), 'modelscope');
    assert.equal(normalizeWasmMirror('gcore'), 'gcore');
    assert.equal(normalizeWasmMirror('cdnjs'), 'cdnjs');
    assert.equal(normalizeWasmMirror('fastly'), 'fastly');
    assert.equal(normalizeWasmMirror('rawgh'), 'gcore');
    assert.equal(normalizeWasmMirror('evil'), 'gcore');
  });

  it('buildModelBaseUrl produces exact ModelScope /resolve/master URLs compatible with WebLLM cleanModelUrl', () => {
    // Exact logic of cleanModelUrl() from @mlc-ai/web-llm@0.2.89 lib/index.js:
    const cleanModelUrl = (modelUrl) => {
      modelUrl += modelUrl.endsWith('/') ? '' : '/';
      if (!modelUrl.match(/.+\/resolve\/.+\//)) modelUrl += 'resolve/main/';
      return new URL(modelUrl).href;
    };
    const repo = 'mlc-ai/Qwen3-0.6B-q4f32_1-MLC';
    const msClean = cleanModelUrl(buildModelBaseUrl(repo, 'modelscope'));
    assert.equal(msClean, 'https://modelscope.cn/models/mlc-ai/Qwen3-0.6B-q4f32_1-MLC/resolve/master/');
    assert.equal(new URL('mlc-chat-config.json', msClean).href, 'https://modelscope.cn/models/mlc-ai/Qwen3-0.6B-q4f32_1-MLC/resolve/master/mlc-chat-config.json');
    assert.equal(new URL('params_shard_0.bin', msClean).href, 'https://modelscope.cn/models/mlc-ai/Qwen3-0.6B-q4f32_1-MLC/resolve/master/params_shard_0.bin');
    assert.ok(!msClean.includes('/resolve/main/'), 'must NOT rewrite master to main');

    const hfClean = cleanModelUrl(buildModelBaseUrl(repo, 'official'));
    assert.equal(hfClean, 'https://huggingface.co/mlc-ai/Qwen3-0.6B-q4f32_1-MLC/resolve/main/');
    assert.equal(buildModelBaseUrl(repo, 'mirror'), 'https://hf-mirror.com/mlc-ai/Qwen3-0.6B-q4f32_1-MLC');

    const defRec = buildModelRecord(BASE_PREBUILT.model_list[1], {});
    assert.equal(defRec.model, 'https://modelscope.cn/models/mlc-ai/Qwen3-0.6B-q4f32_1-MLC/resolve/master');
    assert.equal(defRec.model_lib, WASM_MIRRORS.gcore.base + 'v0_2_87/base/Qwen3-0.6B-q4f32_1_cs1k-webgpu.wasm');
    assert.equal(defRec.cacheTag, 'Qwen3-0.6B-q4f32_1-MLC', 'cacheTag stays model-only so deleteCache sweeps any mirror');
  });

  it('buildModelRecord swaps HF origin and WASM mirror while preserving model_lib path', () => {
    const rec = buildModelRecord(BASE_PREBUILT.model_list[0], { hfMirrorKey: 'mirror', wasmMirrorKey: 'cdnjs' });
    assert.equal(rec.model, 'https://hf-mirror.com/mlc-ai/Qwen3-0.6B-q4f16_1-MLC');
    assert.equal(rec.model_lib, WASM_MIRRORS.cdnjs.base + 'v0_2_87/base/Qwen3-0.6B-q4f16_1_cs1k-webgpu.wasm');
    assert.equal(rec.model_id, 'Qwen3-0.6B-q4f16_1-MLC');
    assert.equal(rec.cacheTag, 'Qwen3-0.6B-q4f16_1-MLC');
    assert.equal(rec.wasmFileName, 'Qwen3-0.6B-q4f16_1_cs1k-webgpu.wasm');
    assert.equal(rec.overrides.context_window_size, 4096);
    assert.equal(rec.overrides.max_batch_size, 1, 'preserves unrelated overrides');
    assert.equal(rec.vram_required_MB, 1403.34);
  });

  it('buildAppConfig builds both variants with cache backend and finds them by id', () => {
    const cfg = buildAppConfig(BASE_PREBUILT, { hfMirrorKey: 'mirror', wasmMirrorKey: 'fastly' });
    assert.equal(cfg.cacheBackend, 'cache');
    assert.equal(cfg.model_list.length, 2);
    assert.equal(findRecordInAppConfig(cfg, 'Qwen3-0.6B-q4f32_1-MLC').model, 'https://hf-mirror.com/mlc-ai/Qwen3-0.6B-q4f32_1-MLC');
    assert.ok(findRecordInAppConfig(cfg, 'Qwen3-0.6B-q4f32_1-MLC').model_lib.startsWith('https://fastly.jsdelivr.net/'));
    assert.equal(findRecordInAppConfig(cfg, 'nope'), null);
    assert.equal(findRecordInAppConfig(null, 'nope'), null);
  });

  it('buildAppConfig throws cleanly when prebuilt config lacks Qwen3 entries', () => {
    assert.throws(() => buildAppConfig({ model_list: [] }, {}), /Qwen3-0.6B records missing/);
  });
});
