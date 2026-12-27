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

---

## 追加实测：v0.0.0.1-beta3.1-web.1 生命周期自愈与卸载后缓存自动恢复（2026-12-27）

针对用户反馈的线上 Bug（模型显示「4B 已就绪 / 已缓存于本机」但发送报 `Error: Object has already been disposed`，随后再发报 `ModelNotLoadedError`，假绿点常亮、无法自行恢复），在本地 Windows 真机 Intel Arc GPU 上对最终构建（`globalBuildId=6f14bd5013d46583`，`version=v0.0.0.1-beta3.1-web.1`）执行了两组非 Mock 实测：

### 1. 官方非 Mock WebGPU 推理车道（`tool/e2e/e2e_real_webllm_win.py`）

- **结果**：8/8 checks passed，0 failed，`page_errors=[]`。
- 真实硬件 WebGPU 适配器（Intel `xe-lpg`，`shader-f16=true`），`isMock=false`。
- `Qwen3-0.6B-q4f32_1-MLC` 到达 `phase=ready`（`hasModelReady=true`），发送 `Hi` 真实流式生成 `"Hello! How can I assist you today? 😊"`（`deltaEvents=73`、`domFlushes=73`、`errors=0`、`aborts=0`）。
- 原始报告：[`real-webllm-beta31-win.json`](./real-webllm-beta31-win.json)。

### 2. 会话释放后自动恢复车道（`tool/e2e/e2e_real_webllm_recovery_win.py`，新增）

- **结果**：8/8 checks passed，0 failed，`page_errors=[]`（全流程耗时 27.34s）。
- 使用固定本地端口（`OLLAMAX_WEBLLM_PORT`，默认 `18941`）保证持久化 profile 的 CacheStorage 源（Origin）稳定，跨运行复用已缓存权重分片。
- 步骤与真实指标：
  1. 初始加载 `18.2s` 到达 `ready`，首轮发送 `'Hi'` 得到真实回复 `"Hi! How can I assist you today? Let me know your query, and I'll respond to you effectively."`。
  2. 调用 `unloadModel()` 真实释放模型后：状态变为 `phase='idle'`、`hasModelReady=false`（假绿点立即熄灭），按钮文案准确显示 **`从本机缓存加载模型（免下载）`**（权重已缓存时不再误写「下载并加载模型」）。
  3. **不点击任何加载按钮，直接发送消息**：控制器自动从本机缓存重载模型并完成真实推理，全流程耗时仅 **`3.05s`**，最终 `phase='ready'`、`hasModelReady=true`、`errorKind=null`。
  4. 恢复期间外部模型权重分片网络请求列表为 **`[]`（0 字节重新下载，100% 命中本地缓存）**。
  5. 聊天区**不包含** `Object has already been disposed` 或 `ModelNotLoadedError` 文本，全程 `isMock=false`。
- 原始报告：[`real-webllm-recovery-beta31-win.json`](./real-webllm-recovery-beta31-win.json)。

![卸载后诚实状态：假绿点熄灭，按钮显示从本机缓存加载模型（免下载）](./real-webllm-after-unload.png)

![直接发送消息自动从缓存重载并真实回复，无任何 disposed / ModelNotLoadedError 报错](./real-webllm-auto-recover.png)
