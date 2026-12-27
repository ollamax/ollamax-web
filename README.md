# Ollamax 官网 · 多页解耦版、双轨版本与哈希溯源（`web.X`）与 WebGPU 本地推理实验室

- **双轨版本契约**：客户端安装包基线 `data-app-version` 对齐 GitHub Release tag 与 `version.json.tag`（当前为 `v0.0.0.1-beta2`，随 `src/data/web_releases.json` 的 `installerBaseline` 切换，下载链接绝不带 `-web.`）；官网页面自身版本为 `data-web-version = v0.0.0.1-beta2-web.X`（每次网页迭代通过 `tool/bump_web.py` 递增 `-web.X`，切换基线时重置为 `web.1`）。`version.json` 同时保留 `tag`/`version` 安装包字段与 `webVersion`/`webSeq`/`installerVersion` 网页字段，彻底解决「网页迭代快但版本号不变」的追溯难题。
- **多页架构**：废除单 HTML 长滚动堆叠，拆分为 **8 个独立页面 + 顶部 7 个平级直链**，对标 Ollama / Linear / GitHub 的官网信息架构；每页只加载自己需要的脚本分包。
- **离线即开**：`dist/`（或 Zip 根目录）下的任意 `.html` 双击即可在 `file://` 离线打开；通过 HTTP(S) 访问时自动启用按页指纹信标与「静默预取、下次刷新/手动换新」防缓存机制。

## 仓库结构（开源）

- `src/` — 权威源码：`partials/`、`pages/`、`modules/`、`styles/`、`playground/`、`core/`、`data/`、`fonts/`（开源手书字体，SIL OFL，见 `src/fonts/README.md`）、`tests/`。
- `dist/` — 由 `python3 tool/build.py` 确定性地生成的多页静态站点（8 个 HTML + `assets/` + `version.json` + `README.md`），可直接 `file://` 离线打开或任意静态托管。
- `tool/` — 构建器、双轨版本/发布元数据引擎、静态守卫 G1–G7、守卫变异自测、单元/混沌/性能/回归/E2E/压测、并行编排器 `run_all.py` 与确定性打包器 `package_zip.py`（细节见 `tool/README.md` 与 `docs/TESTING_ARCHITECTURE.md`）。
- `audit/` — 自包含的离线审计与发布完整性工具链（静态守卫 / 单元测试 / 双轨版本与发行元数据引擎 / 离线 SHA-256 校验），可独立使用，用法见 `audit/README.md`；CI 为 `.github/workflows/audit-ci.yml`。
- `docs/` — 测试方法论白皮书 `TESTING_ARCHITECTURE.md`、Kimi 前端逆向研究，以及真实 Windows GPU（Intel Arc）非 Mock WebLLM 实测记录与截图（`docs/verification/real-webllm-windows.md`）。
- `version.json` — 指纹信标（与 `dist/version.json` 内容一致）；`TEST_REPORT.md` — 全量测试报告（最新记录 `v0.0.0.1-beta2-web.4`）。
- **GitHub Pages**：推送到 `main` 后由 `.github/workflows/pages.yml` 自动重建并发布 `dist/` 到 <https://ollamax.github.io/ollamax-web/>。
- **环境变量（跨平台）**：`OLLAMAX_ROOT`（项目根目录，默认按脚本位置自动推导）、`OLLAMAX_CHROMIUM`（Chrome/Chromium 可执行文件，默认自动探测 Linux / macOS / Windows 系统 Chrome）、`OLLAMAX_NODE`（Node.js 22 可执行文件，默认 PATH 中的 `node`）。Python 依赖见 `requirements.txt`。

## 八个页面与职责

