import { safeGithubCommitUrl, parsePrNumber } from '../../core/text-safety.mjs';

/**
 * Pure commit-list normalization, rate-limit backoff and TTL decisions.
 * Behavior matches the production commits.js contract 1:1 because commits.js calls these.
 */
export function normalizeCommitList(list, maxItems = 10) {
  if (!Array.isArray(list)) return null;
  const limit = typeof maxItems === 'number' && maxItems > 0 ? maxItems : 10;
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (!c || typeof c !== 'object' || typeof c.sha !== 'string' || !/^[0-9a-f]{7,40}$/i.test(c.sha)) continue;
    const msg = typeof c.message === 'string' ? c.message : (c.commit && c.commit.message);
    if (typeof msg !== 'string' || !msg.trim()) continue;
    const date = c.date || (c.commit && ((c.commit.author && c.commit.author.date) || (c.commit.committer && c.commit.committer.date))) || '';
    const author = typeof c.author === 'string' ? c.author :
      ((c.author && c.author.login) || (c.commit && c.commit.author && c.commit.author.name) || 'contributor');
    const urlCandidate = typeof c.url === 'string' && c.url.indexOf('https://github.com/') === 0 ? c.url :
      (typeof c.html_url === 'string' ? c.html_url : '');
    out.push({
      sha: c.sha,
      message: msg,
      date: typeof date === 'string' ? date : '',
      author: String(author),
      url: safeGithubCommitUrl(urlCandidate, c.sha)
    });
  }
  return out.length ? out.slice(0, limit) : null;
}

export function computeCooldown(opts, nowMs) {
  const o = opts || {};
  const now = typeof nowMs === 'number' ? nowMs : Date.now();
  const remaining = o.remaining === null || o.remaining === undefined ? null : String(o.remaining);
  const isRateLimit = o.status === 403 || o.status === 429 || remaining === '0';
  if (!isRateLimit) return { isRateLimit: false, until: 0 };
  const resetSec = parseInt(String(o.resetHeader || ''), 10);
  const retryAfterSec = parseInt(String(o.retryAfterHeader || ''), 10);
  let until = !isNaN(resetSec) && resetSec * 1000 > now
    ? resetSec * 1000
    : now + (!isNaN(retryAfterSec) ? retryAfterSec * 1000 : 15 * 60 * 1000);
  until = Math.min(until, now + 60 * 60 * 1000);
  return { isRateLimit: true, until };
}

export function computeManualCooldownLeft(lastManualAt, cooldownMs, nowMs) {
  const last = Number(lastManualAt) || 0;
  return Math.max(0, last + cooldownMs - (typeof nowMs === 'number' ? nowMs : Date.now()));
}

export function isCacheExpired(fetchedAt, ttlMs, nowMs) {
  const now = typeof nowMs === 'number' ? nowMs : Date.now();
  return now - (Number(fetchedAt) || 0) >= ttlMs;
}

export function extractPrNumber(title) {
  return parsePrNumber(title);
}

export function relativeTimeSpec(iso, nowMs) {
  const ts = Date.parse(iso || '');
  if (isNaN(ts)) return null;
  const now = typeof nowMs === 'number' ? nowMs : Date.now();
  const sec = Math.round((ts - now) / 1000);
  const abs = Math.abs(sec);
  let unit = 'second';
  let div = 1;
  if (abs >= 86400) { unit = 'day'; div = 86400; }
  else if (abs >= 3600) { unit = 'hour'; div = 3600; }
  else if (abs >= 60) { unit = 'minute'; div = 60; }
  return { unit, value: Math.round(sec / div), absSeconds: abs };
}
