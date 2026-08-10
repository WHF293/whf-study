# 06 - RAG 检索增强

> 🔗 **想看底层原理？** 本章讲的「向量嵌入、语义检索、RAG 注入」，在 node-llm 系列有最简单的手写实现：用原生 `fetch` 调 embedding 接口、手写余弦相似度、手写 `MiniVectorStore`、把检索结果拼进 system prompt。对照阅读，秒懂 LangChain 的 Embeddings / VectorStore / Retriever 帮你封装了什么：
>
> - [node-llm/05 - 向量数据库与语义检索](/node-llm/05-向量数据库与语义检索)

## 本章概述

> 模型的知识有截止日期，也不知道你的私有数据。RAG（检索增强生成）的思路很简单：先从知识库里检索相关片段，再把这些片段塞进 prompt，让模型「看着资料答题」。本章走通 RAG 全链路：加载 -> 切分 -> 嵌入 -> 存储 -> 检索 -> 生成。

## 一、为什么需要 RAG

模型本身有两大短板：**知识会过时**、**不知道私有数据**。

| 问题               | 解法                      |
| ------------------ | ------------------------- |
| 模型不知道私有数据 | RAG：检索相关文档喂给模型 |
| 模型知识截止       | RAG：接最新知识库         |
| 微调太贵           | RAG：改库即生效，无需训练 |

> RAG 的本质就是 node-llm 第 6 章做的：把检索到的记忆注入 system prompt。只不过 node-llm 是注入「用户记忆」，这里是注入「知识文档」。原理完全一样。

## 二、RAG 全流程

RAG 分**离线建库**与**在线问答**两阶段，共六步：

```
【离线：建知识库】
  1. 加载文档   TextLoader
  2. 切分       RecursiveCharacterTextSplitter
  3. 嵌入       OpenAIEmbeddings
  4. 存储       MemoryVectorStore
                │
                ▼
【在线：问答】
  5. 检索       retriever.invoke(question)
  6. 生成       把检索结果塞进 prompt -> model -> parser
```

> 对照 node-llm 第 5 章：node-llm 是手写 `embed()` + `MiniVectorStore` + 手动拼 system。LangChain 把这六步变成了标准组件，每步一个类。

## 三、Document Loaders - 加载

把各种来源变成 `Document` 对象（`pageContent` + `metadata`）：

::: code-group

```typescript
import { TextLoader } from '@langchain/classic/document_loaders/fs/text';
const rawDocs = await new TextLoader('./state_of_the_union.txt').load();
// rawDocs = [{ pageContent: "...", metadata: { source: "..." } }]
```

```python
from langchain_community.document_loaders import TextLoader
raw_docs = TextLoader('./state_of_the_union.txt').load()
# raw_docs = [Document(page_content="...", metadata={"source": "..."})]
```

:::

除了 TextLoader，还有 PDFLoader、WebBaseLoader 等，都在 `@langchain/classic/document_loaders/...`。Loader 的职责就是把异构数据统一成 `Document[]`。

## 四、Text Splitters - 切分

文档太长塞不进上下文，要切成小块。`RecursiveCharacterTextSplitter` 按「段落 -> 句子 -> 字符」递归切，尽量保语义完整：

::: code-group

```typescript
import { RecursiveCharacterTextSplitter } from '@langchain/textsplitters';
const splitter = new RecursiveCharacterTextSplitter({ chunkSize: 1000, chunkOverlap: 0 });
const docs = await splitter.splitDocuments(rawDocs);
```

```python
from langchain_text_splitters import RecursiveCharacterTextSplitter
splitter = RecursiveCharacterTextSplitter(chunk_size=1000, chunk_overlap=0)
docs = splitter.split_documents(raw_docs)
```

:::

| 参数           | 含义                     |
| -------------- | ------------------------ |
| `chunkSize`    | 每块最大字符数           |
| `chunkOverlap` | 相邻块重叠字符数，保连贯 |

> **为什么切分**：embedding 有 token 上限，且小块检索更精准。一篇 10 万字文档整体嵌入，检索时无法定位到具体段落。切成小块，每块独立嵌入、独立被检索。

## 五、Embeddings - 嵌入

把文本变成向量，便于相似度检索：

::: code-group

```typescript
import { OpenAIEmbeddings } from '@langchain/openai';
const embeddings = new OpenAIEmbeddings();
// 默认模型 text-embedding-3-small，1536 维
```

```python
from langchain_openai import OpenAIEmbeddings
embeddings = OpenAIEmbeddings()
# 默认模型 text-embedding-3-small，1536 维
```

:::

**对照 node-llm 第 5 章**：

```javascript
// node-llm：手写 fetch 调 /v1/embeddings
async function embed(text) {
  const res = await fetch('https://api.openai.com/v1/embeddings', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'text-embedding-3-small', input: text }),
  });
  const data = await res.json();
  return data.data[0].embedding; // 1536 维数组
}
```

