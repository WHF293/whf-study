# 第 9 章：流式输出与 SSE 解析（扩展篇）

## 本章概述

> 前八章构成了完整闭环：从原生 `fetch` 发请求、拼人设、维护历史、调工具，一路到向量检索、长期记忆、整合案例、封装 SDK。但有一个能力始终没碰--**流式输出**。第 1 章开头我们说过要揭开「流式输出的字节流长什么样」，第 7 章 7.6 又把它列进了「待扩展方向」。本章就来补上这块拼图。
>
> 流式的本质，是把「等模型整段说完再一次性返回」变成「边生成边往外吐」。用户体验上，这是 ChatGPT 逐字蹦字的来源；工程上，这意味着响应不再是 `application/json` 的一个对象，而是一条 `text/event-stream` 的字节河流。你要做的，就是**从这条河里一瓢一瓢舀出增量文本**。
>
> 本章是基础八章之外的**扩展专题**，不依赖第 5-7 章的进阶内容，但会复用第 1 章的 `chat()` 请求拼装、第 4 章的 agent 循环、第 8 章的 SDK 封装。如果你只读前四章就跳过来，完全跟得上。

## 9.1 为什么需要流式：别让用户干等

非流式（前八章的写法）有一个体验硬伤：**首字等待时间（TTFT，Time To First Token）等于总生成时间**。模型生成 500 字要 8 秒，用户就对着空白屏幕干等 8 秒，然后「啪」一下整段糊脸上。

流式把这 8 秒摊平了：模型生成第一个 token（约 0.3 秒）就立刻推给你，你立刻渲染出来，后续 token 边生成边追加。用户感知上「模型在思考、在说话」，而不是「模型卡死了」。

| 维度       | 非流式（`stream: false`）      | 流式（`stream: true`）              |
| :--------- | :----------------------------- | :---------------------------------- |
| 首字时间   | = 总生成时间                   | ≈ 首 token 时间（通常 < 1s）        |
| 响应类型   | `application/json`，一个对象   | `text/event-stream`，一条字节流     |
| 拿数据方式 | `await res.json()`             | 逐块读 `res.body`                   |
| 截断风险   | 长输出可能超时/被 `max_tokens` 截 | 边收边用，即使中途断开也有部分结果 |
| 实现复杂度 | 低（一个 `await`）             | 高（要解析 SSE、拼接增量）          |

> **前端类比**：浏览器里 `fetch` 大文件流式读取你也许写过--`res.body.getReader()` 配合 `ReadableStream` 一边下一边渲染进度条。这里的 `res.body` 是**同一个 Web Streams API**，Node 18+ 全局可用。区别只是：大文件流读的是字节段，LLM 流读的是一个个 JSON 小包（SSE 事件）。

## 9.2 一行参数引发的变化：`stream: true`

开启流式只需在请求体加一个字段：

```javascript
const body = {
  model: 'gpt-4o-mini',
  messages: [{ role: 'user', content: '讲个短笑话' }],
  stream: true, // ← 就这一行，世界变了
};
```

但这一行让响应**彻底变了样**。对比同一个端点的两种响应：

```
非流式（stream: false）              流式（stream: true）
─────────────────────────────────────────────────────────────
HTTP 200                              HTTP 200
Content-Type: application/json        Content-Type: text/event-stream

{                                     data: {"choices":[{"delta":{"role":"assistant","content":""}}]}
  "id": "...",                        
  "choices": [{                       data: {"choices":[{"delta":{"content":"为什么"}}]}
    "message": {                      
      "role": "assistant",            data: {"choices":[{"delta":{"content":"程序员"}}]}
      "content": "为什么程序员..."    
    },                                data: {"choices":[{"delta":{"content":"..."}}]}
    "finish_reason": "stop"           
  }]                                  data: [DONE]
}
```

**核心认知**：流式下，`await res.json()` 直接报废--响应不是单个 JSON，而是无数个 `data: {...}` 拼成的文本流。你必须改用 `res.body` 逐块读取。这是从非流式切到流式最大的心智转换。

> **对比 SDK**：官方 `openai` SDK 里 `create({ stream: true })` 返回一个 `Stream<ChatCompletionChunk>`，你可以 `for await (const chunk of stream)` 直接迭代。它内部做的事，正是本章要手写的：读 `res.body`、切 SSE、parse JSON、吐 chunk。理解了手写版，你才知道 SDK 那个 `for await` 背后每一步在干嘛。

## 9.3 SSE 协议速览：流的「信封」

OpenAI 的流式响应用的是 **SSE（Server-Sent Events）** 协议。它极简，只有三条规则：

1. 每个事件是一行 `data: <负载>`（注意 `data:` 后有个空格）。
2. 事件之间用**空行**（`\n\n`）分隔。
3. 流结束时发一个 `data: [DONE]`。

