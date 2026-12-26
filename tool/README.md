# Ollamax `tool/` 工具与守卫目录（多页版）

这里集中存放多页构建器、测试运行器、静态守卫、混沌模拟与压测工具。测试设计原理详见 `docs/TESTING_ARCHITECTURE.md`。

## 一键运行

```bash
# 默认：纯逻辑 <1s 三线 + 多进程并行浏览器 E2E + 多页功能/指纹守卫回归 + 8 段 10 分片全尺寸压测
python3 tool/run_all.py

# 自定义并行浏览器进程数（默认 2；2核/4GB 机器建议保持 2，避免 CPU 饥饿导致假失败）
python3 tool/run_all.py --workers 2

# 只跑纯逻辑与静态守卫（全部硬预算 < 1000 ms）
python3 tool/run_all.py --fast-only

# 完整全量（额外包含真实非 Mock WebLLM on SwiftShader 可行性测试）
python3 tool/run_all.py --full
```

## 构建、打包与守卫

```bash
# 多页构建：src/partials + src/pages/*.body.html + src/modules + src/styles → dist/（平铺 8 HTML + assets + version.json）
python3 tool/build.py

# 静态守卫 G1~G7（对 dist/ 全部 8 页检查：HTML 完整性/跨页死链、CSS 变量、架构分包与隐私 XSS、按页指纹对齐、bundle 语法、head boot 与离线隐私）
python3 tool/guards/run_guards.py

# 16 项守卫负向变异自测（证明守卫真的能抓住删手稿卡、引错 bundle、死锚点、坏指纹等退化）
python3 tool/guards/self_test_guards.py

# 多页确定性 Zip 打包 + CRC/SHA256 校验 + 解压后断网 file:// 8 页 × 4 尺寸与跨页点击验收（含 market 分包隔离）
python3 tool/package_zip.py --zip ollamax-web-multipage.zip --release-dir .build/release-multipage
```

## 纯逻辑与浏览器测试分层

```bash
# 单元测试（Node 22 原生 test runner，<1s）：run_all.py 自动拆为 5 个并行进程分片（166 项，含 18-market-logic）
node --test --test-concurrency=32 tool/unit/*.test.mjs

# 种子化混沌与差分模糊测试（6,040 次试验，<1s）
node tool/chaos/run_chaos_node.mjs

# 多页功能与指纹守卫回归（读取 dist/ 或自建 test_server）
python3 tool/regression/test_v5_features.py   # Group 1~6：解耦/首页零API/跨页主题与i18n/设置键盘与深链/提交XSS与限流兜底/导航回退
python3 tool/regression/test_v5_guard.py      # T1~T10：同指纹零预取/静默预取下页生效/设置页立即换/异常信标兜底/<base>+sharecode/按页局部更新

# 8 段全尺寸压测（支持 --quick 快速冒烟、--only=<section>、--shard=k/n、--tag=<tag>）
python3 tool/regression/stress_test.py
python3 tool/regression/stress_test.py --only=manifesto --shard=0/2 --tag=man0

# 插件市场 E2E（真实魔搭快照 7 插件 / 搜索筛选排序 / 详情弹层 / 上传校验与真实 SHA-256 条目 / EN 零 CJK / 11 尺寸无溢出 / 零外部请求）
python3 tool/e2e/e2e_market.py

# 魔搭插件索引同步/校验（构建期快照 src/data/market_index.json；--best-effort 供定时工作流容错）
python3 tool/sync_market_index.py --out src/data/market_index.json
python3 tool/sync_market_index.py --check-only src/data/market_index.json

# Playground E2E（全部在 playground.html 独立页运行）
python3 tool/e2e/e2e_pg_lifecycle.py
python3 tool/e2e/e2e_pg_privacy_storage.py
python3 tool/e2e/e2e_pg_localhttp_i18n.py
python3 tool/e2e/e2e_pg_sizes_offline.py          # 178 视口矩阵 + 英文暗色 + 完全离线 file:// 跨页跳设置
python3 tool/e2e/e2e_mock_isolation_guard.py      # Mock 生产隔离 + 按页指纹守卫
python3 tool/e2e/e2e_pg_mirrors_cn.py             # 魔搭/Gcore 等镜像源切换、双语与窄屏
python3 tool/e2e/e2e_real_modelscope.py           # 可选真实下载：空白 Profile 从魔搭拉模型到 ready → 缓存识别 → 删除清零
python3 tool/e2e/e2e_real_webllm.py               # 可选真实 WebLLM（SwiftShader）非 Mock 推理
```

