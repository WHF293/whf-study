# 05 - LangGraph 图编排

> 🔗 **想看底层原理？** 本章讲的「多步编排、状态流转」，在 node-llm 系列有两处对照：第 4 章手写的 Agent 循环（最简编排），第 7 章整合案例里 RAG + 工具 + 记忆的多步 `respond` 函数。对照阅读，秒懂 LangGraph 的 StateGraph 就是把你手写的流程图化、可中断、可持久化：
> - [node-llm/04 - 工具调用与Agent循环](/node-llm/04-工具调用与Agent循环)
> - [node-llm/07 - 整合最小可用案例](/node-llm/07-整合最小可用案例)

## 本章概述

> 第 4 章的 `createReactAgent` 够用 80% 场景。但当流程变复杂--多个节点、条件分支、人工审批、并行子图、中断恢复--手写循环就力不从心了。LangGraph 用**图（graph）**来编排这些复杂流程：节点是函数，边是流转规则，状态在线上传递。本章讲 StateGraph 和函数式 API 两种编排方式。

## 一、为什么需要 LangGraph

node-llm 第 7 章的 `respond` 函数把 RAG 检索、工具循环、自动记忆揉在一个函数里，靠注释标步骤。一旦流程更长、分支更多，这种命令式代码会变成意大利面。LangGraph 的解法：

| 需求                 | 手写循环（node-llm 风格）       | LangGraph                    |
| -------------------- | ------------------------------- | ---------------------------- |
| 线性流程             | 能写                            | 能写，且更清晰               |
| 条件分支             | `if/else` 堆砌                  | `addConditionalEdges` 声明式 |
| 中断后恢复           | 自己存状态                      | Checkpointer 自动存         |
| 并行节点             | 自己 `Promise.all`              | 图原生支持                   |
| 可视化流程           | 看代码脑补                      | 图结构可导出可视化          |
| 多 Agent 协作        | 很难                            | 子图自然支持                |

一句话：**简单流程用 `createReactAgent`，复杂流程用 StateGraph**。

## 二、StateGraph 基础

LangGraph 的核心是 `StateGraph`：你定义一个**状态 schema**，然后往图里加**节点**和**边**。

```typescript
import { StateGraph, MessagesState, START, END } from '@langchain/langgraph';
```

| 概念          | 含义                                   |
| ------------- | -------------------------------------- |
| `State`       | 在节点间流转的数据结构（如消息列表）   |
| `Node`        | 一个函数，接收 state，返回 state 更新  |
| `Edge`        | 从一个节点到另一个节点的连线           |
| `START`/`END` | 图的入口与出口                         |
| `compile()`   | 把图编译成可 `invoke` 的可执行对象     |

`MessagesState` 是内置的状态 schema，就是一个 `{ messages: BaseMessage[] }`，且 `messages` 字段会自动累加（新消息追加而非覆盖）。

## 三、节点与边

节点是干活的函数，边决定下一步去哪：

::: code-group

```typescript
// 节点函数：接收 state，返回更新
async function llmCall(state) {
  const resp = await modelWithTools.invoke(state.messages);
  return { messages: [resp] }; // 返回的消息会追加到 state.messages
}

async function toolNode(state) {
  const last = state.messages[state.messages.length - 1];
  const toolMsgs = [];
  for (const tc of last.tool_calls) {
    const result = await toolsByName[tc.name].invoke(tc.args);
    toolMsgs.push(new ToolMessage({ content: String(result), tool_call_id: tc.id }));
  }
  return { messages: toolMsgs };
}
```

```python
# 节点函数：接收 state，返回更新
async def llm_call(state):
    resp = await model_with_tools.ainvoke(state['messages'])
    return {'messages': [resp]}  # 返回的消息会追加到 state.messages

async def tool_node(state):
    last = state['messages'][-1]
    tool_msgs = []
    for tc in last.tool_calls:
        result = await tools_by_name[tc['name']].ainvoke(tc['args'])
        tool_msgs.append(ToolMessage(content=str(result), tool_call_id=tc['id']))
    return {'messages': tool_msgs}
```

:::

> 对照 node-llm 第 4 章：`llmCall` 就是循环里「调模型」那步，`toolNode` 就是「执行工具回传」那步。LangGraph 把它们拆成了独立节点，用边连接，而非塞在一个 `for` 里。

## 四、条件分支

最关键的能力-根据 state 决定下一步去哪。`addConditionalEdges`：

::: code-group

