// Preserve the seven original fields, overlapping Han bigrams and Latin/number runs.
const FIELDS = [
  ["title", 3], ["secTitle", 2], ["secHint", 1.5], ["human", 2], ["gain", 1], ["note", 1], ["cost", 0.5],
];
export const BM25_VERSION = "postings-v1:" + JSON.stringify(FIELDS);

function tokenize(s) {
  const out = [];
  for (const run of s.toLowerCase().match(/[一-鿿]+|[a-z0-9]+/g) || []) {
    if (/^[a-z0-9]/.test(run) || run.length === 1) out.push(run);
    else for (let i = 0; i < run.length - 1; i++) out.push(run.slice(i, i + 2));
  }
  return out;
}

// Both the in-memory fallback and the packed index expose the same posting lists.
// Multiply frequencies by two to preserve the 0.5 and 1.5 weights as integers.
export function buildIndex(entries, uniform = false) {
  const postings = new Map();
  const lengths = new Uint32Array(entries.length);
  for (const [i, entry] of entries.entries()) {
    const tf = new Map();
    for (const [field, weight] of FIELDS) {
      const units = uniform ? 2 : 2 * weight;
      for (const token of tokenize(entry[field] || "")) {
        tf.set(token, (tf.get(token) || 0) + units);
        lengths[i] += units;
      }
    }
    for (const [token, units] of tf) {
      if (!postings.has(token)) postings.set(token, []);
      postings.get(token).push(i, units);
    }
  }
  return { lengths, postings, lookup: (term) => postings.get(term) };
}

export function search(index, entries, query, k) {
  const k1 = 1.2, b = 0.75;
  const n = entries.length;
  const avg = index.lengths.reduce((a, b) => a + b, 0) / n;
  const scores = new Float64Array(n);
  for (const term of new Set(tokenize(query))) {
    const list = index.lookup(term);
    if (!list) continue;
    const df = list.length / 2;
    const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));
    for (let j = 0; j < list.length; j += 2) {
      const i = list[j], f = list[j + 1] / 2;
      scores[i] += idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * index.lengths[i] / avg));
    }
  }
  return Array.from(scores.keys()).filter(i => scores[i] > 0)
    .sort((a, b) => scores[b] - scores[a] || a - b).slice(0, k).map(i => entries[i]);
}

// Binary search over sorted terms avoids rebuilding 88k Map keys per cold start.
// Layout (little endian): counts, doc lengths, two offsets per term + sentinel,
// uint16 [doc, 2*tf] pairs, UTF-8 terms. String offsets refer to decoded JS text.
export function packIndex({ lengths, postings }) {
  const terms = [...postings.keys()].sort();
  const offsets = new Uint32Array(2 * (terms.length + 1));
  const pairs = [];
  for (const [i, term] of terms.entries()) {
    const list = postings.get(term);
    for (const value of list) {
      if (value > 65535) throw new Error("BM25 posting exceeds uint16");
      pairs.push(value);
    }
    offsets[i * 2 + 2] = offsets[i * 2] + term.length;
    offsets[i * 2 + 3] = pairs.length;
  }
  const text = new TextEncoder().encode(terms.join(""));
  const size = 8 + lengths.byteLength + offsets.byteLength;
  const packed = new Uint8Array(size + 2 * pairs.length + text.byteLength);
  new Uint32Array(packed.buffer, 0, 2).set([terms.length, pairs.length]);
  packed.set(new Uint8Array(lengths.buffer), 8);
  packed.set(new Uint8Array(offsets.buffer), 8 + lengths.byteLength);
  new Uint16Array(packed.buffer, size, pairs.length).set(pairs);
  packed.set(text, size + 2 * pairs.length);
  return packed;
}

export function unpackIndex(bytes, count) {
  const { buffer, byteOffset } = bytes;
  const [termCount, pairLength] = new Uint32Array(buffer, byteOffset, 2);
  const lengths = new Uint32Array(buffer, byteOffset + 8, count);
  const offsets = new Uint32Array(buffer, byteOffset + 8 + lengths.byteLength, 2 * (termCount + 1));
  const pairs = new Uint16Array(buffer, offsets.byteOffset + offsets.byteLength, pairLength);
  const text = new TextDecoder().decode(bytes.subarray(pairs.byteOffset + pairs.byteLength - byteOffset));
  if (offsets.at(-2) !== text.length || offsets.at(-1) !== pairLength) throw new Error("Invalid BM25 index");
  function lookup(term) {
    let lo = 0, hi = termCount;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      const i = 2 * mid;
      const candidate = text.slice(offsets[i], offsets[i + 2]);
      if (candidate === term) return pairs.subarray(offsets[i + 1], offsets[i + 3]);
      if (candidate < term) lo = mid + 1;
      else hi = mid;
    }
  }
  return { lengths, lookup };
}
