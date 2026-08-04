# pi-agent-core — 有状态 Agent 运行时

> 包路径：`packages/agent` ｜ 包名：`@earendil-works/pi-agent-core` ｜ 依赖：`pi-ai`

## 一、定位

`pi-agent-core` 在 `pi-ai` 之上构建**有状态的 agent 循环**：让 LLM 反复调用工具、维护会话状态、向外发射事件流。它解决的是"agent 怎么跑起来"的问题，与具体业务（编码、客服等）无关。

核心三件事：
1. **AgentMessage 抽象**：比 LLM 原生消息更灵活，支持应用自定义消息类型。
2. **工具执行循环**：并行/顺序执行工具，结果回灌给 LLM 继续下一轮。
3. **事件流**：向 UI 层发射细粒度事件（消息开始/更新/结束、工具执行等）。

## 二、两种 API 层级

### 高层：`Agent` 类（推荐）

封装好状态管理、事件订阅、steering/follow-up 队列。适合大多数场景。

```typescript
import { Agent } from '@earendil-works/pi-agent-core';

const agent = new Agent({
  initialState: { systemPrompt: '...', model, tools: [...] },
  streamFn: models.streamSimple.bind(models),
  convertToLlm: (msgs) => msgs.filter(m => ['user','assistant','toolResult'].includes(m.role)),
});

agent.subscribe(event => { /* 处理事件 */ });
await agent.prompt('Hello!');
```

`Agent` 类的关键特性：assistant `message_end` 处理是工具 preflight 前的**屏障**——即 `beforeToolCall` 能看到已包含"请求工具调用的 assistant 消息"的 agent 状态。

### 低层：`agentLoop` / `agentLoopContinue`（观察用）

直接控制，无状态封装。返回事件 async iterable：

```typescript
for await (const event of agentLoop([userMsg], context, config, undefined, streamFn)) {
  console.log(event.type);
}
```

**注意**：低层流是**观察性**的——保留事件顺序，但**不会等你的异步事件处理完成**就继续后续生产阶段。需要消息处理作为工具 preflight 屏障时，必须用 `Agent` 类。

## 三、AgentMessage vs LLM Message

这是本包最核心的设计。

- **LLM 只懂** `user` / `assistant` / `toolResult` 三种消息。
- **AgentMessage** 更灵活，可通过 **declaration merging** 扩展自定义类型（如 `notification`、UI 提示等）。

桥接靠两个函数，消息流：

```
AgentMessage[] -> transformContext() -> AgentMessage[] -> convertToLlm() -> Message[] -> LLM
                  (可选：裁剪/注入)              (必需：过滤 UI-only、转自定义类型)
```

1. **transformContext**（可选）：裁剪旧消息、注入外部上下文（如 compaction 压缩）。
2. **convertToLlm**（必需，自定义消息类型时必须实现）：过滤掉 UI-only 消息，把自定义类型转成 LLM 能懂的格式。

自定义消息类型示例：

```typescript
declare module '@earendil-works/pi-agent-core' {
  interface CustomAgentMessages {
    notification: { role: 'notification'; text: string; timestamp: number };
  }
}
// 现在 { role: 'notification', ... } 是合法的 AgentMessage
```

## 四、事件流

### prompt() 事件序列（无工具）

```
prompt("Hello")
├─ agent_start
├─ turn_start
├─ message_start   { userMessage }
├─ message_end     { userMessage }
├─ message_start   { assistantMessage }
├─ message_update  { ... }   ← 流式 chunk
├─ message_end     { assistantMessage }
├─ turn_end        { message, toolResults: [] }
└─ agent_end
```

### 有工具调用时

```
├─ message_start/end  { assistantMessage 含 toolCall }
├─ tool_execution_start  { toolCallId, toolName, args }
├─ tool_execution_update { partialResult }      ← 工具流式进度（可选）
├─ tool_execution_end    { toolCallId, result }
├─ message_start/end  { toolResultMessage }
├─ turn_end           { message, toolResults: [...] }
│
├─ turn_start                                        ← 下一轮
├─ message_start      { assistantMessage }           ← LLM 响应工具结果
├─ ...
└─ agent_end
```

### 事件类型表

| 事件 | 说明 |
|------|------|
| `agent_start` | agent 开始处理 |
| `agent_end` | 本次运行的最终事件；`await agent.prompt()` 等在此事件的所有 awaited subscriber 完成后才 settle |
| `turn_start` | 新 turn 开始（一次 LLM 调用 + 工具执行） |
| `turn_end` | turn 完成，含 assistant 消息和工具结果 |
| `message_start` | 任意消息开始（user/assistant/toolResult） |
| `message_update` | **仅 assistant**，含 `assistantMessageEvent` 的 delta |
| `message_end` | 消息完成 |
| `tool_execution_start` / `_update` / `_end` | 工具执行开始/进度/结束 |

`Agent.subscribe()` 的 listener **按注册顺序被 await**。

## 五、工具执行

### 执行模式

- **parallel**（默认）：preflight 顺序执行，允许的工具并发执行，谁先完成谁先发 `tool_execution_end`；但**持久化的 toolResult 消息仍按 assistant 源序**排列，`turn_end.toolResults` 也按源序。
- **sequential**：逐个执行，匹配历史行为。

模式可全局设（`toolExecution`），也可单个工具设（`executionMode`）。**一批中只要有任一工具是 `sequential`，整批都顺序执行。**

### 工具定义

