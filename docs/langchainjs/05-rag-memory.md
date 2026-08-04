# 05 - RAG 检索增强与记忆

> 面向：已掌握链与 agent、想做知识问答与持久记忆的开发者
> 目标：跑通 RAG 全链路，理解短期/长期记忆与 Checkpointer

---

## 一、为什么需要 RAG 与记忆

模型本身有两大短板：**知识会过时**、**没有用户上下文**。RAG（检索增强生成）用外部知识库补前者，记忆系统补后者。

| 问题               | 解法                      |
| ------------------ | ------------------------- |
| 模型不知道私有数据 | RAG：检索相关文档喂给模型 |
| 模型忘了上轮对话   | 短期记忆：维护消息历史    |
| 跨会话记住用户偏好 | 长期记忆：`InMemoryStore` |

---

## 二、RAG 全流程

RAG 分离线建库与在线问答两阶段，共六步：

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

---

## 三、逐段拆解

### 1. Document Loaders - 加载

把各种来源变成 `Document` 对象（`pageContent` + `metadata`）：

```typescript
import { TextLoader } from '@langchain/classic/document_loaders/fs/text';
const rawDocs = await new TextLoader('./state_of_the_union.txt').load();
```

### 2. Text Splitters - 切分

文档太长塞不进上下文，要切成小块。`RecursiveCharacterTextSplitter` 按「段落 -> 句子 -> 字符」递归切，尽量保语义完整：

```typescript
import { RecursiveCharacterTextSplitter } from '@langchain/textsplitters';
const splitter = new RecursiveCharacterTextSplitter({ chunkSize: 1000, chunkOverlap: 0 });
const docs = await splitter.splitDocuments(rawDocs);
```

| 参数           | 含义                     |
| -------------- | ------------------------ |
| `chunkSize`    | 每块最大字符数           |
| `chunkOverlap` | 相邻块重叠字符数，保连贯 |

### 3. Embeddings - 嵌入

把文本变成向量，便于相似度检索：

```typescript
import { OpenAIEmbeddings } from '@langchain/openai';
const embeddings = new OpenAIEmbeddings();
```

### 4. Vector Stores - 存储

把向量 + 原文存起来，支持相似度搜索。`MemoryVectorStore` 是内存版，适合开发：

```typescript
import { MemoryVectorStore } from '@langchain/classic/vectorstores/memory';
// fromDocuments 一步完成嵌入 + 存储
const vectorStore = await MemoryVectorStore.fromDocuments(docs, new OpenAIEmbeddings());
```

### 5. Retriever - 检索

VectorStore 包一层 `asRetriever` 变成 Runnable，可 `.pipe()`：

```typescript
const retriever = vectorStore.asRetriever({ k: 2 }); // 取 top-2 相关
const docs = await retriever.invoke('最近的 FIFA 世界杯谁赢了？');
```

> Retriever 是 Runnable，所以能直接进 `.pipe()`，和 prompt、model 无缝拼接。生产环境可换 Pinecone、Chroma 等持久向量库，接口一致。

---

## 四、RAG Chain 完整示例

把检索、格式化、prompt、model、parser 串成一条链：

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

数据流：

```
"问题" ──┬─▶ retriever ─▶ formatDocs ─▶ context ─┐
         │                                          ├─▶ prompt ─▶ llm ─▶ parser ─▶ 回答
         └─▶ RunnablePassthrough ─▶ question ──────┘
```

> 这就是第 03 篇「并行分支」的典型应用：检索分支与透传分支并行，结果合并成 prompt 的两个变量。

---

## 五、记忆：短期 vs 长期

### 短期记忆：消息历史

把对话消息保留在状态里（如 `MessagesState`），模型每轮能看到上文。LangGraph 的图天然支持--节点返回的 `messages` 会被 `addMessages` 累加。

| 类型     | 范围          | 实现                         |
| -------- | ------------- | ---------------------------- |
| 短期记忆 | 单次会话      | 消息历史 / `MessagesState`   |
| 长期记忆 | 跨会话/跨用户 | `InMemoryStore`（namespace） |

### 长期记忆：InMemoryStore

`InMemoryStore` 用**命名空间（namespace）**隔离不同用户/场景的记忆，支持按语义检索：

```typescript
import { InMemoryStore } from '@langchain/langgraph';

const store = new InMemoryStore({ index: { embed, dims: 2 } });

// 写入：namespace + key + value
await store.put(['userId', 'chitchat'], 'a-memory', { rules: ['用户喜欢简短语言'] });

// 读取单条
const item = await store.get(['userId', 'chitchat'], 'a-memory');

// 语义搜索
const items = await store.search(['userId', 'chitchat'], { query: '语言偏好' });
```

| 操作     | 代码                                        |
| -------- | ------------------------------------------- |
| 写       | `store.put(namespace, key, value)`          |
| 读单条   | `store.get(namespace, key)`                 |
| 语义搜索 | `store.search(namespace, { query })`        |
| 命名空间 | 数组如 `["userId", "chitchat"]`，起隔离作用 |

> 命名空间通常按 `[用户ID, 场景]` 组织，这样不同用户、不同话题的记忆互不污染。`index` 配置让 `search` 能按语义找，而不只是按 key 取。

---

## 六、Checkpointer 持久化简介

LangGraph 的 **checkpointer** 在每一步后保存图的状态，让 agent 能**中断恢复、回放、分叉**：

- 一次 `invoke` 给个 `thread_id`，状态就按线程保存
- 同一 `thread_id` 再次调用，从上次状态接着跑
- 换 `thread_id` 即开新会话

| 概念        | 作用                             |
| ----------- | -------------------------------- |
| `thread_id` | 线程标识，隔离不同会话的状态     |
| checkpoint  | 某一步的完整图状态快照           |
| 回放/分叉   | 从历史 checkpoint 重跑或走新分支 |

> `InMemoryStore` 是存「记忆条目」的（语义可检索），checkpointer 是存「整个图运行状态」的（按线程恢复），两者互补。生产环境可换持久化后端（如 Postgres）。

---

## 速查表

| 任务         | 关键代码                                                                       |
| ------------ | ------------------------------------------------------------------------------ |
| 加载文本     | `new TextLoader(path).load()`                                                  |
| 切分         | `new RecursiveCharacterTextSplitter({ chunkSize, chunkOverlap })`              |
| 嵌入         | `new OpenAIEmbeddings()`                                                       |
| 内存向量库   | `MemoryVectorStore.fromDocuments(docs, embeddings)`                            |
| 转检索器     | `vectorStore.asRetriever({ k })`                                               |
| RAG 并行分支 | `{ context: retriever.pipe(formatDocs), question: new RunnablePassthrough() }` |
| 长期记忆写入 | `store.put(namespace, key, value)`                                             |
| 长期记忆搜索 | `store.search(namespace, { query })`                                           |
| 线程隔离     | `invoke(input, { configurable: { thread_id } })`                               |

---

## 一句话总结

RAG 用「加载 -> 切分 -> 嵌入 -> 存储 -> 检索 -> 生成」六步让模型回答私有知识，记忆用消息历史管短期、`InMemoryStore` 管长期，checkpointer 让 agent 可中断恢复。

本系列到此结束--把这些积木组合起来，你已能构建从简单问答到带工具、带知识、带记忆的完整 LLM 应用。
