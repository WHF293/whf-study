# 01 - 入门与核心概念：State / Node / Edge

> 面向：已读过 [langchainjs 笔记](../langchainjs/README.md)、理解 Message / Model / Tool 的开发者
> 目标：理解 LangGraph 的三大要素，能建出第一张图并跑起来

---

## 一、LangGraph 是什么

LangChain 的链（LCEL）是**线性管道**：`prompt → model → parser`，数据一路向前。但智能体不是线性的——它会**循环**（调工具 → 看结果 → 再调）、**分支**（根据返回决定下一步）、**持有状态**（记住中间过程）。

LangGraph 把这些抽象成一张**状态图（StateGraph）**：

> 把工作流当成状态机：**状态（State）** 是全局共享的数据，**节点（Node）** 是干活的函数，**边（Edge）** 决定执行走向。三者组合，就能描述任意复杂的、带循环的 Agent 流程。

它不是 LangChain 的替代，而是**补充**——链适合线性流水线，图适合复杂智能体。

---

## 二、核心三要素

### 1. State（状态）—— 全局共享数据

State 是一张图的「快照」，所有节点都能读、都能写。它是一个带类型的数据结构，最常见用 `Annotation.Root` 定义：

```typescript
import { Annotation } from '@langchain/langgraph';

// 定义状态：每个字段都有类型，可选指定「合并策略 reducer」
const State = Annotation.Root({
	question: Annotation<string>(), // 用户问题
	answer: Annotation<string>(), // 最终答案
});
```

> 关键直觉：**State 就是节点之间的「黑板」**。节点 A 写上去，节点 B 能看到。节点之间不直接传参，全靠 State 中转。

### 2. Node（节点）—— 干活的函数

节点就是一个普通函数：**接收当前 state，返回 state 的部分更新**。它可以是 LLM 调用、工具执行、纯逻辑，任何代码都行。

```typescript
// 节点函数：(state) => 部分更新
const answerNode = (state: typeof State.State) => {
	return { answer: `关于「${state.question}」的答案是……` };
};
```

> 节点**只返回要改的字段**，不必返回整个 state。合并由 Reducer 决定（见 [02 篇](02-state-and-reducers.md)）。

### 3. Edge（边）—— 走向决策

边决定执行完一个节点后去哪。有两种：

| 边类型     | 作用                     | 写法                               |
| ---------- | ------------------------ | ---------------------------------- |
| **普通边** | 固定走下一个节点         | `addEdge("A", "B")`                |
| **条件边** | 根据状态动态选下一个节点 | `addConditionalEdges("A", router)` |

```typescript
// 条件边：函数返回「下一个节点名」
const router = state => {
	return state.needsTool ? 'callTool' : END; // END 是内置终点
};
```

---

## 三、建图三步法

所有 LangGraph 程序都是这三步：

```
1. 定义 State   →  Annotation.Root({...})
2. 加节点加边   →  new StateGraph(State).addNode().addEdge().compile()
3. 调用执行     →  graph.invoke({input})  /  graph.stream({input})
```

### 第一个图：顺序流水线

来写个最简单的图：`生成问题 → 回答问题`，串成一条线。

```typescript
import { Annotation, StateGraph, START, END } from '@langchain/langgraph';

// ① 定义状态
const State = Annotation.Root({
	question: Annotation<string>(),
	answer: Annotation<string>(),
});

// ② 定义节点
const askNode = (state: typeof State.State) => {
	return { question: '今天天气怎么样？' }; // 模拟用户提问
};

const answerNode = (state: typeof State.State) => {
	return { answer: `回答：${state.question} —— 晴天！` };
};

// ③ 建图：加节点 → 连边 → 编译
const graph = new StateGraph(State)
	.addNode('ask', askNode)
	.addNode('answer', answerNode)
	.addEdge(START, 'ask') // 入口 → ask
	.addEdge('ask', 'answer') // ask → answer
	.addEdge('answer', END) // answer → 终点
	.compile(); // 编译后才能调用

// ④ 调用
const result = await graph.invoke({ question: '', answer: '' });
console.log(result);
// { question: "今天天气怎么样？", answer: "回答：今天天气怎么样？ —— 晴天！" }
```

执行流程：

```
invoke({ question:"", answer:"" })
        │
        ▼  START
     [ask] ──return { question:"今天天气怎么样？" }──┐
        │                                            │ 状态合并
        ▼                                            ▼
     [answer] ──读 state.question──return { answer:"..." }──┐
        │                                                    │
        ▼  END                                               ▼
   最终 state { question, answer }
```

> `START` 和 `END` 是内置常量，表示图的入口和终点，从 `@langchain/langgraph` 导入。

---

## 四、怎么调用：invoke vs stream

编译后的图是一个可调用对象，有两种调用方式：

| 方式             | 行为                       | 适用             |
| ---------------- | -------------------------- | ---------------- |
| `graph.invoke()` | 跑完整个图，返回最终 state | 要最终结果       |
| `graph.stream()` | 边跑边吐中间更新           | 流式 UI / 看进度 |

```typescript
// 一次性拿最终结果
const final = await graph.invoke({ question: '', answer: '' });

// 流式：每经过一个节点就吐一次更新
for await (const chunk of await graph.stream({ question: '', answer: '' })) {
	console.log(chunk);
	// 第一次：{ ask: { question: "今天天气怎么样？" } }
	// 第二次：{ answer: { answer: "回答：…… —— 晴天！" } }
}
```

> `stream` 默认吐「节点级更新」（`streamMode: "updates"`），即每个节点返回的部分更新。还有 `values`（完整 state 快照）、`messages`（token 级）等模式，见 [07 篇](07-streaming.md)。

---

## 五、心智模型：图 = 状态机

记住这张对应关系，后面所有概念都是它的展开：

| 状态机概念 | LangGraph 对应          | 说明                        |
| ---------- | ----------------------- | --------------------------- |
| 状态       | `State`                 | 全局共享数据                |
| 转移函数   | `Node`                  | 读 state、做事、返回更新    |
| 状态转移   | `Edge`                  | 普通边固定，条件边动态      |
| 初始状态   | `invoke({input})`       | 传入的 input 就是初始 state |
| 运行实例   | `thread_id`（见 05 篇） | 一次会话对应一个 thread     |

**Agent 的循环**就是：模型节点 → 条件边（有 tool_calls？）→ 工具节点 → 回到模型节点。这张「带环的图」就是 ReAct 模式（见 [04 篇](04-agent-tools.md)）。

---

## 速查表

| 任务         | 代码                                                 |
| ------------ | ---------------------------------------------------- |
| 定义状态     | `Annotation.Root({ key: Annotation<T>() })`          |
| 建图         | `new StateGraph(State)`                              |
| 加节点       | `.addNode("name", fn)`                               |
| 加普通边     | `.addEdge("A", "B")`                                 |
| 入口/终点边  | `.addEdge(START, "A")` / `.addEdge("A", END)`        |
| 编译         | `.compile()`                                         |
| 一次性调用   | `await graph.invoke({input})`                        |
| 流式调用     | `for await (const c of await graph.stream({input}))` |
| 导入内置常量 | `import { START, END } from "@langchain/langgraph"`  |

---

## 一句话总结

LangGraph 用**三要素**建模智能体：**State 是共享黑板，Node 是干活函数，Edge 决定走向**。建图三步——定义状态、加节点加边、compile——然后 `invoke` 或 `stream` 跑起来。

下一篇，深入状态：Reducer 如何控制节点更新的合并策略。
