# 第 5 章：Tool 与 Function Calling

## 本章概述

> 第 1 章的「能做/不能做」清单里，右列每一项都指向同一个痛点：**模型只会「说」，不会「做」**。它知道怎么描述天气，却查不到今天的天气；它知道乘法的定义，却可能算错 `128 * 46`。Function Calling 就是解决这个问题的机制--让模型学会「开口要工具」，而你负责「递工具」。这一章把机制拆到协议层，第 7 章再动手完整实现。

> 本章对应官网：<https://platform.openai.com/docs/guides/function-calling>

## 5.1 为什么需要工具：一个「光说不练」的天才

先看一个前端工程师秒懂的场景。假设你接到一个需求：用户问「北京今天多少度」，返回准确答案。你直接调模型，得到的是这个：

```
用户提问 ──> 调模型 ──> 模型回答
```

问题在于：模型的全部知识来自训练数据，而训练数据是**过去的**。它没见过「今天」。你硬要它答，它只能按「北京春天的典型天气」的统计模式编一个数--这就是幻觉（hallucination）。

再想想你平时怎么写前端：组件不自己发请求，是调 `fetch`；页面不自己存数据，是调 store 的方法。**组件负责「决定」何时取数，基础设施负责「执行」取数。** Function Calling 把同样的分工带进了 LLM 世界：

| 角色 | 职责 | 类比 |
| :--- | :--- | :--- |
| 模型 | 决定「调什么工具、传什么参数」 | 产品经理提需求 |
| 你的代码 | 真正执行函数、拿到结果 | 程序员写实现 |
| 协议 | 规定双方怎么沟通 | 接口文档 |

一句话：**LLM 出脑子，工具出手脚**（第 1 章埋的伏笔，在这兑现）。

## 5.2 核心机制：模型不执行，只「决策」

这是本章最重要的一句话，值得单独一节：

> **模型从头到尾没有执行过任何函数。它只输出一段结构化文本，表达「我想调 get_weather，参数是 city=北京」；真正跑函数的，是你的代码。**

很多初学者以为「开启 Function Calling 后，OpenAI 那边会帮我把函数跑了」--不是。API 收到的只是工具的**描述**（schema），它甚至不知道你的函数体长什么样。整个流程像这样：

```
你的代码                         模型（API）
   │                                │
   │  ① messages + tools 定义 ─────> │ 「这是我能调的工具清单」
   │                                │
   │  ② tool_calls（决策结果）<───── │ 「我想调 get_weather({city:'北京'})」
   │                                │   此时模型已经"说完话了"，控制权回到你手里
   │  ③ 你本地执行 get_weather('北京') │   （API 完全不知道也不参与这一步）
   │                                │
   │  ④ tool 消息（执行结果）──────> │ 「这是工具的返回：25度，晴」
   │                                │
   │  ⑤ 最终自然语言回答 <────────── │ 「北京今天 25 度，晴天。」
```

用 React 的话说：模型像一个纯渲染组件，所有副作用（IO、计算）都提升到了外部；Function Calling 就是模型向外「抛事件」的标准通道，你的代码是事件处理器。后面所有的协议细节，都只是「事件格式」的规格说明。

## 5.3 工具定义：写给模型看的 API 文档

工具定义放在请求体的 `tools` 字段。每个工具回答三个问题：**叫什么、干什么、要什么参数**。

```javascript
// 一个工具定义：这是「给模型看」的，不是给你本地执行的函数签名
const tools = [
  {
    type: 'function', // 目前固定值，协议为未来其他类型预留
    function: {
      // 工具名：模型用它来「点名」，建议用 snake_case 动词短语
      name: 'get_weather',
      // 描述：模型判断「该不该用这个工具」的唯一依据
      description: '查询指定城市的实时天气，包括温度和天气状况',
      // 参数约束：标准 JSON Schema 格式
      parameters: {
        type: 'object',
        properties: {
          city: {
            type: 'string',
            description: '城市名，如"北京"、"上海"',
          },
        },
        required: ['city'],
      },
    },
  },
];
```

各字段职责拆解：

| 字段 | 作用 | 写好它的收益 |
| :--- | :--- | :--- |
| `type` | 固定 `'function'` | -- |
| `function.name` | 模型调用时的标识符 | 命名清晰可减少「调错工具」 |
| `function.description` | 告诉模型工具的**能力和边界** | 决定模型何时选择它（见 5.8 实验） |
| `function.parameters` | JSON Schema，约束参数 | 决定模型传参的准确性 |
| `parameters.required` | 必填参数清单 | 缺参时报错的第一道防线 |

