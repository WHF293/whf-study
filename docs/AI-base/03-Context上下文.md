# 第 3 章：Context 上下文

## 本章概述

> 你的应用聊到第 50 轮时，模型突然「失忆」了，或者直接报错罢工--这不是玄学，是上下文窗口满了。上一章说过，上下文窗口就像浏览器的内存；本章就来学 LLM 的「内存管理」：多轮对话为什么等于全量重发、溢出错误长什么样、滑动窗口和摘要压缩怎么写。

> 本章对应官网：
> - OpenAI Prompt Engineering 指南：<https://platform.openai.com/docs/guides/prompt-engineering>
> - OpenAI Token 使用管理：<https://platform.openai.com/docs/guides/text-generation/managing-tokens>
> - OpenAI 错误码参考：<https://platform.openai.com/docs/guides/error-codes/api-errors>

## 3.1 上下文窗口：模型的「一屏内存」

先复习再深化：**上下文窗口（Context Window）是单次请求中输入 + 输出的 token 总量上限**。模型一次调用能「看到」的全部内容，都必须装进这个窗口。

类比单页应用：浏览器分给一个 SPA 的内存是有限的，你所有的 state（Redux store、组件 state、缓存）都得塞在里面，页面一刷新全部归零。LLM 同理：

```
┌──────────── 每次请求都是一次「全新加载」 ────────────┐
│                                                      │
│  messages 数组（全部 state）                          │
│  ┌────────────────────────────────────────────┐     │
│  │ [0] system   "你是一个耐心的小学老师"        │     │
│  │ [1] user     "什么是循环依赖？"              │     │
│  │ [2] assistant "循环依赖是指……"              │     │
│  │ [3] user     "能举个例子吗？"                │     │
│  │ [4] ???      <- 模型只根据上面这些生成       │     │
│  └────────────────────────────────────────────┘     │
│                                                      │
│  请求结束 = state 全部丢弃，模型什么都「不记得」       │
└──────────────────────────────────────────────────────┘
```

不同模型窗口大小不同（从 8K 到数百万 token 都有），但**结构逻辑完全一样**：装得下才看得见，看不见等于不存在。

## 3.2 模型无状态：多轮对话 = 每次全量重发

第 1 章埋的伏笔这里兑现：**模型本身无状态，「记得上下文」是调用方的代码自己实现的**。

把多轮对话想象成一个「纯函数」：

```javascript
// 你以为你在进行「连续对话」
chat('你好');            // 轮 1
chat('我刚才说了什么？'); // 轮 2：模型怎么知道的？

// 实际上每次请求都是独立的
LLM([u('你好')]);                          // 轮 1
LLM([u('你好'), a('你好！'), u('我刚才说了什么？')]); // 轮 2：历史被完整重发
```

ChatGPT 的网页版、你用的各种 AI 助手，底层都是这个逻辑：**前端维护一个 messages 数组，每轮把整个数组重新 POST 一遍**。

```
轮次 1 请求体积:   10 tokens
轮次 2 请求体积:   10 + 20 + 12 = 42 tokens
轮次 5 请求体积:   累计所有历史 ≈ 300+ tokens
轮次 20 请求体积:  线性膨胀，可能数万 tokens
```

直接推论：**多轮对话的成本和延迟随轮数线性增长**--每一轮都在为「整个历史」付输入费、等整个历史被重新处理。这也是为什么第 2 章强调要盯住 `prompt_tokens`。

## 3.3 动手实验：完整的多轮对话 REPL

光说不练假把式。写一个终端聊天循环，亲眼看 messages 数组怎么滚雪球：

```javascript
// 03-chat.mjs -- 多轮对话：维护 messages 数组，每轮全量重发
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';

const apiKey = process.env.OPENAI_API_KEY;
if (!apiKey) {
  console.error('请先设置环境变量 OPENAI_API_KEY');
  process.exit(1);
}

// 对话的「内存」：整个 state 就是这一个数组
const messages = [
  // system 恒定在最前面，每轮请求都会原样带上
  { role: 'system', content: '你是一个简洁的前端技术助手，回答不超过三句话' },
];

const rl = readline.createInterface({ input, output });
console.log('开始对话（输入 exit 退出）\n');

while (true) {
  // 1. 读用户输入
  const userInput = await rl.question('你: ');
  if (userInput === 'exit') break;

  // 2. 把用户消息追加进历史
  messages.push({ role: 'user', content: userInput });

  // 3. 关键一步：把【整个】messages 数组发出去——历史重发
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ model: 'gpt-4o-mini', messages }),
  });
  const data = await res.json();

  // 4. 模型回复也追加进历史——下一轮它就成了「上文」
  const reply = data.choices[0].message.content;
  messages.push({ role: 'assistant', content: reply });

  console.log(`\n助手: ${reply}`);
  // 5. 观察输入 token 如何随轮数增长（第 2 章的 usage 字段）
  console.log(
    `--- 本轮输入 ${data.usage.prompt_tokens} tokens | 输出 ${data.usage.completion_tokens} tokens | 累计消息数 ${messages.length}\n`
  );
}

rl.close();
```