一个真实的流片段（每个 `data:` 是一个 chunk）：

```
data: {"id":"chatcmpl-9x","object":"chat.completion.chunk","choices":[{"index":0,"delta":{"role":"assistant","content":""},"finish_reason":null}]}

data: {"id":"chatcmpl-9x","choices":[{"index":0,"delta":{"content":"为"},"finish_reason":null}]}

data: {"id":"chatcmpl-9x","choices":[{"index":0,"delta":{"content":"什么"},"finish_reason":null}]}

data: {"id":"chatcmpl-9x","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}

data: [DONE]
```

逐字段拆解一个 chunk：

| 字段                          | 含义                                          |
| :---------------------------- | :-------------------------------------------- |
| `object`                      | `"chat.completion.chunk"`，标识这是个流式分片 |
| `choices[0].delta`            | **增量**--这次新吐的内容（区别于非流式的 `message`） |
| `delta.role`                  | 仅首个 chunk 出现，声明角色是 `assistant`     |
| `delta.content`               | 增量文本碎片，如 `"为"`、`"什么"`             |
| `choices[0].finish_reason`    | 生成中为 `null`，最后一个有效 chunk 变 `"stop"` |
| `[DONE]`                      | 流结束标记（不是 JSON，是纯文本）             |

> **`delta` vs `message`**：非流式响应里是 `message`（完整消息），流式里是 `delta`（增量差分）。名字不同，含义不同--这是两套响应结构最容易混淆的点。`delta.content` 不是「完整内容」，是「这一小段新增的内容」，必须**累加**才得到完整回复。

## 9.4 读取字节流：`res.body` 与 ReadableStream

流式响应不能再 `res.json()`，要改读 `res.body`。它是一个 **Web ReadableStream**（`stream/web` 标准，Node 18+ 全局可用），用 `getReader()` 拿到 reader，循环 `read()` 直到 `done`：

```javascript
const res = await fetch(BASE_URL, {
  method: 'POST',
  headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ model: 'gpt-4o-mini', messages, stream: true }),
});

const reader = res.body.getReader();
const decoder = new TextDecoder(); // Uint8Array -> 字符串

while (true) {
  const { done, value } = await reader.read();
  if (done) break;
  const text = decoder.decode(value); // 这一坨字节解成字符串
  console.log('收到一块:', text);    // 注意:边界不保证是完整事件!
}
```

**最关键的坑**：`reader.read()` 返回的 `value`（一个 `Uint8Array`）边界是**网络传输层决定的，跟 SSE 事件边界毫无关系**。一次 `read()` 可能拿到：

- 半个事件（`data: {"choices":[{"delta":{"conte`）
- 一个完整事件 + 下个事件的开头
- 三个完整事件

你不能假设「一次 `read` = 一个 `data:`」。所以下一步要用**缓冲区**把跨 chunk 的内容粘起来，按 `\n\n` 切出完整事件。

> **为什么用 `TextDecoder`**：`res.body` 吐的是字节（`Uint8Array`），不是字符串。中文字符在 UTF-8 下可能跨字节边界（一个汉字 3 字节，可能被切到两次 `read` 里）。`decoder.decode(value, { stream: true })` 的 `stream: true` 选项让 decoder **保留未完成的多字节序列**到下次调用，避免中文被切成乱码。这个选项流式场景必加。

## 9.5 缓冲区切分：把字节流还原成事件

核心算法：维护一个 `buffer` 字符串，每次 `read` 到新数据就 append 进去；然后看 buffer 里有没有 `\n\n`（事件分隔符），有的话把 `\n\n` 之前的部分切出来当一个完整事件处理，剩下的留在 buffer 等下次。

```javascript
let buffer = '';

while (true) {
  const { done, value } = await reader.read();
  if (done) break;

  buffer += decoder.decode(value, { stream: true });

  // 只要 buffer 里还有完整事件(含 \n\n 分隔),就逐个切出来处理
  let sep;
  while ((sep = buffer.indexOf('\n\n')) >= 0) {
    const rawEvent = buffer.slice(0, sep);  // 一个完整的 SSE 事件块
    buffer = buffer.slice(sep + 2);         // 剩下的留给下一轮

    handleEvent(rawEvent);                  // 处理这个事件
  }
}
```

切出来的 `rawEvent` 形如 `data: {"choices":...}`（可能多行，但 OpenAI 只用 `data:` 行）。提取负载：

```javascript
// 从一个 SSE 事件块里提取 data: 后的负载字符串;非 data 行返回 null
function parseSSEEvent(rawEvent) {
  for (const line of rawEvent.split('\n')) {
    if (line.startsWith('data:')) {
      return line.slice(5).trim(); // 去掉 "data:" 和首尾空白
    }
  }
  return null;
}
```