| 文件 | `data-page` | 页面职责 | 额外脚本分包（共享 `site.*.js` 之外） |
| --- | --- | --- | --- |
| `index.html` | `home` | 首屏品牌与工作台四视图预览（对话/引擎/商店/API）、3 张核心能力卡、网页试玩入口横幅、手稿品牌引子、`main` 最新 3 条提交本地快照（不发 GitHub API 请求）、FAQ、下载 CTA | 无 |
| `playground.html` | `playground` | WebGPU + WebLLM（Qwen3 0.6B/1.7B/4B）浏览器直接推理与本地端点直连、权重源/推理库源切换、**全屏对话模式**（`?fs=1` 深链 / `Esc` 退出、全屏内快捷切换模型与引擎、Kimi 式宽输入卡与凹槽小抽屉）、**SOTA Markdown 富文本（GFM 表格/嵌套与任务列表/多反引号代码/原生 MathML 公式/多语言语法高亮/流式增量块渲染）**、**WebLLM KV 前缀缓存复用指示器（`#pgKvBadge`）**、缓存与聊天记录管理 | `playground.*.js`（仅此页加载） |
| `market.html` | `market` | **插件市场（Ollamax × 魔搭 ModelScope 商城入口）**：展示社区发布在魔搭数据集 `jfjijiogkijijg/ollamax-plugins` 的真实插件（当前 7 个插件 / 5 分类 / 2 精选 / 7 个 `.7z` 包，format 1 `index.json`）；构建期写入 `src/data/market_index.json` 快照并由 `.github/workflows/sync-market.yml` 每小时自动同步；每张卡片直连魔搭 HTTPS 下载并锁定 SHA-256；支持搜索、动态分类 chips、只看精选、排序、详情弹层（完整元数据/哈希/URL/多版本/复制）；**发布者本地校验工作台**（校验 `ollamax.plugin.json`、计算真实 SHA-256、生成 `index-entry.json` 并复制发布步骤，零上传、不接触 Token）；不做浏览器假安装/假执行，桌面端读取同一份索引 | `market.*.js`（仅此页加载，零运行时外部请求） |
| `download.html` | `download` | **对标 Ollama / LM Studio / VS Code 重构的下载工作台**：OS 自动识别与规格联动卡、单一明确主按钮（macOS/Linux 如实说明当前无安装包并引导 main 提交/网页试玩，绝不放假下载钮）、**Windows 开箱即用引擎矩阵**（Vulkan 推荐 77 MB / CUDA 12.4 + cudart 1.4 GB / CUDA 13.5 + cudart 817 MB / ROCm 10.0 2.1 GB / Intel SYCL 544 MB / CPU 70 MB，Windows 实机 6/6 验证通过；诚实标注已合入 main、随下一版安装包发布）、供应链 SHA-256 哈希折叠抽屉、**100% 本机 `crypto.subtle` 拖拽/选文件验真（零上传）**、安装说明与 FAQ | 无 |
| `blueprint.html` | `blueprint` | 架构蓝图、**「一切皆插件」专区（致敬 DeepSeek Harness / Cordis，3 引擎槽位切换与可交互热插拔演示，深链直达试玩全屏）**、实时 `main` 提交概览（GitHub Commits API + 10 条快照兜底）、Agent/轨迹演示 | `blueprint.*.js`（仅此页加载） |
| `brand.html` | `brand` | 品牌起源、手绘羊驼与 **6 张手稿卡片画廊**（含跨页动作直达 `?try=` 联动） | 无 |
| `settings.html` | `settings` | 独立设置页：明暗/跟随系统、中文/English/跟随系统、双轨网页版本与安装包基线展示、按页指纹版本状态与立即更新、一键跳转哈希检索、存储清理 | `settings.*.js`（仅此页加载） |
| `releases.html` | `releases` | **独立更新日志与构建哈希溯源页**：① 展示当前运行的 `web.X`、安装包基线、本页指纹与全局 `buildId`，在线时请求 `version.json` 比对信标（一致显示 `fresh`，落后显示 `stale` 并静默预取，离线/`file://` 零请求优雅降级）；② 支持粘贴任意**全局 `buildId`（含历史 `4.1.0+73a502773c18` 复合编号）、任意单页 `data-build-id`、离线 Zip 64 位 `SHA-256`、`index.html` SHA-256、`web.X` 或历史版本标签（如 `v4.1.0`）**反查具体构建，自动列出「自该构建之后更新了哪些版本、修复/优化了哪些问题」；③ 一键复制页指纹/全局指纹/结构化 Markdown Bug 反馈模板；④ 收录 1 个当前编号版本 + 8 个**从本地真实历史 Zip 实测提取哈希的编号前构建档案**；⑤ 纯 `createElement`/`textContent` 渲染零 `innerHTML` 零 XSS，支持 `?q=`/`?f=` 深链、中英 i18n、深浅色 | `releases.*.js`（仅此页加载） |

