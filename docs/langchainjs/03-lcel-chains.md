# 03 - LCEL 链式调用与结构化输出

> 面向：已读懂三件套、想掌握 LCEL 全部能力的开发者
> 目标：吃透 Runnable 接口、并行分支、流式与结构化输出，能写复杂链

---

## 一、Runnable 接口：LCEL 的核心契约

LCEL 的全部魔法都建立在 `Runnable` 接口上。每个组件都实现这三个方法：

| 方法     | 作用                           | 典型场景     |
| -------- | ------------------------------ | ------------ |
| `invoke` | 单次输入 -> 单次输出           | 普通调用     |
| `stream` | 输入 -> 异步迭代器（分块产出） | 流式打字效果 |
| `batch`  | 数组输入 -> 数组输出           | 批量并发处理 |

```typescript
const chain = prompt.pipe(model).pipe(parser);

// 三种调用方式，同一个链
await chain.invoke({ user_input: '你好' }); // 单次
for await (const chunk of await chain.stream({ user_input: '你好' })) {
	/* 流式 */
}
await chain.batch([{ user_input: 'A' }, { user_input: 'B' }]); // 批量
```

> 一旦用 `.pipe()` 拼好链，`invoke` / `stream` / `batch` 自动可用，不用为流式或并发单独写代码。这是 LCEL 最大的工程价值。

---

## 二、.pipe() 与 RunnableSequence

`.pipe()` 是最直观的串联方式，等价于用 `RunnableSequence.from([...])` 显式构造：

```typescript
import { RunnableSequence } from '@langchain/core/runnables';

// 两种写法等价
const chain1 = prompt.pipe(model).pipe(parser);

const chain2 = RunnableSequence.from([prompt, model, parser]);
```

| 方式                    | 何时用                                     |
| ----------------------- | ------------------------------------------ |
| `.pipe()`               | 线性链，可读性最好                         |
| `RunnableSequence.from` | 需要把链作为整体传给别处、或想清晰列出步骤 |

链可以继续作为组件被别人 `.pipe()`，组合性是 LCEL 的本质：

```typescript
// chain1 本身是个 Runnable，可以再被别人 pipe
const bigger = somePreprocess.pipe(chain1).pipe(somePostprocess);
```

---

## 三、RunnablePassthrough 与并行分支

很多时候一条链需要**同时准备多个输入字段**（比如 RAG 里要同时取「上下文」和透传「问题」）。用一个对象，每个 key 是一条并行分支：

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

| 工具                  | 作用                                 |
| --------------------- | ------------------------------------ |
| `RunnablePassthrough` | 把输入原样透传到一个 key             |
| 对象 + 多 key         | 并行跑多个分支，结果合并成对象给下游 |

> 这是 LCEL 处理「多输入」的标准模式，RAG 链几乎都长这样。对象的每个 value 都必须是 Runnable，普通函数要包成 `RunnableLambda`。

---

## 四、流式输出 stream()

流式让用户边生成边看到文字，体验远好于等满整段。因为所有 Runnable 都支持 `stream`，链的流式几乎零成本：

```typescript
const chain = prompt.pipe(model).pipe(parser);

// 逐块产出，每个 chunk 是一小段字符串
for await (const chunk of await chain.stream({ user_input: '讲个长点的故事' })) {
	process.stdout.write(chunk);
}
```

```
输入 ─▶ prompt ─▶ model (逐 token 产出) ─▶ parser (逐块透传) ─▶ 输出
                                                        │
                                          for await 消费每个 chunk
```

> `stream` 会把中间节点的流式输出逐级透传到链尾，不需要手动拼接。配合前端 SSE，就能做出 ChatGPT 那样的打字效果。

---

## 五、结构化输出 withStructuredOutput

让模型返回**严格符合 schema 的对象**，是构建可靠应用的关键。LangChain 推荐 `withStructuredOutput`，传入 zod schema：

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

> `withStructuredOutput` 内部根据模型能力选 function calling 或 JSON mode，比手写 parser + 修提示词稳得多。字段上的 `.describe()` 会被转成 schema 说明喂给模型，相当于「带注释的字段」。

---

## 六、完整示例：结构化抽取链

把模板、结构化输出串起来，做一个从文本抽取信息的小应用：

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

---

## 速查表

| 任务           | 关键代码                                                   |
| -------------- | ---------------------------------------------------------- |
| 单次调用       | `chain.invoke(input)`                                      |
| 流式           | `for await (const c of await chain.stream(input))`         |
| 批量           | `chain.batch([i1, i2])`                                    |
| 显式构造链     | `RunnableSequence.from([a, b, c])`                         |
| 透传输入       | `new RunnablePassthrough()`                                |
| 并行分支       | `{ keyA: runnableA, keyB: runnableB }`                     |
| 结构化输出     | `model.withStructuredOutput(zodSchema)`                    |
| 同时拿原始消息 | `model.withStructuredOutput(schema, { includeRaw: true })` |

---

## 一句话总结

LCEL 的核心是 **Runnable 统一接口 + `.pipe()` 串联**，配合 `RunnablePassthrough` 并行分支与 `withStructuredOutput` 结构化输出，足以表达绝大多数应用链。

下一篇，给模型装上工具，让它变成能行动的智能体。
