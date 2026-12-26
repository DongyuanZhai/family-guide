// A local, quantized Chinese subset of Jarbas/m2v-256-bge-large-zh-v1.5.
// No network inference or API keys. See public/zh-model.LICENSE.txt.
export const DIM = 256;
export const MODEL_SHA = "56037842e97208f5860de4d30cf8096caafb2569d82ae7590cc6444768c568a5";
const STRIDE = 6 + DIM;
const FIELDS = [["human", 4], ["title", 1], ["gain", 1]];
export const VECTOR_VERSION = "m2v-han-sqrtidf-v1:" + MODEL_SHA + ":" + JSON.stringify(FIELDS);

export function decodeModel(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const values = new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const codes = new Uint16Array(65536);
  const scales = new Float32Array(bytes.length / STRIDE);
  for (let i = 0; i < scales.length; i++) {
    codes[view.getUint16(i * STRIDE, true)] = i + 1;
    scales[i] = view.getFloat32(i * STRIDE + 2, true);
  }
  return { values, codes, scales };
}

function normalize(vector) {
  const length = Math.hypot(...vector);
  if (!length) return null;
  for (let i = 0; i < DIM; i++) vector[i] /= length;
  return vector;
}

// Pool known Han characters. After L2 normalization a sum and a mean give the same vector.
export function embed(model, text) {
  const vector = new Float64Array(DIM);
  for (let i = 0; i < text.length; i++) {
    const row = model.codes[text.charCodeAt(i)] - 1;
    if (row < 0) continue;
    const start = row * STRIDE + 6;
    const scale = model.scales[row];
    for (let j = 0; j < DIM; j++) vector[j] += scale * model.values[start + j];
  }
  return normalize(vector);
}

// Suppress characters common to the whole book. Fold sqrt(IDF) into each row's scale
// so the Worker encodes the query with exactly the same weights used at build time.
function corpusScales(model, entries) {
  const df = new Uint32Array(model.scales.length);
  for (const entry of entries) {
    const text = FIELDS.map(([key]) => entry[key] || "").join("");
    for (const char of new Set(text)) {
      const id = model.codes[char.charCodeAt(0)];
      if (id) df[id - 1]++;
    }
  }
  return model.scales.map((s, i) => s * Math.sqrt(Math.log((entries.length + 1) / (df[i] + 1))));
}

// Normalize each field first so the long evidence text cannot overwhelm the plain explanation.
export function encodeEntries(model, entries) {
  const scales = corpusScales(model, entries);
  const weighted = { ...model, scales };
  const rows = new Int8Array(entries.length * DIM);
  for (const [i, entry] of entries.entries()) {
    const row = new Float64Array(DIM);
    for (const [field, weight] of FIELDS) {
      const vector = embed(weighted, entry[field] || "");
      if (!vector) continue;
      for (let j = 0; j < DIM; j++) row[j] += weight * vector[j];
    }
    const peak = Math.max(...row.map(Math.abs));
    if (!peak) continue;
    for (let j = 0; j < DIM; j++) rows[i * DIM + j] = Math.round(127 * row[j] / peak);
  }
  const bytes = new Uint8Array(scales.byteLength + rows.byteLength);
  bytes.set(new Uint8Array(scales.buffer));
  bytes.set(new Uint8Array(rows.buffer), scales.byteLength);
  return bytes;
}

export function denseIndex(model, bytes, count) {
  if (bytes.length !== model.scales.byteLength + count * DIM) throw new Error("Unexpected embedding dimensions");
  const scales = new Float32Array(bytes.buffer, bytes.byteOffset, model.scales.length);
  const rows = new Int8Array(bytes.buffer, bytes.byteOffset + scales.byteLength, count * DIM);
  const inverseNorms = new Float64Array(count);
  let indexed = 0;
  for (let i = 0; i < count; i++) {
    let sum = 0;
    for (let j = 0; j < DIM; j++) sum += rows[i * DIM + j] ** 2;
    inverseNorms[i] = sum ? 1 / Math.sqrt(sum) : 0;
    if (sum) indexed++;
  }
  return { model: { ...model, scales }, rows, inverseNorms, indexed };
}

export function queryVector({ model }, query) {
  // A lone known character (even repeated) is too little evidence for this encoder.
  const known = new Set();
  for (const char of query) {
    const id = model.codes[char.charCodeAt(0)];
    if (id) known.add(id);
    if (known.size === 2) break;
  }
  return known.size < 2 ? null : embed(model, query);
}

// Recompute cosine locally so a vector database can select candidates without
// changing the scoring precision or tie break used in the in-memory search.
export function rankVectors({ rows, inverseNorms }, entries, q, limit, selected) {
  const scores = [];
  const count = selected ? selected.length : entries.length;
  for (let offset = 0; offset < count; offset++) {
    const i = selected ? selected[offset] : offset;
    if (!inverseNorms[i]) continue;
    let dot = 0;
    for (let j = 0; j < DIM; j++) dot += q[j] * rows[i * DIM + j];
    const cosine = dot * inverseNorms[i];
    if (cosine > 0) scores.push({ cosine, i });
  }
  return scores.sort((a, b) => b.cosine - a.cosine || a.i - b.i)
    .slice(0, limit).map(({ i }) => entries[i]);
}

export function denseSearch(index, entries, query, limit) {
  const vector = queryVector(index, query);
  return vector ? rankVectors(index, entries, vector, limit) : [];
}
