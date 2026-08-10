# 02 - 状态与 Reducer

> 🔗 **想看底层原理？** LangGraph 的 State 本质是 node-llm 第 3 章手写的 `messages` 数组--跨步骤共享、每个函数都能读写。Reducer 则是「多个节点同时更新同一字段时怎么合并」的规则。对照阅读，秒懂 State/Reducer 帮你解决了手写代码里什么痛点：
> - [node-llm/03 - 多轮对话与历史维护](/node-llm/03-多轮对话与历史维护)

## 本章概述

> 第 1 章用 `Annotation.Root` 定义了 State，但没讲字段更新怎么合并。本章深入 Reducer：节点返回更新后，State 是「覆盖」还是「累加」？这由 Reducer 决定。理解 Reducer，才能正确管理消息历史、计数器、累加结果。

## 一、为什么需要 Reducer

看个问题：两个节点都往 `messages` 字段写消息，第二个节点执行时，看到的是第一个节点写的结果，还是初始值？

::: code-group

```typescript
const State = Annotation.Root({
  messages: Annotation<string[]>(), // 没指定 reducer
});

const nodeA = state => ({ messages: ['A 写的'] });
const nodeB = state => ({ messages: ['B 写的'] });
```

```python
from typing import TypedDict

class State(TypedDict):
    messages: list[str]  # 没指定 reducer -> 默认覆盖

def node_a(state):
    return {'messages': ['A 写的']}

def node_b(state):
    return {'messages': ['B 写的']}
```

:::

如果 `messages` 是「覆盖」语义，nodeB 执行后 `messages` 是 `['B 写的']`，A 的丢了。但对话场景里我们要的是**累加**-`['A 写的', 'B 写的']`。这就是 Reducer 要解决的：**定义字段更新的合并策略**。

> 对照 node-llm 第 3 章：手写时 `messages.push(msg)` 就是「累加」-每次往数组追加。LangGraph 的 Reducer 把这个 `push` 行为声明式化了。

## 二、Annotation 定义状态

`Annotation.Root` 定义 State，每个字段用 `Annotation<T>()` 声明类型，可选传 reducer：

::: code-group

```typescript
import { Annotation } from '@langchain/langgraph';

const State = Annotation.Root({
  // 不传 reducer：默认「覆盖」语义（后者覆盖前者）
  count: Annotation<number>(),
  // 传 reducer：自定义合并
  messages: Annotation<string[]>({
    reducer: (prev, next) => [...prev, ...next], // 累加
    default: () => [],                            // 初始值
  }),
});
```

```python
from typing import Annotated, TypedDict

class State(TypedDict):
    # 不带 Annotated：默认「覆盖」语义（后者覆盖前者）
    count: int
    # 带 Annotated + reducer：自定义合并（初始值在 invoke 时传入）
    messages: Annotated[list[str], lambda prev, next: prev + next]  # 累加
```

:::

| 配置                | 含义                                   |
| ------------------- | -------------------------------------- |
| `Annotation<T>()`   | 只声明类型，默认覆盖                   |
| `reducer: (prev, next) => ...` | 自定义合并函数               |
| `default: () => T`  | 字段初始值                             |

> 节点返回 `{ messages: [newMsg] }` 时，reducer 收到 `prev`（当前 messages）和 `next`（`[newMsg]`），返回合并结果。不传 reducer 则直接用 `next` 覆盖 `prev`。

## 三、Reducer 合并策略

### 1. 覆盖（默认）

```typescript
count: Annotation<number>(),
// 节点返回 { count: 5 } -> state.count 变成 5（不管之前是几）
```

适合：单值字段（最终答案、状态标记），后者覆盖前者。

### 2. 累加

::: code-group

```typescript
messages: Annotation<string[]>({
  reducer: (prev, next) => [...prev, ...next],
  default: () => [],
}),
// 节点返回 { messages: ['新消息'] } -> 追加到末尾
```

```python
# 在 State TypedDict 内：
messages: Annotated[list[str], lambda prev, next: prev + next]
# 节点返回 {'messages': ['新消息']} -> 追加到末尾
```

