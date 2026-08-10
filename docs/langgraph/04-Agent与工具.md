# 04 - Agent 与工具

> 🔗 **想看底层原理？** LangGraph 的 `createReactAgent` 本质是 node-llm 第 4 章手写的 `while` 循环-调模型 -> 判断 tool_calls -> 执行工具 -> 回传 -> 再调。对照阅读，秒懂 LangGraph 把手写循环产品化了什么：
> - [node-llm/04 - 工具调用与Agent循环](/node-llm/04-工具调用与Agent循环)

## 本章概述

> 前三章学了 State/Node/Edge 的机制，现在用到最经典场景：Agent。一个 Agent 就是「模型节点 ↔ 工具节点」的循环图-模型决策调工具，工具执行回传，模型再决策。本章用 `createReactAgent` 几行起一个，再手写一遍看清原理。

## 一、Agent = 带工具的图

Agent 的本质是一张带环的图：

```
START ──▶ agent(调模型) ──{ 有 tool_calls? }──▶ tools(执行工具) ──▶ agent (循环)
                              │
                              └──▶ END (无 tool_calls，返回最终回答)
```

这正是第 03 章条件边 + 回边的典型应用。`createReactAgent` 就是把这张图预先画好了。

> 对照 node-llm 第 4 章：那里手写的 `respond` 函数就是这张图的命令式实现-`for` 循环里 `if (finish_reason === 'tool_calls')` 决定继续还是返回。LangGraph 把它图化，多了状态管理、持久化、流式。

## 二、createReactAgent：最简 Agent

LangGraph 在 `prebuilt` 里提供开箱即用的 ReAct Agent：

::: code-group

```typescript
import { createReactAgent } from '@langchain/langgraph/prebuilt';
import { ChatOpenAI } from '@langchain/openai';
import { tool } from '@langchain/core/tools';
import * as z from 'zod';

// 1. 定义工具
const add = tool(
  async ({ a, b }) => a + b,
  {
    name: 'add',
    description: '把两个数字相加',
    schema: z.object({ a: z.number(), b: z.number() }),
  }
);

// 2. 几行起一个 Agent
const llm = new ChatOpenAI({ model: 'gpt-4o-mini' });
const agent = createReactAgent({ llm, tools: [add] });

// 3. 调用
const response = await agent.invoke({
  messages: [{ role: 'user', content: '帮我算 3 加 4' }],
});
// response.messages 末尾是最终 AIMessage
console.log(response.messages.at(-1).content); // "3 + 4 = 7"
```

```python
from langgraph.prebuilt import create_react_agent
from langchain_openai import ChatOpenAI
from langchain_core.tools import tool

# 1. 定义工具
@tool
def add(a: int, b: int) -> int:
    """把两个数字相加"""
    return a + b

# 2. 几行起一个 Agent
llm = ChatOpenAI(model='gpt-4o-mini')
agent = create_react_agent(llm, tools=[add])

# 3. 调用
response = agent.invoke({
    'messages': [{'role': 'user', 'content': '帮我算 3 加 4'}],
})
# response['messages'] 末尾是最终 AIMessage
print(response['messages'][-1].content)  # "3 + 4 = 7"
```

:::

输入用 `{ messages }`，输出也是 `{ messages }`。消息列表即全部状态-这是 `MessagesAnnotation` 的默认形态。

> `createReactAgent` 内部就是第 03 章那张图：`agent` 节点 + `tools` 节点 + `shouldUseTool` 条件边 + 回边。它帮你画好了，还封装了状态管理、并发、流式。

## 三、ToolNode：执行工具的节点

`createReactAgent` 里的 `tools` 节点，底层是 `ToolNode`-它接收 `AIMessage(tool_calls)`，执行对应工具，返回 `ToolMessage[]`：

::: code-group

```typescript
import { ToolNode } from '@langchain/langgraph/prebuilt';

const toolNode = new ToolNode([add, getWeather]);

// 也可以手动用（自定义图时）
const graph = new StateGraph(MessagesAnnotation)
  .addNode('agent', agentNode)
  .addNode('tools', toolNode) // ToolNode 作为节点
  .addEdge(START, 'agent')
  .addConditionalEdges('agent', shouldUseTool, ['tools', END])
  .addEdge('tools', 'agent')
  .compile();
```

```python
from langgraph.prebuilt import ToolNode

tool_node = ToolNode([add, get_weather])

# 也可以手动用（自定义图时）
graph = (
    StateGraph(MessagesAnnotation)
    .add_node('agent', agent_node)
    .add_node('tools', tool_node)  # ToolNode 作为节点
    .add_edge(START, 'agent')
    .add_conditional_edges('agent', should_use_tool, ['tools', END])
    .add_edge('tools', 'agent')
    .compile()
)
```

