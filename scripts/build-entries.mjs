// 把《高性价比人生指南》的正文拆成一条条条目，生成 public/entries.json。
//
// 用法（在项目根目录）：
//   node scripts/build-entries.mjs            # 自动浅克隆最新的书到临时目录
//   node scripts/build-entries.mjs /path/to/HowToLiveBetter   # 用本地已有的仓库
//
// 不依赖任何 npm 包，Node 22 以上即可。

import { buildFiles, indexesCurrent } from "./build-index.mjs";
import { checkRules, scoreEntry } from "./book-rules.mjs";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO = "https://github.com/eternity4719/HowToLiveBetter.git";
const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "entries.json");

function textFile(path) {
  if (!lstatSync(path).isFile()) throw new Error("Expected a regular book file " + path);
  return readFileSync(path, "utf8").replaceAll("\r\n", "\n");
}

const FIELDS = { 成本: "cost", 说人话: "human", 收益: "gain", 证据等级: "grade", 来源: "src", 备注: "note" };

function parseChapter(file, text, hints) {
  const entries = [];
  const secMatch = text.match(/^# (\d+)\. (.+)$/m);
  if (!secMatch) throw new Error("Missing chapter heading in " + file);
  const sec = Number(secMatch[1]);
  const secTitle = secMatch[2].trim();
  const hint = hints.get(sec);
  if (!hint || hint.file !== file) throw new Error("Unexpected chapter " + file);
  hints.delete(sec);

  // 按 "### N. 标题" 切块
  const blocks = text.split(/^(?=### \d+\. )/m).slice(1);
  if (!blocks.length) throw new Error("Empty chapter " + file);
  for (const block of blocks) {
    const lines = block.split("\n");
    const head = lines[0].match(/^### (\d+)\. (.+)$/);
    if (!head) throw new Error("Invalid entry heading in " + file);
    const e = {
      id: `${sec}-${Number(head[1])}`,
      sec, secTitle, secHint: hint.text,
      num: Number(head[1]),
      title: head[2].trim(),
      money: "", time: "", will: "", level: "", scope: "",
      cost: "", human: "", gain: "", grade: "", src: "", note: "",
      file: `book/${file}`,
    };

    let current = null;
    for (const raw of lines.slice(1)) {
      const line = raw.replace(/\s+$/, "");
      const tag = line.match(/^<!--\s*成本标签:(.*?)-->/);
      if (tag) {
        for (const kv of tag[1].trim().split(/\s+/)) {
          const [k, v] = kv.split("=");
          if (k === "钱") e.money = v;
          else if (k === "时间") e.time = v;
          else if (k === "毅力") e.will = v;
          else if (k === "收益") e.level = v;
          else if (k === "口径") e.scope = v;
        }
        continue;
      }
      const field = line.match(/^- (成本|说人话|收益|证据等级|来源|备注)[：:]\s*(.*)$/);
      if (field) {
        current = FIELDS[field[1]];
        if (e[current]) throw new Error("Duplicate " + current + " in " + e.id);
        e[current] = field[2];
      } else if (current && line.trim()) {
        e[current] += "\n" + line; // 少数条目会换行续写
      }
    }

    for (const field of ["title", "scope", "cost", "human", "gain", "grade", "src"]) {
      if (!e[field]?.trim()) throw new Error("Missing " + field + " in " + e.id);
    }
    Object.assign(e, scoreEntry(e));
    e.dispute = /^争议/.test(e.note);
    e.todo = /待核实|TODO/.test(e.src + e.gain + e.note + e.cost);
    entries.push(e);
  }
  return entries;
}

// Cross-check the declared count and chapter list before touching any output.
export function parseEntries(readme, chapters) {
  const expected = Number(readme.match(/^(\d+) 条建议/m)?.[1]);
  if (!expected) throw new Error("Missing entry count in the guide README");
  const hints = new Map();
  for (const [, text, number, file] of readme.matchAll(/^\| (.+?) \| \[(\d+)\. .+?\]\(book\/(.+?)\) \|$/gm)) {
    const sec = Number(number);
    if (hints.has(sec)) throw new Error("Duplicate chapter in README " + sec);
    hints.set(sec, { text, file });
  }
  const entries = [];
  for (const [file, text] of chapters) entries.push(...parseChapter(file, text, hints));
  if (hints.size) throw new Error("Missing chapter " + [...hints.keys()].join(", "));
  if (entries.length !== expected) {
    throw new Error("Parsed " + entries.length + " entries, expected " + expected);
  }
  if (new Set(entries.map(e => e.id)).size !== entries.length) throw new Error("Duplicate entry ID");
  return entries;
}

// Preserve the original source links, date and exact bytes when only upstream
// metadata changed. A new date alone would also invalidate both packed indexes.
export function snapshot(entries, commit, previous, date = new Date()) {
  if (previous) {
    let old;
    try { old = JSON.parse(previous); } catch { /* Rebuild an unreadable local snapshot. */ }
    if (old && /^[a-f0-9]{7,40}$/.test(old.commit) && /^\d{4}-\d{2}-\d{2}$/.test(old.builtAt) &&
        old.count === entries.length && JSON.stringify(old.entries) === JSON.stringify(entries)) {
      return previous;
    }
  }
  const builtAt = date.toISOString().slice(0, 10);
  return Buffer.from(JSON.stringify({ commit, builtAt, count: entries.length, entries }));
}

async function refresh(root) {
  const dir = join(root, "book");
  if (!lstatSync(dir).isDirectory()) throw new Error("Missing book directory");
  checkRules(textFile(join(root, "index.html")));
  const chapters = readdirSync(dir).filter(f => f.endsWith(".md")).sort()
    .map(file => [file, textFile(join(dir, file))]);
  const entries = parseEntries(textFile(join(root, "README.md")), chapters);
  const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  const previous = existsSync(OUT) ? readFileSync(OUT) : null;
  const book = snapshot(entries, commit, previous);
  if (book === previous && await indexesCurrent(book)) {
    console.log("书和两份索引均未变化，保留现有版本。");
    return;
  }
  await buildFiles(book);
  if (book !== previous) writeFileSync(OUT, book);
  console.log("检索数据已更新。条目数", entries.length, "原书版本", JSON.parse(book).commit);
}

async function main(root) {
  if (root) return refresh(root);
  const tmp = mkdtempSync(join(tmpdir(), "hltb-"));
  try {
    execFileSync("git", ["clone", "-q", "--depth", "1", REPO, tmp], { stdio: "inherit" });
    await refresh(tmp);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main(process.argv[2]);
}