```bash
node 03-chat.mjs
```

跑起来后注意看那行统计：**每聊一轮，`prompt_tokens` 涨一截**。这就是「历史重发」的账单现场。

## 3.4 上下文溢出：亲手触发一次 `context_length_exceeded`

当 messages 的 token 总量超过模型窗口，API 直接拒绝请求。我们故意构造一个超长输入看看错误长什么样：

```javascript
// 03-overflow.mjs -- 故意塞爆上下文窗口，观察报错
const apiKey = process.env.OPENAI_API_KEY;
if (!apiKey) {
  console.error('请先设置环境变量 OPENAI_API_KEY');
  process.exit(1);
}

// 1. 构造超长文本：一句中文反复拼接，约几十万 token，远超窗口
const filler = '这是一个用于撑爆上下文窗口的超长测试文本。'.repeat(20_000);

const res = await fetch('https://api.openai.com/v1/chat/completions', {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    model: 'gpt-4o-mini',
    messages: [
      { role: 'system', content: '你是一个助手' },
      { role: 'user', content: filler }, // 一条消息就塞爆
    ],
  }),
});

const data = await res.json();

// 2. 溢出不是 200 + 错误文案，而是 400 状态码 + error 对象
console.log('HTTP 状态码:', res.status); // -> 400
console.log('错误类型:', data.error.type); // -> "invalid_request_error"
console.log('错误信息:', data.error.message);
// 类似：'This model's maximum context length is 128768 tokens.
//        However, your messages resulted in 460000 tokens...'
console.log('错误码:', data.error.code); // -> "context_length_exceeded"
```

**关键认知**：溢出错误发生在**输入阶段**，模型一个 token 都没生成，但你的几十万 token 已经传上去了（网络传输成本照付）。类比：你要提交的表单体积极大，服务器直接 413 打回。

生产环境的报错格式随网关不同会有差异，但判别特征一致：**HTTP 4xx + error.code 含 `context_length`**。做防御性编程时，建议同时检查状态码和 code 字段。

## 3.5 上下文管理策略一：滑动窗口截断

既然内存有限，最朴素的做法就是**丢掉最老的消息，只保留最近 N 轮**--像一个固定长度的队列，`Array.prototype.slice` 思想。

唯一要注意的细节：**system prompt 是「全局配置」，必须永远保留**，只动历史区。

```
截断前的 messages（已超预算）:
┌────────────────────────────────────┐
│ system   ← 保留（全局配置）          │
│ u1 a1 u2 a2 u3 a3 u4 a4 u5 <- 新消息│
└────────────────────────────────────┘

截断后（保留 system + 最近 2 轮）:
┌────────────────────────────────────┐
│ system   ← 保留                     │
│ u4 a4 u5                            │
└────────────────────────────────────┘
```

```javascript
// 03-sliding-window.mjs -- 滑动窗口截断：保留 system + 最近 N 轮

/**
 * 按「轮」截断消息历史
 * @param {Array<{role: string, content: string}>} messages 完整消息数组
 * @param {number} keepRounds 保留最近多少轮（一问一答算一轮）
 * @returns {Array<{role: string, content: string}>} 截断后的新数组
 */
const slidingWindow = (messages, keepRounds) => {
  // 1. system 恒定在前，单独摘出来（可能有 0 条或多条）
  const systemMsgs = messages.filter((m) => m.role === 'system');
  const history = messages.filter((m) => m.role !== 'system');

  // 2. 保留最近 keepRounds 轮 = 末尾 keepRounds * 2 条消息
  //    slice 不改原数组，返回新数组——符合不可变数据的习惯
  const kept = history.slice(-keepRounds * 2);

  // 3. 顺序拼回：system 在最前，历史在后
  return [...systemMsgs, ...kept];
};

// 模拟一份聊了 5 轮的记录
const messages = [
  { role: 'system', content: '你是前端助手' },
  { role: 'user', content: 'u1' },
  { role: 'assistant', content: 'a1' },
  { role: 'user', content: 'u2' },
  { role: 'assistant', content: 'a2' },
  { role: 'user', content: 'u3' },
  { role: 'assistant', content: 'a3' },
  { role: 'user', content: 'u4' },
  { role: 'assistant', content: 'a4' },
  { role: 'user', content: 'u5' },
];

console.log(slidingWindow(messages, 2));
// -> [system, u4, a4, u5]：老的 u1~u3 被丢弃
```

