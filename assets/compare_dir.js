#!/usr/bin/env node
/* compare_dir.js —— 直接吃一个目录：递归收集 txt/md，按相对路径排序拼接，跑分块召回对比，出 HTML 报告
 *
 * 用法：node compare_dir.js <目录> <问题> [输出html] [选项]
 *   选项：--chunk 1000 --overlap 100 --topk 5 --algo tfidf --json <结果json路径> --no-source
 *
 * 适用：语料量大（几十万字以上）时，浏览器传参路径会超过 256KB 上限。
 */
"use strict";
const fs = require("fs");
const path = require("path");
const core = require("./chunkers.js");
const cli = require("./compare_cli.js");

const TEXT_EXT = /\.(txt|md|markdown|text)$/i;
const MAX_FILES = 2000, MAX_CHARS = 20000000;

function collect(dir, base, acc) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
  catch (e) { return acc; }
  for (const en of entries) {
    const full = path.join(dir, en.name);
    const rel = base ? base + "/" + en.name : en.name;
    if (en.isDirectory()) collect(full, rel, acc);
    else if (en.isFile() && TEXT_EXT.test(en.name)) acc.push({ path: rel, file: full });
  }
  return acc;
}

function parseArgs(argv) {
  const opts = { chunkSize: 1000, overlap: 100, topk: 5, algo: "tfidf", semPct: 85, noSource: false, json: null };
  const pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--chunk") opts.chunkSize = parseInt(argv[++i], 10) || opts.chunkSize;
    else if (a === "--overlap") opts.overlap = parseInt(argv[++i], 10);
    else if (a === "--topk") opts.topk = parseInt(argv[++i], 10) || opts.topk;
    else if (a === "--algo") opts.algo = argv[++i] || opts.algo;
    else if (a === "--sem") opts.semPct = parseInt(argv[++i], 10) || opts.semPct;
    else if (a === "--json") opts.json = argv[++i];
    else if (a === "--no-source") opts.noSource = true;
    else pos.push(a);
  }
  return { opts: opts, pos: pos };
}

function main() {
  const parsed = parseArgs(process.argv.slice(2));
  const opts = parsed.opts, pos = parsed.pos;
  const dir = pos[0], question = pos[1] || "";
  const outHtml = pos[2] || path.join(dir, "..", "rag-chunk-compare-report.html");
  if (!dir) { process.stderr.write("usage: node compare_dir.js <dir> <question> [out.html]\n"); process.exit(2); }

  const files = collect(dir, "", []).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const use = files.slice(0, MAX_FILES);
  const parts = [], names = [];
  let total = 0;
  for (const f of use) {
    let t = fs.readFileSync(f.file, "utf8").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    if (!t.trim()) continue;
    if (total + t.length > MAX_CHARS) t = t.slice(0, Math.max(0, MAX_CHARS - total));
    parts.push(t); names.push(f.path); total += t.length;
  }
  const text = parts.join("\n\n");

  const result = core.runCompare({
    text: text, question: question, chunkSize: opts.chunkSize, overlap: opts.overlap,
    topk: opts.topk, algo: opts.algo, semPct: opts.semPct
  });
  var fileCleans = files.map(function (f) {
    var raw = fs.readFileSync(f.file, "utf8").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    return { path: f.path, clean: core.cleanBody(raw) };
  });
  core.attachFiles(result, fileCleans);
  result.diag = cli.buildDiag(result);
  result.markdown = cli.buildMarkdown(result);
  result.generated_at = new Date().toISOString();
  result.source = { kind: "directory", dir: dir, files: names, skipped_files: files.length - use.length };
  if (opts.noSource) delete result.clean_text;

  if (opts.json) fs.writeFileSync(opts.json, JSON.stringify(result, null, 2), "utf8");
  cli.renderReport(result, outHtml);
  process.stderr.write("files=" + names.length + " chars=" + text.length + " html=" + outHtml + "\n");
}

main();
