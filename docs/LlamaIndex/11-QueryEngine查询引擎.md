# 第 11 章：QueryEngine：查询引擎

> [上一章](/LlamaIndex/10-NodePostprocessor后处理与重排)我们把检索结果"筛了一遍"，但到现在为止，检索和生成还是两截断开的管道。这一章讲 LlamaIndex 的核心门面--QueryEngine，它把 Retriever、NodePostprocessor、ResponseSynthesizer 拼成一条完整的流水线：问题进，答案出。

## 本章概述

用 JS 生态类比：**QueryEngine 就是一个 Express 路由 handler**。

你写 Express 的时候很少"手动调中间件"，而是 `app.get("/user", auth, parseQuery, handler)` --框架负责把一串中间件串起来，请求进来自动流过整条链。QueryEngine 一样：

```text
query ──> Retriever（捞节点）──> NodePostprocessors（筛/重排，可没有）──> ResponseSynthesizer（喂给 LLM 合成）──> Response
```

**一句话理解**：QueryEngine = Retriever + ResponseSynthesizer（+ 可选的 postprocessors）的组合体。它自己几乎不做"活"，只做"编排"。

## 11.1 最快的使用姿势：as_query_engine

第 6 章我们已经用过它了，这次把常用参数摆上台面：

### Python 版本

```python
from llama_index.core import VectorStoreIndex

query_engine = index.as_query_engine(
    similarity_top_k=5,        # 检索几个节点（默认只有 2，中文场景常调大）
    response_mode="compact",   # 响应合成策略（见 11.3）
    streaming=True,            # 开流式输出（见第 12 章）
)

response = query_engine.query("作者在大学里做了什么？")
print(response)
```

### TypeScript 版本

```typescript
import { getResponseSynthesizer, responseModeSchema } from "llamaindex";

const queryEngine = index.asQueryEngine({
  similarityTopK: 5,   // 驼峰命名，其余参数语义一致
  responseMode: responseModeSchema.Enum.compact,
});

// 注意：TS 的查询结果不是字符串，是 { message, sourceNodes } 结构
const { message, sourceNodes } = await queryEngine.query({
  query: "作者在大学里做了什么？",
});
console.log(message.content);
```

两个语言差异：

1. **返回值形态**：Python 返回 `Response` 对象（可 `print`、可 `.response` 取文本）；TS 返回 `{ message, sourceNodes }`，正文在 `message.content`；
2. **response_mode 的拼写**：TS 的枚举值是 `"tree_summary"`，Python 是 `"tree_summarize"`--同一个东西两套拼法，踩过一次就记住了。

`as_query_engine` 传的参数其实会被"转发"给内部的 Retriever 和 Synthesizer--相当于 Express 里给整条中间件链统一传配置。想拆开精细控制？看下一节。

## 11.2 手动组装：RetrieverQueryEngine

快捷方式不够用的时候（比如"检索器用 A 索引、筛选用 B 规则"），可以像搭中间件链一样手动组装：

### Python 版本

```python
from llama_index.core import VectorStoreIndex, get_response_synthesizer
from llama_index.core.retrievers import VectorIndexRetriever
from llama_index.core.query_engine import RetrieverQueryEngine
from llama_index.core.postprocessor import SimilarityPostprocessor

# 1. 检索器：只管捞节点
retriever = VectorIndexRetriever(index=index, similarity_top_k=10)

# 2. 响应合成器：只管把节点变成答案
response_synthesizer = get_response_synthesizer(response_mode="compact")

# 3. 组装：中间可以夹任意多个 postprocessor
query_engine = RetrieverQueryEngine(
    retriever=retriever,
    response_synthesizer=response_synthesizer,
    node_postprocessors=[SimilarityPostprocessor(similarity_cutoff=0.7)],
)

response = query_engine.query("作者在大学里做了什么？")
```

### TypeScript 版本

```typescript
import { getResponseSynthesizer } from "llamaindex";

// TS 同样支持三件套手动组装，注意是 asQueryEngine 的选项而非独立类
const retriever = index.asRetriever({ similarityTopK: 10 });
const responseSynthesizer = getResponseSynthesizer("compact");

const queryEngine = index.asQueryEngine({
  retriever,
  responseSynthesizer,
  // nodePostprocessors: [new SimilarityPostprocessor({ similarityCutoff: 0.7 })],
});

const { message } = await queryEngine.query({ query: "作者在大学里做了什么？" });
```

结构对齐一下：

| 流水线环节 | Python | TS |
|---|---|---|
| 检索 | `VectorIndexRetriever(index=, similarity_top_k=)` | `index.asRetriever({ similarityTopK })` |
| 合成 | `get_response_synthesizer(response_mode=)` | `getResponseSynthesizer("compact")` |
| 组装 | `RetrieverQueryEngine(...)` 类 | `index.asQueryEngine({...})` 选项 |

