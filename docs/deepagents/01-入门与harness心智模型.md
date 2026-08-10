# 01 - 入门与 harness 心智模型

> 🔗 **想看底层原理？** Deep Agents 建在 LangGraph 之上。本章的「agent 循环、工具调用」在 langgraph 里有最透明的状态图实现。对照阅读，秒懂 harness 帮你打包了什么：
> - [langgraph/01 - 入门与核心概念](/langgraph/01-入门与核心概念)
> - [langgraph/04 - Agent与工具](/langgraph/04-Agent与工具)

## 本章概述

> 你在 langgraph 里已经会建 StateGraph、写 ReAct 循环了。但任务一长——要读写文件做草稿、要派子任务给隔离上下文、要在上下文爆炸前自动摘要——纯 langgraph 就得手写一堆胶水。Deep Agents 把这些打包成「harness」：一个开箱即用、可扩展、每一块都能换掉的 agent。本章建立 harness 心智模型：三层架构、createDeepAgent、middleware 栈。

## 一、Deep Agents 是什么

Deep Agents 是 LangChain 出品的**开源 agent harness**——一个有主见（opinionated）、开箱即用的 agent，且每一块都能 extend / override / replace。一句话：

> 它把「文件系统、子代理、上下文管理、Skills、人机协作」这些长任务 agent 的通用能力，内置成一组可插拔的 middleware，套在 LangGraph 的 `create_agent` 之上，让你一行代码得到一个能规划、能读写文件、能管理自己上下文的自治 agent。

它**不是 LangGraph 的替代，而是上层**。LangGraph 是图运行时，`create_agent` 是最小 agent 循环，Deep Agents 是在 `create_agent` 上加了四大支柱的 harness。

> 灵感来自 Claude Code：把「什么让一个通用 agent 真正好用」沉淀成默认值。官方 README 原话——"Inspired by Claude Code: an attempt to identify what makes it general-purpose, and push that further."

### 与「直接用 langgraph」的对比

回想 langgraph 第 4 章：你用 `createReactAgent` 建了个 ReAct agent，能调工具、能循环。但要做「调研后写报告」这种长任务，还得自己补：

| 维度       | 纯 langgraph                | Deep Agents                          |
| ---------- | --------------------------- | ------------------------------------ |
| agent 循环 | `createReactAgent` 手搭     | `createDeepAgent` 内置               |
| 文件草稿   | 自己接 `fs` / 状态字段      | `FilesystemMiddleware` 内置          |
| 上下文爆炸 | 自己写截断 / 摘要           | `SummarizationMiddleware` 自动       |
| 子任务派发 | 自己建子图 + Send           | `SubAgentMiddleware` + task 工具     |
| 可复用技能 | 自己设计工具包              | Skills（SKILL.md 按需加载）          |
| 持久记忆   | 自己接 Store                | memory 配置内置                      |

> **关键认知**：Deep Agents 没有魔法，它内部就是 LangGraph。你在 langgraph 手写的那些循环、状态、工具节点，Deep Agents 用 middleware 包了一层。理解了 langgraph，再用 Deep Agents 就知道每块对应什么。

## 二、为什么要 harness：langgraph 之后的痛点

LangGraph 已经能编排任意 agent 了，为什么还要 Deep Agents？因为**长任务 agent 有几件反复要做的事**，每次手写又烦又容易出错：

1. **用文件做草稿**：长任务的中间结果（大纲、代码片段、检索到的资料）不该全堆在 `messages` 里——既占 token 又难检索。agent 需要一个能 `read/write/edit` 的文件系统当「外部记忆」。
2. **派子任务**：大任务拆成几个独立的子任务，各自跑在**隔离的上下文窗口**里，跑完把结果合并回来，避免主上下文被子任务细节撑爆。
3. **上下文管理**：几百轮下来，`messages` 会超过模型 token 上限。需要**主动摘要**（达到阈值就压缩历史）+ **被动兜底**（真溢出了就紧急摘要）。
4. **可复用技能**：「发 PR」「查日志」「跑测试」这类操作想跨 agent 复用，且**只在需要时加载**（不占基础上下文）。

Deep Agents 把这四件事做成四大支柱，全用 middleware 实现。

