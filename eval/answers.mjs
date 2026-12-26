import { parseArgs } from "node:util";
import { scenarios } from "./scenarios.mjs";
import { readLog } from "./replay.mjs";
import { checkAnswers, answerMetrics } from "./answer-checks.mjs";

async function run() {
  const { values } = parseArgs({ options: {
    snapshot: { type: "boolean" }, book: { type: "string" }, scores: { type: "string" },
    answers: { type: "string" }, audit: { type: "boolean" }, json: { type: "boolean" },
  } });
  if (values.snapshot && values.book) throw new Error("Choose --book or --snapshot.");
  if (values.audit && (!values.answers || values.json)) throw new Error("--audit requires --answers alone.");
  const { commit, entries, rows } = await scenarios({ book: values.snapshot ? "--snapshot" : values.book,
    scores: values.scores });
  const records = await readLog(values.answers || new URL("./answer-audit.jsonl", import.meta.url));
  const checks = checkAnswers(entries, rows, records, !values.answers);
  if (values.audit) {
    for (const { audit } of checks) console.log(JSON.stringify(audit));
    return;
  }
  const metrics = answerMetrics(checks);
  const model = records[0].model;
  if (values.json) return console.log(JSON.stringify({ commit, model, metrics, checks }, null, 2));
  console.log("Book", commit, "·", model, "·", values.answers ? "fresh answers" : "replayed citation audit");
  console.table(metrics);
  console.log("Counts are per response. A matching source ID alone cannot establish factual correctness.");
}

run().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
