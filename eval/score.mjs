import assert from "node:assert/strict";
import { matchSources } from "../public/sources.mjs";
import { answerNotes } from "../public/answer-notes.mjs";

export function summarize(rows) {
  const groups = {};
  for (const { group, name, positions, bytes } of rows) {
    const g = groups[group] ??= { runs: 0, labeled: 0, first: 0, top3: 0, top12: 0, ranks: {}, bytes: 0 };
    assert(!Object.hasOwn(g.ranks, name), "Duplicate case " + name);
    g.ranks[name] = null;
    g.runs++;
    g.bytes += bytes;
    if (!positions.length) continue; // Personal and out-of-book questions have no target.
    g.labeled++;
    const last = g.ranks[name] = positions.includes(0) ? 0 : Math.max(...positions);
    if (!last) continue;
    if (last === 1) g.first++;
    if (last <= 3) g.top3++;
    if (last <= 12) g.top12++;
  }
  return groups;
}

export function compare(actual, baseline) {
  const issues = [], warnings = [];
  for (const [group, ref] of Object.entries(baseline)) {
    const now = actual[group];
    if (!now || now.runs !== Object.keys(ref.ranks).length) {
      issues.push(group + " sample count changed");
      continue;
    }
    // A gain on another case cannot cancel lost evidence. Lower ranks that
    // still reach the model are worth inspecting separately after a refresh.
    for (const [name, before] of Object.entries(ref.ranks)) {
      const after = now.ranks[name];
      if (after === undefined || (after === null) !== (before === null)) {
        issues.push(name + " missing or relabeled");
      } else if (before && !after) {
        issues.push(name + " lost a required passage in the top 12");
      } else if (before && ((before === 1 && after > 1) || (before <= 3 && after > 3))) {
        warnings.push(name + " moved from rank " + before + " to " + after);
      }
    }
    if (now.bytes > 1.10 * ref.bytes) issues.push(group + " message bytes increased by more than 10%");
  }
  for (const group of Object.keys(actual)) if (!Object.hasOwn(baseline, group)) issues.push("New group " + group);
  return { issues, warnings };
}

// Optional private input. Never echo pasted answer text or assign correctness
// based on the presence of a citation. A missing usage record stays unknown.
export function audit(rows, samples) {
  assert(Array.isArray(samples) && samples.length, "Expected a nonempty JSON array of saved answers");
  const pending = new Map(rows.map(r => [r.name, r]));
  return samples.map((sample, index) => {
    const row = pending.get(sample?.name);
    assert(row, "Unknown or duplicate case at record " + (index + 1));
    pending.delete(row.name);
    assert(sample.digest === row.digest, "Stale request for " + row.name);
    assert(typeof sample.text === "string" && sample.text.trim(), "Missing answer for " + row.name);
    const text = sample.text.trim();
    const { cited, absent } = matchSources(text, row.sources);
    const characters = [...text].length;
    const usage = sample.usage;
    if (usage !== undefined) {
      for (const field of ["prompt_tokens", "completion_tokens"]) {
        assert(Number.isSafeInteger(usage?.[field]) && usage[field] > 0, "Invalid usage for " + row.name);
      }
    }
    return {
      name: row.name, characters, over120: characters > 120,
      missingTargets: row.ids.filter(id => !cited.some(s => s.id === id)),
      absent, notes: answerNotes(text, row.header, row.version).map(note =>
        note.startsWith("书中按 ") ? "价格年份" : note.split("　")[0]),
      inputTokens: usage?.prompt_tokens ?? null, outputTokens: usage?.completion_tokens ?? null,
    };
  });
}
