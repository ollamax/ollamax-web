(function () {
  'use strict';
  if (typeof window === "undefined") return;
  var __nsReg = Object.create(null);
  function __req(k) { if (!__nsReg[k]) throw new Error("Missing bundled module: " + k); return __nsReg[k]; }
  // ---- module: modules/market/logic.mjs ----
  __nsReg["modules/market/logic.mjs"] = (function () {
    /**
     * Ollamax Plugin Market — pure model for the ModelScope-backed desktop plugin store.
     *
     * Zero DOM, zero storage, zero dynamic import: runs identically in Node tests and the browser bundle.
     * The market index follows Ollamax Desktop's format-1 contract (`index.json` + `packages/*.7z`).
     */
    
    const MARKET_SNAPSHOT_SCHEMA = 'ollamax-market-snapshot/v1';
    const MARKET_INDEX_FORMAT = 1;
    const MARKET_DATASET = 'jfjijiogkijijg/ollamax-plugins';
    const MARKET_BRANCH = 'master';
    const MARKET_DATASET_URL = 'https://www.modelscope.cn/datasets/' + MARKET_DATASET;
    const MARKET_FILES_URL = MARKET_DATASET_URL + '/files';
    const MARKET_RAW_INDEX_URL = 'https://www.modelscope.cn/datasets/' + MARKET_DATASET + '/resolve/' + MARKET_BRANCH + '/index.json';
    const MARKET_PACK_BASE_URL = 'https://www.modelscope.cn/datasets/' + MARKET_DATASET + '/resolve/' + MARKET_BRANCH + '/packages/';
    
    const PLUGIN_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}(?:\/[a-z0-9][a-z0-9-]{0,62})?$/;
    const PLUGIN_VERSION_PATTERN = /^\d+\.\d+\.\d+(?:\.\d+)?$/;
    const PACKAGE_FILENAME_PATTERN = /^[a-z0-9][a-z0-9._-]*\.7z$/;
    const SHA256_PATTERN = /^[0-9a-f]{64}$/;
    
    const PLUGIN_CAPABILITIES = ['tool', 'skill', 'mcp', 'sandbox', 'engine', 'ui'];
    const PLUGIN_PERMISSIONS = ['net:loopback', 'net:outbound', 'fs:readonly', 'fs:workspace-write', 'process:spawn'];
    const KNOWN_MANIFEST_FIELDS = [
      'id', 'name', 'version', 'description', 'capabilities', 'permissions', 'entry',
      'engines', 'license', 'homepage', 'author', 'contributes'
    ];
    
    const MARKET_SORTS = ['featured', 'name'];
    
    /* Known upstream plugins whose en/zh metadata is incomplete. Unknown plugins stay untouched
       (English mode falls back to the ASCII plugin id when an upstream title still contains CJK). */
    const PLUGIN_L10N_OVERRIDES = {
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
    function hasCJK(s) {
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
    function pluginDisplayTitle(plugin, lang) {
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
    function pluginDisplayDescription(plugin, lang) {
      var p = isPlainObject(plugin) ? plugin : {};
      var name = trimmed(p.name);
      var ov = overrideFor(name);
      if (ov && ov.description) {
        var o = trimmed(lang === 'zh' ? ov.description.zh : ov.description.en);
        if (o) return o;
      }
      return localizedRaw(p.description, lang);
    }
    function categoryLabel(index, category, lang) {
      var meta = isPlainObject(index) && isPlainObject(index.metadata) ? index.metadata : {};
      var cats = isPlainObject(meta.categories) ? meta.categories : {};
      var entry = hasOwn(cats, category) ? cats[category] : null;
      var picked = entry && isPlainObject(entry) ? localizedRaw(entry.title, lang) : '';
      if (picked) return picked;
      var fb = hasOwn(CATEGORY_FALLBACK_LABELS, category) ? CATEGORY_FALLBACK_LABELS[category] : null;
      if (fb) return fb[lang === 'zh' ? 'zh' : 'en'];
      return category || (lang === 'zh' ? '其他' : 'Other');
    }
    function labelLabel(index, label, lang) {
      var meta = isPlainObject(index) && isPlainObject(index.metadata) ? index.metadata : {};
      var labels = isPlainObject(meta.labels) ? meta.labels : {};
      var entry = hasOwn(labels, label) ? labels[label] : null;
      var picked = entry && isPlainObject(entry) ? localizedRaw(entry.title, lang) : '';
      if (picked) return picked;
      var fb = hasOwn(LABEL_FALLBACK_LABELS, label) ? LABEL_FALLBACK_LABELS[label] : null;
      if (fb) return fb[lang === 'zh' ? 'zh' : 'en'];
      return label || '';
    }
    function categoryIcon(category) {
      return hasOwn(CATEGORY_ICONS, category) ? CATEGORY_ICONS[category] : 'PLUG';
    }
    function categoryAccent(category) {
      return hasOwn(CATEGORY_ACCENTS, category) ? CATEGORY_ACCENTS[category] : 'amber';
    }
    function pluginCategory(plugin) {
      var meta = isPlainObject(plugin) && isPlainObject(plugin.metadata) ? plugin.metadata : {};
      return trimmed(meta.category);
    }
    function pluginLabels(plugin) {
      var meta = isPlainObject(plugin) && isPlainObject(plugin.metadata) ? plugin.metadata : {};
      return Array.isArray(meta.labels) ? meta.labels.filter(function (x) { return typeof x === 'string'; }) : [];
    }
    function isFeaturedPlugin(plugin) {
      return pluginLabels(plugin).indexOf('featured') >= 0;
    }
    function sortedVersions(plugin) {
      var versions = isPlainObject(plugin) && Array.isArray(plugin.versions) ? plugin.versions.slice() : [];
      return versions.filter(isPlainObject).sort(function (a, b) {
        var ta = Number(a.publishTimestamp) || 0;
        var tb = Number(b.publishTimestamp) || 0;
        if (tb !== ta) return tb - ta;
        return String(b.version || '').localeCompare(String(a.version || ''));
      });
    }
    function latestVersion(plugin) {
      var list = sortedVersions(plugin);
      return list.length ? list[0] : null;
    }
    function packageFilenameFromUrl(url) {
      var s = typeof url === 'string' ? url : '';
      var m = /\/packages\/([^/?#]+)$/.exec(s);
      return m ? m[1] : '';
    }
    function packageInfoForVersion(snapshot, version) {
      var packages = isPlainObject(snapshot) && isPlainObject(snapshot.packages) ? snapshot.packages : {};
      var fn = version && isPlainObject(version.source) ? packageFilenameFromUrl(version.source.url) : '';
      if (fn && hasOwn(packages, fn) && isPlainObject(packages[fn])) {
        return { filename: fn, size: Number(packages[fn].size) || 0, sha256: trimmed(packages[fn].sha256).toLowerCase() };
      }
      return { filename: fn, size: 0, sha256: version && version.source ? trimmed(version.source.sha256).toLowerCase() : '' };
    }
    function sanitizeHttpsUrl(url) {
      var s = trimmed(url);
      if (!/^https:\/\/[^\s<>"']+$/i.test(s)) return '';
      if (/^https:\/\/javascript:/i.test(s)) return '';
      return s;
    }
    function safeIndexPlugins(snapshot) {
      var idx = isPlainObject(snapshot) && isPlainObject(snapshot.index) ? snapshot.index : null;
      if (!idx || !Array.isArray(idx.plugins)) return [];
      return idx.plugins.filter(function (p) { return isPlainObject(p) && typeof p.name === 'string' && p.name; });
    }
    function listCategories(snapshot) {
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
    function summarizeMarket(snapshot) {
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
    function sortPlugins(plugins, sort) {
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
    function filterPlugins(plugins, opts) {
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
    function formatBytes(bytes) {
      var n = Number(bytes);
      if (!isFinite(n) || n < 0) return '—';
      if (n < 1024) return Math.round(n) + ' B';
      if (n < 1024 * 1024) return (n / 1024).toFixed(1).replace(/\.0$/, '') + ' KB';
      if (n < 1024 * 1024 * 1024) return (n / (1024 * 1024)).toFixed(1).replace(/\.0$/, '') + ' MB';
      return (n / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
    }
    function formatUnixDate(ts) {
      var n = Number(ts);
      if (!isFinite(n) || n <= 0) return '—';
      try {
        return new Date(n * 1000).toISOString().slice(0, 10);
      } catch (e) {
        return '—';
      }
    }
    function shortHash(hash) {
      var s = trimmed(hash).toLowerCase();
      if (!s) return '—';
      if (s.length <= 18) return s;
      return s.slice(0, 12) + '…' + s.slice(-6);
    }
    function packUrlForFilename(filename) {
      var fn = trimmed(filename);
      if (!PACKAGE_FILENAME_PATTERN.test(fn)) throw new Error('unsafe package filename: ' + fn);
      return MARKET_PACK_BASE_URL + encodeURIComponent(fn);
    }
    function validateManifest(manifest) {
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
    function buildIndexEntry(manifest, opts) {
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
    function formatIndexEntry(entry) {
      return JSON.stringify(entry, null, 2) + '\n';
    }
    function parseSnapshot(raw) {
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
    function sha256Hex(input) {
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
    return { MARKET_SNAPSHOT_SCHEMA: MARKET_SNAPSHOT_SCHEMA, MARKET_INDEX_FORMAT: MARKET_INDEX_FORMAT, MARKET_DATASET: MARKET_DATASET, MARKET_BRANCH: MARKET_BRANCH, MARKET_DATASET_URL: MARKET_DATASET_URL, MARKET_FILES_URL: MARKET_FILES_URL, MARKET_RAW_INDEX_URL: MARKET_RAW_INDEX_URL, MARKET_PACK_BASE_URL: MARKET_PACK_BASE_URL, PLUGIN_ID_PATTERN: PLUGIN_ID_PATTERN, PLUGIN_VERSION_PATTERN: PLUGIN_VERSION_PATTERN, PACKAGE_FILENAME_PATTERN: PACKAGE_FILENAME_PATTERN, SHA256_PATTERN: SHA256_PATTERN, PLUGIN_CAPABILITIES: PLUGIN_CAPABILITIES, PLUGIN_PERMISSIONS: PLUGIN_PERMISSIONS, KNOWN_MANIFEST_FIELDS: KNOWN_MANIFEST_FIELDS, MARKET_SORTS: MARKET_SORTS, PLUGIN_L10N_OVERRIDES: PLUGIN_L10N_OVERRIDES, hasCJK: hasCJK, pluginDisplayTitle: pluginDisplayTitle, pluginDisplayDescription: pluginDisplayDescription, categoryLabel: categoryLabel, labelLabel: labelLabel, categoryIcon: categoryIcon, categoryAccent: categoryAccent, pluginCategory: pluginCategory, pluginLabels: pluginLabels, isFeaturedPlugin: isFeaturedPlugin, sortedVersions: sortedVersions, latestVersion: latestVersion, packageFilenameFromUrl: packageFilenameFromUrl, packageInfoForVersion: packageInfoForVersion, sanitizeHttpsUrl: sanitizeHttpsUrl, safeIndexPlugins: safeIndexPlugins, listCategories: listCategories, summarizeMarket: summarizeMarket, sortPlugins: sortPlugins, filterPlugins: filterPlugins, formatBytes: formatBytes, formatUnixDate: formatUnixDate, shortHash: shortHash, packUrlForFilename: packUrlForFilename, validateManifest: validateManifest, buildIndexEntry: buildIndexEntry, formatIndexEntry: formatIndexEntry, parseSnapshot: parseSnapshot, sha256Hex: sha256Hex };
  })();
  window.OllamaxMarket = {
    MARKET_SNAPSHOT_SCHEMA: __req("modules/market/logic.mjs").MARKET_SNAPSHOT_SCHEMA,
    MARKET_INDEX_FORMAT: __req("modules/market/logic.mjs").MARKET_INDEX_FORMAT,
    MARKET_DATASET: __req("modules/market/logic.mjs").MARKET_DATASET,
    MARKET_BRANCH: __req("modules/market/logic.mjs").MARKET_BRANCH,
    MARKET_DATASET_URL: __req("modules/market/logic.mjs").MARKET_DATASET_URL,
    MARKET_FILES_URL: __req("modules/market/logic.mjs").MARKET_FILES_URL,
    MARKET_RAW_INDEX_URL: __req("modules/market/logic.mjs").MARKET_RAW_INDEX_URL,
    MARKET_PACK_BASE_URL: __req("modules/market/logic.mjs").MARKET_PACK_BASE_URL,
    PLUGIN_ID_PATTERN: __req("modules/market/logic.mjs").PLUGIN_ID_PATTERN,
    PLUGIN_VERSION_PATTERN: __req("modules/market/logic.mjs").PLUGIN_VERSION_PATTERN,
    PACKAGE_FILENAME_PATTERN: __req("modules/market/logic.mjs").PACKAGE_FILENAME_PATTERN,
    SHA256_PATTERN: __req("modules/market/logic.mjs").SHA256_PATTERN,
    PLUGIN_CAPABILITIES: __req("modules/market/logic.mjs").PLUGIN_CAPABILITIES,
    PLUGIN_PERMISSIONS: __req("modules/market/logic.mjs").PLUGIN_PERMISSIONS,
    KNOWN_MANIFEST_FIELDS: __req("modules/market/logic.mjs").KNOWN_MANIFEST_FIELDS,
    MARKET_SORTS: __req("modules/market/logic.mjs").MARKET_SORTS,
    PLUGIN_L10N_OVERRIDES: __req("modules/market/logic.mjs").PLUGIN_L10N_OVERRIDES,
    hasCJK: __req("modules/market/logic.mjs").hasCJK,
    pluginDisplayTitle: __req("modules/market/logic.mjs").pluginDisplayTitle,
    pluginDisplayDescription: __req("modules/market/logic.mjs").pluginDisplayDescription,
    categoryLabel: __req("modules/market/logic.mjs").categoryLabel,
    labelLabel: __req("modules/market/logic.mjs").labelLabel,
    categoryIcon: __req("modules/market/logic.mjs").categoryIcon,
    categoryAccent: __req("modules/market/logic.mjs").categoryAccent,
    pluginCategory: __req("modules/market/logic.mjs").pluginCategory,
    pluginLabels: __req("modules/market/logic.mjs").pluginLabels,
    isFeaturedPlugin: __req("modules/market/logic.mjs").isFeaturedPlugin,
    sortedVersions: __req("modules/market/logic.mjs").sortedVersions,
    latestVersion: __req("modules/market/logic.mjs").latestVersion,
    packageFilenameFromUrl: __req("modules/market/logic.mjs").packageFilenameFromUrl,
    packageInfoForVersion: __req("modules/market/logic.mjs").packageInfoForVersion,
    sanitizeHttpsUrl: __req("modules/market/logic.mjs").sanitizeHttpsUrl,
    safeIndexPlugins: __req("modules/market/logic.mjs").safeIndexPlugins,
    listCategories: __req("modules/market/logic.mjs").listCategories,
    summarizeMarket: __req("modules/market/logic.mjs").summarizeMarket,
    sortPlugins: __req("modules/market/logic.mjs").sortPlugins,
    filterPlugins: __req("modules/market/logic.mjs").filterPlugins,
    formatBytes: __req("modules/market/logic.mjs").formatBytes,
    formatUnixDate: __req("modules/market/logic.mjs").formatUnixDate,
    shortHash: __req("modules/market/logic.mjs").shortHash,
    packUrlForFilename: __req("modules/market/logic.mjs").packUrlForFilename,
    validateManifest: __req("modules/market/logic.mjs").validateManifest,
    buildIndexEntry: __req("modules/market/logic.mjs").buildIndexEntry,
    formatIndexEntry: __req("modules/market/logic.mjs").formatIndexEntry,
    parseSnapshot: __req("modules/market/logic.mjs").parseSnapshot,
    sha256Hex: __req("modules/market/logic.mjs").sha256Hex
  };
})();
;
/* Ollamax Plugin Market page controller — ModelScope-backed desktop plugin store.
   ES5-style, createElement/textContent only, zero HTML injection, zero runtime network calls. */
(function () {
  'use strict';
  var NS = window.OllamaxMarket;
  var grid = document.getElementById('mktGrid');
  if (!NS || !grid) return;

  var root = document.documentElement;

  function q(id) { return document.getElementById(id); }
  function currentLang() {
    if (window.OllamaxI18n && window.OllamaxI18n.lang) return window.OllamaxI18n.lang;
    return root.getAttribute('data-lang') === 'en' ? 'en' : 'zh';
  }
  function t(zh, en) { return currentLang() === 'zh' ? zh : en; }
  function h(tag, cls, text) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined && text !== null) el.textContent = String(text);
    return el;
  }
  function clear(node) {
    while (node && node.firstChild) node.removeChild(node.firstChild);
  }
  function safeText(value) {
    var s = value === undefined || value === null ? '' : String(value);
    if (currentLang() === 'en' && NS.hasCJK(s)) return '—';
    return s;
  }
  function toast(msg) {
    var el = q('mktToast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('is-on');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('is-on'); }, 2400);
  }
  function legacyCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    var ok = false;
    try { ta.select(); ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }
  function copyText(text, okZh, okEn) {
    function done(ok) { toast(ok ? t(okZh, okEn) : t('复制失败，请手动选择文本', 'Copy failed — select the text manually')); }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(legacyCopy(text)); });
    } else {
      done(legacyCopy(text));
    }
  }

  /* ---------- Snapshot state ---------- */
  var dataEl = q('marketIndexData');
  var parsed = { ok: false, snapshot: null, errors: ['snapshot data missing'] };
  try {
    parsed = NS.parseSnapshot(dataEl ? dataEl.textContent : '');
  } catch (e) {
    parsed = { ok: false, snapshot: null, errors: [String(e && e.message || e)] };
  }
  var snapshot = parsed.ok ? parsed.snapshot : null;
  var index = snapshot ? snapshot.index : {};
  var plugins = snapshot ? NS.safeIndexPlugins(snapshot) : [];
  var state = { query: '', category: 'all', onlyFeatured: false, sort: 'featured', selected: null };
  var upload = {
    manifestFile: null, manifest: null, manifestErrors: [], manifestWarnings: [],
    manifestSyntaxError: '', manifestReadError: false,
    packFile: null, sha256: '', entry: null, entryError: '', hashError: false,
    busy: false, seq: 0
  };
  var toastTimer = null;
  var lastFocused = null;

  /* ---------- Shared helpers ---------- */
  function findPlugin(name) {
    for (var i = 0; i < plugins.length; i++) {
      if (plugins[i].name === name) return plugins[i];
    }
    return null;
  }
  function clearFilters() {
    state.query = '';
    state.category = 'all';
    state.onlyFeatured = false;
    state.sort = 'featured';
    var s = q('mktSearch'); if (s) s.value = '';
    var f = q('mktOnlyFeatured'); if (f) f.checked = false;
    var so = q('mktSort'); if (so) so.value = 'featured';
    renderChips();
    renderGrid();
  }

  /* ---------- Hero stats & sync meta ---------- */
  function renderStats() {
    var box = q('mktStats');
    if (!box) return;
    clear(box);
    var sum = NS.summarizeMarket(snapshot);
    var cells = [
      ['total', String(sum.total), t('插件总数', 'Plugins')],
      ['categories', String(sum.categories), t('分类', 'Categories')],
      ['featured', String(sum.featured), t('精选', 'Featured')],
      ['size', NS.formatBytes(sum.totalBytes), t('插件包总大小', 'Package size')]
    ];
    for (var i = 0; i < cells.length; i++) {
      var cell = h('div', 'mkt-stat-cell');
      cell.setAttribute('data-mkt-stat', cells[i][0]);
      cell.appendChild(h('span', 'mkt-stat-num', cells[i][1]));
      cell.appendChild(h('span', 'mkt-stat-lbl', cells[i][2]));
      box.appendChild(cell);
    }
  }
  function renderSyncMeta() {
    var rev = q('mktRev');
    if (rev) rev.textContent = snapshot && snapshot.revisionShort ? snapshot.revisionShort : '—';
    var at = q('mktSyncedAt');
    if (at) {
      var iso = snapshot && snapshot.syncedAt ? String(snapshot.syncedAt) : '';
      at.textContent = iso ? iso.replace('T', ' ').replace('Z', ' UTC') : '—';
    }
    var ds = q('mktDatasetLink'); if (ds) ds.setAttribute('href', NS.MARKET_DATASET_URL);
    var ix = q('mktIndexLink'); if (ix) ix.setAttribute('href', NS.MARKET_RAW_INDEX_URL);
  }

  /* ---------- Category chips ---------- */
  function categoryChipLabel(id) {
    if (id === 'all') return t('全部', 'All');
    return NS.categoryLabel(index, id, currentLang());
  }
  function renderChips() {
    var box = q('mktChips');
    if (!box) return;
    clear(box);
    var cats = snapshot ? NS.listCategories(snapshot) : [];
    var allBtn = h('button', 'mkt-chip' + (state.category === 'all' ? ' is-active' : ''));
    allBtn.type = 'button';
    allBtn.setAttribute('data-mkt-cat', 'all');
    allBtn.setAttribute('aria-pressed', state.category === 'all' ? 'true' : 'false');
    allBtn.textContent = categoryChipLabel('all') + ' ' + plugins.length;
    allBtn.addEventListener('click', function () { state.category = 'all'; renderChips(); renderGrid(); });
    box.appendChild(allBtn);
    for (var i = 0; i < cats.length; i++) {
      (function (c) {
        var on = state.category === c.id;
        var b = h('button', 'mkt-chip' + (on ? ' is-active' : ''));
        b.type = 'button';
        b.setAttribute('data-mkt-cat', c.id);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
        b.textContent = categoryChipLabel(c.id) + ' ' + c.count;
        b.addEventListener('click', function () {
          state.category = c.id;
          renderChips();
          renderGrid();
        });
        box.appendChild(b);
      })(cats[i]);
    }
  }

  /* ---------- Catalog grid ---------- */
  function renderResultCount(count) {
    var el = q('mktResultCount');
    if (!el) return;
    if (count === plugins.length) {
      el.textContent = t('共 ' + plugins.length + ' 个插件', plugins.length + (plugins.length === 1 ? ' plugin' : ' plugins'));
    } else {
      el.textContent = t('筛选出 ' + count + ' / ' + plugins.length + ' 个插件', 'Showing ' + count + ' of ' + plugins.length + ' plugins');
    }
  }
  function renderEmpty(title, desc) {
    var box = h('div', 'mkt-empty');
    box.appendChild(h('p', 'mkt-empty-title', title));
    box.appendChild(h('p', 'mkt-empty-desc', desc));
    var btn = h('button', 'mkt-mini-btn', t('清除筛选', 'Clear filters'));
    btn.type = 'button';
    btn.addEventListener('click', clearFilters);
    box.appendChild(btn);
    grid.appendChild(box);
  }
  function buildCard(p, lang) {
    var cat = NS.pluginCategory(p);
    var latest = NS.latestVersion(p);
    var info = NS.packageInfoForVersion(snapshot, latest);
    var card = h('article', 'mkt-card accent-' + NS.categoryAccent(cat));
    card.setAttribute('data-plugin-id', p.name);
    card.setAttribute('data-category', cat);

    var top = h('div', 'mkt-card-top');
    var icon = h('div', 'mkt-card-icon mono', NS.categoryIcon(cat));
    icon.setAttribute('aria-hidden', 'true');
    icon.setAttribute('data-nolang', '');
    top.appendChild(icon);
    var badges = h('div', 'mkt-card-badges');
    if (NS.isFeaturedPlugin(p)) {
      badges.appendChild(h('span', 'mkt-badge mkt-badge-featured', t('精选', 'Featured')));
    }
    badges.appendChild(h('span', 'mkt-badge mkt-badge-cat', NS.categoryLabel(index, cat, lang)));
    top.appendChild(badges);
    card.appendChild(top);

    card.appendChild(h('h3', 'mkt-card-name', NS.pluginDisplayTitle(p, lang)));
    var idEl = h('p', 'mkt-card-id mono', p.name);
    idEl.setAttribute('data-nolang', '');
    card.appendChild(idEl);
    var desc = NS.pluginDisplayDescription(p, lang);
    card.appendChild(h('p', 'mkt-card-desc', desc || t('暂无描述', 'No description yet')));

    var tags = h('div', 'mkt-card-tags');
    if (latest) tags.appendChild(h('span', 'mkt-tag mono', 'v' + latest.version));
    if (cat) tags.appendChild(h('span', 'mkt-tag', NS.categoryLabel(index, cat, lang)));
    if (info.size > 0) tags.appendChild(h('span', 'mkt-tag', NS.formatBytes(info.size)));
    card.appendChild(tags);

    var meta = h('div', 'mkt-card-meta');
    meta.appendChild(h('span', 'mkt-card-author', p.author ? safeText(p.author) : t('社区作者', 'Community author')));
    meta.appendChild(h('span', 'mkt-card-date mono', latest ? NS.formatUnixDate(latest.publishTimestamp) : '—'));
    card.appendChild(meta);

    var foot = h('div', 'mkt-card-foot');
    var actions = h('div', 'mkt-card-actions');
    var dlUrl = latest && latest.source ? NS.sanitizeHttpsUrl(latest.source.url) : '';
    if (dlUrl) {
      var a = h('a', 'mkt-btn-primary', t('下载 .7z', 'Download .7z'));
      a.setAttribute('href', dlUrl);
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener');
      actions.appendChild(a);
    } else {
      var disabled = h('span', 'mkt-btn-disabled', t('暂无下载地址', 'No download URL'));
      actions.appendChild(disabled);
    }
    var detailBtn = h('button', 'mkt-btn-mini', t('详情', 'Details'));
    detailBtn.type = 'button';
    detailBtn.setAttribute('data-mkt-detail', p.name);
    detailBtn.addEventListener('click', function () { openDetail(p.name); });
    actions.appendChild(detailBtn);
    foot.appendChild(actions);
    card.appendChild(foot);
    return card;
  }
  function renderGrid() {
    if (!grid) return;
    clear(grid);
    if (!parsed.ok || !snapshot) {
      renderResultCount(0);
      renderEmpty(t('索引快照不可用', 'Index snapshot unavailable'), (parsed.errors || []).join('；') || t('请稍后重试。', 'Please try again later.'));
      return;
    }
    var list = NS.filterPlugins(plugins, state);
    renderResultCount(list.length);
    if (!list.length) {
      renderEmpty(t('没有找到匹配的插件', 'No plugins match'), t('试试更换关键词，或清除分类与精选筛选。', 'Try another keyword or clear the category and featured filters.'));
      return;
    }
    var lang = currentLang();
    for (var i = 0; i < list.length; i++) grid.appendChild(buildCard(list[i], lang));
  }

  /* ---------- Detail modal ---------- */
  function detailRow(labelZh, labelEn, value, mono) {
    var row = h('div', 'mkt-detail-row');
    row.appendChild(h('span', 'mkt-detail-label', t(labelZh, labelEn)));
    var v = h('span', 'mkt-detail-value' + (mono ? ' mono' : ''), value);
    if (mono) v.setAttribute('data-nolang', '');
    row.appendChild(v);
    return row;
  }
  function copyBtn(labelZh, labelEn, text) {
    var b = h('button', 'mkt-btn-mini', t(labelZh, labelEn));
    b.type = 'button';
    b.addEventListener('click', function () {
      copyText(text, '已复制到剪贴板', 'Copied to clipboard');
    });
    return b;
  }
  function renderDetail() {
    var modal = q('mktDetail');
    var body = q('mktDetailBody');
    var titleEl = q('mktDetailTitle');
    if (!modal || !body || !titleEl) return;
    var p = state.selected ? findPlugin(state.selected) : null;
    if (!p) { closeDetail(); return; }
    var lang = currentLang();
    titleEl.textContent = NS.pluginDisplayTitle(p, lang);
    clear(body);
    var desc = NS.pluginDisplayDescription(p, lang);
    body.appendChild(h('p', 'mkt-detail-desc', desc || t('暂无描述', 'No description yet')));

    var latest = NS.latestVersion(p);
    var info = NS.packageInfoForVersion(snapshot, latest);
    var cat = NS.pluginCategory(p);
    var dlUrl = latest && latest.source ? NS.sanitizeHttpsUrl(latest.source.url) : '';
    var sha = info.sha256 || '';
    var gridEl = h('div', 'mkt-detail-grid');
    gridEl.appendChild(detailRow('插件 ID', 'Plugin ID', p.name, true));
    gridEl.appendChild(detailRow('分类', 'Category', NS.categoryLabel(index, cat, lang), false));
    gridEl.appendChild(detailRow('最新版本', 'Latest version', latest ? latest.version : '—', true));
    gridEl.appendChild(detailRow('作者', 'Author', p.author ? safeText(p.author) : '—', false));
    gridEl.appendChild(detailRow('Ollamax 版本范围', 'Ollamax range', latest && latest.engines ? latest.engines.ollamax : '—', true));
    gridEl.appendChild(detailRow('发布时间', 'Published', latest ? NS.formatUnixDate(latest.publishTimestamp) : '—', true));
    gridEl.appendChild(detailRow('插件包', 'Package', info.filename || '—', true));
    gridEl.appendChild(detailRow('插件包大小', 'Package size', NS.formatBytes(info.size), false));
    var labels = NS.pluginLabels(p);
    var labelText = labels.length ? labels.map(function (x) { return NS.labelLabel(index, x, lang); }).join(', ') : '—';
    gridEl.appendChild(detailRow('标签', 'Labels', labelText, false));
    body.appendChild(gridEl);

    var shaBlock = h('div', 'mkt-detail-block');
    shaBlock.appendChild(h('span', 'mkt-detail-label', t('SHA-256 校验值', 'SHA-256 digest')));
    var shaCode = h('code', 'mkt-detail-code mono', sha || '—');
    shaCode.setAttribute('data-nolang', '');
    shaBlock.appendChild(shaCode);
    body.appendChild(shaBlock);

    var urlBlock = h('div', 'mkt-detail-block');
    urlBlock.appendChild(h('span', 'mkt-detail-label', t('下载地址', 'Download URL')));
    var urlCode = h('code', 'mkt-detail-code mono', dlUrl || '—');
    urlCode.setAttribute('data-nolang', '');
    urlBlock.appendChild(urlCode);
    body.appendChild(urlBlock);

    var actions = h('div', 'mkt-detail-actions');
    if (dlUrl) {
      var a = h('a', 'mkt-btn-primary', t('下载 .7z 插件包', 'Download .7z package'));
      a.setAttribute('href', dlUrl);
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener');
      actions.appendChild(a);
    }
    actions.appendChild(copyBtn('复制插件 ID', 'Copy plugin ID', p.name));
    if (sha) actions.appendChild(copyBtn('复制 SHA-256', 'Copy SHA-256', sha));
    if (dlUrl) actions.appendChild(copyBtn('复制下载地址', 'Copy download URL', dlUrl));
    body.appendChild(actions);

    var versions = NS.sortedVersions(p);
    if (versions.length > 1) {
      var vh = h('h3', 'mkt-detail-subhead', t('全部版本', 'All versions'));
      body.appendChild(vh);
      var ul = h('ul', 'mkt-detail-versions');
      for (var i = 0; i < versions.length; i++) {
        (function (ver) {
          var vi = NS.packageInfoForVersion(snapshot, ver);
          var li = h('li', 'mkt-detail-version');
          var meta = h('span', 'mkt-detail-version-meta mono', 'v' + ver.version + ' · ' + NS.formatUnixDate(ver.publishTimestamp) + ' · ' + NS.shortHash(vi.sha256));
          meta.setAttribute('data-nolang', '');
          li.appendChild(meta);
          var vurl = ver.source ? NS.sanitizeHttpsUrl(ver.source.url) : '';
          if (vurl) {
            var va = h('a', 'mkt-btn-mini', t('下载', 'Download'));
            va.setAttribute('href', vurl);
            va.setAttribute('target', '_blank');
            va.setAttribute('rel', 'noopener');
            li.appendChild(va);
          }
          ul.appendChild(li);
        })(versions[i]);
      }
      body.appendChild(ul);
    }
  }
  function openDetail(name) {
    if (!findPlugin(name)) return;
    state.selected = name;
    lastFocused = document.activeElement;
    var modal = q('mktDetail');
    if (!modal) return;
    renderDetail();
    modal.hidden = false;
    root.classList.add('mkt-modal-open');
    var close = q('mktDetailClose');
    if (close && close.focus) close.focus();
  }
  function closeDetail() {
    state.selected = null;
    var modal = q('mktDetail');
    if (modal) modal.hidden = true;
    root.classList.remove('mkt-modal-open');
    if (lastFocused && lastFocused.focus) {
      try { lastFocused.focus(); } catch (e) {}
    }
    lastFocused = null;
  }

  /* ---------- Upload validator / index entry builder ---------- */
  function readTextFile(file) {
    if (file.text) return file.text();
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result || '')); };
      r.onerror = function () { reject(new Error('read failed')); };
      r.readAsText(file);
    });
  }
  function sha256File(file, cb) {
    var called = false;
    function done(err, hex) { if (called) return; called = true; cb(err, hex); }
    function fallback() {
      var r = new FileReader();
      r.onload = function () {
        try { done(null, NS.sha256Hex(new Uint8Array(r.result))); } catch (e) { done(e); }
      };
      r.onerror = function () { done(new Error('read failed')); };
      r.readAsArrayBuffer(file);
    }
    if (window.crypto && window.crypto.subtle && file.arrayBuffer) {
      file.arrayBuffer().then(function (buf) {
        return window.crypto.subtle.digest('SHA-256', buf);
      }).then(function (digest) {
        var bytes = new Uint8Array(digest);
        var hex = '';
        for (var i = 0; i < bytes.length; i++) hex += ('0' + bytes[i].toString(16)).slice(-2);
        done(null, hex);
      }, function () { fallback(); });
    } else {
      fallback();
    }
  }
  function packNameInvalid() {
    return !!(upload.packFile && !NS.PACKAGE_FILENAME_PATTERN.test(upload.packFile.name));
  }
  function uploadStatusModel() {
    if (upload.busy) return { cls: 'is-warn', text: t('正在本地计算 SHA-256…', 'Computing SHA-256 locally…') };
    if (upload.manifestReadError) return { cls: 'is-err', text: t('无法读取清单文件。', 'Could not read the manifest file.') };
    if (upload.manifestSyntaxError) return { cls: 'is-err', text: t('清单不是合法 JSON：', 'Manifest is not valid JSON: ') + upload.manifestSyntaxError };
    if (upload.manifestErrors && upload.manifestErrors.length) {
      return { cls: 'is-err', text: t('清单校验未通过：', 'Manifest validation failed: ') + upload.manifestErrors.join(currentLang() === 'zh' ? '；' : '; ') };
    }
    if (packNameInvalid()) {
      return { cls: 'is-err', text: t('插件包文件名必须是小写安全字符，并匹配 <id>-<version>.7z，例如 ollamax-calculator-0.1.0.7z。', 'Package filename must use lowercase safe characters and match <id>-<version>.7z, e.g. ollamax-calculator-0.1.0.7z.') };
    }
    if (upload.hashError) return { cls: 'is-err', text: t('计算 SHA-256 失败，请重新选择插件包。', 'Could not compute SHA-256 — please choose the package again.') };
    if (upload.entryError) return { cls: 'is-err', text: t('生成索引条目失败：', 'Could not build the index entry: ') + upload.entryError };
    if (upload.manifest && !upload.packFile) {
      return { cls: 'is-ok', text: t('清单校验通过：', 'Manifest valid: ') + upload.manifest.id + ' · v' + upload.manifest.version + t('。请继续选择 .7z 插件包。', '. Now choose the .7z package.') };
    }
    if (upload.manifest && upload.packFile && upload.entry) {
      var v = upload.entry.versions[0];
      var warnN = upload.manifestWarnings ? upload.manifestWarnings.length : 0;
      var warnTxt = warnN ? (currentLang() === 'zh' ? '（含 ' + warnN + ' 条提醒）' : ' (' + warnN + (warnN === 1 ? ' warning)' : ' warnings)')) : '';
      return { cls: 'is-ok', text: t('校验通过：', 'Validation passed: ') + upload.entry.name + ' · v' + v.version + ' · SHA-256 ' + NS.shortHash(v.source.sha256) + warnTxt };
    }
    if (!upload.manifestFile && upload.packFile) {
      return { cls: 'is-warn', text: t('已选择插件包 ' + upload.packFile.name + '，请继续选择 ollamax.plugin.json 清单。', 'Package selected: ' + upload.packFile.name + '. Now choose the ollamax.plugin.json manifest.') };
    }
    return { cls: '', text: t('请选择清单文件与 .7z 插件包开始校验。', 'Choose a manifest file and a .7z package to start validation.') };
  }
  function renderUploadSummary() {
    var box = q('mktUploadSummary');
    var pre = q('mktUploadEntry');
    var hint = q('mktUploadHint');
    var entry = upload.entry;
    if (!entry) {
      if (box) { clear(box); box.hidden = true; }
      if (pre) { pre.textContent = ''; pre.hidden = true; }
      if (hint) hint.hidden = false;
      return;
    }
    if (hint) hint.hidden = true;
    if (pre) {
      pre.textContent = NS.formatIndexEntry(entry);
      pre.hidden = false;
    }
    if (!box) return;
    clear(box);
    var v = entry.versions[0];
    var filename = NS.packageFilenameFromUrl(v.source.url);
    var size = upload.packFile ? upload.packFile.size : 0;
    var rows = [
      [t('插件 ID', 'Plugin ID'), entry.name, true],
      [t('版本', 'Version'), v.version, true],
      [t('分类', 'Category'), NS.categoryLabel(index, entry.metadata.category, currentLang()), false],
      [t('插件包', 'Package'), filename, true],
      [t('插件包大小', 'Package size'), NS.formatBytes(size), false],
      [t('SHA-256', 'SHA-256'), NS.shortHash(v.source.sha256), true]
    ];
    for (var i = 0; i < rows.length; i++) {
      var row = h('div', 'mkt-upload-sum-row');
      row.appendChild(h('span', 'mkt-upload-sum-label', rows[i][0]));
      var val = h('span', 'mkt-upload-sum-value' + (rows[i][2] ? ' mono' : ''), rows[i][1]);
      if (rows[i][2]) val.setAttribute('data-nolang', '');
      row.appendChild(val);
      box.appendChild(row);
    }
    if (upload.manifestWarnings && upload.manifestWarnings.length) {
      var wr = h('div', 'mkt-upload-sum-row is-warn');
      wr.appendChild(h('span', 'mkt-upload-sum-label', t('提醒', 'Warnings')));
      wr.appendChild(h('span', 'mkt-upload-sum-value', upload.manifestWarnings.join('; ')));
      box.appendChild(wr);
    }
    box.hidden = false;
  }
  function renderUpload() {
    var statusEl = q('mktUploadStatus');
    if (statusEl) {
      var model = uploadStatusModel();
      statusEl.textContent = model.text;
      statusEl.className = 'mkt-status-line' + (model.cls ? ' ' + model.cls : '');
    }
    var dl = q('mktDownloadEntryBtn');
    var cp = q('mktCopyEntryBtn');
    if (dl) dl.disabled = !upload.entry;
    if (cp) cp.disabled = !upload.entry;
    renderUploadSummary();
  }
  function tryStartHash(seq) {
    if (seq !== upload.seq) return;
    if (!upload.manifest || (upload.manifestErrors && upload.manifestErrors.length) || !upload.packFile || packNameInvalid()) {
      renderUpload();
      return;
    }
    upload.busy = true;
    upload.hashError = false;
    upload.entry = null;
    upload.entryError = '';
    renderUpload();
    sha256File(upload.packFile, function (err, hex) {
      if (seq !== upload.seq) return;
      upload.busy = false;
      if (err) {
        upload.hashError = true;
        renderUpload();
        return;
      }
      upload.sha256 = hex;
      try {
        upload.entry = NS.buildIndexEntry(upload.manifest, {
          filename: upload.packFile.name,
          sha256: hex
        });
        upload.entryError = '';
      } catch (e) {
        upload.entry = null;
        upload.entryError = String(e && e.message || e);
      }
      renderUpload();
    });
  }
  function onUploadInputsChanged() {
    var mf = q('mktManifestFile') ? (q('mktManifestFile').files && q('mktManifestFile').files[0]) || null : null;
    var pf = q('mktPackFile') ? (q('mktPackFile').files && q('mktPackFile').files[0]) || null : null;
    upload.seq++;
    var seq = upload.seq;
    upload.manifestFile = mf;
    upload.packFile = pf;
    upload.manifest = null;
    upload.manifestErrors = [];
    upload.manifestWarnings = [];
    upload.manifestSyntaxError = '';
    upload.manifestReadError = false;
    upload.sha256 = '';
    upload.entry = null;
    upload.entryError = '';
    upload.hashError = false;
    upload.busy = false;
    if (!mf) {
      renderUpload();
      return;
    }
    renderUpload();
    readTextFile(mf).then(function (text) {
      if (seq !== upload.seq) return;
      var manifest;
      try {
        manifest = JSON.parse(text);
      } catch (e) {
        upload.manifestSyntaxError = String(e && e.message || e);
        renderUpload();
        return;
      }
      var result = NS.validateManifest(manifest);
      upload.manifest = manifest;
      upload.manifestErrors = result.errors || [];
      upload.manifestWarnings = result.warnings || [];
      tryStartHash(seq);
    }, function () {
      if (seq !== upload.seq) return;
      upload.manifestReadError = true;
      renderUpload();
    });
  }
  function downloadEntry() {
    if (!upload.entry) return;
    var text = NS.formatIndexEntry(upload.entry);
    var blob = new Blob([text], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'index-entry.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
    toast(t('已下载 index-entry.json', 'Downloaded index-entry.json'));
  }
  function publishStepsText() {
    var entryText = upload.entry ? NS.formatIndexEntry(upload.entry).trim() : '<生成的 index 条目>';
    if (currentLang() === 'zh') {
      return [
        'Ollamax 插件发布步骤',
        '1. 准备 ollamax.plugin.json 与插件资源目录。',
        '2. 运行：ollamax-market pack --dir <dir> --out packages/<id>-<version>.7z',
        '3. 把下方条目并入魔搭数据集 index.json 的 plugins 数组：',
        entryText,
        '4. 在魔搭数据集上传插件包与 index.json：',
        '   https://www.modelscope.cn/datasets/jfjijiogkijijg/ollamax-plugins/files'
      ].join('\n');
    }
    return [
      'Ollamax plugin publishing steps',
      '1. Prepare ollamax.plugin.json and your plugin resource directory.',
      '2. Run: ollamax-market pack --dir <dir> --out packages/<id>-<version>.7z',
      '3. Merge the entry below into the plugins array of the ModelScope index.json:',
      entryText,
      '4. Upload the package and index.json to the ModelScope dataset:',
      '   https://www.modelscope.cn/datasets/jfjijiogkijijg/ollamax-plugins/files'
    ].join('\n');
  }

  /* ---------- Wiring ---------- */
  function renderAll() {
    renderStats();
    renderSyncMeta();
    renderChips();
    renderGrid();
    if (state.selected) renderDetail();
    renderUpload();
  }
  function bind() {
    var search = q('mktSearch');
    if (search) search.addEventListener('input', function () { state.query = search.value || ''; renderGrid(); });
    var feat = q('mktOnlyFeatured');
    if (feat) feat.addEventListener('change', function () { state.onlyFeatured = !!feat.checked; renderGrid(); });
    var sort = q('mktSort');
    if (sort) sort.addEventListener('change', function () { state.sort = sort.value || 'featured'; renderGrid(); });
    var mf = q('mktManifestFile');
    if (mf) mf.addEventListener('change', onUploadInputsChanged);
    var pf = q('mktPackFile');
    if (pf) pf.addEventListener('change', onUploadInputsChanged);
    var dl = q('mktDownloadEntryBtn');
    if (dl) dl.addEventListener('click', downloadEntry);
    var cpEntry = q('mktCopyEntryBtn');
    if (cpEntry) cpEntry.addEventListener('click', function () {
      if (upload.entry) copyText(NS.formatIndexEntry(upload.entry), '索引条目已复制', 'Index entry copied');
    });
    var cpSteps = q('mktCopyStepsBtn');
    if (cpSteps) cpSteps.addEventListener('click', function () {
      copyText(publishStepsText(), '发布步骤已复制', 'Publish steps copied');
    });
    var cpManifest = q('mktCopyManifest');
    if (cpManifest) cpManifest.addEventListener('click', function () {
      var pre = q('mktManifestTemplate');
      copyText(pre ? pre.textContent : '', '清单模板已复制', 'Manifest template copied');
    });
    var closeBtn = q('mktDetailClose');
    if (closeBtn) closeBtn.addEventListener('click', closeDetail);
    var backdrop = q('mktDetailBackdrop');
    if (backdrop) backdrop.addEventListener('click', closeDetail);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && state.selected) closeDetail();
    });
    document.addEventListener('ollamax:langchange', function () {
      var te = q('mktToast');
      if (te) { te.classList.remove('is-on'); te.textContent = ''; }
      renderAll();
    });
  }

  window.OllamaxMarketApp = {
    getState: function () {
      return { query: state.query, category: state.category, onlyFeatured: state.onlyFeatured, sort: state.sort, selected: state.selected };
    },
    getUi: function () { return this.getState(); },
    getSnapshot: function () { return snapshot; },
    getPlugins: function () { return plugins; },
    getCatalog: function () { return plugins; },
    getFiltered: function () { return snapshot ? NS.filterPlugins(plugins, state) : []; },
    getUploadEntry: function () { return upload.entry; },
    getUploadState: function () {
      return {
        manifestLoaded: !!upload.manifestFile, manifestValid: !!upload.manifest && upload.manifestErrors.length === 0,
        packLoaded: !!upload.packFile, busy: upload.busy, entry: upload.entry,
        sha256: upload.sha256, errors: upload.manifestErrors.slice(), syntaxError: upload.manifestSyntaxError
      };
    },
    openDetail: openDetail,
    closeDetail: closeDetail,
    clearFilters: clearFilters
  };

  bind();
  renderAll();
})();