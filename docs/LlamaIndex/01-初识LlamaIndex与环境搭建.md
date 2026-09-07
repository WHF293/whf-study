# 第 1 章：初识 LlamaIndex 与环境搭建

> 在动手之前，先回答三个问题：LlamaIndex 是什么？它和 LangChain 有什么区别？为什么同一个框架要分 Python 版和 TS 版？这一章把概念捋清楚，然后把两个语言的开发环境都搭起来，最后各跑通一个"最小可运行"的 RAG 程序。

## 本章概述

用 JS 生态类比：**LlamaIndex 之于 LLM 应用，就像 Next.js 之于 Web 应用**--它不是一个"什么都管"的庞然大物，而是围绕一个明确的核心场景（把你的数据接进 LLM）提供一整套分层抽象。

- 想让 LLM 回答**你自己数据**的问题（文档、数据库、Notion、聊天记录）？这是 RAG，LlamaIndex 的看家本领；
- 想让 LLM **自主调用工具、多步推理**？这是 Agent，LlamaIndex 也有一套（Python 端的 `FunctionAgent` / `Workflows`）。

**一句话理解**：LlamaIndex = 数据框架（Data Framework for LLM Applications），主链路是 `数据摄入 -> 索引 -> 检索 -> 查询`，外加一层 Agent 编排。

### 与 LangChain 的定位差异

前端同学可以这样类比：LangChain 像 **NestJS**，LlamaIndex 像 **Next.js**--前者大而全、抽象层层叠叠（链、Agent、记忆、工具、回调……），什么都能做但也更重；后者围绕"数据 + LLM"这条主线做得更深更专。

| | LlamaIndex | LangChain |
|---|---|---|
| 核心定位 | 数据框架：索引与检索为中心 | 通用 LLM 编排：链与 Agent 为中心 |
| RAG 支持 | 一等公民，索引/检索器/后处理分层极细 | 支持，但需要自己组装的零件更多 |
| Agent/编排 | Python 有 FunctionAgent + Workflows | 更早成名，生态与教程更多 |
| 学习曲线 | 概念少而清晰（Document/Node/Index/Retriever） | 概念多，版本迭代快、破坏性变更多 |

本系列笔记同时也覆盖了 LangChain JS 版（见 [langchainjs 笔记](/langchainjs/00-目录索引)），两边对照着看会更清楚。

## 1.1 两个语言版本的现实差距

这是贯穿全系列最重要的一件事：**LlamaIndex 的 Python 版和 TS 版不是"同一个框架的两种语言绑定"，而是功能量级完全不同的两个产品**。

- **Python 版**（`llama-index` 0.14.x）：功能最全、更新最快。核心包 `llama-index-core` + 上百个集成包（`llama-index-llms-*` / `llama-index-readers-*` / `llama-index-vector-stores-*`）；
- **TS 版**：0.10 之后重构为 scoped 包结构--核心包叫 `llamaindex`，OpenAI 集成是 `@llamaindex/openai`，读文件是 `@llamaindex/readers`，工作流是 `@llamaindex/workflow`。核心 RAG 路径（索引/检索/查询/聊天）都覆盖，但整体明显落后：没有 Workflows、没有知识图谱索引、评估框架基本缺失（详见[目录页的能力差异总表](/LlamaIndex/00-目录索引)）。

所以选型建议很直接：

1. **快速原型 / 内部工具 / 全栈 JS 团队**：TS 版够用，技术栈统一；
2. **生产级 RAG / 需要 Agent 编排和评估**：选 Python 版，遇到 Python-only 能力时 TS 没有平替。

## 1.2 Python 环境搭建

### 方式一：一把梭安装（适合学习和原型）

```bash
# 建议先建虚拟环境（类比 Node 项目的 node_modules 隔离）
python -m venv .venv
source .venv/bin/activate   # Windows cmd: .venv\Scripts\activate.bat

pip install llama-index
```

`pip install llama-index` 装的是一个"启动包"（starter bundle），它会连带装上 `llama-index-core`、OpenAI 的 LLM/embedding 集成和一批常用文件 reader--开箱即用，但依赖较重。

### 方式二：按需安装（适合生产，依赖干净）

```bash
pip install llama-index-core                # 只有核心抽象，不含任何模型集成
pip install llama-index-llms-openai         # OpenAI LLM 集成
pip install llama-index-embeddings-openai   # OpenAI embedding 集成
pip install llama-index-readers-file        # 本地文件 reader（PDF/Word/Markdown…）
```

