// Package one public, fixed replay. No credentials, inference or network access.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const lab = new URL("../public/lab/", import.meta.url);
const read = name => readFile(new URL(name, lab), "utf8");
const revision = "9c131a544024b9b9592e4ab87d51cc0b8b5a054a";

export function dataFrom(text, name) {
  const prefix = "const " + name + " = ";
  const data = text.slice(text.indexOf("\n") + 1).trim();
  assert(data.startsWith(prefix) && data.endsWith(";"), "Unexpected data wrapper");
  return JSON.parse(data.slice(prefix.length, -1));
}

export function validate(data, english) {
  const { rows, titles, chapters, excerpts } = data;
  assert.equal(data.revision, revision);
  assert.equal(data.count, 785);
  assert.equal(rows.length, 284);
  const targets = new Set(), seen = new Set(), referenced = new Set(), counts = new Map();
  function entry(id) {
    assert.match(id, /^[1-9]\d?-[1-9]\d?$/);
    assert(titles[id]?.trim(), "Unknown passage " + id);
    const sec = id.split("-")[0];
    const path = chapters[sec];
    assert.match(path, /^book\/\d{2}-[^/\\]+\.md$/);
    assert.equal(Number(path.slice(5, 7)), Number(sec));
    referenced.add(id);
  }
  for (const row of rows) {
    const { id, group, style, targets: goal, results, count, pool, question, previous } = row;
    assert.match(id, /^[a-zA-Z]+-(?:[1-9]\d?-)?[1-9]\d?$/);
    assert(!seen.has(id), "Duplicate question " + id);
    seen.add(id);
    assert(question.trim() && english.questions[id]?.trim(), "Missing question text for " + id);
    assert.equal(Boolean(previous), Boolean(english.previous[id]));
    assert.equal(goal.length, group === "outside" ? 0 : group === "multi" ? 2 : 1);
    assert.equal(new Set(goal).size, goal.length);
    assert(Number.isInteger(count) && count >= 12 && count <= 64);
    assert.equal(pool.length, goal.length);
    counts.set(style, (counts.get(style) || 0) + 1);
    for (const [i, target] of goal.entries()) {
      entry(target);
      targets.add(target);
      const excerpt = excerpts[target];
      assert(excerpt?.human.trim() && excerpt.note.trim() && english.titles[target]?.trim(), "Missing source " + target);
      assert(Number.isInteger(pool[i]) && pool[i] >= 0 && pool[i] <= count);
      if (pool[i] <= 12) assert.equal(results.hybrid.indexOf(target) + 1, pool[i]);
      if (pool[i] === 0) assert(!results.bge.includes(target), "Impossible recovery");
    }
    const expected = ["bm25", "hybrid", "bge", "guarded"];
    if (previous) expected.push("fresh");
    assert.deepEqual(Object.keys(results), expected);
    for (const [method, list] of Object.entries(results)) {
      // A short BM25 query can have fewer than twelve matching passages.
      if (method === "bm25") assert(list.length <= 12);
      else assert.equal(list.length, 12);
      assert.equal(new Set(list).size, list.length);
      list.forEach(entry);
    }
    const guarded = [...new Set([...results.bge.slice(0, 3), ...results.hybrid])].slice(0, 12);
    assert.deepEqual(results.guarded, guarded, "Wrong guarded order for " + id);
  }
  assert.deepEqual(Object.fromEntries(counts), { direct: 60, paraphrase: 60, dialogue: 36, casual: 64, short: 64 });
  assert.equal(targets.size, 131);
  assert.equal(referenced.size, Object.keys(titles).length);
  assert.equal(targets.size, Object.keys(excerpts).length);
  assert.equal(targets.size, Object.keys(english.titles).length);
  assert.equal(seen.size, Object.keys(english.questions).length);
  for (const id of ["paraphrase-10-9", "paraphrase-4-4", "paraphrase-11-15", "switch-10", "followUp-1", "outside-1"]) {
    assert(seen.has(id), "Missing featured question " + id);
  }
}

const serialize = data => "// Generated from the pinned offline replay by scripts/build-lab.mjs.\nconst experiment = " +
  JSON.stringify(data).replaceAll("<", "\\u003c") + ";\n";

export async function bundle() {
  const [html, css, cases, gloss, js] = await Promise.all(
    ["index.html", "lab.css", "cases.js", "english.js", "lab.js"].map(read));
  const record = dataFrom(cases, "experiment");
  const english = dataFrom(gloss, "english");
  validate(record, english);
  assert.equal(cases, serialize(record));
  const scripts = [cases, gloss, js];
  const digest = source => "'sha256-" + createHash("sha256").update(source).digest("base64") + "'";
  let page = html
    .replace('<link rel="stylesheet" href="./lab.css">', () => "<style>" + css + "</style>")
    .replace("style-src 'self'", () => "style-src " + digest(css))
    .replace("script-src 'self'", () => "script-src " + scripts.map(digest).join(" "));
  for (const [i, file] of ["cases.js", "english.js", "lab.js"].entries()) {
    assert(!/<\/script/i.test(scripts[i]));
    page = page.replace('<script src="./' + file + '" defer></script>', "");
  }
  // Inline scripts run after the markup exists. Defer only applies to external scripts.
  page = page.replace("</body>", () => scripts.map(s => "<script>" + s + "</script>").join("\n") + "\n</body>");
  assert(!page.includes('src="./') && !page.includes('href="./'), "Unresolved relative URL");
  assert(page.includes("connect-src 'none'") && !page.includes("'unsafe-inline'"));
  return page;
}

async function main() {
  const { values } = parseArgs({ options: {
    from: { type: "string" }, check: { type: "boolean" }, offline: { type: "boolean" },
  } });
  if (values.from) {
    const record = JSON.parse(await readFile(values.from, "utf8"));
    validate(record, dataFrom(await read("english.js"), "english"));
    if (values.check || values.offline) {
      assert.equal(await read("cases.js"), serialize(record), "Recorded rankings changed");
    } else {
      await writeFile(new URL("cases.js", lab), serialize(record));
    }
  }
  const page = await bundle();
  if (values.offline) process.stdout.write(page);
  else console.log("Verified 284 questions, 131 targets, bilingual labels and a standalone replay.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