```typescript
const readFileTool: AgentTool = {
  name: 'read_file',
  label: 'Read File',           // UI 显示用
  description: '...',
  parameters: Type.Object({ path: Type.String() }),
  executionMode: 'sequential',  // 可选
  execute: async (toolCallId, params, signal, onUpdate) => {
    const content = await fs.readFile(params.path, 'utf-8');
    onUpdate?.({ content: [...], details: {} }); // 可选流式进度
    return { content: [{ type: 'text', text: content }], details: { path, size } };
  },
};
```

### 错误处理

**工具失败要 throw**，不要把错误信息当 content 返回。thrown error 被 agent 捕获后以 `isError: true` 报告给 LLM。

### terminate 提示

`execute()` 或 `afterToolCall` 返回 `terminate: true` 可**提示**跳过自动后续 LLM 调用。仅当该批**所有**最终工具结果都设 `terminate: true` 时才生效。这是运行时提示，发出的 `toolResult` transcript 消息仍是标准 LLM 工具结果。

### 钩子

- `beforeToolCall`：在 `tool_execution_start` 之后、参数校验之后运行，**可阻止执行**（返回 `{ block: true, reason }`）。
- `afterToolCall`：工具执行完成后、`tool_execution_end` 和最终工具结果消息事件之前运行，可改写 details 或追加 terminate。

### shouldStopAfterTurn（低层）

低层 loop 调用者可设 `shouldStopAfterTurn`，在 `turn_end` 后判断是否优雅停止：
- 在 `turn_end` 发出后、assistant 响应和工具执行正常完成后运行。
- 返回 `true` 则发 `agent_end` 退出，**不**轮询 steering/follow-up 队列，**不**中断 provider 流，**不**取消运行中工具，**不**改 assistant 消息的 stop reason。
- 典型用途：下一轮前判断是否需要 compaction。

## 六、Steering 与 Follow-up

让用户在 agent 运行时介入：

- **Steering（转向）**：工具运行时插入消息，当前 assistant 消息的工具调用全部完成后注入，下一轮 LLM 响应。`agent.steer(msg)`。
- **Follow-up（跟进）**：agent 本要停止时排队的工作，仅在无工具调用且无 steering 时检查，有则注入再跑一轮。`agent.followUp(msg)`。

模式：
- `steeringMode` / `followUpMode`：`'one-at-a-time'`（默认，等响应）或 `'all'`（一次性投递所有排队消息）。

清理：`clearSteeringQueue()` / `clearFollowUpQueue()` / `clearAllQueues()`。

## 七、Agent State

```typescript
interface AgentState {
  systemPrompt: string;
  model: Model<any>;
  thinkingLevel: ThinkingLevel;  // off | minimal | low | medium | high | xhigh | max
  tools: AgentTool<any>[];
  messages: AgentMessage[];
  readonly isStreaming: boolean;
  readonly streamingMessage?: AgentMessage;     // 流式期间的 partial assistant
  readonly pendingToolCalls: ReadonlySet<string>;
  readonly errorMessage?: string;
}
```

- 通过 `agent.state` 访问。
- 赋值 `agent.state.tools = [...]` 或 `messages = [...]` 会**拷贝顶层数组**后存储（mutating 返回的数组会改动当前状态）。
- `isStreaming` 直到运行完全 settle（含 awaited `agent_end` subscriber）才变 `false`。

## 八、主要方法

| 方法 | 作用 |
|------|------|
| `agent.prompt(text \| msg \| AgentMessage)` | 发起提示，支持文本/图片/直接 AgentMessage |
| `agent.continue()` | 从当前 context 继续（最后一条必须是 user 或 toolResult），用于错误重试 |
| `agent.abort()` | 取消当前操作 |
| `agent.waitForIdle()` | 等待完成 |
| `agent.subscribe(fn)` / 返回 unsubscribe | 订阅事件，listener 按 await 顺序执行 |
| `agent.reset()` | 重置状态 |
| `agent.state.* = ...` | 改 systemPrompt / model / thinkingLevel / tools / messages |
| `agent.steer(msg)` / `agent.followUp(msg)` | 投递 steering / follow-up |

## 九、Proxy 用法（浏览器经后端代理）

```typescript
import { Agent, streamProxy } from '@earendil-works/pi-agent-core';
const agent = new Agent({
  streamFn: (model, context, options) =>
    streamProxy(model, context, { ...options, authToken: '...', proxyUrl: 'https://your-server.com' }),
});
```

## 十、源码结构

```
packages/agent/src/
├── index.ts          # 核心导出
├── node.ts           # Node 环境入口（导出 ./node 子路径）
├── agent.ts          # Agent 类（高层 API）
├── agent-loop.ts     # agentLoop / agentLoopContinue（低层 API）
├── stream-fn.ts      # stream 函数类型与工具
├── proxy.ts          # streamProxy（浏览器经后端代理）
├── types.ts          # AgentMessage / AgentState / AgentTool / 事件类型
└── harness/          # 【注意】工具与 harness 相关
    └── tools/
        └── read.ts   # ← 用户当前在 IDE 打开的文件
```

> `harness/` 目录是 agent 的"工具 harness"层，定义工具如何被注册、格式化进 system prompt 等。`formatSkillsForSystemPrompt`（用户选中过的符号）就在这一层，负责把 skills 内容拼进 system prompt。

## 十一、会话后端

`Agent` 本身不绑定存储。SQLite 会话后端在独立包 `@earendil-works/pi-storage-sqlite-node`，核心包不引入原生 SQLite 依赖。后端接受运行时特定的 SQLite 工厂，便于未来其他存储后端以独立包形式发布。详见 [07-pi-storage-sqlite-node.md](07-pi-storage-sqlite-node.md)。
