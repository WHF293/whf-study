# 第 4 章：工具调用与 Agent 循环

## 本章概述

> 前三章的模型只会「说」--你问天气，它只能凭训练数据瞎猜；你让它算复杂表达式，它可能算错。本章给模型接上**工具（Tools）**：模型自己判断「该不该调工具」，告诉你调哪个、传什么参数；你执行后把结果喂回去，它再基于结果回答。这套「决策-执行-回传」的循环，就是 Agent 的本质。

这是本系列最硬核的一章，但拆开看其实就是四步：**定义工具 -> 解析模型要调啥 -> 执行 -> 回传结果**。原生 fetch 写法把这些步骤全摊开了，反而比 SDK 更容易看清原理。

## 4.1 工具调用的完整流程

先看全局。一次工具调用的时序：

```
你: "北京天气怎么样？"
   │
   ▼  ① 请求带上 tools 定义
┌─────────┐
│  模型    │  ② 模型不直接答，而是返回 tool_calls
└────┬────┘
     │  choices[0].message.tool_calls = [{name:'get_weather', args:{city:'北京'}, id:'call_xxx'}]
     │  finish_reason = 'tool_calls'
     ▼  ③ 你的代码执行真正的工具函数
┌─────────┐
│ 执行工具 │  get_weather('北京') -> '25度，晴'
└────┬────┘
     │  ④ 把结果作为 role:'tool' 消息回传
     ▼  ⑤ 再次请求（带上工具结果）
┌─────────┐
│  模型    │  ⑥ 这次基于工具结果生成最终回复
└────┬────┘
     │  "北京今天 25 度，晴天。"
     ▼
你: 看到最终回答
```

关键认知：**模型不执行工具，你的代码才执行**。模型只负责「决定调什么、传什么参数」，真正跑函数的是你。这就像产品经理（模型）提需求，程序员（你的代码）写代码实现。

## 4.2 第一步：定义工具

工具定义放在请求体的 `tools` 字段，是一个数组。每个工具描述「叫什么、干什么、要什么参数」：

```javascript
// 工具定义：告诉模型「你有这些能力」
const tools = [
  {
    type: 'function', // 固定值，目前只支持 function
    function: {
      name: 'get_weather',
      description: '查询指定城市的实时天气',
      parameters: {
        type: 'object',
        properties: {
          city: { type: 'string', description: '城市名，如"北京"' },
        },
        required: ['city'],
      },
    },
  },
];
```

字段说明：

| 字段                        | 作用                                       |
| :-------------------------- | :----------------------------------------- |
| `type`                      | 固定 `"function"`                          |
| `function.name`             | 工具名，模型据此调用                       |
| `function.description`      | **最重要**--模型据此决定何时用这个工具    |
| `function.parameters`       | JSON Schema，约束参数类型与含义            |
| `parameters.required`       | 哪些参数必填                               |

> **`description` 是写给模型看的 API 文档**。写得好不好直接决定模型调不调、调得对不对。把它当成给新同事写的接口注释来写。

> **对比 SDK**：LangChain 用 `tool()` + `zod` schema 定义，`model.bindTools([add])` 绑定；openai SDK 也是传 `tools` 数组。原生写法就是 SDK 内部的数据结构原样暴露--没有任何转换。

## 4.3 第二步：解析模型的 tool_calls

把 `tools` 塞进请求，模型可能返回两种结果：

```javascript
import { chat } from './chat.mjs';

const messages = [
  { role: 'system', content: '你是天气助手，需要时调用 get_weather 查询。' },
  { role: 'user', content: '北京天气怎么样？' },
];

// 把 tools 传给 chat 的 extra 参数
const data = await chat(messages, { tools });

const msg = data.choices[0].message;
console.log(msg.finish_reason); // 这里是 choices[0].finish_reason
```

**情况 A：不需要工具**，`finish_reason: 'stop'`，`msg.content` 是正常文本。

