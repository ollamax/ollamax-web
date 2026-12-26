import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseMarkdownBlocks, parseInlineTokens, tokenizeCodeHighlight, parseMathToTree
} from '../../src/playground/rich-text.mjs';
import { createSSEParser, planWebLlmKvReuse } from '../../src/playground/protocol.mjs';
import { createWebLLMAdapter, createLocalHttpAdapter } from '../../src/playground/engine-adapters.mjs';
import { cloneMessageData } from '../../src/playground/sessions.mjs';

describe('Markdown GFM extended AST (tables, lists, quotes, math, inline)', () => {
  it('headings 1..6 + closing hash strip + table alignment + escaped/code pipes + ragged row normalization', () => {
    const b = parseMarkdownBlocks([
      '## 二级标题 ##',
      '#### 四级标题',
      '',
      '| 左对齐 | 居中 | 右对齐 | 普通 |',
      '|:---|:---:|---:|:---:|',
      '| a\\|b | `x|y` | **粗** | 1 |',
      '| 只有一格 |',
      ''
    ].join('\n'));
    assert.deepEqual(b[0], { type: 'heading', level: 2, text: '二级标题' });
    assert.deepEqual(b[1], { type: 'heading', level: 4, text: '四级标题' });
    const tbl = b[2];
    assert.equal(tbl.type, 'table');
    assert.deepEqual(tbl.align, ['left', 'center', 'right', 'center']);
    assert.equal(tbl.headers.length, 4);
    assert.deepEqual(tbl.rows[0], ['a|b', '`x|y`', '**粗**', '1']);
    assert.deepEqual(tbl.rows[1], ['只有一格', '', '', '']);
  });

  it('nested lists, ordered start number, task list checkboxes and lazy continuation', () => {
    const b = parseMarkdownBlocks([
      '4. 外层甲',
      '   - [x] 已完成子项',
      '     1. 孙子项一',
      '     2. 孙子项二',
      '   - [ ] 未完成子项',
      '5. 外层乙',
      '   跨行补充说明',
      '',
      '- [X] 大写勾选',
      '- 普通项'
    ].join('\n'));
    assert.equal(b[0].type, 'list');
    assert.equal(b[0].ordered, true);
    assert.equal(b[0].start, 4);
    assert.deepEqual(b[0].items, ['外层甲', '外层乙 跨行补充说明']);
    assert.equal(b[0].itemDetails[0].checked, null);
    const subUl = b[0].itemDetails[0].children[0];
    assert.equal(subUl.type, 'list');
    assert.equal(subUl.ordered, false);
    assert.deepEqual(subUl.items, ['已完成子项', '未完成子项']);
    assert.equal(subUl.itemDetails[0].checked, true);
    assert.equal(subUl.itemDetails[1].checked, false);
    const subOl = subUl.itemDetails[0].children[0];
    assert.equal(subOl.ordered, true);
    assert.deepEqual(subOl.items, ['孙子项一', '孙子项二']);
    // continuation merged above
    const ul2 = b[1];
    assert.equal(ul2.ordered, false);
    assert.equal(ul2.itemDetails[0].checked, true);
    assert.equal(ul2.itemDetails[1].checked, null);
  });

  it('multi-line blockquote preserves newlines, nested quote produces safe child AST', () => {
    const b = parseMarkdownBlocks('> 第一行\n> 第二行 **加粗**\n\n> 外层\n> > 内层嵌套');
    assert.equal(b[0].type, 'quote');
    assert.equal(b[0].text, '第一行\n第二行 **加粗**');
    assert.equal(b[1].type, 'quote');
    assert.ok(Array.isArray(b[1].children) && b[1].children.some((x) => x.type === 'quote'));
  });

  it('display math $$...$$ single-line, multi-line and streaming-unclosed blocks', () => {
    const b = parseMarkdownBlocks('$$x^2 + y^2 = z^2$$\n\n$$\n\\frac{a}{b} = c\n$$\n\n$$ E = mc^2');
    const ms = b.filter((x) => x.type === 'math');
    assert.equal(ms.length, 3);
    assert.equal(ms[0].text, 'x^2 + y^2 = z^2');
    assert.equal(ms[0].closed, true);
    assert.ok(ms[1].text.includes('\\frac{a}{b}'));
    assert.equal(ms[2].closed, false);
  });

  it('inline multi-backtick code, nested emphasis, bare URL autolink & math vs currency disambiguation', () => {
    const t1 = parseInlineTokens('代码 `` `code` `` 结束');
    const codeTk = t1.find((t) => t.type === 'code');
    assert.ok(codeTk && codeTk.text === '`code`');

    const t2 = parseInlineTokens('**粗体里有 *斜体* 与 `c`**');
    const st = t2.find((t) => t.type === 'strong');
    assert.ok(st.children.some((c) => c.type === 'em'));
    assert.ok(st.children.some((c) => c.type === 'code'));

    const t3 = parseInlineTokens('看 https://modelscope.cn/models/qwen。还有 [官网](https://ollama.com) 与 [坏](javascript:alert(1))');
    const links = t3.filter((t) => t.type === 'link');
    assert.equal(links.length, 2);
    assert.equal(links[0].href, 'https://modelscope.cn/models/qwen');
    assert.ok(t3.some((t) => t.type === 'text' && t.text.includes('javascript:alert(1)')));

    const t4 = parseInlineTokens('公式 $E=mc^2$ 与价格 $5 和 $10 以及转义 \\$notMath$');
    const maths = t4.filter((t) => t.type === 'math');
    assert.equal(maths.length, 1);
    assert.equal(maths[0].text, 'E=mc^2');
    assert.ok(t4.some((t) => t.type === 'text' && t.text.includes('$5 和 $10')));
  });
});