> **为什么用 `indexOf('\n\n')` 循环而不是 `split`**：`split('\n\n')` 会把所有片段一次性切开，但**最后一段可能是不完整的事件**（等下次 `read` 才补全）。用 `indexOf` 找分隔符，只处理「分隔符之前」的完整部分，剩余的留在 buffer，这正是流式切分的标准姿势。

## 9.6 增量拼接：`delta.content`

有了完整事件，就能 `JSON.parse` 拿到 chunk，取 `delta.content` 累加。把 9.4-9.5 串起来，第一次能跑的流式打印：

```javascript
// 09-hello-stream.mjs -- 最小流式:逐字打印模型回复
const apiKey = process.env.OPENAI_API_KEY;
if (!apiKey) { console.error('请先设置 OPENAI_API_KEY'); process.exit(1); }

const res = await fetch('https://api.openai.com/v1/chat/completions', {
  method: 'POST',
  headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({
    model: 'gpt-4o-mini',
    messages: [{ role: 'user', content: '用一句话介绍甘露寺蜜璃' }],
    stream: true,
  }),
});

if (!res.ok) { // 坑:流式下 HTTP 错误仍是 JSON,不是 SSE!先查状态
  const err = await res.json().catch(() => ({}));
  throw new Error(`OpenAI ${res.status}: ${err.error?.message ?? res.statusText}`);
}

const reader = res.body.getReader();
const decoder = new TextDecoder();
let buffer = '';
let full = ''; // 累积完整回复

while (true) {
  const { done, value } = await reader.read();
  if (done) break;

  buffer += decoder.decode(value, { stream: true });

  let sep;
  while ((sep = buffer.indexOf('\n\n')) >= 0) {
    const rawEvent = buffer.slice(0, sep);
    buffer = buffer.slice(sep + 2);

    const data = parseSSEEvent(rawEvent);
    if (!data) continue;
    if (data === '[DONE]') break; // 流结束

    const chunk = JSON.parse(data);
    const piece = chunk.choices?.[0]?.delta?.content;
    if (piece) {
      process.stdout.write(piece); // 立刻打印增量(不换行)
      full += piece;               // 同时累积完整文本
    }
  }
}

console.log('\n--- 完整回复 ---');
console.log(full);
```

运行 `node 09-hello-stream.mjs`，你会看到文字**一个词一个词蹦出来**，而不是等 3 秒后整段出现。这就是流式的魔力。

## 9.7 封装 `chatStream()`：async generator

每次都写 `getReader` + buffer 切分太啰嗦。封成 **async generator**（异步生成器），调用方 `for await` 消费增量，干净利落：

```javascript
// chatStream.mjs -- 流式请求底层:逐块解析 SSE,yield 增量文本
const BASE_URL = 'https://api.openai.com/v1/chat/completions';

/**
 * 流式调用 OpenAI Chat Completions(底层,逐块 yield)
 * @param {Array} messages - 消息列表
 * @param {object} [extra] - 额外参数(tools、stream_options 等)
 * @returns {AsyncGenerator<object>} 逐个 yield 解析后的 chunk 对象
 */
export async function* streamChunks(messages, extra = {}) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error('缺少环境变量 OPENAI_API_KEY');

  const res = await fetch(BASE_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'gpt-4o-mini', messages, stream: true, ...extra }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(`OpenAI ${res.status}: ${err.error?.message ?? res.statusText}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });

    let sep;
    while ((sep = buffer.indexOf('\n\n')) >= 0) {
      const data = parseSSEEvent(buffer.slice(0, sep));
      buffer = buffer.slice(sep + 2);
      if (!data || data === '[DONE]') continue;
      yield JSON.parse(data); // 把整个 chunk 对象交给调用方
    }
  }
}

/** 从 SSE 事件块提取 data: 负载 */
function parseSSEEvent(rawEvent) {
  for (const line of rawEvent.split('\n')) {
    if (line.startsWith('data:')) return line.slice(5).trim();
  }
  return null;
}

/**
 * 便捷版:只 yield 增量文本(delta.content)
 * @returns {AsyncGenerator<string>}
 */
export async function* chatStream(messages, extra = {}) {
  for await (const chunk of streamChunks(messages, extra)) {
    const piece = chunk.choices?.[0]?.delta?.content;
    if (piece) yield piece;
  }
}
```

调用方一行消费：

```javascript
import { chatStream } from './chatStream.mjs';