滑动窗口的优点是实现简单、延迟稳定；缺点是**老信息彻底丢失**--用户第 1 轮说的需求，第 20 轮模型就不知道了。类比：一个只记得最近几句话的同事。

## 3.6 上下文管理策略二：摘要压缩

更聪明的做法：**当历史超阈值时，让模型把老历史压缩成一段摘要，用摘要替换原文**。

```
压缩前: [system] [u1 a1 ... u20 a20] [u21]          超预算
                      │
                      └── 调一次 LLM：「把以下对话总结为关键事实清单」
                      ▼
压缩后: [system] [user: "此前对话摘要：用户在做XX，偏好XX，已完成XX"]
        [u20附近最近几轮原文] [u21]                    回到预算内
```

```javascript
// 03-summarize.mjs -- 摘要压缩：用模型自己的能力管理模型的历史

const API_URL = 'https://api.openai.com/v1/chat/completions';

/**
 * 调 LLM 生成回复（本例多处复用，抽成小函数）
 * @param {Array<{role: string, content: string}>} msgs 消息数组
 * @returns {Promise<string>} 模型回复文本
 */
const chat = async (msgs) => {
  const res = await fetch(API_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ model: 'gpt-4o-mini', messages: msgs }),
  });
  const data = await res.json();
  return data.choices[0].message.content;
};

/**
 * 把老历史压缩成摘要，与最近几轮拼接
 * @param {Array<{role: string, content: string}>} messages 完整历史（含 system）
 * @param {number} keepRecent 保留最近多少条原文消息不压缩
 * @returns {Promise<Array<{role: string, content: string}>>} 压缩后的新消息数组
 */
const compressHistory = async (messages, keepRecent) => {
  const systemMsgs = messages.filter((m) => m.role === 'system');
  const history = messages.filter((m) => m.role !== 'system');

  // 1. 不足 keepRecent 条就不需要压缩
  if (history.length <= keepRecent) return messages;

  const oldPart = history.slice(0, -keepRecent); // 被压缩区
  const recentPart = history.slice(-keepRecent); // 保留原文区

  // 2. 把老历史转成纯文本，请模型提炼成事实清单
  const transcript = oldPart
    .map((m) => `${m.role === 'user' ? '用户' : '助手'}: ${m.content}`)
    .join('\n');

  const summary = await chat([
    {
      role: 'user',
      content:
        '把以下对话总结为一份简洁的关键事实清单（用户目标、已确认的决定、重要偏好），只输出清单：\n\n' +
        transcript,
    },
  ]);

  // 3. 摘要作为一条 user 消息注入，放在 system 之后、近期原文之前
  return [
    ...systemMsgs,
    { role: 'user', content: `【此前对话摘要】\n${summary}` },
    ...recentPart,
  ];
};

// 用法：每轮请求前检查一次
// messages = await compressHistory(messages, 6); // 保留最近 3 轮原文
```

摘要压缩的代价是**多一次 LLM 调用**（压缩本身要花 token），换来的是老信息以极小的体积存活。它像 Redux 的 `normalize`：用一次转换开销，换长期的存储效率。

两种策略的对比与选择：

| 维度 | 滑动窗口 | 摘要压缩 |
| :--- | :--- | :--- |
| 实现复杂度 | 极低（slice 即可） | 中（多一次 LLM 调用 + 拼接逻辑） |
| 额外成本 | 零 | 每次压缩多一次调用 |
| 信息保留 | 只有最近 N 轮 | 关键事实长期存活 |
| 适合场景 | 闲聊、任务型短对话 | 长期协作、需求讨论、客服工单 |
| 常见组合 | 与摘要混用：老历史压缩 + 极老历史丢弃 | -- |

## 3.7 system prompt 的位置：恒定在前

你可能注意到了：以上所有代码里，system prompt 永远排在 messages 第 0 位。这不是巧合，而是**事实上的最佳实践**：

