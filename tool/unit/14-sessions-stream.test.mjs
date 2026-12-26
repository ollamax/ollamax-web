import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSessionId,
  createChatSession,
  deriveSessionTitleFromMessages,
  cloneMessageData,
  truncateForUserEdit,
  truncateForAssistantRegenerate,
  removeConversationTurn,
  buildSessionMarkdown,
  serializeSessionsBundle,
  parseSessionsBundle
} from '../../src/playground/sessions.mjs';
import { createPromptStreamNormalizer } from '../../src/playground/sampling.mjs';

test('sessions: creation, title derivation, cloning & contextPrefix preservation', () => {
  const id = createSessionId();
  assert.ok(typeof id === 'string' && id.length >= 8);
  const s = createChatSession({ title: '' });
  assert.equal(s.messages.length, 0);
  assert.ok(s.id);
  const h = [
    { role: 'user', content: '**第一问**：模型部署', contextPrefix: '附件摘要：...' },
    { role: 'assistant', content: '回答一', reasoning: '思考一' }
  ];
  assert.equal(deriveSessionTitleFromMessages(h), '第一问：模型部署');
  const c0 = cloneMessageData(h[0]);
  c0.content = 'changed';
  assert.equal(h[0].content, '**第一问**：模型部署', 'deep clone must not share references');
  assert.equal(c0.contextPrefix, '附件摘要：...');
});

test('sessions: edit-user, regenerate-assistant and delete-turn branch semantics with conservation', () => {
  const h = [
    { role: 'user', content: 'u0' }, { role: 'assistant', content: 'a0' },
    { role: 'user', content: 'u1' }, { role: 'assistant', content: 'a1' },
    { role: 'user', content: 'u2' }
  ];
  const ed = truncateForUserEdit(h, 2, 'u1-edited', 'CTX');
  assert.equal(ed.ok, true);
  assert.equal(ed.nextHistory.length, 3);
  assert.equal(ed.nextHistory[2].content, 'u1-edited');
  assert.equal(ed.nextHistory[2].contextPrefix, 'CTX');
  assert.equal(ed.removedFromIndex, 2);
  assert.equal(ed.removedCount, 3);
  assert.equal(ed.removedFromIndex + ed.removedCount, h.length);

  const reg = truncateForAssistantRegenerate(h, 3);
  assert.equal(reg.ok, true);
  assert.equal(reg.nextHistory[reg.nextHistory.length - 1].role, 'user');
  assert.equal(reg.nextHistory[reg.nextHistory.length - 1].content, 'u1');
  assert.equal(reg.removedFromIndex + reg.removedCount, h.length);

  const rm = removeConversationTurn(h, 0);
  assert.equal(rm.nextHistory.length, 3);
  assert.equal(rm.nextHistory[0].content, 'u1');

  assert.equal(truncateForUserEdit(h, 99, 'x').ok, false);
  assert.equal(truncateForUserEdit(h, 0, '   ').ok, false);
  assert.equal(truncateForAssistantRegenerate(h, 99).ok, false);
  assert.equal(h.length, 5, 'original array unchanged');
});

test('sessions: markdown export & bounded persistence round-trip + hostile JSON hardening', () => {
  const s = createChatSession({ title: '本地测试' });
  s.messages = [
    { role: 'user', content: '你好' },
    { role: 'assistant', content: '答案 **OK**', reasoning: '推理过程' }
  ];
  const md = buildSessionMarkdown(s);
  assert.ok(md.includes('你好') && md.includes('答案 **OK**') && md.includes('推理过程'));

  const text = serializeSessionsBundle([s], s.id);
  const r = parseSessionsBundle(text);
  assert.equal(r.ok, true);
  assert.equal(r.activeId, s.id);
  assert.equal(r.sessions[0].messages[1].reasoning, '推理过程');

  assert.equal(parseSessionsBundle('').ok, false);
  assert.equal(parseSessionsBundle('{"sessions":"not-array"}').ok, false);
  const evil = parseSessionsBundle(JSON.stringify({
    __proto__: { polluted: 'yes' },
    activeId: 's1',
    sessions: [{ id: 's1', title: 'x', messages: [{ role: 'system', content: 'inject' }, { role: 'user', content: 'ok' }] }]
  }));
  assert.equal(evil.ok, true);
  assert.equal(evil.sessions[0].messages.length, 1, 'non user/assistant roles must be filtered out');
  assert.equal({}.polluted, undefined);
});

test('createPromptStreamNormalizer: exact for delta, cumulative, repeated tokens & empty frames', () => {
  const cases = [
    { pieces: ['哈哈', '哈哈'], want: '哈哈哈哈' },
    { pieces: ['哈', '哈哈', '哈哈哈'], want: '哈哈哈' },
    { pieces: ['Hello', ' world', '!'], want: 'Hello world!' },
    { pieces: ['Hello', ' world', '!', ' ', 'done'].map((_, i, arr) => arr.slice(0, i + 1).join('')), want: 'Hello world! done' },
    { pieces: ['', '', 'only-one'], want: 'only-one' },
    { pieces: [], want: '' },
    { pieces: Array.from({ length: 20 }, (_, i) => 'abc' + 'x'.repeat(i + 1)), want: 'abc' + 'x'.repeat(20) },
    { pieces: Array.from({ length: 20 }, (_, i) => 'piece#' + i + ';'), want: Array.from({ length: 20 }, (_, i) => 'piece#' + i + ';').join('') }
  ];

  for (const c of cases) {
    const n = createPromptStreamNormalizer();
    let out = '';
    for (const p of c.pieces) out += n.push(p).delta;
    out += n.end().delta;
    assert.equal(out, c.want, 'mismatch for pieces=' + JSON.stringify(c.pieces.slice(0, 5)));
  }

  // Cumulative stream where 2nd chunk has identical prefix progress (repeat token)
  const cum = ['🙂', '🙂🙂', '🙂🙂🎉'];
  const n2 = createPromptStreamNormalizer();
  let s2 = '';
  for (const p of cum) s2 += n2.push(p).delta;
  s2 += n2.end().delta;
  // '🙂🙂' has length 4 > '🙂' length 2 and startsWith('🙂') -> stays cumulative candidate; 3 pieces cumViable at end() -> cumulative -> '🙂🙂🎉'
  assert.equal(s2, '🙂🙂🎉');
});
