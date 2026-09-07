# 第 2 章：Document 与 Node 数据模型

> [上一章](/LlamaIndex/01-初识LlamaIndex与环境搭建)我们跑通了最小 RAG，但 `load_data()` 吐出来的 `documents` 和索引里的 `nodes` 到底是什么？这一章讲 LlamaIndex 数据层最底层的两个抽象：`Document` 与 `TextNode`。理解了它们，后面所有的 Reader、NodeParser、Retriever 都只是在这两个对象上做变换。

## 本章概述

用 JS 生态类比：**Document ≈ 一个 JSON 文档对象，Node ≈ 数据库里的一行**。

- `Document`：原始数据的"容器"--一大段文本 + 一包 metadata（文件名、日期、分类……）。它只是运输包装，**本身不直接参与检索**；
- `TextNode`：切分后的**最小检索单元**--带着自己的一份 metadata 副本，被 embedding、被索引、被检索、最后喂给 LLM 的都是它；
- `NodeWithScore`：检索结果的包装--Node + 相似度分数，类比 `{ row, score }` 的查询结果行。

**一句话理解**：Document 是"进货时的整箱货"，Node 是"上架后的单个 SKU"。RAG 流水线做的就是"拆箱上架"。

```text
Document("整篇年报.pdf")  --NodeParser 切分-->  TextNode x N（每段一片）
                                                    |
检索 --> NodeWithScore(node=TextNode, score=0.83) --> 喂给 LLM
```

## 2.1 Document：数据容器

```python
# Python
from llama_index.core import Document

doc = Document(
    text="2025 年第三季度，公司营收同比增长 23%……",  # 正文
    metadata={                                          # 附加信息，随文档进入流水线
        "file_name": "report_q3.pdf",
        "category": "finance",
        "year": 2025,
    },
    id_="report-q3",  # 自定义文档 id（不设则自动生成 UUID）
)

print(doc.id_)                # report-q3
print(doc.metadata["category"])  # finance
print(doc.get_content())      # 正文文本
```

```typescript
// TypeScript
import { Document } from "llamaindex";

const doc = new Document({
  text: "2025 年第三季度，公司营收同比增长 23%……",
  metadata: {
    file_name: "report_q3.pdf",
    category: "finance",
    year: 2025,
  },
  id_: "report-q3", // TS 同样用 id_（历史命名），也可以省略让框架生成 UUID
});

console.log(doc.id_);
console.log(doc.metadata.category);
console.log(doc.text);
```

注意一个命名"坑"：两边的自定义 id 参数都叫 `id_`（带下划线），因为 `id` 在内部实现里被占用了。前端同学可能会皱眉，但记住就好。

## 2.2 TextNode：最小检索单元

直接手写 `TextNode` 完全合法--这是 LlamaIndex 官方推荐的入门方式之一（跳过 Reader 和切分器，先理解数据结构）：

```python
# Python
from llama_index.core.schema import TextNode

nodes = [
    TextNode(
        text="《肖申克的救赎》讲述了友谊与希望。",
        metadata={"author": "Stephen King", "theme": "Friendship"},
    ),
    TextNode(
        text="《教父》以黑手党家族为主线。",
        metadata={"director": "Coppola", "theme": "Mafia"},
    ),
]

# Document 可以手动"升级"为 Node：直接把 Document 传给切分器，
# 或用 text + metadata 现场构造（Document 是 TextNode 的子类！）
```

```typescript
// TypeScript
import { TextNode } from "llamaindex";

const nodes = [
  new TextNode({
    text: "《肖申克的救赎》讲述了友谊与希望。",
    metadata: { author: "Stephen King", theme: "Friendship" },
  }),
  new TextNode({
    text: "《教父》以黑手党家族为主线。",
    metadata: { director: "Coppola", theme: "Mafia" },
  }),
];
```

一个重要的继承关系：**`Document` 是 `TextNode` 的子类**（Python 里 `class Document(TextNode)`）。所以 Document 也能被索引，只是生产中几乎总会先切分成小 Node 再入库--没人把整个集装箱塞进检索货架。

## 2.3 NodeWithScore：检索结果的形态

检索器（第 9 章）返回的不是裸 Node，而是带分数的包装：

```python
# Python
from llama_index.core.schema import NodeWithScore

# 手动包装（框架内部检索时就是干这个）
wrapped = NodeWithScore(node=nodes[0], score=0.92)
print(wrapped.score)                       # 0.92
print(wrapped.node.text)                   # 节点正文
print(wrapped.node.metadata["theme"])      # Friendship
print(wrapped.get_content(metadata_mode="none"))  # 只要正文
```

```typescript
// TypeScript
import { NodeWithScore } from "llamaindex";

const wrapped = new NodeWithScore({ node: nodes[0], score: 0.92 });
console.log(wrapped.score);
console.log(wrapped.node.text);
```