process.stdout.write('蜜璃: ');
for await (const piece of chatStream([{ role: 'user', content: '讲个短笑话' }])) {
  process.stdout.write(piece); // 逐块打印
}
```

> **为什么用 async generator**：它天生就是「懒求值 + 可中断 + 异步序列」的模型，完美匹配流式。调用方 `for await` 每次拿一个增量，可以随时 `break` 提前结束（generator 自动清理）。这比回调函数（`onChunk(cb)`）或事件Emitter 都干净。官方 SDK 的 `stream: true` 也返回可 `for await` 的对象，设计思路一致。
>
> **函数签名设计**：底层 `streamChunks` yield 整个 chunk（含 `delta`/`finish_reason`/`usage`），便捷版 `chatStream` 只 yield 文本。前者给需要工具调用、token 统计的场景（9.8-9.10），后者给「只想逐字打印」的简单场景。一个底层一个便捷，和第 1 章 `chat()` 的分层思路一致。

## 9.8 流式工具调用：分片 `arguments` 的拼接

这是流式最绕的部分。非流式（第 4 章）里，工具调用的 `arguments` 是**一次性给全**的：

```json
"tool_calls": [{ "id": "call_abc", "function": { "name": "get_weather", "arguments": "{\"city\":\"北京\"}" } }]
```

流式下，`arguments` 被切成**碎片**逐块到达，每个 chunk 只给一小段：

```
data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_abc","type":"function","function":{"name":"get_weather","arguments":""}}]}}]}

data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{\"ci"}}]}}]}

data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"ty\":\""}}]}}]}

data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"北京\"}"}}]}}]}
```

注意三个特征：

1. **首个 chunk** 带 `id`、`function.name`，`arguments` 为空串。
2. **后续 chunk** 只有 `function.arguments` 的碎片，**没有** `id`、`name`。
3. 每个 `tool_calls` 元素带 `index`（`0`、`1`...），用来标识「这是第几个工具调用」--因为一次回复可能并发调多个工具，碎片要按 `index` 归类拼接。

所以你必须维护一个「按 index 分槽」的累加器：

```javascript
// 流式工具调用累加器:按 index 分槽,拼接分片 arguments
const slots = {}; // index -> { id, name, arguments }

function accumulateToolCalls(delta, slots) {
  if (!delta?.tool_calls) return;
  for (const tc of delta.tool_calls) {
    // 用 index 开槽(首次出现),后续碎片往同一个槽里塞
    const slot = slots[tc.index] ??= { id: '', name: '', arguments: '' };
    if (tc.id) slot.id = tc.id;                                 // 仅首个 chunk 有
    if (tc.function?.name) slot.name = tc.function.name;        // 仅首个 chunk 有
    if (tc.function?.arguments) slot.arguments += tc.function.arguments; // 碎片累加!
  }
}

// 流结束后,把槽转成完整的 tool_calls 数组:
// Object.keys(slots).sort((a, b) => a - b)
//   .map(i => ({ id: slots[i].id, type: 'function',
//                function: { name: slots[i].name, arguments: slots[i].arguments } }))
// 此时 slots[i].arguments 已是完整 JSON 字符串,可 JSON.parse 得参数
```

> **对比非流式（第 4 章）**：非流式 `tc.function.arguments` 直接就是完整字符串，`JSON.parse` 即可。流式必须先按 `index` 累加碎片，等流结束才能 `parse`。这是流式工具调用唯一的额外复杂度，记住「**碎片按 index 拼，拼完再 parse**」即可。
>
> **为什么有 `index`**：模型可能一次回复里调多个工具（如「北京和上海天气」要调两次 `get_weather`）。两个工具的 `arguments` 碎片会**交错**到达，靠 `index` 区分哪个碎片属于哪个调用。不按 index 归类，两个调用的参数就搅成一锅粥了。

## 9.9 流式 + Agent 循环：边收边打印

把流式接到第 4 章的 agent 循环：每轮请求用 `streamChunks` 流式接收，边收边打印 content、边累加 tool_calls；流结束后看 `finish_reason`，要调工具就执行回传再循环，否则收工。

```javascript
// 09-agent-stream.mjs -- 流式 agent:边收边打印 + 工具调用循环
import { streamChunks } from './chatStream.mjs';
import { tools, runTool } from './tools.mjs'; // 第 4 章的工具定义

// 按 index 累加流式工具调用(见 9.8)
function accumulateToolCalls(delta, slots) {
  if (!delta?.tool_calls) return;
  for (const tc of delta.tool_calls) {
    const slot = slots[tc.index] ??= { id: '', name: '', arguments: '' };
    if (tc.id) slot.id = tc.id;
    if (tc.function?.name) slot.name = tc.function.name;
    if (tc.function?.arguments) slot.arguments += tc.function.arguments;
  }
}

