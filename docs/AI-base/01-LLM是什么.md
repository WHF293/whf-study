# 第 1 章：LLM 是什么

## 本章概述

> 你每天都在用 ChatGPT、Claude、文心一言，但它们到底是怎么「思考」的？本章不聊玄学，只用一个前端工程师能听懂的方式讲清大语言模型（LLM）的本质，并发出你的第一次 API 调用。理解了这一章，后面所有章节（Token、Context、Prompt、Tool）都有了地基。

> 本章对应官网：
> - OpenAI API 文档：<https://platform.openai.com/docs/api-reference/chat>
> - Anthropic 文档：<https://docs.anthropic.com/en/api/messages>

## 1.1 LLM 的本质：一个「下一个词预测器」

先给结论：**LLM（Large Language Model，大语言模型）本质上是概率模型，它每次只做一件事--根据已有文字，预测下一个最可能出现的词。**

用前端的方式类比：它像一个超强的「输入法联想」，但参数量是输入法的几百万倍。你打「今天天气真」，输入法联想出「好」；你问 ChatGPT「量子力学是什么」，它逐字预测出整段回答。

```
输入: "床前明月"
LLM:  光 (概率 98.2%)
      亮 (概率 0.9%)
      月 (概率 0.4%)
      ...（每个词都有概率，采样时挑一个）

输出: "光" -> 拼回输入 -> "床前明月光"
      -> 继续预测下一个 -> "，" -> "疑" -> "是" -> ...
```

三个关键认知：

1. **没有「理解」，只有「统计」**：模型不是查资料回答你，它是在几十 TB 文本上学到的「语言的统计规律」里采样
2. **逐词生成**：你看到的「流式输出」（打字机效果），就是模型一个词一个词往外蹦的真实过程
3. **无状态**：模型本身不记得上一次对话。每次 API 调用都是独立的--你感觉它「记得」，是因为你的代码把历史消息重新发了一遍（第 3 章 Context 详解）

## 1.2 为什么叫「大」语言模型

「大」指的是参数量。参数可以理解为模型学到的「知识的旋钮」：

| 模型 | 参数量级 | 类比 |
| :--- | :--- | :--- |
| 传统输入法联想 | 几万 | 一个村的电话簿 |
| 早期语言模型（GPT-2） | 15 亿 | 一本百科全书 |
| GPT-3 | 1750 亿 | 一座图书馆 |
| 现代 LLM（GPT-4o、Claude 等） | 未公开（推测千亿级以上） | 一座城市图书馆群 |

参数越多，「统计规律」抓得越细，涌现出了推理、写代码、角色扮演等能力。这个现象叫**涌现能力（Emergent Abilities）**--量变引起质变。

## 1.3 LLM 的 API 面：一个纯函数

对开发者而言，LLM 就是一个 HTTP 接口。剥掉所有包装，它近似一个纯函数：

```
LLM(messages: Message[]) => string
```

输入一个消息数组，输出一段文字。就这么简单。

```javascript
// 一次调用的「函数签名」抽象
const reply = await llm([
  { role: 'user', content: '你好' },
]);
// -> "你好！有什么可以帮你的吗？"
```

用 React 的类比：LLM 像 `useState` 的 setter--传入新的完整状态（消息列表），返回新的视图（回复）。它内部不保存任何东西。

## 1.4 发出第一个请求

创建 `01-hello.mjs`（`.mjs` 后缀直接走 ESM，零配置；与本仓库 [node-llm 系列](/node-llm/) 保持同一风格）：

```javascript
// 01-hello.mjs -- 你的第一次 LLM API 调用

// 1. 从环境变量读取 Key（绝不硬编码进代码）
const apiKey = process.env.OPENAI_API_KEY;
if (!apiKey) {
  console.error('请先设置环境变量 OPENAI_API_KEY');
  process.exit(1);
}

// 2. 消息数组：这是你和模型沟通的唯一渠道
//    role 有三种：system(设定) / user(你) / assistant(模型)
const messages = [
  { role: 'system', content: '你是一个简洁的技术助手' },
  { role: 'user', content: '用一句话解释什么是 LLM' },
];

// 3. 发请求
const res = await fetch('https://api.openai.com/v1/chat/completions', {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    model: 'gpt-4o-mini', // 模型名决定能力和价格
    messages, // 注意：每次都要把完整历史发过去（第 3 章展开）
  }),
});

// 4. 解析响应：回复藏在 choices[0].message.content 里
const data = await res.json();
console.log(data.choices[0].message.content);
// 可能输出："LLM 是在海量文本上训练出的语言预测模型，通过逐词预测来生成回答。"
```

运行：

```bash
export OPENAI_API_KEY=sk-xxx
node 01-hello.mjs
```

