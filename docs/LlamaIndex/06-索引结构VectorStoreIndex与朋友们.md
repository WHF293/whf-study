# 第 6 章：索引结构：VectorStoreIndex 与朋友们

> [上一章](/LlamaIndex/05-Embedding嵌入模型)我们把文本变成了向量，但向量总得有个"家"住下来。这一章讲 LlamaIndex 的索引（Index）体系——它是整个 RAG 流水线的心脏。你会看到 `VectorStoreIndex`、`SummaryIndex` 等不同形态的索引，以及它们各自的适用场景。

## 本章概述

用 JS 生态类比：**索引就像数据库的表 + 全文检索引擎的合体**。

- `VectorStoreIndex` ≈ 你往 Elasticsearch / Meilisearch 里灌数据后建好的倒排索引，只不过匹配方式从"关键词"换成了"语义相似度"；
- `SummaryIndex`（旧名 `ListIndex`）≈ 把所有节点排成一个链表，查询时从头读到尾，适合"帮我总结全文"；
- `TreeIndex` / `KeywordTableIndex` ≈ 两种特殊的数据组织方式，用得少但要知道有。

**一句话理解**：索引 = 节点（Node）的集合 + 一种组织方式。不同的组织方式，决定了检索时"怎么找出相关节点"。

## 6.1 最常用的 VectorStoreIndex

### 它在做什么

把每个 Node 的文本交给 Embedding 模型算出向量，然后（默认）存进内存里的向量存储。查询时，把 query 也变成向量，做余弦相似度匹配，取 Top-K。

```text
Document --切分--> Nodes --embedding--> 向量 --存入--> VectorStoreIndex
                                                        |
query --embedding--> 向量 --相似度检索--> Top-K Nodes --> 交给 LLM
```

### Python 版本

```python
# pip install llama-index llama-index-llms-openai
from llama_index.core import (
    VectorStoreIndex,
    SimpleDirectoryReader,
    Settings,
)
from llama_index.llms.openai import OpenAI

# 全局配置（类似 TS 里的 Settings 单例）
Settings.llm = OpenAI(model="gpt-4o-mini")

# 1. 读文档 + 切分 + 构建"文档对象"
documents = SimpleDirectoryReader("./data").load_data()

# 2. 三合一：切分 Node -> 算 embedding -> 建索引
index = VectorStoreIndex.from_documents(documents)

# 3. 拿到查询引擎，问一个问题
query_engine = index.as_query_engine()
response = query_engine.query("作者在大学里做了什么？")
print(response)
```

### TypeScript 版本

```typescript
// npm i llamaindex @llamaindex/openai
import fs from "node:fs/promises";
import { openai, OpenAIEmbedding } from "@llamaindex/openai";
import {
  Document,
  Settings,
  VectorStoreIndex,
} from "llamaindex";

// TS 里同样有全局 Settings，但 embedding 需要显式指定
Settings.llm = openai({ model: "gpt-4o-mini" });
Settings.embedModel = new OpenAIEmbedding();

async function main() {
  // 1. 手动读文件、构造 Document（TS 的 Reader 生态没那么丰富）
  const text = await fs.readFile("./data/essay.txt", "utf-8");
  const document = new Document({ text, id_: "essay" });

  // 2. 同样是三合一，注意 TS 里是异步的！
  const index = await VectorStoreIndex.fromDocuments([document]);

  // 3. 查询
  const queryEngine = index.asQueryEngine();
  const { message } = await queryEngine.query({
    query: "作者在大学里做了什么？",
  });
  console.log(message.content);
}

main();
```

注意两个语言差异：

1. **异步**：TS 的 `fromDocuments` 返回 `Promise`，必须 `await`；Python 是同步阻塞风格（内部 embedding 批量请求）。
2. **包结构**：Python 的 `SimpleDirectoryReader` 在核心包里就自带；TS 的文件读取更依赖 `@llamaindex/readers` 等 scoped 包或自己 `fs.readFile`。

## 6.2 索引家族巡礼

### SummaryIndex：为"总结"而生

`VectorStoreIndex` 只捞 Top-K 个片段，如果你问"这篇文档整体讲了什么"，捞出来的片段可能不够全。`SummaryIndex` 把所有 Node 串成链表，遍历喂给 LLM——牺牲 token 换全面性。

