import assert from "node:assert/strict";

export function rank(row, method) {
  if (!row.targets.length) return null;
  const positions = row.targets.map(id => row.results[method].indexOf(id) + 1);
  return positions.includes(0) ? Infinity : Math.max(...positions);
}

export function compare(rows, method) {
  const labeled = rows.filter(row => row.targets.length);
  const result = { total: labeled.length };
  for (const k of [1, 3, 12]) {
    let hits = 0;
    const gained = [], lost = [];
    for (const row of labeled) {
      const was = rank(row, "hybrid") <= k;
      const now = rank(row, method) <= k;
      if (now) hits++;
      if (was && !now) lost.push(row.id);
      if (!was && now) gained.push(row.id);
    }
    result[k] = { hits, gained, lost };
  }
  return result;
}

export function report(record) {
  const { rows } = record;
  const groups = [
    ["Development", rows.filter(r => r.group !== "reader")],
    ["Direct", rows.filter(r => r.style === "direct")],
    ["Paraphrase", rows.filter(r => r.style === "paraphrase")],
    ["Dialogue", rows.filter(r => r.style === "dialogue")],
    ["Reader (casual)", rows.filter(r => r.style === "casual")],
    ["Reader (short)", rows.filter(r => r.style === "short")],
  ];
  const candidates = rows.reduce((n, row) => n + row.count, 0);
  const lines = [
    "## Reranking replay on " + record.revision.slice(0, 7),
    "",
    rows.length + " synthetic questions, " + candidates + " cached local scores. " +
      rows.filter(r => !r.targets.length).length + " outside controls excluded from hit counts.",
    "",
    "| Group | Method | Labeled | Top 1 | Top 3 | Top 12 | Gained / lost at 12 vs hybrid |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: |",
  ];
  for (const [label, group] of groups) {
    if (!group.length) continue;
    for (const method of ["bm25", "hybrid", "bge", "guarded"]) {
      const m = compare(group, method);
      assert(m.total > 0);
      lines.push("| " + [label, method, m.total, m[1].hits, m[3].hits, m[12].hits,
        m[12].gained.length + " / " + m[12].lost.length].join(" | ") + " |");
    }
  }
  lines.push("", "Development includes the direct, paraphrase and dialogue rows. Each hit requires every target.", "");
  for (const [label, group] of groups.filter(([, values]) => values.length)) {
    const result = compare(group, "guarded");
    for (const k of [3, 12]) {
      const { gained, lost } = result[k];
      lines.push("- " + label + ", top " + k + " vs hybrid, +" + gained.length + " / −" + lost.length +
        (lost.length ? ". Lost " + lost.join(", ") : "."));
    }
  }
  const mean = field => Math.round(rows.reduce((sum, row) => sum + row.bytes[field], 0) / rows.length);
  lines.push("", "Mean JSON bytes per question. Messages " + mean("hybrid") + " → " + mean("guarded") +
    ". Separate optional scorer input " + mean("input") + ".",
    "No external inference. Passage ranks do not measure answer quality, latency or cost.");
  return lines.join("\n");
}
