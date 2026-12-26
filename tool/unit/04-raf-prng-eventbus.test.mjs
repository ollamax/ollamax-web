import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createFrameBatcher, createStreamSmoother } from '../../src/core/raf-batcher.mjs';
import { createPRNG } from '../../src/core/prng.mjs';
import { createEventBus } from '../../src/core/event-bus.mjs';

function fakeRafScheduler() {
  let nextId = 1;
  const map = new Map();
  return {
    requestAnimationFrame(fn) { const id = nextId++; map.set(id, fn); return id; },
    cancelAnimationFrame(id) { map.delete(id); },
    tick() { const fns = Array.from(map.values()); map.clear(); fns.forEach(f => f(0)); },
    pending: () => map.size
  };
}

describe('createFrameBatcher · burst coalescing to 1 DOM flush per frame', () => {
  it('coalesces 120 synchronous schedules into exactly 1 RAF flush', () => {
    const sch = fakeRafScheduler();
    let flushes = 0;
    let lastCount = 0;
    const b = createFrameBatcher((n) => { flushes++; lastCount = n; }, { requestAnimationFrame: sch.requestAnimationFrame, cancelAnimationFrame: sch.cancelAnimationFrame });
    for (let i = 0; i < 120; i++) b.schedule(1);
    assert.equal(b.isScheduled(), true);
    assert.equal(b.pendingCount(), 120);
    sch.tick();
    assert.equal(flushes, 1);
    assert.equal(lastCount, 120);
    assert.equal(b.pendingCount(), 0);
    assert.equal(b.flushCount(), 1);
  });

  it('flushNow flushes synchronously and cancels pending RAF so RAF does not double-flush', () => {
    const sch = fakeRafScheduler();
    let flushes = 0;
    const b = createFrameBatcher(() => { flushes++; }, { requestAnimationFrame: sch.requestAnimationFrame, cancelAnimationFrame: sch.cancelAnimationFrame });
    b.schedule(5);
    assert.equal(b.flushNow(), true);
    assert.equal(flushes, 1);
    sch.tick();
    assert.equal(flushes, 1, 'no second flush after flushNow');
    assert.equal(b.flushNow(), false, 'flushNow with empty queue returns false');
  });

  it('cancel drops queued callbacks and isScheduled becomes false', () => {
    const sch = fakeRafScheduler();
    let called = 0;
    const b = createFrameBatcher(() => { called++; }, { requestAnimationFrame: sch.requestAnimationFrame, cancelAnimationFrame: sch.cancelAnimationFrame });
    b.schedule(3);
    b.cancel();
    sch.tick();
    assert.equal(called, 0);
    assert.equal(b.isScheduled(), false);
  });

  it('throws TypeError for non-function flush callback', () => {
    assert.throws(() => createFrameBatcher(null), TypeError);
  });
});

describe('createStreamSmoother · code-point safe adaptive pacing', () => {
  it('never splits emoji surrogate pairs and drain returns exact remainder', () => {
    const s = createStreamSmoother({ baseCharsPerSec: 90 });
    s.push('你好🙂🚀世界');
    const t0 = s.tick(0);
    const t1 = s.tick(16);
    const rest = s.drain();
    assert.equal(t0 + t1 + rest, '你好🙂🚀世界');
    assert.equal(s.pendingLength(), 0);
  });

  it('progressively releases backlog without producing extra characters', () => {
    const s = createStreamSmoother({ baseCharsPerSec: 100, maxLagMs: 300 });
    s.push('a'.repeat(300));
    let got = '';
    for (let now = 16; now <= 1500; now += 16) got += s.tick(now);
    assert.equal(got, 'a'.repeat(300));
  });
});

describe('createPRNG · mulberry32 deterministic chaos generator', () => {
  it('same seed reproduces identical sequences; different seeds diverge', () => {
    const a = createPRNG(42), b = createPRNG(42), c = createPRNG(43);
    const sa = Array.from({ length: 500 }, () => a.next());
    const sb = Array.from({ length: 500 }, () => b.next());
    const sc = Array.from({ length: 500 }, () => c.next());
    assert.deepEqual(sa, sb);
    assert.notDeepEqual(sa, sc);
    for (const x of sa) assert.ok(x >= 0 && x < 1);
  });

  it('int respects inclusive bounds over 5000 draws; chance(0) false and chance(1) true', () => {
    const p = createPRNG(7);
    for (let i = 0; i < 5000; i++) {
      const n = p.int(3, 9);
      assert.ok(Number.isInteger(n) && n >= 3 && n <= 9);
    }
    assert.equal(p.pick(['only']), 'only');
    assert.equal(p.chance(0), false);
    assert.equal(p.chance(1), true);
  });
});

describe('createEventBus · error-isolated pub/sub', () => {
  it('isolates throwing listeners, routes to onError, and still delivers to healthy ones', () => {
    const errs = [];
    const bus = createEventBus({ onError: (e) => errs.push(e.message) });
    const got = [];
    bus.on('t', () => { throw new Error('boom'); });
    bus.on('t', (p) => got.push(p));
    const delivered = bus.emit('t', 99);
    assert.equal(delivered, 1);
    assert.deepEqual(got, [99]);
    assert.deepEqual(errs, ['boom']);
  });

  it('once detaches before running (re-entrant emit cannot re-trigger it)', () => {
    const bus = createEventBus();
    let calls = 0;
    bus.once('x', () => { calls++; bus.emit('x'); });
    bus.emit('x');
    assert.equal(calls, 1);
    assert.equal(bus.listenerCount('x'), 0);
  });

  it('off returned by on unsubscribes cleanly; clear(topic) and clear() work', () => {
    const bus = createEventBus();
    const unsub = bus.on('a', () => {});
    bus.on('b', () => {});
    assert.equal(bus.off('a', () => {}), false);
    unsub();
    assert.equal(bus.listenerCount('a'), 0);
    bus.clear('b');
    assert.equal(bus.listenerCount('b'), 0);
    bus.on('c', () => {}); bus.clear();
    assert.equal(bus.listenerCount('c'), 0);
    assert.throws(() => bus.on('a', 'notfn'), TypeError);
  });
});
