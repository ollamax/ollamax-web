import test from 'node:test';
import assert from 'node:assert/strict';
import { createMockAdapter } from '../../src/playground/engine-adapters.mjs';
import { normalizeGenerationError } from '../../src/playground/protocol.mjs';

test('MockAdapter gpuLostOnChat rejects with authentic OperationError and classifies as gpu-lost (not user abort)', async () => {
  const m = createMockAdapter({ loadMs: 10, intervalMs: 1, gpuLostOnChat: true });
  await m.load('Qwen3-0.6B-q4f16_1-MLC');
  let caught = null;
  try {
    await m.chat({ messages: [{ role: 'user', content: 'x' }], onDelta() {} });
  } catch (err) { caught = err; }
  assert.ok(caught, 'gpu loss must reject');
  assert.equal(caught.name, 'OperationError');
  const info = normalizeGenerationError(caught, { phase: 'chat', abortedByUser: false, online: true });
  assert.equal(info.kind, 'gpu-lost');
  m.dispose();
});

test('MockAdapter setConfig changes fault config mid-session without losing model readiness', async () => {
  const m = createMockAdapter({ loadMs: 10, intervalMs: 1 });
  await m.load('Qwen3-0.6B-q4f16_1-MLC');
  assert.equal(m.isReady(), true);
  assert.equal(m.setConfig({ gpuLostOnChat: true }), true);
  assert.equal(m.isReady(), true, 'setConfig must not unload model');
  await assert.rejects(m.chat({ messages: [{ role: 'user', content: 'x' }], onDelta() {} }));
  m.setConfig({ gpuLostOnChat: false, reply: '恢复成功', reasoning: '' });
  const out = await m.chat({ messages: [{ role: 'user', content: 'hi' }], onDelta() {} });
  assert.equal(out.text, '恢复成功');
  assert.equal(out.aborted, false);
  m.dispose();
});
