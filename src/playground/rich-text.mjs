/**
 * Ollamax Playground · Safe Rich-Text AST, Math AST & Code Tokenizers (pure ESM, DOM-free)
 * Produces plain data ASTs only — the controller renders them with createElement + textContent.
 * Zero HTML string injection surface; linear-time scanning with bounded inputs (no ReDoS).
 */

const MAX_MD_CHARS = 80000;
const MAX_INLINE_CHARS = 16000;
const MAX_BLOCKS = 600;
const MAX_MATH_LEN = 2400;
const MAX_MATH_NODES = 2000;
const MAX_HL_CHARS = 80000;

function safeSlice(str, max) {
  return typeof str === 'string' ? str.slice(0, max) : '';
}

function countCh(s, ch) {
  let n = 0;
  for (let i = 0; i < s.length; i++) if (s[i] === ch) n++;
  return n;
}

function findBacktickClose(s, from, run) {
  let j = from;
  while (j < s.length) {
    if (s[j] === '`') {
      let r = 1;
      while (j + r < s.length && s[j + r] === '`') r++;
      if (r === run) return j;
      j += r;
    } else {
      j++;
    }
  }
  return -1;
}

function isCurrencyDollar(s, i) {
  // "$5 ", "$10.50," at price positions must never open inline math (LLMs mix prices and formulas constantly).
  return /^\$\d+(?:[.,]\d+)?(?=\s|$|[,.!?;:，。！？、；：)\]）】」》])/.test(s.slice(i, i + 20));
}

function findInlineMathClose(s, from) {
  const lim = Math.min(s.length, from + 900);
  for (let j = from; j < lim; j++) {
    if (s[j] === '\\') {
      j += 1;
      continue;
    }
    if (s[j] === '$') {
      const before = s[j - 1];
      const after = j + 1 < s.length ? s[j + 1] : '';
      const afterIsDigit = after >= '0' && after <= '9';
      // Currency safety: never jump over an inner unescaped '$' to pair distant prices/formulas
      return (before && !/\s/.test(before) && !afterIsDigit) ? j : -1;
    }
  }
  return -1;
}

