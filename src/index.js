// ---------------------------------------------------------------
// OpenRouter 通用反向代理 — Wasmer Edge / WinterJS
// ---------------------------------------------------------------
// 设计目标：对 https://openrouter.ai 的透明透传（含 SSE 流式），
// 不做任何协议改写。客户端把 base URL 从
//   https://openrouter.ai/api/v1
// 换成
//   https://openrouter.1ciyuan.cn/api/v1
// 即可，其余（Authorization / 模型名 / 请求体）完全不变。
// 出口走 Wasmer us-losa1（美西），绕开潜在的区域限制。
//
// WinterJS 平台约束（2026-11 实测踩坑记录，勿回退）：
//   1. req.body 访问后 req.text() 会报 "Body already used"
//      → 请求体只读一次（这里统一用 text()）。
//   2. 上游 res.body 只能访问一次，`if (res.body)` 再 pipeThrough 必炸
//      → 先存变量，pipeThrough 恰好一次。
//   3. `new Response(null, {status:204})` 报 "Expected Valid Body"
//      → OPTIONS 用 200 + 非空体。
//   4. 流式响应必须删掉上游的 content-length。
// ---------------------------------------------------------------

const UPSTREAM = "https://openrouter.ai";

// 不往上游转发的请求头（平台注入 / 代理链痕迹 / 会破坏签名的）
const DROP_REQ = new Set([
  "host",
  "content-length",
  "cf-connecting-ip",
  "cf-ipcountry",
  "cf-ray",
  "cf-visitor",
  "cf-worker",
  "cdn-loop",
  "x-forwarded-for",
  "x-forwarded-proto",
  "x-forwarded-host",
  "x-forwarded-port",
  "x-real-ip",
  "true-client-ip",
  "x-wasmer-request-id",
  "x-edge-request-outcome",
  "x-edge-app-version-id",
  "x-edge-region",
  "x-edge-rty",
]);

// 不回给客户端的响应头（长度/逐跳头，流式下会导致截断）
const DROP_RES = new Set([
  "content-length",
  "transfer-encoding",
  "connection",
  "keep-alive",
]);

function cors(res) {
  res.headers.set("access-control-allow-origin", "*");
  res.headers.set("access-control-allow-methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
  res.headers.set("access-control-allow-headers", "*");
  res.headers.set("access-control-max-age", "86400");
  return res;
}

async function handler(req) {
  const url = new URL(req.url);

  // CORS 预检（WinterJS 不接受 204 空体）
  if (req.method === "OPTIONS") {
    return cors(new Response("ok", {
      status: 200,
      headers: { "content-type": "text/plain", "content-length": "2" },
    }));
  }

  // 健康检查
  if (url.pathname === "/" || url.pathname === "") {
    return cors(new Response(JSON.stringify({
      status: "healthy",
      proxy: "openrouter",
      upstream: UPSTREAM,
      time: new Date().toISOString(),
    }), { status: 200, headers: { "content-type": "application/json" } }));
  }

  // 构造上游请求头
  const headers = new Headers();
  for (const [k, v] of req.headers.entries()) {
    if (!DROP_REQ.has(k.toLowerCase())) headers.set(k, v);
  }

  // 请求体只读一次（WinterJS 约束 #1）
  let body;
  if (req.method !== "GET" && req.method !== "HEAD") {
    body = await req.text();
    if (body.length > 0) headers.set("content-length", String(body.length));
  }

  // 逐字节保留路径与查询串
  const upUrl = UPSTREAM + url.pathname + url.search;
  const up = await fetch(upUrl, {
    method: req.method,
    headers,
    body,
  });

  // 响应头：拷贝后剥掉逐跳/长度头
  const resHeaders = new Headers();
  for (const [k, v] of up.headers.entries()) {
    if (!DROP_RES.has(k.toLowerCase())) resHeaders.set(k, v);
  }

  // 上游 body 只碰一次（WinterJS 约束 #2）：先把 getter 读进变量，
  // 之后的判断和 pipeThrough 全部走变量（`if (up.body)` + `up.body.pipeThrough` 会触发
  // "Response body has already been used"，2026-12 实测复现）
  const rawBody = up.body;
  const resBody = rawBody ? rawBody.pipeThrough(new TransformStream()) : null; // content-length 已删

  return cors(new Response(resBody, { status: up.status, headers: resHeaders }));
}

// WinterCG 入口
addEventListener("fetch", (event) => {
  event.respondWith(
    handler(event.request).catch((err) => {
      // 平台层的裸 "JavaScript failed" 毫无线索；这里兜住业务层一切异常
      return new Response(JSON.stringify({
        error: "proxy_internal_error",
        message: String((err && err.message) || err).slice(0, 300),
      }), { status: 502, headers: { "content-type": "application/json" } });
    })
  );
});
