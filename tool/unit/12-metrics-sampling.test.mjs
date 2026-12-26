import test from 'node:test';
import assert from 'node:assert/strict';
import { MODEL_FAMILIES, getModelFamily } from '../../src/playground/catalog.mjs';
import {
  estimateVramBreakdown,
  evaluateModelFit,
  estimateTokens,
  estimateMessagesTokens,
  computeContextBudget,
  planHistoryTrim,
  createRateMeter,
  createThroughputMeter,
  summarizeBenchmark
} from '../../src/playground/metrics.mjs';
import {
  DEFAULT_SAMPLING,
  applySamplingPreset,
  applySamplingField,
  sanitizeSampling,
  buildSamplingRequestExtras,
  buildJsonResponseFormat,
  getJsonPreset,
  listJsonPresetKeys
} from '../../src/playground/sampling.mjs';

const ALL_VARIANTS = MODEL_FAMILIES.flatMap((f) => [f.variants.q4f16, f.variants.q4f32]);

test('VRAM breakdown at default 4096 ctx matches official MLC vramMB; KV scales linearly', () => {
  for (const v of ALL_VARIANTS) {
    const fam = getModelFamily(v.modelId.split('-').slice(0, 2).join('-').toLowerCase());
    const b4k = estimateVramBreakdown(v, fam, 4096);
    assert.ok(Math.abs(b4k.totalMiB - v.vramMB) < 0.05, `${v.modelId}: total ${b4k.totalMiB} vs ${v.vramMB}`);
    assert.ok(b4k.kvMiB > 0 && b4k.nonKvBaseMiB > 0);
    const b1k = estimateVramBreakdown(v, fam, 1024);
    assert.ok(Math.abs((b4k.totalMiB - b1k.totalMiB) - b4k.kvMiB * 0.75) < 0.1, 'KV must scale linearly with context');
  }
});

test('model fit levels classify VRAM footprint, shader-f16 fallback and unsupported WebGPU honestly', () => {
  const fam06 = getModelFamily('qwen3-0.6b');
  const fam4 = getModelFamily('qwen3-4b');
  const v06 = fam06.variants.q4f16;
  const v4 = fam4.variants.q4f32;
  assert.equal(evaluateModelFit(v06, fam06, { supported: true, hasShaderF16: true, isMobile: false }).level, 'easy');
  assert.equal(evaluateModelFit(v4, fam4, { supported: true, hasShaderF16: true, isMobile: false }).level, 'demanding');
  assert.equal(evaluateModelFit(v06, fam06, { supported: false, hasShaderF16: false }).level, 'unsupported');
  assert.equal(evaluateModelFit(v06, fam06, { supported: true, hasShaderF16: false }).level, 'fallback');
});

test('token estimation & context budget are transparent (estimate vs exact tokenizer flag)', () => {
  assert.ok(estimateTokens('你好世界，这是一个中文测试。') > 5);
  assert.ok(estimateTokens('hello world hello world') >= 4);
  assert.equal(estimateTokens(''), 0);
  const h = [{ role: 'user', content: 'hello world '.repeat(200) }, { role: 'assistant', content: 'ok '.repeat(100) }];
  assert.ok(estimateMessagesTokens(h) > estimateMessagesTokens(h.slice(0, 1)));
  const b = computeContextBudget({ history: h, contextWindow: 384, maxTokens: 128 });
  assert.equal(b.fits, false);
  assert.equal(b.exact, false);
  const exactB = computeContextBudget({ history: h, contextWindow: 4096, maxTokens: 256, exactPromptTokens: 900 });
  assert.equal(exactB.exact, true);
  assert.equal(exactB.promptTokens, 900);
});

test('planHistoryTrim preserves references, never mutates history, keeps non-empty user turns', () => {
  const h = [];
  for (let i = 0; i < 10; i++) {
    h.push({ role: 'user', content: `Q${i} ` + 'long question '.repeat(30) });
    h.push({ role: 'assistant', content: `A${i} ` + 'long answer '.repeat(30) });
  }
  const before = h.slice();
  const plan = planHistoryTrim({ history: h, contextWindow: 1024, maxTokens: 128 });
  assert.ok(plan.droppedTurns > 0);
  assert.deepEqual(h, before, 'input history must remain untouched');
  if (plan.kept.length > 1) assert.equal(plan.kept[0].role, 'user');
  for (const m of plan.kept) assert.ok(before.includes(m));
});

