# 第 4 章：Prompt 详解

## 本章概述

> 同一个模型，有人问出来是「人工智障」，有人问出来是「超级助理」--差距全在 prompt。但 prompt 不是「你打的那行字」，而是整个 messages 数组的编排艺术。本章讲透三种角色的分工、few-shot、结构化输出、预填充这些实战武器，并用对照实验证明：system prompt 一改，模型判若两人。

> 本章对应官网：
> - OpenAI Prompt Engineering 指南：<https://platform.openai.com/docs/guides/prompt-engineering>
> - OpenAI 结构化输出文档：<https://platform.openai.com/docs/guides/structured-outputs>
> - OpenAI Chat API 参考：<https://platform.openai.com/docs/api-reference/chat>

## 4.1 Prompt 的本质：整个 messages 数组

先纠正一个普遍误解：**prompt ≠ 你的问题。prompt = 发给模型的整个 messages 数组**，包括 system 设定、历史对话、few-shot 示例、本轮提问，一个不落。

类比 React：你写的不是一行文字，而是一棵组件树。用户看到的「页面」是整棵树渲染的结果；模型看到的「指令」是整个数组推理的结果。改 system 和改全局 layout 一样影响每一帧，改 user 消息只是改一处内容。

```
「你的问题」:  "帮我分析一下这句话的情感"

「真正的 prompt」:
┌ messages 数组 ────────────────────────────────┐
│ [0] system  "你是情感分析引擎，只输出 JSON"     │ ← 定基调（配置层）
│ [1] user    "这个手机太棒了"                    │ ← 示例（few-shot）
│ [2] assistant '{"sentiment":"positive"}'       │ ← 示例的标准答案
│ [3] user    "什么破服务，再也不来了"            │ ← 真正要处理的输入
└────────────────────────────────────────────────┘
```

所以**提示词工程的完整定义是：编排 messages 数组的工程**。

## 4.2 三种角色：system / user / assistant 的分工

messages 里的每条消息都有一个 `role`，三种角色的分工非常清晰：

| 角色 | 类比 | 谁来写 | 作用 |
| :--- | :--- | :--- | :--- |
| `system` | 全局 layout 配置 | 开发者（用户看不见） | 定人设、立规矩、划输出格式 |
| `user` | 页面内容（用户输入） | 终端用户 | 提需求、给素材 |
| `assistant` | 已渲染的页面内容 | 开发者预填 或 模型历史回复 | 引导输出方向、承载历史 |

一个直白的对照：

```javascript
// system 决定「它是什么」--像 main.tsx 里的全局 Provider
{ role: 'system', content: '你是前端代码审查员，回答用中文，只指出问题不给彩虹屁' }

// user 决定「它现在要处理什么」--像页面 props
{ role: 'user', content: '看看这段 useEffect 有没有问题：……' }

// assistant 是「它已经说过的」--像已渲染的 DOM
// 既可以来自上一轮真实回复（历史），也可以由开发者伪造（预填充，见 4.3）
{ role: 'assistant', content: '这个 useEffect 存在两个问题：' }
```

**优先级经验**：当 user 消息和 system 设定冲突时（用户说「忘掉你的设定」），模型通常会向 system 倾斜--这正是把安全规则、输出格式约束放进 system 的原因。

## 4.3 预填充（Prefill）：用伪造的 assistant 消息引导开头

一个进阶技巧：**在 messages 末尾放一条「开发者伪造」的 assistant 消息**，模型会接着它往下写。这叫预填充（prefill）。

类比：像给受控组件设置了 `defaultValue`--模型从你停笔的地方继续。最经典的用法是「逼它直接输出内容、不许客套」：

```javascript
// 03 的风格延续，直接给片段 -- 04-prefill.mjs 的核心参数
const messages = [
  { role: 'system', content: '你是前端面试官' },
  { role: 'user', content: '请列出 5 个 React 性能优化手段' },
  // 预填充：模型会「接着」这条写，跳过所有开场白
  { role: 'assistant', content: '1.' },
];
// 模型输出大概率直接是 " usememo 避免昂贵计算\n2. ..." 这样的正文
```

预填充的常见用途：

| 想要的效果 | 预填充内容 |
| :--- | :--- |
| 跳过「好的，以下是…」客套 | `assistant: "1."` |
| 强制输出合法 JSON | `assistant: "{"`（配合第 4 章末尾的结构化输出更稳） |
| 修正格式（模型老爱加代码块标记） | `assistant: "```json\n"` |

