# 第 2 章：Token 详解

## 本章概述

> 你发给模型的每一句话，都会被切成一个个「token」来计算和收费。同样一段话，中文和英文的 token 数可能差好几倍；一次「不小心」的对话，账单可能翻十倍。本章把 token 这个 AI 世界的「计量单位」彻底讲透--它是什么、怎么数、怎么计费，以及它和你听说的「上下文窗口」是什么关系。

> 本章对应官网：
> - OpenAI Tokenizer 在线体验：<https://platform.openai.com/tokenizer>
> - OpenAI Token 使用文档：<https://platform.openai.com/docs/guides/text-generation/managing-tokens>
> - OpenAI 计费说明：<https://platform.openai.com/docs/guides/billing>

## 2.1 Token 是什么：文本的「最小零件」

先给结论：**token 是模型处理文本的最小单位--不是字，不是词，而是一小段字符片段。模型看不到「字符」，它眼里只有 token。**

用前端的方式类比：token 之于 LLM，就像字节之于 `TextEncoder`。你写 `'你好'.length` 得到 2，但 `'你好'.encode()` 得到 6 个字节--**你看到的单位和机器处理的单位，从来就不是同一个**。

```
你眼里的文本:   "前端开发者"
模型眼里:       [前] [端] [开发] [者]        -> 4 个 token

你眼里的文本:   "frontend developer"
模型眼里:       [front] [end] [ dev] [eloper] -> 4 个 token
（实际切分以分词器为准，此处为示意）
```

token 可能是一个汉字、半个英文单词、一个标点、一串空白。切分规则由**分词器（Tokenizer）**决定，下一节拆开它的原理。

## 2.2 分词原理：BPE--「高频片段」优先切

主流模型使用 **BPE（Byte Pair Encoding，字节对编码）** 分词。它的思路一句话讲清：**从海量语料里统计出最高频的字符组合，把它们固化为词表；切分时优先匹配长片段，匹配不上再退化到短片段。**

构建过程（训练分词器时）示意：

```
第 1 轮统计: "th" 出现了 1000 万次 -> 收入词表
第 2 轮统计: "the" 出现了 800 万次 -> 收入词表
第 3 轮统计: "ing" 出现了 600 万次 -> 收入词表
...反复几万轮，词表定格（如 10 万条）
```

这就像 CSS 选择器匹配：引擎从右往左、从具体到通用逐层尝试。BPE 切分时**从最长可能的片段开始匹配**，匹配成功就「消费」掉这段文本，继续切剩下的。

由此能推出几条规律：

| 文本 | 特点 | token 效率 |
| :--- | :--- | :--- |
| 常见英文单词（the、function） | 词表里有现成条目 | 1 个 token 一个词，效率高 |
| 生僻英文单词、专有名词 | 词表没有，切成多个片段 | 1 个词 2~4 个 token |
| 中文常用字/词 | 部分词表收录 | 1~2 个 token 一个字 |
| emoji、生僻 Unicode | 退化到字节级切分 | 1 个 emoji 可能 3~6 个 token |
| 代码缩进、空白、JSON 结构符 | 每个符号都算 | 结构越复杂 token 越多 |

## 2.3 为什么中文和英文 token 数不同

BPE 词表主要在英文为主的语料上训练，所以**英文的「高频片段」覆盖远好于中文**。同样的意思，中文往往要花更多 token。

粗略经验值（不同模型有差异）：

| 语言 | 大约换算 |
| :--- | :--- |
| 英文 | 1 token ≈ 0.75 个单词（4 个字符） |
| 中文 | 1 个汉字 ≈ 0.6~1.5 个 token（常用字更省） |

同样一段话：

```
英文: "Frontend developers use React to build user interfaces."
      -> 约 10 个 token

中文: "前端开发者使用 React 构建用户界面。"
      -> 约 14 个 token
```

这不是「针对中文」，而是**任何相对词表低频的语言都会更贵**。写 Prompt 时的一些实用推论：

