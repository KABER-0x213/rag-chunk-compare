---
name: rag-chunk-compare
description: 给一段文本和一个问题，算出 5 种分块策略（固定长度 / 滑动窗口 / 递归字符 / 语义分块 / 结构化）的召回差异，产出一份可双击打开的独立 HTML 报告，并在对话里给出 Markdown 摘要。默认让内置浏览器当 JS 运行时直接执行算法，不需要使用者机器装 Python、Node 或任何东西；有 Node 时也可命令行直跑。当用户说「比较分块策略」「这段文本用不同分块召回有什么区别」「看看哪种分块召回更好」「分块召回对比」时使用。
description_zh: 给定文本与问题，用浏览器直跑分块召回对比算法，输出独立 HTML 报告 + Markdown 摘要（零依赖）
description_en: Compare chunking strategies by running the algorithm in the browser, emitting a standalone HTML report plus a Markdown summary (no runtime required)
category: rag
version: 0.4.0
---

# 分块召回对比（浏览器直跑 JS → 出 HTML 报告）

输入两个参数：**一段文本** + **一个问题**。
产出：**一份自带样式与数据的单文件 HTML 报告** + 对话里的 Markdown 摘要。

**使用者机器不需要任何运行时**——算法跑在浏览器里。Node 只是可选的加速路径，不是前提。

## 目录结构

~~~text
rag-chunk-compare/
├─ SKILL.md
├─ assets/
│  ├─ chunk_compare.html    ← 算法 + 交互页（主流程用这个）
│  ├─ chunkers.js           ← 算法模块（纯逻辑；页面内联版与之同源）
│  ├─ compare_cli.js        ← 可选：Node 入口 input.json → output.json
│  └─ report_template.html  ← HTML 报告模板，含 __RESULT_JSON__ 占位
├─ references/
│  └─ methods.md            ← 5 种策略的原理、坑与判读口径
└─ outputs/                 ← 生成的报告落在这里
~~~

路径（相对本 Skill 目录）：

- 资产：`<skill 目录>\assets\`
- 报告输出：`<skill 目录>\outputs\`

下文的 `<skill 目录>` 指本 Skill 所在目录（加载本 Skill 时会给出它的绝对路径）；所有命令都在该目录下执行。

## 输入参数

| 参数 | 必填 | 默认 | 说明 |
|---|---|---|---|
| text | 是 | — | 待分块的正文 |
| question | 是 | — | 检索问题 |
| chunk_size | 否 | 1000 | 目标块长（字符） |
| overlap | 否 | 100 | 相邻块重叠（字符） |
| topk | 否 | 5 | 每种策略展示前几名 |
| algo | 否 | tfidf | 相似度算法：tfidf / bigram / bm25 |
| methods | 否 | 全部 5 种 | 要对比的策略 |

## 主流程（浏览器直跑 JS，零依赖）

### 1. 打开页面

~~~
file:///<skill 目录用 / 分隔>/assets/chunk_compare.html
# 例：file:///home/you/skills/rag-chunk-compare/assets/chunk_compare.html（按你自己的安装位置替换）
~~~

用内置浏览器 `open_tab` 打开。若该浏览器禁 `file://`，退回本地静态服务：在 `<skill 目录>` 起一个任意静态服务，例如 `python3 -m http.server 8000`，再访问 `http://127.0.0.1:8000/assets/chunk_compare.html`

### 2. 喂参数（用真实输入动作，不要用 page.evaluate 塞数据）

- `#src`（textarea）→ 正文 text（`fill` 或 `paste`）；Windows 文件的 CRLF 先归一成 LF，避免清洗后长度对不上
- 页面本身还支持人工导入：选择本地文件（可多选）、**选择整个目录**（自动收集目录下的 txt / md 并拼接）、
  把文件或文件夹拖进页面；页面上会显示加载了哪些文件、跳过了多少。需要批量入库语料时让人用这几个入口。
- `#question`（input）→ 问题
- 需要时改 `#chunkSize` / `#overlap` / `#topk` / `#algo`；用 `.chip` 增减策略

### 3. 跑

点「开始对比」（`#run`），等页面出现「对比总表」。

### 4. 取结果

~~~
#resultSlim   → 结果 JSON 主数据（meta / methods / best）
#resultMeta   → 小 JSON：诊断数组 + Markdown + 生成时间戳
#mdout        → 现成的 Markdown 摘要（表格 + 诊断），直接贴给用户
#mtable tbody tr → 对比总表行（需要时自查）
#diag li      → 诊断条目
~~~

**分两次读，每次返回的字符串不超过 8000 字符**（工具返回值有上限，超了整段会丢）：

- 第 1 次：`#resultSlim` 的完整值（约 1.4 万字符，一次可取回）
- 第 2 次：`#resultMeta` 的完整值（很小）

