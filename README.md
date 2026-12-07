# openrouter-proxy

OpenRouter API 的透明反向代理，跑在 Wasmer Edge（WinterJS，区域 `us-losa1` 美西）。

## 用途

潜藏（stealth）模型如 `stealth/tinsel-alpha` 的区域策略不保证稳定，且 OpenRouter 对部分地区的态度随时间变化。本代理让客户端始终有一个固定、美国出口的入口：

```
客户端 → https://openrouter.1ciyuan.cn/api/v1/...  (CF 橙云)
       → Wasmer Edge us-losa1（本代理，纯透传）
       → https://openrouter.ai/api/v1/...
```

## 客户端配置

只改 base URL，其余不动：

| 项 | 值 |
|---|---|
| Base URL | `https://openrouter.1ciyuan.cn/api/v1` |
| API Key | OpenRouter 的 `sk-or-...`（代理不碰凭证） |
| 自定义 header | 不需要 |

备用（同一应用的不同入口）：
- Wasmer 原生地址：`https://openrouter-proxy.wasmer.app/api/v1`

## 特性

- 纯透传：路径、查询串、请求体逐字节保留；不做 session 注入、不碰 UA
- SSE 流式保真：单次 `body.pipeThrough`，剥离 `content-length`/逐跳头
- CORS 全开（浏览器直调也可用）
- 全局异常兜底：502 + JSON 错误详情（WinterJS 裸 "JavaScript failed" 的解药）

## 已知 WinterJS 平台约束（改代码前必读）

见 `src/index.js` 头部注释：请求体/响应 body 只能访问一次；`Response(null, {status:204})` 不可用；流式必须删 `content-length`。

## 部署

GitHub Actions：push 到 `main` 即自动部署（版本号自动 `0.2.<run_number>` 递增，规避 Wasmer 同版本重发布限制）。依赖 repo secret `WASMER_TOKEN`（`wap_` 开头的用户令牌，namespace `llm`）。
