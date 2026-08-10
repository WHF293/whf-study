# 01 - 入门与 LCEL 心智模型

> 🔗 **想看底层原理？** 本章讲的「调模型、解析返回」，在 node-llm 系列有最简单的原生 `fetch` 实现，零依赖、不装任何框架。对照阅读，秒懂 LangChain 帮你封装了什么：
> - [node-llm/01 - 最小请求与响应解析](/node-llm/01-最小请求与响应解析)

## 本章概述

> 如果你只会 `fetch` 裸调 OpenAI，很快就会被重复的胶水代码淹没：手拼 prompt、手动 `JSON.stringify` body、手动检查 `res.ok`、手动 `res.json()`、手动取 `choices[0]`……LangChain.js 把这些变成**声明式的积木**。本章建立全局心智模型：包结构、LCEL、三件套、一次调用的完整流程。

## 一、LangChain.js 是什么

LangChain.js 是用于**构建 LLM 应用**的框架。一句话概括：

> 它把「拼 prompt、调模型、解析返回、调用工具、检索知识、管理记忆」这些 LLM 应用的通用零件，抽象成**可互操作、可组合**的标准组件，并用统一的 Runnable 接口串成管道。

### 与「直接调 OpenAI SDK」的对比

回想 node-llm 第 1 章的最小请求：拼 URL、拼 headers、`JSON.stringify` body、检查 `res.ok`、`res.json()`、取 `choices[0].message.content`。每一步都要自己写。LangChain 把这些封装成了组件：

| 维度     | 原生 fetch（node-llm）        | LangChain.js                                |
| -------- | ----------------------------- | ------------------------------------------- |
| 请求     | 手动 `fetch` + headers + body | `ChatOpenAI.invoke(messages)`               |
| Prompt   | 手动拼字符串                  | `ChatPromptTemplate` 模板 + 变量插值        |
| 模型切换 | 改 SDK、改调用方式            | 换 `ChatOpenAI` / `ChatAnthropic`，链不变   |
| 输出解析 | 手动取 `choices[0].message`   | `StringOutputParser` / `withStructuredOutput` |
| 流式     | 自己处理 `for await`          | 统一 `.stream()`                            |
| 工具调用 | 手动循环 `tool_calls`         | `bindTools` + LangGraph 自动循环            |

> **关键认知**：LangChain 没有魔法，它内部就是 `fetch`。你在 node-llm 第 1 章手写的那些代码，LangChain 用组件包了一层。理解了原生实现，再用 LangChain 就知道每一步对应什么。

## 二、包结构全景

LangChain.js 拆成多个小包，按需安装：

| 包                         | 职责                                                                             |
| -------------------------- | -------------------------------------------------------------------------------- |
| `@langchain/core`          | 核心抽象：prompts / messages / runnables / output_parsers / tools / documents    |
| `langchain`                | 高层 API（如 `createAgent`）与经典链                                             |
| `@langchain/openai`        | `ChatOpenAI`、`OpenAIEmbeddings`                                                 |
| `@langchain/anthropic`     | `ChatAnthropic`                                                                  |
| `@langchain/langgraph`     | Agent 图编排：`createReactAgent`、`StateGraph`、`MessagesState`、`InMemoryStore` |
| `@langchain/textsplitters` | `RecursiveCharacterTextSplitter`                                                 |
| `@langchain/classic/...`   | 经典模块：document_loaders、vectorstores/memory 等                               |

安装时按需组合：

::: code-group

```bash [npm]
# 三件套最小集
npm install langchain @langchain/openai @langchain/core
# Agent 编排
npm install @langchain/langgraph @langchain/core
# 可选：Anthropic
npm install @langchain/anthropic
# 文本切分
npm install @langchain/textsplitters
```

```bash [pip]
# 三件套最小集
pip install langchain langchain-openai langchain-core
# Agent 编排
pip install langgraph langchain-core
# 可选：Anthropic
pip install langchain-anthropic
# 文本切分
pip install langchain-text-splitters
```

:::

> 对比 node-llm：那边是**零依赖**，这边装一堆包。代价是包体积，换来的是组件化、流式、工具循环等开箱即用能力。

## 三、安装与环境变量

::: code-group

```bash [npm]
npm init -y
npm install langchain @langchain/openai @langchain/core
```

