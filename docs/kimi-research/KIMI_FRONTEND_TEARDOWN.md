# Kimi 网页前端逆向拆解报告（CSS 体系 / Token / 加载层 / 快慢根因 / 我们的吸收与超越）

> 调研对象：外部网站 Kimi 网页版（外部调研对象）。  
> 调研方法：**全量证据归档、零抽样误差** —— 原始 HTML 落盘、Playwright 运行时探针、渲染截图、以及 HTML 引用的 **35/35 份外部 CSS 全部下载入库**（非抽样推算）。  
> 原始证据永久归档在本目录：
> - `kimi_home.html`（抓取的原始 HTML）
> - `kimi_probe.json`（真实 Chromium 页面运行时探针：PerformanceNavigationTiming、资源计数、CSSOM 规则数、Token 样本、`@font-face`、DOM 几何与字体）
> - `kimi_home_rendered.png`（真实渲染截图）
> - `css/sheet_00.css` … `css/sheet_34.css`（全量 35 份外部样式表）
> - `full_css_stats.json`、`token_stats.json`（统计汇总）

---

## 1. 核心结论（TL;DR）

1. **Kimi“看起来快”的本质不是灰色骨架屏（Skeleton）**。探针里 `skels` 为空数组 `[]`，HTML 与首屏直接渲染**真实的侧栏与输入框业务 DOM**（侧栏导航项、欢迎语、快捷标签、`contenteditable` 输入框直接就在首屏 DOM 里），配合**纯系统字体栈**（零字体下载即可绘制文字）与 **`<head>` 内同步内联脚本恢复侧栏宽度变量防止 CLS 抖动**，用户第一眼看到的是“已经可用的真界面”。
2. **Kimi 的“加载态”主要是局部指示器（Spinner / 思考环），不是整页骨架块**。全量 CSS 中 loading 相关规则共 **106** 条，核心是自研 `core-spiral-loading`（14px SVG 多点错峰透明度动画）和带 `conic-gradient` + `stroke-dasharray` 的旋转圆环；关键工程细节是给指示器加 **`contain: layout paint style`**，把动画引起的重排与重绘严格锁死在自身盒子内，不污染整页渲染树。
3. **Kimi 之所以 `load` 慢（实测 `11.85s`），根因是资源加载风暴而不是 CSS 写得差**：
   - `<link rel="preload" as="script">` 高达 **162 个**（预载风暴抢占首屏带宽与连接）；
   - `rel="stylesheet"` **35 份**，原始未压缩合计 **584,351 B（≈ 570.7 KiB）**；
   - `<head>` 内同步内联了约 **48 KB 的火山引擎 `apmplus` 监控 SDK** 代码；
   - 使用 **SystemJS** 模块加载器 + 运行时模块图（首屏 performance resource 共 **250** 个，其中 `link` 类 **242** 个、`script` **5** 个）。
4. **Token 设计的精髓是“语义分层 + 预混三态（default / `-hover` / `-active`）”**，而不是每次 hover 用 `rgba()` 临时叠透明度。`Bg` 里甚至把常用半透明背景预先混好成 `--Bg-Primary70`、`--Bg-Primary90` 及各自三态变体——这样设计师调主题只需改一处色板，组件永不出现叠色发灰/不一致。

---

## 2. 实测性能与资源数据（注意区分两种测量口径）

| 指标 | 实测值 | 口径说明 |
|---|---:|---|
| 原始 HTML 文件大小（curl 落盘完整文件） | 79,791 B（≈ 77.9 KiB） | `kimi_home.html` 磁盘字节数 |
| Playwright `PerformanceNavigationTiming` TTFB | 258 ms | 真实浏览器导航计时 |
| DOMContentLoaded (`dcl`) | 3,021 ms | 真实浏览器导航计时 |
| `load` 事件完成 | 11,852 ms（≈ 11.85 s） | 真实浏览器导航计时 |
| Navigation entry `transferSize` / `decodedBodySize` | 23,727 B / 23,427 B | 浏览器 PerformanceResourceTiming 上报值（流式响应分块计量口径与落盘 curl 不同，两者分开标注，绝不混算） |
| 首屏 performance resource 总数 | 250 | `resource` 计时条目总数 |
| 首屏资源类型分布 | `{"script": 5, "link": 242, "xmlhttprequest": 3}` | `link`（CSS + 162 个 script preload）占绝大多数 |
| 线上 CSSOM 规则总数 | 3,935 条 | `document.styleSheets` 实际生效规则（含运行时注入样式） |
| `<link>` 构成 | 162 个 `preload as=script` + 35 个 `stylesheet` | 静态 HTML `<link>` 标签精确计数 |
| 35 份外部 CSS 原始总字节 | 584,351 B | 35/35 全量下载求和，零抽样 |
| `<script>` 标签总数 / 内联 / 外链 | 6 / 4 / 2 | 内联 4 段 + 外链脚本 |
| 内联 `<style>` 标签数 | 0 | 静态 HTML 内无 `<style>` 块，样式全靠 `<link>` 与运行时 CSSOM 注入 |

