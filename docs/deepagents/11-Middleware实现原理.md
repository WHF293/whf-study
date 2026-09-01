# 11 - Middleware 实现原理（进阶）

> 🔗 **本章定位**：第 02 篇 [Middleware 架构与扩展](/deepagents/02-Middleware架构与扩展) 讲了 middleware 是什么、栈怎么组装、怎么增删替换——是 **「会用」** 视角。本章是 **「能造」** 视角：拆开 `createMiddleware` 工厂看 `wrapModelCall` 钩子是怎么实现的、洋葱模型在源码里怎么跑、stateSchema/state/handler 三个东西在 `request` 对象里怎么协作，以及它和 langgraph 的 StateGraph 到底是什么关系。
>
> 配合阅读：
> - [deepagents/02 - Middleware 架构与扩展](/deepagents/02-Middleware架构与扩展)（基础概念：栈、内置件、excluded/extra）
> - [langgraph/03 - 节点边与条件路由](/langgraph/03-节点边与条件路由)（图的结构层）
> - [langgraph/04 - Agent与工具](/langgraph/04-Agent与工具)（被 middleware 包住的最内层 `createReactAgent`）

## 本章概述

> 第 02 篇你看到 `createDeepAgent` 一行能起一个会读文件、会派子任务、会摘要的 agent——背后全是 middleware。本章不再停留在「middleware 是拦截层」这种心智模型，**直接进源码**：
>
> 1. `createMiddleware` 工厂到底返回了什么对象
> 2. `wrapModelCall(request, handler)` 的 `handler` 是个什么东西、为什么它叫「洋葱」
> 3. `stateSchema` / `state` / `tools` 在 `request` 里是怎么传递的
> 4. 一组 middleware 怎么被织入 langgraph 的 `create_agent`，最终构成完整的 ReAct 循环
> 5. 跟 langgraph 自己手写的节点 / 边对比，**为什么选 middleware 而不是再加一层图**
>
> 读完这一篇，你看到任何一份 deepagents 源码都能秒读懂——`createMiddleware` 不再是黑盒。

## 一、middleware 内部长什么样

先看个完整的 `createMiddleware` 调用，再拆字段：

```typescript
import { createMiddleware, SystemMessage } from "deepagents";
import { z } from "zod";

// 一个最简单的自定义 middleware：拦截模型调用，统计消息数
function createMyMiddleware() {
  return createMiddleware({
    name: "MyMiddleware",                              // ① 唯一标识
    stateSchema: z.object({                            // ② 声明这块 state 的形状
      myCounter: z.number().default(0),
    }),

    async beforeAgent(state) {                         // ③ agent 启动前预载 state
      return { myCounter: 0 };
    },

    async wrapModelCall(request, handler) {            // ④ 拦截模型调用
      // 4a. 改 request（在 handler 之前）
      const counter = request.state?.myCounter ?? 0;
      const newSystemMessage = request.systemMessage.concat(
        `\n[已拦截 ${counter} 次]`
      );

      // 4b. 调 handler（这是真正的「下一层」）
      const response = await handler({
        ...request,
        systemMessage: newSystemMessage,
      });

      // 4c. 改 response（在 handler 之后）
      return response;
    },
  });
}
```

四个核心字段就这些：`name` / `stateSchema` / `beforeAgent` / `wrapModelCall`。再加上可选的 `tools`（给 agent 注入工具，比如 `FilesystemMiddleware` 自带 6 个文件工具），一个 middleware 就定义完了。

> 心智模型：**middleware 就是一个有名字的对象，能在 agent 启动前预载 state、能在模型调用时改 request/response**。`createMiddleware` 只是把这种结构体标准化。

## 二、`wrapModelCall` 钩子：洋葱模型的源码实现

这是 middleware 最重要的钩子，也是「为什么叫洋葱」的关键。把它单独拆开看。

### 2.1 钩子的签名

```typescript
type WrapModelCallHook = (
  request: ModelRequest,           // 当前要发给模型的请求
  handler: (req: ModelRequest)     // 「下一层」的回调
    => Promise<ModelResponse>,
) => Promise<ModelResponse>;
```

两参数：
- **`request`**：要发给模型的一次调用，包含 `state` / `systemMessage` / `messages` / `tools` / `runtime` 等
- **`handler`**：一个**闭包**，调它就会**沿着 middleware 链往内层走**，最终到达最内层的真实模型调用

### 2.2 源码示例：MemoryMiddleware

下面是从 deepagents 源码 `libs/deepagents/src/middleware/memory.ts` 摘的 `MemoryMiddleware` 核心实现（**就是 `createMiddleware` 怎么用**的标准范例）：

