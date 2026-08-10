# 04 - 工具与 Agent

> 🔗 **想看底层原理？** 本章讲的「工具调用、Agent 循环」，在 node-llm 系列有最简单的手写实现：定义 tools 数组、解析 `tool_calls`、`for` 循环里执行工具并回传。对照阅读，秒懂 LangChain 的 `tool()` / `bindTools()` / `createReactAgent` 帮你封装了什么：
> - [node-llm/04 - 工具调用与Agent循环](/node-llm/04-工具调用与Agent循环)

## 本章概述

> 光会聊天的模型只能「说」，不会「做」。给模型绑定**工具**，它就能查数据库、调 API、算数学、读文件--把「生成文本」升级成「完成任务」。本章讲工具定义、绑定、手写 Agent 循环，最后用 `createReactAgent` 一行起一个智能体。

## 一、为什么需要工具

模型本身有知识截止日期、不能联网、不会算精确数学。给模型绑定工具，它就能在对话中**调用外部能力**：

- 用户问天气 -> 模型调 `get_weather` 工具
- 用户问 3+4 -> 模型调 `add` 工具
- 用户问公司文档 -> 模型调 `search_docs` 工具（RAG，第 06 篇）

LangChain 的工具体系三步走：**定义工具 -> 绑定到模型 -> 模型决策调用**。

> 这和 node-llm 第 4 章完全同构--那边是 `tools` 数组 + `runTool` 函数，这边是 `tool()` + `bindTools()`。底层都是 OpenAI 的 function calling 协议。

## 二、定义工具：tool()

用 `tool()` 函数声明一个工具，四要素：`name`、`description`、`schema`、执行函数。

::: code-group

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

```python
from langchain_core.tools import tool


@tool
def add(a: int, b: int) -> int:
    """把两个数字相加"""  # 描述（模型据此决定何时用）
    return a + b  # 执行函数
# 工具名（模型据此调用）取自函数名 add，参数 schema 取自类型注解
```

:::

| 要素          | 作用                             |
| ------------- | -------------------------------- |
| `name`        | 模型在 `tool_calls` 里引用的标识 |
| `description` | 告诉模型这个工具干什么、何时用   |
| `schema`      | zod 对象，约束参数类型与含义     |
| 执行函数      | 真正执行逻辑，返回结果           |

**对照 node-llm 第 4 章**：

```javascript
// node-llm：tools 是普通对象数组，参数 schema 手写 JSON Schema
const tools = [
  {
    type: 'function',
    function: {
      name: 'add',
      description: '把两个数字相加',
      parameters: {
        type: 'object',
        properties: { a: { type: 'number' }, b: { type: 'number' } },
        required: ['a', 'b'],
      },
    },
  },
];
```

LangChain 的 `tool()` 用 zod 定义 schema（有类型推导），把「定义 + 执行函数」收拢到一处。node-llm 那边是「定义数组」和「runTool 分发」分离。本质都是 OpenAI function calling 的工具描述。

> `description` 和 `.describe()` 写得好不好，直接决定模型会不会调对工具。把它当成写给模型的「API 文档」来写--这点 node-llm 第 4 章也强调过。

## 三、bindTools() 与 tool_choice

工具定义好后，用 `bindTools` 绑到模型上。可选 `tool_choice` 控制调用行为：

::: code-group

```typescript
const model = new ChatOpenAI({ model: 'gpt-4o-mini' });

// 绑定工具
const modelWithTools = model.bindTools([add]);

// 可选：tool_choice 强制调用某个工具
const modelForced = model.bindTools([add], { tool_choice: 'add' });
```

```python
model = ChatOpenAI(model='gpt-4o-mini')

# 绑定工具
model_with_tools = model.bind_tools([add])

# 可选：tool_choice 强制调用某个工具
model_forced = model.bind_tools([add], tool_choice='add')
```

:::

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

**对照 node-llm 第 4 章**：node-llm 是 `chat(messages, { tools })` 把 tools 塞进 extra 参数；LangChain 是 `model.bindTools([add])` 返回一个绑了工具的新模型。结果一样-请求 body 里多了 `tools` 字段。返回的 `tool_calls` 也一样，只是 LangChain 包成了 `AIMessage.tool_calls`，node-llm 是裸 `msg.tool_calls`。

## 四、手写 Agent 循环（理解原理）

一个 Agent 本质是个循环：模型决策 -> 调工具 -> 回传结果 -> 再决策。手写一遍最能看清原理：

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

::: code-group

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

```python
from langchain_core.messages import HumanMessage, ToolMessage

tools_by_name = {'add': add}  # 按名查找
messages = [HumanMessage('帮我算 3 加 4')]

while True:
    ai_msg = model_with_tools.invoke(messages)
    messages.append(ai_msg)

    if not ai_msg.tool_calls:
        print(ai_msg.content)  # 最终回答
        break
    # 执行每个工具调用，结果作为 ToolMessage 回传
    for tc in ai_msg.tool_calls:
        result = tools_by_name[tc['name']].invoke(tc['args'])
        messages.append(ToolMessage(content=str(result), tool_call_id=tc['id']))
```

:::

**这和 node-llm 第 4 章的 `respond` 函数几乎一模一样**：

```javascript
// node-llm 第 4 章的手写循环
for (let i = 0; i < MAX_ROUNDS; i++) {
  const data = await chat(messages, { tools });
  const msg = data.choices[0].message;
  if (data.choices[0].finish_reason !== 'tool_calls') {
    return msg.content; // 最终回答
  }
  messages.push(msg);
  for (const tc of msg.tool_calls) {
    const result = runTool(tc.function.name, JSON.parse(tc.function.arguments));
    messages.push({ role: 'tool', tool_call_id: tc.id, content: String(result) });
  }
}
```

