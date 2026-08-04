# pi-ai — 统一多提供商 LLM API

> 包路径：`packages/ai` ｜ 包名：`@earendil-works/pi-ai` ｜ 依赖：无内部依赖

## 一、定位

`pi-ai` 是整个 Pi 项目与 LLM 打交道的**地基**。它把几十家 LLM 提供商（OpenAI、Anthropic、Google、Bedrock、Mistral、Groq、xAI、OpenRouter……）统一成一套 API，并处理三件难事：

1. **认证解析**：API key、OAuth、环境变量、存储凭证，谁的优先级高、怎么自动刷新。
2. **协议适配**：不同提供商的线协议不同（Anthropic Messages、OpenAI Responses、OpenAI Completions、Google GenAI、Bedrock Converse……），统一成同一套流式事件。
3. **模型发现**：静态生成目录（`models.generated.ts`）+ 动态刷新（如 Ollama、OpenRouter 实时列表）。

> 注意：本库**只收录支持 tool calling（函数调用）的模型**，因为 agentic 工作流离不开工具。

## 二、三大核心抽象

### 1. Provider（提供商）—— 运行时单元

一个 Provider 是一个运行时单元，它**拥有**：

- 自己的模型目录（catalog）
- 自己的认证（API key 解析 / OAuth 流程）
- 自己的流行为（stream behavior）

```typescript
import { anthropicProvider } from '@earendil-works/pi-ai/providers/anthropic';
const provider = anthropicProvider(); // 一个 Anthropic Provider 实例
```

### 2. Models（集合）—— 路由器

`Models` 是一个集合，持有多个 Provider，负责**把每个请求路由给拥有该模型的 Provider**。

```typescript
import { createModels } from '@earendil-works/pi-ai';
import { anthropicProvider } from '@earendil-works/pi-ai/providers/anthropic';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';

const models = createModels();
models.setProvider(anthropicProvider());
models.setProvider(openaiProvider());

const model = models.getModel('anthropic', 'claude-sonnet-4-6');
await models.stream(model, context); // 自动走 Anthropic Provider 的认证和协议
```

- 读操作（`getModel`/`getModels`/`getProviders`）**同步**返回最近已知列表。
- 动态列表用 `await models.refresh('ollama')` 显式拉取。

### 3. API implementations（线协议）—— 共享底层

Provider 内部共享 **API 实现**（线协议），多个 Provider 复用同一套：

| API id                    | 用途                                                                  |
| ------------------------- | --------------------------------------------------------------------- |
| `anthropic-messages`      | Anthropic 原生                                                        |
| `openai-responses`        | OpenAI Responses API                                                  |
| `openai-completions`      | OpenAI Chat Completions（xAI、Groq、Cerebras、OpenRouter 等大量复用） |
| `openai-codex-responses`  | OpenAI Codex（ChatGPT 订阅）                                          |
| `azure-openai-responses`  | Azure OpenAI                                                          |
| `google-generative-ai`    | Google Gemini                                                         |
| `google-vertex`           | Vertex AI                                                             |
| `mistral-conversations`   | Mistral                                                               |
| `bedrock-converse-stream` | Amazon Bedrock（Node only）                                           |

例如 xAI、Groq、Cerebras、OpenRouter 都用 `openai-completions`，只是 baseUrl 和 compat 不同。

## 三、认证体系

每个 Provider 自己管认证，优先级（高 → 低）：

```
显式传入的 apiKey  >  存储的 Credential（CredentialStore）  >  环境变量
```

关键规则：

- **存储凭证拥有该 Provider**：只要存了凭证，环境变量就不再被咨询。
- **OAuth 刷新失败不会静默回退到 env key**，而是报错让用户重新登录。
- OAuth 刷新在 `CredentialStore.modify` 的锁内进行，**多进程/多请求不会重复刷新**同一个轮换 token。

`CredentialStore` 契约很小：`read` / `list`（不解析密钥）/ `modify`（唯一写路径，串行读-改-写）/ `delete`。默认内存实现，应用可注入持久化实现。

