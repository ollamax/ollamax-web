import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createWebLLMAdapter, createTimeoutImport, loadRuntimeHedged
} from '../../src/playground/engine-adapters.mjs';

function makeFakeEnv(overrides = {}) {
  const state = {
    workers: [],
    engines: [],
    deleteAllCalls: [],
    reloadImpl: null,
    progressReports: null,
    chatChunks: [],
    cachesData: {} // name -> array of urls
  };

  class FakeWorker {
    constructor() {
      this.listeners = [];
      this.terminated = false;
      state.workers.push(this);
    }
    addEventListener(type, fn) { if (type === 'message') this.listeners.push(fn); }
    postMessage() {}
    terminate() { this.terminated = true; }
    emitMessage(data) { this.listeners.forEach(fn => fn({ data })); }
  }

  class FakeEngine {
    constructor(worker, opts) {
      this.worker = worker;
      this.opts = opts;
      this.interrupted = 0;
      this.unloaded = 0;
      this.chat = {
        completions: {
          create: async (params) => {
            this.lastChatParams = params;
            const chunks = state.chatChunks;
            return (async function* () {
              for (const c of chunks) yield { choices: [{ delta: c }] };
            })();
          }
        }
      };
      state.engines.push(this);
    }
    async reload(modelId) {
      this.reloadedModelId = modelId;
      const reports = state.progressReports || [
        { progress: -0.5, text: 'start' },
        { progress: 0.5, text: 'half' },
        { progress: 1.7, text: 'done' },
        { progress: NaN, text: 'nan' }
      ];
      for (const r of reports) this.opts.initProgressCallback(r);
      if (state.reloadImpl) await state.reloadImpl(modelId);
      return;
    }
    interruptGenerate() { this.interrupted += 1; }
    async unload() { this.unloaded += 1; }
  }

  const fakeMod = {
    WebWorkerMLCEngine: FakeEngine,
    prebuiltAppConfig: {
      model_list: [
        { model: 'https://huggingface.co/mlc-ai/Qwen3-0.6B-q4f16_1-MLC', model_id: 'Qwen3-0.6B-q4f16_1-MLC', model_lib: 'https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/main/web-llm-models/v0_2_87/base/Qwen3-0.6B-q4f16_1_cs1k-webgpu.wasm', vram_required_MB: 1403.34, overrides: {} },
        { model: 'https://huggingface.co/mlc-ai/Qwen3-0.6B-q4f32_1-MLC', model_id: 'Qwen3-0.6B-q4f32_1-MLC', model_lib: 'https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/main/web-llm-models/v0_2_87/base/Qwen3-0.6B-q4f32_1_cs1k-webgpu.wasm', vram_required_MB: 1924.98, overrides: {} }
      ]
    },
    hasModelInCache: overrides.hasModelInCache || (async () => true),
    deleteModelAllInfoInCache: async (modelId, cfg) => {
      state.deleteAllCalls.push({ modelId, cfg });
      if (overrides.officialDeleteThrows) throw new Error('simulated official cache delete error');
    }
  };

  const fakeCaches = {
    async keys() { return Object.keys(state.cachesData); },
    async open(name) {
      const arr = state.cachesData[name] || [];
      return {
        keys: async () => arr.slice(),
        delete: async (u) => {
          const idx = arr.indexOf(u);
          if (idx === -1) return false;
          arr.splice(idx, 1);
          return true;
        }
      };
    }
  };

  const adapter = createWebLLMAdapter({
    navigatorGpu: overrides.navigatorGpu !== undefined ? overrides.navigatorGpu : null,
    deps: {
      importModule: overrides.importModule || (async () => fakeMod),
      createWorker: () => new FakeWorker(),
      caches: fakeCaches,
      now: (() => { let t = 1000; return () => (t += 7); })()
    }
  });

  return { adapter, state, fakeMod, FakeEngine };
}

