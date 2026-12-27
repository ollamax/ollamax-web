# Ollamax 官网测试与审计报告 — v0.0.0.1-beta2-web.1（基线切换至 beta2 已发布版）

- 测试对象构建：`buildId=12303e7340628b28`，`tag=v0.0.0.1-beta2`，`webVersion=v0.0.0.1-beta2-web.1`，`webSeq=1`
- 安装包发布状态：`installerReleasePublished=true`，`installerSha256=72f2f9bfc57f86c1cc17e6b864debea6dc510611f70d83aec581f961b746b5d2`，`livePublishedTag=v0.0.0.1-beta2`
- 生成时间：2026-12-26（UTC+8），全部数字来自本轮 `tool/reports/*.json` 与前台实测输出，零编造。

## 总结论

- **累计执行断言通过数：19,433 / 19,433，失败 0 项**（口径：纯逻辑 17,508 + 守卫变异自测 37 + 13 条 E2E 车道 314 + 回归套件 75 + 多尺寸压测 1,492 + 真实 WebLLM 7；各分片内部按各自脚本计数规则统计）。
- `<1s` 纯逻辑三件套墙钟与内部耗时**全部 < 1,000 ms**。

## 1. 纯逻辑 `<1s` 三件套与守卫变异自测

| 套件 | 通过/总数 | 墙钟 (ms) | 内部执行 (ms) | `<1s` 门禁 |
|---|---:|---:|---:|---|
| `unit_tests` | 158/158 | 953.2 | — | PASS |
| `static_guards` | 6/6 | 777.3 | 548.76 | PASS |
| `chaos_fuzz` | 17344/17344 | 840.9 | 691.07 | PASS |
| 守卫变异自测 `self_test_guards.py` | 37/37 | — | 同进程引擎测试 | 非墙钟门禁 |

## 2. 多浏览器并行 E2E 车道（13/13 车道全过）

| 车道 | 通过/总数 | 墙钟 (s) | 报告写入时间 |
|---|---:|---:|---|
| `e2e_pg_lifecycle` | 32/32 | 11.1 | 12:43:10 |
| `e2e_pg_privacy_storage` | 24/24 | 12.9 | 12:43:11 |
| `e2e_pg_localhttp_i18n` | 20/20 | 11.5 | 12:43:21 |
| `e2e_pg_sizes_offline` | 9/9 | 58.9 | 12:44:11 |
| `e2e_mock_isolation_guard` | 14/14 | 12.6 | 12:43:34 |
| `e2e_pg_mirrors_cn` | 26/26 | 14.8 | 12:43:50 |
| `e2e_pg_sota_models_sampling` | 30/30 | 12.0 | 12:44:03 |
| `e2e_pg_sota_markdown_actions` | 13/13 | 12.5 | 12:44:16 |
| `e2e_pg_sota_sessions_builtin` | 21/21 | 14.7 | 12:44:26 |
| `e2e_pg_fullscreen_plugins` | 28/28 | 34.7 | 12:44:51 |
| `e2e_pg_md_math_kv_sota` | 16/16 | 20.0 | 12:44:46 |
| `e2e_releases_changelog` | 59/59 | 72.7 | 12:46:00 |
| `e2e_download_prerelease` | 22/22 | 23.3 | 12:45:15 |

- 13 条 E2E 车道合计断言：**314/314**，失败 0。

## 3. 回归、多尺寸压测与真实 WebLLM 推理

| 套件 | 通过/总数 | 说明 |
|---|---:|---|
| `test_v5_features.py` | 47/47 | 最终已发布 `dist/` 前台串行重跑（跨页返回状态保持等 6 大组） |
| `test_v5_guard.py` | 28/28 | 最终已发布 `dist/` 前台串行重跑（含按页选择性更新不串扰） |
| `stress_test.py`（`run_all` 10 分片并集） | 1492/1492 | 7 大区块分布 mobile-menu 179 + desktop-flyout 210 + workbench 483 + manifesto 360 + misc 90 + modes 34 + global 136 = 1,492；与不分片基准多重集比对完全一致 |
| `e2e_real_webllm.py`（真实非 Mock） | 7/7 | 真实 ModelScope Qwen3-0.6B + WebLLM + Chromium SwiftShader 软件 WebGPU 推理，wall=108.0s（CPU 软渲染耗时，不代表物理 GPU 速度） |

## 4. 本轮新发现并修复的真实 Bug（测试驱动的硬成果）

