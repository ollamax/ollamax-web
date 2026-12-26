/**
 * Ollamax Core · EventBus (typed-by-convention, error-isolated pub/sub)
 * - on() returns an unsubscribe function (prevents listener leaks on teardown).
 * - once() auto-detaches before invoking the handler (re-entrancy safe).
 * - emit() isolates listener exceptions so one faulty subscriber never breaks others.
 */
export function createEventBus(options = {}) {
  const onError = typeof options.onError === 'function' ? options.onError : null;
  const topics = new Map();

  function off(topic, fn) {
    const set = topics.get(topic);
    if (!set) return false;
    const removed = set.delete(fn);
    if (set.size === 0) topics.delete(topic);
    return removed;
  }

  function on(topic, fn) {
    if (typeof fn !== 'function') throw new TypeError('listener must be a function');
    let set = topics.get(topic);
    if (!set) {
      set = new Set();
      topics.set(topic, set);
    }
    set.add(fn);
    return () => off(topic, fn);
  }

  function once(topic, fn) {
    const wrapped = (payload) => {
      off(topic, wrapped);
      fn(payload);
    };
    return on(topic, wrapped);
  }

  function emit(topic, payload) {
    const set = topics.get(topic);
    if (!set || set.size === 0) return 0;
    const listeners = Array.from(set);
    let delivered = 0;
    for (const fn of listeners) {
      if (!set.has(fn)) continue;
      try {
        fn(payload);
        delivered += 1;
      } catch (err) {
        if (onError) {
          try { onError(err, topic, fn); } catch (_) { /* error reporter must never throw */ }
        }
      }
    }
    return delivered;
  }

  function clear(topic) {
    if (topic === undefined) topics.clear();
    else topics.delete(topic);
  }

  function listenerCount(topic) {
    const set = topics.get(topic);
    return set ? set.size : 0;
  }

  return Object.freeze({ on, once, off, emit, clear, listenerCount });
}
