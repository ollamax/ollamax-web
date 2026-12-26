# AGENTS.md — Ollamax 官网

本仓库 (`ollamax/ollamax-web`) 是 Ollamax 官网的唯一源码。官网是一个单文件静态页：
`index.html`（约 547 KB，内联 CSS / JS / SVG，中文主文案 + `data-en` 英文对照）。
`assets/` 是早期遗留文件，页面不引用。

主程序在另一个仓库 `ollamax/ollamax`，**不在这里改**。

## 事实来源（只读）

版本号、安装包大小、SHA-256 一律以主仓库的 GitHub Release 为准：

```sh
# tag + 资产列表（OllamaxSetup.exe 的 size）
gh api repos/ollamax/ollamax/releases/latest \
  --jq '{tag: .tag_name, assets: [.assets[] | {name, size}]}'

# 发布后最终校验和（artifacts: OllamaxSetup.exe / sbom.cyclonedx.json）
gh release download <tag> -R ollamax/ollamax -p SHA256SUMS.txt -O -
```

不要凭记忆或本地 `dist/` 猜数字；Release 上的 `SHA256SUMS.txt` 由 CI（release-hardening）生成，是最终值。

## 发版时同步 `index.html`

Release 发布后，页面里所有与版本相关的事实都要更新（没有构建步骤，直接改 HTML）：

| 内容 | 位置 / 特征 |
| --- | --- |
| tag 与下载链接（约 20 处） | `releases/download/v0.0.0.1-betaN/...`、`releases/tag/v0.0.0.1-betaN` |
| 导航角标 | `<span class="gnav-ver">betaN</span>` |
| 版本徽标 | `BETA N`、英雄区 `v0.0.0.1-betaN` |
| 文案版本名 | `Beta N`（含 `data-en="Built into Beta N"`）、`第一个公开测试版` 之类 |
| 安装包大小 | `26,814,206` 字节 + 显示值（如 `25.6 MB`） |
| SHA-256 | `#shaHashText` 的文本（全页唯一 64 位十六进制串） |
| Blueprint「已装进安装包」清单 | `bp-list` 里按版本补充真实已内置功能，不要写未落地的东西 |

改完必须验证：

1. 旧版本残留 = 0：`beta(N-1)`、`Beta (N-1)`、`BETA (N-1)`、旧大小、旧 SHA-256。
2. 用 Playwright 无头打开 `file:///<path>/index.html`：无 console/page error；所有
   `a[href*="releases"]` 都指向新 tag；可见文本里没有旧版本号。
3. 部署后**线上复验**：`curl -sL '<share link>'`，字节数应与 `index.html` 一致，
   新 tag 出现、旧 tag 为 0。

## 部署

- 站点通过 WorkBuddy Sites 发布，应用已绑定到本目录（`D:/ollamax-site`）。
  **不要移动/重命名目录**，否则已发布的分享链接可能变化。
- 发布使用 WorkBuddy 的「发布为应用」能力，部署后按上节做线上复验。
- 推送到本仓库 `main` 后，GitHub Pages（如有 workflow）也会同步开源页面；
  开源页与线上页内容保持一致。

## 边界

- 只在本仓库工作：不改 `ollamax/ollamax` 的 Go / TS 代码，不反向改发布资产。
- 不重构页面、不改产品定位与营销文案（除非用户明确要求）；保持最小 diff，
  不做全局格式化（单文件 HTML 手写风格，格式化会产生巨大无意义 diff）。
- `audit/` 与 `.github/workflows/` 是审计工具链（独立维护），与页面更新无关，不要顺手动。
