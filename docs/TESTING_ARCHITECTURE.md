# Ollamax 测试与守卫架构白皮书（对标大厂测试方法论）

> 本文解释 `tool/` 目录背后的设计哲学：**测什么、怎么模拟、为什么快、如何做到诚实不造假**，以及为什么“1 秒以内”这个硬指标必须精确限定在**纯逻辑与静态守卫层**，而**不能拿浏览器 E2E 或真实大模型推理去凑数字**。

---

## 1. 参考的大厂方法论与我们落地的映射

| 方法论 / 出处 | 核心思想 | 在 Ollamax `tool/` 中的落地 |
|---|---|---|
| **Google Testing Pyramid / Kent C. Dodds Testing Trophy** | 测试投入应按「静态检查 → 单元测试 → 集成/契约测试 → 少量高价值端到端」分布；静态与单测跑得最多最快，E2E 只守关键用户旅程 | `tool/guards/`（7 大静态检查域，6 任务并行）→ `tool/unit/`（96 个毫秒级单测）→ `tool/chaos/`（适配器契约与故障注入集成测试）→ `tool/e2e/` + `tool/regression/`（精准的用户旅程与全站回归） |
| **Hermetic Testing（密封测试，Google 内部准则）** | 单元/逻辑测试绝不依赖真实外网、真实时钟随机性或共享端口，否则网络抖动就变成假失败 | 纯模块与适配器全部支持依赖注入（`deps.fetch`、`deps.importModule`、`deps.createWorker`、`deps.caches`、`deps.now`）；Node 单测/混沌零外网；E2E 用 `127.0.0.1:0` 临时端口起独立服务，GitHub API 用路由拦截返回可控快照 |
| **Deterministic Chaos & Fault Injection（Netflix Chaos Engineering 思想的种子化版本）** | 故障不能靠“碰运气触发”，每次故障注入必须**可复现**（给定种子必复现同一序列） | `tool/chaos/run_chaos_node.mjs` 全部使用自研 `mulberry32` PRNG（`createPRNG(seed)`），失败时打印精确 `seed`，开发者用同一个种子 100% 重放现场 |
| **Differential / Metamorphic Testing（差分测试与蜕变测试）** | 对一个复杂解析器，与其手写几百条期望值，不如用「**无关切分方式不改变语义结果**」这条蜕变不变量去轰炸它 | SSE 解析器与 `<think>` 分离器用**独立实现的整串参考模型**作预言机，对同一输入做 300 / 1,000 次随机字节/字符切分喂入流式解析器，要求最终输出逐字相等 |
| **Contract Testing（消费者-提供者契约测试）** | 不同后端只要实现同一契约，上层 UI 就能零修改切换 | `WebLLMAdapter`、`LocalHttpAdapter`、`MockAdapter` 共享 `load/chat/deleteCache/unload/dispose` 与 `onDelta({content, reasoning})` 契约；控制器只依赖 `activeAdapter()` 接口，并强制要求非 Mock 适配器不得内嵌任何假回复文案（守卫 **G3** 静态拦截） |
| **Bounded Concurrency / Resource Governor（资源配额治理）** | 盲目并行一百个进程只会把机器拖垮、引发超时抖动和 OOM | `tool/run_all.py` 用 `ProcessPoolExecutor(max_workers=2)（2 核 VM 默认 --workers 2，避免 CPU 饥饿）` 做全局并行，压测小节内部并发上限 3；本 VM 实测为 **2 CPU 核 / 4GB 内存**，4 个 Chromium 进程约 1.4GB 内存，在吞吐与稳定性之间取最优点 |
| **Flaky Test 零容忍与显式超时** | 测试里不允许“默认 30 秒干等某个选择器”，失败要快速暴露并带上现场快照 | E2E 统一 `page.set_default_timeout(6000)`（6 秒快速失败），优先用 `wait_for_function(条件)` 做事件驱动等待而非盲目长 `sleep`；任何单套件崩溃都会被 `LaneResult.run()` 捕获写入结构化 JSON 报告 |

---

## 2. “多线程并行 + 压到 1 秒以下”的诚实工程账本

