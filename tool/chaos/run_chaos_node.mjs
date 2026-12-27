/**
 * Ollamax · Deterministic seeded Chaos & Differential Fuzz suite (in-process Node, sub-second target).
 * Every trial uses mulberry32 PRNG seeds (100% reproducible on failure — failing seed printed).
 * No DOM mocks needed: pure protocol/core modules + engine adapters with injected fetch/import/worker doubles.
 */
import { performance } from 'node:perf_hooks';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { createPRNG } from '../../src/core/prng.mjs';
import { createStore } from '../../src/core/store.mjs';
import { createSSEParser, createThinkSplitter, normalizeGenerationError, parseChatCompletionDelta } from '../../src/playground/protocol.mjs';
import { createLocalHttpAdapter } from '../../src/playground/engine-adapters.mjs';
import { parseMarkdownBlocks, parseInlineTokens, formatJsonSafe, tokenizeJsonHighlight } from '../../src/playground/rich-text.mjs';
import { sanitizeSampling, buildSamplingRequestExtras, buildJsonResponseFormat, createPromptStreamNormalizer } from '../../src/playground/sampling.mjs';
import { planHistoryTrim, computeContextBudget, estimateTokens } from '../../src/playground/metrics.mjs';
import { truncateForUserEdit, truncateForAssistantRegenerate, removeConversationTurn, parseSessionsBundle, serializeSessionsBundle } from '../../src/playground/sessions.mjs';
import { sha256Hex, formatWebVersion, isValidWebVersion, normalizeCatalog, searchReleases, getNewerReleases, summarizeNewerFixes, formatBugReport } from '../../src/modules/releases/logic.mjs';

const t0 = performance.now();
const domains = [];
function record(name, trials, fnMs, extra = {}) {
  domains.push({ name, trials, ms: Math.round(fnMs * 100) / 100, ...extra });
}

// Timeout promise with guaranteed timer cleanup + unref: never leaves orphan timers holding Node event loop alive.
function raceWithTimeout(promise, ms, labelOrErr) {
  let t = null;
  const to = new Promise((_, rej) => {
    t = setTimeout(() => rej(typeof labelOrErr === 'function' ? labelOrErr() : new Error(labelOrErr || ('TIMEOUT ' + ms + 'ms'))), ms);
    if (t && typeof t.unref === 'function') t.unref();
  });
  return Promise.race([promise, to]).finally(() => { if (t !== null) clearTimeout(t); });
}

const TH_OPEN = '<think>', TH_CLOSE = '</think>';
function referenceThink(full) {
  let mode = 'answer', reasoning = '', content = '', i = 0;
  while (i < full.length) {
    const target = mode === 'answer' ? TH_OPEN : TH_CLOSE;
    if (full.startsWith(target, i)) {
      mode = mode === 'answer' ? 'think' : 'answer';
      i += target.length;
      continue;
    }
    if (mode === 'think') reasoning += full[i];
    else content += full[i];
    i += 1;
  }
  return { reasoning, content };
}

function randSlice(prng, text, minC = 1, maxC = 60) {
  const out = [];
  let i = 0;
  while (i < text.length) {
    const n = prng.int(minC, Math.min(maxC, text.length - i));
    out.push(text.slice(i, i + n));
    i += n;
  }
  return out;
}

/* --------------------------------------------------------------------------
 * 1. SSE Differential Fuzz (300 random chunkings vs independent reference model)
 * ------------------------------------------------------------------------ */
{
  const tA = performance.now();
  function referenceSSE(text) {
    const norm = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const lines = norm.split('\n');
    // Trailing newline produces empty tail token; handle identically to streaming line-end + flush:
    let dataLines = [];
    const events = [];
    const flushLine = (line) => {
      if (line === '') {
        if (dataLines.length) { events.push(dataLines.join('\n')); dataLines = []; }
        return;
      }
      if (line.charAt(0) === ':') return;
      const c = line.indexOf(':');
      const field = c === -1 ? line : line.slice(0, c);
      let val = c === -1 ? '' : line.slice(c + 1);
      if (val.charAt(0) === ' ') val = val.slice(1);
      if (field === 'data') dataLines.push(val);
    };
    // If text ends with newline, last split item is '' AFTER a complete line that already fired — equivalent to process all:
    for (let i = 0; i < lines.length; i++) flushLine(lines[i]);
    if (dataLines.length) { events.push(dataLines.join('\n')); dataLines = []; }
    return events;
  }
  const lineSamples = [
    'data: {"a":1}', 'data:中文😀🎉', 'data:  leading', 'data:', 'data: multi',
    ': heartbeat ping', ':', 'event: message', 'id: 42', 'retry: 300', 'ignored-field: xyz'
  ];
  let totalEvents = 0;
  for (let trial = 0; trial < 300; trial++) {
    const prng = createPRNG(0x5e0000 + trial);
    const lines = [];
    const numLines = prng.int(1, 28);
    for (let k = 0; k < numLines; k++) {
      lines.push(prng.pick(lineSamples) + (prng.next() < 0.3 ? ' tail' + k : ''));
      // Sometimes leave a blank line to dispatch
      if (prng.next() < 0.35) lines.push('');
    }
    if (prng.next() < 0.8) lines.push('');
    const sep = prng.pick(['\n', '\r\n', '\r']);
    const text = lines.join(sep) + (prng.next() < 0.7 ? sep : '');
    const expected = referenceSSE(text);
    // Randomize line endings per line in half of trials to stress mixed CRLF/LF/CR boundaries
    let wire = text;
    if (prng.next() < 0.5) {
      wire = lines.map(l => l + prng.pick(['\n', '\r\n', '\r'])).join('');
      if (prng.next() < 0.3) wire += '\n'; // ensure last line terminated
      // For mixed separators reference normalize handles trailing single newline properly too:
    }
    const exp2 = referenceSSE(wire);
    const p = createSSEParser();
    const got = [];
    for (const ch of randSlice(prng, wire, 1, 12)) got.push(...p.feed(ch));
    got.push(...p.end());
    try {
      assert.deepEqual(got, exp2, `SSE mismatch trial=${trial} wire=${JSON.stringify(wire.slice(0, 200))}`);
    } catch (e) {
      console.error(`CHAOS SSE FAILURE seed=${0x5e0000 + trial}`);
      throw e;
    }
    totalEvents += got.length;
  }
  record('sse_differential_chunking_fuzz', 300, performance.now() - tA, { eventsChecked: totalEvents });
}

