# 06 - 子代理 Subagents

> 🔗 **想看底层原理？** 子代理的本质是「把子任务丢进隔离上下文跑，结果合并回主状态」。这件事在 langgraph 里你手写过：子图 + Send 扇出 + 共享 State。本章对照阅读，秒懂 `SubAgentMiddleware` 帮你打包了什么：
> - [langgraph/08 - 多 Agent 编排](/langgraph/08-多Agent编排)（supervisor / 子图 / Send）
> - [langgraph/02 - 状态与Reducer](/langgraph/02-状态与Reducer)（State 作为「黑板」的合并语义）

## 本章概述

> 主 agent 跑长任务时，每个子任务都自带一大堆「中间思考、工具调用、文件草稿」。这些东西全堆进主 `messages`，几百轮下来上下文必然爆炸。子代理的解法：把子任务交给一个**独立上下文窗口**的子 agent 去跑，子任务的全部细节被关在它自己的 `messages` 里，跑完只把**结果**合并回主状态。本章拆解 `SubAgentMiddleware` 的 `task` 工具、`filterStateForSubagent` 的隔离机制、结果合并、`recursionLimit: 10_000`、并发派发、async subagents，以及「任意 LangGraph 图可作子代理」的互操作能力。

## 一、为什么需要子代理：隔离上下文，保护主上下文

回顾 [05 篇](/deepagents/05-规划与上下文管理)：主 agent 有 `SummarizationMiddleware` 兜底上下文溢出。但「兜底」是被动措施，更聪明的做法是**主动不污染**——把会产出大量中间噪声的子任务，整体挪到隔离上下文里跑。

举个典型场景：主 agent 接到「调研 3 个课题，各写一份摘要，再合并成报告」。

- 如果主 agent 自己逐个调研：每个课题的搜索、读网页、记笔记、起草稿，几十轮工具调用全进主 `messages`。3 个课题跑完，主上下文已经被撑到临界，最后的「合并报告」反而没空间思考。
- 如果派 3 个子代理：每个子代理在**自己的隔离上下文**里折腾那几十轮，主上下文只多 3 条「task 工具返回的摘要」。主 agent 保留充足空间做最后的合并与决策。

> 对照 langgraph 第 08 章：那边你用**子图 + Send** 实现同样的隔离——每个 worker 是独立子图、带独立 State、`Send` 扇出后聚合。Deep Agents 的子代理是同一思路的 harness 化：不用你手搓图和 Send，`task` 工具一行派发，隔离与合并由 middleware 自动完成。

关键认知：**子代理的核心价值不是「多 agent 协作」，而是「上下文隔离」**。主 agent 不需要看子任务怎么干的，只需要看子任务干出了什么。

## 二、task 工具：SubAgentMiddleware 的派发入口

`SubAgentMiddleware` 给主 agent 注入一个 `task` 工具。模型在循环里决定「这块我亲自干」还是「派给子代理」，派发就调：

```typescript
// 模型可调用的 task 工具（由 SubAgentMiddleware 自动注入）
// schema 形态：task(description, subagent_type?)
await task({
  description: '调研 LangGraph 的子图机制，写一份 300 字摘要',
  subagentType: 'researcher', // 可选；不传则用默认子代理
});
```

- `description`：**子代理唯一的人类指令**。它会变成子代理上下文里的第一条 `HumanMessage`（见第三节，为什么是全新消息而不是继承主对话）。
- `subagentType`：可选，指定用哪个子代理。不传时走默认子代理；传名字则用预注册的同名子代理（比如一个专门写代码的 `coder`、一个专门检索的 `researcher`）。任意 LangGraph `CompiledStateGraph` 都能注册成子代理（见第八节）。

工具内部的实现极简（源码 `libs/deepagents/src/middleware/subagents.ts`）：

```typescript
// task 工具核心逻辑（简化呈现，保留真实关键步骤）
const currentState = getCurrentTaskInput<Record<string, unknown>>(); // 主 agent 当前状态
const subagentState = filterStateForSubagent(currentState);          // 过滤：排除 messages 等
subagentState.messages = [new HumanMessage({ content: description })]; // 全新对话起步
const result = await subagent.invoke(subagentState, subagentConfig);   // 子代理在隔离上下文里跑
return returnCommandWithStateUpdate(result, config.toolCall.id);       // 结果合并回主状态
```

