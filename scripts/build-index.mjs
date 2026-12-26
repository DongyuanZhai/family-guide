// node scripts/build-index.mjs [--check]  (Node 22+, offline)
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { buildIndex, packIndex, BM25_VERSION } from "../lib/bm25.mjs";
import { encodeEntries, VECTOR_VERSION } from "../lib/embeddings.mjs";
import { checkedModel, packAsset, sha256, unpackAsset } from "../lib/assets.mjs";

const asset = name => new URL("../public/" + name, import.meta.url);

// The full offline rebuild remains a separate check. A repeated refresh only
// needs to verify the deployed identities and payloads before reusing them.
export async function indexesCurrent(book, read = name => readFile(asset(name))) {
  await checkedModel(await read("zh-model.bin"));
  const hash = await sha256(book);
  try {
    await unpackAsset(await read("bm25.bin"), BM25_VERSION, hash);
    await unpackAsset(await read("entry-vectors.bin"), VECTOR_VERSION, hash);
    return true;
  } catch (error) {
    if (error.code && error.code !== "ENOENT") throw error;
    return false;
  }
}

export async function buildAssets(book, modelBytes) {
  const { entries } = JSON.parse(new TextDecoder().decode(book));
  if (!entries?.length || new Set(entries.map(e => e.id)).size !== entries.length ||
      entries.some(e => !e.id || !e.title)) throw new Error("Empty book, missing title or invalid entry IDs");
  const model = await checkedModel(modelBytes);
  const hash = await sha256(book);
  const sparse = packIndex(buildIndex(entries));
  const dense = encodeEntries(model, entries);
  return {
    "bm25.bin": await packAsset(sparse, BM25_VERSION, hash),
    "entry-vectors.bin": await packAsset(dense, VECTOR_VERSION, hash),
  };
}

export async function buildFiles(book, checkOnly = false) {
  const assets = await buildAssets(book, await readFile(asset("zh-model.bin")));
  for (const [name, data] of Object.entries(assets)) {
    if (checkOnly) {
      const disk = await readFile(asset(name));
      if (!disk.equals(data)) throw new Error("Rebuild public/" + name + " with node scripts/build-index.mjs");
    } else {
      await writeFile(asset(name), data);
    }
    console.log(checkOnly ? "Checked" : "Wrote", name, data.length, "bytes");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await buildFiles(await readFile(asset("entries.json")), process.argv.includes("--check"));
}
