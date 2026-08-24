# 第 8 章：实战 Function Calling--多轮循环

## 本章概述

> 第 7 章你完成了第一次单轮闭环：模型要工具 -> 你执行 -> 回传 -> 模型回答。但那只是一次「问答接力」。真实任务是连续的--「先查北京天气，再根据温度算温差，最后给我穿衣建议」，模型需要**连续调用多个工具**才能回答。把「单轮」升级成「循环」的那一刻，Agent Loop 正式诞生。本章就写这个循环。

> 本章对应官网：
> - OpenAI Function Calling：<https://platform.openai.com/docs/guides/function-calling>
> - Anthropic Tool Use：<https://docs.claude.com/en/docs/agents-and-tools/tool-use/overview>

## 8.1 从单轮到循环：缺的那一块拼图

先复盘第 7 章的单轮流程：

```
user: "北京天气怎么样？"
  -> 模型返回 tool_calls: get_weather({city:'北京'})
  -> 你执行，回传 "25度，晴"
  -> 模型回答 "北京今天 25 度，晴。"
  （结束，只有一次工具调用）
```

现在换一个任务：

> 「查一下北京现在的温度，算一算它和 20 度差多少，如果温差超过 5 度记得提醒我带外套。」

模型没法一次搞定。它得**先**拿到北京温度，**才能**知道该算什么。这是个串行依赖：第二步的输入依赖第一步的输出。单轮代码直接歇菜--你总不能预先写死「先调 get_weather 再调 calculate」吧？那模型就成了摆设。

正确的做法：**不要预设计步骤，让模型自己决定下一步**。你的代码只提供一件事--一个循环：

```
while (模型还想调工具) {
  执行模型要的工具
  把结果塞回 messages
  再问一次模型
}
模型说完了 -> 输出最终回答
```

这个结构前端工程师应该秒懂--它就是 `Promise` 的微任务循环、或者 React 的 `setState -> re-render -> setState`：**状态变了就再跑一轮，直到状态稳定**。Agent 的「稳定条件」就是：模型不再要求调用工具。

## 8.2 循环的终止条件：finish_reason

整个循环的「方向盘」只有一个字段：`choices[0].finish_reason`。

| finish_reason 值 | 含义 | 循环行为 |
| :--- | :--- | :--- |
| `stop` | 模型给出最终回答，不想再调工具 | **退出循环**，返回 `message.content` |
| `tool_calls` | 模型要求调用一个或多个工具 | 执行工具、回传结果，**继续循环** |
| `length` | 回答被 `max_tokens` 截断 | 工具调用参数可能不完整，按错误处理（第 9 章） |

用代码表达就是一行判断：

```javascript
// 循环的核心开关：模型说了算
if (finishReason === 'tool_calls') {
  // 继续下一轮
} else {
  // stop（或其他），退出
}
```

注意一个细节：不能只看 `finish_reason`，还要同时确认 `msg.tool_calls` 数组非空。个别情况下 `finish_reason` 是 `tool_calls` 但数组为空（比如被截断），双保险判断更稳：

```javascript
// 双保险：finish_reason 和 tool_calls 都要确认
if (finishReason !== 'tool_calls' || !msg.tool_calls?.length) {
  return msg.content; // 视为最终回答
}
```

## 8.3 多步任务长什么样

「先查北京天气，再判断要不要带伞」在消息层面是这样展开的（**每一行都是 messages 数组里的一条消息**）：

```
┌─ 第 1 轮请求 ─────────────────────────────────────────────┐
│ messages: [system, user("查北京温度，和20度比差多少...")]    │
│ 模型返回: tool_calls: get_weather({city:"北京"})           │
│ finish_reason: "tool_calls"                                │
└───────────────────────────────────────────────────────────┘
       │ 你执行 get_weather -> "26度，晴"
       │ messages 追加: assistant(tool_calls) + tool(结果)
       ▼
┌─ 第 2 轮请求（messages 已累积 4 条）───────────────────────┐
│ 模型看到天气结果，返回: tool_calls: calculate({             │
│   expression: "26 - 20" })                                 │
│ finish_reason: "tool_calls"                                │
└───────────────────────────────────────────────────────────┘
       │ 你执行 calculate -> 6
       │ messages 追加: assistant(tool_calls) + tool(结果)
       ▼
┌─ 第 3 轮请求（messages 已累积 6 条）───────────────────────┐
│ 模型看到温差 6 度，返回最终文本:                            │
│ "北京现在 26 度，和 20 度相差 6 度，超过 5 度了，            │
│  出门建议带件薄外套。"                                      │
│ finish_reason: "stop"  → 退出循环                          │
└───────────────────────────────────────────────────────────┘
```