```typescript
return createMiddleware({
  name: "MemoryMiddleware",
  stateSchema: MemoryStateSchema,                      // 声明 state 字段

  // ① beforeAgent：从后端读 memory → 写进 state
  async beforeAgent(state) {
    if ("memoryContents" in state && state.memoryContents != null) {
      return undefined;                                // 已加载过，跳过
    }
    const contents = {};
    for (const path of sources) {
      const content = await loadMemoryFromBackend(backend, path);
      if (content) contents[path] = content;
    }
    return { memoryContents: contents };               // 部分更新 state
  },

  // ② wrapModelCall：把 memory 拼到 systemMessage
  wrapModelCall(request, handler) {
    const memoryContents = request.state?.memoryContents || {};
    const memorySection = MEMORY_SYSTEM_PROMPT.replace(
      "{memory_contents}", formatMemoryContents(memoryContents, sources),
    );

    // 把 memorySection 追加到 systemMessage 末尾
    const existing = request.systemMessage.content;
    const blocks = typeof existing === "string"
      ? [{ type: "text" as const, text: existing }]
      : existing;
    const newSystemMessage = new SystemMessage({
      content: [...blocks, { type: "text" as const, text: memorySection }],
    });

    // ③ 关键：调 handler，传入改后的 request
    return handler({ ...request, systemMessage: newSystemMessage });
  },
});
```

读这套代码，三件关键事：

1. **`beforeAgent` 写 state**：从 backend 读数据，把结果返回给 `state`。这里返回的对象会被合并到 agent state 里（部分更新，不是替换）。
2. **`wrapModelCall` 读 state + 改 request**：从 `request.state.memoryContents` 拿数据，构造新的 `systemMessage`。
3. **`return handler(改后的 request)`**：把改完的 request 传下去，让链上更内层的 middleware / 模型拿到。

### 2.3 洋葱模型在源码里怎么跑

> 类比：洋葱模型 = Express / Koa 的中间件 = langchainjs 的 LCEL Runnable。每个外层 `wrapModelCall` 都是一层「进 - 出」。

```
Middleware A.wrapModelCall (request, handler)        ← A 先进入
    │
    │  1. 改 request（A 看到的 request）
    │  2. await handler(改后的 request)
    │
    ▼
Middleware B.wrapModelCall (新 request, B's handler)  ← B 进入
    │
    │  1. 改 request（B 看到的 request）
    │  2. await handler(改后的 request)
    │
    ▼
create_agent 的真实模型调用                           ← 最内层：模型
    │
    ▼  返回 ModelResponse
Middleware B: 拿到 response，可能做后处理
    │
    ▼
Middleware A: 拿到 response，可能做后处理
    │
    ▼
最终返回给 agent 调用方
```

**关键点**：

- **外层先进入**：A 的 `wrapModelCall` 先跑，**A 看到的是最原始的 request**
- **内层后处理**：A 拿到的 response 已经是 B + 真实模型处理完的，A 在最外层做最后的加工
- **handler 是闭包**：B 的 `wrapModelCall` 把自己内部那行 `return handler(...)` 闭包成「传个 request 给 B」，A 调用这个闭包时实际进入了 B

`MemoryMiddleware` 是最朴素的「只在进入时改、handler 后不做处理」；`SummarizationMiddleware` 是「handler 后还能捕获 `ContextOverflowError` 重试」——后者能展示洋葱模型的真正威力：

```typescript
// 摘自 deepagents/src/middleware/summarization.ts
if (!shouldDoSummarization) {
  try {
    return await handler({ ...request, messages: truncatedMessages });
  } catch (err) {
    if (!isContextOverflow(err)) throw err;       // 不是溢出就抛出去
    // 真溢出了，标定 token 估算倍率，然后 fallthrough 到摘要
    if (maxInputTokens && tokensForSummary > 0) {
      const observedRatio = maxInputTokens / tokensForSummary;
      if (observedRatio > tokenEstimationMultiplier) {
        tokenEstimationMultiplier = observedRatio * 1.1;
      }
    }
    // 走 performSummarization
  }
}
```

读这段代码你就懂了——**middleware 能在 handler 之后捕获异常、自适应调整自己的参数、下次进入时换种行为**。这就是洋葱模型比纯结构层（节点 / 边）多出来的表达力。

## 三、AgentMiddleware 接口的完整形态

把 `createMiddleware` 工厂接受的字段和它们各自干的事摆出来看：

