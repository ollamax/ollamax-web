/**
 * Ollamax Core · Pure text & URL safety utilities
 * Zero DOM dependency so identical functions run in Node unit tests and in the browser.
 */

export function sanitizeText(input, maxChars = 8000) {
  let s = input === null || input === undefined ? '' : String(input);
  // Strip C0 control characters except \t (\x09) and \n (\x0a); strip \r for uniform newlines.
  s = s.replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
  if (typeof maxChars === 'number' && maxChars >= 0) {
    const chars = Array.from(s);
    if (chars.length > maxChars) s = chars.slice(0, maxChars).join('');
  }
  return s;
}

export function isSafeHttpUrl(url) {
  if (typeof url !== 'string' || !url) return false;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch (_) {
    return false;
  }
}

export function isLocalHttpUrl(url) {
  if (!isSafeHttpUrl(url)) return false;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === '127.0.0.1' || host === 'localhost' || host === '[::1]' || host === '::1';
  } catch (_) {
    return false;
  }
}

export function safeGithubCommitUrl(candidate, sha) {
  const fallback = 'https://github.com/ollamax/ollamax/commit/' + sha;
  if (typeof candidate !== 'string' || !candidate.startsWith('https://github.com/')) return fallback;
  if (/["'\s<>]/.test(candidate)) return fallback;
  return candidate;
}

export function splitCommitMessage(message) {
  const clean = String(message || '').replace(/\r/g, '');
  const nl = clean.indexOf('\n');
  const title = (nl === -1 ? clean : clean.slice(0, nl)).trim();
  const bodyRaw = nl === -1 ? '' : clean.slice(nl + 1).replace(/^\s+|\s+$/g, '').replace(/\n{3,}/g, '\n\n');
  const body = bodyRaw.length > 6000 ? bodyRaw.slice(0, 6000) + '\n…' : bodyRaw;
  return { title, body };
}

export function parsePrNumber(title) {
  if (typeof title !== 'string') return null;
  const m = title.match(/\(#(\d+)\)\s*$/);
  return m ? m[1] : null;
}
