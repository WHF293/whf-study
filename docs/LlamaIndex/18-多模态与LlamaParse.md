# 第 18 章：多模态与 LlamaParse

> [上一章](/LlamaIndex/17-可观测性与评估)我们给 RAG 装上了"眼睛"（可观测性）和"考卷"（评估）。这最后一章聊两件事：**多模态**（让 LLM 看得见图片、让索引装得下图文）和 **LlamaParse**（把 PDF 里的表格、图表这些"难啃的骨头"变成干净的 markdown）。最后做一个整个系列的双语言能力总回顾与技术选型建议，正式收官。

## 本章概述

用前端生态类比：**多模态 LLM ≈ 浏览器的 `<img>` vs `<canvas>`**。

- 纯文本 LLM 像只认字符串的旧式 SSR 模板；多模态 LLM 则像 `<img>` 标签--你把图片"贴"进消息里，模型直接看图说话；
- `MultiModalVectorStoreIndex`（Python 独有）像给图片和文本各建一个 `<canvas>` 图层，检索时两图层分别算相似度再融合排序；
- **LlamaParse ≈ 云端的 OCR++**：普通 PDF 阅读器（PyPDF）像 `innerText` 抓取--只能拿到裸文字，表格成了一行乱码；LlamaParse 是云端解析 API，能把表格、图表、复杂版式还原成结构化 markdown，相当于给 PDF 做了一次"语义级渲染"。

**一句话理解**：多模态解决"输入不只有文字"，LlamaParse 解决"文档不只有文字"。两者合起来，RAG 才能吃下真实世界的文档。

## 18.1 多模态 LLM：让模型看图

### Python 版本：MultiModalLLM + image Document

Python 里多模态模型实现统一的 `MultiModalLLM` 接口，图片以 `Document` 形式传入：

```python
# pip install llama-index llama-index-llms-openai
from llama_index.core import SimpleDirectoryReader
from llama_index.multi_modal_llms.openai import OpenAIMultiModal

# 1. 用 Reader 把图片读成 image Document（内部为 base64）
image_documents = SimpleDirectoryReader(
    input_files=["./data/car.jpg"]
).load_data()

# 2. 创建多模态 LLM（gpt-4o 系列原生支持图片输入）
mm_llm = OpenAIMultiModal(model="gpt-4o-mini", max_new_tokens=512)

# 3. 图文问答：prompt 是文字，image_documents 是图片
response = mm_llm.complete(
    prompt="描述这张图片里的车，并估计它的价格区间。",
    image_documents=image_documents,
)
print(response)
```

多张图对比也是同一个调用（`image_documents` 是列表）：

```python
image_documents = SimpleDirectoryReader(
    input_files=["./data/car_a.jpg", "./data/car_b.jpg"]
).load_data()
response = mm_llm.complete(
    prompt="这两张图里的车有什么区别？", image_documents=image_documents
)
```

### TypeScript 版本：消息里塞图片

TS 没有 `MultiModalLLM` 抽象，但 OpenAI / Gemini 的多模态消息可以直接传。用 OpenAI Responses API 风格的 content 数组：

```typescript
// npm i llamaindex @llamaindex/openai
import { openai } from "@llamaindex/openai";

const llm = openai({ model: "gpt-4o-mini" });

// 方式一：传图片 URL（content 变成数组，文字和图片混排）
const response = await llm.chat({
  messages: [
    {
      role: "user",
      content: [
        { type: "input_text", text: "描述这张图片里的车。" },
        {
          type: "input_image",
          image_url: "https://example.com/car.jpg",
          detail: "auto", // low / high / auto，影响识别精度与费用
        },
      ],
    },
  ],
});
console.log(response.message.content);
```

本地图片没有 URL？转成 base64 data URL 再传：

```typescript
import fs from "node:fs/promises";

const base64 = await fs.readFile("./data/car.jpg", "base64");
const response = await llm.chat({
  messages: [
    {
      role: "user",
      content: [
        { type: "input_text", text: "描述这张图片里的车。" },
        {
          type: "input_image",
          image_url: `data:image/jpeg;base64,${base64}`,
        },
      ],
    },
  ],
});
```

用 Gemini 的话，content 类型换成 `text` / `image`（base64 + mimeType）：

```typescript
// npm i @llamaindex/google
import { gemini, GEMINI_MODEL } from "@llamaindex/google";
import fs from "node:fs";

const llm = gemini({ model: GEMINI_MODEL.GEMINI_2_0_FLASH });
const result = await llm.chat({
  messages: [
    {
      role: "user",
      content: [
        { type: "text", text: "What's in this image?" },
        {
          type: "image",
          data: fs.readFileSync("./image.jpg").toString("base64"),
          mimeType: "image/jpeg",
        },
      ],
    },
  ],
});
```

