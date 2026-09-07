# 第 16 章：高级 RAG 模式

> [上一章](/LlamaIndex/15-Workflows事件驱动工作流)我们补齐了编排能力；这一章回到 RAG 主线，把前 15 章的零件--索引、检索器、后处理、查询引擎--组装成**高级流水线**：路由、子问题分解、递归检索、层级合并、知识图谱、句子窗口，最后串一条混合检索 + 重排的完整产线。

## 本章概述

用前端生态类比：**高级 RAG 之于基础 RAG，就像微前端架构之于单页应用**--单页应用（`index.as_query_engine()`）一个入口一套逻辑够用了；但当"业务"变复杂（多种数据源、多种问题类型、超长文档、多跳问题），你需要的是**按需路由 + 分而治之 + 分层加载**的架构模式。

本章六大模式，各自解决一类"基础 RAG 答不好"的问题：

| 模式 | 解决什么问题 | TS 支持 |
|---|---|---|
| RouterQueryEngine | 多索引/多引擎，问题类型不同走不同路 | ✅ |
| SubQuestionQueryEngine | 复合问题需要拆解成子问题分别回答 | ✅（较基础） |
| RecursiveRetriever + Node Reference | 小块检索精准、大块上下文完整，两全其美 | ❌ |
| AutoMergingRetriever + 层级切分 | 同上思路的"自动合并"版本 | ❌ |
| PropertyGraphIndex | 多跳关系问题（"A 的合作者的老板是谁"） | ❌ |
| SentenceWindow | 句子级精准检索 + 窗口级完整上下文 | ❌ |

## 16.1 RouterQueryEngine：智能路由

多个索引（或多个查询引擎）各有所长--向量索引擅长具体细节，SummaryIndex 擅长全文总结。RouterQueryEngine 让 LLM（或 embedding 相似度）**先选路再执行**，类比网关层按请求特征分发到不同微服务：

```python
# Python
from llama_index.core import VectorStoreIndex, SummaryIndex
from llama_index.core.tools import QueryEngineTool
from llama_index.core.query_engine import RouterQueryEngine
from llama_index.core.selectors import LLMSingleSelector, EmbeddingSingleSelector

vector_engine = VectorStoreIndex.from_documents(documents).as_query_engine()
summary_engine = SummaryIndex.from_documents(documents).as_query_engine()

router = RouterQueryEngine(
    # 选择器两种：LLM 单选（默认，准）vs Embedding 相似度（快、省 token）
    selector=LLMSingleSelector.from_defaults(),
    query_engine_tools=[
        QueryEngineTool.from_defaults(
            query_engine=vector_engine,
            description="适合关于文档中具体细节、事实的问题",
        ),
        QueryEngineTool.from_defaults(
            query_engine=summary_engine,
            description="适合对整篇文档做总结、概览类的问题",
        ),
    ],
)

response = router.query("这篇文档的整体主旨是什么？")  # 会路由到 summary
```

```typescript
// TypeScript：TS 版同样支持 RouterQueryEngine
import {
  RouterQueryEngine,
  VectorStoreIndex,
  SummaryIndex,
} from "llamaindex";

const vectorEngine = (await VectorStoreIndex.fromDocuments(documents)).asQueryEngine();
const summaryEngine = (await SummaryIndex.fromDocuments(documents)).asQueryEngine();

// 注意 TS 的形态：fromDefaults + queryEngineTools 数组（引擎 + 描述的普通对象）
const queryEngine = RouterQueryEngine.fromDefaults({
  queryEngineTools: [
    {
      queryEngine: vectorEngine,
      description: "适合关于文档中具体细节、事实的问题",
    },
    {
      queryEngine: summaryEngine,
      description: "适合对整篇文档做总结、概览类的问题",
    },
  ],
});

const res = await queryEngine.query({ query: "这篇文档的整体主旨是什么？" });
console.log(res.response);
console.log(res.metadata?.selectorResult); // 还能看到它选了哪条路
```

选择器（selector）对比：`LLMSingleSelector` 让 LLM 从工具描述里单选，准确但多一次 LLM 调用；`EmbeddingSingleSelector` 拿 query 和各描述算 embedding 相似度，快但模糊场景易选错。高频流量建议 embedding 版，复杂路由再上 LLM 版。