## 指纹与防缓存契约（`ollamax-build-fingerprint/v1`）

- `version.json` 同时携带全局 `buildId`（16 位十六进制）与按页映射 `pages['<page>.html']`（各 16 位）。每个 HTML 的 `<html data-build-id>` 等于**本页** `pages` 指纹：只改 `download.html` 不会触发其他 7 页的更新。`releases.html` 通过内嵌其余各页 `livePages` 映射在浏览器端用纯 JS 同步 SHA-256 实时复算全局 `buildId`（与 `version.json.buildId` 完全一致，避免本页哈希自引用循环）。
- 守卫逻辑：后台请求 `version.json?_t=<ts>`（`cache: 'no-store'`）→ 本页指纹一致则静默不动；不一致则后台静默预取该页 HTML 与新引用资源存入浏览器 HTTP 缓存 → 下次正常导航/刷新直接读缓存换新，**绝不打断当前页面状态、不弹窗、不篡改地址栏**（含 `<base>`、`?sharecode=`、`#hash` 场景）。
- 手动更新：设置页版本面板出现新版本就绪状态与「立即启用新版本」按钮；主题、语言等个人偏好跨刷新与深度清理均保留，模型权重缓存（`webllm*`）不受深度清理误伤。

## 权威源码与构建

**不要直接编辑 `dist/` 下的生成文件。** 修改以下源码后执行 `python3 tool/build.py` 原子重建 `dist/`：

- `src/partials/`：`sprite.html`（共享 SVG 图标与手绘图形符号）、`header.html`（顶栏 7 直链 + `web.X` 徽标链接 + 移动抽屉）、`footer.html`（8 页字节一致静态标记 + 运行时增强 `#shortHash` 溯源链接）。
- `src/pages/`：`pages.json`（8 页路由/标题/bundle 配置）与 `<name>.body.html`（各页主体内容）。
- `src/data/web_releases.json`：双轨版本账本与真实历史构建哈希档案（`webSeq` 显式存储以保证 `build.py` 字节可复现，**不在构建时隐式自增**）。
- `src/modules/`、`src/styles/`：按业务解耦的 JS 模块与样式（含 `src/modules/releases/logic.mjs` 零 DOM 纯检索/SHA-256/统计引擎与 `releases-page.js` 控制器；插件市场为 `src/modules/market/logic.mjs` + `market-page.js`，全部动态 DOM 仅 createElement/textContent 零 innerHTML）；构建器负责 ESM 确定性打包、手书字体子集化并内嵌进共享 CSS、SVG 驼峰属性还原、V8 语法检查、死链/嵌套 `<a>`/ID 唯一/脚本解耦断言、内容哈希命名 `assets/` 与按页 `buildId` 计算。
- `src/data/market_index.json`：魔搭插件索引的构建期快照（`schema: ollamax-market-snapshot/v1`）。更新或校验：`python3 tool/sync_market_index.py --out src/data/market_index.json`、`python3 tool/sync_market_index.py --check-only src/data/market_index.json`；发布者把 `.7z` 与更新后的 `index.json` 上传到魔搭数据集后，页面与桌面端读取同一份索引。
- `src/template.html` 与 `tool/legacy/make_pages.py` 为最初从单页抽取的遗留参考（已归档并加防误执行退出），正常迭代**绝不运行**它覆盖手工维护的 partials。

### 每次网页迭代的标准发布流程

```bash
# 1. 先打包上一版（若尚未打包）并把其文件名传给 --zip，旧构建的真实 buildId/按页指纹/Zip SHA-256 会自动封存进历史
python3 tool/bump_web.py \
  --item "fix:修复某问题|Fixed an issue" \
  --item "feat:新增某能力|Added a capability" \
  --zip ollamax-previous-build.zip --dry-run   # 先预演（不写文件）

python3 tool/bump_web.py \
  --item "fix:修复某问题|Fixed an issue" --zip ollamax-previous-build.zip   # 确认后正式递增 web.X 并封存旧构建
python3 tool/build.py                                                     # 原子重建 dist/（可复现，同输入同哈希）
```

