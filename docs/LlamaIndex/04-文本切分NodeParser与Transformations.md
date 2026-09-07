# 第 4 章：文本切分：NodeParser 与 Transformations

> [上一章](/LlamaIndex/03-数据加载Reader全家桶)我们把各种格式的文件"读进来"变成了 Document，但一篇 10 万字的文档没法整篇塞给 Embedding 模型和 LLM（上下文有限、检索粒度太粗）。这一章讲 LlamaIndex 的**切分层**：NodeParser 怎么把大文档切成小 Node，Transformations 怎么串成一条流水线。

## 本章概述

用前端生态类比：**切分 ≈ webpack 的 code splitting**。

- webpack 把一个大 bundle 拆成小 chunk，按需加载、粒度可控；NodeParser 把一个大 Document 拆成小 Node，按需检索、粒度可控；
- chunk 太大 → 首屏慢；Node 太大 → 检索命中一堆无关内容，浪费 LLM 上下文；
- chunk 太碎 → 请求满天飞；Node 太碎 → 语义被拦腰截断，捞上来的片段读不懂。

**Transformations 流水线 ≈ Vite 插件链**：切分、抽取元数据、算 embedding，都是一个"进 Document/Node、出 Node"的变换函数，可以自由排列组合。`IngestionPipeline` 就是那条Rollup 风格的插件流水线。

**一句话理解**：NodeParser 负责"怎么切"，Transformations 负责"切完之后依次做什么"。

## 4.1 切分的主角：SentenceSplitter

### 它在做什么

`SentenceSplitter` 是默认的切分器（旧版叫 `TokenTextSplitter`）。它**优先按句子和段落边界切**，尽量不把一句话拦腰斩断，同时用 token 计数保证每块不超过 `chunk_size`。

理解两个参数的语义（⚠️ 单位是 **token**，不是字符！中文一个字大约 1~2 个 token）：

- `chunk_size`：每个 Node 的最大 token 数，默认 **1024**；
- `chunk_overlap`：相邻 Node 之间的重叠 token 数，默认 **200**。它存在的意义是防止关键信息恰好落在切分边界上被切断--类比 CSS 的 `scroll-margin`，让边界两侧留一点缓冲。

```text
文档: [====chunk1====][==overlap==][====chunk2====][==overlap==][====chunk3====]
```

### Python 版本

```python
# pip install llama-index
from llama_index.core import Document
from llama_index.core.node_parser import SentenceSplitter

splitter = SentenceSplitter(
    chunk_size=512,     # 每块最多 512 token
    chunk_overlap=64,   # 相邻块重叠 64 token
)

doc = Document(text="这里是一篇很长的文档……" * 500)
nodes = splitter.get_nodes_from_documents([doc], show_progress=False)

print(len(nodes))          # 切出了多少个 Node
print(len(nodes[0].text))  # 第一个 Node 的文本长度
# Node 会自动带上 metadata：ref_doc_id 指回父文档，还有 start_char_idx / end_char_idx
```

注意：`chunk_overlap > chunk_size` 会直接抛 `ValueError`，框架帮你做了校验。

### TypeScript 版本

```typescript
// npm i llamaindex
import { Document, SentenceSplitter } from "llamaindex";

const splitter = new SentenceSplitter({
  chunkSize: 512,
  chunkOverlap: 64,
});

const doc = new Document({ text: "这里是一篇很长的文档……".repeat(500) });
const nodes = splitter.getNodesFromDocuments([doc]);

console.log(nodes.length);
// 也可以不建 Document，直接切纯文本（返回 string[]）
const chunks = splitter.splitText("一段纯文本");
```

### 设成全局默认

切分器和 LLM、embedding 一样，可以挂到全局 `Settings` 上，之后所有 `from_documents` 都会用它，不必每次手动传：

```python
# Python
from llama_index.core import Settings
Settings.text_splitter = SentenceSplitter(chunk_size=512, chunk_overlap=64)
```

```typescript
// TypeScript：属性名不一样，叫 nodeParser
import { Settings, SentenceSplitter } from "llamaindex";
Settings.nodeParser = new SentenceSplitter({ chunkSize: 512, chunkOverlap: 64 });
```

## 4.2 chunk_size 怎么选

经验值（没有银弹，取决于 embedding 模型的最大输入和你的检索粒度）：

| 场景 | 建议 chunk_size | 理由 |
|---|---|---|
| FAQ / 短问答 | 256~512 | 答案通常在一两句话里 |
| 技术文档 / 教程 | 512~1024 | 一个小节完整成块，代码块不容易被切碎 |
| 长报告 / 做摘要 | 1024+ 或干脆用 SummaryIndex | 保上下文完整性 |

