import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  MARKET_SNAPSHOT_SCHEMA, MARKET_INDEX_FORMAT, MARKET_DATASET, MARKET_DATASET_URL,
  MARKET_RAW_INDEX_URL, MARKET_PACK_BASE_URL, MARKET_SORTS,
  PLUGIN_ID_PATTERN, PLUGIN_VERSION_PATTERN, PACKAGE_FILENAME_PATTERN, SHA256_PATTERN,
  PLUGIN_CAPABILITIES, PLUGIN_PERMISSIONS, PLUGIN_L10N_OVERRIDES,
  hasCJK, pluginDisplayTitle, pluginDisplayDescription, categoryLabel, labelLabel,
  categoryIcon, categoryAccent, pluginCategory, pluginLabels, isFeaturedPlugin,
  sortedVersions, latestVersion, packageFilenameFromUrl, packageInfoForVersion,
  sanitizeHttpsUrl, safeIndexPlugins, listCategories, summarizeMarket, sortPlugins,
  filterPlugins, formatBytes, formatUnixDate, shortHash, packUrlForFilename,
  validateManifest, buildIndexEntry, formatIndexEntry, parseSnapshot, sha256Hex
} from '../../src/modules/market/logic.mjs';

const SNAPSHOT = JSON.parse(fs.readFileSync(new URL('../../src/data/market_index.json', import.meta.url), 'utf8'));
const CALC_MANIFEST = {
  id: 'ollamax/calculator', name: '计算器', version: '0.1.0',
  description: 'Deterministic math and unit conversion tool running out-of-process with no network access.',
  capabilities: ['tool'], entry: 'bin/calc', engines: { ollamax: '>=0.0.0.1 <1.0.0' },
  license: 'MIT', homepage: 'https://github.com/ollamax/ollamax', author: 'Ollamax'
};
const UI_MANIFEST = {
  id: 'ollamax/ui-demo', name: 'UI 演示插件', version: '1.0.0',
  description: '演示插件化界面：自定义设置分区、侧栏页面与样式注入，全部在沙箱 iframe 中运行。',
  capabilities: ['ui'], entry: 'ui/page.html', engines: { ollamax: '*' },
  contributes: { ui: { pages: [{ id: 'demo' }] } }
};
const CALC_SHA = 'e7c7b5bc77b3d50bd28bf82908b5cf792c4435208f9c32c71e7c01db788d02e1';

test('market snapshot · real ModelScope format-1 snapshot parses with 7 plugins, 5 categories, 2 featured', () => {
  assert.equal(MARKET_SNAPSHOT_SCHEMA, 'ollamax-market-snapshot/v1');
  assert.equal(MARKET_INDEX_FORMAT, 1);
  assert.equal(MARKET_DATASET, 'jfjijiogkijijg/ollamax-plugins');
  assert.equal(MARKET_DATASET_URL, 'https://www.modelscope.cn/datasets/jfjijiogkijijg/ollamax-plugins');
  assert.equal(MARKET_RAW_INDEX_URL, MARKET_DATASET_URL + '/resolve/master/index.json');
  assert.equal(MARKET_PACK_BASE_URL, MARKET_DATASET_URL + '/resolve/master/packages/');
  assert.deepEqual(MARKET_SORTS, ['featured', 'name']);
  const r = parseSnapshot(SNAPSHOT);
  assert.equal(r.ok, true, r.errors.join('; '));
  assert.equal(r.snapshot.schema, MARKET_SNAPSHOT_SCHEMA);
  assert.equal(r.snapshot.index.format, 1);
  assert.ok(r.snapshot.revision.length >= 7);
  const plugins = safeIndexPlugins(r.snapshot);
  assert.equal(plugins.length, 7);
  assert.deepEqual(plugins.map((p) => p.name), [
    'ollamax/calculator', 'ollamax/mcp-bridge', 'ollamax/skills-pack', 'ollamax/syntax-lint',
    'ollamax/terminal-sandbox', 'ollamax/theme-amber', 'ollamax/ui-demo'
  ]);
  assert.deepEqual(listCategories(r.snapshot).map((c) => [c.id, c.count]), [
    ['ui', 2], ['tool', 2], ['skill', 1], ['mcp', 1], ['sandbox', 1]
  ]);
  const sum = summarizeMarket(r.snapshot);
  assert.equal(sum.total, 7);
  assert.equal(sum.categories, 5);
  assert.equal(sum.featured, 2);
  assert.equal(sum.versions, 7);
  assert.equal(sum.packages, 7);
  assert.equal(sum.totalBytes, 5827);
  assert.equal(formatBytes(sum.totalBytes), '5.7 KB');
  for (const p of plugins) {
    const v = latestVersion(p);
    assert.ok(PLUGIN_VERSION_PATTERN.test(v.version));
    assert.equal(SHA256_PATTERN.test(v.source.sha256), true);
    assert.equal(sanitizeHttpsUrl(v.source.url), v.source.url);
    const fn = packageFilenameFromUrl(v.source.url);
    assert.equal(PACKAGE_FILENAME_PATTERN.test(fn), true);
    assert.equal(packageInfoForVersion(r.snapshot, v).size > 0, true);
  }
});

