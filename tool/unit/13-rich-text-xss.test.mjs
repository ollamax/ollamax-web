import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseMarkdownBlocks,
  parseInlineTokens,
  extractJsonCandidate,
  formatJsonSafe,
  looksLikeJson,
  tokenizeJsonHighlight
} from '../../src/playground/rich-text.mjs';

test('parseMarkdownBlocks parses closed & streaming-unclosed code fences, headings, tables, lists, quotes, hr', () => {
  const md = [
    '# 标题一', '', '普通段落第一行', '第二行', '', '```python', 'print("hi")', '',
  ].join('\n');
  const b = parseMarkdownBlocks(md);
  assert.equal(b[0].type, 'heading');
  assert.equal(b[0].level, 1);
  assert.equal(b[1].type, 'para');
  assert.equal(b[1].lines.length, 2);
  assert.equal(b[2].type, 'code');
  assert.equal(b[2].lang, 'python');
  assert.equal(b[2].closed, false, 'unclosed streaming fence must be marked closed:false');
  assert.ok(b[2].code.includes('print("hi")'));

  const full = parseMarkdownBlocks([
    '```js', 'const a = 1;', '```', '',
    '| 模型 | 速度 |', '|---|---|', '| Qwen3 | 60 tok/s |', '',
    '> 引用一句话', '', '- A', '- B', '', '1. first', '2. second', '', '---'
  ].join('\n'));
  const types = full.map((x) => x.type);
  assert.ok(types.includes('code'));
  assert.equal(full.find((x) => x.type === 'code').closed, true);
  const tbl = full.find((x) => x.type === 'table');
  assert.ok(tbl && tbl.headers.length === 2 && tbl.rows.length === 1);
  assert.equal(full.filter((x) => x.type === 'list').length, 2);
  assert.ok(types.includes('quote') && types.includes('hr'));
});

test('parseInlineTokens handles emphasis, code, del, safe links and neutralizes XSS/JS schemes', () => {
  const toks = parseInlineTokens('**加粗** 与 *斜体* 和 `a*b` 以及 ~~删除~~ [官网](https://example.com) [坏](javascript:alert(1)) <img src=x onerror=alert(1)>');
  const types = toks.map((t) => t.type);
  assert.ok(types.includes('strong') && types.includes('em') && types.includes('code') && types.includes('del'));
  const links = toks.filter((t) => t.type === 'link');
  assert.equal(links.length, 1);
  assert.equal(links[0].href, 'https://example.com');
  const flatText = JSON.stringify(toks);
  assert.ok(flatText.includes('javascript:alert(1)'), 'javascript: link stays literal text');
  assert.ok(flatText.includes('<img src=x'), 'raw HTML tag stays literal text token, never parsed as HTML');

  const snake = parseInlineTokens('const snake_case_name = 1;');
  assert.equal(snake.filter((t) => t.type === 'em').length, 0, 'intra-word underscores must not become italic');
});

test('JSON helpers extract fenced JSON, pretty-print safely and highlight losslessly', () => {
  assert.equal(looksLikeJson('{"a":1}'), true);
  assert.equal(looksLikeJson('plain text'), false);
  const fenced = extractJsonCandidate('```json\n{"name":"Olla","n":3,"ok":true}\n```');
  const fmt = formatJsonSafe(fenced);
  assert.equal(fmt.ok, true);
  const toks = tokenizeJsonHighlight(fmt.pretty);
  assert.equal(toks.map((t) => t.text).join(''), fmt.pretty);
  assert.ok(toks.some((t) => t.type === 'key'));
  assert.ok(toks.some((t) => t.type === 'number'));
  assert.ok(toks.some((t) => t.type === 'literal'));
  const bad = formatJsonSafe('{"x":');
  assert.equal(bad.ok, false);
});