| 字段              | 类型                       | 必填 | 干啥用                                                          |
| ----------------- | -------------------------- | ---- | --------------------------------------------------------------- |
| `name`            | `string`                   | ✓    | middleware 唯一标识；`excludedMiddleware` 按它移除；调试日志用它 |
| `stateSchema`     | `ZodSchema \| undefined`   |      | 给 agent state 加字段，**决定 `request.state` 上能读到什么**     |
| `tools`           | `Tool[] \| undefined`      |      | middleware 自带的工具（比如 FS 件自带 read/write/edit/ls/grep/glob）|
| `beforeAgent`     | `(state) => Partial<State> \| Promise<...>` | | agent 启动前预载 state（**只跑一次**），返回部分更新 |
| `wrapModelCall`   | `(request, handler) => Promise<ModelResponse>` | | **每次**模型调用前都被调，洋葱式拦截                              |
| `afterAgent`      | `(state) => Partial<State> \| Promise<...>` | | agent 结束后做收尾（写文件、清理、审计）                       |

> `createMiddleware` 内部只是把上面的字段收集起来、给个类型断言、补上默认值（`stateSchema` 不传就当空对象、`beforeAgent` 不传就当 no-op），**真正的「织入」发生在 `createDeepAgent` 里**（见第四节）。

### 3.1 `request` 对象的结构

`wrapModelCall` 收到的 `request` 不是简单的 `{ messages }`，而是一个完整上下文：

```typescript
interface ModelRequest {
  state: DeepAgentState;              // 完整 agent state（包含 messages + 各 middleware 加的字段）
  systemMessage: SystemMessage;       // 当前累积的 system message（被前序 middleware 改过）
  messages: BaseMessage[];            // 当前消息列表
  tools: Tool[];                      // 当前模型可见的工具列表
  runtime: Runtime;                   // langgraph runtime（config、context、stream writer）
}
```

`runtime` 里特别有用的是 `config.configurable.thread_id`——多租户 / 多会话路由全靠它。

> 类比 Node.js 的 `req` / `res`：middleware 拿到的 `request` 就是「当前请求 + 当前响应 + 当前上下文」三合一，里面塞了所有需要的信息。

### 3.2 `state` 怎么流动

state 是 middleware 之间**唯一的共享通道**。流转过程：

```
1. createDeepAgent 启动
   └─> 收集所有 middleware 的 stateSchema，合并成最终 DeepAgentState
2. beforeAgent 阶段
   └─> 每个 middleware.beforeAgent 顺序跑
       └─> 返回 Partial<State>，与当前 state 合并
3. wrapModelCall 阶段（每次模型调用前）
   └─> 把当前 state 塞进 request
       └─> 每个 middleware 顺序调 wrapModelCall
           └─> 改 request（或不改）
           └─> await handler(改后的 request)  ←── 链上下一层
               └─> 链尾的「真实模型调用」返回 ModelResponse
```

> 关键：middleware 之间**不直接调用**，只通过 state 间接协作。要共享数据就写进 state（声明 `stateSchema`），要改行为就改 request（在 `wrapModelCall` 里）。这是为什么 middleware 能任意增删——它们是松耦合的。

### 3.3 常见陷阱：stateSchema 同名字段冲突

> 3.2 说「`createDeepAgent` 收集所有 middleware 的 stateSchema 合并成最终 state」——这一节回答你心里浮起的问题：**如果我的字段和系统中间件同名，会发生什么？**

**简短答案**——分三种情况：

| 冲突类型                                          | 发生什么                                                                       |
| ------------------------------------------------- | ------------------------------------------------------------------------------ |
| 同名 + 字段类型完全相同                           | 构造不报错；运行按 **「最后声明的 schema 胜出」** 覆盖（LastValue 行为）         |
| 同名 + 字段类型不兼容（zod validation 失败）      | 构造时或第一次写入 state 时**抛错**（早失败早知道，是好事）                     |
| 同名 + 都是 `ReducedValue` 但 reducer 不同        | reducer 行为是 **「最后一个声明的 reducer 胜出」**，合并语义静默改变             |
| 覆盖了内置件的「有特殊语义的字段」                | **静默破坏**——内置件的 `wrapModelCall` 读不到它预期的数据结构（最危险）        |

**为什么是这个行为（源码层）**——`FilesystemStateSchema` 揭示了关键机制（`libs/deepagents/src/middleware/fs.ts`）：

```typescript
const FilesystemStateSchema = new StateSchema({
  files: new ReducedValue(                    // ← ReducedValue，不是 LastValue
    z.record(z.string(), FileDataSchema).default(() => ({})),
    {
      inputSchema: z.record(z.string(), FileDataSchema.nullable()).optional(),
      reducer: fileDataReducer,              // ← 自定义合并器：per-key 合并
    },
  ),
});
```