/* --------------------------------------------------------------------------
 * 2. ThinkSplitter Differential Fuzz (1,000 random chunkings + end() flush)
 * ------------------------------------------------------------------------ */
{
  const tA = performance.now();

  const vocab = ['<think>', '</think>', '<th', '</th', '<', '>', '<thinker>', '<think ', '</thx>', 'abc', '思考', '🤖', '\n', ' ', 'X<', '<<think>>'];
  for (let trial = 0; trial < 1000; trial++) {
    const prng = createPRNG(0x7a1000 + trial);
    let s = '';
    const n = prng.int(2, 35);
    for (let k = 0; k < n; k++) s += prng.pick(vocab);
    const exp = referenceThink(s);
    const sp = createThinkSplitter();
    let reasoning = '', content = '';
    for (const ch of randSlice(prng, s, 1, 15)) {
      const r = sp.feed(ch);
      reasoning += r.reasoning; content += r.content;
    }
    const tail = sp.end();
    reasoning += tail.reasoning; content += tail.content;
    try {
      assert.equal(reasoning, exp.reasoning, `reasoning mismatch trial=${trial} input=${JSON.stringify(s)}`);
      assert.equal(content, exp.content, `content mismatch trial=${trial} input=${JSON.stringify(s)}`);
      assert.equal(tail.mode, 'answer', 'end() must reset mode to answer');
      // After end(), splitter must be clean for next turn reuse!
      const after = sp.feed('NEXT');
      assert.deepEqual({ reasoning: after.reasoning, content: after.content, mode: after.mode }, { reasoning: '', content: 'NEXT', mode: 'answer' }, 'reuse after end() clean');
    } catch (e) {
      console.error(`CHAOS THINK FAILURE seed=${0x7a1000 + trial} input=${JSON.stringify(s)}`);
      throw e;
    }
  }
  record('think_splitter_differential_fuzz', 1000, performance.now() - tA);
}

/* --------------------------------------------------------------------------
 * 3. LocalHttpAdapter Transport Chaos (random byte cuts across UTF-8, flaky HTTP, malformed SSE, mid-stream aborts)
 * ------------------------------------------------------------------------ */
{
  const tA = performance.now();
  const textCorpus = [
    '你好，我是 Qwen3！👋✨ 这是一段包含多字节 UTF-8（äöüéß、中文、emoji 🚀🦙）的流式回复。'.repeat(3),
    'Plain ASCII answer with "quotes", \\slashes and unicode snowman ☃\nSecond paragraph.', 
    '<think>思考过程：逐步推理 α+β=γ 🧮</think>\n\n最终答案：**42**。🎯'
  ];
  const failTypes = ['none', 'http_429', 'http_500', 'http_503_html', 'mid_stream_network_drop', 'abort_early'];
  let abortedOrNetworkFails = 0, httpFails = 0, cleanOk = 0;
  for (let trial = 0; trial < 180; trial++) {
    const prng = createPRNG(0xc40000 + trial);
    const mode = prng.pick(failTypes);
    const fullText = prng.pick(textCorpus);
    // Slice by code points (never split surrogate pairs at JSON construction; UTF-8 byte splitting happens on `bytes` below!)
    const cps = Array.from(fullText);
    const eventBlocks = [];
    for (let i = 0; i < 18; i++) {
      const chunk = cps.slice(Math.floor(i * cps.length / 18), Math.floor((i + 1) * cps.length / 18)).join('');
      if (prng.next() < 0.15) eventBlocks.push(': ping-keepalive');
      if (prng.next() < 0.08) eventBlocks.push('data: {malformed-json-not-json');
      eventBlocks.push('data: ' + JSON.stringify({ choices: [{ delta: { content: chunk } }] }));
    }
    eventBlocks.push('data: [DONE]');
    // Proper SSE framing: each event terminated by a blank line (CRLF CRLF)
    const wire = eventBlocks.map(b => b + '\r\n\r\n').join('');
    const bytes = new TextEncoder().encode(wire);

    // Random byte-slice plan (cut anywhere inside multi-byte UTF-8 sequences)
    const cuts = [0];
    while (cuts[cuts.length - 1] < bytes.length) {
      cuts.push(Math.min(bytes.length, cuts[cuts.length - 1] + prng.int(1, 23)));
    }
    const ctrl = new AbortController();
    // Build proper per-stream pull closure
    const makeFetch = () => async () => {
      if (mode === 'http_429') return new Response('Too Many Requests: rate limited', { status: 429, headers: { 'content-type': 'text/plain' } });
      if (mode === 'http_500') return new Response(JSON.stringify({ error: { message: 'engine internal fault' } }), { status: 500, headers: { 'content-type': 'application/json' } });
      if (mode === 'http_503_html') return new Response('<html>503 Service Unavailable</html>', { status: 503, headers: { 'content-type': 'text/html' } });
      let i = 0;
      return new Response(new ReadableStream({
        pull(controller) {
          if (i >= cuts.length - 1) { controller.close(); return; }
          const chunk = bytes.slice(cuts[i], cuts[i + 1]);
          i++;
          if (mode === 'mid_stream_network_drop' && i === Math.max(2, Math.floor((cuts.length - 1) * 0.5))) {
            controller.error(new Error('chaos: network connection reset by peer mid-stream'));
            return;
          }
          if (mode === 'abort_early' && i === 3) {
            ctrl.abort();
          }
          controller.enqueue(chunk);
        }
      }), { status: 200, headers: { 'content-type': 'text/event-stream; charset=utf-8' } });
    };

    const a = createLocalHttpAdapter({ deps: { fetch: makeFetch() } });
    await a.load('http://127.0.0.1:11434/v1', { modelName: 'qwen3:0.6b' });
    let r, caught = null;
    try {
      r = await raceWithTimeout(
        a.chat({ messages: [{ role: 'user', content: 'go' }], signal: ctrl.signal, onDelta: () => {} }),
        1500,
        'CHAOS TIMEOUT trial ' + trial + ' mode ' + mode
      );
    } catch (e) { caught = e; }
    if (caught && caught.message && caught.message.includes('CHAOS TIMEOUT')) throw caught;

    if (mode === 'none') {
      assert.equal(caught, null, `clean mode threw: ${caught && caught.stack}`);
      const exp = referenceThink(fullText);
      assert.equal(r.text, exp.content, `reconstructed content mismatch after random UTF-8 byte fragmentation (trial ${trial})`);
      assert.equal(r.reasoning, exp.reasoning, `reconstructed reasoning mismatch after random UTF-8 byte fragmentation (trial ${trial})`);
      cleanOk++;
    } else if (mode === 'http_429' || mode === 'http_500' || mode === 'http_503_html') {
      assert(caught, 'HTTP error status must reject');
      const norm = normalizeGenerationError(caught, { online: true });
      assert(typeof norm.kind === 'string' && norm.kind.length > 0);
      assert(typeof norm.messageZh === 'string' && norm.messageZh.length > 0);
      assert(typeof norm.messageEn === 'string' && norm.messageEn.length > 0);
      if (mode === 'http_429') assert.equal(norm.kind, 'rate-limit');
      httpFails++;
    } else if (mode === 'mid_stream_network_drop') {
      // Either rejects with network Error or is handled — must NOT hang and must normalize cleanly
      if (caught) {
        const norm = normalizeGenerationError(caught, { online: true });
        assert(typeof norm.kind === 'string' && norm.kind.length > 0);
      }
      abortedOrNetworkFails++;
    } else if (mode === 'abort_early') {
      assert.equal(caught, null, 'user abort must return partial result, not throw');
      assert.equal(r.aborted, true, 'user abort returns aborted:true');
      assert(fullText.startsWith(r.text.slice(0, Math.min(r.text.length, 60))), 'partial text is prefix-consistent with clean stream');
      abortedOrNetworkFails++;
    }
  }
  record('localhttp_transport_chaos', 180, performance.now() - tA, { cleanOk, httpFails, abortedOrNetworkFails });
}

