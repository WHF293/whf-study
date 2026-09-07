# 第 5 章：Embedding 嵌入模型

> [上一章](/LlamaIndex/04-文本切分NodeParser与Transformations)我们把大文档切成了小 Node，但这些 Node 现在还只是纯文本--计算机并不知道"猫咪生病了"和"猫猫不舒服"是一个意思。这一章讲 LlamaIndex 的**嵌入层**：Embedding 模型怎么把文本变成向量，以及怎么配置、怎么批量、怎么算相似度。

## 本章概述

用前端生态类比：**embedding 就是给每段文本发一个"GPS 坐标"**。

- 想象一个巨大的语义空间，"猫"和"狗"的坐标挨得很近，"猫"和"递归"的坐标相距十万八千里；
- 每段文本被映射成一个固定长度的浮点数组（比如 1536 维），语义越相近，两个向量的夹角越小；
- 第 6 章要讲的向量检索，本质上就是"给定一个查询坐标，找出离它最近的 K 个文本坐标"--和地图 App 找附近餐厅是一回事。

**一句话理解**：embedding 模型 = `text -> number[]` 的纯函数，语义相近的文本映射到相近的坐标。它是 RAG 检索质量的隐形天花板--模型差，后面的索引和检索再花哨也白搭。

## 5.1 最基本的用法：OpenAIEmbedding

### Python 版本

```python
# pip install llama-index-embeddings-openai
import os
os.environ["OPENAI_API_KEY"] = "sk-..."

from llama_index.embeddings.openai import OpenAIEmbedding

embed_model = OpenAIEmbedding()  # 默认 text-embedding-ada-002

# 把一段文本变成向量
vec = embed_model.get_text_embedding("我想吃樱饼")
print(len(vec))   # 1536
print(vec[:5])    # [0.012, -0.038, ...] 一堆看不懂但很有意义的浮点数
```

### TypeScript 版本

```typescript
// npm i llamaindex @llamaindex/openai
import { OpenAIEmbedding } from "@llamaindex/openai";

const embedModel = new OpenAIEmbedding(); // 默认 text-embedding-ada-002

async function main() {
  const vec = await embedModel.getTextEmbedding("我想吃樱饼");
  console.log(vec.length); // 1536
  console.log(vec.slice(0, 5));
}
main();
```

注意：TS 端 embedding 调用是异步的（返回 `Promise<number[]>`），Python 是同步风格（内部已处理批量请求）。

## 5.2 embed_query vs embed_text：一对容易忽略的细节

嵌入接口有两个孪生方法，对应**两种不同用途**：

| 方法 | 用途 | Python | TS |
|---|---|---|---|
| 文档侧 | 摄入时嵌入被检索的文本 | `get_text_embedding` | `getTextEmbedding` |
| 查询侧 | 检索时嵌入用户 query | `get_query_embedding` | `getQueryEmbedding` |

为什么分开？因为**很多模型是非对称的**：文档和查询在训练时走不同的前缀/编码路径。最典型的是 BGE 系列--查询侧要加 `"query: "` 前缀（`query_prefix="query: "`），文档侧不用。用 OpenAI 的模型时两者结果相同，但**养成用对方法的习惯**，换本地模型时才不会莫名掉分。

```python
# Python
doc_vec = embed_model.get_text_embedding("LlamaIndex 是一个 RAG 框架")   # 摄入时
query_vec = embed_model.get_query_embedding("有什么好用的 RAG 框架？")     # 检索时
```

```typescript
// TypeScript
const docVec = await embedModel.getTextEmbedding("LlamaIndex 是一个 RAG 框架");
const queryVec = await embedModel.getQueryEmbedding("有什么好用的 RAG 框架？");
```

## 5.3 Settings.embed_model：全局配置

和 LLM 一样，embedding 模型挂到全局 `Settings` 上之后，`VectorStoreIndex.from_documents` 等高层 API 会自动用它，不用处处传参：

```python
# Python
from llama_index.core import Settings
from llama_index.embeddings.openai import OpenAIEmbedding

Settings.embed_model = OpenAIEmbedding(
    model="text-embedding-3-small",  # 比 ada-002 便宜、支持自定义维度
    dimensions=512,                  # ⚠️ 仅 text-embedding-3-* 支持降维
)
```

```typescript
// TypeScript
import { Settings } from "llamaindex";
import { OpenAIEmbedding } from "@llamaindex/openai";

Settings.embedModel = new OpenAIEmbedding({
  model: "text-embedding-3-small",
  dimensions: 512,
});
```

