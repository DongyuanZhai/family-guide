import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const json = async path => JSON.parse(await readFile(new URL(path, import.meta.url), "utf8"));
export const titles = await json("titles.json");

// Labels refer to the original edition. A number may now belong to a different
// passage. A missing or ambiguous title needs a reader, never a fuzzy match.
export function resolveTargets(entries, labels = titles) {
  const index = new Map();
  for (const e of entries) index.set(e.title, index.has(e.title) ? null : e);
  const result = new Map();
  for (const [label, title] of Object.entries(labels)) {
    const entry = index.get(title);
    assert(entry, "Review missing or ambiguous target " + label + " in eval/titles.json");
    result.set(label, entry);
  }
  assert.equal(new Set([...result.values()].map(e => e.id)).size, result.size, "Duplicate target ID");
  return result;
}

export async function scenarios(entries) {
  const fixtures = await json("cases.json");
  const readers = await json("../docs/reader-cases.json");
  const targets = resolveTargets(entries);
  const rows = [];
  function add(group, i, question, previous, labels) {
    assert(question.trim() && question.length <= 500 && typeof previous === "string");
    const ids = labels.map(label => {
      assert(targets.has(label), "Unknown target " + label);
      return targets.get(label).id;
    });
    assert.equal(new Set(ids).size, ids.length);
    rows.push({ name: group + "-" + (i + 1), group, question, previous, ids });
  }

  for (const group of ["followUp", "switch", "multi", "outside"]) {
    fixtures[group].forEach(([previous, question, labels], i) => {
      assert.equal(labels.length, group === "multi" ? 2 : group === "outside" ? 0 : 1);
      if (group === "followUp" || group === "switch") assert(previous.trim());
      add(group, i, question, previous, labels);
    });
  }
  // The same 30 questions follow either a related or an unrelated message.
  // Each previous turn serves as a distractor once. These are paired trials.
  const { paired, answers } = fixtures;
  assert.equal(paired.length, 30);
  assert.equal(new Set(paired.map(row => row[0])).size, paired.length);
  paired.forEach(([label, previous, follow, question], i) => {
    const other = paired[(i + (i % 2 ? 13 : 1)) % paired.length][1];
    add("follow", i, follow, previous, [label]);
    add("related", i, question, previous, [label]);
    add("unrelated", i, question, other, [label]);
  });
  readers.forEach(([label, casual, short], i) => {
    add("casual", i, casual, "", [label]);
    add("short", i, short, "", [label]);
  });
  answers.forEach(([label, question], i) => add("answer", i, question, "", label ? [label] : []));
  return rows;
}