类比 MongoDB：`Node` 是 collection 里的一行 document，`NodeWithScore` 是带相似度评分的查询命中行--和 `$meta: "textScore"` 的返回形态如出一辙。

## 2.4 MetadataMode：控制"谁能看到什么"

metadata 有个微妙的问题：**喂给 embedding 模型的文本和喂给 LLM 的文本，不一定该包含同一批 metadata**。比如 `file_name` 对 embedding 没用（反而污染向量），但 `category: finance` 这种标签对两个都有价值。

`get_content(metadata_mode=...)` 决定拼接结果，四个值：

| 模式 | 含义 |
|---|---|
| `ALL` | 所有 metadata 都拼进去 |
| `NONE` | 只返回纯正文 |
| `EMBED` | 拼上 metadata，但**剔除** `excluded_embed_metadata_keys` 里列的键 |
| `LLM` | 拼上 metadata，但**剔除** `excluded_llm_metadata_keys` 里列的键 |

```python
# Python
from llama_index.core import Document
from llama_index.core.schema import MetadataMode

document = Document(
    text="这是一份季度财报摘要",
    metadata={
        "file_name": "secret_internal.txt",  # 内部文件名，不想给 LLM 看
        "category": "finance",               # 分类标签，两边都有用
    },
    excluded_llm_metadata_keys=["file_name"],   # LLM 看不到 file_name
    excluded_embed_metadata_keys=[],            # embedding 全都要
)

# 拼接模板也能自定义（默认是 "key: value" 逐行拼接）
print(document.get_content(metadata_mode=MetadataMode.LLM))
# category: finance
# 这是一份季度财报摘要
```

```typescript
// TypeScript
import { Document, MetadataMode } from "llamaindex";

const document = new Document({
  text: "这是一份季度财报摘要",
  metadata: {
    file_name: "secret_internal.txt",
    category: "finance",
  },
  excludedLlmMetadataKeys: ["file_name"], // TS 是 camelCase
});

console.log(document.getContent(MetadataMode.LLM));
// 拼接结果：category: finance\n这是一份季度财报摘要
```

记住默认行为：**不做任何配置时，所有 metadata 会同时进入 embedding 文本和 LLM 文本**。而 `SimpleDirectoryReader` 这类 Reader 会自动给文档打上 `file_name`、`creation_date`、`last_modified_date` 等一串元数据--这些对 embedding 通常是噪音，实践中经常成批排除（第 3 章会看到官方示例就是这么干的）。

## 2.5 Metadata 过滤：检索层的"WHERE 子句"

metadata 不只是提示词佐料，还能当**检索过滤条件**--这就是类比 MongoDB query filter 的地方。给 Node 打上结构化标签，检索时先按标签筛再算相似度：

```python
# Python：构造带过滤的检索器
from llama_index.core import VectorStoreIndex
from llama_index.core.schema import TextNode

nodes = [
    TextNode(text="小明家的狗是棕色的", metadata={"color": "brown", "pet": "dog"}),
    TextNode(text="小红家的狗是红色的", metadata={"color": "red", "pet": "dog"}),
]

index = VectorStoreIndex(nodes)

from llama_index.core.vector_stores import (
    MetadataFilters,
    MetadataFilter,
    FilterOperator,
)

filters = MetadataFilters(
    filters=[
        MetadataFilter(key="color", value="red", operator=FilterOperator.EQ),
    ]
)

retriever = index.as_retriever(filters=filters)
results = retriever.retrieve("家里的狗是什么颜色？")
for r in results:
    print(r.score, r.node.text)  # 只会命中"红色"那条
```

```typescript
// TypeScript：查询引擎层面用 preFilters
import { Document, VectorStoreIndex } from "llamaindex";

const docs = [
  new Document({
    text: "小明家的狗是棕色的",
    metadata: { color: "brown", pet: "dog" },
  }),
  new Document({
    text: "小红家的狗是红色的",
    metadata: { color: "red", pet: "dog" },
  }),
];

const index = await VectorStoreIndex.fromDocuments(docs);
const queryEngine = index.asQueryEngine({
  preFilters: {
    filters: [{ key: "color", value: "red", operator: "==" }],
  },
});
const response = await queryEngine.query({ query: "家里的狗是什么颜色？" });
```

两个细节：

1. **过滤发生在向量检索之前**（pre-filter）。默认内存索引在 Python 端是精确过滤；接外部向量库时，实际行为取决于该库支不支持 metadata filtering（第 8 章展开）；
2. TS 端操作符有两种写法：字符串 `"=="` / `">="`，或 `FilterOperator.EQ` 枚举，效果一致。

## 2.6 自定义 Node id：幂等入库的钥匙

