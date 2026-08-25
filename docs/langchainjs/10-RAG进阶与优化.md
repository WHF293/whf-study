# 10 - RAG 进阶与优化

> 🔗 **想看底层原理？** [06 - RAG 检索增强](/langchainjs/06-RAG检索增强) 讲了 RAG 的入门六步：加载 → 切分 → 嵌入 → 存储 → 检索 → 生成。本章深入每个环节的**优化技巧**：混合检索、重排序、查询改写、HyDE、增量上传、metadata 过滤、自评估。让你从「**能跑**」升级到「**跑得好**」。
> - [node-llm/05 - 向量数据库与语义检索](/node-llm/05-向量数据库与语义检索)
> - [node-llm/06 - 长期记忆与 RAG](/node-llm/06-长期记忆与RAG)

## 本章概述

入门级 RAG 的「**能跑**」和工业级 RAG 的「**跑得好**」差距很大。常见痛点：

- **检索不准**：明明库里有关键答案，但召不回来
- **答非所问**：检索到了，但 LLM 没看懂
- **大文档吃内存**：上传 100 个 PDF 内存爆
- **重复文档**：同一个文件传了 3 次，库里全是
- **检索慢**：100 万文档，召回 1 秒+

本章给每个痛点一套实战方案：

1. **检索质量优化**：混合检索、重排、Query 改写、HyDE、metadata 过滤
2. **上传性能优化**：分批、异步、增量、去重
3. **RAG 评估**：用 LangSmith/LangEval 量化指标
4. **生产架构**：流式摄取、混合数据库

## 一、检索质量优化全景

### 1.1 RAG 检索质量的四道关

```
用户 query
   ↓
[1. Query 改写]    ← 让 query 更清晰、更全面
   ↓
[2. 混合检索]      ← 向量 + 关键词 + metadata 过滤
   ↓
[3. 重排序]        ← Top 50 → Top 5（用 cross-encoder 精排）
   ↓
[4. Context 压缩]  ← 按 token 截断，保留最相关
   ↓
LLM 生成
```

每道关都可能丢分，**得一道道优化**。

## 二、Query 改写：让问题更清晰

### 2.1 为什么需要

用户 query 经常口语化、有歧义：

- 「这个怎么用」—— 哪个？
- 「报错」—— 什么错？
- 「多少钱」—— 哪个产品？

直接检索命中率低。**改写**后再检索：

### 2.2 三种改写策略

#### A. Query Rewriting（重写）

::: code-group

```typescript
import { ChatOpenAI } from '@langchain/openai';
import { SystemMessage, HumanMessage } from '@langchain/core/messages';

const rewriteModel = new ChatOpenAI({ model: 'gpt-4o-mini' });

async function rewriteQuery(query: string): Promise<string> {
  const result = await rewriteModel.invoke([
    new SystemMessage(`你是一个查询改写助手。把用户口语化的问题改写成更适合知识库检索的形式。
规则：
1. 补全省略的主语/宾语
2. 拆分复合问题
3. 提取关键实体
4. 输出 1-3 个改写版本（用 ||| 分隔）`),
    new HumanMessage(query),
  ]);
  return result.content as string;
}

// 使用：检索时用改写后的 query
const original = '那个东西怎么用';
const rewritten = await rewriteQuery(original);
// "那个东西" -> "产品X的使用方法 ||| X 的安装步骤 ||| X 的入门教程"
const results = await retriever.batch([
  original,
  ...rewritten.split('|||').map(s => s.trim()),
]);
```

```python
from langchain_openai import ChatOpenAI
from langchain_core.messages import SystemMessage, HumanMessage

rewrite_model = ChatOpenAI(model='gpt-4o-mini')

def rewrite_query(query: str) -> list[str]:
    result = rewrite_model.invoke([
        SystemMessage('''你是一个查询改写助手。把用户口语化的问题改写成更适合知识库检索的形式。
规则：
1. 补全省略的主语/宾语
2. 拆分复合问题
3. 提取关键实体
4. 输出 1-3 个改写版本（用 ||| 分隔）'''),
        HumanMessage(query),
    ])
    return [s.strip() for s in result.content.split('|||')]
```

:::

#### B. Multi-Query（多路召回）

::: code-group

