# DeepAgents (TS) 从 0 到 1 学习笔记

> 面向**熟悉 JS/TS、了解 LangChain 基础但没用过 DeepAgents** 的开发者
> 基于 **deepagentsjs（TypeScript 版）**，与 LangChain.js / LangGraph 同生态

---

## 为什么要学 DeepAgents

写过一个普通 ReAct agent（模型 + 工具循环）的人，多半踩过这些坑：任务一长它就**忘记最初目标**、上下文越滚越长直到 **token 爆炸**、遇到大任务**不会拆解**只会闷头一步步试、所有中间产物都塞在对话里**没法复用**。

DeepAgents 在 LangGraph 之上给了一套**开箱即用的「通用高级 agent 架构」**，用四个组合拳解决复杂长任务：

- **规划**：agent 主动维护一份 todo 清单（`write_todos`），每步对照更新，治「跑偏」和「遗忘」
- **文件系统**：中间产物落盘（`write_file`/`read_file`），不塞进对话历史，治「上下文爆炸」
- **子代理委派**：主代理用 `task` 把子任务派给独立上下文的子代理，治「单线程吃不下」
- **自动摘要**：接近 token 上限时自动压缩历史，治「长对话失忆」

所有这些能力都做成**可插拔中间件**拼进一个栈里--这就是 `createDeepAgent()` 一行调用背后发生的事。

---

## 学习路径（建议顺序阅读）

| #   | 笔记                                                  | 主题                                            | 关键词                                           |
| --- | ----------------------------------------------------- | ----------------------------------------------- | ------------------------------------------------ |
| 01  | [入门与核心概念](01-introduction.md)                  | DeepAgents 定位、四大局限、中间件栈思想、架构   | createDeepAgent、中间件栈、LangGraph             |
| 02  | [快速开始与中间件架构](02-quickstart-architecture.md) | 安装、全参数表、5 个内置中间件、backend、自定义 | todoList/filesystem/subAgent/summarization/patch |
| 03  | [规划与文件系统](03-planning-filesystem.md)           | write_todos、文件系统工具、自动摘要、完整示例   | 规划、落盘、token 压缩                           |
| 04  | [子代理委派](04-subagents.md)                         | task 工具、subagents 配置、专用 vs 通用子代理   | 委派、并行、独立上下文                           |
| 05  | [自定义扩展与实战](05-customize-deploy.md)            | 自定义工具/中间件、interruptOn、Skills、部署    | extend+run、Sandbox、ACP、生产建议               |

---

## 核心心智模型（一图速记）

```
              ┌─────────────────────────────────────────┐
              │   createDeepAgent() = 模型 + 中间件栈     │
              └─────────────────────────────────────────┘
                                  │
        ┌──────────┬──────────────┼──────────────┬──────────────┐
        ▼          ▼              ▼              ▼              ▼
   规划中间件   文件系统中间件  子代理中间件    摘要中间件     补丁中间件
   todoList     filesystem     subAgent        summarization  patchToolCalls
     │            │              │                │              │
     ▼            ▼              ▼                ▼              ▼
  write_todos  write_file       task          自动压缩历史   跨供应商
  (工具)       read_file        (工具)         (无需工具)     工具调用兼容
               list_files
               fetch_url
```

**一句话**：DeepAgents 的所有能力（规划、记忆、委派、压缩）都以**中间件**形式注入，每个中间件再向 agent 暴露对应的**工具**。你写的还是普通 LangGraph agent 调用，只是背后多了一整条能力栈。

---

## 如何使用这套笔记

1. **按 01 -> 05 顺序通读**，每篇都假设读过前面的内容
2. 每篇末尾有**速查表**，可当手册随时回查
3. 读完后 `npm install deepagents` 起个最小 demo，亲手跑一遍 `createDeepAgent`
4. 遇到具体问题，按下方「我想理解…」索引定位

---

## 我想理解…（一句话索引）

| 我想理解…                                  | 看这篇                              |
| ------------------------------------------ | ----------------------------------- |
| DeepAgents 到底比普通 ReAct agent 多了什么 | [01](01-introduction.md)            |
| `createDeepAgent` 返回的是什么             | [01](01-introduction.md)            |
| 怎么安装、怎么跑第一个 agent               | [02](02-quickstart-architecture.md) |
| `createDeepAgent` 每个参数什么意思         | [02](02-quickstart-architecture.md) |
| 内置 5 个中间件分别干嘛                    | [02](02-quickstart-architecture.md) |
| `backend` 是什么，状态存哪                 | [02](02-quickstart-architecture.md) |
| `write_todos` 怎么治「跑偏」               | [03](03-planning-filesystem.md)     |
| 为什么要把中间产物写文件                   | [03](03-planning-filesystem.md)     |
| 自动摘要什么时候触发                       | [03](03-planning-filesystem.md)     |
| `task` 工具怎么委派子代理                  | [04](04-subagents.md)               |
| `subagents` 配置项有哪些                   | [04](04-subagents.md)               |
| 专用子代理 vs 通用子代理                   | [04](04-subagents.md)               |
| 怎么加自己的工具                           | [05](05-customize-deploy.md)        |
| `extend + run` 模式怎么用                  | [05](05-customize-deploy.md)        |
| 怎么在写文件前等用户批准                   | [05](05-customize-deploy.md)        |
| Skills 技能模式是什么                      | [05](05-customize-deploy.md)        |
| 怎么在沙箱里跑代码                         | [05](05-customize-deploy.md)        |
| 怎么把 agent 暴露成服务                    | [05](05-customize-deploy.md)        |
| 生产环境要注意什么                         | [05](05-customize-deploy.md)        |

---

## 版本说明

- 笔记基于 **deepagentsjs（TypeScript 版）**，与 LangChain.js / LangGraph.js 同生态
- 默认模型 `anthropic:claude-sonnet-4-6`，可替换为任意 LangChain 兼容模型（如 `ChatOpenAI`）
- 内置工具仅包含：`write_todos`、`task`、`write_file`、`read_file`、`list_files`、`fetch_url`，其余能力由你通过 `tools` / `middleware` 注入

---

## 参考资源

- [deepagentsjs GitHub](https://github.com/langchain-ai/deepagentsjs)（源码与 issue，API 细节以源码为准）
- [LangChain Deep Agents 文档](https://docs.langchain.com/docs/agents/deep-agents)（设计动机与概念）
- [LangGraph.js 文档](https://langchain-ai.github.io/langgraphjs/)（底层 agent 运行时，理解中间件机制必读）

> 建议把这 5 篇当「地图」，源码与官方文档当「字典」--地图帮你建立全局，字典解决具体 API。

---

去搭一个能自己规划、自己写文件、会委派的 agent 吧！
