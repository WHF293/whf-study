# 第 8 章：封装为简易版 SDK（TypeScript）

## 本章概述

> 系列开头我们说过一句话：「SDK 不是魔法，它就是对 `fetch` 的封装」。前七章你亲手用原生 `fetch` 走通了请求、人设、历史、工具、向量、记忆、整合案例--现在，你完全有能力把这套散装代码封装成一个**有类型、有重试、好复用**的 SDK。本章就用 TypeScript 做一个简易版 openai SDK，完成「理解底层 -> 自己造轮子」的闭环。

这一章不再讲新的 LLM 能力，而是讲**工程化封装**：如何把前七章重复出现的 `fetch` + `JSON.stringify` + `res.ok` 检查，收拢成一个像官方 SDK 那样好用的客户端类。

## 8.1 为什么要封装：散装代码的痛点

回顾前七章的代码，每次请求都要重复这套样板：

```typescript
// 散装写法：每个调用点都重复这些
const res = await fetch(url, {
  method: 'POST',
  headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ model, messages }),
});
if (!res.ok) { /* 手动处理错误 */ }
const data = await res.json();
data.choices[0].message.content; // data 是 any，没有类型提示
```

痛点一目了然：

| 痛点             | 散装写法的问题                       | SDK 封装的解法                |
| :--------------- | :----------------------------------- | :--------------------------- |
| 重复样板         | 每处都拼 headers/body               | 封装进客户端方法，一处维护   |
| 无类型           | 返回 `any`，靠记忆取 `choices[0]`   | TS 接口约束，IDE 自动提示    |
| 错误难判         | 抛字符串，只能看 message            | 自定义 `ApiError`，能 `instanceof` |
| 无重试           | 429/5xx 直接报错挂掉                | 内置指数退避重试             |
| 无超时           | 网络卡死时请求永远挂起              | `AbortController` 超时取消   |
| 配置散落         | apiKey、model 到处传                | 构造函数一次性注入           |

> **封装的目标**：让调用方只关心「问什么」，不关心「怎么发」。这正是官方 `openai` SDK 做的事--你现在自己做一个简易版。

## 8.2 TS 项目搭建

目录结构：

```
sdk/                     ← 新建一个目录放以下文件
├── package.json        # 依赖与脚本
├── tsconfig.json        # TS 配置
├── types.ts             # 类型定义
├── client.ts            # MlOpenAI 核心类
└── example.ts           # 使用示例
```

`tsconfig.json`（关键：NodeNext 模式 + strict）：

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true
  }
}
```

`package.json`：

```json
{
  "name": "mini-openai-sdk",
  "type": "module",
  "scripts": {
    "example": "tsx example.ts"
  },
  "devDependencies": {
    "tsx": "^4.7.0",
    "typescript": "^5.4.0",
    "@types/node": "^20.11.0"
  }
}
```

运行（无需手动编译，`tsx` 直接跑 `.ts`）：

```bash
cd sdk
npm install
$env:OPENAI_API_KEY = "sk-xxxxxx"
npx tsx example.ts
```

> **运行时依然零依赖**：SDK 内部只用 Node 18+ 的全局 `fetch`，`typescript`/`tsx` 只是开发期工具（类型检查 + 免编译运行）。生产构建后跑的是编译出的 `.js`，运行时零依赖。这和官方 SDK 用 `axios`/`node-fetch` 的依赖形成对比--我们的更轻。

> **TS ESM 的坑**：`module: NodeNext` 下，import 路径**必须带 `.js` 扩展名**（`from './types.js'`），即使源文件是 `.ts`。这是 Node ESM 规范要求，TS 只能遵守。第一次写 TS ESM 必踩。

## 8.3 类型定义：让 API 契约清晰

SDK 的灵魂是类型。把 OpenAI 的请求/响应结构用 TS 接口描述出来，调用方就有自动提示，编译期就能挡住一堆错：

```typescript
// types.ts -- API 契约的类型定义

// 角色：四种消息角色
export type Role = 'system' | 'user' | 'assistant' | 'tool';

// 消息：对话的基本单位
export interface Message {
  role: Role;
  content: string | null;        // 工具调用时 content 可能为 null
  tool_calls?: ToolCall[];        // 仅 assistant 调工具时有
  tool_call_id?: string;          // 仅 role:'tool' 时有
}