:::

`ToolNode` 做的事：取最后一条 AIMessage 的 `tool_calls` -> 逐个调对应工具 -> 把结果包成 `ToolMessage` 返回。这正是 node-llm 第 4 章循环体里「执行工具 + 回传」那几行。

## 四、手写 ReAct 循环（理解原理）

不用 `createReactAgent`，用前 3 章的积木手写一个 Agent-最能看清原理：

::: code-group

```typescript
import { MessagesAnnotation, StateGraph, START, END } from '@langchain/langgraph';
import { ChatOpenAI } from '@langchain/openai';
import { ToolMessage } from '@langchain/core/messages';
import { tool } from '@langchain/core/tools';

const add = tool(async ({ a, b }) => a + b, {
  name: 'add', description: '把两个数字相加',
  schema: z.object({ a: z.number(), b: z.number() }),
});

const llm = new ChatOpenAI({ model: 'gpt-4o-mini' }).bindTools([add]);
const toolsByName = { add };

// 节点 1：调模型
async function agentNode(state) {
  const resp = await llm.invoke(state.messages);
  return { messages: [resp] };
}

// 节点 2：执行工具
async function toolNode(state) {
  const lastMsg = state.messages[state.messages.length - 1];
  const results = [];
  for (const tc of lastMsg.tool_calls) {
    const result = await toolsByName[tc.name].invoke(tc.args);
    results.push(new ToolMessage({ content: String(result), tool_call_id: tc.id }));
  }
  return { messages: results };
}

// 条件边：有 tool_calls 去工具，否则结束
function shouldUseTool(state) {
  const last = state.messages[state.messages.length - 1];
  return last.tool_calls?.length ? 'tools' : END;
}

const agent = new StateGraph(MessagesAnnotation)
  .addNode('agent', agentNode)
  .addNode('tools', toolNode)
  .addEdge(START, 'agent')
  .addConditionalEdges('agent', shouldUseTool, ['tools', END])
  .addEdge('tools', 'agent')
  .compile();

const result = await agent.invoke({
  messages: [{ role: 'user', content: '帮我算 3 加 4' }],
});
```

```python
from langgraph.graph import MessagesAnnotation, StateGraph, START, END
from langchain_openai import ChatOpenAI
from langchain_core.messages import ToolMessage
from langchain_core.tools import tool

@tool
def add(a: int, b: int) -> int:
    """把两个数字相加"""
    return a + b

llm = ChatOpenAI(model='gpt-4o-mini').bind_tools([add])
tools_by_name = {'add': add}

# 节点 1：调模型
async def agent_node(state):
    resp = await llm.ainvoke(state['messages'])
    return {'messages': [resp]}

# 节点 2：执行工具
async def tool_node(state):
    last_msg = state['messages'][-1]
    results = []
    for tc in last_msg.tool_calls:
        result = await tools_by_name[tc['name']].ainvoke(tc['args'])
        results.append(ToolMessage(content=str(result), tool_call_id=tc['id']))
    return {'messages': results}

# 条件边：有 tool_calls 去工具，否则结束
def should_use_tool(state):
    last = state['messages'][-1]
    return 'tools' if last.tool_calls else END

agent = (
    StateGraph(MessagesAnnotation)
    .add_node('agent', agent_node)
    .add_node('tools', tool_node)
    .add_edge(START, 'agent')
    .add_conditional_edges('agent', should_use_tool, ['tools', END])
    .add_edge('tools', 'agent')
    .compile()
)

result = await agent.ainvoke({
    'messages': [{'role': 'user', 'content': '帮我算 3 加 4'}],
})
```

:::

**对照 node-llm 第 4 章的手写循环**：

```javascript
// node-llm：while 循环 + if 判断
while (true) {
  const aiMsg = await modelWithTools.invoke(messages);
  messages.push(aiMsg);
  if (!aiMsg.tool_calls?.length) {
    console.log(aiMsg.content); // 最终回答
    break;
  }
  for (const tc of aiMsg.tool_calls) {
    const result = await toolsByName[tc.name].invoke(tc.args);
    messages.push(new ToolMessage({ content: String(result), tool_call_id: tc.id }));
  }
}
```

| 步骤       | node-llm 手写循环            | LangGraph 手写图               |
| ---------- | ---------------------------- | ------------------------------ |
| 调模型     | 循环体 `await llm.invoke`    | `agentNode` 节点               |
| 执行工具   | 循环体 `for tc of tool_calls`| `toolNode` 节点                |
| 判断路由   | `if (!tool_calls.length)`    | `shouldUseTool` 条件边         |
| 循环       | `while(true)`                | `tools -> agent` 回边          |
| 状态       | `messages` 数组手动 push     | `MessagesAnnotation` 自动累加  |

