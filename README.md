# rag-chunk-compare · 分块召回对比

> 给一段文本 + 一个问题，跑 5 种分块策略的召回对比，产出一份**可双击打开的单文件 HTML 报告**。
> 使用者机器**不需要安装任何运行时**——浏览器就是 JS 运行时；想用命令行批量出报告再自行装 Node。

---

## 1. 为什么做这个

RAG 系统里，分块策略直接决定「检索时能捞到哪一段」。但换策略时最常见的问题是：**只能靠感觉判断哪种切法更好**，
换完索引才发现召回变差，问题却定位不到是哪一刀切的。

常见做法是写一个脚本跑一遍，打印一堆分数——但分数之间没有可比性，也不告诉你「答案到底在不在命中块里」。

这个 Skill 做的事：把 5 套切法放在**同一份语料、同一个问题、同一组参数**下各跑一遍，
把结果**并排放进一张表**，让人一眼看出三件事：

1. 哪种切法把答案所在的段落切得**完整可读**（而不是切碎成关键词堆）
2. 哪种切法**块数更省**，哪种切得碎
3. 召回命中的是**哪一段原文**、它来自**哪个原始文件**

它不回答「哪种策略分数最高」，而是回答**「哪种切法让答案更容易被完整捞出来」**——这才是换分块策略时真正要决定的事。

## 2. 有哪些策略

| key | 名称 | 切法 | 典型表现 |
|---|---|---|---|
| `fixed` | 固定长度 | 先按换行切小片，再贪心合并到目标块长 | 块数最少、最省事；块边界常切在句子中间 |
| `sliding` | 滑动窗口 | 步长 = 块长 − 重叠，连续滑窗 | 覆盖最全、不丢内容；同一句话会在多个块里重复 |
| `recursive` | 递归字符 | 段落 → 换行 → 句号 → 分号 → 逗号 → 空格逐级降级 | 边界天然贴近语义，工程上性价比最高 |
| `semantic` | 语义分块（近似） | 相邻片段相似度距离的分位点处断开 | 每块对应一个完整主题；**断点用词法相似度近似 bge-m3** |
| `markdown` | 结构化 | 按 H1–H4 切分并记录标题路径，超长块递归二次切 | 块最短最碎、标题路径可回溯；文档没有标题层级时退化成按段落切 |

所有策略共用同一套口径，保证可比：

- 目标块长 **1000** 字、重叠 **100** 字（可调）
- 统一丢弃两类块：长度 < 50 字、有效字符（中文/字母/数字）占比 < 45% 的噪声块
- 统一丢弃噪声块这一步与切分策略无关，目的是让 5 套结果在同一把尺子下比较

各策略的原理、坑与判读方式见 [references/methods.md](references/methods.md)。

## 3. 比对的是什么

一次运行会得到以下 5 组维度：

| 维度 | 具体内容 |
|---|---|
| **切分规模** | 块数、平均块长、最短块长、最长块长 |
| **召回得分** | Top1 相似度、Top-K 平均相似度、各策略得分离散度 |
| **命中内容** | Top-K 命中块的原文片段、块编号、标题路径 |
| **来源归属** | 每个命中块来自哪个原始文件（目录 / 多文件导入时） |
| **自动诊断** | 最优策略、与次优的差距、各策略相对最优的占比、块数分布、问题关键词 |

另外还有一张**对比总表**（每种策略一行）和一份**可复制的 Markdown 摘要**，方便直接贴进文档、周报或 issue。

## 4. 报告长什么样

产出是一份**单文件 HTML**：样式与数据全部内嵌，双击即开，不依赖网络、不依赖任何服务端。

- **5 列并排**：每种策略一列，同一名次的命中块横向对齐，一眼看出哪种切法把答案放在了前面
- **命中卡片**：显示块编号、长度、得分条、标题路径、**来源文件名**、原文片段
- **展开 / 收起**：卡片默认折叠，一键展开看完整原文；也可一键复制单块内容
- **对比总表 + 诊断结论**：表格式横向对比策略，自动给出诊断条目
- **导出**：复制 Markdown、导出 `.md` / `.json`（Node 路径可另存 `.html` 报告）

## 5. 怎么使用

### 方式 A：浏览器页面（零依赖，主路径）

双击 `assets/chunk_compare.html` 即可，页面自带全部算法。

1. **选文本来源**：粘贴文本 / 选择本地文件（可多选）/ 选择整个目录（递归收集 `.txt`、`.md`）/ 把文件或文件夹拖进页面
2. 页面会显示加载了哪些文件、跳过了多少文件与多少字
3. 填入检索问题，按需调整块长、重叠、Top-K、相似度算法
4. 点「开始对比」，下方即时出对比总表与命中卡片

> 浏览器路径有 256KB 传参上限。语料更大时用方式 C。

### 方式 B：Node 单文本（可选）

```bash
cd assets
node compare_cli.js ../outputs/_input.json ../outputs/_result.json
# Windows 下把 / 换成 \ 即可
```

`input.json`：

```json
{ "text": "……正文……", "question": "你的问题", "chunkSize": 1000, "overlap": 100, "topk": 5, "algo": "tfidf" }
```

结果只写文件、不走 stdout（避免 Windows 控制台中文编码问题）。

### 方式 C：Node 目录（语料大时用）