- 面向中文场景，估 token 数别拿英文的「1 token ≈ 0.75 词」经验硬套
- 在超长上下文、成本敏感的场景，可以让模型用英文「思考」、用中文输出--两头兼顾
- JSON 的键名、缩进、引号全都是 token，结构化输出有「格式税」（第 4 章展开）

## 2.4 动手数 token：tiktoken 实验

空口无凭，我们用 OpenAI 开源的分词器 `js-tiktoken` 真实数一遍。

```bash
npm install js-tiktoken
```

创建 `02-count-tokens.mjs`：

```javascript
// 02-count-tokens.mjs -- 用真实分词器数中英文 token

import { encodingForModel } from 'js-tiktoken';

// gpt-4o-mini 使用 o200k_base 词表（GPT-4o 系列同款）
const enc = encodingForModel('gpt-4o-mini');

/**
 * 统计一段文本的 token 数
 * @param {string} text 待统计文本
 * @returns {number} token 数量
 */
const countTokens = (text) => enc.encode(text).length;

// 1. 同一个意思，中英文对比
const en = 'Frontend developers use React to build user interfaces.';
const zh = '前端开发者使用 React 构建用户界面。';
console.log(`英文: "${en}"`);
console.log(`  -> ${countTokens(en)} tokens`);
console.log(`中文: "${zh}"`);
console.log(`  -> ${countTokens(zh)} tokens`);

// 2. 看看模型到底把文本切成了什么
const tokens = enc.encode(zh);
console.log('\n中文文本被切成的 token ID:', tokens);
// decode 单个 token 看看片段长什么样（多字节字符可能解码出乱码，属正常现象）
console.log(
  '逐个解码:',
  tokens.map((t) => JSON.stringify(enc.decode([t])))
);

// 3. 代码和 emoji 更「贵」
console.log('\n一段 JSON:', countTokens('{"name":"蜜璃","role":"恋柱"}'), 'tokens');
console.log('一个 emoji:', countTokens('😍'), 'tokens');
```

运行：

```bash
node 02-count-tokens.mjs
```

你会直观看到：一个 emoji 占了好几个 token、中文字符逐个（或两两）成段、JSON 的引号冒号全都计入。**建议每个写 Prompt 的人都跑一遍这个脚本**，手感立刻不一样。