四步：取主状态 → 过滤 → 注入全新 `messages` → 调子代理 → 把结果包成 `Command` 回灌。其中**过滤**和**合并**是隔离的两个支点，下面逐一拆。

> 对照 langgraph 第 08 章：那边你要 `new StateGraph` + `addNode(worker)` + `addConditionalEdges` + `Send` 才能扇出一个 worker；这边模型一句话调 `task`，middleware 帮你把「派发—隔离—合并」全做了。

## 三、filterStateForSubagent：隔离的关键（重点）

这是子代理隔离上下文的**核心机制**，也是最容易被忽略的一步。

### 它做什么

派子任务时，主状态里有些字段是**子代理不该看到的**——主对话历史、主 agent 的 todos 计划、结构化响应、技能元数据、记忆内容。`filterStateForSubagent` 把这些一律剥掉，只把「业务相关的外部状态」传给子代理。

源码里的硬编码排除清单：

```typescript
// 源码：libs/deepagents/src/middleware/subagents.ts
const EXCLUDED_STATE_KEYS = [
  "messages",            // 主对话历史——子代理绝不能继承，否则隔离形同虚设
  "todos",               // 主 agent 的任务计划——子代理应有自己的 todos
  "structuredResponse",  // 结构化响应缓冲——属主 agent 的输出契约
  "skillsMetadata",      // 技能加载元数据——子代理按需自己加载技能
  "memoryContents",      // 长期记忆——子代理不自动继承主记忆
] as const;

// filterStateForSubagent：遍历 state，排除上述 key，返回 filtered state
function filterStateForSubagent(state: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(state).filter(([key]) => !EXCLUDED_STATE_KEYS.includes(key as any))
  );
}
```

### 为什么要排除每一个

| 被排除的 key     | 为什么不能传给子代理                                               |
| ---------------- | ------------------------------------------------------------------ |
| `messages`       | 传了就等于把主上下文原样塞给子代理，隔离上下文毫无意义             |
| `todos`          | 主 agent 的计划是给它自己看的；子代理应基于 `description` 重拟计划 |
| `structuredResponse` | 这是主 agent 对外输出契约的缓冲，子代理乱写会污染最终结构化输出 |
| `skillsMetadata` | 技能元数据是按需加载状态，子代理该独立决定加载哪些技能             |
| `memoryContents` | 长期记忆有访问边界，不该默认透传给任意子代理（安全 + 上下文体积）  |

### 子代理如何起步：全新 HumanMessage

过滤完，middleware 干了一件决定性的事：

```typescript
subagentState.messages = [new HumanMessage({ content: description })];
```

子代理的 `messages` **不是主对话的延续**，而是用 `description` 作为第一条 `HumanMessage` 重新开始。这就是「隔离上下文窗口」的字面含义——子代理眼里，它就是个独立任务，从零开始规划、调工具、读写文件，跟主对话毫无瓜葛。

> 对照 langgraph：那边你给子图传参时也要手动决定「传哪些字段」。区别是 langgraph 把这个责任全交给你，容易漏传或误传整个 `messages`；Deep Agents 用 `EXCLUDED_STATE_KEYS` 给了**带默认值的安全清单**——默认排除危险字段，你自定义的 state 字段会自动透传。想覆盖默认行为就自定义 middleware，但 99% 场景默认清单已经对了。

### 自定义 state 字段会透传

注意：`EXCLUDED_STATE_KEYS` 只排除上述 5 个。主状态里你**自定义的业务字段**（比如 `projectRoot`、`repoInfo`、`userId`）会被原样传给子代理。这是有意设计——子代理执行子任务时确实需要这些业务上下文，但**不需要主对话历史**。

```typescript
// 主状态有自定义字段
const mainState = {
  messages: [...],          // 被排除
  todos: [...],             // 被排除
  skillsMetadata: {...},    // 被排除
  projectRoot: '/repo',     // 透传给子代理
  userId: 'u-123',          // 透传给子代理
};

// filterStateForSubagent(mainState) =>
// { projectRoot: '/repo', userId: 'u-123' }
// 再注入 messages = [新 HumanMessage(description)]，子代理起步
```

## 四、结果合并：子代理的产出如何回灌主状态