类比 npm：`pip install llama-index` ≈ 把 `llama-index-core` 和一堆 `@llamaindex/*` 官方包一次装齐；按需安装 ≈ 只装主包再手动加依赖。生产项目推荐后者，避免几百 MB 的无用集成。

> ⚠️ **仅 Python 支持**：TS 端没有这种"core + 数百个集成包"的细粒度生态。TS 的集成包数量少得多（`@llamaindex/openai`、`@llamaindex/readers`、`@llamaindex/workflow`、`@llamaindex/env` 等十几个），没有 PDF/Notion/数据库这类长尾集成，替代方案见[第 3 章](/LlamaIndex/03-数据加载Reader全家桶)。

## 1.3 Node / TypeScript 环境搭建

```bash
mkdir my-rag-app && cd my-rag-app
npm init -y
npm i llamaindex @llamaindex/openai
```

包结构对照（类比 `@nestjs/core` 与 `@nestjs/platform-express` 的关系）：

| 包 | 作用 |
|---|---|
| `llamaindex` | 核心包：`Document`、`VectorStoreIndex`、`Settings`、`SentenceSplitter` 等 |
| `@llamaindex/openai` | OpenAI 的 LLM 与 embedding 实现（`openai`、`OpenAI`、`OpenAIEmbedding`） |
| `@llamaindex/readers` | 少量数据 reader（生态远小于 Python 的 LlamaHub） |
| `@llamaindex/workflow` | 事件驱动工作流（与 Python 的 Workflows 不是一回事，见第 15 章） |

### ⚠️ ESM 是硬要求

TS 版大量使用 `import` 语法与顶层 `await`，实践上要求 **ESM**。最省心的配置：

```json
// package.json
{
  "type": "module",
  "scripts": {
    "start": "tsx src/index.ts"
  },
  "devDependencies": {
    "tsx": "^4"
  }
}
```

```bash
npm i -D tsx typescript
npm start
```

要点：

1. `"type": "module"` 必须加，否则 `import` 报错；
2. 用 `tsx` 跑 TS 最省心（类似前端同学熟悉的 `vite-node`）；用 `ts-node` 的话要 `--loader ts-node/esm`，坑多；
3. `tsconfig.json` 里把 `module` 设为 `"NodeNext"` 或 `"ESNext"`，并允许 `resolveJsonModule`。

## 1.4 配置 OPENAI_API_KEY

两个语言默认都从环境变量 `OPENAI_API_KEY` 读取（也可以在构造 LLM 时显式传入 `api_key` / `apiKey`）。

**Python**：推荐 `python-dotenv` 管理：

```bash
pip install python-dotenv
```

```python
# .env 文件内容：OPENAI_API_KEY=sk-xxxx
from dotenv import load_dotenv
load_dotenv()  # 之后 LlamaIndex 会自动读到 OPENAI_API_KEY
```

**Node**：Node 20.6+ 原生支持 `--env-file`，不需要额外依赖：

```bash
node --env-file=.env src/index.ts
```

也可以用 `cross-env`、`dotenv`，或者直接在 shell 里 `export OPENAI_API_KEY=sk-xxxx`（Windows PowerShell 是 `$env:OPENAI_API_KEY="sk-xxxx"`）。

安全提醒：`.env` 务必进 `.gitignore`，别学某些公司把 key 提交到公开仓库。

## 1.5 第一个可运行示例

场景：本地放一个 `data/essay.txt`，问 LLM"这篇文章的作者在大学做了什么"。这就是最小 RAG。

### Python 版

```python
# first_rag.py
# pip install llama-index
from llama_index.core import (
    VectorStoreIndex,
    SimpleDirectoryReader,
    Settings,
)
from llama_index.llms.openai import OpenAI

# 全局配置：设定默认 LLM（不设的话默认用 gpt-4o-mini 之类的 OpenAI 模型）
Settings.llm = OpenAI(model="gpt-4o-mini")

# 1. 读文件 -> Document 列表
documents = SimpleDirectoryReader("./data").load_data()

# 2. 一条龙：切分 Node -> 算 embedding -> 建索引
index = VectorStoreIndex.from_documents(documents)

# 3. 查询
query_engine = index.as_query_engine()
response = query_engine.query("作者在大学里做了什么？")
print(response)
```

```bash
python first_rag.py
```

### TypeScript 版

