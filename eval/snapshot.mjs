// The book is refreshed weekly. IDs and positions are only labels for this specific snapshot.
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { buildIndex } from "../lib/bm25.mjs";
import { denseIndex, encodeEntries } from "../lib/embeddings.mjs";
import { checkedModel } from "../lib/assets.mjs";

const revision = 'dff19db00353fefaff023827119a9349575f686f';
const blob = 'ce6336e345fb8e2685f3a9ac81ce27139ac50209';
const url = `https://raw.githubusercontent.com/DongyuanZhai/family-guide/${revision}/public/entries.json`;

export async function loadSnapshot(path = new URL("../public/entries.json", import.meta.url)) {
  let data;
  if (path === "--snapshot") {
    const response = await fetch(url);
    if (!response.ok) throw new Error("Snapshot request failed with HTTP " + response.status);
    data = Buffer.from(await response.arrayBuffer());
  } else {
    data = await readFile(path);
  }
  const actual = createHash("sha1").update("blob " + data.length + "\0").update(data).digest("hex");
  if (actual !== blob) throw new Error("Different snapshot. Review target IDs before scoring. Use --snapshot for the original data.");
  const { entries, commit, builtAt } = JSON.parse(data);
  const model = await checkedModel(await readFile(new URL("../public/zh-model.bin", import.meta.url)));
  const index = buildIndex(entries);
  const store = { entries, index, vectors: denseIndex(model, encodeEntries(model, entries), entries.length) };
  return { revision, commit, builtAt, store };
}

export async function readPairs(path) {
  return JSON.parse(await readFile(new URL(path, import.meta.url)));
}