```typescript
// 用 LangChain 内置 MultiQueryRetriever
import { MultiQueryRetriever } from 'langchain/retrievers/multi_query';

const retriever = MultiQueryRetriever.fromLLM({
  retriever: baseRetriever,           // 你的向量检索器
  llm: new ChatOpenAI({ model: 'gpt-4o-mini' }),
});

// 用
const docs = await retriever.invoke('那个东西怎么用');
// 内部：自动生成 3-5 个改写 query，分别检索，合并去重
```

```python
from langchain.retrievers import MultiQueryRetriever
from langchain_openai import ChatOpenAI

retriever = MultiQueryRetriever.from_llm(
    retriever=base_retriever,
    llm=ChatOpenAI(model='gpt-4o-mini'),
)

docs = retriever.invoke('那个东西怎么用')
# 内部：自动生成 3-5 个改写 query，分别检索，合并去重
```

:::

#### C. HyDE（Hypothetical Document Embeddings）

**思路**：让 LLM 先「**想象**」一个理想答案，用**答案的嵌入**去检索——比 query 嵌入准。

::: code-group

```typescript
import { ChatOpenAI } from '@langchain/openai';
import { OpenAIEmbeddings } from '@langchain/openai';

const llm = new ChatOpenAI({ model: 'gpt-4o-mini' });
const embeddings = new OpenAIEmbeddings();

async function hydeRetrieve(query: string, k = 5) {
  // 1. 让 LLM 想象一个理想答案
  const hypothetical = await llm.invoke([
    new SystemMessage('你是一个领域专家。给出一个能完美回答以下问题的段落（100-200 字）。'),
    new HumanMessage(query),
  ]);

  // 2. 用假设答案的嵌入去检索（而不是 query）
  const hypoEmbed = await embeddings.embedQuery(hypothetical.content as string);
  const docs = await vectorStore.similaritySearchByVector(hypoEmbed, k);

  return docs;
}
```

```python
from langchain_openai import ChatOpenAI, OpenAIEmbeddings

llm = ChatOpenAI(model='gpt-4o-mini')
embeddings = OpenAIEmbeddings()

def hyde_retrieve(query: str, k: int = 5):
    # 1. 让 LLM 想象一个理想答案
    hypothetical = llm.invoke([
        ('system', '你是一个领域专家。给出一个能完美回答以下问题的段落（100-200 字）。'),
        ('user', query),
    ])

    # 2. 用假设答案的嵌入去检索
    hypo_embed = embeddings.embed_query(hypothetical.content)
    return vector_store.similarity_search_by_vector(hypo_embed, k=k)
```

:::

> **为什么有效**：问题往往很短，语义稀疏。**答案**有完整上下文，嵌入更接近「真实文档」的语义空间。

## 三、混合检索：向量 + 关键词

### 3.1 单一检索的局限

| 方法 | 强项 | 弱点 |
|------|------|------|
| **向量检索** | 语义相似（意思相近）| 漏关键词、专有名词 |
| **关键词检索（BM25）** | 精确匹配（人名、ID、术语）| 不懂同义词、上下文 |

**混合** = 两者结合。

### 3.2 BM25 检索器

::: code-group

```typescript
import { BM25Retriever } from '@langchain/community/retrievers/bm25';

const bm25 = BM25Retriever.fromDocuments(docs, { k: 10 });
```

```python
from langchain_community.retrievers import BM25Retriever

bm25 = BM25Retriever.from_documents(docs, k=10)
```

:::

### 3.3 集成：EnsembleRetriever

::: code-group

```typescript
import { EnsembleRetriever } from 'langchain/retrievers/ensemble';

const ensemble = new EnsembleRetriever({
  retrievers: [vectorRetriever, bm25],
  weights: [0.7, 0.3],  // 向量 70%，BM25 30%
  // kTotal: 合并后保留的总数
});

// 用
const docs = await ensemble.invoke(query);
```

```python
from langchain.retrievers import EnsembleRetriever

ensemble = EnsembleRetriever(
    retrievers=[vector_retriever, bm25],
    weights=[0.7, 0.3],  # 向量 70%，BM25 30%
)
docs = ensemble.invoke(query)
```

:::

### 3.4 Reciprocal Rank Fusion（RRF）

**合并排序**的常见算法——不需要归一化分数：

```
score(doc) = sum(1 / (rank_in_retriever_i + k))
```

LangChain 的 `EnsembleRetriever` 默认用 RRF。

## 四、重排序（Rerank）：精排 Top K

### 4.1 为什么需要