类比前端：这就是"组件拆分粒度"问题--拆太细 props 传递地狱（检索上下文断裂），拆太粗一个组件几千行（单次检索浪费 token）。

## 4.3 结构感知的专用 NodeParser

通用切分器把 Markdown 标题、HTML 标签当普通文本，专用 NodeParser 会**保留结构信息**。

### MarkdownNodeParser（Python 和 TS 都有）

按标题层级切，每个 Node 的 metadata 里带上 `Header 1` / `Header 2` 等路径--检索命中时你能知道"这段属于哪一章哪一节"。

```python
# Python
from llama_index.core.node_parser import MarkdownNodeParser

parser = MarkdownNodeParser()
nodes = parser.get_nodes_from_documents([doc])
print(nodes[0].metadata)  # {'Header 1': '入门', 'Header 2': '安装', ...}
```

```typescript
// TypeScript
import fs from "node:fs/promises";
import { Document, MarkdownNodeParser } from "llamaindex";

const text = await fs.readFile("./README.md", "utf-8");
const parser = new MarkdownNodeParser();
const nodes = parser.getNodesFromDocuments([new Document({ text })]);
console.log(nodes[0].metadata);
```

### HTML / JSON 切分器

```python
# Python
from llama_index.core.node_parser import HTMLNodeParser, JSONNodeParser

# HTMLNodeParser 可以指定只按哪些标签切
html_parser = HTMLNodeParser(tags=["p", "h1", "h2", "table"])
json_parser = JSONNodeParser()  # 按嵌套层级切 JSON，保留路径上下文
```

> ⚠️ **仅 Python 支持**：TS 版没有 `HTMLNodeParser` 和 `JSONNodeParser`（TS 的 node-parser 家族只有 `SentenceSplitter`、`MarkdownNodeParser`、`CodeSplitter` 三个）。TS 替代方案：HTML 先用 reader（或 cheerio）转成 Markdown/纯文本再走 `MarkdownNodeParser` / `SentenceSplitter`；JSON 直接 `JSON.stringify` 或自己按字段拆成多个 `Document`。

### CodeSplitter（按 AST 切代码）

两个语言都有，但用法差异很大。Python 只需给语言名（内部用 tree-sitter）；TS 端在独立的 scoped 包里，而且要**自己传 tree-sitter parser 实例**：

```python
# Python：pip install tree_sitter_language_pack
from llama_index.core.node_parser import CodeSplitter

splitter = CodeSplitter(
    language="python",       # 语法名：python / typescript / java ...
    chunk_lines=40,          # 每块最多 40 行
    chunk_lines_overlap=5,   # 行重叠
    max_chars=1500,
)
nodes = splitter.get_nodes_from_documents([Document(text=source_code)])
```

```typescript
// TypeScript：npm i @llamaindex/node-parser/code tree-sitter tree-sitter-typescript
import { CodeSplitter } from "@llamaindex/node-parser/code";
import Parser from "tree-sitter";
import TS from "tree-sitter-typescript";

const parser = new Parser();
parser.setLanguage(TS.typescript as Parser.Language);

const splitter = new CodeSplitter({
  getParser: () => parser,   // TS 端要自己造 parser 交给它
  chunkLines: 40,
  maxChars: 1500,
});
const chunks = splitter.splitText(sourceCode);
```

AST 切分的好处：不会把一个函数从中间劈成两半--类比 Prettier 永远不会在表达式中间断行。

## 4.4 SentenceWindowNodeParser：句子级检索的秘技

普通切法的两难：切小了上下文不够，切大了检索不精准。`SentenceWindowNodeParser` 的解法很聪明--**按句子切 Node（检索精准），但给每个 Node 的 metadata 里塞进前后各 N 句组成的"窗口"（上下文完整）**。检索时命中句子，喂给 LLM 的却是整个窗口。

```python
# Python
from llama_index.core.node_parser import SentenceWindowNodeParser

node_parser = SentenceWindowNodeParser.from_defaults(
    window_size=3,                      # 前后各带 3 句
    window_metadata_key="window",       # 窗口文本存进这个 metadata 键
    original_text_metadata_key="original_text",
)
```

配套需要一个后处理器 `MetadataReplacementPostProcessor`，在节点送进 LLM 前把正文替换成 `window` 字段（详见[第 10 章](/LlamaIndex/10-NodePostprocessor后处理与重排)）。

