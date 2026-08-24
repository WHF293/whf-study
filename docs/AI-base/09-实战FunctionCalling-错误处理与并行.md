# 第 9 章：实战 Function Calling--错误处理与并行调用

## 本章概述

> 第 8 章的 Agent Loop 能跑通「理想路径」--模型给对的参数、工具不抛异常、网络永远畅通。但生产环境的真实剧本是：模型把参数名传错、天气 API 超时、模型幻觉出一个不存在的工具名。demo 和产品的差距，全在这一章的防御性代码里。

> 本章对应官网：
> - OpenAI Function Calling（Parallel function calls）：<https://platform.openai.com/docs/guides/function-calling>
> - zod 文档：<https://zod.dev>

## 9.1 全景：五类故障与对策

先给一张「故障-对策」总表，本章就是逐行实现它：

| # | 故障场景 | 错误做法 | 正确做法 | 对应小节 |
| :--- | :--- | :--- | :--- | :--- |
| 1 | 工具执行抛异常（如 API 挂了） | 让异常冒泡，程序崩溃 | try/catch 捕获，**错误信息作为 tool 消息回传**，模型自我修正 | 9.2 |
| 2 | 模型一次要调多个工具 | 只执行第一个 | **全部执行**（可并行），每个独立回传 `tool_call_id` | 9.3 |
| 3 | 模型给的参数缺字段/类型错 | 直接用，得到 NaN/undefined | **参数校验**（zod），校验失败同样回传错误 | 9.4 |
| 4 | 网络请求卡死不返回 | 无限等待 | **AbortController 超时中断** | 9.5 |
| 5 | 模型幻觉出不存在的工具名 | `toolImpls[name]` 直接炸 | 判空后回传「未知工具」错误 | 9.6 |

注意贯穿全章的一条核心设计原则：**错误信息不是抛给用户看的，是回传给模型看的**。模型收到「city 参数不能为空」这种结构化错误后，会自己修正参数重试--你的程序全程不崩。

```
传统思路：错误 -> 抛异常 -> 崩溃 / 提示用户
Agent 思路：错误 -> 变成 tool 消息 -> 模型看到 -> 自我修正 -> 重试
```

## 9.2 故障一：工具执行报错，把错误喂回模型

工具执行最常见的死法：裸调 `const result = toolImpls[tc.function.name](args)`--天气 API 一挂，整个 Agent 跟着崩。正确姿势：把工具执行包进 try/catch，**把 error.message 转成字符串作为 tool 结果回传**：

```javascript
// 健壮写法：错误也是「工具结果」的一种
let result;
try {
  result = toolImpls[tc.function.name](args);
} catch (err) {
  // 关键：不抛出去，而是把错误描述回传给模型
  result = `工具执行失败: ${err.message}`;
}
messages.push({ role: 'tool', tool_call_id: tc.id, content: String(result) });
```

模型看到 `工具执行失败: 城市名不合法` 后通常有两种反应：**换参数重试**（改调 `get_weather({"city":"北京市"})`），或连续失败几次后**放弃并如实告知用户**。两种都比「程序崩溃」好一万倍。这就是 Agent 的**自我修正（self-correction）能力**--前提是你把错误喂给它。

## 9.3 故障二：并行工具调用，一个都不能少

第 8 章我们用 `for` 循环逐个执行 tool_calls。其实模型经常**一次返回多个工具调用**--典型场景：「北京和上海哪个热？」模型会同时返回两个 `get_weather` 调用：

```json
{
  "role": "assistant", "content": null,
  "tool_calls": [
    { "id": "call_aaa", "type": "function", "function": { "name": "get_weather", "arguments": "{\"city\":\"北京\"}" } },
    { "id": "call_bbb", "type": "function", "function": { "name": "get_weather", "arguments": "{\"city\":\"上海\"}" } }
  ]
}
```

协议要求非常明确：

| 规则 | 说明 |
| :--- | :--- |
| **必须全部执行** | 少回传任何一个 tool_call_id 的结果，下次请求直接 400 |
| **每条结果独立回传** | 每个工具一条 `role:'tool'` 消息，靠 `tool_call_id` 区分 |
| **不要合并成一条** | 没有把多个结果拼成一条消息的玩法，一一对应 |

既然多个调用之间互不依赖，当然可以并行执行--和 `Promise.all` 并发请求多个接口一模一样：