### 2.1 为什么必须分层计时？
- **纯逻辑 / 静态守卫**（HTML 解析、CSS Token 审计、ESM 打包确定性、SSE/Think 解析、Store 状态机、哈希/随机数、路由指纹比对、PRNG 混沌注入）本质是 CPU 计算 + 少量文件 I/O。通过优化定时器生命周期、消除重复进程 fork，**在 2 核 VM 上跑进 1 秒是完全真实可达的硬指标**（终验实测守卫 831.7ms、单测 781.2ms、混沌 357.5ms，三个套件各自外层进程墙钟均 <1s）。
- **真实 Chromium 浏览器 E2E** 涉及 V8 编译整页 1.2MB 脚本、布局排版、CSS 动画、`requestAnimationFrame` 帧节拍（60Hz 下一帧就是 16.7ms）、合成器上屏，单次冷启动就是几百毫秒。强行要求 20 个完整浏览器交互场景在 1 秒内跑完，唯一的“办法”就是删掉交互、只截个 `about:blank` 然后谎报——我们**坚决不做这种事**。
- **真实 WebLLM 大模型推理**（Qwen3 0.6B）仅权重就有 **335,372,288 B（319.83 MiB，9 个分片）**，首次下载要十几秒，WebGPU shader 编译和预填充（Prefill）更要数秒到几十秒（在无独显的 VM 软件 Vulkan SwiftShader 上还要受软件光栅器算力上限约束）。所以这一层我们**单独隔离、单独计时、如实汇报真实产物或真实硬件错误**。

### 2.2 单测曾经 2.5 秒，怎么诚实压到 0.78 秒以内、混沌从 1.8s 压到 0.36s 的？
1. **根因定位**：用 Node TAP 输出的每条用例 `duration_ms` 分解发现，90 条测试本身的执行总耗时其实不到 0.45 秒，最慢一条仅 77ms；**剩余 1.5 秒是进程退出前在等一个孤儿定时器**。
2. **真实生产缺陷**：`WebLLMAdapter` 加载运行时走双 CDN `Promise.any` 超时对冲，`load()` 被取消/超时/快速失败后，`ensureRuntime` 内部的 `createTimeoutImport` 定时器没有被清理（默认挂 60 秒）。外层 `Promise.race` 早就结束了，事件循环里却还挂着定时器句柄阻止退出。
3. **从源头修复**（不是用 `process.exit(0)` 掩盖问题）：
   - `createTimeoutImport` 支持外部 `AbortSignal`，abort 时立即 `clearTimeout` 并摘除监听器；
   - `loadRuntimeHedged` 内部新增 `hedgeCtrl`，无论谁先胜出或全部失败，立即 `abort()` 取消所有落选镜像的定时器与监听器；
   - `WebLLMAdapter.load` 每次调用创建独立的 `hedgeCtrl` 并挂进 `activeLoadCleanup`（`finally` 必执行），保证成功、失败、取消三条路径**零残留定时器**。
4. **测试运行方式**：使用 Node 22 原生 `--experimental-test-isolation=none --test-concurrency=16`，在**单个 V8 进程内**并发执行全部异步单测，省去 10 个测试文件 fork 10 个子进程的冷启动与 CPU 争抢。所有 96 条断言（含真实 `fetch` 网络流测试）一条未删，96 条用例全量跑通外层墙钟稳定 **~0.75–0.78s**；混沌测试亦清理了 race 超时孤儿定时器，外层墙钟由 ~1.8s 降至 **~0.33–0.36s**（内部净计算 ~0.21s）。

---

## 3. `tool/` 目录结构与职责