```typescript
// 路由函数：返回字符串决定下一步去哪个节点
function shouldContinue(state) {
  const last = state.messages[state.messages.length - 1];
  return last.tool_calls?.length ? 'toolNode' : END;
}

const agent = new StateGraph(MessagesState)
  .addNode('llmCall', llmCall)
  .addNode('toolNode', toolNode)
  .addEdge(START, 'llmCall')                         // 入口 -> llmCall
  .addConditionalEdges('llmCall', shouldContinue, ['toolNode', END]) // 条件分支
  .addEdge('toolNode', 'llmCall')                    // 工具结果回模型
  .compile();

const result = await agent.invoke({ messages: [new HumanMessage('帮我算 3 加 4')] });
```

```python
from langchain_core.messages import HumanMessage
from langgraph.graph import StateGraph, MessagesState, START, END

# 路由函数：返回字符串决定下一步去哪个节点
def should_continue(state):
    last = state['messages'][-1]
    return 'toolNode' if last.tool_calls else END

agent = (
    StateGraph(MessagesState)
    .add_node('llmCall', llm_call)
    .add_node('toolNode', tool_node)
    .add_edge(START, 'llmCall')                                  # 入口 -> llmCall
    .add_conditional_edges('llmCall', should_continue, ['toolNode', END])  # 条件分支
    .add_edge('toolNode', 'llmCall')                             # 工具结果回模型
    .compile()
)

result = agent.invoke({'messages': [HumanMessage('帮我算 3 加 4')]})
```

:::

| API                                        | 作用                          |
| ------------------------------------------ | ----------------------------- |
| `addNode(name, fn)`                        | 添加节点                      |
| `addEdge(from, to)`                        | 固定连线（A 完了一定去 B）    |
| `addConditionalEdges(from, fn, [targets])` | 条件连线（A 完了由 fn 决定去哪） |
| `START` / `END`                            | 图的入口与出口                |
| `.compile()`                               | 编译成可 invoke 的图          |

图结构：

```
START ──▶ llmCall ──{ shouldContinue }──▶ toolNode ──▶ llmCall (循环)
                       │
                       └──▶ END (无 tool_calls 时)
```

> 这就是第 4 章手写循环的图化版本：`llmCall` ↔ `toolNode` 的循环，由 `shouldContinue` 判断何时退出到 `END`。`createReactAgent` 内部就是这么画的图。

## 五、完整示例：带人工审批的 Agent

展示 LangGraph 真正超越手写循环的场景-工具调用前先让人审批：

::: code-group

```typescript
import { StateGraph, MessagesState, START, END, NodeInterrupt } from '@langchain/langgraph';

async function llmCall(state) {
  const resp = await modelWithTools.invoke(state.messages);
  return { messages: [resp] };
}

async function humanReview(state) {
  const last = state.messages[state.messages.length - 1];
  // 有工具调用时，中断等人工审批
  if (last.tool_calls?.length) {
    throw new NodeInterrupt('等待人工审批工具调用');
  }
  return state;
}

async function toolNode(state) {
  /* 执行工具，返回 ToolMessage */
}

const graph = new StateGraph(MessagesState)
  .addNode('llmCall', llmCall)
  .addNode('humanReview', humanReview)
  .addNode('toolNode', toolNode)
  .addEdge(START, 'llmCall')
  .addEdge('llmCall', 'humanReview')      // 模型输出先过人工审批
  .addConditionalEdges('humanReview', (state) => {
    const last = state.messages[state.messages.length - 1];
    return last.tool_calls?.length ? 'toolNode' : END;
  }, ['toolNode', END])
  .addEdge('toolNode', 'llmCall')
  .compile();
```

```python
from langgraph.graph import StateGraph, MessagesState, START, END
from langgraph.types import interrupt


async def llm_call(state):
    resp = await model_with_tools.ainvoke(state['messages'])
    return {'messages': [resp]}


async def human_review(state):
    last = state['messages'][-1]
    # 有工具调用时，中断等人工审批
    if last.tool_calls:
        interrupt('等待人工审批工具调用')
    return state


async def tool_node(state):
    """执行工具，返回 ToolMessage"""
    ...


graph = (
    StateGraph(MessagesState)
    .add_node('llmCall', llm_call)
    .add_node('humanReview', human_review)
    .add_node('toolNode', tool_node)
    .add_edge(START, 'llmCall')
    .add_edge('llmCall', 'humanReview')        # 模型输出先过人工审批
    .add_conditional_edges(
        'humanReview',
        lambda state: 'toolNode' if state['messages'][-1].tool_calls else END,
        ['toolNode', END],
    )
    .add_edge('toolNode', 'llmCall')
    .compile()
)
```

:::

```
START ──▶ llmCall ──▶ humanReview ──▶ toolNode ──▶ llmCall
                          │
                          └──▶ END
```

> 手写循环里插「人工审批」要自己管中断状态、恢复点；LangGraph 用 `NodeInterrupt` 一行搞定，配合 Checkpointer（第 07 篇）还能跨进程恢复。这是图编排相对手写循环的核心优势。

## 六、函数式 API：entrypoint / task