```bash [pip]
python -m venv .venv
source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install langchain langchain-openai langchain-core
```

:::

环境变量通过 `.env` 注入（模型客户端会自动读取）：

```bash
# .env
OPENAI_API_KEY=sk-xxxxxxxx
ANTHROPIC_API_KEY=sk-ant-xxxxxxxx   # 用 Claude 时需要
```

> 模型对象也支持构造参数显式传 `apiKey`，但推荐用环境变量，避免密钥进代码。这点和 node-llm 第 1 章「永远用 `process.env`」的原则一致。

## 四、最大心智模型：LCEL - 一切皆 Runnable

这是学 LangChain 最需要建立的核心认知。

**LCEL（LangChain Expression Language）** 的核心就一句话：

> 所有组件都实现 `Runnable` 接口（`invoke` / `stream` / `batch`），因此都可以用 `.pipe()` 像水管一样串联。

| 概念       | 含义                                                   |
| ---------- | ------------------------------------------------------ |
| `Runnable` | 所有组件的统一接口，提供 `invoke` / `stream` / `batch` |
| `.pipe()`  | 把上一步的输出作为下一步的输入，串成链                 |
| 链         | 多个 Runnable 用 `.pipe()` 串起来形成的管道            |

> **LCEL 的本质**就是 node-llm 第 8 章手写 SDK 时 `request` -> `chat` -> `parse` 的串联，只不过 LangChain 把它抽象成了统一的 `.pipe()` 协议。想理解 `.pipe()` 底层在干嘛，看 [node-llm/08](/node-llm/08-封装为简易版SDK) 自己封装 SDK 的过程。

## 五、三件套最小示例

最经典的「三件套」：Prompt -> Model -> Parser。

::: code-group

```typescript
import { ChatOpenAI } from '@langchain/openai';
import { ChatPromptTemplate } from '@langchain/core/prompts';
import { StringOutputParser } from '@langchain/core/output_parsers';

// 1. 模型 2. 提示模板 3. 输出解析器 -- 三个都是 Runnable
const model = new ChatOpenAI({ model: 'gpt-4o-mini', temperature: 0 });
const prompt = ChatPromptTemplate.fromMessages([
  ['system', '你是一个有用的助手。'],
  ['human', '{user_input}'],
]);
const parser = new StringOutputParser();

// 用 .pipe() 串成链：prompt -> model -> parser
const chain = prompt.pipe(model).pipe(parser);

const result = await chain.invoke({ user_input: '你好' });
console.log(result); // "你好！有什么可以帮你的吗？"
```

```python
from langchain_openai import ChatOpenAI
from langchain_core.prompts import ChatPromptTemplate
from langchain_core.output_parsers import StringOutputParser

# 1. 模型 2. 提示模板 3. 输出解析器 -- 三个都是 Runnable
model = ChatOpenAI(model='gpt-4o-mini', temperature=0)
prompt = ChatPromptTemplate.from_messages([
    ('system', '你是一个有用的助手。'),
    ('human', '{user_input}'),
])
parser = StringOutputParser()

# 用 | 串成链：prompt -> model -> parser
chain = prompt | model | parser

result = chain.invoke({'user_input': '你好'})
print(result)  # "你好！有什么可以帮你的吗？"
```

:::

**对照 node-llm 第 1 章的原生写法**：

```javascript
// node-llm 的原生 fetch（被 LangChain 三件套封装的就是这些）
const res = await fetch(url, {
  method: 'POST',
  headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({
    model: 'gpt-4o-mini',
    messages: [
      { role: 'system', content: '你是一个有用的助手。' },
      { role: 'user', content: '你好' },
    ],
  }),
});
const data = await res.json();
const result = data.choices[0].message.content; // 手动取 content
```

三件套把 `fetch` + `headers` + `body` 拼装（Model 干）、`messages` 拼装（Prompt 干）、`choices[0].message.content` 取值（Parser 干）这三件事，分给了三个组件。**数据像水一样从 prompt 流向 model，再流向 parser**。

## 六、组件全景

