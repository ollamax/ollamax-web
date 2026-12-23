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

## 许可

MIT，见 [LICENSE](LICENSE)。
