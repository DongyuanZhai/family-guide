import { readFile } from "node:fs/promises";
import { loadStore } from "../lib/store.mjs";

// Use the same validation as the Worker, with files instead of an ASSETS binding.
export async function localStore(mode) {
  const ASSETS = {
    async fetch(url) {
      return new Response(await readFile(new URL("../public" + url.pathname, import.meta.url)));
    },
  };
  return loadStore({ ASSETS, RETRIEVAL_MODE: mode }, "https://local.invalid/");
}
