# 第 7 章：StorageContext：存储与持久化

> [上一章](/LlamaIndex/06-索引结构VectorStoreIndex与朋友们)我们建好了 `VectorStoreIndex`，但默认它住在内存里--进程一退就没了，下次启动又要重新切分、重新调 embedding 接口（花钱 + 慢）。这一章讲 LlamaIndex 的**存储层**：`StorageContext` 怎么把索引存到磁盘、怎么恢复、怎么换后端。

## 本章概述

用前端生态类比：**StorageContext ≈ 前端的存储分层**。

- 默认内存索引 ≈ `sessionStorage`：页面一关就没了，只适合 demo；
- `persist_dir` 持久化到磁盘 ≈ `localStorage`：本机、单实例、JSON 文件，简单但撑不起服务；
- 接 Redis / Postgres / 向量数据库 ≈ 服务端数据库：多实例共享、能扩容、有事务。

**StorageContext 就是一个"四件套容器"**，把索引拆成四种可独立替换的存储：

| 存储 | 管什么 | 默认实现（本地 JSON） |
|---|---|---|
| `docstore` | 原始 Document / Node 的文本和元数据 | `SimpleDocumentStore` -> `docstore.json` |
| `index_store` | 索引的结构信息（有哪些索引、节点怎么组织） | `SimpleIndexStore` -> `index_store.json` |
| `vector_store` | embedding 向量 | `SimpleVectorStore` -> `vector_store.json` |
| `image_store` | 多模态场景的图片（见[第 18 章](/LlamaIndex/18-多模态与LlamaParse)） | `SimpleImageStore` -> `image_store.json` |

**一句话理解**：索引不是"一个文件"，而是"文本 + 结构 + 向量"三份数据 + 一个装它们的容器。每个部件都可以单独换成 Redis、Postgres 或云服务。

## 7.1 Python：三行搞定持久化与恢复

### 存下来

```python
# pip install llama-index
from llama_index.core import (
    VectorStoreIndex,
    SimpleDirectoryReader,
    StorageContext,
    load_index_from_storage,
)
import os

PERSIST_DIR = "./storage"

if not os.path.exists(PERSIST_DIR):
    # 第一次：读文档 -> 建索引（要调 embedding 接口，慢且花钱）
    documents = SimpleDirectoryReader("./data").load_data()
    index = VectorStoreIndex.from_documents(documents)

    # 存到磁盘：会写出 docstore.json / index_store.json / vector_store.json
    index.storage_context.persist(persist_dir=PERSIST_DIR)
else:
    # 之后每次：直接从磁盘恢复（零 embedding 调用，秒开）
    storage_context = StorageContext.from_defaults(persist_dir=PERSIST_DIR)
    index = load_index_from_storage(storage_context)

# 不管哪条路拿到的 index，用法完全一样
query_engine = index.as_query_engine()
print(query_engine.query("这篇文档讲了什么？"))
```

### `load_index_from_storage` 的两个常用参数

```python
index = load_index_from_storage(
    storage_context,
    index_id="my_index",      # 一个 index_store 里可能存了多个索引，指定加载哪个
    # store_type_override={...}  # 特殊场景覆盖存储类型，一般用不到
)
# 如果不传 index_id 且里面有多个索引，会打 warning 并取第一个
```

注意一个细节：`persist()` 是**全量覆盖写**，不是增量合并。多次摄入的流程应该是"每次摄入后重新 persist"，或者干脆用第 4 章的 `IngestionPipeline` + docstore 做增量。

## 7.2 TypeScript：storageContextFromDefaults + persistDir

TS 端没有 `load_index_from_storage` 这样的"一键恢复"函数，惯用法是把 `storageContext` 传给 `fromDocuments`，由它读取/写出 `persistDir` 下的 JSON 文件：

```typescript
// npm i llamaindex @llamaindex/openai
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import {
  Document,
  VectorStoreIndex,
  storageContextFromDefaults,
} from "llamaindex";
import { OpenAIEmbedding } from "@llamaindex/openai";
import { Settings } from "llamaindex";

Settings.embedModel = new OpenAIEmbedding();

const persistDir = "./storage";

// storageContextFromDefaults 是异步的：目录已存在时会自动读入里面的 JSON
const storageContext = await storageContextFromDefaults({
  persistDir,
});

let index: VectorStoreIndex;
if (existsSync(`${persistDir}/vector_store.json`)) {
  // 已有持久化数据：直接从 vectorStore 恢复索引，跳过 embedding
  index = await VectorStoreIndex.fromVectorStore(
    storageContext.vectorStore,
  );
} else {
  // 第一次：建索引（传了 storageContext，构建完成后数据落在 persistDir）
  const text = await fs.readFile("./data/essay.txt", "utf-8");
  const document = new Document({ text, id_: "essay" });
  index = await VectorStoreIndex.fromDocuments([document], {
    storageContext,
  });
}

const queryEngine = index.asQueryEngine();
const { message } = await queryEngine.query({ query: "这篇文档讲了什么？" });
console.log(message.content);
```