> ⚠️ **仅 Python 支持**：TS 版**没有** `SentenceWindowNodeParser`（已查证官方文档，TS node-parser 只有 SentenceSplitter / MarkdownNodeParser / CodeSplitter）。TS 替代方案：用 `SentenceSplitter` 切小块 + 开启前后节点关系（Node 的 `previousNode` / `nextNode`，切分时默认会建），检索后自己把相邻节点拼进 prompt。

## 4.5 元数据抽取：MetadataExtractor

切分之外，还可以让 LLM 帮每个 Node **生成元数据**：标题、这篇内容能回答什么问题、关键词、摘要。这些元数据之后能用于过滤检索（`MetadataFilters`）和提升召回质量。

```python
# Python：抽取器本身也是 transformation，直接塞进流水线
from llama_index.core.extractors import (
    TitleExtractor,
    QuestionsAnsweredExtractor,
    KeywordExtractor,
)

transformations = [
    SentenceSplitter(chunk_size=512),
    TitleExtractor(nodes=5),                  # 用前 5 个节点推断标题
    QuestionsAnsweredExtractor(questions=3),  # 让 LLM 生成 3 个可回答问题
]
```

TS 端有一个 `TitleExtractor` 可以放进 `IngestionPipeline` 的 transformations（下一节示例），但没有 Python 那一整套抽取器家族（`QuestionsAnsweredExtractor`、`SummaryExtractor`、`KeywordExtractor` 等都没有）。

> ⚠️ **仅 Python 支持（大部分）**：完整的元数据抽取器家族（`QuestionsAnsweredExtractor` / `SummaryExtractor` / `KeywordExtractor` / `CustomPromptExtractor`）只有 Python 有；TS 只有 `TitleExtractor`。TS 替代方案：自己写一个函数，把 Node 文本发给 LLM 抽取，再写回 `node.metadata`--逻辑不难，但要自己维护批量和并发。

## 4.6 Transformations 流水线与 IngestionPipeline

### Transformations 是什么

切分器、抽取器、embedding 模型，统统实现了同一个接口："给我节点列表，我还你节点列表"。这就是 transformation--就像 Vite 插件都是同一个 `transform` 钩子，才能串成链。

```text
Document → [SentenceSplitter] → [TitleExtractor] → [Embedding] → 入库的 Node
```

### TS 版 IngestionPipeline：一条干净的插件链

```typescript
// npm i llamaindex @llamaindex/openai
import fs from "node:fs/promises";
import { OpenAIEmbedding } from "@llamaindex/openai";
import {
  Document,
  IngestionPipeline,
  TitleExtractor,
  SentenceSplitter,
} from "llamaindex";

const essay = await fs.readFile("./essay.txt", "utf-8");
const document = new Document({ text: essay, id_: "essay" });

const pipeline = new IngestionPipeline({
  transformations: [
    new SentenceSplitter({ chunkSize: 1024, chunkOverlap: 20 }),
    new TitleExtractor(),
    new OpenAIEmbedding(),
  ],
});

const nodes = await pipeline.run({ documents: [document] });
console.log(nodes.length);
```

### Python 版 IngestionPipeline：多了缓存与去重

Python 的 `IngestionPipeline` 除了 transformations，还能挂 **docstore**（文档存储）和 **vector_store**，从而获得两个生产级能力：

1. **去重**：摄入时和 docstore 里的已有文档比对，跳过没变化的（hash 一致）节点；
2. **增量 upsert**：文档变了只重切重嵌变化的部分，配合 `docstore_strategy` 甚至能自动删除消失文档的节点。

```python
# Python
from llama_index.core import SimpleDirectoryReader
from llama_index.core.ingestion import IngestionPipeline
from llama_index.core.storage.docstore import SimpleDocumentStore
from llama_index.core.node_parser import SentenceSplitter
from llama_index.core.extractors import TitleExtractor
from llama_index.embeddings.openai import OpenAIEmbedding
from llama_index.core.vector_stores import SimpleVectorStore

docstore = SimpleDocumentStore()   # 也可以换成 RedisDocumentStore 等
vector_store = SimpleVectorStore() # 也可以换成 Chroma / Qdrant（见第 8 章）

pipeline = IngestionPipeline(
    transformations=[
        SentenceSplitter(chunk_size=512, chunk_overlap=64),
        TitleExtractor(nodes=5),
        OpenAIEmbedding(),
    ],
    docstore=docstore,
    vector_store=vector_store,
    docstore_strategy="upserts_and_deletions",  # 增量 upsert + 清理已删文档
)

documents = SimpleDirectoryReader("./data").load_data()
nodes = pipeline.run(documents=documents)

# 持久化 docstore，下次运行接着用（不用重复 embed 没变的文档）
docstore.persist("./storage/docstore.json")
```

