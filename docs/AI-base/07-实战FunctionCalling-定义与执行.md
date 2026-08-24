# 第 7 章：实战 Function Calling--定义与执行

## 本章概述

> 第 5 章看清了协议，第 6 章看清了循环，但代码还停在「打印 tool_calls」那一步。本章从零写一个完整可运行的单轮工具调用闭环：**定义工具 -> 解析决策 -> 本地执行 -> 回传拿最终回答**，四步一步不缺。写完你会发现：整个 Function Calling 的「魔法」，落地就是一百多行原生 fetch 代码。

> 本章对应官网：<https://platform.openai.com/docs/guides/function-calling>

## 7.1 目标与工具设计

本章要实现的场景：用户问「北京天气怎么样？顺便算一下 128 * 46」--一句话里包含两个独立需求，一个需要实时数据（模型没有），一个需要精确计算（模型不擅长）。我们定义两个工具：

| 工具 | 职责 | 为什么需要它 |
| :--- | :--- | :--- |
| `get_weather` | 查城市实时天气（mock 实现） | 训练数据里没有「今天」，硬答必幻觉 |
| `calculate` | 精确计算两个数的四则运算 | 模型逐词预测，多位数乘法容易错 |

一句话拆出两个工具调用，还能顺带观察**并行调用**（模型一次返回多条 tool_calls）--第 9 章的伏笔在这里先见个面。

先看 `get_weather` 的定义（`calculate` 的完整定义见 7.5 整合代码）：

```javascript
// 工具定义：写给模型看的「能力清单」
// description 遵循三条经验：能力边界 / 使用时机 / 参数示例
{
  type: 'function',
  function: {
    name: 'get_weather',
    description:
      '查询指定城市的实时天气，返回温度和天气状况。' +
      '当用户询问天气、温度、是否下雨时使用。只能查天气，不能查股价等其他信息',
    parameters: {
      type: 'object',
      properties: {
        city: { type: 'string', description: '城市名称，如"北京"、"上海"' }, // 参数给例子，传参更准
      },
      required: ['city'],
    },
  },
}
```

`calculate` 多了一个值得注意的设计点：`operator` 参数用 **`enum` 锁死取值范围**（`['add', 'subtract', 'multiply', 'divide']`）。没有 enum 时，模型可能传 `"乘"`、`"*"`、`"times"` 等任意写法；有了 enum，取值空间被协议层收窄，模型只能从四个里选。能用 enum 的地方都该用。

## 7.2 第二步：发请求，解析 tool_calls

请求和第 1 章的唯一区别就是多了 `tools` 字段。返回后按第 5 章的协议解析：

```javascript
// 判断模型本轮的行为
const data = await callLLM(messages);
const msg = data.choices[0].message;

if (data.choices[0].finish_reason === 'tool_calls' && msg.tool_calls?.length) {
  // 模型想调工具：逐条解析决策
  for (const tc of msg.tool_calls) {
    const toolName = tc.function.name;              // 'get_weather'
    const args = JSON.parse(tc.function.arguments); // { city: '北京' }  ← 字符串！
    const callId = tc.id;                           // 'call_abc123'，回传配对用
    // ...执行
  }
}
```

`JSON.parse` 的三个注意事项（第一个是必踩坑）：

1. **`arguments` 是 JSON 字符串**。`tc.function.arguments` 的值是 `'{"city": "北京"}'`--一段被引号包裹的文本，直接 `.city` 取值得到 `undefined`。必须先 `JSON.parse`。
2. **parse 要包 try/catch**。极端情况下模型可能输出不合法 JSON（截断、幻觉）。解析失败时，最佳处理不是崩溃，而是把错误信息作为 `role: 'tool'` 结果回传给模型--它看到「参数格式不对」的反馈，下一轮通常会自我修正。这一招第 9 章展开。
3. **parse 之后建议按 schema 校验**。模型「大概率」遵守 JSON Schema，但不是「必定」遵守。生产代码里用 `ajv` 之类校验一遍，缺字段、类型错都在入口拦下。

## 7.3 第三步：dispatch--本地分发执行

模型决策里只有「工具名 + 参数字符串」，你的代码要有一个分发器（dispatch）把名字映射到真正的函数。实现是纯业务代码，和 LLM 毫无关系：

