import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createMockAdapter } from '../../src/playground/engine-adapters.mjs';

describe('createMockAdapter · contract parity & fault knobs', () => {
  it('flags isMock true always and supports override support result', async () => {
    const m = createMockAdapter({ supportOverride: { supported: false, reason: 'mock-no-gpu', hasShaderF16: false } });
    assert.equal(m.isMock, true);
    assert.equal(m.kind, 'mock');
    assert.equal((await m.checkSupport()).reason, 'mock-no-gpu');
  });

  it('load emits monotonic progress ending at 1, populates cache, records calls', async () => {
    const m = createMockAdapter({ loadMs: 8 });
    const ps = [];
    const r = await m.load('Qwen3-0.6B-q4f16_1-MLC', { onProgress: (p) => ps.push(p.progress) });
    assert.equal(r.ok, true);
    assert.ok(ps.length >= 12);
    for (let i = 1; i < ps.length; i++) assert.ok(ps[i] >= ps[i - 1], 'progress must be monotonically non-decreasing');
    assert.equal(ps[ps.length - 1], 1);
    assert.equal(await m.hasCache('Qwen3-0.6B-q4f16_1-MLC'), true);
    assert.equal(m.isReady(), true);
  });

  it('abort mid-load rejects AbortError, stops further progress events and records abort-load', async () => {
    const m = createMockAdapter({ loadMs: 60 });
    const ac = new AbortController();
    const ps = [];
    setTimeout(() => ac.abort(), 6);
    await assert.rejects(() => m.load('m', { signal: ac.signal, onProgress: (p) => ps.push(p.progress) }), (e) => e.name === 'AbortError');
    const countAtAbort = ps.length;
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(ps.length, countAtAbort, 'no progress events fire after abort cleanup');
    assert.ok(m.calls.some((c) => c.op === 'abort-load'));
    assert.equal(m.isReady(), false);
  });

  it('chat streams reasoning tokens before answer tokens and aborts cleanly with partial text', async () => {
    const m = createMockAdapter({ loadMs: 2, intervalMs: 2, reasoning: '想想', reply: '答案文本' });
    await m.load('m');
    const deltas = [];
    const full = await m.chat({ messages: [], onDelta: (d) => deltas.push(d) });
    assert.equal(full.reasoning, '想想');
    assert.equal(full.text, '答案文本');
    assert.equal(deltas[0].reasoning, '想');
    assert.equal(deltas[deltas.length - 1].content, '本');

    const ac = new AbortController();
    setTimeout(() => ac.abort(), 4);
    const part = await m.chat({ messages: [], signal: ac.signal, onDelta: () => {} });
    assert.equal(part.aborted, true);
    assert.ok(part.text.length < '答案文本'.length);
    assert.ok(m.calls.some((c) => c.op === 'interrupt-chat'));
  });

  it('burstMode emits default 120 synchronous deltas without timers', async () => {
    const m = createMockAdapter({ loadMs: 5 });
    await m.load('m');
    let n = 0;
    const res = await m.chat({ messages: [], burstMode: true, onDelta: () => { n++; } });
    assert.equal(n, 120);
    assert.equal(res.chunks, 120);
  });

  it('fault knobs failLoadMessage, failChatMessage, gpuLostOnChat reproduce realistic failures', async () => {
    const m1 = createMockAdapter({ loadMs: 10, failLoadMessage: 'out of memory' });
    await assert.rejects(() => m1.load('m'), /out of memory/);
    assert.equal(m1.isReady(), false);

    const m2 = createMockAdapter({ loadMs: 10, failChatMessage: 'context window exceeded' });
    await m2.load('m');
    await assert.rejects(() => m2.chat({ messages: [] }), /context window exceeded/);

    const m3 = createMockAdapter({ loadMs: 10, intervalMs: 3, reply: '0123456789abcdef', gpuLostOnChat: true });
    await m3.load('m');
    await assert.rejects(() => m3.chat({ messages: [], onDelta: () => {} }), /mapAsync|GPUBuffer/);
  });

  it('deleteCache unloads VRAM and clears hasCache flag', async () => {
    const m = createMockAdapter({ loadMs: 10 });
    await m.load('model-A');
    assert.equal(await m.hasCache('model-A'), true);
    const d = await m.deleteCache('model-A');
    assert.equal(d.ok, true);
    assert.equal(await m.hasCache('model-A'), false);
    assert.equal(m.isReady(), false);
    assert.ok(m.calls.some((c) => c.op === 'deleteCache' && c.modelId === 'model-A'));
  });
});
