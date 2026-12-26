import { parseArgs } from "node:util";
import { methods, recordedSample, scenarios } from "./scenarios.mjs";
import { readLog } from "./replay.mjs";
import { checkAnswers, answerMetrics, answerTimings } from "./answer-checks.mjs";

async function run() {
  const { values } = parseArgs({ options: {
    snapshot: { type: "boolean" }, book: { type: "string" }, scores: { type: "string" },
    answers: { type: "string" }, audit: { type: "boolean" }, json: { type: "boolean" },
    recorded: { type: "boolean" },
  } });
  if (values.snapshot && values.book) throw new Error("Choose --book or --snapshot.");
  if (values.audit && (!values.answers || values.json)) throw new Error("--audit requires --answers alone.");
  const { commit, entries, rows } = await scenarios({ book: values.snapshot ? "--snapshot" : values.book,
    scores: values.scores });
  const records = await readLog(values.answers || new URL("./answer-audit.jsonl", import.meta.url));
  const paired = !values.answers || values.recorded;
  const subset = paired ? recordedSample(rows) : rows;
  const checks = checkAnswers(entries, subset, records, !values.answers);
  if (paired && (checks.length !== subset.length * methods.length ||
      checks.some(check => !methods.includes(check.method)))) {
    throw new Error("Expected all four recorded methods for the matched sample");
  }
  if (values.audit) {
    for (const { audit } of checks) console.log(JSON.stringify(audit));
    return;
  }
  const metrics = answerMetrics(checks);
  const timings = answerTimings(checks);
  const model = records[0].model;
  if (values.json) return console.log(JSON.stringify({ commit, model, questions: subset.length, metrics, timings, checks }, null, 2));
  console.log("Book", commit, "·", model, "·", values.answers ? "fresh answers" : "replayed citation audit");
  if (paired) console.log("Matched subset of 33/36 questions. The last three outside cases are excluded.");
  console.table(metrics);
  const withoutId = checks.filter(c => !c.audit.citations.length);
  const withMatch = checks.filter(c => c.audit.citations.length > c.absent.length);
  const missing = checks.filter(c => c.absent.length);
  console.log("Responses with a retrieved ID", withMatch.length, "of", checks.length);
  console.log("Responses with no recognized ID", withoutId.length, "including",
    withoutId.filter(c => c.audit.abstains).length, "that open with the abstention phrase");
  console.log("Responses citing an unseen ID", missing.length);
  for (const c of missing) console.log("  ", c.audit.key, c.absent.join(", "));
  if (timings.length) {
    console.log("Recorded generation times after retrieval and model loading, including prompt encoding");
    console.table(timings);
  }
  console.log("Counts are per response. A matching source ID alone cannot establish factual correctness.");
}

run().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