两个语言差异要注意：

1. **入口不同**：Python 是"建好索引再 `persist()`"，TS 是"先给 `storageContext` 再构建，构建即落盘"；
2. **恢复方式不同**：Python 有 `load_index_from_storage` 读回完整三件套；TS 的官方姿势是检查持久化文件是否存在，存在就从 `storageContext.vectorStore` 恢复（TS 的 `SimpleVectorStore` JSON 里带了节点数据），不存在才走 `fromDocuments`。

> ⚠️ **仅 Python 支持（更完整的恢复语义）**：`load_index_from_storage` 会把 docstore / index_store / vector_store 三份都还原，且支持 `index_id` 选择多索引；TS 没有等价函数，本地 JSON 恢复要像上面那样自己判断文件、自己选恢复路径。另外 Python 的 `persist()` 支持 `fs=` 参数接 **fsspec** 任意文件系统（S3、GCS 直接写云端），TS 的 `persistDir` 只认本地路径。TS 替代方案：需要云端/共享存储时，直接接外部向量库（`VectorStoreIndex.fromVectorStore` + Qdrant/PG，见[第 8 章](/LlamaIndex/08-向量数据库集成)）。

## 7.3 存储后端替换：四件套各自可换

`StorageContext.from_defaults` 的每个参数都能换成别的实现--这正是分层的意义：

```python
# Python：docstore 换 Redis、vector_store 换 Postgres（pgvector）
# pip install llama-index-storage-docstore-redis llama-index-storage-vector-store-postgres
from redisvl.constants import VectorDistanceMetric  # RedisVL 的枚举
from llama_index.storage.docstore.redis import RedisDocumentStore
from llama_index.storage.index_store.redis import RedisIndexStore
from llama_index.vector_stores.postgres import PGVectorStore
from llama_index.core import StorageContext
import psycopg2

docstore = RedisDocumentStore.from_host_and_port(
    host="127.0.0.1", port=6379, namespace="my_docs"
)
index_store = RedisIndexStore.from_host_and_port(
    host="127.0.0.1", port=6379, namespace="my_index"
)

connection = psycopg2.connect("postgresql://postgres:postgres@localhost:5432/pgv")
vector_store = PGVectorStore.from_params(
    connection=connection,
    table_name="my_vectors",
    dimension=512,  # 必须等于 embedding 模型输出维度（见第 5 章）
)

storage_context = StorageContext.from_defaults(
    docstore=docstore,
    index_store=index_store,
    vector_store=vector_store,  # 接了外部 vector_store 后，persist 只落 doc/index 两份
)
```

TS 端的替换面窄得多，主流是整体换成 Postgres：

```typescript
// npm i @llamaindex/postgres
import { PGVectorStore } from "@llamaindex/postgres";
import { VectorStoreIndex, storageContextFromDefaults } from "llamaindex";

const vectorStore = new PGVectorStore({
  // 连接配置
  connectionString: "postgresql://postgres:postgres@localhost:5432/pgv",
});
vectorStore.setCollection("my_docs");      // 选集合
// await vectorStore.clearCollection();    // 需要清空重来时

const ctx = await storageContextFromDefaults({ vectorStore: vectorStore as any });
const index = await VectorStoreIndex.fromDocuments(documents, {
  storageContext: ctx,
});
```

> ⚠️ **仅 Python 支持（后端丰富度）**：Python 的存储后端是全家桶（Redis / Postgres / MongoDB / Firestore / DynamoDB……docstore、index_store、vector_store 三层各自几十个集成）；TS 端可选后端很少--`@llamaindex/postgres`（PGVectorStore）和 Qdrant 等少数几个，**没有** `@llamaindex/redis`（npm 上不存在，已查证），docstore/index_store 也基本只能用默认的本地 JSON。TS 项目要共享存储，实际答案几乎总是"上 Postgres 或 Qdrant"。

## 7.4 什么时候重建，什么时候复用

决策树（类比：你不会每次打开网页都重新拉全量数据，但也知道缓存什么时候该失效）：