- `bump_web.py` 也会把项目根目录上一次构建留下的 `version.json` 中的 `buildId` 与 `pages` 自动封存到即将被替换的 `isLiveBuild` 旧条目，确保 `web.1`、`web.2`……每个正式编号版本日后都能被它自己的真实全局/按页哈希搜到。

## 网页端本地推理与隐私说明

- **两种解耦后端**：「浏览器 WebGPU（WebLLM）」无需下载安装 Ollamax，Qwen3-0.6B（权重约 319.8 MiB，9 分片）直接在浏览器显卡上运行；「本地端点直连」连接本机 Ollama/Ollamax（默认 `http://127.0.0.1:11434`）。脚本严格分包后，非试玩页完全不加载 WebLLM 代码。
- **国内 WiFi 友好源**：权重源默认**魔搭 ModelScope**（阿里云国内 CDN），可切 `hf-mirror` 或 HF 官方；WASM 推理库默认 **Gcore**，备选 jsDelivr / Fastly。JS 运行库 `@mlc-ai/web-llm@0.2.89` 采用三源**错峰对冲**加载（主源超约 2.5s 未完成才触发备选竞速），避免同时拉三份 6.8MB 库挤占带宽，定时器与 `AbortSignal` 严格清理。
- **隐私与可控删除**：对话与权重留在本地不上传云端，聊天默认仅存内存；「清空聊天记录」「删除本地模型缓存」均需两步确认，删模型只清 `webllm*` 前缀缓存，绝不清空 `localStorage` 或触碰其他缓存。
- **环境要求**：WebLLM 模式需支持 WebGPU 的浏览器（Chrome/Edge 113+、Safari 26+ 并开启硬件加速）；不支持 WebGPU 时如实提示并引导切换本机端点，绝不伪造模型回复。

## Markdown、流式调度与推理性能设计（源码级对齐 WebLLM v0.2.89）

- **零 `innerHTML` 纯 DOM AST Markdown 渲染器**（`src/playground/rich-text.mjs`）：支持 1–6 级标题、带列对齐与 `\|` 转义的 GFM 表格（附复制表格工具条）、任务列表（`[x]`/`[ ]`）与缩进嵌套列表/有序 `start`、多行与嵌套引用块、多反引号行内代码、自动识别裸 URL 并剥离中文标点、`**`/`*` 嵌套强调。
- **原生 MathML 数学渲染**（不引第三方重型 KaTeX 字体与脚本）：LaTeX 子集先编译为纯数据 AST（`parseMathToTree`，标签白名单限定 MathML Core 节点，无属性注入面），再由控制器 `document.createElementNS(MathML_NS, …)` 构建真实 `<math>` 元素，支持 `\frac`、`\sqrt[n]`、`\sum`（上下限 `munderover`）、`\int`（`msubsup`）、希腊字母与 `\left…\right` 定界符；Pandoc 空白规则 + 金额形态识别（`$5 和 $10` 等价格不误判为公式，也不跨内部 `$` 跳跃配对）。
- **多语言代码语法高亮**（`tokenizeCodeHighlight`）：线性状态机覆盖 Python / JS·TS / C·C++ / Go / Rust / SQL / Bash / JSON / CSS / HTML·XML / YAML，严格无损切片（所有 token 拼接恒等于原代码字符串，不截断超长代码）。
- **流式增量块渲染 + 45ms 刷新合并**：块解析器前向单遍保证前 `0..n-2` 块不可变，流式期间仅重建变化的尾部块（`.pg-rich-live`），完成后统一构建干净最终富文本；DOM 刷新经最小间隔 45ms 的调度器合并（`createFrameBatcher` 注入时钟），钉底只做 `scrollTop` 写入不读取 `scrollHeight` 触发强制重排。
- **WebLLM KV 前缀缓存真实复用（最大推理提速来源）**：研读 `mlc-ai/web-llm@v0.2.89` 源码证实，`preparePrefillInput` 逐字符串比较历史消息三元组，一旦不一致或上轮 `finish_reason` 为 `abort`/`length` 就 `resetChat()` 全量重算 prefill。原先把剥掉 `<think>` 的 `content` 回传，思考模型第 2 轮起 100% 触发 KV 失效。现控制器在每条 assistant 消息上持久化不可变 `kvRaw`（原始 `delta.content` 拼接），正常结束时 `delta.content` 拼接严格等于引擎内部 `outputMessage`，历史回传完全对齐引擎内部记录，实现跨轮免重算前缀；通过 `planWebLlmKvReuse` 与 `#pgKvBadge` 实时如实展示「KV 缓存命中 / 全量预填 / 上轮停止重建 / 裁剪或编辑重建」原因，不编造加速倍率。
- **SSE 解析严格 O(N)**（`protocol.mjs`）：单遍流式状态机只扫描新到达 chunk 的字符（`lineParts` 分段暂存、行尾一次性 `join`），用 `pendingCR` 正确处理跨块 `\r\n` 与尾 `\r` 暂存语义；消除长 JSON 事件碎块到达时的 O(N²) 重扫与 V8 深 ConsString 退化。
- **推理请求参数减负与精准吞吐**：WebLLM 默认关闭 `enable_latency_breakdown` 逐 token 6 组时间戳剖析与跨 Worker 回传（高级采样面板 `#pgLatencyBreakdown` 可手动开启），同时保留 `usage.extra` 的精确 `prefill_tokens_per_s` / `decode_tokens_per_s` / `time_to_first_token_s`；省略中性 `presence_penalty: 0` 与 `repetition_penalty: 1`（非中性惩罚参数仍照发）；无 `usage.extra` 时优先用首末 token 区间估算解码速度并标记 `decodeEstimateMethod`。默认最大生成 token 数提升至 `1024`（可选 128–4096）。

