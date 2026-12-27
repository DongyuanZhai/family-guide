import { BM25_VERSION, buildIndex, unpackIndex } from "./bm25.mjs";
import { VECTOR_VERSION, denseIndex } from "./embeddings.mjs";
import { checkedModel, sha256, unpackAsset } from "./assets.mjs";

// Each Pages deployment serves immutable assets. Cache only completed, public data,
// never an in-flight promise, a request, or a user's query across Worker requests.
const cache = new WeakMap();
const books = new WeakMap();
const RETRY_MS = 60_000;

async function read(assets, base, path, signal) {
  const res = await assets.fetch(new URL("/" + path, base), { signal });
  if (!res.ok) throw new Error("Could not load search data");
  return new Uint8Array(await res.arrayBuffer());
}

// A missing, stale or slow optional asset must not block the original search.
async function optional(load) {
  const controller = new AbortController();
  let timer;
  const deadline = new Promise(resolve => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(null);
    }, 1500);
  });
  try {
    return await Promise.race([load(controller.signal), deadline]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// A numbered lookup needs the book alone. Share the parsed edition with a
// later search on the same deployment, never a user's query or a pending read.
export async function loadBook(assets, url) {
  const cached = books.get(assets);
  if (cached) return cached;
  const bytes = await read(assets, url, "entries.json");
  const { entries, commit, builtAt } = JSON.parse(new TextDecoder().decode(bytes));
  if (!Array.isArray(entries) || !entries.length) throw new Error("Empty book");
  const book = { entries, meta: { commit, builtAt }, hash: await sha256(bytes) };
  books.set(assets, book);
  return book;
}

export async function loadStore(env, url) {
  const assets = env.ASSETS;
  const hybrid = env.RETRIEVAL_MODE !== "bm25";
  const cached = cache.get(assets);
  if (cached && cached.hybrid === hybrid && Date.now() < cached.until) {
    return cached.store;
  }

  const book = loadBook(assets, url);
  const sparse = optional(async signal => {
    const [bytes, { entries, hash }] = await Promise.all([read(assets, url, "bm25.bin", signal), book]);
    return unpackIndex(await unpackAsset(bytes, BM25_VERSION, hash), entries.length);
  });
  const dense = hybrid && optional(async signal => {
    const [model, bytes, { entries, hash }] = await Promise.all([
      read(assets, url, "zh-model.bin", signal).then(checkedModel),
      read(assets, url, "entry-vectors.bin", signal),
      book,
    ]);
    return denseIndex(model, await unpackAsset(bytes, VECTOR_VERSION, hash), entries.length);
  });
  const [{ entries, meta }, packedIndex, vectors] = await Promise.all([book, sparse, dense]);
  const store = { entries, meta, index: packedIndex || buildIndex(entries), vectors,
    fallback: !hybrid ? "disabled" : !vectors ? "index-unavailable" : null };
  const degraded = !packedIndex || (hybrid && !vectors);
  cache.set(assets, { hybrid, store, until: degraded ? Date.now() + RETRY_MS : Infinity });
  return store;
}