export function parseInlineTokens(input, depth = 0) {
  const s = safeSlice(input, MAX_INLINE_CHARS);
  const out = [];
  let buf = '';
  let i = 0;
  const flushText = () => {
    if (buf) {
      out.push({ type: 'text', text: buf });
      buf = '';
    }
  };
  const isAlnum = (ch) => !!ch && /[A-Za-z0-9]/.test(ch);

  while (i < s.length) {
    const ch = s[i];
    if (ch === '\\' && i + 1 < s.length && /[\\`*_{}[\]()#+\-.!~>$|]/.test(s[i + 1])) {
      buf += s[i + 1];
      i += 2;
      continue;
    }
    if (ch === '`') {
      let run = 1;
      while (i + run < s.length && s[i + run] === '`') run++;
      const end = findBacktickClose(s, i + run, run);
      if (end > i + run) {
        let inner = s.slice(i + run, end).replace(/\s*\n\s*/g, ' ');
        if (inner.length >= 2 && inner[0] === ' ' && inner[inner.length - 1] === ' ' && inner.trim()) {
          inner = inner.slice(1, -1);
        }
        if (inner.length > 0) {
          flushText();
          out.push({ type: 'code', text: inner });
          i = end + run;
          continue;
        }
      }
      buf += '`'.repeat(run);
      i += run;
      continue;
    }
    if (depth < 4) {
      if ((ch === '*' || ch === '_') && s[i + 1] === ch) {
        const close = s.indexOf(ch + ch, i + 2);
        if (close > i + 2) {
          flushText();
          const inner = s.slice(i + 2, close);
          out.push({ type: 'strong', text: inner, children: parseInlineTokens(inner, depth + 1) });
          i = close + 2;
          continue;
        }
      }
      if (ch === '~' && s[i + 1] === '~') {
        const close = s.indexOf('~~', i + 2);
        if (close > i + 2) {
          flushText();
          const inner = s.slice(i + 2, close);
          out.push({ type: 'del', text: inner, children: parseInlineTokens(inner, depth + 1) });
          i = close + 2;
          continue;
        }
      }
      if (ch === '[') {
        const mid = s.indexOf('](', i + 1);
        if (mid > i + 1 && mid - i < 300) {
          const close = s.indexOf(')', mid + 2);
          if (close > mid + 2) {
            const label = s.slice(i + 1, mid);
            const url = s.slice(mid + 2, close).trim();
            if (/^https?:\/\/[^\s<>"'`]+$/i.test(url)) {
              flushText();
              out.push({ type: 'link', text: label, href: url });
              i = close + 1;
              continue;
            }
          }
        }
      }
      if (ch === 'h' && (s.startsWith('https://', i) || s.startsWith('http://', i))) {
        const prevCh = i > 0 ? s[i - 1] : '';
        if (!prevCh || /[\s(（\[「>「'"]/.test(prevCh)) {
          const m = /^https?:\/\/[^\s<>"'`），。！？、；：（）「」【】《》‘’“”]+/.exec(s.slice(i, i + 600));
          if (m) {
            let url = m[0];
            while (url.length > 9 && /[.,;:!?，。！？、；：]$/.test(url)) url = url.slice(0, -1);
            while (url.endsWith(')') && countCh(url, ')') > countCh(url, '(')) url = url.slice(0, -1);
            flushText();
            out.push({ type: 'link', text: url, href: url });
            i += url.length;
            continue;
          }
        }
      }
      if (ch === '$' && s[i + 1] && s[i + 1] !== '$' && !/\s/.test(s[i + 1]) && !isCurrencyDollar(s, i)) {
        const mclose = findInlineMathClose(s, i + 2);
        if (mclose > i + 1) {
          flushText();
          out.push({ type: 'math', text: s.slice(i + 1, mclose), display: false });
          i = mclose + 1;
          continue;
        }
      }
      if ((ch === '*' || ch === '_') && s[i + 1] && s[i + 1] !== ch && !/\s/.test(s[i + 1])) {
        const prevCh = i > 0 ? s[i - 1] : '';
        if (!(ch === '_' && isAlnum(prevCh))) {
          const close = s.indexOf(ch, i + 1);
          if (close > i + 1 && !/\s/.test(s[close - 1])) {
            if (!(ch === '_' && isAlnum(s[close + 1]))) {
              flushText();
              const inner = s.slice(i + 1, close);
              out.push({ type: 'em', text: inner, children: parseInlineTokens(inner, depth + 1) });
              i = close + 1;
              continue;
            }
          }
        }
      }
    }
    buf += ch;
    i += 1;
  }
  flushText();
  return out;
}

function parseTableSeparator(line) {
  if (!line || line.indexOf('|') < 0) return null;
  const t = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  const cells = t.split('|');
  if (!cells.length || cells.length > 32) return null;
  const align = [];
  for (const c of cells) {
    const s = c.trim();
    if (!/^:?-{3,}:?$/.test(s)) return null;
    const l = s[0] === ':';
    const r = s[s.length - 1] === ':';
    align.push(l && r ? 'center' : r ? 'right' : l ? 'left' : null);
  }
  return align;
}

function isTableSeparator(line) {
  return !!parseTableSeparator(line);
}

function splitTableRow(line) {
  const raw = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  const parts = [];
  let cur = '';
  let inCode = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '\\' && raw[i + 1] === '|') {
      cur += '|';
      i += 1;
      continue;
    }
    if (ch === '`') inCode = !inCode;
    if (ch === '|' && !inCode) {
      parts.push(cur.trim().slice(0, 400));
      cur = '';
    } else {
      cur += ch;
    }
  }
  parts.push(cur.trim().slice(0, 400));
  return parts.slice(0, 32);
}

function isFenceStart(line) {
  const m = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)?.*$/.exec(line);
  if (!m) return null;
  return { char: m[1][0], len: m[1].length, lang: (m[2] || '').toLowerCase().replace(/[^a-z0-9+#._-]/g, '').slice(0, 24) };
}

function isFenceClose(line, fence) {
  const re = new RegExp('^ {0,3}\\' + fence.char + '{' + fence.len + ',}\\s*$');
  return re.test(line);
}

function isHrLine(line) {
  return /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line);
}

function listLineMatch(line) {
  return /^(\s{0,12})(?:(\d{1,4})[.)]|([-*+]))\s+(.+)$/.exec(line);
}

function startsSpecialBlock(lines, idx) {
  const l = lines[idx];
  if (/^\s*$/.test(l)) return true;
  if (isFenceStart(l)) return true;
  if (/^ {0,3}#{1,6}\s+/.test(l)) return true;
  if (/^ {0,3}>\s?/.test(l)) return true;
  if (/^ {0,3}\$\$/.test(l)) return true;
  if (/^ {0,3}(?:[-*+]|\d{1,4}[.)])\s+/.test(l)) return true;
  if (l.indexOf('|') >= 0 && idx + 1 < lines.length && isTableSeparator(lines[idx + 1])) return true;
  if (isHrLine(l)) return true;
  return false;
}

function extractTaskPrefix(text) {
  const m = /^\[([ xX])\]\s+([\s\S]*)$/.exec(text);
  if (!m) return { checked: null, text };
  return { checked: m[1] === 'x' || m[1] === 'X', text: m[2] };
}

function parseListBlock(lines, startIdx, baseIndent, ordered, depth) {
  const items = [];
  const itemDetails = [];
  let i = startIdx;
  const itemRe = ordered ? /^(\s{0,12})\d{1,4}[.)]\s+(.+)$/ : /^(\s{0,12})[-*+]\s+(.+)$/;

  while (i < lines.length && items.length < 120) {
    const im = itemRe.exec(lines[i]);
    if (!im || im[1].length !== baseIndent) break;
    const tk = extractTaskPrefix(im[2]);
    let itemText = tk.text.trim().slice(0, 1000);
    const childLines = [];
    i += 1;

    while (i < lines.length) {
      const ln = lines[i];
      if (/^\s*$/.test(ln)) {
        let k = i + 1;
        while (k < lines.length && /^\s*$/.test(lines[k])) k++;
        const nextM = k < lines.length ? listLineMatch(lines[k]) : null;
        const nextIndent = nextM ? nextM[1].length : -1;
        if (nextM && nextIndent >= baseIndent) {
          i += 1;
          continue;
        }
        break;
      }
      const leadM = /^(\s*)/.exec(ln)[1].length;
      const nestedItemM = listLineMatch(ln);
      if (nestedItemM && nestedItemM[1].length > baseIndent) {
        childLines.push(ln);
        i += 1;
        continue;
      }
      if (leadM > baseIndent && childLines.length > 0) {
        childLines.push(ln);
        i += 1;
        continue;
      }
      const anyItem = listLineMatch(ln);
      if (anyItem) break; // sibling or different-type list handled by outer parser
      if (startsSpecialBlock(lines, i)) break;
      itemText = (itemText + ' ' + ln.trim()).slice(0, 1000);
      i += 1;
    }

    let children = [];
    if (childLines.length && depth < 3) {
      // Dedent child lines by minimum indentation of non-blank lines
      let minIndent = 999;
      for (const cl of childLines) {
        if (!/^\s*$/.test(cl)) minIndent = Math.min(minIndent, /^(\s*)/.exec(cl)[1].length);
      }
      const basePad = minIndent === 999 ? 2 : minIndent;
      const dedented = childLines.map((cl) => cl.slice(Math.min(basePad, /^(\s*)/.exec(cl)[1].length)));
      children = parseMarkdownBlocks(dedented.join('\n'), depth + 1).filter((b) => b.type === 'list');
    }
    items.push(itemText);
    itemDetails.push({ checked: tk.checked, children });
  }
  return { list: { type: 'list', ordered, items, start: ordered ? startNum(lines[startIdx]) : 1, itemDetails }, nextIndex: i };
}

function startNum(line) {
  const m = /^\s*(\d{1,4})[.)]\s+/.exec(line || '');
  const n = m ? parseInt(m[1], 10) : 1;
  return Number.isFinite(n) && n >= 1 && n <= 999999 ? n : 1;
}

export function parseMarkdownBlocks(input, depth = 0) {
  const text = safeSlice(input, MAX_MD_CHARS);
  const lines = text.split(/\r?\n/).slice(0, 2400);
  const blocks = [];
  let i = 0;
  while (i < lines.length && blocks.length < MAX_BLOCKS) {
    const line = lines[i];
    if (/^\s*$/.test(line)) {
      i += 1;
      continue;
    }
    const fence = isFenceStart(line);
    if (fence) {
      i += 1;
      const codeLines = [];
      let closed = false;
      while (i < lines.length && codeLines.length < 1200) {
        if (isFenceClose(lines[i], fence)) {
          closed = true;
          i += 1;
          break;
        }
        codeLines.push(lines[i]);
        i += 1;
      }
      blocks.push({ type: 'code', lang: fence.lang, code: codeLines.join('\n'), closed });
      continue;
    }
    if (/^ {0,3}\$\$/.test(line)) {
      const first = line.trim().slice(2);
      const parts = [];
      let mathClosed = false;
      if (first.endsWith('$$') && first.length >= 2) {
        parts.push(first.slice(0, -2));
        mathClosed = true;
        i += 1;
      } else {
        if (first) parts.push(first);
        i += 1;
        while (i < lines.length && parts.length < 200) {
          const endIdx = lines[i].indexOf('$$');
          if (endIdx >= 0) {
            parts.push(lines[i].slice(0, endIdx));
            mathClosed = true;
            i += 1;
            break;
          }
          parts.push(lines[i]);
          i += 1;
        }
      }
      blocks.push({ type: 'math', text: parts.join('\n').trim(), display: true, closed: mathClosed });
      continue;
    }
    const hm = /^ {0,3}(#{1,6})\s+(.+)$/.exec(line);
    if (hm) {
      const cleanText = hm[2].replace(/\s+#+\s*$/, '').trim();
      blocks.push({ type: 'heading', level: hm[1].length, text: cleanText.slice(0, 600) });
      i += 1;
      continue;
    }
    if (isHrLine(line)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }
    if (line.indexOf('|') >= 0 && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      const align = parseTableSeparator(lines[i + 1]) || [];
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].indexOf('|') >= 0 && !/^\s*$/.test(lines[i]) && rows.length < 80) {
        const row = splitTableRow(lines[i]);
        const norm = [];
        for (let c = 0; c < headers.length; c++) norm.push(c < row.length ? row[c] : '');
        rows.push(norm);
        i += 1;
      }
      blocks.push({ type: 'table', headers, rows, align });
      continue;
    }
    if (/^ {0,3}>\s?/.test(line)) {
      const ql = [];
      while (i < lines.length && /^ {0,3}>\s?/.test(lines[i]) && ql.length < 200) {
        ql.push(lines[i].replace(/^ {0,3}>\s?/, ''));
        i += 1;
      }
      const qText = ql.join('\n');
      const qb = { type: 'quote', text: qText };
      if (depth < 3 && ql.some((x) => /^\s*>/.test(x) || /^\s*$/.test(x))) {
        qb.children = parseMarkdownBlocks(qText, depth + 1);
      }
      blocks.push(qb);
      continue;
    }
    const lm = listLineMatch(line);
    if (lm && lm[1].length <= 3) {
      const ordered = lm[2] !== undefined;
      const r = parseListBlock(lines, i, lm[1].length, ordered, depth);
      blocks.push(r.list);
      i = r.nextIndex > i ? r.nextIndex : i + 1;
      continue;
    }
    const pl = [];
    while (i < lines.length && pl.length < 120) {
      if (pl.length > 0 && startsSpecialBlock(lines, i)) break;
      if (/^\s*$/.test(lines[i])) break;
      pl.push(lines[i].slice(0, 2000));
      i += 1;
    }
    if (pl.length) blocks.push({ type: 'para', lines: pl });
    else i += 1;
  }
  return blocks;
}

/**
 * Extract a JSON candidate string even when wrapped in ```json fences.
 */
export function extractJsonCandidate(text) {
  const s = String(text || '').trim();
  if (!s) return '';
  const fence = /^```(?:json|JSON)?\s*([\s\S]*?)\s*```$/.exec(s);
  return (fence ? fence[1] : s).trim();
}

export function formatJsonSafe(text) {
  try {
    const parsed = JSON.parse(extractJsonCandidate(text));
    if (!parsed || typeof parsed !== 'object') return { ok: false, pretty: String(text || '') };
    return { ok: true, pretty: JSON.stringify(parsed, null, 2) };
  } catch (err) {
    return { ok: false, pretty: String(text || '') };
  }
}

export function looksLikeJson(text) {
  const s = extractJsonCandidate(text);
  return (s.startsWith('{') && s.endsWith('}')) || (s.startsWith('[') && s.endsWith(']'));
}

/**
 * Pure tokenizer for pretty-printed JSON — returns typed slices for safe <span> coloring.
 */
export function tokenizeJsonHighlight(text) {
  const s = safeSlice(text, 120000);
  const out = [];
  let i = 0;
  let plain = '';
  const flushPlain = () => {
    if (plain) {
      out.push({ type: 'punct', text: plain });
      plain = '';
    }
  };
  while (i < s.length) {
    const ch = s[i];
    if (ch === '"') {
      flushPlain();
      let j = i + 1;
      while (j < s.length) {
        if (s[j] === '\\') j += 2;
        else if (s[j] === '"') {
          j += 1;
          break;
        } else j += 1;
      }
      const raw = s.slice(i, j);
      let k = j;
      while (k < s.length && s[k] === ' ') k += 1;
      out.push({ type: s[k] === ':' ? 'key' : 'string', text: raw });
      i = j;
      continue;
    }
    if ((ch >= '0' && ch <= '9') || (ch === '-' && i + 1 < s.length && s[i + 1] >= '0' && s[i + 1] <= '9')) {
      flushPlain();
      const m = /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(s.slice(i, i + 40));
      const num = m ? m[0] : ch;
      out.push({ type: 'number', text: num });
      i += num.length;
      continue;
    }
    if (s.startsWith('true', i) || s.startsWith('false', i) || s.startsWith('null', i)) {
      flushPlain();
      const lit = s.startsWith('false', i) ? 'false' : (s.startsWith('null', i) ? 'null' : 'true');
      out.push({ type: 'literal', text: lit });
      i += lit.length;
      continue;
    }
    plain += ch;
    i += 1;
  }
  flushPlain();
  return out;
}

/* ------------------------------------------------------------------------- *
 *  Code Syntax Highlighter (lossless token slices, linear state machine)
 * ------------------------------------------------------------------------- */

function kwSet(words) {
  return new Set(words.split(/\s+/).filter(Boolean));
}

const KW = {
  python: kwSet('def return if elif else for while in not and or is None True False class import from as with try except finally raise yield lambda pass break continue async await global nonlocal assert match case del delattr isinstance hasattr getattr setattr super print len range self'),
  js: kwSet('const let var function return if else for while do switch case default break continue new delete typeof instanceof in of class extends super this null undefined true false import export from as async await try catch finally throw yield static get set interface type implements public private readonly protected abstract enum namespace declare void never unknown any string number boolean symbol bigint object satisfies keyof infer is asserts override module require NaN Infinity console window document Math JSON Promise Array Object String Number Boolean Set Map WeakMap Date RegExp Error'),
  c: kwSet('int char float double void long short unsigned signed struct union enum typedef static const volatile extern register inline auto if else for while do switch case default break continue return goto sizeof bool true false nullptr NULL class public private protected virtual override template typename namespace using include define nullptr_t new delete this operator friend constexpr noexcept mutable explicit final'),
  cpp: kwSet('int char float double void long short unsigned signed struct union enum typedef static const volatile extern register inline auto if else for while do switch case default break continue return goto sizeof bool true false nullptr NULL class public private protected virtual override template typename namespace using include define new delete this operator friend constexpr noexcept mutable explicit final cout cin std string vector map set unordered_map'),
  java: kwSet('int char float double void long short boolean byte var class interface extends implements public private protected static final abstract synchronized volatile transient native strictfp if else for while do switch case default break continue return new instanceof this super null true false import package try catch finally throw throws enum record sealed permits String System Override'),
  go: kwSet('package import func var const type struct interface map chan if else for range switch case default break continue return go defer select fallthrough goto iota nil true false string int int8 int16 int32 int64 uint uint8 uint16 uint32 uint64 float32 float64 bool byte rune error append make new len cap copy delete panic recover close'),
  rust: kwSet('fn let mut const static struct enum trait impl for in while loop match if else return break continue use pub mod crate self Self super where async await move ref Box Vec Option Some None Result Ok Err String str bool u8 u16 u32 u64 usize i8 i16 i32 i64 isize f32 f64 true false type unsafe extern dyn'),
  csharp: kwSet('using namespace class struct interface enum public private protected internal static readonly const virtual override abstract sealed partial async await void int string bool float double decimal var object new return if else for foreach in while do switch case default break continue true false null this base try catch finally throw throw nameof typeof get set init where Task List Dictionary Console'),
  sql: kwSet('select SELECT from FROM where WHERE group GROUP by BY order ORDER limit LIMIT offset OFFSET insert INSERT into INTO values VALUES update UPDATE set SET delete DELETE join JOIN left LEFT right RIGHT inner INNER outer OUTER full FULL cross CROSS on ON as AS and AND or OR not NOT null NULL is IS in IN like LIKE between BETWEEN exists EXISTS create CREATE table TABLE view VIEW index INDEX drop DROP alter ALTER primary PRIMARY key KEY foreign FOREIGN references REFERENCES distinct DISTINCT union UNION all ALL having HAVING count COUNT sum SUM avg AVG max MAX min MIN asc ASC desc DESC begin BEGIN commit COMMIT rollback ROLLBACK true TRUE false FALSE case CASE when WHEN then THEN end END'),
  bash: kwSet('if then fi else elif for in do done while until case esac function select time coproc return exit break continue echo printf read export local readonly declare unset shift eval exec source alias trap set cd pwd mkdir rm cp mv cat grep sed awk curl wget'),
  css: kwSet('important inherit initial unset revert auto none block inline flex grid absolute relative fixed sticky static hidden visible solid dotted dashed border box-shadow color background margin padding width height font-size font-weight display position transform transition'),
  yaml: kwSet('true false null yes no on off True False Null Yes No On Off')
};

function normalizeLangKey(lang) {
  const l = String(lang || '').toLowerCase().trim().replace(/^language-/, '').replace(/^\./, '');
  if (!l) return '';
  if (l === 'py' || l === 'python' || l === 'py3') return 'python';
  if (['js', 'javascript', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'typescript', 'node'].includes(l)) return 'js';
  if (l === 'cpp' || l === 'c++' || l === 'cc' || l === 'cxx' || l === 'hpp') return 'cpp';
  if (l === 'c' || l === 'h') return 'c';
  if (l === 'java') return 'java';
  if (l === 'cs' || l === 'c#' || l === 'csharp') return 'csharp';
  if (l === 'go' || l === 'golang') return 'go';
  if (l === 'rs' || l === 'rust') return 'rust';
  if (l === 'sql' || l === 'mysql' || l === 'postgresql') return 'sql';
  if (['sh', 'bash', 'shell', 'zsh', 'console', 'terminal'].includes(l)) return 'bash';
  if (l === 'json' || l === 'jsonc' || l === 'json5') return 'json';
  if (['html', 'xml', 'svg', 'vue', 'svelte', 'markup'].includes(l)) return 'html';
  if (l === 'css' || l === 'scss' || l === 'less') return 'css';
  if (l === 'yaml' || l === 'yml' || l === 'toml' || l === 'ini') return 'yaml';
  if (l === 'kotlin' || l === 'kt' || l === 'swift' || l === 'php') return 'java';
  return '';
}

function isIdentStart(ch) {
  return !!ch && /[A-Za-z_$ -￿]/.test(ch);
}

function isIdentChar(ch) {
  return !!ch && /[A-Za-z0-9_$ -￿]/.test(ch);
}

function scanQuotedString(s, start, quote) {
  let j = start + 1;
  while (j < s.length) {
    if (s[j] === '\\') {
      j += 2;
      continue;
    }
    if (s[j] === quote) return j + 1;
    j++;
  }
  return j;
}

function scanNumber(s, start) {
  const m = /^(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d+)?)/.exec(s.slice(start, start + 64));
  return m ? m[0].length : 1;
}

function tokenizeCStyle(s, profileKey) {
  const keywords = KW[profileKey];
  const caseInsensitive = profileKey === 'sql';
  const out = [];
  let i = 0;
  let plain = '';
  const flush = () => { if (plain) { out.push({ type: 'pl', text: plain }); plain = ''; } };

  while (i < s.length) {
    const ch = s[i];
    const ch2 = s[i + 1] || '';
    if (profileKey === 'bash' && ch === '$' && (isIdentStart(ch2) || ch2 === '{')) {
      flush();
      let j = i + 1;
      if (s[j] === '{') {
        while (j < s.length && s[j] !== '}') j++;
        j = Math.min(s.length, j + 1);
      } else {
        while (j < s.length && isIdentChar(s[j])) j++;
      }
      out.push({ type: 'var', text: s.slice(i, j) });
      i = j;
      continue;
    }
    if ((profileKey === 'bash' || profileKey === 'python') && ch === '#') {
      flush();
      let j = i;
      while (j < s.length && s[j] !== '\n') j++;
      out.push({ type: 'com', text: s.slice(i, j) });
      i = j;
      continue;
    }
    if (profileKey === 'sql' && ch === '-' && ch2 === '-') {
      flush();
      let j = i;
      while (j < s.length && s[j] !== '\n') j++;
      out.push({ type: 'com', text: s.slice(i, j) });
      i = j;
      continue;
    }
    if (profileKey === 'yaml' && ch === '#') {
      flush();
      let j = i;
      while (j < s.length && s[j] !== '\n') j++;
      out.push({ type: 'com', text: s.slice(i, j) });
      i = j;
      continue;
    }
    if (ch === '/' && ch2 === '/') {
      flush();
      let j = i + 2;
      while (j < s.length && s[j] !== '\n') j++;
      out.push({ type: 'com', text: s.slice(i, j) });
      i = j;
      continue;
    }
    if (ch === '/' && ch2 === '*') {
      flush();
      const end = s.indexOf('*/', i + 2);
      const j = end < 0 ? s.length : end + 2;
      out.push({ type: 'com', text: s.slice(i, j) });
      i = j;
      continue;
    }
    if (profileKey === 'python' && (s.startsWith('"""', i) || s.startsWith("'''", i))) {
      flush();
      const tri = s.slice(i, i + 3);
      const end = s.indexOf(tri, i + 3);
      const j = end < 0 ? s.length : end + 3;
      out.push({ type: 'str', text: s.slice(i, j) });
      i = j;
      continue;
    }
    if (ch === '"' || ch === "'" || (ch === '`' && (profileKey === 'js' || profileKey === 'bash' || profileKey === 'go'))) {
      flush();
      const j = scanQuotedString(s, i, ch);
      const raw = s.slice(i, j);
      let type = 'str';
      if (profileKey === 'json') type = raw.endsWith('"') && /^\s*:/.test(s.slice(j)) ? 'attr' : 'str';
      out.push({ type, text: raw });
      i = j;
      continue;
    }
    if ((ch >= '0' && ch <= '9') || (ch === '.' && s[i + 1] >= '0' && s[i + 1] <= '9')) {
      flush();
      const len = scanNumber(s, i);
      out.push({ type: 'num', text: s.slice(i, i + len) });
      i += len;
      continue;
    }
    if (isIdentStart(ch)) {
      let j = i + 1;
      while (j < s.length && isIdentChar(s[j])) j++;
      const word = s.slice(i, j);
      const lookup = caseInsensitive ? word.toLowerCase() : word;
      let afterIdx = j;
      while (afterIdx < s.length && s[afterIdx] === ' ') afterIdx++;
      i = j;
      if (keywords && keywords.has(lookup)) {
        flush();
        out.push({ type: 'kw', text: word });
      } else if (profileKey === 'yaml' && s[afterIdx] === ':') {
        flush();
        out.push({ type: 'attr', text: word });
      } else if (s[afterIdx] === '(') {
        flush();
        out.push({ type: 'fn', text: word });
      } else {
        plain += word;
      }
      continue;
    }
    plain += ch;
    i++;
  }
  flush();
  return out;
}

function tokenizeCss(s) {
  const out = [];
  let i = 0;
  let plain = '';
  const flush = () => { if (plain) { out.push({ type: 'pl', text: plain }); plain = ''; } };
  while (i < s.length) {
    const ch = s[i];
    if (ch === '/' && s[i + 1] === '*') {
      flush();
      const end = s.indexOf('*/', i + 2);
      const j = end < 0 ? s.length : end + 2;
      out.push({ type: 'com', text: s.slice(i, j) });
      i = j;
      continue;
    }
    if (ch === '"' || ch === "'") {
      flush();
      const j = scanQuotedString(s, i, ch);
      out.push({ type: 'str', text: s.slice(i, j) });
      i = j;
      continue;
    }
    if (ch === '#') {
      const m = /^#[0-9a-fA-F]{3,8}\b/.exec(s.slice(i, i + 12));
      if (m) {
        flush();
        out.push({ type: 'num', text: m[0] });
        i += m[0].length;
        continue;
      }
    }
    if ((ch >= '0' && ch <= '9') || (ch === '.' && s[i + 1] >= '0' && s[i + 1] <= '9')) {
      flush();
      const m = /^(?:\d*\.?\d+)(?:px|rem|em|%|vh|vw|s|ms|deg|fr|ch)?/i.exec(s.slice(i, i + 24));
      const t = m ? m[0] : ch;
      out.push({ type: 'num', text: t });
      i += t.length;
      continue;
    }
    if (isIdentStart(ch) || ch === '-') {
      let j = i + 1;
      while (j < s.length && (isIdentChar(s[j]) || s[j] === '-')) j++;
      const word = s.slice(i, j);
      let k = j;
      while (k < s.length && s[k] === ' ') k++;
      if (s[k] === ':') {
        flush();
        out.push({ type: 'attr', text: word });
        i = j;
        continue;
      }
      if (KW.css.has(word.toLowerCase())) {
        flush();
        out.push({ type: 'kw', text: word });
        i = j;
        continue;
      }
      plain += word;
      i = j;
      continue;
    }
    plain += ch;
    i++;
  }
  flush();
  return out;
}

function tokenizeMarkup(s) {
  const out = [];
  let i = 0;
  let plain = '';
  const flush = () => { if (plain) { out.push({ type: 'pl', text: plain }); plain = ''; } };
  while (i < s.length) {
    if (s.startsWith('<!--', i)) {
      flush();
      const end = s.indexOf('-->', i + 4);
      const j = end < 0 ? s.length : end + 3;
      out.push({ type: 'com', text: s.slice(i, j) });
      i = j;
      continue;
    }
    if (s[i] === '<') {
      let j = i + 1;
      let quote = '';
      while (j < s.length) {
        const c = s[j];
        if (quote) {
          if (c === quote) quote = '';
        } else if (c === '"' || c === "'") {
          quote = c;
        } else if (c === '>') {
          j++;
          break;
        }
        j++;
      }
      flush();
      const tagText = s.slice(i, j);
      // Tokenize tag name + attributes inside tagText without HTML interpretation
      const m = /^(<\/?)([A-Za-z0-9:_-]+)?([\s\S]*?)(>?)$/.exec(tagText);
      if (m) {
        if (m[1]) out.push({ type: 'pl', text: m[1] });
        if (m[2]) out.push({ type: 'kw', text: m[2] });
        const attrs = m[3] || '';
        let k = 0;
        let p = '';
        const fp = () => { if (p) { out.push({ type: 'pl', text: p }); p = ''; } };
        while (k < attrs.length) {
          const ac = attrs[k];
          if (ac === '"' || ac === "'") {
            fp();
            const e = scanQuotedString(attrs, k, ac);
            out.push({ type: 'str', text: attrs.slice(k, e) });
            k = e;
            continue;
          }
          if (/[A-Za-z_]/.test(ac)) {
            let e = k + 1;
            while (e < attrs.length && /[A-Za-z0-9:_-]/.test(attrs[e])) e++;
            const w = attrs.slice(k, e);
            let q = e;
            while (q < attrs.length && attrs[q] === ' ') q++;
            if (attrs[q] === '=') {
              fp();
              out.push({ type: 'attr', text: w });
            } else {
              p += w;
            }
            k = e;
            continue;
          }
          p += ac;
          k++;
        }
        fp();
        if (m[4]) out.push({ type: 'pl', text: m[4] });
      } else {
        out.push({ type: 'pl', text: tagText });
      }
      i = j;
      continue;
    }
    plain += s[i];
    i++;
  }
  flush();
  return out;
}

/**
 * Lossless tokenizer: concatenating all token `.text` values ALWAYS equals `String(code)`.
 */
export function tokenizeCodeHighlight(code, lang) {
  const s = String(code == null ? '' : code);
  const key = normalizeLangKey(lang);
  if (!s) return [];
  if (!key || s.length > MAX_HL_CHARS) return [{ type: 'pl', text: s }];
  if (key === 'json') {
    return tokenizeJsonHighlight(s).map((t) => ({
      type: t.type === 'string' ? 'str' : t.type === 'number' ? 'num' : t.type === 'literal' ? 'kw' : t.type === 'key' ? 'attr' : 'pl',
      text: t.text
    }));
  }
  if (key === 'css') return tokenizeCss(s);
  if (key === 'html') return tokenizeMarkup(s);
  return tokenizeCStyle(s, key);
}

/* ------------------------------------------------------------------------- *
 *  LaTeX -> MathML Core AST (pure data, no DOM, bounded, XSS-safe)
 * ------------------------------------------------------------------------- */

function mnode(tag, text, children, attrs) {
  const n = { tag };
  if (text !== undefined && text !== '') n.text = String(text);
  if (attrs) n.attrs = attrs;
  if (children && children.length) n.children = children;
  return n;
}

function mrow(children) {
  if (!children || children.length === 0) return mnode('mrow', '', []);
  if (children.length === 1) return children[0];
  return mnode('mrow', undefined, children);
}

const TEX_GREEK_LOWER = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ϵ', varepsilon: 'ε',
  zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ', lambda: 'λ',
  mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', varpi: 'ϖ', rho: 'ρ', sigma: 'σ', tau: 'τ',
  upsilon: 'υ', phi: 'ϕ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω'
};

