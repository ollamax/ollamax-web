/**
 * Ollamax Plugin Market — pure model for the ModelScope-backed desktop plugin store.
 *
 * Zero DOM, zero storage, zero dynamic import: runs identically in Node tests and the browser bundle.
 * The market index follows Ollamax Desktop's format-1 contract (`index.json` + `packages/*.7z`).
 */

export const MARKET_SNAPSHOT_SCHEMA = 'ollamax-market-snapshot/v1';
export const MARKET_INDEX_FORMAT = 1;
export const MARKET_DATASET = 'jfjijiogkijijg/ollamax-plugins';
export const MARKET_BRANCH = 'master';
export const MARKET_DATASET_URL = 'https://www.modelscope.cn/datasets/' + MARKET_DATASET;
export const MARKET_FILES_URL = MARKET_DATASET_URL + '/files';
export const MARKET_RAW_INDEX_URL = 'https://www.modelscope.cn/datasets/' + MARKET_DATASET + '/resolve/' + MARKET_BRANCH + '/index.json';
export const MARKET_PACK_BASE_URL = 'https://www.modelscope.cn/datasets/' + MARKET_DATASET + '/resolve/' + MARKET_BRANCH + '/packages/';

export const PLUGIN_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}(?:\/[a-z0-9][a-z0-9-]{0,62})?$/;
export const PLUGIN_VERSION_PATTERN = /^\d+\.\d+\.\d+(?:\.\d+)?$/;
export const PACKAGE_FILENAME_PATTERN = /^[a-z0-9][a-z0-9._-]*\.7z$/;
export const SHA256_PATTERN = /^[0-9a-f]{64}$/;

export const PLUGIN_CAPABILITIES = ['tool', 'skill', 'mcp', 'sandbox', 'engine', 'ui'];
export const PLUGIN_PERMISSIONS = ['net:loopback', 'net:outbound', 'fs:readonly', 'fs:workspace-write', 'process:spawn'];
export const KNOWN_MANIFEST_FIELDS = [
  'id', 'name', 'version', 'description', 'capabilities', 'permissions', 'entry',
  'engines', 'license', 'homepage', 'author', 'contributes'
];

export const MARKET_SORTS = ['featured', 'name'];

/* Known upstream plugins whose en/zh metadata is incomplete. Unknown plugins stay untouched
   (English mode falls back to the ASCII plugin id when an upstream title still contains CJK). */
export const PLUGIN_L10N_OVERRIDES = {
  'ollamax/calculator': {
    title: { zh: '计算器', en: 'Calculator' },
    description: {
      zh: '确定性数学计算与单位换算工具，独立进程运行，不访问网络。',
      en: 'Deterministic math and unit conversion tool running out-of-process with no network access.'
    }
  },
  'ollamax/mcp-bridge': {
    title: { zh: 'MCP 连接器', en: 'MCP Bridge' },
    description: {
      zh: '将 Model Context Protocol 服务器桥接为 Ollamax 工具调用，每次调用都需明确授权。',
      en: 'Bridges Model Context Protocol servers into Ollamax tool calls with explicit consent.'
    }
  },
  'ollamax/skills-pack': {
    title: { zh: 'Skills 技能包', en: 'Skills Pack' },
    description: {
      zh: '按需加载进模型上下文、可复用的任务指令包。',
      en: 'Reusable task instruction packs loaded on demand into the model context.'
    }
  },
  'ollamax/syntax-lint': {
    title: { zh: '语法校验', en: 'Syntax Lint' },
    description: {
      zh: '校验常见编程语言的源码语法，不执行程序本身。',
      en: 'Validates source code syntax for common languages without executing the program.'
    }
  },
  'ollamax/terminal-sandbox': {
    title: { zh: '终端沙盒', en: 'Terminal Sandbox' },
    description: {
      zh: '在受限工作区沙盒中执行 shell 命令，仅开放白名单能力。',
      en: 'Executes shell commands inside a restricted workspace sandbox with an allowlisted profile.'
    }
  },
  'ollamax/theme-amber': {
    title: { zh: '琥珀主题', en: 'Amber Theme' },
    description: {
      zh: '为文本选区、焦点环与滚动条添加温暖琥珀色点缀，纯样式 UI 插件。',
      en: 'Warm amber accents for text selection, focus rings and scrollbars. A stylesheet-only UI plugin.'
    }
  },
  'ollamax/ui-demo': {
    title: { zh: 'UI 演示插件', en: 'UI Demo Plugin' },
    description: {
      zh: '演示插件化界面：自定义设置分区、侧栏页面与样式注入，全部在沙箱 iframe 中运行。',
      en: 'Demonstrates pluggable UI: custom settings sections, sidebar pages and style injection, isolated in sandboxed iframes.'
    }
  }
};

