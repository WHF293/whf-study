# 03 - 节点、边与条件路由

> 面向：已读完 [01](01-introduction.md)、[02](02-state-and-reducers.md)，会定义状态、建顺序图的开发者
> 目标：掌握条件路由、Command 动态跳转、Send 扇出、子图嵌套，能描述带分支与并发的流程

---

## 一、节点函数回顾

节点是 `(state) => 部分更新` 的函数。但它的返回值不只是「状态更新」--还可以返回 `Command` 对象，在更新状态的同时**动态指定下一个节点**。

```typescript
import { Command } from '@langchain/langgraph';

// 方式一：返回纯更新，下一个节点由边决定
const nodeA = state => ({ foo: 'a' });

// 方式二：返回 Command，边都听它的
const nodeB = state => new Command({ goto: 'nodeC', update: { foo: 'b' } });
```

> `Command` 把「改状态」和「定走向」合二为一，适合需要根据节点内部逻辑决定去哪的场景（普通边固定、条件边要单独写函数，Command 在节点内直接拍板）。

---

## 二、普通边：固定走向

最简单，A 完了一定去 B：

```typescript
new StateGraph(State)
	.addNode('a', nodeA)
	.addNode('b', nodeB)
	.addEdge(START, 'a')
	.addEdge('a', 'b') // a -> b 固定
	.addEdge('b', END)
	.compile();
```

---

## 三、条件边：动态选路

条件边用 `addConditionalEdges(来源节点, 路由函数)`。路由函数读 state，**返回下一个节点名**（字符串）。

### 单选：返回一个节点名

```typescript
import { StateGraph, START, END } from '@langchain/langgraph';

const State = Annotation.Root({
	query: Annotation<string>(),
	category: Annotation<string>(),
});

const classify = state => {
	const cat = state.query.includes('退款') ? 'refund' : 'faq';
	return { category: cat };
};

// 路由函数：返回字符串 = 下一个节点名
const route = state => state.category; // "refund" 或 "faq"

const graph = new StateGraph(State)
	.addNode('classify', classify)
	.addNode('refund', handleRefund)
	.addNode('faq', handleFaq)
	.addEdge(START, 'classify')
	.addConditionalEdges('classify', route) // 按 route 返回值去对应节点
	.addEdge('refund', END)
	.addEdge('faq', END)
	.compile();
```

执行流程：

```
START -> [classify] --route="refund"--> [refund] -> END
                  \--route="faq"-----> [faq]    -> END
```

> 路由函数**只返回字符串**，不返回状态更新。要顺便改状态，用 Command（见下节）或在节点里改。

### 显式声明可选目标（推荐）

为了让图结构更清晰、能被可视化，可以显式列出可选目标：

```typescript
.addConditionalEdges("classify", route, ["refund", "faq", END])
```

第三个参数是路由可能返回的节点名列表。不是必须，但加上更稳（编译期就能校验路由返回值是否合法）。

---

## 四、Command：节点内动态跳转

有时路由逻辑就在节点里，单独写个路由函数很啰嗦。`Command` 让节点直接决定去哪：

```typescript
import { Command } from '@langchain/langgraph';

const smartNode = state => {
	if (state.retryCount > 3) {
		return new Command({ goto: END, update: { error: '重试超限' } });
	}
	return new Command({ goto: 'retry', update: { retryCount: state.retryCount + 1 } });
};

const graph = new StateGraph(State)
	.addNode('smart', smartNode)
	.addNode('retry', retryNode)
	.addEdge(START, 'smart')
	// 注意：用 Command 的节点不需要为它加出边，跳转由 Command 决定
	.addEdge('retry', 'smart') // retry 回到 smart，形成循环
	.compile();
```

> `Command` 三个常用字段：`goto`（去哪）、`update`（改状态）、`resume`（恢复中断，见 [06 篇](06-human-in-the-loop.md)）。用 Command 的节点不必再连出边。

---

## 五、Send：动态扇出（map-reduce）

条件边返回**单个字符串**是单选；返回 **`Send` 数组**就是扇出--同时派发多个任务，天然 map-reduce。

经典场景：要为 N 个主题各生成一个笑话，但 N 运行时才知道。

```typescript
import { Send } from "@langchain/langgraph";

const State = Annotation.Root({
  subjects: Annotation<string[]>(),
  jokes: Annotation<string[]>({ reducer: (a, b) => [...a, ...b], default: () => [] }),
});

// 普通节点：准备主题
const initNode = (state) => ({ subjects: ["猫", "狗", "程序员"] });

// 条件边：为每个主题派发一个 Send 到 generateJoke 节点
.addConditionalEdges("init", (state) =>
  state.subjects.map((subject) => new Send("generateJoke", { subject }))
)

// generateJoke 接收的是 Send 带的 { subject }，不是完整 state
const generateJoke = (state) => {
  return { jokes: [`关于${state.subject}的笑话`] };
};
```

执行流程：

```
[init] ──subjects=["猫","狗","程序员"]──┐
                                        │ addConditionalEdges 返回 3 个 Send
              ┌─────────────────────────┼─────────────────────────┐
              ▼                         ▼                         ▼
   Send("generateJoke",{subject:"猫"}) ...狗...              ...程序员...
              │                         │                         │
              └─────────reducer 拼接────┴─────────────────────────┘
                                  ▼
                          jokes: [3 条笑话]
```

> `Send` 让你能**动态决定并行多少个分支**，每个分支还能带不同的输入 state。结果由 reducer 合并（所以 jokes 字段必须有累加 reducer）。

---

## 六、子图：图嵌套图

一张图可以作为另一张图的**节点**--这就是子图。适合把复杂流程封装成可复用模块。

```typescript
// 子图：一个独立的「研究」流程
const researchSubgraph = new StateGraph(SubState)
	.addNode('search', searchNode)
	.addNode('summarize', summarizeNode)
	.addEdge(START, 'search')
	.addEdge('search', 'summarize')
	.addEdge('summarize', END)
	.compile();

// 主图：把子图当节点用
const mainGraph = new StateGraph(MainState)
	.addNode('plan', planNode)
	.addNode('research', researchSubgraph) // 直接把编译后的子图作为节点
	.addNode('write', writeNode)
	.addEdge(START, 'plan')
	.addEdge('plan', 'research')
	.addEdge('research', 'write')
	.addEdge('write', END)
	.compile();
```

> 子图节点的 state 必须与主图 state **字段兼容**（子图能从主图 state 读到它需要的字段，并返回主图能接收的更新）。最简单的方式是子图和主图共享同一个 State 类型，或子图 state 是主图的子集。

---

## 速查表

| 任务               | 代码                                                   |
| ------------------ | ------------------------------------------------------ |
| 固定边             | `.addEdge("A", "B")`                                   |
| 条件边（单选）     | `.addConditionalEdges("A", (state) => "B")`            |
| 条件边（显式目标） | `.addConditionalEdges("A", router, ["B","C",END])`     |
| 节点内跳转         | `return new Command({ goto: "B", update: {...} })`     |
| 动态扇出           | `state.items.map(x => new Send("node", {x}))`          |
| 子图当节点         | `.addNode("sub", compiledSubgraph)`                    |
| 导入               | `import { Command, Send } from "@langchain/langgraph"` |

---

## 一句话总结

**条件边**让图按状态动态选路；**Command** 让节点在内部直接拍板走向并改状态；**Send** 实现运行时动态扇出（map-reduce）；**子图**把流程封装成可复用节点。四者组合，能描述任意分支与并发的复杂流程。

下一篇，用这些能力搭出真正的 Agent：模型 + 工具的 ReAct 循环。