const TEX_GREEK_UPPER = {
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ',
  Upsilon: 'Υ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω'
};

const TEX_SYMBOLS_MO = {
  times: '×', cdot: '·', div: '÷', pm: '±', mp: '∓', le: '≤', leq: '≤', ge: '≥', geq: '≥',
  ne: '≠', neq: '≠', approx: '≈', equiv: '≡', sim: '∼', propto: '∝', simeq: '≃', cong: '≅',
  to: '→', rightarrow: '→', longrightarrow: '⟶', leftarrow: '←', gets: '←',
  Rightarrow: '⇒', Longrightarrow: '⟹', Leftarrow: '⇐', Leftrightarrow: '⇔', iff: '⇔',
  mapsto: '↦', infty: '∞', in: '∈', notin: '∉', subset: '⊂', subseteq: '⊆', supset: '⊃',
  supseteq: '⊇', cup: '∪', cap: '∩', setminus: '∖', emptyset: '∅', varnothing: '∅',
  forall: '∀', exists: '∃', land: '∧', wedge: '∧', lor: '∨', vee: '∨', neg: '¬',
  lnot: '¬', perp: '⊥', parallel: '∥', mid: '|', therefore: '∴', because: '∵',
  cdots: '⋯', ldots: '…', dots: '…', vdots: '⋮', ddots: '⋱',
  circ: '∘', star: '⋆', ast: '∗', bullet: '∙', oplus: '⊕', otimes: '⊗', odot: '⊙',
  angle: '∠', triangle: '△', square: '□'
};

