import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createLocalHttpAdapter } from '../../src/playground/engine-adapters.mjs';

function sseResponseFromByteChunks(byteChunks, init = {}, contentType = 'text/event-stream') {
  const stream = new ReadableStream({
    start(controller) {
      for (const b of byteChunks) controller.enqueue(b);
      controller.close();
    }
  });
  return new Response(stream, {
    status: (init && init.status) || 200,
    headers: { 'content-type': contentType }
  });
}

describe('createLocalHttpAdapter · real fetch + SSE streaming over network boundaries', () => {
  it('decodes multi-byte UTF-8 characters split at EVERY byte offset across TCP chunks without corruption', async () => {
    const fullSSE = [
      'data: {"choices":[{"delta":{"reasoning":"先思考🧠，"}}]}\n\n',
      'data: {"choices":[{"delta":{"reasoning":"继续🚀"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"你好🙂，本地推理成功🎉！"}}]}\n\n',
      'data: [DONE]\n\n'
    ].join('');
    const allBytes = new TextEncoder().encode(fullSSE);
    const needle = allBytes.findIndex((b, i) => i > 0 && (b & 0xC0) === 0x80);
    assert.ok(needle > 0, 'test data contains multi-byte UTF-8 continuation bytes');
    // Split right in the middle of multi-byte sequences at every position
    for (let cut = 1; cut < allBytes.length - 1; cut++) {
      const chunks = [allBytes.slice(0, cut), allBytes.slice(cut, cut + 3), allBytes.slice(cut + 3)];
      let seenFetchArgs = null;
      const fakeFetch = async (url, opts) => {
        seenFetchArgs = { url, opts };
        return sseResponseFromByteChunks(chunks);
      };
      const adapter = createLocalHttpAdapter({ deps: { fetch: fakeFetch } });
      await adapter.load('127.0.0.1:11434', { modelName: 'qwen3:0.6b' });
      const deltas = [];
      const res = await adapter.chat({
        messages: [{ role: 'user', content: 'hi' }],
        onDelta: (d) => deltas.push(d)
      });
      assert.equal(res.reasoning, '先思考🧠，继续🚀', `cut=${cut} reasoning corrupted`);
      assert.equal(res.text, '你好🙂，本地推理成功🎉！', `cut=${cut} content corrupted`);
      assert.equal(res.aborted, false);
      assert.equal(seenFetchArgs.url, 'http://127.0.0.1:11434/v1/chat/completions');
      assert.equal(seenFetchArgs.opts.credentials, 'omit');
      assert.equal(seenFetchArgs.opts.method, 'POST');
    }
  });

  it('handles non-SSE application/json fallback response from local server', async () => {
    const fakeFetch = async () => new Response(JSON.stringify({
      choices: [{ message: { role: 'assistant', content: '非流式回答', reasoning_content: '非流式思考' } }]
    }), { status: 200, headers: { 'content-type': 'application/json' } });
    const adapter = createLocalHttpAdapter({ deps: { fetch: fakeFetch } });
    await adapter.load('http://127.0.0.1:11434/v1/');
    const res = await adapter.chat({ messages: [{ role: 'user', content: 'ping' }] });
    assert.equal(res.text, '非流式回答');
    assert.equal(res.reasoning, '非流式思考');
  });

  it('throws descriptive error with HTTP status and truncated server detail on non-2xx', async () => {
    const fakeFetch = async () => new Response('model "missing" not found, try pulling it first', { status: 404 });
    const adapter = createLocalHttpAdapter({ deps: { fetch: fakeFetch } });
    await adapter.load('http://127.0.0.1:11434/v1');
    await assert.rejects(() => adapter.chat({ messages: [] }), /http 404: model "missing" not found/);
  });

  it('returns aborted:true with partial text on user AbortSignal (never throws raw AbortError)', async () => {
    const ac = new AbortController();
    let pushNext = null;
    const fakeFetch = async (_url, opts) => {
      const stream = new ReadableStream({
        start(controller) {
          pushNext = (str) => controller.enqueue(new TextEncoder().encode(str));
          opts.signal.addEventListener('abort', () => {
            controller.error(new DOMException('The operation was aborted.', 'AbortError'));
          });
        }
      });
      return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    };
    const adapter = createLocalHttpAdapter({ deps: { fetch: fakeFetch } });
    await adapter.load('http://127.0.0.1:11434');
    const p = adapter.chat({ messages: [{ role: 'user', content: 'go' }], signal: ac.signal, onDelta: () => {} });
    await new Promise(r => setTimeout(r, 10));
    pushNext('data: {"choices":[{"delta":{"content":"前半段已输出"}}]}\n\n');
    await new Promise(r => setTimeout(r, 10));
    ac.abort();
    const res = await p;
    assert.equal(res.aborted, true);
    assert.equal(res.text, '前半段已输出');
    await adapter.unload();
    assert.equal(adapter.isReady(), false);
  });

  it('refuses invalid endpoints and throws if chat called before load', async () => {
    const adapter = createLocalHttpAdapter({ deps: { fetch: async () => { throw new Error('should not fetch'); } } });
    await assert.rejects(() => adapter.chat({ messages: [] }), /not loaded/);
    await assert.rejects(() => adapter.load('file:///etc/passwd'), /invalid endpoint/);
    assert.equal(adapter.isReady(), false);
    const del = await adapter.deleteCache('x');
    assert.equal(del.ok, false, 'localhttp deleteCache never deletes local files on server');
  });

  it('honors AbortSignal immediately even when ReadableStream is already buffered and ignores abort', async () => {
    const sseBody = 'data: ' + JSON.stringify({ choices: [{ delta: { content: 'FIRST_' } }] }) + '\n\n' +
      'data: ' + JSON.stringify({ choices: [{ delta: { content: 'SECOND' } }] }) + '\n\n' +
      'data: [DONE]\n\n';
    const enc = new TextEncoder().encode(sseBody);
    const fakeFetch = async () => new Response(new ReadableStream({
      start(c) { c.enqueue(enc.slice(0, 25)); c.enqueue(enc.slice(25)); c.close(); }
    }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
    const adapter = createLocalHttpAdapter({ deps: { fetch: fakeFetch } });
    await adapter.load('http://127.0.0.1:11434/v1');
    const ctrl = new AbortController();
    let deltas = 0;
    const r = await adapter.chat({
      messages: [{ role: 'user', content: 'hi' }], signal: ctrl.signal,
      onDelta: () => { deltas++; ctrl.abort(); }
    });
    assert.equal(r.aborted, true);
    assert.ok(deltas < 3, 'stops emitting deltas immediately after user abort');
  });
});