async function runAgentStream(messages) {
  for (let i = 0; i < 10; i++) {
    let content = '';
    let finishReason = null;
    const slots = {};

    process.stdout.write('蜜璃: ');
    // 流式接收这一轮的响应
    for await (const chunk of streamChunks(messages, { tools })) {
      const choice = chunk.choices?.[0];
      if (!choice) continue;
      const { delta, finish_reason } = choice;

      if (finish_reason) finishReason = finish_reason; // 最后一个 chunk 才有

      if (delta?.content) {
        process.stdout.write(delta.content); // 增量文本:边收边打印
        content += delta.content;
      }
      accumulateToolCalls(delta, slots); // 工具调用碎片:静默累加
    }
    process.stdout.write('\n');

    // 流结束,判断要不要调工具
    if (finishReason !== 'tool_calls') {
      messages.push({ role: 'assistant', content }); // 记完整回复
      return content;
    }

    // 有工具调用:把累加的碎片拼成完整 assistant 消息,塞回 messages
    const toolCalls = Object.keys(slots)
      .sort((a, b) => a - b)
      .map(i => ({
        id: slots[i].id,
        type: 'function',
        function: { name: slots[i].name, arguments: slots[i].arguments },
      }));
    messages.push({ role: 'assistant', content: null, tool_calls: toolCalls });

    // 逐个执行工具,结果作为 tool 消息回传(第 4 章)
    for (const tc of toolCalls) {
      const args = JSON.parse(tc.function.arguments); // 拼完才能 parse
      const result = runTool(tc.function.name, args);
      console.log(`  [调用工具] ${tc.function.name}(${JSON.stringify(args)}) = ${result}`);
      messages.push({ role: 'tool', tool_call_id: tc.id, content: String(result) });
    }
    // 带工具结果回到循环顶部,再次流式请求
  }
  return '（达到最大循环次数）';
}
```

和非流式 `runAgent`（第 4 章）对比，结构几乎一样，三处不同：

| 环节           | 非流式（第 4 章）                | 流式（本章）                              |
| :------------- | :------------------------------- | :---------------------------------------- |
| 接收响应       | `await chat()` 一次拿全量        | `for await (streamChunks)` 逐块收          |
| content 处理   | 直接读 `msg.content`             | 边收 `delta.content` 边打印 + 累加        |
| tool_calls     | `msg.tool_calls` 一次性完整      | 按 `index` 累加分片，流结束才拼完整        |
| finish_reason  | `data.choices[0].finish_reason`  | 最后一个 chunk 的 `finish_reason`          |

> **关键**：`finish_reason` 只在**最后一个 chunk** 出现，前面全是 `null`。所以循环里用 `if (finish_reason) finishReason = finish_reason` 不断覆盖，流结束时拿到的就是最终值。别在循环里看到 `null` 就以为没结束。

## 9.10 拿到 token 用量：`stream_options.include_usage`

非流式响应里有 `usage`（token 统计），但**默认流式不返回 usage**--因为用量要等全部生成完才知道，而流式是边吐边发。OpenAI 的解法是加一个参数：

```javascript
const extra = {
  stream: true,
  stream_options: { include_usage: true }, // ← 让最后一个 chunk 带 usage
};
```

开启后，流会在 `[DONE]` 之前多发一个 chunk，它的 `choices` 是空数组，`usage` 字段有值：

```json
data: {"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":28,"total_tokens":40}}
data: [DONE]
```

取用时要小心 `choices` 可能为空：

```javascript
for await (const chunk of streamChunks(messages, { stream_options: { include_usage: true } })) {
  if (chunk.usage) {
    console.log(`本次消耗 ${chunk.usage.total_tokens} tokens`);
  }
  // ... 正常处理 delta
}
```

> 没加 `include_usage` 时，流式算不了成本。做成本监控、按 token 计费的场景别忘了开。

## 9.11 中断与错误：流式下的两个坑

**坑 1：HTTP 错误仍是 JSON，不是 SSE。** 很多人以为「流式响应=永远走 `res.body`」，于是一上来就 `getReader()`。但 401（Key 错）、429（限流）、500（服务异常）时，OpenAI 返回的**还是普通 JSON 错误对象**，不是 SSE 流。直接读 `res.body` 会拿到一段 JSON 字节，`getReader` 解析就乱了。**必须先 `if (!res.ok)` 检查**，和第 1 章一样：

```javascript
const res = await fetch(url, { ... });
if (!res.ok) {
  // 流式下错误响应仍是 JSON: { error: { message, type, code } }
  const err = await res.json().catch(() => ({}));
  throw new Error(`OpenAI ${res.status}: ${err.error?.message ?? res.statusText}`);
}
// 确认 ok 了,才去读 res.body
const reader = res.body.getReader();
```

**坑 2：中途取消用 `AbortController`。** 流式可能要几十秒，用户中途想停（按了 Ctrl+C、关了页面）。用 `AbortController` 中断：

```javascript
const controller = new AbortController();
setTimeout(() => controller.abort(), 60_000); // 60s 超时

