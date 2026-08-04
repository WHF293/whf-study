# 02 - 状态与 Reducer：状态的合并策略

> 面向：已读完 [01](01-introduction.md)、会用 `Annotation.Root` 建简单图的开发者
> 目标：理解状态如何更新、Reducer 如何控制合并，能用 `MessagesAnnotation` 管理消息历史

---

## 一、状态更新的本质

01 篇里节点这样写：

```typescript
const node = state => {
	return { question: '新问题' }; // 只返回要改的字段
};
```

节点返回的不是完整 state，而是**部分更新**。那这个更新怎么跟旧 state 合并？这就是 **Reducer** 的事。

LangGraph 对每个状态字段都有一个 reducer，默认策略是**覆盖**：新值直接替掉旧值。但很多时候你要的是**累加**——比如消息历史，每次加一条，不能覆盖。

---

## 二、默认 reducer：覆盖

不指定 reducer 时，`Annotation<T>()` 就是覆盖语义：

```typescript
import { Annotation, StateGraph, START, END } from '@langchain/langgraph';

const State = Annotation.Root({
	foo: Annotation<string>(), // 默认覆盖
});

const nodeA = state => ({ foo: 'A' });
const nodeB = state => ({ foo: 'B' }); // 会覆盖 A 写的值

const graph = new StateGraph(State)
	.addNode('a', nodeA)
	.addNode('b', nodeB)
	.addEdge(START, 'a')
	.addEdge('a', 'b')
	.addEdge('b', END)
	.compile();

const result = await graph.invoke({ foo: '' });
console.log(result.foo); // "B" —— 后写覆盖先写
```

---

## 三、自定义 reducer：累加与合并

想累加，就在 `Annotation` 第二参数指定 `reducer` 函数。它接收 `(旧值, 新值)`，返回合并后的值。

```typescript
const State = Annotation.Root({
	// 计数器：累加
	count: Annotation<number>({
		reducer: (prev, next) => prev + next,
		default: () => 0,
	}),
	// 列表：拼接
	steps: Annotation<string[]>({
		reducer: (prev, next) => [...prev, ...next],
		default: () => [],
	}),
});

const step1 = state => ({ count: 1, steps: ['step1'] });
const step2 = state => ({ count: 10, steps: ['step2'] });

const graph = new StateGraph(State)
	.addNode('s1', step1)
	.addNode('s2', step2)
	.addEdge(START, 's1')
	.addEdge('s1', 's2')
	.addEdge('s2', END)
	.compile();

const result = await graph.invoke({ count: 0, steps: [] });
console.log(result);
// { count: 11, steps: ["step1", "step2"] } —— 累加而非覆盖
```

> 关键直觉：**reducer = 状态字段的「合并规则」**。覆盖适合「最新值赢」的字段（当前答案），累加适合「历史累积」的字段（消息列表、步骤记录）。

---

## 四、MessagesAnnotation：消息历史的内置方案

Agent 几乎都要维护消息列表。手写 reducer 容易出错（ID 冲突、重复消息），LangGraph 提供了 `MessagesAnnotation`，内置了正确的消息合并 reducer（`addMessages`）。

```typescript
import { Annotation, MessagesAnnotation, StateGraph, START, END } from '@langchain/langgraph';
import { HumanMessage, AIMessage } from '@langchain/core/messages';

// 用 ...MessagesAnnotation.spec 把 messages 字段展开进来
const State = Annotation.Root({
	...MessagesAnnotation.spec, // 等价于 messages: Annotation<BaseMessage[]>({ reducer: addMessages, default: () => [] })
	summary: Annotation<string>(),
});
```

`addMessages` 的合并策略不是简单拼接——它**按消息 ID 去重**：新消息与旧消息同 ID 时，新消息覆盖旧消息；否则追加。这对「编辑历史消息」「重试」场景很重要。

```typescript
const chatNode = state => {
	// 读历史消息，返回新消息（自动累加进 messages）
	return { messages: [new AIMessage('你好！我是助手。')] };
};

const graph = new StateGraph(State).addNode('chat', chatNode).addEdge(START, 'chat').addEdge('chat', END).compile();

const result = await graph.invoke({
	messages: [new HumanMessage('你好')],
});
console.log(result.messages);
// [HumanMessage("你好"), AIMessage("你好！我是助手。")]
```

> Agent 的 messages 字段几乎永远用 `MessagesAnnotation`，不要手写。后面 04 篇的 Agent 都基于它。

### 单独用 addMessages

也可以单独导入 `addMessages` 给自定义字段用：

```typescript
import { addMessages } from '@langchain/langgraph';

const State = Annotation.Root({
	messages: Annotation({
		reducer: addMessages,
		default: () => [],
	}),
});
```

---

## 五、Reducer 与多节点并发

当多个节点**并行执行**（用条件边扇出，见 [03 篇](03-nodes-edges-routing.md)），它们会同时往同一字段写更新。Reducer 就是解决「并发更新怎么合并」的——没有 reducer，并发写就冲突；有了 reducer（如累加），多个节点的结果自动合并。

```
         ┌── nodeX ──return { items: ["x"] } ──┐
nodeA ────┤                                    ├─ reducer 拼接 ─→ items: ["x","y"]
         └── nodeY ──return { items: ["y"] } ──┘
```

> 这也是为什么消息列表要用 reducer：并发分支各自产出消息，最后要拼成完整历史。

---

## 六、StateSchema：另一种定义方式（了解）

除了 `Annotation.Root`，新版 LangGraph 还有 `StateSchema` API，用 zod schema 声明状态，对状态校验更严格：

```typescript
import { StateGraph, StateSchema, ReducedValue, MessagesValue, START, END } from '@langchain/langgraph';
import { z } from 'zod';

const State = new StateSchema({
	foo: z.string(),
	bar: new ReducedValue(
		z.array(z.string()).default(() => []),
		{ reducer: (x, y) => x.concat(y) }
	),
	messages: MessagesValue,
});
```

两者效果类似。**本笔记统一用 `Annotation.Root`**（社区主流、示例最多）。`StateSchema` 适合需要严格运行时校验的场景。

---

## 速查表

| 任务               | 代码                                                         |
| ------------------ | ------------------------------------------------------------ |
| 定义覆盖字段       | `Annotation<string>()`                                       |
| 定义累加字段       | `Annotation<number>({ reducer: (a,b)=>a+b, default:()=>0 })` |
| 用内置消息状态     | `Annotation.Root({ ...MessagesAnnotation.spec })`            |
| 单独用消息 reducer | `Annotation({ reducer: addMessages, default:()=>[] })`       |
| 节点返回更新       | `return { 字段: 新值 }`                                      |
| 状态类型引用       | `typeof State.State`                                         |

---

## 一句话总结

每个状态字段都有一个 **Reducer** 决定更新怎么合并：默认覆盖，可自定义累加；消息历史用内置 **`MessagesAnnotation`**（基于 `addMessages`，按 ID 去重追加）。Reducer 也是并发节点合并结果的关键。

下一篇，节点的细节与条件路由——让图能根据状态动态选路。