向量检索召回 Top 50，但前 5 真的最相关吗？**不一定**——向量相似度只是粗排。

**重排**用更精细的模型（cross-encoder）对 Top 50 重新打分，返回 Top 5。

### 4.2 Cross-Encoder 原理

- **Bi-Encoder**（向量检索）：query 和 document **分别**编码，再算相似度——**快但粗**
- **Cross-Encoder**（重排）：query 和 document **一起**编码，直接打分——**慢但准**

### 4.3 实战

::: code-group

```typescript
import { CohereRerank } from '@langchain/cohere';

const reranker = new CohereRerank({
  apiKey: process.env.COHERE_API_KEY,
  topN: 5,  // 重排后保留前 5
});

async function rerankDocs(query: string, docs: Document[]) {
  const reranked = await reranker.compressDocuments(docs, query);
  return reranked;
}
```

```python
from langchain_cohere import CohereRerank

reranker = CohereRerank(
    cohere_api_key=os.environ['COHERE_API_KEY'],
    top_n=5,  # 重排后保留前 5
)

def rerank_docs(query: str, docs: list[Document]) -> list[Document]:
    return reranker.compress_documents(docs, query)
```

:::

> 也可以用开源 cross-encoder：`BAAI/bge-reranker-large`。

### 4.4 完整链路：检索 + 重排

::: code-group

```typescript
async function advancedRetrieve(query: string) {
  // 1. 粗排：召回 Top 50
  const rough = await vectorRetriever.invoke(query, { k: 50 });

  // 2. 精排：重排成 Top 5
  const refined = await reranker.compressDocuments(rough, query);

  return refined;
}
```

```python
def advanced_retrieve(query: str) -> list[Document]:
    # 1. 粗排：召回 Top 50
    rough = vector_retriever.invoke(query, k=50)

    # 2. 精排：重排成 Top 5
    return reranker.compress_documents(rough, query)
```

:::

## 五、Metadata 过滤：结构化查询

### 5.1 为什么需要

纯向量检索没法利用「**结构化元信息**」：

- 「2024 年的财报」—— 需要按日期过滤
- 「华东区的销售数据」—— 按地区过滤
- 「已发布的产品文档」—— 按状态过滤

### 5.2 设计 metadata schema

::: code-group

```typescript
const doc = new Document({
  pageContent: '2024 年第三季度营收...',
  metadata: {
    source: 'financial_report.pdf',
    year: 2024,
    quarter: 3,
    region: 'east_china',
    category: 'finance',
    publishedAt: '2024-10-15',
    isPublic: true,
  },
});
```

```python
doc = Document(
    page_content='2024 年第三季度营收...',
    metadata={
        'source': 'financial_report.pdf',
        'year': 2024,
        'quarter': 3,
        'region': 'east_china',
        'category': 'finance',
        'published_at': '2024-10-15',
        'is_public': True,
    },
)
```

:::

### 5.3 检索时过滤

::: code-group

```typescript
// 1. 自相似度搜索带 filter
const results = await vectorStore.similaritySearch(
  '营收',
  5,
  {
    year: { $gte: 2023 },
    region: 'east_china',
    isPublic: true,
  }
);

// 2. LangChain SelfQueryRetriever（让 LLM 自动生成 filter）
import { SelfQueryRetriever } from 'langchain/retrievers/self_query';
import { OpenAI } from '@langchain/openai';
import { Chroma } from '@langchain/community/vectorstores/chroma';

const selfQuery = SelfQueryRetriever.fromLLM(
  new ChatOpenAI({ model: 'gpt-4o' }),
  vectorStore,
  documentContentDescription: '财务报告内容',
  metadataFieldInfo: [
    { name: 'year', type: 'number', description: '年份' },
    { name: 'quarter', type: 'number', description: '季度' },
    { name: 'region', type: 'string', description: '地区' },
  ],
);

const docs = await selfQuery.invoke('2024 年华东区营收');
// LLM 自动解析成 filter: { year: 2024, region: 'east_china' }
```

