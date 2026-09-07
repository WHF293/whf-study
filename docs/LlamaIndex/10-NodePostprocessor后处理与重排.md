# 第 10 章：NodePostprocessor：后处理与重排

> [上一章](/LlamaIndex/09-Retriever检索器)的 Retriever 捞回来一堆带分数的节点，但"捞到"不等于"捞得准"：可能有勉强及格的低分节点、跑题的关键词命中、或是又长又水的段落。这一章的 NodePostprocessor 站在检索和生成之间，负责"捞出后再筛一遍、排一遍、甚至剪一遍"。

## 本章概述

用 JS 生态类比：**NodePostprocessor 链就像 RxJS 的 `pipe` 操作符链，或者 Koa 的中间件洋葱圈**。

```typescript
// RxJS 的味道：
from(retriever.retrieve(query)).pipe(
  filter((n) => n.score > 0.7),   // ≈ SimilarityPostprocessor
  map((n) => trimLongNode(n)),     // ≈ SentenceEmbeddingOptimizer
  rerankWithLLM(),                 // ≈ LLMRerank
  take(3),                         // ≈ top_n
);
```

每个 postprocessor 都遵守同一个契约：**`NodeWithScore[]` 进，`NodeWithScore[]` 出**。它们在流水线里的位置是固定的：

```text
query --> Retriever --> [NodePostprocessor 链] --> ResponseSynthesizer --> answer
                          ↑ 本章：筛掉、重排、压缩
```

**一句话理解**：postprocessor = 检索之后、生成之前的纯函数序列，每个环节都可以独立插拔、组合、单独测试。

## 10.1 怎么接进流水线

两种用法：挂在 QueryEngine 上自动执行（生产用法），或手动调用（调试用法）。

```python
from llama_index.core.postprocessor import SimilarityPostprocessor

# 用法一：作为 as_query_engine 的参数，查询时自动过一遍
query_engine = index.as_query_engine(
    similarity_top_k=10,
    node_postprocessors=[
        SimilarityPostprocessor(similarity_cutoff=0.7),
    ],
)
response = query_engine.query("……")

# 用法二：手动调用（调试时看它到底滤掉了谁）
filtered = SimilarityPostprocessor(similarity_cutoff=0.7)._postprocess_nodes(
    nodes_with_scores, query_bundle=QueryBundle("……")
)
```

```typescript
import { SimilarityPostprocessor } from "llamaindex";

// 用法一：asQueryEngine 传 nodePostprocessors（注意驼峰）
const queryEngine = index.asQueryEngine({
  retriever: index.asRetriever({ similarityTopK: 10 }),
  nodePostprocessors: [new SimilarityPostprocessor({ similarityCutoff: 0.7 })],
});
const response = await queryEngine.query({ query: "……" });

// 用法二：手动调用，直接看到过滤前后对比
const filtered = await new SimilarityPostprocessor({
  similarityCutoff: 0.7,
}).postprocessNodes(nodesWithScore);
```

注意 TS 的 `postprocessNodes` 是异步方法，第二个可选参数是 query 字符串。

## 10.2 SimilarityPostprocessor：相似度阈值兜底

最便宜的后处理器--不调任何模型，纯比较 score，低于阈值的一律丢弃：

```python
from llama_index.core.postprocessor import SimilarityPostprocessor

postprocessor = SimilarityPostprocessor(similarity_cutoff=0.7)
```

```typescript
const postprocessor = new SimilarityPostprocessor({ similarityCutoff: 0.7 });
```

适合的场景：**语料库和问题域不匹配时的兜底**。比如你索引的是财报，用户偏要问天气--向量检索照样会返回"最不相关里相对最相关"的节点，LLM 拿到就会一本正经地胡说。阈值一卡，没有节点过线，模型自然回答"文档里没有"。

调参经验：OpenAI embedding 的余弦分数分布偏高（相关内容常在 0.75+），阈值 0.7 起步；不同 embedding 模型分布差异很大，先打印一批"相关/不相关"样本的分数再定。

## 10.3 KeywordNodePostprocessor：必含/排除关键词