`OpenAIEmbeddings` 内部就是这段代码。它还封装了批量嵌入（`embedDocuments`）、查询嵌入（`embedQuery`）等。

## 六、Vector Stores - 存储

把向量 + 原文存起来，支持相似度搜索。`MemoryVectorStore` 是内存版，适合开发：

::: code-group

```typescript
import { MemoryVectorStore } from '@langchain/classic/vectorstores/memory';
// fromDocuments 一步完成嵌入 + 存储
const vectorStore = await MemoryVectorStore.fromDocuments(docs, new OpenAIEmbeddings());

// 也可以手动添加
await vectorStore.addDocuments(docs);
```

```python
from langchain_community.vectorstores import MemoryVectorStore
# from_documents 一步完成嵌入 + 存储
vector_store = MemoryVectorStore.from_documents(docs, OpenAIEmbeddings())

# 也可以手动添加
vector_store.add_documents(docs)
```

:::

**对照 node-llm 第 5 章的 `MiniVectorStore`**：

```javascript
// node-llm：手写向量库（内存数组 + 余弦相似度 + 线性扫描）
class MiniVectorStore {
  async add(text, meta = {}) {
    const vector = await this.embed(text);
    this.records.push({ text, vector, meta }); // 存
  }
  async search(query, k = 3) {
    const qVec = await this.embed(query);
    return this.records
      .map(r => ({ ...r, score: cosineSimilarity(qVec, r.vector) })) // 算相似度
      .sort((a, b) => b.score - a.score) // 排序
      .slice(0, k); // 取 top-k
  }
}
```

`MemoryVectorStore` 内部就是这套逻辑：存 `{ text, vector }` + 线性扫描余弦相似度。区别是 LangChain 接口标准化了，生产可无缝换 Pinecone、Chroma 等持久向量库（接口一致）。

> node-llm 第 5 章手写 `MiniVectorStore` 就是为了让你理解 `MemoryVectorStore` 内部在干嘛--没有魔法，就是数组 + 余弦相似度。

## 七、Retriever - 检索

VectorStore 包一层 `asRetriever` 变成 Runnable，可 `.pipe()`：

::: code-group

```typescript
const retriever = vectorStore.asRetriever({ k: 2 }); // 取 top-2 相关
const docs = await retriever.invoke('最近的 FIFA 世界杯谁赢了？');
// docs = [Document, Document]
```

```python
retriever = vector_store.as_retriever(search_kwargs={'k': 2})  # 取 top-2 相关
docs = retriever.invoke('最近的 FIFA 世界杯谁赢了？')
# docs = [Document, Document]
```

:::

> Retriever 是 Runnable，所以能直接进 `.pipe()`，和 prompt、model 无缝拼接。这是 LangChain 相对 node-llm 的优势：node-llm 第 6 章是手动 `memory.search()` 然后手动拼字符串；LangChain 把检索变成了链的一环。

## 八、RAG Chain 完整示例

把检索、格式化、prompt、model、parser 串成一条链：

::: code-group

```typescript
import { RunnableSequence, RunnablePassthrough } from '@langchain/core/runnables';
import { Document } from '@langchain/core/documents';
import { StringOutputParser } from '@langchain/core/output_parsers';
import { ChatPromptTemplate } from '@langchain/core/prompts';
import { ChatOpenAI } from '@langchain/openai';

// 把 Document[] 拼成纯文本
const formatDocs = (docs: Document[]) => docs.map(d => d.pageContent).join('\n\n');

const prompt = ChatPromptTemplate.fromMessages([
  ['system', '根据以下上下文回答问题。\n\n{context}'],
  ['human', '{question}'],
]);
const llm = new ChatOpenAI({ model: 'gpt-4o-mini', temperature: 0 });

const ragChain = RunnableSequence.from([
  {
    context: retriever.pipe(formatDocs), // 检索并格式化
    question: new RunnablePassthrough(), // 透传问题
  },
  prompt,
  llm,
  new StringOutputParser(),
]);

await ragChain.invoke('最近的 FIFA 世界杯谁赢了？');
```

```python
from langchain_core.runnables import RunnablePassthrough
from langchain_core.output_parsers import StrOutputParser
from langchain_core.prompts import ChatPromptTemplate
from langchain_openai import ChatOpenAI

# 把 Document[] 拼成纯文本
def format_docs(docs):
    return '\n\n'.join(d.page_content for d in docs)

prompt = ChatPromptTemplate.from_messages([
    ('system', '根据以下上下文回答问题。\n\n{context}'),
    ('human', '{question}'),
])
llm = ChatOpenAI(model='gpt-4o-mini', temperature=0)

rag_chain = (
    {
        'context': retriever | format_docs,  # 检索并格式化
        'question': RunnablePassthrough(),  # 透传问题
    }
    | prompt
    | llm
    | StrOutputParser()
)

rag_chain.invoke('最近的 FIFA 世界杯谁赢了？')
```

