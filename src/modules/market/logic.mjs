/**
 * Ollamax Plugin Market — pure manifest, state, filtering & sample-plugin logic.
 * Zero DOM, zero storage, zero dynamic import: runs identically in Node tests and browser bundle.
 */

export const PLUGIN_STATE_KEY = 'ollamax-plugins-v1';
export const PLUGIN_SCHEMA = 'ollamax-plugin-manifest/v1';
export const PLUGIN_ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,40}$/;
export const PLUGIN_CATEGORIES = ['engine', 'prompt', 'tool', 'theme', 'agent'];
export const PLUGIN_PERMISSIONS = ['none', 'clipboard', 'local-only'];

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

export function normalizePluginState(raw) {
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

export function emptyPluginState() {
  return { version: 1, installed: {} };
}

export function isPluginInstalled(state, id) {
  var st = normalizePluginState(state);
  return isSafePluginId(id) && safeHas(st.installed, id);
}

export function isPluginEnabled(state, id) {
  var st = normalizePluginState(state);
  return isSafePluginId(id) && safeHas(st.installed, id) && st.installed[id].enabled === true;
}

export function installPlugin(state, id, nowMs) {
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

export function uninstallPlugin(state, id) {
  var st = normalizePluginState(state);
  if (isSafePluginId(id) && safeHas(st.installed, id)) delete st.installed[id];
  return st;
}

export function setPluginEnabled(state, id, enabled) {
  var st = normalizePluginState(state);
  if (!isSafePluginId(id) || !safeHas(st.installed, id)) return st;
  st.installed[id] = { enabled: enabled === true, installedAt: st.installed[id].installedAt };
  return st;
}

export function listInstalledIds(state) {
  var st = normalizePluginState(state);
  return Object.keys(st.installed).sort();
}

export function summarizeCatalog(items, state) {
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

export function filterCatalog(items, opts) {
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

export function validatePluginManifest(m) {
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

export function estimateTokens(input) {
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

export function analyzeJson(input) {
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

export function extractMarkdownOutline(input) {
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

export function buildPromptDraft(opts) {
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