子代理跑完返回一个最终状态 `result`，middleware 用 `returnCommandWithStateUpdate` 把它包成 LangGraph 的 `Command` 回灌主状态：

```typescript
return returnCommandWithStateUpdate(result, config.toolCall.id);
```

- `result`：子代理最终状态（含它自己的 `messages`、`todos`、自定义 state 等）。
- `config.toolCall.id`：主 agent 这次 `task` 工具调用的 id，用来对齐 `ToolMessage` 的 `tool_call_id`。
- 返回 `Command`：LangGraph 的状态更新指令，middleware 把 `result` 里的 state update 合并进主状态。

合并的语义遵循各字段的 Reducer（[langgraph 02 篇](/langgraph/02-状态与Reducer) 心智模型）。典型表现：

- 主 `messages`：追加一条 `ToolMessage`（task 工具的返回，内容是子代理结果的摘要/序列化），**不是**把子代理几百条 messages 全并进来——隔离边界在这里守住。
- 自定义 state 字段：按各自 Reducer 合并。子代理改了 `projectRoot` 就按 reducer 覆盖/合并回主状态。

### 完整数据流（ASCII 图）

```
   主 agent (主上下文: messages + todos + 自定义 state)
        │
        │  模型决定派子任务，调用:
        │    task({ description: "调研 X 并总结", subagentType: "researcher" })
        ▼
   ┌──────────────────────────────────────────────────────┐
   │  SubAgentMiddleware 拦截 task 工具调用                 │
   │                                                        │
   │   1. getCurrentTaskInput()        取主 agent 当前状态  │
   │   2. filterStateForSubagent(state)                     │
   │      └─ 排除 messages / todos / structuredResponse /   │
   │         skillsMetadata / memoryContents                │
   │      └─ 保留自定义业务字段 (projectRoot / userId …)    │
   │   3. subagentState.messages = [新 HumanMessage(desc)]  │
   │   4. subagent.invoke(subagentState, subagentConfig)    │
   └──────────────────────────────────────────────────────┘
        │
        ▼
   子 agent  ── 隔离上下文 ───────────────────────────
     │  messages: [新 HumanMessage]  （从零起步）
     │  自己的 agent 循环 (模型 <-> 工具)
     │  ├─ 自己拆 todos、读写文件、检索…
     │  └─ 几十轮细节全留在它自己的 messages 里
     │  跑完返回最终状态 result
        │
        ▼
   returnCommandWithStateUpdate(result, toolCallId)
        │  返回 Command，按 Reducer 合并回主状态:
        │   - 主 messages 只 +1 条 ToolMessage(子代理结果摘要)
        │   - 自定义字段按各自 reducer 更新
        ▼
   主 agent 继续 ReAct 循环
     （主上下文几乎没膨胀，子任务几十轮细节被挡在隔离边界外）
```

> 这张图是本章最重要的一张。理解了「过滤起步—隔离执行—按 reducer 合并」三段式，子代理就没什么黑盒了。

## 五、recursionLimit: 10_000：给深递归留足空间

Deep Agents 整体 agent 配置默认 `recursionLimit: 10_000`。

```typescript
// harness 默认配置（简化）
const agentConfig = {
  recursionLimit: 10_000, // 一次 invoke 允许的图步数上限
  // ...
};
```

为什么这么大？因为子代理会制造**深层递归**：

- 主 agent 每调一次 `task` 工具，子代理的整个 ReAct 循环都算进**同一次 invoke 的步数**（子代理是主图里的嵌套调用，不是独立图运行）。
- 子代理自己可能再派子代理（嵌套子代理），层数叠加。
- 加上主 agent 自己的规划、文件读写、多轮思考，长任务轻松几百上千步。

| 框架              | 默认 recursionLimit | 为什么是这个值                              |
| ----------------- | ------------------- | ------------------------------------------- |
| **langgraph**     | 25                  | 防止手写图跑飞；调试用，生产会主动调大      |
| **Deep Agents**   | 10_000              | harness 默认就跑长任务 + 嵌套子代理，留足空间 |

> 对照 langgraph 第 08 章：那边你 `graph.invoke(input, { recursionLimit: 50 })` 手动调，常因 supervisor↔worker 循环超 25 步报错。Deep Agents 直接给你 10_000，长任务+子代理嵌套基本不会撞墙。但要注意：这 10_000 是**单次 invoke 的总步数**（含所有子代理），不是每个子代理独立计数。

