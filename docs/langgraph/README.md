# LangGraph.js 从 0 到 1 学习笔记

> 面向**熟悉 JS/TS、用过 LangChain.js** 的开发者
> 基于 **@langchain/langgraph 最新版**，覆盖图编排、状态管理、Agent、持久化、人机协作、流式、多 Agent 全链路

---

## 为什么要学 LangGraph

你在 [langchainjs 笔记](../langchainjs/README.md) 里已经会拼 `prompt.pipe(model).pipe(parser)` 了。但一旦要做**智能体（Agent）**，链式管道就力不从心：

- **Agent 需要循环**：模型调工具 → 看结果 → 再决定调不调工具，这是个 while 循环，LCEL 是线性的
- **需要状态**：多步之间要共享数据（消息历史、中间结果、计数器），链没有显式状态
- **需要分支**：根据模型返回决定走哪条路（调工具 / 直接回答 / 报错重试）
- **需要记忆**：跨轮对话、断点续跑，链是无状态的
- **需要人介入**：危险操作前暂停等人审批

LangGraph 把这些一次解决：**把工作流建模成「状态图」**——节点做事、边决定走向、状态贯穿全局。

- **图式编排**：节点（Node）+ 边（Edge）声明式描述流程，天然支持循环与分支
- **一等公民状态**：State 是共享数据结构，每个节点读写，Reducer 控制合并策略
- **持久化内置**：Checkpointer 让图可中断、可恢复、有记忆
- **人机协作（HITL）**：`interrupt` 一行代码暂停，`Command(resume)` 恢复
- **多 Agent**：子图组合、supervisor 调度，把复杂系统拆成小 Agent

一句话：**LangChain.js 解决「拼管道」，LangGraph 解决「编排智能体」**。链是直线，图是网。

---

## 学习路径（建议顺序阅读）

| #   | 笔记                                            | 主题                                                 | 关键词                                      |
| --- | ----------------------------------------------- | ---------------------------------------------------- | ------------------------------------------- |
| 01  | [入门与核心概念](01-introduction.md)            | 三要素 State/Node/Edge、建图三步、第一个图、调用方式 | StateGraph、addNode、compile、invoke/stream |
| 02  | [状态与 Reducer](02-state-and-reducers.md)      | Annotation、MessagesAnnotation、Reducer 合并策略     | Annotation.Root、reducer、addMessages       |
| 03  | [节点、边与条件路由](03-nodes-edges-routing.md) | 节点函数、addConditionalEdges、Command 路由、子图    | 条件边、Command.goto、Send、subgraph        |
| 04  | [Agent 与工具](04-agent-tools.md)               | createReactAgent、ToolNode、手写 ReAct 循环          | prebuilt、bindTools、tool_calls             |
| 05  | [持久化与记忆](05-persistence.md)               | Checkpointer、thread_id、断点恢复、长期记忆          | MemorySaver、thread_id、InMemoryStore       |
| 06  | [人机协作](06-human-in-the-loop.md)             | interrupt 暂停、Command 恢复、审批/编辑模式          | interrupt、Command(resume)                  |
| 07  | [流式输出](07-streaming.md)                     | streamMode、values/updates/messages、streamEvents    | streamMode、token 级流、LLM token           |
| 08  | [多 Agent 编排](08-multi-agent.md)              | supervisor、子图组合、Send 扇出、Agent 间通信        | supervisor、multi-agent、map-reduce         |

---

## 核心心智模型（一图速记）

```
                    ┌────────────────────────────────────┐
                    │   LangGraph = 状态机 + LLM 编排     │
                    │   节点做事 · 边定走向 · 状态贯穿全局  │
                    └────────────────────────────────────┘
                                   │
         ┌───────────┬─────────────┼──────────────┬─────────────┐
         ▼           ▼             ▼              ▼             ▼
       State       Nodes         Edges        Compile       Runtime
     (共享数据)   (函数/逻辑)   (走向决策)    (固化结构)    (调用执行)
         │           │             │              │             │
         │  读写 ↓   │  返回更新    │  普通/条件    │  checkpointer│ invoke/stream
         │           │             │  Command     │  HITL        │ thread_id
         └───────────┴──────┬──────┴──────────────┴─────────────┘
                              ▼
                 ┌─────────────────────────────┐
                 │  graph.invoke({input})      │
                 │  graph.stream({input})      │
                 └─────────────────────────────┘
```

