// USD per million tokens. Rate snapshot, 2026-12-26.
// https://api-docs.deepseek.com/quick_start/pricing/
// https://developers.cloudflare.com/workers-ai/models/bge-reranker-base/
export const rates = {
  offPeak: { cached: 0.003, uncached: 0.15, output: 0.6 },
  peak: { cached: 0.006, uncached: 0.30, output: 1.2 },
  bgeInput: 0.00311,
};

const count = n => Number.isSafeInteger(n) && n >= 0;

export function flashCost({ model, period, usage }) {
  if (model !== "deepseek-flash" || !["peak", "offPeak"].includes(period)) {
    throw new Error("Specify deepseek-flash and either peak or offPeak");
  }
  const { prompt_cache_hit_tokens: cached, prompt_cache_miss_tokens: uncached,
    prompt_tokens: input, completion_tokens: output } = usage || {};
  if (![cached, uncached, input, output].every(count) || cached + uncached !== input) {
    throw new Error("Check usage counts and input cache breakdown");
  }
  const rate = rates[period];
  return (cached * rate.cached + uncached * rate.uncached + output * rate.output) / 1e6;
}

export function bgeCost(tokens) {
  if (!count(tokens)) throw new Error("Invalid input token count");
  return tokens * rates.bgeInput / 1e6;
}

export function distribution(samples) {
  if (!samples.length || !samples.every(n => Number.isFinite(n) && n >= 0)) {
    throw new Error("Expected nonnegative finite measurements");
  }
  const ordered = samples.toSorted((a, b) => a - b);
  const at = q => Number(ordered[Math.ceil(q * samples.length) - 1].toFixed(4));
  return { n: samples.length, median: at(0.5), p95: at(0.95) };
}