```
                        ┌─────────────────────────┐
                        │    一次 LLM 调用管道     │
                        └─────────────────────────┘
                                    │
   ┌────────────┬────────────┬──────┴───────┬────────────┬────────────┐
   ▼            ▼            ▼              ▼            ▼            ▼
 Prompts     Messages     Models      Output Parsers   Tools      Retriever
 (模板)     (对话表示)   (ChatModel)   (解析/结构化)   (函数)     (向量检索)
   │            │            │              │            │            │
   └────────────┴────────────┴──────┬───────┴────────────┴────────────┘
                                    ▼
                          全部实现 Runnable 接口
                          全部可用 .pipe() 串联
                                    │
                                    ▼
                  LangGraph 在管道之上做 Agent 图编排
                 （createReactAgent / StateGraph / entrypoint）
```

后续每篇逐一拆解：02 讲前四个基础组件，04 讲 Tools，06 讲 Retriever，05 讲 LangGraph 编排。

## 七、一次调用的完整流程

理解这张图，就理解了 LangChain.js 的一半：

```
调用 chain.invoke({ user_input: "你好" })
        │
        ▼
  1. prompt.render({ user_input: "你好" })
     │   把变量插值进模板，生成消息列表
     └─-> [SystemMessage, HumanMessage("你好")]
        │
        ▼
  2. model.invoke(messages)
     │   把消息列表发给 LLM（内部就是 fetch）
     └─-> AIMessage("你好！有什么可以帮你的吗？")
        │
        ▼
  3. parser.parse(aiMessage)
     │   从 AIMessage 里取出字符串
     └─-> "你好！有什么可以帮你的吗？"
        │
        ▼
  最终返回字符串结果
```

三件套的本质：**Prompt 负责「把变量变成消息」，Model 负责「把消息变成 AI 消息」，Parser 负责「把 AI 消息变成你要的格式」**。

> 对照 node-llm 第 1 章：步骤 2 的 `model.invoke` 内部，就是你在 node-llm 手写的那个 `chat()` 函数——`fetch` + headers + body + `res.json()`。LangChain 把它包成了 `ChatOpenAI` 类。

## 常见陷阱与最佳实践

- **包版本不兼容**：`@langchain/core` 是基石，所有 `@langchain/*` 包要和它版本对齐。遇到莫名其妙的类型错误，先检查 `core` 版本。
- **API Key 进代码**：别 `new ChatOpenAI({ apiKey: 'sk-xxx' })` 写死。用 `.env` + `dotenv`，和 node-llm 一样。
- **model 名写错**：`gpt-4o-mini` 不是 `gpt-4o_minip`。模型名错了会 404，且报错信息不一定直白。
- **忘记 `.pipe()` 是 Runnable**：`chain` 本身也是 Runnable，可以继续被 `.pipe()`。链可以无限组合，但别套太深，可读性会变差。
- **temperature 默认值**：不传时各模型默认不同。生产场景建议显式指定（0 适合抽取/分类，0.7 适合对话）。
- **不要在链里混用同步阻塞**：所有 `invoke` 都是 `async`，忘记 `await` 会拿到 Promise 对象而非结果。

## 速查表

| 项           | 关键信息                                                  |
| ------------ | --------------------------------------------------------- |
| 核心包       | `@langchain/core` / `langchain` / `@langchain/openai`     |
| Agent 包     | `@langchain/langgraph`                                    |
| 统一接口     | `Runnable`：`invoke` / `stream` / `batch`                 |
| 串联方式     | `.pipe()`                                                 |
| 三件套       | `ChatPromptTemplate` -> `ChatModel` -> `StringOutputParser` |
| 环境变量     | `OPENAI_API_KEY` / `ANTHROPIC_API_KEY`                    |
| 文本切分包   | `@langchain/textsplitters`                                |
| 经典模块路径 | `@langchain/classic/...`                                  |

## 小结

- LangChain.js = **一组实现 Runnable 接口的可组合组件 + 用 `.pipe()` 串成的管道**。
- 它没有魔法，内部就是 `fetch`——你在 node-llm 第 1 章手写的请求代码，被 LangChain 包成了 `ChatOpenAI` 等组件。
- LCEL 的 `.pipe()` 本质是 node-llm 第 8 章 SDK 封装里 `request -> chat -> parse` 的串联，只不过抽象成了统一协议。
- 三件套（Prompt -> Model -> Parser）是后续所有内容的基石。

下一篇，逐个拆解四大基础组件：Messages、Models、Prompts、Output Parsers——见 [02 核心组件](/langchainjs/02-核心组件)。