## 测试与交付

- `python3 tool/run_all.py --workers 2 --full`：一键运行纯逻辑 `<1s` 三线（单测 `tool/unit/*.test.mjs` / 6 组静态守卫 G1–G7 与 19 个变异自测 / 10 域确定性种子混沌模糊）→ 多进程并行浏览器 E2E（含 Markdown/KV 专项 `e2e_pg_md_math_kv_sota.py`、双轨版本与哈希检索专属 `e2e_releases_changelog.py`、插件市场全流程 `e2e_market.py`）与多页功能/指纹守卫回归 → 分片多进程全尺寸压测 → `--full` 时追加真实非 Mock WebLLM（SwiftShader 软件 WebGPU）隔离验证车道。详见 `tool/README.md` 与 `TEST_REPORT.md`。
- `python3 tool/package_zip.py --zip <名字>.zip --release-dir <临时目录>`：确定性打包（Zip 根直接含 8 个 HTML、`assets/`、`version.json`、`README.md` 等），自动做 CRC + SHA256 清单核对 + 全新临时目录解压后在完全断网 `file://` 下遍历 8 页 × 4 尺寸、实测跨页点击与离线 `releases.html` 历史哈希反查。
- `docs/`：测试方法论白皮书与 Kimi 前端逆向拆解报告（含原始证据）。
- `audit/`：独立的审计核心（6 项静态守卫、31 项单元测试、双轨版本/发行元数据引擎、离线 SHA-256 校验），与 `tool/` 的完整测试体系互为补充；CI 见 `.github/workflows/audit-ci.yml`。
- 跨平台说明：所有脚本默认按自身位置推导项目根目录，无需修改路径；在 Windows 上安装 `requirements.txt` 后，可用系统 Chrome 直接运行浏览器 E2E（`OLLAMAX_CHROMIUM` 可显式指定浏览器路径），真实 WebLLM 验证见 `tool/e2e/e2e_real_webllm.py`（Linux/SwiftShader 可行性车道）`tool/e2e/e2e_real_webllm_win.py`（Windows 真 GPU 有头 Chrome 车道）与 `tool/e2e/e2e_real_webllm_recovery_win.py`（Windows 真 GPU 卸载释放后免重下缓存自动恢复车道，固定端口 `OLLAMAX_WEBLLM_PORT` 复用缓存），实测记录见 `docs/verification/real-webllm-windows.md`。

