/**
 * Pure dual-track release version & build-hash lookup logic.
 * Zero DOM, zero storage, zero dynamic import — runs identically in Node tests and browser bundle.
 */

export const INSTALLER_BASELINE_PATTERN = /^v\d+\.\d+\.\d+(?:\.\d+)?-beta\d+(?:\.\d+)?$/;
export const WEB_VERSION_PATTERN = /^v\d+\.\d+\.\d+(?:\.\d+)?-beta\d+(?:\.\d+)?-web\.[1-9]\d*$/;
export const HEX_16_PATTERN = /^[0-9a-f]{16}$/;
export const HEX_64_PATTERN = /^[0-9a-f]{64}$/;

export const CHANGE_TYPES = ['feat', 'improve', 'fix', 'perf', 'arch'];
export const FILTER_TYPES = ['all', 'release', 'archive'].concat(CHANGE_TYPES);

const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
];

function rotr(x, n) {
  return ((x >>> n) | (x << (32 - n))) | 0;
}

export function utf8Bytes(input) {
  const s = String(input == null ? '' : input);
  const out = [];
  for (let i = 0; i < s.length; i++) {
    let cp = s.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff) {
      const nx = i + 1 < s.length ? s.charCodeAt(i + 1) : 0;
      if (nx >= 0xdc00 && nx <= 0xdfff) {
        cp = 0x10000 + ((cp - 0xd800) << 10) + (nx - 0xdc00);
        i++;
      } else {
        cp = 0xfffd;
      }
    } else if (cp >= 0xdc00 && cp <= 0xdfff) {
      cp = 0xfffd;
    }
    if (cp < 0x80) {
      out.push(cp);
    } else if (cp < 0x800) {
      out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    } else if (cp < 0x10000) {
      out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    } else {
      out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    }
  }
  return out;
}

export function sha256Hex(input) {
  const msg = utf8Bytes(input);
  const bitLenLo = (msg.length << 3) >>> 0;
  const bitLenHi = Math.floor(msg.length / 0x20000000) >>> 0;
  msg.push(0x80);
  while (msg.length % 64 !== 56) msg.push(0);
  msg.push((bitLenHi >>> 24) & 255, (bitLenHi >>> 16) & 255, (bitLenHi >>> 8) & 255, bitLenHi & 255);
  msg.push((bitLenLo >>> 24) & 255, (bitLenLo >>> 16) & 255, (bitLenLo >>> 8) & 255, bitLenLo & 255);

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Int32Array(64);

  for (let off = 0; off < msg.length; off += 64) {
    for (let i = 0; i < 16; i++) {
      const j = off + i * 4;
      w[i] = ((msg[j] << 24) | (msg[j + 1] << 16) | (msg[j + 2] << 8) | msg[j + 3]) | 0;
    }
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15], b = w[i - 2];
      const s0 = (rotr(a, 7) ^ rotr(a, 18) ^ (a >>> 3)) | 0;
      const s1 = (rotr(b, 17) ^ rotr(b, 19) ^ (b >>> 10)) | 0;
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + SHA256_K[i] + w[i]) | 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0;
      d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + h) | 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7].map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
}

export function formatWebVersion(installerTag, webSeq) {
  const tag = typeof installerTag === 'string' ? installerTag.trim() : '';
  if (!INSTALLER_BASELINE_PATTERN.test(tag)) return null;
  if (!Number.isInteger(webSeq) || webSeq < 1) return null;
  return `${tag}-web.${webSeq}`;
}

export function isValidWebVersion(v, installerTag) {
  if (typeof v !== 'string' || !WEB_VERSION_PATTERN.test(v)) return false;
  if (installerTag !== undefined && installerTag !== null) {
    const prefix = String(installerTag) + '-web.';
    if (!v.startsWith(prefix)) return false;
  }
  return true;
}

export function serializePagesForGlobalId(pages) {
  if (!pages || typeof pages !== 'object' || Array.isArray(pages)) return '';
  const keys = Object.keys(pages).sort();
  const lines = [];
  for (const k of keys) {
    const v = pages[k];
    if (typeof k === 'string' && k && typeof v === 'string' && v) lines.push(`${k}:${v}`);
  }
  return lines.join('\n');
}

export function computeGlobalBuildId(pages) {
  const s = serializePagesForGlobalId(pages);
  if (!s) return '';
  return sha256Hex(s).slice(0, 16);
}

