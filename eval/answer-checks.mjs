import { createHash } from "node:crypto";
import { generationMethods, promptFor, promptSources } from "./scenarios.mjs";
import { distribution } from "./cost.mjs";

// Measure only observable citation behavior. A real ID can still accompany a false claim.
export function extract(answer) {
  if (typeof answer !== "string" || !answer.trim()) throw new Error("Expected nonempty answer text");
  const text = answer.normalize("NFKC").trim();
  const matches = text.matchAll(/第\s*(\d+)\s*节\s*第\s*(\d+)\s*条/gu);
  const citations = [...new Set(Array.from(matches, m => Number(m[1]) + "-" + Number(m[2])))];
  const abstains = /^[\s#>*_「“"']*书里没有写这个(?:[\s。.,，!！;；:：」”"'*]|$)/u.test(text);
  return { citations, abstains, answerHash: createHash("sha256").update(answer).digest("hex") };
}

export function checkFields(result) {
  if (!Array.isArray(result.citations) || result.citations.some(id => typeof id !== "string" || !/^\d+-\d+$/.test(id)) ||
      new Set(result.citations).size !== result.citations.length || typeof result.abstains !== "boolean" ||
      typeof result.answerHash !== "string" || !/^[a-f0-9]{64}$/.test(result.answerHash)) {
    throw new Error("Invalid citation record for " + result.key);
  }
  if (result.stats !== undefined) {
    const s = result.stats;
    if (!s || !Number.isSafeInteger(s.input) || s.input < 1 || !Number.isSafeInteger(s.output) || s.output < 1 ||
        !Number.isFinite(s.firstMs) || s.firstMs < 0 || !Number.isFinite(s.totalMs) ||
        s.totalMs < s.firstMs || typeof s.limited !== "boolean") {
      throw new Error("Invalid local timing record for " + result.key);
    }
  }
}

export function checkAnswers(entries, rows, data, recorded = false) {
  if (!data.length) throw new Error("No answers");
  const byId = new Map(rows.map(row => [row.id, row]));
  const seen = new Set(), modes = new Set();
  const checks = data.map(item => {
    const [method, id] = (item.key ?? "").split("/");
    const row = byId.get(id);
    if (!row || !generationMethods.includes(method) || item.key !== method + "/" + id || seen.has(item.key)) {
      throw new Error("Unknown or duplicate answer key " + item.key);
    }
    if (typeof item.model !== "string" || !item.model.trim() || item.model !== data[0].model) {
      throw new Error("Missing or mixed answer models");
    }
    if (item.digest !== promptFor(entries, row, method).digest) throw new Error("Stale prompt for " + item.key);
    seen.add(item.key);
    modes.add(method);
    const { citations, abstains, answerHash } = recorded ? item : extract(item.answer);
    const audit = { key: item.key, digest: item.digest, model: item.model, citations, abstains, answerHash };
    if (item.stats !== undefined) {
      checkFields({ ...audit, stats: item.stats });
      const { input, output, firstMs, totalMs, limited } = item.stats;
      audit.stats = { input, output, firstMs, totalMs, limited };
    } else checkFields(audit);
    const hits = promptSources(row, method);
    const absent = citations.filter(cid => !hits.includes(cid));
    const covered = row.targets.length > 0 && row.targets.every(cid => hits.includes(cid) && citations.includes(cid));
    return { audit, method, group: row.group, covered, absent };
  });
  if (checks.length !== modes.size * rows.length) throw new Error("Expected one answer per case for each method");
  if (checks.some(item => Boolean(item.audit.stats) !== Boolean(checks[0].audit.stats))) {
    throw new Error("Supply timing data for all answers or none");
  }
  return checks;
}

export function answerMetrics(checks) {
  const metrics = [];
  for (const method of new Set(checks.map(c => c.method))) {
    for (const group of ["followUp", "switch", "multi", "outside"]) {
      const subset = checks.filter(c => c.method === method && c.group === group);
      const count = fn => subset.filter(fn).length;
      metrics.push({ method, group, n: subset.length, citesAny: count(c => c.audit.citations.length > 0),
        citesAllTargets: group === "outside" ? null : count(c => c.covered),
        citesAbsent: count(c => c.absent.length > 0), opensWithAbstention: count(c => c.audit.abstains),
        atLimit: checks[0].audit.stats ? count(c => c.audit.stats.limited) : null });
    }
  }
  return metrics;
}

export function answerTimings(checks) {
  if (!checks[0]?.audit.stats) return [];
  return [...new Set(checks.map(c => c.method))].map(method => {
    const stats = checks.filter(c => c.method === method).map(c => c.audit.stats);
    const summarize = field => distribution(stats.map(s => s[field]));
    const first = summarize("firstMs"), total = summarize("totalMs");
    return { method, n: stats.length, medianInput: summarize("input").median, medianOutput: summarize("output").median,
      medianFirstMs: first.median, p95FirstMs: first.p95, medianTotalMs: total.median, p95TotalMs: total.p95 };
  });
}