1. **下载页复检按钮随横幅消失的真实交互 Bug**：原 `#dlxCheckReleaseBtn` 放在预发布横幅内部，当在线检测返回 `published_nohash` 或 `published` 横幅隐藏后按钮一起消失，用户无法复检。已移至常驻 `.dlx-live-check-bar` 容器内，复检链路新增 E2E 覆盖。
2. **`run_all` 分片器静默漏测深度交互覆盖的隐藏 Bug**：`wb_full`（7 个深度交互尺寸）全部位于 `wb_geo`（13 个尺寸）偶数位，原分片同时对两个列表独立切片导致第 2 片 `full` 成员交集为空，静默漏掉 3 个深度尺寸共 106 项检查（分片仅得 377 而非 483）。已改为确定性均衡交错置换 + 完整 `wb_full` 成员集合，使两片分到 4/3 个深度尺寸，**并集精确恢复 483 项且 Counter(name) 多重集与不分片完全一致**。同时通过单分片 section 纯度检查确认其余区块零串味。
3. **测试脚本自身契约过期与顺序依赖问题修复**：`e2e_download_prerelease.py` 重写为“预发布/已发布双态皆测”（在隔离临时目录分别用 `release_meta.py` 构建双态真实页面，实测 22/22 通过，不硬编码 `releasePublished` 值）；`e2e_releases_changelog.py` 修复 `C0` 对前序输入框残留值的隐式依赖与 `I6` 断言顺序（59/59 通过）。

## 5. 运行环境异常与处理记录（诚实透明）

本轮首次启动 `run_all.py --workers 2 --full` 后台任务时，云主机容器层在约 12:46 被平台重启（内核 uptime 未归零、`/home/user` 挂载盘持久化完好、容器 `/tmp` overlayfs 清空、容器内后台进程全部终止）。后台任务在 12:41 已完成 `<1s` 三件套与守卫变异自测，12:42–12:46 已完成 13/13 浏览器车道全绿，随后在回归阶段中断。恢复后我们**未混用旧数据冒充整跑**，而是：
- 对最终已发布 `dist/` 前台串行重跑 `test_v5_features` / `test_v5_guard`（47/47、28/28）；
- 用 `run_all.py` 原生 10 分片参数分批前台跑完压测并验证各分片报告纯正及多重集无损（1,492/1,492）；
- 前台单独实跑真实非 Mock WebLLM 车道（7/7）。

## 6. beta2 安装包哈希三方核验记录

| 文件 | 字节数 | SHA-256 | 核验来源 |
|---|---:|---|---|
| `OllamaxSetup.exe` | 26,814,206 | `72f2f9bfc57f86c1cc17e6b864debea6dc510611f70d83aec581f961b746b5d2` | 本机 `sha256sum` == GitHub `SHA256SUMS.txt` == GitHub Release 页面 `asset.digest` 三方一致 |
| `sbom.cyclonedx.json` | 600,700 | `b70e0d8d1e008c03157e0f69bb8003db46e2ef1aaff27b69c51592dc8c417b20` | 三方一致 |

备注：`OllamaxSetup.exe.sigstore.json`（8,769 B）与 `ollamax-harden.cyclonedx.json` 已随 Release 挂载，但未列入 `SHA256SUMS.txt`（本报告不做超出来源的签名验证声明，未在本机执行 cosign verify）。历史封存包 `ollamax-web1-dualtrack-changelog.zip` 与 `ollamax-multipage-sota-md-kv.zip` 的 SHA-256 已复核未发生一字节变化。

## 7. v0.0.0.1-beta2-web.2 — 插件市场（Plugin Market）验证记录

- 版本递增：`v0.0.0.1-beta2-web.1`（已上线 7 页构建 `buildId=12303e7340628b28`）以真实 7 页指纹封存；当前构建 `v0.0.0.1-beta2-web.2`，`globalBuildId=f1f874bfe8a372b0`，8 页（index / playground / market / download / blueprint / brand / settings / releases），独立 `market.*.js` 分包仅在 `market.html` 加载。
- 纯逻辑快速层（`run_all.py --fast-only`）：静态守卫 6/6（~480 ms）、单元测试 168/168（5 进程并行分片，~0.85–0.94 s）、混沌 17,344/17,344（~0.6 s）。
- 插件市场专项：`e2e_market.py` 64/64（11 卡片 3/5/3 分布、搜索/分类/只看已安装/排序/空状态、安装/刷新持久化/停用/启用/卸载、Token 估算器、JSON 诊断（含第 3 行第 8 列语法定位）、Markdown 大纲（围栏忽略/锚点去重）、提示词工坊、纸感主题跨页持久与还原、EN 零 CJK、暗色、320–2560px 11 尺寸零溢出、零外部请求、零 pageerror）。
- 回归与发布：`e2e_download_prerelease` 22/22；`e2e_releases_changelog` 59/59；`test_v5_features` 47/47；`test_v5_guard` 28/28；守卫变异自测 37/37；`stress_test.py` 1,539/1,539。修复既有测试在 Windows 上的路径/权限/生日悖论抖动问题后，全量编排器可复现全绿。
## 8. v0.0.0.1-beta2-web.3 — 插件市场接入魔搭 ModelScope 验证记录

