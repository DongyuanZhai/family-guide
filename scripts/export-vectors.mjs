// Redirect stdout to a private file outside public/. This script never uploads it.
import { once } from "node:events";
import { records } from "../lib/vector-store.mjs";
import { localStore } from "./local-store.mjs";

const { vectors, meta } = await localStore();
if (!vectors?.indexed) throw new Error("Rebuild the local indexes before exporting.");
for (const record of records(vectors)) {
  if (!process.stdout.write(JSON.stringify(record) + "\n")) await once(process.stdout, "drain");
}
console.error("Book", meta.commit, "·", vectors.indexed, "rows · VECTORIZE_NAMESPACE=" + vectors.namespace);
