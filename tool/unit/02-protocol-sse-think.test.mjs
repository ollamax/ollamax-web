import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createSSEParser, createThinkSplitter, parseChatCompletionDelta
} from '../../src/playground/protocol.mjs';

describe('createSSEParser · incremental RFC SSE parsing', () => {
  it('parses standard CRLF SSE blocks and [DONE] marker', () => {
    const p = createSSEParser();
    const out = p.feed('data: {"a":1}\r\n\r\ndata: [DONE]\r\n\r\n');
    assert.deepEqual(out, ['{"a":1}', '[DONE]']);
  });

  it('survives every possible two-chunk byte split position of a complex stream', () => {
    const stream = ': heartbeat keep-alive\r\n\r\ndata: {"x":"你好"}\r\ndata: second-line\r\n\r\n:ping\n\ndata: last-no-nl';
    for (let cut = 0; cut <= stream.length; cut++) {
      const p = createSSEParser();
      const got = [...p.feed(stream.slice(0, cut)), ...p.feed(stream.slice(cut)), ...p.end()];
      assert.deepEqual(got, ['{"x":"你好"}\nsecond-line', 'last-no-nl'], `split at ${cut} failed`);
    }
  });

  it('survives 1-character trickle feed across CR/LF boundaries', () => {
    const stream = 'data: a\r\r\n data: ignored-field\rdata: b\n\ndata:c\r\n\r\n';
    const p = createSSEParser();
    const got = [];
    for (const ch of stream) got.push(...p.feed(ch));
    got.push(...p.end());
    assert.deepEqual(got, ['a', 'b', 'c'], 'CR followed by CRLF terminates data line then blank line dispatches a');
  });

  it('supports lone CR line endings and ignores event:/id: fields', () => {
    const p = createSSEParser();
    assert.deepEqual(p.feed('event: message\rid: 42\rdata: hello\r'), [], 'trailing lone CR held for next byte');
    assert.deepEqual(p.feed('\r'), []);
    assert.deepEqual(p.end(), ['hello']);
  });

  it('reset() drops partial state cleanly', () => {
    const p = createSSEParser();
    p.feed('data: unfinished');
    p.reset();
    assert.deepEqual(p.feed('data: fresh\n\n'), ['fresh']);
  });
});

describe('createThinkSplitter · inline <think> stream separation', () => {
  it('separates reasoning and answer across arbitrary tag splits', () => {
    const input = '<think>第一步想</think>正式答案<think>第二轮思考</think>结尾';
    for (let a = 0; a <= input.length; a++) {
      for (let b = a; b <= input.length; b++) {
        const s = createThinkSplitter();
        const parts = [s.feed(input.slice(0, a)), s.feed(input.slice(a, b)), s.feed(input.slice(b)), s.end()];
        const r = parts.map(p => p.reasoning).join('');
        const c = parts.map(p => p.content).join('');
        assert.equal(r, '第一步想第二轮思考');
        assert.equal(c, '正式答案结尾');
      }
    }
  });

  it('does not swallow literal < comparisons or false-prefix tags like <thinking>', () => {
    const s = createThinkSplitter();
    const out = [s.feed('if a < '), s.feed('b then '), s.feed('<thinking>no</thinking> ok'), s.end()];
    assert.equal(out.map(x => x.content).join(''), 'if a < b then <thinking>no</thinking> ok');
    assert.equal(out.map(x => x.reasoning).join(''), '');
  });

  it('end() flushes unterminated holdback tail into current mode and resets mode', () => {
    const s = createThinkSplitter();
    const first = s.feed('<think>abc</th');
    assert.equal(first.reasoning, 'abc', '</th is a true prefix of </think> and stays buffered');
    const e = s.end();
    assert.equal(e.reasoning, '</th');
    const next = s.feed('answer');
    assert.equal(next.mode, 'answer');
    assert.equal(next.content, 'answer');
  });
});

describe('parseChatCompletionDelta · field compatibility', () => {
  it('prioritizes reasoning_content then reasoning then thinking', () => {
    assert.equal(parseChatCompletionDelta({ choices: [{ delta: { reasoning_content: 'A', reasoning: 'B', thinking: 'C' } }] }).reasoning, 'A');
    assert.equal(parseChatCompletionDelta({ choices: [{ delta: { reasoning: 'B', thinking: 'C' } }] }).reasoning, 'B');
    assert.equal(parseChatCompletionDelta({ choices: [{ delta: { thinking: 'C' } }] }).reasoning, 'C');
  });

  it('extracts content and finish_reason', () => {
    const d = parseChatCompletionDelta({ choices: [{ delta: { content: '你好' }, finish_reason: 'stop' }] });
    assert.deepEqual(d, { content: '你好', reasoning: '', finishReason: 'stop', doneMarker: false });
  });

  it('handles Ollama native {done:true, message:{...}} shape and null safely', () => {
    const d = parseChatCompletionDelta({ done: true, message: { role: 'assistant', content: '' } });
    assert.equal(d.doneMarker, true);
    assert.equal(d.content, '');
    assert.deepEqual(parseChatCompletionDelta(null), { content: '', reasoning: '', finishReason: null, doneMarker: false });
  });
});
