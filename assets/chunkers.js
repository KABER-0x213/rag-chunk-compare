/* chunkers.js —— 分块策略与词法召回算法（纯逻辑，无 DOM 依赖）
 *
 * 分块规则按 LangChain 风格切分器逐行实现（1000/100、丢弃 <50 字与有效字符占比 <45% 的噪声块），
 * 并与 Python 参考实现做过块数一致性校验。
 *
 * 双端可用：Node 用 require()，浏览器用 <script src="chunkers.js"> 后取 window.ChunkCore。
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.ChunkCore = factory();
}(typeof self !== "undefined" ? self : this, function () {
  "use strict";

/* ===================================================================
   1) 文本清洗与噪声过滤
   =================================================================== */
var MIN_CHARS = 50, NOISE_RATIO = 0.45;

function cleanBody(text) {
  text = String(text === undefined || text === null ? "" : text).replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  var lines = text.split("\n"), out = [], i, s;
  for (i = 0; i < lines.length; i++) {
    s = lines[i].trim();
    if (!s) { out.push(""); continue; }
    if (/^[-=*_~]{3,}$/.test(s)) continue;
    if (/^!\[[^\]]*\]\([^)]*\)$/.test(s)) continue;
    if (/^(https?:\/\/\S+|www\.\S+)$/.test(s)) continue;
    out.push(lines[i]);
  }
  var t = out.join("\n");
  t = t.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
  t = t.replace(/!\[([^\]]*)\]\([^)]*\)/g, function (m, p1) { return p1.length <= 24 ? p1 : ""; });
  t = t.replace(/\[[^\]]*\]\([^)]*\)/g, "");
  t = t.replace(/<[^>]{1,400}>/g, " ");
  t = t.replace(/[ \t]{2,}/g, " ");
  t = t.replace(/\n{3,}/g, "\n\n");
  return t.trim();
}

function meaningfulRatio(text) {
  var stripped = text.replace(/\s+/g, "");
  if (!stripped) return 0;
  var m = stripped.match(/[\u4e00-\u9fffA-Za-z0-9]/g);
  return (m ? m.length : 0) / stripped.length;
}

function cleanOk(text) {
  var t = (text || "").trim();
  if (t.length < MIN_CHARS) return null;
  if (meaningfulRatio(t) < NOISE_RATIO) return null;
  return t;
}

/* ===================================================================
   2) 五套分块策略
   =================================================================== */
function escapeRe(s) { return s.replace(/[.*+?^$()|[\]\\]/g, "\\$&"); }

function splitKeepSep(text, sep) {
  if (!sep) return text.split("");
  var parts = text.split(new RegExp("(" + escapeRe(sep) + ")")), out = [], i, piece;
  for (i = 0; i < parts.length; i += 2) {
    piece = parts[i] || "";
    if (i + 1 < parts.length) piece += parts[i + 1];
    if (piece) out.push(piece);
  }
  return out;
}

function mergeSplits(splits, joinSep, chunkSize, overlap) {
  var sepLen = joinSep.length, docs = [], current = [], total = 0, i, d, L, doc;
  for (i = 0; i < splits.length; i++) {
    d = splits[i]; L = d.length;
    if (total + L + (current.length ? sepLen : 0) > chunkSize) {
      if (current.length) {
        doc = current.join(joinSep).trim();
        if (doc) docs.push(doc);
        while (total > overlap || (total + L + (current.length ? sepLen : 0) > chunkSize && total > 0)) {
          total -= current[0].length + (current.length > 1 ? sepLen : 0);
          current.shift();
        }
      }
      current = [d]; total = L;
    } else {
      current.push(d);
      total += L + (current.length > 1 ? sepLen : 0);
    }
  }
  doc = current.join(joinSep).trim();
  if (doc) docs.push(doc);
  return docs;
}

function chunkFixed(text, size, overlap) {
  var splits = splitKeepSep(text, "\n");
  return mergeSplits(splits, "", size, overlap).map(cleanOk).filter(Boolean);
}