> 对照 langgraph：这四件事你在 langgraph 里**都能做**——文件用状态字段或外部 Store、子任务用子图 + Send、摘要写个截断节点、技能用工具分组。但每次都要从头搭。Deep Agents 给了你**带默认值的现成实现**，且每个默认值都能换掉。

## 三、三层架构：LangGraph -> create_agent -> Deep Agents

记住这张层级，后面所有概念都是它的展开：

| 层                          | 是什么            | 提供什么                                                       |
| --------------------------- | ----------------- | -------------------------------------------------------------- |
| **LangGraph**               | 图运行时          | StateGraph / 节点 / 边 / Checkpointer / streaming / interrupt  |
| **LangChain `create_agent`**| 最小 agent harness| agent 循环（模型 <-> 工具的 ReAct 循环），轻量                 |
| **Deep Agents**             | opinionated harness | `create_agent` + filesystem + subagents + context mgmt + skills |

> 类比：LangGraph 是「发动机」，`create_agent` 是「裸车」，Deep Agents 是「带导航、空调、自动驾驶的整车」——你能直接开走，也能拆了重装。

**关键**：三层**可组合**。任何 LangGraph 的 `CompiledStateGraph` 都能作为 Deep Agent 的子代理塞进去（见 [06 篇](/deepagents/06-子代理Subagents)）。所以你不会被困在 harness 里——需要自定义编排时，随时退回 langgraph 手搓一张图，再挂回 harness。

## 四、最小示例：createDeepAgent

来写第一个 Deep Agent：能规划、能读写文件、能管理上下文。

::: code-group

```typescript [TypeScript]
import { ChatOpenAI } from '@langchain/openai';
import { createDeepAgent } from 'deepagents';

// 一行得到一个开箱即用的 agent
const agent = createDeepAgent({
  model: new ChatOpenAI({ model: 'gpt-4o', temperature: 0 }),
  systemPrompt: '你是一个研究助手，善于规划任务、读写文件、汇总结果。',
});

// 调用方式与 langgraph 一致（底层就是 CompiledStateGraph）
const result = await agent.invoke({
  messages: [{ role: 'user', content: '调研 LangGraph 并写一份摘要到 report.md' }],
});
```

```python [Python]
from langchain_openai import ChatOpenAI
from deepagents import create_deep_agent

# 一行得到一个开箱即用的 agent
agent = create_deep_agent(
    model=ChatOpenAI(model='gpt-4o', temperature=0),
    system_prompt='你是一个研究助手，善于规划任务、读写文件、汇总结果。',
)

# 调用方式与 langgraph 一致（底层就是 CompiledStateGraph）
result = agent.invoke({
    'messages': [{'role': 'user', 'content': '调研 LangGraph 并写一份摘要到 report.md'}],
})
```

:::

就这么多。这个 agent 已经能：

- 自己**拆任务**（写 todos）
- **读写文件**（内置 `read_file` / `write_file` / `edit_file` / `ls` / `grep`）
- 上下文太长时**自动摘要**
- 需要时**派子任务**给隔离上下文

**对照 langgraph 第 4 章**：那边你要 `new StateGraph` + `addNode` + `addConditionalEdges` + `ToolNode` + `.compile()` 才能得到一个 ReAct 循环；这边一个 `createDeepAgent` 全包了，还多送你文件系统和上下文管理。

> `agent` 本质是一个 LangGraph `CompiledStateGraph`，所以 langgraph 的 `.invoke` / `.stream` / Checkpointer / interrupt **全都继承可用**（见 [08 篇](/deepagents/08-记忆与人机协作) 人机协作、[09 篇](/deepagents/09-工具MCP与生产部署) 生产部署）。

## 五、最大心智模型：一切皆 Middleware

这是学 Deep Agents 最需要建立的核心认知。

**Deep Agents 的本质就一句话**：

> `createDeepAgent` = `create_agent`（agent 循环）+ 一组 **middleware**（每个 middleware 往 agent 上加一块能力）。

| 概念              | 含义                                                         |
| ----------------- | ------------------------------------------------------------ |
| **middleware**    | 包裹 agent 的拦截层，能加工具、改系统提示、拦截模型调用      |
| **middleware 栈** | 多个 middleware 依次套在 agent 外，状态和请求穿过整条链      |
| **内置 middleware** | `FilesystemMiddleware` / `SubAgentMiddleware` / `SummarizationMiddleware` 等 |