test('parseSnapshot / validate fails closed on malformed or hostile snapshots', () => {
  assert.equal(parseSnapshot(null).ok, false);
  assert.equal(parseSnapshot('{bad').ok, false);
  assert.equal(parseSnapshot({}).ok, false);
  assert.equal(parseSnapshot({ ...SNAPSHOT, schema: 'other' }).ok, false);
  assert.equal(parseSnapshot({ ...SNAPSHOT, dataset: 'evil/dataset' }).ok, false);
  assert.equal(parseSnapshot({ ...SNAPSHOT, index: { format: 2, plugins: [] } }).ok, false);
  assert.equal(parseSnapshot(JSON.stringify(SNAPSHOT)).ok, true);
});

test('localization · EN mode never leaks CJK titles/descriptions, unknown plugins fall back safely', () => {
  for (const p of SNAPSHOT.index.plugins) {
    const enTitle = pluginDisplayTitle(p, 'en');
    const enDesc = pluginDisplayDescription(p, 'en');
    assert.equal(hasCJK(enTitle), false, p.name + ' EN title has CJK: ' + enTitle);
    assert.equal(hasCJK(enDesc), false, p.name + ' EN desc has CJK: ' + enDesc);
    assert.ok(enTitle.length > 0);
    assert.equal(hasCJK(pluginDisplayTitle(p, 'zh')), true, p.name + ' ZH title should be Chinese');
  }
  assert.equal(pluginDisplayTitle(SNAPSHOT.index.plugins[0], 'en'), 'Calculator');
  assert.equal(pluginDisplayTitle(SNAPSHOT.index.plugins[6], 'en'), 'UI Demo Plugin');
  assert.equal(pluginDisplayDescription(SNAPSHOT.index.plugins[0], 'zh').startsWith('确定性数学计算'), true);
  const unknown = { name: 'acme/foo', title: { zh: '中文标题', en: '中文标题' }, description: { zh: '中文简介', en: '中文简介' } };
  assert.equal(pluginDisplayTitle(unknown, 'en'), 'acme/foo');
  assert.equal(pluginDisplayDescription(unknown, 'en'), '');
  assert.equal(categoryLabel(SNAPSHOT.index, 'tool', 'en'), 'Tools');
  assert.equal(categoryLabel(SNAPSHOT.index, 'tool', 'zh'), '工具');
  assert.equal(categoryLabel(SNAPSHOT.index, 'future-cat', 'en'), 'future-cat');
  assert.equal(labelLabel(SNAPSHOT.index, 'featured', 'en'), 'Featured');
  assert.equal(labelLabel(SNAPSHOT.index, 'mystery', 'zh'), 'mystery');
  assert.equal(categoryIcon('ui'), 'UI');
  assert.equal(categoryIcon('nope'), 'PLUG');
  assert.equal(categoryAccent('mcp'), 'green');
  assert.equal(categoryAccent('nope'), 'amber');
  assert.ok(Object.keys(PLUGIN_L10N_OVERRIDES).length >= 7);
});

test('filtering & sorting · search, category, featured, name sort and stable recommendation order', () => {
  const plugins = safeIndexPlugins(SNAPSHOT);
  assert.deepEqual(filterPlugins(plugins, { query: 'calculator' }).map((p) => p.name), ['ollamax/calculator']);
  assert.deepEqual(filterPlugins(plugins, { query: 'CALCULATOR' }).map((p) => p.name), ['ollamax/calculator']);
  assert.deepEqual(filterPlugins(plugins, { query: 'ollamax lint' }).map((p) => p.name), ['ollamax/syntax-lint']);
  assert.deepEqual(filterPlugins(plugins, { category: 'tool' }).map((p) => p.name), ['ollamax/calculator', 'ollamax/syntax-lint']);
  assert.deepEqual(filterPlugins(plugins, { category: 'ui', onlyFeatured: true }).map((p) => p.name), ['ollamax/theme-amber', 'ollamax/ui-demo']);
  assert.equal(filterPlugins(plugins, { query: 'zzz-no-match' }).length, 0);
  assert.deepEqual(filterPlugins(plugins, { sort: 'name' }).map((p) => p.name), [
    'ollamax/calculator', 'ollamax/mcp-bridge', 'ollamax/skills-pack', 'ollamax/syntax-lint',
    'ollamax/terminal-sandbox', 'ollamax/theme-amber', 'ollamax/ui-demo'
  ]);
  const featuredFirst = filterPlugins(plugins, { sort: 'featured' });
  assert.deepEqual(featuredFirst.slice(0, 2).map((p) => p.name), ['ollamax/theme-amber', 'ollamax/ui-demo']);
  assert.equal(isFeaturedPlugin(featuredFirst[0]), true);
  assert.equal(isFeaturedPlugin(featuredFirst[2]), false);
  assert.notEqual(sortPlugins(plugins, 'featured'), plugins, 'sort returns a new array');
  assert.equal(pluginCategory(plugins[0]), 'tool');
  assert.deepEqual(pluginLabels(plugins[5]), ['featured']);
  assert.deepEqual(pluginLabels({}), []);
});