var SENT_BOUND = ".!?\u3002\uff01\uff1f\n\"";
function findSentenceBoundary(text, position) {
  var tl = text.length, p;
  if (position >= tl) return tl;
  p = position;
  while (p < Math.min(position + 100, tl)) {
    if (SENT_BOUND.indexOf(text.charAt(p)) >= 0) return p + 1;
    p++;
  }
  p = position;
  while (p > Math.max(position - 100, 0)) {
    if (SENT_BOUND.indexOf(text.charAt(p)) >= 0) return p + 1;
    p--;
  }
  return Math.min(position + 100, tl);
}

function chunkSliding(text, size, overlap, minChunk) {
  if (!minChunk) minChunk = 50;
  var chunks = [], start = 0, tl = text.length, step = Math.max(10, size - overlap), end, se, piece, nxt;
  while (start < tl) {
    end = Math.min(start + size, tl);
    if (end < tl - 1) {
      se = findSentenceBoundary(text, end);
      if (se > start + minChunk && se < tl) end = se;
    }
    piece = text.slice(start, end);
    if (piece.length >= minChunk) {
      piece = piece.trim();
      if (piece) chunks.push(piece);
    }
    nxt = start + step;
    if (nxt <= start) nxt = start + Math.floor(step / 2);
    if (nxt >= tl) break;
    start = nxt;
  }
  return chunks.map(cleanOk).filter(Boolean);
}

var RECURSIVE_SEPARATORS = ["\n\n", "\n", "\u3002", "\uff01", "\uff1f", "\uff1b",
                           ".", "!", "?", ";", ",", "\uff0c", " ", ""];

function recursiveSplit(text, seps, size, overlap) {
  var final = [], sep = seps[seps.length - 1], newSeps = [], i, s, splits, good = [], k, sp;
  for (i = 0; i < seps.length; i++) {
    s = seps[i];
    if (s === "") { sep = s; break; }
    if (text.indexOf(s) >= 0) { sep = s; newSeps = seps.slice(i + 1); break; }
  }
  splits = sep ? splitKeepSep(text, sep) : [text];
  for (k = 0; k < splits.length; k++) {
    sp = splits[k];
    if (sp.length < size) {
      good.push(sp);
    } else {
      if (good.length) { final = final.concat(mergeSplits(good, "", size, overlap)); good = []; }
      if (!newSeps.length) final.push(sp);
      else final = final.concat(recursiveSplit(sp, newSeps, size, overlap));
    }
  }
  if (good.length) final = final.concat(mergeSplits(good, "", size, overlap));
  return final;
}

function chunkRecursive(text, size, overlap) {
  return recursiveSplit(text, RECURSIVE_SEPARATORS, size, overlap).map(cleanOk).filter(Boolean);
}

function splitSentences(para) {
  var out = [], cur = "", i, ch;
  var seps = "\u3002\uff01\uff1f\uff1b!?;";
  for (i = 0; i < para.length; i++) {
    ch = para.charAt(i);
    cur += ch;
    if (seps.indexOf(ch) >= 0) { out.push(cur.trim()); cur = ""; }
  }
  if (cur.trim()) out.push(cur.trim());
  return out.filter(Boolean);
}

function semanticFragments(text, target, maxFrag) {
  if (!target) target = 250;
  if (!maxFrag) maxFrag = 400;
  var units = [], paras = text.split(/\n{2,}/), i, j, para, ss, frags = [], buf = "", k, s;
  for (i = 0; i < paras.length; i++) {
    para = paras[i].trim();
    if (!para) continue;
    if (para.length <= maxFrag) units.push(para);
    else {
      ss = splitSentences(para);
      for (j = 0; j < ss.length; j++) units.push(ss[j]);
    }
  }
  for (k = 0; k < units.length; k++) {
    s = units[k];
    if (s.length > maxFrag) {
      if (buf) { frags.push(buf); buf = ""; }
      for (j = 0; j < s.length; j += maxFrag) frags.push(s.slice(j, j + maxFrag));
      continue;
    }
    if (buf.length + s.length <= target) buf += s;
    else {
      if (buf) frags.push(buf);
      buf = s;
    }
  }
  if (buf) frags.push(buf);
  return frags.filter(function (f) { return f.trim().length > 0; });
}

