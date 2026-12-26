(function () {
  'use strict';
  if (typeof window === "undefined") return;
  var __nsReg = Object.create(null);
  function __req(k) { if (!__nsReg[k]) throw new Error("Missing bundled module: " + k); return __nsReg[k]; }
  // ---- module: modules/market/logic.mjs ----
  __nsReg["modules/market/logic.mjs"] = (function () {
    /**
     * Ollamax Plugin Market — pure manifest, state, filtering & sample-plugin logic.
     * Zero DOM, zero storage, zero dynamic import: runs identically in Node tests and browser bundle.
     */
    
    const PLUGIN_STATE_KEY = 'ollamax-plugins-v1';
    const PLUGIN_SCHEMA = 'ollamax-plugin-manifest/v1';
    const PLUGIN_ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,40}$/;
    const PLUGIN_CATEGORIES = ['engine', 'prompt', 'tool', 'theme', 'agent'];
    const PLUGIN_PERMISSIONS = ['none', 'clipboard', 'local-only'];
    
    const PLUGIN_STATUSES = ['builtin', 'runnable', 'roadmap'];
    const PLUGIN_SORTS = ['featured', 'name'];
    
    function isPlainObject(v) {
      return !!v && typeof v === 'object' && !Array.isArray(v);
    }
    
    function safeHas(obj, key) {
      return Object.prototype.hasOwnProperty.call(obj, key);
    }
    
    function isSafePluginId(id) {
      var s = String(id == null ? '' : id);
      return PLUGIN_ID_PATTERN.test(s) && s !== 'constructor' && s !== 'prototype' && s !== '__proto__';
    }
    
    function normalizePluginState(raw) {
      var src = raw;
      if (typeof src === 'string') {
        try { src = JSON.parse(src); } catch (e) { src = null; }
      }
      var out = { version: 1, installed: {} };
      if (!isPlainObject(src) || !isPlainObject(src.installed)) return out;
      var ids = Object.keys(src.installed);
      for (var i = 0; i < ids.length; i++) {
        var id = ids[i];
        if (!isSafePluginId(id)) continue;
        var entry = src.installed[id];
        if (!isPlainObject(entry)) continue;
        var at = Number(entry.installedAt);
        out.installed[id] = {
          enabled: entry.enabled === true,
          installedAt: isFinite(at) && at > 0 ? Math.floor(at) : 0
        };
      }
      return out;
    }
    
    function emptyPluginState() {
      return { version: 1, installed: {} };
    }
    
    function isPluginInstalled(state, id) {
      var st = normalizePluginState(state);
      return isSafePluginId(id) && safeHas(st.installed, id);
    }
    
    function isPluginEnabled(state, id) {
      var st = normalizePluginState(state);
      return isSafePluginId(id) && safeHas(st.installed, id) && st.installed[id].enabled === true;
    }
    
    function installPlugin(state, id, nowMs) {
      var st = normalizePluginState(state);
      if (!isSafePluginId(id)) return st;
      var prev = safeHas(st.installed, id) ? st.installed[id] : null;
      var at = Number(nowMs);
      st.installed[id] = {
        enabled: true,
        installedAt: prev && prev.installedAt ? prev.installedAt : (isFinite(at) && at > 0 ? Math.floor(at) : 0)
      };
      return st;
    }
    
    function uninstallPlugin(state, id) {
      var st = normalizePluginState(state);
      if (isSafePluginId(id) && safeHas(st.installed, id)) delete st.installed[id];
      return st;
    }
    
    function setPluginEnabled(state, id, enabled) {
      var st = normalizePluginState(state);
      if (!isSafePluginId(id) || !safeHas(st.installed, id)) return st;
      st.installed[id] = { enabled: enabled === true, installedAt: st.installed[id].installedAt };
      return st;
    }
    
    function listInstalledIds(state) {
      var st = normalizePluginState(state);
      return Object.keys(st.installed).sort();
    }
    
    function summarizeCatalog(items, state) {
      var st = normalizePluginState(state);
      var list = Array.isArray(items) ? items : [];
      var out = { total: list.length, builtin: 0, runnable: 0, roadmap: 0, installed: 0, installedRunnable: 0, enabled: 0 };
      for (var i = 0; i < list.length; i++) {
        var it = list[i] || {};
        if (it.status === 'builtin') { out.builtin++; out.installed++; out.enabled++; }
        else if (it.status === 'runnable') {
          out.runnable++;
          if (safeHas(st.installed, it.id)) {
            out.installed++;
            out.installedRunnable++;
            if (st.installed[it.id].enabled === true) out.enabled++;
          }
        } else if (it.status === 'roadmap') {
          out.roadmap++;
        }
      }
      return out;
    }
    
    function pluginHaystack(item) {
      var tags = Array.isArray(item.tags) ? item.tags : [];
      return [
        item.id || '', item.nameZh || '', item.nameEn || '', item.descZh || '', item.descEn || '',
        item.category || '', (tags || []).map(function (t) { return typeof t === 'string' ? t : ((t && (t.zh || '') + ' ' + (t && t.en || '')) || ''); }).join(' ')
      ].join(' ').toLowerCase();
    }
    
    function filterCatalog(items, opts) {
      var list = Array.isArray(items) ? items.slice() : [];
      var o = opts || {};
      var q = String(o.query || '').trim().toLowerCase();
      var tokens = q ? q.split(/\s+/).filter(Boolean) : [];
      var category = o.category && o.category !== 'all' ? String(o.category) : '';
      var onlyInstalled = o.onlyInstalled === true;
      var installedIds = Array.isArray(o.installedIds) ? o.installedIds : [];
      var sort = PLUGIN_SORTS.indexOf(o.sort) >= 0 ? o.sort : 'featured';
    
      list = list.filter(function (it) {
        if (!it) return false;
        if (category && it.category !== category) return false;
        if (onlyInstalled && it.status !== 'builtin' && (it.status === 'roadmap' || installedIds.indexOf(it.id) < 0)) return false;
        if (tokens.length) {
          var hay = pluginHaystack(it);
          for (var i = 0; i < tokens.length; i++) {
            if (hay.indexOf(tokens[i]) < 0) return false;
          }
        }
        return true;
      });
    
      if (sort === 'name') {
        var en = o.lang === 'en';
        list.sort(function (a, b) {
          var an = String(en ? a.nameEn : a.nameZh || a.nameZh || '').toLowerCase();
          var bn = String(en ? b.nameEn : b.nameZh || b.nameZh || '').toLowerCase();
          return an.localeCompare(bn);
        });
      }
      return list;
    }
    
    function validatePluginManifest(m) {
      var errors = [];
      if (!isPlainObject(m)) return { ok: false, errors: ['manifest must be an object'] };
      if (m.schema !== PLUGIN_SCHEMA) errors.push('schema must equal ' + PLUGIN_SCHEMA);
      if (!PLUGIN_ID_PATTERN.test(String(m.id || ''))) errors.push('id must match ^[a-z0-9][a-z0-9-]{1,40}$');
      if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(String(m.version || ''))) errors.push('version must be semver-like x.y.z');
      if (PLUGIN_STATUSES.indexOf(m.status) < 0) errors.push('status must be builtin | runnable | roadmap');
      if (PLUGIN_CATEGORIES.indexOf(m.category) < 0) errors.push('category must be one of ' + PLUGIN_CATEGORIES.join(', '));
      if (!m.nameZh || typeof m.nameZh !== 'string') errors.push('nameZh required');
      if (!m.nameEn || typeof m.nameEn !== 'string') errors.push('nameEn required');
      if (!m.descZh || typeof m.descZh !== 'string') errors.push('descZh required');
      if (!m.descEn || typeof m.descEn !== 'string') errors.push('descEn required');
      if (!Array.isArray(m.permissions) || !m.permissions.length) errors.push('permissions must be a non-empty array');
      else {
        for (var i = 0; i < m.permissions.length; i++) {
          if (PLUGIN_PERMISSIONS.indexOf(m.permissions[i]) < 0) errors.push('unknown permission: ' + m.permissions[i]);
        }
      }
      if (m.status === 'runnable' && typeof m.run !== 'function') errors.push('runnable plugins must expose run(ctx)');
      return { ok: errors.length === 0, errors: errors };
    }
    
    /* ---------------- Sample plugin pure helpers ---------------- */
    
    function estimateTokens(input) {
      var s = String(input == null ? '' : input);
      var chars = 0;
      var nonSpace = 0;
      var cjk = 0;
      var other = 0;
      var latinWords = 0;
      var inWord = false;
      for (var i = 0; i < s.length; i++) {
        var ch = s[i];
        var code = s.charCodeAt(i);
        if (/\s/.test(ch)) { inWord = false; continue; }
        chars++;
        nonSpace++;
        if (code >= 0x2e80 && code <= 0x9fff || code >= 0xac00 && code <= 0xd7af) {
          cjk++;
          inWord = false;
        } else {
          other++;
          if (/[A-Za-z0-9]/.test(ch)) {
            if (!inWord) { latinWords++; inWord = true; }
          } else {
            inWord = false;
          }
        }
      }
      var approxTokens = cjk + Math.ceil(other / 4);
      return {
        chars: s.length,
        nonSpaceChars: nonSpace,
        cjkChars: cjk,
        latinWords: latinWords,
        approxTokens: approxTokens,
        heuristic: 'cjk*1 + ceil(otherChars/4)'
      };
    }
    
    function jsonStats(value) {
      var keys = 0;
      var arrays = 0;
      var objects = 0;
      var maxDepth = 0;
      var stack = [{ v: value, d: 1 }];
      while (stack.length) {
        var cur = stack.pop();
        var v = cur.v;
        if (v === null || typeof v !== 'object') continue;
        if (cur.d > maxDepth) maxDepth = cur.d;
        if (Array.isArray(v)) {
          arrays++;
          for (var i = 0; i < v.length; i++) stack.push({ v: v[i], d: cur.d + 1 });
        } else {
          objects++;
          var ks = Object.keys(v);
          keys += ks.length;
          for (var j = 0; j < ks.length; j++) stack.push({ v: v[ks[j]], d: cur.d + 1 });
        }
      }
      return { keys: keys, arrays: arrays, objects: objects, depth: maxDepth };
    }
    
    function lineColFromPosition(text, pos) {
      var line = 1;
      var col = 1;
      var p = Math.max(0, Math.min(text.length, pos));
      for (var i = 0; i < p; i++) {
        if (text.charCodeAt(i) === 10) { line++; col = 1; } else { col++; }
      }
      return { line: line, column: col };
    }
    
    function utf8ByteLength(str) {
      var n = 0;
      for (var i = 0; i < str.length; i++) {
        var c = str.charCodeAt(i);
        if (c < 0x80) n += 1;
        else if (c < 0x800) n += 2;
        else if (c >= 0xd800 && c <= 0xdbff) { n += 4; i++; }
        else n += 3;
      }
      return n;
    }
    
    function locateJsonError(text) {
      var i = 0, line = 1, col = 1, n = text.length;
      function advance() {
        if (text.charAt(i) === '\n') { line++; col = 1; } else { col++; }
        i++;
      }
      function err(msg) { return { message: msg, line: line, column: col, index: i }; }
      function skipWs() {
        while (i < n && (text.charAt(i) === ' ' || text.charAt(i) === '\n' || text.charAt(i) === '\r' || text.charAt(i) === '\t')) advance();
      }
      function parseString() {
        advance();
        while (i < n) {
          var c = text.charAt(i);
          if (c === '"') { advance(); return null; }
          if (c === '\\') {
            advance();
            if (i >= n) return err('Unterminated escape in string');
            var e = text.charAt(i);
            if ('"\\/bfnrt'.indexOf(e) >= 0) { advance(); }
            else if (e === 'u') {
              advance();
              for (var k = 0; k < 4; k++) {
                if (i >= n || !/[0-9a-fA-F]/.test(text.charAt(i))) return err('Invalid unicode escape in string');
                advance();
              }
            } else return err('Invalid escape character in string');
            continue;
          }
          if (c === '\n' || c === '\r') return err('Unterminated string');
          advance();
        }
        return err('Unterminated string');
      }
      function parseNumber() {
        var m = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(text.slice(i));
        if (!m) return err('Invalid number');
        var len = m[0].length;
        for (var k = 0; k < len; k++) advance();
        return null;
      }
      function parseValue() {
        skipWs();
        if (i >= n) return err('Unexpected end of JSON input');
        var c = text.charAt(i);
        if (c === '{') return parseObject();
        if (c === '[') return parseArray();
        if (c === '"') return parseString();
        if (c === '-' || (c >= '0' && c <= '9')) return parseNumber();
        if (text.slice(i, i + 4) === 'true') { advance(); advance(); advance(); advance(); return null; }
        if (text.slice(i, i + 5) === 'false') { advance(); advance(); advance(); advance(); advance(); return null; }
        if (text.slice(i, i + 4) === 'null') { advance(); advance(); advance(); advance(); return null; }
        return err("Unexpected token '" + c + "'");
      }
      function parseObject() {
        advance();
        skipWs();
        if (i < n && text.charAt(i) === '}') { advance(); return null; }
        while (true) {
          skipWs();
          if (i >= n) return err('Unexpected end of object');
          if (text.charAt(i) !== '"') return err("Expected double-quoted property name");
          var r = parseString();
          if (r) return r;
          skipWs();
          if (text.charAt(i) !== ':') return err("Expected ':' after property name");
          advance();
          r = parseValue();
          if (r) return r;
          skipWs();
          if (i >= n) return err('Unexpected end of object');
          var sep = text.charAt(i);
          if (sep === ',') { advance(); continue; }
          if (sep === '}') { advance(); return null; }
          return err("Expected ',' or '}' after property value");
        }
      }
      function parseArray() {
        advance();
        skipWs();
        if (i < n && text.charAt(i) === ']') { advance(); return null; }
        while (true) {
          var r = parseValue();
          if (r) return r;
          skipWs();
          if (i >= n) return err('Unexpected end of array');
          var sep = text.charAt(i);
          if (sep === ',') { advance(); continue; }
          if (sep === ']') { advance(); return null; }
          return err("Expected ',' or ']' after array element");
        }
      }
      skipWs();
      if (i >= n) return err('Unexpected end of JSON input');
      var res = parseValue();
      if (res) return res;
      skipWs();
      if (i < n) return err('Unexpected non-whitespace character after JSON');
      return null;
    }
    
    function analyzeJson(input) {
      var text = String(input == null ? '' : input);
      if (!text.trim()) return { ok: false, code: 'empty', error: null, stats: null, pretty: '', minified: '' };
      try {
        var parsed = JSON.parse(text);
        var stats = jsonStats(parsed);
        var pretty = JSON.stringify(parsed, null, 2);
        var minified = JSON.stringify(parsed);
        return {
          ok: true,
          code: 'ok',
          error: null,
          stats: {
            bytes: utf8ByteLength(text),
            chars: text.length,
            keys: stats.keys,
            arrays: stats.arrays,
            objects: stats.objects,
            depth: stats.depth
          },
          pretty: pretty,
          minified: minified
        };
      } catch (e) {
        var msg = String(e && e.message || 'JSON parse error');
        var line = 0;
        var column = 0;
        var lm = /line (\d+) column (\d+)/i.exec(msg);
        if (lm) { line = parseInt(lm[1], 10); column = parseInt(lm[2], 10); }
        else {
          var pm = /position (\d+)/i.exec(msg);
          if (pm) {
            var lc = lineColFromPosition(text, parseInt(pm[1], 10));
            line = lc.line; column = lc.column;
          }
        }
        if (!line) {
          var loc = locateJsonError(text);
          if (loc) { line = loc.line; column = loc.column; msg = loc.message; }
        }
        return { ok: false, code: 'syntax', error: { message: msg, line: line, column: column }, stats: null, pretty: '', minified: '' };
      }
    }
    
    function markdownHeadingText(raw) {
      return String(raw || '')
        .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/[`*_~]/g, '')
        .trim();
    }
    
    function markdownSlug(text) {
      return String(text || '')
        .toLowerCase()
        .trim()
        .replace(/[\s]+/g, '-')
        .replace(/[^\p{L}\p{N}\-]/gu, '')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '') || 'section';
    }
    
    function extractMarkdownOutline(input) {
      var lines = String(input == null ? '' : input).split(/\r?\n/);
      var items = [];
      var seen = {};
      var fence = null;
      for (var i = 0; i < lines.length; i++) {
        var line = lines[i];
        var f = /^\s*(```+|~~~+)/.exec(line);
        if (f) {
          var ch = f[1][0];
          if (!fence) fence = ch;
          else if (fence === ch) fence = null;
          continue;
        }
        if (fence) continue;
        var hm = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
        if (!hm) continue;
        var text = markdownHeadingText(hm[2]);
        if (!text) continue;
        var base = markdownSlug(text);
        var slug = base;
        var n = 2;
        while (seen[slug]) slug = base + '-' + (n++);
        seen[slug] = true;
        items.push({ level: hm[1].length, text: text, slug: slug, line: i + 1 });
      }
      return { count: items.length, items: items };
    }
    
    var PROMPT_KINDS = {
      coding: {
        zh: { role: '你是一位注重工程质量的资深软件工程师。', task: '请完成下面的开发任务，并解释关键取舍。' },
        en: { role: 'You are a senior software engineer who cares about engineering quality.', task: 'Complete the development task below and explain the key trade-offs.' }
      },
      writing: {
        zh: { role: '你是一位表达克制、结构清晰的中文写作者。', task: '请根据目标完成下面的写作任务。' },
        en: { role: 'You are a concise, well-structured writer.', task: 'Complete the writing task below based on the goal.' }
      },
      analysis: {
        zh: { role: '你是一位严谨的分析师，区分事实、假设与结论。', task: '请分析下面的问题，给出有依据的判断。' },
        en: { role: 'You are a rigorous analyst who separates facts, assumptions and conclusions.', task: 'Analyze the question below and give an evidence-based judgment.' }
      },
      translation: {
        zh: { role: '你是一位熟悉中英技术语境的专业译者。', task: '请翻译下面的内容，保持术语准确、语气自然。' },
        en: { role: 'You are a professional translator fluent in technical Chinese and English.', task: 'Translate the content below with accurate terminology and natural tone.' }
      }
    };
    
    var PROMPT_TONES = {
      neutral: { zh: '中立、客观', en: 'neutral and objective' },
      friendly: { zh: '友好、易懂', en: 'friendly and approachable' },
      rigorous: { zh: '严谨、精确', en: 'rigorous and precise' },
      concise: { zh: '简洁、直接', en: 'concise and direct' }
    };
    
    var PROMPT_FORMATS = {
      markdown: { zh: 'Markdown 小标题 + 要点列表', en: 'Markdown headings + bullet points' },
      bullets: { zh: '纯要点列表', en: 'plain bullet list' },
      table: { zh: 'Markdown 对比表格', en: 'Markdown comparison table' },
      json: { zh: '合法 JSON（字段清晰）', en: 'valid JSON with clear keys' },
      plain: { zh: '纯文本段落', en: 'plain text paragraphs' }
    };
    
    function buildPromptDraft(opts) {
      var o = opts || {};
      var kind = PROMPT_KINDS[o.kind] ? o.kind : 'writing';
      var tone = PROMPT_TONES[o.tone] ? o.tone : 'neutral';
      var fmt = PROMPT_FORMATS[o.format] ? o.format : 'markdown';
      var lang = o.promptLang === 'en' ? 'en' : 'zh';
      var outLang = o.outputLang === 'en' ? 'en' : 'zh';
      var k = PROMPT_KINDS[kind][lang];
      var goal = String(o.goal || '').trim();
      var context = String(o.context || '').trim();
      var constraints = String(o.constraints || '').trim();
      var lines = [];
      lines.push(lang === 'en' ? '# Role' : '# 角色');
      lines.push(k.role);
      lines.push('');
      lines.push(lang === 'en' ? '# Task' : '# 任务');
      lines.push(k.task);
      lines.push(goal ? goal : (lang === 'en' ? '(describe the concrete goal here)' : '（在这里写清具体目标）'));
      if (context) {
        lines.push('');
        lines.push(lang === 'en' ? '# Context' : '# 背景信息');
        lines.push(context);
      }
      lines.push('');
      lines.push(lang === 'en' ? '# Constraints' : '# 约束');
      lines.push('- ' + (lang === 'en' ? 'Tone: ' : '语气：') + PROMPT_TONES[tone][lang]);
      if (constraints) {
        constraints.split(/\r?\n/).forEach(function (c) {
          var t = c.trim();
          if (t) lines.push('- ' + t);
        });
      }
      lines.push('- ' + (lang === 'en' ? 'Do not fabricate facts; state uncertainty explicitly.' : '不要编造事实；不确定的地方请明确说明。'));
      lines.push('');
      lines.push(lang === 'en' ? '# Output format' : '# 输出格式');
      lines.push('- ' + PROMPT_FORMATS[fmt][lang]);
      lines.push('- ' + (lang === 'en' ? 'Respond in ' : '使用') + (outLang === 'en' ? 'English' : '简体中文') + (lang === 'en' ? '.' : '。'));
      return lines.join('\n');
    }
    return { PLUGIN_STATE_KEY: PLUGIN_STATE_KEY, PLUGIN_SCHEMA: PLUGIN_SCHEMA, PLUGIN_ID_PATTERN: PLUGIN_ID_PATTERN, PLUGIN_CATEGORIES: PLUGIN_CATEGORIES, PLUGIN_PERMISSIONS: PLUGIN_PERMISSIONS, normalizePluginState: normalizePluginState, emptyPluginState: emptyPluginState, isPluginInstalled: isPluginInstalled, isPluginEnabled: isPluginEnabled, installPlugin: installPlugin, uninstallPlugin: uninstallPlugin, setPluginEnabled: setPluginEnabled, listInstalledIds: listInstalledIds, summarizeCatalog: summarizeCatalog, filterCatalog: filterCatalog, validatePluginManifest: validatePluginManifest, estimateTokens: estimateTokens, analyzeJson: analyzeJson, extractMarkdownOutline: extractMarkdownOutline, buildPromptDraft: buildPromptDraft };
  })();
  // ---- module: modules/market/sample-plugins.mjs ----
  __nsReg["modules/market/sample-plugins.mjs"] = (function () {
    var __m = __req("modules/market/logic.mjs"); var estimateTokens = __m.estimateTokens, analyzeJson = __m.analyzeJson, extractMarkdownOutline = __m.extractMarkdownOutline, buildPromptDraft = __m.buildPromptDraft;
    /**
     * Ollamax Plugin Market — built-in engine slots, runnable browser-sandbox sample plugins
     * and honest roadmap entries. All UI is built via ctx.h (createElement + textContent).
     */
    
    const MARKET_PLUGINS = [
      {
        schema: 'ollamax-plugin-manifest/v1',
        id: 'engine-webllm',
        status: 'builtin',
        category: 'engine',
        version: '1.0.0',
        author: 'Ollamax',
        icon: 'GPU',
        accent: 'amber',
        runtime: 'builtin',
        permissions: ['local-only'],
        nameZh: 'WebGPU 显卡引擎',
        nameEn: 'WebGPU engine',
        descZh: '浏览器直跑 Qwen3 三规格，权重默认从魔搭 ModelScope 拉取并缓存在本机；免安装，打开即用。',
        descEn: 'Runs Qwen3 sizes directly on your GPU, fetching weights from ModelScope and caching them locally. Zero install.',
        tags: [{ zh: '内置', en: 'built-in' }, { zh: 'WebLLM', en: 'WebLLM' }, { zh: '魔搭权重', en: 'ModelScope' }],
        href: 'playground.html?engine=webllm&fs=1',
        linkZh: '打开试玩页',
        linkEn: 'Open playground'
      },
      {
        schema: 'ollamax-plugin-manifest/v1',
        id: 'engine-localhttp',
        status: 'builtin',
        category: 'engine',
        version: '1.0.0',
        author: 'Ollamax',
        icon: 'API',
        accent: 'blue',
        runtime: 'builtin',
        permissions: ['local-only'],
        nameZh: '本地 OpenAI 端点',
        nameEn: 'Local OpenAI endpoint',
        descZh: '直连本机 Ollama / Ollamax / vLLM / LM Studio 的 /v1 流式接口，浏览器只做客户端，数据不出局域网。',
        descEn: 'Streams from local Ollama / Ollamax / vLLM / LM Studio /v1 endpoints. The browser is a pure client; data stays on your LAN.',
        tags: [{ zh: '内置', en: 'built-in' }, { zh: '热插拔', en: 'hot-plug' }, { zh: 'SSE', en: 'SSE' }],
        href: 'playground.html?engine=localhttp',
        linkZh: '打开试玩页',
        linkEn: 'Open playground'
      },
      {
        schema: 'ollamax-plugin-manifest/v1',
        id: 'engine-builtin-ai',
        status: 'builtin',
        category: 'engine',
        version: '1.0.0',
        author: 'Ollamax',
        icon: 'NANO',
        accent: 'green',
        runtime: 'builtin',
        permissions: ['local-only'],
        nameZh: 'Chrome 内置 AI',
        nameEn: 'Chrome Built-in AI',
        descZh: '调用浏览器自带的 LanguageModel Prompt API，权重由系统托管、页面零下载。',
        descEn: 'Uses the browser-provided LanguageModel Prompt API with system-managed weights and zero page downloads.',
        tags: [{ zh: '内置', en: 'built-in' }, { zh: '系统级', en: 'system' }],
        href: 'playground.html?engine=builtin&fs=1',
        linkZh: '打开试玩页',
        linkEn: 'Open playground'
      },
      {
        schema: 'ollamax-plugin-manifest/v1',
        id: 'token-meter',
        status: 'runnable',
        category: 'tool',
        version: '1.0.0',
        author: 'Ollamax Labs',
        icon: 'TXT',
        accent: 'blue',
        runtime: 'browser-sandbox',
        permissions: ['none'],
        nameZh: 'Token 估算器',
        nameEn: 'Token Meter',
        descZh: '实时统计字符、中文字数、英文词数，并按公开启发式估算 Token 数量，帮你判断上下文是否超限。',
        descEn: 'Live character, CJK and Latin word counts with a transparent token heuristic to sanity-check context budgets.',
        tags: [{ zh: '示例插件', en: 'sample' }, { zh: '上下文', en: 'context' }],
        run: function (ctx) {
          var h = ctx.h;
          var wrap = h('div', 'mkt-plug mkt-plug-token');
          wrap.appendChild(h('p', 'mkt-plug-lead', ctx.t('粘贴一段提示词或文档，实时查看字符与 Token 估算。启发式：中文 1 字 ≈ 1 token，其余字符每 4 个 ≈ 1 token；真实值以具体模型 tokenizer 为准。', 'Paste a prompt or document to see live character and token estimates. Heuristic: 1 token per CJK char, 1 token per 4 other chars; exact counts depend on the model tokenizer.')));
          var ta = h('textarea', 'mkt-input mkt-textarea');
          ta.rows = 5;
          ta.setAttribute('data-ph-zh', '在这里输入或粘贴文本…');
          ta.setAttribute('data-ph-en', 'Type or paste text here…');
          ta.setAttribute('placeholder', ctx.t('在这里输入或粘贴文本…', 'Type or paste text here…'));
          ta.setAttribute('data-nolang', '');
          wrap.appendChild(ta);
          var actions = h('div', 'mkt-plug-actions');
          var sampleBtn = h('button', 'mkt-mini-btn', ctx.t('填入示例', 'Insert sample'));
          sampleBtn.type = 'button';
          var clearBtn = h('button', 'mkt-mini-btn', ctx.t('清空', 'Clear'));
          clearBtn.type = 'button';
          actions.appendChild(sampleBtn); actions.appendChild(clearBtn);
          wrap.appendChild(actions);
    
          var grid = h('div', 'mkt-stat-grid mkt-stat-grid-4');
          var cells = [
            ['chars', ctx.t('字符数', 'Characters')],
            ['cjk', ctx.t('中文字符', 'CJK chars')],
            ['words', ctx.t('英文词数', 'Latin words')],
            ['tokens', ctx.t('估算 Token', 'Approx. tokens')]
          ];
          var vals = {};
          cells.forEach(function (c) {
            var cell = h('div', 'mkt-stat-cell');
            var strong = h('strong', 'mkt-stat-num', '0');
            strong.setAttribute('data-stat', c[0]);
            cell.appendChild(strong);
            cell.appendChild(h('span', 'mkt-stat-lbl', c[1]));
            grid.appendChild(cell);
            vals[c[0]] = strong;
          });
          wrap.appendChild(grid);
          var hint = h('p', 'mkt-plug-foot', '');
          wrap.appendChild(hint);
    
          function update() {
            var r = estimateTokens(ta.value);
            vals.chars.textContent = String(r.chars);
            vals.cjk.textContent = String(r.cjkChars);
            vals.words.textContent = String(r.latinWords);
            vals.tokens.textContent = String(r.approxTokens);
            hint.textContent = r.approxTokens > 4096
              ? ctx.t('已超过 4096 token 的常见演示上下文，建议拆分或精简。', 'Above a common 4096-token demo window — consider splitting or trimming.')
              : ctx.t('本地计算，文本不会离开这个页面。', 'Computed locally; your text never leaves this page.');
          }
          ta.addEventListener('input', update);
          sampleBtn.addEventListener('click', function () {
            ta.value = '万物皆插件。Everything is a plugin — Ollamax turns llama.cpp into a hot-pluggable engine slot, so local inference stays yours.';
            update();
          });
          clearBtn.addEventListener('click', function () { ta.value = ''; update(); });
          update();
          return wrap;
        }
      },
      {
        schema: 'ollamax-plugin-manifest/v1',
        id: 'json-doctor',
        status: 'runnable',
        category: 'tool',
        version: '1.0.0',
        author: 'Ollamax Labs',
        icon: '{}',
        accent: 'green',
        runtime: 'browser-sandbox',
        permissions: ['clipboard'],
        nameZh: 'JSON 诊断医生',
        nameEn: 'JSON Doctor',
        descZh: '校验 JSON 语法、精确定位出错行列、统计键/数组/嵌套深度，并一键格式化或压缩。',
        descEn: 'Validates JSON, pinpoints syntax errors by line and column, counts keys/arrays/depth, and pretty-prints or minifies.',
        tags: [{ zh: '示例插件', en: 'sample' }, { zh: '开发工具', en: 'dev tool' }],
        run: function (ctx) {
          var h = ctx.h;
          var wrap = h('div', 'mkt-plug mkt-plug-json');
          wrap.appendChild(h('p', 'mkt-plug-lead', ctx.t('粘贴 JSON，点击「诊断」查看语法定位与结构统计；全程本地解析。', 'Paste JSON and press Diagnose for syntax location and structural stats. Parsing stays local.')));
          var ta = h('textarea', 'mkt-input mkt-textarea mkt-mono');
          ta.rows = 6;
          ta.setAttribute('data-nolang', '');
          ta.setAttribute('spellcheck', 'false');
          ta.setAttribute('data-ph-zh', '{"plugins": ["token-meter", "json-doctor"]}');
          ta.setAttribute('data-ph-en', '{"plugins": ["token-meter", "json-doctor"]}');
          ta.setAttribute('placeholder', '{"plugins": ["token-meter", "json-doctor"]}');
          wrap.appendChild(ta);
          var actions = h('div', 'mkt-plug-actions');
          var diagBtn = h('button', 'mkt-btn-primary', ctx.t('诊断 JSON', 'Diagnose JSON'));
          diagBtn.type = 'button';
          var sampleBtn = h('button', 'mkt-mini-btn', ctx.t('填入示例', 'Insert sample'));
          sampleBtn.type = 'button';
          var copyBtn = h('button', 'mkt-mini-btn', ctx.t('复制格式化结果', 'Copy formatted'));
          copyBtn.type = 'button';
          copyBtn.disabled = true;
          actions.appendChild(diagBtn); actions.appendChild(sampleBtn); actions.appendChild(copyBtn);
          wrap.appendChild(actions);
    
          var status = h('p', 'mkt-status-line', ctx.t('等待诊断…', 'Waiting for input…'));
          wrap.appendChild(status);
          var stats = h('div', 'mkt-stat-grid mkt-stat-grid-4');
          var fields = [
            ['keys', ctx.t('键总数', 'Keys')],
            ['arrays', ctx.t('数组数', 'Arrays')],
            ['depth', ctx.t('最大深度', 'Max depth')],
            ['bytes', ctx.t('UTF-8 字节', 'UTF-8 bytes')]
          ];
          var vals = {};
          fields.forEach(function (f) {
            var cell = h('div', 'mkt-stat-cell');
            var strong = h('strong', 'mkt-stat-num', '—');
            strong.setAttribute('data-jstat', f[0]);
            cell.appendChild(strong); cell.appendChild(h('span', 'mkt-stat-lbl', f[1]));
            stats.appendChild(cell); vals[f[0]] = strong;
          });
          wrap.appendChild(stats);
          var out = h('pre', 'mkt-output mkt-mono');
          out.hidden = true;
          wrap.appendChild(out);
          var lastPretty = '';
    
          function run() {
            var r = analyzeJson(ta.value);
            out.hidden = true;
            lastPretty = '';
            copyBtn.disabled = true;
            if (r.code === 'empty') {
              status.textContent = ctx.t('请输入 JSON 内容。', 'Please enter JSON content.');
              status.className = 'mkt-status-line is-warn';
              fields.forEach(function (f) { vals[f[0]].textContent = '—'; });
              return;
            }
            if (r.ok) {
              status.textContent = ctx.t('合法 JSON ✓', 'Valid JSON ✓');
              status.className = 'mkt-status-line is-ok';
              fields.forEach(function (f) { vals[f[0]].textContent = String(r.stats[f[0]]); });
              lastPretty = r.pretty;
              out.textContent = r.pretty;
              out.hidden = false;
              copyBtn.disabled = false;
            } else {
              status.textContent = ctx.t('语法错误', 'Syntax error') + (r.error.line ? ' · ' + ctx.t('第 ', 'line ') + r.error.line + ctx.t(' 行，第 ', ', column ') + r.error.column + ctx.t(' 列', '') : '') + ' — ' + r.error.message;
              status.className = 'mkt-status-line is-err';
              fields.forEach(function (f) { vals[f[0]].textContent = '—'; });
            }
          }
          diagBtn.addEventListener('click', run);
          ta.addEventListener('input', function () {
            status.textContent = ctx.t('输入已变化，点击「诊断 JSON」重新检查。', 'Input changed — press Diagnose JSON to re-check.');
            status.className = 'mkt-status-line';
          });
          sampleBtn.addEventListener('click', function () {
            ta.value = '{\n  "name": "ollamax",\n  "plugins": ["token-meter", "json-doctor"],\n  "meta": { "beta": 2, "nested": [1, 2, 3] }\n}';
            run();
          });
          copyBtn.addEventListener('click', function () {
            if (lastPretty) ctx.copy(lastPretty);
          });
          return wrap;
        }
      },
      {
        schema: 'ollamax-plugin-manifest/v1',
        id: 'md-outline',
        status: 'runnable',
        category: 'tool',
        version: '1.0.0',
        author: 'Ollamax Labs',
        icon: 'MD',
        accent: 'violet',
        runtime: 'browser-sandbox',
        permissions: ['clipboard'],
        nameZh: 'Markdown 大纲提取',
        nameEn: 'Markdown Outline',
        descZh: '忽略代码块，实时提取 Markdown 标题大纲与锚点，支持一键复制，适合整理长文与文档目录。',
        descEn: 'Ignores fenced code blocks and extracts a live heading outline with anchors; copy it in one click.',
        tags: [{ zh: '示例插件', en: 'sample' }, { zh: 'Markdown', en: 'Markdown' }],
        run: function (ctx) {
          var h = ctx.h;
          var wrap = h('div', 'mkt-plug mkt-plug-md');
          wrap.appendChild(h('p', 'mkt-plug-lead', ctx.t('粘贴 Markdown，下方实时生成目录大纲（代码块里的 # 不会被误判）。', 'Paste Markdown to build a live outline; hashes inside fenced code blocks are ignored.')));
          var ta = h('textarea', 'mkt-input mkt-textarea mkt-mono');
          ta.rows = 5;
          ta.setAttribute('data-nolang', '');
          ta.setAttribute('spellcheck', 'false');
          ta.value = ctx.lang === 'en'
            ? '# Ollamax Plugin Market\n\n## Everything is a plugin\n\n### Engine slots\n\n```bash\n# not a heading\nollamax run\n```\n\n## Quick start\n\n### Install a plugin\n'
            : '# Ollamax 插件市场\n\n## 一切皆插件\n\n### 引擎插槽\n\n```bash\n# 这不是标题\nollamax run\n```\n\n## 快速开始\n\n### 安装插件\n';
          wrap.appendChild(ta);
          var bar = h('div', 'mkt-plug-actions');
          var count = h('span', 'mkt-line-count', '');
          var copyBtn = h('button', 'mkt-mini-btn', ctx.t('复制大纲', 'Copy outline'));
          copyBtn.type = 'button';
          bar.appendChild(count); bar.appendChild(copyBtn);
          wrap.appendChild(bar);
          var list = h('ul', 'mkt-outline-list');
          wrap.appendChild(list);
    
          function outlineText(items) {
            return items.map(function (it) { return '  '.repeat(it.level - 1) + '- [' + it.text + '](#' + it.slug + ')'; }).join('\n');
          }
          function update() {
            var r = extractMarkdownOutline(ta.value);
            while (list.firstChild) list.removeChild(list.firstChild);
            if (!r.count) {
              var empty = h('li', 'mkt-outline-empty', ctx.t('没有找到标题，试试 # 一级标题。', 'No headings found — try a # heading.'));
              list.appendChild(empty);
            } else {
              r.items.forEach(function (it) {
                var li = h('li', 'mkt-outline-item mkt-outline-l' + it.level);
                li.appendChild(h('span', 'mkt-outline-lv mono', 'H' + it.level));
                li.appendChild(h('span', 'mkt-outline-txt', it.text));
                li.appendChild(h('code', 'mkt-outline-slug mono', '#' + it.slug));
                list.appendChild(li);
              });
            }
            count.textContent = ctx.t('共 ' + r.count + ' 个标题', r.count + ' heading' + (r.count === 1 ? '' : 's'));
            copyBtn.disabled = r.count === 0;
            copyBtn.onclick = function () { if (r.count) ctx.copy(outlineText(r.items)); };
          }
          ta.addEventListener('input', update);
          update();
          return wrap;
        }
      },
      {
        schema: 'ollamax-plugin-manifest/v1',
        id: 'prompt-studio',
        status: 'runnable',
        category: 'prompt',
        version: '1.0.0',
        author: 'Ollamax Labs',
        icon: 'PR',
        accent: 'amber',
        runtime: 'browser-sandbox',
        permissions: ['clipboard'],
        nameZh: '提示词模板工坊',
        nameEn: 'Prompt Studio',
        descZh: '按任务类型、语气与输出格式拼装结构化提示词模板，减少遗漏约束，生成结果可直接复制到试玩页。',
        descEn: 'Compose structured prompt templates by task, tone and output format, then copy them straight into the playground.',
        tags: [{ zh: '示例插件', en: 'sample' }, { zh: '提示词', en: 'prompt' }],
        run: function (ctx) {
          var h = ctx.h;
          var wrap = h('div', 'mkt-plug mkt-plug-prompt');
          wrap.appendChild(h('p', 'mkt-plug-lead', ctx.t('选择任务类型与输出格式，填写目标，实时生成结构化提示词。', 'Pick a task and output format, describe the goal, and get a structured prompt live.')));
          var form = h('div', 'mkt-form-grid');
          function field(labelZh, labelEn, control) {
            var lab = h('label', 'mkt-field');
            lab.appendChild(h('span', 'mkt-field-lbl', ctx.t(labelZh, labelEn)));
            lab.appendChild(control);
            form.appendChild(lab);
          }
          function select(opts) {
            var s = h('select', 'mkt-select');
            opts.forEach(function (o) {
              var op = h('option', null, ctx.t(o[1], o[2]));
              op.value = o[0];
              s.appendChild(op);
            });
            return s;
          }
          var kindSel = select([['coding', '编程开发', 'Coding'], ['writing', '写作', 'Writing'], ['analysis', '分析', 'Analysis'], ['translation', '翻译', 'Translation']]);
          var toneSel = select([['neutral', '中立客观', 'Neutral'], ['friendly', '友好易懂', 'Friendly'], ['rigorous', '严谨精确', 'Rigorous'], ['concise', '简洁直接', 'Concise']]);
          var fmtSel = select([['markdown', 'Markdown 要点', 'Markdown bullets'], ['bullets', '纯要点列表', 'Bullet list'], ['table', '对比表格', 'Comparison table'], ['json', 'JSON', 'JSON'], ['plain', '纯文本', 'Plain text']]);
          var outSel = select([['zh', '简体中文', 'Simplified Chinese'], ['en', 'English', 'English']]);
          field('任务类型', 'Task', kindSel);
          field('语气', 'Tone', toneSel);
          field('输出格式', 'Format', fmtSel);
          field('回复语言', 'Output language', outSel);
          wrap.appendChild(form);
    
          var goal = h('textarea', 'mkt-input mkt-textarea');
          goal.rows = 2;
          goal.setAttribute('data-ph-zh', '目标，例如：给一个 Go HTTP 服务写优雅关闭逻辑');
          goal.setAttribute('data-ph-en', 'Goal, e.g. write graceful shutdown for a Go HTTP server');
          goal.setAttribute('placeholder', ctx.t('目标，例如：给一个 Go HTTP 服务写优雅关闭逻辑', 'Goal, e.g. write graceful shutdown for a Go HTTP server'));
          goal.setAttribute('data-nolang', '');
          wrap.appendChild(goal);
          var extra = h('textarea', 'mkt-input mkt-textarea');
          extra.rows = 2;
          extra.setAttribute('data-ph-zh', '补充约束（可选，每行一条）：不要引入第三方依赖 …');
          extra.setAttribute('data-ph-en', 'Extra constraints (optional, one per line): no third-party deps …');
          extra.setAttribute('placeholder', ctx.t('补充约束（可选，每行一条）：不要引入第三方依赖 …', 'Extra constraints (optional, one per line): no third-party deps …'));
          extra.setAttribute('data-nolang', '');
          wrap.appendChild(extra);
    
          var out = h('pre', 'mkt-output mkt-mono');
          wrap.appendChild(out);
          var bar = h('div', 'mkt-plug-actions');
          var copyBtn = h('button', 'mkt-btn-primary', ctx.t('复制提示词', 'Copy prompt'));
          copyBtn.type = 'button';
          bar.appendChild(copyBtn);
          wrap.appendChild(bar);
    
          function update() {
            var txt = buildPromptDraft({
              kind: kindSel.value,
              tone: toneSel.value,
              format: fmtSel.value,
              outputLang: outSel.value,
              promptLang: ctx.lang,
              goal: goal.value,
              constraints: extra.value
            });
            out.textContent = txt;
            copyBtn.onclick = function () { ctx.copy(txt); };
          }
          [kindSel, toneSel, fmtSel, outSel].forEach(function (s) { s.addEventListener('change', update); });
          [goal, extra].forEach(function (t) { t.addEventListener('input', update); });
          update();
          return wrap;
        }
      },
      {
        schema: 'ollamax-plugin-manifest/v1',
        id: 'paper-theme',
        status: 'runnable',
        category: 'theme',
        version: '1.0.0',
        author: 'Ollamax Labs',
        icon: 'PAPER',
        accent: 'rose',
        runtime: 'browser-sandbox',
        permissions: ['none'],
        nameZh: '护眼纸感主题',
        nameEn: 'Paper Theme',
        descZh: '把整站配色切换成温暖的手稿纸感（米白纸面 + 琥珀墨色），适合长时间阅读；停用或卸载后立即恢复默认。',
        descEn: 'Switches the whole site to a warm manuscript-paper palette (cream paper + amber ink) for long reading; disabling or uninstalling restores the default instantly.',
        tags: [{ zh: '示例插件', en: 'sample' }, { zh: '主题', en: 'theme' }, { zh: '全站生效', en: 'site-wide' }],
        run: function (ctx) {
          var h = ctx.h;
          var wrap = h('div', 'mkt-plug mkt-plug-paper');
          wrap.appendChild(h('p', 'mkt-plug-lead', ctx.t('这是真正会改变官网配色的插件：启用后全站（所有页面）都会换上纸感主题，停用/卸载立即还原。', 'This plugin genuinely repaints the whole site: once enabled every page switches to the paper palette, and disabling or uninstalling restores the default instantly.')));
          var swatch = h('div', 'mkt-paper-swatch');
          ['#f6efdf', '#efe3c8', '#b4651a', '#2b2115'].forEach(function (c) {
            var chip = h('span', 'mkt-paper-chip');
            chip.style.background = c;
            swatch.appendChild(chip);
          });
          wrap.appendChild(swatch);
          var stateLine = h('p', 'mkt-status-line');
          wrap.appendChild(stateLine);
          var btn = h('button', 'mkt-btn-primary');
          btn.type = 'button';
          wrap.appendChild(btn);
          function sync() {
            var on = ctx.isPaperThemeOn();
            stateLine.textContent = on
              ? ctx.t('纸感主题已启用 · 全站生效中', 'Paper theme enabled · active site-wide')
              : ctx.t('纸感主题未启用', 'Paper theme is not active');
            stateLine.className = 'mkt-status-line ' + (on ? 'is-ok' : '');
            btn.textContent = on ? ctx.t('停用纸感主题', 'Disable paper theme') : ctx.t('启用全站纸感主题', 'Enable site-wide paper theme');
          }
          btn.addEventListener('click', function () {
            ctx.togglePaperTheme();
            sync();
          });
          sync();
          return wrap;
        }
      },
      {
        schema: 'ollamax-plugin-manifest/v1',
        id: 'mcp-bridge',
        status: 'roadmap',
        category: 'agent',
        version: '0.1.0',
        author: 'Ollamax',
        icon: 'MCP',
        accent: 'blue',
        runtime: 'desktop-roadmap',
        permissions: ['local-only'],
        nameZh: 'MCP 工具桥',
        nameEn: 'MCP Bridge',
        descZh: '把本地 MCP 工具服务器接入 Ollamax 聊天与 Agent 轨迹，所有工具调用在本机完成。',
        descEn: 'Connects local MCP tool servers into Ollamax chat and agent traces, with every tool call executed on your machine.',
        tags: [{ zh: '路线图', en: 'roadmap' }, { zh: 'MCP', en: 'MCP' }],
        noteZh: '桌面端插件系统落地后开放',
        noteEn: 'Opens with the desktop plugin system'
      },
      {
        schema: 'ollamax-plugin-manifest/v1',
        id: 'skill-packs',
        status: 'roadmap',
        category: 'prompt',
        version: '0.1.0',
        author: 'Ollamax',
        icon: 'SKL',
        accent: 'amber',
        runtime: 'desktop-roadmap',
        permissions: ['local-only'],
        nameZh: 'Skills 技能包',
        nameEn: 'Skill Packs',
        descZh: '把常用提示词、工作流与校验脚本打包成可分享的技能包，一键装卸到 Ollamax 工作台。',
        descEn: 'Pack reusable prompts, workflows and checking scripts into shareable skill packs installable into the Ollamax workbench.',
        tags: [{ zh: '路线图', en: 'roadmap' }, { zh: 'Skills', en: 'Skills' }],
        noteZh: '桌面端插件系统落地后开放',
        noteEn: 'Opens with the desktop plugin system'
      },
      {
        schema: 'ollamax-plugin-manifest/v1',
        id: 'agent-runtime',
        status: 'roadmap',
        category: 'agent',
        version: '0.1.0',
        author: 'Ollamax',
        icon: 'AGT',
        accent: 'violet',
        runtime: 'desktop-roadmap',
        permissions: ['local-only'],
        nameZh: 'Agent 任务编排',
        nameEn: 'Agent Runtime',
        descZh: '把模型、工具与文件系统权限拆成可替换插件，按轨迹回放与审计每一步决策。',
        descEn: 'Turns models, tools and filesystem permissions into replaceable plugins with replayable, auditable agent traces.',
        tags: [{ zh: '路线图', en: 'roadmap' }, { zh: 'Agent', en: 'Agent' }],
        noteZh: '桌面端插件系统落地后开放',
        noteEn: 'Opens with the desktop plugin system'
      }
    ];
    
    const MANIFEST_TEMPLATE = JSON.stringify({
      schema: 'ollamax-plugin-manifest/v1',
      id: 'my-first-plugin',
      version: '1.0.0',
      status: 'runnable',
      category: 'tool',
      runtime: 'browser-sandbox',
      nameZh: '我的第一个插件',
      nameEn: 'My First Plugin',
      descZh: '一句话说明它能做什么。',
      descEn: 'One sentence about what it does.',
      author: 'your-name',
      permissions: ['none'],
      entry: 'run(ctx)'
    }, null, 2);
    return { MARKET_PLUGINS: MARKET_PLUGINS, MANIFEST_TEMPLATE: MANIFEST_TEMPLATE };
  })();
  window.OllamaxMarket = {
    PLUGIN_STATE_KEY: __req("modules/market/logic.mjs").PLUGIN_STATE_KEY,
    PLUGIN_SCHEMA: __req("modules/market/logic.mjs").PLUGIN_SCHEMA,
    PLUGIN_ID_PATTERN: __req("modules/market/logic.mjs").PLUGIN_ID_PATTERN,
    PLUGIN_CATEGORIES: __req("modules/market/logic.mjs").PLUGIN_CATEGORIES,
    PLUGIN_PERMISSIONS: __req("modules/market/logic.mjs").PLUGIN_PERMISSIONS,
    normalizePluginState: __req("modules/market/logic.mjs").normalizePluginState,
    emptyPluginState: __req("modules/market/logic.mjs").emptyPluginState,
    isPluginInstalled: __req("modules/market/logic.mjs").isPluginInstalled,
    isPluginEnabled: __req("modules/market/logic.mjs").isPluginEnabled,
    installPlugin: __req("modules/market/logic.mjs").installPlugin,
    uninstallPlugin: __req("modules/market/logic.mjs").uninstallPlugin,
    setPluginEnabled: __req("modules/market/logic.mjs").setPluginEnabled,
    listInstalledIds: __req("modules/market/logic.mjs").listInstalledIds,
    summarizeCatalog: __req("modules/market/logic.mjs").summarizeCatalog,
    filterCatalog: __req("modules/market/logic.mjs").filterCatalog,
    validatePluginManifest: __req("modules/market/logic.mjs").validatePluginManifest,
    estimateTokens: __req("modules/market/logic.mjs").estimateTokens,
    analyzeJson: __req("modules/market/logic.mjs").analyzeJson,
    extractMarkdownOutline: __req("modules/market/logic.mjs").extractMarkdownOutline,
    buildPromptDraft: __req("modules/market/logic.mjs").buildPromptDraft,
    MARKET_PLUGINS: __req("modules/market/sample-plugins.mjs").MARKET_PLUGINS,
    MANIFEST_TEMPLATE: __req("modules/market/sample-plugins.mjs").MANIFEST_TEMPLATE
  };
})();
;
/* Ollamax Plugin Market page controller (ES5-style, createElement/textContent only, zero HTML injection) */
(function () {
  'use strict';
  var NS = window.OllamaxMarket;
  var root = document.documentElement;
  var grid = document.getElementById('mktGrid');
  if (!NS || !grid) return;

  var PLUGINS = NS.MARKET_PLUGINS || [];
  var BY_ID = {};
  PLUGINS.forEach(function (p) { BY_ID[p.id] = p; });
  var STORE_KEY = NS.PLUGIN_STATE_KEY;
  var PAPER_ID = 'paper-theme';

  function currentLang() {
    if (window.OllamaxI18n && window.OllamaxI18n.lang) return window.OllamaxI18n.lang;
    return root.getAttribute('data-lang') === 'en' ? 'en' : 'zh';
  }
  function t(zh, en) { return currentLang() === 'zh' ? zh : en; }

  function loadState() {
    var raw = null;
    try { raw = localStorage.getItem(STORE_KEY); } catch (e) {}
    return NS.normalizePluginState(raw);
  }
  var state = loadState();
  var ui = { query: '', category: 'all', onlyInstalled: false, sort: 'featured', activeId: null };
  var resetArmed = false;
  var resetTimer = null;
  var toastTimer = null;
  var mounted = null;

  function persist() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) {}
    applyPaperTheme();
  }

  function isInstalled(p) {
    if (!p) return false;
    if (p.status === 'builtin') return true;
    if (p.status === 'roadmap') return false;
    return NS.isPluginInstalled(state, p.id);
  }
  function isEnabled(p) {
    if (!p) return false;
    if (p.status === 'builtin') return true;
    if (p.status !== 'runnable') return false;
    return NS.isPluginEnabled(state, p.id);
  }
  function isPaperOn() {
    var p = BY_ID[PAPER_ID];
    return !!(p && isInstalled(p) && isEnabled(p));
  }
  function applyPaperTheme() {
    if (isPaperOn()) root.setAttribute('data-plugin-theme', 'paper');
    else root.removeAttribute('data-plugin-theme');
  }

  function h(tag, cls, text) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined && text !== null) el.textContent = String(text);
    return el;
  }
  function clear(node) {
    while (node && node.firstChild) node.removeChild(node.firstChild);
  }
  function toast(msg) {
    var el = document.getElementById('mktToast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('is-on');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('is-on'); }, 2200);
  }

  /* ---------- labels ---------- */
  function statusLabel(p) {
    if (p.status === 'builtin') return t('内置', 'Built-in');
    if (p.status === 'runnable') return t('可运行示例', 'Runnable sample');
    return t('规划中', 'Roadmap');
  }
  function categoryLabel(cat) {
    var m = {
      engine: ['推理引擎', 'Engine'],
      prompt: ['提示词', 'Prompt'],
      tool: ['工具', 'Tool'],
      theme: ['主题', 'Theme'],
      agent: ['Agent', 'Agent']
    };
    var x = m[cat] || [cat, cat];
    return t(x[0], x[1]);
  }
  function permLabel(p) {
    var perms = p.permissions || [];
    if (perms.indexOf('clipboard') >= 0) return t('权限：仅按需剪贴板', 'Permissions: clipboard on demand');
    if (perms.indexOf('local-only') >= 0) return t('权限：仅本机数据', 'Permissions: local data only');
    return t('权限：无额外权限', 'Permissions: none');
  }
  function runtimeLabel(p) {
    if (p.status === 'roadmap') return t('桌面端规划', 'Desktop roadmap');
    if (p.status === 'builtin') return t('内置引擎', 'Built-in engine');
    return t('浏览器沙箱', 'Browser sandbox');
  }

  /* ---------- copy ---------- */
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
  function copyText(text) {
    var done = function (ok) {
      toast(ok ? t('已复制到剪贴板', 'Copied to clipboard') : t('复制失败，请手动选择文本复制', 'Copy failed — select the text and copy manually'));
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(legacyCopy(text)); });
    } else {
      done(legacyCopy(text));
    }
  }

  /* ---------- plugin actions ---------- */
  function installPlugin(id, opts) {
    var p = BY_ID[id];
    if (!p || p.status !== 'runnable') return false;
    state = NS.installPlugin(state, id, Date.now());
    persist();
    renderStats();
    if (!opts || opts.toast !== false) toast(t('已安装并启用 · 状态仅保存在本机', 'Installed and enabled · stored locally only'));
    return true;
  }
  function uninstallPlugin(id) {
    var p = BY_ID[id];
    if (!p || p.status !== 'runnable') return false;
    state = NS.uninstallPlugin(state, id);
    if (ui.activeId === id) ui.activeId = null;
    persist();
    renderStats();
    renderCatalog();
    renderInstalled();
    renderRunner();
    toast(t('已卸载并恢复默认', 'Uninstalled and restored defaults'));
    return true;
  }
  function setEnabled(id, on) {
    var p = BY_ID[id];
    if (!p || p.status !== 'runnable' || !isInstalled(p)) return false;
    state = NS.setPluginEnabled(state, id, !!on);
    persist();
    renderStats();
    renderCatalog();
    renderInstalled();
    renderRunner();
    toast(on ? t('已启用', 'Enabled') : t('已停用', 'Disabled'));
    return true;
  }
  function togglePaperTheme() {
    if (isPaperOn()) {
      setEnabled(PAPER_ID, false);
    } else {
      if (!isInstalled(BY_ID[PAPER_ID])) installPlugin(PAPER_ID, { toast: false });
      setEnabled(PAPER_ID, true);
    }
  }
  function openRunner(id) {
    var p = BY_ID[id];
    if (!p || p.status !== 'runnable' || !isInstalled(p)) return;
    ui.activeId = id;
    renderRunner();
    var panel = document.getElementById('mktRunnerPanel');
    if (panel && panel.scrollIntoView) {
      try { panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (e) { panel.scrollIntoView(false); }
    }
  }

  /* ---------- render: stats ---------- */
  function renderStats() {
    var host = document.getElementById('mktStats');
    if (!host) return;
    var s = NS.summarizeCatalog(PLUGINS, state);
    var cells = [
      ['total', String(s.total), t('插件总数', 'Total plugins')],
      ['installed', String(s.installed), t('已安装', 'Installed')],
      ['runnable', String(s.runnable), t('可运行示例', 'Runnable samples')],
      ['enabled', String(s.enabled), t('已启用', 'Enabled')]
    ];
    clear(host);
    cells.forEach(function (c) {
      var cell = h('div', 'mkt-stat-cell');
      cell.setAttribute('data-mkt-stat', c[0]);
      cell.appendChild(h('strong', 'mkt-stat-num', c[1]));
      cell.appendChild(h('span', 'mkt-stat-lbl', c[2]));
      host.appendChild(cell);
    });
  }

  /* ---------- render: catalog cards ---------- */
  function actionButton(label, cls, onClick, disabled) {
    var b = h('button', cls, label);
    b.type = 'button';
    if (disabled) b.disabled = true;
    else b.addEventListener('click', onClick);
    return b;
  }

  function buildCard(p) {
    var card = h('article', 'mkt-card accent-' + (p.accent || 'amber'));
    card.setAttribute('data-plugin-id', p.id);
    card.setAttribute('data-status', p.status);
    card.setAttribute('data-category', p.category);

    var top = h('div', 'mkt-card-top');
    var icon = h('span', 'mkt-card-icon mono', p.icon || 'PL');
    icon.setAttribute('aria-hidden', 'true');
    top.appendChild(icon);
    var badges = h('div', 'mkt-card-badges');
    badges.appendChild(h('span', 'mkt-badge mkt-badge-status is-' + p.status, statusLabel(p)));
    badges.appendChild(h('span', 'mkt-badge mkt-badge-cat', categoryLabel(p.category)));
    top.appendChild(badges);
    card.appendChild(top);

    card.appendChild(h('h3', 'mkt-card-name', t(p.nameZh, p.nameEn)));
    card.appendChild(h('p', 'mkt-card-desc', t(p.descZh, p.descEn)));

    if (p.status === 'roadmap' && (p.noteZh || p.noteEn)) {
      card.appendChild(h('p', 'mkt-card-note', t(p.noteZh, p.noteEn)));
    }

    var tags = h('div', 'mkt-card-tags');
    (p.tags || []).forEach(function (tag) {
      tags.appendChild(h('span', 'mkt-tag', t(tag.zh, tag.en)));
    });
    card.appendChild(tags);

    var meta = h('div', 'mkt-card-meta');
    meta.appendChild(h('span', 'mkt-card-runtime', runtimeLabel(p)));
    meta.appendChild(h('span', 'mkt-card-ver mono', 'v' + p.version));
    card.appendChild(meta);

    var foot = h('div', 'mkt-card-foot');
    foot.appendChild(h('span', 'mkt-card-perm', permLabel(p)));
    var acts = h('div', 'mkt-card-actions');

    if (p.status === 'builtin') {
      var a = h('a', 'mkt-btn-primary mkt-btn-link', t(p.linkZh || '打开试玩页', p.linkEn || 'Open playground') + ' ↗');
      a.href = p.href || 'playground.html';
      acts.appendChild(a);
    } else if (p.status === 'roadmap') {
      acts.appendChild(actionButton(t('规划中 · 暂未开放', 'Roadmap · not yet open'), 'mkt-btn-disabled', null, true));
    } else if (!isInstalled(p)) {
      acts.appendChild(actionButton(t('安装插件', 'Install'), 'mkt-btn-primary', function () {
        installPlugin(p.id);
        ui.activeId = p.id;
        renderCatalog();
        renderInstalled();
        renderRunner();
        var panel = document.getElementById('mktRunnerPanel');
        if (panel && panel.scrollIntoView) { try { panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (e) {} }
      }));
    } else {
      var runCls = ui.activeId === p.id ? 'mkt-btn-primary is-running' : 'mkt-btn-primary';
      acts.appendChild(actionButton(ui.activeId === p.id ? t('运行中', 'Running') : t('运行', 'Run'), runCls, function () {
        openRunner(p.id);
        renderCatalog();
      }));
      acts.appendChild(actionButton(t('卸载', 'Remove'), 'mkt-btn-mini', function () { uninstallPlugin(p.id); }));
    }
    foot.appendChild(acts);
    card.appendChild(foot);
    return card;
  }

  function renderCatalog() {
    if (!grid) return;
    var installedIds = NS.listInstalledIds(state);
    var filtered = NS.filterCatalog(PLUGINS, {
      query: ui.query,
      category: ui.category,
      onlyInstalled: ui.onlyInstalled,
      installedIds: installedIds,
      sort: ui.sort,
      lang: currentLang()
    });
    clear(grid);
    if (!filtered.length) {
      var empty = h('div', 'mkt-empty');
      empty.setAttribute('data-mkt-empty', 'true');
      empty.appendChild(h('p', 'mkt-empty-title', t('没有匹配的插件', 'No matching plugins')));
      empty.appendChild(h('p', 'mkt-empty-desc', t('换个关键词或切回「全部」，也可以清空搜索与筛选。', 'Try another keyword or switch back to All, or clear the filters.')));
      var clearBtn = actionButton(t('清空筛选', 'Clear filters'), 'mkt-mini-btn', function () {
        ui.query = ''; ui.category = 'all'; ui.onlyInstalled = false; ui.sort = 'featured';
        var s = document.getElementById('mktSearch'); if (s) s.value = '';
        var c = document.getElementById('mktOnlyInstalled'); if (c) c.checked = false;
        var so = document.getElementById('mktSort'); if (so) so.value = 'featured';
        syncFilterControls();
        renderCatalog();
      });
      empty.appendChild(clearBtn);
      grid.appendChild(empty);
      return;
    }
    filtered.forEach(function (p) { grid.appendChild(buildCard(p)); });
  }

  /* ---------- render: my plugins ---------- */
  function buildManagedRow(p) {
    var row = h('div', 'mkt-inst-row');
    row.setAttribute('data-mkt-installed', p.id);
    var icon = h('span', 'mkt-inst-icon mono', p.icon || 'PL');
    icon.setAttribute('aria-hidden', 'true');
    row.appendChild(icon);
    var info = h('div', 'mkt-inst-info');
    info.appendChild(h('strong', 'mkt-inst-name', t(p.nameZh, p.nameEn)));
    var sub = p.status === 'builtin'
      ? t('内置引擎 · 始终启用', 'Built-in engine · always on')
      : (isEnabled(p) ? t('已启用 · 状态保存在本机', 'Enabled · stored locally') : t('已停用', 'Disabled'));
    info.appendChild(h('span', 'mkt-inst-sub', sub));
    row.appendChild(info);
    var acts = h('div', 'mkt-inst-actions');
    if (p.status === 'builtin') {
      var a = h('a', 'mkt-btn-mini mkt-btn-link', t('打开 ↗', 'Open ↗'));
      a.href = p.href || 'playground.html';
      acts.appendChild(a);
    } else {
      var on = isEnabled(p);
      var tgl = actionButton(on ? t('停用', 'Disable') : t('启用', 'Enable'), 'mkt-mini-btn' + (on ? '' : ' is-accent'), function () { setEnabled(p.id, !on); });
      tgl.setAttribute('aria-pressed', on ? 'true' : 'false');
      acts.appendChild(tgl);
      acts.appendChild(actionButton(t('卸载', 'Remove'), 'mkt-btn-mini is-danger', function () { uninstallPlugin(p.id); }));
    }
    row.appendChild(acts);
    return row;
  }

  function renderInstalled() {
    var host = document.getElementById('mktInstalledList');
    if (!host) return;
    clear(host);
    var anyRunnable = false;
    PLUGINS.forEach(function (p) {
      if (p.status === 'builtin') { host.appendChild(buildManagedRow(p)); return; }
      if (p.status === 'runnable' && isInstalled(p)) { anyRunnable = true; host.appendChild(buildManagedRow(p)); }
    });
    if (!anyRunnable) {
      var empty = h('p', 'mkt-inst-empty', t('还没有安装示例插件。在上方目录点「安装插件」，安装状态会保存在这台设备的浏览器里，卸载后可立即还原。', 'No sample plugins installed yet. Press Install above — install state is kept in this browser on this device and fully restored on removal.'));
      host.appendChild(empty);
    }
  }

  /* ---------- render: runner ---------- */
  function disposeRunner() {
    if (mounted && typeof mounted === 'function') {
      try { mounted(); } catch (e) {}
    }
    mounted = null;
  }

  function createCtx() {
    return {
      lang: currentLang(),
      t: t,
      h: h,
      copy: copyText,
      isPaperThemeOn: isPaperOn,
      togglePaperTheme: togglePaperTheme
    };
  }

  function renderRunner() {
    var body = document.getElementById('mktRunnerBody');
    var titleEl = document.getElementById('mktRunnerHeading');
    var subEl = document.getElementById('mktRunnerSub');
    if (!body) return;
    disposeRunner();
    clear(body);
    var p = ui.activeId ? BY_ID[ui.activeId] : null;
    if (titleEl) titleEl.textContent = p ? t(p.nameZh, p.nameEn) : t('插件试玩台', 'Plugin sandbox runner');
    if (subEl) {
      subEl.textContent = p
        ? t('浏览器沙箱 · 本地运行 · 零上传', 'Browser sandbox · runs locally · zero upload')
        : t('安装任意示例插件后，它会在这里真实运行', 'Install any sample plugin and it really runs right here');
    }
    if (!p) {
      var ph = h('div', 'mkt-runner-placeholder');
      ph.appendChild(h('p', 'mkt-runner-ph-title', t('从上方目录选一个示例插件', 'Pick a sample plugin from the catalog above')));
      ph.appendChild(h('p', 'mkt-runner-ph-desc', t('安装后会立即启用并在这里运行；每个插件都由真实逻辑驱动，可在「我的插件」里随时停用、卸载或重置。', 'Installing enables it and runs it here. Each one is driven by real logic and can be disabled, removed or reset under My plugins.')));
      body.appendChild(ph);
      return;
    }
    if (p.status !== 'runnable') {
      body.appendChild(h('p', 'mkt-runner-note', t('该插件仍在路线图中，暂不可运行。', 'This plugin is still on the roadmap and cannot run yet.')));
      return;
    }
    if (!isInstalled(p) || !isEnabled(p)) {
      var msg = h('div', 'mkt-runner-placeholder');
      msg.appendChild(h('p', 'mkt-runner-ph-title', t('插件尚未启用', 'Plugin is not enabled')));
      var btn = actionButton(t('安装并运行', 'Install and run'), 'mkt-btn-primary', function () {
        if (!isInstalled(p)) installPlugin(p.id, { toast: false });
        if (!isEnabled(p)) state = NS.setPluginEnabled(state, p.id, true);
        persist();
        renderCatalog(); renderInstalled(); renderRunner();
      });
      msg.appendChild(btn);
      body.appendChild(msg);
      return;
    }
    var mount = h('div', 'mkt-runner-mount');
    mount.setAttribute('data-runner-plugin', p.id);
    body.appendChild(mount);
    var ctx = createCtx();
    try {
      var out = p.run(ctx);
      if (out) mount.appendChild(out);
      if (typeof ctx.__dispose === 'function') mounted = ctx.__dispose;
    } catch (err) {
      var errBox = h('p', 'mkt-status-line is-err', t('插件运行出错：', 'Plugin error: ') + String(err && err.message || err));
      mount.appendChild(errBox);
    }
  }

  /* ---------- render: filter states ---------- */
  function syncFilterControls() {
    var chips = document.querySelectorAll('[data-mkt-cat]');
    Array.prototype.forEach.call(chips, function (chip) {
      var on = chip.getAttribute('data-mkt-cat') === ui.category;
      chip.classList.toggle('is-active', on);
      chip.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    var only = document.getElementById('mktOnlyInstalled');
    if (only) only.checked = ui.onlyInstalled;
  }

  function syncResetBtn() {
    var btn = document.getElementById('mktResetBtn');
    if (!btn) return;
    btn.textContent = resetArmed ? t('再点一次确认重置', 'Click again to confirm reset') : t('重置所有示例插件', 'Reset all sample plugins');
    btn.classList.toggle('is-armed', resetArmed);
  }

  function renderAll() {
    applyPaperTheme();
    renderStats();
    renderCatalog();
    renderInstalled();
    renderRunner();
    syncFilterControls();
    syncResetBtn();
  }

  /* ---------- static controls wiring ---------- */
  var search = document.getElementById('mktSearch');
  if (search) {
    search.addEventListener('input', function () {
      ui.query = search.value || '';
      renderCatalog();
    });
  }
  var sortSel = document.getElementById('mktSort');
  if (sortSel) {
    sortSel.addEventListener('change', function () {
      ui.sort = sortSel.value === 'name' ? 'name' : 'featured';
      renderCatalog();
    });
  }
  var onlyInstalled = document.getElementById('mktOnlyInstalled');
  if (onlyInstalled) {
    onlyInstalled.addEventListener('change', function () {
      ui.onlyInstalled = !!onlyInstalled.checked;
      renderCatalog();
    });
  }
  Array.prototype.forEach.call(document.querySelectorAll('[data-mkt-cat]'), function (chip) {
    chip.addEventListener('click', function () {
      ui.category = chip.getAttribute('data-mkt-cat') || 'all';
      syncFilterControls();
      renderCatalog();
    });
  });
  var resetBtn = document.getElementById('mktResetBtn');
  if (resetBtn) {
    resetBtn.addEventListener('click', function () {
      if (!resetArmed) {
        resetArmed = true;
        syncResetBtn();
        if (resetTimer) clearTimeout(resetTimer);
        resetTimer = setTimeout(function () { resetArmed = false; syncResetBtn(); }, 3200);
        return;
      }
      resetArmed = false;
      if (resetTimer) clearTimeout(resetTimer);
      state = NS.emptyPluginState();
      ui.activeId = null;
      persist();
      renderAll();
      toast(t('已清空所有示例插件安装状态', 'All sample plugin state cleared'));
    });
  }
  var copyManifestBtn = document.getElementById('mktCopyManifest');
  if (copyManifestBtn) {
    copyManifestBtn.addEventListener('click', function () {
      copyText(typeof NS.MANIFEST_TEMPLATE === 'string' ? NS.MANIFEST_TEMPLATE : '{}');
    });
  }

  /* ---------- cross-tab + language sync ---------- */
  window.addEventListener('storage', function (e) {
    if (e && e.key && e.key !== STORE_KEY) return;
    state = loadState();
    renderAll();
  });
  document.addEventListener('ollamax:langchange', function () {
    var toastEl = document.getElementById('mktToast');
    if (toastEl) { toastEl.classList.remove('is-on'); toastEl.textContent = ''; }
    resetArmed = false;
    if (resetTimer) clearTimeout(resetTimer);
    renderAll();
  });

  /* ---------- public API (kept separate from bundled module namespace) ---------- */
  window.OllamaxMarketApp = {
    getState: function () { return JSON.parse(JSON.stringify(state)); },
    getUi: function () {
      return { query: ui.query, category: ui.category, onlyInstalled: ui.onlyInstalled, sort: ui.sort, activeId: ui.activeId };
    },
    getCatalog: function () {
      return PLUGINS.map(function (p) {
        return { id: p.id, status: p.status, category: p.category, installed: isInstalled(p), enabled: isEnabled(p) };
      });
    },
    isPaperThemeOn: isPaperOn,
    install: function (id) { var ok = installPlugin(id, { toast: false }); if (ok) renderAll(); return ok; },
    uninstall: uninstallPlugin,
    setEnabled: setEnabled,
    togglePaperTheme: togglePaperTheme,
    runPlugin: function (id) {
      if (!isInstalled(BY_ID[id]) || !isEnabled(BY_ID[id])) return false;
      ui.activeId = id;
      renderRunner();
      renderCatalog();
      return true;
    },
    reset: function () {
      state = NS.emptyPluginState();
      ui.activeId = null;
      persist();
      renderAll();
      return true;
    }
  };

  applyPaperTheme();
  renderAll();
})();