describe('Code syntax highlighter · lossless slices across languages', () => {
  const samples = [
    ['python', 'def fib(n):\n    # 注释 😀\n    """doc"""\n    return [n * 2.5, None, "a\\"b"] if n > 0 else print("x")'],
    ['js', 'const f = async (x = `${a}`) => { /* c */ return <div title="x">ok</div> ?? 1e-3; };\n// end'],
    ['cpp', '#include <vector>\nint main() { std::cout << "hi"; auto x = 0xFF; return nullptr; }'],
    ['go', 'package main\nfunc main() { ch := make(chan int, 3); if x := <-ch; x != nil { return } }'],
    ['rust', 'fn main() { let mut v: Vec<u8> = Vec::new(); match v.pop() { Some(x) => println!("{}", x), None => {} } }'],
    ['sql', 'SELECT id, name FROM users WHERE age >= 18 AND city = \'苏州\' -- 注释\nGROUP BY id;'],
    ['bash', '#!/bin/bash\nif [ -f "$HOME/x" ]; then echo ${USER:-anon}; fi # done'],
    ['json', '{"name": "Ollama", "ok": true, "items": [1, null]}'],
    ['css', '/* theme */ .card:hover { color: #ff0080; margin-top: 12px; font-weight: bold; }'],
    ['html', '<div class="a b" data-x=1><!-- comment --><span style="color:red">中文</span></div>'],
    ['yaml', 'name: ollamax\n# comment\nenabled: true\nport: 11434'],
    ['', 'plain text with $x$ and `code` and <b>tags</b> 😀'],
    ['weirdlang', 'some weird tokens <script>alert(1)</script>']
  ];

  it('token concatenation ALWAYS equals input verbatim (lossless), zero markup interpretation', () => {
    for (const [lang, src] of samples) {
      const toks = tokenizeCodeHighlight(src, lang);
      assert.equal(toks.map((t) => t.text).join(''), src, `lossless failed for lang=${lang}`);
      for (const t of toks) assert.equal(typeof t.text, 'string');
    }
  });

  it('python / js keyword, fn, com, num and str token types are accurately classified', () => {
    const py = tokenizeCodeHighlight('def foo(x):\n    return foo(2) # note', 'py');
    assert.ok(py.some((t) => t.type === 'kw' && t.text === 'def'));
    assert.ok(py.some((t) => t.type === 'kw' && t.text === 'return'));
    assert.ok(py.some((t) => t.type === 'fn' && t.text === 'foo'));
    assert.ok(py.some((t) => t.type === 'com' && t.text === '# note'));
    assert.ok(py.some((t) => t.type === 'num' && t.text === '2'));

    const js = tokenizeCodeHighlight('const s = "hi"; // c\nlet n = 0x1f;', 'ts');
    assert.ok(js.some((t) => t.type === 'kw' && t.text === 'const'));
    assert.ok(js.some((t) => t.type === 'str' && t.text === '"hi"'));
    assert.ok(js.some((t) => t.type === 'num' && t.text === '0x1f'));
  });

  it('oversized code (>80k chars) falls back to fast plain slice without truncation', () => {
    const big = 'const x = 1;\n'.repeat(10000);
    const toks = tokenizeCodeHighlight(big, 'js');
    assert.equal(toks.map((t) => t.text).join(''), big);
  });
});