function capChunks(groups, size, overlap) {
  var out = [], i, g;
  for (i = 0; i < groups.length; i++) {
    g = groups[i];
    if (g.length <= size) out.push(g);
    else out = out.concat(recursiveSplit(g, RECURSIVE_SEPARATORS, size, overlap));
  }
  return out.map(cleanOk).filter(Boolean);
}

function splitSections(body, maxLevel) {
  var lines = body.split(/\r?\n/), sections = [], stack = [], buf = [], curPath = [], i, m, level, title;
  var headRe = new RegExp("^(#{1," + (maxLevel || 4) + "})\\s+(.+?)\\s*$");
  function flush() {
    var content = buf.join("\n").trim();
    if (content) sections.push({ path: curPath.slice(), content: content });
    buf = [];
  }
  for (i = 0; i < lines.length; i++) {
    m = headRe.exec(lines[i]);
    if (m) {
      flush();
      level = m[1].length; title = m[2].trim();
      while (stack.length && stack[stack.length - 1][0] >= level) stack.pop();
      stack.push([level, title]);
      curPath = stack.map(function (x) { return x[1]; });
    } else {
      buf.push(lines[i]);
    }
  }
  flush();
  return sections;
}

function chunkMarkdown(text, size, overlap) {
  var sections = splitSections(text, 4), out = [], merged = [], i, sec, pieces, j, p, ok;
  for (i = 0; i < sections.length; i++) {
    sec = sections[i];
    var hpath = sec.path.join(" / ");
    pieces = sec.content.length > size ? recursiveSplit(sec.content, RECURSIVE_SEPARATORS, size, overlap) : [sec.content];
    for (j = 0; j < pieces.length; j++) {
      ok = cleanOk(pieces[j]);
      if (!ok) continue;
      out.push({ path: hpath, text: ok });
    }
  }
  for (i = 0; i < out.length; i++) {
    p = out[i];
    if (merged.length && p.text.length < MIN_CHARS) {
      merged[merged.length - 1].text += "\n\n" + p.text;
    } else merged.push({ path: p.path, text: p.text });
  }
  return merged;
}

var SENT_END = "\u3002\uff01\uff1f\uff1b!?;\n";
function splitLongText(text, maxChars, overlap) {
  var pieces = [], paras = text.split("\n\n"), i, p, sents = [], cur = "", j, ch, fixed = [], buf = "", k, s;
  for (i = 0; i < paras.length; i++) {
    p = paras[i].trim();
    if (!p) continue;
    if (p.length <= maxChars) { pieces.push(p); continue; }
    sents = []; cur = "";
    for (j = 0; j < p.length; j++) {
      ch = p.charAt(j); cur += ch;
      if (SENT_END.indexOf(ch) >= 0 && cur.length >= maxChars * 0.4) { sents.push(cur.trim()); cur = ""; }
    }
    if (cur.trim()) sents.push(cur.trim());
    fixed = [];
    for (k = 0; k < sents.length; k++) {
      s = sents[k];
      if (s.length <= maxChars) fixed.push(s);
      else {
        var step = Math.max(1, maxChars - overlap), idx = 0;
        while (idx < s.length) { fixed.push(s.slice(idx, idx + maxChars)); idx += step; }
      }
    }
    buf = "";
    for (k = 0; k < fixed.length; k++) {
      s = fixed[k];
      if (!buf) buf = s;
      else if (buf.length + s.length + 1 <= maxChars) buf += "\n" + s;
      else { pieces.push(buf); buf = overlap ? (buf.slice(buf.length - overlap) + "\n" + s) : s; }
    }
    if (buf) pieces.push(buf);
  }
  return pieces;
}

/* ===================================================================
   3) 词法向量与相似度（离线模拟召回用）
   =================================================================== */
function tokenize(text, bigramOnly) {
  var toks = [], words = (text.toLowerCase().match(/[a-z0-9]+/g) || []), i, cjk;
  for (i = 0; i < words.length; i++) toks.push(words[i]);
  cjk = text.replace(/[^\u4e00-\u9fff]/g, "");
  for (i = 0; i < cjk.length; i++) {
    if (!bigramOnly) toks.push(cjk.charAt(i));
    if (i + 1 < cjk.length) toks.push(cjk.charAt(i) + cjk.charAt(i + 1));
  }
  return toks;
}