```typescript
// src/first-rag.ts
import fs from "node:fs/promises";
import { openai, OpenAIEmbedding } from "@llamaindex/openai";
import {
  Document,
  Settings,
  VectorStoreIndex,
} from "llamaindex";

// TS 的 Settings 同样是全局单例，但 embedding 通常要显式指定
Settings.llm = openai({ model: "gpt-4o-mini" });
Settings.embedModel = new OpenAIEmbedding();

async function main() {
  // 1. TS 的 Reader 生态小，本地文件最稳的做法就是 fs.readFile
  const text = await fs.readFile("./data/essay.txt", "utf-8");
  const document = new Document({ text, id_: "essay" });

  // 2. 同样是三合一，但注意：TS 是异步的，必须 await！
  const index = await VectorStoreIndex.fromDocuments([document]);

  // 3. 查询
  const queryEngine = index.asQueryEngine();
  const { message } = await queryEngine.query({
    query: "作者在大学里做了什么？",
  });
  console.log(message.content);
}

main();
```

```bash
npm start   # 即 tsx src/first-rag.ts
```

跑通后你应该看到一段由 `gpt-4o-mini` 生成的中文回答，且内容来自你的 `essay.txt` 而不是模型的幻觉--恭喜，RAG 主链路已经通了。回头看这五行代码其实覆盖了整个框架的主干：**读（Reader）-> 切（NodeParser）-> 嵌（Embedding）-> 索（Index）-> 查（QueryEngine）**，后面十几章都是在把这条线拆开讲细。

## 常见陷阱与最佳实践

1. **Python 一把梭装错地方**。`pip install llama-index` 直接装进了全局 Python 是新人最常见的事故。永远先建虚拟环境，就像 Node 项目不会往全局 `node_modules` 里装依赖一样。
2. **TS 项目用 CommonJS**。`require("llamaindex")` 会直接炸。老项目迁移时先确认 `package.json` 的 `"type": "module"`，或改用 `.mjs` 后缀。
3. **忘记 `.env` 没加载**。报 `No API key found for OpenAI` 时，先检查环境变量真的注入了（`echo $OPENAI_API_KEY`），再查拼写。
4. **第一次跑很慢且花钱**。`from_documents` 会对每个切片调 embedding 接口，大文件第一次建索引要几十秒并消耗 token--这是正常的，后续章节会讲持久化避免重复构建。
5. **Python 和 TS 的 API 命名风格不同**。Python 是 `from_documents` / `as_query_engine`（snake_case），TS 是 `fromDocuments` / `asQueryEngine`（camelCase），且 TS 几乎全是异步的。照抄 Python 教程的 TS 代码必错。
6. **版本对齐**。Python 端集成包版本要和 `llama-index-core` 匹配（`pip install -U llama-index` 全家桶一起升级）；TS 端 `llamaindex` 与 `@llamaindex/openai` 也建议同批升级，避免类型对不上。

## 速查表

| 需求 | Python | TS |
|---|---|---|
| 一键安装 | `pip install llama-index` | `npm i llamaindex @llamaindex/openai` |
| 精简安装 | `llama-index-core` + 按需集成包 | 只有主包 + 少量 `@llamaindex/*` |
| 核心导入 | `from llama_index.core import ...` | `import { ... } from "llamaindex"` |
| OpenAI 集成 | `llama-index-llms-openai` 包 | `@llamaindex/openai` 包 |
| 全局配置 | `Settings.llm = OpenAI(...)` | `Settings.llm = openai({...})` |
| API Key | 环境变量 `OPENAI_API_KEY` | 同左（`node --env-file=.env`） |
| 最小 RAG | `VectorStoreIndex.from_documents(docs)` | `await VectorStoreIndex.fromDocuments(docs)` |
| 查询 | `index.as_query_engine().query(q)` | `(await index.asQueryEngine().query({ query }))` |
| 模块体系 | 虚拟环境 venv | ESM（`"type": "module"` + tsx） |

## 小结

- LlamaIndex 是"数据框架"：RAG 是主轴，Agent 是副线；与 LangChain 的差异是"专与深"对"大而全"；
- Python 版 0.14.x 功能最全；TS 版重构为 `llamaindex` + `@llamaindex/*` scoped 包，核心 RAG 可用但整体落后；
- 两种环境都已跑通最小 RAG 示例，主链路是"读 -> 切 -> 嵌 -> 索 -> 查"。

示例里 `SimpleDirectoryReader` 吐出来的 `documents` 到底长什么样？`Document` 和后面频繁出镜的 `Node` 又是什么关系？--[下一章：Document 与 Node 数据模型](/LlamaIndex/02-Document与Node数据模型)，把这条数据流的"原子结构"讲清楚。