describe('LaTeX -> MathML Core AST (pure data, safe whitelist, bounded)', () => {
  const SAFE_TAGS = new Set([
    'mrow', 'mi', 'mn', 'mo', 'mtext', 'mfrac', 'msqrt', 'mroot',
    'msup', 'msub', 'msubsup', 'munder', 'mover', 'munderover', 'mspace'
  ]);

  function collectTags(tree) {
    const tags = [];
    (function walk(n) {
      if (!n || typeof n !== 'object') return;
      tags.push(n.tag);
      assert.ok(SAFE_TAGS.has(n.tag), 'unsafe MathML tag generated: ' + n.tag);
      if (n.attrs) {
        for (const k of Object.keys(n.attrs)) assert.ok(k.indexOf('on') !== 0, 'event attr forbidden');
      }
      (n.children || []).forEach(walk);
    })(tree);
    return tags;
  }

  it('quadratic formula \\frac + \\sqrt + \\pm + ^ produces mfrac, msqrt, msup', () => {
    const t = parseMathToTree('\\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}');
    const tags = collectTags(t);
    assert.ok(tags.includes('mfrac'));
    assert.ok(tags.includes('msqrt'));
    assert.ok(tags.includes('msup'));
  });

  it('\\sum limits use munderover, \\int uses msubsup, \\sqrt[3] uses mroot, \\left/\\right stretchy delimiters', () => {
    const t = parseMathToTree('\\sum_{i=1}^{n} i + \\int_0^1 x^2 dx + \\sqrt[3]{x} + \\left( \\frac{a}{b} \\right)');
    const tags = collectTags(t);
    assert.ok(tags.includes('munderover'));
    assert.ok(tags.includes('msubsup'));
    assert.ok(tags.includes('mroot'));
  });

  it('Greek letters map to mi Greek glyphs, \\text goes to mtext', () => {
    const t = parseMathToTree('\\alpha + \\pi = \\beta \\text{ when } x');
    const txt = [];
    (function walk(n) { if (n.text) txt.push(n.text); (n.children || []).forEach(walk); })(t);
    assert.ok(txt.includes('α') && txt.includes('π') && txt.includes('β'));
  });

  it('XSS / HTML payload inside formula stays plain text leaves; unbalanced & huge input never hangs', () => {
    const evil = '<img src=x onerror=alert(1)><script>alert(1)</script>\\frac{1}{';
    const t1 = parseMathToTree(evil);
    const tags = collectTags(t1);
    assert.ok(tags.length > 0);

    const t0 = Date.now();
    const big = parseMathToTree('{'.repeat(2000) + '\\frac'.repeat(2000) + 'x'.repeat(50000));
    assert.equal(big.tag, 'mrow');
    assert.ok(Date.now() - t0 < 80);
  });
});

describe('SSE parser amortized O(1) cursor · exactness + long-line 1-byte feed stress', () => {
  it('handles CR, LF, CRLF, comments, multiline data and arbitrary chunk splits', () => {
    const raw = ': heartbeat\r\n' +
      'data: {"a":1}\r\n\r\n' +
      'data: 第一行\ndata: 第二行\n\n' +
      'event: ping\rdata: bare-cr-payload\r\r' +
      'data: [DONE]\r\n\r\n';
    const expected = ['{"a":1}', '第一行\n第二行', 'bare-cr-payload', '[DONE]'];
    for (let cut = 1; cut < raw.length; cut++) {
      const p = createSSEParser();
      const got = p.feed(raw.slice(0, cut)).concat(p.feed(raw.slice(cut))).concat(p.end());
      assert.deepEqual(got, expected, `split at ${cut} mismatch`);
    }
  });

  it('80KB single-line SSE payload fed 1 byte per feed() completes in linear time (<250ms budget)', () => {
    const longLine = 'data: ' + '中🚀'.repeat(12000) + '\n\n';
    const p = createSSEParser();
    const t0 = performance.now();
    let out = [];
    for (let i = 0; i < longLine.length; i++) {
      const r = p.feed(longLine[i]);
      if (r.length) out = out.concat(r);
    }
    out = out.concat(p.end());
    const ms = performance.now() - t0;
    assert.deepEqual(out, ['中🚀'.repeat(12000)]);
    assert.ok(ms < 250, `SSE 1-byte feed took ${ms.toFixed(1)}ms (expected <250ms)`);

    // reset() must reset scan cursor cleanly for reuse
    p.reset();
    assert.deepEqual(p.feed('data: fresh\n\n'), ['fresh']);
  });
});

