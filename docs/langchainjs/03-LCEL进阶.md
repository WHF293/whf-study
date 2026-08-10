# 03 - LCEL 进阶：Runnable / 并行 / 流式 / 结构化输出

> 🔗 **想看底层原理？** 本章讲的 `.pipe()` 串联、`invoke`/`stream` 接口，在 node-llm 系列有两处对应：第 3 章手写多轮对话的函数串联，第 8 章自己封装 SDK 时 `request -> chat -> parse` 的组合。对照阅读，秒懂 LCEL 的 `.pipe()` 本质就是手动串联的抽象：
> - [node-llm/03 - 多轮对话与历史维护](/node-llm/03-多轮对话与历史维护)
> - [node-llm/08 - 封装为简易版SDK](/node-llm/08-封装为简易版SDK)

## 本章概述

> 第 1、2 章用了三件套和 `.pipe()`，但 LCEL 的能力远不止线性串联。本章吃透 Runnable 接口的三种调用方式、并行分支、流式输出与结构化输出--掌握这些，你就能表达绝大多数应用链。

## 一、Runnable 接口：LCEL 的核心契约

LCEL 的全部魔法都建立在 `Runnable` 接口上。每个组件都实现这三个方法：

| 方法     | 作用                           | 典型场景     |
| -------- | ------------------------------ | ------------ |
| `invoke` | 单次输入 -> 单次输出           | 普通调用     |
| `stream` | 输入 -> 异步迭代器（分块产出） | 流式打字效果 |
| `batch`  | 数组输入 -> 数组输出           | 批量并发处理 |

::: code-group

```typescript
const chain = prompt.pipe(model).pipe(parser);

// 三种调用方式，同一个链
await chain.invoke({ user_input: '你好' }); // 单次
for await (const chunk of await chain.stream({ user_input: '你好' })) {
  /* 流式 */
}
await chain.batch([{ user_input: 'A' }, { user_input: 'B' }]); // 批量
```

```python
chain = prompt | model | parser

# 三种调用方式，同一个链
chain.invoke({'user_input': '你好'})  # 单次
for chunk in chain.stream({'user_input': '你好'}):
    pass  # 流式
chain.batch([{'user_input': 'A'}, {'user_input': 'B'}])  # 批量
```

:::

**对照 node-llm**：node-llm 第 1 章的 `chat()` 函数只有「单次调用」。想流式？得自己处理 `res.body` 的 `for await`。想批量？得自己 `Promise.all`。LangChain 的 Runnable 把这三种模式统一成了接口，一旦用 `.pipe()` 拼好链，三种调用自动可用。

> 这正是 node-llm 第 8 章封装 SDK 时想做的事--把 `chat` 方法扩展成支持流式/批量。LangChain 的 Runnable 接口是这套思路的完整版。

## 二、.pipe() 与 RunnableSequence

`.pipe()` 是最直观的串联方式，等价于用 `RunnableSequence.from([...])` 显式构造：

::: code-group

```typescript
import { RunnableSequence } from '@langchain/core/runnables';

// 两种写法等价
const chain1 = prompt.pipe(model).pipe(parser);

const chain2 = RunnableSequence.from([prompt, model, parser]);
```

```python
from langchain_core.runnables import RunnableSequence

# 两种写法等价
chain1 = prompt | model | parser

chain2 = RunnableSequence(prompt, model, parser)
```

:::

| 方式                    | 何时用                                     |
| ----------------------- | ------------------------------------------ |
| `.pipe()`               | 线性链，可读性最好                         |
| `RunnableSequence.from` | 需要把链作为整体传给别处、或想清晰列出步骤 |

链可以继续作为组件被别人 `.pipe()`，组合性是 LCEL 的本质：

```typescript
// chain1 本身是个 Runnable，可以再被别人 pipe
const bigger = somePreprocess.pipe(chain1).pipe(somePostprocess);
```

> 对照 node-llm 第 8 章的 `MlOpenAI` 类：那里的 `request -> chat -> ask` 是硬编码的调用关系；LCEL 的 `.pipe()` 把它变成了**任意组件可组合**的协议。本质都是「上一步输出喂给下一步」，但 LCEL 更通用。

## 三、RunnablePassthrough 与并行分支

很多时候一条链需要**同时准备多个输入字段**（比如 RAG 里要同时取「上下文」和透传「问题」）。用一个对象，每个 key 是一条并行分支：

::: code-group

```typescript
import { RunnablePassthrough, RunnableSequence } from '@langchain/core/runnables';

const ragChain = RunnableSequence.from([
  {
    // 两个 key 并行执行，结果合并成 { context, question } 给下游
    context: retriever.pipe(formatDocs), // 检索并格式化
    question: new RunnablePassthrough(), // 原样透传输入
  },
  prompt, // 拿到 { context, question } 渲染
  llm,
  new StringOutputParser(),
]);
```