```python
from llama_index.core.postprocessor import KeywordNodePostprocessor

postprocessor = KeywordNodePostprocessor(
    required_keywords=["报销", "差旅"],  # 节点内容必须包含（全部命中才保留）
    exclude_keywords=["作废", "已废止"],  # 命中任意一个就丢弃
    lang="zh",  # 关键词匹配基于 spaCy，需要 pip install spacy 和对应语言模型
)
```

> ⚠️ **仅 Python 支持**：`KeywordNodePostprocessor` 依赖 spaCy 做短语匹配，TS 版没有对应实现。TS 替代方案：自己写一个几行的过滤函数（`nodes.filter(n => required.every(k => n.node.text.includes(k)))`），或者封装成自定义 postprocessor（见 10.7）。

## 10.4 LLMRerank：让 LLM 当裁判

阈值和关键词都是"规则思维"。`LLMRerank` 走另一条路：把 query + 候选节点批量喂给 LLM，让它逐个判断相关度并重排序，只留 `top_n` 个。这就是"宽进严出"里的"严出"：

```python
from llama_index.core.postprocessor import LLMRerank

query_engine = index.as_query_engine(
    similarity_top_k=10,  # 宽进：检索 10 个
    node_postprocessors=[
        LLMRerank(
            choice_batch_size=5,  # 每批给 LLM 看 5 个节点，分两批
            top_n=2,              # 严出：只留最相关的 2 个
        ),
    ],
    response_mode="tree_summarize",
)
response = query_engine.query("作者在 Y Combinator 期间做了什么？")
```

`choice_batch_size` 控制单次 LLM 调用评估多少节点--候选多时分批评估，避免 prompt 超长。代价是每批一次 LLM 调用：10 个候选、批大小 5，就是 2 次额外请求。

> ⚠️ **仅 Python 支持**：TS 版没有 `LLMRerank`。TS 想要"LLM 当裁判"的重排，替代方案是自己实现：把候选节点编号拼进 prompt（"以下是候选片段，返回最相关的 N 个编号"），解析响应后重排 `NodeWithScore` 数组，包成自定义 postprocessor。更省事的路线是直接用 API 型重排服务，见下一节。

## 10.5 模型重排：CohereRerank 与朋友们

专用 rerank 模型（Cohere Rerank、Voyage、Jina 等）比 LLM 当裁判便宜且快，比纯向量分数准，是生产环境的主流选择。Python 端集成包一大把（`llama-index-postprocessor-cohere-rerank`、`llama-index-postprocessor-voyagererank`、bge-rerank 本地模型等），TS 端有 Cohere 和 MixedbreadAI 的官方封装：

```python
# pip install llama-index-postprocessor-cohere-rerank
from llama_index.postprocessor.cohere_rerank import CohereRerank

query_engine = index.as_query_engine(
    similarity_top_k=10,
    node_postprocessors=[CohereRerank(api_key=..., top_n=3)],
)
```

```typescript
// npm i llamaindex @llamaindex/cohere
import { CohereRerank } from "@llamaindex/cohere";

const retriever = index.asRetriever({ similarityTopK: 10 });
const nodePostprocessor = new CohereRerank({
  apiKey: process.env.COHERE_API_KEY!,
  topN: 4,
});

const queryEngine = index.asQueryEngine({
  retriever,
  nodePostprocessors: [nodePostprocessor],
});
const response = await queryEngine.query({ query: "作者在哪里长大？" });
```

> ⚠️ **仅 Python 支持（多数 rerank 集成）**：Python 有 Cohere / Voyage / Jina / bge-rerank（本地）/ MixedbreadAI 等十余种 rerank 集成；TS 官方封装目前主要是 `@llamaindex/cohere`（`CohereRerank`）和 MixedbreadAIReranker 等 API 型服务。TS 想用本地 rerank 模型，需要自己通过推理服务（Ollama/TEI）包一层。

## 10.6 SentenceEmbeddingOptimizer：剪掉节点里的废话

前面都是"整节点粒度"的取舍，这个更狠--**在句子粒度上裁剪每个节点的文本**：对节点里每个句子算与 query 的 embedding 相似度，只保留最相关的句子（及相邻句做上下文），显著缩短 prompt：

