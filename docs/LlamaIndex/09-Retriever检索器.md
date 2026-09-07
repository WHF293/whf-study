# 第 9 章：Retriever：检索器

> [上一章](/LlamaIndex/08-向量数据库集成)我们把向量搬进了专业的数据库，这一章研究"捞数据"本身。Retriever 是 LlamaIndex 检索体系的真正主角--QueryEngine 只不过是"Retriever 捞节点 + Synthesizer 写答案"的组合。理解了 Retriever，你就摸到了整条 RAG 流水线的腰眼。

## 本章概述

用 JS 生态类比：**Retriever 就像数据库的查询构建器（query builder）**。

- Knex / Prisma 的 query builder 把"我要什么数据"表达成一个可组合对象，最后翻译成 SQL；
- Retriever 把"给我和 query 相关的节点"表达成统一的 `retrieve()` 接口，背后可以是向量检索、BM25、路由、融合、递归……实现随便换，调用方无感。

**一句话理解**：Retriever = 输入一个 query 字符串，输出一组 `NodeWithScore`（节点 + 相关度分数），不碰 LLM、不做生成。它是纯检索层的可插拔组件。

```python
# 所有 Retriever 的统一契约
nodes: List[NodeWithScore] = retriever.retrieve("query 字符串")
# NodeWithScore = node(节点本身) + score(相关度分数，越高越相关)
```

## 9.1 最基础的用法：similarity_top_k

第 6 章已经露过脸的 `as_retriever()`，其实就是把索引包成了 `VectorIndexRetriever`：

```python
from llama_index.core import VectorStoreIndex
from llama_index.core.retrievers import VectorIndexRetriever

# 方式一：从索引拿（等价于方式二）
retriever = index.as_retriever(similarity_top_k=5)

# 方式二：显式构造，可读性更好，参数更全
retriever = VectorIndexRetriever(
    index=index,
    similarity_top_k=5,      # 捞 Top-5
    # filters=...,           # metadata 过滤（见第 8 章）
)

nodes = retriever.retrieve("作者在大学里做了什么？")
for n in nodes:
    print(round(n.score or 0, 3), n.node.text[:50])
```

```typescript
import { VectorIndexRetriever } from "llamaindex";

// TS 里通常还是走 asRetriever，配置参数是驼峰
const retriever = index.asRetriever({ similarityTopK: 5 });

// 注意：TS 的 retrieve 接收对象参数，且是异步的！
const nodes = await retriever.retrieve({ query: "作者在大学里做了什么？" });
for (const n of nodes) {
  console.log(n.score?.toFixed(3), n.node.toJSON().text?.slice(0, 50));
}
```

`similarity_top_k` 的调法：值小（2~3）省 token 但容易漏；值大（8~10）召回全但后面要靠重排（[第 10 章](/LlamaIndex/10-NodePostprocessor后处理与重排)）把噪声压下去。经典套路是 **"宽进严出"：检索 top_k=10，重排后取 top 2~3**。

### SummaryIndex 的检索器

`SummaryIndexRetriever` 走另一个极端--返回**全部**节点，因为 SummaryIndex 的语义就是"从头读到尾做总结"：

```python
from llama_index.core import SummaryIndex

summary_retriever = SummaryIndex.from_documents(documents).as_retriever()
print(len(summary_retriever.retrieve("随便什么 query")))
# 输出 = 节点总数，query 只是个形式
```

## 9.2 RouterRetriever：先选路，再检索

当你有多个索引（比如"产品文档索引"和"内部 wiki 索引"），RouterRetriever 让 LLM 先判断该走哪条路。它复用了 Agent 章节会讲的 Tool + Selector 抽象：

```python
from llama_index.core.retrievers import RouterRetriever
from llama_index.core.tools import RetrieverTool
from llama_index.core.selectors import LLMSingleSelector

wiki_tool = RetrieverTool.from_defaults(
    retriever=wiki_index.as_retriever(),
    description="公司内部 wiki，适合查团队流程、制度、历史决策",
)
docs_tool = RetrieverTool.from_defaults(
    retriever=docs_index.as_retriever(),
    description="产品 API 文档，适合查接口参数、配置项",
)

router_retriever = RouterRetriever.from_defaults(
    retriever_tools=[wiki_tool, docs_tool],
    selector=LLMSingleSelector.from_defaults(),  # 也可以换 PydanticSingleSelector
    # select_multi=True,  # 允许多路同选
)
nodes = router_retriever.retrieve("报销流程是什么？")  # 会路由到 wiki
```