```javascript
// 并行执行本轮所有工具调用
const results = await Promise.all(
  msg.tool_calls.map(async (tc) => {
    const args = JSON.parse(tc.function.arguments);
    try {
      return { id: tc.id, content: String(await toolImpls[tc.function.name](args)) };
    } catch (err) {
      return { id: tc.id, content: `工具执行失败: ${err.message}` }; // 单个失败不影响其他
    }
  })
);
// 统一回传（模型按 tool_call_id 识别结果，不依赖顺序）
for (const r of results) {
  messages.push({ role: 'tool', tool_call_id: r.id, content: r.content });
}
```

注意每个 Promise 内部**各自** try/catch：一个工具失败不能让 `Promise.all` 整体 reject，把其他成功的结果也拖下水--和并发请求接口时「单个失败不阻塞其他」是同一个道理。

## 9.4 故障三：参数校验，别信模型给的参数

模型的 `arguments` 是它**生成的字符串**，不是你校验过的输入--它会犯前端提交表单时会犯的一切错误：少字段、类型错、拼错枚举值，直接用就是 NaN 满天飞。解法是参数校验：手写校验也行，但 zod 的声明式写法和你给 React 表单写 `zodResolver` 一模一样（本系列唯一依赖，先 `npm install zod`）：

```javascript
import { z } from 'zod';

// 声明参数 schema：类型安全的第一道关卡
const argSchemas = {
  get_weather: z.object({
    city: z.string().min(1, 'city 不能为空'),
  }),
  calculate: z.object({
    expression: z.string().min(1, 'expression 不能为空'),
  }),
};

// 校验入口（完整实现见 9.7 的 executeToolCall）：
// safeParse 失败时把 error.issues 拼成 "city: city 不能为空" 这样的字段级描述回传
```

`safeParse` 的返回值是 `{ success, data | error }`，不会抛异常，正好契合「错误回传而非抛出」的主线。注意 schema 双写问题：`parameters`（JSON Schema）给模型看，zod 给运行时看，两边要同步--实际项目可用 `zod-to-json-schema` 一份生成两用。

## 9.5 故障四：AbortController 超时

`fetch` 默认可以挂非常久。Agent 循环里一旦某个请求卡死，整个循环就冻住。解法是浏览器同款的 `AbortController`：

```javascript
// 带超时的 chat 请求（完整实现见 9.7）
const controller = new AbortController();
const timer = setTimeout(() => controller.abort(), timeoutMs); // 到点主动掐断

try {
  const res = await fetch(API_URL, { /* headers / body 同前 */
    signal: controller.signal, // 关键：把「掐断权」交给 controller
  });
  return await res.json();
} finally {
  clearTimeout(timer); // 正常返回也要清掉定时器，避免积累废 timer
}
```

被 abort 时 `fetch` 会抛 `AbortError`。生产 Agent 里这一层可以加指数退避重试（1s、2s、4s），思路与前端请求库的重试中间件一致，本章简化为直接抛出。

## 9.6 故障五：幻觉工具名

模型的输出是概率采样，偶尔会调用一个**根本不存在的工具**（尤其在 system 提示词里暗示过某些能力时）。`toolImpls[name]` 取不到函数，解引用直接 TypeError。防御很简单--分发前判空，未知工具同样回传错误而不是抛异常，并且**附上可用工具清单**，模型下一轮通常会改调正确的工具（实现见 9.7 的 `executeToolCall`）。

## 9.7 完整实现：09-robust-runner.mjs

五道防线全部就位。在 08 章基础上重构，保存为 `09-robust-runner.mjs`。先装依赖：

```bash
npm install zod
```