**自定义维度（dimensions）**是个实用技巧：`text-embedding-3-large` 默认 3072 维，通过 `dimensions=512` 可以"降采样"到 512 维--存储省 6 倍，精度只掉一点点（官方宣称短维语义保留度不错）。这就像图片的 `srcset`：按需选择分辨率。

> 注意：一旦用了自定义维度建索引，之后查询也必须用同样的模型和维度，否则向量空间对不上。

## 5.4 批量嵌入：省钱的正确姿势

单条调用是逐请求发出去的；批量接口把多条文本合并成一次 API 请求（OpenAI 单次最多 100k token），**更快也更便宜**（请求数少了，网络往返少了）。LlamaIndex 内部构建索引时就是走批量路径，但你自己做预处理时也应该用它：

```python
# Python
texts = ["第一段文本", "第二段文本", "第三段文本"]

# 批量嵌入：一次请求搞定
vecs = embed_model.get_text_embedding_batch(
    texts,
    batch_size=32,          # 每批 32 条（默认 10），按你的 API 限额调
    show_progress=True,
)
print(len(vecs), len(vecs[0]))  # 3 512
```

```typescript
// TypeScript：TS 的批量接口是复数形式的 getTextEmbeddings
const texts = ["第一段文本", "第二段文本", "第三段文本"];

const vecs = await embedModel.getTextEmbeddings(texts);
console.log(vecs.length, vecs[0].length); // 3 512
```

类比：这就像你不会在循环里一条条 `fetch`，而是用 `Promise.all`（甚至合并成一个批量接口）--批量 embedding 是语义化的"合并请求"。

## 5.5 相似度计算：余弦相似度

有了两个向量，怎么量化"有多像"？答案是**余弦相似度**：只看两个向量的夹角，不看长度。取值范围 -1 ~ 1，越接近 1 越相似。

```typescript
// TypeScript：手写一遍，理解它有多简单
function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] ** 2;
    normB += b[i] ** 2;
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

const [cat, dog, code] = await embedModel.getTextEmbeddings([
  "小猫咪在晒太阳",
  "一只狗趴在院子里",
  "写一个快速排序函数",
]);
console.log(cosineSimilarity(cat, dog)); // ~0.8 猫狗语义近
console.log(cosineSimilarity(cat, code)); // ~0.1 语义远
```

```python
# Python：内置了 similarity 方法（默认余弦）
sim1 = embed_model.similarity(cat, dog)   # 直接传两个向量
sim2 = embed_model.similarity(cat, code)
print(sim1, sim2)  # 0.8x  0.1x
```

一个常见疑问："向量数据库用的距离不是余弦吗？"--多数向量库默认用余弦或内积，本质上都是在量夹角。维度高的时候欧氏距离和余弦高度相关，但文本 embedding 惯例用余弦（OpenAI 的向量已经归一化，此时内积 = 余弦）。

## 5.6 换本地开源模型：HuggingFaceEmbedding

不想按次付费、数据不想出内网，就换本地模型。Python 端一行搞定：

```python
# Python：pip install llama-index-embeddings-huggingface
from llama_index.embeddings.huggingface import HuggingFaceEmbedding
from llama_index.core import Settings

# 首次运行会从 HuggingFace 下载模型（几百 MB）
embed_model = HuggingFaceEmbedding(
    model_name="BAAI/bge-small-en-v1.5",  # 中文可用 BAAI/bge-small-zh-v1.5
    max_length=512,                        # 模型最大输入长度
)
Settings.embed_model = embed_model

# 非对称模型记得配前缀，get_query_embedding 会自动带上
# embed_model = HuggingFaceEmbedding(
#     model_name="BAAI/bge-large-zh-v1.5",
#     query_prefix="query: ",
# )
```

TS 端的情况要分开说：

```typescript
// 方案一（推荐）：调本地 Ollama 服务暴露的 embedding 接口
// npm i @llamaindex/ollama   （先 ollama pull nomic-embed-text）
import { OllamaEmbedding } from "@llamaindex/ollama";
import { Settings } from "llamaindex";

Settings.embedModel = new OllamaEmbedding({
  model: "nomic-embed-text",
  config: { host: "http://127.0.0.1:11434" },
});
```