```
              用户请求 invoke({ messages })
                        │
                        ▼
   ┌────────────────────────────────────────────┐
   │  SummarizationMiddleware  （太长就摘要）   │  ← 外层先拦截
   ├────────────────────────────────────────────┤
   │  SubAgentMiddleware       （task 派子任务）│
   ├────────────────────────────────────────────┤
   │  FilesystemMiddleware     （read/write…）  │
   ├────────────────────────────────────────────┤
   │  create_agent  ← agent 循环（模型 <-> 工具）│  ← 最内层
   └────────────────────────────────────────────┘
                        │
                        ▼
                  LangGraph 运行时
```

> **middleware 的本质**就是 langgraph 里「包裹节点的拦截逻辑」。你在 langgraph 第 3 章学的节点 / 边是**结构**；middleware 是**横切关注点**——它不改图结构，而是在 agent 调用前后插入逻辑（加工具、截断消息、派任务）。详见 [02 篇](/deepagents/02-Middleware架构与扩展)。

## 六、harness 的四大支柱

记住这四块，后面每篇逐一拆解：

| 支柱         | 内置 middleware       | 干什么                              | 详见                                         |
| ------------ | --------------------- | ----------------------------------- | -------------------------------------------- |
| **文件系统** | `FilesystemMiddleware`| read/write/edit/ls/grep/glob，可插拔后端 | [04 篇](/deepagents/04-文件系统与沙箱后端)            |
| **子代理**   | `SubAgentMiddleware`  | task 工具派子任务到隔离上下文       | [06 篇](/deepagents/06-子代理Subagents)               |
| **上下文管理**| `SummarizationMiddleware` | 主动摘要 + 溢出兜底            | [05 篇](/deepagents/05-规划与上下文管理)              |
| **Skills**   | （按需加载机制）      | SKILL.md 可复用技能包               | [07 篇](/deepagents/07-Skills技能系统)                |

加上**规划**（todos，agent 自己拆任务写计划）和**记忆 / 人机协作**（memory + interruptOn），构成完整 harness。

> 四大支柱不是必须全用——它们都是 middleware，不想要就 `excludedMiddleware` 移除（除必需的 `FilesystemMiddleware` / `SubAgentMiddleware` 外）。见 [02 篇](/deepagents/02-Middleware架构与扩展)。

## 七、一次调用的完整流程

理解这张图，就理解了 Deep Agents 的一半：

```
agent.invoke({ messages: [{role:'user', content:'调研 X 并写报告'}] })
        │
        ▼
  1. middleware 栈预处理
     │   SummarizationMiddleware 检查消息长度，超阈值就先摘要
     │   各 middleware 把自己的工具（read_file / task / …）注入
     └─-> 带上全部工具 + 系统提示的请求
        │
        ▼
  2. create_agent 的 agent 循环（langgraph 的 ReAct）
     │   模型决定：直接答 / 调工具 / 写 todos
     ├─-> 调 write_file 工具 -> FilesystemMiddleware 执行 -> 回到模型
     ├─-> 调 task 工具 -> SubAgentMiddleware 派子任务 -> 结果合并回主状态
     └─-> 模型判定完成
        │
        ▼
  3. middleware 栈后处理 -> 返回最终 messages
```

harness 的本质：**agent 循环还是 langgraph 那套（模型 <-> 工具），middleware 在循环外面包了一圈「能力」和「拦截」**。

> 对照 langgraph 第 4 章：步骤 2 的 agent 循环，就是你在 langgraph 手写的 ReAct 图。Deep Agents 没换发动机，只是加了导航和空调。

> **ReAct = Reasoning + Acting**。步骤 2 的循环里，每一轮模型调用就是一次「推理」：模型读历史消息，想下一步该干嘛（直接答？调哪个工具？任务拆成哪些 todos？）；工具执行结果是「观察」，喂回模型进入下一轮推理。Deep Agents 的角色是**给「行动」配齐装备**（文件、子代理、技能、shell），而「推理」本身发生在模型内部--harness 不干预模型怎么想，只决定「它能干什么、调用前后插入什么逻辑」。

这也解释了为什么 Deep Agents **模型无关**：推理能力取决于你接的模型（GPT / Claude / 通义 / 本地），换更强的模型，循环里的每一步「想」得更准；harness 那套行动装备照旧。接 **reasoning model**（带 extended thinking 的 Claude、o1、DeepSeek-R1）时，模型的思考过程会作为 thinking 内容进入 messages--这部分会占上下文，[05 篇](/deepagents/05-规划与上下文管理) 会讲 SummarizationMiddleware 怎么处理它。