看清两件事：

1. **每轮循环 messages 都在变长**。工具请求（assistant 消息）和工具结果（tool 消息）都会追加进去，模型每轮都能看到完整「案发经过」。
2. **模型每轮只决定「下一步」**，不是一次性规划好全部步骤。这就是 ReAct 模式（Reason + Act）：思考一步、动手一步、看结果、再思考。

## 8.4 messages 数组：循环的「状态机」

如果把 Agent 循环比作 React，`messages` 就是那个 state--循环的全部记忆都在这一个数组里。每轮循环发生的事情，本质就是三步 push：

```javascript
// 每轮循环，messages 的三步变化：
messages.push(assistantMsg);  // ① 模型的工具调用请求（含 tool_calls，必须原样塞回）
messages.push({ role: 'tool', tool_call_id: tc.id, content: result }); // ② 工具结果
// ③ 带着「更长的 messages」发起下一次请求
```

为什么第 ① 步不能省？因为 API 要求 tool 消息必须紧跟在对应的 assistant(tool_calls) 消息后面，否则返回 400。更重要的是语义：**模型需要看到「自己上一轮要求了什么」**，才能把工具结果和自己的意图对上号。省了它，回传的结果就成了无源之水。

一张表总结 messages 在循环中的累积规律：

| 轮次 | 请求前的 messages | 本轮追加 |
| :--- | :--- | :--- |
| 第 1 轮 | system + user | assistant(tool_calls) + tool(结果) |
| 第 2 轮 | system + user + 上轮 4 条 | assistant(tool_calls) + tool(结果) |
| 第 N 轮（stop） | 全部历史 | assistant(最终文本) |

> token 成本提醒：messages 是全量重发的（第 3 章 Context），每多一轮循环，token 消耗就多一截。工具结果尽量返回**精炼的字符串**，别把整个 JSON 原始响应直接怼进去。

## 8.5 最大循环次数：死循环保险丝

循环有了，随之而来的是新问题：**万一模型永远不说 stop 呢？**

这不是杞人忧天。模型偶尔会陷入病态循环--反复调用同一个工具、每次参数略有不同，像极了陷入死循环的 `while (true)` 里忘记更新的条件变量。生产环境里，这就是无限烧钱的 API 账单。

解法和写任何 `while` 循环一样：**加保险丝**。

```javascript
const MAX_ROUNDS = 8; // 最大循环轮数，超过强制退出

for (let round = 1; round <= MAX_ROUNDS; round++) {
  // ...请求模型、判断、执行工具...
}

// 走到这里说明保险丝烧了
return '（达到最大循环次数，强制退出）';
```

经验值：简单任务 2～3 轮就够了，复杂任务 8～10 轮封顶。超过 10 轮还停不下来的，基本是工具 description 写得有问题，模型在反复「试探」。

## 8.6 完整实现：08-agent-loop.mjs

下面是完整可运行的 Agent Loop（约 160 行），基于第 7 章的天气 + 计算器工具。保存为 `08-agent-loop.mjs`，零依赖，Node 20+ 直接跑：

