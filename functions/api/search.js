// POST /api/search. Look up book entries without starting a conversation.
import { loadBook, loadStore } from "../../lib/store.mjs";
import { searchBook } from "../../lib/source-search.mjs";
import { referenceFor } from "../../public/reference.mjs";

function reply(body, status, headers) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

export async function onRequestPost({ request, env }) {
  let body;
  try {
    body = await request.json();
  } catch {
    return reply({ error: "请求格式不对" }, 400);
  }
  if (!env.ACCESS_CODE || body?.code !== env.ACCESS_CODE) {
    return reply({ error: "口令不对" }, 401);
  }
  const { question } = body;
  if (typeof question !== "string" || !question.trim() || question.length > 500) {
    return reply({ error: "请输入 500 字以内的关键词或问题。" }, 400);
  }
  try {
    const { ASSETS, RETRIEVAL_MODE } = env;
    const store = referenceFor(question)
      ? await loadBook(ASSETS, request.url)
      : await loadStore({ ASSETS, RETRIEVAL_MODE }, request.url);
    const { mode, ...result } = searchBook(store, question);
    return reply(result, 200, { "X-Retrieval-Mode": mode, "X-Book-Version": result.version });
  } catch {
    return reply({ error: "暂时无法查书，请稍后再试。" }, 503);
  }
}