这说明 deepagents 的 `stateSchema` 是 **langgraph 的 `StateSchema`**（不是普通 `z.object`），字段是 **channel（LastValue / ReducedValue）**。`createDeepAgent` 内部把所有 middleware 的 `StateSchema` 合并时：

```typescript
// 概念性伪代码，展示合并逻辑
const finalState = stack.reduce((acc, mw) => {
  return acc.concat(mw.stateSchema);          // channel 合并
}, baseState);
```

langgraph 的 `StateSchema.concat` 行为：

- **同名字段** → 取最后一个声明的 channel 定义（channel 类型 + reducer）
- **类型必须兼容**（channel 类型一致），否则 schema validation 失败

**三种危险场景详解**：

#### 场景 1：覆盖了 `files` 字段（最常见踩坑）

```typescript
// ❌ 危险：自定义 middleware 也声明 files
createMiddleware({
  name: "MyMiddleware",
  stateSchema: new StateSchema({
    files: new LastValue(z.record(z.string(), z.string()).default(() => ({}))),
    // ↑ 你的 files 是 LastValue
    // ↑ FilesystemMiddleware 的 files 是 ReducedValue + fileDataReducer
  }),
  wrapModelCall(request, handler) {
    console.log(request.state.files);  // 期望 per-key 合并，实际是覆盖
  },
});
```

**结果**：
- langgraph 合并时取**你的 LastValue 胜出**（最后声明的覆盖前面）
- FilesystemMiddleware 的 `fileDataReducer` 没了
- 并行子代理写不同文件时**互相覆盖**（因为没有 per-key 合并了）
- **静默坏掉，没报错**——这是最危险的情况

#### 场景 2：覆盖了 `memoryContents` / `skillsMetadata`

`MemoryMiddleware.beforeAgent` 写 `memoryContents`，`MemoryMiddleware.wrapModelCall` 读它。如果你覆盖了字段类型：

```typescript
// ❌ 危险：声明同名但类型不一样
createMiddleware({
  name: "MyMiddleware",
  stateSchema: new StateSchema({
    memoryContents: new LastValue(z.string().default("")),  // 期望 Record<string, string>
  }),
});
```

**结果**：
- 类型不兼容 → **构造时**或**MemoryMiddleware.beforeAgent 写回时**抛错
- 报错时机早失败还好，至少不会静默

#### 场景 3：类型兼容但语义错位

```typescript
// ⚠️ 灰色地带：同名 + 同类型
createMiddleware({
  name: "MyMiddleware",
  stateSchema: new StateSchema({
    messages: new LastValue(z.array(BaseMessage).default([])),
    // 内置 agent state 已有 messages（用的是 addMessages reducer，会追加）
  }),
});
```

**结果**：
- 类型兼容不报错
- 你的 LastValue 覆盖了 agent state 的默认 messages reducer
- 现在 `messages` 行为变成「最后写胜出」→ 历史被覆盖

**最佳实践**：

1. **给你的字段加唯一前缀**（推荐）：

   ```typescript
   // ✅ 安全：不会撞名
   createMiddleware({
     name: "AuditMiddleware",
     stateSchema: new StateSchema({
       auditLog: new LastValue(z.array(z.object({...})).default(() => [])),
       // ↑ 自己的名字空间，与内置件隔离
       // ↑ 如果做"我的包"系列，用包名做前缀：whfAuditLog / myOrgAuditLog
     }),
   });
   ```

2. **要扩展内置字段时，新增字段而非覆盖**：

   ```typescript
   // ✅ 想给 files 加元数据？新增一个字段而不是覆盖 files
   createMiddleware({
     name: "FileMetaMiddleware",
     stateSchema: new StateSchema({
       fileMetadata: new LastValue(
         z.record(z.string(), z.object({
           createdAt: z.string(),
           owner: z.string(),
         })).default(() => ({})),
       ),
     }),
     beforeAgent(state) {
       return undefined;  // 读 files，自己维护 fileMetadata
     },
   });
   ```

3. **真要覆盖内置字段时，先看内置件源码**：

   ```typescript
   // ✅ 假设你要"接管"内置 SummarizationMiddleware 的摘要字段
   // 1. 先去 deepagents/src/middleware/summarization.ts 抄它用的字段名
   // 2. 字段名 + channel 类型 + reducer 全部 1:1 复刻
   // 3. 这样你的 schema 才能"平滑替换"内置件
   ```

> 一句话：**state 字段命名是「隐式契约」**——`memoryContents` / `skillsMetadata` / `files` 这些名字已经被内置件约定了，自己加字段时**永远用自己包/项目的前缀**（`whfAuditLog` / `myAppMetrics`），别想着「我也叫 files 比较直观」。