```javascript
// 09-robust-runner.mjs -- 生产级 Agent Loop：错误回传 + 并行调用 + 参数校验 + 超时
// 运行：npm install zod && node 09-robust-runner.mjs（需环境变量 OPENAI_API_KEY）

import { z } from 'zod';

const API_URL = 'https://api.openai.com/v1/chat/completions';
const MODEL = 'gpt-4o-mini';
const MAX_ROUNDS = 8;
const TIMEOUT_MS = 30000; // 单次请求 30 秒超时

// 工具定义（给模型看的 JSON Schema）
const tools = [
  {
    type: 'function',
    function: {
      name: 'get_weather',
      description: '查询指定城市的实时天气。city 必须是完整城市名，如「北京市」「上海市」',
      parameters: {
        type: 'object',
        properties: { city: { type: 'string', description: '完整城市名，如"北京市"' } },
        required: ['city'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'calculate',
      description: '计算算术表达式的值，支持加减乘除和括号',
      parameters: {
        type: 'object',
        properties: { expression: { type: 'string', description: '算术表达式，如 "31 - 26"' } },
        required: ['expression'],
      },
    },
  },
];

// 工具实现 + zod 参数 schema（给运行时看的校验）
// 故意只认完整城市名：用来演示「模型传错参数 -> 收到错误 -> 自动修正」
const weatherDb = {
  北京市: '26度，晴',
  上海市: '31度，多云',
};

const toolImpls = {
  get_weather: ({ city }) => {
    if (!weatherDb[city]) {
      // 抛出带「修正指引」的错误，模型看到后知道该怎么改
      throw new Error(`不认识城市 "${city}"，请使用完整城市名，如：${Object.keys(weatherDb).join('、')}`);
    }
    return weatherDb[city];
  },
  calculate: ({ expression }) => {
    if (!/^[\d+\-*/().\s]+$/.test(expression)) {
      throw new Error('表达式不合法，只支持数字和加减乘除括号');
    }
    return String(Function(`"use strict"; return (${expression})`)());
  },
};

const argSchemas = {
  get_weather: z.object({
    city: z.string().min(1, 'city 不能为空'),
  }),
  calculate: z.object({
    expression: z.string().min(1, 'expression 不能为空'),
  }),
};

// 带超时的请求封装（防线四：AbortController）
/**
 * 调用 Chat API，超时自动中断
 * @param {Array} messages 消息数组
 * @returns {Promise<object>} 响应 JSON
 */
async function chat(messages) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(API_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ model: MODEL, messages, tools }),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`API ${res.status}: ${await res.text()}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

// 单个工具调用的执行器：五道防线中的三道都在这里
/**
 * 执行一次工具调用，无论成败都返回可回传的字符串（永不抛异常）
 * @param {object} tc 一条 tool_call
 * @returns {Promise<{id: string, content: string}>} 回传用的结果
 */
async function executeToolCall(tc) {
  const name = tc.function.name;

  // 防线五：幻觉工具名
  if (!toolImpls[name]) {
    return { id: tc.id, content: `未知工具 "${name}"。可用工具: ${Object.keys(toolImpls).join(', ')}` };
  }

  // JSON.parse 本身也可能炸（模型生成了非法 JSON）
  let rawArgs;
  try {
    rawArgs = JSON.parse(tc.function.arguments);
  } catch {
    return { id: tc.id, content: `arguments 不是合法 JSON: ${tc.function.arguments}` };
  }

  // 防线三：zod 参数校验
  const parsed = argSchemas[name].safeParse(rawArgs);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    return { id: tc.id, content: `参数校验失败 -> ${issues}` };
  }

  // 防线一：执行报错转错误信息（模型将据此自我修正）
  try {
    const result = await toolImpls[name](parsed.data);
    return { id: tc.id, content: String(result) };
  } catch (err) {
    return { id: tc.id, content: `工具执行失败: ${err.message}` };
  }
}

// Agent Loop 本体（08 章结构 + 五道防线）
/**
 * 运行多步任务：并行执行工具、错误回传驱动自我修正
 * @param {string} userInput 用户任务
 * @returns {Promise<string>} 最终回答
 */
async function runAgent(userInput) {
  const messages = [
    { role: 'system', content: '你是一个务实的助手。需要实时信息或精确计算必须调用工具。工具返回错误时，阅读错误信息并修正参数后重试。' },
    { role: 'user', content: userInput },
  ];

  for (let round = 1; round <= MAX_ROUNDS; round++) {
    console.log(`\n━━━ 第 ${round} 轮 ━━━`);
    const data = await chat(messages);
    const msg = data.choices[0].message;
    const finishReason = data.choices[0].finish_reason;

    if (finishReason !== 'tool_calls' || !msg.tool_calls?.length) {
      console.log(`[finish_reason=${finishReason}] 循环结束`);
      return msg.content;
    }

    messages.push(msg);

    // 防线二：并行执行本轮全部 tool_calls，单个失败不影响其他
    const results = await Promise.all(msg.tool_calls.map(executeToolCall));

    for (const r of results) {
      console.log(`[回传] ${r.id} -> ${r.content}`);
      messages.push({ role: 'tool', tool_call_id: r.id, content: r.content });
    }
  }
  return '（达到最大循环次数，强制退出）';
}

// 故意用「北京」这种简称提问，逼出一次自我修正
const apiKey = process.env.OPENAI_API_KEY;
if (!apiKey) {
  console.error('请先设置环境变量 OPENAI_API_KEY');
  process.exit(1);
}