1. **位置即权重**：模型对上下文开头的内容有更强的「锚定」效应，全局设定放最前面效果最稳
2. **缓存友好**：第 2 章提过 `cached_tokens`--前缀不变才能命中缓存。system 放最前且内容稳定，输入费用直接打折
3. **语义分工**：system 是「配置」，user/assistant 是「数据流」--类比全局 layout 配置与页面内容的关系，谁动谁不动一目了然

```
┌ messages 数组的推荐布局 ────────────────────────┐
│ [0] system     「你是谁、怎么说话、有什么规矩」  │ ← 稳定，别频繁改
│ [1] user       ┐                                │
│ [2] assistant  │ 对话历史（可截断/可压缩）       │ ← 增长区
│ [3] user       ┘                                │
│ [N] user       本轮新提问                       │
└─────────────────────────────────────────────────┘
```

## 3.8 「上下文用得越多，越贵、越慢、还可能更笨」

最后一条反直觉认知：**上下文不是越多越好**。

- **更贵**：`prompt_tokens` 全量计费，塞满 128K 窗口一次输入就是十几万 token
- **更慢**：模型处理输入的时间随 token 数增长（首 token 延迟 TTFT 变长），类比一个 `useMemo` 依赖数组巨大、每次重算都慢
- **可能更笨**：过长上下文中间部分的信息容易被「忽视」（Lost in the Middle 现象）--就像一个塞了 200 个 tab 的浏览器，你想找的那个反而找不到了

所以上下文管理的目标不是「塞满」，而是**让每一段进入窗口的内容都值得占这个位置**。宁可主动摘要，也不要放任历史无限膨胀。

## 常见陷阱与最佳实践

**陷阱一：溢出错误只在长对话里出现**

> 除了多轮历史累积，单条超长输入（用户粘贴了一整本书、上传大文档拼接进 prompt）同样会立刻报 `context_length_exceeded`。发送前用 `js-tiktoken` 预检 token 数，别把 400 错误当「玄学」。

**陷阱二：截断时把 system prompt 一起切了**

> `messages.slice(-N)` 这种无脑切片会把第 0 位的 system 一起丢掉，模型人设瞬间崩塌。永远先摘出 system、截历史、再拼回（3.5 的实现）。

**陷阱三：只截断不告知**

> 滑动窗口丢掉老消息后，用户引用之前的内容（「按我开头说的那个方案改」）会得到答非所问。更好的体验是明确告知或注入摘要。

**最佳实践：**

- messages 布局固定为「system（稳定）→ 历史（可裁剪）→ 本轮提问」，前缀稳定还能吃缓存折扣
- 触发压缩的时机用 token 阈值而不是消息条数（中文/代码/英文密度差异太大，见第 2 章）
- 对话型产品把 `usage` 记日志，监控单会话 token 曲线，异常膨胀早发现
- 摘要 prompt 里要求「只输出清单」，避免摘要本身又写成一篇长文

## 速查表

| 概念 | 一句话解释 | 所在章节 |
| :--- | :--- | :--- |
| 上下文窗口 | 单次请求输入 + 输出的 token 上限 | 第 2 章，本章展开 |
| 无状态 | 模型不存记忆，靠调用方重发 messages | 本章 |
| 历史重发 | 多轮对话每轮全量 POST 整个 messages 数组 | 本章 |
| `context_length_exceeded` | 输入超窗口时的 400 错误码 | 本章 |
| 滑动窗口截断 | 只保留 system + 最近 N 轮 | 本章 |
| 摘要压缩 | 用 LLM 把老历史压成关键事实清单 | 本章 |
| system 位置 | 恒定在第 0 位：锚定强 + 缓存友好 | 本章 |
| Lost in the Middle | 超长上下文中间信息易被忽视 | 本章 |
| TTFT | 首 token 延迟，随输入量增长 | 本章 |

## 小结

- 上下文窗口是模型的「一屏内存」：无状态的本质决定了多轮对话 = 每次全量重发，成本随轮数线性增长
- 溢出是输入阶段的 400 错误（`context_length_exceeded`），发送前用分词器预检可以完全避免
- 两大管理策略：滑动窗口（简单、丢老信息）与摘要压缩（多一次调用、保关键事实），生产中常组合使用
- system prompt 恒定在最前，上下文不是越多越好--贵、慢、还可能更笨

下一章：[第 4 章：Prompt 详解](04-Prompt详解.md) -- 消息数组就是你能控制的全部。system/user/assistant 三种角色怎么分工？few-shot、结构化输出、预填充这些高级玩法怎么用？下一章把「和模型说话的艺术」讲透。