> ⚠️ **仅 Python 支持**：TS 版没有 `RouterRetriever` 和 `RetrieverTool` 这套"检索器当工具"的封装。TS 的替代方案：用 TS 版 Agent/Workflow 自己写一步"先让 LLM 选数据源，再调对应 retriever"的编排逻辑；或者干脆在应用层用 if/else + 元信息判断，不硬上 LLM 路由。

## 9.3 QueryFusionRetriever：混合检索 + 查询改写

这是 Python 检索体系里的明星组件，做两件事：

1. **查询改写**：让 LLM 把一个 query 扩写成 N 个变体（`num_queries=4` 表示原句 + 3 个变体），全部拿去检索；
2. **结果融合**：把多个 retriever（或多个变体查询）的结果用 **RRF（Reciprocal Rank Fusion）** 或相对分数加权合并成一份排序。

最经典的组合是**向量 + BM25 混合检索**--向量管"语义相近"，BM25 管"字面命中"，专治专业术语和人名这类 embedding 容易漏的查询：

```python
# pip install llama-index-retrievers-bm25
from llama_index.core.retrievers import QueryFusionRetriever, BM25Retriever

# 1. BM25 检索器直接吃 docstore 里的节点（本地算法，无需服务）
bm25_retriever = BM25Retriever.from_defaults(
    docstore=index.docstore,
    similarity_top_k=5,
)

# 2. 融合：向量 + BM25，RRF 合并
fusion_retriever = QueryFusionRetriever(
    [index.as_retriever(similarity_top_k=5), bm25_retriever],
    similarity_top_k=5,
    num_queries=4,              # 设为 1 可关闭查询改写
    mode="reciprocal_rerank",   # 融合模式，还有 "relative_score" / "simple"
    # retriever_weights=[0.6, 0.4],  # relative_score 模式下可加权
    use_async=True,
    verbose=True,               # 打印 LLM 生成的变体 query，调试神器
)

nodes = fusion_retriever.retrieve("K8s 的 NodeAffinity 怎么配？")
```

> ⚠️ **仅 Python 支持**：TS 版没有 `QueryFusionRetriever`（没有查询改写、没有 RRF 融合）。TS 的部分替代方案：
>
> 1. **混合检索走托管服务**：支持 hybrid 的向量库集成（如 Azure AI Search）可以在 `query` 时传 `mode: VectorStoreQueryMode.HYBRID`，在库内部完成向量 + 关键词融合；
> 2. **查询改写自己写**：检索前手动让 LLM 生成 2~3 个变体 query，分别 `retrieve` 后自己按 rank 融合（RRF 公式十几行就能实现）。

### BM25 的语言差异

```python
# Python：rank-bm25 + PyStemmer 本地实现，支持指定语言分词
BM25Retriever.from_defaults(docstore=index.docstore, language="english")
# 中文场景需要自备分词：把分词函数接到 stemmer/tokenizer 参数上
```

> ⚠️ **TS 端 BM25 支持有限**：TS 仓库有 `Bm25Retriever` 实现与示例，但功能远比 Python 简--没有多语言 stemmer、没有 metadata 过滤参数，本质是内存里的纯 JS 实现，适合小语料演示。生产级 BM25（尤其中文）建议：Python 端用 `llama-index-retrievers-bm25`，TS 端改用 Elasticsearch/OpenSearch 的关键词检索，或在向量库侧找 hybrid 能力。

## 9.4 AutoMergingRetriever：层级检索（小片段召回，大片段喂模型）

回忆[第 4 章](/LlamaIndex/04-文本切分NodeParser与Transformations)的 `HierarchicalNodeParser`：它把文档切成 2048/512/128 三层父子层级。`AutoMergingRetriever` 的玩法是--**用最小的 128 字节片段去匹配（匹配精度高），但如果某父节点下超过一半子节点都被命中，就"合并"上浮成整个父节点喂给 LLM（上下文完整）**：

```python
from llama_index.core.node_parser import HierarchicalNodeParser, get_leaf_nodes
from llama_index.core import VectorStoreIndex, StorageContext
from llama_index.core.retrievers import AutoMergingRetriever

# 1. 切出层级节点，并在 docstore 里登记父子关系
parser = HierarchicalNodeParser.from_defaults(chunk_sizes=[2048, 512, 128])
nodes = parser.get_nodes_from_documents(documents)
leaf_nodes = get_leaf_nodes(nodes)
storage_context = StorageContext.from_defaults(docstore=SimpleDocumentStore())
storage_context.docstore.add_documents(nodes)

# 2. 只用叶子节点建索引（只有叶子会被向量化）
index = VectorStoreIndex(leaf_nodes, storage_context=storage_context)

# 3. 包一层 AutoMergingRetriever
retriever = AutoMergingRetriever(
    index.as_retriever(similarity_top_k=6),
    storage_context=storage_context,
    # simple_ratio_thresh=0.5,  # 命中子节点比例超过该值时上浮父节点
)
```