```bash
cd assets
node compare_dir.js "<语料目录>" "<问题>" "<输出html路径>" --json "<结果json路径>"
# Windows 下把 / 换成 \ 即可
```

直接产出单文件 HTML 报告。选项：

| 选项 | 说明 |
|---|---|
| `--chunk` | 目标块长，默认 1000 |
| `--overlap` | 重叠字数，默认 100 |
| `--topk` | 每种策略展示前几名，默认 5 |
| `--algo` | 相似度算法：`tfidf` / `bigram` / `bm25`，默认 `tfidf` |
| `--sem` | 语义分块的断点分位，默认 85 |
| `--json` | 额外输出结果 JSON |
| `--no-source` | 不把清洗后正文写进结果 JSON |

### 作为 Agent Skill 使用

装好后直接说「比较分块策略」「这段文本用不同分块召回有什么区别」「看看哪种分块召回更好」即可触发，
Agent 会自动完成跑批、生成报告并给出摘要。完整流程与故障处理见 [SKILL.md](SKILL.md)。

## 6. 怎么安装

### 方式一：装成 Agent Skill（推荐）

把整个目录复制到你的 Agent 的技能目录即可。**目录结构必须保持原样**：`SKILL.md` 在根目录，`assets/`、`references/` 与之同级，`outputs/` 用来存放生成的报告。

各 Agent 的技能目录位置不同，按你所用 Agent 的文档放置即可；本仓库不绑定任何特定 Agent，Windows / macOS / Linux 都能用。

新会话里 Agent 会自动发现它；若你的 Agent 支持斜杠命令，也可以直接用 `/rag-chunk-compare` 显式调用。

### 方式二：只用这个页面（不装 Skill）

如果只想生成报告、不需要 Agent 参与，下载后直接用 `assets/chunk_compare.html` 即可，
**不需要任何依赖**。想要命令行批量出报告，再额外装 Node（可选）。

### 环境要求

| 用途 | 要求 |
|---|---|
| 浏览器页面 | 任意现代浏览器，无依赖 |
| Node 入口 | Node.js 18+（可选） |

## 目录结构

```
rag-chunk-compare/
├─ SKILL.md                 ← Skill 主文件（触发条件、流程、参数、故障处理）
├─ README.md                ← 本文件
├─ assets/
│  ├─ chunk_compare.html    ← 零依赖交互页（内联全部算法）
│  ├─ chunkers.js           ← 算法模块（UMD，浏览器 / Node 双用）
│  ├─ compare_cli.js        ← Node 入口：input.json → output.json
│  ├─ compare_dir.js        ← Node 入口：目录 → 报告
│  └─ report_template.html  ← HTML 报告模板（__RESULT_JSON__ 占位）
├─ references/
│  └─ methods.md            ← 5 种策略的原理、坑与判读口径
└─ outputs/                 ← 生成的报告落在这里（已加入 .gitignore）
```

## 口径与边界

1. **召回分数是词法模拟，不是向量召回。** 召回用 TF-IDF / BM25；`semantic` 策略的断点也用词法相似度近似 bge-m3。
   这些分数只能用来观察「切分边界如何影响召回」，**不能与真实向量检索（bge-m3 等）的得分直接比较**，
   也不能当作向量召回质量指标。
2. **块数口径是固定的。** 分块规则按 LangChain 风格切分器逐行实现（目标块长 / 重叠 / 噪声块丢弃口径见上），
   同一份语料重复运行结果稳定，可用于横向比较。
3. **近义改写可能漏检。** 问题里的关键词在原文没出现时（例如原文写「能干嘛」而问题问「用途」），
   词法模拟可能接不住答案块；真实向量召回能接住。这属于该方法的固有边界，不是 bug。
4. **文本太短时**（几百字），所有策略都只切出一两块，属正常现象。

## 常见问题

| 现象 | 处理 |
|---|---|
| 打开页面后没有结果 | 正文为空，或一个策略都没勾 |
| 报告打开是空白 | 检查 `__RESULT_JSON__` 是否替换成功、正文里的 `</script>` 是否转义成 `<\/` |
| 中文乱码 | 走 Node 路径时输入 / 输出 JSON 必须是 UTF-8 |
| 大语料传不进去 | 浏览器路径有 256KB 上限，改用 `compare_dir.js` |
| 目录里的文件没被读到 | 只递归收集 `.txt` / `.md` / `.markdown` / `.text`；单次上限 200 文件 / 200 万字 |

## License

发布前请补一个开源许可证文件（MIT / Apache-2.0 等）。

## English

`rag-chunk-compare` is a self-contained Skill that compares recall across 5 chunking strategies
(fixed / sliding / recursive / semantic / markdown) for one text and one question, and emits a
single-file HTML report you can open by double-clicking.

It exists because changing the chunking strategy of a RAG pipeline is usually judged by gut feeling:
the 5 strategies are run on the same corpus, the same question and the same parameters, then laid
out side by side so you can see which cut keeps the answer readable, how many chunks it produces,
and which source file each hit came from.

No runtime is required on the user's machine: the algorithms run in the browser. Node is an
optional faster path (single text, or a whole directory of `.md` / `.txt`).

Important: recall scores are **lexical simulations** (TF-IDF / BM25), not bge-m3 vector scores.
Use them to compare how chunk boundaries affect recall — not as vector retrieval quality.
