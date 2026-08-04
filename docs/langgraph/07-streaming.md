# 07 - 流式输出：streamMode 与事件流

> 面向：已读完 01-06 的开发者
> 目标：掌握 `stream` 的各种 streamMode，能输出节点更新与 LLM token 级流

---

## 一、为什么要流式

`invoke` 是「跑完才返回」，用户要干等。流式让图**边跑边吐**：

- **节点级进度**：用户看到「正在搜索…正在生成…」而不是转圈圈
- **token 级输出**：LLM 的回答逐字蹦出来，体验和 ChatGPT 一样
- **长流程可观测**：能看到每步 state 变化，方便调试

LangGraph 的 `stream` 方法支持多种 **streamMode**，决定「吐什么、怎么吐」。

---

## 二、基础：stream 与 streamMode

```typescript
const stream = await graph.stream(input, { streamMode: 'updates' });
for await (const chunk of stream) {
	console.log(chunk);
}
```

| streamMode   | 吐的内容                        | 典型用途          |
| ------------ | ------------------------------- | ----------------- |
| `"updates"`  | 每个节点的**部分更新**（默认）  | 看每步改了啥      |
| `"values"`   | 每步后的**完整 state 快照**     | 看状态演进全过程  |
| `"messages"` | LLM 的 **token 级流**（消息块） | 逐字输出 LLM 回答 |
| `"debug"`    | 调试信息（任务/节点详情）       | 排查问题          |

### updates：节点级更新

每个节点执行完，吐 `{ 节点名: 它返回的更新 }`：

```typescript
for await (const chunk of await graph.stream(
	{ messages: [{ role: 'user', content: '北京天气？' }] },
	{ streamMode: 'updates' }
)) {
	for (const [node, update] of Object.entries(chunk)) {
		console.log(`[${node}]`, update);
	}
}
// [llm] { messages: [AIMessage(tool_call...)] }
// [tools] { messages: [ToolMessage("晴 25℃")] }
// [llm] { messages: [AIMessage("北京今天晴 25℃。")] }
```

### values：完整 state 快照

每步吐**整份 state**（不是增量），方便看完整状态：

```typescript
for await (const chunk of await graph.stream(input, { streamMode: 'values' })) {
	console.log(chunk.messages?.at(-1)); // 每步最后一条消息
}
```

---

## 三、messages：LLM token 级流

这是体验最关键的--LLM 回答逐字输出。要单独或组合使用：

```typescript
// 注意：messages 模式返回的是 [消息元数据, chunk] 元组
for await (const [msg, chunk] of await graph.stream(
	{ messages: [{ role: 'user', content: '讲个笑话' }] },
	{ streamMode: 'messages' }
)) {
	// chunk 是 AIMessageChunk，.content 是一小段文字
	process.stdout.write(chunk.content ?? '');
}
// 一字一字蹦出完整笑话
```

> `messages` 模式吐的是 `AIMessageChunk`，每个 chunk 是模型生成的一小段（几个字/一个 token）。把它们按顺序拼起来就是完整回答。`msg` 元数据标识这条流来自哪个节点/步骤。

### 多模式同时用

实际中常**组合**：既想要 token 级输出（用户体验），又想要节点级进度（UI 状态）。传数组：

```typescript
for await (const chunk of await graph.stream(input, {
	streamMode: ['messages', 'updates'],
})) {
	// chunk 是 [mode, value] 元组
	const [mode, value] = chunk;
	if (mode === 'messages') {
		const [, token] = value;
		process.stdout.write(token.content ?? ''); // 逐字输出
	} else if (mode === 'updates') {
		console.log('\n[节点更新]', value);
	}
}
```

> 多模式时，每个 chunk 是 `[mode, value]` 元组，按 mode 分发处理。这是生产环境最常用的姿势。

---

## 四、streamEvents：事件级流（最灵活）

`streamEvents` 暴露图内部的**所有事件**（节点开始/结束、LLM token、工具调用……），是最细粒度的流。配合 `version: "v3"`：

```typescript
const stream = await graph.streamEvents(input, {
	version: 'v3',
	configurable: { thread_id: 't1' },
});

// 方式一：消费 LLM 消息流（含子图里的）
for await (const message of stream.messages) {
	for await (const token of message.text) {
		process.stdout.write(token); // 逐字 token
	}
}

// 方式二：消费全部事件
for await (const event of stream) {
	console.log(event.event, event.name);
	// on_chat_model_stream ... LLM token
	// on_tool_start / on_tool_end ... 工具事件
	// on_chain_start / on_chain_end ... 节点事件
}
```

| 用法                | 拿到什么                | 适用                    |
| ------------------- | ----------------------- | ----------------------- |
| `stream.messages`   | LLM 消息流（含子图）    | 只要 token 输出         |
| `for await (event)` | 全部事件（LLM/工具/链） | 复杂 UI、自定义事件处理 |

> `streamEvents` 的优势：**能拿到子图内部的事件**（普通 `stream` 看不到子图里的 LLM token），且事件类型丰富。需要 token 级输出 + 完整可观测时用它。

### HITL 场景的流式恢复

[06 篇](06-human-in-the-loop.md)的人机协作也能用流式：跑到 interrupt 暂停，拿到 payload 问人，再 `Command(resume)` 恢复，循环直到结束：

```typescript
import { Command } from '@langchain/langgraph';

let streamInput = initialInput;
while (true) {
	const stream = await graph.streamEvents(streamInput, { ...config, version: 'v3' });

	// 边跑边输出 token
	for await (const message of stream.messages) {
		for await (const token of message.text) {
			process.stdout.write(token);
		}
	}

	if (!stream.interrupted) {
		const finalState = await stream.output; // 跑完了
		break;
	}

	// 暂停了 -> 问人 -> 准备恢复
	const payload = stream.interrupts[0].payload;
	const userResponse = await askHuman(payload);
	streamInput = new Command({ resume: userResponse });
}
```

---

## 五、选哪个？

| 场景                        | 推荐                                             |
| --------------------------- | ------------------------------------------------ |
| 简单看每步更新              | `stream({ streamMode: "updates" })`              |
| 逐字输出 LLM 回答           | `stream({ streamMode: "messages" })`             |
| 既看进度又逐字输出          | `stream({ streamMode: ["messages","updates"] })` |
| 要子图内部 token / 丰富事件 | `streamEvents({ version: "v3" })`                |
| HITL 边流式边等审批         | `streamEvents` + `Command(resume)` 循环          |

---

## 速查表

| 任务              | 代码                                                          |
| ----------------- | ------------------------------------------------------------- |
| 节点更新流        | `graph.stream(input, { streamMode: "updates" })`              |
| 完整 state 流     | `graph.stream(input, { streamMode: "values" })`               |
| token 级流        | `graph.stream(input, { streamMode: "messages" })`             |
| 多模式组合        | `graph.stream(input, { streamMode: ["messages","updates"] })` |
| 事件级流          | `graph.streamEvents(input, { version: "v3" })`                |
| 消费多模式 chunk  | `const [mode, value] = chunk;`                                |
| 带 thread_id 流式 | `{ streamMode, configurable: { thread_id } }`                 |

---

## 一句话总结

`stream` 用 **streamMode** 控制吐什么：`updates`（节点更新）、`values`（完整快照）、`messages`（LLM token 级），可组合；`streamEvents`（`v3`）提供最细事件粒度，能拿子图 token，且适配 HITL 流式恢复。生产推荐 `["messages","updates"]` 组合或 `streamEvents`。

下一篇，把多个 Agent 编排起来协同工作。