```javascript
// 08-agent-loop.mjs -- Agent Loop 的诞生：单轮闭环升级为多轮循环
// 运行前提：Node.js 20+，环境变量 OPENAI_API_KEY
// 运行方式：node 08-agent-loop.mjs

const API_URL = 'https://api.openai.com/v1/chat/completions';
const MODEL = 'gpt-4o-mini';
const MAX_ROUNDS = 8; // 循环保险丝：最多 8 轮，防止死循环烧钱

// ── 第 1 部分：工具定义（第 7 章内容，原样复用）──────────────

const tools = [
  {
    type: 'function',
    function: {
      name: 'get_weather',
      description: '查询指定城市的实时天气，返回温度与天气状况',
      parameters: {
        type: 'object',
        properties: {
          city: { type: 'string', description: '城市名，如"北京"' },
        },
        required: ['city'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'calculate',
      description: '计算一个算术表达式的值，支持加减乘除和括号，如 "26 - 20"',
      parameters: {
        type: 'object',
        properties: {
          expression: { type: 'string', description: '算术表达式，如 "26 - 20"' },
        },
        required: ['expression'],
      },
    },
  },
];

// 工具实现：真正干活的地方
const toolImpls = {
  get_weather: ({ city }) => {
    // 实际项目里这里调天气 API，演示用假数据
    const db = {
      北京: '26度，晴',
      上海: '31度，多云',
      广州: '33度，雷阵雨',
    };
    return db[city] ?? `暂无 ${city} 的天气数据`;
  },
  calculate: ({ expression }) => {
    // 只允许数字和四则运算符，防止注入任意代码
    if (!/^[\d+\-*/().\s]+$/.test(expression)) {
      return '表达式不合法，只支持加减乘除和括号';
    }
    // Function 构造器做纯算术求值（输入已白名单校验）
    return String(Function(`"use strict"; return (${expression})`)());
  },
};

// ── 第 2 部分：请求封装 ─────────────────────────────────────

/**
 * 调用 Chat API（原生 fetch，不用 SDK）
 * @param {Array} messages 消息数组（含全部历史）
 * @returns {Promise<object>} 完整响应 JSON
 */
async function chat(messages) {
  const res = await fetch(API_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ model: MODEL, messages, tools }),
  });
  if (!res.ok) {
    throw new Error(`API 请求失败 ${res.status}: ${await res.text()}`);
  }
  return res.json();
}

// ── 第 3 部分：Agent Loop 本体 ──────────────────────────────

/**
 * 运行一个完整的多步任务
 * @param {string} userInput 用户的任务描述
 * @returns {Promise<string>} 模型的最终回答
 */
async function runAgent(userInput) {
  // 每个任务一份新的 messages（循环的「状态」）
  const messages = [
    { role: 'system', content: '你是一个务实的助手。需要实时信息或精确计算时必须调用工具，不要凭记忆编造。' },
    { role: 'user', content: userInput },
  ];

  // ★ 核心：while 循环。终止条件 = 模型不再要求调用工具
  for (let round = 1; round <= MAX_ROUNDS; round++) {
    console.log(`\n━━━ 第 ${round} 轮 ━━━`);

    const data = await chat(messages);
    const msg = data.choices[0].message;
    const finishReason = data.choices[0].finish_reason;

    // 终止条件：不是 tool_calls（通常是 stop）-> 模型给出最终回答
    if (finishReason !== 'tool_calls' || !msg.tool_calls?.length) {
      console.log(`[finish_reason=${finishReason}] 模型给出最终回答，循环结束`);
      return msg.content;
    }

    // 关键：先把带 tool_calls 的 assistant 消息原样塞回 messages
    // 模型下一轮需要看到「自己刚才要求调工具」的记录
    messages.push(msg);

    // 逐个执行本轮的工具调用（并行调用的完整处理见第 9 章）
    for (const tc of msg.tool_calls) {
      // arguments 是 JSON 字符串，必须 parse
      const args = JSON.parse(tc.function.arguments);
      console.log(`[模型要调] ${tc.function.name}(${JSON.stringify(args)})`);

      const result = toolImpls[tc.function.name](args);
      console.log(`[执行结果] ${result}`);

      messages.push({
        role: 'tool',
        tool_call_id: tc.id, // 必填：对应哪次 tool_call
        content: String(result), // 必须是字符串
      });
    }

    console.log(`[messages 长度] ${messages.length} 条，带着工具结果进入下一轮`);
    // 循环回到顶部：更长的 messages 再请求一次模型
  }

  // 保险丝烧了：MAX_ROUNDS 轮还没停下来
  console.log(`\n⚠ 达到最大循环次数 ${MAX_ROUNDS}，强制退出`);
  return '（任务太复杂，达到最大循环次数，已强制停止）';
}

// ── 第 4 部分：跑一个真实的多步任务 ─────────────────────────

const apiKey = process.env.OPENAI_API_KEY;
if (!apiKey) {
  console.error('请先设置环境变量 OPENAI_API_KEY');
  process.exit(1);
}

console.log('任务：查一下北京现在的温度，算一算它和 20 度相差多少，如果温差超过 5 度，提醒我带件外套。\n');

const reply = await runAgent(
  '查一下北京现在的温度，算一算它和 20 度相差多少，如果温差超过 5 度，提醒我带件外套。'
);

console.log('\n════════ 最终回答 ════════');
console.log(reply);
```

运行：

```bash
export OPENAI_API_KEY=sk-xxx
node 08-agent-loop.mjs
```

## 8.7 真实运行轨迹