:::

适合：消息历史、日志列表、累加结果。

### 3. 自定义合并

::: code-group

```typescript
// 计数器：累加而非覆盖
count: Annotation<number>({
  reducer: (prev, next) => prev + next,
  default: () => 0,
}),
// 节点返回 { count: 1 } -> state.count += 1

// 对象合并
config: Annotation<Record<string, unknown>>({
  reducer: (prev, next) => ({ ...prev, ...next }),
  default: () => ({}),
}),
```

```python
from typing import Annotated, TypedDict

class State(TypedDict):
    # 计数器：累加而非覆盖
    count: Annotated[int, lambda prev, next: prev + next]
    # 节点返回 {'count': 1} -> state['count'] += 1

    # 对象合并
    config: Annotated[dict, lambda prev, next: {**prev, **next}]
```

:::

> 对照 node-llm 第 7 章：那里的 `history[0].content = ...` 是「覆盖」（每轮重写 system prompt），`messages.push(...)` 是「累加」。手写时你用不同代码处理不同字段；LangGraph 用 Reducer 声明每个字段的合并方式。

## 四、MessagesAnnotation

消息历史是 Agent 最常见的 State 字段，LangGraph 内置了 `MessagesAnnotation`，它的 reducer 是**智能累加**-新消息追加，同 ID 消息替换（支持流式更新）：

::: code-group

```typescript
import { MessagesAnnotation, StateGraph } from '@langchain/langgraph';

// MessagesAnnotation 等价于：
// {
//   messages: Annotation<BaseMessage[]>({
//     reducer: messagesReducer, // 智能累加（追加 + 同 ID 替换）
//     default: () => [],
//   })
// }

const graph = new StateGraph(MessagesAnnotation)
  .addNode('chat', async (state) => {
    const resp = await model.invoke(state.messages);
    return { messages: [resp] }; // 自动追加到 state.messages
  })
  // ...
  .compile();
```

```python
from langgraph.graph import MessagesAnnotation, StateGraph

# MessagesAnnotation 等价于：
# class State(TypedDict):
#     messages: Annotated[list, add_messages]  # 智能累加（追加 + 同 ID 替换）

async def chat(state):
    resp = await model.ainvoke(state['messages'])
    return {'messages': [resp]}  # 自动追加到 state['messages']

graph = (
    StateGraph(MessagesAnnotation)
    .add_node('chat', chat)
    # ...
    .compile()
)
```

:::

> `MessagesAnnotation` 是 `Annotation.Root({ messages: ... })` 的预设版，专门给「消息列表」用。它的 reducer 比简单累加更智能-处理流式 token 更新时会替换同 ID 的消息而非无限追加。90% 的 Agent 图都用它。

**对照 node-llm 第 3 章**：

```javascript
// node-llm：手动 push 消息
const messages = [{ role: 'system', content: SYSTEM }];
function respond(text) {
  messages.push({ role: 'user', content: text });
  messages.push({ role: 'assistant', content: reply }); // 手动累加
}
```

`MessagesAnnotation` 的 reducer 就是这个 `push` 的声明式版-节点返回 `{ messages: [newMsg] }`，reducer 自动追加，不用手动 push。

## 五、完整示例：带计数器的图

展示覆盖与累加并存的场景：

::: code-group

```typescript
import { Annotation, StateGraph, START, END } from '@langchain/langgraph';

const State = Annotation.Root({
  // 累加：记录总共调用过几次节点
  steps: Annotation<number>({
    reducer: (prev, next) => prev + next,
    default: () => 0,
  }),
  // 覆盖：当前问题
  question: Annotation<string>(),
  // 覆盖：最终答案
  answer: Annotation<string>(),
});

const processNode = (state) => ({
  steps: 1,                          // reducer 累加：每次 +1
  answer: `回答：${state.question}`,
});

const graph = new StateGraph(State)
  .addNode('process', processNode)
  .addEdge(START, 'process')
  .addEdge('process', END)
  .compile();

const r1 = await graph.invoke({ steps: 0, question: '你好', answer: '' });
// r1.steps = 1
```

