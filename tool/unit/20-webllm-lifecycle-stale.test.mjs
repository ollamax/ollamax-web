import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createWebLLMAdapter } from '../../src/playground/engine-adapters.mjs';
import { normalizeGenerationError, isEngineStaleError } from '../../src/playground/protocol.mjs';

// WebWorkerMLCEngine rejects RPC promises with `err.toString()` (plain strings, NOT Error instances).
const DISPOSED_STR = 'Error: Object has already been disposed';
const NOT_LOADED_STR = 'ModelNotLoadedError: Model not loaded before trying to complete ChatCompletionRequest. Please ensure you have called MLCEngine.reload(model) to load the model before initiating API';

function makeFakeWorker() {
  const listeners = {};
  return {
    terminated: false,
    terminateOrder: null,
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    removeEventListener() {},
    postMessage() {},
    terminate() { this.terminated = true; }
  };
}

function makeAdapterHarness(opts = {}) {
  const state = { workers: [], engines: [], events: [], progressReports: [] };
  const fakeMod = {
    prebuiltAppConfig: {
      model_list: [
        { model: 'https://huggingface.co/mlc-ai/Qwen3-0.6B-q4f16_1-MLC', model_id: 'Qwen3-0.6B-q4f16_1-MLC', model_lib: 'https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/main/web-llm-models/v0_2_87/base/Qwen3-0.6B-q4f16_1_cs1k-webgpu.wasm', vram_required_MB: 1403.34, overrides: {} },
        { model: 'https://huggingface.co/mlc-ai/Qwen3-0.6B-q4f32_1-MLC', model_id: 'Qwen3-0.6B-q4f32_1-MLC', model_lib: 'https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/main/web-llm-models/v0_2_87/base/Qwen3-0.6B-q4f32_1_cs1k-webgpu.wasm', vram_required_MB: 1924.98, overrides: {} }
      ]
    },
    hasModelInCache: async () => true,
    deleteModelAllInfoInCache: async () => {},
    WebWorkerMLCEngine: null
  };
  // Engine class with instance-bound chat object
  const EngineClass = class {
    constructor(worker, engineOpts) {
      this.worker = worker;
      this.engineOpts = engineOpts;
      this.reloadedModelId = null;
      this.reloaded = false;
      this.unloadCalls = 0;
      state.engines.push(this);
      this.chat = {
        completions: {
          create: async (params) => {
            if (opts.createImpl) return opts.createImpl(params, this);
            return (async function* () { yield { choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] }; })();
          }
        }
      };
    }
    async reload(modelId) {
      if (opts.reloadDelayMs) await new Promise((r) => setTimeout(r, opts.reloadDelayMs));
      if (opts.onReload) await opts.onReload(this, modelId);
      this.reloadedModelId = modelId;
      this.reloaded = true;
    }
    async unload() {
      this.unloadCalls += 1;
      this.reloaded = false;
      state.events.push('unload');
      await new Promise((r) => setTimeout(r, 1));
    }
    async hasModelInCache() { return true; }
    interruptGenerate() { state.events.push('interrupt'); }
    tokenize(text, id) {
      if (opts.tokenizeImpl) return opts.tokenizeImpl(text, id);
      if (!this.reloaded) throw new Error(NOT_LOADED_STR);
      return [1, 2, 3];
    }
  };
  fakeMod.WebWorkerMLCEngine = EngineClass;

  const adapter = createWebLLMAdapter({
    onDeviceLost: opts.onDeviceLost,
    deps: {
      importModule: async () => fakeMod,
      createWorker: () => {
        const w = makeFakeWorker();
        const origTerminate = w.terminate.bind(w);
        w.terminate = () => {
          state.events.push('terminate');
          origTerminate();
        };
        state.workers.push(w);
        return w;
      },
      fetchImpl: async () => ({ ok: true, status: 200, headers: { get: () => '64' }, body: null, arrayBuffer: async () => new ArrayBuffer(64) })
    }
  });
  return { adapter, state };
}