## 四、Context —— 可序列化的会话

```typescript
interface Context {
	systemPrompt?: string;
	messages: Message[]; // user / assistant / toolResult
	tools?: Tool[];
}
```

`Context` 是**纯 JSON 可序列化**的——模型本身也是纯数据（无函数），所以"这个会话用的什么模型"也能 `JSON.stringify`。这让会话持久化、跨服务传递、跨提供商切换都极简单。

## 五、流式事件（完整参考）

调用 `models.stream(model, context)` 返回一个 async iterable，事件序列：

| 事件                                                 | 说明                                                     |
| ---------------------------------------------------- | -------------------------------------------------------- |
| `start`                                              | 流开始                                                   |
| `text_start` / `text_delta` / `text_end`             | 文本块                                                   |
| `thinking_start` / `thinking_delta` / `thinking_end` | 思考/推理块                                              |
| `toolcall_start` / `toolcall_delta` / `toolcall_end` | 工具调用                                                 |
| `done`                                               | 流结束，含 `reason`（stop/length/toolUse/error/aborted） |
| `error`                                              | 出错，含 `reason`（error/aborted）                       |

**重要**：不同内容块的事件**不保证连续**。一个 chunk 里可能同时有 text 和 toolcall 的 delta，会交错发出。消费者必须用 `contentIndex` 关联每个 delta/end 到对应块，不能假设某个块的 `*_start`/`*_delta`/`*_end` 序列不被其他块事件打断。

### 工具调用流式解析

`toolcall_delta` 期间，`arguments` 是**部分 JSON 的尽力解析**：

- 字段可能缺失或不完整，字符串可能截断到一半。
- 最少是 `{}`，永远不会是 `undefined`。
- 要防御性访问：`toolCall.arguments?.path`。
- Google provider **不支持**函数调用流式，只会发一个含完整参数的 `toolcall_delta`。

`toolcall_end` 时 `arguments` 完整但**未校验**，用 `validateToolCall(tools, toolCall)` 校验后再执行。

## 六、工具定义（TypeBox）

工具用 TypeBox schema 定义，类型安全且可 JSON 序列化：

```typescript
import { Type, StringEnum, type Tool } from '@earendil-works/pi-ai';

const weatherTool: Tool = {
	name: 'get_weather',
	description: 'Get current weather for a location',
	parameters: Type.Object({
		location: Type.String({ description: 'City name' }),
		units: StringEnum(['celsius', 'fahrenheit'], { default: 'celsius' }),
	}),
	// 可选：约束采样
	constrainedSampling: { type: 'json_schema', strict: 'prefer' },
};
```

> Google 兼容性：用 `StringEnum` 而非 `Type.Enum`，因为 `Type.Enum` 产生的 `anyOf/const` 模式 Google 不支持。

`strict: 'prefer'` 在支持时用提供商侧严格 schema 约束，否则回退；`strict: 'require'` 不支持就直接失败。

## 七、思考/推理（Thinking）

统一的简化接口 `streamSimple` / `completeSimple`：

```typescript
await models.completeSimple(model, context, {
	reasoning: 'medium', // off | minimal | low | medium | high | xhigh | max
});
```

- `xhigh` 和 `max` 是模型特定的可选级别，用 `getSupportedThinkingLevels(model)` 查是否支持。
- 需要提供商特定选项时，用 `hasApi(m, 'anthropic-messages')` 收窄类型后调 `stream`/`complete`，传 `thinkingEnabled`、`thinkingBudgetTokens` 等。

## 八、跨提供商切换（Handoff）

同一会话中途换模型/换提供商，库自动做消息兼容转换：

- user / toolResult 消息原样透传。
- 同 Provider/API 的 assistant 消息原样保留。
- **不同 Provider 的 assistant 消息**：thinking 块转成 `<thinking>` 标签的文本，toolcall 和普通文本保留。