/* --------------------------------------------------------------------------
 * 4. Store State-Machine Chaos (4,000 randomized ops incl. mid-emit unsubscribe, bad inputs)
 * ------------------------------------------------------------------------ */
{
  const tA = performance.now();
  const store = createStore({ count: 0, tag: 'init', list: [] });
  const log = [];
  const unsubs = [];
  let expectedListeners = 0;
  const prng = createPRNG(0x5707e);
  for (let step = 0; step < 4000; step++) {
    const op = prng.int(1, 8);
    if (op === 1) {
      const delta = prng.int(-3, 5);
      store.setState((s) => ({ count: s.count + delta }));
      if (step % 7 === 0) assert(Object.isFrozen(store.getState()), 'state snapshot frozen');
    } else if (op === 2) {
      const cur = store.getState();
      const beforeLogLen = log.length;
      store.setState({ tag: cur.tag }); // same primitive value -> no notify expected
      assert.equal(log.length, beforeLogLen, 'shallow-equal single-key partial must not emit');
    } else if (op === 3) {
      store.setState({ tag: 's' + step });
    } else if (op === 4) {
      const tag = () => log.push('A');
      const off = store.subscribe(tag);
      expectedListeners++;
      unsubs.push({ off, done: false });
    } else if (op === 5) {
      const live = unsubs.filter(u => !u.done);
      if (live.length) {
        const pick = prng.pick(live);
        pick.off();
        pick.off(); // idempotent double-unsubscribe must not throw
        pick.done = true;
        expectedListeners--;
      }
    } else if (op === 6) {
      // Selector subscriber: must only fire when selected slice changes
      let hits = 0;
      const offSel = store.subscribe((s) => s.count, () => { hits++; });
      store.setState({ tag: 'no-count-change' });
      assert.equal(hits, 0, 'selector subscriber must NOT fire when selected slice unchanged');
      offSel();
    } else if (op === 7) {
      // Self-unsubscribing listener during emit must not corrupt other listeners
      let otherCalled = 0;
      let offSelf = null;
      offSelf = store.subscribe(() => { if (offSelf) offSelf(); });
      const offOther = store.subscribe(() => { otherCalled++; });
      const n0 = store.getState().count;
      store.setState({ count: n0 + 1 });
      assert.equal(otherCalled, 1, 'listener added alongside self-removing listener still called exactly once');
      offOther();
    } else {
      store.setState({ list: store.getState().list.concat([step]).slice(-4) });
      assert(Array.isArray(store.getState().list));
    }
    const st = store.getState();
    assert(typeof st.count === 'number' && Number.isFinite(st.count));
    assert(typeof st.tag === 'string');
    assert(Object.isFrozen(st));
  }
  for (const u of unsubs) if (!u.done) u.off();
  record('store_state_machine_chaos', 4000, performance.now() - tA);
}