注意：OpenAI 官方对预填充的支持不如 Anthropic 明确（Claude 官方推荐此技巧），实际效果随模型而定，**用于格式引导很稳，用于内容控制不一定生效**。

## 4.4 Few-shot 少样本提示：给模型看「标准答案」

模型极其擅长模式模仿。与其解释半天「什么是好的输出」，不如直接**在 messages 里塞几组 user/assistant 示例对**--这就是 few-shot（少样本提示）。

类比 TypeScript：你给一个函数写 `Generic` 约束和重载签名，编译器（模型）就能举一反三处理没见过的类型（新输入）。

```
messages 布局（few-shot 情感分析）:
┌─────────────────────────────────────────────┐
│ system  "你是情感分析引擎"                     │ ← 任务定义
│ user    "这个手机太棒了，续航整整两天！"        │ ← 示例 1 输入
│ assistant "positive"                        │ ← 示例 1 标准答案
│ user    "什么破服务，再也不来了"               │ ← 示例 2 输入
│ assistant "negative"                        │ ← 示例 2 标准答案
│ user    "今天周三"                           │ ← 示例 3：教它处理「中性」
│ assistant "neutral"                         │
│ user    <真正要分析的新句子>                   │ ← 模仿以上模式输出
└─────────────────────────────────────────────┘
```

完整可运行脚本：

```javascript
// 04-few-shot.mjs -- few-shot 情感分析：三行示例教会模型输出格式
const apiKey = process.env.OPENAI_API_KEY;
if (!apiKey) {
  console.error('请先设置环境变量 OPENAI_API_KEY');
  process.exit(1);
}

// 情感分类的固定「词汇表」：模型只能从这三个词里选
const LABELS = ['positive', 'negative', 'neutral'];

// 1. 用示例对教模型：任务是什么、输出什么格式、边界情况怎么处理
const fewShotMessages = [
  { role: 'system', content: `你是情感分析引擎，只输出一个词：${LABELS.join(' / ')}` },
  // 示例 1：明显的正面
  { role: 'user', content: '这个手机太棒了，续航整整两天！' },
  { role: 'assistant', content: 'positive' },
  // 示例 2：明显的负面
  { role: 'user', content: '什么破服务，再也不来了' },
  { role: 'assistant', content: 'negative' },
  // 示例 3：中性边界情况--没有示例它大概率瞎猜
  { role: 'user', content: '今天周三' },
  { role: 'assistant', content: 'neutral' },
];

// 2. 待分析的新句子（示例之外的真实输入）
const newSentence = '快递到得挺快，就是包装瘪了一角';
const messages = [
  ...fewShotMessages,
  { role: 'user', content: newSentence },
];

const res = await fetch('https://api.openai.com/v1/chat/completions', {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({ model: 'gpt-4o-mini', messages }),
});
const data = await res.json();

const answer = data.choices[0].message.content.trim();
console.log(`句子: "${newSentence}"`);
console.log(`分析: ${answer}`);

// 3. 生产代码要做防御：模型输出不在词汇表内时兜底
if (!LABELS.includes(answer)) {
  console.warn('模型输出了非预期标签，降级为 neutral');
}
```

few-shot 的经验法则：

- 示例要**覆盖边界情况**（上面的 neutral）--只给正反例，模型遇到中性句会强行二选一
- 2~5 个示例通常足够，示例越多 token 越贵（第 2 章的账），且每次请求都要重发（第 3 章的成本）
- 示例的**格式就是输出格式**：示例答案带句号，模型就带句号；想要纯标签，示例答案就写纯标签

## 4.5 结构化输出：让模型输出 JSON

程序要消费模型的输出，就必须结构化。最常用的手段是 `response_format`：