```typescript
// 方案二（实验性）：@llamaindex/huggingface 包，基于 transformers.js 在 Node 里直接推理
// npm i @llamaindex/huggingface
import { HuggingFaceEmbedding } from "@llamaindex/huggingface";

Settings.embedModel = new HuggingFaceEmbedding({
  modelType: "BAAI/bge-small-en-v1.5",
});
```

> ⚠️ **仅 Python 轻松可用**：跑本地 embedding 模型是 Python 的主场（sentence-transformers 生态，模型随便挑、ONNX/GPU 加速成熟）。TS 端**确实存在** `@llamaindex/huggingface`（基于 transformers.js 的 ONNX 推理），但属于实验性质：模型选择少、纯 CPU 推理慢、坑多。TS 项目的实际首选是上面方案一--本地起一个 **Ollama** 服务（模型在 Ollama 进程里跑），TS 只调 HTTP 接口；或者干脆继续调 OpenAI 兼容 API。

## 常见陷阱与最佳实践

1. **中途换 embedding 模型 = 索引作废**。不同模型的向量空间完全不可比（"猫"的坐标都换了坐标系），混用的检索结果是垃圾。模型名 + 版本 + 维度要和索引一起记录（见[第 7 章](/LlamaIndex/07-StorageContext存储与持久化)）。
2. **query 用错方法**。摄入用 `get_query_embedding`、查询用 `get_text_embedding`，OpenAI 上看不出问题，换 BGE 这类非对称模型后召回质量会莫名下降。按用途各用各的。
3. **忘设 `Settings.embedModel`（TS）**。TS 不设的话默认走 OpenAI 旧模型且依赖环境变量里的 key，部署到没有 key 的机器上才炸，很难排查。启动时显式配置一次。
4. **长文本静默截断**。本地模型 `max_length=512`（token），超长输入会被截断，后半段语义直接丢失。这也是第 4 章 chunk_size 要配合模型上限选的原因。
5. **逐条循环调用 embedding**。1000 个节点逐条 `getTextEmbedding` = 1000 次 HTTP 往返。用 `get_text_embedding_batch` / `getTextEmbeddings` 批量接口，速度快一个数量级。
6. **用余弦之外的指标对比结果**。自己写 demo 时用欧氏距离排名和向量库的余弦排名可能不一致，排查"分数怎么不一样"之前先确认两家用的度量。
7. **维度降太狠**。`dimensions` 降到 64/128 这种级别时精度损失会变得明显，512 是比较稳的下限，降维后建议用评测集验证召回率。

## 速查表

| 需求 | Python | TS |
|---|---|---|
| OpenAI 嵌入 | `OpenAIEmbedding()` | `new OpenAIEmbedding()`（`@llamaindex/openai`） |
| 单条嵌入（文档侧） | `get_text_embedding(text)` | `await getTextEmbedding(text)` |
| 单条嵌入（查询侧） | `get_query_embedding(text)` | `await getQueryEmbedding(text)` |
| 批量嵌入 | `get_text_embedding_batch(texts, batch_size=32)` | `await getTextEmbeddings(texts)` |
| 全局配置 | `Settings.embed_model = ...` | `Settings.embedModel = ...` |
| 自定义维度 | `OpenAIEmbedding(model="text-embedding-3-small", dimensions=512)` | `new OpenAIEmbedding({ model, dimensions: 512 })` |
| 本地开源模型 | `HuggingFaceEmbedding(model_name=...)` | `OllamaEmbedding`（推荐）/ `@llamaindex/huggingface`（实验性） |
| 算相似度 | `embed_model.similarity(vecA, vecB)` | 自己实现余弦（几行代码） |

## 小结

- embedding 把文本变成"语义 GPS 坐标"，语义相似度检索的全部基础就这一个映射；
- 文档侧 `get_text_embedding` / 查询侧 `get_query_embedding` 分开用，换非对称模型不吃亏；
- `Settings.embed_model` 全局配一次，索引构建自动复用；批量接口省时省钱；
- Python 跑本地模型是一等公民（HuggingFaceEmbedding），TS 端实际方案是 Ollama 起 服务 + `OllamaEmbedding`，`@llamaindex/huggingface` 仅实验性；
- 模型和维度是索引 schema 的一部分，换了一定要重建。

文本有了坐标，接下来就该给这些坐标建"索引"了--[下一章：索引结构 VectorStoreIndex 与朋友们](/LlamaIndex/06-索引结构VectorStoreIndex与朋友们)。