除了 `StateGraph`，LangGraph 还提供**函数式 API**：用 `entrypoint` + `task` 以普通函数写编排，底层同样编译成图。

::: code-group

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

```python
from langgraph.func import entrypoint, task


@task
def call_model(msgs):
    return model_with_tools.invoke(msgs)


@task
def call_tools(ai):
    """返回 ToolMessage 列表"""
    ...


@entrypoint()
def agent(input):
    msgs = input['messages']
    while True:
        ai = call_model(msgs).result()
        msgs = [*msgs, ai]
        if not ai.tool_calls:
            return ai
        tool_msgs = call_tools(ai).result()
        msgs = [*msgs, *tool_msgs]
```

:::

| 写法         | 风格                | 适合                   |
| ------------ | ------------------- | ---------------------- |
| `StateGraph` | 显式声明节点与边    | 复杂图、多分支、可视化 |
| `entrypoint` | 命令式函数 + `task` | 线性流程、贴近普通代码 |

> `task` 标记的函数会被 LangGraph 追踪为图中的一个步骤，享有持久化、重放、流式等能力。函数式写法更直观（就是普通 `while` 循环），但状态管理要自己用变量维护，且不像 StateGraph 那样容易可视化。

## 与原生实现对比

| 场景         | node-llm 原生                      | LangGraph                       |
| ------------ | ---------------------------------- | ------------------------------- |
| 线性流程     | 一个函数里 `await` 串联            | `addEdge` 串联节点              |
| 条件分支     | `if/else`                          | `addConditionalEdges`           |
| 循环         | `for/while`                        | 节点间回边                      |
| 状态管理     | 自己维护 `messages` 数组           | `MessagesState` 自动累加        |
| 中断恢复     | 自己存文件                         | `NodeInterrupt` + Checkpointer  |
| 多步编排     | node-llm 第 7 章 `respond` 函数    | StateGraph 多节点               |

> node-llm 第 7 章的 `respond` 是「单函数编排」的极限--再复杂就该上 LangGraph 了。LangGraph 没有改变底层（还是 `fetch` + 工具循环），只是把流程**结构化、可持久化、可中断**。

## 常见陷阱与最佳实践

- **状态更新是「合并」不是「覆盖」**：节点返回 `{ messages: [newMsg] }` 时，`MessagesState` 默认把 `newMsg` **追加**到 `messages`，不是替换。自定义状态字段要在 schema 里声明 reducer（累加/覆盖）。
- **忘记 `compile()`**：图定义完必须 `.compile()` 才能 `invoke`。没编译直接调用会报错。
- **条件分支返回未声明的 target**：`addConditionalEdges(from, fn, ['toolNode', END])` 的第三个参数要列出所有可能目标。`fn` 返回不在列表里的节点名会报错。
- **死循环没有出口**：节点间回边（如 `toolNode -> llmCall`）要确保某条条件分支能到 `END`，否则图会跑到 `recursion_limit` 报错。
- **`StateGraph` vs `entrypoint` 选型**：需要可视化、多分支、子图用 `StateGraph`；线性流程、想写普通代码用 `entrypoint`。别在简单流程硬上 StateGraph，徒增复杂度。
- **节点函数要纯**：节点接收 state 返回更新，别在节点里直接改外部变量。状态全走 state，方便持久化和重放。
- **`recursion_limit` 默认 25**：图最多走 25 步。复杂流程要调大：`graph.invoke(input, { recursion_limit: 50 })`。

## 速查表

| 任务           | 关键代码                                                  |
| -------------- | --------------------------------------------------------- |
| 定义状态       | `new StateGraph(MessagesState)` 或自定义 schema           |
| 添加节点       | `.addNode('name', fn)`                                    |
| 固定连线       | `.addEdge(START, 'nodeA')`                                |
| 条件分支       | `.addConditionalEdges('nodeA', routerFn, ['B', END])`     |
| 编译           | `.compile()`                                              |
| 调用           | `graph.invoke({ messages: [...] })`                       |
| 中断           | `throw new NodeInterrupt('原因')`                         |
| 函数式编排     | `entrypoint(async input => {...})` + `task('name', fn)`   |
| 调大步数上限   | `graph.invoke(input, { recursion_limit: 50 })`            |

## 小结

- LangGraph 用**图**编排复杂流程：节点是函数，边是流转，状态在线上传递。
- `StateGraph` = 声明式（节点 + 边 + 条件分支），`entrypoint` = 命令式（函数 + task）。
- 它是 node-llm 第 7 章 `respond` 函数的结构化升级：把命令式流程变成可可视化、可中断、可持久化的图。
- 简单流程仍用 `createReactAgent`，别过度设计。

下一篇，给 Agent 接上知识库，做 RAG 检索增强--见 [06 RAG 检索增强](/langchainjs/06-RAG检索增强)。