describe('WebLLM lifecycle self-healing & stale-session detection', () => {
  test('string rejections "Object has already been disposed" and ModelNotLoadedError classify as engine-stale & drop isReady', async () => {
    assert.equal(isEngineStaleError(DISPOSED_STR), true);
    assert.equal(isEngineStaleError(NOT_LOADED_STR), true);
    assert.equal(normalizeGenerationError(DISPOSED_STR).kind, 'engine-stale');
    assert.equal(normalizeGenerationError(NOT_LOADED_STR).kind, 'engine-stale');

    let call = 0;
    const { adapter } = makeAdapterHarness({
      createImpl: async () => {
        call++;
        // Simulate WebLLM Worker: first throws during dispose/unload window, later throws ModelNotLoadedError
        if (call % 2 === 1) return (async function* () { throw DISPOSED_STR; })();
        throw NOT_LOADED_STR;
      }
    });
    await adapter.load('Qwen3-0.6B-q4f32_1-MLC', { configOpts: { contextWindow: 4096, hfMirrorKey: 'modelscope' } });
    assert.equal(adapter.isReady(), true);

    await assert.rejects(adapter.chat({ messages: [{ role: 'user', content: '你好' }] }), (err) => {
      assert.equal(String(err), DISPOSED_STR);
      return true;
    });
    assert.equal(adapter.isReady(), false, 'adapter must stop claiming ready after disposed error');

    // reload same model to test ModelNotLoadedError path cleanly
    await adapter.load('Qwen3-0.6B-q4f32_1-MLC', { configOpts: { contextWindow: 4096, hfMirrorKey: 'modelscope' } });
    assert.equal(adapter.isReady(), true);
    await assert.rejects(adapter.chat({ messages: [{ role: 'user', content: '你好' }] }), (err) => {
      assert.equal(normalizeGenerationError(err).kind, 'engine-stale');
      return true;
    });
    assert.equal(adapter.isReady(), false, 'adapter must stop claiming ready after ModelNotLoadedError');
  });

  test('unexpected device.lost signal via initProgressCallback marks not-ready and notifies controller; chat watchdog never hangs forever', async () => {
    let lostInfo = null;
    const { adapter, state } = makeAdapterHarness({
      onDeviceLost: (info) => { lostInfo = info; },
      createImpl: async () => ({
        [Symbol.asyncIterator]() {
          return {
            // Simulate Worker RPC never responding after device loss
            next: () => new Promise(() => {})
          };
        }
      })
    });
    await adapter.load('Qwen3-0.6B-q4f32_1-MLC');
    assert.equal(adapter.isReady(), true);
    const lastEng = state.engines[state.engines.length - 1];
    // Simulate our Worker bootstrap forwarding device.lost through initProgressCallback
    lastEng.engineOpts.initProgressCallback({ __ollamaxDeviceLost: true, reason: 'unknown', message: 'Device lost' });
    assert.equal(adapter.isReady(), false, 'device lost must immediately mark adapter not ready');
    assert.deepEqual(lostInfo, { reason: 'unknown', message: 'Device lost' });

    // Re-load a fresh engine whose stream never yields -> watchdog must reject promptly
    const a2 = makeAdapterHarness({
      createImpl: async () => ({ [Symbol.asyncIterator]() { return { next: () => new Promise(() => {}) }; } })
    });
    await a2.adapter.load('Qwen3-0.6B-q4f32_1-MLC');
    const t0 = Date.now();
    await assert.rejects(a2.adapter.chat({ messages: [{ role: 'user', content: 'hi' }], streamIdleTimeoutMs: 25, ttftTimeoutMs: 25 }), (err) => {
      assert.match(String(err && err.message), /engine stream timed out|engine stopped responding/);
      assert.equal(normalizeGenerationError(err).kind, 'engine-stale');
      return true;
    });
    assert.ok(Date.now() - t0 < 1500, 'watchdog must fire promptly, not hang forever');
    assert.equal(a2.adapter.isReady(), false);
  });

  test('late reload resolution from aborted generation never unloads newer ready engine (cross-generation race)', async () => {
    const firstEngs = [];
    const { adapter, state } = makeAdapterHarness({
      reloadDelayMs: 20
    });
    // First load uses slow reload (20ms); abort/unload it mid-reload then immediately start a fresh load
    const p1 = adapter.load('Qwen3-0.6B-q4f32_1-MLC').catch((e) => e);
    await new Promise((r) => setTimeout(r, 5));
    await adapter.unload();
    await adapter.load('Qwen3-0.6B-q4f32_1-MLC', { timeoutMs: 2000 });
    assert.equal(adapter.isReady(), true);
    // Wait for p1's late reload timer to fully fire & settle
    await p1;
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(adapter.isReady(), true, 'late completion of old load must NOT leave new engine unloaded');
    assert.ok(state.workers.filter((w) => !w.terminated).length === 1, 'exactly one live worker remains');
    await adapter.unload();
    assert.equal(state.workers.every((w) => w.terminated), true, 'all spawned workers terminated on unload');
  });

  test('unload disposes engine before terminating worker; matchesTarget respects contextWindow; verifyHealth probes tokenize', async () => {
    const { adapter, state } = makeAdapterHarness({});
    await adapter.load('Qwen3-0.6B-q4f32_1-MLC', { configOpts: { contextWindow: 4096, hfMirrorKey: 'modelscope' } });
    assert.equal(adapter.matchesTarget('Qwen3-0.6B-q4f32_1-MLC', { configOpts: { contextWindow: 4096, hfMirrorKey: 'modelscope' } }), true);
    assert.equal(adapter.matchesTarget('Qwen3-0.6B-q4f32_1-MLC', { configOpts: { contextWindow: 8192, hfMirrorKey: 'modelscope' } }), false);
    assert.equal(adapter.matchesTarget('Qwen3-0.6B-q4f32_1-MLC', { configOpts: { contextWindow: 4096, hfMirrorKey: 'hf-mirror' } }), false);
    assert.equal(await adapter.verifyHealth(), true);

    // Simulate WebLLM internal MLCEngine.unload() (Map cleared) while outer proxy still looks fine
    const eng = state.engines[state.engines.length - 1];
    eng.reloaded = false;
    assert.equal(await adapter.verifyHealth(), false, 'verifyHealth must detect internally unloaded engine via tokenize probe');
    assert.equal(adapter.isReady(), false);

    // Fresh load then unload -> event order must be unload BEFORE terminate
    await adapter.load('Qwen3-0.6B-q4f32_1-MLC', { configOpts: { contextWindow: 4096, hfMirrorKey: 'modelscope' } });
    state.events.length = 0;
    await adapter.unload();
    const uIdx = state.events.indexOf('unload');
    const tIdx = state.events.indexOf('terminate');
    assert.ok(uIdx !== -1 && tIdx !== -1 && uIdx < tIdx, 'engine.unload must happen before worker.terminate: ' + JSON.stringify(state.events));
  });

  test('contextWindow or mirror change on load() reloads with fresh appConfig instead of reusing stale config', async () => {
    const { adapter, state } = makeAdapterHarness({});
    await adapter.load('Qwen3-0.6B-q4f32_1-MLC', { configOpts: { contextWindow: 4096, hfMirrorKey: 'modelscope' } });
    const firstAc = adapter.getAppConfig();
    assert.equal(adapter.matchesTarget('Qwen3-0.6B-q4f32_1-MLC', { configOpts: { contextWindow: 4096, hfMirrorKey: 'modelscope' } }), true);

    // Same load again without configOpts is idempotent
    const r2 = await adapter.load('Qwen3-0.6B-q4f32_1-MLC');
    assert.equal(r2.alreadyLoaded, true);
    assert.equal(state.workers.length, 1);

    // Explicit new configOpts triggers teardown of old worker & rebuild with new contextWindow
    await adapter.load('Qwen3-0.6B-q4f32_1-MLC', { configOpts: { contextWindow: 8192, hfMirrorKey: 'modelscope' } });
    assert.equal(state.workers.length, 2);
    assert.equal(state.workers[0].terminated, true, 'previous worker terminated before new one created');
    assert.equal(adapter.matchesTarget('Qwen3-0.6B-q4f32_1-MLC', { configOpts: { contextWindow: 8192, hfMirrorKey: 'modelscope' } }), true);
    assert.notEqual(adapter.getAppConfig(), null);
    assert.notEqual(firstAc, adapter.getAppConfig());
  });
});
