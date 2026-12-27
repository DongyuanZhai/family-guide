import { matchSources, readSources } from "./sources.mjs";

// A short, standalone warning, including both the condition and the action.
// Skip ambiguous fragments, cross-references and instructions involving links.
const stop = /^((?:闻到|看到|听到|发现|出现|遇到|如果|若|一旦)[\p{Script=Han}，、]{1,30})，(?:就|应|请)(?:先|立即|马上)?停(?:下来?别|止)?([\p{Script=Han}]{1,5})(?:，[\p{Script=Han} 0-9]{1,22})?。$/u;
const premise = /^(?:前提是|这个结论只适用于)([\p{Script=Han}、，]{3,45})。$/u;
const tariff = /^((?:19|20)\d{2}) *年([\p{Script=Han}]{1,3}价|费率)$/u;
const clean = text => text.replace(/\*\*/gu, "").replace(/[０-９％．]/gu, c => c.normalize("NFKC"));
const safe = s => typeof s === "string" && s.length <= 64 &&
  !/[\p{Cc}\p{Cf}\u2028\u2029<>]|见第|另见|第 *[0-9０-９]|https?:/iu.test(s);
const sentences = s => typeof s === "string" ? s.split(/(?<=[。！？])/u).map(x => x.trim()).filter(x => x.endsWith("。")) : [];

function quantities(text) {
  const pattern = /(?<![\d.,+-])\d{1,9}(?:\.\d{1,6})? *(?:万对|万人次|万人|批次|[%‰]|小时(?: *\d{1,2} *分(?:钟)?)?)(?![%‰\d])/gu;
  return Array.from(clean(text).matchAll(pattern), m => m[0].replaceAll(" ", "").replace(/分钟$/u, "分"));
}

function statistic(line) {
  const match = /^((?:19|20)\d{2}) *年(?![ 0-9]*(?:月|代|底|末|起|前|后|到|至|[-~～—]))(.+)。$/u.exec(line);
  if (!match || /\d{4} *年|上年|去年|同比|发布|颁布|规定|施行|实施|预计|计划/u.test(match[2])) return;
  if (quantities(match[2]).length) return match[1];
}

// A named rate only matches the same number AND billing unit. Accept both
// "5 元一吨" and "每吨约 5 元", without converting or rounding either one.
function rates(text) {
  const compact = text.replaceAll(" ", "");
  const prices = [];
  for (const [, n, unit] of compact.matchAll(/(?<![\d.,+-])(\d{1,9}(?:\.\d{1,6})?)元[一每/]([\p{Script=Han}]{1,5})(?=[，。、；）\n]|$)/gu)) {
    prices.push(n + "/" + unit);
  }
  for (const [, unit, n] of compact.matchAll(/每([\p{Script=Han}]{1,5}?)(?:大约|约|为|是|折合)?(\d{1,9}(?:\.\d{1,6})?)元/gu)) {
    prices.push(n + "/" + unit);
  }
  return prices;
}

// Pick the dated item in a scope note, not its neighbors. A price and
// a technical standard can have entirely different dates.
function priceBasis(gain) {
  if (typeof gain !== "string") return;
  const scope = /（([^（）\r\n]{1,64})）$/u.exec(gain)?.[1];
  const labels = scope?.split(/[，、与和]/u).map(s => s.trim()).filter(s => tariff.test(s)) ?? [];
  if (labels.length !== 1) return;
  const [, , unit] = tariff.exec(labels[0]);
  const lines = sentences(gain).filter(s => safe(s) && s.includes(unit) && rates(s).length);
  if (lines.length === 1 && safe(scope)) return { label: labels[0], line: lines[0], scope };
}

// Only send evidence from this edition. Never put book text in the system
// instructions. These fields are optional and bounded by the header budget.
export function sourceHints(entry) {
  if (entry.todo) return [];
  const hints = [];
  const warnings = sentences(entry.note).filter(s => safe(s) && stop.test(s));
  if (warnings.length === 1) hints.push({ line: warnings[0] });
  const price = priceBasis(entry.gain);
  if (price) hints.push(price);
  const lines = sentences(entry.human);
  const limits = lines.filter(s => safe(s) && premise.test(s));
  if (limits.length === 1) hints.push({ line: limits[0] });
  const dated = lines.filter(s => safe(s) && statistic(s));
  for (const line of dated) {
    const hint = { line };
    // A derived ratio may appear a sentence later. With a single opening
    // year we can show the original example, without dating the ratio itself.
    if (line === lines[0] && entry.human.match(/\d{4} *年/gu)?.length === 1) {
      const linked = lines.slice(1).filter(s => safe(s) && /这两个数|同年|公报里|同一次|其中/u.test(s));
      const related = linked.flatMap(quantities);
      if (related.length && related.length <= 5) hint.related = related;
    }
    hints.push(hint);
  }
  return hints.length <= 3 ? hints : [];
}