function buildIndex(tokenLists) {
  var df = {}, N = tokenLists.length, i, j, seen, t, idf = {}, total = 0;
  for (i = 0; i < tokenLists.length; i++) {
    seen = {}; total += tokenLists[i].length;
    for (j = 0; j < tokenLists[i].length; j++) {
      t = tokenLists[i][j];
      if (!seen[t]) { seen[t] = 1; df[t] = (df[t] || 0) + 1; }
    }
  }
  for (t in df) idf[t] = Math.log(1 + N / df[t]);
  return { N: N, df: df, idf: idf, avgdl: N ? total / N : 0 };
}

function vecFromTokens(tokens, index) {
  var tf = {}, v = {}, norm = 0, t;
  for (var i = 0; i < tokens.length; i++) tf[tokens[i]] = (tf[tokens[i]] || 0) + 1;
  for (t in tf) {
    v[t] = (1 + Math.log(tf[t])) * (index.idf[t] === undefined ? Math.log(1 + index.N) : index.idf[t]);
    norm += v[t] * v[t];
  }
  norm = Math.sqrt(norm) || 1;
  for (t in v) v[t] = v[t] / norm;
  return v;
}

function cosine(a, b) {
  var s = 0, keys = Object.keys(a), i, k;
  if (keys.length > Object.keys(b).length) keys = Object.keys(b);
  for (i = 0; i < keys.length; i++) { k = keys[i]; if (b[k] !== undefined) s += a[k] * b[k]; }
  return s;
}

function percentile(arr, pct) {
  if (!arr.length) return 0;
  var a = arr.slice().sort(function (x, y) { return x - y; });
  var idx = Math.min(a.length - 1, Math.max(0, Math.floor(pct / 100 * (a.length - 1))));
  return a[idx];
}

function bm25(qTokens, docTf, docLen, index) {
  var qtf = {}, s = 0, t, df, idf, f, k1 = 1.2, b = 0.75;
  for (var i = 0; i < qTokens.length; i++) qtf[qTokens[i]] = (qtf[qTokens[i]] || 0) + 1;
  for (t in qtf) {
    df = index.df[t] || 0;
    idf = Math.log(1 + (index.N - df + 0.5) / (df + 0.5));
    f = docTf[t] || 0;
    if (!f) continue;
    s += idf * f * (k1 + 1) / (f + k1 * (1 - b + b * docLen / (index.avgdl || 1)));
  }
  return s;
}

/* ===================================================================
   4) 主流程：切块 → 召回 → 汇总
   =================================================================== */
var METHODS = [
  { key: "fixed", label: "固定长度", desc: "CharacterTextSplitter：先按换行切小片，再贪心合并到 1000 字，优先保片段完整" },
  { key: "sliding", label: "滑动窗口", desc: "纯滑窗：步长 900（1000-100），块边界尽量落在句子结束处" },
  { key: "recursive", label: "递归字符", desc: "多级分隔符 → 段落 → 句子 → 标点 → 空格，逐级降级切分" },
  { key: "semantic", label: "语义分块(近似)", desc: "相邻片段相似度距离的分位点处断开（此处用词法相似度代替 bge-m3）" },
  { key: "markdown", label: "结构化", desc: "MarkdownHeaderTextSplitter：按 H1-H4 切分并记录标题路径，超长块递归二次切" }
];

function chunkAll(text, size, overlap, semPct, algo) {
  var res = {}, i;
  for (i = 0; i < METHODS.length; i++) {
    var k = METHODS[i].key, chunks = [];
    if (k === "fixed") chunks = chunkFixed(text, size, overlap).map(function (t) { return { path: "", text: t }; });
    else if (k === "sliding") chunks = chunkSliding(text, size, overlap).map(function (t) { return { path: "", text: t }; });
    else if (k === "recursive") chunks = chunkRecursive(text, size, overlap).map(function (t) { return { path: "", text: t }; });
    else if (k === "markdown") chunks = chunkMarkdown(text, size, overlap);
    else if (k === "semantic") chunks = chunkSemanticJS(text, size, overlap, semPct, algo);
    res[k] = chunks;
  }
  return res;
}