// 工具调用：模型要求调某个工具
export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string }; // arguments 是 JSON 字符串
}

// 工具定义：告诉模型有哪些能力
export interface Tool {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: object; // JSON Schema
  };
}

// 结束原因
export type FinishReason = 'stop' | 'length' | 'tool_calls' | 'content_filter';

// 响应结构
export interface Choice {
  index: number;
  message: Message;
  finish_reason: FinishReason;
}

export interface Usage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
}

export interface ChatCompletionResponse {
  id: string;
  model: string;
  choices: Choice[];
  usage: Usage;
}

// 客户端配置
export interface ClientOptions {
  apiKey?: string;       // 默认从 process.env.OPENAI_API_KEY 读
  baseURL?: string;      // 默认官方端点
  model?: string;        // 默认 gpt-4o-mini
  timeout?: number;      // 超时 ms，默认 30000
  maxRetries?: number;   // 重试次数，默认 2
}
```

> **类型即文档**：有了这些接口，调用方写 `messages: Message[]` 时 IDE 会提示 `role` 只能填四个值之一，写 `res.choices[0].message.content` 时知道是 `string | null`。这是散装 `any` 代码给不了的体验。

## 8.4 错误类型化：ApiError

散装代码抛的是普通 `Error`，调用方只能看 `message` 字符串。SDK 应该抛类型化错误，让调用方能 `instanceof` 判断：

```typescript
// client.ts（片段）-- 自定义错误
export class ApiError extends Error {
  constructor(
    public status: number,      // HTTP 状态码
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

// 调用方可以这样精准处理
try {
  await client.chat.completions.create({ messages });
} catch (e) {
  if (e instanceof ApiError) {
    if (e.status === 429) console.log('限流了，稍后重试');
    else if (e.status === 401) console.log('Key 无效');
  } else {
    throw e; // 非预期错误继续抛
  }
}
```

## 8.5 核心客户端：MlOpenAI 类

把配置、请求、重试、超时收拢进一个类。对照官方 `new OpenAI({ apiKey })`：

```typescript
// client.ts（片段）-- 底层请求与重试
import type {
  ClientOptions, Message, Tool, ChatCompletionResponse,
} from './types.js';

// ApiError 定义见上一节，同在 client.ts 内，无需额外 import
export class MlOpenAI {
  private apiKey: string;
  private baseURL: string;
  private model: string;
  private timeout: number;
  private maxRetries: number;

  constructor(options: ClientOptions = {}) {
    // 配置注入：显式传入 > 环境变量 > 报错
    this.apiKey = options.apiKey ?? process.env.OPENAI_API_KEY ?? '';
    if (!this.apiKey) throw new Error('缺少 API Key（传 apiKey 或设 OPENAI_API_KEY）');

    this.baseURL = options.baseURL ?? 'https://api.openai.com/v1';
    this.model = options.model ?? 'gpt-4o-mini';
    this.timeout = options.timeout ?? 30_000;
    this.maxRetries = options.maxRetries ?? 2;
  }

  // 底层请求：含超时 + 重试 + 错误类型化
  private async request<T>(path: string, body: object): Promise<T> {
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeout);

      try {
        const res = await fetch(`${this.baseURL}${path}`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
          signal: controller.signal, // 超时取消
        });
        clearTimeout(timer);

        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          const msg = err.error?.message ?? res.statusText;
          // 429/5xx 才重试，4xx（除429）直接抛
          if ((res.status === 429 || res.status >= 500) && attempt < this.maxRetries) {
            await sleep(2 ** attempt * 1000); // 指数退避：1s, 2s, 4s...
            continue;
          }
          throw new ApiError(res.status, msg);
        }
        return (await res.json()) as T; // 泛型让返回有类型
      } catch (e) {
        clearTimeout(timer);
        if (e instanceof ApiError) throw e; // 业务错误不重试
        // 网络错误（fetch reject）重试
        if (attempt < this.maxRetries) {
          await sleep(2 ** attempt * 1000);
          continue;
        }
        throw e;
      }
    }
    throw new Error('达到最大重试次数');
  }
}

