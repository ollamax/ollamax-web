import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PLUGIN_STATE_KEY, PLUGIN_SCHEMA, PLUGIN_ID_PATTERN, PLUGIN_CATEGORIES, PLUGIN_PERMISSIONS,
  normalizePluginState, emptyPluginState, isPluginInstalled, isPluginEnabled, installPlugin,
  uninstallPlugin, setPluginEnabled, listInstalledIds, summarizeCatalog, filterCatalog,
  validatePluginManifest, estimateTokens, analyzeJson, extractMarkdownOutline, buildPromptDraft
} from '../../src/modules/market/logic.mjs';
import { MARKET_PLUGINS, MANIFEST_TEMPLATE } from '../../src/modules/market/sample-plugins.mjs';

test('market manifest catalog · 11 unique plugins: 3 builtin engines, 5 runnable samples, 3 honest roadmap', () => {
  assert.equal(MARKET_PLUGINS.length, 11);
  const ids = MARKET_PLUGINS.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length);
  const byStatus = MARKET_PLUGINS.reduce((acc, p) => { acc[p.status] = (acc[p.status] || 0) + 1; return acc; }, {});
  assert.deepEqual(byStatus, { builtin: 3, runnable: 5, roadmap: 3 });
  for (const p of MARKET_PLUGINS) {
    const r = validatePluginManifest(p);
    assert.equal(r.ok, true, p.id + ': ' + r.errors.join('; '));
  }
  const runnable = MARKET_PLUGINS.filter((p) => p.status === 'runnable');
  assert.deepEqual(runnable.map((p) => p.id), ['token-meter', 'json-doctor', 'md-outline', 'prompt-studio', 'paper-theme']);
  assert.ok(runnable.some((p) => p.category === 'theme'));
  assert.ok(MARKET_PLUGINS.filter((p) => p.status === 'roadmap').every((p) => p.run === undefined && p.noteZh && p.noteEn));
  assert.equal(PLUGIN_STATE_KEY, 'ollamax-plugins-v1');
  assert.equal(PLUGIN_SCHEMA, 'ollamax-plugin-manifest/v1');
  assert.equal(PLUGIN_ID_PATTERN.test('UPPER'), false);
  assert.equal(PLUGIN_ID_PATTERN.test('a'), false);
  assert.equal(PLUGIN_ID_PATTERN.test('token-meter'), true);
  assert.deepEqual(PLUGIN_CATEGORIES, ['engine', 'prompt', 'tool', 'theme', 'agent']);
  assert.deepEqual(PLUGIN_PERMISSIONS, ['none', 'clipboard', 'local-only']);
  const parsedTemplate = JSON.parse(MANIFEST_TEMPLATE);
  assert.equal(parsedTemplate.schema, PLUGIN_SCHEMA);
  assert.equal(parsedTemplate.id, 'my-first-plugin');
});

test('validatePluginManifest rejects malformed manifests with actionable errors', () => {
  assert.equal(validatePluginManifest(null).ok, false);
  assert.equal(validatePluginManifest([]).ok, false);
  const bad = validatePluginManifest({ id: 'X', version: '1', status: 'bogus', category: 'nope', permissions: ['network'] });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.length >= 6);
  assert.ok(bad.errors.some((e) => e.includes('schema')));
  assert.ok(bad.errors.some((e) => e.includes('version')));
  assert.ok(bad.errors.some((e) => e.includes('unknown permission')));
  const noRun = validatePluginManifest({ ...MARKET_PLUGINS[3], status: 'runnable', run: undefined });
  assert.equal(noRun.ok, false);
  assert.ok(noRun.errors.some((e) => e.includes('run(ctx)')));
});

test('plugin state normalization · hostile/corrupt input never crashes or pollutes prototypes', () => {
  for (const raw of [null, undefined, '', '{bad', '[]', 42, { installed: null }, { installed: [] }]) {
    assert.deepEqual(normalizePluginState(raw), { version: 1, installed: {} });
  }
  const parsed = JSON.parse('{"version":99,"installed":{"__proto__":{"enabled":true},"constructor":{"enabled":true},"ok-plugin":{"enabled":true,"installedAt":123.9},"bad":{"enabled":"yes","installedAt":"nope"},"x":{"enabled":true},"z-plugin":null}}');
  const st = normalizePluginState(parsed);
  assert.deepEqual(Object.keys(st.installed).sort(), ['bad', 'ok-plugin']);
  assert.deepEqual(st.installed['ok-plugin'], { enabled: true, installedAt: 123 });
  assert.deepEqual(st.installed.bad, { enabled: false, installedAt: 0 });
  assert.equal(Object.prototype.polluted, undefined);
  assert.equal(normalizePluginState(JSON.stringify(st)).installed['ok-plugin'].installedAt, 123);
});