test('rate meter & throughput meter compute exact deterministic values with fake timestamps', () => {
  const rm = createRateMeter(2000);
  rm.sample(0, 0);
  const r = rm.sample(1024 * 1024, 1000);
  assert.equal(r.bytesPerSec, 1024 * 1024);

  const tm = createThroughputMeter(5000);
  tm.add(10, 100);
  tm.add(20, 600);
  tm.add(30, 1100);
  const st = tm.snapshot(1100);
  assert.equal(st.totalTokens, 60);
  assert.ok(st.avgTps > 0 && st.windowTps > 0 && Number.isFinite(st.windowTps));

  const bench = summarizeBenchmark([
    { ok: true, ttftMs: 100, decodeTps: 20, prefillTps: 50, completionTokens: 10 },
    { ok: true, ttftMs: 200, decodeTps: 40, prefillTps: 70, completionTokens: 10 },
    { ok: true, ttftMs: 300, decodeTps: 30, prefillTps: 60, completionTokens: 10 },
    { ok: false, error: 'boom' }
  ]);
  assert.equal(bench.okCount, 3);
  assert.equal(bench.medianDecodeTps, 30);
  assert.equal(bench.medianTtftMs, 200);
});

test('sampling presets & fields follow official Qwen3 rules and never emit nonexistent WebLLM params', () => {
  assert.deepEqual([DEFAULT_SAMPLING.temperature, DEFAULT_SAMPLING.topP, DEFAULT_SAMPLING.repetitionPenalty], [0.6, 0.95, 1.0]);
  const nt = applySamplingPreset('qwen3-nonthink');
  assert.equal(nt.enableThinking, false);
  assert.equal(nt.temperature, 0.7);
  assert.equal(nt.topP, 0.8);

  const toggleOff = applySamplingField('enableThinking', false, DEFAULT_SAMPLING);
  assert.equal(toggleOff.enableThinking, false);
  assert.equal(toggleOff.presetKey, 'qwen3-nonthink');
  assert.equal(toggleOff.temperature, 0.7);

  const customT = applySamplingField('temperature', 0.42, DEFAULT_SAMPLING);
  assert.equal(customT.temperature, 0.42);
  assert.equal(customT.presetKey, 'custom');
  assert.equal(applySamplingField('temperature', '', customT).temperature, 0.42, 'empty input must not coerce to 0');

  const clean = sanitizeSampling({ temperature: 0, topP: 9, repetitionPenalty: -5, presencePenalty: 99, seed: -4 }, true);
  assert.ok(clean.warnings.includes('greedy-thinking'));
  assert.ok(clean.warnings.includes('topp-clamped'));
  assert.equal(clean.values.topP, 1);
  assert.equal(clean.values.seed, null);

  const ex = buildSamplingRequestExtras({ temperature: 0.7, topP: 0.8, repetitionPenalty: 1.1, presencePenalty: 0.2, maxTokens: 512, seed: 42, enableThinking: false, responseFormat: { type: 'json_object' } });
  assert.equal(ex.top_p, 0.8);
  assert.equal(ex.repetition_penalty, 1.1);
  assert.equal(ex.max_tokens, 512);
  assert.equal(ex.seed, 42);
  assert.equal(ex.extra_body.enable_thinking, false);
  assert.ok(!('top_k' in ex) && !('min_p' in ex), 'top_k / min_p do not exist in WebLLM 0.2.89');

  const exThink = buildSamplingRequestExtras({ enableThinking: true, temperature: 0.6, topP: 0.95 });
  assert.ok(!exThink.extra_body || exThink.extra_body.enable_thinking !== false);
});

test('JSON response_format builds WebLLM-compatible {type:json_object, schema:string} only', () => {
  assert.deepEqual(listJsonPresetKeys(), ['off', 'json_object', 'contact', 'sentiment', 'custom']);
  const off = buildJsonResponseFormat('off', '');
  assert.equal(off.ok, true);
  assert.equal(off.responseFormat, null);

  const obj = buildJsonResponseFormat('json_object', '');
  assert.equal(obj.ok, true);
  assert.equal(obj.responseFormat.type, 'json_object');
  assert.equal(obj.responseFormat.schema, undefined);

  for (const k of ['contact', 'sentiment']) {
    const r = buildJsonResponseFormat(k, '');
    assert.equal(r.ok, true);
    assert.equal(r.responseFormat.type, 'json_object');
    const parsed = JSON.parse(r.responseFormat.schema);
    assert.equal(parsed.type, 'object');
    assert.ok(getJsonPreset(k));
  }

  const custom = buildJsonResponseFormat('custom', '{"type":"object","properties":{"ok":{"type":"boolean"}},"required":["ok"]}');
  assert.equal(custom.ok, true);
  assert.ok(typeof custom.responseFormat.schema === 'string');

  for (const bad of ['{broken', '[]', 'null', '{}']) {
    const r = buildJsonResponseFormat('custom', bad);
    assert.equal(r.ok, false, `should reject ${bad}`);
    assert.ok(r.errorZh && r.errorEn);
  }
});
