# Ollamax 多页官网（网页版本 v0.0.0.1-beta3.1-web.1 · 安装包基线 v0.0.0.1-beta3.1）

本包为真正的多页面静态站点，采用**双轨版本号**：
- **网页版本 `webVersion`**：`v0.0.0.1-beta3.1-web.1` —— 每次网页迭代递增 `-web.X`。
- **安装包基线 `tag` / `version`**：`v0.0.0.1-beta3.1` —— 对齐客户端 GitHub 安装包 Release tag（当前线上发布状态：已发布）。
- 切换客户端基线：运行 `python3 tool/bump_web.py --installer-tag v0.0.0.1-betaX --item ...`（自动重置 `webSeq` 为 1 并封存上一构建）；发布核对 SHA256SUMS.txt 后运行 `python3 tool/release_meta.py --mark-published --installer-sha256 <64hex> --installer-size <bytes>` 再重新构建。

## 版本递增与哈希定位工作流
1. 每次迭代前运行：`python3 tool/bump_web.py --item "fix:修复说明|Fix description" --zip 上一版.zip` —— 自动把上一版真实 `buildId` 与各页指纹封存进历史并递增 `-web.X`。
2. 重新构建：`python3 tool/build.py`。
3. 用户遇到问题时打开 `releases.html`（顶栏「更新日志」或页脚短哈希直达），粘贴任意页面哈希、全局 buildId 或 Zip SHA-256 即可定位具体构建，查看其后续修复列表并一键复制 Bug 反馈模板。

## 页面清单（8 个独立 HTML）
- `index.html` — 首页（产品价值主张、工作台交互橱窗、三大能力入口、最新提交速览、FAQ）
- `playground.html` — 在线试玩实验室（WebGPU + WebLLM Qwen3，默认魔搭权重源与国内加速源）
- `market.html` — 插件市场（魔搭 ModelScope 索引快照、社区插件浏览/下载/详情、浏览器本地校验上传与标准 index.json 条目生成）
- `download.html` — 下载与完整性校验（安装包、SHA-256、本机拖拽验真、SBOM）
- `blueprint.html` — 技术蓝图、引擎与 Agent 架构、插件理念、main 实时提交动态
- `brand.html` — 六张手绘手稿卡片画廊与名字由来（ollama + X）
- `releases.html` — 独立更新日志与构建哈希检索页（支持 web.X、全局/单页 buildId、Zip SHA-256 检索）
- `settings.html` — 独立设置页（深浅色、中英文 i18n、指纹更新、模型缓存清理）
- `version.json` — 指纹信标（`webVersion`、`webSeq`、`tag` 安装包基线、`pages` 按页指纹 + 全局 `buildId`）
- `assets/` — 带内容哈希文件名的共享 CSS/JS 与按页加载的专属 JS 包

## 本地打开方式
1. **直接双击 `index.html`**（`file://` 离线可看；Playground 在线模型推理需要联网下载权重与运行库）。
2. **或启动本地 HTTP 服务体验完整跨页跳转与指纹信标**：
   `python3 -m http.server 8080` 后访问 `http://127.0.0.1:8080/`。

快捷键：`Ctrl + ,`（Mac 为 `⌘ + ,`）随时打开设置页；`Esc` 从设置页返回上一页并恢复原滚动位置。
