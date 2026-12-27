import assert from "node:assert/strict";
import { onRequestPost } from "../../functions/api/ask.js";
import { MODEL, orderByScore } from "../../lib/rerank.mjs";
import { retrieve, TOP_K } from "../../lib/retrieval.mjs";
import { readSources } from "../../public/sources.mjs";
import { inspectPrompt } from "../replay.mjs";
import { candidateInput, origin, questions, revision, scores } from "./cases.mjs";

const ids = entries => entries.slice(0, TOP_K).map(entry => entry.id);
const done = "data: [DONE]\n\n";
export function checkedScores({ digest, candidates }, record, id) {
  assert.equal(record?.digest, digest, "Missing or stale scores for " + id);
  assert(Array.isArray(record.scores), "Missing score list for " + id);
  const response = record.scores.map((score, id) => ({ id, score }));
  const ranked = orderByScore(candidates, response);
  assert(ranked, "Invalid scores for " + id);
  return { response, ranked };
}

// Run the actual chat handler, including source serialization and the prompt.
// Neither the Workers AI binding nor the answer provider can access a network.
async function request(ASSETS, item, AI) {
  const { previous, question, id } = item;
  const history = previous ? [
    { role: "user", content: previous }, { role: "assistant", content: "（上一轮模拟回答）" },
  ] : [];
  const code = "offline";
  const env = { ASSETS, ACCESS_CODE: code, DEEPSEEK_API_KEY: "offline", UPSTREAM_URL: origin + "/mock",
    ...(AI && { AI, RERANKER: "bge-guarded" }) };
  const request = new Request(origin + "/api/ask", {
    method: "POST", body: JSON.stringify({ question, history, code }),
  });
  const original = globalThis.fetch;
  let calls = 0, messages;
  try {
    globalThis.fetch = async (url, init) => {
      calls++;
      assert.equal(url, env.UPSTREAM_URL);
      ({ messages } = JSON.parse(init.body));
      return new Response(done);
    };
    const response = await onRequestPost({ request, env });
    assert.equal(response.status, 200, id);
    assert.equal(calls, 1, id);
    assert.equal(await response.text(), done);
    assert.equal(response.headers.get("X-Retrieval-Mode"), "hybrid", id);
    assert.equal(response.headers.get("X-Reranker"), AI ? "bge-guarded" : null, id);
    const sources = readSources(response.headers.get("X-Sources"), response.headers.get("X-Book-Version"));
    assert.equal(sources?.length, TOP_K, id);
    inspectPrompt(messages, history, question, sources);
    return { hits: ids(sources), bytes: Buffer.byteLength(JSON.stringify(messages)) };
  } finally {
    globalThis.fetch = original;
  }
}

export async function replay({ ASSETS, store }, groups = ["development", "reader"], directory) {
  const cases = await questions();
  const rows = [];
  for (const group of groups) {
    const saved = await scores(group, directory);
    assert.equal(saved.length, cases[group].length, "Wrong number of scores in " + group);
    for (const [i, item] of cases[group].entries()) {
      const example = candidateInput(store, item);
      const { input, initial, candidates } = example;
      const { response, ranked } = checkedScores(example, saved[i], item.id);
      const hybrid = await request(ASSETS, item);
      assert.deepEqual(hybrid.hits, ids(initial.hits), "The wider search changed baseline " + item.id);
      let calls = 0;
      const guarded = await request(ASSETS, item, {
        async run(model, data) {
          calls++;
          assert.equal(model, MODEL);
          assert.deepEqual(data, input);
          return { response };
        },
      });
      assert.equal(calls, 1);
      const results = { bm25: ids(initial.lexical), hybrid: hybrid.hits, bge: ids(ranked), guarded: guarded.hits };
      assert.deepEqual(results.guarded, [...new Set([...results.bge.slice(0, 3), ...results.hybrid])].slice(0, TOP_K));
      assert(results.hybrid.slice(0, 9).every(id => results.guarded.includes(id)));
      if (item.previous) results.fresh = ids(retrieve(store, item.question).hits);
      rows.push({ ...item, results, count: candidates.length,
        pool: item.targets.map(id => candidates.findIndex(e => e.id === id) + 1),
        bytes: { hybrid: hybrid.bytes, guarded: guarded.bytes, input: Buffer.byteLength(JSON.stringify(input)) } });
    }
  }
  return rows;
}

export function recording(store, rows) {
  const referenced = new Set(rows.flatMap(row => [...row.targets, ...Object.values(row.results).flat()]));
  const targets = new Set(rows.flatMap(row => row.targets));
  const titles = {}, chapters = {}, excerpts = {};
  for (const { id, sec, title, file, human, note, dispute, todo } of store.entries) {
    if (!referenced.has(id)) continue;
    if (chapters[sec]) assert.equal(chapters[sec], file);
    titles[id] = title;
    chapters[sec] = file;
    if (targets.has(id)) excerpts[id] = { human, note, dispute: dispute === true, todo: todo === true };
  }
  assert.equal(Object.keys(titles).length, referenced.size);
  assert.equal(Object.keys(excerpts).length, targets.size);
  return { revision, count: store.entries.length, rows, titles, chapters, excerpts };
}
