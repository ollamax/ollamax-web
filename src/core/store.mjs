/**
 * Ollamax Core · Immutable Store with selector subscriptions
 * - State is never mutated in place: patch()/set() produce a new top-level reference.
 * - Subscribers with a selector only fire when their selected slice changes (equalityFn).
 */

export function shallowEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (let i = 0; i < ka.length; i++) {
    const k = ka[i];
    if (!Object.prototype.hasOwnProperty.call(b, k) || !Object.is(a[k], b[k])) return false;
  }
  return true;
}

export function createStore(initialState) {
  if (typeof initialState !== 'object' || initialState === null || Array.isArray(initialState)) {
    throw new TypeError('store initialState must be a plain object');
  }
  let state = Object.freeze({ ...initialState });
  const listeners = new Set();

  function getState() {
    return state;
  }

  function setState(updaterOrPartial) {
    const partial = typeof updaterOrPartial === 'function'
      ? updaterOrPartial(state)
      : updaterOrPartial;
    if (partial === undefined || partial === null) return state;
    if (typeof partial !== 'object' || Array.isArray(partial)) {
      throw new TypeError('store updater must return a partial plain object');
    }
    let changed = false;
    for (const k of Object.keys(partial)) {
      if (!Object.is(state[k], partial[k])) { changed = true; break; }
    }
    if (!changed) return state;
    const next = Object.freeze({ ...state, ...partial });
    state = next;
    for (const entry of Array.from(listeners)) {
      entry.check(next, state);
    }
    return state;
  }

  function subscribe(listener, options = {}) {
    if (typeof listener !== 'function') throw new TypeError('subscriber must be a function');
    const selector = typeof options.selector === 'function' ? options.selector : (s) => s;
    const equals = typeof options.equals === 'function' ? options.equals : shallowEqual;
    const entry = {
      lastSelected: selector(state),
      check(next, prev) {
        const selected = selector(next);
        if (!equals(this.lastSelected, selected)) {
          this.lastSelected = selected;
          listener(selected, selector(prev));
        }
      }
    };
    listeners.add(entry);
    if (options.immediate) listener(entry.lastSelected, undefined);
    return () => { listeners.delete(entry); };
  }

  function reset(nextInitial) {
    state = Object.freeze({ ...nextInitial });
    listeners.clear();
  }

  return Object.freeze({
    getState,
    setState,
    subscribe,
    listenerCount: () => listeners.size,
    reset
  });
}