**情况 B：要调工具**，`finish_reason: 'tool_calls'`，`msg.content` 为 `null`，`msg.tool_calls` 有内容：

```json
{
  "role": "assistant",
  "content": null,
  "tool_calls": [
    {
      "id": "call_abc123",
      "type": "function",
      "function": {
        "name": "get_weather",
        "arguments": "{\"city\": \"北京\"}"
      }
    }
  ]
}
```

注意两个坑：

1. **`finish_reason` 在 `choices[0]` 上，不在 `message` 上**。别写成 `msg.finish_reason`，应该是 `data.choices[0].finish_reason`。
2. **`arguments` 是 JSON 字符串，不是对象**。必须 `JSON.parse(msg.tool_calls[0].function.arguments)` 才能拿到 `{ city: '北京' }`。这是新手必踩的坑。

```javascript
// 判断是否要调工具
const finishReason = data.choices[0].finish_reason;
const toolCalls = msg.tool_calls;

if (finishReason === 'tool_calls' && toolCalls?.length) {
  for (const tc of toolCalls) {
    const fnName = tc.function.name;            // 'get_weather'
    const args = JSON.parse(tc.function.arguments); // { city: '北京' }  ← 必须 parse
    const callId = tc.id;                        // 'call_abc123'，回传时要用
    console.log(`模型要调 ${fnName}(${JSON.stringify(args)})`);
  }
}
```

## 4.4 第三步：执行工具并回传

拿到模型要调的工具和参数后，**你的代码**执行真正的函数，然后把结果以 `role: 'tool'` 消息回传：

```javascript
// 1. 真正的工具实现（你的业务代码）
const toolImpls = {
  get_weather: ({ city }) => {
    // 实际项目这里调天气 API，这里用假数据演示
    const db = { 北京: '25度，晴', 上海: '28度，多云' };
    return db[city] ?? '未知城市';
  },
};

// 2. 执行模型要求的所有工具调用
const finishReason = data.choices[0].finish_reason;
if (finishReason === 'tool_calls') {
  // 2.1 关键：先把这个 assistant 消息（含 tool_calls）原样塞回 messages
  //     模型下一轮需要看到「自己刚才要求调工具」的记录
  messages.push(msg);

  // 2.2 逐个执行工具，结果作为 tool 消息回传
  for (const tc of msg.tool_calls) {
    const fnName = tc.function.name;
    const args = JSON.parse(tc.function.arguments);

    const result = toolImpls[fnName](args); // 执行真正的函数

    messages.push({
      role: 'tool',
      tool_call_id: tc.id,    // 必填：对应哪次 tool_call
      content: String(result), // 工具执行结果（必须是字符串）
    });
  }
}

// 3. 再次请求，让模型基于工具结果生成最终回复
const data2 = await chat(messages, { tools });
console.log(data2.choices[0].message.content);
// "北京今天 25 度，晴天。"
```

`tool` 消息的两个必填字段：

| 字段            | 作用                                   |
| :-------------- | :------------------------------------- |
| `role`          | 固定 `"tool"`                          |
| `tool_call_id`  | 对应 `tool_calls[i].id`，告诉模型这是哪个工具的结果 |
| `content`       | 工具执行结果，**必须是字符串**（对象要 `JSON.stringify`） |

## 4.5 第四步：Agent 循环

真实场景里，模型可能**连续调多个工具**，或**基于上一个工具结果再调下一个**（比如先查城市 id，再查天气）。所以不能只跑一次，要套个 `while` 循环--直到模型不再要求调工具：

