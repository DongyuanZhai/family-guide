// Node 22+. No installation, network, credentials or model calls.
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { replay } from "./replay.mjs";
import { audit, compare, summarize } from "./score.mjs";

const { values: flags } = parseArgs({ options: {
  json: { type: "boolean" }, answers: { type: "boolean" },
} });

async function saved() {
  let data = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) data += chunk;
  try { return JSON.parse(data); } catch { throw new Error("Expected an array of saved answers on stdin"); }
}

const { version, count, rows } = await replay();
const baseline = JSON.parse(await readFile(new URL("baseline.json", import.meta.url), "utf8"));
const groups = summarize(rows);
const { issues, warnings } = compare(groups, baseline.groups);
const reviews = flags.answers ? audit(rows, await saved()) : [];
if (flags.json) {
  const requests = rows.map(({ name, ids, positions, sources, digest, bytes }) => ({
    name, targets: ids, ranks: positions.map(rank => rank || null), sources: sources.map(s => s.id), digest, bytes,
  }));
  console.log(JSON.stringify({ version, count, groups, issues, warnings, requests, reviews }, null, 2));
} else {
  console.log("## Offline RAG checks\n");
  console.log("Book " + version + " · " + count + " synthetic scenarios · " + rows.length + " local requests");
  console.log("\n| Group | Runs | Labeled | First | Top 3 | Top 12 | Message bytes |");
  console.log("| --- | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const [name, g] of Object.entries(groups)) {
    const hits = [g.first, g.top3, g.top12].map(v => g.labeled ? v : "–");
    console.log("| " + [name, g.runs, g.labeled, ...hits, g.bytes].join(" | ") + " |");
  }
  console.log("\nHits require every target. Fresh omits history. Bytes measure serialized messages, not tokens.");
  if (reviews.length) console.log("\nSaved answer flags\n", JSON.stringify(reviews, null, 2));
  else console.log("No generated answers graded. No provider calls.");
  console.log("\nCompared with " + baseline.version + " — " + (issues.length ? "review required" : "passed"));
  for (const issue of issues) console.log("- " + issue);
  for (const warning of warnings) console.log("- Ranking change · " + warning);
}
if (issues.length) process.exitCode = 1;