注意：不同 provider 的 content 类型名不一致（OpenAI 的 `input_image` vs Gemini 的 `image`），这是 TS 端没有统一 `MultiModalLLM` 抽象的代价--类比前端：就像各家浏览器内核的私有 API，得按厂商写适配层。

## 18.2 多模态索引与检索

> ⚠️ **仅 Python 支持**：TS 版**没有** `MultiModalVectorStoreIndex`。TS 的替代方案是"多模态聊天 + 纯文本索引"组合：用多模态 LLM 先给图片生成文字描述，把描述当普通文本建索引，检索命中后再把原图喂给多模态 LLM 回答（即"文字代理检索"）。

### MultiModalVectorStoreIndex：图文双索引

思路：文本和图片各建一个向量库（图片需要**图像 embedding 模型**，如 CLIP），检索时两边各自搜，再融合排序：

```text
文档集 ──┬─ 文本节点 ──文本 embedding──> 文本向量库 ─┐
        │                                            ├─ 融合排序 ─> Top-K（图文混合）
        └─ 图片节点 ──图像 embedding──> 图像向量库 ─┘
query（文本或图片）同样双路检索
```

```python
# pip install llama-index-embeddings-clip git+https://github.com/openai/CLIP.git
# 也支持多模态 API 嵌入模型（如 Voyage / OpenAI clip 兼容服务）
from llama_index.core import SimpleDirectoryReader
from llama_index.core.indices.multi_modal import MultiModalVectorStoreIndex
from llama_index.multi_modal_llms.openai import OpenAIMultiModal

# 读取混合文档：目录里同时有 .txt 和 .jpg/.png
documents = SimpleDirectoryReader("./mixed_data").load_data()

# 建多模态索引（需要配置图像 embedding 模型，如 CLIP）
index = MultiModalVectorStoreIndex.from_documents(documents)

# 文搜图：检索出相关的图片节点
retriever = index.as_retriever(similarity_top_k=2)
retrieved = retriever.retrieve("红色的跑车")

# 交给多模态 LLM 生成最终答案（SimpleMultiModalQueryEngine 会自动组装图文）
mm_llm = OpenAIMultiModal(model="gpt-4o-mini")
query_engine = index.as_query_engine(llm=mm_llm, similarity_top_k=2)
response = query_engine.query("数据集里最贵的车长什么样？")
```

一个省钱的变体：如果每张图都有文字描述（caption），可以走纯文本 embedding 检索，完全跳过图像 embedding 模型：

```python
# is_image_to_text=True：图片用它的文字描述做 embedding，不装 CLIP 也能跑
index = MultiModalVectorStoreIndex(nodes=image_with_text_nodes, is_image_to_text=True)
```

这其实就是把上面 TS 替代方案的"文字代理"思路内置化了。

## 18.3 LlamaParse：云端的文档解析 API

### 它解决什么问题

[第 3 章](/LlamaIndex/03-数据加载Reader全家桶)的普通 PDF reader 只能抽裸文本，遇到这些就抓瞎：

- **表格**：列对齐全丢，变成一串数字黏在一起；
- **图表**：折线图柱状图里的信息完全拿不到；
- **多栏排版 / 扫描件**：文字顺序错乱或根本没有文字层。

LlamaParse 是 LlamaCloud 提供的云端解析 API（拿表格、图表、复杂版式特别在行），把 PDF 转成干净的 markdown，之后就能接 [第 4 章](/LlamaIndex/04-文本切分NodeParser与Transformations)的 `MarkdownNodeParser` 走结构化切分。免费额度大约每天 1000 页，重度使用按页付费。

### Python 版本

```python
# pip install llama-index-readers-llama-parse
# 环境变量：LLAMA_CLOUD_API_KEY=llx-...（在 cloud.llamaindex.ai 获取）
from llama_parse import LlamaParse

parser = LlamaParse(
    result_type="markdown",  # "markdown" 或 "text"
    verbose=True,
)

# 同步单个 / 批量
documents = parser.load_data("./financial_report.pdf")
documents = parser.load_data(["./a.pdf", "./b.pdf"])

# 异步版本（推荐在 notebook 里配合 nest_asyncio 使用）
# documents = await parser.aload_data("./financial_report.pdf")

print(documents[0].text[:500])  # 表格已经变成 markdown 表格语法
```

想更精细地控制解析行为，传 `parsing_instructions`（自然语言描述你要什么）：

```python
parser = LlamaParse(
    result_type="markdown",
    parsing_instructions="这是一份财报，请把所有表格完整提取为 markdown 表格，保留数字单位。",
)
```

解析结果接 RAG 的完整姿势：