## 六、并发：让模型对独立任务并发派发

子任务之间若互相独立，串行跑就是浪费时间。Deep Agents 的系统提示**显式 instruct 模型**：遇到多个独立子任务时，在一个回合里并发启动多个子代理。

机制上，模型在一个 assistant turn 里发出多个 `task` 工具调用，LangGraph 的并行工具执行会同时跑这些子代理，全部完成后结果一起合并回主状态。

```typescript
// 主 agent 系统提示（节选）指示模型并发派发独立子任务
// 实际由 SubAgentMiddleware 注入，无需你手写
//
// "对于互相独立的子任务，在一个回合内并发调用多个 task，
//  而不是串行等待每一个完成。"

// 模型实际产出（一个 turn 内多个 tool_call）：
//   task({ description: "调研课题 A", subagentType: "researcher" })
//   task({ description: "调研课题 B", subagentType: "researcher" })
//   task({ description: "调研课题 C", subagentType: "researcher" })
// → 3 个子代理并发执行，各自隔离上下文，跑完结果合并回主状态
```

> 对照 langgraph 第 08 章的 `Send` 扇出：那边 `state.tasks.map(t => new Send("worker", {t}))` 是**代码层面**的并行扇出；Deep Agents 是**模型层面**的并行——模型自己判断「这 3 个任务独立」，一个回合发 3 个 `task` 调用。QuickJS provider 的示例里也展示了同样的并发模式：`Promise.all(topics.map(t => task({ description, subagentType })))` 在 REPL 里并发派多个子代理。

注意：并发只在任务**真独立**时收益。若子任务 B 依赖 A 的结果，模型应串行（先 A，拿到结果再 B），并发反而出错。系统提示会引导模型自行判断，但你设计 `subagentType` 与任务边界时要让独立性显而易见。

## 七、async subagents：长时间子任务的后台化

普通 `task` 是**同步阻塞**的：主 agent 调一次 `task`，整个子代理循环跑完才返回。子任务若要跑几分钟、几小时（深度调研、长跑测试、大批量处理），主 agent 会一直卡在工具调用上。

async subagents（源码 `libs/deepagents/src/middleware/async_subagents.ts`）解决这个：把子代理扔到**后台线程**跑，主 agent 立刻拿到一个 `taskId`，之后可以随时查状态、追加指令、取结果。三个工具：

| 工具                  | 作用                                                       |
| --------------------- | ---------------------------------------------------------- |
| `start_async_task`    | 后台启动一个子代理，立即返回 `taskId`，主 agent 不阻塞    |
| `update_async_task`   | 给运行中的子代理追加指令/上下文（见下方 interrupt 机制）   |
| `check_async_task`    | 查询子代理状态/结果                                        |

### async task 的数据结构

每个后台任务在主状态里存一条记录（字段已对照源码核实）：

```typescript
// AsyncTask 结构（源码 async_subagents.ts）
interface AsyncTask {
  taskId: string;       // 任务唯一 id（update/check 时用它定位）
  agentName: string;    // 子代理名
  threadId: string;     // 子代理跑在哪个 thread
  runId: string;        // 当前 run 的 id（注意：update 后会变）
  status: string;       // running / completed / ...
  createdAt: string;    // 创建时间
  description: string;  // 任务描述
  updatedAt: string;    // 最近更新时间
  checkedAt: string;    // 最近查询时间
}
```

### update_async_task 的关键：interrupt 策略

这是 async subagents 最精妙、也最容易误解的设计。

**没有 `resume` 命令。** 给运行中的子代理追加指令，不是「往进行中的 run 塞消息」，而是用 `multitaskStrategy: "interrupt"` **取消当前 run、在同 thread 上起新 run**：

```typescript
// update_async_task 核心逻辑（源码简化）
const run = await client.runs.create(tracked.threadId, spec.graphId, {
  input: {
    messages: [{ role: "user", content: input.message }], // 追加的新指令
  },
  multitaskStrategy: "interrupt", // 关键：打断当前 run，同 thread 起新 run
});

// taskId 不变，runId 变成新 run 的 id
const task: AsyncTask = {
  taskId: tracked.taskId,        // ← 不变
  agentName: tracked.agentName,
  threadId: tracked.threadId,    // ← 不变（同 thread）
  runId: run.run_id,             // ← 变成新 run
  status: "running",
  // ...时间戳更新
};
```