```python
from llama_index.core.postprocessor import SentenceEmbeddingOptimizer

query_engine = index.as_query_engine(
    similarity_top_k=5,
    node_postprocessors=[
        SentenceEmbeddingOptimizer(
            percentile_cutoff=0.5,   # 保留相似度前 50% 的句子
            # threshold_cutoff=0.7,  # 或：相似度绝对阈值（二选一）
            context_size=1,          # 保留命中句前后各 1 句当上下文
        ),
    ],
)
```

代价是每次查询多一次（批量的）embedding 调用；收益是上下文 token 可能砍掉一半以上，长节点收益尤其明显。

> ⚠️ **仅 Python 支持**：TS 版没有 `SentenceEmbeddingOptimizer`。TS 替代方案：自己在 retrieve 之后、生成之前做一次"按句切分 -> 逐句算 embedding -> 保留高分句"的裁剪，逻辑不复杂，可以封装成自定义 postprocessor。

## 10.7 组合多个 postprocessor 与自定义扩展

链式组合是常态，顺序有讲究--**先便宜后贵**：零成本的规则过滤（相似度/关键词）在前砍量，昂贵的模型重排在后精排：

```python
query_engine = index.as_query_engine(
    similarity_top_k=10,
    node_postprocessors=[
        SimilarityPostprocessor(similarity_cutoff=0.65),  # 1. 免费先砍一刀
        KeywordNodePostprocessor(exclude_keywords=["模板页"]),  # 2. 免费再砍
        CohereRerank(api_key=..., top_n=3),                # 3. 付费精排
    ],  # 顺序执行：上一步的输出是下一步的输入
)
```

自定义也很简单，Python 覆写 `_postprocess_nodes`，TS 覆写 `postprocessNodes`：

```python
from llama_index.core.postprocessor import BaseNodePostprocessor
from llama_index.core.schema import NodeWithScore, QueryBundle
from typing import List, Optional

class MinLengthPostprocessor(BaseNodePostprocessor):
    """丢弃正文太短的节点（比如切分残留的页眉页脚碎片）"""
    min_length: int = 50  # Pydantic 字段声明

    def _postprocess_nodes(
        self, nodes: List[NodeWithScore], query_bundle: Optional[QueryBundle]
    ) -> List[NodeWithScore]:
        return [n for n in nodes if len(n.node.get_content()) >= self.min_length]
```

```typescript
import {
  BaseNodePostprocessor,
  type NodeWithScore,
} from "llamaindex";

class MinLengthPostprocessor extends BaseNodePostprocessor {
  async postprocessNodes(
    nodes: NodeWithScore[],
    _query?: string,
  ): Promise<NodeWithScore[]> {
    return nodes.filter((n) => (n.node.content?.length ?? 0) >= 50);
  }
}
```

## 10.8 通过 node_scores 理解打分

调优的前提是"看见分数"。三种分数别混为一谈：

1. **retriever 的 score**（`NodeWithScore.score`）：向量相似度或 BM25 分，检索阶段产生；
2. **rerank 后的 score**：rerank 模型重算的分数，会覆盖或重排原值（比如 CohereRerank 输出 0~1 的相关度）；
3. **最终上下文顺序**：Synthesizer 拿到的是 postprocessor 链输出数组的顺序，不再看分数。

```python
# 调试三板斧：把每一环的分数打出来看看
nodes = retriever.retrieve("……")
print("检索后:", [(n.node.id_, round(n.score or 0, 3)) for n in nodes])

reranked = CohereRerank(api_key=...)._postprocess_nodes(
    nodes, QueryBundle("……")
)
print("重排后:", [(n.node.id_, round(n.score or 0, 3)) for n in reranked])
```

```typescript
const nodes = await retriever.retrieve({ query: "……" });
console.log(
  "检索后:",
  nodes.map((n) => [n.node.id, n.score?.toFixed(3)]),
);

const reranked = await new CohereRerank({ apiKey, topN: 3 }).postprocessNodes(
  nodes,
  "……",
);
console.log(
  "重排后:",
  reranked.map((n) => [n.node.id, n.score?.toFixed(3)]),
);
```

