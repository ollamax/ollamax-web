import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createBuiltinPromptAdapter,
  createLocalHttpAdapter,
  createWebLLMAdapter
} from '../../src/playground/engine-adapters.mjs';
import { buildAppConfig, WASM_MIRRORS, WASM_METADATA } from '../../src/playground/catalog.mjs';

test('builtin Prompt API adapter: availability mapping, paired temperature+topK, dual stream formats, history rebuild & destroy', async () => {
  const calls = { create: [], prompts: [], destroyed: 0 };

  function makeFakeLM(modeChunks, availability = 'available') {
    return {
      availability: async () => availability,
      defaultTemperature: 0.6,
      defaultTopK: 3,
      async create(opts) {
        calls.create.push(opts);
        const state = { fed: (opts.initialPrompts || []).map((x) => ({ role: x.role, content: x.content })) };
        const session = {
          inputUsage: 128,
          inputQuota: 6000,
          addEventListener() {},
          removeEventListener() {},
          destroy() { calls.destroyed++; },
          promptStreaming(text, opts2) {
            calls.prompts.push({ text, hasSignal: !!(opts2 && opts2.signal), responseConstraint: opts2 && opts2.responseConstraint, opts: opts2 });
            const outText = typeof modeChunks === 'function' ? modeChunks(text, state.fed) : modeChunks;
            const rawChunks = Array.isArray(outText) ? outText : [outText];
            return (async function* () {
              for (let i = 0; i < rawChunks.length; i++) yield rawChunks[i];
            })();
          },
          async prompt(text) { return 'non-stream:' + text; }
        };
        session._state = state;
        return session;
      }
    };
  }

  // 1) Delta chunks mode
  const LM1 = makeFakeLM(['你好', '，', '哈哈', '哈哈', '！']);
  const a1 = createBuiltinPromptAdapter({ LanguageModel: LM1 });
  assert.equal((await a1.checkSupport()).supported, true);
  await a1.load('chrome-builtin-gemini-nano', { temperature: 0.6, topK: 3 });
  assert.ok(a1.isReady());
  const loadCreate = calls.create[calls.create.length - 1];
  assert.equal(loadCreate.temperature !== undefined && loadCreate.topK !== undefined, true, 'temperature and topK must be passed together');

  const r1 = await a1.chat({ messages: [{ role: 'user', content: 'Q1' }], temperature: 0.7, topK: 5 });
  assert.equal(r1.text, '你好，哈哈哈哈！');
  const lastCreate1 = calls.create[calls.create.length - 1];
  assert.equal(lastCreate1.temperature, 0.7, 'temperature forwarded to LM.create');
  assert.equal(lastCreate1.topK, 5, 'topK forwarded together with temperature to LM.create');

  // Follow-up turn (same temperature & history prefix): reuses session, sends only new user text
  const createCountBefore = calls.create.length;
  await a1.chat({ messages: [{ role: 'user', content: 'Q1' }, { role: 'assistant', content: r1.text }, { role: 'user', content: 'Q2' }], temperature: 0.7, topK: 5 });
  assert.equal(calls.prompts[calls.prompts.length - 1].text, 'Q2');
  assert.equal(calls.create.length, createCountBefore, 'unchanged history signature reuses native session');

  // After invalidateHistory() (user edit / regenerate): session recreated with initialPrompts prior turns
  a1.invalidateHistory();
  await a1.chat({ messages: [{ role: 'user', content: 'Q1' }, { role: 'assistant', content: 'edited answer' }, { role: 'user', content: 'Q2-new' }], temperature: 0.7, topK: 5 });
  const lastCreate = calls.create[calls.create.length - 1];
  assert.ok(lastCreate.initialPrompts.some((x) => x.role === 'user' && x.content === 'Q1'));
  assert.ok(lastCreate.initialPrompts.some((x) => x.role === 'assistant' && x.content === 'edited answer'), 'assistant history mapped to Chrome Prompt API role "assistant"');
  assert.equal(calls.prompts[calls.prompts.length - 1].text, 'Q2-new');

  await a1.unload();
  assert.equal(a1.isReady(), false);
  assert.ok(calls.destroyed >= 2, 'sessions must be explicitly destroyed on rebuild/unload');

  // 2) Cumulative chunks mode
  const LM2 = makeFakeLM(['天', '天气', '天气真', '天气真好']);
  const a2 = createBuiltinPromptAdapter({ LanguageModel: LM2 });
  await a2.load('chrome-builtin-gemini-nano');
  const r2 = await a2.chat({ messages: [{ role: 'user', content: '天气如何' }] });
  assert.equal(r2.text, '天气真好', 'cumulative Prompt API stream must decode without duplication');

  // 3) Availability mapping & absence of LanguageModel
  assert.equal((await createBuiltinPromptAdapter({ LanguageModel: makeFakeLM([], 'unavailable') }).checkSupport()).supported, false);
  assert.equal((await createBuiltinPromptAdapter({ LanguageModel: makeFakeLM([], 'downloadable') }).checkSupport()).availability, 'downloadable');
  assert.equal((await createBuiltinPromptAdapter({ LanguageModel: null }).checkSupport()).supported, false);
});

