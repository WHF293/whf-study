# 04 - Agent 与工具：ReAct 循环

> 面向：已读完 01-03，理解状态/节点/边/条件路由的开发者
> 目标：能用 `createReactAgent` 一行起 Agent，也能手写 ReAct 循环理解原理

---

## 一、什么是 Agent

普通的链是「一次性调用」：你给输入，它给输出，中间不回头。**Agent** 是带循环的：模型可以**决定调用工具**，看到工具结果后**再决定**是继续调工具还是直接回答。

这就是 **ReAct 模式**（Reason + Act）：

```
用户提问
  │
  ▼
[模型] ──有 tool_calls?──┐ 是
  ▲                     ▼
  │                  [执行工具]
  │                     │
  └─── 工具结果回传 ─────┘
  │
  └──没有 tool_calls──> 直接回答 -> 结束
```

这个循环天然是一张「带环的图」：模型节点 -> 条件边（看有没有 tool_calls）-> 工具节点 -> 回模型节点。LangGraph 就是干这个的。

---

## 二、定义工具

工具就是一个带 schema 的函数，模型能「看懂」它干什么、怎么调。用 `@langchain/core/tools` 的 `tool()`：

```typescript
import { tool } from '@langchain/core/tools';
import { z } from 'zod';

const getWeather = tool(
	async ({ city }) => {
		// 实际项目里这里调天气 API
		const db: Record<string, string> = { 北京: '晴 25℃', 上海: '雨 20℃' };
		return db[city] ?? `未知城市 ${city}`;
	},
	{
		name: 'get_weather',
		description: '查询指定城市的天气',
		schema: z.object({
			city: z.string().describe('城市名，如「北京」'),
		}),
	}
);
```

> 工具三要素：`name`（模型调用用）、`description`（模型判断「该不该调」全靠它）、`schema`（参数结构，zod 描述）。description 写清楚，模型才知道什么时候调。

---

## 三、最快起 Agent：createReactAgent

prebuilt 的 `createReactAgent` 把模型+工具+ReAct 循环全打包，几行代码起一个能用的 Agent：

```typescript
import { createReactAgent } from "@langchain/langgraph";
import { ChatOpenAI } from "@langchain/openai";
import { tool } from "@langchain/core/tools";
import { z } from "zod";

const getWeather = tool(/* 同上 */, { name: "get_weather", description: "...", schema: z.object({...}) });

const model = new ChatOpenAI({ model: "gpt-4o-mini", temperature: 0 });

// 一行起 Agent
const agent = createReactAgent({
  llm: model,
  tools: [getWeather],
});

// 调用：传消息列表
const result = await agent.invoke({
  messages: [{ role: "user", content: "北京和上海今天天气怎么样？" }],
});

// 看完整对话（含工具调用过程）
for (const m of result.messages) {
  m.pretty_print?.() ?? console.log(m.constructor.name, m.content);
}
// HumanMessage: 北京和上海今天天气怎么样？
// AIMessage: [tool_call get_weather({city:"北京"})]
// ToolMessage: 晴 25℃
// AIMessage: [tool_call get_weather({city:"上海"})]
// ToolMessage: 雨 20℃
// AIMessage: 北京今天晴 25℃，上海雨 20℃。
```

> `createReactAgent` 内部就是一张 StateGraph：模型节点 -> 条件边 -> 工具节点 -> 回模型。它帮你省掉了手写循环。返回的 `agent` 就是一张编译好的图，能用 `invoke` / `stream`，能加 checkpointer（见 [05 篇](05-persistence.md)）。

### 加系统提示

```typescript
const agent = createReactAgent({
	llm: model,
	tools: [getWeather],
	prompt: '你是天气助手，回答简洁。查不到的城市要说明。', // 系统提示
});
```

---

## 四、手写 ReAct：理解原理

prebuilt 方便，但手写一遍才能掌控细节。核心就是 01-03 篇的能力组合。

### 1. 状态：消息历史

