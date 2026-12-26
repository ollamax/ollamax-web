/**
 * Ollamax Playground · Pure multi-session state helpers, branching & export
 * Pure functions: never touch DOM, localStorage, or global state.
 */

export const SESSION_BUNDLE_SCHEMA = 'ollamax-pg-sessions/v1';

function cleanStr(v, max) {
  return typeof v === 'string' ? v.slice(0, max) : '';
}

export function createSessionId(nowMs) {
  // Fixed-width base36 timestamp (8 chars) + fixed-width 6-char random suffix (36^6 = 2.18B space).
  // Avoids variable-width suffixes (which could drop to 1 char with ~2.78% probability and cause length/parse flakiness).
  const base = Math.max(0, Math.floor(Number(nowMs) || 0)).toString(36).padStart(8, '0');
  const rnd = Math.floor(Math.random() * 2176782336).toString(36).padStart(6, '0');
  return 's-' + base + '-' + rnd;
}

export function normalizeSessionTitle(text, fallback) {
  const raw = String(text || '').replace(/[#>`*_`]/g, '').replace(/\s+/g, ' ').trim();
  const fb = fallback || '新对话';
  if (!raw) return fb.slice(0, 32);
  return raw.length > 24 ? raw.slice(0, 24) + '…' : raw;
}

export function createChatSession(opts = {}) {
  const now = Math.max(0, Math.floor(Number(opts.now) || Date.now()));
  const title = normalizeSessionTitle(opts.title || '', opts.fallbackTitle || '新对话');
  return {
    id: cleanStr(opts.id, 80) || createSessionId(now),
    title,
    customTitle: !!opts.customTitle,
    createdAt: now,
    updatedAt: now,
    messages: Array.isArray(opts.messages) ? opts.messages.slice() : []
  };
}

export function deriveSessionTitleFromMessages(messages, fallback) {
  if (!Array.isArray(messages)) return fallback || '新对话';
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m && m.role === 'user' && typeof m.content === 'string' && m.content.trim()) {
      return normalizeSessionTitle(m.content, fallback);
    }
  }
  return fallback || '新对话';
}

export function cloneMessageData(m) {
  const role = m && m.role === 'user' ? 'user' : 'assistant';
  const out = {
    role,
    content: cleanStr(m && m.content, 8000),
    reasoning: cleanStr(m && m.reasoning, 2000)
  };
  if (m && typeof m.contextPrefix === 'string' && m.contextPrefix) {
    out.contextPrefix = cleanStr(m.contextPrefix, 6000);
  }
  if (m && role === 'assistant' && typeof m.kvRaw === 'string' && m.kvRaw) {
    out.kvRaw = cleanStr(m.kvRaw, 48000);
  }
  if (m && role === 'assistant' && typeof m.finishReason === 'string' && m.finishReason) {
    out.finishReason = cleanStr(m.finishReason, 24);
  }
  return out;
}

/**
 * Edit user turn at `userIndex`: keep turns strictly before it, replace with edited user input.
 * Caller removes DOM bubbles from `removedFromIndex` onward and sends `nextHistory` to model.
 */
export function truncateForUserEdit(history, userIndex, newText, contextPrefix) {
  const h = Array.isArray(history) ? history : [];
  const idx = Math.floor(Number(userIndex));
  const text = String(newText || '').trim();
  if (!Number.isFinite(idx) || idx < 0 || idx >= h.length || !h[idx] || h[idx].role !== 'user') {
    return { ok: false, reason: 'bad-index', nextHistory: h.slice(), removedFromIndex: h.length, removedCount: 0, newMessage: null };
  }
  if (!text) {
    return { ok: false, reason: 'empty', nextHistory: h.slice(), removedFromIndex: h.length, removedCount: 0, newMessage: null };
  }
  const newMessage = { role: 'user', content: text, reasoning: '' };
  const ctx = String(contextPrefix || '');
  if (ctx) newMessage.contextPrefix = ctx.slice(0, 6000);
  return {
    ok: true,
    nextHistory: h.slice(0, idx).concat([newMessage]),
    removedFromIndex: idx,
    removedCount: h.length - idx,
    newMessage
  };
}

/**
 * Regenerate assistant turn at `assistantIndex`: drop assistant message and anything after it,
 * keeping its preceding user prompt as the last history item to resend.
 */
export function truncateForAssistantRegenerate(history, assistantIndex) {
  const h = Array.isArray(history) ? history : [];
  const idx = Math.floor(Number(assistantIndex));
  if (!Number.isFinite(idx) || idx <= 0 || idx >= h.length || !h[idx] || h[idx].role !== 'assistant') {
    return { ok: false, reason: 'bad-index', nextHistory: h.slice(), removedFromIndex: h.length, removedCount: 0 };
  }
  const kept = h.slice(0, idx);
  // Ensure last kept message is a user message (standard chat completion requirement).
  while (kept.length > 0 && kept[kept.length - 1].role !== 'user') kept.pop();
  if (!kept.length) {
    return { ok: false, reason: 'no-user-before', nextHistory: h.slice(), removedFromIndex: h.length, removedCount: 0 };
  }
  return {
    ok: true,
    nextHistory: kept,
    removedFromIndex: kept.length,
    removedCount: h.length - kept.length
  };
}

