# 08 - 多 Agent 编排：supervisor 与子图组合

> 面向：已读完 01-07，能独立搭单 Agent 的开发者
> 目标：用 supervisor 模式和子图组合编排多个 Agent 协作，能用 Send 并行扇出

---

## 一、为什么要多 Agent

单个 Agent 万能但容易失控：工具太多模型选不准、prompt 太长、职责混乱。**多 Agent** 把大任务拆成多个专职 Agent：

- **职责分离**：研究 Agent 专门检索，写作 Agent 专门成文，各司其职
- **专业化**：每个 Agent 有自己的工具、prompt、甚至不同模型
- **可控性**：单 Agent 循环短，不易跑飞；supervisor 统一调度

LangGraph 编排多 Agent 的本质就是：**每个 Agent 是一张子图（子图当节点，见 [03 篇](03-nodes-edges-routing.md)），用一张主图把它们连起来**。

---

## 二、三种常见架构

```
1. Supervisor（主管）        2. Network（网络）           3. Hierarchical（层级）
   ┌──────────┐                 A ──> B                       [顶层 supervisor]
   │ supervisor│                 ^    v                            │
   └────┬─────┘                 └<───┘                       ┌─────┼─────┐
   ┌────┼─────┐              A、B 互相调用                   ▼     ▼     ▼
   ▼    ▼    ▼                                           [子sup] [子sup]
  A1   A2   A3                                                │     │
  （supervisor 决定派给谁）                                  A1 A2  A3 A4
```

| 架构             | 调度方式                       | 适用                   |
| ---------------- | ------------------------------ | ---------------------- |
| **Supervisor**   | 中心主管决定下一步给哪个 Agent | 最常用、最可控         |
| **Network**      | Agent 之间可直接互调           | Agent 间协作灵活但难控 |
| **Hierarchical** | 多层 supervisor 嵌套           | 大型复杂系统、分团队   |

本篇聚焦最常用的 **Supervisor** 模式。

---

## 三、用 createReactAgent 做子 Agent

每个子 Agent 就是用 [04 篇](04-agent-tools.md)的 `createReactAgent` 起的专职 Agent。它们是**编译好的图**，可以直接当主图的节点：

```typescript
import { createReactAgent } from '@langchain/langgraph';
import { ChatOpenAI } from '@langchain/openai';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';

const model = new ChatOpenAI({ model: 'gpt-4o-mini', temperature: 0 });

// 子 Agent 1：研究员
const searchTool = tool(async ({ query }) => `关于「${query}」的搜索结果……`, {
	name: 'search',
	description: '搜索资料',
	schema: z.object({ query: z.string() }),
});

const researcher = createReactAgent({
	llm: model,
	tools: [searchTool],
	prompt: '你是研究员，负责用 search 工具搜集资料。只负责研究，不负责写作。',
});

// 子 Agent 2：写手
const writer = createReactAgent({
	llm: model,
	tools: [],
	prompt: '你是写手，根据给定的资料写一篇清晰的文章。不要自己搜索，只写作。',
});
```

> 每个子 Agent 有自己的 prompt、工具、甚至模型。职责清晰是关键--研究员不写作，写手不搜索。

---

## 四、Supervisor 模式：主管调度

Supervisor 是一个**路由节点**：看当前状态，决定下一步交给哪个 Agent（或结束）。

### 状态设计

多 Agent 的状态通常包含：消息历史 + 当前阶段/路由信息。

```typescript
import { Annotation, MessagesAnnotation, StateGraph, START, END, Command } from '@langchain/langgraph';

const State = Annotation.Root({
	...MessagesAnnotation.spec,
	next: Annotation<string>(), // supervisor 决定的下一个 Agent
});
```

### Supervisor 节点：用 LLM 做路由

```typescript
import { SystemMessage, HumanMessage } from '@langchain/core/messages';

const supervisor = async state => {
	// 让 LLM 看对话，决定下一步派给谁
	const decision = await model.invoke([
		new SystemMessage(`你是项目主管。根据用户请求和当前进度，决定下一步交给谁：
- "researcher"：需要搜集资料时
- "writer"：资料齐了，要写文章时
- "FINISH"：任务完成
只返回一个词。`),
		...state.messages,
	]);

	const next = decision.content.trim();
	if (next === 'FINISH') {
		return new Command({ goto: END, update: { next: 'FINISH' } });
	}
	return new Command({ goto: next, update: { next } }); // 派给对应 Agent
};
```

### 主图：supervisor + 子 Agent

```typescript
const graph = new StateGraph(State)
	.addNode('supervisor', supervisor)
	.addNode('researcher', researcher) // 子 Agent 当节点
	.addNode('writer', writer)
	.addEdge(START, 'supervisor')
	// 每个子 Agent 干完活都回到 supervisor 决定下一步
	.addEdge('researcher', 'supervisor')
	.addEdge('writer', 'supervisor')
	.compile();
```

