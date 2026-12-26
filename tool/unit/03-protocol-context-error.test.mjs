import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildContextMessages, normalizeLocalEndpoint, normalizeGenerationError, createThinkSplitter
} from '../../src/playground/protocol.mjs';

describe('buildContextMessages · token budget & ChatML ordering', () => {
  it('keeps system prompt first and drops oldest user/assistant pairs to fit maxChars', () => {
    const history = [];
    for (let i = 0; i < 20; i++) {
      history.push({ role: 'user', content: '问' + i + 'x'.repeat(180) });
      history.push({ role: 'assistant', content: '答' + i + 'y'.repeat(180) });
    }
    const out = buildContextMessages(history, { systemPrompt: 'SYS', maxChars: 1200, maxTurns: 12 });
    assert.equal(out[0].role, 'system');
    assert.equal(out[0].content, 'SYS');
    assert.equal(out[1].role, 'user', 'must start non-system turns with user role');
    const nonSysChars = out.slice(1).reduce((s, m) => s + m.content.length, 0);
    assert.ok(nonSysChars <= 1200, 'non-system content respects char budget');
    assert.ok(out[out.length - 1].content.includes('19'), 'keeps newest turns');
  });

  it('drops leading assistant-only orphan turn when trimming history', () => {
    const out = buildContextMessages([
      { role: 'assistant', content: 'orphan assistant message that is very old' },
      { role: 'user', content: 'hello' },
      { role: 'assistant', content: 'world' }
    ], { systemPrompt: '', maxChars: 500, maxTurns: 12 });
    assert.equal(out[0].role, 'user');
  });

  it('truncates a single gigantic user message preserving head and tail with ellipsis', () => {
    const huge = 'HEAD-' + '中'.repeat(9000) + '-TAIL';
    const out = buildContextMessages([{ role: 'user', content: huge }], { systemPrompt: 'S', maxChars: 600, maxTurns: 4 });
    const last = out[out.length - 1];
    assert.ok(last.content.length <= 600);
    assert.ok(last.content.startsWith('HEAD-'));
    assert.ok(last.content.endsWith('-TAIL'));
    assert.ok(last.content.includes('…'));
  });

  it('filters empty/invalid entries and never throws on non-array input', () => {
    const out = buildContextMessages([null, { role: 'tool', content: 'x' }, { role: 'user', content: '   ' }, { role: 'user', content: 'ok' }], { maxChars: 300 });
    assert.equal(out.length, 1);
    assert.equal(out[0].content, 'ok');
    assert.ok(Array.isArray(buildContextMessages(null, {})));
  });
});

describe('normalizeLocalEndpoint · URL safety & normalization', () => {
  it('normalizes bare host, trailing slash, and full completions URL to /v1 base', () => {
    for (const input of [
      'http://127.0.0.1:11434',
      'http://127.0.0.1:11434/',
      '127.0.0.1:11434',
      'http://127.0.0.1:11434/v1/',
      'http://127.0.0.1:11434/v1/chat/completions'
    ]) {
      const r = normalizeLocalEndpoint(input);
      assert.equal(r.ok, true, input);
      assert.equal(r.baseUrl, 'http://127.0.0.1:11434/v1', input);
      assert.equal(r.isLocalhost, true);
    }
  });

  it('flags localhost, IPv6 ::1 and non-local LAN addresses correctly', () => {
    assert.equal(normalizeLocalEndpoint('http://localhost:11434').isLocalhost, true);
    assert.equal(normalizeLocalEndpoint('http://[::1]:11434/v1').isLocalhost, true);
    assert.equal(normalizeLocalEndpoint('http://192.168.1.50:11434/v1').isLocalhost, false);
    assert.equal(normalizeLocalEndpoint('https://127.0.0.1.evil.com/v1').isLocalhost, false);
  });

  it('blocks non-http protocols and embedded credentials', () => {
    for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,x', 'ws://127.0.0.1:11434', 'http://user:pw@127.0.0.1:11434', '']) {
      assert.equal(normalizeLocalEndpoint(bad).ok, false, bad + ' must be rejected');
    }
  });
});