---

## 3. 内联脚本逐段逆向

从 `kimi_home.html` 实际提取的内联 `<script>` 长度（共 4 段）：

| 序号 | 长度（字符） | 实际身份与工程细节 |
|---:|---:|---|
| #0 | 5,106 | **自研 `kimiResourceRetry` 资源失败重试器**：给 `<script>` / `<link>` 加载失败做默认 **3 次重试**，重试过程通过 `kimiApm` 上报 `resource_load_retry` 事件，重试耗尽后标记 `failed=true`。弱网环境下不让一个 CDN 抖动直接白屏，这是它弱网“看起来稳”的原因之一。 |
| #1 | 48,013 | **内联火山引擎 `apmplus` 监控 SDK（MIT）**：整段约 48K 字符直接内联在 HTML 里，首屏就解析执行监控埋点逻辑。好处是监控 0 额外请求即刻就位；代价是白白增加首屏 HTML 体积与主线程解析执行时间。 |
| #2 | 48 | **环境标志位**：`window.OVERSEA=false; window.OVERSEA_REGION=false`，首屏同步决定国内/海外分支。 |
| #3 | 457 | **同步恢复侧栏宽度、防 CLS 脚本（仅约 457 字符，极其精妙）**：首屏绘制前同步读取 `localStorage.getItem("KIMI_SIDEBAR_WIDTH")` 并写入 `--kimi-...` 宽度 CSS 变量。代码注释特别点破了 `Number(null) === 0` 这个经典坑——必须先判断 `raw !== null`，否则首次访客 `null` 会被当成 `0`，再经 `clamp` 把默认 240px 压成 200px 侧栏，首帧后再跳回 240px 造成布局抖动。 |

外链脚本：`https://statics.moonshot.cn/kimi-web/assets/apm-plugins-2071d624e11a.js, https://statics.moonshot.cn/kimi-web/assets/system-loader-D1NB5Pj-.js`（SystemJS 模块加载器 + `apm-plugins` 监控插件）。

---

## 4. Design Token 体系拆解（342 个自定义属性）

- **唯一 CSS 自定义属性总数**：`342` 个。
- **主题作用域**：基础色板挂在 `:root` 系选择器，暗色主题集中在 `:root.dark`（该覆盖块约 **6,646** 字符，统一覆写语义变量值，组件类名无需任何改动）。
- **按前缀族分布（前 12）**：

| 前缀族 | 数量 | 代表样本与用途 |
|---|---:|---|
| `Others` | 42 | 语义化命名 Token 族 |
| `Colors` | 27 | `--Colors-KMBlue`、`--Colors-Green` 等及三态 |
| `Bg` | 27 | `--Bg-Primary`、`--Bg-Primary70` 等及三态 |
| `markdown` | 26 | Markdown 正文标题/段落/引用/列表独立色板 |
| `Syntax` | 24 | 代码块语法高亮 Token 族（关键字/字符串/注释等） |
| `Always` | 24 | 语义化命名 Token 族 |
| `MaskBg` | 24 | 语义化命名 Token 族 |
| `ui` | 22 | 排版字号梯度，如 `--ui-T2-font-size` |
| `BgGp` | 15 | 语义化命名 Token 族 |
| `Labels` | 12 | `--Labels-Primary` / `-hover` / `-active` 等三态 |
| `Fills` | 12 | 语义化命名 Token 族 |
| `kimi` | 9 | 语义化命名 Token 族 |