const res = await fetch(url, { ..., signal: controller.signal });
// ... reader.read() 循环中,abort() 会让 read() 抛 AbortError
```

`abort()` 后，正在阻塞的 `reader.read()` 会 reject 一个 `AbortError`。要 catch 它，区分「主动取消」和「真出错」：

```javascript
try {
  for await (const chunk of streamChunks(messages, { /*...*/ })) {
    // ...
  }
} catch (e) {
  if (e.name === 'AbortError') {
    console.log('（已取消）'); // 主动中断,不算错误
  } else {
    throw e; // 真错误(网络断开、解析失败等)
  }
}
```

> 第 8 章的 SDK 用 `AbortController` 做超时，这里同一个机制还能做「用户主动取消」。流式场景下 `signal` 几乎是必传的--没有它，一个卡住的流会让请求永远挂着。

## 9.12 SDK 层封装：给 `MlOpenAI` 加 stream

最后把流式收进第 8 章的 SDK。官方 SDK 里 `create({ stream: true })` 返回 `Stream<ChatCompletionChunk>`，我们对齐：加一个返回 async generator 的方法。

先补一个 chunk 类型（加进 `types.ts`）：

```typescript
// types.ts(续)-- 流式分片类型
export interface ChatCompletionChunk {
  id: string;
  object: 'chat.completion.chunk';
  choices: {
    index: number;
    delta: {
      role?: Role;
      content?: string;
      tool_calls?: {
        index: number;            // 第几个工具调用(流式拼接靠它)
        id?: string;              // 仅首个 chunk 有
        function?: { name?: string; arguments?: string };
      }[];
    };
    finish_reason: FinishReason | null; // 生成中为 null
  }[];
  usage?: Usage; // 仅 stream_options.include_usage 时,末尾 chunk 有
}
```

在 `MlOpenAI` 类上加流式方法（直接方法,避开 generator 的 `this` 绑定坑）：

```typescript
// client.ts(续)-- 流式封装
export class MlOpenAI {
  // ... 第 8 章的 constructor / request / chat / runAgent 不变

