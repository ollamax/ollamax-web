/**
 * Ollamax Core · Frame Batcher & Stream Smoother
 * Used for token streaming: 100 SSE chunks arriving in one frame collapse into ONE DOM append.
 */

export function createFrameBatcher(flushFn, scheduler = {}) {
  if (typeof flushFn !== 'function') throw new TypeError('flushFn must be a function');
  const raf = scheduler.requestAnimationFrame || ((fn) => setTimeout(() => fn(Date.now()), 16));
  const caf = scheduler.cancelAnimationFrame || ((id) => clearTimeout(id));

  let handle = null;
  let queued = 0;
  let flushCount = 0;

  function flushNow() {
    if (handle !== null) {
      caf(handle);
      handle = null;
    }
    if (queued <= 0) return false;
    const count = queued;
    queued = 0;
    flushCount += 1;
    flushFn(count);
    return true;
  }

  function schedule(count = 1) {
    queued += count;
    if (handle === null) {
      handle = raf(() => {
        handle = null;
        if (queued > 0) {
          const n = queued;
          queued = 0;
          flushCount += 1;
          flushFn(n);
        }
      });
    }
  }

  function cancel() {
    if (handle !== null) {
      caf(handle);
      handle = null;
    }
    queued = 0;
  }

  return Object.freeze({
    schedule,
    flushNow,
    cancel,
    pendingCount: () => queued,
    flushCount: () => flushCount,
    isScheduled: () => handle !== null
  });
}

/**
 * StreamSmoother: absorbs bursty token arrivals and releases characters at a smooth,
 * backlog-adaptive cadence. Pure tick(now) -> slice, deterministic for unit tests.
 */
export function createStreamSmoother(options = {}) {
  const baseCharsPerSec = options.baseCharsPerSec || 90;
  const maxLagMs = options.maxLagMs || 450;
  const minStepChars = options.minStepChars || 1;

  let buffer = '';
  let lastTickAt = null;
  let carry = 0;

  function push(text) {
    if (text) buffer += String(text);
  }

  function pendingLength() {
    return Array.from(buffer).length;
  }

  function clear() {
    buffer = '';
    carry = 0;
    lastTickAt = null;
  }

  function tick(nowMs) {
    if (!buffer) { lastTickAt = nowMs; carry = 0; return ''; }
    if (lastTickAt === null) lastTickAt = nowMs;
    const dt = Math.max(0, Math.min(200, nowMs - lastTickAt));
    lastTickAt = nowMs;

    const chars = Array.from(buffer);
    const n = chars.length;
    const lagSec = Math.min(n / baseCharsPerSec, maxLagMs / 1000 + dt / 1000);
    const targetRemaining = (maxLagMs / 1000) * baseCharsPerSec;
    // Release fast enough to drain excess backlog within maxLagMs.
    const rate = Math.max(baseCharsPerSec, (n - targetRemaining) / Math.max(lagSec, 0.05), minStepChars / 0.016);
    carry += rate * (dt / 1000);
    let step = Math.floor(carry);
    if (dt === 0 && n > 0) step = Math.max(step, 0);
    carry -= step;
    step = Math.max(0, Math.min(step, n));

    if (step === 0) return '';
    const slice = chars.slice(0, step).join('');
    buffer = chars.slice(step).join('');
    return slice;
  }

  function drain() {
    const rest = buffer;
    buffer = '';
    carry = 0;
    return rest;
  }

  return Object.freeze({ push, tick, drain, clear, pendingLength });
}