**一句话**：写 LangGraph 就是**定义状态 → 加节点加边 → compile 成图 → invoke/stream 跑起来**。复杂 Agent 循环、断点续跑、人机审批，都是图的不同形态。

---

## 如何使用这套笔记

1. **按 01 → 08 顺序通读**，每篇假设读过前面的内容（01 的三要素在后面每篇都会用到）
2. 每篇末尾有**速查表**，可当手册随时回查
3. 读完后建个项目：`npm i @langchain/langgraph @langchain/core @langchain/openai zod`，配好 `OPENAI_API_KEY`，把示例亲手跑一遍
4. 建议配合 [langchainjs 笔记](../langchainjs/README.md) 一起看——本笔记假设你已理解 Message / Model / Tool 等基础组件

---

## 我想理解…（一句话索引）

| 我想理解…                          | 看这篇                          |
| ---------------------------------- | ------------------------------- |
| LangGraph 到底解决什么问题         | [01](01-introduction.md)        |
| State / Node / Edge 三要素是什么   | [01](01-introduction.md)        |
| 怎么建第一个图并跑起来             | [01](01-introduction.md)        |
| invoke 和 stream 怎么调            | [01](01-introduction.md)        |
| 状态怎么定义、怎么更新             | [02](02-state-and-reducers.md)  |
| Reducer 是干嘛的、为什么要累加     | [02](02-state-and-reducers.md)  |
| MessagesAnnotation 怎么用          | [02](02-state-and-reducers.md)  |
| 条件路由怎么写                     | [03](03-nodes-edges-routing.md) |
| 怎么在节点里动态跳转到别的节点     | [03](03-nodes-edges-routing.md) |
| 子图怎么嵌套                       | [03](03-nodes-edges-routing.md) |
| 怎么几行起一个 Agent               | [04](04-agent-tools.md)         |
| 怎么手写 ReAct 循环                | [04](04-agent-tools.md)         |
| ToolNode 是干嘛的                  | [04](04-agent-tools.md)         |
| 怎么让 Agent 有记忆、能断点续跑    | [05](05-persistence.md)         |
| thread_id 是什么                   | [05](05-persistence.md)         |
| 怎么做长期记忆（跨会话）           | [05](05-persistence.md)         |
| 怎么在危险操作前暂停等人审批       | [06](06-human-in-the-loop.md)   |
| interrupt / Command(resume) 怎么用 | [06](06-human-in-the-loop.md)   |
| 怎么流式输出节点更新               | [07](07-streaming.md)           |
| 怎么拿到 LLM token 级流            | [07](07-streaming.md)           |
| 怎么编排多个 Agent 协作            | [08](08-multi-agent.md)         |
| supervisor 模式是什么              | [08](08-multi-agent.md)         |
| 怎么做 map-reduce 扇出             | [08](08-multi-agent.md)         |

---

## 版本说明

- 笔记基于 **@langchain/langgraph 最新版**（`@langchain/langgraph` + `@langchain/core` + 模型包如 `@langchain/openai`）
- 图状态优先用 **Annotation API**（`Annotation.Root`），这是社区最主流写法；同时提及较新的 `StateSchema` Graph API
- prebuilt Agent（`createReactAgent`）、`MemorySaver`、`interrupt`、`Command`、`Send` 均来自 `@langchain/langgraph`
- 文中 API 均为真实可用接口，未列出的方法请以官方文档为准

---

## 参考资源

- [LangGraph 官方文档（JS）](https://langchain-ai.github.io/langgraphjs/)（权威，遇到细节以官方为准）
- [LangGraph 概念文档](https://langchain-ai.github.io/langgraph/concepts/)（概念讲得最透）
- [LangGraph.js GitHub](https://github.com/langchain-ai/langgraphjs)
- [LangChain.js 学习笔记](../langchainjs/README.md)（前置知识：Message / Model / Tool / LCEL）

> 建议把这 8 篇当「地图」，官方文档当「字典」——地图帮你建立全局，字典解决具体 API。

---

去建张图跑起来吧！🚀