```python
from llama_index.core import VectorStoreIndex
from llama_parse import LlamaParse

docs = LlamaParse(result_type="markdown").load_data("./report.pdf")
index = VectorStoreIndex.from_documents(docs)
answer = index.as_query_engine().query("Q1 的毛利率是多少？")
# 因为表格是结构化 markdown，答案里的数字终于"有据可查"
```

### TypeScript 版本：好消息，TS 是支持的

查证结果：TS 包里内置了 `LlamaParseReader`，能力与 Python 端基本对齐（同样走 LlamaCloud API）：

```typescript
import { LlamaParseReader } from "llamaindex";

const parser = new LlamaParseReader({
  apiKey: process.env.LLAMA_CLOUD_API_KEY,
  resultType: "markdown",
  parsingInstructions: "Extract data from the tables.",
});

const documents = await parser.loadData("./report.pdf");

// 也可以作为 SimpleDirectoryReader 的 PDF 提取器，批量处理目录
import { SimpleDirectoryReader } from "llamaindex";

const reader = new SimpleDirectoryReader();
const allDocs = await reader.loadData({
  directoryPath: "./data",
  fileExtractor: { ".pdf": parser },
});
```

如果所用的 llamaindex 版本没带这个 reader，兜底方案是直接调 LlamaParse 的 REST API（它本质上就是个 HTTP 服务）：

```typescript
// 兜底：直接调 REST API（upload -> poll -> 拿 markdown）
const res = await fetch("https://api.cloud.llamaindex.ai/api/parsing/upload/file", {
  method: "POST",
  headers: {
    Authorization: `Bearer ${process.env.LLAMA_CLOUD_API_KEY}`,
  },
  body: formData, // FormData 里放 PDF 文件与 result_type 等参数
});
// 返回 job id 后轮询 /api/parsing/job/{job_id}/result/markdown 拿结果
```

## 18.4 LiteParse 简介：本地优先的轻量解析

LlamaParse 强但依赖云端，隐私敏感 / 内网 / 纯文本文档的场景用不上这么重的武器。LlamaIndex 生态里对应的是 **LiteParse**：

- **本地优先、不需要 API key**，适合纯文本密集、版式简单的文档（普通合同、文章、报告）；
- 以 npm 包形式提供（全局安装，Node 18+），也可作为 coding agent 的 `liteparse` skill 使用；
- 定位是"LlamaParse 的本地平替"：复杂表格、图表、扫描件还是得交给 LlamaParse，简单文档用 LiteParse 又快又免费。

```bash
# 作为 CLI 工具全局安装使用
npm i -g liteparse
```

选型口诀：**版式简单走本地 LiteParse，表格图表走云端 LlamaParse，兜底还有 PyPDF / MarkItDown 这类免费 reader**（见[第 3 章](/LlamaIndex/03-数据加载Reader全家桶)）。

## 18.5 系列收官：双语言能力总回顾与技术选型

这是全系列最后一节。18 章下来，Python 与 TS 的能力地图可以总结成一张表：

| 能力 | Python | TS | 备注 |
|---|---|---|---|
| 基础 RAG（索引/检索/查询/流式） | ✅ | ✅ | TS 覆盖核心路径，质量可用 |
| ChatEngine / 记忆 | ✅ | ✅ | |
| Agent + 工具 | ✅ | ✅ | API 形态差异大 |
| Workflows 事件驱动编排 | ✅ | ❌ | 第 15 章 |
| PropertyGraphIndex 知识图谱 | ✅ | ❌ | 第 16 章 |
| 评估 / 可观测 instrumentation | ✅ | ❌（基本缺失） | 第 17 章 |
| 多模态聊天（看图说话） | ✅ | ✅ | content 类型按 provider 各写一套 |
| 多模态索引检索 | ✅ | ❌（文字代理替代） | 本章 18.2 |
| 复杂文档解析（LlamaParse） | ✅ | ✅ | 双端对齐的少数"高级"能力 |
| IngestionPipeline 缓存、增量 refresh | ✅ | ⚠️ | 第 4、6 章 |

### 什么时候选 Python

- **数据管道 / 离线处理**：摄入、切分、索引构建、批量评估，这些"重活"Python 的工具链完整度碾压；
- **需要评估与可观测性**：要跑 Faithfulness / hit rate 这类考卷，或者要接 Phoenix / Langfuse 做深度观测；
- **复杂编排**：Workflows、多 Agent、知识图谱索引；
- **团队算法背景偏 ML**：与 embedding 微调、开源模型生态（HuggingFace）无缝衔接。

### 什么时候选 TS