const TEX_FUNC_MI = new Set([
  'sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan',
  'sinh', 'cosh', 'tanh', 'log', 'ln', 'lg', 'exp', 'max', 'min', 'arg',
  'det', 'deg', 'gcd', 'dim', 'ker', 'hom', 'mod'
]);

const TEX_BIGOP = {
  sum: { sym: '∑', limits: 'underover' },
  prod: { sym: '∏', limits: 'underover' },
  bigcup: { sym: '⋃', limits: 'underover' },
  bigcap: { sym: '⋂', limits: 'underover' },
  lim: { sym: 'lim', limits: 'underover' },
  limsup: { sym: 'lim sup', limits: 'underover' },
  liminf: { sym: 'lim inf', limits: 'underover' },
  int: { sym: '∫', limits: 'subsup' },
  iint: { sym: '∬', limits: 'subsup' },
  iiint: { sym: '∭', limits: 'subsup' },
  oint: { sym: '∮', limits: 'subsup' }
};

function isMoChar(ch) {
  return /[+\-=<>*/,;:!|()[\]/]/.test(ch);
}

/**
 * Parse LaTeX subset into MathML Core AST.
 * Every text leaf goes through controller `textContent`, never HTML.
 */
export function parseMathToTree(input) {
  const s = safeSlice(input, MAX_MATH_LEN).replace(/\r?\n/g, ' ');
  let pos = 0;
  let nodes = 0;
  let aborted = false;

  const bump = () => {
    nodes += 1;
    if (nodes > MAX_MATH_NODES || pos > s.length + 8) aborted = true;
  };

  function skipSpaces() {
    while (pos < s.length && /\s/.test(s[pos])) pos++;
  }

  function readCommandName() {
    // s[pos] === '\\'
    pos += 1;
    if (pos >= s.length) return { name: '\\', raw: '\\' };
    if (!/[A-Za-z]/.test(s[pos])) {
      const ch = s[pos];
      pos += 1;
      return { name: ch, raw: '\\' + ch };
    }
    const start = pos;
    while (pos < s.length && /[A-Za-z]/.test(s[pos])) pos++;
    const name = s.slice(start, pos);
    return { name, raw: '\\' + name };
  }

  function parseGroupSeq(stopAtBrace, depth) {
    const out = [];
    while (pos < s.length && !aborted && depth < 16) {
      skipSpaces();
      if (pos >= s.length) break;
      const ch = s[pos];
      if (stopAtBrace && ch === '}') {
        pos += 1;
        break;
      }
      if (ch === '}') {
        // unmatched closing brace: emit literally, never break
        pos += 1;
        bump();
        out.push(mnode('mo', '}'));
        continue;
      }
      if (ch === '^' || ch === '_') {
        // orphan script without base: keep attached to an empty base atom
        const scripts = readScripts(depth + 1);
        if (scripts) {
          bump();
          out.push(mnode(scripts.tag, undefined, scripts.nodes));
        }
        continue;
      }
      out.push(parseSingleAtom(depth));
    }
    return out;
  }

  function readDelimToken() {
    skipSpaces();
    if (pos >= s.length) return '';
    if (s[pos] === '\\') {
      const name = readCommandName().name;
      const map = { langle: '⟨', rangle: '⟩', lbrace: '{', rbrace: '}', vert: '|', Vert: '‖', lceil: '⌈', rceil: '⌉', lfloor: '⌊', rfloor: '⌋', '.': '' };
      if (map[name] !== undefined) return map[name];
      return name.length === 1 ? name : '';
    }
    const ch = s[pos];
    pos += 1;
    return ch === '.' ? '' : ch;
  }

  function parseLeftInnerSeq(depth) {
    const out = [];
    while (pos < s.length && !aborted && depth < 16) {
      skipSpaces();
      if (pos >= s.length) break;
      if (s.startsWith('\\right', pos) && !/[A-Za-z]/.test(s[pos + 6] || '')) {
        pos += 6;
        return { nodes: out, closeDelim: readDelimToken() };
      }
      if (s[pos] === '}') {
        pos += 1;
        out.push(mnode('mo', '}'));
        continue;
      }
      if (s[pos] === '^' || s[pos] === '_') {
        const scripts = readScripts(depth + 1);
        if (scripts) {
          bump();
          out.push(mnode(scripts.sub && scripts.sup ? 'msubsup' : scripts.sub ? 'msub' : 'msup', undefined, scripts.sub && scripts.sup ? [mnode('mrow', ''), scripts.sub, scripts.sup] : [mnode('mrow', ''), scripts.sub || scripts.sup]));
        }
        continue;
      }
      out.push(parseSingleAtom(depth));
    }
    return { nodes: out, closeDelim: '' };
  }

  function readRequiredGroupNodes(depth) {
    skipSpaces();
    if (pos < s.length && s[pos] === '{') {
      pos += 1;
      return parseGroupSeq(true, depth + 1);
    }
    return [parseSingleAtom(depth + 1, false)];
  }

  function readScripts(depth) {
    let sub = null;
    let sup = null;
    for (let guard = 0; guard < 4; guard++) {
      skipSpaces();
      if (pos < s.length && s[pos] === '_') {
        pos += 1;
        if (sub === null) sub = mrow(readRequiredGroupNodes(depth + 1));
      } else if (pos < s.length && s[pos] === '^') {
        pos += 1;
        if (sup === null) sup = mrow(readRequiredGroupNodes(depth + 1));
      } else if (pos < s.length && s[pos] === "'") {
        pos += 1;
        const p = mnode('mo', '′');
        sup = sup ? mnode('mrow', undefined, [sup, p]) : p;
      } else {
        break;
      }
    }
    if (sub === null && sup === null) return null;
    return { sub, sup };
  }

  function attachScripts(base, depth) {
    const scripts = readScripts(depth);
    if (!scripts) return base;
    const isLimitsBase = base && base.attrs && base.attrs['data-limits'];
    const limitsMode = base && base.tag === 'mo' ? (isLimitsBase || 'underover') : 'subsup';
    if (limitsMode === 'underover') {
      if (scripts.sub && scripts.sup) {
        bump();
        return mnode('munderover', undefined, [stripLimitsAttr(base), scripts.sub, scripts.sup]);
      }
      if (scripts.sub) {
        bump();
        return mnode('munder', undefined, [stripLimitsAttr(base), scripts.sub]);
      }
      bump();
      return mnode('mover', undefined, [stripLimitsAttr(base), scripts.sup]);
    }
    if (scripts.sub && scripts.sup) {
      bump();
      return mnode('msubsup', undefined, [stripLimitsAttr(base), scripts.sub, scripts.sup]);
    }
    if (scripts.sub) {
      bump();
      return mnode('msub', undefined, [stripLimitsAttr(base), scripts.sub]);
    }
    bump();
    return mnode('msup', undefined, [stripLimitsAttr(base), scripts.sup]);
  }

  function stripLimitsAttr(n) {
    if (!n || !n.attrs) return n;
    const copy = { tag: n.tag };
    if (n.text !== undefined) copy.text = n.text;
    if (n.children) copy.children = n.children;
    const a = Object.assign({}, n.attrs);
    delete a['data-limits'];
    if (Object.keys(a).length) copy.attrs = a;
    return copy;
  }

  function parseCommandBase(depth) {
    const cmd = readCommandName();
    const name = cmd.name;

    if (name === 'frac' || name === 'dfrac' || name === 'tfrac' || name === 'binom') {
      const num = mrow(readRequiredGroupNodes(depth + 1));
      const den = mrow(readRequiredGroupNodes(depth + 1));
      bump();
      if (name === 'binom') {
        return mnode('mrow', undefined, [mnode('mo', '(', undefined, { stretchy: 'true' }), mnode('mfrac', undefined, [num, den], { linethickness: '0px' }), mnode('mo', ')', undefined, { stretchy: 'true' })]);
      }
      return mnode('mfrac', undefined, [num, den]);
    }

    if (name === 'sqrt') {
      skipSpaces();
      let index = null;
      if (pos < s.length && s[pos] === '[') {
        const close = s.indexOf(']', pos + 1);
        if (close > pos) {
          const subSrc = s.slice(pos + 1, close);
          pos = close + 1;
          index = mrow(parseMathSubString(subSrc));
        }
      }
      const body = mrow(readRequiredGroupNodes(depth + 1));
      bump();
      return index ? mnode('mroot', undefined, [body, index]) : mnode('msqrt', undefined, [body]);
    }

    if (name === 'text' || name === 'textrm' || name === 'mbox') {
      const children = readRawBraceText();
      bump();
      return mnode('mtext', children.join(''));
    }

    if (name === 'mathrm' || name === 'operatorname') {
      const children = readRawBraceText();
      bump();
      return mnode('mi', children.join(''), undefined, { mathvariant: 'normal' });
    }

    if (name === 'mathbf' || name === 'boldsymbol') {
      const children = readRawBraceText();
      bump();
      return mnode('mtext', children.join(''), undefined, { mathvariant: 'bold' });
    }

    if (name === 'hat' || name === 'bar' || name === 'vec' || name === 'tilde' || name === 'overline' || name === 'dot') {
      const body = mrow(readRequiredGroupNodes(depth + 1));
      const sym = name === 'hat' ? '^' : name === 'bar' || name === 'overline' ? '¯' : name === 'vec' ? '→' : name === 'tilde' ? '~' : '˙';
      bump();
      return mnode('mover', undefined, [body, mnode('mo', sym)], name === 'overline' ? undefined : undefined);
    }

    if (name === 'sum' || name === 'prod' || name === 'bigcup' || name === 'bigcap' || name === 'lim' || name === 'limsup' || name === 'liminf') {
      const info = TEX_BIGOP[name];
      bump();
      const attrs = { 'data-limits': 'underover' };
      if (name === 'lim' || name === 'limsup' || name === 'liminf') attrs.mathvariant = 'normal';
      return mnode('mo', info.sym, undefined, attrs);
    }

    if (name === 'int' || name === 'iint' || name === 'iiint' || name === 'oint') {
      bump();
      return mnode('mo', TEX_BIGOP[name].sym, undefined, { 'data-limits': 'subsup' });
    }

    if (TEX_FUNC_MI.has(name)) {
      bump();
      return mnode('mi', name, undefined, { mathvariant: 'normal' });
    }

    if (Object.prototype.hasOwnProperty.call(TEX_GREEK_LOWER, name)) {
      bump();
      return mnode('mi', TEX_GREEK_LOWER[name]);
    }
    if (Object.prototype.hasOwnProperty.call(TEX_GREEK_UPPER, name)) {
      bump();
      return mnode('mo', TEX_GREEK_UPPER[name]);
    }
    if (Object.prototype.hasOwnProperty.call(TEX_SYMBOLS_MO, name)) {
      bump();
      return mnode('mo', TEX_SYMBOLS_MO[name]);
    }

    // Escaped special char
    if (/^[{}%$&#_^|\\,;:!]$/.test(name)) {
      if (name === ',' || name === ';' || name === '!' || name === ':') {
        bump();
        return mnode('mspace', undefined, undefined, { width: '0.22em' });
      }
      bump();
      if ('{}|'.includes(name)) return mnode('mo', name === '|' ? '|' : name);
      return mnode('mtext', name);
    }

    // left / right handled by caller, here treat as transparent marker
    if (name === 'left' || name === 'right' || name === 'big' || name === 'Big' || name === 'bigg' || name === 'Bigg') {
      return mnode('mrow', '');
    }
    if (name === 'displaystyle' || name === 'textstyle') return mnode('mrow', '');

    bump();
    return mnode('mtext', cmd.raw);
  }

  function readRawBraceText() {
    skipSpaces();
    if (pos >= s.length || s[pos] !== '{') {
      if (pos < s.length) return [s[pos++]];
      return [''];
    }
    pos += 1;
    let depthB = 1;
    const start = pos;
    while (pos < s.length && depthB > 0) {
      if (s[pos] === '\\' && pos + 1 < s.length) {
        pos += 2;
        continue;
      }
      if (s[pos] === '{') depthB++;
      else if (s[pos] === '}') {
        depthB--;
        if (depthB === 0) break;
      }
      pos++;
    }
    const inner = s.slice(start, pos);
    if (pos < s.length && s[pos] === '}') pos++;
    return [inner.replace(/\\([{}%$&#_])/g, '$1')];
  }

  function parseSingleAtom(depth, allowScripts) {
    const fin = (n) => (allowScripts === false ? n : attachScripts(n, depth + 1));
    if (aborted || pos >= s.length) return mnode('mrow', '');
    const ch = s[pos];

    if (ch === '{') {
      pos += 1;
      const inner = parseGroupSeq(true, depth + 1);
      bump();
      return fin(mrow(inner), depth + 1);
    }

    if (ch === '\\') {
      if (s.startsWith('\\left', pos) && !/[A-Za-z]/.test(s[pos + 5] || '')) {
        pos += 5;
        const openDelim = readDelimToken();
        const inner = parseLeftInnerSeq(depth + 1);
        const parts = [];
        if (openDelim) parts.push(mnode('mo', openDelim, undefined, { stretchy: 'true' }));
        for (const n of inner.nodes) parts.push(n);
        if (inner.closeDelim) parts.push(mnode('mo', inner.closeDelim, undefined, { stretchy: 'true' }));
        bump();
        return fin(mrow(parts), depth + 1);
      }
      const base = parseCommandBase(depth + 1);
      return fin(base, depth + 1);
    }

    if (ch === '(' || ch === ')' || ch === '[' || ch === ']') {
      pos += 1;
      bump();
      return mnode('mo', ch, undefined, { stretchy: 'true' });
    }

    if (/[0-9]/.test(ch)) {
      const start = pos;
      while (pos < s.length && /[0-9]/.test(s[pos])) pos++;
      if (pos < s.length && s[pos] === '.' && pos + 1 < s.length && /[0-9]/.test(s[pos + 1])) {
        pos += 1;
        while (pos < s.length && /[0-9]/.test(s[pos])) pos++;
      }
      bump();
      const n = mnode('mn', s.slice(start, pos));
      return fin(n, depth + 1);
    }

    if (/[A-Za-z]/.test(ch)) {
      pos += 1;
      bump();
      return fin(mnode('mi', ch), depth + 1);
    }

    pos += 1;
    bump();
    if (isMoChar(ch) || '+-=<>*/' .includes(ch)) {
      return fin(mnode('mo', ch), depth + 1);
    }
    return fin(mnode('mtext', ch), depth + 1);
  }

  function parseMathSubString(sub) {
    const subTree = parseMathToTree(sub);
    return subTree && subTree.children ? subTree.children : [];
  }

  const top = parseGroupSeq(false, 0);
  return mnode('mrow', undefined, top);
}