test('helpers · bytes, dates, short hash, URL safety, latest version selection', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(1024), '1 KB');
  assert.equal(formatBytes(1024 * 1024), '1 MB');
  assert.equal(formatBytes(-1), '—');
  assert.equal(formatBytes('bad'), '—');
  assert.equal(formatUnixDate(1798281808), '2026-12-26');
  assert.equal(formatUnixDate(0), '—');
  assert.equal(shortHash(CALC_SHA), 'e7c7b5bc77b3…8d02e1');
  assert.equal(shortHash(''), '—');
  assert.equal(sanitizeHttpsUrl('https://www.modelscope.cn/a.7z'), 'https://www.modelscope.cn/a.7z');
  assert.equal(sanitizeHttpsUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeHttpsUrl('http://evil.example/a.7z'), '');
  assert.equal(sanitizeHttpsUrl('https://evil.example/" onmouseover="x'), '');
  assert.equal(packUrlForFilename('ollamax-calculator-0.1.0.7z'), MARKET_PACK_BASE_URL + 'ollamax-calculator-0.1.0.7z');
  assert.throws(() => packUrlForFilename('../evil.7z'));
  assert.throws(() => packUrlForFilename('UPPER.7z'));
  const multi = {
    name: 'x/y', versions: [
      { version: '0.1.0', publishTimestamp: 10, source: { url: 'https://e/x/packages/x-y-0.1.0.7z', sha256: CALC_SHA }, engines: { ollamax: '*' } },
      { version: '0.2.0', publishTimestamp: 30, source: { url: 'https://e/x/packages/x-y-0.2.0.7z', sha256: CALC_SHA }, engines: { ollamax: '*' } },
      { version: '0.1.5', publishTimestamp: 20, source: { url: 'https://e/x/packages/x-y-0.1.5.7z', sha256: CALC_SHA }, engines: { ollamax: '*' } }
    ]
  };
  assert.deepEqual(sortedVersions(multi).map((v) => v.version), ['0.2.0', '0.1.5', '0.1.0']);
  assert.equal(latestVersion(multi).version, '0.2.0');
  assert.equal(latestVersion({}), null);
});

test('validateManifest · accepts real calculator and UI/contributes manifests, reports actionable errors', () => {
  const ok = validateManifest(CALC_MANIFEST);
  assert.equal(ok.ok, true, ok.errors.join('; '));
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.warnings, []);
  const ui = validateManifest(UI_MANIFEST);
  assert.equal(ui.ok, true, ui.errors.join('; '));
  const warn = validateManifest({ ...CALC_MANIFEST, futureField: 1 });
  assert.equal(warn.ok, true);
  assert.equal(warn.warnings.length, 1);
  assert.ok(warn.warnings[0].includes('futureField'));
  assert.equal(PACKAGE_FILENAME_PATTERN.test('ollamax-calculator-0.1.0.7z'), true);
  assert.equal(PACKAGE_FILENAME_PATTERN.test('../x.7z'), false);

  const badNull = validateManifest(null);
  assert.equal(badNull.ok, false);
  assert.equal(badNull.errors[0], 'manifest must be a JSON object');
  const bad = validateManifest({
    id: 'Bad ID', name: '', version: '1.0', description: 42,
    capabilities: ['tool', 'quantum'], permissions: ['root'],
    entry: '../escape.sh', engines: {}
  });
  assert.equal(bad.ok, false);
  const joined = bad.errors.join(' | ');
  for (const needle of ['id must be', 'name is required', 'version must be', 'description must be', 'unknown capability "quantum"', 'unknown permission "root"', 'entry must not contain', 'engines.ollamax is required']) {
    assert.ok(joined.includes(needle), 'missing error: ' + needle + ' in ' + joined);
  }
  const bad2 = validateManifest({
    id: 'x'.repeat(129), name: 'x'.repeat(129), version: '0.1.0',
    capabilities: [], entry: '/abs/path', engines: { ollamax: '*' }, homepage: 'ftp://x', contributes: []
  });
  assert.equal(bad2.errors.some((e) => e.includes('capabilities must')), true);
  assert.equal(bad2.errors.some((e) => e.includes('clean relative path')), true);
  assert.equal(bad2.errors.some((e) => e.includes('homepage must')), true);
  assert.equal(bad2.errors.some((e) => e.includes('contributes must')), true);
  for (const c of PLUGIN_CAPABILITIES) {
    const m = validateManifest({ ...CALC_MANIFEST, capabilities: [c] });
    assert.equal(m.ok, true, 'capability rejected: ' + c);
  }
  for (const p of PLUGIN_PERMISSIONS) {
    const m = validateManifest({ ...CALC_MANIFEST, permissions: [p] });
    assert.equal(m.ok, true, 'permission rejected: ' + p);
  }
  assert.equal(PLUGIN_ID_PATTERN.test('ollamax/calculator'), true);
  assert.equal(PLUGIN_ID_PATTERN.test('ollamax/Calculator'), false);
});