function sharesPhrase(a, b) {
  for (const [, word] of a.matchAll(/(?=([\p{Script=Han}]{3}))/gu)) {
    if (b.includes(word)) return true;
  }
  return false;
}

function stopMissing(text, match, title) {
  const normalize = s => s.replace(/饮用/gu, "喝").replace(/使用/gu, "用");
  const action = normalize(match[2]), words = normalize(text);
  if (!words.includes(action) || !sharesPhrase(normalize(title), words)) return false;
  const signs = match[1].split(/[，、]|或者?|以及/u).filter(Boolean);
  // An unrelated “别” elsewhere in the reply is not a stop instruction.
  return !words.split(/[。！？；\n]/u).some(line =>
    signs.every(s => line.includes(s.slice(-2))) &&
    !/(?:无需|不必|不用|不要|别|不需要)(?:先|再)?停/u.test(line) &&
    ["停", "停止", "别", "不要", "不能", "不再", "避免", "勿"].some(word => line.includes(word + action)));
}

function priceNote(text, label, line) {
  const rate = tariff.exec(label);
  const subject = /^([\p{Script=Han}]{3,22})(?:是|为) *\d/u.exec(line)?.[1];
  if (!rate || !subject?.endsWith(rate[2])) return;
  const values = rates(line);
  const relevant = text.split(/[，。！？；\n]/u).some(s =>
    s.includes(subject) && rates(s).some(rate => values.includes(rate)));
  if (relevant && !text.replaceAll(" ", "").includes(rate[1] + "年")) {
    return "书中按 " + rate[1] + " 年的" + subject + "估算。";
  }
}

// Only supplement an unambiguous completed answer. The UI renders these
// strings separately as plain text, never as Markdown or conversation history.
export function answerNotes(answer, header, version) {
  if (!/^[a-f0-9]{7,40} \d{4}-\d{2}-\d{2}$/u.test(version)) return [];
  const sources = readSources(header, version);
  if (!sources) return [];
  const { cited, absent } = matchSources(answer, sources);
  if (absent.length || cited.length !== 1) return [];
  const [source] = cited;
  if (!source.url || !source.title.trim() || source.todo || !source.hints?.length) return [];
  const text = clean(answer).replace(/https?:\/\/[^\s（），。；！？、)]+/gu, "");
  if (/无法(?:知道|回答|得知|确定)|没有(?:写|记录|提供)|不知道|不能确定|未提供|无从得知|不清楚|查不到/u.test(text)) return [];
  const mentions = new Set(quantities(text));
  const years = new Set(Array.from(text.matchAll(/(?<!\d)((?:19|20)\d{2}) *年/gu), m => m[1]));
  const notes = new Set();
  const dated = [];
  for (const { line, label, scope, related } of source.hints) {
    if (!safe(line)) continue;
    const warning = stop.exec(line);
    if (warning && stopMissing(text, warning, source.title)) notes.add("原书提醒　" + line);
    const limit = premise.exec(line);
    if (limit && sharesPhrase(source.title, text) && !sharesPhrase(limit[1], text)) {
      notes.add("原书条件　" + line);
    }
    if (safe(label) && safe(scope) && scope.includes(label)) {
      const note = priceNote(text, label, line);
      if (note) notes.add(note);
    }
    const year = statistic(line);
    if (!year || /假设|假定|假如|打个比方/u.test(text)) continue;
    const values = quantities(line);
    if (Array.isArray(related) && related.length <= 5) values.push(...related);
    dated.push({ year, line, values: values.filter(v => mentions.has(v)) });
  }
  // Ignore values shared by several years. Quote the original population
  // and units instead of silently attaching a year to the model's prose.
  for (const { year, line, values } of dated) {
    if (years.has(year)) continue;
    const unique = values.some(v => !dated.some(d => d.year !== year && d.values.includes(v)));
    if (unique) notes.add("原书数据　" + line);
  }
  return [...notes];
}