  /**
   * 流式对话:逐块 yield chunk,对齐官方 create({ stream: true })
   * 用法: for await (const chunk of client.streamChat({ messages })) { ... }
   */
  async *streamChat(params: {
    messages: Message[];
    tools?: Tool[];
    model?: string;
    includeUsage?: boolean;
  }): AsyncGenerator<ChatCompletionChunk> {
    const controller = new AbortController();
    const res = await fetch(`${this.baseURL}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: params.model ?? this.model,
        messages: params.messages,
        tools: params.tools,
        stream: true,
        ...(params.includeUsage
          ? { stream_options: { include_usage: true } }
          : {}),
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({} as { error?: { message?: string } }));
      throw new ApiError(res.status, err.error?.message ?? res.statusText);
    }

    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let sep;
      while ((sep = buffer.indexOf('\n\n')) >= 0) {
        const data = parseData(buffer.slice(0, sep));
        buffer = buffer.slice(sep + 2);
        if (!data || data === '[DONE]') continue;
        yield JSON.parse(data) as ChatCompletionChunk;
      }
    }
  }
}

function parseData(rawEvent: string): string | null {
  for (const line of rawEvent.split('\n')) {
    if (line.startsWith('data:')) return line.slice(5).trim();
  }
  return null;
}
```

调用方拿到类型化的 chunk，IDE 自动提示 `chunk.choices[0].delta.content`：

```typescript
// 流式消费示例
process.stdout.write('蜜璃: ');
for await (const chunk of client.streamChat({
  messages: [{ role: 'user', content: '讲个短笑话' }],
})) {
  const piece = chunk.choices[0]?.delta?.content;
  if (piece) process.stdout.write(piece);
}
```

> **为什么用直接方法 `streamChat` 而不挂到 `chat.completions.stream`**：generator 函数**不能用箭头函数**写，而第 8 章的 `chat.completions.create` 是箭头（靠箭头捕获外层 `this` 指向实例）。generator 用普通 `function*` 写，`this` 在调用时才绑定，挂到嵌套对象上会丢 `this`（指向 `completions` 而非实例），访问不到 `this.baseURL`/`this.apiKey`。所以要么用直接方法（本节做法），要么在 `constructor` 里 `this.chat.completions.stream = this._stream.bind(this)` 显式绑定。直接方法更简单，类型也更清晰。
>
> **对比官方**：`openai` SDK 的 `create({ stream: true })` 内部干的就是这几行--读 `res.body`、切 SSE、parse、yield。你现在自己实现了等价物，还多了类型提示。

## 常见陷阱与最佳实践

- **流式下忘了 `if (!res.ok)`**：以为流式就 `getReader` 走起，结果 401/429 时 `res.body` 是段 JSON 字节，解析全乱。**先查状态码，ok 了再读 body**。
- **不切缓冲区直接 `JSON.parse`**：把一次 `read` 的内容直接 `JSON.parse`，遇到半个事件就崩。必须用 buffer 按 `\n\n` 切出完整事件再 parse。
- **`decode` 不加 `{ stream: true }`**：中文等多字节字符跨 chunk 时被切成乱码。流式解码必加此选项。
- **`delta.content` 当完整内容**：直接把 `delta.content` 当最终回复存--它只是增量碎片。要累加 `full += piece` 才是完整文本。
- **流式工具调用不按 `index` 拼**：多个工具的 `arguments` 碎片交错到达，不按 `index` 归类就搅混了。且碎片**拼完才能 `JSON.parse`**，半截 JSON parse 必报错。
- **`finish_reason` 取太早**：循环里第一个看到 `null` 就 break--但生成中全是 `null`。要等流结束，最后一个 chunk 的 `finish_reason` 才是有效值（`stop`/`tool_calls`/`length`）。
- **忘了 `stream_options.include_usage`**：默认流式无 `usage`，做成本监控时拿不到 token 数。需要就显式开启。
- **不传 `signal`**：流式可能挂几十秒，没有 `AbortController` 用户没法中途取消，请求永远挂着。流式场景 `signal` 几乎必传。
- **`AbortError` 当真错误抛**：用户主动取消触发的 `AbortError` 应静默处理，别当成故障报错重试。

## 速查表

```
任务                         关键代码
──────────────────────────────────────────────────────────────
开启流式                     body 里加 stream: true
响应类型                     text/event-stream(不再是 JSON)
读字节流                     const reader = res.body.getReader()
解码                         new TextDecoder(); decode(value, { stream: true })
切事件                       buffer.indexOf('\n\n') 循环切分
提取负载                     line.startsWith('data:') -> slice(5).trim()
流结束标记                   data: [DONE]
取增量文本                   chunk.choices[0].delta.content(要累加)
取结束原因                   最后一个 chunk 的 choices[0].finish_reason
封装 async generator         async function* streamChunks() { yield chunk }
流式工具调用                 按 delta.tool_calls[i].index 累加分片 arguments
拿 token 用量                stream_options: { include_usage: true }
中途取消                     AbortController + signal; catch AbortError
SDK 流式                     async *streamChat() -> AsyncGenerator<Chunk>
```

## 小结

- 流式 = 请求加 `stream: true`，响应从单个 JSON 变成 SSE 字节流（`text/event-stream`）。
- 三步读流：`res.body.getReader()` 读字节 → `TextDecoder` 解码 + buffer 按 `\n\n` 切事件 → `JSON.parse` 取 `delta.content` 累加。
- 流式工具调用：`arguments` 是碎片，按 `index` 累加，拼完才能 `JSON.parse`；`finish_reason` 只在最后一个 chunk 出现。
- 封装成 async generator（`streamChunks`/`chatStream`），调用方 `for await` 消费，干净且可中断。
- 错误处理两个坑：HTTP 错误仍是 JSON 要先查 `res.ok`；中途取消用 `AbortController` 并 catch `AbortError`。
- SDK 层加 `streamChat()` 返回 `AsyncGenerator<ChatCompletionChunk>`，对齐官方 `create({ stream: true })`。

> 基础八章的闭环在第 8 章已经合上，本章补上的流式，是 ChatGPT 那种「逐字蹦字」体验的底层真相。现在你既能用非流式 `chat()` 一次拿全量，也能用 `chatStream()` 边收边吐，还知道流式下工具调用、用量、中断各自怎么处理。呐呐，从「揭开 SDK 黑盒」到「亲手把流式也实现一遍」，这套底层心智算是真正补全啦～诶嘿嘿~ 🌸

回到 [目录索引](/node-llm/00-目录索引) ｜ 上一篇 [第 8 章：封装为简易版SDK](/node-llm/08-封装为简易版SDK)。

## 附录：完整源码

> 以下两个文件与第 1 章 `chat.mjs`、第 4 章 `tools.mjs` 放同一目录即可运行。`chatStream.mjs` 是流式底层（替代/补充非流式 `chat()`），`agent-stream.mjs` 是流式版 agent（第 4 章 `agent.mjs` 的流式升级）。

**`chatStream.mjs`**--流式请求底层：

```javascript
// chatStream.mjs -- 流式请求:逐块解析 SSE(第 9 章)
// 零依赖:Node 18+ 全局 fetch + Web Streams API
const BASE_URL = 'https://api.openai.com/v1/chat/completions';

/**
 * 流式调用 OpenAI Chat Completions(底层,逐块 yield chunk 对象)
 * @param {Array} messages - 消息列表
 * @param {object} [extra] - 额外参数(tools、stream_options 等)
 * @returns {AsyncGenerator<object>} 逐个 yield 解析后的 chunk
 */
export async function* streamChunks(messages, extra = {}) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error('缺少环境变量 OPENAI_API_KEY');

  const res = await fetch(BASE_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'gpt-4o-mini', messages, stream: true, ...extra }),
  });

  // 坑:流式下 HTTP 错误仍是 JSON,不是 SSE!必须先查 res.ok
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(`OpenAI ${res.status}: ${err.error?.message ?? res.statusText}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = ''; // 跨 chunk 的未完成事件缓冲区

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true }); // stream:true 防中文截断