test('buildIndexEntry · produces the exact format-1 entry and refuses unsafe inputs', () => {
  const entry = buildIndexEntry(CALC_MANIFEST, {
    filename: 'ollamax-calculator-0.1.0.7z', sha256: CALC_SHA, publishTimestamp: 1798281792
  });
  assert.deepEqual(entry, {
    name: 'ollamax/calculator',
    title: { en: 'Calculator', zh: '计算器' },
    description: {
      en: 'Deterministic math and unit conversion tool running out-of-process with no network access.',
      zh: '确定性数学计算与单位换算工具，独立进程运行，不访问网络。'
    },
    author: 'Ollamax',
    homepage: 'https://github.com/ollamax/ollamax',
    metadata: { category: 'tool', labels: [] },
    versions: [{
      version: '0.1.0',
      publishTimestamp: 1798281792,
      source: { type: 'https', url: MARKET_PACK_BASE_URL + 'ollamax-calculator-0.1.0.7z', sha256: CALC_SHA },
      engines: { ollamax: '>=0.0.0.1 <1.0.0' }
    }]
  });
  const parsed = JSON.parse(formatIndexEntry(entry));
  assert.deepEqual(parsed, entry);
  assert.ok(formatIndexEntry(entry).endsWith('\n'));

  const uiEntry = buildIndexEntry(UI_MANIFEST, {
    filename: 'ollamax-ui-demo-1.0.0.7z', sha256: CALC_SHA.toUpperCase(), nowSec: 1798281792
  });
  assert.equal(uiEntry.title.en, 'UI Demo Plugin');
  assert.equal(uiEntry.title.zh, 'UI 演示插件');
  assert.equal(hasCJK(uiEntry.description.en), false);
  assert.equal(uiEntry.metadata.category, 'ui');
  assert.deepEqual(uiEntry.metadata.labels, [], 'uploads must never self-mark featured');
  assert.equal(uiEntry.versions[0].publishTimestamp, 1798281792);
  assert.equal(uiEntry.versions[0].source.sha256, CALC_SHA);

  const plain = buildIndexEntry({ ...CALC_MANIFEST, author: undefined, homepage: undefined }, {
    filename: 'custom-1.0.0.7z', sha256: CALC_SHA, publishTimestamp: 1
  });
  assert.equal(plain.author, '');
  assert.equal(plain.homepage, '');
  assert.throws(() => buildIndexEntry({ id: 'BAD' }, { filename: 'x-1.0.0.7z', sha256: CALC_SHA }));
  assert.throws(() => buildIndexEntry(CALC_MANIFEST, { filename: '../x.7z', sha256: CALC_SHA }));
  assert.throws(() => buildIndexEntry(CALC_MANIFEST, { filename: 'x-1.0.0.7z', sha256: 'not-a-hash' }));
});

test('pure JS SHA-256 fallback · matches NIST vectors including >55 byte padding blocks', () => {
  assert.equal(sha256Hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(sha256Hex('The quick brown fox jumps over the lazy dog'), 'd7a8fbb307d7809469ca9abcb0082e4f8d5651e46d3cdb762d02d0bf37c9e592');
  assert.equal(sha256Hex('a'.repeat(1000000)), 'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0');
  assert.equal(sha256Hex(new TextEncoder().encode('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(sha256Hex('中文'), sha256Hex(new TextEncoder().encode('中文')));
});