const reply = await runAgent('查一下北京和上海现在的温度，算算两地温差。');
console.log('\n════════ 最终回答 ════════');
console.log(reply);
```

## 9.8 真实运行轨迹：看模型自我修正

任务里故意用「北京」而工具只认「北京市」，逼出一次完整的「报错 -> 修正 -> 重试」：

```
━━━ 第 1 轮 ━━━
[回传] call_aaa -> 工具执行失败: 不认识城市 "北京"，请使用完整城市名，如：北京市、上海市
[回传] call_bbb -> 工具执行失败: 不认识城市 "上海"，请使用完整城市名，如：北京市、上海市

━━━ 第 2 轮 ━━━
[回传] call_ccc -> 26度，晴
[回传] call_ddd -> 31度，多云

━━━ 第 3 轮 ━━━
[回传] call_eee -> 5

━━━ 第 4 轮 ━━━
[finish_reason=stop] 循环结束

════════ 最终回答 ════════
北京 26 度（晴），上海 31 度（多云），两地温差 5 度，上海更热。
```

逐帧解读：第 1 轮模型并行调了两个 get_weather，参数用了简称，双双失败（并行 + 错误回传两道防线生效）；第 2 轮模型读到错误里的修正指引，改用全称重试成功；第 3 轮两地温度到手，模型调 calculate 算温差（第 8 章的串行依赖）；第 4 轮汇总收工。全程**程序一次没崩**，三次工具失败全部转化为模型可读的反馈--这就是生产级 Agent 的样子。

## 常见陷阱与最佳实践

**陷阱一：catch 后吞掉错误**

> `catch (err) { return '出错了' }` --模型只知道自己错了，不知道错哪了，只能瞎重试。错误信息要具体到**字段级、带修正指引**：「city 不能为空，请传入完整城市名如北京市」。

**陷阱二：并行 tool_calls 只执行了第一个**

> `msg.tool_calls[0]` 只取第一个，剩下的 tool_call_id 没有对应结果，下一次请求直接 400。必须遍历**全部**并逐条回传。

**陷阱三：一个工具失败拖垮 Promise.all**

> 把 try/catch 写在 `Promise.all` 外面，一个 reject 全军覆没，其他工具的成功结果也丢了。catch 要写在**每个 Promise 内部**（或用 `Promise.allSettled`）。

**陷阱四：只写 zod 不写 JSON Schema 里的约束**

> zod 只约束运行时；模型**看不到** zod，它只读 `parameters` 里的 JSON Schema 和 description。两边要同步，否则模型会一直传你校验不过的参数。

**最佳实践：**

- 工具内部抛错时，error message 按「哪里错了 + 该怎么改」的格式写，模型修正成功率大幅提升
- 错误信息里带上可用选项（可用工具列表、合法城市名），比干巴巴的「无效参数」有效得多
- 给外部 API 类工具自己也加一层超时重试（指数退避），别把希望全寄托在模型的自我修正上
- 涉及写操作的工具（发邮件、下单）加 dry-run 模式或人工确认，自我修正循环里重复执行副作用很危险

## 速查表

```
故障场景              关键代码
──────────────────────────────────────────────────────────────
工具执行报错          try { result = fn(args) } catch (err) { result = `工具执行失败: ${err.message}` }
并行执行全部调用      await Promise.all(msg.tool_calls.map(executeToolCall))   ← catch 写在 map 内部
zod 参数校验          argSchemas[name].safeParse(rawArgs) -> error.issues 拼成错误信息
请求超时              new AbortController() + setTimeout(abort) + signal + finally clearTimeout
幻觉工具名            if (!toolImpls[name]) return { id, content: `未知工具... 可用: ...` }
非法 JSON 参数        try { JSON.parse(args) } catch -> 回传「arguments 不是合法 JSON」
```

## 小结

- 核心心法：**错误是回传给模型的反馈，不是抛给用户的异常**--程序永不崩，模型自我修正
- 五道防线：执行报错回传、并行调用全执行、zod 参数校验、AbortController 超时、幻觉工具名判空
- 并行 tool_calls 必须全部执行、独立回传，单个失败用 Promise 内部的 try/catch 隔离；错误信息写得越具体（带修正指引），模型重试的成功率越高

现在你的 Agent 已经「健壮」了，但每接一个新工具，都要改代码、改 tools 定义、重新部署。如果工具能像 USB 设备一样「即插即用」呢？下一章--[第 10 章：MCP 协议全景](10-MCP协议全景.md)。
