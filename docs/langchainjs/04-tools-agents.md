# 04 - 工具与智能体

> 面向：已掌握 LCEL 三件套、想让模型能「行动」的开发者
> 目标：理解工具定义、bindTools、手写 agent 循环，并用 LangGraph 起一个智能体

---

## 一、为什么需要工具

光会聊天的模型只能「说」，不会「做」。给模型绑定**工具**，它就能查数据库、调 API、算数学、读文件--把「生成文本」升级成「完成任务」。

LangChain 的工具体系三步走：**定义工具 -> 绑定到模型 -> 模型决策调用**。

---

## 二、定义工具：tool()

用 `tool()` 函数声明一个工具，四要素：`name`、`description`、`schema`、执行函数。

```typescript
import { tool } from '@langchain/core/tools';
import * as z from 'zod';

const add = tool(
	async ({ a, b }) => a + b, // 执行函数
	{
		name: 'add', // 工具名（模型据此调用）
		description: '把两个数字相加', // 描述（模型据此决定何时用）
		schema: z.object({
			// 参数 schema
			a: z.number().describe('第一个数字'),
			b: z.number().describe('第二个数字'),
		}),
	}
);
```

| 要素          | 作用                             |
| ------------- | -------------------------------- |
| `name`        | 模型在 `tool_calls` 里引用的标识 |
| `description` | 告诉模型这个工具干什么、何时用   |
| `schema`      | zod 对象，约束参数类型与含义     |
| 执行函数      | 真正执行逻辑，返回结果           |

> `description` 和 `.describe()` 写得好不好，直接决定模型会不会调对工具。把它当成写给模型的「API 文档」来写。

---

## 三、bindTools() 与 tool_choice

工具定义好后，用 `bindTools` 绑到模型上。可选 `tool_choice` 控制调用行为：

```typescript
const model = new ChatOpenAI({ model: 'gpt-4o-mini' });

// 绑定工具
const modelWithTools = model.bindTools([add]);

// 可选：tool_choice 强制调用某个工具
const modelForced = model.bindTools([add], { tool_choice: 'add' });
```

| `tool_choice` 值 | 含义                     |
| ---------------- | ------------------------ |
| 不传             | 模型自主决定是否调用     |
| `"auto"`         | 模型自主决定（显式声明） |
| `"工具名"`       | 强制调用指定工具         |

绑定后调用模型，返回的 `AIMessage` 可能带 `tool_calls` 字段：

```typescript
const res = await modelWithTools.invoke('帮我算 3 加 4');
// res.tool_calls = [{ name: "add", args: { a: 3, b: 4 }, id: "call_xxx" }]
```

---

## 四、手写 agent 循环（理解原理）

一个 agent 本质是个循环：模型决策 -> 调工具 -> 回传结果 -> 再决策。手写一遍最能看清原理：

```
用户输入
   │
   ▼
┌───────────┐  有 tool_calls   ┌──────────┐
│  调模型    ├─────────────────▶│ 执行工具  │
└─────┬─────┘                  └────┬─────┘
      │ 没有 tool_calls              │ 结果回传为 ToolMessage
      ▼                              │
   返回最终回答  ◀───────────────────┘
```

```typescript
import { HumanMessage, ToolMessage } from '@langchain/core/messages';

const toolsByName = { add }; // 按名查找
const messages = [new HumanMessage('帮我算 3 加 4')];

while (true) {
	const aiMsg = await modelWithTools.invoke(messages);
	messages.push(aiMsg);

	if (!aiMsg.tool_calls?.length) {
		console.log(aiMsg.content); // 最终回答
		break;
	}
	// 执行每个工具调用，结果作为 ToolMessage 回传
	for (const tc of aiMsg.tool_calls) {
		const result = await toolsByName[tc.name].invoke(tc.args);
		messages.push(new ToolMessage({ content: String(result), tool_call_id: tc.id }));
	}
}
```

> 这就是 ReAct 模式的骨架。手写循环能跑，但要处理状态、并发、中断就麻烦--这正是 LangGraph 的用武之地。

---

## 五、createReactAgent：最简 agent

LangGraph 在 `prebuilt` 里提供了开箱即用的 ReAct agent，几行起一个：

```typescript
import { createReactAgent } from '@langchain/langgraph/prebuilt';
import { ChatAnthropic } from '@langchain/anthropic';

const llm = new ChatAnthropic({ model: 'claude-3-5-haiku-latest' });

const agent = createReactAgent({ llm, tools: [add] });

const response = await agent.invoke({
	messages: [{ role: 'user', content: '帮我算 3 加 4' }],
});
// response.messages 末尾是最终 AIMessage
```

