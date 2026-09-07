# 第 13 章：ChatEngine：聊天引擎与记忆

> [上一章](/LlamaIndex/12-响应合成与流式输出)我们把一问一答做到了极致，但 QueryEngine 是个"金鱼"--每次查询都从零开始，用户问"那后来呢？"它只会一脸懵。这一章讲 ChatEngine：多轮对话的正确姿势，核心是两件事--上下文改写（condense）和记忆（memory）。

## 本章概述

用 JS 生态类比：**QueryEngine 像无状态的 HTTP 请求，ChatEngine 像带 state 的 React 组件 + sessionStorage**。

- QueryEngine：`fetch("/api/ask?q=...")` --每次请求独立，服务器不记得你是谁；
- ChatEngine：一个有状态的组件实例 --`props` 是你的 system prompt（创建时定死），`state` 是对话历史（每轮更新）；
- ChatMemoryBuffer ≈ React 的 `state`（内存里的对话数组）；
- ChatStore 持久化 ≈ `sessionStorage`（刷新/重启后还能恢复会话）。

**一句话理解**：ChatEngine = 改写问题的策略（chat_mode）+ 存对话的地方（memory）+ 检索与合成（复用前面几章的一切）。

## 13.1 ChatEngine vs QueryEngine

| | QueryEngine | ChatEngine |
|---|---|---|
| 输入 | 一条独立问题 | 一条消息 + 全部历史 |
| 状态 | 无 | 有（memory） |
| 典型问题 | "旧金山 2023 预算是多少？" | "那和去年比呢？"（需要历史才能懂） |
| 实例复用 | 随便复用（无状态） | **一个会话一个实例**（有状态） |

```python
# Python：最快上手
chat_engine = index.as_chat_engine()
response = chat_engine.chat("作者在大学里做了什么？")
print(response)

response = chat_engine.chat("那后来呢？")   # 它懂！历史在 memory 里
print(response)
```

```typescript
// TypeScript：默认等价于 new ContextChatEngine({ retriever })
const chatEngine = index.asChatEngine();

const { message } = await chatEngine.chat({
  message: "作者在大学里做了什么？",
});
console.log(message.content);

const r2 = await chatEngine.chat({ message: "那后来呢？" });
console.log(r2.message.content); // 同样懂
```

## 13.2 chat_mode：三种核心策略

多轮对话的难点在于"那后来呢？"这种指代不明的问题没法直接拿去检索。三种模式给出三种解法：

```text
condense_question:      历史+新问题 --LLM改写--> 独立问题 --> 走 QueryEngine --> 答案
context:                历史原文 + 检索到的节点 全塞进 prompt --> LLM 直接答
condense_plus_context:  先改写出独立问题 --> 用它检索 --> 再把历史+节点都给 LLM
```

### Python 版本

```python
from llama_index.core import VectorStoreIndex

# 模式一：condense_question（先改写再检索，检索质量最高）
chat_engine = index.as_chat_engine(
    chat_mode="condense_question",
    verbose=True,   # 会打印改写后的问题，调试神器
)

# 模式二：context（默认推荐：历史+检索一起给，最平衡）
chat_engine = index.as_chat_engine(
    chat_mode="context",
    system_prompt="你是一个精通本文档的助手，回答时附上出处。",
    memory=memory,   # 见 13.3
)

# 模式三：condense_plus_context（两者结合，效果最好、token 最贵）
chat_engine = index.as_chat_engine(chat_mode="condense_plus_context")
```

`verbose=True` 时你能亲眼看到改写过程：

```text
chat("作者在大学里做了什么？")  ->  改写: "作者在大学里做了什么？"
chat("那后来呢？")             ->  改写: "作者大学毕业之后做了什么？"
```

另外还有 `simple`（纯聊天不检索）、`react`（带工具的 Agent 对话，见[第 14 章](/LlamaIndex/14-工具与Agent)）、`best`（自动降级选择）。

### TypeScript 版本