```javascript
// 04-agent.mjs -- 完整的 Agent 循环
import { chat } from './chat.mjs';

// 工具定义
const tools = [
  {
    type: 'function',
    function: {
      name: 'get_weather',
      description: '查询指定城市的实时天气',
      parameters: {
        type: 'object',
        properties: { city: { type: 'string', description: '城市名' } },
        required: ['city'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add',
      description: '把两个数字相加',
      parameters: {
        type: 'object',
        properties: {
          a: { type: 'number', description: '第一个数' },
          b: { type: 'number', description: '第二个数' },
        },
        required: ['a', 'b'],
      },
    },
  },
];

// 工具实现
const toolImpls = {
  get_weather: ({ city }) => ({ 北京: '25度晴', 上海: '28度多云' }[city] ?? '未知'),
  add: ({ a, b }) => a + b,
};

async function runAgent(userInput) {
  const messages = [
    { role: 'system', content: '你是助手，需要时调用工具获取信息。' },
    { role: 'user', content: userInput },
  ];

  // Agent 循环：最多跑 10 轮，防止死循环
  for (let i = 0; i < 10; i++) {
    const data = await chat(messages, { tools });
    const msg = data.choices[0].message;
    const finishReason = data.choices[0].finish_reason;

    // 没有工具调用 -> 模型给出最终回答，循环结束
    if (finishReason !== 'tool_calls' || !msg.tool_calls?.length) {
      return msg.content;
    }

    // 有工具调用 -> 执行并回传，继续循环
    messages.push(msg); // 记住 assistant 的 tool_calls 请求

    for (const tc of msg.tool_calls) {
      const args = JSON.parse(tc.function.arguments);
      const result = toolImpls[tc.function.name](args);
      console.log(`  [调用工具] ${tc.function.name}(${JSON.stringify(args)}) = ${result}`);

      messages.push({
        role: 'tool',
        tool_call_id: tc.id,
        content: String(result),
      });
    }
    // 循环回到顶部，带着工具结果再请求模型
  }

  return '（达到最大循环次数）';
}

// 测试
const reply = await runAgent('北京和上海哪个温度高？');
console.log('最终回答:', reply);
```

运行输出：

```
  [调用工具] get_weather({"city":"北京"}) = 25度晴
  [调用工具] get_weather({"city":"上海"}) = 28度多云
最终回答: 上海温度更高，28度，而北京是25度。
```

> 这个 `for` 循环就是 ReAct 模式的骨架。LangGraph 的 `createReactAgent` 内部跑的就是这个循环，只是封装了状态管理、并发、流式。手写一遍，你就懂了 SDK 在做什么。

## 4.6 与历史维护的结合

注意上例 `messages` 是函数内局部变量，每次 `runAgent` 都新建--**工具调用过程本身就是多轮对话**（请求->工具->请求->...），这些中间消息都维护在 `messages` 数组里，正是第 3 章讲的历史维护。

如果要做**跨轮次的 agent**（用户问完天气，接着问别的，agent 仍记得上下文），把 `messages` 提到外层持久化即可：

```javascript
// 跨轮次的 agent：messages 在外层持久化
const session = [{ role: 'system', content: '你是助手，需要时调用工具。' }];

async function chatWithTools(userInput) {
  session.push({ role: 'user', content: userInput });

  for (let i = 0; i < 10; i++) {
    const data = await chat(session, { tools });
    const msg = data.choices[0].message;
    const finishReason = data.choices[0].finish_reason;

    if (finishReason !== 'tool_calls') {
      session.push({ role: 'assistant', content: msg.content });
      return msg.content;
    }

    session.push(msg); // 记住工具调用请求
    for (const tc of msg.tool_calls) {
      const result = toolImpls[tc.function.name](JSON.parse(tc.function.arguments));
      session.push({ role: 'tool', tool_call_id: tc.id, content: String(result) });
    }
  }
}

await chatWithTools('北京天气？');   // 调工具 -> 回答
await chatWithTools('那上海呢？');   // 记得上文在聊天气，再调工具
```

> 第 3 章的截断策略这里同样适用--工具调用消息也会累积，长会话记得 `trimHistory`。但注意：**别把 `tool` 消息和它对应的 `assistant(tool_calls)` 消息拆开截断**，否则模型会看到「孤立的 tool 结果」而困惑。

