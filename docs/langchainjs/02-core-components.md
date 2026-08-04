# 02 - 核心组件：Models / Prompts / Output Parsers / Messages

> 面向：已读完 01、理解 LCEL 与 `.pipe()` 的开发者
> 目标：掌握四大基础组件的用法，能拼出「Prompt → Model → Parser」三件套

---

## 一、Messages：对话的统一表示

LLM 的对话本质是一个**消息列表**，每条消息有 `role` 和 `content`。LangChain 用四种消息类来表示：

| 消息类型        | 对应 role   | 用途                          |
| --------------- | ----------- | ----------------------------- |
| `SystemMessage` | `system`    | 设定人设/规则，通常放最前     |
| `HumanMessage`  | `user`      | 用户输入                      |
| `AIMessage`     | `assistant` | 模型返回（可带 `tool_calls`） |
| `ToolMessage`   | `tool`      | 工具执行结果，回传给模型      |

```typescript
import { SystemMessage, HumanMessage, AIMessage, ToolMessage } from '@langchain/core/messages';

// 消息列表 = 一次对话的完整上下文
const messages = [
	new SystemMessage('你是一个翻译助手。'),
	new HumanMessage("把'你好'翻译成英文。"),
	new AIMessage('Hello.'),
];
```

> 关键直觉：**消息列表就是对话**。所有 prompt 模板最终都渲染成消息列表，所有模型都消费消息列表。工具调用（第 04 篇）会在消息列表里插入 `AIMessage(tool_calls)` 与 `ToolMessage`。

---

## 二、Models：ChatModel vs LLM

LangChain 区分两类模型抽象：

| 类型          | 输入     | 输出        | 现状           |
| ------------- | -------- | ----------- | -------------- |
| **ChatModel** | 消息列表 | `AIMessage` | **推荐**，主流 |
| **LLM**       | 纯字符串 | 字符串      | 旧接口，少用   |

实际开发几乎只用 ChatModel。常用两个实现：

```typescript
import { ChatOpenAI } from '@langchain/openai';
import { ChatAnthropic } from '@langchain/anthropic';

// OpenAI
const openai = new ChatOpenAI({ model: 'gpt-4o-mini', temperature: 0 });
// Anthropic Claude
const claude = new ChatAnthropic({ model: 'claude-3-5-haiku-latest' });

// 直接 invoke 一个消息列表
const res = await openai.invoke([new SystemMessage('你是有用助手。'), new HumanMessage('你好')]);
// res 是 AIMessage，.content 是文本
console.log(res.content);
```

> 模型实现可互换：把 `openai` 换成 `claude`，下游链不用改一行。这是抽象的价值。常用参数：`temperature`（随机度）、`model`（模型名）。

---

## 三、Prompts：模板与变量插值

手写消息列表拼接变量很痛苦，`ChatPromptTemplate` 把它变成声明式模板。

### 两种构造方式

| 方式                     | 适用           |
| ------------------------ | -------------- |
| `fromMessages([...])`    | 多轮对话，推荐 |
| `fromTemplate("字符串")` | 单条消息       |

```typescript
import { ChatPromptTemplate } from '@langchain/core/prompts';

// 用元组定义消息序列，{变量} 会被插值
const prompt = ChatPromptTemplate.fromMessages([
	['system', '你是一个{role}。'],
	['human', '{user_input}'],
]);

// invoke 时传变量，渲染成消息列表
const rendered = await prompt.invoke({ role: '翻译助手', user_input: '你好' });
// → [SystemMessage("你是一个翻译助手。"), HumanMessage("你好")]
```

> Prompt 本身也是 Runnable：可以 `.invoke()` 渲染，也可以直接 `.pipe()` 进模型。变量名用 `{}` 包裹，调用时传入同名 key 的对象即可。

---

## 四、Output Parsers：把 AIMessage 变成你要的格式

模型返回的是 `AIMessage`，但应用常常要字符串、JSON、对象。Parser 负责这一步。

| Parser               | 输出   | 场景                                             |
| -------------------- | ------ | ------------------------------------------------ |
| `StringOutputParser` | 字符串 | 最常用，取纯文本                                 |
| 结构化解析器         | 对象   | 旧式结构化（已多被 `withStructuredOutput` 取代） |

```typescript
import { StringOutputParser } from '@langchain/core/output_parsers';

const parser = new StringOutputParser();
// AIMessage("你好") → "你好"
const text = await parser.invoke(new AIMessage('你好'));
```

> 结构化输出推荐用第 03 篇讲的 `withStructuredOutput(zod)`，比传统 parser + 手写格式指令更稳。传统解析器有 `getFormatInstructions()` 方法可输出格式说明，但新项目基本不再需要。

---

## 五、三件套组合

把上面三个组件用 `.pipe()` 串起来，就是 LangChain 最经典的链：

```typescript
import { ChatOpenAI } from '@langchain/openai';
import { ChatPromptTemplate } from '@langchain/core/prompts';
import { StringOutputParser } from '@langchain/core/output_parsers';

const model = new ChatOpenAI({ model: 'gpt-4o-mini', temperature: 0 });
const prompt = ChatPromptTemplate.fromMessages([
	['system', '你是一个有用的助手。'],
	['human', '{user_input}'],
]);
const parser = new StringOutputParser();

// 三件套：prompt → model → parser
const chain = prompt.pipe(model).pipe(parser);

const result = await chain.invoke({ user_input: '你好' });
console.log(result); // "你好！有什么可以帮你？"
```

数据流：

```
{ user_input: "你好" }
        │
        ▼  prompt.render
[SystemMessage, HumanMessage("你好")]
        │
        ▼  model.invoke
AIMessage("你好！有什么可以帮你？")
        │
        ▼  parser.parse
"你好！有什么可以帮你？"   ← 最终字符串
```

> 换模型只改一行（`ChatOpenAI` → `ChatAnthropic`），换 prompt 只改模板，换输出格式只改 parser——这就是组件化的好处。

---

## 六、组件对照速记

| 组件      | 输入        | 输出        | 来自包                           |
| --------- | ----------- | ----------- | -------------------------------- |
| Prompt    | 变量对象    | 消息列表    | `@langchain/core/prompts`        |
| ChatModel | 消息列表    | `AIMessage` | `@langchain/openai` 等           |
| Parser    | `AIMessage` | 字符串/对象 | `@langchain/core/output_parsers` |
| Messages  | —           | 消息对象    | `@langchain/core/messages`       |

---

## 速查表

| 任务                | 代码                                                              |
| ------------------- | ----------------------------------------------------------------- |
| 创建 OpenAI 模型    | `new ChatOpenAI({ model: "gpt-4o-mini" })`                        |
| 创建 Anthropic 模型 | `new ChatAnthropic({ model: "claude-3-5-haiku-latest" })`         |
| 建多轮对话模板      | `ChatPromptTemplate.fromMessages([["system",...],["human",...]])` |
| 取纯文本            | `new StringOutputParser()`                                        |
| 拼三件套            | `prompt.pipe(model).pipe(parser)`                                 |
| 构造用户消息        | `new HumanMessage("...")`                                         |
| 构造系统消息        | `new SystemMessage("...")`                                        |
| 构造工具结果消息    | `new ToolMessage({ content, tool_call_id })`                      |

---

## 一句话总结

四大基础组件各司其职：**Messages 表示对话，Prompts 渲染模板，Models 调用 LLM，Parsers 解析输出**，用 `.pipe()` 串成三件套。

下一篇，深入 LCEL：Runnable 接口、并行分支、流式输出与结构化输出。