test('localhttp listModels queries /models with credentials:omit and supports OpenAI + Ollama shapes', async () => {
  const seen = [];
  const aOpenAI = createLocalHttpAdapter({ deps: {
    fetch: async (url, init) => {
      seen.push({ url, init });
      return { ok: true, status: 200, json: async () => ({ data: [{ id: 'qwen3:0.6b' }, { id: 'qwen3:1.7b' }, { id: 'qwen3:0.6b' }] }) };
    }
  } });
  const r1 = await aOpenAI.listModels({ endpointUrl: 'http://localhost:11434/v1' });
  assert.equal(r1.ok, true);
  assert.deepEqual(r1.models, ['qwen3:0.6b', 'qwen3:1.7b']);
  assert.equal(seen[0].url, 'http://localhost:11434/v1/models');
  assert.equal(seen[0].init.credentials, 'omit');

  const aOllama = createLocalHttpAdapter({ deps: {
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ models: [{ name: 'qwen3:4b' }, { name: 'llama3.2:3b' }] }) })
  } });
  const r2 = await aOllama.listModels({ endpointUrl: 'http://127.0.0.1:11434' });
  assert.deepEqual(r2.models, ['qwen3:4b', 'llama3.2:3b']);

  const a404 = createLocalHttpAdapter({ deps: {
    fetch: async () => ({ ok: false, status: 404, statusText: 'Not Found', json: async () => ({}) })
  } });
  await assert.rejects(() => a404.listModels({ endpointUrl: 'http://localhost:1234' }), (err) => err.httpStatus === 404);
});