这是"小 chunk 检索准"和"大 chunk 上下文全"这对矛盾的官方解法，效果在长报告类语料上非常显著。

> ⚠️ **仅 Python 支持**：TS 版没有 `HierarchicalNodeParser`，也没有 `AutoMergingRetriever`。TS 的替代思路是"土法层级"：自己按章节切两层 chunk，检索命中子块后手动把父块（或固定窗口邻居）拼进上下文--本质是 Sentence-Window 检索的手工版。或者考虑 `@llamaindex/workflow` 里编排这个逻辑。

## 9.5 RecursiveRetriever：跟着"引用"往下挖

`RecursiveRetriever` 处理的是 `IndexNode`--一种"内容是另一个索引/检索器/查询引擎引用"的特殊节点。检索到 IndexNode 时，它会**递归地进入被引用的检索器继续挖**，把结果摊平返回。典型用途：文本块里嵌着"见表格 3"的引用，把表格做成子索引挂上去；或做"子问题 -> 各自索引"的多跳检索。

```python
from llama_index.core.retrievers import RecursiveRetriever
from llama_index.core.schema import IndexNode

# 把"指向另一个检索器"包装成 IndexNode（identifier 指向 retriever_map 的 key）
index_node = IndexNode(
    text="年度销售数据（详细数据见子索引）",
    index_id="sales_sub_index",
)

retriever = RecursiveRetriever(
    "root",
    retriever_map={
        "root": top_index.as_retriever(),       # 顶层检索
        "sales_sub_index": sales_index.as_retriever(),  # 被引用的子检索
    },
    # query_map={...},  # 给各 IndexNode 预设查询词（可选）
)

# 命中 index_node 时会自动进入 sales_sub_index 继续检索
nodes = retriever.retrieve("今年卖得最好的产品是什么？")
```

> ⚠️ **仅 Python 支持**：TS 版没有 `RecursiveRetriever` / `IndexNode` 这套递归引用机制。TS 替代方案：在应用层用 Agent 工具调用模拟--把子检索器注册成工具，让 LLM 决定何时"下钻"；或者干脆做两阶段检索（先顶层、拿 metadata 再查子索引）。

## 9.6 自定义 Retriever：继承 BaseRetriever

当内置的都不满足时（比如从公司内部搜索 API 捞数据、做多路召回的自定义合并），实现自己的 Retriever 非常简单。**契约只有一条：给定 query，返回 `NodeWithScore[]`**。

```python
from llama_index.core.retrievers import BaseRetriever
from llama_index.core.schema import NodeWithScore, QueryType, TextNode
from llama_index.core import QueryBundle

class MySearchApiRetriever(BaseRetriever):
    """把公司内部搜索 API 包成 LlamaIndex Retriever"""

    def __init__(self, api_client, top_k: int = 5):
        super().__init__()
        self._api = api_client
        self._top_k = top_k

    def _retrieve(self, query: QueryType) -> list[NodeWithScore]:
        # QueryBundle 或 str 都可能进来，统一转成字符串
        query_str = (
            query.query_str if isinstance(query, QueryBundle) else str(query)
        )
        hits = self._api.search(query_str, limit=self._top_k)

        return [
            NodeWithScore(
                node=TextNode(
                    text=hit["content"],
                    metadata={"source": hit["url"]},  # 记录来源，方便溯源
                ),
                score=hit["relevance"],               # 分数决定排序
            )
            for hit in hits
        ]

# 用法与内置检索器完全一致：可以直接塞进 RetrieverQueryEngine
my_retriever = MySearchApiRetriever(api_client, top_k=5)
```