### 预混三态变体（最值得抄作业的地方）
看真实变量名（`token_stats.json` 样本）：
- `--Labels-Primary` / `--Labels-Primary-hover` / `--Labels-Primary-active`（文字 4 级灰度 × 3 态共 12 个）
- `--Bg-Primary70` / `--Bg-Primary90` 连同各自 `-hover`、`-active`（透明度也在 Token 层预先烘焙，组件只写 `background: var(--Bg-Primary70-hover)`）
- `--Colors-KMBlue` / `--Colors-KMBlue-hover` / `--Colors-KMBlue-active`（品牌色 27 个 token）

**为什么不直接 `opacity: 0.7` 或 `background: rgba(...)` 叠加？**
因为文字上的 `opacity` 会把子元素图标、边框一起变淡，而 `rgba` 叠在白色侧栏和叠在灰色卡片上颜色完全不同。预混成语义变量后，任何容器底色下 hover 颜色都由设计 Token 保证一致。

### 独立的 Markdown 与代码高亮 Token
Kimi 把对话正文排版单独抽了一套变量族：`markdown`（26 个）、`Syntax`（24 个代码语法高亮 token）、`md`（7 个）、`code`（5 个），加上 `ui`（22 个）排版字号梯度。**聊天产品的核心竞争力在“读长文与读代码舒不舒服”**，所以它给 Markdown 排版单独建色板和字号体系，而不是和普通按钮 UI 混用一套颜色。

---

## 5. 骨架与加载层真相

### 5.1 它不用灰色骨架块，而是“预置真实壳 DOM”
探针检测 `skels` 结果为 `[]`（空数组），`bodyText` 在首屏即包含完整侧栏与操作区文字（`新建会话`、`我的 Kimi`、`插件`、`资料库`、`尽管问，或做个 Agent 任务...` 等）。

侧栏与布局实测几何/样式：
- 侧栏 `aside.sidebar.next-sidebar`：背景 `rgb(251, 250, 249)`（暖白/米灰），文字 `rgba(0, 0, 0, 0.9)`。
- 侧栏导航项 `.next-sidebar-nav-item`（探针里出现 8 个）：高度 **36px**、圆角 **10px**、字号 **14px**、行高 **20px**——紧凑高密度的工具型侧边栏规格。
- 输入框 `.chat-input-editor`（`contenteditable`）：字号 **16px**、行高 **26px**——**16px 是为了防止 iOS Safari 聚焦输入框时触发页面自动放大（Auto-zoom）**。

### 5.2 局部加载指示器：`core-spiral-loading` 与 `conic-gradient`
全量 CSS 中抽取到的代表性规则原文（前 5 条）：

```css


.core-spiral-loading[data-v-0f8b7861]{--core-spiral-size:14px;--core-spiral-color:var(--Labels-Primary);width:var(--core-spiral-size);height:var(--core-spiral-size);color:var(--core-spiral-color);vertical-align:middle;contain:layout paint style;flex:none;display:inline-block}
.core-spiral-loading__svg[data-v-0f8b7861]{width:100%;height:100%;display:block}
.core-spiral-loading__dot[data-v-0f8b7861]{fill:currentColor;opacity:.149;animation-duration:1s;animation-timing-function:linear;animation-iteration-count:infinite;animation-fill-mode:both}
.core-spiral-loading__dot--p0[data-v-0f8b7861]{animation-name:core-spiral-loading-dot-p0-0f8b7861}
.core-spiral-loading__dot--p1[data-v-0f8b7861]{animation-name:core-spiral-loading-dot-p1-0f8b7861}
```

关键工程细节：
- 动画只改 **透明度（opacity）** 或 **transform**，不碰 width/height/top/left，避免 layout 抖动；
- 指示器容器加 **`contain: layout paint style`**，把内部动画的布局/绘制影响隔离在自身小圆点盒子内；
- 用 **`prefers-reduced-motion`** 兜底降级动画（全站共出现 **51** 次 `prefers-reduced-motion`）；
- 加载色环使用 `--loading-color-start` / `--loading-color-end` 配合 `conic-gradient` 做扫描光（暗色样本值 `#ffffffbf` → `#fff0`）。

