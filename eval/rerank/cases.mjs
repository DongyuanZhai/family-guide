import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { loadStore } from "../../lib/store.mjs";
import { MODEL, modelInput, shortlist } from "../../lib/rerank.mjs";
import { buildAssets } from "../../scripts/build-index.mjs";

export const revision = "9c131a544024b9b9592e4ab87d51cc0b8b5a054a";
const edition = "454ecc736f2b87e69987e1d9b4d00882da4bac7db7cce2617e8e1397b3036a5e";
export const origin = "https://guide.invalid";
const file = path => new URL(path, import.meta.url);
const json = async path => JSON.parse(await readFile(file(path), "utf8"));
const hash = data => createHash("sha256").update(data).digest("hex");

export async function snapshot(path) {
  const book = await readFile(path || file("../../public/entries.json"));
  assert.equal(hash(book), edition, "Wrong book. See docs/reranking.md to load the pinned edition.");
  const model = await readFile(file("../../public/zh-model.bin"));
  const assets = new Map(Object.entries({
    "/entries.json": book, "/zh-model.bin": model,
  }));
  for (const [name, bytes] of Object.entries(await buildAssets(book, model))) assets.set("/" + name, bytes);
  const ASSETS = { async fetch(url) {
    assert.equal(url.origin, origin);
    assert(assets.has(url.pathname), "Unexpected asset");
    return new Response(assets.get(url.pathname));
  } };
  const store = await loadStore({ ASSETS }, origin);
  assert.equal(store.meta.commit, revision.slice(0, 7));
  assert(store.vectors, "Missing vectors");
  return { ASSETS, store };
}

export async function questions() {
  const development = [], reader = [];
  const used = new Set();
  for (const [group, path] of [["dev", "development.json"], ["previous", "../../docs/holdout.json"],
    ["added", "additional.json"]]) {
    for (const [target, direct, paraphrase] of await json(path)) {
      assert(!used.has(target));
      used.add(target);
      for (const [style, question] of Object.entries({ direct, paraphrase })) {
        development.push({ id: style + "-" + target, group, style, question, previous: "", targets: [target] });
      }
    }
  }
  const cases = await json("../cases.json");
  for (const group of ["followUp", "switch", "multi", "outside"]) {
    for (const [i, [previous, question, targets]] of cases[group].entries()) {
      targets.forEach(id => used.add(id));
      development.push({ id: group + "-" + (i + 1), group, style: "dialogue", question, previous, targets });
    }
  }
  const pairs = await json("../../docs/reader-cases.json");
  for (const [id] of pairs) {
    assert(!used.has(id), "Reader target also used elsewhere: " + id);
    used.add(id);
  }
  for (const [style, index] of [["casual", 1], ["short", 2]]) {
    for (const pair of pairs) {
      reader.push({ id: style + "-" + pair[0], group: "reader", style, question: pair[index],
        previous: "", targets: [pair[0]] });
    }
  }
  assert.equal(development.length, 156);
  assert.equal(reader.length, 128);
  return { development, reader };
}

export function candidateInput(store, { question, previous }) {
  const { initial, candidates } = shortlist(store, question + " " + previous);
  const input = modelInput(candidates, question, previous);
  // Scores are positions in an ordered list. Even a title edit can invalidate a cached score.
  const digest = hash(JSON.stringify([MODEL, candidates.map(entry => entry.id), input]));
  return { initial, candidates, input, digest };
}

export async function scores(group, directory) {
  const text = await readFile(directory ? directory + "/" + group + ".jsonl" : file(group + ".jsonl"), "utf8");
  return text.trim().split(/\r?\n/).map(line => JSON.parse(line));
}