如果检索分数很高但答案还是不对，问题多半在切分或生成侧；如果分数普遍低迷，先怀疑 embedding 模型与语料的匹配度。

## 常见陷阱与最佳实践

1. **顺序错了白花钱**。把 CohereRerank 放在最前面，等于对一堆注定要被丢弃的节点付费精排。永远先免费规则、后付费模型。
2. **top_n 大于等于 top_k 等于没重排**。`similarityTopK: 5` + rerank `topN: 5` 只是换了个排序，token 一点没省。重排的意义就是"宽进严出"，top_k 至少是 top_n 的 2~3 倍。
3. **相似度阈值跨模型不可复用**。0.7 这个数字只在特定 embedding 模型的分数分布下有意义，换模型必须重新标定，别把阈值写死进配置文件注释里就不管了。
4. **LLMRerank 会放大延迟和成本**。每批节点一次 LLM 调用，放在用户交互链路上要评估 P99；交互式场景优先 API 型 rerank（Cohere 等），离线任务再用 LLMRerank。
5. **postprocessor 不是改节点内容的合法场所**（SentenceEmbeddingOptimizer 除外）。想改 metadata、合并节点，应该在摄入阶段（Transformations）处理，postprocessor 只做"筛与排"。
6. **TS 手动调用别忘 await**。`postprocessNodes` 返回 Promise，同步代码里直接用会拿到未过滤的全量节点，且不报错--比崩溃更难发现。
7. **KeywordNodePostprocessor 的 required 是 AND 语义**。`required_keywords=["a","b"]` 表示必须同时包含 a 和 b，想要 OR 语义要么拆成多个 postprocessor，要么自己写。

## 速查表

| 需求 | Python | TS |
|---|---|---|
| 相似度阈值过滤 | `SimilarityPostprocessor(similarity_cutoff=0.7)` | `new SimilarityPostprocessor({ similarityCutoff: 0.7 })` |
| 必含/排除关键词 | `KeywordNodePostprocessor(...)` | ❌ 手写 filter / 自定义 postprocessor |
| LLM 重排 | `LLMRerank(choice_batch_size=5, top_n=2)` | ❌ 自己拼 prompt 调 LLM 替代 |
| Cohere 重排 | `llama-index-postprocessor-cohere-rerank` | `@llamaindex/cohere` 的 `CohereRerank` |
| 更多 rerank 集成 | Voyage / Jina / bge（本地）等十余种 | ⚠️ 仅少数 API 型（Cohere、MixedbreadAI） |
| 句子级裁剪 | `SentenceEmbeddingOptimizer(percentile_cutoff=...)` | ❌ 手动逐句 embedding 裁剪替代 |
| 挂到查询引擎 | `as_query_engine(node_postprocessors=[...])` | `asQueryEngine({ nodePostprocessors: [...] })` |
| 手动调用（调试） | `processor._postprocess_nodes(nodes, qb)` | `await processor.postprocessNodes(nodes, query)` |
| 自定义后处理器 | 继承 `BaseNodePostprocessor` 覆写 `_postprocess_nodes` | 继承 `BaseNodePostprocessor` 覆写 `postprocessNodes` |

## 小结

- NodePostprocessor 是检索与生成之间的可插拔纯函数链：`NodeWithScore[]` 进、`NodeWithScore[]` 出；
- 阈值过滤和关键词是免费规则，rerank 模型和 LLMRerank 是付费精排，组合顺序"先便宜后贵"；
- 双语言能力差距明显：TS 官方只有 `SimilarityPostprocessor` 和少量 API 型 rerank（Cohere 等），关键词过滤、LLM 重排、句子裁剪都要自己补；
- 调优先看分数：打印每一环的 `node.score`，判断问题出在检索、重排还是生成。

到这里，检索、后处理两环都齐了，是时候把它们和响应合成组装成完整流水线了--[下一章：QueryEngine 查询引擎](/LlamaIndex/11-QueryEngine查询引擎)。