```javascript
// 工具实现表：名字 -> 真正的函数
const TOOL_IMPLS = {
  get_weather: ({ city }) => {
    // 实际项目这里调天气 API，教学用 mock 数据
    const db = { 北京: '25度，晴', 上海: '31度，多云' };
    return db[city] ?? `暂无 ${city} 的天气数据`;
  },
  calculate: ({ a, b, operator }) => {
    // 纯函数实现，与模型完全解耦
    const ops = {
      add: a + b,
      subtract: a - b,
      multiply: a * b,
      divide: b === 0 ? '错误：除数不能为 0' : a / b,
    };
    return ops[operator];
  },
};

// 统一分发入口：查表 -> 执行 -> 结果统一转字符串
function dispatch(toolName, args) {
  const impl = TOOL_IMPLS[toolName];
  if (!impl) {
    // 未知工具也返回字符串，让模型看到错误而不是让进程崩溃
    return `错误：未知工具 ${toolName}`;
  }
  return impl(args);
}
```

设计要点：

- **查表分发**（对象字面量）而非 if/else 链--加第三个工具时只改 `TOOLS` 和 `TOOL_IMPLS` 两处，dispatch 零改动
- **未知工具返回错误字符串而不是 throw**--报错信息回到模型手里，它有机会在下一轮换一个工具重试（Agent 的自我纠错能力就是这么来的）
- **执行与协议分离**--`TOOL_IMPLS` 里是纯业务函数，完全不知道 Function Calling 的存在，随时可以单测

## 7.4 第四步：role: 'tool' 回传，拿最终回答

执行完所有 tool_calls，按第 5 章的配对规则回传，然后发第二次请求：

```javascript
// 1. 关键顺序：先把带 tool_calls 的 assistant 消息原样入史
//    模型下一轮需要看到「自己要求过什么」，tool 结果才有出处
messages.push(msg);

// 2. 逐条执行，逐条回传；tool_call_id 严格对应 tc.id
for (const tc of msg.tool_calls) {
  const args = JSON.parse(tc.function.arguments);
  const result = dispatch(tc.function.name, args);

  messages.push({
    role: 'tool',
    tool_call_id: tc.id,      // ← 配对钥匙：告诉模型这是哪次调用的结果
    content: String(result),  // ← 必须字符串，数字也要 String
  });
}

// 3. 再次请求：模型看到完整因果链（提问 -> 决策 -> 结果），生成最终回答
const finalData = await callLLM(messages);
console.log(finalData.choices[0].message.content);
```

`tool_call_id` 的对应关系再强调一遍。假设模型一次返回两条调用：

```
assistant.tool_calls: [
  { id: 'call_A', name: 'get_weather', ... },
  { id: 'call_B', name: 'calculate',   ... },
]
回传必须是：
  { role: 'tool', tool_call_id: 'call_A', content: '25度，晴' }
  { role: 'tool', tool_call_id: 'call_B', content: '5888' }
```

`call_A` 的结果配 `call_A` 的 id，配错或漏掉，模型会把天气数据当成计算结果（或直接报 400）。它像异步编程里的 `Promise` 与其 resolve 值的绑定关系--结果必须能追溯到发起方。

## 7.5 完整代码：07-weather-calc.mjs

四个部分合体。每个函数只做一件事，可直接保存运行：