执行流程：

```
START -> [supervisor] --next="researcher"--> [researcher] -> [supervisor]
                       --next="writer"-----> [writer] -----> [supervisor]
                       --next="FINISH"------> END
```

> 关键模式：**supervisor 是中心，所有子 Agent 干完都回 supervisor**。supervisor 用 `Command(goto)` 动态派发（[03 篇](03-nodes-edges-routing.md)的能力）。子 Agent 之间不直接通信，全靠 supervisor 中转 + 共享 state（messages）。

### 调用

```typescript
const result = await graph.invoke({
	messages: [{ role: 'user', content: '帮我写一篇关于 LangGraph 的科普文章' }],
});
console.log(result.messages.at(-1).content); // 写手最终的文章
```

---

## 五、Agent 间通信：共享 State

子 Agent 之间怎么传数据？**靠共享 State**。上例中所有 Agent 共享 `messages`：

- researcher 把搜索结果写进 messages（作为 AIMessage/ToolMessage）
- writer 接力时从 messages 里读到研究员的成果，基于它写作

如果消息太长，可以让 supervisor 在交接时做**摘要**，避免上下文爆炸：

```typescript
const supervisor = async state => {
	// 把冗长的搜索结果压成摘要，再交给 writer
	if (state.next === 'writer' && state.messages.length > 10) {
		const summary = await summarize(state.messages);
		return new Command({
			goto: 'writer',
			update: { messages: [{ role: 'system', content: `研究摘要：${summary}` }] },
		});
	}
	// ...否则正常路由
};
```

> 多 Agent 的状态设计是核心：想清楚「哪些信息要在 Agent 间传递」「用 reducer 怎么合并」。messages 是最通用的载体。

---

## 六、并行：用 Send 扇出多个 Agent

[03 篇](03-nodes-edges-routing.md)的 `Send` 也能让多个 Agent **并行**干活。比如让 3 个不同视角的 Agent 同时研究，再汇总：

```typescript
import { Send } from '@langchain/langgraph';

// supervisor 根据任务，扇出多个 Agent
const supervisor = state => {
	const perspectives = ['技术', '市场', '用户'];
	return perspectives.map(
		p => new Send('researcher', { messages: [{ role: 'user', content: `从${p}视角研究：${state.topic}` }] })
	);
};

// researcher 被 3 个 Send 并行触发，结果由 messages 的 reducer 合并
```

执行流程：

```
[supervisor] ──Send x3──┐
                         ├─> [researcher(技术)] ─┐
                         ├─> [researcher(市场)] ─┤ reducer 合并 messages
                         └─> [researcher(用户)] ─┘
                                                   ▼
                                             [writer] 汇总写作
```

> 这就是 **map-reduce**：supervisor 动态扇出（map），reducer 合并（reduce）。`Send` 让并行数量运行时决定。

---

## 七、多 Agent 要点总结

1. **每个子 Agent 是一张编译好的图**（`createReactAgent` 或自定义 StateGraph），当主图节点用
2. **Supervisor 是中心路由**，用 `Command(goto)` 派发，子 Agent 干完回 supervisor
3. **Agent 间靠共享 State 通信**，messages 是最通用载体，必要时做摘要控制长度
4. **并行用 Send 扇出**，结果用 reducer 合并
5. **可嵌套**：子 Agent 内部还能是 supervisor + 子子 Agent（hierarchical）

---

## 速查表

| 任务                   | 代码                                                        |
| ---------------------- | ----------------------------------------------------------- |
| 子 Agent 当节点        | `.addNode("researcher", researcher)`（researcher 是编译图） |
| supervisor 动态派发    | `return new Command({ goto: "researcher", update: {...} })` |
| 子 Agent 回 supervisor | `.addEdge("researcher", "supervisor")`                      |
| 并行扇出多 Agent       | `perspectives.map(p => new Send("agent", {input}))`         |
| 共享状态               | `...MessagesAnnotation.spec`                                |
| 导入                   | `import { Send, Command } from "@langchain/langgraph"`      |

---

## 一句话总结

多 Agent 编排 = **子图当节点**：每个 `createReactAgent` 是专职子 Agent，**supervisor** 作为中心路由用 `Command(goto)` 派发并接收回流，Agent 间靠**共享 State** 通信，需要并行时用 **Send** 扇出。这是 01-07 篇所有能力的综合应用。

---

🎉 恭喜！8 篇通读完，你已经掌握 LangGraph.js 的完整进阶能力：状态图、Reducer、条件路由、Agent、持久化、人机协作、流式、多 Agent。去搭个属于自己的多 Agent 系统吧！