    // 按 \n\n 切出完整 SSE 事件
    let sep;
    while ((sep = buffer.indexOf('\n\n')) >= 0) {
      const data = parseData(buffer.slice(0, sep));
      buffer = buffer.slice(sep + 2);
      if (!data || data === '[DONE]') continue; // 跳过空行/结束标记
      yield JSON.parse(data);
    }
  }
}

/** 便捷版:只 yield 增量文本(delta.content) */
export async function* chatStream(messages, extra = {}) {
  for await (const chunk of streamChunks(messages, extra)) {
    const piece = chunk.choices?.[0]?.delta?.content;
    if (piece) yield piece;
  }
}

/** 从 SSE 事件块提取 data: 负载 */
function parseData(rawEvent) {
  for (const line of rawEvent.split('\n')) {
    if (line.startsWith('data:')) return line.slice(5).trim();
  }
  return null;
}
```

**`agent-stream.mjs`**--流式版 agent（边收边打印 + 工具调用循环）：

```javascript
// agent-stream.mjs -- 流式 agent(第 9 章)
// 整合:流式接收 + 工具调用分片拼接 + agent 循环
// 零依赖:Node 内置模块(fetch + readline)
//
// 运行:
//   $env:OPENAI_API_KEY = "sk-xxxxxx"   (PowerShell)
//   node agent-stream.mjs

import * as readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { streamChunks } from './chatStream.mjs';
import { tools, runTool } from './tools.mjs';

const SYSTEM_PROMPT = `你是「蜜璃」,性格开朗、富有同理心的助手。
规则:自称「蜜璃」,称用户「呐呐」,回答热情简洁,偶尔用「诶嘿嘿~」收尾,
需要时调用工具,不确定时诚实说明。`;

const MAX_ROUNDS = 10;
const messages = [{ role: 'system', content: SYSTEM_PROMPT }];

// 按 index 累加流式工具调用分片(见 9.8)
function accumulateToolCalls(delta, slots) {
  if (!delta?.tool_calls) return;
  for (const tc of delta.tool_calls) {
    const slot = slots[tc.index] ??= { id: '', name: '', arguments: '' };
    if (tc.id) slot.id = tc.id;
    if (tc.function?.name) slot.name = tc.function.name;
    if (tc.function?.arguments) slot.arguments += tc.function.arguments;
  }
}

// 流式响应:边收边打印 content,静默累加 tool_calls
async function respond(userText) {
  messages.push({ role: 'user', content: userText });

  for (let i = 0; i < MAX_ROUNDS; i++) {
    let content = '';
    let finishReason = null;
    const slots = {};

    process.stdout.write('蜜璃: ');
    for await (const chunk of streamChunks(messages, { tools })) {
      const choice = chunk.choices?.[0];
      if (!choice) continue;
      const { delta, finish_reason } = choice;

      if (finish_reason) finishReason = finish_reason; // 末尾 chunk 才有值

      if (delta?.content) {
        process.stdout.write(delta.content); // 增量:边收边打印
        content += delta.content;
      }
      accumulateToolCalls(delta, slots);
    }
    process.stdout.write('\n');

    // 流结束:不调工具 -> 最终回答
    if (finishReason !== 'tool_calls') {
      messages.push({ role: 'assistant', content });
      return;
    }

    // 调工具:把分片拼成完整 assistant 消息,塞回 messages
    const toolCalls = Object.keys(slots)
      .sort((a, b) => a - b)
      .map(i => ({
        id: slots[i].id,
        type: 'function',
        function: { name: slots[i].name, arguments: slots[i].arguments },
      }));
    messages.push({ role: 'assistant', content: null, tool_calls: toolCalls });

    for (const tc of toolCalls) {
      const args = JSON.parse(tc.function.arguments); // 拼完才能 parse
      const result = runTool(tc.function.name, args);
      console.log(`  [调用工具] ${tc.function.name}(${JSON.stringify(args)}) = ${result}`);
      messages.push({ role: 'tool', tool_call_id: tc.id, content: String(result) });
    }
    // 带工具结果回到循环顶部,再次流式请求
  }
  console.log('（蜜璃想了太久,先歇会儿吧～）');
}

// ── 交互式 REPL ──
const rl = readline.createInterface({ input, output });
console.log('蜜璃: 呐呐!蜜璃来啦~这次我会一个字一个字说给你听哦!输入「exit」退出。');

while (true) {
  const t = await rl.question('你: ');
  if (t.trim().toLowerCase() === 'exit') break;
  try {
    await respond(t);
  } catch (err) {
    console.error('出错了:', err.message);
  }
}
rl.close();
```