test('plugin state reducer · immutable install / toggle / uninstall + builtins bookkeeping', () => {
  const s0 = emptyPluginState();
  const frozen = JSON.stringify(s0);
  const s1 = installPlugin(s0, 'token-meter', 1700000000123);
  assert.equal(JSON.stringify(s0), frozen, 'installPlugin must not mutate input state');
  assert.deepEqual(s1.installed['token-meter'], { enabled: true, installedAt: 1700000000123 });
  assert.equal(isPluginInstalled(s1, 'token-meter'), true);
  assert.equal(isPluginEnabled(s1, 'token-meter'), true);
  assert.equal(isPluginInstalled(s0, 'token-meter'), false);
  assert.equal(isPluginInstalled(s1, 'BAD ID'), false);
  assert.deepEqual(installPlugin(s1, 'INVALID_ID', 1), s1);
  assert.equal(installPlugin(s1, 'token-meter', 999).installed['token-meter'].installedAt, 1700000000123, 'reinstall preserves original installedAt');

  const s2 = setPluginEnabled(s1, 'token-meter', false);
  assert.equal(isPluginEnabled(s2, 'token-meter'), false);
  assert.equal(isPluginInstalled(s2, 'token-meter'), true);
  assert.equal(isPluginEnabled(s1, 'token-meter'), true, 'setPluginEnabled must not mutate input');
  assert.deepEqual(setPluginEnabled(s1, 'not-installed', false), s1);

  const s3 = uninstallPlugin(s2, 'token-meter');
  assert.equal(isPluginInstalled(s3, 'token-meter'), false);
  assert.equal(isPluginInstalled(s2, 'token-meter'), true);
  assert.deepEqual(listInstalledIds(installPlugin(s3, 'paper-theme', 5)), ['paper-theme']);
});

test('summarizeCatalog counts builtin engines as installed+enabled and tracks runnable samples', () => {
  let st = emptyPluginState();
  assert.deepEqual(summarizeCatalog(MARKET_PLUGINS, st), { total: 11, builtin: 3, runnable: 5, roadmap: 3, installed: 3, installedRunnable: 0, enabled: 3 });
  st = installPlugin(st, 'token-meter', 1);
  st = installPlugin(st, 'paper-theme', 2);
  st = setPluginEnabled(st, 'paper-theme', false);
  assert.deepEqual(summarizeCatalog(MARKET_PLUGINS, st), { total: 11, builtin: 3, runnable: 5, roadmap: 3, installed: 5, installedRunnable: 2, enabled: 4 });
  assert.equal(summarizeCatalog([], st).total, 0);
});

test('filterCatalog supports category, query tokens, installed-only and name sorting', () => {
  let seed = installPlugin(emptyPluginState(), 'token-meter', 1);
  seed = installPlugin(seed, 'paper-theme', 2);
  const st = setPluginEnabled(seed, 'paper-theme', false);
  const installedIds = listInstalledIds(st);
  const ids = (opts) => filterCatalog(MARKET_PLUGINS, opts).map((p) => p.id);
  assert.equal(ids({}).length, 11);
  assert.deepEqual(ids({ category: 'engine' }), ['engine-webllm', 'engine-localhttp', 'engine-builtin-ai']);
  assert.deepEqual(ids({ category: 'theme' }), ['paper-theme']);
  assert.deepEqual(ids({ onlyInstalled: true, installedIds }), ['engine-webllm', 'engine-localhttp', 'engine-builtin-ai', 'token-meter', 'paper-theme'], 'builtins count as installed; roadmap entries are never treated as installed');
  assert.deepEqual(ids({ query: 'JSON  诊断' }), ['json-doctor']);
  assert.deepEqual(ids({ query: 'MCP' }), ['mcp-bridge']);
  assert.deepEqual(ids({ query: 'nothing-matches-xyz' }), []);
  assert.deepEqual(ids({ query: 'webllm', category: 'prompt' }), []);
  const zhNames = filterCatalog(MARKET_PLUGINS, { sort: 'name', lang: 'zh' }).map((p) => p.nameZh.toLowerCase());
  assert.deepEqual(zhNames, zhNames.slice().sort((a, b) => a.localeCompare(b)));
  const enNames = filterCatalog(MARKET_PLUGINS, { sort: 'name', lang: 'en' }).map((p) => p.nameEn.toLowerCase());
  assert.deepEqual(enNames, enNames.slice().sort((a, b) => a.localeCompare(b)));
  assert.deepEqual(filterCatalog(MARKET_PLUGINS, { sort: 'bogus' }).map((p) => p.id), MARKET_PLUGINS.map((p) => p.id));
  assert.equal(filterCatalog(null, {}).length, 0);
});

test('estimateTokens · CJK 1 token/char heuristic, latin ~4 chars/token, honest counters', () => {
  assert.deepEqual(estimateTokens(''), { chars: 0, nonSpaceChars: 0, cjkChars: 0, latinWords: 0, approxTokens: 0, heuristic: 'cjk*1 + ceil(otherChars/4)' });
  assert.deepEqual(estimateTokens(null), { chars: 0, nonSpaceChars: 0, cjkChars: 0, latinWords: 0, approxTokens: 0, heuristic: 'cjk*1 + ceil(otherChars/4)' });
  assert.deepEqual(estimateTokens('hello world'), { chars: 11, nonSpaceChars: 10, cjkChars: 0, latinWords: 2, approxTokens: 3, heuristic: 'cjk*1 + ceil(otherChars/4)' });
  assert.deepEqual(estimateTokens('你好，world！'), { chars: 9, nonSpaceChars: 9, cjkChars: 2, latinWords: 1, approxTokens: 4, heuristic: 'cjk*1 + ceil(otherChars/4)' });
  assert.equal(estimateTokens('万物皆插件').approxTokens, 5);
  assert.equal(estimateTokens('abcd').approxTokens, 1);
  assert.equal(estimateTokens('abcde').approxTokens, 2);
  assert.equal(estimateTokens('  \n\t ').approxTokens, 0);
});