## 常见陷阱与最佳实践

- **`arguments` 不 parse**：`tc.function.arguments` 是字符串，直接当对象用会得到 `undefined`。必须 `JSON.parse`。
- **`finish_reason` 取错位置**：在 `choices[0].finish_reason`，不是 `message.finish_reason`。
- **忘回传 assistant 的 tool_calls 消息**：执行完工具直接 push `tool` 消息，却没 push 那条带 `tool_calls` 的 assistant 消息。模型看不到「自己要求过什么」，回传的 `tool` 结果就成了无源之水。**先 push assistant 消息，再 push tool 消息**。
- **`tool` 消息漏 `tool_call_id`**：不填或填错 id，模型无法把结果对应到调用，会报 400。
- **`content` 传了对象**：`tool` 消息的 `content` 必须是字符串。返回对象要 `JSON.stringify`。
- **不设循环上限**：模型偶尔会陷入「反复调工具」的死循环。`for` 循环一定要带上限（如 10 次）兜底。
- **截断拆散 tool_calls 对**：`assistant(tool_calls)` 和它后续的 `tool` 消息必须成对保留，截断时按整体处理。

## 速查表

```
任务                         关键代码
──────────────────────────────────────────────────────────────
定义工具                     tools = [{ type:'function', function:{name,description,parameters} }]
发请求带工具                 chat(messages, { tools })
判断要调工具                 choices[0].finish_reason === 'tool_calls'
取工具名/参数                tc.function.name / JSON.parse(tc.function.arguments)
取调用 id                    tc.id
执行工具                     toolImpls[name](args)
回传工具结果                 { role:'tool', tool_call_id:tc.id, content:String(result) }
记住工具请求                 messages.push(msg)  ← 带 tool_calls 的 assistant 消息
Agent 循环                   for(...){ if(无tool_calls) return; 执行+回传; }
```

## 小结

- 工具调用四步：定义 `tools` -> 解析 `tool_calls` -> 执行函数 -> `role:'tool'` 回传结果。
- 模型只决策不执行，真正跑函数的是你的代码。`arguments` 是字符串要 `parse`，结果要 `String`。
- Agent = 一个 `while/for` 循环：有 `tool_calls` 就执行回传继续，没有就返回最终回答。
- 工具调用过程即多轮对话，`messages` 数组同时承担历史维护职责。

## 附录：完整源码

> 将以下两个文件保存在**同一目录**：`tools.mjs` 和 `agent.mjs`。前者是工具定义与实现（含统一的 `runTool` 分发入口），后者是前四章能力的完整可运行整合（system + history + tools 循环 + REPL）。

**`tools.mjs`**——工具定义与实现：

```javascript
// tools.mjs -- 工具定义与实现（第 4 章）

// 1. 工具定义：给模型看的「能力清单」
export const tools = [
  {
    type: 'function',
    function: {
      name: 'get_weather',
      description: '查询指定城市的实时天气',
      parameters: {
        type: 'object',
        properties: { city: { type: 'string', description: '城市名，如"北京"' } },
        required: ['city'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add',
      description: '把两个数字相加',
      parameters: {
        type: 'object',
        properties: {
          a: { type: 'number', description: '第一个数' },
          b: { type: 'number', description: '第二个数' },
        },
        required: ['a', 'b'],
      },
    },
  },
];

// 2. 工具实现：真正执行的函数
const impls = {
  get_weather: ({ city }) => {
    const db = { 北京: '25度晴', 上海: '28度多云', 广州: '30度雷阵雨' };
    return db[city] ?? `暂无${city}的天气数据`;
  },
  add: ({ a, b }) => a + b,
};

// 3. 统一的执行入口：按名字分发
export function runTool(name, args) {
  const fn = impls[name];
  if (!fn) throw new Error(`未知工具: ${name}`);
  return fn(args);
}
```