## 16.2 SubQuestionQueryEngine：问题分解

"对比 2023 年和 2024 年的营收，并分析增长原因"--这种复合问题一次性塞给 RAG，检索会两头都不沾。SubQuestionQueryEngine 的套路是**先拆题、再并发查、最后汇总**，也就是"step by step"提示技巧的数据源版：

```python
# Python
from llama_index.core.query_engine import SubQuestionQueryEngine
from llama_index.core.tools import QueryEngineTool, ToolMetadata

sub_engine = SubQuestionQueryEngine.from_defaults(
    query_engine_tools=[
        QueryEngineTool(
            query_engine=report_2023_engine,
            metadata=ToolMetadata(
                name="report_2023",
                description="回答关于 2023 年年报的问题",
            ),
        ),
        QueryEngineTool(
            query_engine=report_2024_engine,
            metadata=ToolMetadata(
                name="report_2024",
                description="回答关于 2024 年年报的问题",
            ),
        ),
    ],
    use_async=True,  # 子问题并发执行
)

# 内部流程：LLM 把大问题拆成
#   Q1: 2023 年营收是多少？ -> report_2023
#   Q2: 2024 年营收是多少？ -> report_2024
#   Q3: 增长的原因是什么？ -> 汇总前两问答案再生成
response = sub_engine.query("对比 2023 和 2024 年的营收并分析增长原因")
```

```typescript
// TypeScript：TS 版也有 SubQuestionQueryEngine（能力较基础，无细粒度并发配置）
import { SubQuestionQueryEngine, QueryEngineTool } from "llamaindex";

const subEngine = SubQuestionQueryEngine.fromDefaults({
  queryEngineTools: [
    new QueryEngineTool({
      queryEngine: report2023Engine,
      metadata: {
        name: "report_2023",
        description: "回答关于 2023 年年报的问题",
      },
    }),
    new QueryEngineTool({
      queryEngine: report2024Engine,
      metadata: {
        name: "report_2024",
        description: "回答关于 2024 年年报的问题",
      },
    }),
  ],
});

const res = await subEngine.query({ query: "对比 2023 和 2024 年的营收" });
```

> ⚠️ TS 的 `SubQuestionQueryEngine` 只覆盖基础分解流程，`use_async` 并发、自定义 sub 问题 prompt 等参数以你所用版本文档为准；Python 版可定制性完整得多。

## 16.3 RecursiveRetriever + Node Reference：小块检索、大块喂给 LLM

第 4 章讲过切分两难：块小检索准但上下文碎，块大上下文全但检索糊。**Node Reference** 模式的解法--索引用小块（256 token），但给每个小块挂上指向大块（1024 token）的"父节点引用"，检索命中小块后**递归取父节点**交给 LLM：

```python
# Python
import uuid
from llama_index.core.node_parser import SentenceSplitter
from llama_index.core.schema import TextNode, NodeRelationship
from llama_index.core.retrievers import RecursiveRetriever

base_splitter = SentenceSplitter(chunk_size=1024)  # 大块
sub_splitter = SentenceSplitter(chunk_size=256)    # 小块

# 1. 先切大块，再切小块，并给每个小块登记"父块 id"
base_nodes = base_splitter.get_nodes_from_documents(documents)
all_nodes, node_dict = [], {}
for base_node in base_nodes:
    sub_nodes = sub_splitter.get_nodes_from_documents([base_node])
    for sub in sub_nodes:
        sub.id_ = f"sub_{uuid.uuid4()}"
        sub.relationships[NodeRelationship.PARENT] = base_node  # 关键：挂引用
        node_dict[sub.id_] = sub
        all_nodes.append(sub)
    node_dict[base_node.id_] = base_node
    all_nodes.append(base_node)

# 2. 索引建在【全部节点】上（小块为主，检索会命中小块）
index = VectorStoreIndex(all_nodes)

# 3. RecursiveRetriever：命中小块后，顺着 PARENT 关系递归取出大块
retriever = RecursiveRetriever(
    "vector",
    retriever_dict={"vector": index.as_retriever(similarity_top_k=4)},
    node_dict=node_dict,
    verbose=True,
)
```