/* --------------------------------------------------------------------------
 * 5. WebLLM random-abort & settlement chaos (no load latch deadlocks, workers terminated)
 * ------------------------------------------------------------------------ */
{
  const tA = performance.now();
  const { createWebLLMAdapter } = await import('../../src/playground/engine-adapters.mjs');
  const fakeMod = {
    WebWorkerMLCEngine: class {
      constructor(w) { this.w = w; this.closed = false; }
      async reload(id, opts, cfg, onProg) {
        if (onProg) onProg({ progress: 0.3, text: 'loading' });
        const d = this._delay || 5;
        await new Promise(r => setTimeout(r, d));
        this._id = id;
      }
      async chatCompletion(opts) {
        return { async *[Symbol.asyncIterator]() { yield { choices: [{ delta: { content: 'ok' } }] }; } };
      }
      async unload() { this._id = null; }
      async hasModelInCache() { return false; }
      async resetChat() {}
    },
    prebuiltAppConfig: { model_list: [], cacheBackend: 'cache' },
    DeleteCacheType: { ALL: 'all', MODEL: 'model' }
  };
  let settled = 0, abortedCount = 0, recoveredRetries = 0;
  for (let trial = 0; trial < 60; trial++) {
    const prng = createPRNG(0xab000 + trial);
    const workers = [];
    const a = createWebLLMAdapter({ deps: {
      importModule: async () => fakeMod,
      createWorker: () => {
        const w = { terminated: false, postMessage() {}, addEventListener(t, fn) { if (t === 'message') queueMicrotask(() => fn({ data: { kind: 'ollamax-pg-worker-ready' } })); }, removeEventListener() {}, terminate() { this.terminated = true; } };
        workers.push(w);
        return w;
      }
    } });
    const ctrl = new AbortController();
    const delay = prng.int(0, 12);
    const abortTimer = setTimeout(() => ctrl.abort(), delay);
    if (abortTimer && typeof abortTimer.unref === 'function') abortTimer.unref();
    let res, retry;
    try {
      const p = a.load('Qwen3-0.6B-q4f32_1-MLC', { signal: ctrl.signal, onProgress: () => {} })
        .then(() => ({ ok: true }), (e) => ({ ok: false, err: e }));
      res = await raceWithTimeout(p, 1000, 'LOAD LATCH HANG trial ' + trial);
      settled++;
      if (!res.ok) abortedCount++;
      // Immediately retry after abort/fail: must NEVER say "A model load is already in progress" latch forever!
      retry = await raceWithTimeout(
        a.load('Qwen3-0.6B-q4f32_1-MLC', { onProgress: () => {} }).then(() => 'ok', (e) => String(e.message || e)),
        1000,
        'retry-timeout'
      );
    } finally {
      clearTimeout(abortTimer);
    }
    if (retry === 'ok') recoveredRetries++;
    else assert(!retry.includes('already in progress'), 'load latch stuck after abort! ' + retry);
    await a.dispose();
    for (const w of workers) assert.equal(w.terminated, true, 'dispose must terminate every spawned worker');
  }
  record('webllm_abort_and_latch_chaos', 60, performance.now() - tA, { settled, rejectedOrAborted: abortedCount, cleanRetries: recoveredRetries });
}

/* --------------------------------------------------------------------------
 * 6. Hostile error normalization fuzz (500 hostile values — must NEVER throw)
 * ------------------------------------------------------------------------ */
{
  const tA = performance.now();
  const throwingProxy = new Proxy({}, { get() { throw new Error('proxy trap on get'); }, ownKeys() { throw new Error('proxy trap on ownKeys'); } });
  const getterTrap = { get name() { throw new Error('name getter trap'); }, get message() { throw new Error('msg getter trap'); }, get stack() { throw new Error('stack getter trap'); } };
  const circ = {}; circ.self = circ; circ.name = 'Error'; circ.message = 'circular refs';
  const inputs = [
    null, undefined, 0, NaN, Infinity, '', false, true, 0n, Symbol('err'), throwingProxy, getterTrap, circ,
    new Error('GPUDevice lost: device lost while mapping'), { message: 'mapAsync failed', name: 'AbortError' },
    new Error('x'.repeat(300000)), { error: { message: 'nested' } }, ['a', 'b'], 'Failed to fetch', 'HTTP 503'
  ];
  const kinds = new Set();
  for (let i = 0; i < 500; i++) {
    const v = inputs[i % inputs.length];
    for (const fn of [() => normalizeGenerationError(v, i % 3 === 0 ? { online: false } : (i % 3 === 1 ? 'bad-context' : { online: true })), () => parseChatCompletionDelta(v)]) {
      const out = fn();
      assert(out !== undefined, 'never returns undefined unexpectedly');
    }
    const n = normalizeGenerationError(v, { online: true });
    assert(typeof n.kind === 'string' && n.kind.length > 0);
    assert(typeof n.messageZh === 'string' && n.messageZh.length > 0 && n.messageZh.length < 900, 'messageZh bounded');
    assert(typeof n.messageEn === 'string' && n.messageEn.length > 0 && n.messageEn.length < 900, 'messageEn bounded');
    assert(typeof n.recoverable === 'boolean');
    kinds.add(n.kind);
  }
  record('hostile_error_normalization_fuzz', 500, performance.now() - tA, { distinctKinds: kinds.size });
}