工具描述原文（源码里写死的，务必照此理解）：

> "send updated instructions to an async subagent. **Interrupts the current run and starts a new one on the same thread** so the subagent sees the full conversation history plus your new message. The taskId remains the same."

为什么是「同 thread 起新 run」而不是「塞进当前 run」？因为新 run 在同 thread 上启动，会**继承该 thread 的全部 checkpoint 历史**——子代理能看到自己之前干的所有事（完整对话历史）+ 你这条新指令。等价于「带着完整记忆重启」，而不是「打断后从断点续跑」。`taskId` 不变是为了让主 agent 始终用同一个 id 追踪这个逻辑任务；`runId` 变是因为物理上换了一个 run。

### 典型用法

```typescript
// 1. 后台启动一个长调研任务，立即拿到 taskId，主 agent 不阻塞
const { taskId } = await start_async_task({
  description: "深度调研量子计算最新进展，写详细报告",
  agentName: "researcher",
});

// 主 agent 可以继续干别的：派别的子任务、回应用户、规划下一步
// ...

// 2. 过程中想调整方向（比如收窄到商业应用）
await update_async_task({
  taskId,
  message: "聚焦商业应用方向，忽略纯理论进展",
});
// → 当前 run 被打断，同 thread 起新 run，researcher 带着完整历史 + 新指令继续

// 3. 查状态/取结果
const status = await check_async_task({ taskId });
// status 可能是 running / completed；completed 时带最终产出
```

> 对照 langgraph 第 06 章人机协作：那边 `interrupt` 是**暂停图等人审批**；这里 async subagents 的 `multitaskStrategy: "interrupt"` 是**取消当前 run 起新 run**，语义不同，别混淆。核心区别：langgraph 的 interrupt 是「冻结当前执行点，恢复时从断点继续」；async subagents 的 interrupt 是「丢弃当前 run，同 thread 重启，靠 checkpoint 继承历史」。

### async task server 的 Agent Protocol 端点

async subagents 可通过独立 server 暴露（源码 `examples/async-subagent-server`），实现 Agent Protocol 端点：`POST /threads`（建线程）、`POST /threads/:threadId/runs`（起/中断+重启 run）、`GET /threads/:threadId/runs/:runId`（轮询状态）、`GET /threads/:threadId/state`（取最终输出）、`POST /threads/:threadId/runs/:runId/cancel`（取消）。这让长任务子代理能跨进程、跨机器部署。

## 八、任意 CompiledStateGraph 可作子代理

子代理不限于 Deep Agents 自己创建的 agent。**任何 LangGraph `CompiledStateGraph` 都能作为子代理塞进 harness**（官方 README 原话："any LangGraph CompiledStateGraph can be passed in as a sub-agent"）。

这意味着什么？你可以在需要时**退回 langgraph 手搓一张图**——自定义 State、自定义节点、自定义路由、带 Checkpointer 的复杂编排——然后把它注册成一个子代理类型，让主 agent 通过 `task({ subagentType: "my-graph" })` 调用它。

::: code-group

```typescript [TypeScript]
import { StateGraph, START, END, Annotation } from '@langchain/langgraph';
import { createDeepAgent } from 'deepagents';

// 1. 用纯 langgraph 手搓一张专用图（带自定义 State 和路由）
const reviewState = Annotation.Root({
  messages: Annotation<any[]>({ reducer: (p, n) => [...p, ...n], default: () => [] }),
  findings: Annotation<string[]>({ reducer: (p, n) => [...p, ...n], default: () => [] }),
});

const reviewGraph = new StateGraph(reviewState)
  .addNode('scan', scanNode)       // 扫描代码
  .addNode('analyze', analyzeNode) // 分析问题
  .addNode('report', reportNode)   // 产出报告
  .addEdge(START, 'scan')
  .addEdge('scan', 'analyze')
  .addEdge('analyze', 'report')
  .addEdge('report', END)
  .compile();

// 2. 把它注册成子代理类型
const agent = createDeepAgent({
  model,
  subAgents: [
    { name: 'reviewer', graph: reviewGraph }, // 任意 CompiledStateGraph
  ],
  systemPrompt: '你是技术负责人，需要代码审查时派 reviewer 子代理。',
});

// 3. 主 agent 调用时，这张 langgraph 图作为隔离上下文的子代理跑
await agent.invoke({
  messages: [{ role: 'user', content: '审查 src/ 目录的代码质量' }],
});
// 主 agent 调 task({ description: "审查 src/", subagentType: "reviewer" })
// → reviewGraph 在隔离上下文里跑 scan→analyze→report，结果合并回主状态
```