```typescript
import { Annotation, MessagesAnnotation, StateGraph, START, END } from '@langchain/langgraph';

const State = Annotation.Root({
	...MessagesAnnotation.spec,
});
```

### 2. 模型节点：绑定工具后调用

```typescript
import { ChatOpenAI } from '@langchain/openai';
import { SystemMessage } from '@langchain/core/messages';

const model = new ChatOpenAI({ model: 'gpt-4o-mini', temperature: 0 });
const modelWithTools = model.bindTools([getWeather]);

const callModel = async state => {
	const response = await modelWithTools.invoke([new SystemMessage('你是天气助手。'), ...state.messages]);
	return { messages: [response] }; // AIMessage，可能带 tool_calls
};
```

### 3. 工具节点：执行 tool_calls

可以用 prebuilt 的 `ToolNode`，它会自动遍历最后一条 AIMessage 的 tool_calls 并执行：

```typescript
import { ToolNode } from '@langchain/langgraph';

const toolNode = new ToolNode([getWeather]);
```

### 4. 条件边：有没有 tool_calls

```typescript
import { END } from '@langchain/langgraph';

const shouldContinue = state => {
	const lastMessage = state.messages[state.messages.length - 1];
	return lastMessage.tool_calls?.length ? 'tools' : END;
};
```

### 5. 组装成图

```typescript
const agent = new StateGraph(State)
	.addNode('llm', callModel)
	.addNode('tools', toolNode)
	.addEdge(START, 'llm')
	.addConditionalEdges('llm', shouldContinue, ['tools', END]) // 有工具调 tools，否则结束
	.addEdge('tools', 'llm') // 工具结果回传模型，形成循环
	.compile();

const result = await agent.invoke({
	messages: [{ role: 'user', content: '北京天气？' }],
});
```

执行流程：

```
START -> [llm] --shouldContinue="tools"--> [tools] -> [llm] --shouldContinue=END--> END
                  (有 tool_calls)                         (无 tool_calls，已回答)
```

> 这就是 `createReactAgent` 内部的全部真相。手写版的好处：你可以在任意节点插自定义逻辑（比如工具执行前加审批，见 [06 篇](06-human-in-the-loop.md)）、改路由（比如加个「重试超限就退出」分支）。

---

## 五、ToolNode vs 手写工具节点

`ToolNode` 自动处理 tool_calls，还能识别工具返回的 `Command`（工具想更新状态/跳转）。大多数情况用它。

需要自定义时（比如工具结果要加工、要记日志），手写：

```typescript
import { ToolMessage } from '@langchain/core/messages';

const customToolNode = async state => {
	const lastMessage = state.messages[state.messages.length - 1];
	const results = [];
	for (const tc of lastMessage.tool_calls) {
		const tool = toolsByName[tc.name];
		const observation = await tool.invoke(tc.args);
		results.push(new ToolMessage({ content: observation, tool_call_id: tc.id }));
	}
	return { messages: results };
};
```

---

## 速查表

| 任务             | 代码                                                                |
| ---------------- | ------------------------------------------------------------------- |
| 定义工具         | `tool(fn, { name, description, schema })`                           |
| 绑定工具到模型   | `model.bindTools([tools])`                                          |
| 一行起 Agent     | `createReactAgent({ llm, tools, prompt })`                          |
| 内置工具节点     | `new ToolNode([tools])`                                             |
| 判断要不要调工具 | `lastMessage.tool_calls?.length ? "tools" : END`                    |
| 工具结果消息     | `new ToolMessage({ content, tool_call_id })`                        |
| 导入             | `import { createReactAgent, ToolNode } from "@langchain/langgraph"` |

---

## 一句话总结

**Agent = 模型 + 工具的循环图**。`createReactAgent` 一行搞定；手写则是「模型节点 -> 条件边看 tool_calls -> ToolNode -> 回模型」的带环 StateGraph。两者都是 01-03 篇能力的直接组合。

下一篇，给 Agent 加上记忆与断点续跑能力：Checkpointer。