/* --------------------------------------------------------------------------
 * 7. Markdown / Inline / JSON Tokenizer Hostile & XSS Fuzz (4,500 trials)
 * ------------------------------------------------------------------------ */
{
  const tA = performance.now();
  const tokens = [
    '```python\n', '```\n', '~~~\n', '# 标题 ', '## H2 ', '> 引用', '- 项 ', '1. 有序 ', '---\n',
    '| a | b |\n|---|---|\n| 1 | 2 |\n', '**bold**', '*em*', '_snake_case_', '`code`', '~~del~~',
    '[x](javascript:alert(1))', '[x](data:text/html,x)', '[ok](https://example.com/a?b=1)', '<script>alert(1)</script>',
    '<img src=x onerror=alert(1)>', '```unclosed\nconst a = 1;', 'aaaa'.repeat(40), '**'.repeat(60), '|'.repeat(80),
    '\u0000\u202e\u200b', '🧪🎉', '汉字', '  \n\n', '__proto__', 'constructor'
  ];
  const allowedInline = new Set(['text', 'code', 'strong', 'em', 'del', 'link']);
  const prng = createPRNG(0x5a7f00d);
  for (let trial = 0; trial < 1600; trial++) {
    let s = '';
    const parts = prng.int(1, 16);
    for (let j = 0; j < parts; j++) s += tokens[prng.int(0, tokens.length - 1)];
    if (trial % 400 === 0) s = s.repeat(4); // exercise large input caps too
    const blocks = parseMarkdownBlocks(s);
    assert(Array.isArray(blocks) && blocks.length <= 600);
    for (const b of blocks) {
      assert(typeof b.type === 'string');
      if (b.type === 'code') assert(typeof b.code === 'string' && typeof b.lang === 'string');
      if (b.type === 'list') assert(Array.isArray(b.items));
      if (b.type === 'table') assert(Array.isArray(b.headers) && Array.isArray(b.rows));
    }
    const inline = parseInlineTokens(s);
    for (const t of inline) {
      assert(allowedInline.has(t.type), 'unexpected inline token type ' + t.type);
      assert(typeof t.text === 'string');
      if (t.children) {
        for (const c of t.children) assert(allowedInline.has(c.type));
      }
      if (t.type === 'link') {
        assert(t.href.startsWith('http://') || t.href.startsWith('https://'), 'unsafe href scheme: ' + t.href);
        assert(!/^(javascript|data|vbscript):/i.test(t.href));
      }
    }
    const fmt = formatJsonSafe(s);
    assert(typeof fmt.pretty === 'string' && typeof fmt.ok === 'boolean');
    const jt = tokenizeJsonHighlight(fmt.pretty);
    assert.equal(jt.map((x) => x.text).join(''), fmt.pretty.slice(0, 120000), 'JSON highlight tokens must be lossless');
  }
  record('markdown_xss_json_ast_fuzz', 1600, performance.now() - tA);
}

/* --------------------------------------------------------------------------
 * 8. Sampling, XGrammar JSON Schema & Context Budget Invariant Chaos (3,600 trials)
 * ------------------------------------------------------------------------ */
{
  const tA = performance.now();
  const prng = createPRNG(0xc0ffee88);
  const weirdNums = [NaN, Infinity, -Infinity, -100, -2, -0.5, 0, 0.0001, 0.6, 1, 1.5, 2, 5, 999, 'abc', '', null, undefined, {}];
  const prebuiltContents = Array.from({ length: 16 }, (_, k) => 'm' + k + ' 测试内容 '.repeat((k % 5) + 1));
  const modeKeys = ['off', 'json_object', 'contact', 'sentiment', 'custom', 'evil-mode'];
  const schemaInputs = [
    '', '{}', '[]', 'null', '{"type":"object"}', '{"type":"object","properties":{"a":{"type":"string"}}}',
    '{"type":"object","properties":', '{"__proto__":{"polluted":1},"type":"object"}', '{"enum":["a","b"]}',
    '{"type":"object","properties":{"x":{"type":"string"}}}'.repeat(5), '   {"type": "number"}   '
  ];
  for (let trial = 0; trial < 1600; trial++) {
    const enThink = prng.pick([true, false, undefined]);
    const sIn = {
      temperature: prng.pick(weirdNums),
      topP: prng.pick(weirdNums),
      repetitionPenalty: prng.pick(weirdNums),
      presencePenalty: prng.pick(weirdNums),
      seed: prng.pick(weirdNums)
    };
    const clean = sanitizeSampling(sIn, enThink).values;
    assert(Number.isFinite(clean.temperature) && clean.temperature >= 0 && clean.temperature <= 2);
    assert(Number.isFinite(clean.topP) && clean.topP >= 0.01 && clean.topP <= 1);
    assert(Number.isFinite(clean.repetitionPenalty) && clean.repetitionPenalty >= 0.5 && clean.repetitionPenalty <= 2);
    assert(Number.isFinite(clean.presencePenalty) && clean.presencePenalty >= -2 && clean.presencePenalty <= 2);
    assert(clean.seed === null || (Number.isInteger(clean.seed) && clean.seed >= 0 && clean.seed <= 2147483647));
    const extras = buildSamplingRequestExtras(Object.assign({}, sIn, { enableThinking: enThink, maxTokens: prng.int(-50, 99999) }));
    assert(!('top_k' in extras) && !('min_p' in extras), 'unsupported WebLLM fields top_k/min_p must never be emitted');
    if (extras.response_format) assert.equal(extras.response_format.type, 'json_object');

    const r = buildJsonResponseFormat(prng.pick(modeKeys), prng.pick(schemaInputs));
    assert(typeof r.ok === 'boolean');
    if (r.ok) {
      if (r.responseFormat !== null) {
        assert.equal(r.responseFormat.type, 'json_object');
        if ('schema' in r.responseFormat) {
          assert.equal(typeof r.responseFormat.schema, 'string', 'schema must be stringified for WebLLM');
          const o = JSON.parse(r.responseFormat.schema);
          assert(o && typeof o === 'object' && !Array.isArray(o));
        }
      }
    } else {
      assert(r.responseFormat === null);
      assert(r.errorZh.length > 0 && r.errorEn.length > 0);
    }

    const hist = [];
    const hLen = prng.int(0, 18);
    for (let k = 0; k < hLen; k++) {
      hist.push({ role: prng.pick(['user', 'assistant', 'user', 'assistant']), content: prebuiltContents[k] });
    }
    const snapshotOrder = hist.map((m) => m.content).join('\u0000');
    const cw = prng.pick([256, 1024, 2048, 4096]);
    const plan = planHistoryTrim({ history: hist, systemPrompt: 'sys', contextWindow: cw, maxTokens: prng.int(16, 2048) });
    assert.equal(hist.map((m) => m.content).join('\u0000'), snapshotOrder, 'planHistoryTrim must NOT mutate caller history array');
    if (plan.kept.length > 1) assert.equal(plan.kept[0].role, 'user');
    for (const m of plan.kept) assert(hist.indexOf(m) !== -1, 'kept messages must be subset refs from input');
    const bud = computeContextBudget({ history: hist, contextWindow: cw, maxTokens: 128 });
    assert(bud.ratio >= 0 && bud.ratio <= 1 && bud.promptTokens >= 0);
  }
  assert.equal({}.polluted, undefined, 'prototype pollution must never occur');
  record('sampling_schema_context_fuzz', 1600, performance.now() - tA);
}