```
tool/
├── build.py                    # 权威构建器：纯 .mjs → 命名空间打包、字体子集化内联、原生 ESM 语法检查、指纹生成
├── run_all.py                  # 总编排器：分层预算统计、ProcessPoolExecutor 并行 E2E、多线程并行压测、实时日志
├── README.md                   # 快速使用说明
├── lib/
│   ├── bundle_esm.py           # 极简确定性 ESM 打包器（无外部 npm 依赖、拒绝循环依赖）
│   ├── test_server.py          # 随机端口本地 HTTP/1.1 服务（HTML/version.json 动态覆写、故障注入、请求日志）
│   └── e2e_base.py             # LaneResult（断言记录、pageerror 捕获、异常兜底写报告）
├── guards/                     # 静态守卫（并行 6 任务，覆盖 7 大检查域 G1~G7）
│   ├── html_guard.py           # G1：id 去重、锚点闭合、SVG use/url(#)/aria/label for 闭合、meta
│   ├── css_guard.py            # G2：CSS 自定义属性 var() 定义/回退审计、JS 动态变量核对、[hidden] 保护、reduced-motion
│   ├── arch_guard.py           # G3：分层解耦、Mock 门控、隐私（禁 localStorage.clear）、XSS、外链脚本、缓存清扫域前缀
│   ├── version_guard.py        # G4：HTML data-build-id 与 version.json 对齐、产品 tag 对齐、无旧独立 Web 版本号
│   ├── bundle_guard.py         # G5：两次构建字节确定性、拒绝循环依赖、JSON 块校验、vm.Script + SourceTextModule 原生语法
│   ├── head_boot_guard.py      # G6/G7：head 防 FOUC 同步脚本在 <style> 前、离线自包含、无三方 APM/埋点
│   └── run_guards.py           # 并行执行与汇总
├── unit/                       # node:test 单元测试（11 个文件，96 条用例）
├── chaos/
│   └── run_chaos_node.mjs      # 6 大领域 6,040 次试验的种子化混沌与差分模糊测试
├── e2e/                        # Playwright 真实 Chromium 端到端测试（多进程并行）
│   ├── e2e_pg_lifecycle.py         # 加载/进度/骨架/取消、思考流与自动折叠、停止中断、RAF 120 delta 合帧、gpu-lost 故障与恢复
│   ├── e2e_pg_privacy_storage.py   # 默认仅内存、opt-in 持久化、两段删除/清空、4s 自动解除确认、主题语言键不受影响
│   ├── e2e_pg_localhttp_i18n.py    # 真实本地端点 HTTP 流式 SSE（含 UTF-8 字节跨 TCP 块）、CORS、429/404 映射、英文零残留、主题、设置页
│   ├── e2e_pg_sizes_offline.py     # 178 个视口尺寸（78 断点精确 + 100 随机 PRNG 尺寸）几何矩阵 + file:// 彻底断网零外网请求
│   ├── e2e_mock_isolation_guard.py # 无测试参数禁止 Mock、版本指纹信标对齐、静默预取下次刷新换新、防边缘缓存毒化
│   └── e2e_real_webllm.py          # 真实非 Mock WebLLM on SwiftShader 可行性测试（诚实汇报 ready 或真实 gpu-lost/网络边界）
├── regression/                 # 既有成熟回归套件（无删改语义迁入，输出改至 tool/reports/）
│   ├── test_v5_features.py     # 55 项：版本对齐、主题、全站 i18n、设置路由/键盘/重置安全、GitHub 提交策略、bfcache
│   ├── test_v5_guard.py        # 26 项：信标比对、静默预取、防缓存毒化、离线降级、bfcache 等专项
│   └── stress_test.py          # 8 节全尺寸压测（移动菜单、桌面下拉、Workbench、主旨拼贴、杂项、黑白主题、全局）
└── reports/                    # 全部结构化 JSON 报告、实时 stdout 日志、summary.json
```

---

## 4. 测试已经抓到的真实生产 Bug 清单（证明这不是摆设测试）

在本轮建设过程中，单测与混沌测试**真实揪出并推动了以下生产代码修复**（每条都附带了回归测试，防再次复发）：

