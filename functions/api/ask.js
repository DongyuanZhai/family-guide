// Cloudflare Pages Function：POST /api/ask
//
// 收到问题 -> 用 BM25 和本地中文向量检索 -> 连同回答规则一起发给大模型 -> 把模型的流式回答原样转给网页。
// 大模型的密钥只存在 Cloudflare 的环境变量里，网页上拿不到。
//
// 环境变量（在 Cloudflare Pages 的 Settings -> Variables and Secrets 里设置）：
//   DEEPSEEK_API_KEY  必填，DeepSeek 的密钥
//   ACCESS_CODE       必填，家人打开网页时要输的口令，防止别人用你的额度
//   MODEL             可选，默认 deepseek-chat
//   UPSTREAM_URL      可选，默认 https://api.deepseek.com/chat/completions（兼容 OpenAI 格式的接口都能换）
//   RETRIEVAL_MODE   可选，设为 bm25 可关闭向量检索
//   RERANKER         可选，绑定 Workers AI 为 AI 并设为 bge 才启用额外的模型调用
//   VECTORIZE_NAMESPACE 可选，填入已导入 VECTORS 绑定的当前索引版本，默认使用本地向量
import { loadStore } from "../../lib/store.mjs";
import { rankedSearch } from "../../lib/rerank.mjs";
import { composeMessages } from "../../lib/messages.mjs";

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
  const recent = history.slice(-6).filter(m =>
    (m?.role === "user" || m?.role === "assistant") && typeof m.content === "string"
  );
  const lastUser = history.findLast(m => m?.role === "user" && typeof m.content === "string")?.content.slice(0, 500) || "";
  const { hits, mode, reranker, reason, vectorBackend, vectorReason } =
    await rankedSearch(store, question, lastUser, env);

  const messages = composeMessages(hits, question, recent);

  const upstream = await fetch(env.UPSTREAM_URL || "https://api.deepseek.com/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${env.DEEPSEEK_API_KEY}`,
    },
    body: JSON.stringify({
      model: env.MODEL || "deepseek-chat",
      messages,
      stream: true,
      temperature: 0.3,
      max_tokens: 1500,
    }),
  });

  if (!upstream.ok) {
    const detail = await upstream.text();
    return json({ error: `模型接口返回 ${upstream.status}`, detail: detail.slice(0, 300) }, 502);
  }

  // 使用检索时的书版本，避免更新后相同编号指向另一条内容。
  const revision = /^[a-f0-9]{7,40}$/.test(store.meta.commit) ? store.meta.commit : null;
  const sources = hits.map((e) => ({
    label: `第 ${e.sec} 节第 ${e.num} 条`,
    title: e.title,
    url: revision ? `https://github.com/eternity4719/HowToLiveBetter/blob/${revision}/${e.file}` : null,
  }));

  return new Response(upstream.body, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache",
      "X-Sources": encodeURIComponent(JSON.stringify(sources)),
      "X-Book-Version": `${store.meta.commit} ${store.meta.builtAt}`,
      "X-Retrieval-Mode": mode,
      "X-Vector-Backend": mode === "bm25" ? "off" : vectorBackend,
      ...(vectorReason && { "X-Vector-Fallback": vectorReason }),
      ...(mode === "bm25" && { "X-Retrieval-Fallback": store.fallback || "no-vector" }),
      "X-Reranker": reranker,
      ...(reason && { "X-Reranker-Fallback": reason }),
    },
  });
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}