/* --------------------------------------------------------------------------
 * 9. Session Branching, Persistence & Dual-Protocol Prompt Stream Chaos (3,200 trials)
 * ------------------------------------------------------------------------ */
{
  const tA = performance.now();
  const prng = createPRNG(0x1234abcd);
  const badIdx = [NaN, -99, -1, 0, 1, 2, 5, 1e9, '1', null, undefined, 2.7];
  const textPool = ['哈', '哈哈', '你', '你好', 'a', 'ab', '😀', 'x ', '\n', '重复重复', 'Qwen3', '✨'];

  function randCutIndices(prng, len) {
    const cuts = new Set([0, len]);
    const n = prng.int(1, Math.max(1, len + 2));
    for (let i = 0; i < n; i++) cuts.add(prng.int(0, len));
    return Array.from(cuts).sort((a, b) => a - b);
  }

  // Independent oracle matching the documented deterministic policy of createPromptStreamNormalizer.
  function oracleDecode(rawPieces) {
    const pieces = rawPieces.filter((p) => p && p.length > 0);
    if (!pieces.length) return '';
    let cumViable = true;
    for (let j = 1; j < pieces.length; j++) {
      const prev = pieces[j - 1];
      const cur = pieces[j];
      if (!(cur.length > prev.length && cur.startsWith(prev))) cumViable = false;
    }
    return (cumViable && pieces.length >= 2) ? pieces[pieces.length - 1] : pieces.join('');
  }

  for (let trial = 0; trial < 2200; trial++) {
    const h = [];
    const hLen = prng.int(0, 12);
    for (let k = 0; k < hLen; k++) {
      h.push({ role: prng.pick(['user', 'assistant']), content: 'c' + k, reasoning: 'r' + k });
    }
    const origJson = JSON.stringify(h);
    const idx = prng.pick(badIdx);
    const e = truncateForUserEdit(h, idx, '编辑后的新问题', trial % 3 === 0 ? '附件前缀' : '');
    assert.equal(e.removedFromIndex + e.removedCount, h.length);
    const g = truncateForAssistantRegenerate(h, idx);
    assert.equal(g.removedFromIndex + g.removedCount, h.length);
    const rm = removeConversationTurn(h, idx);
    assert.equal(rm.nextHistory.length + rm.removedIndices.length, h.length);
    assert.equal(JSON.stringify(h), origJson, 'session helpers must never mutate input history');

    if (trial % 4 === 0) {
      const ser = serializeSessionsBundle([{ id: 's1', title: '测试', createdAt: 1, updatedAt: 2, messages: h, customTitle: false }], 's1');
      const parsed = parseSessionsBundle(ser);
      assert.equal(parsed.ok, true);
      assert.equal(parsed.sessions.length, 1);
      assert.equal(parsed.sessions[0].messages.length, h.length);
      const evil = parseSessionsBundle('{"activeId":"s1","sessions":[{"id":"s1","messages":[{"role":"admin","content":"x"},{"role":"user","content":"ok","__proto__":{"polluted":true}}]}],"__proto__":{"polluted":true}}');
      if (evil.ok) {
        for (const s of evil.sessions) for (const m of s.messages) assert(m.role === 'user' || m.role === 'assistant');
      }
      assert.equal({}.polluted, undefined);
      assert.equal(parseSessionsBundle('not json{{{').ok, false);
    }

    // Differential test across random chunkings of realistic repeated-token strings, in both delta & cumulative modes.
    let target = '';
    const tParts = prng.int(1, 14);
    for (let k = 0; k < tParts; k++) target += textPool[prng.int(0, textPool.length - 1)];
    const cuts = randCutIndices(prng, target.length);
    const asDelta = [];
    for (let k = 0; k < cuts.length - 1; k++) asDelta.push(target.slice(cuts[k], cuts[k + 1]));
    const asCum = cuts.slice(1).map((c) => target.slice(0, c));

    for (const seq of [asDelta, asCum]) {
      const withEmpties = [];
      for (const piece of seq) {
        if (prng.int(0, 4) === 0) withEmpties.push('');
        withEmpties.push(piece);
      }
      const norm = createPromptStreamNormalizer();
      let emitted = '';
      let lastNext = '';
      for (const piece of withEmpties) {
        const r = norm.push(piece);
        emitted += r.delta;
        lastNext = r.next;
      }
      const er = norm.end();
      emitted += er.delta;
      lastNext = er.next;
      const expected = oracleDecode(withEmpties);
      assert.equal(emitted, expected, 'emitted deltas must match deterministic oracle reconstruction');
      assert.equal(lastNext, expected, 'final accumulated next must match oracle');
    }
  }

  // Explicit canonical cases that MUST be exact with zero ambiguity:
  const canonical = [
    { seq: ['哈哈', '哈哈'], want: '哈哈哈哈' },
    { seq: ['哈', '哈', '哈哈', '哈'], want: '哈哈哈哈哈' },
    { seq: ['你', '你好', '你好世', '你好世界'], want: '你好世界' },
    { seq: ['Hello', ' world', '!'], want: 'Hello world!' },
    { seq: ['Hello', ' world', '!'].map((_, i, a) => a.slice(0, i + 1).join('')), want: 'Hello world!' }
  ];
  for (const c of canonical) {
    const n = createPromptStreamNormalizer();
    let s = '';
    for (const p of c.seq) s += n.push(p).delta;
    s += n.end().delta;
    assert.equal(s, c.want, 'canonical dual-protocol decode mismatch for ' + JSON.stringify(c.seq));
  }
  record('sessions_and_dual_prompt_stream_chaos', 2200, performance.now() - tA, { exactDualStreams: 4400, canonicalCases: canonical.length });
}