**换供应商不用改代码**：任何 OpenAI 兼容服务（DeepSeek、通义千问、各种网关代理）都实现了同样的 `/v1/chat/completions` 结构，只需换 URL 和 Key。Anthropic 的 Claude 是另一套 `/v1/messages` 结构，思想完全一致。

## 1.5 逐词生成：流式输出的真相

LLM 是一个词一个词生成的。`stream: true` 能让你实时看到这个过程：

```javascript
// 01-stream.mjs -- 亲眼看到模型逐词输出
const res = await fetch('https://api.openai.com/v1/chat/completions', {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    model: 'gpt-4o-mini',
    messages: [{ role: 'user', content: '从 1 数到 10' }],
    stream: true, // 关键：开启流式
  }),
});

// 流式响应是 SSE 格式：一段一段的 data: {...}
const reader = res.body.getReader();
const decoder = new TextDecoder();

while (true) {
  const { done, value } = await reader.read();
  if (done) break;
  const chunk = decoder.decode(value);
  // 每个 chunk 里有一个 delta：本次新增的一小段文字
  for (const line of chunk.split('\n')) {
    if (!line.startsWith('data: ') || line.includes('[DONE]')) continue;
    const json = JSON.parse(line.slice(6));
    const delta = json.choices?.[0]?.delta?.content ?? '';
    process.stdout.write(delta); // 不换行，直接拼接 -> 打字机效果
  }
}
```

浏览器里用过 `ReadableStream` 的话，这段代码完全就是同一套 API--`res.body.getReader()` 在 Node 18+ 里也能用。

## 1.6 LLM 能做什么、不能做什么

学任何工具前，先认清边界。**记住这张表，它是后面所有章节的动机：**

| 能做（本质是语言模式匹配） | 不能做（本质是需要真实世界信息/确定性计算） |
| :--- | :--- |
| 写邮件、文案、总结、翻译 | 查今天的天气、股价（训练数据之后的信息） |
| 解释概念、教学、头脑风暴 | 精确计算 `1847 * 2931`（可能算错） |
| 写代码（统计意义上的常见写法） | 执行代码、访问你的数据库 |
| 角色扮演、改写语气 | 记住上周和你聊了什么（无状态） |

左列是 LLM 的「原生能力」；右列每一项，都需要**工具（Tool）**来补--这正是第 5 章 Function Calling、第 10 章 MCP 存在的意义：**LLM 出脑子，工具出手脚**。

## 常见陷阱与最佳实践

**陷阱一：把 LLM 当数据库查**

> 问它「2025 年某公司营收」--它可能一本正经编一个数（幻觉，hallucination）。它不是在「查」，是在「按财报的统计模式生成」。实时数据必须靠工具获取（第 13 章网络搜索）。

**陷阱二：以为它记得上次对话**

> API 是无状态的。你连续问两句，第二句必须把第一轮的问答都放进 `messages` 重新发送。多轮对话 = 每次全量重发（第 3 章）。

**陷阱三：Key 硬编码进代码**

> Key 一旦提交到 Git 就等于公开。永远 `process.env` 读取，`.env` 文件加入 `.gitignore`。

**最佳实践：**

- 教学阶段用 `gpt-4o-mini` 这类便宜模型，一次实验几厘钱
- 概念验证阶段先用原生 `fetch` 写（看清原理），稳定后再换 SDK
- 响应里`choices[0].finish_reason` 值得打印观察：`stop` 是正常结束，`length` 是被 `max_tokens` 截断，`tool_calls` 是模型想调工具（第 5 章伏笔）

## 速查表

| 概念 | 一句话解释 | 所在章节 |
| :--- | :--- | :--- |
| LLM | 逐词预测下一个 token 的概率模型 | 本章 |
| 参数量 | 模型「知识旋钮」的数量，越大能力越强 | 本章 |
| 涌现能力 | 参数量到一定程度突然出现的新能力 | 本章 |
| 无状态 | 每次调用独立，历史靠调用方重发 | 本章，第 3 章展开 |
| `messages` | 消息数组，与模型沟通的唯一渠道 | 本章，第 4 章展开 |
| `stream` | 逐词返回的流式模式（SSE） | 本章 |
| `finish_reason` | 结束原因：stop / length / tool_calls | 本章 |
| 幻觉 | 一本正经地编造事实 | 本章，第 9 章防御 |

## 小结

- LLM 的本质是**逐词预测的概率模型**，没有理解、没有记忆、没有执行能力
- 对开发者它就是一个纯函数式的 HTTP 接口：`LLM(messages) => string`
- 它的「不能做」清单（实时数据、精确计算、执行动作）正是工具体系的出发点

下一章：[第 2 章：Token 详解](02-Token详解.md) -- 你发出的每个请求，模型都是按「token」计量收费的。token 是什么、怎么数、为什么中文比英文贵？下一章拆开讲。