Node 默认用随机 UUID 作 id，意味着**同一段内容插两次就是两条不同的数据**。想让入库幂等（类比数据库的主键 upsert），就显式指定 id：

```python
# Python
from llama_index.core.schema import TextNode

node = TextNode(
    text="这是稳定的片段",
    id_="doc1-chunk-0001",  # 自己设计有业务含义的 id 方案
)
```

```typescript
// TypeScript
import { TextNode } from "llamaindex";

const node = new TextNode({
  text: "这是稳定的片段",
  id_: "doc1-chunk-0001",
});
```

实用 id 方案示例：`${fileHash}-chunk-${index}`（文件内容 hash + 片段序号）--文件没变重跑就命中同一批 id，配合第 7 章的持久化可以做增量更新。Python 端 `SimpleDirectoryReader(filename_as_id=True)` 还能直接拿文件路径当 Document id，进而在 `index.refresh()` 时做 diff 式刷新（见[第 6 章](/LlamaIndex/06-索引结构VectorStoreIndex与朋友们)）。

> ⚠️ **仅 Python 支持（部分）**：基于 `ref_doc_id` 的 diff 式刷新（`index.refresh`）、按 doc id 删除节点等细粒度管理 API 只有 Python 有。TS 端自定义 `id_` 依然有价值（持久化后的增量 upsert、引用溯源），但"自动 diff"要自己在外层实现，或直接操作向量库的 upsert。

## 常见陷阱与最佳实践

1. **以为 metadata 自动参与过滤**。metadata 默认只是被拼进 embedding/LLM 文本；要当过滤条件用，必须显式传 `filters` / `preFilters`，且值最好是简单的字符串/数字（向量库对嵌套结构支持很差）。
2. **噪音 metadata 污染向量**。Reader 自动附带的 `creation_date`、`file_size` 之类对语义检索毫无帮助，还会稀释正文在向量中的权重。用 `excluded_embed_metadata_keys` 成批排除。
3. **敏感信息泄漏给 LLM**。内部文件名、用户 ID、权限标记这类"给系统看的"字段，记得加进 `excluded_llm_metadata_keys`，防止被提示词注入顺手摸走。
4. **忘记 `id_` 的下划线**。写 `id="xxx"` 不会报错但也不会生效（变成普通属性），最后默默生成随机 UUID，幂等失效。
5. **在 Node 上改 metadata 却指望已入库的向量同步**。metadata 在索引构建时就被复制进节点与向量库，事后改 `node.metadata` 不会自动同步--需要重建索引或调用向量库的更新接口。
6. **把超大字段塞进 metadata**。metadata 会被拼进 LLM 提示词（`MetadataMode.LLM` 下），塞一大段摘要进 metadata 等于每个切片都重复烧一遍 token。

## 速查表

| 需求 | Python | TS |
|---|---|---|
| 建文档容器 | `Document(text=..., metadata=...)` | `new Document({ text, metadata })` |
| 建检索单元 | `TextNode(text=..., metadata=...)` | `new TextNode({ text, metadata })` |
| 自定义 id | `id_="xxx"` | `id_: "xxx"` |
| 查看拼接文本 | `doc.get_content(metadata_mode=MetadataMode.LLM)` | `doc.getContent(MetadataMode.LLM)` |
| 排除 embedding 可见键 | `excluded_embed_metadata_keys=[...]` | `excludedEmbedMetadataKeys: [...]` |
| 排除 LLM 可见键 | `excluded_llm_metadata_keys=[...]` | `excludedLlmMetadataKeys: [...]` |
| 检索结果包装 | `NodeWithScore(node, score)` | `new NodeWithScore({ node, score })` |
| metadata 过滤 | `MetadataFilters(filters=[MetadataFilter(...)])` | `preFilters: { filters: [{ key, value, operator }] }` |
| diff 式刷新 | `index.refresh(ref_docs)` | ❌ 自行实现或操作向量库 |

## 小结

- `Document` 是容器（JSON 文档对象），`TextNode` 是最小检索单元（数据库行），`NodeWithScore` 是带分数的命中行；Document 继承自 TextNode；
- `MetadataMode` 四挡（`ALL`/`NONE`/`EMBED`/`LLM`）+ 两组排除键，精细控制 metadata 分别对 embedding 与 LLM 的可见性；
- metadata 既是提示词佐料也是结构化过滤条件（`MetadataFilters` ≈ MongoDB filter）；
- 自定义 `id_` 是幂等入库的钥匙，但基于它的自动 diff 刷新仅 Python 支持。

有了容器和单元，下一步就是把现实世界里五花八门的文件装进容器--[下一章：数据加载 Reader 全家桶](/LlamaIndex/03-数据加载Reader全家桶)，看 `SimpleDirectoryReader` 和 LlamaHub 上几百个连接器怎么用。
