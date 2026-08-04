# 01 - 入门与核心概念

> 面向：熟悉 JS/TS、但没用过 LangChain 的开发者
> 目标：建立 LangChain.js 的全局心智模型，理解包结构、LCEL 与一次调用的完整流程

---

## 一、LangChain.js 是什么

LangChain.js 是用于**构建 LLM 应用的框架**。一句话概括：

> 它把「拼 prompt、调模型、解析返回、调用工具、检索知识、管理记忆」这些 LLM 应用的通用零件，抽象成**可互操作、可组合**的标准组件，并用统一的 Runnable 接口串成管道。

如果你直接用 OpenAI SDK，会写出大量重复胶水代码：手动拼字符串、手动解析 JSON、手动维护消息数组、手动循环工具调用。LangChain 把这些变成声明式的积木。

### 与「直接调 OpenAI SDK」的对比

| 维度     | 直接用 OpenAI SDK           | LangChain.js                                |
| -------- | --------------------------- | ------------------------------------------- |
| Prompt   | 手动拼字符串                | `ChatPromptTemplate` 模板 + 变量插值        |
| 模型切换 | 改 SDK、改调用方式          | 换 `ChatOpenAI` / `ChatAnthropic`，链不变   |
| 输出解析 | 手动 `JSON.parse`、处理异常 | `OutputParser` / `withStructuredOutput`     |
| 工具调用 | 手动循环 `tool_calls`       | `bindTools` + LangGraph 自动循环            |
| 流式     | 自己处理 `for await`        | 统一 `.stream()`                            |
| RAG      | 自己接向量库                | Loader / Splitter / VectorStore / Retriever |

---

## 二、包结构全景

LangChain.js 拆成多个小包，按需安装。核心如下：

| 包                         | 职责                                                                             |
| -------------------------- | -------------------------------------------------------------------------------- |
| `@langchain/core`          | 核心抽象：prompts / messages / runnables / output_parsers / tools / documents    |
| `langchain`                | 高层 API（如 `createAgent`）与经典链                                             |
| `@langchain/openai`        | `ChatOpenAI`、`OpenAIEmbeddings`                                                 |
| `@langchain/anthropic`     | `ChatAnthropic`                                                                  |
| `@langchain/langgraph`     | Agent 图编排：`createReactAgent`、`StateGraph`、`MessagesState`、`InMemoryStore` |
| `@langchain/textsplitters` | `RecursiveCharacterTextSplitter`                                                 |
| `@langchain/classic/...`   | 经典模块：document_loaders、vectorstores/memory 等                               |

安装时按需组合：

```bash
# 三件套最小集
npm install langchain @langchain/openai @langchain/core
# Agent 编排
npm install @langchain/langgraph @langchain/core
# 可选：Anthropic
npm install @langchain/anthropic
# 文本切分
npm install @langchain/textsplitters
```

---

## 三、安装与环境变量

新建一个 Node 项目，安装依赖，配好 API Key 即可开始：

```bash
npm init -y
npm install langchain @langchain/openai @langchain/core
```

环境变量通过 `.env` 注入（模型客户端会自动读取）：

```bash
# .env
OPENAI_API_KEY=sk-xxxxxxxx
ANTHROPIC_API_KEY=sk-ant-xxxxxxxx   # 用 Claude 时需要
```

> 模型对象也支持构造参数显式传 `apiKey`，但推荐用环境变量，避免密钥进代码。

---

## 四、最大心智模型：LCEL — 一切皆 Runnable

这是学 LangChain 最需要建立的核心认知。

**LCEL（LangChain Expression Language）** 的核心就一句话：

> 所有组件都实现 `Runnable` 接口（`invoke` / `stream` / `batch`），因此都可以用 `.pipe()` 像水管一样串联。

| 概念       | 含义                                                   |
| ---------- | ------------------------------------------------------ |
| `Runnable` | 所有组件的统一接口，提供 `invoke` / `stream` / `batch` |
| `.pipe()`  | 把上一步的输出作为下一步的输入，串成链                 |
| 链         | 多个 Runnable 用 `.pipe()` 串起来形成的管道            |

最经典的「三件套」：