```typescript
// TS 没有字符串 chat_mode，而是一个模式一个类：
import {
  SimpleChatEngine,             // ≈ chat_mode="simple"
  CondenseQuestionChatEngine,   // ≈ chat_mode="condense_question"
  ContextChatEngine,            // ≈ chat_mode="context"（asChatEngine 的默认）
} from "llamaindex";

// 日常推荐：快捷方法 + 选项（等价于 new ContextChatEngine）
const chatEngine = index.asChatEngine({
  similarityTopK: 5,
  systemPrompt: "你是一个精通本文档的助手，回答时附上出处。",
});

// 也可以手动构造（检索器自己配）
const retriever = index.asRetriever({ similarityTopK: 5 });
const manual = new ContextChatEngine({ retriever });

const response = await manual.chat({ message: "作者在大学里做了什么？" });
```

> ⚠️ **仅 Python 支持**：Python 的 `as_chat_engine(chat_mode=...)` 字符串可选 `"condense_plus_context"`、`"react"`、`"best"` 等更多模式。TS 只有 `SimpleChatEngine` / `CondenseQuestionChatEngine` / `ContextChatEngine` 三个实现类，`condense_plus_context` 的效果需要自己在调用前做一次问题改写（用 `Settings.llm.chat` 改写后再交给 `ContextChatEngine`），react 模式则等价于直接用 Agent（见[第 14 章](/LlamaIndex/14-工具与Agent)）。

## 13.3 ChatMemoryBuffer：记忆的实现

记忆的默认实现是个很朴素的东西：一个消息数组 + 一个 token 上限，装不下了就从最老的开始丢。

### Python 版本

```python
from llama_index.core.memory import ChatMemoryBuffer

memory = ChatMemoryBuffer.from_defaults(token_limit=3900)

chat_engine = index.as_chat_engine(
    chat_mode="context",
    memory=memory,
    system_prompt="你是一个文档问答助手。",
)

# 也可以直接操作记忆（适合自己写会话管理）
from llama_index.core.llms import ChatMessage

memory.put(ChatMessage(role="user", content="我叫小王"))
memory.put(ChatMessage(role="assistant", content="你好，小王！"))
history = memory.get()      # 拿到全部消息（含裁剪后）
memory.reset()              # 清空这个会话
```

### TypeScript 版本

```typescript
// ContextChatEngine 内部自带记忆，也可以显式传入 ChatMemoryBuffer
import { ChatMemoryBuffer, ContextChatEngine } from "llamaindex";

const memory = new ChatMemoryBuffer();
const chatEngine = new ContextChatEngine({
  retriever,
  memory,   // 不传则自动创建一个
});

// 新版 TS 还提供了 agent 级别的 Memory 抽象（见 13.5 的持久化）
import { createMemory } from "llamaindex";

const m = createMemory({
  tokenLimit: 40000,              // 按 LLM 上下文窗口给
  shortTermTokenLimitRatio: 0.5,  // 短期记忆占一半预算
});
await m.add({ role: "user", content: "我叫小王" });
```

类比 React：`memory` 就是 `useState(messages)` --`chat()` 每轮帮你自动 `setState`；`token_limit` 就是防止 state 无限膨胀的裁剪逻辑。

## 13.4 token 超限：更细粒度的裁剪

`ChatMemoryBuffer` 裁剪是"按整条消息"丢的--一条超长消息可能直接把预算打爆。Python 提供了更细的实现：

> ⚠️ **仅 Python 支持**：`ChatMemoryBufferUsingTokenBuffer`（同样在 `llama_index.core.memory`）按 token 流式计量，把整个历史当作一个滚动 token 缓冲区来裁剪，边界情况（单条超长消息、需要保留 system 消息）处理得比默认实现更稳。TS 端没有对应实现，替代方案是自己在每轮 `chat()` 之前检查消息列表长度，手动截掉最老的几条，或调小 `createMemory` 的 `tokenLimit` 让框架裁剪。

```python
from llama_index.core.memory import ChatMemoryBufferUsingTokenBuffer

memory = ChatMemoryBufferUsingTokenBuffer(token_limit_ratio=1.5)
chat_engine = index.as_chat_engine(chat_mode="context", memory=memory)
```