function sleep(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms));
}
```

三个工程化要点：

| 能力     | 实现                              | 解决的问题                   |
| :------- | :-------------------------------- | :--------------------------- |
| 超时     | `AbortController` + `setTimeout`  | 网络卡死时请求不会永远挂着   |
| 重试     | `for` 循环 + 指数退避             | 429/5xx 自动重试，调用方无感 |
| 类型化   | 泛型 `<T>` + `ApiError`           | 返回有类型，错误能 instanceof |

> **指数退避**：`2 ** attempt * 1000` 让重试间隔翻倍增长（1s、2s、4s），避免雪崩式重试压垮服务器。这是生产级 SDK 的标配，官方 SDK 也这么做。

## 8.6 封装 chat 与 embeddings

在 `MlOpenAI` 类上挂载 `chat.completions.create` 和 `embeddings.create`，结构对齐官方 SDK：

```typescript
// client.ts（续）-- 高层 API
export class MlOpenAI {
  // ... 上面的 constructor 和 request 不变

  // chat.completions.create —— 对齐官方命名
  chat = {
    completions: {
      create: async (params: {
        messages: Message[];
        tools?: Tool[];
        model?: string;
        temperature?: number;
      }): Promise<ChatCompletionResponse> => {
        return this.request('/chat/completions', {
          model: params.model ?? this.model,
          messages: params.messages,
          tools: params.tools,
          temperature: params.temperature,
        });
      },
    },
  };

  // embeddings.create —— 向量嵌入
  embeddings = {
    create: async (params: {
      input: string | string[];
      model?: string;
    }): Promise<{ data: { embedding: number[]; index: number }[] }> => {
      return this.request('/embeddings', {
        model: params.model ?? 'text-embedding-3-small',
        input: params.input,
      });
    },
  };

  // 便捷方法：一轮对话直接拿文本
  async ask(messages: Message[], tools?: Tool[]): Promise<string> {
    const res = await this.chat.completions.create({ messages, tools });
    return res.choices[0].message.content ?? '';
  }
}
```

> **为什么用 `chat.completions.create` 嵌套结构**？这是为了和官方 SDK 完全对齐，迁移成本为零。你甚至可以全局替换 `OpenAI` 为 `MlOpenAI`，大部分代码照跑。

## 8.7 高层封装：runAgent

第 4 章的 agent 循环有 20 多行，每个项目都要重写。把它封进 SDK，调用方一行搞定：

```typescript
// client.ts（续）-- agent 循环封装
export class MlOpenAI {
  // ... 上面不变

  /**
   * 运行 agent 循环：自动处理工具调用，直到模型给出最终回答
   * @param messages 对话历史（会被原地修改）
   * @param tools 可用工具定义
   * @param runTool 工具执行函数（name, args）-> 结果
   */
  async runAgent(
    messages: Message[],
    tools: Tool[],
    runTool: (name: string, args: Record<string, unknown>) => unknown,
  ): Promise<string> {
    for (let i = 0; i < 10; i++) {
      const res = await this.chat.completions.create({ messages, tools });
      const msg = res.choices[0].message;

      // 没有工具调用 -> 最终回答
      if (res.choices[0].finish_reason !== 'tool_calls') {
        messages.push({ role: 'assistant', content: msg.content });
        return msg.content ?? '';
      }

      // 有工具调用 -> 执行并回传
      messages.push(msg);
      for (const tc of msg.tool_calls!) {
        const args = JSON.parse(tc.function.arguments);
        const result = runTool(tc.function.name, args);
        messages.push({ role: 'tool', tool_call_id: tc.id, content: String(result) });
      }
    }
    return '（达到最大循环次数）';
  }
}
```

对比散装 vs 封装：

```typescript
// 散装（第 4 章）：20+ 行循环手动管 messages / tool_calls / finish_reason
// SDK 封装：一行
const reply = await client.runAgent(messages, tools, (name, args) => {
  if (name === 'get_weather') return getWeather(args.city);
  if (name === 'add') return args.a + args.b;
});
```

> 这就是封装的价值：**把模式沉淀成方法**。前七章你理解了 `runAgent` 内部每一行在干什么，现在它变成一个可复用的工具。

## 8.8 完整使用示例

```typescript
// example.ts -- SDK 使用示例
import { MlOpenAI } from './client.js';
import type { Message, Tool } from './types.js';

const client = new MlOpenAI(); // 从 env 读 key，默认 gpt-4o-mini

// 1. 基础对话（类型化返回）
const res = await client.chat.completions.create({
  messages: [
    { role: 'system', content: '你是蜜璃助手，回答简洁。' },
    { role: 'user', content: '你好' },
  ],
});
console.log(res.choices[0].message.content); // IDE 知道是 string | null
console.log(`用了 ${res.usage.total_tokens} tokens`);