```javascript
// 07-weather-calc.mjs -- 单轮工具调用完整闭环
// 运行：
//   export OPENAI_API_KEY=sk-xxx   (Windows PowerShell: $env:OPENAI_API_KEY="sk-xxx")
//   node 07-weather-calc.mjs

// ── 一、工具定义（协议层：写给模型看的）──
const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'get_weather',
      description:
        '查询指定城市的实时天气，返回温度和天气状况。' +
        '当用户询问天气、温度、是否下雨时使用。只能查天气，不能查股价等其他信息',
      parameters: {
        type: 'object',
        properties: {
          city: { type: 'string', description: '城市名称，如"北京"、"上海"' },
        },
        required: ['city'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'calculate',
      description:
        '精确计算两个数字的四则运算（加、减、乘、除）。' +
        '当用户需要精确的算术结果时使用，不要自己心算',
      parameters: {
        type: 'object',
        properties: {
          a: { type: 'number', description: '第一个数字' },
          b: { type: 'number', description: '第二个数字' },
          operator: {
            type: 'string',
            enum: ['add', 'subtract', 'multiply', 'divide'],
            description: '运算类型：add 加 / subtract 减 / multiply 乘 / divide 除',
          },
        },
        required: ['a', 'b', 'operator'],
      },
    },
  },
];

// ── 二、工具实现（业务层：真正的函数，与 LLM 解耦）──
const TOOL_IMPLS = {
  get_weather: ({ city }) => {
    // 实际项目这里调天气 API，教学用 mock 数据
    const db = { 北京: '25度，晴', 上海: '31度，多云' };
    return db[city] ?? `暂无 ${city} 的天气数据`;
  },
  calculate: ({ a, b, operator }) => {
    // 纯函数：四则运算查表分发
    const ops = {
      add: a + b,
      subtract: a - b,
      multiply: a * b,
      divide: b === 0 ? '错误：除数不能为 0' : a / b,
    };
    return ops[operator];
  },
};

/** 统一工具分发入口：按名字查表执行，结果统一转字符串 */
function dispatch(toolName, args) {
  const impl = TOOL_IMPLS[toolName];
  // 未知工具不 throw：错误信息回传给模型，给它自我纠正的机会
  if (!impl) return `错误：未知工具 ${toolName}`;
  return String(impl(args));
}

// ── 三、API 调用（通信层：唯一的网络函数）──
const API_URL = 'https://api.openai.com/v1/chat/completions';
const MODEL = 'gpt-4o-mini';

/** 调用 LLM：把 messages（含工具结果时也含 tool 消息）发给 API */
async function callLLM(messages) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    console.error('请先设置环境变量 OPENAI_API_KEY');
    process.exit(1);
  }

  const res = await fetch(API_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ model: MODEL, messages, tools: TOOLS }),
  });

  if (!res.ok) {
    // 网络层错误直接抛出：HTTP 层问题模型帮不上忙
    throw new Error(`API 请求失败 ${res.status}: ${await res.text()}`);
  }
  return res.json();
}

// ── 四、闭环编排（流程层：四步串起来）──
/** 安全解析 JSON 字符串：失败返回带错误标记的对象（不崩溃） */
function safeParse(jsonStr) {
  try {
    return JSON.parse(jsonStr);
  } catch {
    // 不崩溃：错误标记会传给工具，最终变成模型可见的反馈
    return { __error__: `参数不是合法 JSON: ${jsonStr}` };
  }
}

/** 单轮工具调用闭环：请求 -> 执行 -> 回传 -> 最终回答 */
async function runOnce(userInput) {
  // ① 初始化历史：用户问题入列
  const messages = [
    { role: 'system', content: '你是实用助手，需要实时信息或精确计算时务必调用工具。' },
    { role: 'user', content: userInput },
  ];

  // ② 第一次请求：模型返回「决策」而非答案
  const data = await callLLM(messages);
  const msg = data.choices[0].message;

  // ③ 终止判断：模型没要工具 = 直接回答，闭环提前结束
  if (data.choices[0].finish_reason !== 'tool_calls' || !msg.tool_calls?.length) {
    return msg.content;
  }

  // ④ 决策入史：带 tool_calls 的 assistant 消息原样 push（顺序关键）
  messages.push(msg);

  // ⑤ 逐条执行 + 逐条回传：tool_call_id 严格配对
  for (const tc of msg.tool_calls) {
    // arguments 是 JSON 字符串，必须（安全地）parse
    const args = safeParse(tc.function.arguments);
    const result = dispatch(tc.function.name, args);
    console.log(`  [工具] ${tc.function.name}(${JSON.stringify(args)}) -> ${result}`);

    messages.push({
      role: 'tool',
      tool_call_id: tc.id, // 配对钥匙：对应 tool_calls[i].id
      content: String(result), // 协议要求：必须是字符串
    });
  }

  // ⑥ 第二次请求：模型看到完整因果链，生成最终回答
  const finalData = await callLLM(messages);
  return finalData.choices[0].message.content;
}

// ── 入口 ──
const userInput = '北京天气怎么样？顺便算一下 128 * 46';
console.log(`你: ${userInput}`);

const answer = await runOnce(userInput);
console.log(`助手: ${answer}`);
```

四层的职责边界，画成一张图：

```
流程层  runOnce / safeParse       -- 编排四步闭环
通信层  callLLM                   -- 唯一碰网络的地方
业务层  TOOL_IMPLS / dispatch     -- 真正干活的函数，可单测
协议层  TOOLS                     -- 写给模型看的描述（唯一跟模型"商量"的部分）
```

分层的好处和前端架构完全同构：换模型只动通信层，加工具只动业务层和协议层，流程层永远稳定。SDK 帮你封装的只是通信层和一部分流程层；业务层和协议层--真正体现产品差异的部分--永远要自己写。

## 7.6 运行效果

```bash
export OPENAI_API_KEY=sk-xxx
node 07-weather-calc.mjs
```

输出（`id` 与措辞每次略有差异）：

