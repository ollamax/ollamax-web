/**
 * Pure build-fingerprint guard logic (FSM decisions, beacon validation, cache preflight).
 * Executed by Node unit/fuzz tests AND by browser version_guard.js via window.OllamaxGuardLogic.
 */

export const GUARD_BUILD_ID_MIN_LEN = 6;

export const GUARD_STATUSES = ['idle', 'checking', 'latest', 'ready', 'pending-edge', 'offline', 'error'];

export function isValidBuildId(id) {
  return typeof id === 'string' && id.length >= GUARD_BUILD_ID_MIN_LEN;
}

export function buildBeaconUrl(locationHref, nowMs) {
  const now = typeof nowMs === 'number' ? nowMs : Date.now();
  const u = new URL('version.json', locationHref);
  const cur = new URL(locationHref);
  cur.searchParams.forEach((v, k) => {
    if (k !== 'v' && k !== '_t') u.searchParams.set(k, v);
  });
  u.searchParams.set('_t', String(now));
  return u.href;
}

export function parseBeaconText(txt) {
  if (typeof txt !== 'string') throw new Error('beacon not text');
  const s = txt.replace(/^\s+/, '');
  if (s.charAt(0) !== '{') throw new Error('beacon not json');
  let data;
  try {
    data = JSON.parse(s);
  } catch (_) {
    throw new Error('bad beacon json');
  }
  if (!data || typeof data !== 'object' || !isValidBuildId(data.buildId)) {
    throw new Error('bad beacon schema');
  }
  return data.buildId;
}

export function stripHtmlComments(htmlText) {
  return String(htmlText || '').replace(/<!--[\s\S]*?-->/g, '');
}

export function resolveBeaconBuildId(data, pageKey) {
  if (!data || typeof data !== 'object') return null;
  if (pageKey && data.pages && typeof data.pages === 'object') {
    const p = data.pages[pageKey];
    if (isValidBuildId(p)) return p;
  }
  return isValidBuildId(data.buildId) ? data.buildId : null;
}

export function parseBeaconForPage(txt, pageKey) {
  parseBeaconText(txt);
  const data = JSON.parse(String(txt).replace(/^\s+/, ''));
  return resolveBeaconBuildId(data, pageKey);
}

export function extractBuildIdFromHtml(htmlText) {
  if (typeof htmlText !== 'string' || !htmlText) return null;
  const clean = stripHtmlComments(htmlText);
  const tag = clean.match(/<html\b[^>]*>/i);
  if (!tag) return null;
  const attr = tag[0].match(/\bdata-build-id\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
  if (!attr) return null;
  const value = attr[1] !== undefined ? attr[1] : (attr[2] !== undefined ? attr[2] : attr[3]);
  return isValidBuildId(value) ? value : null;
}

export function beginCheckStatus(currentStatus) {
  return currentStatus === 'ready' ? 'ready' : 'checking';
}

export function classifyServerBeacon(opts) {
  const localBuildId = opts.localBuildId;
  const serverId = opts.serverId;
  const currentStatus = opts.currentStatus;
  const currentServerBuildId = opts.currentServerBuildId;
  if (serverId === localBuildId && currentStatus !== 'ready') {
    return { nextStatus: 'latest', serverBuildId: serverId, shouldPrefetch: false, clearPrefetchedKey: false };
  }
  if (currentStatus === 'ready' && (serverId === localBuildId || serverId === currentServerBuildId)) {
    if (serverId === localBuildId) {
      return { nextStatus: 'latest', serverBuildId: serverId, shouldPrefetch: false, clearPrefetchedKey: true };
    }
    return { nextStatus: 'ready', serverBuildId: serverId, shouldPrefetch: false, clearPrefetchedKey: false };
  }
  return { nextStatus: currentStatus, serverBuildId: serverId, shouldPrefetch: true, clearPrefetchedKey: false };
}

export function classifyPrefetchedBuild(opts) {
  const localBuildId = opts.localBuildId;
  const expectedId = opts.expectedId;
  const rawFoundId = opts.foundId;
  const foundId = isValidBuildId(rawFoundId) ? rawFoundId : null;
  const prevServerBuildId = opts.prevServerBuildId || null;

  if (foundId && foundId !== localBuildId && (!expectedId || foundId === expectedId)) {
    return { status: 'ready', serverBuildId: foundId, ready: true, storeReadyKey: foundId, removeReadyKey: false };
  }
  const serverBuildId = (expectedId && expectedId !== localBuildId) ? expectedId : (foundId || prevServerBuildId);
  const status = (expectedId && expectedId !== localBuildId) ? 'pending-edge' : (foundId === localBuildId ? 'latest' : 'pending-edge');
  return { status, serverBuildId, ready: false, storeReadyKey: null, removeReadyKey: false };
}

export function restoreInitialReadyState(localBuildId, persistedReadyId) {
  if (!persistedReadyId) return { status: null, serverBuildId: null, removeKey: false };
  if (persistedReadyId === localBuildId) return { status: null, serverBuildId: null, removeKey: true };
  if (isValidBuildId(persistedReadyId)) return { status: 'ready', serverBuildId: persistedReadyId, removeKey: false };
  return { status: null, serverBuildId: null, removeKey: true };
}

export function classifyErrorStatus(currentStatus, online) {
  const status = currentStatus === 'ready' ? 'ready' : (online === false ? 'offline' : 'error');
  return { status };
}