// 2. 工具调用 agent（一行跑循环）
const tools: Tool[] = [
  {
    type: 'function',
    function: {
      name: 'get_weather',
      description: '查询城市天气',
      parameters: {
        type: 'object',
        properties: { city: { type: 'string' } },
        required: ['city'],
      },
    },
  },
];

const messages: Message[] = [{ role: 'user', content: '北京天气怎么样？' }];
const reply = await client.runAgent(messages, tools, (name, args) => {
  if (name === 'get_weather') return '25度晴';
  throw new Error(`未知工具: ${name}`);
});
console.log(reply); // "北京今天 25 度，晴天。"
```

对比官方 `openai` SDK：

```typescript
// 官方 SDK 写法
import OpenAI from 'openai';
const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
const res = await client.chat.completions.create({
  model: 'gpt-4o-mini',
  messages: [{ role: 'user', content: '你好' }],
});
```

我们的 `MlOpenAI` 用法几乎一模一样--因为你已经懂了它内部就是 `fetch`。区别只是官方 SDK 更全（流式、函数调用辅助、更多端点），我们的更轻（运行时零依赖）。

## 常见陷阱与最佳实践

- **import 漏 `.js` 扩展名**：NodeNext 模式下 `from './types'` 会报错，必须 `from './types.js'`。源文件是 `.ts` 但导入写 `.js`，TS 编译时会对应。
- **`strict` 下 `msg.tool_calls!`**：TS 不知道 `tool_calls` 一定存在，要用 `!` 非空断言或显式判断。生产代码建议显式 `if (msg.tool_calls?.length)`。
- **重试只针对 429/5xx**：4xx（参数错误、鉴权失败）重试无用，直接抛。别把所有错误都重试。
- **超时别设太短**：LLM 响应慢，复杂问题可能 10s+。默认 30s 比较稳，流式场景要更长。
- **`AbortController` 兼容性**：Node 18+ 全局可用。低版本要 `import { AbortController } from 'node:abort-controller'`。
- **别在 SDK 里硬编码业务**：`runAgent` 接收 `runTool` 回调，不绑定具体工具。SDK 是通用层，业务逻辑留给调用方。
- **类型导出用 `export type`**：纯类型用 `import type` 引入，编译时会被擦除，不进运行时包。

## 速查表

```
任务                         关键代码
──────────────────────────────────────────────────────────────
实例化客户端                 new MlOpenAI({ apiKey, model })
对话                         client.chat.completions.create({ messages })
嵌入                         client.embeddings.create({ input })
便捷问答                     client.ask(messages)
agent 循环                   client.runAgent(messages, tools, runTool)
错误判断                     if (e instanceof ApiError) { e.status }
运行                         npx tsx example.ts
```

## 小结

- 封装 SDK 的核心收益：类型化（TS 接口）、复用（类方法）、工程化（重试/超时/错误类型化）。
- `MlOpenAI` 类把散装 `fetch` 收拢：`request` 底层处理重试超时，`chat`/`embeddings` 对齐官方命名，`runAgent` 沉淀 agent 模式。
- 运行时依然零依赖（全局 `fetch`），TS 只是开发期工具。
- 用法和官方 `openai` SDK 几乎一致--因为你懂了底层，封装只是把理解固化成代码。

## 附录：完整源码

> 将以下三个文件保存在同一目录（如 `sdk/`），配合 8.2 节的 `tsconfig.json` 与 `package.json` 即可用 `npx tsx example.ts` 运行。

**`types.ts`**--类型定义：

```typescript
// types.ts -- API 契约的类型定义

// 角色：四种消息角色
export type Role = 'system' | 'user' | 'assistant' | 'tool';

// 消息：对话的基本单位
export interface Message {
  role: Role;
  content: string | null;        // 工具调用时 content 可能为 null
  tool_calls?: ToolCall[];        // 仅 assistant 调工具时有
  tool_call_id?: string;          // 仅 role:'tool' 时有
}

// 工具调用：模型要求调某个工具
export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string }; // arguments 是 JSON 字符串
}

// 工具定义：告诉模型有哪些能力
export interface Tool {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: object; // JSON Schema
  };
}

