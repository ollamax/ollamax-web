import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MODEL_FAMILIES,
  DEFAULT_MODEL_FAMILY_KEY,
  WASM_METADATA,
  WASM_MIRRORS,
  buildAppConfig,
  buildModelRecord,
  resolveModelVariant,
  findRecordInAppConfig,
  getModelFamily
} from '../../src/playground/catalog.mjs';

const ALL_VARIANTS = MODEL_FAMILIES.flatMap((f) => [f.variants.q4f16, f.variants.q4f32]);

function prebuiltFor(models) {
  return {
    model_list: models.map((v) => ({
      model: 'https://huggingface.co/mlc-ai/' + v.modelId,
      model_id: v.modelId,
      model_lib: 'https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/main/web-llm-models/' + WASM_METADATA[v.modelId].relPath,
      vram_required_MB: v.vramMB,
      low_resource_required: true,
      overrides: { context_window_size: v.contextWindow, max_batch_size: 1 }
    }))
  };
}

test('catalog exposes 3 verified families (0.6B / 1.7B / 4B) and 6 variants, default Qwen3-0.6B', () => {
  assert.equal(MODEL_FAMILIES.length, 3);
  assert.equal(DEFAULT_MODEL_FAMILY_KEY, 'qwen3-0.6b');
  assert.equal(ALL_VARIANTS.length, 6);
  assert.deepEqual(MODEL_FAMILIES.map((f) => f.key), ['qwen3-0.6b', 'qwen3-1.7b', 'qwen3-4b']);
  for (const f of MODEL_FAMILIES) {
    assert.ok(f.layers > 0 && f.kvHeads > 0 && f.headDim > 0);
    assert.ok(f.variants.q4f16.approxDownloadMB > 300 && f.variants.q4f16.approxDownloadMB === f.variants.q4f32.approxDownloadMB);
  }
  assert.equal(getModelFamily('qwen3-1.7b').key, 'qwen3-1.7b');
  assert.equal(getModelFamily('unknown-family').key, DEFAULT_MODEL_FAMILY_KEY);
});

test('every variant has exact SRI sha256, WASM byte size and relPath under v0_2_87/base/', () => {
  for (const v of ALL_VARIANTS) {
    const meta = WASM_METADATA[v.modelId];
    assert.ok(meta, 'missing WASM_METADATA for ' + v.modelId);
    assert.match(meta.sri, /^sha256-[A-Za-z0-9+/]{43}=$/);
    assert.ok(meta.wasmBytes > 6000000 && meta.wasmBytes < 8000000);
    if (v.sriModelLib) assert.equal(v.sriModelLib, meta.sri);
    assert.ok(meta.relPath.startsWith('v0_2_87/base/') && meta.relPath.endsWith('-webgpu.wasm'));
    assert.ok(v.vramMB > 1000 && v.contextWindow === 4096);
  }
});

test('buildAppConfig uses ModelScope master branch, WASM mirrors, honest cacheBackend & SRI integrity', () => {
  const ac = buildAppConfig(prebuiltFor(ALL_VARIANTS), { hfMirrorKey: 'modelscope', wasmMirrorKey: 'gcore' });
  assert.equal(ac.cacheBackend, 'cache');
  assert.equal(ac.model_list.length, 6);
  for (const r of ac.model_list) {
    assert.ok(r.model.startsWith('https://modelscope.cn/models/mlc-ai/'));
    assert.ok(r.model.endsWith('/resolve/master'));
    // WebLLM cleanModelUrl contract: produces master/mlc-chat-config.json, not resolve/master loss
    const cleaned = r.model.endsWith('/') ? r.model : r.model + '/';
    const cleanUrl = cleaned.match(/.+\/resolve\/.+\//) ? cleaned : cleaned + 'resolve/main/';
    assert.ok(new URL('mlc-chat-config.json', cleanUrl).href.endsWith('/resolve/master/mlc-chat-config.json'));
    assert.ok(r.model_lib.startsWith(WASM_MIRRORS.gcore.base));
    assert.equal(r.integrity.model_lib, WASM_METADATA[r.model_id].sri);
    assert.equal(r.integrity.onFailure, 'error');
  }
  const ms = buildModelRecord(prebuiltFor(ALL_VARIANTS).model_list[0], { hfMirrorKey: 'modelscope', enableSri: false });
  assert.equal(ms.integrity, undefined);

  const w4 = buildAppConfig(prebuiltFor(ALL_VARIANTS), { contextWindow: 4096 });
  for (const r of w4.model_list) assert.equal(r.overrides.context_window_size, 4096);
  const w1 = buildAppConfig(prebuiltFor(ALL_VARIANTS), { contextWindow: 1024 });
  for (const r of w1.model_list) assert.equal(r.overrides.context_window_size, 1024);
  assert.ok(findRecordInAppConfig(w1, 'Qwen3-4B-q4f32_1-MLC'));
});

test('WASM mirror set is domestic-friendly and resolveModelVariant handles shader-f16 fallback per family', () => {
  assert.deepEqual(Object.keys(WASM_MIRRORS), ['gcore', 'cdnjs', 'fastly']);
  const autoF16 = resolveModelVariant({ hasShaderF16: true, preferredKey: 'auto', familyKey: 'qwen3-1.7b' });
  assert.equal(autoF16.key, 'q4f16');
  assert.equal(autoF16.modelId, 'Qwen3-1.7B-q4f16_1-MLC');
  const noF16 = resolveModelVariant({ hasShaderF16: false, preferredKey: 'auto', familyKey: 'qwen3-1.7b' });
  assert.equal(noF16.key, 'q4f32');
  assert.equal(noF16.reason, 'auto-f32-compat');
});