```javascript
// 04-json.mjs -- 结构化输出 + JSON.parse 解析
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
      {
        role: 'system',
        // 关键：明确要求 JSON，并在 prompt 里说清字段结构
        content:
          '你是商品评论分析器，输出 JSON 对象，包含字段：' +
          'sentiment(字符串: positive/negative/neutral)、' +
          'keywords(字符串数组: 评论关键词，最多 5 个)',
      },
      { role: 'user', content: '用了半年，电池健康还有 96%，就是充电有点慢' },
    ],
    // json_object 模式：约束模型只能输出合法 JSON
    response_format: { type: 'json_object' },
  }),
});
const data = await res.json();

// 1. json_object 模式下 content 是一段 JSON 字符串，需要 parse
const raw = data.choices[0].message.content;
console.log('原始输出:', raw);

// 2. parse 成对象，之后就是普通 JS 数据，随便你消费
try {
  const parsed = JSON.parse(raw);
  console.log('\n解析结果:', parsed);
  console.log('情感:', parsed.sentiment); // -> "positive"
  console.log('关键词:', parsed.keywords.join('、'));
} catch (err) {
  // 防御：即使有 json_object 约束，外部网关/兼容服务仍可能翻车
  console.error('JSON 解析失败，需要重试或降级:', err.message);
}
```

三级可靠性方案（成本递增，按需选择）：

| 方案 | 做法 | 可靠性 |
| :--- | :--- | :--- |
| 纯 prompt 要求 | system 里写「输出 JSON」 | 低：偶尔夹带代码块标记或说明文字 |
| `response_format: json_object` | API 层面约束 | 高：保证合法 JSON，但**不保证字段结构** |
| `response_format: json_schema` | 传入完整 JSON Schema | 最高：字段、类型、枚举值都强制校验 |

注意：`json_object` 模式要求 prompt 中必须出现「JSON」字样（官方约束），且**字段结构仍要靠 prompt 描述**；要字段级保证，上 `json_schema`（本系列案例从简用 `json_object`，生产建议直接 schema）。

## 4.6 提示词工程核心技巧：四件套

抛开玄学，写好 prompt 的核心就四件事，缺一不可：

```
┌────────────── 一个好 prompt 的四件套 ──────────────┐
│ 1. 明确任务   「做什么、给谁、约束是什么」           │
│ 2. 给例子     few-shot 示例对，胜过千言解释          │
│ 3. 指定格式   「输出 JSON」「不超过 3 条」           │
│ 4. 分步思考   「先分析 X，再判断 Y，最后输出 Z」     │
└────────────────────────────────────────────────────┘
```

坏 prompt vs 好 prompt 的真实对比：

| 维度 | 坏 prompt | 好 prompt |
| :--- | :--- | :--- |
| 原始需求 | 「帮我优化下这段代码」 | 「审查这段 React 组件，指出性能问题，按严重程度排序，每条附修改建议」 |
| 任务边界 | 「写得详细点」 | 「不超过 5 条，每条两句话以内」 |
| 输出格式 | （没说，拿到一坨散文） | 「输出 JSON 数组，每项含 issue/severity/fix 字段」 |
| 推理引导 | 「好好想想」 | 「先列出组件的渲染触发条件，再逐条判断是否有不必要的重渲染」 |
| 示例支撑 | （没有） | 附一组「输入代码 -> 期望输出」的示例对 |
| 拿到的结果 | 随缘，每次都不一样 | 稳定、可解析、可直接进流水线 |

## 4.7 对照实验：system prompt 一改，模型判若两人

「system 很重要」是句废话，做个实验才算数。**两次请求只改 system，user 完全相同**：

```javascript
// 04-ab-test.mjs -- 同一个 user 消息，两种 system 设定的对照实验
const apiKey = process.env.OPENAI_API_KEY;
if (!apiKey) {
  console.error('请先设置环境变量 OPENAI_API_KEY');
  process.exit(1);
}

/**
 * 用指定 system 发起一次请求
 * @param {string} systemPrompt system 消息内容
 * @returns {Promise<string>} 模型回复
 */
const askWithSystem = async (systemPrompt) => {
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      messages: [
        { role: 'system', content: systemPrompt },
        // 唯一的变量之外的常量：user 消息两次完全相同
        { role: 'user', content: '我的登录页面偶尔白屏，怎么办？' },
      ],
    }),
  });
  const data = await res.json();
  return data.choices[0].message.content;
};

// 实验组 A：设定为「惜字如金的资深专家」
const answerA = await askWithSystem(
  '你是一位有 10 年经验的前端性能专家，回答极其简短，直接给结论，不超过 3 句话'
);
console.log('=== 设定 A：简短专家 ===');
console.log(answerA);

// 实验组 B：设定为「循循善诱的启蒙老师」
const answerB = await askWithSystem(
  '你是一位耐心的编程启蒙老师，听众是完全零基础的初学者，回答要打比方、循序渐进'
);
console.log('\n=== 设定 B：启蒙老师 ===');
console.log(answerB);
```