## 与 langgraph 对比

| 概念          | langgraph 手写                  | Deep Agents                              |
| ------------- | ------------------------------- | ---------------------------------------- |
| agent 循环    | `createReactAgent` / 手搭 StateGraph | `createDeepAgent` 内置               |
| 文件读写      | 自己接 fs 或状态字段            | `FilesystemMiddleware` + 可插拔 backend  |
| 上下文管理    | 自己写截断 / 摘要节点           | `SummarizationMiddleware` 自动           |
| 子任务        | 子图 + Send                     | `SubAgentMiddleware` + task 工具         |
| 扩展机制      | 加节点 / 加边                   | 加 / 换 / 删 middleware                  |
| 调用          | `graph.invoke`                  | `agent.invoke`（底层一样）               |
| 流式 / 持久化 / HITL | 原生支持                  | **继承 langgraph，全部可用**             |

> Deep Agents 没有改变底层逻辑——还是「模型 <-> 工具」的循环。它把长任务 agent 反复要写的胶水（文件、摘要、子任务、技能）打包成 middleware，给了带默认值的现成实现。

## 常见陷阱与最佳实践

- **把它当 langgraph 黑盒**：Deep Agents 底层就是 `CompiledStateGraph`。遇到问题别慌，用 langgraph 的调试思路（stream 看每步、Checkpointer 看状态）都适用。
- **以为必须用全部 middleware**：四大支柱里除 `FilesystemMiddleware` / `SubAgentMiddleware` 是必需 scaffolding，其余可移除。不需要摘要就 `excludedMiddleware: ['SummarizationMiddleware']`（见 02 篇）。
- **systemPrompt 写太短**：Deep Agents 的默认提示已包含规划 / 文件使用指引，但你的领域约束（输出格式、禁忌操作）要写进 `systemPrompt`，否则 agent 按默认行为走。
- **忘记 backend 默认是内存**：不配 `FilesystemMiddleware` 的 backend 时，文件只活在内存里，进程结束就没了。要落盘用 `FilesystemBackend`（见 04 篇）。
- **recursionLimit 误解**：Deep Agents 默认 `recursionLimit: 10_000`，为长任务留足空间。别因 langgraph 默认 25 就以为这里也是——长任务会跑很多步。
- **工具调用都是 async**：和 langchainjs / langgraph 一样，`invoke` 是 `async`，忘 `await` 拿到的是 Promise。

## 速查表

| 项               | 关键信息                                                                |
| ---------------- | ----------------------------------------------------------------------- |
| npm 包           | `deepagents`                                                            |
| 核心 API         | `createDeepAgent({ model, tools, systemPrompt, middlewares, skills, memory })` |
| 调用             | `agent.invoke({ messages })` / `agent.stream({ messages })`             |
| 底层             | LangGraph `create_agent` + `CompiledStateGraph`                         |
| 扩展机制         | middleware（加 / 换 / 删）                                              |
| 必需 middleware  | `FilesystemMiddleware` / `SubAgentMiddleware`                           |
| 可选 middleware  | `SummarizationMiddleware` 等                                            |
| 沙箱后端包       | `@langchain/node-vfs` / `@langchain/deno` / `@langchain/daytona`         |
| ACP 服务器       | `deepagents-acp`                                                        |
| 默认 recursionLimit | `10_000`                                                            |

## 小结

- Deep Agents = **开箱即用的 agent harness**，建在 LangGraph 的 `create_agent` 之上，灵感来自 Claude Code。
- 它没有魔法，底层就是你在 langgraph 手写的 agent 循环；它把长任务反复要写的胶水（文件系统、子代理、上下文管理、Skills）打包成了**可插拔的 middleware**。
- 最大心智模型：**`createDeepAgent` = `create_agent` + middleware 栈**。每个 middleware 加一块能力，全可 override / replace。
- agent 本质是 `CompiledStateGraph`，langgraph 的 streaming / persistence / HITL 全继承可用。

下一篇，深入扩展机制：middleware 栈如何组装、如何加 / 换 / 删、如何写自定义 middleware——见 [02 Middleware 架构与扩展](/deepagents/02-Middleware架构与扩展)。