export function normalizeSearchQuery(raw) {
  let s = String(raw == null ? '' : raw).toLowerCase().replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 4; i++) {
    const before = s;
    if (s.charAt(0) === '#') s = s.slice(1).trim();
    if (s.startsWith('sha256:')) s = s.slice(7).trim();
    if (s.startsWith('build:')) s = s.slice(6).trim();
    if (s.startsWith('指纹')) s = s.slice(2).trim();
    if (s === before) break;
  }
  if (s.length > 256) s = s.slice(0, 256);
  return s;
}

function safeStr(v, maxLen) {
  const s = typeof v === 'string' ? v : (v == null ? '' : String(v));
  return s.length > (maxLen || 2000) ? s.slice(0, maxLen || 2000) : s;
}

function normHex(v) {
  return safeStr(v, 128).trim().toLowerCase();
}

function baselineFromVersion(ver) {
  const m = /^v\d+\.\d+\.\d+(?:\.\d+)?-beta\d+(?:\.\d+)?/.exec(String(ver || ''));
  return m ? m[0] : '';
}

function betaTagLabel(base) {
  const m = /beta\d+(?:\.\d+)?/.exec(String(base || ''));
  return m ? m[0] : '';
}

export function normalizeCatalog(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  let baseline = safeStr(src.installerBaseline, 40);
  if (!baseline && Array.isArray(src.releases)) {
    const liveSrc = src.releases.find((r) => r && typeof r === 'object' && r.isLiveBuild) || src.releases[0];
    if (liveSrc) baseline = safeStr(liveSrc.baseline, 40) || baselineFromVersion(liveSrc.version);
  }
  const out = [];
  const seenIds = new Set();

  function takeItem(it, fallbackKind) {
    if (!it || typeof it !== 'object' || Array.isArray(it)) return null;
    const id = safeStr(it.id, 120) || ('auto-' + out.length);
    if (seenIds.has(id)) return null;
    seenIds.add(id);
    const kind = it.kind === 'archive' || it.kind === 'release' ? it.kind : fallbackKind;
    const webSeq = Number.isInteger(it.webSeq) && it.webSeq >= 1 ? it.webSeq : null;
    const version = safeStr(it.version, 80);
    const shortVersion = safeStr(it.shortVersion, 40) || (kind === 'release' && webSeq ? 'web.' + webSeq : '');
    const itemBase = safeStr(it.baseline, 40) || baselineFromVersion(version) || (kind === 'release' ? baseline : '');
    const displayShort = (kind === 'release' && itemBase && baseline && itemBase !== baseline)
      ? ((betaTagLabel(itemBase) || itemBase) + '-' + (shortVersion || version))
      : (shortVersion || version);
    const lineageOrder = Number.isInteger(it.lineageOrder) && it.lineageOrder >= 1 ? it.lineageOrder : (kind === 'release' && webSeq ? webSeq : 0);
    const title = it.title && typeof it.title === 'object' ? it.title : {};
    const summary = it.summary && typeof it.summary === 'object' ? it.summary : {};
    const pages = {};
    if (it.pages && typeof it.pages === 'object' && !Array.isArray(it.pages)) {
      Object.keys(it.pages).sort().slice(0, 32).forEach((k) => {
        const hk = safeStr(k, 60);
        const hv = normHex(it.pages[k]);
        if (hk && hk !== '__proto__' && hk !== 'constructor' && hk !== 'prototype' && /^[0-9a-f]{6,64}$/.test(hv)) pages[hk] = hv;
      });
    }
    const rawChanges = Array.isArray(it.changes) ? it.changes.slice(0, 100) : [];
    const changes = [];
    rawChanges.forEach((c) => {
      if (!c || typeof c !== 'object') return;
      const type = CHANGE_TYPES.indexOf(c.type) !== -1 ? c.type : 'improve';
      changes.push({
        type,
        zh: safeStr(c.zh, 3000),
        en: safeStr(c.en, 3000) || safeStr(c.zh, 3000)
      });
    });
    const typesSet = {};
    changes.forEach((c) => { typesSet[c.type] = true; });
    const entry = {
      id,
      kind,
      baseline: itemBase,
      lineageOrder,
      webSeq,
      version,
      shortVersion,
      displayShort,
      label: safeStr(it.label, 80) || version,
      date: safeStr(it.date, 20),
      timeText: safeStr(it.timeText, 32),
      isMultiPage: it.isMultiPage !== false,
      isLiveBuild: !!it.isLiveBuild,
      titleZh: safeStr(title.zh, 400) || safeStr(title.en, 400),
      titleEn: safeStr(title.en, 400) || safeStr(title.zh, 400),
      summaryZh: safeStr(summary.zh, 1200) || safeStr(summary.en, 1200),
      summaryEn: safeStr(summary.en, 1200) || safeStr(summary.zh, 1200),
      buildId: normHex(it.buildId) || null,
      pages,
      zipFile: safeStr(it.zipFile, 120),
      zipSha256: normHex(it.zipSha256) || null,
      indexSha256: normHex(it.indexSha256) || null,
      changes,
      types: CHANGE_TYPES.filter((t) => typesSet[t])
    };
    out.push(entry);
    return entry;
  }

  if (Array.isArray(src.releases)) src.releases.forEach((it) => takeItem(it, 'release'));
  if (Array.isArray(src.archive)) src.archive.forEach((it) => takeItem(it, 'archive'));

  out.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'release' ? -1 : 1;
    if (a.kind === 'release') {
      const la = a.lineageOrder || a.webSeq || 0, lb = b.lineageOrder || b.webSeq || 0;
      if (lb !== la) return lb - la;
      return (b.webSeq || 0) - (a.webSeq || 0);
    }
    const ta = String(a.timeText || a.date || ''), tb = String(b.timeText || b.date || '');
    return ta < tb ? 1 : ta > tb ? -1 : 0;
  });
  const maxSeq = out.reduce((m, e) => (e.kind === 'release' && e.webSeq ? Math.max(m, e.webSeq) : m), 0);
  const curSeq = Number.isInteger(src.currentWebSeq) && src.currentWebSeq >= 1 ? src.currentWebSeq : maxSeq;
  return { installerBaseline: baseline, currentWebSeq: curSeq, entries: out };
}