## 测试门禁与铁律

1. **Mock 生产隔离**：只有 URL 带 `?pgtest=1` 或显式注入 `window.__OLLAMAX_TEST_HOOKS__ = true` 才能调用 `OllamaxPG.__enableMockForTests`。开启 Mock 时界面强制显示黄色「MOCK 模拟」徽章；非 Mock 模式绝不伪造回复。
2. **两段确认保护不可逆操作**：删除本地模型、清空聊天记录必须连续点击两次才执行，超时自动复位；删模型只扫描清理 `webllm` 前缀缓存，绝不调用 `localStorage.clear()`，绝不触碰主题、语言与非模型缓存。
3. **按页解耦与守卫防退化**：非 `playground.html` 严禁加载 `playground.*.js` 或暴露 `window.OllamaxPG`；非 `releases.html` 严禁加载 `releases.*.js` 或暴露 `window.OllamaxReleaseLogic`/`window.OllamaxReleases`；`brand.html` 必须保留 6 张手稿卡与 6 个动作按钮；跨页 `?try=` 动作统一通过 `window.OllamaxRunTryAction` 路由。
4. **诚实汇报**：纯逻辑 `<1s` 指标单独统计（含解释器启动的子进程墙钟）；浏览器 E2E 与真实模型推理按秒如实汇报墙钟，绝不混算或伪造。
5. **报告位置**：结构化 JSON 与实时日志写入 `tool/reports/`，总结果见 `tool/reports/summary.json`。
6. **全量测试机器独占纪律**：运行 `run_all.py` 期间不要在同机并发跑其它 Chromium 压测脚本，避免 2 核 CPU 饥饿导致 IntersectionObserver/rAF 假失败。


## 双轨版本与更新日志页工具（本轮新增）

- `python3 tool/bump_web.py --item "fix:中文|English" [--item "feat:..."] [--zip 上一版.zip] [--dry-run]`：将网页版本 `v0.0.0.1-beta1-web.X` 的序号 `X` +1（安装包基线 `v0.0.0.1-beta1` 不变），并把即将下线的旧 `isLiveBuild` 条目的真实 `buildId`、按页 `pages` 指纹及（若传 `--zip`）Zip SHA-256 / 包内 `index.html` SHA-256 封存进 `src/data/web_releases.json` 历史。`--dry-run` 只预演不写文件；参数非法返回退出码 2 且不改动账本。随后运行 `python3 tool/build.py` 生成新构建（构建器本身不隐式自增 `webSeq`，保证同输入同哈希可复现）。
- `python3 tool/legacy/make_pages.py`：已归档的早期单页拆分脚本，顶部直接 `SystemExit` 拒绝运行，切勿用于覆盖现有 partials。
- `python3 tool/e2e/e2e_releases_changelog.py`：`releases.html` 专属 E2E（54 项断言），覆盖全量真实历史哈希反查、更新与修复统计、筛选交集/空态/URL 深链、XSS 注入、剪贴板 Markdown Bug 模板、信标 `stale`/`offline`/乱码/HTTP 500 容错（零未捕获异常、零应用层 `console.error`）、中英/深浅色实时切换与英文零中文泄漏、跨页入口旅程、17 档视口（320–2560px）+ 500 字长哈希溢出、隔离临时目录下的 `bump_web.py` CLI 契约。


## 跨平台环境变量

- `OLLAMAX_CHROMIUM`：Chrome/Chromium 可执行文件路径；缺省自动探测 Linux / macOS / Windows 的系统 Chrome（见 `tool/lib/e2e_base.py`）。
- `OLLAMAX_NODE`：Node.js 22 可执行文件路径；缺省使用 PATH 中的 `node`。
- `OLLAMAX_ROOT`：项目根目录；缺省按脚本位置自动推导（无需改代码）。
- 依赖安装：`pip install -r requirements.txt`（构建/守卫需要 `beautifulsoup4`、`lxml`、`fonttools`；浏览器测试需要 `playwright` 与系统 Chrome）。