经验法则：`token_limit` 给到目标 LLM 上下文窗口减去"检索节点 + system prompt + 预留输出"的余量，别拍脑袋给满。

## 13.5 把记忆存下来：ChatStore 与持久化

内存里的记忆进程一退就没了。跨会话恢复（"上次聊到哪了"）需要 ChatStore：

### Python 版本

```python
from llama_index.core.memory import ChatMemoryBuffer
from llama_index.core.storage.chat_store import SimpleChatStore

chat_store = SimpleChatStore()

# 记忆挂在 store 上，用 key 隔离不同用户的会话
memory = ChatMemoryBuffer(
    token_limit=3900,
    chat_store=chat_store,
    chat_store_key="user-123",   # 每个用户/每个会话一个 key
)

chat_engine = index.as_chat_engine(chat_mode="context", memory=memory)
# chat 的过程会自动写入 chat_store

# ---- 持久化：两种姿势 ----
chat_store.persist("./chat_store.json")          # 落盘
chat_store = SimpleChatStore.from_persist_path(  # 读回
    "./chat_store.json"
)

# 或者转 JSON 字符串自己存（数据库、Redis 都行）
payload = chat_store.json()
chat_store = SimpleChatStore.parse_raw(payload)
```

这就是 `sessionStorage` 的完整对应物：key 隔离会话、JSON 序列化、重启恢复。`SimpleChatStore` 之外还有 Redis / Postgres 等集成的 ChatStore 实现，接口一致。

### TypeScript 版本

```typescript
// TS 没有 SimpleChatStore，但新版 Memory 自带快照机制
import { createMemory, loadMemory } from "llamaindex";
import fs from "node:fs/promises";

const memory = createMemory();
await memory.add({ role: "user", content: "我叫小王" });

// 快照 -> 自己存（localStorage / 数据库都行）
const snapshot = memory.snapshot();
await fs.writeFile("./session.json", JSON.stringify(snapshot));

// 恢复
const restored = loadMemory(
  JSON.parse(await fs.readFile("./session.json", "utf-8")),
);
```

> ⚠️ **仅 Python 支持**：按 key 隔离多用户会话的 `SimpleChatStore`（及 Redis/DB 集成版 ChatStore）是 Python 独有。TS 的替代方案就是 `snapshot()` / `loadMemory()` + 自行设计存储结构（比如 `${userId}-${sessionId}` 作为文件/数据库主键）。

## 13.6 流式聊天与 system prompt

和第 12 章的流式输出完全同构，只是入口换成了 `stream_chat`：

### Python 版本

```python
chat_engine = index.as_chat_engine(
    chat_mode="context",
    streaming=True,   # 同样是建引擎时开
    system_prompt="你是一个文档问答助手，回答末尾附上引用编号。",
)

response = chat_engine.stream_chat("作者在大学里做了什么？")
for text in response.response_gen:
    print(text, end="", flush=True)

response = chat_engine.stream_chat("那后来呢？")   # 流式也带记忆
for text in response.response_gen:
    print(text, end="", flush=True)
```

### TypeScript 版本

```typescript
const chatEngine = index.asChatEngine({
  systemPrompt: "你是一个文档问答助手，回答末尾附上引用编号。",
});

// TS 依然是查询时开流式，和 QueryEngine 一致
const stream = await chatEngine.chat({
  message: "作者在大学里做了什么？",
  stream: true,
});
for await (const chunk of stream) {
  process.stdout.write(chunk.response);
}

const s2 = await chatEngine.chat({ message: "那后来呢？", stream: true });
for await (const chunk of s2) {
  process.stdout.write(chunk.response);
}
```

`system_prompt` 是 ChatEngine 的"人格层"：语气、格式、回答边界都在这里定。它和 memory 的关系类比 React：**system prompt 是 props（创建时确定、每轮生效），memory 是 state（动态累积、会被裁剪）**--system prompt 永远不会被 token 裁剪丢掉。

## 常见陷阱与最佳实践