describe('WebLLM KV-cache reuse planner (mirrors engine compareConversationObject semantics)', () => {
  const prev = {
    modelKey: 'm1', systemPrompt: 'sys',
    nonSystem: [{ role: 'user', content: 'q1' }, { role: 'assistant', content: '<think>t</think>a1' }],
    finishReason: 'stop', aborted: false
  };
  const baseNext = [
    { role: 'system', content: 'sys' },
    { role: 'user', content: 'q1' },
    { role: 'assistant', content: '<think>t</think>a1' },
    { role: 'user', content: 'q2' }
  ];

  it('exact prefix match reuses KV and reports reusedChars / reusedCount', () => {
    const r = planWebLlmKvReuse(prev, baseNext, { enabled: true, modelKey: 'm1' });
    assert.equal(r.reuse, true);
    assert.equal(r.reason, 'kv-reuse');
    assert.equal(r.reusedCount, 2);
    assert.equal(r.reusedChars, 3 + 'q1'.length + '<think>t</think>a1'.length);
  });

  it('plain-text assistant (think stripped) causes history-changed rebuild -> proves kvRaw necessity', () => {
    const next = baseNext.map((m) => (m.role === 'assistant' ? { role: m.role, content: 'a1' } : m));
    const r = planWebLlmKvReuse(prev, next, { enabled: true, modelKey: 'm1' });
    assert.equal(r.reuse, false);
    assert.equal(r.reason, 'history-changed');
  });

  it('previous abort / length / aborted flag disable reuse like WebLLM preparePrefillInput', () => {
    for (const [patch, reason] of [
      [{ finishReason: 'abort' }, 'prev-abort'],
      [{ finishReason: 'length' }, 'prev-length'],
      [{ aborted: true }, 'prev-abort']
    ]) {
      const r = planWebLlmKvReuse(Object.assign({}, prev, patch), baseNext, { enabled: true, modelKey: 'm1' });
      assert.equal(r.reuse, false);
      assert.equal(r.reason, reason);
    }
  });

  it('cold pipeline, model switch, system change, history trim and non-WebLLM each return exact reason', () => {
    assert.equal(planWebLlmKvReuse(null, baseNext, { enabled: true, modelKey: 'm1' }).reason, 'cold');
    assert.equal(planWebLlmKvReuse(prev, baseNext, { enabled: true, modelKey: 'm2' }).reason, 'cold');
    const sysChanged = baseNext.slice();
    sysChanged[0] = { role: 'system', content: 'sys2' };
    assert.equal(planWebLlmKvReuse(prev, sysChanged, { enabled: true, modelKey: 'm1' }).reason, 'system-changed');
    const trimmed = [baseNext[0], baseNext[3]];
    assert.equal(planWebLlmKvReuse(prev, trimmed, { enabled: true, modelKey: 'm1' }).reason, 'history-trimmed');
    assert.equal(planWebLlmKvReuse(prev, baseNext, { enabled: false, modelKey: 'm1' }).reason, 'not-webllm');
  });
});