- **产品本身是 Node 全栈**：RAG 能力嵌在 Next.js / NestJS 应用里，不想为了一条查询链路多养一个 Python 服务；
- **需求是标准 RAG**：索引 + 检索 + 查询 + 流式 + 多模态聊天，TS 全部拿得下；
- **前后端类型共享**：消息、文档、节点的 TS 类型可以直接复用到前端。

### 常见的混合架构

实践中很多团队是"两条腿走路"：

```text
Python 离线服务：LlamaParse 解析 -> IngestionPipeline -> 建索引 -> 定期跑评估
        │（结果落库）
        ▼
共享向量数据库（Qdrant / pgvector，见第 8 章）
        ▲（查询）
TS 在线服务：llamaindex 检索 + 生成 + 流式输出，直接服务前端
```

离线用 Python 吃满工具链，在线用 TS 贴着业务跑--向量数据库是两个世界之间天然的"接口层"。

## 常见陷阱与最佳实践

1. **图片 base64 很大，注意消息体积**。一张高清图 base64 后轻松几 MB，多图对比时请求体暴涨；能传 URL 就传 URL，本地图先压缩或降分辨率（`detail: "low"` 也能省不少钱）。
2. **多模态不是免费的**。图像 token 计费远高于文本，`TokenCountingHandler`（第 17 章）统计的数字可能明显小于账单--图像 token 走另一套计算规则。
3. **CLIP 这类图像 embedding 与文本 embedding 不在一个空间**。`MultiModalVectorStoreIndex` 需要专门的图像 embedding 模型，别拿 `text-embedding-3-small` 去嵌图片；没有图像模型就用 `is_image_to_text=True` 走文字描述。
4. **LlamaParse 的 `parsing_instructions` 值得认真写**。默认解析对复杂表格的还原度一般，一句"请把表格完整提取为 markdown 并保留单位"常常能显著提升质量。
5. **LlamaParse 是异步云端任务**。大 PDF 解析要几十秒，批量处理时用 `aload_data` 并控制并发；生产环境把解析结果缓存下来，别每次建索引都重新付费解析一遍。
6. **扫描件（纯图片 PDF）普通 reader 完全无解**，必须走 LlamaParse（或自建 OCR）；别在 PyPDF 上白费调试时间。
7. **TS 多模态 content 结构按 provider 记忆容易混**。建议在项目里封一个 `buildImageMessage(url | base64, provider)` 工具函数，把差异藏进适配层。

## 速查表

| 需求 | Python | TS |
|---|---|---|
| 图文问答 | `OpenAIMultiModal(...).complete(prompt, image_documents=...)` | `llm.chat({ messages: [{ content: [{ type: "input_text" }, { type: "input_image", image_url }] }] })` |
| 本地图片输入 | `SimpleDirectoryReader(input_files=[...]).load_data()` | base64 data URL（OpenAI）或 `{ type: "image", data, mimeType }`（Gemini） |
| 图文混合索引 | `MultiModalVectorStoreIndex.from_documents(docs)` | ❌ 图片转文字描述建普通索引 |
| 图像 embedding 免配置 | `MultiModalVectorStoreIndex(nodes, is_image_to_text=True)` | ❌ |
| PDF 转 markdown | `LlamaParse(result_type="markdown").load_data(...)` | `new LlamaParseReader({ resultType: "markdown" }).loadData(...)` |
| 批量解析目录 | `parser.load_data([...])` | `SimpleDirectoryReader` + `fileExtractor: { ".pdf": parser }` |
| 解析指令定制 | `parsing_instructions="..."` | `parsingInstructions: "..."` |
| 本地轻量解析 | LiteParse（无 API key） | LiteParse（npm 全局安装，Node 18+） |
| 免费兜底 PDF | PyPDF / MarkItDownReader | ❌ 用 LlamaParseReader 或 REST API |

## 小结

- 多模态分两层：**看图说话**（Python 的 `MultiModalLLM` 统一抽象 vs TS 按 provider 手拼 content 数组）和**图文索引检索**（`MultiModalVectorStoreIndex` 仅 Python，TS 用"文字代理"思路替代）；
- LlamaParse 是双端对齐的少数高级能力：云端解析 PDF 表格/图表成 markdown，Python 与 TS 都有官方 reader，TS 实在不行还能直接调 REST API；
- LiteParse 补上"本地、免费、轻量"那一档，选型看文档复杂度；
- 全系列收官：Python 胜在工具链完整（编排、评估、观测、多模态索引），TS 胜在与 Node 业务无缝集成（标准 RAG + 多模态聊天够用），混合架构用向量数据库做接口层是常见解法。

18 章到这里就全部结束了--从 `pip install llama-index` 到混合架构选型，这条链路你已经完整走过一遍。想回看任何章节，欢迎回到[目录索引](/LlamaIndex/00-目录索引)。
