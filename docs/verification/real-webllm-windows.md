# 真实 GPU WebLLM 实测记录（Windows · 非 Mock · 真机 WebGPU）

本页记录 Ollamax 官网在线试玩页在**用户本地 Windows 真机 GPU** 上跑通真实 Qwen3 推理的证据。它与 `tool/e2e/e2e_real_webllm.py`（Linux 无头 + SwiftShader 软件 WebGPU 可行性车道）互补：本记录使用**有头 Chrome + 真实硬件 WebGPU 适配器**，证明浏览器端本地推理不是 Mock、不是软件渲染器。

## 环境

| 项目 | 实测值 |
| --- | --- |
| 系统 / 浏览器 | Windows 11 · Google Chrome 159（有头，真实 GPU 参数 `--enable-unsafe-webgpu --ignore-gpu-blocklist`，无 SwiftShader 强制） |
| WebGPU 适配器 | `vendor=intel`，`architecture=xe-lpg`（Intel Arc 核显），`shader-f16=true`，24 项特性 |
| 模型 | `Qwen3-0.6B-q4f32_1-MLC`（`q4f32` 变体，`contextWindow=4096`） |
| 权重源 / 推理库源 | `hfMirrorKey=modelscope`（魔搭国内 CDN）/ `wasmMirrorKey=gcore` |
| 运行器 | `python3 tool/e2e/e2e_real_webllm_win.py`（持久化 profile 复用权重缓存，首次下载约 352MB） |

## 结果（两次独立运行均为 8/8 checks passed，0 failed，0 uncaught pageerror）

| 运行 | 模型加载耗时 | 对话回复耗时 | 输出（`maxTokens=16`） | 报告 |
| --- | --- | --- | --- | --- |
| 冷启动（含首次 ModelScope 权重下载） | 215.73 s | 37.24 s | `Hello! How can I assist you today? 😊` | [`real-webllm-cold.json`](./real-webllm-cold.json) |
| 热启动（复用本机权重缓存） | 43.76 s | 8.07 s | `Hi! How can I assist you today? 😊`（页面内部显示 662ms 首字 · 11.2 tok/s） | [`real-webllm-warm.json`](./real-webllm-warm.json) |

验证要点（两次运行均通过）：

1. `navigator.gpu.requestAdapter()` 返回真实硬件适配器（非 SwiftShader / Basic Render）。
2. 页面 `isMock === false`，Mock 门禁在真实模式下拒绝开启。
3. 模型通过站点自己的 `WebLLMAdapter` 真实加载到 `ready`（进度 1.0），`MOCK` 徽标隐藏。
4. 真实发送 `Hi`，流式生成非空文本（delta 事件 103 次），KV 缓存状态 `1081/4096`。
5. 全程 `page_errors=[]`，零未捕获异常。

## 截图

![真实 WebGPU · Qwen3-0.6B 已就绪，非 Mock](./real-webllm-ready.png)

![真实 WebGPU 对话：Hi → Hi! How can I assist you today? 😊 · 662ms · 11.2 tok/s](./real-webllm-chat.png)