test('WebLLM WASM prefetch: SRI rejection of corrupted mirror -> fallback mirror -> Cache pre-seed -> zero re-download on next load', async () => {
  const WASM_SIZE = 120000; // >100KB minimum guard in hasWasmMagicBytes
  const goodWasm = new Uint8Array(WASM_SIZE);
  goodWasm[0] = 0x00; goodWasm[1] = 0x61; goodWasm[2] = 0x73; goodWasm[3] = 0x6d;
  for (let i = 4; i < goodWasm.length; i++) goodWasm[i] = (i * 7) & 0xff;
  const badWasm = new Uint8Array(WASM_SIZE);
  badWasm[0] = 0x00; badWasm[1] = 0x61; badWasm[2] = 0x73; badWasm[3] = 0x6d;

  const digest = await crypto.subtle.digest('SHA-256', goodWasm);
  const b64 = Buffer.from(new Uint8Array(digest)).toString('base64');
  const goodSri = 'sha256-' + b64;

  const modelId = 'Qwen3-0.6B-q4f16_1-MLC';
  const primaryLibUrl = WASM_MIRRORS.gcore.base + WASM_METADATA[modelId].relPath;
  const customAppConfig = {
    model_list: [{
      model: 'https://modelscope.cn/models/mlc-ai/' + modelId + '/resolve/master',
      model_id: modelId,
      model_lib: primaryLibUrl,
      vram_required_MB: 1403.34,
      overrides: { context_window_size: 4096 },
      integrity: { model_lib: goodSri, onFailure: 'error' }
    }],
    cacheBackend: 'cache'
  };

  const store = new Map();
  const fakeCaches = {
    async open() {
      return {
        async match(req) {
          const key = typeof req === 'string' ? req : req.url;
          return store.get(key) || undefined;
        },
        async put(req, res) {
          const key = typeof req === 'string' ? req : req.url;
          store.set(key, res);
        },
        async keys() {
          return Array.from(store.keys()).map((u) => ({ url: u }));
        },
        async delete(req) {
          const key = typeof req === 'string' ? req : req.url;
          return store.delete(key);
        }
      };
    }
  };

  let wasmFetchUrls = [];
  const fakeFetch = async (url) => {
    const u = String(url);
    wasmFetchUrls.push(u);
    if (u === primaryLibUrl) {
      return new Response(badWasm, { status: 200, headers: { 'Content-Type': 'application/wasm' } });
    }
    return new Response(goodWasm, { status: 200, headers: { 'Content-Type': 'application/wasm' } });
  };

  let reloadCount = 0;
  const fakeMod = {
    WebWorkerMLCEngine: class {
      async reload(id) { reloadCount++; this._id = id; }
      async unload() { this._id = null; }
      async chatCompletion() {
        return { async *[Symbol.asyncIterator]() { yield { choices: [{ delta: { content: 'ok' } }] }; } };
      }
      async hasModelInCache() { return true; }
      async resetChat() {}
    },
    prebuiltAppConfig: { model_list: customAppConfig.model_list },
    DeleteCacheType: { ALL: 'all', MODEL: 'model' }
  };
  const fakeWorkerFactory = () => {
    const listeners = [];
    return {
      postMessage() { listeners.forEach((fn) => fn({ data: { kind: 'ollamax-pg-worker-ready' } })); },
      addEventListener(t, fn) { if (t === 'message') listeners.push(fn); },
      removeEventListener() {},
      terminate() {}
    };
  };

  const a = createWebLLMAdapter({ deps: { caches: fakeCaches, fetch: fakeFetch, importModule: async () => fakeMod, createWorker: fakeWorkerFactory } });
  const progs = [];
  await a.load(modelId, {
    appConfig: customAppConfig,
    configOpts: { hfMirrorKey: 'modelscope', wasmMirrorKey: 'gcore' },
    hedgeDelayMs: 15,
    onProgress: (p) => progs.push(p.progress)
  });
  assert.equal(a.isReady(), true);
  assert.ok(store.size >= 1, 'verified WASM must be pre-seeded into Cache Storage');
  assert.ok(wasmFetchUrls.length >= 2, 'corrupted primary must trigger fallback to next mirror, got: ' + JSON.stringify(wasmFetchUrls));

  for (let i = 1; i < progs.length; i++) assert.ok(progs[i] >= progs[i - 1] - 1e-9, 'progress must be monotonic: ' + progs.join(','));

  await a.unload();
  wasmFetchUrls = [];
  const a2 = createWebLLMAdapter({ deps: { caches: fakeCaches, fetch: fakeFetch, importModule: async () => fakeMod, createWorker: fakeWorkerFactory } });
  await a2.load(modelId, {
    appConfig: customAppConfig,
    configOpts: { hfMirrorKey: 'modelscope', wasmMirrorKey: 'gcore' },
    hedgeDelayMs: 15,
    onProgress: () => {}
  });
  assert.equal(wasmFetchUrls.length, 0, 'cache hit must avoid re-downloading WASM entirely, fetched: ' + JSON.stringify(wasmFetchUrls));
  await a2.unload();
});