describe('Adapters expose kvRaw + finishReason, omit neutral penalties, opt-in latencyBreakdown', () => {
  function fakeWebllmEnv(chunks) {
    const captured = [];
    class FakeWorker { addEventListener() {} postMessage() {} terminate() {} }
    class FakeEngine {
      constructor() {
        captured.push(null);
        this.chat = {
          completions: {
            create: async (params) => {
              this.lastParams = params;
              FakeEngine.lastParams = params;
              return (async function* () {
                for (const c of chunks) yield c;
              })();
            }
          }
        };
      }
      async reload() {}
      interruptGenerate() {}
      async unload() {}
    }
    const mod = {
      WebWorkerMLCEngine: FakeEngine,
      prebuiltAppConfig: {
        model_list: [{ model: 'https://huggingface.co/mlc-ai/Qwen3-0.6B-q4f32_1-MLC', model_id: 'Qwen3-0.6B-q4f32_1-MLC', model_lib: 'https://example.com/m.wasm', vram_required_MB: 1900 }]
      }
    };
    const adapter = createWebLLMAdapter({
      navigatorGpu: { requestAdapter: async () => ({ info: {}, limits: {} }) },
      deps: {
        importModule: async () => mod,
        createWorker: () => new FakeWorker(),
        now: (() => { let t = 0; return () => (t += 5); })()
      }
    });
    return { adapter, getParams: () => FakeEngine.lastParams };
  }

  it('webllm chat returns raw kvRaw with inline <think>, clean text/reasoning, finishReason and omits neutral penalties', async () => {
    const chunks = [
      { choices: [{ delta: { content: '<thi' }, finish_reason: null }] },
      { choices: [{ delta: { content: 'nk>想🧠</think>\n\n回答A' }, finish_reason: null }] },
      { choices: [{ delta: { content: '完成B' }, finish_reason: null }] },
      { choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 12, completion_tokens: 9, total_tokens: 21 } }
    ];
    const { adapter, getParams } = fakeWebllmEnv(chunks);
    await adapter.load('Qwen3-0.6B-q4f32_1-MLC');
    const res = await adapter.chat({ messages: [{ role: 'user', content: 'hi' }], presencePenalty: 0, repetitionPenalty: 1 });
    assert.equal(res.text, '\n\n回答A完成B'); // exact tail after </think> (raw content)
    assert.equal(res.text.trim(), '回答A完成B');
    assert.equal(res.reasoning, '想🧠');
    assert.equal(res.kvRaw, '<think>想🧠</think>\n\n回答A完成B');
    assert.equal(res.finishReason, 'stop');
    const p = getParams();
    assert.equal(p.presence_penalty, undefined);
    assert.equal(p.repetition_penalty, undefined);
    assert.ok(!p.extra_body || p.extra_body.enable_latency_breakdown === undefined);
  });

  it('webllm chat sends non-neutral penalties and latencyBreakdown ONLY when requested', async () => {
    const { adapter, getParams } = fakeWebllmEnv([{ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] }]);
    await adapter.load('Qwen3-0.6B-q4f32_1-MLC');
    await adapter.chat({ messages: [{ role: 'user', content: 'hi' }], presencePenalty: 0.5, repetitionPenalty: 1.15, latencyBreakdown: true });
    const p = getParams();
    assert.equal(p.presence_penalty, 0.5);
    assert.equal(p.repetition_penalty, 1.15);
    assert.equal(p.extra_body.enable_latency_breakdown, true);
  });

  it('cloneMessageData round-trips kvRaw and finishReason while leaving plain messages unchanged shape', () => {
    const plain = cloneMessageData({ role: 'user', content: 'hi', reasoning: '' });
    assert.deepEqual(Object.keys(plain).sort(), ['content', 'reasoning', 'role']);
    const a = cloneMessageData({ role: 'assistant', content: '答案', reasoning: '思考', kvRaw: '<think>思考</think>答案', finishReason: 'stop' });
    assert.equal(a.kvRaw, '<think>思考</think>答案');
    assert.equal(a.finishReason, 'stop');
  });

  it('localhttp omits neutral penalties, sends stream_options.include_usage and uses inter-token span decodeTps', async () => {
    const sse = [
      'data: {"choices":[{"delta":{"content":"你"},"finish_reason":null}]}\n\n',
      'data: {"choices":[{"delta":{"content":"好"},"finish_reason":null}]}\n\n',
      'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":5,"completion_tokens":2,"total_tokens":7}}\n\n',
      'data: [DONE]\n\n'
    ].join('');
    const enc = new TextEncoder().encode(sse);
    let bodySeen = null;
    const fakeFetch = async (url, opts) => {
      bodySeen = JSON.parse(opts.body);
      return new Response(new ReadableStream({ start(c) { c.enqueue(enc); c.close(); } }), { headers: { 'content-type': 'text/event-stream' } });
    };
    let clock = 0;
    const adapter = createLocalHttpAdapter({ deps: { fetch: fakeFetch, now: () => (clock += 40) } });
    await adapter.load('127.0.0.1:11434', { modelName: 'qwen3:0.6b' });
    const res = await adapter.chat({ messages: [{ role: 'user', content: 'hi' }], presencePenalty: 0, repetitionPenalty: 1 });
    assert.equal(bodySeen.presence_penalty, undefined);
    assert.equal(bodySeen.repetition_penalty, undefined);
    assert.deepEqual(bodySeen.stream_options, { include_usage: true });
    assert.equal(res.text, '你好');
    assert.equal(res.finishReason, 'stop');
    assert.equal(res.completionTokens, 2);
    assert.ok(typeof res.decodeTps === 'number' && res.decodeTps > 0);
  });
});