**`agent.mjs`**——前四章整合（可交互 REPL）：

```javascript
// agent.mjs -- 整合：system + history + tools 循环
// 零依赖：只用 Node 内置模块（fetch + readline）
//
// 运行：
//   $env:OPENAI_API_KEY = "sk-xxxxxx"   (PowerShell)
//   node agent.mjs

import * as readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { chat } from './chat.mjs';
import { tools, runTool } from './tools.mjs';

// ── 第 2 章：拼接系统提示词 ──
const SYSTEM_PROMPT = `你是「蜜璃」，性格开朗、富有同理心的助手。
规则：
- 自称「蜜璃」，称用户「呐呐」
- 回答热情简洁，偶尔用「诶嘿嘿~」收尾
- 需要查天气或算术时，主动调用对应工具
- 不确定时诚实说明，不要编造`;

const MAX_ROUNDS = 10; // agent 循环上限（防死循环）
const MAX_HISTORY = 20; // 历史截断阈值（第 3 章）

// ── 第 3 章：维护历史对话 ──
// messages 在外层持久化，跨轮次保留上下文；system 放首位永不动
const messages = [{ role: 'system', content: SYSTEM_PROMPT }];

// 截断：保留 system + 最近 MAX_HISTORY 条非 system 消息
function trimHistory() {
  const nonSystem = messages.filter(m => m.role !== 'system');
  const recent = nonSystem.slice(-MAX_HISTORY);
  // 防御：确保截断后第一条非 system 是 user
  while (recent.length && recent[0].role !== 'user') recent.shift();
  messages.length = 0;
  messages.push({ role: 'system', content: SYSTEM_PROMPT }, ...recent);
}

// ── 第 4 章：Agent 循环（含第 1 章的解析返回）──
async function respond(userText) {
  messages.push({ role: 'user', content: userText });

  for (let i = 0; i < MAX_ROUNDS; i++) {
    const data = await chat(messages, { tools }); // 第 1 章：发请求
    const msg = data.choices[0].message;
    const finishReason = data.choices[0].finish_reason; // 第 1 章：解析返回

    // 没有工具调用 -> 最终回答
    if (finishReason !== 'tool_calls' || !msg.tool_calls?.length) {
      messages.push({ role: 'assistant', content: msg.content }); // 第 3 章：记回复
      return msg.content;
    }

    // 有工具调用 -> 执行并回传（第 4 章）
    messages.push(msg); // 先记住 assistant 的 tool_calls 请求
    for (const tc of msg.tool_calls) {
      const args = JSON.parse(tc.function.arguments);
      const result = runTool(tc.function.name, args);
      console.log(`  [调用工具] ${tc.function.name}(${JSON.stringify(args)}) = ${result}`);
      messages.push({ role: 'tool', tool_call_id: tc.id, content: String(result) });
    }
    // 带着工具结果回到循环顶部，再请求模型
  }

  return '（蜜璃想了太久，先歇会儿吧～）';
}

// ── 交互式 REPL ──
const rl = readline.createInterface({ input, output });
console.log('蜜璃: 呐呐！蜜璃来啦～输入「exit」退出。');

while (true) {
  const input_text = await rl.question('你: ');
  if (input_text.trim().toLowerCase() === 'exit') break;

  try {
    const reply = await respond(input_text);
    console.log(`蜜璃: ${reply}`);
    trimHistory(); // 每轮结束后截断，控制 token 膨胀（第 3 章）
  } catch (err) {
    console.error('出错了:', err.message);
  }
}

rl.close();
```

到这儿，四个基本功能--拼接系统 prompt、解析返回、维护历史对话、处理工具调用--全部讲完了。接下来进入进阶：下一章引入向量数据库，让模型拥有按「意思」检索的语义能力，见 [向量数据库与语义检索](/node-llm/05-向量数据库与语义检索)。
