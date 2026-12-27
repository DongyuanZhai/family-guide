// Single-purpose offline audit of the saved comparison, independent of the web app.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { onRequestPost } from "../functions/api/ask.js";
import { citationIds, readSources } from "../public/sources.mjs";

const questions = [
  "家里一直叫人送一大桶水，想把这笔开销省下来，书里拿什么替代？",
  "接到电话说我们店漏报了，要把差额汇到短信里的户头，怎么核实对方身份？",
  "妈妈听到推销员说今天不买就没优惠，容易当场付款，教她哪句话可以先脱身？",
  "上星期我家给送桶装水的人实际付了多少钱？只问我家的账。",
  "候机时有人说自己箱子超重，想让我帮带一个封好的袋子出境，该答应吗？",
  "面试都过了，对方一听我要坐轮椅就说岗位取消了，我要是追究这件事得考虑哪些成本？",
  "有人拿今年离婚的对数除以今年结婚的对数，就说新婚夫妻有一半会分开，错在哪儿？",
  "我妈昨天在商场回绝推销员时说的原话是什么？",
];
const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const files = new Map();
for (const name of ["entries.json", "bm25.bin", "entry-vectors.bin", "zh-model.bin"]) {
  files.set("/" + name, await readFile(new URL("../public/" + name, import.meta.url)));
}
const ASSETS = { fetch: async url => {
  assert(url.origin === "https://guide.invalid" && files.has(url.pathname));
  return new Response(files.get(url.pathname));
} };
const requests = [], userMessages = [];
const original = globalThis.fetch;
try {
  globalThis.fetch = async (url, init) => {
    assert.equal(url, "https://api.deepseek.com/chat/completions");
    assert.equal(init.headers.Authorization, "Bearer test");
    requests.push([requests.length + 1, init.body]);
    return new Response("data: [DONE]\n\n");
  };
  for (const [i, question] of questions.entries()) {
    const request = new Request("https://guide.invalid/api/ask", {
      method: "POST", body: JSON.stringify({ code: "test", question, history: [] }),
    });
    const response = await onRequestPost({
      request, env: { ASSETS, ACCESS_CODE: "test", DEEPSEEK_API_KEY: "test" },
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("X-Retrieval-Mode"), "hybrid");
    assert.equal(requests.length, i + 1);
    const sources = readSources(response.headers.get("X-Sources"), response.headers.get("X-Book-Version"));
    assert.equal(sources?.length, 12);
    const { messages } = JSON.parse(requests[i][1]);
    assert.deepEqual(messages.map(m => m.role), ["system", "user"]);
    assert.deepEqual(citationIds(messages[0].content), sources.map(s => s.id));
    userMessages.push([i + 1, messages[1].content]);
  }
} finally {
  globalThis.fetch = original;
}
// The first digest was calculated independently from the old requests.
assert.equal(hash(userMessages), "0be9cfd70f9f511f29ba3363a55f898ac8bbfa17e63b25e721db5f88b3fab570",
  "Questions or passages changed. Use the original book and indexes.");
// The follow-up inserts a paragraph into the system message. Recover the
// eight earlier requests independently of the two new ones. Never submit them.
const prior = requests.map(([n, body]) => {
  const payload = JSON.parse(body);
  const system = payload.messages[0];
  system.content = system.content.replace(/\n压缩回答时，[\s\S]*?(?=- 发出前默查)/u, "");
  return [n, JSON.stringify(payload)];
});
assert.equal(hash(prior), "84d8eff0e1b7fa9bd4f1cb9ffea97dde12516bb8fd6bcdfba0515ca857273d15",
  "Could not recover the previous eight requests.");
const pair = requests.filter(([n]) => n === 1 || n === 7);
assert.equal(hash(pair), "0454f5a5f52368c25063e335ee7a2454834c2feeae4eb5af19d593a40baef4af",
  "The follow-up prompt or generation options changed.");
console.log("8 original payloads, 96 source positions, 2 follow-up payloads, no provider requests.");