```python
# 1. 自相似度搜索带 filter
results = vector_store.similarity_search(
    '营收',
    k=5,
    filter={'year': {'$gte': 2023}, 'region': 'east_china', 'is_public': True},
)

# 2. SelfQueryRetriever（让 LLM 自动生成 filter）
from langchain.retrievers import SelfQueryRetriever
from langchain_openai import ChatOpenAI
from langchain_chroma import Chroma

self_query = SelfQueryRetriever.from_llm(
    ChatOpenAI(model='gpt-4o'),
    vector_store,
    document_content_description='财务报告内容',
    metadata_field_info=[
        AttributeInfo(name='year', type='number', description='年份'),
        AttributeInfo(name='quarter', type='number', description='季度'),
        AttributeInfo(name='region', type='string', description='地区'),
    ],
)

docs = self_query.invoke('2024 年华东区营收')
# LLM 自动解析成 filter: { year: 2024, region: 'east_china' }
```

:::

## 六、上传性能优化

### 6.1 常见痛点

- 上传 1000 个 PDF → 内存爆
- 重复上传同文件 → 库里全是
- 切分嵌入太慢 → 用户等 10 分钟
- 改了一行文档 → 全部重传

### 6.2 分批 + 异步

::: code-group

```typescript
import { RecursiveCharacterTextSplitter } from '@langchain/textsplitters';
import { OpenAIEmbeddings } from '@langchain/openai';
import { FaissStore } from '@langchain/community/vectorstores/faiss';

const splitter = new RecursiveCharacterTextSplitter({ chunkSize: 1000, chunkOverlap: 200 });
const embeddings = new OpenAIEmbeddings({ model: 'text-embedding-3-small', batchSize: 100 });

async function ingestBatch(documents: Document[]) {
  // 1. 切分
  const chunks = await splitter.splitDocuments(documents);
  console.log(`${documents.length} docs -> ${chunks.length} chunks`);

  // 2. 分批嵌入（避免超 OpenAI 限流）
  const BATCH = 50;
  let allVectors: number[][] = [];
  for (let i = 0; i < chunks.length; i += BATCH) {
    const batch = chunks.slice(i, i + BATCH);
    const vectors = await embeddings.embedDocuments(batch.map(d => d.pageContent));
    allVectors.push(...vectors);
    console.log(`嵌入进度: ${i + BATCH}/${chunks.length}`);
  }

  // 3. 批量入库
  const store = await FaissStore.fromTexts(
    chunks.map(d => d.pageContent),
    chunks.map(d => d.metadata),
    embeddings,
  );
  await store.save('./vector-store');
}
```

```python
from langchain_text_splitters import RecursiveCharacterTextSplitter
from langchain_openai import OpenAIEmbeddings
from langchain_community.vectorstores import FAISS

splitter = RecursiveCharacterTextSplitter(chunk_size=1000, chunk_overlap=200)
embeddings = OpenAIEmbeddings(model='text-embedding-3-small', chunk_size=100)

def ingest_batch(documents: list[Document]):
    # 1. 切分
    chunks = splitter.split_documents(documents)
    print(f'{len(documents)} docs -> {len(chunks)} chunks')

    # 2. 分批嵌入
    BATCH = 50
    for i in range(0, len(chunks), BATCH):
        batch = chunks[i:i+BATCH]
        # embed_documents 内部已经分批
        embeddings.embed_documents([d.page_content for d in batch])
        print(f'嵌入进度: {i+BATCH}/{len(chunks)}')

    # 3. 批量入库
    store = FAISS.from_documents(chunks, embeddings)
    store.save_local('./vector-store')
```

:::

### 6.3 并发 + 进度反馈

::: code-group

```typescript
import pLimit from 'p-limit';
const limit = pLimit(5);  // 最多 5 个并发

async function ingestConcurrent(documents: Document[], onProgress) {
  const tasks = documents.map((doc, idx) => limit(async () => {
    const chunks = await splitter.splitDocuments([doc]);
    const vectors = await embeddings.embedDocuments(chunks.map(c => c.pageContent));
    onProgress?.({ done: idx + 1, total: documents.length });
    return { chunks, vectors };
  }));

  const results = await Promise.all(tasks);
  // 合并所有结果入库
  return results;
}
```

```python
import asyncio
from asyncio import Semaphore

sem = Semaphore(5)  # 最多 5 个并发

async def ingest_concurrent(documents: list[Document], on_progress):
    async def process_one(idx: int, doc: Document):
        async with sem:
            chunks = splitter.split_documents([doc])
            await embeddings.aembed_documents([c.page_content for c in chunks])
            if on_progress:
                on_progress(done=idx + 1, total=len(documents))
            return chunks

    tasks = [process_one(i, doc) for i, doc in enumerate(documents)]
    results = await asyncio.gather(*tasks)
    return results
```