这就像 Express 里你可以 `app.get()` 一把梭，也可以 `router.use()` 一层层挂--接口不同，链路本质相同。第 10 章讲的重排器（Rerank）就是在 `node_postprocessors` 这个位置插进去的。

## 11.3 response_mode：合成的五种姿势

ResponseSynthesizer 拿到一堆节点后，怎么喂给 LLM？这就是 `response_mode` 决定的事。先看全表（Python 视角）：

| 模式 | 工作方式 | LLM 调用次数 | 适合场景 |
|---|---|---|---|
| `refine` | 逐个节点"滚动修正"答案 | ≈ 节点数 | 答案需要逐段精修 |
| `compact`（默认） | 先把节点拼紧塞满 context，再走 refine | 通常 1~3 次 | **大多数场景首选** |
| `tree_summarize` | 两两合并成摘要树，自底向上归并 | ≈ 节点数（可并行） | 长文档全局总结 |
| `simple_summarize` | 全部塞进一个 prompt，一次出答案 | 1 次 | 节点少、求快 |
| `no_text` | 只检索不合成，直接返回节点 | 0 次 | 只要上下文不要答案 |
| `accumulate` | 对每个节点单独生成，结果用分隔符拼接 | ≈ 节点数 | 逐条提取/打标 |
| `compact_accumulate` | accumulate 的压缩版 | 1~3 次一批 | 同上，节点多时 |

```python
# Python：一行切换合成策略
qe = index.as_query_engine(response_mode="tree_summarize")
```

```typescript
// TypeScript：注意枚举拼写是 tree_summary（没有 r）
import { responseModeSchema } from "llamaindex";

const qe = index.asQueryEngine({
  responseMode: responseModeSchema.Enum.tree_summary,
});
```

> ⚠️ **仅 Python 支持**：TS 的 `responseMode` 只支持 `"simple" | "compact" | "refine" | "tree_summary"` 四种。`no_text`、`accumulate`、`compact_accumulate` 没有 TS 对应实现。TS 替代方案：`no_text` → 直接用 `index.asRetriever()` 拿节点（本来就更纯粹）；`accumulate` → 手动遍历节点，对每个节点单独调 `Settings.llm.chat()` 再拼结果。

**经验法则**：默认 `compact` 起步；要"全局总结"换 `tree_summarize`；要"逐条处理"换 `accumulate`。各模式的 token 消耗与效果深对比放在[第 12 章](/LlamaIndex/12-响应合成与流式输出)展开。

## 11.4 source_nodes：引用溯源

RAG 应用的信任问题全靠它：答案是从哪些片段生成的？

### Python 版本

```python
response = query_engine.query("作者在大学里做了什么？")

print(response)                    # 答案正文
print(response.source_nodes)       # 来源节点列表（NodeWithScore）

for node in response.source_nodes:
    print(node.score)              # 相似度分数
    print(node.metadata)           # 文件名、页码等元数据
    print(node.get_content())      # 命中的原文片段
```

### TypeScript 版本

```typescript
const { message, sourceNodes } = await queryEngine.query({
  query: "作者在大学里做了什么？",
});

for (const { node, score } of sourceNodes) {
  console.log(score);        // 相似度分数
  console.log(node.metadata); // 元数据（文件名等）
  console.log(node.content);  // 原文片段
}
```

类比前端：`source_nodes` 就像接口响应里的 `_meta` 字段--正文是给用户看的，元信息是给你（和审计）看的。做"点击引用跳转原文"这类功能，全靠 `metadata` 里第 2 章埋的 `file_name`、`page` 等字段。

## 11.5 QueryBundle：查询本身的包装

传给 `query()` 的不只是字符串--LlamaIndex 内部会把它包装成 `QueryBundle`：

```python
from llama_index.core import QueryBundle

bundle = QueryBundle(
    query_str="什么是 RAG？",
    # 可选：给"用于检索的文本"和"用户原话"分开定制
    custom_embedding_strs=["什么是 RAG？检索增强生成"],
)

# 大多数接口既收 str 也收 QueryBundle
nodes = retriever.retrieve(bundle)
```

它的价值在于两个字段的解耦：

- `query_str`：展示给 LLM 的原话；
- `embedding`：预先算好的查询向量（传了就跳过重复 embedding 计算）；
- `custom_embedding_strs`：检索用的文本可以和原话不同--比如用户问了一嘴口语，检索时换成书面改写。

> ⚠️ **仅 Python 支持（完整版）**：TS 里查询参数就是一个字符串（或仅含 `query` 字段的简单对象），没有 `custom_embedding_strs` 这种细粒度控制。TS 想做"查询改写再检索"，在调用前自己改写字符串即可。

