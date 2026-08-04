# Provider 抽象 / 协议适配 / 流式分发 / 事件系统 — 源码实现深挖

> **定位**：本文是 [01-pi-ai.md](../01-pi-ai.md) 与 [02-pi-agent-core.md](../02-pi-agent-core.md) 的**实现细节补充**。01/02 讲“是什么 / 怎么用”，本文讲“内部具体怎么实现”。建议先读 01、02 再读本文。
>
> **涉及包**：`packages/ai` + `packages/agent` ｜ 版本 0.82.1
>
> **核心问题**：Provider 层怎么抽象？怎么接入不同模型协议？流式数据怎么连接、怎么分发推送？事件类型和工具调用的事件分发怎么实现？

## 一、整体架构鸟瞰

整个系统是**三段式分离 + 双边界翻译**的设计，自下而上五层：

```
┌─────────────────────────────────────────────────────────────┐
│  消费者 (UI / 日志 / 工具执行)                                │
│    └─ Agent.subscribe(listener)  ← 多消费者 fan-out (push)   │
├─────────────────────────────────────────────────────────────┤
│  Agent Loop (agent-loop.ts)                                  │
│    runLoop 双重 while: 生成 -> 工具调用 -> 喂回 context -> 再生成 │
│    AssistantMessageEvent ─switch─> AgentEvent (emit sink)    │
├─────────────────────────────────────────────────────────────┤
│  Models 运行时 (models.ts)                                   │
│    Provider 注册表 + auth 解析 + stream dispatch             │
│    Model.provider -> Provider -> ProviderStreams.stream()    │
├─────────────────────────────────────────────────────────────┤
│  Provider 声明层 (providers/*.ts)  ← 工厂函数，选协议          │
│    anthropic / openai / bedrock / google / ... 38 个         │
├─────────────────────────────────────────────────────────────┤
│  API 协议适配层 (api/*.ts)  ← 真正的协议翻译                  │
│    anthropic-messages / openai-responses / bedrock / ...     │
│    统一契约: StreamFunction -> AssistantMessageEventStream   │
└─────────────────────────────────────────────────────────────┘
```

抽象的精髓是**三段式分离**：

1. **Provider**（声明层）：`id` / `auth` / `models` / 指向哪个 api。每个 provider 工厂只用一行 `api: xxxApi()` 就选定协议。
2. **API 实现**（`src/api/*`）：真正的协议适配，每个模块导出 `stream` / `streamSimple` 满足 `ProviderStreams`。lazy 包装实现按需加载。
3. **Models**（运行时）：provider 注册表 + auth 解析 + stream dispatch，把 `Model.provider` → `Provider` → `ProviderStreams.stream()` 串起来。

新增一个 provider 极其便宜（几十行工厂函数 + 一个 models JSON），而新增一种协议则只需在 `src/api/` 加一个模块并满足 `ProviderStreams` 契约——两件事互不耦合。

---

## 二、Provider 层抽象实现

### 1. 核心抽象是一个 interface，不是 abstract class