:::

### 6.4 去重：基于 hash

::: code-group

```typescript
import crypto from 'crypto';

function hashContent(text: string): string {
  return crypto.createHash('sha256').update(text).digest('hex');
}

async function dedupedIngest(documents: Document[]) {
  // 1. 给每个文档算 hash
  const hashes = new Set<string>();
  const unique: Document[] = [];

  for (const doc of documents) {
    const h = hashContent(doc.pageContent);
    if (!hashes.has(h)) {
      hashes.add(h);
      unique.push(doc);
    }
  }

  console.log(`去重: ${documents.length} -> ${unique.length}`);
  return await ingestBatch(unique);
}

// 也可以用 Milvus/Pinecone 的 upsert + ID 去重
// 1. ID = hash(content) -> 相同内容同一 ID
// 2. upsert 自动覆盖
```

```python
import hashlib

def hash_content(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()

def deduped_ingest(documents: list[Document]):
    seen = set()
    unique = []
    for doc in documents:
        h = hash_content(doc.page_content)
        if h not in seen:
            seen.add(h)
            unique.append(doc)
    print(f'去重: {len(documents)} -> {len(unique)}')
    return ingest_batch(unique)

# 也可以用 Milvus/Pinecone 的 upsert + ID 去重
```

:::

### 6.5 增量更新

::: code-group

```typescript
// 方案 1：用文件系统 watcher
import chokidar from 'chokidar';

const watcher = chokidar.watch('./docs', {
  ignored: /(^|[\/\\])\../,
  persistent: true,
});

watcher.on('change', async (path) => {
  console.log('文件变化:', path);
  const doc = await new TextLoader(path).load();
  // 删除旧 chunks，再插入新 chunks
  await vectorStore.delete({ filter: { source: path } });
  await ingestBatch(doc);
});
```

```python
# 方案 1：用 watchdog
import watchdog.events
import watchdog.observers

class DocumentChangeHandler(watchdog.events.FileSystemEventHandler):
    def on_modified(self, event):
        if event.is_directory:
            return
        print(f'文件变化: {event.src_path}')
        # 重新摄取
        doc = TextLoader(event.src_path).load()
        vector_store.delete(filter={'source': event.src_path})
        ingest_batch(doc)
```

:::

## 七、高级 Splitter

### 7.1 选对 Splitter

| 文档类型 | 推荐 Splitter | 原因 |
|---------|--------------|------|
| **Markdown** | `MarkdownTextSplitter` | 按 `#` `##` 切，保留结构 |
| **代码** | `RecursiveCharacterTextSplitter` + `fromLanguage('ts')` | 按语法切（函数/类）|
| **JSON/HTML** | `HTMLToTextSplitter` / 自定义 | 按结构 |
| **学术 PDF** | `SemanticChunker` | 按语义切，保留完整论点 |
| **法律合同** | 按章节切 | 保留条款完整性 |

### 7.2 语义切分（SemanticChunker）

**思路**：相邻句子嵌入相似度低，就切。

::: code-group

```typescript
import { SemanticChunker } from '@langchain/experimental/text_splitter';
import { OpenAIEmbeddings } from '@langchain/openai';

const splitter = new SemanticChunker(
  new OpenAIEmbeddings({ model: 'text-embedding-3-small' }),
  {
    breakpointThresholdType: 'percentile',
    breakpointThreshold: 95,  // 相似度低于 95% 切
  }
);

const chunks = await splitter.splitDocuments(docs);
```

```python
from langchain_experimental.text_splitter import SemanticChunker
from langchain_openai import OpenAIEmbeddings

splitter = SemanticChunker(
    OpenAIEmbeddings(model='text-embedding-3-small'),
    breakpoint_threshold_type='percentile',
    breakpoint_threshold=95,
)
chunks = splitter.split_documents(docs)
```

:::

> 比按字符切更**语义连贯**，但**慢**（每句都要嵌入）。适合学术、法律、技术文档。

### 7.3 Late Chunking

新思路：**先嵌入整篇文档，再按 token 切**。相邻 token 的嵌入保留了上下文信息。