function chunkSemanticJS(text, size, overlap, semPct, algo) {
  var frags = semanticFragments(text), i, j;
  if (!frags.length) return [];
  if (frags.length === 1) return capChunks([frags.join("\n\n")], size, overlap).map(function (t) { return { path: "", text: t }; });
  var bigramOnly = (algo === "bigram");
  var tl = frags.map(function (f) { return tokenize(f, bigramOnly); });
  var idx = buildIndex(tl), vecs = tl.map(function (t) { return vecFromTokens(t, idx); });
  var dist = [];
  for (i = 0; i < frags.length - 1; i++) dist.push(1 - cosine(vecs[i], vecs[i + 1]));
  var thr = percentile(dist, semPct), breaks = {};
  for (i = 0; i < dist.length; i++) if (dist[i] >= thr) breaks[i + 1] = true;
  var groups = [], cur = [];
  for (i = 0; i < frags.length; i++) {
    cur.push(frags[i]);
    if (breaks[i + 1] && i + 1 < frags.length) { groups.push(cur.join("\n\n")); cur = []; }
  }
  if (cur.length) groups.push(cur.join("\n\n"));
  return capChunks(groups, size, overlap).map(function (t) { return { path: "", text: t }; });
}

function runCompare(opts) {
  var t0 = (typeof performance !== "undefined" ? performance.now() : Date.now());
  var raw = opts.text || "";
  var clean = opts.clean === false ? raw : cleanBody(raw);
  var size = opts.chunkSize || 1000, overlap = opts.overlap === undefined ? 100 : opts.overlap;
  var topk = opts.topk || 5, semPct = opts.semPct || 85, algo = opts.algo || "tfidf";
  var question = opts.question || "";
  var methods = opts.methods && opts.methods.length ? opts.methods : METHODS.map(function (m) { return m.key; });
  var bigramOnly = (algo === "bigram");

  var allChunks = chunkAll(clean, size, overlap, semPct, algo);
  var union = [], m, i, j;
  for (m in allChunks) for (i = 0; i < allChunks[m].length; i++) union.push(allChunks[m][i].text);

  var tokenLists = union.map(function (t) { return tokenize(t, bigramOnly); });
  var index = buildIndex(tokenLists);
  var qTokens = tokenize(question, bigramOnly);
  var qVec = vecFromTokens(qTokens, index);
  var qTf = {};
  for (i = 0; i < qTokens.length; i++) qTf[qTokens[i]] = (qTf[qTokens[i]] || 0) + 1;

  var out = [], pos = 0;
  for (m = 0; m < METHODS.length; m++) {
    var def = METHODS[m];
    if (methods.indexOf(def.key) < 0) continue;
    var chunks = allChunks[def.key] || [], scored = [];
    for (i = 0; i < chunks.length; i++) {
      var c = chunks[i], toks = tokenLists[pos + i];
      var score;
      if (algo === "bm25") {
        var tf = {};
        for (j = 0; j < toks.length; j++) tf[toks[j]] = (tf[toks[j]] || 0) + 1;
        score = bm25(qTokens, tf, toks.length, index);
      } else {
        score = cosine(qVec, vecFromTokens(toks, index));
      }
      scored.push({ idx: i, score: score, text: c.text, path: c.path, len: c.text.length });
    }
    pos += chunks.length;
    scored.sort(function (a, b) { return b.score - a.score; });
    var lens = chunks.map(function (c) { return c.text.length; });
    var sum = 0, allSum = 0;
    for (i = 0; i < lens.length; i++) { sum += lens[i]; allSum += lens[i]; }
    var topHits = scored.slice(0, topk);
    var topSum = 0;
    for (i = 0; i < topHits.length; i++) topSum += topHits[i].score;
    var meanAll = scored.length ? allSum / scored.length : 0;
    var meanScore = scored.length ? scored.reduce(function (a, b) { return a + b.score; }, 0) / scored.length : 0;
    var avgLen = chunks.length ? sum / chunks.length : 0;
    out.push({
      key: def.key, label: def.label, desc: def.desc,
      chunk_count: chunks.length,
      avg_len: Math.round(avgLen),
      min_len: lens.length ? Math.min.apply(null, lens) : 0,
      max_len: lens.length ? Math.max.apply(null, lens) : 0,
      top1: topHits.length ? topHits[0].score : 0,
      topk_mean: topHits.length ? topSum / topHits.length : 0,
      mean_score: meanScore,
      spread: topHits.length ? topHits[0].score - meanScore : 0,
      hits: topHits.map(function (h, k) {
        return { rank: k + 1, score: h.score, chunk_idx: h.idx, text: h.text, path: h.path, len: h.len };
      })
    });
  }

  var best = null;
  for (i = 0; i < out.length; i++) if (!best || out[i].top1 > best.top1) best = out[i];
  var t1 = (typeof performance !== "undefined" ? performance.now() : Date.now());

  return {
    meta: {
      text_chars: raw.length, clean_chars: clean.length, chunk_size: size, overlap: overlap,
      topk: topk, algo: algo, sem_pct: semPct, ms: Math.round(t1 - t0),
      sim: "词法模拟（非 bge-m3 向量）", question: question
    },
    methods: out,
    best: best ? { key: best.key, label: best.label, top1: best.top1 } : null,
    clean_text: clean
  };
}


