import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createStore, shallowEqual } from '../../src/core/store.mjs';
import {
  sanitizeText, isSafeHttpUrl, isLocalHttpUrl, safeGithubCommitUrl, splitCommitMessage, parsePrNumber
} from '../../src/core/text-safety.mjs';

describe('createStore · immutable state + selector subscription', () => {
  it('freezes state and only fires selector subscribers when selected slice changes', () => {
    const s = createStore({ a: 1, b: 10 });
    assert.ok(Object.isFrozen(s.getState()));
    const aSeen = [];
    s.subscribe((v) => aSeen.push(v), { selector: (st) => st.a });
    s.setState({ b: 20 });
    assert.equal(aSeen.length, 0, 'unrelated slice change must not notify selector');
    s.setState({ a: 2 });
    assert.deepEqual(aSeen, [2]);
    s.setState({ a: 2 });
    assert.deepEqual(aSeen, [2], 'Object.is equal value bails out');
  });

  it('supports updater function returning partial or null, unsubscribe and reset', () => {
    const s = createStore({ n: 1 });
    const vals = [];
    const unsub = s.subscribe((st) => vals.push(st.n), { immediate: true });
    assert.deepEqual(vals, [1]);
    s.setState((prev) => ({ n: prev.n + 4 }));
    assert.deepEqual(vals, [1, 5]);
    s.setState(() => null);
    assert.deepEqual(vals, [1, 5]);
    unsub();
    s.setState({ n: 9 });
    assert.equal(vals.length, 2);
    assert.throws(() => s.setState([]), TypeError);
    s.reset({ n: 0 });
    assert.equal(s.getState().n, 0);
    assert.equal(s.listenerCount(), 0);
    assert.throws(() => createStore(null), TypeError);
  });

  it('shallowEqual compares own keys with Object.is (handles NaN, distinguishes missing keys)', () => {
    assert.equal(shallowEqual({ a: NaN }, { a: NaN }), true);
    assert.equal(shallowEqual({ a: undefined }, {}), false);
    assert.equal(shallowEqual({ a: 1, b: 2 }, { b: 2, a: 1 }), true);
    assert.equal(shallowEqual(null, {}), false);
  });
});

describe('text-safety.mjs · XSS/URL hygiene', () => {
  it('sanitizeText strips control chars, normalizes CRLF, and slices by code point (emoji safe)', () => {
    const s = sanitizeText('a\r\nb\x00\x1b\x7f\t🙂🚀🎉', 7);
    assert.ok(!/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(s));
    assert.ok(s.includes('\n') && s.includes('\t'));
    const limited = sanitizeText('🙂🙂🙂🙂🙂', 3);
    assert.equal(limited, '🙂🙂🙂', 'never cuts surrogate pair in half');
    assert.equal(sanitizeText(null), '');
  });

  it('isSafeHttpUrl and isLocalHttpUrl reject javascript: and spoofed local domains', () => {
    assert.equal(isSafeHttpUrl('https://example.com/x'), true);
    assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
    assert.equal(isSafeHttpUrl('not a url'), false);
    assert.equal(isLocalHttpUrl('http://127.0.0.1:11434/v1'), true);
    assert.equal(isLocalHttpUrl('http://localhost:11434'), true);
    assert.equal(isLocalHttpUrl('http://127.0.0.1.evil.com/v1'), false);
    assert.equal(isLocalHttpUrl('http://evil.com/?next=http://127.0.0.1'), false);
  });

  it('safeGithubCommitUrl rejects lookalike hosts and quote/angle-bracket injection', () => {
    const sha = 'abcdef1234567890';
    const good = 'https://github.com/ollamax/ollamax/commit/' + sha;
    assert.equal(safeGithubCommitUrl(good, sha), good);
    for (const bad of ['https://github.com.evil.com/x', 'http://github.com/ollamax/x', good + '"onmouseover="x', good + ' javascript:x', '']) {
      assert.equal(safeGithubCommitUrl(bad, sha), 'https://github.com/ollamax/ollamax/commit/' + sha);
    }
  });

  it('splitCommitMessage handles CRLF, caps body at 6000+ellipsis, and parsePrNumber extracts trailing (#N)', () => {
    const { title, body } = splitCommitMessage('feat: title\r\n\r\nline1\r\n\r\n\r\n\r\nline2');
    assert.equal(title, 'feat: title');
    assert.equal(body, 'line1\n\nline2');
    const long = splitCommitMessage('t\n' + 'a'.repeat(7000));
    assert.ok(long.body.endsWith('…') && long.body.length < 6010);
    assert.equal(parsePrNumber('fix: some bug (#123)'), '123');
    assert.equal(parsePrNumber('fix: (#123) trailing text'), null);
    assert.equal(parsePrNumber(null), null);
  });
});
