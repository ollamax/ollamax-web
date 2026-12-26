/**
 * Ollamax Plugin Market — built-in engine slots, runnable browser-sandbox sample plugins
 * and honest roadmap entries. All UI is built via ctx.h (createElement + textContent).
 */
import { estimateTokens, analyzeJson, extractMarkdownOutline, buildPromptDraft } from './logic.mjs';

export const MARKET_PLUGINS = [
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

export const MANIFEST_TEMPLATE = JSON.stringify({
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