```
你: 北京天气怎么样？顺便算一下 128 * 46
  [工具] get_weather({"city":"北京"}) -> 25度，晴
  [工具] calculate({"a":128,"b":46,"operator":"multiply"}) -> 5888
助手: 北京今天 25 度，晴天。128 × 46 = 5888。
```

对照时序复盘：用户的**一句话**被模型拆成**两条 tool_calls**（并行调用），一次决策覆盖两个需求；两条结果各配各的 `tool_call_id` 回传，模型没有张冠李戴；第二次请求时，模型同时看到 `25度，晴` 和 `5888`，把两件事揉成一句自然的中文。整个过程对用户完全透明--用户只说了话、只看到答案，中间的决策/执行/回传全部发生在你的代码里。

再体会一次那个核心事实：模型从头到尾只输出了两段 JSON 字符串（决策和最终回答），`get_weather` 和 `calculate` 是**你的 Node 进程**执行的。Function Calling 没有任何魔法，有的只是设计良好的协议。

## 常见陷阱与最佳实践

**陷阱一：`arguments` 不 parse 直接用**

> `tc.function.arguments` 是字符串。`args.city` 得到 `undefined`，传给工具后产出 `暂无 undefined 的天气数据` 这种诡异结果。本章用 `safeParse` 兜底，解析失败会以错误标记传给模型。

**陷阱二：回传顺序颠倒**

> 先 push `tool` 消息、后 push assistant 消息，或干脆漏掉 assistant 消息--都会导致 `tool_call_id` 无处配对，API 返回 400。铁律：**先 assistant，后 tool**。

**陷阱三：`tool` 消息的 content 传了数字或对象**

> `calculate` 返回 `5888`（number），直接塞进 content 就是类型错误。协议要求字符串，统一 `String(result)` 或 `JSON.stringify(result)`。

**陷阱四：把两次请求当成「多轮对话」来截断**

> 本章的闭环里有两次 API 调用，但它们同属**一个任务的执行过程**。做历史截断时（第 3 章策略），`assistant(tool_calls)` 和它后面的 `tool` 消息必须作为整体处理，拆开就破坏了配对关系。

**最佳实践：**

- dispatch 用查表实现，保持「加工具只改两处」的可扩展性
- 工具执行失败时返回错误字符串（而不是 throw），把错误变成模型可感知的 Observation--这是 agent 自我纠错能力的来源
- 开发期打印每次工具调用的名字、参数、结果（如本章的 `[工具]` 日志），轨迹可回放是调试生命线
- description 花十分钟打磨，胜过之后两小时的调参（回顾第 5 章 5.8 对照实验）

## 速查表

```
步骤                        关键代码
──────────────────────────────────────────────────────────────
定义工具（协议层）           TOOLS = [{ type:'function', function:{...} }]
定义实现（业务层）           TOOL_IMPLS = { get_weather: fn, calculate: fn }
统一分发                    dispatch(name, args) -> String(impl(args))
发请求                      fetch(..., { body: { model, messages, tools } })
判断要调工具                choices[0].finish_reason === 'tool_calls'
解析单条调用                { id, name, JSON.parse(arguments) }
安全解析                    try { JSON.parse } catch { 返回错误标记 }
决策入史                    messages.push(msg)   ← 先 assistant
执行并回传                  { role:'tool', tool_call_id:tc.id, content:String(r) }
拿最终回答                  再次 callLLM(messages) -> choices[0].message.content
```

## 小结

- 完整闭环四步：**定义工具 -> 发请求解析 tool_calls -> dispatch 本地执行 -> role: 'tool' 回传再请求**
- `arguments` 是 JSON 字符串，必须 parse 且建议安全 parse；`tool` 消息的 content 必须是字符串
- `tool_call_id` 是调用与结果的配对钥匙；回传顺序铁律：先 assistant（含 tool_calls），后 tool
- 代码分四层（协议/业务/通信/流程），换模型、加工具互不牵连--SDK 封装的只是通信层和部分流程层
- 一次决策可含多条 tool_calls（并行调用），一句话的两个需求被一次覆盖

本章的 `runOnce` 只能处理「一轮工具调用」--模型查完天气算完数就收工。但如果模型的下一步决策**依赖上一步结果**（比如「查到北京 31 度，再帮我算它和上海差几度」），一轮就不够了。下一章：[第 8 章：实战 Function Calling--多轮循环](08-实战FunctionCalling-多轮循环.md) -- 把 `runOnce` 包进 while 循环，亲手写出第 6 章预告的 agent loop。
