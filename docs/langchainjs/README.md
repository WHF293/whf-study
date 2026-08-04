# LangChain.js 从 0 到 1 学习笔记

> 面向**熟悉 JS/TS 但没用过 LangChain** 的开发者
> 基于 **LangChain.js 最新版 + LangGraph**，覆盖 LCEL 链式调用、核心组件、工具与智能体、RAG 与记忆全链路

---

## 为什么要学 LangChain.js

如果你已经会用 Node.js 直接调 OpenAI 接口，你会很快发现：拼 prompt、解析返回、处理工具调用、维护对话历史、接向量库……每件事都要自己造轮子。LangChain.js 给 LLM 应用开发提供了一套**统一抽象与可组合组件**：

- **统一契约**：所有组件实现 `invoke` / `stream` / `batch`，像水管一样用 `.pipe()` 串联，这就是 LCEL
- **可组合**：Prompt、Model、Parser、Tool、Retriever 都是标准积木，一行 `.pipe()` 拼成链
- **生态集成**：OpenAI / Anthropic 等模型、多种向量库、文档加载器开箱即用
- **Agent 标准方案**：LangGraph 提供图式编排，`createReactAgent` 几行代码起一个智能体

一句话：**把「拼 prompt + 调模型 + 解析结果」这件重复劳动，抽象成可声明、可流式、可组合的管道**。

---

## 学习路径（建议顺序阅读）

| #   | 笔记                                           | 主题                                            | 关键词                                         |
| --- | ---------------------------------------------- | ----------------------------------------------- | ---------------------------------------------- |
| 01  | [入门与核心概念](01-introduction.md)           | 包结构、LCEL 心智模型、调用流程全景             | Runnable、`.pipe()`、包结构                    |
| 02  | [核心组件](02-core-components.md)              | Messages / Models / Prompts / Output Parsers    | ChatPromptTemplate、StringOutputParser         |
| 03  | [LCEL 链式调用与结构化输出](03-lcel-chains.md) | Runnable 接口、并行分支、流式、结构化输出       | RunnableSequence、withStructuredOutput、stream |
| 04  | [工具与智能体](04-tools-agents.md)             | tool/bindTools、createReactAgent、StateGraph    | 工具调用、ReAct Agent、图编排                  |
| 05  | [RAG 检索增强与记忆](05-rag-memory.md)         | RAG 全链路、向量库、短期/长期记忆、Checkpointer | Embeddings、Retriever、InMemoryStore           |

---

## 核心心智模型（一图速记）

```
                       ┌──────────────────────────────┐
                       │  LangChain.js = 可组合管道    │
                       │   一切皆 Runnable (.pipe())   │
                       └──────────────────────────────┘
                                    │
        ┌──────────┬────────────────┼────────────────┬──────────┐
        ▼          ▼                ▼                ▼          ▼
     Prompts    Models        Output Parsers      Tools     Retrievers
   (模板渲染)  (ChatModel)    (解析/结构化)       (函数)    (向量检索)
        │          │                │                │          │
        └──────────┴────────┬───────┴────────────────┴──────────┘
                            ▼
              prompt.pipe(model).pipe(parser)
                            │
                            ▼
                LangGraph 编排 Agent（图 / ReAct）
```

**一句话**：写 LangChain 就是**把组件当水管，用 `.pipe()` 接成管道**；复杂的多步智能体交给 LangGraph 用图来编排。

---

## 如何使用这套笔记

1. **按 01 -> 05 顺序通读**，每篇都假设读过前面的内容
2. 每篇末尾有**速查表**，可当手册随时回查
3. 读完后建个项目，配好 `OPENAI_API_KEY`，把示例亲手跑一遍
4. 遇到具体问题，按下方「我想理解…」索引定位

---

## 我想理解…（一句话索引）

| 我想理解…                      | 看这篇                      |
| ------------------------------ | --------------------------- |
| LangChain.js 到底解决什么问题  | [01](01-introduction.md)    |
| 各个包都是干嘛的               | [01](01-introduction.md)    |
| LCEL / `.pipe()` 是什么        | [01](01-introduction.md)    |
| 一次 LLM 调用的完整流程        | [01](01-introduction.md)    |
| 四种 Message 有什么区别        | [02](02-core-components.md) |
| ChatModel 和 LLM 怎么选        | [02](02-core-components.md) |
| prompt 模板变量怎么插值        | [02](02-core-components.md) |
| 怎么把模型返回解析成字符串     | [02](02-core-components.md) |
| 三件套怎么拼成链               | [02](02-core-components.md) |
| Runnable 接口有哪些方法        | [03](03-lcel-chains.md)     |
| 怎么并行跑多个分支             | [03](03-lcel-chains.md)     |
| 怎么流式输出                   | [03](03-lcel-chains.md)     |
| 怎么让模型返回结构化 JSON      | [03](03-lcel-chains.md)     |
| 怎么定义一个工具               | [04](04-tools-agents.md)    |
| bindTools / tool_choice 怎么用 | [04](04-tools-agents.md)    |
| 怎么几行起一个 agent           | [04](04-tools-agents.md)    |
| StateGraph 怎么自定义 agent    | [04](04-tools-agents.md)    |
| entrypoint / task 函数式编排   | [04](04-tools-agents.md)    |
| RAG 全流程怎么走               | [05](05-rag-memory.md)      |
| 文档怎么切分                   | [05](05-rag-memory.md)      |
| 怎么做长期记忆                 | [05](05-rag-memory.md)      |
| Checkpointer 是干嘛的          | [05](05-rag-memory.md)      |

---

## 版本说明

- 笔记基于 **LangChain.js 最新版**（`langchain` + `@langchain/core` + 各模型包）
- **LangGraph** 是生态里做 agent 编排的标准方案，`createReactAgent` / `StateGraph` / `entrypoint` 均来自 `@langchain/langgraph`
- 经典模块（document_loaders、vectorstores/memory 等）位于 `@langchain/classic/...`
- 文中 API 均为真实可用接口，未列出的包/方法请以官方文档为准

---

## 参考资源

- [LangChain 官方文档（JS）](https://js.langchain.com)（权威，遇到细节以官方为准）
- [LangGraph JS 文档](https://langchain-ai.github.io/langgraphjs/)（Agent 编排首选参考）
- [LangChain.js GitHub](https://github.com/langchain-ai/langchainjs)

> 建议把这 5 篇当「地图」，官方文档当「字典」——地图帮你建立全局，字典解决具体 API。

---

去拼条管道跑起来吧！🚀