```python
from langchain_core.runnables import RunnablePassthrough
from langchain_core.output_parsers import StrOutputParser

rag_chain = (
    {
        # 两个 key 并行执行，结果合并成 { context, question } 给下游
        'context': retriever | format_docs,  # 检索并格式化
        'question': RunnablePassthrough(),  # 原样透传输入
    }
    | prompt  # 拿到 { context, question } 渲染
    | llm
    | StrOutputParser()
)
```

:::
```

| 工具                  | 作用                                 |
| --------------------- | ------------------------------------ |
| `RunnablePassthrough` | 把输入原样透传到一个 key             |
| 对象 + 多 key         | 并行跑多个分支，结果合并成对象给下游 |

> 这是 LCEL 处理「多输入」的标准模式，RAG 链几乎都长这样（见第 06 篇）。对象的每个 value 都必须是 Runnable，普通函数要包成 `RunnableLambda`。

## 四、流式输出 stream()

流式让用户边生成边看到文字，体验远好于等满整段。因为所有 Runnable 都支持 `stream`，链的流式几乎零成本：

::: code-group

```typescript
const chain = prompt.pipe(model).pipe(parser);

// 逐块产出，每个 chunk 是一小段字符串
for await (const chunk of await chain.stream({ user_input: '讲个长点的故事' })) {
  process.stdout.write(chunk);
}
```

```python
chain = prompt | model | parser

# 逐块产出，每个 chunk 是一小段字符串
for chunk in chain.stream({'user_input': '讲个长点的故事'}):
    print(chunk, end='', flush=True)
```

:::

```
输入 ─▶ prompt ─▶ model (逐 token 产出) ─▶ parser (逐块透传) ─▶ 输出
                                                        │
                                          for await 消费每个 chunk
```

**对照 node-llm**：node-llm 全系列都是非流式（`res.json()` 一次拿全）。要做流式，得自己 `fetch` 时读 `res.body` 这个 ReadableStream，手动 `for await` 解析 SSE。LangChain 的 `.stream()` 把这些封装了--链尾直接拿到逐块字符串。

> `stream` 会把中间节点的流式输出逐级透传到链尾，不需要手动拼接。配合前端 SSE，就能做出 ChatGPT 那样的打字效果。

## 五、结构化输出 withStructuredOutput

让模型返回**严格符合 schema 的对象**，是构建可靠应用的关键。LangChain 推荐 `withStructuredOutput`，传入 zod schema：

::: code-group

```typescript
import * as z from 'zod';

const schema = z.object({
  people: z.array(
    z.object({
      name: z.string().describe('姓名'),
      age: z.number().describe('年龄'),
    })
  ),
});

// 把模型包成一个「输出结构化对象」的模型
const structuredLlm = model.withStructuredOutput(schema);

const res = await structuredLlm.invoke('John 25 岁，Jane 30 岁。');
// res = { people: [{ name: "John", age: 25 }, { name: "Jane", age: 30 }] }
```

```python
from pydantic import BaseModel, Field


class Person(BaseModel):
    name: str = Field(description='姓名')
    age: int = Field(description='年龄')


class People(BaseModel):
    people: list[Person]


# 把模型包成一个「输出结构化对象」的模型
structured_llm = model.with_structured_output(People)

res = structured_llm.invoke('John 25 岁，Jane 30 岁。')
# res = People(people=[Person(name='John', age=25), Person(name='Jane', age=30)])
```

:::

| 选项          | 作用                                 |
| ------------- | ------------------------------------ |
| `includeRaw`  | 设为 `true` 同时拿回原始 `AIMessage` |
| `.describe()` | 给字段加描述，引导模型填对值         |

```typescript
// 同时拿原始消息和结构化结果
const structuredLlm = model.withStructuredOutput(schema, { includeRaw: true });
const { raw, parsed } = await structuredLlm.invoke('...');
// raw: AIMessage, parsed: 符合 schema 的对象
```

**对照 node-llm**：node-llm 第 7 章的 `maybeRemember` 函数让模型返回 JSON，是手动 `JSON.parse(data.choices[0].message.content)`，还要 `try/catch` 容错。`withStructuredOutput` 内部用 function calling 或 JSON mode 保证输出符合 schema，比手写 parse 稳得多。

> `withStructuredOutput` 内部根据模型能力选 function calling 或 JSON mode。字段上的 `.describe()` 会被转成 schema 说明喂给模型，相当于「带注释的字段」。

## 六、完整示例：结构化抽取链

把模板、结构化输出串起来，做一个从文本抽取信息的小应用：

::: code-group

```typescript
import { ChatOpenAI } from '@langchain/openai';
import { ChatPromptTemplate } from '@langchain/core/prompts';
import * as z from 'zod';

const model = new ChatOpenAI({ model: 'gpt-4o-mini', temperature: 0 });

const prompt = ChatPromptTemplate.fromMessages([
  ['system', '从用户输入中抽取人物信息。'],
  ['human', '{text}'],
]);

