#!/usr/bin/env node
/* compare_cli.js —— Node 侧跑分块召回对比，结果写 JSON 文件（不进 stdout，避免中文编码问题）
 *
 * 用法：node compare_cli.js <input.json> <output.json>
 *   input.json  : { text, question, chunkSize?, overlap?, topk?, algo?, semPct?, methods? }
 *   output.json : { meta, methods, best, clean_text, diag[], markdown, generated_at }
 */
"use strict";
const fs = require("fs");
const core = require("./chunkers.js");

function fmt(s, algo) {
  if (algo === "bm25") return Number(s).toFixed(2);
  return Number(s).toFixed(3);
}

function buildDiag(result) {
  var meta = result.meta, methods = result.methods, i;
  var sorted = methods.slice().sort(function (a, b) { return b.top1 - a.top1; });
  var diag = [];
  if (sorted.length) {
    diag.push("最优策略：" + sorted[0].label + "（Top1 " + fmt(sorted[0].top1, meta.algo) + "），命中块 #" +
      (sorted[0].hits.length ? sorted[0].hits[0].chunk_idx + 1 : "-") + "。");
    if (sorted.length > 1) {
      diag.push("与次优 " + sorted[1].label + " 相差 " + fmt(sorted[0].top1 - sorted[1].top1, meta.algo) + "。");
      diag.push("相对最优的 Top1 占比：" + methods.map(function (x) {
        return x.label + " " + Math.round(x.top1 / sorted[0].top1 * 100) + "%";
      }).join("、") + "。");
    }
  }
  var counts = methods.map(function (x) { return { label: x.label, n: x.chunk_count }; });
  counts.sort(function (a, b) { return a.n - b.n; });
  if (counts.length > 1) {
    diag.push("块数最少的是 " + counts[0].label + "（" + counts[0].n + " 块），最多的是 " + counts[counts.length - 1].label +
      "（" + counts[counts.length - 1].n + " 块）；块越少说明切得越整，块越多说明切得越碎。");
  }
  var kw = (meta.question || "").replace(/[\s?？。，,、]/g, "");
  var kws = kw.length >= 2 ? (kw.match(/[\u4e00-\u9fff]{2,}|[A-Za-z0-9]{2,}/g) || []) : [];
  if (kws.length) diag.push("问题关键词：" + kws.join("、") + "。");
  diag.push("注意：分数来自词法相似度（" + meta.algo + "），不是 bge-m3 向量，只反映关键词/字面重合度，不能替代真实语义召回评估。");
  return diag;
}

function buildMarkdown(result) {
  var meta = result.meta, methods = result.methods, i, lines = [];
  lines.push("## 分块召回对比（词法模拟）");
  lines.push("- 正文 " + meta.text_chars + " 字（清洗后 " + meta.clean_chars + " 字）｜问题：" + (meta.question || "—"));
  lines.push("- 分块 " + meta.chunk_size + "/" + meta.overlap + "｜相似度算法：" + meta.algo + "｜耗时 " + meta.ms + " ms");
  lines.push("- 说明：分数为词法模拟（TF-IDF/BM25），非 bge-m3 向量，不可与真实向量检索的得分直接对比。");
  lines.push("");
  lines.push("| 方法 | 块数 | 平均长度 | 最短/最长 | Top1 | Top-K 均值 | Top1 命中片段 |");
  lines.push("|---|---|---|---|---|---|---|");
  for (i = 0; i < methods.length; i++) {
    var m = methods[i];
    var sn = m.hits.length ? m.hits[0].text.slice(0, 80).replace(/\s+/g, " ") + "…" : "—";
    lines.push("| " + m.label + " (" + m.key + ") | " + m.chunk_count + " | " + m.avg_len + " | " +
      m.min_len + "/" + m.max_len + " | " + fmt(m.top1, meta.algo) + " | " + fmt(m.topk_mean, meta.algo) + " | " + sn + " |");
  }
  lines.push("");
  lines.push("### 诊断");
  var sorted = methods.slice().sort(function (a, b) { return b.top1 - a.top1; });
  if (sorted.length) {
    lines.push("- 最优策略：" + sorted[0].label + "（Top1 " + fmt(sorted[0].top1, meta.algo) + "）");
    if (sorted.length > 1) lines.push("- 次优：" + sorted[1].label + "（Top1 " + fmt(sorted[1].top1, meta.algo) + "）");
  }
  (result.diag || []).forEach(function (d) { lines.push("- " + d); });
  return lines.join("\n");
}

function renderReport(result, outHtml) {
  const tplPath = require("path").join(__dirname, "report_template.html");
  const tpl = fs.readFileSync(tplPath, "utf8");
  const payload = JSON.stringify(result).replace(/<\//g, "<\/");
  fs.writeFileSync(outHtml, tpl.replace("__RESULT_JSON__", payload), "utf8");
}

function main() {
  var inPath = process.argv[2];
  var outPath = process.argv[3] || "rag-chunk-compare-result.json";
  if (!inPath) {
    process.stderr.write("usage: node compare_cli.js <input.json> [output.json]\n");
    process.exit(2);
  }
  var raw = JSON.parse(fs.readFileSync(inPath, "utf8"));
  var result = core.runCompare(raw);
  result.diag = buildDiag(result);
  result.markdown = buildMarkdown(result);
  result.generated_at = new Date().toISOString();
  fs.writeFileSync(outPath, JSON.stringify(result, null, 2), "utf8");
  process.stderr.write("ok " + outPath + "\n");
}

module.exports = { buildDiag: buildDiag, buildMarkdown: buildMarkdown, renderReport: renderReport, fmt: fmt };
if (require.main === module) main();