类比图片的"缩略图 + 原图"：列表页加载缩略图（小块，省流量），点开再看原图（父块，完整信息）。

> ⚠️ **仅 Python 支持**：TS 版没有 `RecursiveRetriever` 与 `NodeRelationship` 父子引用机制。TS 的近似替代：切分时用两个 splitter 各建一个索引，检索小块索引拿文本、再拿该文本所在的大块（如按段落 id 手工映射），本质是自己在 Node metadata 里维护"父子表"。

## 16.4 AutoMergingRetriever + 层级切分

同样"小检索大上下文"的目标，另一种实现：**三层金字塔切分**（2048 / 512 / 128），只把最小的叶子层入库检索；当某个父节点下的叶子被命中的比例够高，就**自动用父节点替换这群叶子**--碎块自动"融化合并"成完整大块：

```python
# Python
from llama_index.core.node_parser import HierarchicalNodeParser, get_leaf_nodes
from llama_index.core.retrievers import AutoMergingRetriever
from llama_index.core import VectorStoreIndex, StorageContext

# 1. 三层切分（自动建立父子关系）
node_parser = HierarchicalNodeParser.from_defaults(chunk_sizes=[2048, 512, 128])
nodes = node_parser.get_nodes_from_documents(documents)
leaf_nodes = get_leaf_nodes(nodes)  # 只有 128 这一层叶子

# 2. 全部节点进 docstore（父节点要能被找到），索引只建叶子层
storage_context = StorageContext.from_defaults()
storage_context.docstore.add_documents(nodes)
base_index = VectorStoreIndex(leaf_nodes, storage_context=storage_context)

# 3. 包一层 AutoMergingRetriever
base_retriever = base_index.as_retriever(similarity_top_k=6)
retriever = AutoMergingRetriever(base_retriever, storage_context, verbose=True)
```

与 16.3 的区别：Recursive 是"命中谁就取谁的爹"，AutoMerging 是"爹的孩子被命中过半才合并出爹"--后者对噪声更鲁棒（零星命中的小块保持原样，不盲目放大）。

> ⚠️ **仅 Python 支持**：TS 无 `HierarchicalNodeParser` 与 `AutoMergingRetriever`。替代方案同上节：手工维护层级元数据 + 自写合并逻辑，或直接加大 `chunkSize` 降低上下文碎裂度。

## 16.5 PropertyGraphIndex：知识图谱索引

向量检索天生不擅长**多跳关系**："张三的合作者的直属上司是谁？"需要在实体之间"走两步"。PropertyGraphIndex（LPG，Labelled Property Graph）在摄入时用 LLM **抽取实体与关系**建图，检索时支持向量/全文/图遍历多种方式混合命中：

```python
# pip install llama-index-llms-openai llama-index-embeddings-openai
from llama_index.core import PropertyGraphIndex
from llama_index.llms.openai import OpenAI
from llama_index.core.indices.property_graph import (
    SchemaLLMPathExtractor,
    SimpleLLMPathExtractor,
)

# 路径抽取器：让 LLM 从文本中抽出 (实体) -[关系]-> (实体) 三元组
extractor = SimpleLLMPathExtractor(
    llm=OpenAI(model="gpt-4o-mini"),
    max_paths_per_chunk=10,  # 每块最多抽 10 条关系
)

index = PropertyGraphIndex.from_documents(
    documents,
    kg_extractors=[extractor],
    property_graph_store=...,  # 可接 Neo4j 等；默认内存图
    show_progress=True,
)

# 图检索：支持向量找实体 + 沿关系遍历（多跳）
retriever = index.as_retriever(
    sub_retrievers=[...],  # 可组合 VectorContextRetriever / LLMSynonymRetriever 等
)
```

代价要心里有数：建图阶段每个 chunk 都要过一次 LLM 抽取，**摄入成本远高于普通向量索引**。适合实体关系密集的语料（组织架构、合同网络、科研文献），不适合纯散文。

> ⚠️ **仅 Python 支持**：TS 版没有 PropertyGraphIndex。TS 的替代：用 LangChain.js 的 GraphCypherQAChain 配 Neo4j，或自己抽三元组（LLM + 结构化输出）写进图数据库再查询。

## 16.6 SentenceWindow：句子级检索 + 窗口级上下文

