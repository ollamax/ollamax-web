# AGENTS.md — Ollamax 官网（`ollamax/ollamax-web`）

Ollamax 官网的唯一源码仓库：多页静态站点（8 个 HTML，含独立插件市场 market.html）+ 双轨版本指纹（`ollamax-build-fingerprint/v1`）+ 浏览器 WebGPU / WebLLM 本地推理实验室。主程序在另一个仓库 `ollamax/ollamax`，**不在这里修改**。

## 权威源码与构建

- 源码位于 `src/`，生成物位于 `dist/`。**不要直接编辑 `dist/`**；改完源码后运行 `python3 tool/build.py`（确定性构建，需要 Node 22 与 `pip install -r requirements.txt`）。
- 双轨版本由 `src/data/web_releases.json` 驱动：
  - 网页迭代：`python3 tool/bump_web.py --item "fix:修复说明|Fixed description"`（递增 `-web.X` 并封存旧构建指纹）。
  - 切换客户端基线：`python3 tool/bump_web.py --installer-tag v0.0.0.1-betaN ...`（`webSeq` 重置为 1，封存上一基线）。
  - 发布状态同步：`python3 tool/release_meta.py`（安装包 SHA-256 / 大小 / SBOM 等）。
- 安装包版本、大小、SHA-256 一律以 `ollamax/ollamax` GitHub Release 的 `SHA256SUMS.txt` 为准，同步进 `src/data/installer_meta.json`；不要凭记忆或本地文件猜数字。
- 手书字体位于 `src/fonts/`（SIL OFL 1.1），构建时子集化并内嵌进共享 CSS。
- 插件市场的数据源是魔搭数据集 `jfjijiogkijijg/ollamax-plugins`（format 1 `index.json` + `packages/*.7z`）：源码只读构建期快照 `src/data/market_index.json`，由 `tool/sync_market_index.py` 刷新（`.github/workflows/sync-market.yml` 每小时自动执行）。网页端只负责展示、下载校验与生成索引条目，不代办上传、不保存 Token、不伪造桌面端安装；**不要修改 `ollamax/ollamax` 桌面端仓库**。

## 验证

```bash
# 快速纯逻辑线（<1s）：静态守卫 → 单元测试 → 混沌模糊
python3 tool/run_all.py --fast-only

# 单独运行
python3 tool/guards/run_guards.py          # 6 组静态守卫 G1–G7
python3 tool/guards/self_test_guards.py    # 守卫负向变异自测
node --test tool/unit/*.test.mjs           # 原生 Node 22 test runner
node tool/chaos/run_chaos_node.mjs         # 种子化混沌/差分模糊

# 全量（并行浏览器 E2E + 回归 + 全尺寸压测；可选 --full 追加真实 WebLLM）
python3 tool/run_all.py --workers 2
python3 tool/e2e/e2e_real_webllm.py        # Linux/SwiftShader 非 Mock 可行性车道
python3 tool/e2e/e2e_real_webllm_win.py   # Windows 真 GPU（有头 Chrome，持久化权重缓存）

# 确定性打包 + 断网 file:// 验收
python3 tool/package_zip.py --zip ollamax-web.zip --release-dir .build/release
```

- 跨平台：所有脚本按自身位置自动推导项目根目录，无需改路径；可用 `OLLAMAX_ROOT`、`OLLAMAX_CHROMIUM`、`OLLAMAX_NODE` 覆盖。

## 边界

- 只在本仓库工作：不改 `ollamax/ollamax` 的 Go / TS 代码，不反向改发布资产。
- `audit/` 与 `.github/workflows/` 是独立维护的审计工具链；`audit-ci.yml` 负责审计核心的测试与守卫，`pages.yml` 负责构建并发布 `dist/` 到 GitHub Pages。
- 保持根 `version.json` 与 `dist/version.json` 内容一致；守卫 G4 会校验每页 `<html data-build-id>` 与 `version.json.pages` 对齐。
- 不破坏 `file://` 离线可开与 `<base>` 相对路径注入；所有页面保持零 `innerHTML` 注入面与完整中文 / English i18n。