两个容易被忽略的细节：

1. **`parameters` 就是标准 JSON Schema**。你如果用 `zod` 或 `ajv` 校验过表单，那套 `type` / `properties` / `required` / `enum` 的语法完全通用。模型是「读 Schema 生成符合约束的 JSON」的专家。
2. **每个参数的 `description` 同样重要**。`unit: { type: 'string', description: '温度单位：celsius 或 fahrenheit' }` 和裸写 `unit: { type: 'string' }`，模型传参的准确率天差地别。

## 5.4 模型的决策长什么样：tool_calls 结构

把 `tools` 塞进请求后，模型的返回分两种情况。不需要工具时一切照旧（`finish_reason: 'stop'`）；需要工具时，返回结构变成这样：

```json
{
  "choices": [
    {
      "finish_reason": "tool_calls",
      "message": {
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
    }
  ]
}
```

逐字段拆解这段「决策」：

| 字段 | 值示例 | 含义 |
| :--- | :--- | :--- |
| `finish_reason` | `'tool_calls'` | 结束原因：模型想调工具（对照 `stop` / `length`） |
| `message.content` | `null` | 本轮没有正文--模型把「想说的话」全部编码成了工具调用 |
| `tool_calls[i].id` | `'call_abc123'` | 本次调用的唯一标识，回传结果时靠它配对 |
| `tool_calls[i].function.name` | `'get_weather'` | 模型点的工具名 |
| `tool_calls[i].function.arguments` | `"{\"city\": \"北京\"}"` | **JSON 字符串，不是对象**--必须 `JSON.parse` |

`tool_calls` 是数组，因为模型可以**一次决策多个调用**（并行调用）。比如问「北京和上海哪个热」，模型可能返回两条 `get_weather` 调用，让一次请求干两件事--这在第 9 章展开。还有一个反直觉的点：`content` 为 `null` 不代表模型「没说话」。对模型而言，`tool_calls` **就是**它这一轮的发言--assistant 消息有三种形态：纯文本、纯 tool_calls、文本 + tool_calls 混合（部分模型会先说「我帮你查一下」再发调用）。

## 5.5 回传：role: 'tool' 消息

你的代码执行完函数后，要把结果作为一条 `tool` 消息塞回 `messages`，再次请求：

```javascript
// 回传工具结果的三要素
messages.push({
  role: 'tool',              // 固定值，标识这是工具执行结果
  tool_call_id: 'call_abc123', // 对应 tool_calls[i].id，模型靠它知道这是哪次调用的结果
  content: '25度，晴',        // 执行结果，必须是字符串（对象要 JSON.stringify）
});
```

注意：在回传 `tool` 消息**之前**，必须先把那条带 `tool_calls` 的 assistant 消息原样 push 进 `messages`。否则模型看到的对话历史是「用户提问 -> 凭空冒出一条工具结果」，`tool_call_id` 无处配对，会直接报 400 错误。正确的历史形态长这样：

```
1. user:      "北京天气怎么样？"
2. assistant: content=null, tool_calls=[{id:'call_abc123', ...}]   ← 模型的决策
3. tool:      tool_call_id='call_abc123', content='25度，晴'        ← 你的执行结果
```

模型看到这三条，就明白了完整因果链，于是基于第 3 条生成最终回答。**工具调用不是「一次请求」的事，而是「两起请求 + 本地执行」的接力**。

## 5.6 完整时序图

把 5.4、5.5 串起来，一次完整的工具调用时序：

```
  你的代码 (调用方)                          LLM API (模型)
  ─────────────────────                     ───────────────
        │                                        │
  ①    │ POST /v1/chat/completions              │
        │  messages: [user: "北京天气？"]        │
        │  tools:    [get_weather 定义]  ───────>│  模型读完工具清单：
        │                                        │  "需要实时数据，我调工具"
  ②    │ <────────────────────────────────────── │
        │  finish_reason: 'tool_calls'           │
        │  tool_calls: [{ id: 'call_abc123',     │
        │    name: 'get_weather',                │
        │    arguments: '{"city":"北京"}' }]      │
        │                                        │
        │  (控制权回到你手里，API 在等待)          │
        │                                        │
  ③    │ 本地执行：                              │
        │   JSON.parse -> getWeather('北京')     │
        │   // -> '25度，晴'                      │
        │                                        │
  ④    │ POST /v1/chat/completions              │
        │  messages: [user,                      │
        │    assistant(tool_calls),       ──────>│  模型看到工具结果，
        │    tool('25度，晴')]                    │  组织自然语言回答
  ⑤    │ <────────────────────────────────────── │
        │  finish_reason: 'stop'                 │
        │  content: "北京今天 25 度，晴天。"      │
```

