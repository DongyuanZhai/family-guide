// Cloudflare Pages Function：POST /api/ask
//
// 收到问题 -> 用 BM25 和本地中文向量检索 -> 连同回答规则一起发给大模型 -> 把模型的流式回答原样转给网页。
// 大模型的密钥只存在 Cloudflare 的环境变量里，网页上拿不到。
//
// 环境变量（在 Cloudflare Pages 的 Settings -> Variables and Secrets 里设置）：
//   DEEPSEEK_API_KEY  回答问题时需要，单独查书无需配置
//   ACCESS_CODE       必填，家人打开网页时要输的口令，防止别人用你的额度
//   MODEL             可选，官方端点默认 deepseek-flash，其他端点默认 deepseek-chat
//   UPSTREAM_URL      可选，默认 https://api.deepseek.com/chat/completions（兼容 OpenAI 格式的接口都能换）
//   RETRIEVAL_MODE   可选，设为 bm25 可关闭向量检索
//   RERANKER         可选，仅 bge-guarded 和 AI 绑定同时配置时尝试额外的重排序请求
import { loadStore } from "../../lib/store.mjs";
import { prepareAnswer } from "../../lib/answer.mjs";
import { rankedSearch } from "../../lib/rerank.mjs";

// ---------- 请求处理 ----------

export async function onRequestPost({ request, env }) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "请求格式不对" }, 400);
  }
  const { question, history = [], code } = body || {};

  if (!env.ACCESS_CODE || code !== env.ACCESS_CODE) {
    return json({ error: "口令不对" }, 401);
  }
  if (typeof question !== "string" || !question.trim() || question.length > 500 || !Array.isArray(history)) {
    return json({ error: "问题为空、太长或格式不对" }, 400);
  }
  if (!env.DEEPSEEK_API_KEY) {
    return json({ error: "服务器还没配置 DEEPSEEK_API_KEY" }, 500);
  }

  let store;
  try {
    store = await loadStore(env, request.url);
  } catch {
    return json({ error: "条目库暂时不可用，请稍后重试" }, 503);
  }

  // 两路检索都保留上一轮提问。历史回答只参与生成。
  const lastUser = history.findLast(m => m?.role === "user" && typeof m.content === "string")?.content.slice(0, 500) || "";
  const { hits, mode, reranker, reason } = await rankedSearch(store, question, lastUser, env, request.signal);
  // 清空对话或离开页面时，如果已经收到取消信号，就不再开始生成。
  if (request.signal?.aborted) return new Response(null, { status: 499 });

  const { messages, sources } = prepareAnswer({ question, history, hits, revision: store.meta.commit });

  const endpoint = env.UPSTREAM_URL || "https://api.deepseek.com/chat/completions";
  // 只调整官方接口的默认值。显式选定的模型和第三方兼容接口保留原来的参数。
  const useFlash = !env.MODEL && /^https:\/\/api\.deepseek\.com\/(?:v1\/)?chat\/completions\/?$/.test(endpoint);
  const upstream = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${env.DEEPSEEK_API_KEY}`,
    },
    body: JSON.stringify({
      model: env.MODEL || (useFlash ? "deepseek-flash" : "deepseek-chat"),
      ...(useFlash && { thinking: { type: "disabled" } }),
      messages,
      stream: true,
      temperature: 0.3,
      max_tokens: 1500,
    }),
  }).catch(() => null);

  if (!upstream?.ok || !upstream.body) {
    // The provider's error body can contain request data. Keep it off the client.
    await upstream?.body?.cancel().catch(() => {});
    return json({ error: "暂时无法回答，请稍后再试。" }, 502);
  }

  // 使用检索时的书版本，避免更新后相同编号指向另一条内容。
  return new Response(upstream.body, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache",
      "X-Sources": encodeURIComponent(JSON.stringify(sources)),
      "X-Book-Version": `${store.meta.commit} ${store.meta.builtAt}`,
      "X-Retrieval-Mode": mode,
      ...(env.RERANKER === "bge-guarded" && { "X-Reranker": reranker }),
      ...(reason && { "X-Reranker-Fallback": reason }),
      ...(mode === "bm25" && { "X-Retrieval-Fallback": store.fallback || "no-vector" }),
    },
  });
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}