- 版本递增：线上 `v0.0.0.1-beta2-web.2` 以真实线上指纹 `buildId=cc0110fb73575565` 封存；当前构建 `v0.0.0.1-beta2-web.3`，`globalBuildId=57144236e4b6eba3`，8 页（market 页 `data-build-id=869053639a1d80bc`）。`src/data/web_releases.json` 已记录 6 条中英文变更项。
- 数据源：魔搭数据集 `jfjijiogkijijg/ollamax-plugins`，快照修订 `57d8c00f`（7 插件 / 5 分类 / 2 精选 / 7 个 `.7z` 共 5.7 KB）；`tool/sync_market_index.py --check-only src/data/market_index.json` 通过；新增 `.github/workflows/sync-market.yml` 每小时同步，有差异才提交并 `gh workflow run pages.yml` 触发部署。
- 页面改造：移除旧版 11 个浏览器假插件沙箱与全站 paper-theme localStorage 演示；新页面只做真实展示、直连魔搭 HTTPS 下载、详情弹层、本地发布者校验（校验 `ollamax.plugin.json`、WebCrypto/纯 JS SHA-256、生成并下载 `index-entry.json`、复制发布步骤），零上传、零运行时外部请求。
- 页面体验修复：卡片去除与底部作者行重复的作者标签；更新日志「此构建之后」摘要改为优先展示最新 3 个版本与最新修复列表（避免 web.3 发布后旧构建卡片摘要遗漏最新版本）。
- 纯逻辑快速层（`tool/run_all.py --fast-only`）：单元测试 166/166（5 分片并行，wall≈0.89 s）、静态守卫 6/6（wall≈0.78 s）、混沌 17,344/17,344，三项均 <1s 且全绿。
- 专项 E2E：`e2e_market.py` 47/47（真实下载链接、搜索/分类/精选/排序/空态、详情弹层与复制、EN 零 CJK、上传校验与真实 SHA-256 匹配、`index-entry.json` 下载、UI/contributes 清单、未知字段提醒、11 视口无溢出、深浅色、零外部请求/零 pageerror）；`e2e_download_prerelease.py` 22/22；`e2e_releases_changelog.py` 59/59。
- 全量编排：`tool/run_all.py --workers 2` 的 17 条浏览器车道中 15 条直接通过、压测 1,539/1,539 通过；首跑暴露的 2 条测试契约过时（模拟构建目录未复制新增的 `sync_market_index.py`；旧构建摘要只取最早 3 个版本）均已修复并复跑通过。
- 离线整站包：`ollamax-web-beta2-web3.zip`（6,170,868 B），CRC/SHA-256 与解压后断网 `file://` 8 页 × 4 尺寸及跨页点击验收通过（`tool/package_zip.py` 返回 0）。

## 9. v0.0.0.1-beta2-web.4 — Windows 开箱即用引擎矩阵验证记录