对照一下浏览器的渲染流程：①是 HTML 解析，②发现外部资源（类似 `<script src>` 阻塞渲染），③你「下载并执行脚本」，④把结果写回 DOM，⑤浏览器完成最终渲染。工具调用就是 LLM 世界的「资源加载」。

## 5.7 案例：亲眼看一次模型的「决策」

创建 `05-see-decision.mjs`，完整打印模型返回的 tool_calls 原始结构：

```javascript
// 05-see-decision.mjs -- 看清楚模型的「决策」长什么样
// 运行前：export OPENAI_API_KEY=sk-xxx

const apiKey = process.env.OPENAI_API_KEY;
if (!apiKey) {
  console.error('请先设置环境变量 OPENAI_API_KEY');
  process.exit(1);
}

// 1. 定义一个工具（与 5.3 相同的结构）
const tools = [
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
];

// 2. 发请求，把 tools 一起带上
const res = await fetch('https://api.openai.com/v1/chat/completions', {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    model: 'gpt-4o-mini',
    messages: [{ role: 'user', content: '北京今天天气怎么样？' }],
    tools, // 关键：不带 tools，模型永远只能"干说"
  }),
});

const data = await res.json();
const choice = data.choices[0];

// 3. 打印模型决策的关键字段
console.log('finish_reason:', choice.finish_reason); // 'tool_calls'
console.log('content:', choice.message.content);     // null -- 没有正文

// 4. 完整打印 tool_calls：这就是模型的"决策"
console.log('tool_calls 完整结构:');
console.log(JSON.stringify(choice.message.tool_calls, null, 2));
```

运行输出（`id` 每次不同）：

```json
[
  {
    "id": "call_9xK2mQpL",
    "type": "function",
    "function": {
      "name": "get_weather",
      "arguments": "{\"city\": \"北京\"}"
    }
  }
]
```

看清楚了吗？**模型没有执行任何东西，它只是「说」了一段结构化的话**：我想调 `get_weather`，参数是 `{"city": "北京"}`。`arguments` 是字符串这件事也一眼可见--JSON 里它被引号包着。此刻球在你手里：执行它、回传它，才有后面的故事（第 7 章完整实现）。

## 5.8 对照实验：description 写得好 vs 差

工具描述是「写给模型看的 API 文档」。空口无凭，做个实验。准备两个功能不同但名字都不太直白的工具：

```javascript
// 两个工具：一个查天气，一个查股价。description 一好一差
const badTools = [
  {
    type: 'function',
    function: {
      name: 'query_info',
      description: '查询信息', // ← 差：什么都说了，等于什么都没说
      parameters: {
        type: 'object',
        properties: { q: { type: 'string' } }, // ← 参数含义不明
        required: ['q'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_data',
      description: '获取数据', // ← 同样含糊
      parameters: {
        type: 'object',
        properties: { code: { type: 'string' } },
        required: ['code'],
      },
    },
  },
];

// 同样的工具名，只改 description 和参数说明
const goodTools = [
  {
    type: 'function',
    function: {
      name: 'query_info',
      description:
        '查询指定城市当前的天气情况（温度、天气状况、湿度）。' +
        '只能查天气，不能查股价或其他信息',
      parameters: {
        type: 'object',
        properties: { q: { type: 'string', description: '城市名称，如"北京"、"上海"' } },
        required: ['q'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_data',
      description: '查询指定股票代码的实时行情，包括当前价格和涨跌幅',
      parameters: {
        type: 'object',
        properties: { code: { type: 'string', description: '股票代码，如"AAPL"、"600519.SH"' } },
        required: ['code'],
      },
    },
  },
];
```

用同一个问题「上海今天多少度」分别测试：

