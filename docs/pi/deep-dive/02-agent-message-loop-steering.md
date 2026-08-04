# AgentMessage / 两层 API / Steering-Followup - 源码实现深挖

> **定位**：本文是 [02-pi-agent-core.md](../02-pi-agent-core.md) 的**实现细节补充**。02 讲“是什么 / 怎么用”，本文讲“内部具体怎么实现”。建议先读 02 再读本文。
>
> **涉及包**：`packages/agent` ｜ 版本 0.82.1
>
> **核心问题**：AgentMessage 和 LLM Message 的区别？两层 API 层级是怎么回事、Agent 类和 agentLoop 是什么关系？Steering 与 Follow-up 具体怎么实现？

## 一、AgentMessage vs LLM Message 的区别

### 1. AgentMessage 是 LLM Message 的超集（superset）

**LLM 层只有三种消息**，定义在 `pi-ai` 包（[ai/types.ts:384-423](https://github.com/earendil-works/pi/blob/main/packages/ai/src/types.ts#L384-L423)）：

```typescript
export interface UserMessage       { role: "user";       content: string | (TextContent | ImageContent)[]; timestamp: number; }
export interface AssistantMessage  { role: "assistant";  content: (TextContent | ThinkingContent | ToolCall)[]; api: Api; provider: ProviderId; model: string; /* usage, stopReason... */ timestamp: number; }
export interface ToolResultMessage { role: "toolResult"; toolCallId: string; toolName: string; content: (TextContent | ImageContent)[]; isError: boolean; /* ... */ timestamp: number; }

export type Message = UserMessage | AssistantMessage | ToolResultMessage;
```

这是 LLM provider 能理解的全部消息类型，`role` 是判别联合的标签。

**AgentMessage 的定义**（[agent/types.ts:319](https://github.com/earendil-works/pi/blob/main/packages/agent/src/types.ts#L319)）：

```typescript
export interface CustomAgentMessages {
    // Empty by default - apps extend via declaration merging
}

export type AgentMessage = Message | CustomAgentMessages[keyof CustomAgentMessages];
```

关键机制：

- `CustomAgentMessages` 默认为空接口，`CustomAgentMessages[keyof CustomAgentMessages]` 解析为 `never`，`AgentMessage` 退化为 `Message`。
- 一旦通过 declaration merging 注入自定义类型，`AgentMessage` 就变成 `Message` 与所有自定义消息类型的**联合**。

所以：**AgentMessage 严格是 Message 的超集**--任何 `Message` 都是合法的 `AgentMessage`，但反过来不成立。agent 内部全程流转 `AgentMessage[]`，只在调用 LLM 前的边界才转成 `Message[]`。

### 2. CustomAgentMessages 的 declaration merging

`CustomAgentMessages` 是空接口，设计意图就是让应用通过 TypeScript 的 `declare module` 声明合并扩展。pi-agent-core 自带的注册（[harness/messages.ts:54-61](https://github.com/earendil-works/pi/blob/main/packages/agent/src/harness/messages.ts#L54-L61)）：

```typescript
declare module "../types.ts" {
    interface CustomAgentMessages {
        bashExecution: BashExecutionMessage;
        custom: CustomMessage;
        branchSummary: BranchSummaryMessage;
        compactionSummary: CompactionSummaryMessage;
    }
}
```

合并后 `AgentMessage` 实际等价于：

```typescript
type AgentMessage =
    | UserMessage | AssistantMessage | ToolResultMessage          // LLM 三种
    | BashExecutionMessage | CustomMessage | BranchSummaryMessage | CompactionSummaryMessage;  // 自定义四种
```

判别字段统一是 `role`，新增的 role 值是 `"bashExecution"` / `"custom"` / `"branchSummary"` / `"compactionSummary"`。应用层可继续叠加自己的类型（比如 `notification`），`AgentMessage` 联合类型就会多出一个成员。

### 3. convertToLlm 的完整实现

函数签名（[agent/types.ts:173](https://github.com/earendil-works/pi/blob/main/packages/agent/src/types.ts#L173)）：

```typescript
convertToLlm: (messages: AgentMessage[]) => Message[] | Promise<Message[]>;
```

**输入** `AgentMessage[]`（可能含任意已注册自定义类型），**输出** `Message[]`（只能是 user/assistant/toolResult）。契约（[types.ts:153-156](https://github.com/earendil-works/pi/blob/main/packages/agent/src/types.ts#L153-L156)）：不许 throw 或 reject，失败返回安全兜底值。

harness 的默认实现（[harness/messages.ts:120-164](https://github.com/earendil-works/pi/blob/main/packages/agent/src/harness/messages.ts#L120-L164)）：

```typescript
export function convertToLlm(messages: AgentMessage[]): Message[] {
    return messages
        .map((m): Message | undefined => {
            switch (m.role) {
                case "bashExecution":
                    if (m.excludeFromContext) return undefined;          // 过滤 !! 前缀命令
                    return { role: "user", content: [{ type: "text", text: bashExecutionToText(m) }], timestamp: m.timestamp };
                case "custom":
                    return { role: "user", content: typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content, timestamp: m.timestamp };
                case "branchSummary":
                    return { role: "user", content: [{ type: "text", text: BRANCH_SUMMARY_PREFIX + m.summary + BRANCH_SUMMARY_SUFFIX }], timestamp: m.timestamp };
                case "compactionSummary":
                    return { role: "user", content: [{ type: "text", text: COMPACTION_SUMMARY_PREFIX + m.summary + COMPACTION_SUMMARY_SUFFIX }], timestamp: m.timestamp };
                case "user": case "assistant": case "toolResult":
                    return m;                                            // 原样透传
                default:
                    return undefined;                                    // 未知类型直接过滤
            }
        })
        .filter((m): m is Message => m !== undefined);
}
```

每种 role 的处理一览：

| role | 处理方式 | LLM 看到的形式 |
|------|---------|---------------|
| `user` / `assistant` / `toolResult` | 原样透传 | 不变 |
| `bashExecution` | `excludeFromContext===true` 则过滤；否则 `bashExecutionToText` 转文本 | user 消息，`` Ran `command` `` + 代码块输出 |
| `custom` | string 包装成 `TextContent`，数组直接用 | user 消息 |
| `branchSummary` / `compactionSummary` | 用前缀/后缀包裹 summary | user 消息，`<summary>...</summary>` |
| default（未知） | 返回 `undefined` 被 `.filter` 移除 | 不出现 |

> **关键观察**：所有自定义类型最终都映射成 `role: "user"` 消息，因为 LLM 协议只认识 user/assistant/toolResult。自定义消息携带的结构化信息（command/exitCode/tokensBefore 等）在转换时被“降维”成文本。

### 4. transformContext 的作用与调用顺序

函数签名（[agent/types.ts:195](https://github.com/earendil-works/pi/blob/main/packages/agent/src/types.ts#L195)）：

```typescript
transformContext?: (messages: AgentMessage[], signal?: AbortSignal) => Promise<AgentMessage[]>;
```

**输入/输出都是 `AgentMessage[]`**--它工作在 AgentMessage 层，不碰 LLM Message。用途：上下文窗口管理（裁剪老消息）、从外部来源注入上下文。

调用位置在 `streamAssistantResponse`（[agent-loop.ts:281-302](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts#L281-L302)），**每个 turn 调用 LLM 之前**执行：

```typescript
async function streamAssistantResponse(context, config, signal, emit, streamFunction) {
    let messages = context.messages;
    if (config.transformContext) {
        messages = await config.transformContext(messages, signal);   // ① AgentMessage[] -> AgentMessage[]
    }
    const llmMessages = await config.convertToLlm(messages);           // ② AgentMessage[] -> Message[]
    const llmContext: Context = { systemPrompt: context.systemPrompt, messages: llmMessages, tools: context.tools };
    const response = await streamFunction(config.model, llmContext, { ... });
}
```

**调用顺序固定**：`transformContext` -> `convertToLlm`。这个顺序很重要：`transformContext` 先跑（自定义类型还在），可以基于自定义消息语义做决策（比如“遇到 compactionSummary 就把之前的消息全删掉”）；`convertToLlm` 后跑做格式降维。两函数**每轮 LLM 请求前都执行一次**，不是整个 run 只跑一次。

harness 把 `transformContext` 实现成 hook 派发（[agent-harness.ts:451-454](https://github.com/earendil-works/pi/blob/main/packages/agent/src/harness/agent-harness.ts#L451-L454)）：发出 `context` 事件让 handler 返回替换消息，不处理就原样返回--给应用层（`harness.on("context", ...)`）一个统一裁剪/注入入口。

### 5. 为什么需要 AgentMessage 这层抽象

LLM 的 `Message` 是**协议层**类型，只能表达“发给模型什么、模型回什么、工具结果是什么”。但真实 agent 系统需要在对话历史里记录很多 **LLM 不直接消费、但对应用/UI/状态管理必不可少**的信息。硬塞进 `Message` 要么违反 LLM 协议（Provider 拒绝），要么丢失结构化语义。

**场景 A：`compactionSummary`（上下文压缩摘要）**

- 对 LLM：需要以 `user` 消息呈现并包 `<summary>` 标签让模型知道这是压缩的历史。
- 对应用：需要保留 `tokensBefore`（压缩前 token 数）用于 UI 显示“压缩了 N tokens”、用于下次 compaction 决策。

若只用 LLM Message：用 user 消息存会丢失 `tokensBefore`；在文本里塞元数据则 LLM 看到一堆无意义内容。`CompactionSummaryMessage`（[messages.ts:47-52](https://github.com/earendil-works/pi/blob/main/packages/agent/src/harness/messages.ts#L47-L52)）保留 `summary` / `tokensBefore` / `timestamp`，既能在 `convertToLlm` 时降维成 LLM 可读文本，又能在 UI/统计层保留完整语义。

**场景 B：`bashExecution` 带 `excludeFromContext` 标志**

`!!` 前缀的 bash 命令（用户不想让 LLM 看到）会设 `excludeFromContext: true`，`convertToLlm` 直接 `return undefined` 过滤（[messages.ts:125-127](https://github.com/earendil-works/pi/blob/main/packages/agent/src/harness/messages.ts#L125-L127)）。若只有 LLM Message，无法“在历史里存一条消息但不对 LLM 可见”--LLM Message 要么在 context 里、要么不在，没有中间态。

> **核心价值**：让“历史记录的完整语义”和“发给 LLM 的内容”解耦。同一个 `AgentMessage[]` 可根据不同场景（主对话 / 摘要生成 / UI 渲染）用不同的 `convertToLlm` 策略，而历史本身不变。

### 6. 默认行为与穷尽检查

`convertToLlm` 是 `AgentLoopConfig` 的**必填字段**（不是可选的），所以不存在“框架自动提供默认实现”--必须由调用方提供。但用 `AgentHarness` 的应用自动获得 [harness/messages.ts](https://github.com/earendil-works/pi/blob/main/packages/agent/src/harness/messages.ts) 的开箱实现。

对“未处理的自定义 role”的兜底：

- **harness 版**（[messages.ts:159-161](https://github.com/earendil-works/pi/blob/main/packages/agent/src/harness/messages.ts#L159-L161)）：`default: return undefined`--运行时静默过滤，未注册处理的消息从 LLM context 消失但仍在历史里（UI 能看到）。这正是 `notification` 这类 UI-only 消息的语义。
- **coding-agent 版**（[coding-agent/messages.ts:188-192](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/messages.ts#L188-L192)）：`default: const _exhaustiveCheck: never = m;`--运行时行为一样，但**编译时**不同：若 `AgentMessage` 联合里有任何成员没在 switch 处理，赋值给 `never` 会编译报错，强制新增类型时必须更新 `convertToLlm`，避免“静默丢失”。

---

## 二、两层 API 层级与 Agent 类 / agentLoop 的关系

### 1. 三个函数分别是什么

文件 [agent-loop.ts](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts)：

**`runAgentLoop`**（[:95-118](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts#L95-L118)）--真正干活的核心 async 函数：

```typescript
export async function runAgentLoop(
    prompts: AgentMessage[], context: AgentContext, config: AgentLoopConfig,
    emit: AgentEventSink,                   // (event) => Promise<void> | void
    signal: AbortSignal | undefined, streamFn: StreamFn,
): Promise<AgentMessage[]>
```

把 `prompts` 拼到 `context.messages` 后面，发 `agent_start` / `turn_start` / 每个 prompt 的 `message_start`+`message_end`，然后调 `runLoop`，返回本次新增的 `newMessages`。**接受 emit 回调，返回 Promise**。

**`runAgentLoopContinue`**（[:120-143](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts#L120-L143)）--续跑版：不从新 prompt 开始，校验 `context.messages` 最后一条不能是 assistant（[:131-133](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts#L131-L133)），直接进 `runLoop`。用于重试 / 从已有 toolResult 续跑。

**`agentLoop`**（[:31-54](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts#L31-L54)）--薄包装器，返回 EventStream：

```typescript
export function agentLoop(prompts, context, config, signal, streamFn): EventStream<AgentEvent, AgentMessage[]>
```

内部把 `runAgentLoop` 的 emit sink 接到 `stream.push`，跑完 `.then(messages => stream.end(messages))`。`agentLoopContinue`（[:64-93](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts#L64-L93)）同理包装 `runAgentLoopContinue`。

**`runLoop`**（[:155-275](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts#L155-L275)）--两者共享的私有主循环：外层 `while(true)` 处理 follow-up，内层 `while(hasMoreToolCalls || pendingMessages)` 处理工具调用 + steering。

> **结论**：`runAgentLoop` / `runAgentLoopContinue` 是真正干活的核心；`agentLoop` / `agentLoopContinue` 只是把“emit 回调 + Promise”适配成“EventStream 异步迭代器”的薄包装。

### 2. Agent 类怎么调用 agentLoop

`runPromptMessages`（[agent.ts:398-412](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent.ts#L398-L412)）：

```typescript
private async runPromptMessages(messages: AgentMessage[], options = {}) {
    await this.runWithLifecycle(async (signal) => {
        await runAgentLoop(
            messages,
            this.createContextSnapshot(),                // ← state 快照副本
            this.createLoopConfig(options),              // ← 注入队列回调
            (event) => this.processEvents(event),        // ← emit sink
            signal,
            this.streamFunction,
        );
    });
}
```

两个关键点：

1. Agent 调用的是 `runAgentLoop`（核心函数），**不是**包装版 `agentLoop`--它不需要 EventStream，因为自己用 listener Set 推送。
2. 传给 `runAgentLoop` 的 emit sink 是 `(event) => this.processEvents(event)`（[agent.ts:407](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent.ts#L407)），`processEvents` 先 reduce 内部 state 再 `await` 所有 listener--这就是后面“屏障”的来源。

### 3. 职责分工

**agentLoop 负责（无状态核心）**：

- 纯循环逻辑：`streamAssistantResponse`、`executeToolCalls`（sequential/parallel）、`beforeToolCall`/`afterToolCall` 钩子、`prepareNextTurn`、`shouldStopAfterTurn`、steering/follow-up 轮询。
- **无状态**：所有状态由参数传入，循环内用局部变量 `currentContext` / `newMessages` / `pendingMessages`（[:163-167](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts#L163-L167)）跟踪，调用结束即丢弃。
- 不知道“订阅者”概念，只通过 `emit` 回调推事件。

**Agent 类在上面加**：

- **状态管理**：`MutableAgentState`（[agent.ts:60-65](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent.ts#L60-L65)）含 `messages` 累积、`streamingMessage`、`pendingToolCalls`、`isStreaming`、`errorMessage`。
- **生命周期**：`activeRun` / `AbortController` / `waitForIdle`（[agent.ts:321-323](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent.ts#L321-L323)）/ `abort` / `runWithLifecycle`。
- **事件订阅**：`listeners: Set`（[agent.ts:173](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent.ts#L173)）+ `subscribe`。
- **steering/follow-up 队列**：`PendingMessageQueue`（[agent.ts:123-157](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent.ts#L123-L157)），实际存储消息。
- **公开 API**：`prompt` / `continue` / `steer` / `followUp` / `reset`。

**两层协作的核心契约**：Agent 把自己的队列通过 `createLoopConfig`（[agent.ts:434-469](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent.ts#L434-L469)）注入到 agentLoop 的 config 回调里：

```typescript
getSteeringMessages: async () => { /* skipInitialSteeringPoll 逻辑 */ return this.steeringQueue.drain(); },
getFollowUpMessages: async () => this.followUpQueue.drain(),
```

所以 agentLoop 在 `runLoop` 里 `await config.getSteeringMessages?.()` 时，实际是在 drain Agent 的队列。**agentLoop 定义了“何时轮询、轮询到的消息怎么处理”，Agent 定义了“队列里存什么、怎么 drain”**。

### 4. 状态管理差异：副本快照 + 事件 reduce

**agentLoop 无状态**：每次调用传 context，`runAgentLoop` 内部 `currentContext = { ...context, messages: [...context.messages, ...prompts] }`（[:104-107](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts#L104-L107)）。循环内 mutate 的是这个局部副本，调用结束副本丢弃，状态不跨调用保留。

**Agent 维护状态**：状态 reduce 发生在 `processEvents`（[agent.ts:529-567](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent.ts#L529-L567)）：

```typescript
case "message_end":
    this._state.streamingMessage = undefined;
    this._state.messages.push(event.message);        // ← 累积到真实 state
    break;
case "tool_execution_start": {
    const pendingToolCalls = new Set(this._state.pendingToolCalls);
    pendingToolCalls.add(event.toolCallId);
    this._state.pendingToolCalls = pendingToolCalls;
    break;
}
```

**一个微妙但关键的设计**：Agent 调 agentLoop 前用 `createContextSnapshot`（[agent.ts:426-432](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent.ts#L426-L432)）把 state 切成快照：

```typescript
private createContextSnapshot(): AgentContext {
    return {
        systemPrompt: this._state.systemPrompt,
        messages: this._state.messages.slice(),   // ← 副本!
        tools: this._state.tools.slice(),
    };
}
```

agentLoop mutate 的是**副本**，不会污染 Agent 的真实 state。Agent 的真实 `messages` 只通过 `processEvents` 收到 `message_end` 时 `push`。两层各有自己的 messages 视图：agentLoop 在副本上跑循环，Agent 通过事件流同步真实 state。

### 5. “屏障”语义--Agent 类能做到、agentLoop 做不到的事

02 笔记提到“Agent 类的 assistant `message_end` 处理是工具 preflight 前的屏障”，在代码里这样体现：

`runLoop` 在 `streamAssistantResponse` 结尾发 `message_end`（[agent-loop.ts:357](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts#L357)）后，紧接着（[:203-214](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts#L203-L214)）就执行工具调用（内部调 `prepareToolCall` -> `beforeToolCall` preflight）。注意 `emit` 是 `await emit(...)`。

在 Agent 里 emit = `processEvents`，而 `processEvents` 末尾（[agent.ts:573-575](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent.ts#L573-L575)）：

```typescript
for (const listener of this.listeners) {
    await listener(event, signal);     // ← await 每个监听器
}
```

所以 `runLoop` 在 `await emit(message_end)` 处会**等所有 listener 的 Promise 都 resolve** 才继续执行工具 preflight。listener 可以在 `message_end` 时做异步工作（持久化、审批、UI 渲染），agentLoop 不会在它们完成前去跑工具。

**为什么低层 agentLoop 做不到**：

1. **EventStream 包装版**：emit sink 是 `async (event) => { stream.push(event); }`，`push` 是同步入队，返回的 Promise 立即 resolve。事件被推到队列，消费者在**另一个** `for await` 循环里异步消费，和生产者解耦--生产者发完 `message_end` 立刻继续。
2. **直接传 emit 回调**：若调用方传的 emit 不 `await` 内部异步工作，`await emit(...)` 同样立即 resolve。

屏障需要**两个条件同时成立**：(a) emit 在 `runLoop` 主循环里被 `await`；(b) emit 实现内部 `await` 了异步工作。Agent 的 `processEvents` 满足 (b)，EventStream 包装不满足。所以“屏障”是 Agent 层通过特定 emit 实现赋予的语义，不是 agentLoop 本身能提供的。

`waitForIdle`（[agent.ts:321-323](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent.ts#L321-L323)）也依赖这个：`activeRun.promise` 在 `finishRun` 里 resolve，而 `finishRun` 在所有 `processEvents`（含 `agent_end` 的 listener）settle 后才跑到--所以 idle 时机精确到“所有 listener 处理完”。

### 6. 事件消费差异：pull vs push

**agentLoop 的 pull 模式（EventStream）**：`agentLoop` 返回 `EventStream<AgentEvent, AgentMessage[]>`，消费方 `for await (const event of stream)` 拉取，最后 `await stream.result()` 拿最终消息。`EventStream` 内部 `queue` + `waiting` 数组（[event-stream.ts:4-67](https://github.com/earendil-works/pi/blob/main/packages/ai/src/utils/event-stream.ts#L4-L67)），是单消费者迭代器。

**Agent 的 push 模式（subscribe + listener Set）**：

```typescript
subscribe(listener: (event: AgentEvent, signal: AbortSignal) => Promise<void> | void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
}
```

`processEvents` 末尾按订阅顺序串行 `await listener`。

**为什么 Agent 换成 push**：

1. **多订阅者**：`listeners` Set 支持多个消费者（UI 渲染、日志、持久化同时订阅）；`EventStream` 是单消费者。
2. **屏障需求**：`await listener` 把事件处理纳入 run 的 settlement，保证状态一致。
3. **idle 语义**：`waitForIdle` 依赖“所有 listener settle 后才 `finishRun`”。
4. **顺序保证**：listeners 按订阅顺序串行 await，事件处理有序可预测。

### 7. 适用场景

| 场景 | 选谁 |
|------|------|
| 完全自管状态、自定义事件管道、一次性脚本、流式 pipe 处理 | `agentLoop` / `runAgentLoop`（拿 EventStream 或直接 await Promise） |
| 需要现成有状态实例、UI 应用多订阅者、需要 steering/follow-up 队列、需要 `waitForIdle`/`abort` 生命周期 | `Agent` 类 |
| 编码类完整产品（需要 session 持久化、上下文压缩、skills、工具集、hooks） | `AgentHarness` |

设计原则：**要“自己管状态和事件流”用 agentLoop；要“框架帮你管状态、你只订阅”用 Agent 类**。

### 8. AgentHarness 的层级--三层全景（纠正“两层”的误解）

> ⚠️ 重要：`AgentHarness` 和 `Agent` 类是**平行**的两条上层路径，都直接建在 `runAgentLoop` 之上，**不存在“AgentHarness 包住 Agent”的嵌套关系**。

证据：`AgentHarness` 在 [agent-harness.ts:11](https://github.com/earendil-works/pi/blob/main/packages/agent/src/harness/agent-harness.ts#L11) 直接 `import { runAgentLoop } from "../agent-loop.ts"`，并在 [:615](https://github.com/earendil-works/pi/blob/main/packages/agent/src/harness/agent-harness.ts#L615) 直接调用，**完全不实例化 `Agent` 类**。emit sink 是 `(event) => this.handleAgentEvent(...)`（[:619](https://github.com/earendil-works/pi/blob/main/packages/agent/src/harness/agent-harness.ts#L619)），自己实现事件处理，不走 Agent 的 listener Set。

真实的三层关系：

```
L1  runAgentLoop + runLoop            (agent-loop.ts, 无状态核心循环, emit 回调模式)
     └─ agentLoop / agentLoopContinue (L1 的 EventStream 薄包装, pull 模式)

L2a Agent 类        (agent.ts, 有状态包装: 状态管理 + listener Set + steering/follow-up 队列, push + 屏障)
     └─ 直接调用 runAgentLoop

L2b AgentHarness   (harness/agent-harness.ts, 有状态包装: session + compaction + skills + tools + hooks)
     └─ 直接调用 runAgentLoop  (不走 Agent 类!)
```

`AgentHarness` 在 `runAgentLoop` 之上加：session 持久化（jsonl/memory）、compaction（上下文压缩）、skills、prompt-templates、内置 tools（bash/edit/read/write）、hooks（`before_agent_start` 等）、phase 管理（`idle`/`turn`）、stream options patch。

所以 02 笔记说的“两层 API”指的是 **L1（agentLoop）+ L2a（Agent 类）**；`AgentHarness` 是第三层（L2b），与 `Agent` 类平行，面向完整产品。三者从 [index.ts](https://github.com/earendil-works/pi/blob/main/packages/agent/src/index.ts) 平级导出。

---

## 三、Steering 与 Follow-up 的具体实现

### 1. 队列数据结构

**Agent 层**用 `PendingMessageQueue` 类（[agent.ts:123-157](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent.ts#L123-L157)），内部就是一个数组：

```typescript
class PendingMessageQueue {
    private messages: AgentMessage[] = [];
    public mode: QueueMode;    // "all" | "one-at-a-time"
    enqueue(message) { this.messages.push(message); }
    drain(): AgentMessage[] { /* 按 mode 取 */ }
    clear() { this.messages = []; }
}
```

`Agent` 类持有两个实例（[agent.ts:174-175](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent.ts#L174-L175)）：

```typescript
private readonly steeringQueue: PendingMessageQueue;
private readonly followUpQueue: PendingMessageQueue;
```

`QueueMode` 类型（[types.ts:44-50](https://github.com/earendil-works/pi/blob/main/packages/agent/src/types.ts#L44-L50)）：`"all"` 一次性 drain 全部；`"one-at-a-time"` 只取最老一条，剩下的留给下一个 drain 点。

**Harness 层**用裸数组 + 独立 mode 字段（[agent-harness.ts:192-196](https://github.com/earendil-works/pi/blob/main/packages/agent/src/harness/agent-harness.ts#L192-L196)），还有第三个队列 `nextTurnQueue`（见第 9 节）。

### 2. steer() 与 followUp() 实现

**Agent 层--极简，只入队**（[agent.ts:276-283](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent.ts#L276-L283)）：

```typescript
steer(message: AgentMessage): void {
    this.steeringQueue.enqueue(message);   // 就是 messages.push
}
followUp(message: AgentMessage): void {
    this.followUpQueue.enqueue(message);
}
```

> **关键**：Agent 层的 steer/followUp 不做任何唤醒、标记、发事件。它是同步方法，纯入队。循环会在自己的 drain 点主动来取。

**Harness 层--加了 idle 检查 + 事件**（[agent-harness.ts:707-717](https://github.com/earendil-works/pi/blob/main/packages/agent/src/harness/agent-harness.ts#L707-L717)）：

```typescript
async steer(text: string, options?: { images?: ImageContent[] }): Promise<void> {
    if (this.phase === "idle") throw new AgentHarnessError("invalid_state", "Cannot steer while idle");
    this.steerQueue.push(createUserMessage(text, options?.images));
    await this.emitQueueUpdate();   // 发 queue_update 事件
}
```

Harness 层多了三点：(1) idle 守卫（idle 时禁止 steer/followUp）；(2) 接受 `text` 而非 `AgentMessage`，用 `createUserMessage` 包装；(3) 发 `queue_update` 事件（[agent-harness.ts:320-327](https://github.com/earendil-works/pi/blob/main/packages/agent/src/harness/agent-harness.ts#L320-L327)）把三个队列快照广播给订阅者。

### 3. 两种 drain 模式

**Agent 层 drain**（[agent.ts:139-152](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent.ts#L139-L152)）：

```typescript
drain(): AgentMessage[] {
    if (this.mode === "all") {
        const drained = this.messages.slice();
        this.messages = [];          // 全清
        return drained;
    }
    const first = this.messages[0];  // one-at-a-time: 只取第一条
    if (!first) return [];
    this.messages = this.messages.slice(1);   // 剩余保留
    return [first];
}
```

**Harness 层 drain**（[agent-harness.ts:430-440](https://github.com/earendil-works/pi/blob/main/packages/agent/src/harness/agent-harness.ts#L430-L440)）多了“drain 后发 `queue_update` 事件”和失败回滚（`queue.unshift(...messages)`）。mode 语义两种实现一致。

### 4. getSteeringMessages / getFollowUpMessages 的三个调用点

这两个是 `AgentLoopConfig` 的回调（[types.ts:228-252](https://github.com/earendil-works/pi/blob/main/packages/agent/src/types.ts#L228-L252)），由 `runLoop` 在特定时机调用：

**调用点 A--循环启动前**（[agent-loop.ts:167](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts#L167)）：

```typescript
let pendingMessages: AgentMessage[] = (await config.getSteeringMessages?.()) || [];
```

捕获“循环还没开始时用户已经输入”的情况。

**调用点 B--内层循环每轮末尾**（[agent-loop.ts:259](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts#L259)）：在 `turn_end` + `prepareNextTurn` + `shouldStopAfterTurn` 检查之后调用。

**调用点 C--外层循环，内层退出后**（[agent-loop.ts:263](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts#L263)）：只在 agent 本要停止（内层循环退出）时才检查 follow-up。

调用后队列状态是破坏性的：`"all"` 清空整个队列，`"one-at-a-time"` 移除最早一条，取出的消息不会回到队列。

### 5. Steering 的注入时机（核心）

**问：用户在工具运行时调 steer()，消息什么时候真正进入 LLM context？**

**答：不是立刻。要等当前 assistant turn 的工具批完整执行完毕、`turn_end` 发出、`prepareNextTurn` 跑完、`shouldStopAfterTurn` 检查通过后，在 [agent-loop.ts:259](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts#L259) drain 队列，然后在下一轮内层循环顶部注入。**

具体时序（内层 while 循环，`agent-loop.ts:174-260`）：

```
内层 while (hasMoreToolCalls || pendingMessages.length > 0):
  1. (line 182-190) 注入 pendingMessages -> push 到 currentContext.messages
     -- 发 message_start/message_end 事件
  2. (line 193) streamAssistantResponse -> 调 LLM，拿 assistant message
  3. (line 203) 提取 toolCalls
  4. (line 207-222) executeToolCalls -> 执行所有工具调用
     ★ 用户在此期间调 steer() -> 消息进队列，但本轮不处理
  5. (line 224) emit turn_end
  6. (line 226-245) prepareNextTurn（可替换 context/model）
  7. (line 247-257) shouldStopAfterTurn? 若 true -> emit agent_end, return
  8. (line 259) ★ pendingMessages = getSteeringMessages()  ← 这里才 drain steering
  9. 回到 while 顶部 -> 若 pendingMessages 非空，下一轮注入
```

**注入位置**（[agent-loop.ts:182-190](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts#L182-L190)）：

```typescript
if (pendingMessages.length > 0) {
    for (const message of pendingMessages) {
        await emit({ type: "message_start", message });
        await emit({ type: "message_end", message });
        currentContext.messages.push(message);   // ← 进入 context
        newMessages.push(message);
    }
    pendingMessages = [];
}
```

steering 消息作为 **user message** 被推入 `currentContext.messages`，位于下一个 `streamAssistantResponse` 之前。所以 LLM 在下一次调用时看到的是：`[..., 上一个 assistant msg + tool results, steering user msg]`。

**skipInitialSteeringPoll 的去重设计**（[agent.ts:350-377](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent.ts#L350-L377), [:434-466](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent.ts#L434-L466)）：`Agent.continue()` 在最后一条消息是 assistant 时，会主动 drain steering 队列并发起一次新 prompt，同时设 `skipInitialSteeringPoll: true`，让闭包在**第一次**被 `runLoop` 调用 `getSteeringMessages`（即调用点 A）时返回 `[]` 并重置标志，避免把刚 drain 过的消息在循环启动时重复消费。后续调用点（B）恢复正常 drain。

### 6. Follow-up 的检查时机（外层 while 循环）

`runLoop` 是双层 while 结构（[agent-loop.ts:170-272](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts#L170-L272)）：

```typescript
while (true) {                                    // 外层：follow-up 驱动
    let hasMoreToolCalls = true;
    while (hasMoreToolCalls || pendingMessages.length > 0) {   // 内层：工具+steering
        ...
        pendingMessages = (await config.getSteeringMessages?.()) || [];   // line 259
    }
    // ★ 内层退出：hasMoreToolCalls=false 且 pendingMessages 空 -> agent 本要停止
    const followUpMessages = (await config.getFollowUpMessages?.()) || [];   // line 263
    if (followUpMessages.length > 0) {
        pendingMessages = followUpMessages;   // 当作 steering 注入
        continue;                             // 回到外层 while，重进内层
    }
    break;   // 无 follow-up，真正结束
}
await emit({ type: "agent_end", messages: newMessages });
```

**关键语义**：

- follow-up **只在内层循环自然退出时**检查一次（agent 本要停止）。
- 如果有 follow-up，它被赋值给 `pendingMessages`，`continue` 外层循环 -> 重新进内层 -> 在 [agent-loop.ts:182-190](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts#L182-L190) 注入。
- follow-up 消息走的是和 steering **完全相同**的注入路径（作为 user message push 到 context）。
- 如果 follow-up 触发的新一轮 turn 又产生了工具调用，内层循环继续跑；跑完后外层再次检查 follow-up--**所以 follow-up 可以链式多次续命**。

### 7. clearSteeringQueue / clearFollowUpQueue

**Agent 层**（[agent.ts:286-299](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent.ts#L286-L299)）：纯清数组，**不发任何事件**。`reset()` 也会调用这两个清空。

**Harness 层**没有独立的 clear 方法。清空逻辑只在 `abort()` 里（[agent-harness.ts:1025-1052](https://github.com/earendil-works/pi/blob/main/packages/agent/src/harness/agent-harness.ts#L1025-L1052)）：先拷贝队列内容，清空，然后发**两个事件**--`queue_update`（队列空了）和 `abort`（带被清空的消息内容，方便 UI 恢复显示）。

### 8. 两者的本质区别（代码视角）

| 维度 | Steering | Follow-up |
|---|---|---|
| **检查位置** | 内层 while 末尾（[:259](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts#L259)）+ 启动前（[:167](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts#L167)） | 外层 while，内层退出后（[:263](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts#L263)） |
| **语义** | “运行中插入，改变方向” | “停止前续命，还有事做” |
| **触发条件** | 每轮工具批结束后都会检查 | 仅当 `hasMoreToolCalls=false` 且 steering 队列空，内层退出时才检查 |
| **优先级** | 高（内层先 drain steering，空了才可能进外层 drain follow-up） | 低 |
| **典型场景** | 用户在 agent 跑工具时喊“停一下，换个思路” | agent 做完回答后，自动接一句“现在帮我做 X” |

代码里的体现：

- **Steering 在内层循环条件里**（[agent-loop.ts:174](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts#L174)）：`while (hasMoreToolCalls || pendingMessages.length > 0)`--`pendingMessages` 来自 steering drain，只要 steering 有消息，内层循环就不会退出。
- **Follow-up 在外层循环里**（[agent-loop.ts:262-268](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts#L262-L268)）：注释 `// Agent would stop here` 直接点明语义--follow-up 是“agent 本来要停了，再给它一条消息继续”。

`continue()` 里的优先级佐证（[agent.ts:360-373](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent.ts#L360-L373)）：先 drain steering，空了才 drain follow-up。

### 9. Harness 层还有第三个队列--nextTurn

`agent-harness.ts:196` 有 `private nextTurnQueue: AgentMessage[] = []`，对应 `nextTurn()` 方法（[:719-722](https://github.com/earendil-works/pi/blob/main/packages/agent/src/harness/agent-harness.ts#L719-L722)）。它和 steering/follow-up 不同：

- **注入时机**：下一次 `prompt()` 调用时（[:588-597](https://github.com/earendil-works/pi/blob/main/packages/agent/src/harness/agent-harness.ts#L588-L597)），把队列里的消息 splice 出来，拼到新 prompt 的 user message **前面**。
- **语义**：“下一次用户发起新 turn 时，附带这些消息”--既不是运行中插入，也不是停止前续命，而是“预约下一次对话开头”。

这构成 Harness 层的三段式队列语义：`nextTurn`（预约下次开头）< `steering`（运行中插入）< `followUp`（停止前续命）。

---

## 四、一句话回顾四个问题

1. **AgentMessage vs LLM Message**：AgentMessage 是 LLM Message 的超集，通过 `CustomAgentMessages` 的 declaration merging 扩展自定义类型；`convertToLlm` 在每轮 LLM 请求前把 `AgentMessage[]` 降维成 `Message[]`（自定义类型大多映射成 user 消息或被过滤），让“历史完整语义”和“发给 LLM 的内容”解耦。
2. **两层 API 层级**：L1 是无状态核心 `runAgentLoop`（+ EventStream 薄包装 `agentLoop`）；L2a 是 `Agent` 类、L2b 是 `AgentHarness`，**两者平行**都直接建在 `runAgentLoop` 之上，不嵌套。
3. **Agent 类和 agentLoop 的关系**：Agent 类内部调用 `runAgentLoop`，把 emit sink 接到 `processEvents`（push + 屏障），把 steering/follow-up 队列通过 config 回调注入。agentLoop 是无状态核心（pull），Agent 是有状态包装（push + 多订阅者 + 生命周期 + 屏障）。
4. **Steering 与 Follow-up**：都用 `PendingMessageQueue`，`steer()`/`followUp()` 只入队不唤醒；runLoop 在内层末尾 drain steering（运行中插入），在外层内层退出后 drain follow-up（停止前续命）；两者走相同的 user message 注入路径，区别在检查位置和触发条件。