- 版本递增：线上 `v0.0.0.1-beta2-web.3` 的真实线上指纹封存为 `buildId=bb44b661229b89ec`、`download.html=3933967fa05cc1c2`；当前构建 `v0.0.0.1-beta2-web.4`，`globalBuildId=8941e135541ec19a`，8 页（index `f5a1d053a75909f4` / playground `816614308e6a59db` / market `7705434d49b2cfd0` / download `c1639e4c333ea5ff` / blueprint `9590f8e8a90d12e3` / brand `11c8567de359ce4f` / settings `4b0523cab2d88bd4` / releases `0c256a630cb7cba6`）。`src/data/web_releases.json` 已记录 5 条中英文变更项。
- 下载页新增「Windows 开箱即用」专区：6 套官方 llama.cpp b13494 加速引擎（Vulkan 推荐 77 MB、CUDA 12.4 + cudart 1.4 GB、CUDA 13.5 + cudart 817 MB、ROCm 10.0 2.1 GB、Intel SYCL 544 MB、CPU 兜底 70 MB）及 Windows 实机 6/6 通过状态；明确标注当前 GitHub Release 仍是 beta2（26.8 MB），预装引擎与插件市场位于 main（#31–#37），随下一版安装包发布后生效——不把未发布能力伪装成当前下载包已内置。
- 同步更新：首页 hero 与「推理引擎想换就换」能力卡强调 6 后端预装与仍可替换自编译 llama.cpp；蓝图页 `commits_snapshot.json` 刷新至 #37（#30 即时模型搜索、#31 7z 安装 + 魔搭源、#32 插件宿主/市场 API、#33 插件 UI + 沙箱运行时、#34 本地 GGUF 导入、#35 HF 镜像/多线程/GGUF 转换、#36 加速引擎包、#37 安装包预装引擎包）。
- 专项 E2E：`e2e_download_prerelease.py` 25/25（新增引擎矩阵桌面 6 卡精确体积与 `next` 诚实状态、EN 零 CJK、390px 单列零横向溢出；原有预发布/已发布双态、SHA-256、零外部请求等全部保持）；`e2e_releases_changelog.py` 59/59。
- 全量验证：`tool/run_all.py --workers 2` 全绿，17 条浏览器车道全过（含 15 条功能 E2E、`test_v5_features` 47/47、`test_v5_guard` 28/28）、压测 1,539/1,539、总耗时 369.06s；快速线单元测试 166/166（847.4 ms）、静态守卫 6/6（752.8 ms）、混沌 17,344/17,344（620.8 ms），三项均 <1s。
- 本地视觉：`web4-download-desktop.png` / `web4-download-mobile.png` 截图核对，1440px 三列卡片（面板高 511px）与 390px 单列（面板高 1219px）均零横向溢出、零 console error；页面 `data-web-version=v0.0.0.1-beta2-web.4`。

## 10. v0.0.0.1-beta3.1-web.1 — WebLLM 生命周期自愈与 beta3.1 正式基线验证记录

- 版本递增：线上 `v0.0.0.1-beta2-web.4` 的真实线上指纹封存为 `buildId=b3c1686af02a24d9`、`download.html=3199fc253856369f`（离线 zip `ollamax-web-beta2-web4.zip` 已计入 SHA-256）；当前构建 `v0.0.0.1-beta3.1-web.1`，`installerBaseline=v0.0.0.1-beta3.1`，`globalBuildId=6f14bd5013d46583`，8 页指纹 `index 858a05a791017495 / playground fe6788846a92f88e / market 1e5c11acc36231da / download 85748897ecab3680 / blueprint 6eba2380fb3408eb / brand 399ccd146331053f / settings a65ca8ca419c1254 / releases 0d6c597c09493f29`。`src/data/web_releases.json` 新增条目 `beta3.1-web-1`（`isLiveBuild=true`）并附 3 条中英文变更项。
- 安装包基线：`v0.0.0.1-beta3.1` GitHub Release 已于 2026-12-27T03:37:29Z 正式发布（`prerelease=true`，commit `63ada61`）。`OllamaxSetup.exe` 大小 `1,797,064,285` B、SHA-256 `5ef5487c3b93a1fc44480bd359e0fea908b834cc097235abccef16e32e4a0674`，`sbom.cyclonedx.json` 大小 `612,696` B、SHA-256 `3983de08325add79356429242a293aa45852226506ccfa3074b56cbf57230901`，三方一致（本机下载的 `SHA256SUMS.txt` == GitHub API `asset.digest` == `installer_meta.json`）。`previousPublishedTag=v0.0.0.1-beta3` 及其真实 SHA-256/字节数/SBOM 完整保留。
- 根因定位（对照 `@mlc-ai/web-llm@0.2.89` 原文件源码）：WebLLM `unload()` 先同步 `pipeline.dispose()` 销毁 TVM 句柄、最后才 `loadedModelIdToPipeline.clear()`；GPU `device.lost` 会异步触发内部 `unload()`，而 Worker handler 的 `this.modelId` 与主线程代理 `modelId` 不同步，`reloadIfUnmatched` 误判模型仍加载——于是先抛 `Object has already been disposed`，后抛 `ModelNotLoadedError`；且 Worker RPC 失败时主线程 `reject` 的是纯字符串而非 `Error` 对象。此外 UI 原状态判断不核实引擎真实存活（假绿点），且 `renderBuiltinStatus` 在非内置模式下调用 `activeAdapter()` 会在 `unloadModel()` 后悄然重建孤儿 WebLLM 实例。
- 生命周期自愈修复：
  - `protocol.mjs` 新增 `isEngineStaleError`（兼容字符串/Error，防 Proxy getter 异常）并归入可恢复的 `engine-stale`。
  - `engine-adapters.mjs`：Worker 注入 `requestDevice` 包装监听非 `destroyed` 的 `device.lost` 并经原生 `initProgressCallback` 通道上报；引入代际（`generation`）、`loadedSignature`（模型|镜像|上下文长度）、`workerPoisoned`、`chatTail`/`unloadTail` 串行队列与局部实例清理；`teardownEnginePair` 严格「先 best-effort `unload`（5s 上限）→ `worker.terminate()` → revoke blob URL」；修复 `unload` 打断 `load` 后 `loading` 永久不释放导致后续 `model load already in progress` 的缺陷；新增 `verifyHealth`（`tokenize` 探针，3.5s 超时）、`matchesTarget`、`stop`/`interrupt`；`chat` 带 create 45s / TTFT 180s / 流空闲 60s 看门狗。
  - `controller.js`：状态诚实化（`computeHasModelReady` 核实真实 `isReady()`，`engine-stale`/`gpu-lost` 绝不亮绿点，显示「模型已释放 · 待重载」）；`renderBuiltinStatus` 改为只读不创建 WebLLM 实例，杜绝孤儿实例；`connectLocal` 修复 `adapters.localhttp && ensureLocalAdapter()...` 自短路导致本地端点连接卡 `loading` 的缺陷；新增只读 `peekActiveAdapter()`、`teardownWebllmAdapter()` 串行清理链、`removeStreamErrorBoxes()` 清理历史错误卡、`visibilitychange` 回前台健康探针、聊天失败时针对 `engine-stale`/`gpu-lost` 的**最多一次自动从缓存恢复重放**（无 partial 输出、非用户取消、不重复 push 用户消息、不重复回复）。权重已缓存时加载按钮显示「从本机缓存加载模型（免下载）」（英文 `Load from local cache (no download)`）。
