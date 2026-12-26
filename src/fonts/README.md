# 开源手书字体

本目录包含官网构建时子集化内嵌进共享 CSS（`assets/site.<hash>.css`）的两款手书字体，构建器 `tool/build.py` 会按页面实际用字裁剪字形，仅内嵌所需 woff 子集：

| 文件 | 字体 | 用途 | 许可 |
| --- | --- | --- | --- |
| `Caveat.ttf` | Caveat | 拉丁手书体（`OllamaxLatinHand`） | SIL Open Font License 1.1 |
| `LongCang-Regular.ttf` | Long Cang（龙藏体） | 中文手书体（`OllamaxHand`） | SIL Open Font License 1.1 |

两款字体均来自 Google Fonts（<https://github.com/google/fonts>），按 SIL Open Font License 1.1 授权分发，允许免费使用、修改与再分发；完整许可文本见 <https://openfontlicense.org>。