# 06 - 人机协作（HITL）：暂停与恢复

> 面向：已读完 01-05，理解 Checkpointer 与 thread_id 的开发者
> 目标：用 `interrupt` 暂停图、用 `Command(resume)` 恢复，实现审批、补充信息等人工介入场景

---

## 一、为什么需要人机协作

Agent 自动决策很爽，但有些场景**必须让人介入**：

- **危险操作审批**：删数据、发邮件、付款前，要人确认
- **补充信息**：Agent 缺关键信息时，停下来问用户
- **人工编辑**：让用户修改 Agent 生成的草稿后再继续

这些场景的共同点：**图执行到某处要暂停，等人给个输入，再接着跑**。LangGraph 用 `interrupt` + `Command(resume)` 实现，底层靠 [05 篇](05-persistence.md)的 Checkpointer 保存暂停点。

---

## 二、interrupt：在任意位置暂停

`interrupt(value)` 是一个特殊函数，在节点或工具里调用它，图会**立即暂停**，并把 `value` 作为 payload 存起来等人处理。

### 在工具里暂停：工具执行前审批

最常见场景：Agent 要调「发邮件」工具，先暂停问人。

```typescript
import { tool } from '@langchain/core/tools';
import { interrupt } from '@langchain/langgraph';
import { z } from 'zod';

const sendEmail = tool(
	input => {
		// 执行前暂停，把邮件内容交给用户审批
		const approved = interrupt({
			question: '确认发送这封邮件吗？',
			to: input.to,
			subject: input.subject,
			body: input.body,
		});

		if (!approved) {
			return '用户取消了发送。';
		}
		// approved 为 true 才真正发
		return `已发送给 ${input.to}：${input.subject}`;
	},
	{
		name: 'send_email',
		description: '发送邮件',
		schema: z.object({
			to: z.string(),
			subject: z.string(),
			body: z.string(),
		}),
	}
);
```

> `interrupt(payload)` 做了两件事：① 暂停图，状态存入 checkpointer；② 把 `payload` 暴露给调用方，让人决定怎么处理。它返回的值就是后续 `Command(resume)` 传进来的值（上例中是 `approved`）。

### 调用：暂停后看状态

```typescript
import { createReactAgent, MemorySaver, Command } from '@langchain/langgraph';
import { ChatOpenAI } from '@langchain/openai';

const agent = createReactAgent({
	llm: new ChatOpenAI({ model: 'gpt-4o-mini' }),
	tools: [sendEmail],
	checkpointer: new MemorySaver(),
});

const config = { configurable: { thread_id: 't1' } };

// 第一次调用：Agent 决定调 send_email -> 触发 interrupt -> 暂停
const r1 = await agent.invoke(
	{ messages: [{ role: 'user', content: '给 alice@x.com 发封邮件，主题「开会」，内容「明天9点」' }] },
	config
);

// 图暂停了，r1 里有 __interrupt__ 标记
console.log(r1);
```

### 查看暂停信息

```typescript
const state = await agent.getState(config);
console.log(state.next); // 下一个要执行的节点（暂停在这里）
console.log(state.tasks); // 含 interrupt 的 payload（邮件内容、确认问题）
```

### 恢复：传 resume 值

人审批后，用 `Command({ resume })` 恢复，`resume` 的值会成为 `interrupt()` 的返回值：

```typescript
// 人确认了 -> resume: true
const r2 = await agent.invoke(new Command({ resume: true }), config);
// send_email 工具拿到 approved=true，真正发送，然后 Agent 继续生成回复

// 或者人拒绝了 -> resume: false
// const r2 = await agent.invoke(new Command({ resume: false }), config);
```

执行流程：

```
[Agent] -> 决定调 send_email -> [send_email 工具] -> interrupt(payload) ❄️ 暂停
                                                          │
                                            人查看 payload，决定 true/false
                                                          │
                                                          ▼
                              Command({ resume: true }) -> approved=true -> 真正发邮件
                                                          │
                                                          ▼
                                                    [Agent] 继续回复 -> END ✓
```

> 关键直觉：**`interrupt` 抛出问题，`Command(resume)` 给出答案**。中间图是「冻住」的，状态完好存在 checkpointer 里（所以 HITL 必须配 checkpointer）。