不想装依赖？用官方在线工具：打开 [OpenAI Tokenizer](https://platform.openai.com/tokenizer)，粘贴文本即可高亮查看切分结果，还能切换模型对比不同词表。

## 2.5 API 响应中的 usage 字段

每次调用 `/v1/chat/completions`，响应里都带一个 `usage` 对象--**这是你核对成本的唯一权威来源**，比任何本地估算都准。

```javascript
// 02-usage.mjs -- 打印完整的 usage 字段
const apiKey = process.env.OPENAI_API_KEY;
if (!apiKey) {
  console.error('请先设置环境变量 OPENAI_API_KEY');
  process.exit(1);
}

const res = await fetch('https://api.openai.com/v1/chat/completions', {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    model: 'gpt-4o-mini',
    messages: [
      { role: 'system', content: '你是一个简洁的助手' },
      { role: 'user', content: '用一句话介绍 token 是什么' },
    ],
  }),
});

const data = await res.json();

// 回复本体
console.log('回复:', data.choices[0].message.content);

// 计量明细：三兄弟都在 usage 里
console.log('\n=== usage ===');
console.log('输入 token (prompt_tokens):', data.usage.prompt_tokens);
console.log('输出 token (completion_tokens):', data.usage.completion_tokens);
console.log('总 token   (total_tokens):    ', data.usage.total_tokens);
// 更细的分项：输入里有多少是命中缓存的（gpt-4o 系列返回）
if (data.usage.prompt_tokens_details) {
  console.log(
    '其中缓存命中 (cached_tokens):',
    data.usage.prompt_tokens_details.cached_tokens
  );
}
```

三个字段的分工：

| 字段 | 含义 | 计价 |
| :--- | :--- | :--- |
| `prompt_tokens` | **输入**消耗的 token（整个 messages 数组，含 system） | 按输入单价 |
| `completion_tokens` | **输出**消耗的 token（模型生成的回复） | 按输出单价（通常更贵） |
| `total_tokens` | 两者之和 | 汇总参考 |

注意 `prompt_tokens` 统计的是**整个 messages 数组**--system prompt、历史消息、本轮提问，全都算输入。这是第 3 章「多轮对话成本递增」的直接原因。

## 2.6 max_tokens 参数：给输出设上限

`max_tokens`（新版 API 里叫 `max_completion_tokens`）限制**本次输出最多生成多少 token**，到达上限就强制截断。

用 React 类比：它像给 `useState` 的值做 `slice(0, n)`--不是「建议」，是硬切。

```javascript
// 02-max-tokens.mjs -- 观察 max_tokens 截断行为
const res = await fetch('https://api.openai.com/v1/chat/completions', {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    model: 'gpt-4o-mini',
    messages: [{ role: 'user', content: '详细介绍一下 React 的渲染机制' }],
    max_tokens: 50, // 输出最多 50 个 token，到量即停
  }),
});

const data = await res.json();
console.log('被截断的回复:', data.choices[0].message.content);
// 注意 finish_reason：正常结束是 "stop"，被截断是 "length"
console.log('结束原因:', data.choices[0].finish_reason); // -> "length"
```

`finish_reason` 的三种值要认得（第 1 章提过，这里兑现）：

| 值 | 含义 | 该做什么 |
| :--- | :--- | :--- |
| `stop` | 模型自然说完 | 正常处理 |
| `length` | 撞上 max_tokens 被切 | 调大上限，或让用户「继续」 |
| `tool_calls` | 模型想调工具 | 走第 5 章的流程 |

## 2.7 计费逻辑：输入和输出分开计价

LLM 计费像打车的「起步价 + 里程费」拆成了两段：**输入 token 一个价，输出 token 一个价，输出通常贵数倍**。

以 `gpt-4o-mini` 的公开牌价量级为例（仅为量级示意，以官网价格页为准）：

| 项目 | 量级 | 类比 |
| :--- | :--- | :--- |
| 输入 | 每百万 token 几毛到几块美元 | 上车的起步价 |
| 输出 | 每百万 token 数倍于输入 | 每公里里程费 |
| 缓存命中输入 | 输入价的 5 折左右 | 老客户折扣 |

一个成本估算函数的写法：

```javascript
// 02-cost.mjs -- 根据 usage 估算单次调用成本

/** gpt-4o-mini 牌价（美元/百万 token），以官网价格页为准 */
const PRICE = {
  input: 0.15,
  output: 0.6,
};

/**
 * 估算一次调用的美元成本
 * @param {{ prompt_tokens: number, completion_tokens: number }} usage 响应里的 usage 对象
 * @returns {string} 保留 6 位小数的成本字符串
 */
const estimateCost = (usage) => {
  const cost =
    (usage.prompt_tokens / 1_000_000) * PRICE.input +
    (usage.completion_tokens / 1_000_000) * PRICE.output;
  return `$${cost.toFixed(6)}`;
};

// 示例：一次典型短对话
console.log(
  estimateCost({ prompt_tokens: 520, completion_tokens: 180 })
); // -> "$0.000186"
```

单次看着是厘钱，但**乘以调用量**就是另一回事了：一个日活 1 万、人均 20 轮对话的产品，每天百万级的 token 消耗是常态。成本意识要从第一行代码开始：

- 能用短 prompt 达到的效果，别用长的
- 输出贵，「让它列要点」比「让它写长文」省钱
- 高频固定的 system prompt 记录在案，关注缓存命中（`cached_tokens`）

## 2.8 上下文窗口：token 的「预算上限」

每个模型都有一个**上下文窗口（Context Window）**：单次请求中「输入 + 输出」的 token 总量不能超过它。

```
┌─────────────────── 上下文窗口（如 128K tokens）───────────────────┐
│ ┌─────────────── 输入区 ───────────────┐ ┌──── 输出区 ────┐     │
│ │ system + 历史 messages + 本轮提问     │ │ 模型的回复      │     │
│ │          (prompt_tokens)             │ │ (completion)   │     │
│ └───────────────────────────────────────┘ └────────────────┘     │
└──────────────────────────────────────────────────────────────────┘
```

类比浏览器：上下文窗口就像单页应用的**可用内存**--SPA 的所有 state 都得塞进这块内存，塞不下就崩；LLM 的所有「记忆」都得塞进这个窗口，塞不下就报错（`context length exceeded`，第 3 章亲手触发一次）。

| 概念 | 类比 | 关系 |
| :--- | :--- | :--- |
| token | 字节 | 计量单位 |
| 上下文窗口 | 可用内存 | 输入 + 输出 ≤ 窗口 |
| max_tokens | `slice` 截断上限 | 给输出区预留的空间 |
| 上下文长度溢出 | `OutOfMemoryError` | 请求直接报错 |

这里埋个伏笔：**窗口再大，也不是免费的**--塞得越满，越贵、越慢，甚至效果越差。怎么管理这个「内存」，正是下一章 Context 的主题。

## 常见陷阱与最佳实践

**陷阱一：拿字符数估算 token 数**

> `text.length` 和 token 数没有稳定换算。中文、代码、emoji 的密度完全不同。要估算就用 `js-tiktoken` 离线数，要对账就看响应里的 `usage`。

**陷阱二：忘记 system prompt 和历史也计费**

> `prompt_tokens` 是整个 messages 数组的总量。多轮对话每轮全量重发（第 3 章），第 20 轮时输入可能是第 1 轮的十倍--成本随轮数**线性膨胀**。

**陷阱三：把 max_tokens 当质量参数调**

> `max_tokens` 是「输出上限」，不是「输出长度目标」。设小了回答被腰斩（`finish_reason: "length"`），设大了也不会让模型多说--它只是允许说到那么多。

**最佳实践：**

- 本地用 `js-tiktoken` 做发送前预检：token 超过阈值就先截断/摘要（第 3 章实现）
- 日志里持久化每次调用的 `usage`，按用户/功能聚合，成本异常第一时间发现
- Prompt 里的格式约定（JSON、Markdown 表格）本身吃 token，结构化输出要权衡「格式税」
- 关注 `prompt_tokens_details.cached_tokens`，固定不变的前缀放在 messages 最前面，缓存命中率更高

## 速查表

| 概念 | 一句话解释 | 所在章节 |
| :--- | :--- | :--- |
| token | 模型处理文本的最小片段单位 | 本章 |
| 分词器（Tokenizer） | 把文本切成 token 的组件 | 本章 |
| BPE | 按高频片段优先切分的分词算法 | 本章 |
| `js-tiktoken` / tiktoken | OpenAI 开源分词器的 JS 版 | 本章 |
| `usage` | 响应中的计量明细（输入/输出/总量） | 本章 |
| `prompt_tokens` | 输入消耗：整个 messages 数组 | 本章 |
| `completion_tokens` | 输出消耗：模型生成的回复 | 本章 |
| `cached_tokens` | 输入中命中缓存的部分（打折） | 本章 |
| `max_tokens` | 输出 token 上限，撞线即截断 | 本章 |
| 计价规则 | 输入、输出分开计价，输出更贵 | 本章 |
| 上下文窗口 | 输入 + 输出的 token 总量上限 | 本章，第 3 章展开 |

## 小结

- token 是模型眼中的「字符片段」，由 BPE 分词器按高频片段切分，**中英文密度差异显著**
- 数 token 用 `js-tiktoken` 或 [在线 Tokenizer](https://platform.openai.com/tokenizer)，对账看响应里的 `usage`
- 计费按输入、输出分开算，输出更贵；`max_tokens` 是输出的硬截断上限
- 上下文窗口是「输入 + 输出」的 token 预算，类比浏览器内存--这是理解下一章的钥匙

下一章：[第 3 章：Context 上下文](03-Context上下文.md) -- 模型没有记忆，多轮对话全靠「历史重发」。上下文窗口塞满了会怎样？怎么做滑动窗口和摘要压缩？下一章把 LLM 的「内存管理」讲透。