describe('WebLLM hedged runtime import', () => {
  it('createTimeoutImport rejects hanging import after timeoutMs', async () => {
    await assert.rejects(() => createTimeoutImport(() => new Promise(() => {}), 'https://slow.example/m.js', 20), /timed out after 20ms/);
  });

  it('loadRuntimeHedged resolves via fast fallback CDN when first CDN hangs', async () => {
    const t0 = Date.now();
    const mod = await loadRuntimeHedged(
      (url) => url.includes('cdn1') ? new Promise(() => {}) : Promise.resolve({ ok: true, url }),
      ['https://cdn1.example/m.js', 'https://cdn2.example/m.js'],
      50,
      undefined,
      10
    );
    assert.equal(mod.url, 'https://cdn2.example/m.js');
    assert.ok(Date.now() - t0 < 200);
  });

  it('staggered hedge never downloads backup CDNs on healthy network and leaves zero timers behind', async () => {
    const calls = [];
    const mod = await loadRuntimeHedged(
      (url) => { calls.push(url); return Promise.resolve({ ok: true, url }); },
      ['https://p1.example/m.js', 'https://p2.example/m.js', 'https://p3.example/m.js'],
      500,
      undefined,
      40
    );
    assert.equal(mod.url, 'https://p1.example/m.js');
    // Wait past the point where backups WOULD have launched if stagger timers leaked:
    await new Promise((r) => setTimeout(r, 60));
    assert.deepEqual(calls, ['https://p1.example/m.js'], 'backup CDNs must never be fetched when primary succeeds promptly');
  });

  it('staggered hedge abort clears pending stagger timers (cancel stops all future network launches)', async () => {
    const calls = [];
    const ac = new AbortController();
    const p = loadRuntimeHedged(
      (url) => { calls.push(url); return new Promise(() => {}); },
      ['https://h1.example/m.js', 'https://h2.example/m.js'],
      5000,
      ac.signal,
      60
    );
    setTimeout(() => ac.abort(), 10);
    await assert.rejects(() => p);
    await new Promise((r) => setTimeout(r, 62)); // past the 60ms stagger slot
    assert.deepEqual(calls, ['https://h1.example/m.js'], 'aborted hedge must not launch queued backup CDNs');
  });
});

describe('WebLLMAdapter · checkSupport never throws, reports actionable capabilities', () => {
  it('handles missing navigator.gpu and null adapter', async () => {
    assert.equal((await createWebLLMAdapter({ navigatorGpu: null }).checkSupport()).reason, 'no-webgpu');
    assert.equal((await createWebLLMAdapter({ navigatorGpu: { requestAdapter: async () => null } }).checkSupport()).reason, 'no-adapter');
  });

  it('reports shader-f16 feature, adapter info and maxBufferMB rounded to 0.1 MB', async () => {
    const adapter = createWebLLMAdapter({
      navigatorGpu: {
        requestAdapter: async () => ({
          features: { has: (f) => f === 'shader-f16' },
          limits: { maxBufferSize: 100 * 1024 * 1024 },
          info: { vendor: 'apple', architecture: 'metal-3', device: '', description: 'M3' }
        })
      }
    });
    const s = await adapter.checkSupport();
    assert.equal(s.supported, true);
    assert.equal(s.hasShaderF16, true);
    assert.equal(s.maxBufferMB, 100);
    assert.equal(s.info.vendor, 'apple');
  });

  it('converts thrown requestAdapter exception into reason adapter-error object', async () => {
    const s = await createWebLLMAdapter({ navigatorGpu: { requestAdapter: async () => { throw new Error('driver blocked'); } } }).checkSupport();
    assert.equal(s.supported, false);
    assert.equal(s.reason, 'adapter-error');
    assert.ok(s.error.includes('driver blocked'));
  });
});