对比：

| 步骤       | node-llm 原生                      | LangChain                          |
| ---------- | ---------------------------------- | ---------------------------------- |
| 调模型     | `chat(messages, { tools })`        | `modelWithTools.invoke(messages)`  |
| 判断工具   | `finish_reason === 'tool_calls'`   | `aiMsg.tool_calls?.length`         |
| 取工具名   | `tc.function.name` + 手动 parse 参数 | `tc.name` + `tc.args`（已 parse）  |
| 回传结果   | `{ role:'tool', tool_call_id, content }` | `new ToolMessage({ content, tool_call_id })` |

> LangChain 帮你做了两件小事：① `tool_calls` 的 `args` 已经 parse 好（不用 `JSON.parse`）；② 用 `ToolMessage` 类代替裸对象。循环逻辑完全一样。这就是 ReAct 模式的骨架。

## 五、createReactAgent：最简 Agent

手写循环能跑，但要处理状态、并发、中断就麻烦。LangGraph 在 `prebuilt` 里提供了开箱即用的 ReAct Agent，几行起一个：

::: code-group

```typescript
import { createReactAgent } from '@langchain/langgraph/prebuilt';
import { ChatAnthropic } from '@langchain/anthropic';

const llm = new ChatAnthropic({ model: 'claude-3-5-haiku-latest' });

const agent = createReactAgent({ llm, tools: [add] });

const response = await agent.invoke({
  messages: [{ role: 'user', content: '帮我算 3 加 4' }],
});
// response.messages 末尾是最终 AIMessage
console.log(response.messages[response.messages.length - 1].content);
```

```python
from langgraph.prebuilt import create_react_agent
from langchain_anthropic import ChatAnthropic

llm = ChatAnthropic(model='claude-3-5-haiku-latest')

agent = create_react_agent(llm, tools=[add])

response = agent.invoke({
    'messages': [{'role': 'user', 'content': '帮我算 3 加 4'}],
})
# response['messages'] 末尾是最终 AIMessage
print(response['messages'][-1].content)
```

:::

它内部就是上面那个循环，但封装好了状态管理、并发、流式。输入用 `{ messages }`，输出也是 `{ messages }`，消息列表即全部状态。

> `createReactAgent` 就是把你手写的那个 `while(true)` 循环产品化了。想自定义更复杂的流程（多节点、条件分支、人工审批），用第 05 篇的 `StateGraph`。

## 与原生实现对比

| 能力       | node-llm 原生                      | LangChain                          |
| ---------- | ---------------------------------- | ---------------------------------- |
| 工具定义   | 普通对象数组 + JSON Schema         | `tool()` + zod schema              |
| 绑定工具   | `chat(msgs, { tools })`            | `model.bindTools([add])`           |
| 工具参数   | 手动 `JSON.parse(tc.function.arguments)` | `tc.args` 已 parse                |
| 工具回传   | `{ role:'tool', tool_call_id, content }` | `new ToolMessage({...})`           |
| Agent 循环 | 手写 `for` + `finish_reason` 判断  | `createReactAgent` 一行            |

## 常见陷阱与最佳实践

- **`description` 写得太模糊**：模型靠 description 决定何时调工具。写「计算」不如写「把两个数字相加，返回数值」。当成写给新同事的 API 文档。
- **忘记把 `AIMessage`（含 tool_calls）塞回 messages**：模型下一轮要看到「自己刚要求调工具」的记录。漏了这步模型会重复要求调工具。
- **`tool_call_id` 对不上**：`ToolMessage` 的 `tool_call_id` 必须对应 `tool_calls[i].id`，错了模型会困惑。
- **死循环**：工具一直返回让模型继续调的状态，循环不退出。手写循环要加上限（如 `MAX_ROUNDS = 10`）；`createReactAgent` 内置了 `recursion_limit`。
- **工具结果必须是字符串**：对象/数字要 `String(result)` 或 `JSON.stringify`。node-llm 第 4 章也踩过这个坑。
- **`tool_choice` 强制调用要谨慎**：强制调用会让模型跳过判断，即使不需要工具也硬调。只在确定场景用（如「必须查一次数据库」）。
- **zod schema 别用 `.optional()` 太多**：可选参数多了模型容易漏填。核心参数设 `required`。

## 速查表

| 任务         | 关键代码                                                  |
| ------------ | --------------------------------------------------------- |
| 定义工具     | `tool(fn, { name, description, schema })`                 |
| 绑定工具     | `model.bindTools([add])`                                  |
| 强制调用工具 | `model.bindTools([add], { tool_choice: "add" })`          |
| 取工具调用   | `aiMsg.tool_calls` -> `[{ name, args, id }]`              |
| 工具结果回传 | `new ToolMessage({ content, tool_call_id })`              |
| 最简 agent   | `createReactAgent({ llm, tools })`                        |
| agent 调用   | `agent.invoke({ messages: [{ role:'user', content }] })`  |

## 小结

- 工具让模型从「会说」变「会做」：`tool()` 定义、`bindTools()` 绑定。
- 手写 Agent 循环和 node-llm 第 4 章的 `respond` 函数几乎一样，LangChain 只是把 `args` 解析和消息类封装了。
- `createReactAgent` 把手写循环产品化，一行起一个 ReAct Agent。

下一篇，当 Agent 需要更复杂的流程（多节点、条件分支、人工介入）时，用 LangGraph 的图来编排--见 [05 LangGraph 图编排](/langchainjs/05-LangGraph图编排)。
