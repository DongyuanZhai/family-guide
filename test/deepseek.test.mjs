import assert from "node:assert/strict";
import test from "node:test";
import { onRequestPost } from "../functions/api/ask.js";

const official = "https://api.deepseek.com/chat/completions";
const custom = "https://example.invalid/v1/chat/completions";
const book = { commit: "fixture", builtAt: "test", entries: [
  { id: "1-1", sec: 1, num: 1, title: "开会", human: "怎样开会", file: "test.md" },
] };

for (const [name, overrides, model, flash] of [
  ["default endpoint", {}, "deepseek-flash", true],
  ["explicit official v1 URL", { UPSTREAM_URL: "https://api.deepseek.com/v1/chat/completions/" }, "deepseek-flash", true],
  ["explicit model", { MODEL: "configured-model" }, "configured-model", false],
  ["custom endpoint", { UPSTREAM_URL: custom }, "deepseek-chat", false],
  ["custom endpoint and model", { UPSTREAM_URL: custom, MODEL: "custom" }, "custom", false],
]) {
  test("stream settings for " + name, async t => {
    const stub = t.mock.method(globalThis, "fetch", async (url, options) => {
      assert.equal(url, overrides.UPSTREAM_URL || official);
      const body = JSON.parse(options.body);
      assert.equal(body.model, model);
      assert.deepEqual(body.thinking, flash ? { type: "disabled" } : undefined);
      assert.equal(body.stream, true);
      assert.equal(body.max_tokens, 1500);
      assert.equal(body.messages.at(-1).content.includes("第 1 节第 1 条"), true);
      return new Response("data: [DONE]\n\n");
    });
    const response = await onRequestPost({
      request: new Request("https://guide.invalid/api/ask", {
        method: "POST", body: JSON.stringify({ question: "怎样开会", code: "test" }),
      }),
      env: { ...overrides, ACCESS_CODE: "test", DEEPSEEK_API_KEY: "fake", RETRIEVAL_MODE: "bm25",
        ASSETS: { fetch: url => Promise.resolve(url.pathname === "/entries.json"
          ? Response.json(book) : new Response(null, { status: 404 })) } },
    });
    assert.equal(stub.mock.callCount(), 1);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "data: [DONE]\n\n");
  });
}