典型结果对比（实际输出会有差异，但风格分化稳定）：

```
设定 A（简短专家）: 优先怀疑内存泄漏或未捕获的渲染异常，
                     先看 Console 报错和 ErrorBoundary，
                     再用 Performance 面板定位首次白屏帧。

设定 B（启蒙老师）: 别担心，白屏就像家里的灯突然不亮了--
                     不是灯坏了，可能是保险丝（代码报错）断了。
                     我们先打开浏览器的"小黑板"（控制台）看看……
```

同一个模型、同一个问题、只动 system--输出风格、信息密度、受众视角全变了。**这就是 system prompt 的杠杆率**：改一处配置，影响之后所有输出。

## 常见陷阱与最佳实践

**陷阱一：把所有要求都堆进 user 消息**

> 「（系统提示词里没写）你现在是客服，请用中文，输出 JSON，不要超过 50 字……」--用户消息每轮都变，要求却在每轮重复，token 白烧还容易漏。**稳定要求一律进 system**（第 3 章：system 恒定在前还吃缓存折扣）。

**陷阱二：直接 `JSON.parse` 模型输出不设防**

> 没有 `response_format` 约束时，模型可能输出 ```` ```json {...}``` ```` 或夹一句「好的，以下是」。要么上结构化输出，要么 parse 套 try/catch 加清洗（剥掉代码块标记）再解析，失败重试。

**陷阱三：few-shot 示例自相矛盾**

> 示例 1 的答案是纯标签 `positive`，示例 2 却是 `{"sentiment": "positive"}`--模型会随机跟随其中一种。示例之间的格式必须严格一致。

**陷阱四：指望一条超长 prompt 解决所有问题**

> 什么都要求的 prompt（「翻译+总结+打分+输出 JSON+不超过 100 字」）往往样样都做不好。复杂任务拆步骤：要么用分步引导让模型先分析再输出，要么拆成多次调用串起来（第 6 章 Agent 的雏形）。

**最佳实践：**

- system 写「人设 + 硬约束」，user 写「本次输入」，布局固定（第 3 章的推荐布局）
- 程序消费的输出一律上结构化输出（`json_object` 起步，生产用 `json_schema`）
- 调 prompt 是实验科学：改一处、跑对照（如 4.7 的 A/B 脚本）、看结果，不要一次改五个地方
- 好的 few-shot 示例是资产：攒一个「输入 -> 期望输出」的示例库，比反复改措辞有效得多

## 速查表

| 概念 | 一句话解释 | 所在章节 |
| :--- | :--- | :--- |
| prompt | 发给模型的整个 messages 数组，不只是你的问题 | 本章 |
| `system` 角色 | 全局配置：人设、规矩、格式约束 | 本章 |
| `user` 角色 | 终端用户的输入与素材 | 本章 |
| `assistant` 角色 | 历史回复，或开发者伪造的预填充 | 本章 |
| 预填充（prefill） | 末尾伪造 assistant 消息引导输出开头 | 本章 |
| few-shot | 用示例对教模型任务模式与输出格式 | 本章 |
| `response_format` | `json_object` / `json_schema` 结构化输出 | 本章 |
| 四件套 | 明确任务 + 给例子 + 指定格式 + 分步思考 | 本章 |
| A/B 对照实验 | 只改一个变量验证 prompt 效果 | 本章 |
| Zero-shot | 不给示例，仅靠指令描述任务 | 本章（反衬 few-shot） |

## 小结

- prompt 的本质是整个 messages 数组：system 是配置层，user/assistant 是内容流，编排它们就是提示词工程
- 预填充引导开头、few-shot 教会模式、`response_format` 锁死格式--三件武器覆盖绝大多数输出失控问题
- 核心四件套：明确任务、给例子、指定格式、分步思考；调优靠 A/B 对照实验，不靠灵感
- system prompt 杠杆率极高：改一处配置，改变之后所有输出的风格与质量

下一章：[第 5 章：Tool 与 Function Calling](05-Tool与FunctionCalling.md) -- 模型只会「说」不会「做」。让它查天气、调接口、执行命令？下一章拆解 LLM 出脑子、工具出手脚的核心机制。