```python
from typing import Annotated, TypedDict
from langgraph.graph import StateGraph, START, END

class State(TypedDict):
    # 累加：记录总共调用过几次节点
    steps: Annotated[int, lambda prev, next: prev + next]
    # 覆盖：当前问题
    question: str
    # 覆盖：最终答案
    answer: str

def process_node(state):
    return {
        'steps': 1,                          # reducer 累加：每次 +1
        'answer': f'回答：{state["question"]}',
    }

graph = (
    StateGraph(State)
    .add_node('process', process_node)
    .add_edge(START, 'process')
    .add_edge('process', END)
    .compile()
)

r1 = graph.invoke({'steps': 0, 'question': '你好', 'answer': ''})
# r1['steps'] = 1
```

:::

## 与原生实现对比

| 概念       | node-llm 手写                     | LangGraph                        |
| ---------- | --------------------------------- | -------------------------------- |
| 状态定义   | 普通变量（`messages`、`count`）   | `Annotation.Root({...})`         |
| 累加字段   | `messages.push(msg)` / `count++`  | `reducer: (p,n) => [...p, ...n]` |
| 覆盖字段   | `answer = '...'`                  | 默认 reducer（覆盖）             |
| 初始值     | 变量声明 `let count = 0`          | `default: () => 0`               |
| 消息历史   | 手动 `push` 每条                  | `MessagesAnnotation` 自动累加    |
| 多节点共享 | 函数参数传递 / 闭包变量           | State 黑板，所有节点读写         |

> 手写时状态的合并逻辑散落在各处代码里（`push`、`=`、`+=`）；LangGraph 用 Reducer 集中声明，每个字段的合并策略一目了然。

## 常见陷阱与最佳实践

- **消息字段用默认 reducer（覆盖）**：消息历史要用 `MessagesAnnotation` 或 `reducer: (p,n) => [...p, ...n]`，否则新消息会覆盖旧消息。
- **忘记 `default`**：字段没给 `default`，首次 `invoke` 不传该字段时是 `undefined`，节点读到可能报错。
- **reducer 要纯函数**：别在 reducer 里改 `prev`（如 `prev.push(...)`），返回新数组 `[...prev, ...next]`。reducer 不纯会导致状态错乱。
- **覆盖 vs 累加选错**：最终答案用覆盖（每轮新答案替换旧的），历史记录用累加。想清楚字段语义。
- **`MessagesAnnotation` 够用就别自定义**：它的 reducer 处理了流式 token 更新，自己写容易漏这个 case。
- **节点返回整个 state 不是更新**：节点返回 `{ a: 1 }` 表示「把 a 更新成 1」，不是「整个 state 变成 `{ a: 1 }`」。别返回没改的字段。
- **大 State 影响性能**：State 每步都序列化（尤其挂了 checkpointer），别往 State 塞大对象（如整个文档），存引用或用 store。

## 速查表

| 任务             | 代码                                                     |
| ---------------- | -------------------------------------------------------- |
| 定义覆盖字段     | `key: Annotation<T>()`                                   |
| 定义累加字段     | `key: Annotation<T[]>({ reducer: (p,n) => [...p,...n], default: () => [] })` |
| 定义计数器       | `key: Annotation<number>({ reducer: (p,n) => p+n, default: () => 0 })` |
| 消息历史         | `MessagesAnnotation`（内置）                             |
| 节点返回更新     | `return { key: value }`（只返回要改的字段）              |
| 引用状态类型     | `typeof State.State`                                     |

## 小结

- Reducer 定义 State 字段的合并策略：**覆盖**（默认）或**累加**（`reducer`）。
- 它对应 node-llm 手写时的 `push`（累加）和 `=`（覆盖），只不过声明式化了。
- `MessagesAnnotation` 是消息历史字段的预设，reducer 智能累加，90% 的 Agent 图都用它。

下一篇，讲节点、边与条件路由-怎么用 `addConditionalEdges` 和 `Command` 控制执行走向--见 [03 节点、边与条件路由](/langgraph/03-节点边与条件路由)。