/* 把每个命中块归属到原始文件（目录/多文件导入时可用）
 * 匹配前先去掉所有空白：语义分块会把段落换行压掉，直接按原文匹配会失配。 */
function attachFiles(result, fileCleans) {
  var files = fileCleans || [];
  if (!files.length || !result.clean_text) return result;
  var corpus = result.clean_text, norm = "", i, c;
  for (i = 0; i < corpus.length; i++) {
    c = corpus.charAt(i);
    if (!/\s/.test(c)) norm += c;
  }
  function squeeze(s) { return (s || "").replace(/\s+/g, ""); }
  function locate(key, from) {
    if (!key) return -1;
    var at = norm.indexOf(key, from);
    if (at < 0) at = norm.indexOf(key);
    return at;
  }
  var ranges = [], cursor = 0;
  for (i = 0; i < files.length; i++) {
    var ftext = squeeze(files[i].clean);
    if (!ftext) { ranges.push(null); continue; }
    var at = locate(ftext.slice(0, 200), cursor);
    if (at < 0) at = locate(ftext.slice(0, 60), cursor);
    if (at < 0) { ranges.push(null); continue; }
    ranges.push({ start: at, path: files[i].path });
    cursor = at + ftext.length;
  }
  result.methods.forEach(function (m) {
    var hits = m.hits.slice().sort(function (a, b) { return a.chunk_idx - b.chunk_idx; });
    var cur = 0, r;
    hits.forEach(function (h) {
      var key = squeeze(h.text);
      if (!key) return;
      var probes = [key.slice(0, 60), key.slice(0, 30), key.slice(0, 15)];
      var pos = -1, used = "", k;
      for (k = 0; k < probes.length; k++) {
        if (!probes[k]) continue;
        pos = norm.indexOf(probes[k], cur);
        if (pos >= 0) { used = probes[k]; break; }
      }
      if (pos < 0) return;
      cur = pos + used.length;
      var owner = null;
      for (r = 0; r < ranges.length; r++) {
        var rg = ranges[r];
        if (rg && pos >= rg.start) owner = rg;
      }
      if (owner) h.file = owner.path;
    });
  });
  return result;
}

  return {
    METHODS: METHODS,
    attachFiles: attachFiles,
    METHOD_ORDER: METHODS.map(function (m) { return m.key; }),
    runCompare: runCompare,
    cleanBody: cleanBody,
    meaningfulRatio: meaningfulRatio,
    chunkFixed: chunkFixed,
    chunkSliding: chunkSliding,
    chunkRecursive: chunkRecursive,
    chunkMarkdown: chunkMarkdown,
    semanticFragments: semanticFragments
  };
}));