```python [Python]
from typing import Annotated, TypedDict
from langgraph.graph import StateGraph, START, END
from langgraph.graph.message import add_messages
from deepagents import create_deep_agent


# 1. 用纯 langgraph 手搓一张专用图（带自定义 State 和路由）
class ReviewState(TypedDict):
    messages: Annotated[list, add_messages]
    findings: Annotated[list[str], lambda prev, nxt: prev + nxt]


review_graph = (
    StateGraph(ReviewState)
    .add_node('scan', scan_node)        # 扫描代码
    .add_node('analyze', analyze_node)  # 分析问题
    .add_node('report', report_node)    # 产出报告
    .add_edge(START, 'scan')
    .add_edge('scan', 'analyze')
    .add_edge('analyze', 'report')
    .add_edge('report', END)
    .compile()
)

# 2. 把它注册成子代理类型
agent = create_deep_agent(
    model=model,
    subagents=[
        {'name': 'reviewer', 'graph': review_graph},  # 任意 CompiledStateGraph
    ],
    system_prompt='你是技术负责人，需要代码审查时派 reviewer 子代理。',
)

# 3. 主 agent 调用时，这张 langgraph 图作为隔离上下文的子代理跑
agent.invoke({
    'messages': [{'role': 'user', 'content': '审查 src/ 目录的代码质量'}],
})
# 主 agent 调 task({ description: "审查 src/", subagentType: "reviewer" })
# -> review_graph 在隔离上下文里跑 scan->analyze->report，结果合并回主状态
```

:::


> 对照 langgraph 第 08 章「子图当节点」：那边 `.addNode("weather", weatherAgent)` 把子图嵌进主图，**共享主 State**；Deep Agents 的子代理是**隔离上下文**调用（filterState 后独立跑），不共享主 `messages`。两种模式互补：langgraph 子图适合「紧耦合、共享状态」的编排；Deep Agents 子代理适合「松耦合、隔离上下文」的派发。你甚至可以两者混用——主图用 langgraph 子图做紧编排，某些重活再用 `task` 派给隔离子代理。

## 与 langgraph 对比

| 维度            | langgraph 手写                          | Deep Agents 子代理                          |
| --------------- | --------------------------------------- | ------------------------------------------- |
| 派发方式        | `Send` 扇出 / 子图当节点                | 模型调 `task(description, subagentType?)`   |
| 上下文隔离      | 手动：子图用独立 State，自己决定传哪些  | 自动：`filterStateForSubagent` 排除 5 个 key |
| 子代理起步输入  | 手动构造 `Send` 的 payload              | 自动：`description` → 新 `HumanMessage`     |
| 结果合并        | 手动：聚合节点 + Reducer                | 自动：`returnCommandWithStateUpdate` → Command |
| 并发            | `state.tasks.map(t => new Send(...))`  | 系统提示 instruct 模型一回合发多个 `task`   |
| 长任务后台化    | 自己接 thread/run 管理                  | `start/update/check_async_task` 内置        |
| 追加指令        | 自己设计 interrupt/resume               | `update_async_task` + `multitaskStrategy:"interrupt"` |
| 自定义图当子代理 | 子图当节点（共享 State）               | `CompiledStateGraph` 注册成子代理类型（隔离）|
| recursionLimit  | 默认 25，手动调                         | 默认 10_000，为长任务+嵌套留足空间          |

> 一句话：langgraph 给你**零件**（子图/Send/Command），Deep Agents 给你**带默认值的流水线**（task 工具+filterState+自动合并+async）。默认值覆盖 90% 场景，不满意每一步都能退回 langgraph 手搓。

## 常见陷阱与最佳实践