function hexTokenMatch(token) {
  return /^[0-9a-f]{4,64}$/.test(token);
}

function matchSingleToken(entry, token) {
  const tok = token.toLowerCase();
  if (!tok) return null;

  // Direct global buildId prefix match for BOTH pure-hex fingerprints AND legacy composite ids like "4.1.0+73a502773c18".
  if (entry.buildId && tok.length >= 4) {
    const bid = String(entry.buildId).toLowerCase();
    if (bid.startsWith(tok)) return { field: 'buildId', hash: entry.buildId };
    if (tok.charAt(0) === 'v' && bid.startsWith(tok.slice(1))) return { field: 'buildId', hash: entry.buildId };
  }

  if (hexTokenMatch(tok)) {
    const pageKeys = Object.keys(entry.pages);
    for (let i = 0; i < pageKeys.length; i++) {
      const pk = pageKeys[i];
      if (entry.pages[pk].startsWith(tok)) {
        return { field: 'pageBuildId', hash: entry.pages[pk], page: pk };
      }
    }
    if (entry.zipSha256 && entry.zipSha256.startsWith(tok)) {
      return { field: 'zipSha256', hash: entry.zipSha256 };
    }
    if (entry.indexSha256 && entry.indexSha256.startsWith(tok)) {
      return { field: 'indexSha256', hash: entry.indexSha256 };
    }
  }

  const vList = [entry.version, entry.displayShort, entry.shortVersion, entry.label].filter(Boolean);
  for (let i = 0; i < vList.length; i++) {
    if (vList[i].toLowerCase() === tok) return { field: 'versionExact', text: vList[i] };
  }
  if (/^beta\d+(?:\.\d+)?-web\.\d+$/.test(tok)) {
    const bShort = (entry.baseline ? betaTagLabel(entry.baseline) + '-' : '') + (entry.shortVersion || '').toLowerCase();
    if (entry.kind === 'release' && bShort && bShort === tok) return { field: 'versionExact', text: bShort };
  }
  if (/^web\.\d+$/.test(tok)) {
    if ((entry.shortVersion || '').toLowerCase() === tok || entry.version.toLowerCase().endsWith('-' + tok) || entry.version.toLowerCase() === tok) {
      return { field: 'versionExact', text: entry.shortVersion || entry.version };
    }
  }
  if (tok.length >= 2) {
    for (let i = 0; i < vList.length; i++) {
      if (vList[i].toLowerCase().indexOf(tok) !== -1) return { field: 'version', text: vList[i] };
    }
  }

  if (tok.length >= 4 && entry.id && entry.id.toLowerCase() === tok) {
    return { field: 'versionExact', text: entry.id };
  }
  if (entry.zipFile && entry.zipFile.toLowerCase().indexOf(tok) !== -1) {
    return { field: 'zipFile', text: entry.zipFile };
  }
  const hay = [entry.titleZh, entry.titleEn, entry.summaryZh, entry.summaryEn];
  for (let i = 0; i < entry.changes.length; i++) {
    hay.push(entry.changes[i].zh, entry.changes[i].en);
  }
  for (let i = 0; i < hay.length; i++) {
    if (hay[i] && hay[i].toLowerCase().indexOf(tok) !== -1) {
      return { field: 'text', text: entry.titleZh };
    }
  }
  return null;
}