var CATEGORY_ICONS = {
  tool: 'TOOL', skill: 'SKILL', mcp: 'MCP', sandbox: 'SBOX', engine: 'ENG', ui: 'UI'
};
var CATEGORY_ACCENTS = {
  tool: 'amber', skill: 'blue', mcp: 'green', sandbox: 'rose', engine: 'amber', ui: 'violet'
};
var CATEGORY_FALLBACK_LABELS = {
  tool: { zh: '工具', en: 'Tools' },
  skill: { zh: '技能包', en: 'Skills' },
  mcp: { zh: 'MCP 连接器', en: 'MCP' },
  sandbox: { zh: '沙盒', en: 'Sandbox' },
  engine: { zh: '推理引擎', en: 'Engines' },
  ui: { zh: '界面与主题', en: 'UI & Themes' }
};
var LABEL_FALLBACK_LABELS = {
  featured: { zh: '精选', en: 'Featured' }
};

function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}
function trimmed(v) {
  return typeof v === 'string' ? v.trim() : '';
}
export function hasCJK(s) {
  return /[\u3000-\u303f\u3400-\u9fff\uff00-\uffef]/.test(String(s == null ? '' : s));
}
function localizedRaw(obj, lang) {
  if (!isPlainObject(obj)) return '';
  var primary = trimmed(lang === 'zh' ? obj.zh : obj.en);
  var secondary = trimmed(lang === 'zh' ? obj.en : obj.zh);
  var chosen = primary;
  if (lang === 'en' && hasCJK(chosen)) chosen = '';
  if (!chosen) chosen = secondary;
  if (lang === 'en' && hasCJK(chosen)) chosen = '';
  return chosen;
}
function overrideFor(name) {
  return hasOwn(PLUGIN_L10N_OVERRIDES, name) ? PLUGIN_L10N_OVERRIDES[name] : null;
}
export function pluginDisplayTitle(plugin, lang) {
  var p = isPlainObject(plugin) ? plugin : {};
  var name = trimmed(p.name);
  var ov = overrideFor(name);
  if (ov && ov.title) {
    var t = trimmed(lang === 'zh' ? ov.title.zh : ov.title.en);
    if (t) return t;
  }
  var picked = localizedRaw(p.title, lang);
  if (picked) return picked;
  if (lang === 'en') return name || 'plugin';
  return name || '插件';
}
export function pluginDisplayDescription(plugin, lang) {
  var p = isPlainObject(plugin) ? plugin : {};
  var name = trimmed(p.name);
  var ov = overrideFor(name);
  if (ov && ov.description) {
    var o = trimmed(lang === 'zh' ? ov.description.zh : ov.description.en);
    if (o) return o;
  }
  return localizedRaw(p.description, lang);
}
export function categoryLabel(index, category, lang) {
  var meta = isPlainObject(index) && isPlainObject(index.metadata) ? index.metadata : {};
  var cats = isPlainObject(meta.categories) ? meta.categories : {};
  var entry = hasOwn(cats, category) ? cats[category] : null;
  var picked = entry && isPlainObject(entry) ? localizedRaw(entry.title, lang) : '';
  if (picked) return picked;
  var fb = hasOwn(CATEGORY_FALLBACK_LABELS, category) ? CATEGORY_FALLBACK_LABELS[category] : null;
  if (fb) return fb[lang === 'zh' ? 'zh' : 'en'];
  return category || (lang === 'zh' ? '其他' : 'Other');
}
export function labelLabel(index, label, lang) {
  var meta = isPlainObject(index) && isPlainObject(index.metadata) ? index.metadata : {};
  var labels = isPlainObject(meta.labels) ? meta.labels : {};
  var entry = hasOwn(labels, label) ? labels[label] : null;
  var picked = entry && isPlainObject(entry) ? localizedRaw(entry.title, lang) : '';
  if (picked) return picked;
  var fb = hasOwn(LABEL_FALLBACK_LABELS, label) ? LABEL_FALLBACK_LABELS[label] : null;
  if (fb) return fb[lang === 'zh' ? 'zh' : 'en'];
  return label || '';
}
export function categoryIcon(category) {
  return hasOwn(CATEGORY_ICONS, category) ? CATEGORY_ICONS[category] : 'PLUG';
}
export function categoryAccent(category) {
  return hasOwn(CATEGORY_ACCENTS, category) ? CATEGORY_ACCENTS[category] : 'amber';
}
export function pluginCategory(plugin) {
  var meta = isPlainObject(plugin) && isPlainObject(plugin.metadata) ? plugin.metadata : {};
  return trimmed(meta.category);
}
export function pluginLabels(plugin) {
  var meta = isPlainObject(plugin) && isPlainObject(plugin.metadata) ? plugin.metadata : {};
  return Array.isArray(meta.labels) ? meta.labels.filter(function (x) { return typeof x === 'string'; }) : [];
}
export function isFeaturedPlugin(plugin) {
  return pluginLabels(plugin).indexOf('featured') >= 0;
}
export function sortedVersions(plugin) {
  var versions = isPlainObject(plugin) && Array.isArray(plugin.versions) ? plugin.versions.slice() : [];
  return versions.filter(isPlainObject).sort(function (a, b) {
    var ta = Number(a.publishTimestamp) || 0;
    var tb = Number(b.publishTimestamp) || 0;
    if (tb !== ta) return tb - ta;
    return String(b.version || '').localeCompare(String(a.version || ''));
  });
}
export function latestVersion(plugin) {
  var list = sortedVersions(plugin);
  return list.length ? list[0] : null;
}
export function packageFilenameFromUrl(url) {
  var s = typeof url === 'string' ? url : '';
  var m = /\/packages\/([^/?#]+)$/.exec(s);
  return m ? m[1] : '';
}
export function packageInfoForVersion(snapshot, version) {
  var packages = isPlainObject(snapshot) && isPlainObject(snapshot.packages) ? snapshot.packages : {};
  var fn = version && isPlainObject(version.source) ? packageFilenameFromUrl(version.source.url) : '';
  if (fn && hasOwn(packages, fn) && isPlainObject(packages[fn])) {
    return { filename: fn, size: Number(packages[fn].size) || 0, sha256: trimmed(packages[fn].sha256).toLowerCase() };
  }
  return { filename: fn, size: 0, sha256: version && version.source ? trimmed(version.source.sha256).toLowerCase() : '' };
}
export function sanitizeHttpsUrl(url) {
  var s = trimmed(url);
  if (!/^https:\/\/[^\s<>"']+$/i.test(s)) return '';
  if (/^https:\/\/javascript:/i.test(s)) return '';
  return s;
}
export function safeIndexPlugins(snapshot) {
  var idx = isPlainObject(snapshot) && isPlainObject(snapshot.index) ? snapshot.index : null;
  if (!idx || !Array.isArray(idx.plugins)) return [];
  return idx.plugins.filter(function (p) { return isPlainObject(p) && typeof p.name === 'string' && p.name; });
}
export function listCategories(snapshot) {
  var idx = isPlainObject(snapshot) && isPlainObject(snapshot.index) ? snapshot.index : {};
  var meta = isPlainObject(idx.metadata) ? idx.metadata : {};
  var declared = isPlainObject(meta.categories) ? meta.categories : {};
  var order = [];
  var counts = {};
  var keys = Object.keys(declared);
  for (var i = 0; i < keys.length; i++) {
    order.push(keys[i]);
    counts[keys[i]] = 0;
  }
  var plugins = safeIndexPlugins(snapshot);
  for (var j = 0; j < plugins.length; j++) {
    var cat = pluginCategory(plugins[j]);
    if (!cat) continue;
    if (!hasOwn(counts, cat)) { order.push(cat); counts[cat] = 0; }
    counts[cat]++;
  }
  return order.map(function (id) {
    return { id: id, count: counts[id], label: categoryLabel(idx, id, 'zh'), labelEn: categoryLabel(idx, id, 'en') };
  });
}
export function summarizeMarket(snapshot) {
  var idx = isPlainObject(snapshot) && isPlainObject(snapshot.index) ? snapshot.index : {};
  var plugins = safeIndexPlugins(snapshot);
  var catSet = {};
  var featured = 0;
  var versions = 0;
  for (var i = 0; i < plugins.length; i++) {
    var cat = pluginCategory(plugins[i]);
    if (cat) catSet[cat] = true;
    if (isFeaturedPlugin(plugins[i])) featured++;
    versions += Array.isArray(plugins[i].versions) ? plugins[i].versions.length : 0;
  }
  var packages = isPlainObject(snapshot) && isPlainObject(snapshot.packages) ? snapshot.packages : {};
  var totalBytes = 0;
  Object.keys(packages).forEach(function (k) {
    var info = packages[k];
    if (isPlainObject(info) && isFinite(Number(info.size))) totalBytes += Math.max(0, Number(info.size));
  });
  return {
    total: plugins.length,
    categories: Object.keys(catSet).length,
    featured: featured,
    versions: versions,
    packages: Object.keys(packages).length,
    totalBytes: totalBytes,
    title: localizedRaw(idx.title, 'zh')
  };
}
function pluginHaystack(plugin) {
  var parts = [
    plugin.name || '', localizedRaw(plugin.title, 'zh'), localizedRaw(plugin.title, 'en'),
    localizedRaw(plugin.description, 'zh'), localizedRaw(plugin.description, 'en'),
    plugin.author || '', pluginCategory(plugin), pluginLabels(plugin).join(' ')
  ];
  var versions = Array.isArray(plugin.versions) ? plugin.versions : [];
  for (var i = 0; i < versions.length; i++) {
    if (isPlainObject(versions[i])) parts.push(String(versions[i].version || ''));
  }
  return parts.join(' ').toLowerCase();
}
export function sortPlugins(plugins, sort) {
  var list = Array.isArray(plugins) ? plugins.slice() : [];
  if (sort === 'name') {
    list.sort(function (a, b) {
      var an = String(a && a.name || '').toLowerCase();
      var bn = String(b && b.name || '').toLowerCase();
      return an < bn ? -1 : (an > bn ? 1 : 0);
    });
    return list;
  }
  var indexed = list.map(function (p, i) { return { p: p, i: i, f: isFeaturedPlugin(p) ? 0 : 1 }; });
  indexed.sort(function (a, b) { return (a.f - b.f) || (a.i - b.i); });
  return indexed.map(function (x) { return x.p; });
}
export function filterPlugins(plugins, opts) {
  var list = Array.isArray(plugins) ? plugins.slice() : [];
  var o = isPlainObject(opts) ? opts : {};
  var query = trimmed(String(o.query == null ? '' : o.query)).toLowerCase();
  var tokens = query ? query.split(/\s+/).filter(Boolean) : [];
  var category = trimmed(String(o.category == null ? 'all' : o.category)) || 'all';
  var onlyFeatured = o.onlyFeatured === true;
  var out = list.filter(function (p) {
    if (!isPlainObject(p)) return false;
    if (category !== 'all' && pluginCategory(p) !== category) return false;
    if (onlyFeatured && !isFeaturedPlugin(p)) return false;
    if (tokens.length) {
      var hay = pluginHaystack(p);
      for (var i = 0; i < tokens.length; i++) {
        if (hay.indexOf(tokens[i]) < 0) return false;
      }
    }
    return true;
  });
  return sortPlugins(out, o.sort || 'featured');
}
export function formatBytes(bytes) {
  var n = Number(bytes);
  if (!isFinite(n) || n < 0) return '—';
  if (n < 1024) return Math.round(n) + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1).replace(/\.0$/, '') + ' KB';
  if (n < 1024 * 1024 * 1024) return (n / (1024 * 1024)).toFixed(1).replace(/\.0$/, '') + ' MB';
  return (n / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
}
export function formatUnixDate(ts) {
  var n = Number(ts);
  if (!isFinite(n) || n <= 0) return '—';
  try {
    return new Date(n * 1000).toISOString().slice(0, 10);
  } catch (e) {
    return '—';
  }
}
export function shortHash(hash) {
  var s = trimmed(hash).toLowerCase();
  if (!s) return '—';
  if (s.length <= 18) return s;
  return s.slice(0, 12) + '…' + s.slice(-6);
}
export function packUrlForFilename(filename) {
  var fn = trimmed(filename);
  if (!PACKAGE_FILENAME_PATTERN.test(fn)) throw new Error('unsafe package filename: ' + fn);
  return MARKET_PACK_BASE_URL + encodeURIComponent(fn);
}
export function validateManifest(manifest) {
  var errors = [];
  var warnings = [];
  if (!isPlainObject(manifest)) {
    return { ok: false, errors: ['manifest must be a JSON object'], warnings: warnings };
  }
  Object.keys(manifest).forEach(function (k) {
    if (KNOWN_MANIFEST_FIELDS.indexOf(k) < 0) warnings.push('unknown field "' + k + '" — verify your Ollamax Desktop version accepts it');
  });
  var id = trimmed(manifest.id);
  if (!id) errors.push('id is required');
  else if (id.length > 128 || !PLUGIN_ID_PATTERN.test(id)) errors.push('id must be lowercase letters/digits/hyphens, optionally scope/name, max 128 chars');
  var name = trimmed(manifest.name);
  if (!name) errors.push('name is required');
  else if (name.length > 128) errors.push('name must be at most 128 characters');
  var version = trimmed(manifest.version);
  if (!version) errors.push('version is required');
  else if (!PLUGIN_VERSION_PATTERN.test(version)) errors.push('version must be a 3- or 4-part SemVer (e.g. 1.0.0 or 0.0.0.1)');
  if (manifest.description !== undefined && typeof manifest.description !== 'string') errors.push('description must be a string when present');
  if (!Array.isArray(manifest.capabilities) || !manifest.capabilities.length) {
    errors.push('capabilities must declare at least one capability');
  } else {
    manifest.capabilities.forEach(function (c) {
      if (PLUGIN_CAPABILITIES.indexOf(c) < 0) errors.push('unknown capability "' + String(c) + '"');
    });
  }
  if (manifest.permissions !== undefined) {
    if (!Array.isArray(manifest.permissions)) errors.push('permissions must be an array when present');
    else manifest.permissions.forEach(function (p) {
      if (PLUGIN_PERMISSIONS.indexOf(p) < 0) errors.push('unknown permission "' + String(p) + '"');
    });
  }
  var entry = trimmed(manifest.entry);
  if (!entry) errors.push('entry is required');
  else if (entry.length > 256) errors.push('entry path is too long');
  else if (entry.indexOf('\\') >= 0 || entry.charAt(0) === '/' || /^[a-zA-Z]:/.test(entry) || /^[a-z][a-z0-9+.-]*:/i.test(entry)) {
    errors.push('entry must be a clean relative path');
  } else {
    var segs = entry.split('/');
    for (var i = 0; i < segs.length; i++) {
      if (!segs[i] || segs[i] === '.' || segs[i] === '..') {
        errors.push('entry must not contain empty, "." or ".." path segments');
        break;
      }
    }
  }
  if (!isPlainObject(manifest.engines) || !trimmed(manifest.engines.ollamax)) {
    errors.push('engines.ollamax is required (use "*" for any version)');
  } else if (trimmed(manifest.engines.ollamax).length > 120) {
    errors.push('engines.ollamax range is too long');
  }
  ['license', 'author'].forEach(function (k) {
    if (manifest[k] !== undefined && typeof manifest[k] !== 'string') errors.push(k + ' must be a string when present');
  });
  if (manifest.homepage !== undefined) {
    if (typeof manifest.homepage !== 'string') errors.push('homepage must be a URL string when present');
    else if (trimmed(manifest.homepage) && !/^https?:\/\/\S+$/i.test(trimmed(manifest.homepage))) {
      errors.push('homepage must start with http:// or https://');
    }
  }
  if (manifest.contributes !== undefined && !isPlainObject(manifest.contributes)) {
    errors.push('contributes must be an object when present');
  }
  return { ok: errors.length === 0, errors: errors, warnings: warnings };
}
export function buildIndexEntry(manifest, opts) {
  var v = validateManifest(manifest);
  if (!v.ok) throw new Error('invalid manifest: ' + v.errors.join('; '));
  var o = isPlainObject(opts) ? opts : {};
  var filename = trimmed(o.filename);
  if (!PACKAGE_FILENAME_PATTERN.test(filename)) throw new Error('package filename must match packages/<id>-<version>.7z with lowercase safe characters');
  var sha = trimmed(o.sha256).toLowerCase();
  if (!SHA256_PATTERN.test(sha)) throw new Error('sha256 must be a 64-character hex digest');
  var ts = Number(o.publishTimestamp);
  if (!isFinite(ts) || ts <= 0) {
    var nowSec = Number(o.nowSec);
    ts = isFinite(nowSec) && nowSec > 0 ? Math.floor(nowSec) : Math.floor(Date.now() / 1000);
  } else {
    ts = Math.floor(ts);
  }
  var id = trimmed(manifest.id);
  var ov = overrideFor(id);
  var displayName = trimmed(manifest.name);
  var desc = typeof manifest.description === 'string' ? manifest.description.trim() : '';
  var titleZh = ov && ov.title ? ov.title.zh : (hasCJK(displayName) ? displayName : displayName);
  var titleEn = ov && ov.title ? ov.title.en : displayName;
  var descZh = ov && ov.description ? ov.description.zh : desc;
  var descEn = ov && ov.description ? ov.description.en : desc;
  var category = manifest.capabilities[0];
  var labels = Array.isArray(o.labels) ? o.labels.filter(function (x) { return typeof x === 'string' && x; }) : [];
  return {
    name: id,
    title: { en: titleEn, zh: titleZh },
    description: { en: descEn, zh: descZh },
    author: trimmed(manifest.author) || '',
    homepage: trimmed(manifest.homepage) || '',
    metadata: { category: category, labels: labels },
    versions: [
      {
        version: trimmed(manifest.version),
        publishTimestamp: ts,
        source: { type: 'https', url: packUrlForFilename(filename), sha256: sha },
        engines: { ollamax: trimmed(manifest.engines.ollamax) }
      }
    ]
  };
}
export function formatIndexEntry(entry) {
  return JSON.stringify(entry, null, 2) + '\n';
}
export function parseSnapshot(raw) {
  var src = raw;
  var errors = [];
  if (typeof src === 'string') {
    try { src = JSON.parse(src); } catch (e) {
      return { ok: false, snapshot: null, errors: ['snapshot is not valid JSON'] };
    }
  }
  if (!isPlainObject(src)) return { ok: false, snapshot: null, errors: ['snapshot must be a JSON object'] };
  if (src.schema !== MARKET_SNAPSHOT_SCHEMA) errors.push('unexpected snapshot schema: ' + String(src.schema));
  if (src.dataset !== MARKET_DATASET) errors.push('unexpected dataset: ' + String(src.dataset));
  var idx = src.index;
  if (!isPlainObject(idx)) errors.push('snapshot.index missing');
  else {
    if (idx.format !== MARKET_INDEX_FORMAT) errors.push('unsupported index format: ' + String(idx.format));
    if (!Array.isArray(idx.plugins)) errors.push('index.plugins must be an array');
    if (!isPlainObject(idx.metadata) || !isPlainObject(idx.metadata.categories)) errors.push('index.metadata.categories missing');
  }
  return { ok: errors.length === 0, snapshot: errors.length === 0 ? src : null, errors: errors };
}

/* ---------- Pure JS SHA-256 fallback (used when crypto.subtle is unavailable, e.g. file://) ---------- */
var SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
];
function inputBytes(input) {
  if (input instanceof Uint8Array) return input;
  if (typeof ArrayBuffer !== 'undefined' && input instanceof ArrayBuffer) return new Uint8Array(input);
  if (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView && ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  if (Array.isArray(input)) return new Uint8Array(input);
  var s = String(input == null ? '' : input);
  var out = [];
  for (var i = 0; i < s.length; i++) {
    var c = s.charCodeAt(i);
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return new Uint8Array(out);
}
function rotr(x, n) { return ((x >>> n) | (x << (32 - n))) >>> 0; }
export function sha256Hex(input) {
  var bytes = inputBytes(input);
  var len = bytes.length;
  var paddedLen = ((len + 9 + 63) >> 6) << 6;
  var buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[len] = 0x80;
  var bitHi = Math.floor(len / 0x20000000) >>> 0;
  var bitLo = (len << 3) >>> 0;
  buf[paddedLen - 8] = (bitHi >>> 24) & 255;
  buf[paddedLen - 7] = (bitHi >>> 16) & 255;
  buf[paddedLen - 6] = (bitHi >>> 8) & 255;
  buf[paddedLen - 5] = bitHi & 255;
  buf[paddedLen - 4] = (bitLo >>> 24) & 255;
  buf[paddedLen - 3] = (bitLo >>> 16) & 255;
  buf[paddedLen - 2] = (bitLo >>> 8) & 255;
  buf[paddedLen - 1] = bitLo & 255;
  var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  var w = new Uint32Array(64);
  for (var off = 0; off < paddedLen; off += 64) {
    var i;
    for (i = 0; i < 16; i++) {
      w[i] = ((buf[off + i * 4] << 24) | (buf[off + i * 4 + 1] << 16) | (buf[off + i * 4 + 2] << 8) | buf[off + i * 4 + 3]) >>> 0;
    }
    for (i = 16; i < 64; i++) {
      var s0 = (rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)) >>> 0;
      var s1 = (rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)) >>> 0;
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
    for (i = 0; i < 64; i++) {
      var S1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0;
      var ch = ((e & f) ^ (~e & g)) >>> 0;
      var temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      var S0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
      var maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      var temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  var hex = '';
  for (var j = 0; j < 8; j++) hex += ('00000000' + H[j].toString(16)).slice(-8);
  return hex;
}