"""E2E lane: Real (non-mock) controller lifecycle recovery for WebLLM disposed / ModelNotLoadedError / orphan worker leaks.

Uses the pgtest-gated non-mock adapter factory hook so `isMock` stays False and the REAL controller code paths run
(sendText -> auto-load -> runAssistantStreamForSession -> engine-stale auto-heal -> teardown -> hasModelReady honesty).
"""
import sys
import os
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'lib'))
from playwright.sync_api import sync_playwright
from test_server import RunningServer
from e2e_base import LaneResult, CHROMIUM

R = LaneResult('e2e_webllm_stale_recovery')
DISPOSED_STR = 'Error: Object has already been disposed'
NOT_LOADED_STR = ('ModelNotLoadedError: Model not loaded before trying to complete ChatCompletionRequest. '
                  'Please ensure you have called MLCEngine.reload(model) to load the model before initiating API')


def wait_js(pg, js, timeout_ms=8000):
    pg.wait_for_function(js, timeout=timeout_ms)


def state(pg):
    return pg.evaluate('() => window.OllamaxPlayground.getState()')


def install_factory(pg, behavior_js):
    """Install a factory producing scripted non-mock adapters. Each factory call creates a new tracked instance."""
    pg.evaluate(behavior_js)


FACTORY_BOOT_JS = r"""
(() => {
  if (window.__ollamaxTestWebllmAdapterFactory) return;
  const DISPOSED = 'Error: Object has already been disposed';
  const NOT_LOADED = 'ModelNotLoadedError: Model not loaded before trying to complete ChatCompletionRequest. Please ensure you have called MLCEngine.reload(model) to load the model before initiating API';
  window.__testSpies = { created: [], chats: [], disposes: 0, unloads: 0 };
  window.__scriptedBehavior = {
    scenario: 'alwaysDisposedThenRecover',
    failBudget: 0
  };
  window.__ollamaxTestWebllmAdapterFactory = function () {
    const idx = window.__testSpies.created.length + 1;
    let loaded = false;
    let disposed = false;
    const inst = {
      idx,
      disposeCalls: 0,
      unloadCalls: 0,
      kind: 'webllm',
      isMock: false,
      async checkSupport() { return { supported: true, reason: 'ok', hasShaderF16: true }; },
      isReady() { return !disposed && loaded; },
      matchesTarget(modelId) { return !disposed && loaded && modelId === this._loadedModelId; },
      getAppConfig() { return { model_list: [] }; },
      async load(modelId) {
        if (disposed) throw new Error('instance disposed');
        loaded = true;
        this._loadedModelId = modelId;
        return { ok: true, modelId };
      },
      async unload() { this.unloadCalls++; window.__testSpies.unloads++; loaded = false; return { ok: true }; },
      async dispose() { this.disposeCalls++; window.__testSpies.disposes++; disposed = true; loaded = false; },
      stop() {}, interrupt() {},
      async hasCache() { return true; },
      async deleteCache() { return { deletedEntries: 1 }; },
      async verifyHealth() { return this.isReady(); },
      async chat(params) {
        window.__testSpies.chats.push({ idx, content: params.messages[params.messages.length - 1].content });
        const sc = window.__scriptedBehavior.scenario;
        if (sc === 'firstInstanceLiesAndThrowsDisposed') {
          if (idx === 1) {
            // Simulate WebLLM internal engine having been unloaded while proxy flag stays loaded
            throw DISPOSED;
          }
          await new Promise((r) => setTimeout(r, 30));
          params.onDelta && params.onDelta({ content: '自动恢复成功：本机缓存重载后继续回答！', reasoning: '' });
          return { text: '自动恢复成功：本机缓存重载后继续回答！', reasoning: '', decodeTps: 11, ttftMs: 40, kvRaw: '自动恢复成功：本机缓存重载后继续回答！' };
        }
        if (sc === 'persistentStaleUntilManualRecover') {
          // Fail exactly the next `failBudget` chat calls with real WebLLM stale strings, then succeed.
          if (window.__scriptedBehavior.failBudget > 0) {
            window.__scriptedBehavior.failBudget -= 1;
            throw window.__scriptedBehavior.failBudget % 2 === 1 ? DISPOSED : NOT_LOADED;
          }
          params.onDelta && params.onDelta({ content: '手动恢复后回答成功', reasoning: '' });
          return { text: '手动恢复后回答成功', reasoning: '', decodeTps: 12, ttftMs: 35, kvRaw: '手动恢复后回答成功' };
        }
        params.onDelta && params.onDelta({ content: '正常回答', reasoning: '' });
        return { text: '正常回答', reasoning: '', decodeTps: 12, ttftMs: 30, kvRaw: '正常回答' };
      }
    };
    window.__testSpies.created.push(inst);
    return inst;
  };
})();
"""


