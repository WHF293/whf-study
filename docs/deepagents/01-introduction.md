# 01 - 入门与核心概念

> 面向：熟悉 JS/TS、了解 LangChain agent 基础但没用过 DeepAgents 的开发者
> 目标：建立 DeepAgents 的全局心智模型，理解它如何用「中间件栈」解决长任务的四大痛点

---

## 一、DeepAgents 是什么

DeepAgents 是在 **LangGraph** 之上构建的**通用高级 agent 架构**。一句话概括：

> 普通 LangGraph agent 只给「模型 + 工具循环」，DeepAgents 在它前面塞了一整条中间件栈--把规划、文件系统、子代理委派、自动摘要、跨供应商兼容都做成开箱即用的能力，让你一行 `createDeepAgent()` 就能跑能处理复杂多步任务的 agent。

它的入口只有一个函数：

```typescript
import { createDeepAgent } from 'deepagents';

const agent = createDeepAgent(); // 不传参数也行，模型默认 anthropic:claude-sonnet-4-6
const result = await agent.invoke({
	messages: [{ role: 'user', content: '研究 LangGraph 并把摘要写进 summary.md' }],
});
```

这行调用背后，agent 已经具备了：维护 todo、读写文件、委派子代理、自动压缩历史--全是默认开启的。

---

## 二、普通 agent 的四大局限 vs DeepAgents 解法

写过一个 ReAct loop（模型决定调工具 -> 执行 -> 把结果塞回上下文 -> 再问模型）就明白，任务一复杂它就崩。四大局限：

| 局限           | 普通 ReAct agent 的表现                   | DeepAgents 的解法                                                         |
| -------------- | ----------------------------------------- | ------------------------------------------------------------------------- |
| **不会规划**   | 拿到任务直接开干，中途忘记目标、跑偏      | `todoListMiddleware` 提供 `write_todos`，agent 主动维护待办清单并对照执行 |
| **上下文有限** | 中间产物全塞对话历史，几十轮后 token 爆炸 | `filesystem` 中间件让产物落盘，对话只留指针                               |
| **不会委派**   | 一个上下文扛所有子任务，串行且互相干扰    | `subAgent` 中间件提供 `task` 工具，派给独立上下文的子代理                 |
| **长对话失忆** | 历史太长模型注意力涣散，关键信息被淹没    | `summarization` 中间件接近上限时自动压缩历史                              |

外加一个工程层痛点：不同模型供应商的工具调用格式不统一。`patchToolCalls` 中间件专门做兼容补丁，让你换模型不用改代码。

---

## 三、核心思想：把能力做成可插拔中间件栈

DeepAgents 最关键的设计决策是：**所有高级能力都以中间件形式注入，而不是写死在 agent 主循环里**。

这意味着：

- 每个能力（规划、文件系统、子代理、摘要）都是一个独立的中间件
- 中间件向 agent 暴露对应的**工具**（如 `todoListMiddleware` 暴露 `write_todos`）
- 你可以只开箱用默认栈，也可以用 `middleware` 参数追加自己的中间件
- 不想要某个能力？理论上可以--但 `createDeepAgent` 默认全开，因为它们是协同设计的

| 中间件                           | 提供的工具/能力                                   | 解决的痛点           |
| -------------------------------- | ------------------------------------------------- | -------------------- |
| `todoListMiddleware`             | `write_todos`                                     | 规划、跑偏、遗忘     |
| `createFilesystemMiddleware`     | `write_file`/`read_file`/`list_files`/`fetch_url` | 上下文爆炸、产物复用 |
| `createSubAgentMiddleware`       | `task`                                            | 委派、并行、专业分工 |
| `createSummarizationMiddleware`  | （自动触发，无工具）                              | 长对话失忆           |
| `createPatchToolCallsMiddleware` | （自动触发，无工具）                              | 跨供应商工具调用兼容 |

> 中间件是**架构层**概念，工具是**agent 可调用**的接口。理解这条对应关系，就抓住了 DeepAgents 的骨架。第 02 篇会逐一拆解。

---

## 四、与 LangChain / LangGraph 的关系

很多新手会混淆这三层，理清楚：

| 层级       | 角色                                   | 关系                                                                 |
| ---------- | -------------------------------------- | -------------------------------------------------------------------- |
| LangChain  | 模型/工具/文档的**基础抽象库**         | 提供 `ChatOpenAI`、`tool()` 等可复用组件                             |
| LangGraph  | agent 的**运行时与编排框架**           | 定义「模型-工具循环」、状态图、中间件机制                            |
| DeepAgents | 在 LangGraph 之上的**高级 agent 预设** | `createDeepAgent` 返回的就是一个 LangGraph agent，只是预装了中间件栈 |

关键认知：