### 3.4 `tools` 字段：middleware 自带工具

`createMiddleware` 还接受一个 `tools` 字段——`FilesystemMiddleware` 是用它最典型的：

```typescript
// 摘自 deepagents/src/middleware/fs.ts
return createMiddleware({
  name: "FilesystemMiddleware",
  stateSchema: FilesystemStateSchema,
  tools: allTools,                      // ← 自带 6 个文件工具
  // ...
  wrapModelCall: async (request, handler) => {
    // 根据 backend 能力过滤工具
    let tools = request.tools;
    if (!isSandboxBackend(backend)) {
      tools = tools.filter(t => t.name !== "execute");
    }
    return handler({ ...request, tools });
  },
});
```

两件事在 `wrapModelCall` 里完成：

1. 把 `tools: allTools` 合并进 `request.tools`（这部分由 `createDeepAgent` 处理，见下一节）
2. 根据运行时条件（如 backend 支不支持沙箱执行）**过滤**哪些工具最终给到模型

> `tools` 字段是「middleware 自带工具」和「用户 `createDeepAgent({ tools: [...] })`」的**并列通道**。`SubAgentMiddleware` 也用这字段注入 `task` 工具。

## 四、middleware 是怎么被织入 langgraph 的

这章的核心问题——**middleware 链是如何变成 langgraph 的 StateGraph 的？** 看 `createDeepAgent` 的实现思路：

```
createDeepAgent({ model, systemPrompt, middleware, ... })
    │
    │ ① 收集所有 middleware（默认 + profile + extra + user）
    │    └─> 检查必需件（Filesystem / SubAgent）是否被排除 → throw
    │
    │ ② 合并 stateSchema（把所有 middleware 的 stateSchema 合并）
    │    └─> 得到 DeepAgentState
    │
    │ ③ 把 middleware.tools 全部收集起来，合并 user.tools
    │    └─> 得到全量工具列表
    │
    │ ④ 构造「被 middleware 包裹的 agent 节点」
    │    │
    │    │  4a. 内部其实调的是 langgraph 的 create_agent（= createReactAgent）
    │    │      拿到一张最小 ReAct 循环图：agent ↔ tools
    │    │
    │    │  4b. 把最内层的「调模型」这一步包装成「洋葱式 handler」
    │    │      逐层调用 user/external/extra → 默认内置 → agent 循环
    │    │
    │    └─> 这个被包装过的「调模型」函数就是 handler 链的最内层
    │
    │ ⑤ 把整张图返回（一个 CompiledStateGraph）
    │    └─> 用户拿到的 agent 仍然支持 stream / checkpointer / interrupt
    │
    ▼
返回的 agent 跟纯 langgraph 的 CompiledStateGraph 用法一致
```

### 4.1 织入的核心：handler 链

把第 4 步的细节展开——这是 **「middleware 栈」变「洋葱函数」** 的关键：

```typescript
// 概念性伪代码，展示 createDeepAgent 内部怎么把 middleware 织成 handler
function buildHandlerChain(stack, finalCall) {
  // stack = middleware 数组（外层在前，内层在后）
  // finalCall = 最终调到 langgraph create_agent 内部模型的函数

  return stack.reduceRight((next, mw) => {
    // 从内往外 reduce，每层都把当前的 next 闭包进自己的 wrapModelCall
    if (!mw.wrapModelCall) return next;          // 没定义就直通
    return (request) => mw.wrapModelCall(request, next);
  }, finalCall);
}
```

读懂这段就懂了一切：

- **`stack.reduceRight`**：从最内层 middleware 开始往外裹
- **每次迭代都返回一个新函数**：这个函数就是「外层 middleware 的 wrapModelCall」，它把「调当前 middleware」和「调更内层 next」拼成新的一层
- **`finalCall` 是最内层**：最终调用 langgraph `create_agent` 内部的模型

> 这就是为什么 middleware 顺序敏感——`reduceRight` 的入参顺序就是洋葱的「从外到内」顺序。`extraMiddleware` 排在 `middleware` 之外，profile 排除某些件后会从 stack 中抽掉，剩余顺序就是最终洋葱层序。

### 4.2 整套图对外仍是 langgraph StateGraph

**最关键的一点**：用户拿到的 `agent` 对象仍然是 langgraph 的 `CompiledStateGraph`，所以所有 langgraph 能力（streaming / checkpointer / interrupt / studio）都直接继承：

```typescript
const agent = createDeepAgent({ ... });

// 全部是 langgraph 标配用法，不需要改 API
await agent.invoke({ messages: [...] });
for await (const chunk of agent.stream({ messages: [...] })) { ... }
const config = { configurable: { thread_id: 'user-123' } };
const ckpt = await agent.getState(config);
```

