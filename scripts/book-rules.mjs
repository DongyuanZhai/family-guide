// The upstream page is input data. Never evaluate JavaScript downloaded with the book.
// Rule excerpts from eternity4719/HowToLiveBetter, see docs/book-code-license.txt.
const expected = {
  COST_W: "{money:{'0':0,'少':1,'多':2},time:{'少':0,'中':1,'多':2},will:{'否':0,'些':1,'是':2}}",
  cs: "(COST_W.money[e.money]??0)+(COST_W.time[e.time]??0)+(COST_W.will[e.will]??0)",
  ratio: "e.level==='大'?(e.cs===0?'极高':(e.cs<=2?'高':'一般')):e.level==='中'?(e.cs===0?'高':'一般'):'一般'",
};

// Whitespace-only formatting changes are safe for these three expressions.
// If a rule changes, review it before modifying the local scoring table.
export function checkRules(html) {
  const grammar = /^\s*(?:const\s+(COST_W)|e\.(cs|ratio))\s*=(?!=)\s*([^;]+);/gm;
  const found = new Set();
  for (const [, weights, field, expression] of html.matchAll(grammar)) {
    const name = weights || field;
    if (found.has(name) || expression.replace(/\s+/g, "") !== expected[name]) {
      throw new Error("Book scoring changed. Review " + name + " in index.html");
    }
    found.add(name);
  }
  if (found.size !== 3) throw new Error("Missing book scoring rules in index.html");
}

const weights = { money: ["0", "少", "多"], time: ["少", "中", "多"], will: ["否", "些", "是"] };
const byLevel = {
  大: ["极高", "高", "高", "一般", "一般", "一般", "一般"],
  中: ["高", "一般", "一般", "一般", "一般", "一般", "一般"],
  小: Array(7).fill("一般"),
};

export function scoreEntry(entry) {
  let cs = 0;
  for (const [field, choices] of Object.entries(weights)) {
    const weight = choices.indexOf(entry[field]);
    if (weight < 0) throw new Error("Unknown " + field + " tag in " + entry.id);
    cs += weight;
  }
  if (!Object.hasOwn(byLevel, entry.level)) throw new Error("Unknown level in " + entry.id);
  return { cs, ratio: byLevel[entry.level][cs] };
}