- `createDeepAgent(...)` 的返回值**就是一个 LangGraph agent**，所以 `agent.invoke()`、`agent.stream()`、`agent.streamEvents()` 这些 LangGraph API 全部能用
- 传给它的 `model` 是任意 LangChain chat model（`ChatOpenAI`、`ChatAnthropic`、`"anthropic:claude-sonnet-4-6"` 字符串都行）
- 传给它的 `tools` 是任意 LangChain 工具（`tool()` 定义的、`DynamicTool` 都兼容）

```typescript
import { ChatOpenAI } from '@langchain/openai';
import { createDeepAgent } from 'deepagents';

// 它本质还是一个 LangGraph agent，只是预装了能力栈
const agent = createDeepAgent({
	model: new ChatOpenAI({ model: 'gpt-5', temperature: 0 }),
	tools: [myCustomTool],
	systemPrompt: '你是一个研究助手。',
});
```

---

## 五、架构全景

理解这张图，就理解了 DeepAgents 的一半：

```
                    agent.invoke({ messages })
                              │
                              ▼
        ┌─────────────────────────────────────────────┐
        │          内置中间件栈（依次穿过）             │
        │                                             │
        │  1. todoListMiddleware     (规划)            │
        │  2. filesystemMiddleware   (文件系统)        │
        │  3. subAgentMiddleware     (子代理委派)      │
        │  4. summarizationMiddleware(自动摘要)        │
        │  5. patchToolCallsMiddleware(工具调用补丁)   │
        │                                             │
        │  + 你传入的 customMiddleware (拼在栈外)      │
        └─────────────────────────────────────────────┘
                              │
                              ▼
                     ┌─────────────────┐
                     │   LLM 模型      │  ← 默认 anthropic:claude-sonnet-4-6
                     │  (决定下一步)    │
                     └─────────────────┘
                              │
                       模型决定调工具？
                              │
              ┌───────────────┴───────────────┐
              ▼                               ▼
        内置工具                          你的自定义工具
        write_todos                       (tools 参数传入)
        write_file/read_file/list_files
        fetch_url
        task
              │
              ▼
        工具结果回灌上下文 -> 再次穿过中间件 -> 回到模型
        （循环直到模型不再调工具，产出最终回复）
```

注意几个要点：

1. **请求和工具结果都要穿过整条中间件栈**--这就是为什么 `summarization` 能在「接近上限」时自动触发，不需要 agent 主动调用
2. **工具分两类**：内置工具（由中间件提供）+ 自定义工具（你传入的）。对模型来说没区别，都是可调用的工具
3. **backend 是状态/文件的存放地**，默认 `StateBackend`（存在 agent 状态里），可换成沙箱等--第 02 篇详讲

---

## 六、一个最小可跑示例

把上面所有概念落到一行调用上：

```typescript
import { createDeepAgent } from 'deepagents';

// 一行创建：默认模型 + 完整中间件栈 + 全部内置工具
const agent = createDeepAgent();

// 调用方式和普通 LangGraph agent 完全一样
const result = await agent.invoke({
	messages: [{ role: 'user', content: '研究 LangGraph 并把摘要写进 summary.md' }],
});

// agent 内部会自己：
//  1. 用 write_todos 列计划（规划中间件）
//  2. 用 fetch_url 取资料、用 write_file 写 summary.md（文件系统中间件）
//  3. 必要时用 task 委派子任务（子代理中间件）
//  4. 上下文太长时自动压缩（摘要中间件）
console.log(result);
```

这就是 DeepAgents 的「Hello World」。不需要你写规划逻辑、不需要你管上下文长度、不需要你写文件读写工具--全在默认栈里。

---

## 速查表

| 概念                | 一句话说明                                                             |
| ------------------- | ---------------------------------------------------------------------- |
| DeepAgents          | LangGraph 之上的高级 agent 预设，预装规划/文件/子代理/摘要             |
| `createDeepAgent()` | 唯一入口，返回一个 LangGraph agent                                     |
| 默认模型            | `anthropic:claude-sonnet-4-6`                                          |
| 中间件              | 架构层能力单元，决定 agent 有哪些行为                                  |
| 工具                | agent 可调用的接口，由中间件提供或由你传入                             |
| 内置工具            | `write_todos`/`task`/`write_file`/`read_file`/`list_files`/`fetch_url` |
| 返回值              | 标准 LangGraph agent，支持 `invoke`/`stream`/`streamEvents`            |

---

## 一句话总结

DeepAgents = **LangGraph agent + 一条预装好的中间件栈（规划 / 文件系统 / 子代理 / 摘要 / 兼容补丁）**，让你用一行 `createDeepAgent()` 拿到能处理复杂长任务的 agent。

下一篇，我们装好环境，逐个拆解 `createDeepAgent` 的全部参数和 5 个内置中间件。