// 结束原因
export type FinishReason = 'stop' | 'length' | 'tool_calls' | 'content_filter';

// 响应结构
export interface Choice {
  index: number;
  message: Message;
  finish_reason: FinishReason;
}

export interface Usage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
}

export interface ChatCompletionResponse {
  id: string;
  model: string;
  choices: Choice[];
  usage: Usage;
}

// 嵌入响应
export interface EmbeddingResponse {
  data: { embedding: number[]; index: number }[];
}

// 客户端配置
export interface ClientOptions {
  apiKey?: string;       // 默认从 process.env.OPENAI_API_KEY 读
  baseURL?: string;      // 默认官方端点
  model?: string;        // 默认 gpt-4o-mini
  timeout?: number;      // 超时 ms，默认 30000
  maxRetries?: number;   // 重试次数，默认 2
}
```

**`client.ts`**--核心客户端：

```typescript
// client.ts -- 简易版 OpenAI SDK 核心实现
import type {
  ClientOptions, Message, Tool, ChatCompletionResponse, EmbeddingResponse,
} from './types.js';

// ─── 错误类型化 ────────────────────────────────────────────
// 让调用方能用 instanceof 精准判断错误类型，而非看字符串
export class ApiError extends Error {
  constructor(
    public status: number, // HTTP 状态码
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

// ─── 核心客户端 ────────────────────────────────────────────
export class MlOpenAI {
  private apiKey: string;
  private baseURL: string;
  private model: string;
  private timeout: number;
  private maxRetries: number;

  constructor(options: ClientOptions = {}) {
    // 配置注入：显式传入 > 环境变量 > 报错
    this.apiKey = options.apiKey ?? process.env.OPENAI_API_KEY ?? '';
    if (!this.apiKey) throw new Error('缺少 API Key（传 apiKey 或设 OPENAI_API_KEY）');

    this.baseURL = options.baseURL ?? 'https://api.openai.com/v1';
    this.model = options.model ?? 'gpt-4o-mini';
    this.timeout = options.timeout ?? 30_000;
    this.maxRetries = options.maxRetries ?? 2;
  }

  // 底层请求：含超时 + 重试 + 错误类型化
  private async request<T>(path: string, body: object): Promise<T> {
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeout);

      try {
        const res = await fetch(`${this.baseURL}${path}`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
          signal: controller.signal, // 超时取消
        });
        clearTimeout(timer);

        if (!res.ok) {
          const err = await res.json().catch(() => ({} as { error?: { message?: string } }));
          const msg = err.error?.message ?? res.statusText;
          // 429/5xx 才重试，其他 4xx（参数错误、鉴权失败）直接抛
          if ((res.status === 429 || res.status >= 500) && attempt < this.maxRetries) {
            await sleep(2 ** attempt * 1000); // 指数退避：1s, 2s, 4s...
            continue;
          }
          throw new ApiError(res.status, msg);
        }
        return (await res.json()) as T; // 泛型让返回有类型
      } catch (e) {
        clearTimeout(timer);
        if (e instanceof ApiError) throw e; // 业务错误不重试
        if (e instanceof Error && e.name === 'AbortError') {
          throw new ApiError(408, '请求超时');
        }
        // 网络错误（fetch reject）重试
        if (attempt < this.maxRetries) {
          await sleep(2 ** attempt * 1000);
          continue;
        }
        throw e;
      }
    }
    throw new Error('达到最大重试次数');
  }

  // chat.completions.create -- 命名对齐官方 SDK
  chat = {
    completions: {
      create: async (params: {
        messages: Message[];
        tools?: Tool[];
        model?: string;
        temperature?: number;
      }): Promise<ChatCompletionResponse> => {
        return this.request('/chat/completions', {
          model: params.model ?? this.model,
          messages: params.messages,
          tools: params.tools,
          temperature: params.temperature,
        });
      },
    },
  };

  // embeddings.create -- 向量嵌入
  embeddings = {
    create: async (params: {
      input: string | string[];
      model?: string;
    }): Promise<EmbeddingResponse> => {
      return this.request('/embeddings', {
        model: params.model ?? 'text-embedding-3-small',
        input: params.input,
      });
    },
  };

  // 便捷方法：一轮对话直接拿文本
  async ask(messages: Message[], tools?: Tool[]): Promise<string> {
    const res = await this.chat.completions.create({ messages, tools });
    return res.choices[0].message.content ?? '';
  }

  /**
   * 运行 agent 循环：自动处理工具调用，直到模型给出最终回答
   * @param messages 对话历史（会被原地修改）
   * @param tools 可用工具定义
   * @param runTool 工具执行函数 (name, args) -> 结果
   */
  async runAgent(
    messages: Message[],
    tools: Tool[],
    runTool: (name: string, args: Record<string, unknown>) => unknown,
  ): Promise<string> {
    for (let i = 0; i < 10; i++) {
      const res = await this.chat.completions.create({ messages, tools });
      const msg = res.choices[0].message;

      // 没有工具调用 -> 最终回答
      if (res.choices[0].finish_reason !== 'tool_calls') {
        messages.push({ role: 'assistant', content: msg.content });
        return msg.content ?? '';
      }

      // 有工具调用 -> 执行并回传
      messages.push(msg);
      const calls = msg.tool_calls ?? [];
      for (const tc of calls) {
        const args = JSON.parse(tc.function.arguments) as Record<string, unknown>;
        const result = runTool(tc.function.name, args);
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: String(result),
        });
      }
    }
    return '（达到最大循环次数）';
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}
```

**`example.ts`**--使用示例：

```typescript
// example.ts -- SDK 使用示例
// 运行：npx tsx example.ts  （需先 export OPENAI_API_KEY）
import { MlOpenAI, ApiError } from './client.js';
import type { Message, Tool } from './types.js';

