# 05 - 持久化与记忆：Checkpointer

> 面向：已读完 01-04，能跑起 Agent 的开发者
> 目标：理解 Checkpointer 与 thread_id，让 Agent 有记忆、能断点续跑，并掌握长期记忆方案

---

## 一、为什么需要持久化

到目前为止的图都是「无状态」的：每次 `invoke` 都从头跑，跑完就忘。但真实 Agent 要：

- **多轮对话**：用户第二轮说话时，Agent 得记得第一轮聊了啥
- **断点续跑**：长流程跑到一半（或被人机协作暂停，见 [06 篇](06-human-in-the-loop.md)），下次能接着跑
- **历史回溯**：查看某次执行的中间状态、回到某个检查点重跑

LangGraph 用 **Checkpointer** 解决：它在图**每次节点执行后**自动保存一个状态快照（checkpoint）。

---

## 二、Checkpointer 与 thread_id

两个核心概念：

| 概念             | 作用                                                   |
| ---------------- | ------------------------------------------------------ |
| **Checkpointer** | 存储后端，决定快照存哪（内存 / 数据库 / Redis）        |
| **thread_id**    | 一次「会话/执行流」的标识，同一 thread_id 共享一份记忆 |

`thread_id` 通过 `configurable` 传入：

```typescript
import { StateGraph, START, END, MemorySaver } from '@langchain/langgraph';

const graph = new StateGraph(State)
	.addNode('chat', chatNode)
	.addEdge(START, 'chat')
	.addEdge('chat', END)
	.compile({ checkpointer: new MemorySaver() }); // 编译时挂上 checkpointer

// 同一个 thread_id = 同一份记忆
const config = { configurable: { thread_id: 'user-123-session-1' } };

await graph.invoke(
	{
		messages: [
			/* 第一轮 */
		],
	},
	config
);
await graph.invoke(
	{
		messages: [
			/* 第二轮 */
		],
	},
	config
); // 能看到第一轮的状态
```

> 关键直觉：**thread_id 是「会话」的钥匙**。同一个 thread_id 下的多次 invoke，状态是累积的；不同 thread_id 互相隔离。这就像微信的「每个聊天窗口各自独立」。

### MemorySaver：内存版（开发用）

`MemorySaver` 把快照存在进程内存里，重启就没了。**仅用于开发调试**。

```typescript
import { MemorySaver } from '@langchain/langgraph';
const checkpointer = new MemorySaver();
```

### 生产环境：换持久化后端

生产要换能落盘的 checkpointer（如 Postgres、Redis），这样服务重启记忆不丢。接口一样，只换实现：

```typescript
// 伪代码：换成持久化存储（需安装对应包）
import { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres';
const checkpointer = await PostgresSaver.fromConnString(process.env.DATABASE_URL);
```

> 换 checkpointer 不用改图的任何代码--这是抽象的好处。

---

## 三、多轮对话：累积记忆

挂上 checkpointer 后，Agent 自动记住同一 thread 的历史：

```typescript
import { createReactAgent, MemorySaver } from '@langchain/langgraph';
import { ChatOpenAI } from '@langchain/openai';

const model = new ChatOpenAI({ model: 'gpt-4o-mini' });
const agent = createReactAgent({
	llm: model,
	tools: [getWeather],
	checkpointer: new MemorySaver(), // Agent 也能直接挂 checkpointer
});

const config = { configurable: { thread_id: 't1' } };

// 第一轮
await agent.invoke({ messages: [{ role: 'user', content: '我叫小明' }] }, config);

// 第二轮：不用重传历史，Agent 记得
const r2 = await agent.invoke({ messages: [{ role: 'user', content: '我刚才说我叫什么？' }] }, config);
console.log(r2.messages.at(-1).content); // "你叫小明。"
```

> 注意：第二轮 invoke **只传新一轮的消息**，不用把整个历史都传进去--checkpointer 会把之前的 state（含消息历史）恢复出来。这就是记忆的本质。

---

## 四、断点续跑：从检查点恢复

因为每步都存快照，图执行到一半（崩溃了、或被人机协作暂停了）时，下次用同一个 thread_id 调用，会**从最后一个 checkpoint 接着跑**。