1. **一个 ChatEngine 实例只服务一个会话**。它是带状态的，多个用户共享一个实例等于互相偷看聊天记录。服务端正确姿势：`Dict[session_id, ChatEngine]`，每个会话独立 memory（配 chat_store_key）。
2. **`condense_question` 每轮多一次 LLM 调用**。改写本身就是一次 LLM 请求，追求低延迟时权衡一下--`context` 模式没有这次额外调用，多数场景反而更划算。
3. **`token_limit` 不是越大越好**。历史塞太满会挤占检索节点的空间，还会稀释重点。给上下文窗口的 1/4 ~ 1/3 通常够了。
4. **别手动往 memory 里塞检索节点**。`context` 模式会自动把当轮检索结果拼进 prompt；手动存进 memory 的话，这些节点会**永久占据记忆预算**直到被裁剪，几轮之后新内容就被挤没了。
5. **TS 的流式开关在 `chat()` 调用上**（`stream: true`），Python 在 `as_chat_engine(streaming=True)` 上--和第 12 章 QueryEngine 的差异一模一样，迁移代码时容易带错习惯。
6. **聊天结束后记得 reset 或丢弃实例**。长生命周期服务里不清理，memory 数组会无限增长（有 token_limit 的会裁剪消息，但实例本身的 Map 会越积越多）。
7. **改写模式对 `verbose=True` 调试**。多轮检索质量差，八成是改写出了问题--先打开 verbose 看看 LLM 把你的问题改成了什么再对症下药。

## 速查表

| 需求 | Python | TS |
|---|---|---|
| 快速开聊 | `index.as_chat_engine()` | `index.asChatEngine()` |
| 选模式 | `chat_mode="condense_question" / "context" / "condense_plus_context"` | `new CondenseQuestionChatEngine / ContextChatEngine / SimpleChatEngine` |
| condense_plus_context | `chat_mode="condense_plus_context"` | ❌ 自己先改写再交 ContextChatEngine |
| 自定义记忆 | `ChatMemoryBuffer.from_defaults(token_limit=)` | `new ChatMemoryBuffer()` / `createMemory({ tokenLimit })` |
| 细粒度 token 裁剪 | `ChatMemoryBufferUsingTokenBuffer` | ❌ 手动截断消息列表 |
| 多用户会话隔离 | `ChatMemoryBuffer(chat_store=, chat_store_key=)` | ❌ 自己设计 key + snapshot |
| 记忆落盘 | `chat_store.persist(path)` / `from_persist_path` | `memory.snapshot()` + `loadMemory` 自己存 |
| 流式聊天 | `streaming=True` + `stream_chat()` + `response_gen` | `chat({ message, stream: true })` + `for await` |
| 人格设定 | `as_chat_engine(system_prompt=)` | `asChatEngine({ systemPrompt })` |
| 手动读写记忆 | `memory.put() / get() / reset()` | `memory.add() / createMemory + snapshot()` |

## 小结

- ChatEngine = chat_mode（怎么处理历史）+ memory（历史存哪）+ 检索合成的复用；与 QueryEngine 的本质区别是有状态；
- 三大模式：`condense_question` 先改写再检索、`context` 历史+节点一起给（默认推荐）、`condense_plus_context` 双管齐下（仅 Python 有现成实现）；
- `ChatMemoryBuffer` 是消息数组 + token 上限的朴素实现，system prompt 永不裁剪；`ChatMemoryBufferUsingTokenBuffer` 是更细的 Python 独有裁剪；
- 持久化：Python 走 `SimpleChatStore`（key 隔离多用户），TS 走 `snapshot()/loadMemory` 自己管存储；
- 流式聊天与第 12 章流式同构：Python 建引擎时开 `streaming=True`，TS 调用时传 `stream: true`。

到这里，"检索 + 生成 + 对话"的完整能力都拿到了。但如果用户想聊的内容不在你的索引里，或者要做点索引之外的事（算数、调 API、查数据库）呢？[下一章：工具与 Agent](/LlamaIndex/14-工具与Agent)--把 LLM 从"答题机器"升级成"会自己挑工具的执行者"。