export function searchReleases(normalizedCatalog, queryRaw, filterType) {
  const norm = normalizedCatalog && Array.isArray(normalizedCatalog.entries)
    ? normalizedCatalog
    : normalizeCatalog(normalizedCatalog);
  const q = normalizeSearchQuery(queryRaw);
  const tokens = q ? q.split(' ').filter(Boolean).slice(0, 12) : [];
  const ft = filterType && FILTER_TYPES.indexOf(filterType) !== -1 ? filterType : 'all';
  const matches = [];

  for (const entry of norm.entries) {
    if (ft === 'release' || ft === 'archive') {
      if (entry.kind !== ft) continue;
    } else if (ft !== 'all' && entry.types.indexOf(ft) === -1) {
      continue;
    }
    if (!tokens.length) {
      matches.push({ entry, reasons: [] });
      continue;
    }
    const reasons = [];
    let allOk = true;
    for (let i = 0; i < tokens.length; i++) {
      const m = matchSingleToken(entry, tokens[i]);
      if (!m) { allOk = false; break; }
      reasons.push(m);
    }
    if (allOk) {
      let score = 0;
      reasons.forEach((r) => {
        if (r.field === 'buildId' || r.field === 'pageBuildId' || r.field === 'zipSha256' || r.field === 'indexSha256') score += 6;
        else if (r.field === 'versionExact') score += 5;
        else if (r.field === 'version' || r.field === 'zipFile') score += 2;
        else score += 1;
      });
      matches.push({ entry, reasons, score });
    }
  }

  matches.sort((a, b) => {
    if ((b.score || 0) !== (a.score || 0)) return (b.score || 0) - (a.score || 0);
    const ca = (a.entry.baseline && a.entry.baseline === norm.installerBaseline) ? 1 : 0;
    const cb = (b.entry.baseline && b.entry.baseline === norm.installerBaseline) ? 1 : 0;
    if (ca !== cb) return cb - ca;
    if (a.entry.kind !== b.entry.kind) return a.entry.kind === 'release' ? -1 : 1;
    const la = a.entry.lineageOrder || a.entry.webSeq || 0, lb = b.entry.lineageOrder || b.entry.webSeq || 0;
    if (lb !== la) return lb - la;
    return (b.entry.webSeq || 0) - (a.entry.webSeq || 0);
  });

  return {
    query: q,
    filterType: ft,
    totalEntries: norm.entries.length,
    matches
  };
}

function isCatalogLike(v) {
  return !!(v && typeof v === 'object' && (Array.isArray(v.entries) || Array.isArray(v.releases) || Array.isArray(v.archive)));
}

function toTargetEntry(target, norm) {
  if (!norm || !Array.isArray(norm.entries)) return target && typeof target === 'object' ? target : null;
  if (target && typeof target === 'object') {
    return norm.entries.find((e) => e.id === target.id) || target;
  }
  if (typeof target === 'string' && target.trim()) {
    const t = target.trim().toLowerCase();
    return norm.entries.find((e) => e.id.toLowerCase() === t || e.version.toLowerCase() === t || (e.buildId && e.buildId.toLowerCase() === t) || e.label.toLowerCase() === t)
      || norm.entries.find((e) => e.kind === 'release' && e.displayShort && e.displayShort.toLowerCase() === t)
      || null;
  }
  return null;
}