:::

数据流：

```
"问题" ──┬─▶ retriever ─▶ formatDocs ─▶ context ─┐
         │                                          ├─▶ prompt ─▶ llm ─▶ parser ─▶ 回答
         └─▶ RunnablePassthrough ─▶ question ──────┘
```

> 这就是第 03 篇「并行分支」的典型应用：检索分支与透传分支并行，结果合并成 prompt 的两个变量。

在 `RunnableParallel` 的并行结构中：

- **透传分支**：使用 `RunnablePassthrough()`，将上游的原始用户输入（如用户问题）**原样保留**，作为独立字段传递给下游；
- **检索分支**：将同一输入送入 Retriever，完成 RAG 向量检索，生成上下文内容；
- 下游组件（如 Prompt）同时拿到 **`question`（透传）** 和 **`context`（检索结果）**，进行统一处理。



**对照 node-llm 第 6 章的 RAG 注入**：

```javascript
// node-llm 第 6 章：手动检索 + 手动拼 system
const hits = await memory.search(userText, 3);
const context = hits.filter(h => h.score > 0.4).map(h => `- ${h.text}`).join('\n');
history[0].content = `${SYSTEM_BASE}\n\n已知用户信息：\n${context}`;
```

LangChain 的 RAG chain 把「检索 -> 格式化 -> 拼 prompt -> 调模型 -> 解析」串成了声明式管道；node-llm 是手动一步步拼。结果一样，但 LangChain 的链可流式、可组合、可复用。

## 与原生实现对比

| 步骤     | node-llm 原生                      | LangChain                        |
| -------- | ---------------------------------- | -------------------------------- |
| 嵌入     | 手写 `fetch` 调 `/v1/embeddings`   | `new OpenAIEmbeddings()`         |
| 向量库   | 手写 `MiniVectorStore`（数组+余弦） | `MemoryVectorStore` / Pinecone   |
| 检索     | `store.search(query, k)`           | `vectorStore.asRetriever({ k })` |
| 拼接     | 手动拼 system 字符串               | `RunnablePassthrough` + prompt   |
| 持久化   | 手写 `save/load` JSON              | 换持久向量库（接口一致）         |
| 换库     | 重写存储层                         | 换类名，链不变                   |

## 常见陷阱与最佳实践

- **`chunkSize` 调参**：太大检索不精准（块里混了多个话题），太小丢了上下文。常见 500-1000，按实际文档试。
- **`chunkOverlap` 别设 0**：设 50-200 让相邻块有重叠，避免句子被切断丢语义。
- **embedding 维度要和向量库一致**：`text-embedding-3-small` 是 1536 维，换模型要重建库。
- **检索 top-k 不是越多越好**：k 太大塞进 prompt 的无关内容多，反而干扰模型。常见 k=2~5。
- **加相似度阈值**：检索结果里可能有低相关度的，过滤掉 score 低于阈值的（node-llm 第 7 章用 `score > 0.4`）。
- **向量库别入 Git**：`memory.json` / `.pkl` 体积大、是运行产物，加 `.gitignore`。
- **中文 embedding 效果**：OpenAI 的 embedding 对中文尚可，国产模型（BGE、智谱）在中文语义上常更优，接口兼容可替换。
- **RAG 不是万能**：模型需要推理跨多段资料时，单次检索可能不够，考虑多轮检索或 Agentic RAG（让 Agent 自己决定何时检索）。

## 速查表

| 任务         | 关键代码                                                                       |
| ------------ | ------------------------------------------------------------------------------ |
| 加载文本     | `new TextLoader(path).load()`                                                  |
| 切分         | `new RecursiveCharacterTextSplitter({ chunkSize, chunkOverlap })`              |
| 嵌入         | `new OpenAIEmbeddings()`                                                       |
| 内存向量库   | `MemoryVectorStore.fromDocuments(docs, embeddings)`                            |
| 转检索器     | `vectorStore.asRetriever({ k })`                                               |
| RAG 并行分支 | `{ context: retriever.pipe(formatDocs), question: new RunnablePassthrough() }` |
| 相似度搜索   | `vectorStore.similaritySearch(query, k)`                                       |

## 小结

- RAG 用「加载 -> 切分 -> 嵌入 -> 存储 -> 检索 -> 生成」六步让模型回答私有知识。
- 每一步都对应 node-llm 第 5 章的手写实现：`OpenAIEmbeddings` = 手写 `embed()`，`MemoryVectorStore` = 手写 `MiniVectorStore`。
- Retriever 是 Runnable，能进 `.pipe()`，把检索变成链的一环--这是 LangChain 相对手动拼接的核心优势。

下一篇，给 Agent 加上跨会话记忆与状态持久化--见 [07 记忆与持久化](/langchainjs/07-记忆与持久化)。
