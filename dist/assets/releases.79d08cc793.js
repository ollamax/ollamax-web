(function () {
  'use strict';
  if (typeof window === "undefined") return;
  var __nsReg = Object.create(null);
  function __req(k) { if (!__nsReg[k]) throw new Error("Missing bundled module: " + k); return __nsReg[k]; }
  // ---- module: modules/releases/logic.mjs ----
  __nsReg["modules/releases/logic.mjs"] = (function () {
    /**
     * Pure dual-track release version & build-hash lookup logic.
     * Zero DOM, zero storage, zero dynamic import — runs identically in Node tests and browser bundle.
     */
    
    const INSTALLER_BASELINE_PATTERN = /^v\d+\.\d+\.\d+(?:\.\d+)?-beta\d+(?:\.\d+)?$/;
    const WEB_VERSION_PATTERN = /^v\d+\.\d+\.\d+(?:\.\d+)?-beta\d+(?:\.\d+)?-web\.[1-9]\d*$/;
    const HEX_16_PATTERN = /^[0-9a-f]{16}$/;
    const HEX_64_PATTERN = /^[0-9a-f]{64}$/;
    
    const CHANGE_TYPES = ['feat', 'improve', 'fix', 'perf', 'arch'];
    const FILTER_TYPES = ['all', 'release', 'archive'].concat(CHANGE_TYPES);
    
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
    
    function utf8Bytes(input) {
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
    
    function sha256Hex(input) {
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
    
    function formatWebVersion(installerTag, webSeq) {
      const tag = typeof installerTag === 'string' ? installerTag.trim() : '';
      if (!INSTALLER_BASELINE_PATTERN.test(tag)) return null;
      if (!Number.isInteger(webSeq) || webSeq < 1) return null;
      return `${tag}-web.${webSeq}`;
    }
    
    function isValidWebVersion(v, installerTag) {
      if (typeof v !== 'string' || !WEB_VERSION_PATTERN.test(v)) return false;
      if (installerTag !== undefined && installerTag !== null) {
        const prefix = String(installerTag) + '-web.';
        if (!v.startsWith(prefix)) return false;
      }
      return true;
    }
    
    function serializePagesForGlobalId(pages) {
      if (!pages || typeof pages !== 'object' || Array.isArray(pages)) return '';
      const keys = Object.keys(pages).sort();
      const lines = [];
      for (const k of keys) {
        const v = pages[k];
        if (typeof k === 'string' && k && typeof v === 'string' && v) lines.push(`${k}:${v}`);
      }
      return lines.join('\n');
    }
    
    function computeGlobalBuildId(pages) {
      const s = serializePagesForGlobalId(pages);
      if (!s) return '';
      return sha256Hex(s).slice(0, 16);
    }
    
    function normalizeSearchQuery(raw) {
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
    
    function normalizeCatalog(raw) {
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
    
    function searchReleases(normalizedCatalog, queryRaw, filterType) {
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
    function getNewerReleases(target, catalog) {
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
    
    function summarizeNewerFixes(target, catalog) {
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
    
    function resolveLiveBuildInCatalog(rawCatalog, liveBuildInfo) {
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
    
    function formatBugReport(opts) {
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
    return { INSTALLER_BASELINE_PATTERN: INSTALLER_BASELINE_PATTERN, WEB_VERSION_PATTERN: WEB_VERSION_PATTERN, HEX_16_PATTERN: HEX_16_PATTERN, HEX_64_PATTERN: HEX_64_PATTERN, CHANGE_TYPES: CHANGE_TYPES, FILTER_TYPES: FILTER_TYPES, utf8Bytes: utf8Bytes, sha256Hex: sha256Hex, formatWebVersion: formatWebVersion, isValidWebVersion: isValidWebVersion, serializePagesForGlobalId: serializePagesForGlobalId, computeGlobalBuildId: computeGlobalBuildId, normalizeSearchQuery: normalizeSearchQuery, normalizeCatalog: normalizeCatalog, searchReleases: searchReleases, getNewerReleases: getNewerReleases, summarizeNewerFixes: summarizeNewerFixes, resolveLiveBuildInCatalog: resolveLiveBuildInCatalog, formatBugReport: formatBugReport };
  })();
  window.OllamaxReleaseLogic = {
    INSTALLER_BASELINE_PATTERN: __req("modules/releases/logic.mjs").INSTALLER_BASELINE_PATTERN,
    WEB_VERSION_PATTERN: __req("modules/releases/logic.mjs").WEB_VERSION_PATTERN,
    HEX_16_PATTERN: __req("modules/releases/logic.mjs").HEX_16_PATTERN,
    HEX_64_PATTERN: __req("modules/releases/logic.mjs").HEX_64_PATTERN,
    CHANGE_TYPES: __req("modules/releases/logic.mjs").CHANGE_TYPES,
    FILTER_TYPES: __req("modules/releases/logic.mjs").FILTER_TYPES,
    utf8Bytes: __req("modules/releases/logic.mjs").utf8Bytes,
    sha256Hex: __req("modules/releases/logic.mjs").sha256Hex,
    formatWebVersion: __req("modules/releases/logic.mjs").formatWebVersion,
    isValidWebVersion: __req("modules/releases/logic.mjs").isValidWebVersion,
    serializePagesForGlobalId: __req("modules/releases/logic.mjs").serializePagesForGlobalId,
    computeGlobalBuildId: __req("modules/releases/logic.mjs").computeGlobalBuildId,
    normalizeSearchQuery: __req("modules/releases/logic.mjs").normalizeSearchQuery,
    normalizeCatalog: __req("modules/releases/logic.mjs").normalizeCatalog,
    searchReleases: __req("modules/releases/logic.mjs").searchReleases,
    getNewerReleases: __req("modules/releases/logic.mjs").getNewerReleases,
    summarizeNewerFixes: __req("modules/releases/logic.mjs").summarizeNewerFixes,
    resolveLiveBuildInCatalog: __req("modules/releases/logic.mjs").resolveLiveBuildInCatalog,
    formatBugReport: __req("modules/releases/logic.mjs").formatBugReport
  };
})();
;
/* Ollamax releases.html controller — dual-track changelog & build hash lookup.
   Strict DOM construction via createElement/textContent only (zero innerHTML injection). */
(function () {
  'use strict';

  var L = window.OllamaxReleaseLogic;
  var timelineEl = document.getElementById('rlTimeline');
  if (!L || !timelineEl) return;

  var root = document.documentElement;
  var dataEl = document.getElementById('webCatalogData');
  var rawCatalog = {};
  try { rawCatalog = JSON.parse(dataEl ? dataEl.textContent : '{}') || {}; } catch (e) { rawCatalog = {}; }

  var pageFile = root.getAttribute('data-page-file') || 'releases.html';
  var ownPageBuildId = (root.getAttribute('data-build-id') || '').toLowerCase();
  var ownWebVersion = root.getAttribute('data-web-version') || '';
  var appBaseline = root.getAttribute('data-app-version') || rawCatalog.installerBaseline || '';

  var siblingPages = {};
  if (rawCatalog.livePages && typeof rawCatalog.livePages === 'object') {
    for (var k in rawCatalog.livePages) {
      if (Object.prototype.hasOwnProperty.call(rawCatalog.livePages, k) && typeof rawCatalog.livePages[k] === 'string') {
        siblingPages[k] = rawCatalog.livePages[k].toLowerCase();
      }
    }
  }
  var fullLivePages = {};
  for (var k1 in siblingPages) fullLivePages[k1] = siblingPages[k1];
  fullLivePages[pageFile] = ownPageBuildId;
  var ownGlobalBuildId = L.computeGlobalBuildId(fullLivePages);

  var norm = L.resolveLiveBuildInCatalog(rawCatalog, {
    pages: fullLivePages,
    currentPage: pageFile,
    currentPageBuildId: ownPageBuildId,
    globalBuildId: ownGlobalBuildId
  });

  var inputEl = document.getElementById('rlSearchInput');
  var clearBtn = document.getElementById('rlSearchClearBtn');
  var formEl = document.getElementById('rlSearchForm');
  var resultCountEl = document.getElementById('rlResultCount');
  var emptyEl = document.getElementById('rlEmpty');
  var filterBtns = Array.prototype.slice.call(document.querySelectorAll('[data-rl-filter]'));
  var sampleHashesEl = document.getElementById('rlSampleHashes');

  var statusBanner = document.getElementById('serverStatusBanner');
  var statusText = document.getElementById('serverStatusText');
  var serverWebVerEl = document.getElementById('serverWebVersionVal');
  var reloadBtn = document.getElementById('reloadLatestBtn');
  var feedbackEl = document.getElementById('rlCopyFeedback');

  var validFilters = L.FILTER_TYPES || ['all', 'release', 'archive', 'fix', 'perf', 'feat', 'improve', 'arch'];
  var state = { query: '', filter: 'all' };
  var serverInfo = { state: 'pending', webVersion: '', tag: '', buildId: '', pageBuildId: '', stale: false, msgZh: '', msgEn: '' };
  var lastMatches = [];
  var expandedNewer = {};

  function isEn() {
    return (window.OllamaxI18n && window.OllamaxI18n.lang === 'en') || root.getAttribute('data-lang') === 'en' || root.getAttribute('lang') === 'en';
  }
  function t(zh, en) { return isEn() ? en : zh; }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }

  function copyText(str, cb) {
    var finished = false;
    function finish(ok) {
      if (finished) return;
      finished = true;
      cb(ok);
    }
    function fb() {
      var ok = false;
      try {
        var ta = document.createElement('textarea');
        ta.value = str;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.top = '-9999px';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch (e) { ok = false; }
      finish(ok);
    }
    if (navigator.clipboard && window.isSecureContext) {
      try {
        navigator.clipboard.writeText(str).then(function () { finish(true); }, fb);
      } catch (e) { fb(); }
    } else {
      fb();
    }
  }

  var fbTimer = null;
  function flashFeedback(ok) {
    if (!feedbackEl) return;
    feedbackEl.textContent = ok
      ? t('已复制到剪贴板，可直接粘贴到 Issue 或对话中。', 'Copied to clipboard — ready to paste into an issue or chat.')
      : t('浏览器限制了自动复制，请手动选中上方哈希文本复制。', 'Browser blocked clipboard access; please select and copy the hash manually.');
    if (fbTimer) clearTimeout(fbTimer);
    fbTimer = setTimeout(function () { if (feedbackEl) feedbackEl.textContent = ''; }, 3200);
  }

  function btn(label, cls, onClick) {
    var b = el('button', cls, label);
    b.setAttribute('type', 'button');
    b.addEventListener('click', onClick);
    return b;
  }

  function reasonLabel(r) {
    if (!r) return '';
    var h = r.hash ? (r.hash.length > 20 ? r.hash.slice(0, 18) + '…' : r.hash) : '';
    if (r.field === 'buildId') return t('全局指纹 buildId: ', 'Global buildId: ') + h;
    if (r.field === 'pageBuildId') return t('按页指纹 ', 'Page hash ') + r.page + ': ' + h;
    if (r.field === 'zipSha256') return t('离线 Zip SHA-256: ', 'Zip SHA-256: ') + h;
    if (r.field === 'indexSha256') return t('index.html SHA-256: ', 'index.html SHA-256: ') + h;
    if (r.field === 'versionExact') return t('精确版本号: ', 'Exact version: ') + r.text;
    if (r.field === 'version') return t('版本号匹配: ', 'Version match: ') + r.text;
    if (r.field === 'zipFile') return t('离线包文件名: ', 'Zip filename: ') + r.text;
    return t('更新日志正文关键词', 'Changelog keyword');
  }

  function typeLabel(tp) {
    var mapZh = { feat: '新功能', fix: '修复', perf: '性能', improve: '优化', arch: '架构' };
    var mapEn = { feat: 'Feature', fix: 'Fix', perf: 'Perf', improve: 'Improve', arch: 'Arch' };
    return (isEn() ? mapEn : mapZh)[tp] || tp;
  }

  function buildSampleChips() {
    if (!sampleHashesEl) return;
    while (sampleHashesEl.firstChild) sampleHashesEl.removeChild(sampleHashesEl.firstChild);
    var entries = norm.entries;
    var latestWithBid = null, latestWithPage = null, latestWithZip = null;
    for (var i = 0; i < entries.length; i++) {
      var e = entries[i];
      if (!latestWithBid && e.buildId) latestWithBid = e;
      if (!latestWithPage && e.pages && e.pages['download.html']) latestWithPage = e;
      if (!latestWithZip && e.zipSha256) latestWithZip = e;
    }
    var samples = [];
    if (latestWithBid) samples.push({ label: 'buildId ' + latestWithBid.buildId.slice(0, 10), q: latestWithBid.buildId });
    if (latestWithPage) samples.push({ label: 'download ' + latestWithPage.pages['download.html'].slice(0, 8), q: latestWithPage.pages['download.html'] });
    if (latestWithZip) samples.push({ label: 'Zip ' + latestWithZip.zipSha256.slice(0, 10), q: latestWithZip.zipSha256 });
    samples.slice(0, 3).forEach(function (s) {
      var c = btn(s.label, 'rl-chip mono', function () { applyQuery(s.q, true); });
      c.setAttribute('data-rl-dynamic-sample', s.q.slice(0, 12));
      c.title = t('点击填入并检索：', 'Click to search: ') + s.q;
      sampleHashesEl.appendChild(c);
    });
  }

  function renderStatusBanner() {
    if (!statusBanner || !statusText) return;
    statusBanner.setAttribute('data-state', serverInfo.state);
    statusText.textContent = isEn() ? (serverInfo.msgEn || serverInfo.msgZh) : serverInfo.msgZh;
    if (serverWebVerEl) serverWebVerEl.textContent = serverInfo.webVersion || (serverInfo.state === 'pending' ? t('检测中…', 'Checking…') : '—');
    if (reloadBtn) reloadBtn.hidden = !serverInfo.stale;
  }

  function checkServer() {
    if (location.protocol !== 'http:' && location.protocol !== 'https:') {
      serverInfo.state = 'offline';
      serverInfo.msgZh = '当前通过本地文件直接打开（离线模式）：下方展示的版本与哈希均来自此文件内置的真实构建信息。';
      serverInfo.msgEn = 'Opened directly from local file (offline): all versions and hashes shown below come from this file’s embedded build metadata.';
      renderStatusBanner();
      return Promise.resolve(serverInfo);
    }
    serverInfo.state = 'pending';
    serverInfo.msgZh = '正在与服务器 version.json 比对当前页面指纹…';
    serverInfo.msgEn = 'Comparing current page fingerprint with server version.json…';
    renderStatusBanner();

    var url;
    try {
      var u = new URL('version.json', document.baseURI || location.href);
      u.searchParams.set('_rl', String(Date.now()));
      url = u.href;
    } catch (e) {
      serverInfo.state = 'offline';
      serverInfo.msgZh = '无法构造版本信标地址，已展示本地构建指纹。';
      serverInfo.msgEn = 'Could not build beacon URL; showing local build fingerprints.';
      renderStatusBanner();
      return Promise.resolve(serverInfo);
    }

    return fetch(url, { method: 'GET', cache: 'no-store', credentials: 'same-origin', headers: { Accept: 'application/json' } })
      .then(function (res) {
        if (!res.ok) throw new Error('http ' + res.status);
        return res.json();
      })
      .then(function (vj) {
        if (!vj || typeof vj !== 'object') throw new Error('bad json');
        serverInfo.webVersion = typeof vj.webVersion === 'string' ? vj.webVersion : (vj.tag || '');
        serverInfo.tag = typeof vj.tag === 'string' ? vj.tag : '';
        serverInfo.buildId = typeof vj.buildId === 'string' ? vj.buildId : '';
        var sp = (vj.pages && typeof vj.pages === 'object') ? vj.pages[pageFile] : vj.buildId;
        serverInfo.pageBuildId = typeof sp === 'string' ? sp.toLowerCase() : '';
        var pageStale = !!(serverInfo.pageBuildId && ownPageBuildId && serverInfo.pageBuildId !== ownPageBuildId);
        var verNewer = !!(serverInfo.webVersion && ownWebVersion && serverInfo.webVersion !== ownWebVersion && serverInfo.webVersion.indexOf(appBaseline + '-web.') === 0 && parseInt(serverInfo.webVersion.slice((appBaseline + '-web.').length), 10) > parseInt(ownWebVersion.slice((appBaseline + '-web.').length), 10));
        serverInfo.stale = pageStale || verNewer;
        if (serverInfo.stale) {
          serverInfo.state = 'stale';
          serverInfo.msgZh = '你当前打开的是旧构建（' + (ownWebVersion || '旧编号') + '），服务端已更新到 ' + (serverInfo.webVersion || '新版本') + '。你遇到的 Bug 可能已在新版修复——后台正在静默预取新版，下次刷新即生效。';
          serverInfo.msgEn = 'This tab is on an older build (' + (ownWebVersion || 'legacy') + '); server is now at ' + (serverInfo.webVersion || 'a newer build') + '. Your bug may already be fixed — silent prefetch is updating in the background and a refresh switches over.';
          try { if (window.OllamaxUpdate && typeof window.OllamaxUpdate.check === 'function') window.OllamaxUpdate.check(true); } catch (e0) {}
        } else {
          serverInfo.state = 'fresh';
          serverInfo.msgZh = '✓ 当前打开的页面与服务端指纹完全一致（' + (ownWebVersion || '') + '），无需更新。';
          serverInfo.msgEn = '✓ You are viewing the exact build currently served by the server (' + (ownWebVersion || '') + '). No update needed.';
        }
        renderStatusBanner();
        return serverInfo;
      })
      .catch(function () {
        serverInfo.state = 'offline';
        serverInfo.stale = false;
        serverInfo.msgZh = '暂时无法读取服务端 version.json（离线或网络受限）：下方仍完整展示本构建内置的真实历史档案与指纹。';
        serverInfo.msgEn = 'Server version.json is unreachable right now: the full local ledger and embedded build hashes below are still available.';
        renderStatusBanner();
        return serverInfo;
      });
  }

  function renderNewerBox(entry) {
    var nf = L.summarizeNewerFixes(entry, norm);
    if (!nf.newerCount) {
      return el('p', 'rl-latest-note', t('✓ 这是当前最新的网页编号版本。如需确认自己是否正在运行它，请比对上方本页指纹。', '✓ Latest numbered web release. Compare the page fingerprint above to verify you are running it.'));
    }
    var box = el('div', 'rl-newer-box');
    var newerListPreview = nf.newerVersions.slice().reverse().slice(0, 3).join(', ') + (nf.newerCount > 3 ? '…' : '');
    var headTxt = t(
      '在此构建之后，已有 ' + nf.newerCount + ' 个更新的网页版本（' + newerListPreview + '），累计 ' + nf.totalChanges + ' 项变更，其中修复/性能改进共 ' + nf.fixOrPerfCount + ' 项。',
      'Since this build, ' + nf.newerCount + ' newer web version(s) shipped (' + newerListPreview + ') with ' + nf.totalChanges + ' total changes, including ' + nf.fixOrPerfCount + ' fix/performance improvements.'
    );
    box.appendChild(el('p', 'rl-newer-title', headTxt));

    if (nf.fixItems.length) {
      var orderedFixes = nf.fixItems.slice().reverse();
      var showAll = !!expandedNewer[entry.id];
      var limit = showAll ? orderedFixes.length : Math.min(3, orderedFixes.length);
      var ul = el('ul', 'rl-newer-list');
      for (var i = 0; i < limit; i++) {
        var it = orderedFixes[i];
        var li = el('li');
        li.appendChild(el('span', 'rl-newer-ver mono', '[' + it.version + ']'));
        li.appendChild(el('span', 'rl-newer-ver-txt', isEn() ? it.en : it.zh));
        ul.appendChild(li);
      }
      box.appendChild(ul);
      if (nf.fixItems.length > 3) {
        box.appendChild(btn(
          showAll ? t('收起后续修复列表', 'Show fewer fixes') : t('展开全部 ' + nf.fixItems.length + ' 条后续修复与性能改进', 'Show all ' + nf.fixItems.length + ' subsequent fixes & perf improvements'),
          'rl-inline-toggle',
          function () { expandedNewer[entry.id] = !showAll; render(); }
        ));
      }
    }
    return box;
  }

  function fpLine(label, value, extraNote, allowSearch) {
    var row = el('div', 'rl-fp-line');
    row.appendChild(el('span', 'rl-fp-k', label));
    var valWrap = el('div', 'rl-fp-val');
    if (value) {
      valWrap.appendChild(el('code', 'mono', value));
      valWrap.appendChild(btn(t('复制', 'Copy'), 'rl-mini-btn', function () {
        var self = this;
        copyText(value, function (ok) {
          flashFeedback(ok);
          if (ok) {
            var prev = t('复制', 'Copy');
            self.textContent = t('已复制', 'Copied');
            setTimeout(function () { self.textContent = prev; }, 1200);
          }
        });
      }));
      if (allowSearch) {
        valWrap.appendChild(btn(t('查它', 'Search'), 'rl-mini-btn', function () { applyQuery(value, true); }));
      }
    } else {
      valWrap.appendChild(el('span', '', extraNote || '—'));
    }
    row.appendChild(valWrap);
    return row;
  }

  function renderEntry(match) {
    var entry = match.entry;
    var reasons = match.reasons || [];
    var card = el('article', 'rl-entry' + (reasons.length ? ' is-hit' : '') + (entry.isLiveBuild ? ' is-live' : ''));
    card.setAttribute('data-entry-id', entry.id);
    card.setAttribute('data-kind', entry.kind);
    card.setAttribute('data-baseline', entry.baseline || '');
    card.setAttribute('id', 'entry-' + entry.id.replace(/[^a-zA-Z0-9_-]/g, '-'));

    var head = el('div', 'rl-entry-head');
    head.appendChild(el('span', 'rl-ver-badge mono', entry.displayShort || entry.shortVersion || entry.version));
    if (entry.version && entry.version !== (entry.displayShort || entry.shortVersion)) head.appendChild(el('span', 'rl-full-ver mono', entry.version));
    var isPriorBase = entry.kind === 'release' && entry.baseline && norm.installerBaseline && entry.baseline !== norm.installerBaseline;
    var kindText = entry.isLiveBuild ? t('当前网页编号', 'Current web release') : (entry.kind === 'release' ? (isPriorBase ? t('上一基线编号版', 'Prior baseline release') : t('历史编号版本', 'Past numbered release')) : t('编号前真实构建', 'Pre-numbering build'));
    head.appendChild(el('span', 'rl-kind-tag' + (entry.isLiveBuild ? ' is-cur' : ''), kindText));
    if (entry.timeText || entry.date) head.appendChild(el('time', 'rl-time', entry.timeText || entry.date));
    card.appendChild(head);

    card.appendChild(el('h3', 'rl-entry-title', isEn() ? entry.titleEn : entry.titleZh));
    card.appendChild(el('p', 'rl-entry-sum', isEn() ? entry.summaryEn : entry.summaryZh));

    if (reasons.length) {
      var rBox = el('div', 'rl-match-reasons');
      rBox.appendChild(el('strong', '', t('命中原因：', 'Match reason:')));
      reasons.forEach(function (r) { rBox.appendChild(el('span', 'rl-reason-chip mono', reasonLabel(r))); });
      card.appendChild(rBox);
    }

    var ul = el('ul', 'rl-changes');
    entry.changes.forEach(function (c) {
      var li = el('li');
      li.appendChild(el('span', 'rl-ctype rl-ct-' + c.type, typeLabel(c.type)));
      li.appendChild(el('span', 'rl-cbody', isEn() ? c.en : c.zh));
      ul.appendChild(li);
    });
    card.appendChild(ul);

    card.appendChild(renderNewerBox(entry));

    var fpBlock = el('div', 'rl-fp-block');
    fpBlock.appendChild(fpLine(t('全局指纹 buildId', 'Global buildId'), entry.buildId, t('该构建早于指纹信标，可用下方 index.html SHA-256 定位', 'Pre-beacon build — locate via index.html SHA-256 below'), true));
    if (entry.zipSha256) fpBlock.appendChild(fpLine('Zip SHA-256', entry.zipSha256, '', true));
    if (entry.indexSha256) fpBlock.appendChild(fpLine('index.html SHA-256', entry.indexSha256, '', true));
    if (entry.zipFile) fpBlock.appendChild(fpLine(t('离线 Zip 文件', 'Zip package'), entry.zipFile, '', false));

    var pKeys = Object.keys(entry.pages || {});
    if (pKeys.length) {
      var det = el('details', 'rl-pages-fold');
      det.appendChild(el('summary', '', t('各页面独立指纹（共 ' + pKeys.length + ' 个页面）', 'Per-page fingerprints (' + pKeys.length + ' pages)')));
      var inner = el('div', 'rl-pages-inner');
      pKeys.forEach(function (pk) {
        var r = el('div', 'rl-pg-row');
        r.appendChild(el('span', 'mono', pk));
        r.appendChild(el('code', 'mono', entry.pages[pk]));
        r.appendChild(btn(t('定位', 'Find'), 'rl-mini-btn', function () { applyQuery(entry.pages[pk], true); }));
        inner.appendChild(r);
      });
      det.appendChild(inner);
      fpBlock.appendChild(det);
    }
    card.appendChild(fpBlock);

    var foot = el('div', 'rl-entry-foot');
    var gh = el('a', 'rl-gh-link', t('基于此版本反馈问题（GitHub Issue）↗', 'Report an issue on this version (GitHub) ↗'));
    gh.setAttribute('href', 'https://github.com/ollamax/ollamax/issues/new');
    gh.setAttribute('target', '_blank');
    gh.setAttribute('rel', 'noopener noreferrer');
    foot.appendChild(gh);
    var qCopy = btn(t('复制此构建信息', 'Copy build info'), 'rl-mini-btn', function () {
      var txt = 'version=' + entry.version + ' buildId=' + (entry.buildId || 'n/a') + (entry.zipSha256 ? ' zipSha256=' + entry.zipSha256 : '');
      copyText(txt, function (ok) { flashFeedback(ok); });
    });
    foot.appendChild(qCopy);
    card.appendChild(foot);
    return card;
  }

  function syncUrl() {
    try {
      if (!window.history || !history.replaceState) return;
      var u = new URL(location.href);
      if (state.query) u.searchParams.set('q', inputEl.value.trim()); else u.searchParams.delete('q');
      if (state.filter !== 'all') u.searchParams.set('f', state.filter); else u.searchParams.delete('f');
      history.replaceState(history.state, '', u.pathname + u.search + u.hash);
    } catch (e) {}
  }

  function render() {
    var res = L.searchReleases(norm, state.query, state.filter);
    lastMatches = res.matches || [];
    filterBtns.forEach(function (b) {
      var on = b.getAttribute('data-rl-filter') === state.filter;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    if (clearBtn) clearBtn.hidden = !inputEl.value.length;

    while (timelineEl.firstChild) timelineEl.removeChild(timelineEl.firstChild);
    lastMatches.forEach(function (m) { timelineEl.appendChild(renderEntry(m)); });

    if (emptyEl) emptyEl.hidden = lastMatches.length !== 0;
    if (resultCountEl) {
      var arcCount = norm.entries.filter(function (e) { return e.kind === 'archive'; }).length;
      if (!state.query && state.filter === 'all') {
        resultCountEl.textContent = t(
          '共 ' + norm.entries.length + ' 个真实构建档案（' + (norm.entries.length - arcCount) + ' 个 web.X 编号版本 + ' + arcCount + ' 个编号前历史构建）',
          norm.entries.length + ' real build records (' + (norm.entries.length - arcCount) + ' numbered web.X + ' + arcCount + ' pre-numbering builds)'
        );
      } else {
        resultCountEl.textContent = t('命中 ' + lastMatches.length + ' / 共 ' + norm.entries.length + ' 个构建档案', 'Matched ' + lastMatches.length + ' of ' + norm.entries.length + ' build records');
      }
    }
  }

  function applyQuery(q, scrollToResults) {
    state.query = String(q == null ? '' : q);
    inputEl.value = state.query;
    render();
    syncUrl();
    if (scrollToResults) {
      try {
        var sec = document.getElementById('lookupSection');
        var navH = 56;
        if (sec) {
          var prev = root.style.scrollBehavior;
          root.style.scrollBehavior = 'auto';
          window.scrollTo(0, sec.getBoundingClientRect().top + window.pageYOffset - navH - 10);
          root.style.scrollBehavior = prev;
        }
      } catch (e) {}
    }
  }

  inputEl.addEventListener('input', function () {
    state.query = inputEl.value;
    render();
    syncUrl();
  });
  if (formEl) formEl.addEventListener('submit', function (e) {
    e.preventDefault();
    state.query = inputEl.value;
    render();
    syncUrl();
    if (lastMatches.length === 1) {
      try {
        var first = timelineEl.firstChild;
        if (first && first.scrollIntoView) first.scrollIntoView({ block: 'start', behavior: 'smooth' });
      } catch (e2) {}
    }
  });
  if (clearBtn) clearBtn.addEventListener('click', function () { applyQuery('', false); inputEl.focus(); });

  filterBtns.forEach(function (b) {
    b.addEventListener('click', function () {
      var f = b.getAttribute('data-rl-filter') || 'all';
      state.filter = validFilters.indexOf(f) !== -1 ? f : 'all';
      render();
      syncUrl();
    });
  });

  Array.prototype.slice.call(document.querySelectorAll('[data-rl-sample]')).forEach(function (chip) {
    chip.addEventListener('click', function () {
      applyQuery(chip.getAttribute('data-rl-sample') || '', false);
      inputEl.focus();
    });
  });

  var resetBtn = document.getElementById('rlResetFilterBtn');
  if (resetBtn) resetBtn.addEventListener('click', function () {
    state.filter = 'all';
    applyQuery('', false);
    inputEl.focus();
  });

  var cpPageBtn = document.getElementById('copyPageBuildBtn');
  if (cpPageBtn) cpPageBtn.addEventListener('click', function () { copyText(ownPageBuildId, flashFeedback); });
  var cpGlobalBtn = document.getElementById('copyGlobalBuildBtn');
  if (cpGlobalBtn) cpGlobalBtn.addEventListener('click', function () { copyText(ownGlobalBuildId, flashFeedback); });
  var lookupSelfBtn = document.getElementById('lookupSelfBtn');
  if (lookupSelfBtn) lookupSelfBtn.addEventListener('click', function () {
    state.filter = 'all';
    applyQuery(ownPageBuildId || ownGlobalBuildId, true);
  });
  if (reloadBtn) reloadBtn.addEventListener('click', function () {
    try { location.reload(); } catch (e) {}
  });

  var bugBtn = document.getElementById('copyBugReportBtn');
  function buildBugReportText() {
    return L.formatBugReport({
      webVersion: ownWebVersion,
      installerTag: appBaseline,
      pageBuildId: ownPageBuildId + ' (' + pageFile + ')',
      globalBuildId: ownGlobalBuildId,
      pageFile: pageFile,
      serverWebVersion: serverInfo.webVersion || (location.protocol === 'file:' ? '本地文件预览 / local file' : ''),
      staleText: serverInfo.stale ? '是 / YES — ' + (serverInfo.msgZh || '') : (serverInfo.state === 'fresh' ? '否（与服务端一致） / NO (matches server)' : (serverInfo.state === 'offline' ? '未知（离线或未比对） / Unknown' : '检测中 / checking'))
    }) + '\n\n--- 问题描述 / What happened ---\n';
  }
  if (bugBtn) bugBtn.addEventListener('click', function () {
    copyText(buildBugReportText(), flashFeedback);
  });

  var selfInit = { query: '', filter: 'all' };
  try {
    var sp0 = new URLSearchParams(location.search);
    selfInit.query = sp0.get('q') || '';
    var f0 = sp0.get('f') || 'all';
    selfInit.filter = validFilters.indexOf(f0) !== -1 ? f0 : 'all';
  } catch (e) {}
  state.query = selfInit.query;
  state.filter = selfInit.filter;
  inputEl.value = selfInit.query;

  var curPageFileEl = document.getElementById('curPageFile');
  if (curPageFileEl) curPageFileEl.textContent = pageFile;
  var curPageBidEl = document.getElementById('curPageBuildId');
  if (curPageBidEl) curPageBidEl.textContent = ownPageBuildId || '—';
  var curGlobalBidEl = document.getElementById('curGlobalBuildId');
  if (curGlobalBidEl) curGlobalBidEl.textContent = ownGlobalBuildId || '—';
  var curRunWebEl = document.getElementById('curRunWebVersion');
  if (curRunWebEl) curRunWebEl.textContent = ownWebVersion || '—';

  buildSampleChips();
  renderStatusBanner();
  render();
  checkServer();

  document.addEventListener('ollamax:langchange', function () {
    renderStatusBanner();
    render();
  });

  window.OllamaxReleases = {
    getState: function () {
      return {
        webVersion: ownWebVersion,
        appVersion: appBaseline,
        pageFile: pageFile,
        pageBuildId: ownPageBuildId,
        globalBuildId: ownGlobalBuildId,
        computedPages: fullLivePages,
        serverState: serverInfo.state,
        serverWebVersion: serverInfo.webVersion,
        stale: serverInfo.stale,
        query: state.query,
        filter: state.filter,
        resultCount: lastMatches.length,
        totalEntries: norm.entries.length,
        renderedCards: timelineEl.children.length,
        reasonsSummary: lastMatches.map(function (m) { return m.reasons.map(function (r) { return r.field + (r.page ? ':' + r.page : ''); }); })
      };
    },
    search: function (q, filter) {
      if (filter) state.filter = filter;
      applyQuery(q || '', false);
      return window.OllamaxReleases.getState();
    },
    bugReportText: buildBugReportText,
    recheckServer: checkServer
  };
})();