### 5.3 CSS 特性与工程栈指纹
- 框架：Vue 3（作用域选择器带 `[data-v-xxxxxxxx]` 属性指纹）+ Naive UI（DOM 含 `n-config-provider`）+ SystemJS 运行时模块加载器。
- CSS 特性使用统计：`:has()` = True，`backdrop-filter` = True，`prefers-reduced-motion` = 51 次；**未使用** CSS `@layer`（False）、Container Queries（False）、`content-visibility`（False）。
- `@font-face` 字体：`KaTeX_AMS`, `KaTeX_Caligraphic` 等，`font-display: block`——**主要是 KaTeX 数学公式字体**；普通 UI 文字直接走系统字体栈 `-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, Roboto, "Noto Sans", Ubuntu, Can`，零网络字体阻塞！

---

## 6. 为什么“感觉快”，为什么 `load` 又慢到 11.85s？

| 维度 | Kimi 做得高明（“快/稳”来源） | Kimi 付出的代价（“慢”根因） |
|---|---|---|
| 首屏结构 | HTML 直接吐出真实侧栏与输入框，首绘即有完整界面，不用灰块占位骗眼睛 | 首屏 HTML 内联了约 48KB `apmplus` 监控 SDK，增加下载体积与首屏 JS 解析执行 |
| 字体 | UI 文本纯系统字体栈，0 字体请求、无 FOUT/FOIT | 数学公式 KaTeX 字体族较多（按需加载场景为主） |
| 防布局抖动 | `<head>` 同步内联约 457 字符恢复侧栏宽度，`raw !== null` 防 `Number(null)` 陷阱 | 35 份外链 `<link rel="stylesheet">` 属渲染阻塞资源，合计 584KB 原始体积，且 162 个 script preload 抢占连接 |
| 动画性能 | 透明度动画 + `contain: layout paint style` 隔离重排重绘 | 250 个首屏资源项，低核数设备上调度与样式计算开销大 |
| 弱网容错 | 自研 `kimiResourceRetry` 自动重试失败 script/css 最多 3 次并上报 | SystemJS 运行时动态加载模块图拉长 `load` 尾巴 |

---

## 7. 我们 Ollamax 官网的吸收与超越（逐条对照代码现状）

| 设计点 | Kimi 做法 | Ollamax 我们的实现（已落地到 `src/` 并有守卫/测试） |
|---|---|---|
| 首屏防主题闪烁（FOUC） | `<head>` 内联读 localStorage 同步写宽度 | `<head>` 内联同步脚本在 `<style>` **之前**恢复 `ollamax-theme`（支持 `system` + `matchMedia`）和 `ollamax-lang`，移除 `no-js`；守卫 **G6** 强制校验顺序 |
| 字体加载 | 纯系统字体栈（UI 零字体下载） | 正文/UI 系统字体栈；手书副标只用 **LongCang/Caveat 子集化 WOFF 内联 base64**（仅收纳页面用到的 746 个字符），**0 外部字体请求** |
| 加载/思考反馈 | `core-spiral-loading` + `contain` | Playground 加载态 transform-only 进度条；思考阶段 3 点呼吸胶囊 `.pg-thinking-pill`（staggered + `contain: layout paint style` + `prefers-reduced-motion` 降级），正文流出自动收起思考折叠区 |
| 移动端输入防缩放 | `contenteditable` 16px / 26px | 输入区字号 **16px**，小屏 iOS 聚焦不自动放大 |
| 作者样式覆盖 `hidden` | Vue 运行时管理 | `.pg-sec [hidden] { display: none !important; }` 防 `.pg-tag-badge { display:inline-flex }` 覆盖 UA `[hidden]`，E2E 逐项 `is_visible()` 断言 |
| CSS Token 未定义静默失效 | 342 个变量集中在 `:root` / `:root.dark` | 守卫 **G2（css_guard.py）** 静态审计每个 `var(--x)` 已定义、合法 fallback、JS 动态变量确有赋值，杜绝按钮透明失效 |
| 资源加载 | 162 preload + 35 份 CSS + SystemJS 图 | **单文件全内联**：`file://` 双击或断网零外部请求（`e2e_pg_sizes_offline.py` 在 `context.set_offline(True)` 下实测外部请求数 = 0） |
| 隐私与监控 | 内联约 48KB `apmplus` | **零三方埋点、零 APM**：守卫 **G7** 静态拦截 `apmplus` / `Sentry` / `GTM` / `百度统计`；Playground 对话默认只存内存、不上传云端 |
| 版本更新 | 常规刷新 | `buildId` 与 `version.json` 信标静默预取（写入缓存并校验新 HTML 指纹后才点亮 `#settingsDot`），下次刷新换新；防缓存毒化 E2E 实测 |
