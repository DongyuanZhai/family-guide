import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { MODEL, modelInput, orderByScore } from "../lib/rerank.mjs";

export async function readLog(path) {
  const lines = (await readFile(path, "utf8")).trim().split(/\r?\n/);
  return lines.map(line => JSON.parse(line));
}

// Hash text and IDs together. Two entries can share a title, and each logit
// refers to a position in a particular list, not to an entry independently.
export function scoringInput(candidates, question, previous = "") {
  const input = modelInput(candidates, question, previous);
  const bytes = JSON.stringify([MODEL, candidates.map(c => c.id), input]);
  const digest = createHash("sha256").update(bytes).digest("hex");
  return { digest, input };
}

export function replay(candidates, expected, saved, label) {
  if (saved?.digest !== expected.digest || !Array.isArray(saved.scores)) {
    throw new Error("Missing or stale scores for " + label + ". Regenerate from --inputs.");
  }
  const response = saved.scores.map((score, id) => ({ id, score }));
  const hits = orderByScore(candidates, response);
  if (!hits) throw new Error("Invalid scores for " + label);
  return { hits, response };
}