> middleware 不会替换 langgraph 的运行机制，它只是在 langgraph 的 **「调模型」这一步**外面套了一层「洋葱」。这就是为什么 deepagents README 里反复强调：**底层就是 LangGraph**。

## 五、和 langgraph 节点 / 边的本质区别

现在能正面回答「为什么 deepagents 选 middleware 而不是再加一层图」。

| 维度         | langgraph 节点 / 边                  | Deep Agents middleware                |
| ------------ | ------------------------------------ | ------------------------------------- |
| **拓扑**     | 显式声明图结构（`addNode` / `addEdge`）| 隐式：按数组顺序串成栈                 |
| **拦截粒度** | 节点之间（边前后）                   | **函数内部**（调模型这一步的入参和返回值）|
| **改什么**   | 图走向（条件边 / Send / Command）    | request / response 的内容             |
| **共享数据** | State + Reducer（节点间用 state 通信）| 同一个 State（middleware 间用 state 通信）|
| **组合方式** | 拼图（拓扑变化）                     | 套栈（顺序变化）                       |
| **可表达动作**| 拓扑变化（if/else、并行、循环路由）  | 数据加工（截断、过滤、注入、统计）     |

**为什么「截断消息、改 systemMessage、过滤工具」这种活适合 middleware**：

- 这些都是**数据变换**，不改变图结构
- 它们需要在「调模型」这一步**同步发生**（改完再调），不是节点之间
- 用图来表达的话，你得加一堆包装节点（如「修改 systemMessage 节点」「过滤工具节点」），每加一个能力图就膨胀一层

**什么时候退回 langgraph 自己手写**：

- 需要**条件边**（如「调 model 后判断 tool_calls 走 tools 节点还是 END」）——这是图结构
- 需要**并行扇出**（如 Send 把同一个 query 派给多个 worker）——这是拓扑
- 需要**动态跳转**（如 interrupt 后用 Command 跳到不同节点）——这是控制流

deepagents 的做法是**「内层用 langgraph 的图（create_agent），外层用 middleware 套能力」**——这样图的拓扑变化交给 langgraph，能力的横切关注点交给 middleware，两边各司其职。

> 一句话：langgraph 表达「**怎么走**」，middleware 表达「**经过这一站要做什么加工**」。

## 六、内置 middleware 的源码剖析：四个范本

挑四个内置件，**直接看它们怎么用 `createMiddleware` 写**，然后总结模式。

### 6.1 FilesystemMiddleware——工具注入 + 截断大消息

`libs/deepagents/src/middleware/fs.ts`：

```typescript
return createMiddleware({
  name: "FilesystemMiddleware",
  stateSchema: FilesystemStateSchema,
  tools: allTools,                                  // 6 个文件工具：read/write/edit/ls/grep/glob

  // ① beforeAgent：把超长 human 消息卸载到文件
  async beforeAgent(state) {
    if (!humanMessageTokenLimitBeforeEvict) return undefined;
    const last = state.messages.at(-1);
    if (last.content.length > threshold) {
      // 把超长消息写到 backend 文件，替换成「带指针」的占位消息
      const filePath = `/conversation_history/${id}`;
      await backend.write(filePath, content);
      return {
        messages: [taggedWithFilePath(last, filePath)],
        files: backend.filesUpdate,
      };
    }
    return undefined;
  },

  // ② wrapModelCall：按 backend 能力过滤工具
  wrapModelCall: async (request, handler) => {
    const tools = isSandboxBackend(backend)
      ? request.tools
      : request.tools.filter(t => t.name !== "execute");
    return handler({ ...request, tools });
  },
});
```

**两个模式**：
- `beforeAgent` 写文件：state 持文件路径，wrapModelCall 再按需还原内容
- `tools` 字段直接注入：`createDeepAgent` 收集时把它们合进模型可见工具列表

### 6.2 MemoryMiddleware——state 共享总线

`libs/deepagents/src/middleware/memory.ts`：见第二节 2.2 的完整示例。

**模式**：`beforeAgent` 把数据写进 state → `wrapModelCall` 从 state 读出来拼到 systemMessage。

### 6.3 SummarizationMiddleware——洋葱的异常捕获

`libs/deepagents/src/middleware/summarization.ts`：见第二节 2.3 摘录。

**模式**：在 `try { return await handler(...) } catch (overflow) { performSummarization() }` 里实现**异常驱动的兜底**。这是中间件能改行为的经典用法——失败了就地补救，不抛给上层。

### 6.4 SkillsMiddleware——闭包变量 + state 双写

`libs/deepagents/src/middleware/skills.ts`：