describe('WebLLMAdapter · load lifecycle, clamping, abort & concurrency', () => {
  it('loads target model, forwards clamped progress [0..1], sets ready, passes built appConfig', async () => {
    const { adapter } = makeFakeEnv();
    const progress = [];
    const r = await adapter.load('Qwen3-0.6B-q4f32_1-MLC', {
      configOpts: { hfMirrorKey: 'mirror', wasmMirrorKey: 'cdnjs' },
      onProgress: (p) => progress.push(p.progress)
    });
    assert.equal(r.ok, true);
    assert.equal(adapter.isReady(), true);
    assert.ok(progress.length >= 5);
    assert.ok(progress.every((p) => p >= 0 && p <= 1), 'progress must be clamped to [0,1], got: ' + progress.join(','));
    assert.equal(adapter.getAppConfig().model_list[0].model.startsWith('https://hf-mirror.com/'), true);
  });

  it('refuses concurrent load while already loading', async () => {
    const { adapter, state } = makeFakeEnv();
    state.reloadImpl = () => new Promise((r) => setTimeout(r, 15));
    const p1 = adapter.load('Qwen3-0.6B-q4f32_1-MLC', {});
    await assert.rejects(() => adapter.load('Qwen3-0.6B-q4f16_1-MLC', {}), /load already in progress/);
    await p1;
  });

  it('user abort mid-load interrupts engine, terminates worker, resets loading & allows clean retry', async () => {
    const { adapter, state } = makeFakeEnv();
    state.reloadImpl = () => new Promise((r) => setTimeout(r, 80));
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 5);
    await assert.rejects(
      () => adapter.load('Qwen3-0.6B-q4f32_1-MLC', { signal: ac.signal }),
      (e) => e && e.name === 'AbortError'
    );
    assert.equal(adapter.isReady(), false);
    assert.equal(state.workers[0].terminated, true);
    state.reloadImpl = null;
    const retry = await adapter.load('Qwen3-0.6B-q4f32_1-MLC', {});
    assert.equal(retry.ok, true, 'retry after aborted load must succeed cleanly (loading flag reset)');
  });

  it('worker error event rejects load cleanly without subscribing custom message kinds on WebLLM channel', async () => {
    const fakeWorker = {
      byType: {},
      addEventListener(type, f) { (this.byType[type] = this.byType[type] || []).push(f); },
      removeEventListener(type, f) { this.byType[type] = (this.byType[type] || []).filter(x => x !== f); },
      terminate() { this.terminated = true; }
    };
    const a2 = createWebLLMAdapter({
      deps: {
        importModule: async () => new Promise(() => {}), // slow runtime import so worker error wins race
        createWorker: () => fakeWorker
      }
    });
    setTimeout(() => (fakeWorker.byType.error || []).forEach(fn => fn({ message: 'CDN blocked in worker', preventDefault() {} })), 15);
    await assert.rejects(() => a2.load('Qwen3-0.6B-q4f32_1-MLC', { timeoutMs: 2000, runtimeTimeoutMs: 1500 }), /Worker runtime boot failed: CDN blocked in worker/);
    assert.equal(fakeWorker.terminated, true);
    assert.equal((fakeWorker.byType.message || []).length, 0, 'adapter must NEVER attach raw message listener on WebLLM worker');
  });
});

