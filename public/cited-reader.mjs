import { checkResults, InvalidCode, requestSearch } from "./lookup.mjs";
import { chapterUrl } from "./sources.mjs";

const limit = 12; // One full answer's worth of public excerpts.

async function lookup(label, code) {
  const controller = new AbortController();
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error("Source timed out"));
    }, 15_000);
  });
  try {
    return await Promise.race([requestSearch(label, controller.signal, code), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

// Share reads between the answer and its source cards, never between sign-ins.
export function createCitedReader(getSession, onUnauthorized) {
  const pending = new Map();
  const cache = new Map();
  return async function read(source, version) {
    const { id, label, title, url } = source || {};
    const parts = typeof id === "string" && /^([1-9]\d{0,5})-([1-9]\d{0,5})$/.exec(id);
    const link = typeof url === "string" && chapterUrl(url, version, id);
    // A label is the only text sent. Never forward arbitrary header text as a question.
    if (!parts || label !== "第 " + parts[1] + " 节第 " + parts[2] + " 条" ||
        typeof title !== "string" || !title.trim() || !link ||
        typeof version !== "string" || !/^[a-f0-9]{7,40} \d{4}-\d{2}-\d{2}$/.test(version)) {
      throw new Error("Invalid source");
    }
    const { code, loginVersion } = getSession();
    if (typeof code !== "string" || !code.trim() || !Number.isSafeInteger(loginVersion)) {
      throw new Error("Sign-in required");
    }
    const key = loginVersion + ":" + version + ":" + id;
    let entry = cache.get(key);
    if (!entry) {
      const current = () => {
        const session = getSession();
        return session.loginVersion === loginVersion && session.code === code;
      };
      if (!pending.has(key)) {
        const request = lookup(label, code).catch(error => {
          if (error instanceof InvalidCode && current()) onUnauthorized();
          throw new Error("Source unavailable");
        }).finally(() => pending.delete(key));
        pending.set(key, request);
      }
      const data = await pending.get(key);
      if (!current() || data.version !== version || typeof data.results?.[0]?.url !== "string") {
        throw new Error("Source unavailable");
      }
      [entry] = checkResults(data, label).results;
    }
    // Even a shared or cached read must match this caller's original source header.
    if (!entry || entry.id !== id || entry.label !== label || entry.title !== title || entry.url !== link) {
      throw new Error("Source mismatch");
    }
    cache.set(key, Object.freeze(entry));
    if (cache.size > limit) cache.delete(cache.keys().next().value);
    return entry;
  };
}