```
第一次 invoke（thread_id="t1"）
  [nodeA] -> 存 checkpoint_1 -> [nodeB] -> 存 checkpoint_2 -> [nodeC] 暂停 ❌

第二次 invoke（thread_id="t1"）
  恢复 checkpoint_2 -> 接着跑 [nodeC] -> ... -> END ✓
```

人机协作（[06 篇](06-human-in-the-loop.md)）就是主动利用这个机制：用 `interrupt` 暂停，人处理完用 `Command(resume)` 恢复。

---

## 五、查看历史快照

checkpointer 存的快照可以查：

```typescript
// 查看某个 thread 的所有历史快照
for await (const snapshot of graph.getStateHistory(config)) {
	console.log(snapshot.config, snapshot.values, snapshot.next);
}

// 拿当前状态
const state = await graph.getState(config);
console.log(state.values); // 当前 state
console.log(state.next); // 下一个要执行的节点（[] 表示已结束）
console.log(state.tasks); // 待执行任务（含 interrupt 信息）
```

> `getState` 在人机协作场景特别有用：暂停后用它看「图停在哪个节点、interrupt 的 payload 是什么」。

---

## 六、长期记忆：跨会话的 Store

Checkpointer 的记忆是**绑定 thread_id** 的--换个 thread 就没了。但有些信息要**跨所有会话**记住（用户的偏好、长期事实），这要用 **Store**。

`InMemoryStore` 是一个简单的 KV 存储，key 是用户/命名空间，value 是任意数据，跨 thread 共享：

```typescript
import { InMemoryStore } from "@langchain/langgraph";

const store = new InMemoryStore();

// 在节点里读写长期记忆
const rememberNode = async (state, config) => {
  const userId = config.configurable.user_id;

  // 读：这个用户过去的偏好
  const memory = await store.get(["users", userId], "preferences");
  const prefs = memory?.value ?? {};

  // 用偏好影响逻辑……
  const reply = await model.invoke([...]);

  // 写：更新偏好
  await store.put(["users", userId], "preferences", {
    lastTopic: state.messages.at(-1).content,
  });

  return { messages: [reply] };
};

// 编译时挂 store
const graph = new StateGraph(State)
  .addNode("remember", rememberNode)
  .addEdge(START, "remember")
  .addEdge("remember", END)
  .compile({ checkpointer: new MemorySaver(), store });
```

### 两种记忆对比

| 记忆类型     | 机制         | 范围                  | 适用                     |
| ------------ | ------------ | --------------------- | ------------------------ |
| **短期记忆** | Checkpointer | 绑定 thread_id        | 单次会话的多轮对话       |
| **长期记忆** | Store        | 跨 thread，按命名空间 | 用户偏好、长期事实、画像 |

> 节点函数的第二个参数是 `config`，能拿到 `configurable` 里的 `user_id` 等标识，用来定位长期记忆。生产环境 Store 同样要换成持久化后端。

---

## 速查表

| 任务                  | 代码                                                        |
| --------------------- | ----------------------------------------------------------- |
| 内存 checkpointer     | `new MemorySaver()`                                         |
| 编译时挂 checkpointer | `.compile({ checkpointer })`                                |
| 传 thread_id          | `{ configurable: { thread_id: "t1" } }`                     |
| 多轮记忆              | 同 thread_id 多次 invoke                                    |
| 查当前状态            | `await graph.getState(config)`                              |
| 查历史快照            | `for await (const s of graph.getStateHistory(config))`      |
| 长期记忆存储          | `new InMemoryStore()` + `.compile({ checkpointer, store })` |
| 存长期记忆            | `await store.put(["users",uid], "k", value)`                |
| 取长期记忆            | `await store.get(["users",uid], "k")`                       |

---

## 一句话总结

**Checkpointer** 每步存状态快照，配合 **thread_id** 实现多轮对话与断点续跑；**Store** 提供跨会话的长期记忆。开发用 `MemorySaver`/`InMemoryStore`，生产换持久化后端，图代码不用改。

下一篇，利用断点续跑能力做「人机协作」：危险操作前暂停等人审批。