describe('normalizeGenerationError · real-world failure taxonomy', () => {
  it('user-aborted flag always yields kind abort', () => {
    const r = normalizeGenerationError(new Error('whatever'), { abortedByUser: true });
    assert.equal(r.kind, 'abort');
    assert.equal(r.aborted, true);
  });

  it('GPU device loss / mapAsync / OOM (Error OR plain string rejection from Worker) -> gpu-lost', () => {
    for (const err of [
      new Error("Failed to execute 'mapAsync' on 'GPUBuffer': A valid external Instance reference no longer exists."),
      "GPUBuffer mapAsync failed: VK_ERROR_DEVICE_LOST",
      new Error('WebGPU out of memory allocating 1400MB'),
      new Error('GPUDevice device lost')
    ]) {
      const r = normalizeGenerationError(err, { phase: 'chat' });
      assert.equal(r.kind, 'gpu-lost', String(err));
      assert.equal(r.recoverable, true);
      assert.ok(r.messageZh.includes('重新加载'));
    }
  });

  it('GPU error regex takes priority over misleading AbortError name', () => {
    const err = new Error("mapAsync failed on GPUBuffer");
    err.name = 'AbortError';
    assert.equal(normalizeGenerationError(err, { phase: 'chat' }).kind, 'gpu-lost');
  });

  it('network failures give mirror guidance during loading and CORS/local-port guidance during chat', () => {
    const loadErr = normalizeGenerationError(new TypeError('Failed to fetch'), { phase: 'loading' });
    assert.equal(loadErr.kind, 'network');
    assert.ok(loadErr.messageZh.includes('镜像'));
    assert.ok(loadErr.messageZh.includes('魔搭') && loadErr.messageEn.includes('ModelScope'));
    const chatErr = normalizeGenerationError(new TypeError('fetch failed'), { phase: 'chat' });
    assert.equal(chatErr.kind, 'network');
    assert.ok(chatErr.messageZh.includes('CORS'));
  });

  it('loading AbortError without user-abort is treated as load timeout/interruption, not user stop', () => {
    const e = new Error('timed out');
    e.name = 'AbortError';
    const r = normalizeGenerationError(e, { phase: 'loading', abortedByUser: false });
    assert.equal(r.kind, 'load-failed');
    assert.equal(r.aborted, false);
  });

  it('string errors without Error wrapper never crash formatter', () => {
    const r = normalizeGenerationError('some raw worker failure', { phase: 'loading' });
    assert.equal(r.kind, 'load-failed');
    assert.ok(r.detail.length > 0);
  });
});


  it('classifies HTTP 429/401/404/5xx by status with actionable bilingual messages', () => {
    const mk = (st, msg) => { const e = new Error(msg); e.status = st; return e; };
    assert.equal(normalizeGenerationError(mk(429, 'http 429: Too Many Requests'), { phase: 'chat' }).kind, 'rate-limit');
    assert.equal(normalizeGenerationError(mk(401, 'http 401'), { phase: 'chat' }).kind, 'auth-required');
    assert.equal(normalizeGenerationError(mk(403, 'http 403'), { phase: 'chat' }).kind, 'auth-required');
    assert.equal(normalizeGenerationError(mk(404, 'http 404: model not found'), { phase: 'chat' }).kind, 'not-found');
    assert.equal(normalizeGenerationError(mk(503, 'http 503'), { phase: 'chat' }).kind, 'server-error');
    const n = normalizeGenerationError(mk(404, 'http 404'), { phase: 'chat' });
    assert.match(n.messageZh, /ollama pull qwen3:0\.6b/);
  });

  it('does NOT misclassify internal JS TypeErrors as network errors just because phase=chat', () => {
    const e = new TypeError("Cannot read properties of undefined (reading 'content')");
    assert.notEqual(normalizeGenerationError(e, { phase: 'chat' }).kind, 'network');
    const netErr = new TypeError('fetch failed');
    assert.equal(normalizeGenerationError(netErr, { phase: 'chat' }).kind, 'network');
  });

  it('ThinkSplitter.end() reports reset mode answer even when think tag never closed', () => {
    const sp = createThinkSplitter();
    const f = sp.feed('<think>unfinished thought');
    const tail = sp.end();
    assert.equal(tail.mode, 'answer');
    assert.match(f.reasoning + tail.reasoning, /unfinished thought/);
  });