// Accepts (target, catalog) or (catalog, target); target can be an entry object, id string, version string, or buildId.
// Chronological upgrade path follows cross-baseline lineageOrder (so beta1-web.1 is followed by beta2-web.1).
export function getNewerReleases(target, catalog) {
  const tFirst = isCatalogLike(target) && !isCatalogLike(catalog);
  const rawCat = tFirst ? target : catalog;
  const rawTarget = tFirst ? catalog : target;
  const norm = isCatalogLike(rawCat) && Array.isArray(rawCat.entries)
    ? rawCat
    : normalizeCatalog(rawCat);
  const numbered = norm.entries.filter((e) => e.kind === 'release');
  const asc = numbered.slice().sort((a, b) => {
    const la = a.lineageOrder || a.webSeq || 0, lb = b.lineageOrder || b.webSeq || 0;
    if (la !== lb) return la - lb;
    if ((a.webSeq || 0) !== (b.webSeq || 0)) return (a.webSeq || 0) - (b.webSeq || 0);
    return String(a.id).localeCompare(String(b.id));
  });
  const entry = toTargetEntry(rawTarget, norm);
  if (!entry) return asc;
  if (entry.kind === 'release') {
    const tIdx = asc.findIndex((e) => e.id === entry.id);
    if (tIdx !== -1) return asc.slice(tIdx + 1);
    const lKey = entry.lineageOrder || entry.webSeq || 0;
    return asc.filter((e) => (e.lineageOrder || e.webSeq || 0) > lKey);
  }
  return asc;
}

export function summarizeNewerFixes(target, catalog) {
  const newer = getNewerReleases(target, catalog);
  let fixCount = 0;
  let totalChanges = 0;
  const fixItems = [];
  newer.forEach((r) => {
    r.changes.forEach((c) => {
      totalChanges += 1;
      if (c.type === 'fix' || c.type === 'perf') {
        fixCount += c.type === 'fix' ? 1 : 0;
        fixItems.push({ version: r.version || r.shortVersion, type: c.type, zh: c.zh, en: c.en });
      }
    });
  });
  return {
    newerVersions: newer.map((r) => r.version || r.shortVersion),
    newerCount: newer.length,
    fixCount,
    fixOrPerfCount: fixItems.length,
    totalChanges,
    fixItems
  };
}

export function resolveLiveBuildInCatalog(rawCatalog, liveBuildInfo) {
  const norm = normalizeCatalog(rawCatalog);
  const info = liveBuildInfo && typeof liveBuildInfo === 'object' ? liveBuildInfo : {};
  const pages = {};
  if (info.pages && typeof info.pages === 'object') {
    Object.keys(info.pages).forEach((k) => {
      if (info.pages[k]) pages[k] = String(info.pages[k]).toLowerCase();
    });
  }
  if (info.currentPage && info.currentPageBuildId) {
    pages[String(info.currentPage)] = String(info.currentPageBuildId).toLowerCase();
  }
  const explicitGlobal = info.globalBuildId || info.buildId || '';
  const computedGlobal = explicitGlobal || (Object.keys(pages).length >= 2 ? computeGlobalBuildId(pages) : '');
  norm.entries.forEach((e) => {
    if (e.isLiveBuild) {
      e.pages = Object.assign({}, pages, e.pages);
      if (info.currentPage && pages[info.currentPage]) e.pages[info.currentPage] = pages[info.currentPage];
      if (computedGlobal) e.buildId = computedGlobal;
      e.zipFile = info.zipFile || e.zipFile || '';
    }
  });
  return norm;
}

function mdCell(v) {
  return safeStr(v, 240).replace(/[\r\n]+/g, ' ').replace(/\|/g, '\\|').trim() || '—';
}

export function formatBugReport(opts) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const lines = [
    '### Ollamax Web 问题反馈 / Bug Report',
    '',
    '| 项目 Item | 值 Value |',
    '|---|---|',
    `| 网页版本 Web version | ${mdCell(o.webVersion) || '—'} |`,
    `| 安装包基线 Installer baseline | ${mdCell(o.installerTag || o.appVersion)} |`,
    `| 当前页构建指纹 Page build hash | ${mdCell(o.pageBuildId)} |`,
    `| 全局构建指纹 Global buildId | ${mdCell(o.globalBuildId)} |`,
    `| 页面 Page | ${mdCell(o.pageFile)} |`,
    `| 线上最新网页版本 Server web version | ${mdCell(o.serverWebVersion) || '未获取 / unknown'} |`,
    `| 当前是否为旧缓存页 Stale cache | ${mdCell(o.staleText) || '未判断 / unknown'} |`
  ];
  return lines.join('\n');
}
