import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeCommitList, computeCooldown, computeManualCooldownLeft,
  isCacheExpired, extractPrNumber, relativeTimeSpec
} from '../../src/modules/commits/logic.mjs';
import {
  normalizeThemeMode, resolveTheme, normalizeLangMode,
  detectLangFromNavigator, resolveLang, resolveLangFromContext
} from '../../src/modules/theme-i18n/logic.mjs';

describe('commits/logic.mjs · GitHub payload normalization & rate limits', () => {
  it('normalizes GitHub REST commit payload and simplified payload, filters invalid entries', () => {
    const apiList = [
      {
        sha: 'a'.repeat(40),
        html_url: 'https://github.com/ollamax/ollamax/commit/' + 'a'.repeat(40),
        commit: { message: 'feat: real commit\n\nbody', author: { name: 'Alice', date: '2026-12-23T10:00:00Z' } },
        author: { login: 'alice-gh' }
      },
      { sha: 'not-a-sha', message: 'bad sha' },
      { sha: 'b'.repeat(7), message: '' },
      null
    ];
    const out = normalizeCommitList(apiList, 10);
    assert.equal(out.length, 1);
    assert.equal(out[0].author, 'alice-gh');
    assert.equal(out[0].date, '2026-12-23T10:00:00Z');
    assert.equal(out[0].message.startsWith('feat: real commit'), true);
    assert.equal(normalizeCommitList([], 10), null);
    assert.equal(normalizeCommitList('not array'), null);
  });

  it('respects maxItems and constructs canonical fallback URL when html_url is api.github.com', () => {
    const list = Array.from({ length: 5 }, (_, i) => ({
      sha: String(i).repeat(7),
      message: 'c' + i,
      url: 'https://api.github.com/repos/ollamax/ollamax/commits/' + i,
      date: '2026-12-24T00:00:00Z'
    }));
    const out = normalizeCommitList(list, 2);
    assert.equal(out.length, 2);
    assert.equal(out[0].url, 'https://github.com/ollamax/ollamax/commit/0000000');
  });

  it('computeCooldown handles 403/429, x-ratelimit-remaining=0, reset header, retry-after and 1h cap', () => {
    const now = 1_700_000_000_000;
    assert.deepEqual(computeCooldown({ status: 200 }, now), { isRateLimit: false, until: 0 });
    const withReset = computeCooldown({ status: 403, resetHeader: String((now + 300_000) / 1000) }, now);
    assert.equal(withReset.isRateLimit, true);
    assert.equal(withReset.until, now + 300_000);
    const retryAfter = computeCooldown({ status: 429, retryAfterHeader: '30' }, now);
    assert.equal(retryAfter.until, now + 30_000);
    const farFuture = computeCooldown({ status: 403, resetHeader: String((now + 5 * 3600_000) / 1000) }, now);
    assert.equal(farFuture.until, now + 60 * 60 * 1000, 'caps cooldown at 60 minutes');
    const remainingZero = computeCooldown({ status: 200, remaining: '0' }, now);
    assert.equal(remainingZero.isRateLimit, true);
  });

  it('computeManualCooldownLeft, isCacheExpired, relativeTimeSpec & extractPrNumber behave deterministically', () => {
    assert.equal(computeManualCooldownLeft(1000, 5000, 4000), 2000);
    assert.equal(computeManualCooldownLeft(1000, 5000, 9000), 0);
    assert.equal(isCacheExpired(1000, 500, 1500), true);
    assert.equal(isCacheExpired(1000, 500, 1400), false);
    const now = Date.parse('2026-12-24T12:00:00Z');
    assert.deepEqual(relativeTimeSpec('2026-12-24T11:59:30Z', now), { unit: 'second', value: -30, absSeconds: 30 });
    assert.equal(relativeTimeSpec('2026-12-24T11:30:00Z', now).unit, 'minute');
    assert.equal(relativeTimeSpec('2026-12-24T10:00:00Z', now).unit, 'hour');
    assert.equal(relativeTimeSpec('2026-12-23T10:00:00Z', now).unit, 'day');
    assert.equal(relativeTimeSpec('garbage', now), null);
    assert.equal(extractPrNumber('chore: bump (#42)'), '42');
  });
});

describe('theme-i18n/logic.mjs · theme & language resolution', () => {
  it('normalizes theme modes and resolves system preference safely', () => {
    assert.equal(normalizeThemeMode('dark'), 'dark');
    assert.equal(normalizeThemeMode('blue'), 'system');
    assert.equal(normalizeThemeMode(null), 'system');
    assert.equal(resolveTheme('system', true), 'dark');
    assert.equal(resolveTheme('system', false), 'light');
    assert.equal(resolveTheme('dark', false), 'dark');
  });

  it('detects Chinese locales (zh-CN, zh-TW) vs non-Chinese, resolves explicit overrides', () => {
    assert.equal(detectLangFromNavigator({ languages: ['zh-TW', 'en'] }), 'zh');
    assert.equal(detectLangFromNavigator({ language: 'zh-CN' }), 'zh');
    assert.equal(detectLangFromNavigator({ languages: ['en-US'] }), 'en');
    assert.equal(detectLangFromNavigator({ language: 'fr-FR' }), 'en');
    assert.equal(normalizeLangMode('fr'), 'system');
    assert.equal(resolveLang('en', 'zh'), 'en');
    assert.equal(resolveLang('system', 'fr'), 'zh');
    assert.equal(resolveLangFromContext('system', { languages: ['zh-Hans-CN'] }), 'zh');
  });
});