> 详见 [jina-late-chunking](https://github.com/jina-ai/late-chunking)

## 八、自评估：怎么知道 RAG 好不好

### 8.1 评估维度

| 维度 | 测什么 | 怎么测 |
|------|--------|--------|
| **检索召回** | 相关文档召回了没 | 命中率（Recall@K）|
| **检索精度** | Top K 里相关占多少 | Precision@K |
| **答案忠实度** | 答案有没有幻觉 | LLM-as-Judge（用 LLM 判答案是否基于上下文）|
| **答案相关性** | 答得对不对题 | LLM-as-Judge |
| **端到端质量** | 整体好不好 | 人工评分 + LLM-as-Judge |

### 8.2 用 LangSmith / LangEval 评估

::: code-group

```typescript
import { evaluate } from 'langchain/evaluation';
import { loadDataset } from 'langchain/evaluation/datasets';

const dataset = [
  { question: '什么是 LangGraph？', expectedAnswer: '状态图编排框架' },
  { question: '什么是 MCP？', expectedAnswer: 'Model Context Protocol' },
  // ...
];

async function predict(inputs) {
  const docs = await retriever.invoke(inputs.question);
  const response = await ragChain.invoke({ question: inputs.question, context: docs });
  return { response: response.content };
}

const results = await evaluate(predict, {
  dataset,
  evaluators: [
    'qa',         // 答案正确性
    'context_qa', // 答案是否基于上下文（反幻觉）
  ],
});
```

```python
from langchain.evaluation import load_evaluator, evaluate
from langchain.evaluation import QAEvalChain

# 1. 单条评估
qa_evaluator = load_evaluator('qa')  # 答案正确性
context_evaluator = load_evaluator('context_qa')  # 反幻觉

result = qa_evaluator.evaluate_strings(
    prediction='LangGraph 是状态图框架',
    reference='状态图编排框架',
    input='什么是 LangGraph？',
)

# 2. 批量评估
results = evaluate(
    predict_fn,
    data=dataset,
    evaluators=['qa', 'context_qa'],
)
```

:::

### 8.3 A/B 测试：对比优化

```python
# 跑两套配置，对比指标
def ab_test():
    config_v1 = {'retriever': base_retriever, 'k': 5}
    config_v2 = {'retriever': ensemble_retriever, 'k': 5}

    metrics_v1 = evaluate_config(config_v1, test_set)
    metrics_v2 = evaluate_config(config_v2, test_set)

    print(f'V1: {metrics_v1}')
    print(f'V2: {metrics_v2}')
    # 选胜出的
```

## 九、生产架构：流式摄取 + 混合存储

### 9.1 流式摄取（避免一次性加载大文件）

::: code-group

```typescript
import { PDFLoader } from '@langchain/community/document_loaders/fs/pdf';
import { RecursiveCharacterTextSplitter } from '@langchain/textsplitters';

const splitter = new RecursiveCharacterTextSplitter({ chunkSize: 1000 });

// 用 .lazyLoad() 流式加载
const loader = new PDFLoader('huge.pdf', { splitPages: true });
const store = await FaissStore.fromDocuments([], embeddings);

let total = 0;
for await (const page of loader.lazyLoad()) {
  const chunks = await splitter.splitDocuments([page]);
  await store.addDocuments(chunks);  // 流式追加
  total += chunks.length;
  if (total % 100 === 0) console.log(`已处理 ${total} chunks`);
}
```

```python
from langchain_community.document_loaders import PyPDFLoader
from langchain_text_splitters import RecursiveCharacterTextSplitter

splitter = RecursiveCharacterTextSplitter(chunk_size=1000)

# 流式处理
loader = PyPDFLoader('huge.pdf', extract_images=False)
total = 0
for page in loader.lazy_load():
    chunks = splitter.split_documents([page])
    vector_store.add_documents(chunks)
    total += len(chunks)
    if total % 100 == 0:
        print(f'已处理 {total} chunks')
```

:::

### 9.2 混合存储：向量库 + 关键词库 + 关系库

```
   ┌─────────────────────┐
   │   应用层             │
   └──────────┬──────────┘
              │
   ┌──────────┼──────────┐
   ▼          ▼          ▼
┌──────┐  ┌──────┐  ┌──────┐
│Chroma│  │ BM25 │  │Postgres│
│(向量)│  │(关键词)│ │(元数据)│
└──────┘  └──────┘  └──────┘
```

- **向量库**：Chroma / Milvus / Pinecone / Qdrant
- **关键词库**：BM25（内存）/ Elasticsearch
- **关系库**：Postgres（存 metadata、用户、权限）

> 详见 [08 - MCP 协议与注册原理](/langchainjs/08-MCP协议与注册原理) 中的「混合数据库选择」。

## 十、监控与降级

### 10.1 监控指标

| 指标 | 含义 | 阈值 |
|------|------|------|
| **Recall@K** | Top K 中相关文档占比 | > 0.8 |
| **首字节延迟** | TTFT | < 500ms |
| **嵌入吞吐** | chunks/秒 | > 100 |
| **检索失败率** | 报错占比 | < 0.1% |

### 10.2 降级策略

```python
async def safe_retrieve(query: str) -> list[Document]:
    try:
        # 优先：完整链路
        return await advanced_retrieve(query)  # 检索 + 重排
    except CohereError:  # Cohere 挂了
        # 降级 1：只向量检索
        return await vector_retrieve(query)
    except VectorStoreError:  # 向量库挂了
        # 降级 2：只 BM25
        return await bm25_retrieve(query)
    except Exception:
        # 降级 3：返回空 + 提示
        log_error('RAG 全部失败')
        return []
```

## 速查表

| 需求 | 工具 |
|------|------|
| Query 改写 | `MultiQueryRetriever` / `rewriteQuery` 函数 |
| HyDE | 自写「想象答案 → 嵌入 → 检索」 |
| 混合检索 | `EnsembleRetriever` + BM25 + 向量 |
| 重排序 | `CohereRerank` / `bge-reranker` |
| Metadata 过滤 | `similaritySearch(..., filter)` / `SelfQueryRetriever` |
| 大文件流式 | `.lazyLoad()` |
| 分批嵌入 | `embeddings(..., { batchSize: 100 })` |
| 并发摄取 | `p-limit` / `asyncio.Semaphore` |
| 去重 | sha256(content) 作 ID |
| 评估 | `langchain/evaluation` + LangSmith |

## 常见陷阱

- **❌ 召回 Top 1 给 LLM**：太少，缺上下文。**先召回 Top 50 再重排 Top 5**。
- **❌ 不重排就用 Top K**：向量检索是粗排，必加 Rerank。
- **❌ 用长 chunkSize 2000+**：粒度太粗，答案散落在多个 chunk 时召不全。**1000 左右 + overlap 200**。
- **❌ 用短 chunkSize 200-**：粒度太细，召回多但 LLM 看不懂。**根据内容调**。
- **❌ 上传不流式**：大文件直接 OOM。**用 `lazyLoad`**。
- **❌ 嵌入限流报错没处理**：嵌入 API 限流，要分批 + 退避重试。
- **❌ 不评估上线**：上完不知道好不好，**先评估再上线**。
- **❌ 重复上传浪费钱**：用 hash 去重 + 增量更新。
- **❌ Metadata 没规划**：上线后发现需要按时间过滤但 metadata 没存。**上线前设计 schema**。

## 与原生实现对比

| 概念 | node-llm 手写 | LangChain 进阶 |
|------|---------------|----------------|
| 检索 | 余弦相似度 Top K | 混合 + 重排 + 改写 + metadata |
| 嵌入 | `embed()` 单条 | `embedDocuments` 分批 + 并发 |
| 存储 | `MiniVectorStore` 内存 | Chroma/Milvus/Pinecone |
| 上传 | 一次性 | 流式 + 分批 + 去重 + 增量 |
| 评估 | 无 | LangSmith + LangEval |

## 小结

- **检索质量靠四道关**：Query 改写 → 混合检索 → 重排序 → Context 压缩。
- **Query 改写**：MultiQuery（多路召回）/ HyDE（用答案嵌入检索）。
- **混合检索**：向量 + BM25 + metadata 过滤，用 `EnsembleRetriever` 整合。
- **重排序**：粗排 Top 50 → Cohere/bge-reranker 精排 Top 5。
- **Metadata 设计**：上线前想清楚要按什么过滤，schema 提前定。
- **上传优化**：分批、并发、流式、去重（hash）、增量（watcher）。
- **评估先行**：Recall、Precision、忠实度都得测，A/B 对比优化效果。
- **生产降级**：RAG 失败要 fallback 到简化版，至少不报错。

RAG 进阶学完。下一章（如果你继续）可以探索**多模态 RAG**（图片、PDF 表格、音频检索），或回到 [langgraph 笔记](/langgraph/00-目录索引) 学习多 Agent 编排。