/* --------------------------------------------------------------------------
 * 10. Dual-track version + multi-hash release lookup Chaos & Differential Fuzz
 * ------------------------------------------------------------------------ */
{
  const tA = performance.now();
  const rng = createPRNG(0x20261226);
  const hashHex = (n) => sha256Hex('ollamax-chaos-hash-' + n).slice(0, 16);
  // Pool of unique 16-hex hashes for unambiguous collision-free differential tests
  const hashPool = [];
  for (let i = 0; i < 64; i++) hashPool.push(hashHex(i));

  // 1) SHA-256 differential fuzz vs node:crypto (800 random unicode/byte/boundary strings)
  const glyphs = ['a', 'Z', '0', '-', '\n', ' ', '中', '文', '🦙', '🚀', '\u0000', '\uD800', '\uDC00', 'é', 'ß', '\n---\n', 'build:', 'sha256:'];
  let shaTrials = 0;
  for (let t = 0; t < 800; t++) {
    const len = rng.int(0, t % 20 === 0 ? 3000 : 180);
    let str = '';
    for (let i = 0; i < len; i++) str += glyphs[rng.int(0, glyphs.length - 1)];
    const exp = createHash('sha256').update(Buffer.from(str, 'utf8')).digest('hex');
    assert.equal(sha256Hex(str), exp, 'sha256 differential mismatch');
    shaTrials++;
  }

  // 2) Dual-track version generator/validator differential (1200 trials)
  const tag = 'v0.0.0.1-beta1';
  let verTrials = 0;
  for (let t = 0; t < 1200; t++) {
    const seq = rng.int(1, 999999);
    const v = formatWebVersion(tag, seq);
    assert.equal(v, `${tag}-web.${seq}`);
    assert.equal(isValidWebVersion(v), true);
    assert.equal(isValidWebVersion(v, tag), true);
    assert.equal(isValidWebVersion(v, 'v0.0.0.1-beta2'), false);
    // Mutate digits/boundaries and verify against independent regex oracle
    const mutations = ['-web.0', '-web.01', '-web.-1', '-web.' + seq + '.0', 'web.' + seq, tag + '-web', tag + '-WEB.' + seq, v + ' ', ' ' + v, tag + '-web.' + seq + '-rc1'];
    const m = mutations[rng.int(0, mutations.length - 1)];
    const expectedValid = /^v\d+\.\d+\.\d+(?:\.\d+)?-beta\d+(?:\.\d+)?-web\.[1-9]\d*$/.test(m);
    assert.equal(isValidWebVersion(m), expectedValid, 'mutated version oracle mismatch: ' + m);
    verTrials++;
  }

  // 3) Random catalog lookup + summarizeNewerFixes oracle (900 catalogs x multi-query & oracle checks)
  const changePool = [
    { type: 'fix', zh: '修复缓存', en: 'fix cache' },
    { type: 'fix', zh: '修复崩溃', en: 'fix crash' },
    { type: 'perf', zh: '性能优化', en: 'perf boost' },
    { type: 'feat', zh: '新增功能', en: 'new feature' },
    { type: 'arch', zh: '架构解耦', en: 'decouple' }
  ];
  let lookupTrials = 0, mdTableBad = 0;
  for (let c = 0; c < 900; c++) {
    const nRel = rng.int(1, 8);
    const nArc = rng.int(0, 6);
    const rawReleases = [];
    const seenSeq = new Set();
    for (let i = 0; i < nRel; i++) {
      let seq = rng.int(1, 40) + i * 40;
      if (seenSeq.has(seq)) seq += 1000;
      seenSeq.add(seq);
      const changes = [];
      const nCh = rng.int(0, 6);
      for (let k = 0; k < nCh; k++) changes.push(changePool[rng.int(0, changePool.length - 1)]);
      rawReleases.push({
        id: 'web-' + seq + '-' + i, webSeq: seq, version: `${tag}-web.${seq}`,
        timeText: '2026-12-' + String(rng.int(10, 28)).padStart(2, '0'),
        isLiveBuild: i === 0 && rng.int(0, 1) === 1, changes
      });
    }
    const rawArc = [];
    for (let i = 0; i < nArc; i++) {
      const pages = {};
      const np = rng.int(0, 5);
      for (let k = 0; k < np; k++) pages['p' + k + '.html'] = sha256Hex('chaos-pg:' + c + ':' + i + ':' + k).slice(0, 16);
      rawArc.push({
        id: 'arc-' + c + '-' + i, version: rng.int(0, 2) === 0 ? tag : 'v4.1.0',
        label: rng.int(0, 1) === 0 ? 'beta 标签 ' + i : 'v4.1.0',
        buildId: rng.int(0, 7) === 0 ? ('4.1.0+' + sha256Hex('nonhex-bid-' + c + '-' + i).slice(0, 10)) : sha256Hex('chaos-bid:' + c + ':' + i).slice(0, 16),
        indexSha256: 'abcdef' + hashPool[i % 64].slice(0, 10) + c.toString(16).padStart(6, '0'),
        zipFile: 'pkg-' + i + '.zip', timeText: '2026-11-' + String(rng.int(1, 28)).padStart(2, '0'),
        pages, changes: [changePool[rng.int(0, changePool.length - 1)]]
      });
    }
    const catalog = { installerBaseline: tag, currentWebSeq: 50, releases: rawReleases, archive: rawArc };
    const normCat = normalizeCatalog(catalog);
    assert.equal(normCat.entries.length, rawReleases.length + rawArc.length);

    // Every query built from a specific entry's buildId or page hash must find that entry (multi-token AND if extra token also present)
    const pickEntry = normCat.entries[rng.int(0, normCat.entries.length - 1)];
    if (pickEntry.buildId) {
      const prefix = pickEntry.buildId.slice(0, rng.int(8, 16));
      const res = searchReleases(catalog, rng.int(0, 1) ? '#' + prefix.toUpperCase() : prefix);
      assert.ok(res.matches.some((m) => m.entry.id === pickEntry.id), 'hash prefix query must find owner');
      // Full exact buildId must rank #1 (or be tied at #1 with identical score — verify presence & score ordering)
      const full = searchReleases(catalog, pickEntry.buildId);
      assert.equal(full.matches[0].entry.id, pickEntry.id, 'full exact buildId must rank first');
      lookupTrials += 2;
    }
    for (const [pName, pHash] of Object.entries(pickEntry.pages)) {
      const r = searchReleases(catalog, pHash, 'archive');
      assert.ok(r.matches.some((m) => m.entry.id === pickEntry.id));
      assert.ok(r.matches.every((m) => m.entry.kind === 'archive'), 'archive filter must exclude numbered releases');
      lookupTrials += 2;
    }

    // Independent oracle for summarizeNewerFixes on pickEntry
    const sum = summarizeNewerFixes(catalog, pickEntry.id);
    if (pickEntry.kind === 'release') {
      const newer = rawReleases.filter((r) => r.webSeq > pickEntry.webSeq);
      assert.equal(sum.newerCount, newer.length, 'newerCount oracle mismatch');
      const expFix = newer.reduce((a, r) => a + r.changes.filter((x) => x.type === 'fix').length, 0);
      const expFP = newer.reduce((a, r) => a + r.changes.filter((x) => x.type === 'fix' || x.type === 'perf').length, 0);
      assert.equal(sum.fixCount, expFix, 'fixCount oracle mismatch');
      assert.equal(sum.fixOrPerfCount, expFP, 'fixOrPerfCount oracle mismatch');
    } else {
      assert.equal(sum.newerCount, rawReleases.length, 'archive entry must list all numbered releases as newer');
    }
    lookupTrials++;

    // formatBugReport never breaks Markdown table column count under adversarial input
    const nasty = ['a|b\nc', '```', '<script>x</script>', '', null, undefined][rng.int(0, 5)];
    const rep = formatBugReport({ webVersion: nasty, installerTag: nasty, pageBuildId: nasty, globalBuildId: nasty, pageFile: nasty, serverWebVersion: nasty, staleText: nasty });
    for (const line of rep.split('\n')) {
      if (line.startsWith('|') && line.replace(/\\\|/g, '').split('|').length !== 4) mdTableBad++;
    }
    lookupTrials++;
  }

  // 4) Cross-baseline multi-tag collision & lineageOrder fuzz (500 randomized multi-baseline catalogs)
  const bases = ['v0.0.0.1-beta1', 'v0.0.0.1-beta2', 'v0.0.0.1-beta3'];
  let mbTrials = 0;
  for (let c = 0; c < 500; c++) {
    const chosenBase = bases[rng.int(0, bases.length - 1)];
    const rawR = [];
    const nCount = rng.int(3, 12);
    for (let k = 0; k < nCount; k++) {
      const b = bases[rng.int(0, bases.length - 1)];
      const seq = rng.int(1, 3); // heavy web.1..web.3 collisions across baselines on purpose
      const bTag = b.split('-')[1];
      rawR.push({
        id: `id-${c}-${k}-${bTag}-${seq}`, baseline: b, webSeq: seq, version: `${b}-web.${seq}`, shortVersion: `web.${seq}`,
        lineageOrder: k + 1, isLiveBuild: k === 0, changes: [changePool[rng.int(0, changePool.length - 1)]]
      });
    }
    const maxCurSeq = rawR.filter((r) => r.baseline === chosenBase).reduce((m, r) => Math.max(m, r.webSeq), 1);
    const cat = { installerBaseline: chosenBase, currentWebSeq: maxCurSeq, releases: rawR, archive: [] };
    const seqQ = rng.int(1, 3);
    const sr = searchReleases(cat, 'web.' + seqQ);
    const matchingShort = rawR.filter((r) => r.webSeq === seqQ);
    if (matchingShort.length) {
      const curPool = matchingShort.filter((r) => r.baseline === chosenBase);
      const pool = curPool.length ? curPool : matchingShort;
      const expTop = pool.reduce((best, r) => (r.lineageOrder > best.lineageOrder ? r : best), pool[0]);
      assert.equal(sr.matches[0].entry.id, expTop.id, 'bare web.X must rank current baseline & highest lineage first');
    }
    mbTrials++;

    const fullShort = bases[rng.int(0, bases.length - 1)].split('-')[1] + '-web.' + seqQ;
    const sr2 = searchReleases(cat, fullShort);
    if (sr2.matches.length) {
      assert.equal(sr2.matches[0].entry.version.endsWith('-' + fullShort), true, 'betaN-web.M must rank matching baseline first');
      assert.equal(sr2.matches[0].entry.baseline.split('-')[1] + '-web.' + sr2.matches[0].entry.webSeq, fullShort);
    }
    mbTrials++;

    const tIdx = rng.int(0, rawR.length - 1);
    const target = rawR[tIdx];
    const expNewerIds = rawR.filter((r) => r.lineageOrder > target.lineageOrder).sort((a, b) => a.lineageOrder - b.lineageOrder).map((r) => r.id);
    const gotNewerIds = getNewerReleases(target.id, cat).map((e) => e.id);
    assert.deepEqual(gotNewerIds, expNewerIds, 'cross-baseline newer list must follow lineageOrder ascending');
    mbTrials++;
  }
  lookupTrials += mbTrials;

  assert.equal(mdTableBad, 0, 'markdown table column count broken');
  record('releases_dualtrack_chaos', lookupTrials, performance.now() - tA, { shaDiffTrials: shaTrials, versionTrials: verTrials, multiBaselineTrials: mbTrials, hashPoolSize: hashPool.length });
}

const totalMs = Math.round((performance.now() - t0) * 100) / 100;
const summary = { suite: 'deterministic_chaos_and_fuzz', prng: 'mulberry32-seeded', domains, domainCount: domains.length, totalTrials: domains.reduce((a, d) => a + d.trials, 0), wall_ms: totalMs, under_1s_budget: totalMs < 1000, passed: true };
console.log(JSON.stringify(summary, null, 2));