1. **对冲运行时加载定时器泄漏**：取消/超时后 CDN 对冲定时器仍挂 60 秒阻止退出 → 改为全链路 `AbortController` 级联取消（既把单测从 2.5s 真实压到 0.52s，又消除了用户取消加载后后台挂 60s 闭包的生产隐患）。
2. **对冲运行时默认 `appConfig` 缺失导致首载崩溃**：首次会话未显式传 `configOpts` 时 `buildAppConfig` 未兜底默认 `prebuiltAppConfig` → 补齐兜底逻辑并锁定单测。
3. **跨会话/跨镜像模型缓存删除遗漏**：未先加载模型或换了 HF 镜像源后 `deleteCache` 可能删不干净或漏删另一精度变体 → 先 `unload()`，再调官方删除 API（try/catch 容错），最后**无条件清扫所有 `webllm*` 前缀 Cache Storage 中匹配 `cacheTag`/`wasmFileName` 的条目**；UI 删除模型遍历 `q4f16` 与 `q4f32` 两个变体，绝不误伤非 `webllm` 前缀缓存。
4. **`ThinkSplitter.end()` 返回过期 `mode`（混沌种子 `7999490` 抓出）**：未闭合 `<think>` 流结束时，内部已重置 `mode='answer'` 但返回对象仍写 `mode:'think'` → 修正为返回重置后的 `mode:'answer'`，新增单测锁定。
5. **已缓冲流点击「停止」不立即生效（混沌 180 次随机取消抓出）**：当 localhost 回环响应已全部进入 TCP 缓冲区或 `ReadableStream` 忽略 abort 信号时，`reader.read()` 仍会返回已入队数据直到 `[DONE]`，导致用户点了停止还继续追加文本 → `LocalHttpAdapter` 读取循环在 `await reader.read()` **前后双重检查 `signal.aborted`** 并立即 `reader.cancel()`。
6. **HTTP 错误分类粗糙 / JS TypeError 误判为断网**：原逻辑用 `err.stack` 匹配网络正则且把所有 `phase='chat'` 的 `TypeError`（包括代码 bug 的 `Cannot read properties of undefined`）都当断网报错，HTTP 401/404/429/5xx 没有专门指引 → 改为精确匹配 `shortMsg` 与 `err.code`，`LocalHttpAdapter` 附结构化 `err.status`，新增 `rate-limit` / `auth-required` / `not-found` / `server-error` 中英文可执行指引，并在 E2E 中验证 429 在真实 DOM 显示「限流」。
7. **单帧解析异常可中断整条流**：`parseChatCompletionDelta` 未防宿主异常 getter/Proxy，且流循环消费帧时外层无 try/catch → 双层容错，单帧损坏直接跳过、绝不影响后续正常 token。
8. **错误对象炸弹防护**：`normalizeGenerationError` 读取 `err.message/stack/name` 若遇到 getter 抛错对象会直接崩溃，且超长堆栈文本会撑爆气泡 DOM → 全部 `try/catch` 兜底，展示文案 `shortMsg` 截断至 300 字，`context` 非对象时安全归一。
9. **设置页 Escape 返回锚点被原生锚点跳转覆盖**：离开设置时 `location.hash = dest` 触发浏览器延迟原生锚点滚动，覆盖 `leaveSettings` 里 rAF 恢复的精确阅读像素 → 改用 `history.replaceState` 无跳转改 hash + 双 rAF 像素恢复 + `leaveSeq` 令牌防过期回调。

---

## 多页解耦架构专项补充（v0.0.0.1-beta1 多页版）

废除单 HTML 长滚动后，测试体系同步升级为「多页信息架构 + 按页指纹 + 跨页动作路由」三层防线：

1. **按页脚本解耦守卫（G3 `arch_guard.py`）**：`playground.*.js` 只允许出现在 `playground.html`，`window.OllamaxPG` / `OllamaxPlayground` 在非试玩页必须为 `undefined`；`blueprint.*.js` 与 `settings.*.js` 同理；首页只读本地提交快照前 3 条，绝不发起 GitHub API 请求。变异自测 `M12` 专门验证在首页注入试玩分包会被立即拦截。
2. **按页构建指纹契约（G4 `version_guard.py` + `test_v5_guard.py`）**：`version.json` 同时含全局 `buildId` 与 `pages['<file>.html']`，HTML 的 `data-build-id` 严格等于本页指纹（`M4` 变异必抓）。`T10` 验证只改 `download.html` 指纹时，`index.html` 保持 `latest` 零预取，仅 `download.html` 进入 `ready` 且只预取自身 URL。`T2b` 验证跨页真实点击链接直接从 HTTP 缓存读到预取新版本，0 次服务端 HTML 请求。
3. **跨页动作深链（`?try=<act>`）与条件等待准则**：手稿 6 个动作按钮跨页跳转到 `index.html?try=...` 或 `blueprint.html?try=...` 后，由 `applyQueryView` 先用 `history.replaceState` 清掉 `try`/`view` 与 `hash`（杜绝原生锚点跳转抢夺动作滚动），再调用 `OllamaxRunTryAction(act)` 执行动作与平滑滚动。测试侧对这类「异步启动 + 平滑滚动 + 展开过渡动画」断言一律采用**有界 `wait_for_function` 真实几何条件等待**（如 `#stage.top ∈ [nav-2, nav+70]`、FAQ 面板高度 `>30`），禁止依赖固定 `sleep` 或在动画未起步的平坦期判定滚动稳定的写法——避免多进程并发抢占 2 核 CPU 时的假失败，同时保留超时如实判失败的严格性。