```typescript
export function createSkillsMiddleware(options) {
  const { backend, sources } = options;
  let loadedSkills = [];                            // 闭包变量

  return createMiddleware({
    name: "SkillsMiddleware",
    stateSchema: SkillsStateSchema,

    async beforeAgent(state) {
      if (loadedSkills.length > 0) {
        // 闭包里有就用闭包的（快速路径），同时同步到 state（用于 checkpoint 恢复）
        return stateHasSkills ? undefined : { skillsMetadata: loadedSkills };
      }
      // 第一次：真的去 backend 加载
      const all = await loadSkills(backend, sources);
      loadedSkills = all;                           // 写闭包
      return { skillsMetadata: all };               // 写 state
    },

    wrapModelCall(request, handler) {
      // wrapModelCall 时优先读闭包（避免每次 await state）
      const skills = loadedSkills.length > 0
        ? loadedSkills
        : request.state?.skillsMetadata || [];
      return handler({
        ...request,
        systemMessage: request.systemMessage.concat(formatSkills(skills)),
      });
    },
  });
}
```

**双写模式的妙处**：
- **闭包变量**给 `wrapModelCall` 快速读（每轮都跑，省一次 state 反序列化）
- **state 字段**给 checkpoint 恢复用（从持久化恢复时闭包是空的，能从 state 重建）
- `beforeAgent` 同时更新两边，state-first 走「优先用 state」分支，闭包空时回填

> 这就是为什么 `stateSchema` 必填——你声明 state 字段后，`createDeepAgent` 才能在序列化/反序列化 checkpoint 时正确还原；闭包变量不会跨 checkpoint 持久化。

## 七、实战：自己实现一个最小 middleware

来从零写一个 **「在 systemMessage 末尾追加当前时间戳」** 的 middleware——足够小，能看完整个生命周期：

```typescript
import { ChatOpenAI } from "@langchain/openai";
import { createDeepAgent, createMiddleware } from "deepagents";
import { SystemMessage } from "@langchain/core/messages";

function createTimestampMiddleware() {
  return createMiddleware({
    name: "TimestampMiddleware",
    stateSchema: undefined,                         // 不需要 state 字段

    wrapModelCall: async (request, handler) => {
      // 1. 进入时：往 systemMessage 拼一行时间戳
      const stamp = `当前时间: ${new Date().toISOString()}`;
      const newSystemMessage = request.systemMessage.concat(stamp);

      console.log(`[Timestamp] 即将调用模型，消息数=${request.messages.length}`);

      // 2. 调 handler（洋葱往下走）
      const response = await handler({ ...request, systemMessage: newSystemMessage });

      // 3. 退出时：日志
      console.log(`[Timestamp] 模型返回`);
      return response;
    },
  });
}

const agent = createDeepAgent({
  model: new ChatOpenAI({ model: "gpt-4o" }),
  extraMiddleware: () => [createTimestampMiddleware()],   // 工厂形态：每次 createDeepAgent 拿新实例
});

await agent.invoke({
  messages: [{ role: "user", content: "现在几点了？" }],
});
```

跑起来你会看到：

```
[Timestamp] 即将调用模型，消息数=1       ← 外层先进入
[Timestamp] 模型返回                      ← 外层最后退出
```

如果同时挂了三个件（Logging / Timestamp / Filesystem），栈里按顺序打印会是：

```
[Logging]    即将调用模型
  [Timestamp] 即将调用模型
    [Filesystem] 即将调模型（如果有 wrapModelCall 日志）
      [真实模型]
    [Filesystem] 完成
  [Timestamp] 完成
[Logging]    完成
```

> 这就是洋葱：外层先入最后出。**日志 / 审计放外层**（最贴用户视角），**工具注入 / 摘要放内层**（最贴模型）。

## 八、常见陷阱与最佳实践

- **误以为 middleware 改的是图结构**：它**不**改图，只在「调模型」这一步**同步**改 request。要改图（加边、加节点）就退回 langgraph。
- **闭包变量忘了走工厂**：`extraMiddleware: [createXxx()]` 只构造一次，多个 agent 共享 state。用 `extraMiddleware: () => [createXxx()]` 才是每次新实例。
- **state 字段没声明就读**：要在 `request.state` 上拿到 `xxx`，**必须在 `stateSchema` 声明**。否则会得到 `undefined`。
- **handler 后忘记 return**：很多新手写 `wrapModelCall` 在 `await handler(...)` 后忘了 return，让外层拿到 `undefined`。记住 `return await handler(...)`。
- **在 `wrapModelCall` 里 await 外部副作用**：`wrapModelCall` 每轮模型调用都会跑一次（ReAct 循环里 N 次）。在这里做网络请求、文件读这些要慎重——只读 state / 内存里的东西是安全的。
- **异常吞掉不抛**：`try { await handler(...) } catch (e) { /* 静默 */ }` 容易把 langgraph 内部的 graph 错误吞掉。只想处理 `ContextOverflowError` 这种已知错误时，**先判断 `isContextOverflow(e)` 再吞**，否则 rethrow。
- **跨 checkpoint 状态**：闭包变量不会持久化。重启 / 多 worker 部署时，从 state 重建配置。