---

## 三、向用户提问：补充信息

审批是「是/否」，更通用的是「Agent 问用户一个问题，拿到答案再继续」：

```typescript
const collectInfo = state => {
	// Agent 缺收货地址，暂停问用户
	const address = interrupt({
		question: '请提供收货地址：',
	});
	// resume 传进来的值就是 address
	return { messages: [{ role: 'system', content: `用户地址：${address}` }], address };
};
```

```typescript
// 暂停
await graph.invoke(
	{
		messages: [
			/* 用户要下单 */
		],
	},
	config
);

// 用户填了地址，恢复
await graph.invoke(new Command({ resume: '北京市朝阳区xx路' }), config);
```

---

## 四、interruptBefore：节点级暂停

除了在代码里 `interrupt()`，还可以**编译时**指定在某些节点**之前/之后**自动暂停，不用改节点代码：

```typescript
const graph = new StateGraph(State)
	.addNode('llm', callModel)
	.addNode('tools', toolNode)
	.addEdge(START, 'llm')
	.addConditionalEdges('llm', shouldContinue, ['tools', END])
	.addEdge('tools', 'llm')
	.compile({
		checkpointer: new MemorySaver(),
		interruptBefore: ['tools'], // 执行 tools 节点前暂停（审批工具调用）
	});
```

| 选项              | 时机                 | 典型用途                 |
| ----------------- | -------------------- | ------------------------ |
| `interruptBefore` | 进入节点**之前**暂停 | 工具执行前审批           |
| `interruptAfter`  | 节点执行**之后**暂停 | 看节点产出再决定是否继续 |

```typescript
// 第一次：跑到 tools 前暂停
const r1 = await graph.invoke({ messages: [...] }, config);
// 此时 state.messages 最后是 AIMessage(tool_calls)，工具还没执行

// 检查要调什么工具
const s = await graph.getState(config);

// 批准 -> 传 undefined 继续（不是 Command resume，而是直接再 invoke）
const r2 = await graph.invoke(undefined, config);  // 传 undefined 表示「接着跑」
```

> `interruptBefore` 适合「我想在某个节点统一拦截审查」的通用场景；`interrupt()` 适合「在工具内部、按业务逻辑灵活暂停」。两者可配合 checkpointer 实现「暂停-审查-恢复」。

---

## 五、HITL 三种模式速记

| 模式         | 怎么暂停                         | 怎么恢复                          | 适用            |
| ------------ | -------------------------------- | --------------------------------- | --------------- |
| **审批**     | `interrupt(payload)` 在工具里    | `Command({ resume: true/false })` | 危险操作 yes/no |
| **提问**     | `interrupt({ question })` 在节点 | `Command({ resume: "答案" })`     | 补充信息        |
| **节点拦截** | `compile({ interruptBefore })`   | `invoke(undefined, config)`       | 统一审查某节点  |

---

## 速查表

| 任务                 | 代码                                                         |
| -------------------- | ------------------------------------------------------------ |
| 暂停并传 payload     | `interrupt({ question: "..." })`                             |
| 导入 interrupt       | `import { interrupt } from "@langchain/langgraph"`           |
| 恢复并传值           | `await graph.invoke(new Command({ resume: value }), config)` |
| 导入 Command         | `import { Command } from "@langchain/langgraph"`             |
| 节点前暂停（编译期） | `.compile({ checkpointer, interruptBefore: ["tools"] })`     |
| 节点后暂停           | `interruptAfter: ["node"]`                                   |
| 查暂停状态           | `await graph.getState(config)` -> `.tasks` / `.next`         |
| 恢复继续跑           | `await graph.invoke(undefined, config)`（interruptBefore）   |

---

## 一句话总结

人机协作靠 `interrupt`（暂停并抛出 payload）+ `Command(resume)`（传入人工决策恢复）实现，底层由 Checkpointer 保存暂停点；也可用 `interruptBefore/After` 在节点边界统一拦截。审批、提问、拦截三种模式覆盖绝大多数 HITL 场景。

下一篇，让图边跑边输出：流式模式。