日常传字符串就行；只有做查询优化（HyDE、多查询改写，见[第 16 章](/LlamaIndex/16-高级RAG模式)）时才会显式构造 QueryBundle。

## 11.6 把引擎变成工具：QueryEngineTool 预告

QueryEngine 本身还能被"再包一层"，变成 Agent 手里的一个 Tool--这是第 14 章 Agentic RAG 的地基，这里先混个脸熟：

### Python 版本

```python
from llama_index.core.tools import QueryEngineTool, ToolMetadata

budget_tool = QueryEngineTool.from_defaults(
    query_engine=sf_budget_query_engine,   # 任意 QueryEngine 都行
    metadata=ToolMetadata(
        name="sf_budget_2023",
        description="回答旧金山 2023-2024 预算细节问题",
    ),
)
# 这个 tool 之后会交给 Agent 调度（见第 14 章）
```

### TypeScript 版本

```typescript
// TS 更省事：索引直接有 queryTool 快捷方法
const tools = [
  index.queryTool({
    metadata: {
      name: "sf_budget_2023",
      description: "回答旧金山 2023-2024 预算细节问题",
    },
    options: { similarityTopK: 10 },
  }),
];
```

`metadata.description` 是 Agent 判断"什么时候该用这个工具"的唯一依据，写清楚比什么都重要--就像 npm 包的 description，写得含糊就没人（没有 Agent）会用它。

## 常见陷阱与最佳实践

1. **默认 `similarity_top_k=2` 太小**。英文还行，中文信息密度高，答案经常"缺料"。起步给 3~6，配合第 10 章的重排器再往大了开。
2. **TS/Python 的 response_mode 拼写不一致**。Python 是 `tree_summarize`，TS 是 `tree_summary`，从一门语言迁移到另一门时这里是高频 typo 点。
3. **`refine` 模式是串行的**。每个节点一次 LLM 调用且后一个依赖前一个，10 个节点就是 10 次串行请求--延迟线性上涨。节点多用 `compact`，要总结用 `tree_summarize`（可并行）。
4. **别忽略 `source_nodes`**。上线前把它接到前端展示，用户对"AI 一本正经胡说"的容忍度会高很多--有出处的答案和没出处的答案是两种产品。
5. **快捷参数会被静默忽略**。手动组装 `RetrieverQueryEngine` 时，`as_query_engine` 那些快捷参数就不再生效了（你在构造函数里给什么就是什么），改了参数没效果先检查是不是改错了地方。
6. **`response_mode="no_text"` 时返回的不是文本**。此时 Response 里只有 `source_nodes` 可用，拿 `str(response)` 会得到空串，别误以为坏了。

## 速查表

| 需求 | Python | TS |
|---|---|---|
| 一问一答（默认） | `index.as_query_engine()` | `index.asQueryEngine()` |
| 调 Top-K | `as_query_engine(similarity_top_k=5)` | `asQueryEngine({ similarityTopK: 5 })` |
| 切换合成策略 | `response_mode="compact"` | `responseMode: responseModeSchema.Enum.compact` |
| 树状总结 | `response_mode="tree_summarize"` | `responseMode: "tree_summary"`（拼写不同！） |
| 只要节点不要答案 | `response_mode="no_text"` | ❌ 用 `index.asRetriever()` 替代 |
| 手动组装引擎 | `RetrieverQueryEngine(retriever, response_synthesizer, node_postprocessors)` | `asQueryEngine({ retriever, responseSynthesizer, nodePostprocessors })` |
| 引用溯源 | `response.source_nodes` | `sourceNodes`（解构自 query 返回值） |
| 查询包装 | `QueryBundle(query_str=, custom_embedding_strs=)` | ❌ 直接传字符串 |
| 包装成 Agent 工具 | `QueryEngineTool.from_defaults(query_engine, metadata)` | `index.queryTool({ metadata, options })` |

## 小结

- QueryEngine = Retriever + NodePostprocessor(s) + ResponseSynthesizer 的编排层，本身无状态、不做具体的活；
- `as_query_engine` 是快捷参数透传，`RetrieverQueryEngine` 是手动组装，能力等价、粒度不同；
- `response_mode` 决定节点怎么变成答案，Python 有 7 种、TS 只有 4 种，且 `tree_summarize`/`tree_summary` 拼写不同；
- `source_nodes` 是 RAG 溯源的抓手；`QueryBundle` 是查询优化的抓手（后者完整版仅 Python）；
- 任意 QueryEngine 都能包成 `QueryEngineTool` 交给 Agent--这是第 14 章的主角。

一问一答搞定了，但用户下一句"那后来呢？"它就懵了--多轮对话需要记忆和上下文改写。[下一章：响应合成与流式输出](/LlamaIndex/12-响应合成与流式输出)先把合成器内部和流式 API 讲透，再进 ChatEngine。