## 速查表

| 项                         | 关键信息                                                                  |
| -------------------------- | ------------------------------------------------------------------------- |
| `createMiddleware` 字段    | `name` / `stateSchema` / `tools` / `beforeAgent` / `wrapModelCall` / `afterAgent` |
| `wrapModelCall` 签名       | `(request: ModelRequest, handler) => Promise<ModelResponse>`              |
| `request` 字段             | `state` / `systemMessage` / `messages` / `tools` / `runtime`              |
| `handler` 是什么           | 闭包，调用它会沿 middleware 链往内层走，最终到 `create_agent` 内部模型    |
| 洋葱顺序                   | 外层先进入最后退出；顺序敏感，按 `stack.reduceRight` 织入                  |
| `state` 流转               | `beforeAgent` 写 → `wrapModelCall` 读；声明 `stateSchema` 才能在 request.state 取到 |
| `tools` 字段               | `FilesystemMiddleware` 用它注入 6 个文件工具；`wrapModelCall` 里可过滤 |
| 与 langgraph 关系          | middleware 不改图，**只在「调模型」这一步**套洋葱；图本身仍是 `create_agent`（= `createReactAgent`）|
| 用户拿到的对象             | `CompiledStateGraph`——继承 streaming / checkpointer / interrupt            |
| 何时退回 langgraph 手写    | 条件边 / 并行扇出 / 动态跳转（这些是图拓扑，不是数据加工）                |
| 工厂形态（stateful 件）    | `extraMiddleware: () => [createXxxMiddleware()]` 每次新实例                |
| 闭包变量 vs state          | 闭包快但跨 checkpoint 丢；state 慢但可序列化                               |

## 小结

- **`createMiddleware` 是个工厂**，把 `name` / `stateSchema` / `tools` / `beforeAgent` / `wrapModelCall` / `afterAgent` 这些字段收集成标准化对象。
- **`wrapModelCall(request, handler)` 是洋葱模型的钩子**：`handler` 是「下一层」的闭包，调它就是沿着 middleware 链往内走。
- **state 是 middleware 间的唯一共享通道**：`beforeAgent` 写、`wrapModelCall` 读，声明 `stateSchema` 才能在 `request.state` 上拿到。
- **织入靠 `reduceRight` 闭包**：`createDeepAgent` 把所有 middleware 按数组顺序串成洋葱函数，最内层是 langgraph `create_agent` 内部的真实模型调用。
- **和 langgraph 的关系是分工**：langgraph 管「图怎么走」（节点 / 边 / 条件路由），middleware 管「调模型这一步要做什么加工」（数据变换）。前者是结构层，后者是横切层。
- **用户拿到的仍是 `CompiledStateGraph`**：所有 langgraph 能力（stream / checkpointer / interrupt）原样继承。

> middleware 是 deepagents **唯一的扩展机制**。会写它 = 完全掌控 agent 行为；不会写它 = 永远被内置件的能力圈住。这一篇把 `createMiddleware` 拆到源码级，下一篇 [03 路由与编排](/deepagents/03-路由与编排) 回到「harness 为啥没内部路由、四层外包怎么做」的图编排话题，把两篇串起来看，deepagents 整套就全打通了。

## 参考资源

- [deepagentsjs GitHub 源码](https://github.com/langchain-ai/deepagentsjs)（`libs/deepagents/src/middleware/` 下 `factory.ts` / `fs.ts` / `memory.ts` / `summarization.ts` / `skills.ts` 五个文件是必读）
- [langgraph/04 - Agent与工具](/langgraph/04-Agent与工具)（`createReactAgent` 内部图结构——被 middleware 包住的最内层）
- [langgraph/03 - 节点边与条件路由](/langgraph/03-节点边与条件路由)（图的结构层 vs middleware 的横切层）
- [deepagents/02 - Middleware架构与扩展](/deepagents/02-Middleware架构与扩展)（基础概念：栈、内置件、excluded/extra）
- [Python 版官方文档 - Customization](https://docs.langchain.com/oss/python/deepagents/customization)（Python 用 `@wrap_model_call` / `@wrap_tool_call` 装饰器，思路一致）