describe('WebLLMAdapter · streaming, reasoning merge & cache deletion isolation', () => {
  it('chat combines delta.reasoning_content with inline <think> in content and passes max_tokens/temperature', async () => {
    const { adapter, state } = makeFakeEnv();
    await adapter.load('Qwen3-0.6B-q4f32_1-MLC');
    state.chatChunks = [
      { reasoning_content: '官方思考', content: '' },
      { content: '<thi' },
      { content: 'nk>内联思考</think>正式' },
      { content: '回答' }
    ];
    const deltas = [];
    const res = await adapter.chat({
      messages: [{ role: 'user', content: 'hi' }],
      maxTokens: 128,
      temperature: 0.3,
      onDelta: (d) => deltas.push(d)
    });
    assert.equal(res.reasoning, '官方思考内联思考');
    assert.equal(res.text, '正式回答');
    assert.equal(res.aborted, false);
    const params = state.engines[0].lastChatParams;
    assert.equal(params.stream, true);
    assert.equal(params.max_tokens, 128);
    assert.equal(params.temperature, 0.3);
  });

  it('deleteCache sweeps model URLs across ALL mirrors even on a fresh session with no appConfig, never touching non-webllm caches', async () => {
    const { adapter, state } = makeFakeEnv({ officialDeleteThrows: true });
    // Fresh adapter instance — load() NEVER called -> adapter.appConfig is null!
    state.cachesData = {
      'webllm/model': [
        'https://hf-mirror.com/mlc-ai/Qwen3-0.6B-q4f32_1-MLC/resolve/main/params_shard_1.bin',
        'https://hf-mirror.com/mlc-ai/Qwen3-0.6B-q4f32_1-MLC/resolve/main/mlc-chat-config.json',
        'https://huggingface.co/mlc-ai/Qwen3-0.6B-q4f32_1-MLC/resolve/main/ndarray-cache.json',
        'https://modelscope.cn/models/mlc-ai/Qwen3-0.6B-q4f32_1-MLC/resolve/master/params_shard_0.bin',
        'https://modelscope.cn/models/mlc-ai/Qwen3-0.6B-q4f32_1-MLC/resolve/master/mlc-chat-config.json',
        'https://hf-mirror.com/mlc-ai/Qwen3-0.6B-q4f16_1-MLC/resolve/main/params_shard_1.bin', // other variant — keep!
        'https://modelscope.cn/models/mlc-ai/Qwen3-0.6B-q4f16_1-MLC/resolve/master/params_shard_0.bin' // other variant on ModelScope — keep!
      ],
      'webllm/wasm': [
        'https://cdn.jsdelivr.net/gh/mlc-ai/binary-mlc-llm-libs@main/web-llm-models/v0_2_87/base/Qwen3-0.6B-q4f32_1_cs1k-webgpu.wasm',
        'https://gcore.jsdelivr.net/gh/mlc-ai/binary-mlc-llm-libs@main/web-llm-models/v0_2_87/base/Qwen3-0.6B-q4f32_1_cs1k-webgpu.wasm',
        'https://cdn.jsdelivr.net/gh/mlc-ai/binary-mlc-llm-libs@main/web-llm-models/v0_2_87/base/Qwen3-0.6B-q4f16_1_cs1k-webgpu.wasm' // other variant wasm — keep!
      ],
      'user-avatar-cache': ['https://my-site.example/avatar.png'] // non-webllm cache — never touch!
    };
    const r = await adapter.deleteCache('Qwen3-0.6B-q4f32_1-MLC', null);
    assert.equal(r.ok, true);
    assert.equal(r.deletedEntries, 7, 'must sweep 5 model URLs (HF + hf-mirror + ModelScope) + 2 wasm URLs for target variant');
    assert.equal(state.cachesData['webllm/model'].length, 2, 'other variant q4f16 shards on HF mirror and ModelScope must both be preserved');
    assert.ok(state.cachesData['webllm/model'].every((u) => u.includes('q4f16')));
    assert.equal(state.cachesData['webllm/wasm'].length, 1);
    assert.deepEqual(state.cachesData['user-avatar-cache'], ['https://my-site.example/avatar.png'], 'non-webllm caches strictly untouched');
  });

  it('hasCache detects cached weights across ModelScope / HF / hf-mirror and fresh sessions without load()', async () => {
    const onlyModelScope = makeFakeEnv({
      hasModelInCache: async (id, cfg) => cfg.model_list.some((r) => r.model_id === id && r.model.includes('modelscope.cn'))
    }).adapter;
    assert.equal(await onlyModelScope.hasCache('Qwen3-0.6B-q4f32_1-MLC'), true, 'fresh adapter must find ModelScope-cached model without prior load()');
    assert.equal(await onlyModelScope.hasCache('nonexistent-model'), false);

    const onlyOfficial = makeFakeEnv({
      hasModelInCache: async (id, cfg) => cfg.model_list.some((r) => r.model_id === id && r.model.startsWith('https://huggingface.co/'))
    }).adapter;
    assert.equal(await onlyOfficial.hasCache('Qwen3-0.6B-q4f32_1-MLC'), true, 'model cached on HF Official must be recognized even when default mirror is ModelScope');

    const noneCached = makeFakeEnv({ hasModelInCache: async () => false }).adapter;
    assert.equal(await noneCached.hasCache('Qwen3-0.6B-q4f32_1-MLC'), false);
  });

  it('load() defaults appConfig to ModelScope weights + Gcore wasm kernel when configOpts omitted', async () => {
    const { adapter } = makeFakeEnv();
    await adapter.load('Qwen3-0.6B-q4f32_1-MLC');
    const rec = adapter.getAppConfig().model_list.find((r) => r.model_id === 'Qwen3-0.6B-q4f32_1-MLC');
    assert.ok(rec.model.startsWith('https://modelscope.cn/models/mlc-ai/Qwen3-0.6B-q4f32_1-MLC/resolve/master'));
    assert.ok(rec.model_lib.startsWith('https://gcore.jsdelivr.net/'));
  });

  it('hasCache returns false (never throws) on unknown model or broken cache API', async () => {
    const { adapter } = makeFakeEnv({ hasModelInCache: async () => { throw new Error('cache unavailable'); } });
    await adapter.load('Qwen3-0.6B-q4f32_1-MLC');
    assert.equal(await adapter.hasCache('nonexistent-id'), false);
    assert.equal(await adapter.hasCache('Qwen3-0.6B-q4f32_1-MLC'), false);
  });
});
