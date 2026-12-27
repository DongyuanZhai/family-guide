// Rows refer to positions in entries.json. Never pair them with a different book,
// even if the replacement has the same number of entries and the same IDs.
import { decodeModel, MODEL_SHA } from "./embeddings.mjs";

async function digest(bytes) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
}

export async function sha256(bytes) {
  return [...await digest(bytes)].map(b => b.toString(16).padStart(2, "0")).join("");
}

export async function checkedModel(bytes) {
  if (await sha256(bytes) !== MODEL_SHA) throw new Error("Unexpected Chinese embedding model");
  return decodeModel(bytes);
}

// Store two 32-byte checksums before each payload. The first binds it to the book,
// encoder and format. The second detects a truncated or corrupted asset.
function identity(version, bookHash) {
  return digest(new TextEncoder().encode(version + ":" + bookHash));
}

export async function packAsset(bytes, version, bookHash) {
  const result = new Uint8Array(64 + bytes.length);
  result.set(await identity(version, bookHash));
  result.set(await digest(bytes), 32);
  result.set(bytes, 64);
  return result;
}

export async function unpackAsset(packed, version, bookHash) {
  const expected = await identity(version, bookHash);
  if (!expected.every((v, i) => v === packed[i])) throw new Error("Stale search index");
  const bytes = packed.subarray(64);
  if (!(await digest(bytes)).every((v, i) => v === packed[i + 32])) throw new Error("Corrupt search index");
  return bytes;
}