- **以为子代理会继承主对话历史**：不会。`filterStateForSubagent` 把 `messages` 排除，子代理用 `description` 起一条全新 `HumanMessage`。想让子代理知道主对话的某条信息，把它写进 `description`，别指望它自己继承。
- **把所有事都派子代理**：简单任务（一次工具调用能解决的）自己干更快。子代理有「起隔离上下文 + 重新规划 + 合并」的固定开销。派发的判断标准：子任务会产出大量中间步骤、或需要专门工具集/专门提示时才派。
- **自定义 state 字段会被透传，忘记清理**：`EXCLUDED_STATE_KEYS` 只排除那 5 个。你塞进主状态的大对象（如整个仓库内容）会原样传给每个子代理，撑大子上下文。大对象应放文件系统（[04 篇](/deepagents/04-文件系统与沙箱后端)），state 里只放引用（路径/id）。
- **误用 `update_async_task` 当 resume**：没有 resume。`update_async_task` 是「打断当前 run + 同 thread 起新 run」，靠 checkpoint 继承历史，不是从断点续跑。taskId 不变 runId 变，别用 runId 做业务追踪。
- **嵌套子代理撞 recursionLimit**：10_000 看着大，但深层嵌套（主→子→孙→曾孙）+ 每层几十步，长任务可能逼近上限。设计时控制嵌套深度，能扁平化就别套娃。
- **并发派发了有依赖的任务**：并发只对**真独立**的任务安全。若 B 依赖 A 的结果，模型应串行。`subagentType` 与任务边界要设计得让独立性显而易见，降低模型误判。
- **自定义子代理图的状态字段对不上**：自己手搓的 `CompiledStateGraph` 当子代理时，它的 State 要能接住 `filterStateForSubagent` 透传过来的字段（自定义业务字段）。字段名/类型对不上会导致子代理拿不到所需上下文。

## 速查表

| 项                          | 关键信息                                                                  |
| --------------------------- | ------------------------------------------------------------------------- |
| 源码文件                    | `libs/deepagents/src/middleware/subagents.ts` / `async_subagents.ts`       |
| 注入的同步工具              | `task(description, subagentType?)`                                        |
| 注入的异步工具              | `start_async_task` / `update_async_task` / `check_async_task`             |
| EXCLUDED_STATE_KEYS         | `messages` / `todos` / `structuredResponse` / `skillsMetadata` / `memoryContents` |
| 子代理起步                  | `subagentState.messages = [new HumanMessage({ content: description })]`  |
| 结果合并                    | `returnCommandWithStateUpdate(result, toolCallId)` → `Command`            |
| 默认 recursionLimit         | `10_000`（含所有子代理步数）                                              |
| 并发派发                    | 系统提示 instruct 模型对独立任务一回合发多个 `task`                        |
| update_async_task 策略      | `multitaskStrategy: "interrupt"`，同 thread 起新 run，taskId 不变 runId 变 |
| AsyncTask 字段              | `taskId` / `agentName` / `threadId` / `runId` / `status` / `createdAt` / `description` / `updatedAt` / `checkedAt` |
| 自定义子代理                | 任意 LangGraph `CompiledStateGraph` 注册为 `subAgents: [{ name, graph }]` |

## 小结

- 子代理的核心价值是**上下文隔离**：子任务的全部中间噪声关在它自己的 `messages` 里，主上下文只收一条结果。主 agent 保留空间做高层决策。
- `task` 工具是派发入口；`filterStateForSubagent` 用 `EXCLUDED_STATE_KEYS` 自动排除 5 个危险字段、透传自定义业务字段，子代理用 `description` 起全新 `HumanMessage`；结果经 `returnCommandWithStateUpdate` 包成 `Command` 按 Reducer 合并回主状态。
- `recursionLimit: 10_000` 为长任务+嵌套子代理留足空间（对照 langgraph 默认 25）；系统提示驱动模型对独立任务并发派发；async subagents 用 `multitaskStrategy: "interrupt"` 实现「同 thread 起新 run」的追加指令机制。
- 任意 LangGraph `CompiledStateGraph` 可注册成子代理——需要自定义编排时随时退回 langgraph 手搓图，再挂回 harness。

下一篇，深入 Skills 技能系统：`SKILL.md` 结构、frontmatter、按需加载机制、scripts/references/assets——见 [07 Skills 技能系统](/deepagents/07-Skills技能系统)。