test('analyzeJson · valid stats/pretty/minify, syntax line+column, empty input', () => {
  const empty = analyzeJson('   \n');
  assert.deepEqual(empty, { ok: false, code: 'empty', error: null, stats: null, pretty: '', minified: '' });

  const src = '{"a":1,"b":[1,{"c":2}],"中":"文"}';
  const ok = analyzeJson(src);
  assert.equal(ok.ok, true);
  assert.equal(ok.code, 'ok');
  assert.equal(ok.stats.keys, 4);
  assert.equal(ok.stats.arrays, 1);
  assert.equal(ok.stats.depth, 3);
  assert.equal(ok.stats.bytes, Buffer.byteLength(src, 'utf8'));
  assert.equal(ok.stats.chars, src.length);
  assert.equal(ok.pretty, JSON.stringify(JSON.parse(src), null, 2));
  assert.equal(ok.minified, JSON.stringify(JSON.parse(src)));
  assert.ok(ok.pretty.includes('\n  "a": 1'));

  const bad = analyzeJson('{\n  "a": 1,\n  "b": }\n}');
  assert.equal(bad.ok, false);
  assert.equal(bad.code, 'syntax');
  assert.equal(bad.error.line, 3);
  assert.equal(bad.error.column, 8);
  assert.ok(bad.error.message.length > 0);
  assert.equal(bad.pretty, '');
});

test('extractMarkdownOutline · ignores fenced code, strips inline markdown, dedupes slugs', () => {
  const md = [
    '# Title',
    '',
    '## **Bold** [link](https://example.com)',
    '```js',
    '# not heading',
    '## also not heading',
    '```',
    '~~~',
    '### tilde fenced',
    '~~~',
    '### Same',
    '## Same',
    "#### `code` ###",
    'plain text # not heading'
  ].join('\r\n');
  const r = extractMarkdownOutline(md);
  assert.equal(r.count, 5);
  assert.deepEqual(r.items.map((i) => [i.level, i.text, i.slug, i.line]), [
    [1, 'Title', 'title', 1],
    [2, 'Bold link', 'bold-link', 3],
    [3, 'Same', 'same', 11],
    [2, 'Same', 'same-2', 12],
    [4, 'code', 'code', 13]
  ]);
  assert.deepEqual(extractMarkdownOutline('').count, 0);
  assert.deepEqual(extractMarkdownOutline(null).items, []);
  const punct = extractMarkdownOutline('# 你好，世界！\n# 你好 世界');
  assert.deepEqual(punct.items.map((i) => i.slug), ['你好世界', '你好-世界']);
});

test('buildPromptDraft · localized structured templates, options and constraints', () => {
  const zh = buildPromptDraft({ kind: 'coding', tone: 'rigorous', format: 'json', promptLang: 'zh', outputLang: 'zh', goal: '实现优雅关闭', constraints: '不要引入第三方依赖\n补充单元测试' });
  assert.ok(zh.startsWith('# 角色\n你是一位注重工程质量的资深软件工程师。'));
  assert.ok(zh.includes('# 任务\n请完成下面的开发任务，并解释关键取舍。\n实现优雅关闭'));
  assert.ok(zh.includes('- 语气：严谨、精确'));
  assert.ok(zh.includes('- 不要引入第三方依赖\n- 补充单元测试'));
  assert.ok(zh.includes('# 输出格式\n- 合法 JSON（字段清晰）\n- 使用简体中文。'));

  const en = buildPromptDraft({ kind: 'translation', tone: 'concise', format: 'table', promptLang: 'en', outputLang: 'en', goal: 'Translate README' });
  assert.ok(en.startsWith('# Role\nYou are a professional translator fluent in technical Chinese and English.'));
  assert.ok(en.includes('Translate README'));
  assert.ok(en.includes('- Tone: concise and direct'));
  assert.ok(en.includes('Respond in English.'));
  assert.ok(en.includes('- Markdown comparison table'));
  assert.ok(!/[\u4e00-\u9fff]/.test(en), 'English prompt must contain zero CJK');

  const skeleton = buildPromptDraft({});
  assert.ok(skeleton.includes('（在这里写清具体目标）'));
  assert.ok(skeleton.includes('# 背景信息') === false, 'empty optional context section is omitted');
  const enSkeleton = buildPromptDraft({ promptLang: 'en' });
  assert.ok(enSkeleton.includes('(describe the concrete goal here)'));
});