> 逻辑完全一样。LangGraph 的好处：图结构可视化、状态自动管理、可挂 Checkpointer 做持久化、可中断（第 06 篇）。手写循环要自己实现这些。

## 五、bindTools 与工具定义

工具定义和 langchainjs 完全一致（LangGraph 复用 LangChain 的工具体系）：

::: code-group

```typescript
import { tool } from '@langchain/core/tools';
import * as z from 'zod';

const getWeather = tool(
  async ({ city }) => {
    const db = { 北京: '25度晴', 上海: '28度多云' };
    return db[city] ?? '未知';
  },
  {
    name: 'get_weather',
    description: '查询城市天气', // 模型据此决定何时用
    schema: z.object({ city: z.string().describe('城市名') }),
  }
);

// 绑定到模型
const llm = new ChatOpenAI({ model: 'gpt-4o-mini' }).bindTools([getWeather]);
```

```python
from langchain_core.tools import tool

@tool
def get_weather(city: str) -> str:
    """查询城市天气"""  # 模型据此决定何时用
    db = {'北京': '25度晴', '上海': '28度多云'}
    return db.get(city, '未知')

# 绑定到模型
llm = ChatOpenAI(model='gpt-4o-mini').bind_tools([get_weather])
```

:::

> 工具体系的细节（name/description/schema/arguments 解析）和 node-llm 第 4 章一致，这里不重复-详见 [langchainjs/04](/langchainjs/04-工具与Agent)。

## 与原生实现对比

| 能力         | node-llm 手写循环             | LangGraph                      |
| ------------ | ----------------------------- | ------------------------------ |
| Agent 起步   | 手写 `while` 循环 20+ 行      | `createReactAgent({llm,tools})` 一行 |
| 工具执行     | 手写 `for tc of tool_calls`   | `ToolNode` 内置                |
| 状态管理     | 手动 `messages.push`          | `MessagesAnnotation` 自动      |
| 循环控制     | `while(true)` + `break`       | 节点回边 + 条件边到 END        |
| 持久化       | 不支持                        | 挂 Checkpointer（05 篇）       |
| 中断恢复     | 不支持                        | `interrupt`（06 篇）           |
| 流式         | 不支持                        | `stream`（07 篇）              |

> `createReactAgent` 就是把你手写的那个 `while(true)` 循环产品化了。想自定义流程（多节点、人工审批）用 `StateGraph` 手写图。

## 常见陷阱与最佳实践

- **`description` 写得太模糊**：模型靠 description 决定何时调工具。写「计算」不如写「把两个数字相加，返回数值」。
- **忘记把 `AIMessage`（含 tool_calls）塞回 messages**：模型下一轮要看到「自己刚要求调工具」的记录。`MessagesAnnotation` 的 reducer 会自动累加，但手写图别忘了 return。
- **`tool_call_id` 对不上**：`ToolMessage` 的 `tool_call_id` 必须对应 `tool_calls[i].id`，错了模型困惑。
- **死循环**：工具一直返回让模型继续调的状态，循环不退。`recursion_limit` 默认 25 步会兜底报错，但最好设计好退出条件。
- **工具结果必须是字符串**：对象/数字要 `String()` 或 `JSON.stringify`。node-llm 第 4 章也踩过这个坑。
- **简单场景别过度设计**：80% 的 Agent 用 `createReactAgent` 够了。需要多节点、条件分支、人工审批才上手写 `StateGraph`。
- **`tool_choice` 强制调用要谨慎**：强制调用让模型跳过判断，只在确定场景用。

## 速查表

| 任务           | 关键代码                                                  |
| -------------- | --------------------------------------------------------- |
| 定义工具       | `tool(fn, { name, description, schema })`                 |
| 绑定工具       | `llm.bindTools([add])`                                    |
| 最简 Agent     | `createReactAgent({ llm, tools })`                        |
| Agent 调用     | `agent.invoke({ messages: [{role:'user', content}] })`    |
| 工具节点       | `new ToolNode([tool1, tool2])`                            |
| 手写图路由     | `.addConditionalEdges("agent", shouldUseTool, ["tools", END])` |
| 取最终回答     | `response.messages.at(-1).content`                        |

## 小结

- Agent = 「模型节点 ↔ 工具节点」的循环图，正是第 03 章条件边 + 回边的典型应用。
- `createReactAgent` 是 node-llm 第 4 章手写 `while` 循环的产品化版，一行起一个。
- 手写 `StateGraph` 版能看清原理，且支持自定义流程、持久化、中断。

下一篇，给 Agent 加上断点恢复与跨会话记忆-Checkpointer 与 InMemoryStore--见 [05 持久化与记忆](/langgraph/05-持久化与记忆)。