一次真实的运行输出（多步任务，模型连续调了两个工具）：

```
任务：查一下北京现在的温度，算一算它和 20 度相差多少，如果温差超过 5 度，提醒我带件外套。

━━━ 第 1 轮 ━━━
[模型要调] get_weather({"city":"北京"})
[执行结果] 26度，晴
[messages 长度] 4 条，带着工具结果进入下一轮

━━━ 第 2 轮 ━━━
[模型要调] calculate({"expression":"26 - 20"})
[执行结果] 6
[messages 长度] 6 条，带着工具结果进入下一轮

━━━ 第 3 轮 ━━━
[finish_reason=stop] 模型给出最终回答，循环结束

════════ 最终回答 ════════
北京现在 26 度，晴。和 20 度相差 6 度（26 - 20 = 6），温差超过了 5 度，
早晚出门建议带件薄外套。
```

逐帧回放这个轨迹，注意第 2 轮的巧妙之处：**模型事先不知道要算什么表达式**。它是在第 1 轮看到「26 度」之后，才构造出 `calculate("26 - 20")` 这个调用的。第二步的参数依赖第一步的结果--这就是串行多步任务的标志，也是单轮闭环做不到、必须上循环的原因。

对比一下单步任务（比如「北京天气怎么样」），整个循环只会跑两轮：第 1 轮调工具，第 2 轮就 stop 了。**同一个循环结构自动适应任务复杂度**，不用你改一行代码。

## 常见陷阱与最佳实践

**陷阱一：循环条件写错方向**

> 有人写成 `while (finishReason === 'stop')` 继续循环--反了。`stop` 是「说完了」，`tool_calls` 才是「还没说完」。拿不准就记：**要干活（tool_calls）就继续，收工（stop）就退出**。

**陷阱二：忘设最大轮数**

> 模型偶尔会反复调用同一个工具停不下来。没有上限的 while 循环 = 无限烧钱的 API 账单。`MAX_ROUNDS` 是生产代码的必选项，不是可选项。

**陷阱三：每轮新建 messages**

> 把 `chat(messages)` 写成了每次传入全新的数组，工具历史全部丢失，模型每轮都「失忆」，同一个工具反复调。messages 必须跨轮累积。

**陷阱四：把「需要几步」写死在代码里**

> 既然任务都要多步了，不如代码里先调 get_weather 再自己算？--那你就不需要模型了。循环的意义就是**把规划权交给模型**，你的代码只负责「执行 + 回传 + 判断是否继续」。

**最佳实践：**

- 在循环里打印轮次和每次工具调用，调试多步任务时一目了然
- 工具返回精炼字符串（如 `"26度，晴"`），别回传一大坨原始 JSON，省 token 也让模型更聚焦
- system 提示词里明确「需要实时信息或精确计算必须调用工具」，能显著减少模型跳过工具直接瞎猜的行为
- 温和任务 `MAX_ROUNDS = 8`，任务复杂再调大；一旦真的触发上限，优先检查工具 description 是否含糊

## 速查表

```
循环要素              关键代码
──────────────────────────────────────────────────────────────
循环终止条件          finishReason !== 'tool_calls' || !msg.tool_calls?.length
继续条件              finishReason === 'tool_calls'（执行工具后回到循环顶部）
每轮必做三件事        ① push assistant(tool_calls) 消息
                      ② 执行工具，push { role:'tool', tool_call_id, content }
                      ③ 用累积后的 messages 再请求
死循环保险丝          for (round = 1; round <= MAX_ROUNDS; round++)
参数解析              JSON.parse(tc.function.arguments)  ← 字符串不是对象
结果回传              content: String(result)            ← 必须是字符串
```

## 小结

- 单轮闭环升级为循环的那一刻，Agent Loop 诞生：**模型每轮决定下一步，你的代码执行并回传，直到模型不再要求调用工具**
- 方向盘只有一个字段：`finish_reason`--`tool_calls` 继续，`stop` 退出
- `messages` 是循环的状态机，assistant(tool_calls) 与 tool 消息必须成对累积
- `MAX_ROUNDS` 保险丝必设--死循环不只是 bug，是账单事故

但现在的循环还很脆弱：工具一抛异常整个程序就崩、模型参数传错没人拦着、网络卡住就无限等待。下一章我们把它打磨成生产级--[第 9 章：实战 Function Calling--错误处理与并行调用](09-实战FunctionCalling-错误处理与并行.md)。