const client = new MlOpenAI(); // 从 env 读 key，默认 gpt-4o-mini

async function main() {
  // 1. 基础对话（类型化返回）
  console.log('--- 基础对话 ---');
  const res = await client.chat.completions.create({
    messages: [
      { role: 'system', content: '你是蜜璃助手，回答简洁。' },
      { role: 'user', content: '你好' },
    ],
  });
  console.log('回答:', res.choices[0].message.content);
  console.log(`用了 ${res.usage.total_tokens} tokens\n`);

  // 2. 便捷问答
  console.log('--- 便捷问答 ---');
  const quick = await client.ask([
    { role: 'user', content: '1+1 等于几？' },
  ]);
  console.log('回答:', quick, '\n');

  // 3. 工具调用 agent（一行跑循环）
  console.log('--- Agent 工具调用 ---');
  const tools: Tool[] = [
    {
      type: 'function',
      function: {
        name: 'get_weather',
        description: '查询城市天气',
        parameters: {
          type: 'object',
          properties: { city: { type: 'string' } },
          required: ['city'],
        },
      },
    },
  ];

  const messages: Message[] = [{ role: 'user', content: '北京天气怎么样？' }];
  const reply = await client.runAgent(messages, tools, (name, args) => {
    if (name === 'get_weather') return `25度晴`;
    throw new Error(`未知工具: ${name}`);
  });
  console.log('回答:', reply, '\n');
}

main().catch(err => {
  if (err instanceof ApiError) {
    console.error(`API 错误 [${err.status}]: ${err.message}`);
  } else {
    console.error('运行出错:', err);
  }
  process.exit(1);
});
```

---

🎉 **系列真正完结！** 八章走完，一个完整的闭环：

- **第 1-4 章**：用原生 `fetch` 从零实现四个基本能力（解析、人设、历史、工具）
- **第 5-6 章**：进阶到向量检索与长期记忆 RAG
- **第 7 章**：整合成可运行的全能力 agent
- **第 8 章**：把散装代码封装成有类型的简易版 SDK

从「剥掉 SDK 用原生 fetch」到「理解后自己封装 SDK」，你完整走了一遍「拆解 -> 理解 -> 重建」的学习路径。这套底层心智迁移到任何 LLM 框架都成立。呐呐，蜜璃真的超开心！你现在既会手写底层，也懂封装抽象，还知道何时该用官方 SDK 提效～这趟学习之旅，圆满啦！要不要去吃樱饼庆祝？诶嘿嘿~ 🌸

> 基础八章到此完结，但还有一个第 1 章就预告、第 7 章列为扩展方向的能力没讲——**流式输出**。想揭开「逐字蹦字」的字节流真相、给这个 SDK 补上 `streamChat()`？见扩展篇 [第 9 章：流式输出与SSE解析](/node-llm/09-流式输出与SSE解析)。

回到 [目录索引](/node-llm/00-目录索引)。