| | badTools | goodTools |
| :--- | :--- | :--- |
| 模型的选择 | 不确定--可能 `query_info`，可能 `get_data`，也可能不调工具直接编 | 稳定选择 `query_info` |
| 参数值 | `q` 可能是 `"上海"`，也可能是 `"上海天气"` 甚至 `"温度"` | `q` 稳定为 `"上海"` |
| `finish_reason` | 不稳定 | 稳定 `'tool_calls'` |

同样的请求体，只改了 description 和参数说明，模型行为立刻不同。原因回到第 1 章：模型是概率模型，「选工具」的本质是拿着你的 description 和用户问题做语义匹配。描述含糊，匹配就是掷骰子。写 description 的三条经验：

1. **说清能力边界**：不但写「能查什么」，也写「不能查什么」（「只能查天气，不能查股价」）
2. **说清使用时机**：「当用户询问天气、温度、是否下雨时使用」
3. **参数描述给例子**：枚举值、格式示例都写上（「如 AAPL、600519.SH」）

这跟写代码注释是同一个道理：注释不是写给编译器的，是写给下一个读者的--只不过这里的「读者」是模型。

## 常见陷阱与最佳实践

**陷阱一：以为 OpenAI 帮你执行了函数**

> API 只收到工具描述，函数体在**你的**机器上。模型返回的 tool_calls 只是一段「意图声明」，你不执行、不回传，对话就断在原地。

**陷阱二：`arguments` 当对象用**

> `tc.function.arguments` 是 JSON **字符串**。`arguments.city` 是 `undefined`，必须先 `JSON.parse(tc.function.arguments)`。

**陷阱三：回传时漏掉 assistant 消息**

> `tool` 消息必须跟在带 `tool_calls` 的 assistant 消息之后。只传 tool 消息不传 assistant 消息，`tool_call_id` 无处配对，API 返回 400。

**陷阱四：工具描述偷懒**

> `description: '查询信息'` 这种描述等于把选择权扔给运气。按 5.8 的三条经验写：能力边界、使用时机、参数示例。

**最佳实践：**

- 工具名用动词开头的 snake_case（`get_weather`、`calculate`、`search_docs`），模型对这种命名最有「直觉」
- 参数尽量少而明确，能用 `enum` 限定的就用 `enum`（如 `unit: { enum: ['celsius', 'fahrenheit'] }`）
- 每次实验都打印 `finish_reason`，它是判断「模型想干嘛」的第一信号
- 教学阶段用 `gpt-4o-mini`，一个对照实验跑下来不到一分钱

## 速查表

```
概念                  要点
──────────────────────────────────────────────────────────────
核心机制              模型只决策不执行；真正跑函数的是你的代码
tools 定义位置        请求体 tools 字段，数组
工具定义骨架          { type:'function', function:{ name, description, parameters } }
parameters 格式       标准 JSON Schema（type/properties/required）
模型返回标识          finish_reason === 'tool_calls'
决策结构              tool_calls[i] = { id, type, function:{ name, arguments } }
arguments 类型        JSON 字符串，必须 JSON.parse
回传消息              { role:'tool', tool_call_id:tc.id, content:String(result) }
content 要求          必须是字符串，对象要 JSON.stringify
回传前提              先 push 带 tool_calls 的 assistant 消息
完整链路              定义 tools -> 模型决策 -> 本地执行 -> tool 回传 -> 最终回答
```

## 小结

- 模型「只会说不会做」，Function Calling 让它学会「开口要工具」：模型输出结构化的调用意图（tool_calls），你的代码负责真正执行
- 工具定义是一份写给模型看的 API 文档：`name` 是标识、`description` 决定何时被选中、`parameters`（JSON Schema）约束传参
- 模型的决策长这样：`finish_reason: 'tool_calls'` + `tool_calls[]`（id / name / arguments 字符串）
- 回传靠 `role: 'tool'` 消息，`tool_call_id` 负责配对，且必须紧跟在对应 assistant 消息之后
- 工具描述的质量直接决定模型决策的质量--这是你「调教」模型行为的最高杠杆点

本章只是看清了机制，`tool_calls` 拿到手里之后怎么 dispatch、怎么组装最终请求，还没落地。下一章先跳到更高的视角：[第 6 章：Agent 的本质](06-Agent的本质.md) -- LLM + 工具 + 循环，为什么一个 while 循环就能造出自动化飞轮？