```typescript
import { ChatOpenAI } from '@langchain/openai';
import { ChatPromptTemplate } from '@langchain/core/prompts';
import { StringOutputParser } from '@langchain/core/output_parsers';

// 1. 模型 2. 提示模板 3. 输出解析器 —— 三个都是 Runnable
const model = new ChatOpenAI({ model: 'gpt-4o-mini', temperature: 0 });
const prompt = ChatPromptTemplate.fromMessages([
	['system', '你是一个有用的助手。'],
	['human', '{user_input}'],
]);
const parser = new StringOutputParser();

// 用 .pipe() 串成链：prompt -> model -> parser
const chain = prompt.pipe(model).pipe(parser);
const result = await chain.invoke({ user_input: '你好' });
```

数据像水一样从 prompt 流向 model，再流向 parser。**记住这张图，后面所有内容都是它的扩展。**

---

## 五、组件全景

```
                        ┌─────────────────────────┐
                        │    一次 LLM 调用管道     │
                        └─────────────────────────┘
                                    │
   ┌────────────┬────────────┬──────┴───────┬────────────┬────────────┐
   ▼            ▼            ▼              ▼            ▼            ▼
 Prompts     Messages     Models      Output Parsers   Tools      Retriever
 (模板)     (对话表示)   (ChatModel)   (解析/结构化)   (函数)     (向量检索)
   │            │            │              │            │            │
   └────────────┴────────────┴──────┬───────┴────────────┴────────────┘
                                    ▼
                          全部实现 Runnable 接口
                          全部可用 .pipe() 串联
                                    │
                                    ▼
                  LangGraph 在管道之上做 Agent 图编排
                 （createReactAgent / StateGraph / entrypoint）
```

---

## 六、一次调用的完整流程

理解这张图，就理解了 LangChain.js 的一半：

```
调用 chain.invoke({ user_input: "你好" })
        │
        ▼
  1. prompt.render({ user_input: "你好" })
     │   把变量插值进模板，生成消息列表
     └─→ [SystemMessage, HumanMessage("你好")]
        │
        ▼
  2. model.invoke(messages)
     │   把消息列表发给 LLM
     └─→ AIMessage("你好！有什么可以帮你的吗？")
        │
        ▼
  3. parser.parse(aiMessage)
     │   从 AIMessage 里取出字符串
     └─→ "你好！有什么可以帮你的吗？"
        │
        ▼
  最终返回字符串结果
```

三件套的本质：**Prompt 负责「把变量变成消息」，Model 负责「把消息变成 AI 消息」，Parser 负责「把 AI 消息变成你要的格式」**。

---

## 七、与 Python 版 / LangGraph 的关系

| 关系               | 说明                                                                   |
| ------------------ | ---------------------------------------------------------------------- |
| 与 Python 版       | 同源设计，API 高度对应；JS 版专为 Node/Bun/Edge 设计，部分模块路径不同 |
| 与 LangGraph       | LangGraph 是生态里做 **agent 编排**的标准方案，已并入官方主推          |
| `createReactAgent` | 来自 `@langchain/langgraph/prebuilt`，是最简的 ReAct 智能体            |
| `StateGraph`       | LangGraph 的图式编排，用于自定义多步 agent 流程                        |

> 简单链用 LCEL 的 `.pipe()`；多步、带循环、带状态的智能体用 LangGraph 的图。两者无缝衔接。

---

## 速查表

| 项           | 关键信息                                                  |
| ------------ | --------------------------------------------------------- |
| 核心包       | `@langchain/core` / `langchain` / `@langchain/openai`     |
| Agent 包     | `@langchain/langgraph`                                    |
| 统一接口     | `Runnable`：`invoke` / `stream` / `batch`                 |
| 串联方式     | `.pipe()`                                                 |
| 三件套       | `ChatPromptTemplate` → `ChatModel` → `StringOutputParser` |
| 环境变量     | `OPENAI_API_KEY` / `ANTHROPIC_API_KEY`                    |
| 文本切分包   | `@langchain/textsplitters`                                |
| 经典模块路径 | `@langchain/classic/...`                                  |

---

## 一句话总结

LangChain.js = **一组实现 Runnable 接口的可组合组件 + 用 `.pipe()` 串成的管道**，复杂 agent 交给 LangGraph 用图编排。

下一篇，我们逐个拆解核心组件：Messages、Models、Prompts、Output Parsers。