第二次跑同样的文档时，pipeline 会从 docstore 读出缓存，只处理真正变化的节点--embedding 调用量大幅下降，**钱和时间都省了**。

> ⚠️ **仅 Python 支持**：TS 版 `IngestionPipeline` 存在，但**只有 `transformations` 一项能力**--没有 docstore 接入、没有去重、没有增量策略、也没有 ingestion cache（本地或 Redis 的 `SimpleIngestionCache` 都是 Python 独有）。TS 替代方案：自己维护一份"文档 hash → node_id 列表"的映射（存 JSON 或数据库），摄入前 diff，只把变化的文档走一遍 pipeline，再把节点 upsert 进向量库（见[第 8 章](/LlamaIndex/08-向量数据库集成)）。

## 常见陷阱与最佳实践

1. **把 chunk_size 当字符数**。它是 token 数。中文一个汉字约 1~2 个 token，按字符数估会切出比预期大一倍的块，悄悄撑爆 embedding 输入上限。
2. **overlap 设 0 或设太大**。0 = 关键句被边界切断的风险全靠自己赌；接近 chunk_size = 存储和 embedding 费用近乎翻倍。经验值是 chunk_size 的 10%~20%。
3. **用通用切分器处理 Markdown**。`SentenceSplitter` 会把代码块、表格切碎，标题信息丢失。凡是 .md 文档，优先 `MarkdownNodeParser`，Q&A 质量会肉眼可见地提升。
4. **元数据抽取忘了配额**。`TitleExtractor` / `QuestionsAnsweredExtractor` 每个 Node 都要调一次 LLM，1000 个节点就是 1000 次请求。文档量大的话，要么只抽文档级元数据，要么设 `num_workers` 控制并发。
5. **TS 端以为有缓存**。TS 的 `IngestionPipeline` 每次 `run` 都全量重跑（含 embedding 计费）。需要增量摄入就在外面自己 diff，别指望它。
6. **切分策略改了不重建索引**。chunk_size / overlap / 切分器一变，Node 边界全变，旧索引等于作废。和换 embedding 模型一样，把切分参数当成索引 schema 的一部分管理（见[第 7 章](/LlamaIndex/07-StorageContext存储与持久化)）。
7. **盲目追求"自动元数据"**。`auto` 相关的切分模式开销不小，先用默认跑通评估基线，再针对性加抽取器。

## 速查表

| 需求 | Python | TS |
|---|---|---|
| 通用按句切分 | `SentenceSplitter(chunk_size, chunk_overlap)` | `new SentenceSplitter({ chunkSize, chunkOverlap })` |
| 设全局切分器 | `Settings.text_splitter = ...` | `Settings.nodeParser = ...` |
| Markdown 结构切分 | `MarkdownNodeParser()` | `new MarkdownNodeParser()` |
| HTML 结构切分 | `HTMLNodeParser(tags=[...])` | ❌ 先转 Markdown 再切 |
| JSON 切分 | `JSONNodeParser()` | ❌ 自己按字段拆 Document |
| 代码 AST 切分 | `CodeSplitter(language="python")` | `@llamaindex/node-parser/code` 的 `CodeSplitter({ getParser })` |
| 句子窗口切分 | `SentenceWindowNodeParser.from_defaults(window_size=3)` | ❌ 用小块 + 相邻节点拼接替代 |
| LLM 抽元数据 | `TitleExtractor` / `QuestionsAnsweredExtractor` 等 | 仅 `TitleExtractor` |
| 流水线 | `IngestionPipeline(transformations=[...])` | `new IngestionPipeline({ transformations: [...] })` |
| 摄入缓存 / 去重 | ✅ docstore + docstore_strategy | ❌ 无，自己 diff |

## 小结

- 切分的核心权衡是**粒度**：`chunk_size` 管大小、`chunk_overlap` 管边界缓冲，单位都是 token；
- 结构化文档优先用专用 NodeParser（Markdown 两端都有；HTML/JSON/句子窗口是 Python 独有；CodeSplitter 两端都有但 TS 要自备 tree-sitter parser）；
- Transformations 是统一接口，`IngestionPipeline` 是插件链；Python 版带 docstore 去重与增量 upsert，TS 版只是个纯 transformations 执行器；
- 切分参数和 embedding 模型一样，属于"变了就必须重建索引"的 schema。

Node 切好了，下一步是把它们变成能被语义检索的向量--[下一章：Embedding 嵌入模型](/LlamaIndex/05-Embedding嵌入模型)。