这让"快速模型起步 → 切强模型做复杂推理 → 跨提供商容灾"成为可能。

## 九、图像

- **图像输入**：`model.input.includes('image')` 判断是否支持视觉，传入非视觉模型会被静默忽略。
- **图像生成**：独立的 `ImagesModels` 集合 + `ImagesProvider`，一次性 API `generateImages()`，**不参与工具调用**，目前仅 OpenRouter 提供。

## 十、错误处理

请求失败**永不抛出流外**，而是发 `error` 事件，最终消息带 `stopReason: 'error'` 或 `'aborted'`：

- 认证失败（无 key、OAuth 刷新失败、未知 provider）也以流错误形式浮现。
- 中断的消息可加入 context 后续继续（aborted 消息含部分内容）。

## 十一、源码结构

```
packages/ai/src/
├── index.ts                  # 核心入口（无副作用，不导入内置目录）
├── types.ts                  # Model / Context / Tool / 事件类型 / KnownApi / KnownProvider
├── models.ts                 # Models 集合实现
├── models-store.ts           # 动态目录持久化
├── model-catalog.ts          # 目录读取
├── models.generated.ts       # 【生成文件，禁改】注册所有内置 provider 模型
├── image-models.generated.ts # 图像模型生成文件
├── auth/                     # 认证（API key / OAuth / CredentialStore）
├── oauth.ts / bun-oauth.ts   # OAuth 流程
├── bedrock-provider.ts       # Bedrock Node-only 入口
├── env-api-keys.ts           # 环境变量映射
├── api/                      # 线协议实现（每个 api-id 一个文件 + .lazy 懒加载包装）
│   ├── anthropic-messages.ts / .lazy.ts
│   ├── openai-completions.ts / .lazy.ts
│   └── ...
├── providers/                # Provider 工厂（每个 provider 一个文件）
│   ├── anthropic.ts
│   ├── openai.ts
│   ├── all.ts                # builtinModels() / builtinProviders()
│   └── <id>.models.ts        # 稳定的生成目录包装
├── compat/ / compat.ts       # 旧全局 API 兼容层（将被移除）
└── utils/
```

### 懒加载设计（Tree Shaking）

- `@earendil-works/pi-ai`（核心入口）**不导入**任何内置目录/工厂/SDK。
- `@earendil-works/pi-ai/providers/<provider>` 只导入该 provider 的目录 + 懒 API 包装。
- `@earendil-works/pi-ai/providers/all` 导入全部（重量级）。
- `api/<id>.lazy.ts` 包装让 SDK 留在懒 chunk，首次请求该 API 的模型时才加载。

这样浏览器打包、单 provider 打包都能做到体积可控。

## 十二、自定义 Provider

```typescript
import { createProvider, createModels, envApiKeyAuth } from '@earendil-works/pi-ai';
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy';

const ollama = createProvider({
	id: 'ollama',
	name: 'Ollama',
	auth: { apiKey: { name: 'Ollama', resolve: async () => ({ auth: {} }) } }, // 无 key 本地服务
	models: [
		/* Model<'openai-completions'> */
	],
	api: openAICompletionsApi(),
});
```

混合 API 的网关可传一个 `model.api` 为键的 map，每个模型按自己的 `api` 字段分发。

### compat 兼容标志

OpenAI 兼容服务器差异通过 `compat` 字段控制，例如 Ollama/vLLM/SGLang 常需：

```typescript
compat: {
  supportsDeveloperRole: false,    // 不认 developer 角色，退回 system
  supportsReasoningEffort: false,  // 不认 reasoning_effort
}
```

未显式设置时按 `baseUrl` 自动检测，部分设置时未指定字段用检测默认值。

## 十三、Faux Provider（测试用）

`fauxProvider()` 构建内存中的脚本化 provider，按队列消费预设响应，支持 `fauxText`/`fauxThinking`/`fauxToolCall` 构造内容块，自动模拟 token 用量和 prompt cache。这是 coding-agent 测试套件的基础（避免真实 API 调用）。