定义在 [models.ts:75-120](https://github.com/earendil-works/pi/blob/main/packages/ai/src/models.ts#L75-L120) 的 `Provider<TApi extends Api = Api>`，配合工厂函数 `createProvider`（[models.ts:556-623](https://github.com/earendil-works/pi/blob/main/packages/ai/src/models.ts#L556-L623)）组装：

```typescript
export interface Provider<TApi extends Api = Api> {
  readonly id: string;
  readonly name: string;
  readonly baseUrl?: string;
  readonly auth: ProviderAuth;              // apiKey 或 oauth 至少一个
  getModels(): readonly Model<TApi>[];       // 同步返回已知模型
  refreshModels?(context): Promise<void>;   // 动态 provider 才实现
  filterModels?(models, credential): ...;   // 按 credential 过滤
  stream<T extends TApi>(model, context, options?): AssistantMessageEventStream;
  streamSimple(model, context, options?): AssistantMessageEventStream;
}
```

另一个关键契约是 **`ProviderStreams`**（[types.ts:229-232](https://github.com/earendil-works/pi/blob/main/packages/ai/src/types.ts#L229-L232)）——每个 `api/*` 模块只要导出 `stream` + `streamSimple` 两个函数，模块本身就满足这个接口：

```typescript
export interface ProviderStreams {
  stream(model, context, options?): AssistantMessageEventStream;
  streamSimple(model, context, options?): AssistantMessageEventStream;
}
```

`faux.ts` 是最小参考实现：它不依赖任何 `api/*` 模块，而是自己实现这两个函数直接塞进 `createProvider({ api: { stream, streamSimple } })`，清晰展示了“一个 provider 最少需要什么”。

### 2. Provider 如何“接入不同模型协议”——关键设计

**协议统一不在 Provider 层做，而是分离到 `src/api/` 独立模块。** Provider 只是“声明 + 装配”层，通过 `api` 字段指向一个实现了 `ProviderStreams` 的模块。

对比四个 provider 工厂，**唯一差异就是 `api:` 这一行**：

| Provider 工厂 | 行号 | `api:` 指向 | 协议 |
|---|---|---|---|
| [anthropic.ts](https://github.com/earendil-works/pi/blob/main/packages/ai/src/providers/anthropic.ts#L38-L49) | 38-49 | `anthropicMessagesApi()` | Anthropic Messages |
| [openai.ts](https://github.com/earendil-works/pi/blob/main/packages/ai/src/providers/openai.ts#L6-L14) | 6-14 | `openAIResponsesApi()` | OpenAI Responses |
| [amazon-bedrock.ts](https://github.com/earendil-works/pi/blob/main/packages/ai/src/providers/amazon-bedrock.ts#L74-L82) | 74-82 | `bedrockConverseStreamApi()` | Bedrock Converse |
| [google.ts](https://github.com/earendil-works/pi/blob/main/packages/ai/src/providers/google.ts#L6-L14) | 6-14 | `googleGenerativeAIApi()` | Google Generative AI |

```typescript
export function anthropicProvider(): Provider<"anthropic-messages"> {
  return createProvider({
    id: "anthropic", name: "Anthropic",
    baseUrl: "https://api.anthropic.com",
    auth: { apiKey: anthropicApiKeyAuth(), oauth: lazyOAuth({...}) },
    models: Object.values(ANTHROPIC_MODELS),
    api: anthropicMessagesApi(),   // ← 一行选定协议
  });
}
```

**单 provider 多协议 dispatch**：`createProvider` 的 `api` 字段支持两种形态（[models.ts:570-587](https://github.com/earendil-works/pi/blob/main/packages/ai/src/models.ts#L570-L587)）——单个 `ProviderStreams`，或按 `model.api` 分发的 `Partial<Record<TApi, ProviderStreams>>`。`apiFor(model)` 按 `model.api` 查表，没匹配就抛流错误。这样一个 provider 下可混用不同协议的模型。

### 3. 注册机制（[all.ts](https://github.com/earendil-works/pi/blob/main/packages/ai/src/providers/all.ts)）

- `builtinProviders()`（[all.ts:87-128](https://github.com/earendil-works/pi/blob/main/packages/ai/src/providers/all.ts#L87-L128)）：硬编码列表，逐个调工厂函数，返回 `Provider[]`（约 38 个），是所有内置 provider 的单一收集点。
- `builtinModels()`（[all.ts:131-137](https://github.com/earendil-works/pi/blob/main/packages/ai/src/providers/all.ts#L131-L137)）：创建 `MutableModels` 集合，遍历 `builtinProviders()` 逐个 `models.setProvider(provider)` 注入。
- 底层存储 `ModelsImpl`（[models.ts:218-527](https://github.com/earendil-works/pi/blob/main/packages/ai/src/models.ts#L218-L527)）用 `Map<string, Provider>` 按 id 去重，upsert 语义。

### 4. Provider 与 Model 的关系

`Model<TApi>`（[types.ts:749-776](https://github.com/earendil-works/pi/blob/main/packages/ai/src/types.ts#L749-L776)）关键字段：`api`（决定走哪个协议实现）、`provider`（反向指向 provider id）。Provider 通过 `createProvider` 的 `models` 字段声明支持的静态基线列表，动态 provider 额外实现 `refreshModels` 拉远程列表。`Models` 用 `Model.provider` 找到 owning provider（`requireProvider`，[models.ts:455-461](https://github.com/earendil-works/pi/blob/main/packages/ai/src/models.ts#L455-L461)）。

### 5. 流式 / 认证 / 重试的统一钩子

| 能力 | 是否统一 | 位置 |
|---|---|---|
| **Stream** | ✅ 统一契约 | `ProviderStreams` + `AssistantMessageEvent` 协议；`lazyStream` 让调用方永远同步拿到流，错误走流协议而非 throw |
| **Auth** | ✅ 统一抽象 | `ProviderAuth`（[auth/types.ts:217-220](https://github.com/earendil-works/pi/blob/main/packages/ai/src/auth/types.ts#L217-L220)）= `apiKey? + oauth?`；`Models.applyAuth` 每次 stream 前解析 auth + 合并 headers（大小写不敏感）+ baseUrl 覆盖；OAuth 刷新在 `CredentialStore.modify` 锁内串行化避免并发双刷新 |
| **Retry** | ❌ 不在 Provider 接口 | 分两层：Transport 层 `retryProviderRequest`（[utils/provider-retry.ts](https://github.com/earendil-works/pi/blob/main/packages/ai/src/utils/provider-retry.ts)）处理 HTTP 瞬时错误；Message 层 `retryAssistantCall`（[utils/retry.ts:162-227](https://github.com/earendil-works/pi/blob/main/packages/ai/src/utils/retry.ts#L162-L227)）策略驱动重启整个 turn，配合错误分类器 `isRetryableAssistantError`（正则匹配 `overloaded`/`429`/`connection refused` 等可重试错误，排除 `quota exceeded` 等不可重试错误） |

`StreamOptions` 还统一暴露了 `onPayload`（[types.ts:140](https://github.com/earendil-works/pi/blob/main/packages/ai/src/types.ts#L140)）和 `onResponse`（[types.ts:145](https://github.com/earendil-works/pi/blob/main/packages/ai/src/types.ts#L145)）两个钩子，让调用方在发送前改 payload、收到响应后拦截，这是跨 provider 统一的扩展点。

---

## 三、不同模型协议的接入（协议适配层）

### 1. 统一契约：所有协议导出同样签名的两个函数

每个 `api/*.ts` 文件都导出 `stream` + `streamSimple`，签名完全统一（[types.ts:311-315](https://github.com/earendil-works/pi/blob/main/packages/ai/src/types.ts#L311-L315)）：

```typescript
export type StreamFunction<TApi, TOptions> = (
  model: Model<TApi>, context: Context, options?: TOptions
) => AssistantMessageEventStream;
```

- `stream(model, context, options)`：**协议专属选项**（如 `AnthropicOptions`、`BedrockOptions`），各协议自定义的精细参数。
- `streamSimple(model, context, SimpleStreamOptions)`：**厂商无关统一入口**，接收 `SimpleStreamOptions`（含 `reasoning` 等通用字段），内部映射到该协议的专属选项再调 `stream`。

例如 `anthropic-messages.ts:796-836` 的 `streamSimple` 把通用的 `reasoning` 级别映射为 Anthropic 的 `thinkingEnabled` + `effort`（自适应思考）或 `thinkingBudgetTokens`（老模型预算式思考）。

所有函数**同步返回** `AssistantMessageEventStream`，真正的网络 IO 在内部 `(async () => {...})()` 异步执行并 `stream.push(event)`。调用方拿到流对象立刻就能 `for await`，无需等待连接建立。

### 2. 统一中间表示——所有协议对外只说这种“方言”

**统一消息类型**（[types.ts:384-423](https://github.com/earendil-works/pi/blob/main/packages/ai/src/types.ts#L384-L423)）：`AssistantMessage.content` 只能有三种块——`TextContent` / `ThinkingContent` / `ToolCall`。

**统一流事件协议**（[types.ts:491-503](https://github.com/earendil-works/pi/blob/main/packages/ai/src/types.ts#L491-L503)）：

```typescript
type AssistantMessageEvent =
  | { type: "start"; partial: AssistantMessage }
  | { type: "text_start" | "text_delta" | "text_end"; contentIndex; ...; partial }
  | { type: "thinking_start" | "thinking_delta" | "thinking_end"; ...; partial }
  | { type: "toolcall_start" | "toolcall_delta" | "toolcall_end"; ...; partial }
  | { type: "done"; reason: "stop"|"length"|"toolUse"; message: AssistantMessage }
  | { type: "error"; reason: "aborted"|"error"; error: AssistantMessage };
```

> 关键：每个增量事件都携带**完整的 `partial: AssistantMessage`**（累积态），消费者无需自己拼接。

### 3. 双边界翻译

每个协议做两件事：
- **请求侧**：`convertMessages()` / `convertTools()` 把内部 `Message[]` 翻译成厂商 API 参数。
- **响应侧**：遍历厂商流事件，`stream.push()` 推送统一事件；`mapStopReason()` 统一停止原因。

以 Anthropic 为例（[anthropic-messages.ts:572-743](https://github.com/earendil-works/pi/blob/main/packages/ai/src/api/anthropic-messages.ts#L572-L743)）：

- `content_block.type==="text"` → `text_start`，`text_delta` → `text_delta`，`content_block_stop` → `text_end`
- `content_block.type==="tool_use"` + `input_json_delta` → `toolcall_start` / `toolcall_delta` / `toolcall_end`
- `content_block.type==="thinking"/"redacted_thinking"` → `thinking_start` / `thinking_delta` / `thinking_end`

`mapStopReason`（[anthropic-messages.ts:1316-1342](https://github.com/earendil-works/pi/blob/main/packages/ai/src/api/anthropic-messages.ts#L1316-L1342)）：`end_turn→stop`、`tool_use→toolUse`、`max_tokens→length`、`refusal/sensitive→error`。

### 4. 工具调用（tool use）的字段差异抹平

内部统一用 `ToolCall`（[types.ts:351-357](https://github.com/earendil-works/pi/blob/main/packages/ai/src/types.ts#L351-L357)）：`{ type:"toolCall", id, name, arguments, thoughtSignature? }`。各家差异：

| 协议 | 厂商原始字段 | arguments 形态 | 解析方式 |
|---|---|---|---|
| Anthropic | `content_block.tool_use` + `input_json_delta` | 字符串增量 | `parseStreamingJson` |
| OpenAI Completions | `choice.delta.tool_calls[]` | 字符串 JSON | `parseStreamingJson`，按 index/id 匹配 |
| Bedrock | `contentBlockStart.toolUse` + `delta.toolUse.input` | 字符串增量 | `parseStreamingJson` |
| Google | `part.functionCall` | **对象，非流式一次性返回** | 直接构造，人为补出 `toolcall_delta` |
| Mistral | `delta.toolCalls[]` | 字符串 | `parseStreamingJson`，按 `callId:index` 匹配 |

**关键差异点**：
- **流式 vs 非流式**：Google 的 `functionCall` 是整块返回的，适配器要人为补出 `toolcall_delta`（[google-generative-ai.ts:200-206](https://github.com/earendil-works/pi/blob/main/packages/ai/src/api/google-generative-ai.ts#L200-L206)）。
- **arguments 是字符串 JSON 还是对象**：Anthropic/Bedrock/Mistral/OpenAI 都是字符串增量，统一用 `parseStreamingJson` 边收边解析；Google 是对象直接用。
- **ID 生成策略**：Google 可能不返回 ID，用 `name+timestamp+counter` 生成。

**工具调用 ID 规范化**（[transform-messages.ts:127-145](https://github.com/earendil-works/pi/blob/main/packages/ai/src/api/transform-messages.ts#L127-L145)）是适配层最细的活——各家 ID 约束不同：

| 协议 | ID 约束 | 规范化实现 |
|---|---|---|
| Anthropic | `^[a-zA-Z0-9_-]+$`，≤64 字符 | `replace(/[^a-zA-Z0-9_-]/g,"_").slice(0,64)` |
| OpenAI Completions | ≤40 字符，含 `\|` 复合 ID | 拆分 `call_id\|item_id`，超长 `shortHash` 截断 |
| Bedrock | 同 Anthropic 类似 | `replace(/[^a-zA-Z0-9_-]/g,"_")`，>64 截断 |
| Mistral | 仅字母数字，**恰好 9 字符** | `shortHash` 派生 9 字符，双向 Map 防碰撞 |

这些规范化器通过 `transformMessages(context.messages, model, normalizeToolCallId)` 注入，确保跨模型回放时 `toolCall.id` 和 `toolResult.toolCallId` 成对替换、保持一致。

### 5. 懒加载机制（`.lazy.ts` + `lazy.ts`）

每个协议依赖重量级 SDK（`@anthropic-ai/sdk`、`openai`、`@aws-sdk/client-bedrock-runtime`…）。`.lazy.ts` 文件用 `lazyApi(() => import("./xxx.ts"))`（[lazy.ts:68-75](https://github.com/earendil-works/pi/blob/main/packages/ai/src/api/lazy.ts#L68-L75)）包裹，首次调用 stream 时才加载。

`lazyStream`（[lazy.ts:46-61](https://github.com/earendil-works/pi/blob/main/packages/ai/src/api/lazy.ts#L46-L61)）**同步返回外层流**，背后异步跑 `setup()`：

```typescript
export function lazyStream(model, setup) {
  const outer = new AssistantMessageEventStream();
  setup().then((inner) => forwardStream(outer, inner))   // 成功：透传事件
         .catch((error) => { outer.push({type:"error",...}); outer.end(...); });  // 失败：推 error 事件
  return outer;  // 同步返回
}
```

`forwardStream`（[lazy.ts:31-39](https://github.com/earendil-works/pi/blob/main/packages/ai/src/api/lazy.ts#L31-L39)）逐个 `for await` 内层事件 `target.push(event)`，结束时透传 `result()`。这让 provider 注册零成本，启动时不感知具体协议。

### 6. `transform-messages.ts`：协议无关的预处理层

在 `convertMessages` 之前做四件事（[transform-messages.ts:64-223](https://github.com/earendil-works/pi/blob/main/packages/ai/src/api/transform-messages.ts#L64-L223)）：

1. **图片降级**：模型不支持 image 时，把 `ImageContent` 块替换为占位文本 `"(image omitted: model does not support images)"`，连续图片只插一个占位符。
2. **跨模型思考块清理**：`redacted` thinking 直接丢弃；无 signature 的 thinking 块降级为普通 `text` 块；同 provider+api+model 才保留原样。
3. **工具调用 ID 规范化**：跨模型时调各协议传入的 `normalizeToolCallId(id, model, source)` 改成目标协议可接受的格式，建立 `toolCallIdMap`，后续 `toolResult` 的 `toolCallId` 同步替换。
4. **孤儿工具调用补全**：assistant 发起 `toolCall` 但后续无对应 `toolResult` 时（被中断、用户直接发新消息、会话末尾未解决），自动插入合成的 `toolResult`（`isError: true`），满足各家“tool_use 必须跟 tool_result”的硬性要求。同时跳过 `stopReason==="error"|"aborted"` 的 assistant 消息，避免回放不完整轮次导致 API 报错。

---

## 四、Model 层流式数据连接

### 1. 流的类型：自定义 EventStream（AsyncIterable + Promise），非原生 ReadableStream

核心抽象是 `EventStream<T, R>`（[event-stream.ts:4-67](https://github.com/earendil-works/pi/blob/main/packages/ai/src/utils/event-stream.ts#L4-L67)），它**同时**是 `AsyncIterable<T>` 和 `Promise<R>`：

```typescript
export class EventStream<T, R = T> implements AsyncIterable<T> {
  private queue: T[] = [];
  private waiting: ((value: IteratorResult<T>) => void)[] = [];
  private done = false;
  private finalResultPromise: Promise<R>;

  push(event: T): void { /* 有等待者直接交付，否则入队 */ }
  end(result?: R): void { /* 标记完成，唤醒所有等待者 */ }
  async *[Symbol.asyncIterator](): AsyncIterator<T> { /* 从队列取或等待 */ }
  result(): Promise<R> { return this.finalResultPromise; }
}
```

`AssistantMessageEventStream` 继承自它（[event-stream.ts:69-83](https://github.com/earendil-works/pi/blob/main/packages/ai/src/utils/event-stream.ts#L69-L83)），在收到 `done`/`error` 时判定流结束并提取最终 `AssistantMessage`，提供 `.result()` 返回 Promise。

`StreamFn` 类型（[agent/types.ts:28-32](https://github.com/earendil-works/pi/blob/main/packages/agent/src/types.ts#L28-L32)）：

```typescript
export type StreamFn = (model, context, options?)
  => AssistantMessageEventStream | Promise<AssistantMessageEventStream>;
```

### 2. 连接链路（自下而上）

1. **Provider 底层**：以 anthropic 为例（[anthropic-messages.ts:492](https://github.com/earendil-works/pi/blob/main/packages/ai/src/api/anthropic-messages.ts#L492)），`new AssistantMessageEventStream()`，然后 `for await (const event of iterateAnthropicEvents(response, signal))` 解析 SSE，逐个 `stream.push(...)` 灌入，最后 `push({type:"done"})` 或 `error`。
2. **lazyStream 桥接**：`Models.streamSimple` 用 `lazyStream` 同步返回 outer stream，异步做 auth 解析 + 懒加载，完成后 `forwardStream` 透传事件。
3. **Agent Loop 消费**：`streamAssistantResponse()`（[agent-loop.ts:281-372](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts#L281-L372)）调 `streamFunction(...)` 拿到流，`for await (const event of response)` 逐事件消费，转成 `AgentEvent` 通过 `emit` 回调上抛。

### 3. proxy.ts 不是多路分发器，是另一种 StreamFn

[proxy.ts](https://github.com/earendil-works/pi/blob/main/packages/agent/src/proxy.ts) 把 LLM 调用路由到代理服务器（服务端管 auth + 转发到真正 provider）。它 `fetch` 到 SSE 字节流后，**服务器刻意剥离了 `partial` 字段省带宽**，客户端 `processProxyEvent`（[proxy.ts:238-367](https://github.com/earendil-works/pi/blob/main/packages/agent/src/proxy.ts#L238-L367)）用本地 `partial` 重建——维护累积态，用 `parseStreamingJson` 流式解析工具参数，再 push 带 `partial` 的完整事件。事件协议本身和直连 provider 一致。核心价值：**带宽优化 + auth 收归服务端**。

---

## 五、数据分发与推送机制

### 1. 两条分发路径

**(a) 函数式路径（`agentLoop`）**：返回 `EventStream<AgentEvent, AgentMessage[]>`（[agent-loop.ts:38](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts#L38)），`runAgentLoop` 内部 `stream.push(event)` 推事件，消费者自己 `for await`。

> ⚠️ **注意：`EventStream` 本身是单消费者语义**——队列被一个 iterator 抽干，多 iterator 会 round-robin 而非广播。

**(b) Agent 类路径（真正的多消费者 fan-out）**：`Agent` 不用 EventStream 做上层分发，而是用 **callback sink + listener Set**：

- `AgentEventSink = (event: AgentEvent) => Promise<void> | void`（[agent-loop.ts:25](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts#L25)）
- `runAgentLoop` 接收 `emit` 参数，`Agent.runPromptMessages` 传入 `(event) => this.processEvents(event)`（[agent.ts:407](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent.ts#L407)）
- `Agent` 维护 `private readonly listeners = new Set<...>()`（[agent.ts:173](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent.ts#L173)），`subscribe(listener)`（[agent.ts:243](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent.ts#L243)）注册
- `processEvents(event)`（[agent.ts:529-576](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent.ts#L529-L576)）先做状态归约，再**顺序广播**：

```typescript
for (const listener of this.listeners) {
  await listener(event, signal);  // 按订阅顺序 await 投递
}
```

> **多消费者（UI、日志、工具执行）同时消费同一个流的方式 = 订阅 `Agent.subscribe`，每个 event 被 await 顺序投递给所有 listener。** listener 按订阅顺序执行，且被纳入当前 run 的 settlement（`agent_end` 后 listener 全部 settle 才算 idle）。

### 2. 工具执行内的反向推送

工具可通过 `onUpdate` callback 主动推送 partial result（[agent-loop.ts:679](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts#L679)），被转成 `tool_execution_update` 事件 emit 出去。例如 bash 工具用 100ms 节流（[bash.ts:9](https://github.com/earendil-works/pi/blob/main/packages/agent/src/harness/tools/bash.ts#L9)）把 stdout 增量推回事件流。

### 3. agent-loop 主循环结构（[agent-loop.ts:155-275](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts#L155-L275)）

`runLoop` 是**双重 while 循环**：

```
外层 while(true):  处理 follow-up（本该停止时又来新消息）
  内层 while(hasMoreToolCalls || pendingMessages.length > 0):
    1. emit turn_start
    2. 注入 pending(steering)messages -> message_start/end，push 进 context
    3. streamAssistantResponse()  ← 流式拿 assistant message
    4. 若 stopReason 是 error/aborted -> turn_end + agent_end，return
    5. 抽取 toolCalls = message.content.filter(c => c.type === "toolCall")
    6. 若 stopReason === "length" -> failToolCallsFromTruncatedMessage
       否则 -> executeToolCalls(sequential 或 parallel)
    7. tool results push 进 currentContext.messages 和 newMessages
    8. emit turn_end
    9. prepareNextTurn 钩子：可换 model / context / thinkingLevel
   10. shouldStopAfterTurn 钩子
   11. getSteeringMessages() -> 赋给 pending
  外层：getFollowUpMessages() 若有 -> 设为 pending，continue；否则 break
emit agent_end
```

**闭环关键**：工具结果 push 进 `currentContext.messages`（[agent-loop.ts:219](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts#L219)），下一轮 `streamAssistantResponse` 把整个 messages 经 `config.convertToLlm`（[agent-loop.ts:295](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts#L295)）转成 LLM 可懂的 `Message[]` 再发请求。`hasMoreToolCalls = !executedToolBatch.terminate`（[agent-loop.ts:216](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts#L216)）控制内层循环。

---

## 六、事件类型与工具调用的事件分发

### 1. 事件类型系统（两层叠加，共 30 种）

pi 的事件系统是**两层叠加**的结构：

- **底层**：`AssistantMessageEvent`（协议层），描述模型流式响应的原始协议事件。
- **上层**：`AgentEvent`（agent 生命周期）+ `AgentHarnessOwnEvent`（harness 扩展），合并为 `AgentHarnessEvent`。

**上层 agent 事件 `AgentEvent`**（[agent/types.ts:422-437](https://github.com/earendil-works/pi/blob/main/packages/agent/src/types.ts#L422-L437)，9 种）：

| 事件 | 字段 | 触发时机 |
|---|---|---|
| `agent_start` | (无) | run 开始 |
| `agent_end` | `messages` | run 结束 |
| `turn_start` | (无) | 一个 turn 开始 |
| `turn_end` | `message; toolResults` | turn 完成 |
| `message_start` | `message` | 消息开始 |
| `message_update` | `message; assistantMessageEvent` | assistant 流式过程中，透传底层增量事件 |
| `message_end` | `message` | 消息结束 |
| `tool_execution_start` | `toolCallId; toolName; args` | 工具开始执行 |
| `tool_execution_update` | `toolCallId; toolName; args; partialResult` | 工具执行中推送部分结果 |
| `tool_execution_end` | `toolCallId; toolName; result; isError` | 工具结束 |

> 注意：agent 层**没有**独立的 `text`/`thinking`/`tool_use`/`error` 事件——文本/思考/工具调用增量都藏在 `message_update.assistantMessageEvent` 里；错误编码在 `AssistantMessage.stopReason`/`errorMessage`。

**harness 扩展事件 `AgentHarnessOwnEvent`**（[harness/types.ts:715-740](https://github.com/earendil-works/pi/blob/main/packages/agent/src/harness/types.ts#L715-L740)，21 种），按用途分组：

- **运行控制**：`queue_update` / `save_point` / `abort` / `settled`
- **Provider 请求 hook**：`before_agent_start` / `context` / `before_provider_request` / `before_provider_payload` / `after_provider_response`
- **工具调用 hook（关键）**：`tool_call`（可阻止执行）/ `tool_result`（可覆盖结果）
- **会话/压缩/分支**：`session_before_compact` / `session_compact` / `session_before_tree` / `session_tree`
- **重试**：`retry_scheduled` / `retry_attempt_start` / `retry_finished`
- **状态变更**：`model_update` / `thinking_level_update` / `tools_update` / `resources_update`

**完整 union**：`AgentHarnessEvent = AgentEvent | AgentHarnessOwnEvent`（[harness/types.ts:742-744](https://github.com/earendil-works/pi/blob/main/packages/agent/src/harness/types.ts#L742-L744)）= **30 种**。其中只有 8 种（`before_agent_start` / `context` / `before_provider_request` / `before_provider_payload` / `tool_call` / `tool_result` / `session_before_compact` / `session_before_tree`）有非 undefined 返回值，可被 hook 拦截/改写，其余纯通知（见 `AgentHarnessEventResultMap`，[harness/types.ts:794-817](https://github.com/earendil-works/pi/blob/main/packages/agent/src/harness/types.ts#L794-L817)）。

### 2. 工具（Tool）的抽象与注册

**底层 `AgentTool`**（[agent/types.ts:380-403](https://github.com/earendil-works/pi/blob/main/packages/agent/src/types.ts#L380-L403)）：

```typescript
export interface AgentTool<TParameters, TDetails> extends Tool<TParameters> {
  label: string;                                  // UI 显示名
  prepareArguments?: (args: unknown) => Static<TParameters>;  // schema 校验前的参数预处理
  execute: (
    toolCallId: string, params: Static<TParameters>, signal?: AbortSignal,
    onUpdate?: AgentToolUpdateCallback<TDetails>,  // 推送部分结果的回调
  ) => Promise<AgentToolResult<TDetails>>;
  executionMode?: "sequential" | "parallel";      // 逐工具覆盖
}
```

**harness `AgentHarnessTool`**（[harness/types.ts:99-112](https://github.com/earendil-works/pi/blob/main/packages/agent/src/harness/types.ts#L99-L112)）：execute **多一个 `context: TContext` 参数**，用于把应用层上下文注入工具。harness 通过 `bindToolContext`（[agent-harness.ts:347-352](https://github.com/earendil-works/pi/blob/main/packages/agent/src/harness/agent-harness.ts#L347-L352)）用闭包把 context 绑进 `AgentTool.execute`，适配底层 loop 期望的 4 参数签名。

`AgentHarness` 构造函数接收 `tools?: TTool[]`，校验唯一名字后存入 `Map<string, TTool>`（[agent-harness.ts:190](https://github.com/earendil-works/pi/blob/main/packages/agent/src/harness/agent-harness.ts#L190)），同时维护 `activeToolNames`（子集，实际暴露给模型）。`tool-context.ts` 极简，只定义 `ExecutionToolContext { env: ExecutionEnv }`，`ExecutionEnv` = `FileSystem & Shell`，提供 `readTextFile`/`writeFile`/`exec`/`cwd`。

### 3. 工具调用（tool_use）完整分发链路

这是核心，在 [agent-loop.ts](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts) 中实现。

**① 从模型流解析出 toolCall**：`streamAssistantResponse`（L281-372）消费底层流，`toolcall_start/delta/end` 不断更新 `partialMessage`，每次 emit `message_update`（透传增量）；`done` 时调 `response.result()` 拿 `finalMessage`。`AssistantMessage.content` 中 `type:"toolCall"` 的块就是工具调用。

**② 主循环提取并分流**（[agent-loop.ts:203](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts#L203)）：

```typescript
const toolCalls = message.content.filter((c) => c.type === "toolCall");
```

`stopReason === "length"`（参数可能截断）→ `failToolCallsFromTruncatedMessage`；否则 `executeToolCalls`（L411-426）按执行模式分流：`config.toolExecution === "sequential"` 或任一工具 `executionMode === "sequential"` → 串行，否则 `Promise.all` 并发。

**③ 单个工具调用的执行流水线**（sequential L433-487 / parallel L489-554，单工具逻辑相同）：

```
emit tool_execution_start
  ↓
prepareToolCall (L600-664):
  - 在 currentContext.tools 中按名查找，找不到 -> immediate error result
  - prepareToolCallArguments: 若 tool 提供 prepareArguments，先预处理（如 edit 的 legacy 兼容）
  - validateToolArguments: typebox schema 校验
  - 调 config.beforeToolCall hook（对应 harness 的 tool_call 事件）
    若返回 {block:true} 或 signal abort -> immediate error result
  ↓
executePreparedToolCall (L666-707):
  const result = await prepared.tool.execute(
    id, args, signal,
    (partialResult) => emit({ type: "tool_execution_update", ... })  // ← onUpdate 推回事件流
  );
  // 工具 throw -> catch 成 isError:true result
  ↓
finalizeExecutedToolCall (L709-754):
  - 调 config.afterToolCall hook（对应 harness 的 tool_result 事件）
    可返回 patch 覆盖 content/details/isError/usage/terminate（字段级替换，无深合并）
  ↓
emit tool_execution_end
  ↓
构造 ToolResultMessage -> emit message_start -> emit message_end
```

**④ tool_result 回传模型，驱动下一轮**（[agent-loop.ts:218-222](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts#L218-L222)）：

```typescript
for (const result of toolResults) {
  currentContext.messages.push(result);   // 加入上下文
  newMessages.push(result);
}
```

下一轮 `streamAssistantResponse` 时，`currentContext.messages` 经 `config.convertToLlm`（L289-295）转成 LLM 可见的 `Message[]`。`convertToLlm`（[messages.ts:120-164](https://github.com/earendil-works/pi/blob/main/packages/agent/src/harness/messages.ts#L120-L164)）对 `role === "toolResult"` 直接透传，工具结果作为标准 `ToolResultMessage` 进入下一轮 provider 请求。

### 4. 链路时序图（单 turn，2 个工具，parallel 模式）

```
模型流 toolcall_start/delta/end ──> message_update(透传)
done ─> message_end(assistant)
  │
  ├─ tool_execution_start (tc1)
  ├─ tool_execution_start (tc2)
  │   [prepareToolCall: 查 tool / prepareArguments / validate / beforeToolCall hook]
  │   [并发 execute]: tc1 onUpdate ─> tool_execution_update(tc1)
  │                  tc2 onUpdate ─> tool_execution_update(tc2)
  ├─ tool_execution_end (tc1)   (按完成顺序)
  ├─ tool_execution_end (tc2)
  │   [afterToolCall hook]
  ├─ message_start(toolResult tc1) ─> message_end(toolResult tc1)
  └─ message_start(toolResult tc2) ─> message_end(toolResult tc2)
turn_end
  │ [toolResults push 进 currentContext.messages]
  └─> 下一轮 streamAssistantResponse(convertToLlm 把 toolResult 透传给模型)
```

### 5. Push vs Pull 模型

**底层 pull，上层 push，二者通过 adapter 衔接**：

1. **底层模型流 = pull**：`streamAssistantResponse` 用 `for await (const event of response)` 拉取，再 `await response.result()` 取最终消息。这是 async iterator / pull 模型。
2. **agent loop 内部 = push（callback sink）**：`runAgentLoop` 接收 `emit: AgentEventSink`，所有事件通过 `await emit({...})` push 给 sink。
3. **harness 对外 = push（emitter）**：`AgentHarness` 用 `handlers = Map<string, Set<handler>>`（[agent-harness.ts:197](https://github.com/earendil-works/pi/blob/main/packages/agent/src/harness/agent-harness.ts#L197)）。`subscribe(listener)`（L1058-1068）注册通配符 `"*"` handler 收所有事件；`on(type, handler)`（L1070-1083）注册特定类型 hook，8 种有返回值的事件通过 `emitHook`（L249-266）取最后一个非 undefined 结果。
4. **工具执行结果如何重新进入主循环**：不是通过事件回流，而是**直接写入 `currentContext.messages`**——事件流（`tool_execution_end` / `message_start`/`end` of toolResult）只用于 UI/日志通知，不参与数据回流。

---

## 七、设计精髓小结

1. **三段式分离**：Provider（声明层，选协议）/ API 实现（协议翻译）/ Models（运行时 dispatch）——新增 provider 极便宜（几十行工厂 + 一个 models JSON），新增协议只需在 `api/` 加模块满足 `ProviderStreams` 契约，两件事互不耦合。

2. **双边界翻译 + 统一中间表示**：`Message[]`（输入）+ `AssistantMessageEvent` 流（输出）+ 三种内容块（`TextContent`/`ThinkingContent`/`ToolCall`），所有协议对外只说这种方言；`transform-messages.ts` 集中处理跨协议回放的共性问题（图片降级、思考块清理、工具 ID 规范化、孤儿工具调用补全）。

3. **流式连接 = AsyncIterable + Promise**：`EventStream` 同时是 `AsyncIterable<T>` 和 `Promise<R>`，`lazyStream` 保证调用方永远同步拿到流、错误走流协议不 throw。

4. **分发 = 单消费者 EventStream + 多消费者 listener Set**：底层流单消费者语义，真正的 fan-out 在 `Agent.subscribe` 层用 callback sink 顺序广播；工具内部另有 `onUpdate` callback 做反向 partial 推送。

5. **事件分层 + 工具链路**：30 种事件（9 agent + 21 harness），工具调用经 `prepare -> execute（onUpdate 反推）-> finalize -> emit end -> 写入 messages` 完整链路，**结果靠消息数组回流而非事件回流**——事件流只做通知，数据回流走 `currentContext.messages`。