- 页面真实内容同步：beta3 PR #38 已将预装引擎由 6 套收敛为 **4 套官方引擎**（Vulkan 77 MB、CUDA 12.4 1.4 GB、CUDA 13.5 817 MB、CPU 70 MB；ROCm 与 Intel SYCL 不默认预装，可经引擎插件机制安装）。下载页 `#dlxOob` 改为 4 张真实卡片 + `bundled` 绿色徽章（`已随 v0.0.0.1-beta3.1 正式预装`），补充 aria2 1.37.0 多镜像加速、Unsloth `2026.12.16` GGUF 转换运行时与 beta3.1 模型目录/自动更新默认关闭等真实特性；首页 hero 与能力卡同步改为 4 引擎表述（历史封存 changelog 原文保留不改）；提交快照更新至 #42（`63ada61`）–#28 共 15 条真实提交。版本正则全链路升级支持 `beta\d+(?:\.\d+)?`（覆盖 `beta3.1` 不被截断为 `beta3`）。
- 测试与实测结果（全部对应最终 `globalBuildId=6f14bd5013d46583`）：
  - 纯逻辑 `<1s` 快速线（`python tool/run_all.py --fast-only` 单独无负载运行）：rc=0，`pure_all_under_1s_and_green=true`（单元测试 171/171、静态守卫 6/6、混沌模糊 17,344/17,344，各子进程 wall 均 <1,000 ms）。
  - 浏览器 E2E 15 车道全绿（382/382 断言）：含新增 `e2e_webllm_stale_recovery.py` 18/18（非 Mock 生命周期 A/B/C：自动无感恢复且不重复 push user 消息、连续失败落诚实 error 后按钮恢复、切 contextWindow 重载与 `unloadModel` 后全部实例 `disposeCalls>=1` 零孤儿、零 `pageerror`）、`e2e_download_prerelease.py` 25/25（4 引擎卡片 + `bundled` 状态 + 预发布/已发布双模式隔离构建测试）。`test_v5_features` 47/47、`test_v5_guard` 28/28。
  - 全尺寸压测 `stress_test.py`（官方 10 分片并行）：**1,539/1,539** 全过（wall 281.72s，10 分片 `rc=0`）。
  - 本地 Windows 真 GPU（Intel Arc `xe-lpg`，`isMock=false`，非 SwiftShader）：
    - `e2e_real_webllm_win.py` **8/8** 通过：真实 WebGPU 生成 `"Hello! How can I assist you today? 😊"`，`deltaEvents=73`，`errors=0`。
    - `e2e_real_webllm_recovery_win.py`（新增）**8/8** 通过（总耗时 27.34s）：卸载后 `hasModelReady=false`、`phase='idle'`、按钮显示「从本机缓存加载模型（免下载）」；直接发送消息自动从本地缓存重载并推理回复仅 **3.05s**，恢复期间外部权重分片请求数 **0**（`[]`），零 `Object has already been disposed` / `ModelNotLoadedError` 文本残留，`page_errors=[]`。