第 4 章埋的伏笔回收：`SentenceWindowNodeParser` 按**单句**切节点（检索粒度极细），同时把前后各 N 句存进 metadata 的 `window` 字段；检索后用 `MetadataReplacementNodePostProcessor` 把句子替换成整个窗口再喂 LLM：

```python
# Python
from llama_index.core.node_parser import SentenceWindowNodeParser
from llama_index.core.postprocessor import MetadataReplacementNodePostProcessor
from llama_index.core import VectorStoreIndex

node_parser = SentenceWindowNodeParser.from_defaults(
    window_size=3,                        # 前后各带 3 句
    window_metadata_key="window",         # 窗口存在哪个 metadata 键
    original_text_metadata_key="original_sentence",
)

index = VectorStoreIndex(node_parser.get_nodes_from_documents(documents))

query_engine = index.as_query_engine(
    similarity_top_k=6,
    # 关键：节点送进 LLM 前，把正文替换成 metadata 里的完整窗口
    node_postprocessors=[MetadataReplacementNodePostProcessor(target_metadata_key="window")],
)
```

与 16.3/16.4 的思路同源（细粒度检索 + 粗粒度生成），但实现最轻：不需要 docstore、不需要父子关系，全靠 metadata 捎带。适合"精确陈述 + 少量上下文"就够的场景（FAQ、条款类文档）。

> ⚠️ **仅 Python 支持**：TS 没有 `SentenceWindowNodeParser` 与 `MetadataReplacementNodePostProcessor`。替代：切分时按句子 split，手动把窗口文本拼进每个 Node 的 metadata，检索后自己替换节点文本。

## 16.7 串联：混合检索 + 重排的完整流水线

把[第 9 章](/LlamaIndex/09-Retriever检索器)（检索器）、[第 10 章](/LlamaIndex/10-NodePostprocessor后处理与重排)（重排）、本章的路由思想组装起来，一条生产级 RAG 产线长这样：**向量 + BM25 双路召回 -> 融合去重 -> 重排取精 -> 生成**：

```python
# Python：QueryFusionRetriever 一站式混合检索
# pip install llama-index-retrievers-bm25
from llama_index.core.retrievers import QueryFusionRetriever
from llama_index.retrievers.bm25 import BM25Retriever
from llama_index.core.postprocessor import SentenceTransformerRerank
from llama_index.core.query_engine import RetrieverQueryEngine
from llama_index.core.response_synthesizers import CompactMode

vector_retriever = index.as_retriever(similarity_top_k=8)
bm25_retriever = BM25Retriever.from_defaults(
    docstore=index.docstore, similarity_top_k=8
)

# 混合检索：RRF 融合两路结果 + 顺带生成多个查询变体
fusion = QueryFusionRetriever(
    [vector_retriever, bm25_retriever],
    llm=OpenAI(model="gpt-4o-mini"),
    similarity_top_k=8,
    num_queries=3,          # 原查询 + 2 个 LLM 改写变体
    mode="reciprocal_rerank",  # RRF 融合
)

# 重排：用轻量本地模型把 8 个候选压到 3 个精华
rerank = SentenceTransformerRerank(model="BAAI/bge-reranker-base", top_n=3)

query_engine = RetrieverQueryEngine(
    fusion,
    node_postprocessors=[rerank],
    response_synthesizer=CompactMode(...),  # 紧凑模式防 token 爆炸
)
response = query_engine.query("离职流程中报销要怎么结算？")
```

```typescript
// TypeScript：TS 没有 QueryFusionRetriever / BM25Retriever / SentenceTransformerRerank，
// 需要手工实现双路召回 + RRF 融合，重排可调 Cohere/Jina 的 HTTP API：

async function hybridRetrieve(query: string) {
  // 第一路：向量检索
  const vectorNodes = await index
    .asRetriever({ similarityTopK: 8 })
    .retrieve(query);
  // 第二路：关键词检索（自接 Elasticsearch / Meilisearch / pg 全文索引）
  const keywordNodes = await keywordSearch(query, 8);

  // RRF 融合：score = Σ 1 / (k + rank)，k 常取 60
  const k = 60;
  const scores = new Map<string, number>();
  for (const [rank, n] of vectorNodes.entries())
    scores.set(n.id_, (scores.get(n.id_) ?? 0) + 1 / (k + rank));
  for (const [rank, n] of keywordNodes.entries())
    scores.set(n.id_, (scores.get(n.id_) ?? 0) + 1 / (k + rank));

  return [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([id]) => allNodesById.get(id)!);
}
```