```python
# Python
from llama_index.core import SummaryIndex

summary_index = SummaryIndex.from_documents(documents)

# 用 retriever 看看它"检索"出了什么：默认是全部节点！
retriever = summary_index.as_retriever()
nodes = retriever.retrieve("总结一下全文")
print(len(nodes))  # = 全部节点数
```

```typescript
// TypeScript
import { SummaryIndex } from "llamaindex";

const summaryIndex = await SummaryIndex.fromDocuments([document]);
const queryEngine = summaryIndex.asQueryEngine();
const { message } = await queryEngine.query({ query: "总结一下全文" });
console.log(message.content);
```

### TreeIndex 与 KeywordTableIndex

- `TreeIndex`：把节点自底向上聚合成一棵"摘要树"，查询时从根往下走，适合超长文档的层级式压缩阅读；
- `KeywordTableIndex`：老式关键词抽取匹配（LLM 抽关键词 -> 关键词表 -> 命中取节点），是"语义检索"之前时代的产物，现在很少用。

```python
# Python：TreeIndex 查询时每个父节点会让 LLM 选一个子节点继续走
from llama_index.core import TreeIndex

tree_index = TreeIndex.from_documents(documents, num_children=5)
response = tree_index.as_query_engine().query("核心论点是什么？")
```

> ⚠️ **仅 Python 支持**：TS 版**没有** `TreeIndex` 和 `KeywordTableIndex`，只有 `VectorStoreIndex`、`SummaryIndex`（TS 里旧名 `ListIndex`）。如果 TS 项目需要类似"摘要树"的效果，替代方案是自己做 map-reduce：手动对每个 Node 生成摘要，再拼起来给 LLM 总结。

### PropertyGraphIndex（知识图谱索引）

Python 还有一种把节点抽成**实体-关系图**的索引（详见[第 16 章](/LlamaIndex/16-高级RAG模式)），同样属于 TS 缺席的能力，这里先按下不表。

## 6.3 从"文档"到"节点"：两种建索引的姿势

`from_documents` 是"一条龙"快捷方式，它内部其实做了两步：**拆 Node** -> **插入索引**。分开写更可控：

```python
# Python
from llama_index.core import VectorStoreIndex
from llama_index.core.node_parser import SentenceSplitter

# 第一步：自己切节点（可以自定义切分策略，见第 4 章）
splitter = SentenceSplitter(chunk_size=512, chunk_overlap=64)
nodes = splitter.get_nodes_from_documents(documents)

# 第二步：只用现成节点建索引（跳过内置切分）
index = VectorStoreIndex(nodes)
```

```typescript
// TypeScript
import { VectorStoreIndex, SentenceSplitter } from "llamaindex";

const splitter = new SentenceSplitter({ chunkSize: 512, chunkOverlap: 64 });
const nodes = splitter.getNodesFromDocuments([document]);

// TS 里对应 insert 语义，同样返回 Promise
const index = await VectorStoreIndex.fromDocuments([]); // 空索引
// 再插入节点（下一节持久化会讲到更优雅的做法）
```

类比 React：`from_documents` 就像组件的默认 props——省事；拆开写就像显式传参——灵活。生产项目几乎都用两步式，因为切分策略往往要自定义。

## 6.4 索引的"插入"与"更新"

```python
# Python：往已有索引增量插入节点
from llama_index.core import Document

new_doc = Document(text="这是新增的内容……")
index.insert(new_doc)  # 自动切分 + embedding + 入库

# 删除（需要用 docstore 里的 node_id / ref_doc_id）
index.delete_nodes(node_ids=[...])
index.refresh(ref_docs=[new_doc])  # diff 式刷新：新增/更新/删除自动判断
```

```typescript
// TypeScript：从文件插入
// TS 版有 insertDocument，但 refresh / deleteNodes 等 API 覆盖不全
await index.insertDocument?.(document); // 视版本而定，建议查当前版本文档
```