/**
 * Delete a turn: deleting a user message also removes its paired assistant reply.
 */
export function removeConversationTurn(history, index) {
  const h = Array.isArray(history) ? history : [];
  const idx = Math.floor(Number(index));
  if (!Number.isFinite(idx) || idx < 0 || idx >= h.length) {
    return { nextHistory: h.slice(), removedIndices: [] };
  }
  const removedIndices = [idx];
  if (h[idx] && h[idx].role === 'user' && h[idx + 1] && h[idx + 1].role === 'assistant') {
    removedIndices.push(idx + 1);
  }
  const nextHistory = h.filter((_, i) => removedIndices.indexOf(i) === -1);
  return { nextHistory, removedIndices };
}

function escapeMdHeading(s) {
  return String(s || '').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Ollamax';
}

export function buildSessionMarkdown(session, labels = {}) {
  const title = escapeMdHeading(session && session.title);
  const userLabel = labels.user || '用户';
  const assistantLabel = labels.assistant || 'Ollamax';
  const thinkLabel = labels.thinking || '思考过程';
  const when = session && session.updatedAt ? new Date(session.updatedAt).toISOString() : '';
  const lines = ['# ' + title, '', '> Ollamax Web Playground · 100% local conversation export' + (when ? ' · ' + when : ''), ''];
  const msgs = (session && Array.isArray(session.messages)) ? session.messages : [];
  for (const m of msgs) {
    if (!m) continue;
    lines.push('## ' + (m.role === 'user' ? userLabel : assistantLabel), '');
    if (m.role === 'assistant' && m.reasoning) {
      lines.push('> **' + thinkLabel + '**');
      String(m.reasoning).split(/\r?\n/).forEach((ln) => lines.push('> ' + ln));
      lines.push('');
    }
    lines.push(String(m.content || ''), '', '---', '');
  }
  return lines.join('\n');
}

export function serializeSessionsBundle(sessions, activeId, limits = {}) {
  const maxSessions = limits.maxSessions || 16;
  const maxMsgs = limits.maxMessages || 48;
  const list = (Array.isArray(sessions) ? sessions : []).slice(0, maxSessions).map((s) => {
    const msgs = (Array.isArray(s.messages) ? s.messages : []).slice(-maxMsgs).map(cloneMessageData);
    return {
      id: cleanStr(s.id, 80),
      title: cleanStr(s.title, 64),
      customTitle: !!s.customTitle,
      createdAt: Number(s.createdAt) || 0,
      updatedAt: Number(s.updatedAt) || 0,
      messages: msgs
    };
  });
  let payload = { schema: SESSION_BUNDLE_SCHEMA, activeId: cleanStr(activeId, 80), sessions: list };
  let str = JSON.stringify(payload);
  // Bound worst-case storage footprint to ~180KB so quota never overflows unexpectedly.
  while (str.length > 180000 && payload.sessions.length > 1) {
    payload = Object.assign({}, payload, { sessions: payload.sessions.slice(0, -1) });
    str = JSON.stringify(payload);
  }
  return str;
}

export function parseSessionsBundle(raw) {
  if (!raw || typeof raw !== 'string') return { ok: false, sessions: [], activeId: '' };
  try {
    const obj = JSON.parse(raw);
    if (!obj || typeof obj !== 'object' || !Array.isArray(obj.sessions)) {
      return { ok: false, sessions: [], activeId: '' };
    }
    const sessions = [];
    for (const s of obj.sessions.slice(0, 16)) {
      if (!s || typeof s !== 'object' || !Array.isArray(s.messages)) continue;
      const cleanMsgs = [];
      for (const m of s.messages.slice(-48)) {
        if (!m || (m.role !== 'user' && m.role !== 'assistant') || typeof m.content !== 'string') continue;
        cleanMsgs.push(cloneMessageData(m));
      }
      sessions.push({
        id: cleanStr(s.id, 80) || createSessionId(s.createdAt || Date.now()),
        title: normalizeSessionTitle(s.title || '', '新对话'),
        customTitle: !!s.customTitle,
        createdAt: Number(s.createdAt) || Date.now(),
        updatedAt: Number(s.updatedAt) || Date.now(),
        messages: cleanMsgs
      });
    }
    const activeId = cleanStr(obj.activeId, 80);
    return { ok: true, sessions, activeId };
  } catch (_) {
    return { ok: false, sessions: [], activeId: '' };
  }
}