这条产线的每个环节都可独立替换升级（换 embedding 模型、换重排器、加路由层）--这正是前 15 章分层的回报。

## 常见陷阱与最佳实践

1. **别一上来就上"高级模式"**。80% 的场景，`chunk_size` 调对 + `similarity_top_k` 调对 + 一个重排器就够好了。先建立 baseline，再逐个引入高级模式做 A/B。
2. **路由描述就是提示词**。RouterQueryEngine 选错路，九成是各引擎的 `description` 没把边界写清（同[第 14 章](/LlamaIndex/14-工具与Agent)工具描述的道理）。
3. **SubQuestion 拆题质量看模型**。弱模型会把问题拆歪，导致子答案拼不出整体；复杂拆题用强一档的模型。
4. **层级/引用模式必须配 docstore 持久化**。AutoMerging、Recursive 都依赖 docstore 里的父子关系，只存向量库不存 docstore 会在恢复时丢关系（见[第 7 章](/LlamaIndex/07-StorageContext存储与持久化)）。
5. **PropertyGraphIndex 的抽取成本**。建图 = 每个 chunk 过一次 LLM，大语料先小样本估算费用；实体类型 schema（`SchemaLLMPathExtractor`）能显著提升抽取质量。
6. **SentenceWindow 的窗口别开太大**。`window_size` 过大，多个命中节点的窗口大量重叠，等效于退回大块切分。
7. **混合检索记得去重与归一**。两路召回常有同一节点重复出现，融合前先按 `node.id_` 合并，否则排序失真。
8. **重排器是性价比之王**。本地 `bge-reranker` 之类的小模型就能显著提升精度，几乎任何流水线都值得先加重排再考虑更复杂的结构。

## 速查表

| 需求 | Python | TS |
|---|---|---|
| 多引擎智能路由 | `RouterQueryEngine(selector=..., query_engine_tools=[...])` | `RouterQueryEngine.fromDefaults({ queryEngineTools })` ✅ |
| 复合问题分解 | `SubQuestionQueryEngine.from_defaults(...)` | `SubQuestionQueryEngine.fromDefaults(...)`（基础版） |
| 小块检索大块上下文 | `RecursiveRetriever` + `NodeRelationship.PARENT` | ❌ 手工维护父子映射 |
| 层级自动合并 | `HierarchicalNodeParser` + `AutoMergingRetriever` | ❌ |
| 知识图谱索引 | `PropertyGraphIndex.from_documents(..., kg_extractors=[...])` | ❌ 可用 Neo4j + LangChain.js 替代 |
| 句子窗口 | `SentenceWindowNodeParser` + `MetadataReplacementNodePostProcessor` | ❌ 手动往 metadata 塞窗口文本 |
| 混合检索融合 | `QueryFusionRetriever([...], mode="reciprocal_rerank")` | ❌ 手写 RRF 融合 |
| 重排 | `SentenceTransformerRerank` / `LLMRerank` | ❌ 调 Cohere/Jina HTTP API |

## 小结

- 路由（Router）按问题类型选引擎，分解（SubQuestion）把复合问题分而治之--这两种 TS 都有对应实现；
- 递归检索、层级合并、句子窗口是"细粒度检索 + 粗粒度生成"的三种实现档位，全靠 Node 间关系或 metadata 撑起，**均仅 Python**；
- PropertyGraphIndex 用 LLM 建实体关系图解决多跳问题，代价是摄入成本，**仅 Python**；
- 生产级流水线 = 混合召回 + 融合 + 重排 + 紧凑合成，Python 有现成组件，TS 需要手工组装核心环节；
- 方法论比组件名重要：先 baseline，再逐环节升级验证，每一步都要能归因。

流水线搭好了，怎么知道它**好不好**？召回率多少、回答忠实度几何、每一步花了多少钱？--[下一章：可观测性与评估](/LlamaIndex/17-可观测性与评估)。