> ⚠️ **仅 Python 支持（部分）**：`refresh`（diff 式增量刷新）与 `delete_nodes` 等细粒度管理 API 只有 Python 有。TS 项目想要增量更新，常见做法是绕过 Index 层，直接操作底层向量库（见[第 8 章](/LlamaIndex/08-向量数据库集成)），用向量库自己的 upsert/delete。

## 6.5 三种使用索引的"出口"

一个索引可以转出三种引擎，这是 LlamaIndex 最经典的分层：

```python
# Python
query_engine = index.as_query_engine()    # 一问一答（RAG）
chat_engine  = index.as_chat_engine()     # 多轮对话（带记忆）
retriever    = index.as_retriever(similarity_top_k=5)  # 只检索不生成
```

```typescript
// TypeScript
const queryEngine = index.asQueryEngine();
const retriever = index.asRetriever({ similarityTopK: 5 });
// ChatEngine 见第 13 章，TS 同样支持但模式选择较少
```

类比 Express：Index 像数据库连接池，`as_query_engine()` 像根据它创建的不同中间件组合——同一份数据，不同的请求处理链路。

## 常见陷阱与最佳实践

1. **不要每次启动都重建索引**。`from_documents` 每次跑都会重新调 embedding 接口（花钱 + 慢）。生产环境先持久化（见[第 7 章](/LlamaIndex/07-StorageContext存储与持久化)）或直接用外部向量库（见[第 8 章](/LlamaIndex/08-向量数据库集成)）。
2. **TS 忘记 `await`**。`VectorStoreIndex.fromDocuments` 是异步的，忘了 await 后面全炸，而且 TS 的类型提示不一定能救你（拿到的是 Promise 而非 Index）。
3. **embedding 模型换了，索引必须重建**。向量空间不一致，检索结果会是垃圾。把 embedding 模型版本当成索引 schema 的一部分来管理。
4. **默认 `similarity_top_k=2` 偏小**。Python 的 `as_query_engine()` 默认只取 2 个节点，中文场景信息密度高，常需要 3~6。
5. **`SummaryIndex` 别接大文档**。节点全量过 LLM，一篇 10 万字文档可能一次查询烧掉几十万 token——要么先用 `response_mode="compact"` 压缩，要么换 `TreeIndex`。
6. **`insert` 不会去重**。同一个 Document 插两次就是双份。需要幂等就用 Python 的 `refresh`，或自己在 docstore 层管理 `ref_doc_id`。

## 速查表

| 需求 | Python | TS |
|---|---|---|
| 语义检索问答 | `VectorStoreIndex.from_documents(docs)` | `await VectorStoreIndex.fromDocuments(docs)` |
| 全文总结 | `SummaryIndex.from_documents(docs)` | `await SummaryIndex.fromDocuments(docs)` |
| 层级摘要树 | `TreeIndex.from_documents(docs)` | ❌ 不支持，需手写 map-reduce |
| 自定义切分后建索引 | `VectorStoreIndex(nodes)` | `splitter.getNodesFromDocuments()` + insert |
| 增量插入 | `index.insert(doc)` | `insertDocument`（覆盖不全） |
| diff 式刷新 | `index.refresh(ref_docs)` | ❌ 直接操作向量库替代 |
| 只要检索不要生成 | `index.as_retriever()` | `index.asRetriever()` |
| 一问一答 | `index.as_query_engine()` | `index.asQueryEngine()` |
| 多轮对话 | `index.as_chat_engine()` | `index.asChatEngine()` |

## 小结

- 索引 = Node 集合 + 组织方式；`from_documents` 是切分、嵌入、入库的一条龙；
- `VectorStoreIndex` 管语义检索，`SummaryIndex` 管全文总结，`TreeIndex`/`KeywordTableIndex`/`PropertyGraphIndex` 是 Python 独有的补充形态；
- TS 版覆盖了核心双索引，但增量管理 API（`refresh`/`delete_nodes`）和多种索引类型缺失，复杂场景建议直接操作向量库；
- 一个索引有 query / chat / retriever 三种出口，后面几章会逐个展开。

准备好了吗？索引默认住在内存里，进程一退就没了——[下一章：StorageContext 存储与持久化](/LlamaIndex/07-StorageContext存储与持久化)，教你怎么把索引"存下来"。
