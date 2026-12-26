import { parseArgs } from "node:util";
import { loadSnapshot, readPairs } from "./snapshot.mjs";
import { readLog, replay, scoringInput } from "./replay.mjs";
import { retrieve } from "../lib/retrieval.mjs";
import { shortlist } from "../lib/rerank.mjs";
import { bgeCost, distribution, flashCost } from "./cost.mjs";

async function run() {
  const { values } = parseArgs({ options: {
    json: { type: "boolean" }, book: { type: "string" }, snapshot: { type: "boolean" },
    scores: { type: "string" }, usage: { type: "string" },
  } });
  if (values.book && values.snapshot) throw new Error("Choose --book or --snapshot.");
  if (values.usage) {
    const rows = await readLog(values.usage);
    const total = rows.reduce((sum, row) => sum + flashCost(row), 0);
    console.log(JSON.stringify({ requests: rows.length, estimatedFlashUSD: Number(total.toFixed(9)), rateDate: "2026-12-26" }));
    return;
  }
  const { store, commit } = await loadSnapshot(values.snapshot ? "--snapshot" : values.book);
  const groups = await Promise.all(["development.json", "../docs/holdout.json", "rerank-cases.json"].map(readPairs));
  const prompts = groups.flat().flatMap(([, direct, paraphrase]) => [direct, paraphrase]);
  const saved = await readLog(values.scores || new URL("bge-scores.jsonl", import.meta.url));
  if (prompts.length !== saved.length) throw new Error("Wrong number of reranker records");
  const lexical = { ...store, vectors: null };
  const methods = {
    bm25: q => retrieve(lexical, q).hits,
    hybrid: q => retrieve(store, q).hits,
    shortlist: q => shortlist(store, q).candidates,
  };
  for (const [i, q] of prompts.entries()) {
    const candidates = methods.shortlist(q);
    replay(candidates, scoringInput(candidates, q), saved[i], String(i + 1));
  }
  const names = Object.keys(methods);
  const samples = Object.fromEntries(names.map(name => [name, []]));
  // Warm every path and rotate execution order to limit first-position effects.
  for (const q of prompts.slice(0, 10)) for (const fn of Object.values(methods)) fn(q);
  for (let pass = 0; pass < 5; pass++) {
    for (const [i, q] of prompts.entries()) {
      for (let offset = 0; offset < names.length; offset++) {
        const name = names[(i + offset + pass) % names.length];
        const start = performance.now();
        const hits = methods[name](q);
        samples[name].push(performance.now() - start);
        if (!hits.length) throw new Error("Empty result for " + name);
      }
    }
  }
  const retrievalMs = Object.fromEntries(names.map(name => [name, distribution(samples[name])]));
  const recordedBgeMs = distribution(saved.slice(1).map(row => row.ms));
  const inputTokens = saved.reduce((sum, row) => {
    if (!Number.isSafeInteger(row.tokens) || row.tokens < 1) throw new Error("Invalid BGE run data");
    return sum + row.tokens;
  }, 0);
  const rateIllustration = { localInferenceAPICalls: 0, localBgeTokens: inputTokens,
    hypotheticalBgeUSD: bgeCost(inputTokens), hypotheticalBgeUSDPer1000: bgeCost(inputTokens) * 1000 / prompts.length };
  const report = { book: commit, node: process.version, prompts: prompts.length, retrievalMs, recordedBgeMs, rateIllustration };
  if (values.json) return console.log(JSON.stringify(report, null, 2));
  console.log("Book", commit, "· warm local retrieval only, in ms");
  console.table(retrievalMs);
  console.log("Recorded ONNX inference, in ms (one warmup excluded)", recordedBgeMs);
  console.log("Illustration using local tokenizer counts, excluding generation and allowances", rateIllustration);
}

run().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
