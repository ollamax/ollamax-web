# Ollamax 官网

Ollamax 官方网站源码（v4）。整个站点是单个自包含的 `index.html`（CSS / JS / 字体 / SVG 全部内联），零外部网络请求，双击即可离线预览。

## 预览

```bash
# 方式一：直接双击 index.html
# 方式二：本地静态服务
python -m http.server 8080
```

## 相关链接

- 主仓库：<https://github.com/ollamax/ollamax>
- Windows 安装包与校验和：<https://github.com/ollamax/ollamax/releases/tag/v0.0.0.1-beta1>
- 当前线上站点：<https://ollamax.app.workbuddy.host/?sharecode=EARNV5HS5H>

页面中的下载、签名、SBOM 与 SHA-256 链接均指向 GitHub Release；页面内的「本地工作台」为纯前端交互演示，不调用本地模型或写文件。

## 审计与发布完整性工具（`audit/`）

`audit/` 目录开源了自包含、零硬编码路径的审计守卫与发布完整性工具集：6 大静态守卫、31 个单测/变异/CLI 回归、双轨版本与发行元数据引擎、离线安装包 SHA-256 校验。脱离站点源码也能一键运行：

```bash
cd audit
pip install -r requirements.txt
python3 run_audit.py                         # 31 测试 + 6 守卫（内置合成干净站点）
python3 run_audit.py --site /path/to/site    # 审计任意解压后的站点目录
```

详见 [audit/README.md](audit/README.md)。

## 许可

MIT，见 [LICENSE](LICENSE)。