with RunningServer() as srv, sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=CHROMIUM, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1280, 'height': 900}, locale='zh-CN')
    ctx.add_init_script(FACTORY_BOOT_JS)

    # ---- Scenario A: User's exact screenshot bug (stale engine throws string 'Object has already been disposed' on 1st msg) ----
    pg = R.attach(ctx.new_page())
    pg.set_default_timeout(8000)
    pg.set_default_navigation_timeout(30000)
    pg.goto(srv.base_url + '/playground.html?pgtest=1', wait_until='domcontentloaded')
    wait_js(pg, '() => !!window.OllamaxPlayground', 10000)

    pg.evaluate("() => { window.__scriptedBehavior.scenario = 'firstInstanceLiesAndThrowsDisposed'; }")
    # Force not ready initially
    st0 = state(pg)
    R.check('lane runs in non-mock WebLLM mode', st0['isMock'] is False and st0['mode'] == 'webllm', f'state={st0}')

    pg.locator('#pgInput').fill('你好')
    pg.locator('#pgSendBtn').click()

    # Expect seamless auto-recovery without any user intervention and WITHOUT a scary error state
    wait_js(pg, """() => {
      const s = window.OllamaxPlayground.getState();
      return s.phase === 'ready' && s.lastAssistantMessage && s.lastAssistantMessage.indexOf('自动恢复成功') >= 0;
    }""", 12000)
    stA = state(pg)
    R.check('disposed error auto-recovers & completes assistant reply without manual click', stA['lastAssistantMessage'] == '自动恢复成功：本机缓存重载后继续回答！', f"reply={stA['lastAssistantMessage']!r}")
    R.check('no error shown after successful auto-recovery', stA['phase'] == 'ready' and stA['errorKind'] is None, f"phase={stA['phase']} err={stA['errorKind']}")
    R.check('user message pushed ONCE (no duplicate user prompt on auto-replay)', stA['messageCount'] == 2 and stA['lastUserMessage'] == '你好', f"msgCount={stA['messageCount']} lastUser={stA['lastUserMessage']!r}")
    R.check('green pill is genuinely ready after auto-recovery', stA['hasModelReady'] is True)
    spiesA = pg.evaluate('() => ({ disposes: window.__testSpies.disposes, count: window.__testSpies.created.length, inst1Disposed: window.__testSpies.created[0].disposeCalls, countByIdx: {} })')
    R.check('old broken adapter instance was explicitly disposed (not leaked)', spiesA['inst1Disposed'] >= 1 and spiesA['disposes'] >= 1, f'spies={spiesA}')
    R.check('second fresh adapter instance built from local cache to serve reply', spiesA['count'] >= 2, f"createdCount={spiesA['count']}")
    R.check('zero red stream error boxes left over in message list after recovery', pg.locator('[data-pg-stream-error]').count() == 0, f"boxes={pg.locator('[data-pg-stream-error]').count()}")

    # ---- Scenario B: Persistent stale errors across auto-retry -> honest not-ready status, NO green pill, recover button works ----
    # Create fresh page so instance idx resets
    pg2 = R.attach(ctx.new_page())
    pg2.set_default_timeout(8000)
    pg2.goto(srv.base_url + '/playground.html?pgtest=1', wait_until='domcontentloaded')
    wait_js(pg2, '() => !!window.OllamaxPlayground', 10000)
    pg2.evaluate("() => { window.__scriptedBehavior.scenario = 'persistentStaleUntilManualRecover'; window.__scriptedBehavior.failBudget = 0; }")
    # Pre-load model to simulate "已就绪" then fail when sending (note doLoadModel disposes any prior pre-support adapter)
    pg2.evaluate('() => window.OllamaxPlayground.loadModel()')
    wait_js(pg2, "() => window.OllamaxPlayground.getState().phase === 'ready' && window.OllamaxPlayground.getState().hasModelReady === true", 8000)
    R.check('model initially ready in scenario B (reproduces screenshot starting state)', state(pg2)['hasModelReady'] is True)
    pg2.evaluate("() => { window.__scriptedBehavior.failBudget = 2; }")

    pg2.locator('#pgInput').fill('你好')
    pg2.locator('#pgSendBtn').click()
    # 1st chat throws DISPOSED -> auto-reload creates fresh adapter -> 2nd chat throws ModelNotLoadedError -> honest error state
    wait_js(pg2, "() => window.OllamaxPlayground.getState().phase === 'error'", 12000)
    stB = state(pg2)
    R.check('persistent ModelNotLoadedError classified as engine-stale (not generic runtime error)', stB['errorKind'] == 'engine-stale', f"errorKind={stB['errorKind']}")
    R.check('status pill STOPS claiming ready (hasModelReady === false after stale error)', stB['hasModelReady'] is False, f"hasModelReady={stB['hasModelReady']}")
    R.check('load button visible again so user can recover', pg2.locator('#pgLoadBtn').is_visible())
    R.check('honest status text does NOT claim 已就绪', '已就绪' not in pg2.locator('#pgStatusText').inner_text(), f"statusText={pg2.locator('#pgStatusText').inner_text()!r}")
    R.check('recovery CTA button rendered for engine-stale error', pg2.locator('[data-testid="pg-recover-gpu-btn"]').is_visible())

    # Click the recover button -> instance 3 loads fresh and succeeds
    pg2.locator('[data-testid="pg-recover-gpu-btn"]').click()
    wait_js(pg2, "() => { const s = window.OllamaxPlayground.getState(); return s.phase === 'ready' && s.errorKind === null && s.hasModelReady === true; }", 12000)
    pg2.locator('#pgInput').fill('再试一次')
    pg2.locator('#pgSendBtn').click()
    wait_js(pg2, "() => { const s = window.OllamaxPlayground.getState(); return s.phase === 'ready' && s.lastAssistantMessage === '手动恢复后回答成功'; }", 10000)
    R.check('manual recover via CTA button restores working conversation', state(pg2)['lastAssistantMessage'] == '手动恢复后回答成功')

    # ---- Scenario C: Settings changes must dispose old WebLLM adapter & never leak orphan Workers ----
    # Scenario: toggle preferredVariant, setContextWindow to different value, setModelFamily, unloadModel
    created_before = pg2.evaluate('() => window.__testSpies.created.length')
    pg2.evaluate("() => { window.OllamaxPlayground.setContextWindow(8192); }")
    pg2.wait_for_timeout(120)
    old_adapters_disposed = pg2.evaluate('''() => {
      const all = window.__testSpies.created;
      return all.slice(0, all.length - 1).every(a => a.disposeCalls >= 1) || all[all.length - 1].disposeCalls >= 1;
    }''')
    # After teardown, next send auto-loads a fresh adapter
    count_before_c = state(pg2)['messageCount']
    pg2.locator('#pgInput').fill('切换上下文后自动重载')
    pg2.locator('#pgSendBtn').click()
    wait_js(pg2, f"() => {{ const s = window.OllamaxPlayground.getState(); return s.phase === 'ready' && s.messageCount === {count_before_c + 2} && !!s.lastAssistantMessage; }}", 10000)
    R.check('send after contextWindow teardown auto-loads fresh adapter & answers', state(pg2)['lastUserMessage'] == '切换上下文后自动重载')
    # Explicit unload disposes current instance too
    pg2.evaluate('() => window.OllamaxPlayground.unloadModel()')
    pg2.wait_for_timeout(150)
    leaks = pg2.evaluate('() => window.__testSpies.created.filter(a => a.disposeCalls === 0).map(a => ({idx: a.idx, d: a.disposeCalls, u: a.unloadCalls, loaded: a._loadedModelId || null}))')
    summary_dispose = pg2.evaluate('() => window.__testSpies.created.map(a => a.disposeCalls)')
    all_disposed = len(leaks) == 0
    R.check('unloadModel disposes EVERY spawned WebLLM adapter instance (zero orphan Workers)', all_disposed, f"undisposed={leaks} allDisposes={summary_dispose}")

    R.check('zero uncaught pageerror across entire stale-recovery lane', len(R.page_errors) == 0, R.page_errors[:5])
    b.close()

sys.exit(R.finish())