合并规则：`slim.diag = meta.diag`、`slim.markdown = meta.markdown`、`slim.generated_at = meta.generated_at`。
（报告不再包含原文面板，不需要读 `#resultSrc`。）

### 5. 生成 HTML 报告

1. 读 `assets\report_template.html`
2. 按上面的规则分次取 `#resultSlim` / `#resultMeta`，合并成完整 JSON
3. **替换前把 `</` 转义成 `<\/`**（正文里可能有 `</script>`，不转义会截断脚本块）
4. 把模板里的 `__RESULT_JSON__` 替换成转义后的 JSON
5. 写成 `outputs\rag-chunk-compare-<yyyyMMdd-HHmm>.html`

产出是单文件、自带样式与数据，用户可直接双击打开：每种策略一列、同名次横向对齐，支持展开/收起、复制 Markdown；
每个命中卡片下方标注该块来自的原始文件名。

### 6. 打开报告并回复

- `open_tab` 打开 `file:///<报告路径>`；用户想自己看再 `show`
- 回复正文用 `#mdout` 的内容，附上报告路径，并声明可双击打开
- 报告里不再放「口径说明」块，但回复正文里要用一句话点明「词法模拟，非 bge-m3 向量」（见下）

## 备选流程：有 Node 时命令行直跑

适合没有内置浏览器、或要一次跑多组参数。

~~~bash
# 1) 用文件工具把参数写成 outputs/_input.json（UTF-8）；正文走文件，别塞命令行（32K 上限）
cd <skill 目录>/assets
node compare_cli.js ../outputs/_input.json ../outputs/_result.json
# （_input.json / _result.json 放在 <skill 目录>/outputs 下；Windows 下把 / 换成 \）
~~~

结果只写文件、不走 stdout（避开终端中文编码问题）。之后同样走「主流程第 5 步」渲染报告，
把 `_result.json` 的内容注入模板即可。`node` 不可用时（`node --version` 失败）直接回主流程。
### 文本是一个目录时（语料大，走这条）

浏览器路径的传参有 256KB 上限，几百 KB 的语料过不去；目录输入直接用目录 CLI：

~~~bash
cd <skill 目录>/assets
node compare_dir.js "<目录>" "<问题>" "<输出html路径>" --json "<结果json路径>"
# （Windows 下把 / 换成 \）
~~~

- 递归收集目录下的 `txt / md / markdown / text`，按相对路径排序后拼接（与页面「选择目录」同一套规则）
- 直接产出单文件 HTML 报告（内置模板渲染），可加 `--no-source` 不把清洗后正文写进结果 JSON
- 选项：`--chunk` `--overlap` `--topk` `--algo` `--sem` `--json` `--no-source`
- 结果 JSON 含 `meta / methods / best / diag / markdown / source(文件清单)`
- 跑完照常 `open_tab` 打开报告、回复摘要


## 口径与边界（必须写进回复正文，不能含糊）

1. **块数是真的**：分块规则按 LangChain 风格切分器逐行实现（1000/100、丢弃 <50 字与有效字符占比 <45% 的噪声块），
   浏览器路径与 Node 路径跑的是同一份算法、结果一致；并与 Python 参考实现做过三方块数校验。
   **Skill 只跑 5 种策略**（fixed / sliding / recursive / semantic / markdown）。
2. **分数是模拟的**：召回用 TF-IDF / BM25 词法相似度，`semantic` 策略的断点也用词法相似度近似 bge-m3。
   分数只能用来观察「切分边界如何影响召回」，**不可与真实向量检索（bge-m3 等）的得分直接比较**，也不能说成向量召回得分。
   报告里不再放口径说明块，但对话回复里要用一句话点明「词法模拟，非 bge-m3 向量」。
3. 用户若要真实向量召回（bge-m3），要说明需要本地服务接口，不能拿本 Skill 的数字顶替。
4. 文本太短（几百字）时所有策略都只切出一两块，属正常现象，不是 bug。
5. 同义改写会漏检：问题里的词在原文没出现时（例如问「用途」而原文写「能干嘛」），词法模拟会漏掉答案块——
   这类情况要在诊断里点出来，并说明真实向量召回能接住。
6. 报告的每个命中卡片下会标注**原始文件名**（目录 / 多文件导入时）；粘贴文本或单文件时没有文件名。

## 常见故障

| 现象 | 处理 |
|---|---|
| `open_tab` 打不开 file:// | 改用本地静态服务地址 |
| `#resultData` 是空的 | 没等到「对比总表」就读取；或页面文件被改坏，重新从 assets 取一份 |
| 报告打开是空白 | 检查 `__RESULT_JSON__` 是否替换成功、JSON 里的 `</script>` 是否转义 |
| 中文乱码 | 走 Node 路径时输入/输出 JSON 必须是 UTF-8 |
| 结果块数只有一两行 | 文本太短，或只勾了一种策略 |