| 情况 | 建议 |
|---|---|
| 源文档没变、模型没变 | 直接 `load`，别重建（省 embedding 费用） |
| 加了新文档 | 增量 `insert`（Python）/ 向量库 upsert，不要全量重建 |
| 文档被编辑/删除 | Python 用 `refresh` 或 `IngestionPipeline` 的 upsert 策略；TS 操作向量库删旧插新 |
| 换了 embedding 模型或维度 | **必须全量重建**（向量空间不兼容） |
| 换了切分参数（chunk_size 等） | **必须全量重建**（Node 边界全变，见第 4 章） |
| 换了 LLM | 不用重建（LLM 不影响索引数据），只影响回答质量 |
| 切到生产 / 多实例部署 | 放弃本地 persistDir，接外部存储（第 8 章） |

一个实用技巧：把"索引 schema"（embedding 模型名、维度、切分参数、数据源版本）存成 `./storage/meta.json` 之类的文件，加载索引时先比对--schema 不匹配就拒绝加载并提示重建，避免新旧向量混用的静默劣化。

## 常见陷阱与最佳实践

1. **以为 `from_documents` 会自动持久化**。不会！Python 忘调 `persist()`、TS 忘传 `storageContext`，退出即清零，第二天启动又烧一遍 embedding 费用。
2. **只备份 vector_store.json 不备份 docstore.json**。Python 的向量文件里只有 embedding 和引用，节点文本在 docstore 里--少一份，恢复出来的索引查询时拿不到原文。
3. **git 提交了 storage 目录**。这些 JSON 是构建产物，体积大且 diff 无意义，进 `.gitignore`（就像不提交 `dist/`）。
4. **并发写同一个 persistDir**。本地 JSON 没有锁，多进程同时 persist 互相覆盖。多实例场景请换 Redis/Postgres/向量库。
5. **持久化目录跨机器拷贝后直接用**。可以（就是 JSON），但记得连 embedding 模型配置一起拷，且新旧两台机器上的代码版本切分逻辑要一致，否则检索质量莫名下降。
6. **TS 端忘了 `await storageContextFromDefaults`**。它是异步工厂函数，拿到 Promise 就往下走，报错信息还很迷惑。
7. **把 persistDir 当生产方案**。它等价于 localStorage：单机、单实例、无鉴权。生产用外部存储（第 8 章），persistDir 只用于开发调试。

## 速查表

| 需求 | Python | TS |
|---|---|---|
| 创建存储上下文 | `StorageContext.from_defaults(persist_dir=...)` | `await storageContextFromDefaults({ persistDir })` |
| 构建时落盘 | 先建索引再 `index.storage_context.persist(persist_dir)` | `fromDocuments(docs, { storageContext })` 构建即落盘 |
| 从磁盘恢复 | `load_index_from_storage(storage_context)` | 检查文件 + `VectorStoreIndex.fromVectorStore(storageContext.vectorStore)` |
| 加载多个索引中的一个 | `load_index_from_storage(ctx, index_id="...")` | ❌ 自己管理多个持久化目录 |
| 持久化到云存储 | `persist(persist_dir, fs=fsspec_fs)` | ❌ 只认本地路径，接外部向量库替代 |
| docstore 换 Redis | `RedisDocumentStore.from_host_and_port(...)` | ❌ 无 `@llamaindex/redis` |
| vector_store 换 Postgres | `PGVectorStore.from_params(...)` | `new PGVectorStore({...})`（`@llamaindex/postgres`） |
| 落盘文件 | `docstore.json` / `index_store.json` / `vector_store.json` | 同名三件（+ image_store） |

## 小结

- StorageContext = docstore（文本）+ index_store（结构）+ vector_store（向量）+ image_store（图片）的四件套容器，每件都可独立换后端；
- Python 的完整闭环：`persist(persist_dir)` 存、`load_index_from_storage` 取，还支持 fsspec 写云端；TS 只有 `storageContextFromDefaults({ persistDir })` + 构建即落盘，恢复要自己判断文件；
- 本地 JSON ≈ localStorage，开发用；生产 = Redis / Postgres / 向量库，且 Python 的后端生态远比 TS 丰富；
- embedding 模型、维度、切分参数任一变化都必须全量重建索引--把它们当 schema 管理。

索引存在本地只是第一步，真正的生产方案是接入专业的向量数据库--[下一章：向量数据库集成](/LlamaIndex/08-向量数据库集成)，讲 Chroma、Qdrant 和 pgvector 的实战。