const schema = z.object({
  people: z.array(
    z.object({
      name: z.string().describe('姓名'),
      age: z.number().describe('年龄'),
    })
  ),
});

// 模板渲染 -> 结构化模型
const extractChain = prompt.pipe(model.withStructuredOutput(schema));

const res = await extractChain.invoke({ text: 'John 25 岁，Jane 30 岁。' });
console.log(res);
// { people: [ { name: 'John', age: 25 }, { name: 'Jane', age: 30 } ] }
```

```python
from langchain_openai import ChatOpenAI
from langchain_core.prompts import ChatPromptTemplate
from pydantic import BaseModel, Field


class Person(BaseModel):
    name: str = Field(description='姓名')
    age: int = Field(description='年龄')


class People(BaseModel):
    people: list[Person]


model = ChatOpenAI(model='gpt-4o-mini', temperature=0)

prompt = ChatPromptTemplate.from_messages([
    ('system', '从用户输入中抽取人物信息。'),
    ('human', '{text}'),
])

# 模板渲染 -> 结构化模型
extract_chain = prompt | model.with_structured_output(People)

res = extract_chain.invoke({'text': 'John 25 岁，Jane 30 岁。'})
print(res)
# people=[Person(name='John', age=25), Person(name='Jane', age=30)]
```

:::

整条链的数据流：

```
{ text: "..." }
    │
    ▼  prompt.render
[SystemMessage, HumanMessage]
    │
    ▼  structuredLlm.invoke (内部 function calling)
{ people: [...] }   ← 直接是 JS 对象，无需手动解析
```

## 与原生实现对比

| 能力     | node-llm 原生写法                         | LangChain LCEL                       |
| -------- | ----------------------------------------- | ------------------------------------ |
| 串联     | 函数嵌套 `parse(chat(prompt))`            | `.pipe()` / `RunnableSequence.from`  |
| 流式     | 自己读 `res.body` + 解析 SSE              | `.stream()` 自动透传                 |
| 批量     | 自己 `Promise.all`                        | `.batch([...])`                      |
| 并行分支 | 自己拼对象                                | `{ keyA, keyB }` + `RunnablePassthrough` |
| 结构化   | 手动 `JSON.parse` + `try/catch`           | `withStructuredOutput(zod)`          |

## 常见陷阱与最佳实践

- **`.pipe()` 类型不匹配**：上一步输出类型要和下一步输入类型对上。Prompt 输出消息列表，Model 接收消息列表-对得上。如果你在中间塞了个返回字符串的函数，Model 就接不住了。用 `RunnableLambda` 包裹自定义函数并标注类型。
- **`stream` 忘记 `await`**：`chain.stream(input)` 返回的是 `Promise<AsyncIterable>`，要先 `await` 再 `for await`。写成 `for await (const c of await chain.stream(input))`。
- **结构化 schema 太复杂**：嵌套过深的 zod schema 模型容易填错。尽量扁平，用 `.describe()` 把字段含义讲清楚。
- **`withStructuredOutput` 不支持所有模型**：老模型可能不支持 function calling。用前确认模型能力，否则降级到 JSON mode 或手写 parser。
- **并行分支里混入普通函数**：对象 value 必须是 Runnable。普通函数 `x => x.toUpperCase()` 要包成 `RunnableLambda.from(x => x.toUpperCase())`。
- **流式中途不能改链**：链是静态的，`stream` 只是按链跑。要动态分支用第 05 篇的 LangGraph。

## 速查表

| 任务           | 关键代码                                                   |
| -------------- | ---------------------------------------------------------- |
| 单次调用       | `chain.invoke(input)`                                      |
| 流式           | `for await (const c of await chain.stream(input))`         |
| 批量           | `chain.batch([i1, i2])`                                    |
| 显式构造链     | `RunnableSequence.from([a, b, c])`                         |
| 透传输入       | `new RunnablePassthrough()`                                |
| 并行分支       | `{ keyA: runnableA, keyB: runnableB }`                     |
| 包裹普通函数   | `RunnableLambda.from(fn)`                                  |
| 结构化输出     | `model.withStructuredOutput(zodSchema)`                    |
| 同时拿原始消息 | `model.withStructuredOutput(schema, { includeRaw: true })` |

## 小结

- LCEL 的核心是 **Runnable 统一接口（invoke/stream/batch）+ `.pipe()` 串联**。
- `.pipe()` 的本质是 node-llm 第 8 章 SDK 封装里 `request -> chat -> parse` 的串联抽象，只不过通用化了。
- `RunnablePassthrough` + 对象实现并行分支，`withStructuredOutput` 实现结构化输出，比手写 `JSON.parse` 稳。
- 流式是 LCEL 的大杀器：链拼好，`.stream()` 直接用，不用自己处理 SSE。

下一篇，给模型装上工具，让它变成能行动的智能体--见 [04 工具与 Agent](/langchainjs/04-工具与Agent)。
