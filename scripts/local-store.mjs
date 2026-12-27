import { readFile } from "node:fs/promises";
import { loadBook, loadStore } from "../lib/store.mjs";

// Use the same validation as the Worker, with files instead of an ASSETS binding.
const base = "https://local.invalid/";
const ASSETS = {
  async fetch(url) {
    return new Response(await readFile(new URL("../public" + url.pathname, import.meta.url)));
  },
};
export function localBook() {
  return loadBook(ASSETS, base);
}
export function localStore(mode) {
  return loadStore({ ASSETS, RETRIEVAL_MODE: mode }, base);
}