```typescript
import {
  BaseRetriever,
  NodeWithScore,
  TextNode,
  type QueryType,
} from "llamaindex";

class MySearchApiRetriever extends BaseRetriever {
  private apiClient: ApiClient;
  private topK: number;

  constructor(apiClient: ApiClient, topK = 5) {
    super();
    this.apiClient = apiClient;
    this.topK = topK;
  }

  // TS 的契约方法叫 retrieve（不是 _retrieve），且必须返回 Promise
  async retrieve(params: QueryType): Promise<NodeWithScore[]> {
    const query =
      typeof params === "string" ? params : params.query; // QueryType 是 string | Query
    const hits = await this.apiClient.search(query, this.topK);

    return hits.map(
      (hit) =>
        new NodeWithScore({
          node: new TextNode({
            text: hit.content,
            metadata: { source: hit.url },
          }),
          score: hit.relevance,
        }),
    );
  }
}

// 同样可以直接组装查询引擎
const queryEngine = new RetrieverQueryEngine(new MySearchApiRetriever(api));
```

两个语言的关键差异：Python 覆写 `_retrieve`（下划线私有方法，公开的 `retrieve` 负责回调/统计等切面）；TS 直接覆写异步的 `retrieve`。

## 常见陷阱与最佳实践

1. **不要在 Retriever 里调 LLM 做生成**。Retriever 的职责边界是"纯检索"，混入生成会让它没法被 QueryEngine 正确编排（QueryFusionRetriever 的查询改写是少数例外，因为改写结果仍交给检索）。
2. **score 不可跨 retriever 比较**。余弦相似度（0~1）和 BM25 分数（可 >1）量纲不同，多路结果直接按 score 排序是错的--要么用 RRF 只看排名，要么归一化后再融合。
3. **TS 忘记 `await retrieve`**。TS 的 `retrieve({ query })` 返回 Promise，且参数是对象不是字符串，两个坑经常一起踩。
4. **`similarity_top_k` 不是越大越好**。top_k=20 时低相关节点会稀释 LLM 注意力还白烧 token。宽进严出（检索多、重排少）才是正解。
5. **BM25 中文要处理分词**。Python 的 `BM25Retriever` 默认英文分词，中文直接用会把整句当一个 token，检索效果归零--接入 jieba 之类的分词器或改用向量库 hybrid。
6. **RouterRetriever 的 description 写不好，路由就瞎**。工具描述是 LLM 选路的唯一依据，要写"什么问题该来找我"而不是"我是 wiki 检索器"。
7. **自定义 Retriever 记得填 metadata**。来源、时间戳这些字段是后续溯源和过滤（第 8 章）的原料。

## 速查表

| 需求 | Python | TS |
|---|---|---|
| 基础向量检索 | `index.as_retriever(similarity_top_k=5)` | `index.asRetriever({ similarityTopK: 5 })` |
| 显式构造 | `VectorIndexRetriever(index=..., ...)` | `index.asRetriever(...)` |
| 全量节点（总结） | `SummaryIndex.as_retriever()` | `SummaryIndex` 的 `asRetriever()` |
| LLM 选路多索引 | `RouterRetriever.from_defaults(retriever_tools=...)` | ❌ 用 Agent/Workflow 编排替代 |
| 混合检索 + 查询改写 | `QueryFusionRetriever([...], num_queries=4)` | ❌ 托管库 HYBRID 模式 / 手写变体+RRF |
| BM25 本地检索 | `BM25Retriever.from_defaults(docstore=...)` | ⚠️ 有简版 Bm25Retriever，能力有限 |
| 层级自动合并 | `AutoMergingRetriever` + HierarchicalNodeParser | ❌ 手工两级检索替代 |
| 递归引用下钻 | `RecursiveRetriever` + `IndexNode` | ❌ Agent 工具 / 两阶段检索替代 |
| 自定义检索器 | 继承 `BaseRetriever` 覆写 `_retrieve` | 继承 `BaseRetriever` 覆写 `async retrieve` |

## 小结

- Retriever 是纯检索层的统一抽象：query 进，`NodeWithScore[]` 出，实现可插拔；
- `similarity_top_k` 是第一个要调的旋钮，进阶玩法是"宽进严出"配重排；
- Python 的检索器军火库非常豪华：Router（选路）、Fusion（混合+改写）、AutoMerging（层级）、Recursive（递归）；TS 覆盖了基础向量/总结检索，高级形态基本都要自己编排；
- 自定义 Retriever 的契约极简，双语言都只要实现一个方法，这是把 LlamaIndex 接进现有搜索体系的最佳切入点。

捞上来的节点还带着泥沙--分数低的、跑题的、太长的都有。[下一章：NodePostprocessor 后处理与重排](/LlamaIndex/10-NodePostprocessor后处理与重排)，教你怎么把这一筐节点再筛一遍。
