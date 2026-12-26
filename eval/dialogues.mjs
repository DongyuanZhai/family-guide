// Local-only evaluation. Prompts contain public guide entries and synthetic turns.
import { parseArgs } from "node:util";
import { contextMetrics, generationMethods, methods, promptFor, recordedSample, retrievalMetrics, scenarios } from "./scenarios.mjs";

const { values: flags } = parseArgs({ options: {
  snapshot: { type: "boolean" }, book: { type: "string" }, inputs: { type: "boolean" },
  scores: { type: "string" }, prompts: { type: "string" }, json: { type: "boolean" },
} });

async function run() {
  if (flags.book && flags.snapshot) throw new Error("Choose --book or --snapshot.");
  if (flags.inputs && (flags.scores || flags.prompts || flags.json)) throw new Error("Use --inputs on its own.");
  if (flags.prompts && ![...generationMethods, "all", "recorded"].includes(flags.prompts)) throw new Error("Invalid retrieval method.");
  if (flags.prompts && flags.json) throw new Error("Choose --prompts or --json");
  const { commit, entries, rows } = await scenarios({ book: flags.snapshot ? "--snapshot" : flags.book,
    inputs: flags.inputs, scores: flags.scores });
  if (flags.inputs) {
    for (const row of rows) console.log(JSON.stringify(row));
    return;
  }
  if (flags.prompts) {
    const subset = flags.prompts === "recorded" ? recordedSample(rows) : rows;
    const modes = flags.prompts === "recorded" ? methods : flags.prompts === "all" ? generationMethods : [flags.prompts];
    for (const row of subset) {
      for (const name of modes) {
        console.log(JSON.stringify(promptFor(entries, row, name)));
      }
    }
    return;
  }
  const metrics = retrievalMetrics(rows);
  const contexts = contextMetrics(entries, rows);
  if (flags.json) return console.log(JSON.stringify({ commit, metrics, contexts, rows }, null, 2));
  console.log("Book", commit, "· all required sources at each cutoff");
  console.table(metrics);
  console.log("current = hybrid search without the prior user turn. Outside questions have no gold source.");
  console.log("A nonempty context on an outside question does not tell us how the model answered.");
  console.log("Total messages in UTF-8 bytes and complete source coverage on answerable questions");
  console.table(contexts);
}

run().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