它内部就是上面那个循环，但封装好了状态管理、并发、流式。输入用 `{ messages }`，输出也是 `{ messages }`，消息列表即全部状态。

---

## 六、StateGraph：自定义 agent

需要更复杂的流程（多节点、条件分支）时，用 `StateGraph` 自己画图：

```typescript
import { StateGraph, MessagesState, START, END } from '@langchain/langgraph';

// 节点函数：接收 state，返回更新
async function llmCall(state) {
	const resp = await modelWithTools.invoke(state.messages);
	return { messages: [resp] };
}
async function toolNode(state) {
	// 执行最后一条 AIMessage 的 tool_calls，返回 ToolMessage 列表
	// ...
}
// 路由函数：决定下一步去哪
function shouldContinue(state) {
	const last = state.messages[state.messages.length - 1];
	return last.tool_calls?.length ? 'toolNode' : END;
}

const agent = new StateGraph(MessagesState)
	.addNode('llmCall', llmCall)
	.addNode('toolNode', toolNode)
	.addEdge(START, 'llmCall')
	.addConditionalEdges('llmCall', shouldContinue, ['toolNode', END])
	.addEdge('toolNode', 'llmCall') // 工具结果回到模型
	.compile();

const result = await agent.invoke({ messages: [new HumanMessage('帮我算 3 加 4')] });
```

| API                                        | 作用                          |
| ------------------------------------------ | ----------------------------- |
| `MessagesState`                            | 内置的「消息列表」状态 schema |
| `addNode(name, fn)`                        | 添加节点                      |
| `addEdge(from, to)`                        | 固定连线                      |
| `addConditionalEdges(from, fn, [targets])` | 条件分支                      |
| `START` / `END`                            | 图的入口与出口                |
| `.compile()`                               | 编译成可 invoke 的图          |

图结构：

```
START ──▶ llmCall ──{ shouldContinue }──▶ toolNode ──▶ llmCall (循环)
                       │
                       └──▶ END (无 tool_calls 时)
```

---

## 七、LangGraph functional API 简介

除了 `StateGraph`，LangGraph 还提供**函数式 API**：用 `entrypoint` + `task` 以普通函数写编排，底层同样编译成图。

```typescript
import { entrypoint, task } from '@langchain/langgraph';

const callModel = task('callModel', async msgs => modelWithTools.invoke(msgs));
const callTools = task('callTools', async ai => {
	/* 返回 ToolMessage 列表 */
});

const agent = entrypoint(async input => {
	let msgs = input.messages;
	while (true) {
		const ai = await callModel(msgs);
		msgs = [...msgs, ai];
		if (!ai.tool_calls?.length) return ai;
		const toolMsgs = await callTools(ai);
		msgs = [...msgs, ...toolMsgs];
	}
});
```

| 写法         | 风格                | 适合                   |
| ------------ | ------------------- | ---------------------- |
| `StateGraph` | 显式声明节点与边    | 复杂图、多分支、可视化 |
| `entrypoint` | 命令式函数 + `task` | 线性流程、贴近普通代码 |

> `task` 标记的函数会被 LangGraph 追踪为图中的一个步骤，享有持久化、重放、流式等能力。函数式写法更直观，但状态管理要自己用变量维护。

---

## 速查表

| 任务         | 关键代码                                                  |
| ------------ | --------------------------------------------------------- |
| 定义工具     | `tool(fn, { name, description, schema })`                 |
| 绑定工具     | `model.bindTools([add])`                                  |
| 强制调用工具 | `model.bindTools([add], { tool_choice: "add" })`          |
| 最简 agent   | `createReactAgent({ llm, tools })`                        |
| 自定义 agent | `new StateGraph(MessagesState).addNode(...).addEdge(...)` |
| 条件分支     | `.addConditionalEdges(node, fn, [targets])`               |
| 函数式编排   | `entrypoint(async (input) => {...})` + `task`             |
| 工具结果回传 | `new ToolMessage({ content, tool_call_id })`              |

---

## 一句话总结

工具让模型从「会说」变「会做」：`tool()` 定义、`bindTools()` 绑定，复杂循环交给 LangGraph 的 `createReactAgent` 或 `StateGraph` 编排。

下一篇，给 agent 接上知识库和记忆，做完整的 RAG 与长期记忆系统。
