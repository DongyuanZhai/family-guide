// One-time conversion of the pinned Model2Vec weights. Node 24+, no packages.
// node scripts/pack-model.mjs <directory with tokenizer.json and model.safetensors>
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const directory = process.argv[2];
if (!directory) throw new Error("Pass the directory with tokenizer.json and model.safetensors");
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
async function readPinned(name, expected) {
  const bytes = await readFile(join(directory, name));
  if (digest(bytes) !== expected) throw new Error("Unexpected checksum for " + name);
  return bytes;
}

const tokenizer = await readPinned("tokenizer.json", "fb76c4de11718af89987af8263ebd7254cc1fc1da6db3b21e9dcb4cc5bf47dc9");
const weights = await readPinned("model.safetensors", "219ee3b05001236fd533ac80d392b5fb1e24fbca1f3af513723b97ff89cc8bd8");
const dataStart = 8 + Number(weights.readBigUInt64LE(0));
const { dtype, shape: [rows, dim], data_offsets: [start] } = JSON.parse(weights.toString("utf8", 8, dataStart)).embeddings;
if (dtype !== "F16" || dim !== 256 || rows !== 21026) throw new Error("Unexpected model layout");
const values = new DataView(weights.buffer, weights.byteOffset + dataStart + start);
const chars = Object.entries(JSON.parse(tokenizer).model.vocab)
  .filter(([token]) => /^[一-鿿]$/.test(token))
  .sort(([a], [b]) => a.charCodeAt(0) - b.charCodeAt(0));

// The book is Chinese. Keep single Han characters and let BM25 cover Latin text and numbers.
// Each row stores the UTF-16 code unit, a positive float32 scale and 256 signed bytes.
const packed = Buffer.alloc(chars.length * (6 + dim));
let offset = 0;
for (const [char, row] of chars) {
  const vector = Array.from({ length: dim }, (_, i) => values.getFloat16(2 * (row * dim + i), true));
  const scale = Math.max(...vector.map(Math.abs)) / 127;
  if (!(scale > 0 && Number.isFinite(scale))) throw new Error("Invalid model row " + row);
  offset = packed.writeUInt16LE(char.charCodeAt(0), offset);
  offset = packed.writeFloatLE(scale, offset);
  for (const value of vector) offset = packed.writeInt8(Math.round(value / scale), offset);
}
await writeFile(new URL("../public/zh-model.bin", import.meta.url), packed);
console.log(chars.length, "Han characters · SHA-256", digest(packed));
