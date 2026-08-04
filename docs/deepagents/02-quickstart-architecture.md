# 02 - 快速开始与中间件架构

> 面向：读完 01、想真正跑起来并理解内部架构的开发者
> 目标：装好环境，掌握 `createDeepAgent` 全参数，逐个吃透 5 个内置中间件与 `backend` 概念

---

## 一、安装与环境变量

```bash
npm install deepagents
```

按需装模型供应商包（DeepAgents 不强绑某一家的模型）：

```bash
npm install @langchain/openai      # 用 OpenAI / 兼容接口
npm install @langchain/anthropic   # 用 Anthropic
```

环境变量按你选的模型配：

```bash
# 选其一即可，默认模型走 anthropic
export ANTHROPIC_API_KEY=sk-ant-...
export OPENAI_API_KEY=sk-...
```

最小可跑示例（不传任何参数，走默认模型）：

```typescript
import { createDeepAgent } from 'deepagents';

const agent = createDeepAgent();
const result = await agent.invoke({
	messages: [{ role: 'user', content: '把 hello 写进 /tmp/test.txt' }],
});
```

---

## 二、createDeepAgent 全参数表

`createDeepAgent` 的参数都可选，下表覆盖全部字段（来自源码）：

| 参数                 | 类型                | 默认值                                 | 说明                                        |
| -------------------- | ------------------- | -------------------------------------- | ------------------------------------------- |
| `model`              | 字符串 / ChatModel  | `"anthropic:claude-sonnet-4-6"`        | 底层 LLM，可用字符串或 LangChain chat model |
| `tools`              | Tool[]              | `[]`                                   | 你的自定义工具，与内置工具合并给模型        |
| `systemPrompt`       | string              | -                                      | 系统提示词，定义 agent 人设/职责            |
| `stateSchema`        | Zod schema          | -                                      | 自定义 agent 状态结构                       |
| `middleware`         | Middleware[]        | `[]`                                   | 自定义中间件，会拼在内置栈之外              |
| `subagents`          | SubagentConfig[]    | `[]`                                   | 子代理配置（第 04 篇详讲）                  |
| `responseFormat`     | schema              | -                                      | 强制结构化输出                              |
| `contextSchema`      | schema              | -                                      | 上下文结构约束                              |
| `checkpointer`       | Checkpointer        | -                                      | 持久化检查点（断点续跑、记忆）              |
| `store`              | BaseStore           | -                                      | 长期存储（跨会话记忆）                      |
| `backend`            | (config) => Backend | `(config) => new StateBackend(config)` | 状态/文件存放后端，默认存 agent 状态里      |
| `interruptOn`        | object              | -                                      | 人机协作中断点（第 05 篇详讲）              |
| `name`               | string              | -                                      | agent 名字                                  |
| `memory`             | memory 配置         | -                                      | 记忆配置                                    |
| `skills`             | string              | -                                      | 技能目录路径（第 05 篇详讲）                |
| `permissions`        | Permission[]        | `[]`                                   | 文件系统权限规则                            |
| `streamTransformers` | Transformer[]       | `[]`                                   | 流式输出转换器                              |

绝大多数场景你只需要碰 `model` / `tools` / `systemPrompt`，其余按需。

---

## 三、内置 5 个中间件逐一拆解

`createDeepAgent` 内部默认拼了这条栈（顺序很重要）：

```typescript
const builtInMiddleware = [
  todoListMiddleware(),                          // 1. todo 列表管理
  createFilesystemMiddleware({ backend, permissions }),  // 2. 文件系统
  createSubAgentMiddleware({...}),               // 3. 子代理委派
  createSummarizationMiddleware({ backend }),    // 4. 自动摘要
  createPatchToolCallsMiddleware(),              // 5. 工具调用兼容补丁
];
```

### 1. todoListMiddleware（规划）

- **作用**：让 agent 主动维护一份待办清单
- **提供工具**：`write_todos`
- **为什么需要**：长任务里模型容易忘记最初目标。有了可见的 todo，模型每步都会对照清单更新，跑偏概率大幅下降
- **机制**：todo 状态存在 agent state 里，模型能看到「已完成/进行中/待办」，每完成一步就调 `write_todos` 更新

### 2. createFilesystemMiddleware（文件系统）

- **作用**：给 agent 一个虚拟文件系统，可读写文件、列目录、抓 URL
- **提供工具**：`write_file`、`read_file`、`list_files`、`fetch_url`
- **为什么需要**：中间产物（草稿、调研笔记、子代理产出）落盘，不塞进对话历史，token 用量稳定
- **关键参数**：`backend`（文件存哪）、`permissions`（读写边界）

### 3. createSubAgentMiddleware（子代理委派）

- **作用**：主代理通过 `task` 工具把子任务委派给独立上下文的子代理
- **提供工具**：`task`
- **为什么需要**：主代理上下文有限且宝贵，专业分工、并行处理、隔离噪声全靠它
- **关键参数**：`defaultModel`、`defaultTools`、`defaultInterruptOn`、`subagents`、`generalPurposeAgent`（第 04 篇详讲）

### 4. createSummarizationMiddleware（自动摘要）

- **作用**：对话历史接近 token 上限时，自动压缩成摘要
- **提供工具**：无（自动触发，agent 无感）
- **为什么需要**：长对话不崩。模型注意力不会因为历史太长而涣散
- **机制**：每次穿过栈时检查 token 用量，超阈值就调模型生成摘要替换旧历史

### 5. createPatchToolCallsMiddleware（工具调用兼容补丁）

- **作用**：抹平不同模型供应商工具调用格式的差异
- **提供工具**：无（自动拦截修补）
- **为什么需要**：换模型（OpenAI <-> Anthropic <-> 其他）不用改代码，工具调用都能正常工作

---

## 四、中间件执行顺序

请求和工具结果都**依次穿过整条栈**：

```
        invoke({ messages })
              │
              ▼
   ┌──────────────────────────┐
   │ 1. todoList              │ ← 维护/更新 todo
   ├──────────────────────────┤
   │ 2. filesystem            │ ← 文件读写
   ├──────────────────────────┤
   │ 3. subAgent              │ ← task 委派
   ├──────────────────────────┤
   │ 4. summarization         │ ← token 超限? 自动压缩
   ├──────────────────────────┤
   │ 5. patchToolCalls        │ ← 工具调用格式补丁
   ├──────────────────────────┤
   │ + 你的 customMiddleware  │ ← 拼在栈外
   └──────────────────────────┘
              │
              ▼
        ┌──────────┐
        │   模型    │ ← 决定调工具 or 收尾
        └──────────┘
              │
       调工具? ──┬── 否 ──→ 返回最终回复
                │
                是
                │
                ▼
        执行工具（内置 or 自定义）
                │
                ▼
        结果回灌 ──→ 再次穿过整条栈 ──→ 回到模型
```

要点：

- `summarization` 在**模型调用前**检查，所以它能拦住超长历史
- `patchToolCalls` 包裹工具调用，所以跨供应商兼容
- 你的自定义中间件会和内置栈**合并**，不是替换

---

## 五、backend 概念：状态和文件存哪

`backend` 决定 agent 的**状态和虚拟文件系统**落在什么地方。默认是 `StateBackend`：

```typescript
// 默认行为，等价于不传 backend
const agent = createDeepAgent({
	backend: config => new StateBackend(config),
});
```

| backend        | 存储位置              | 适用场景                       |
| -------------- | --------------------- | ------------------------------ |
| `StateBackend` | agent 的 state 里     | 默认，单次任务、不需要外部隔离 |
| `ModalSandbox` | Modal 沙箱容器        | 需要真正执行代码、隔离环境     |
| 自定义 backend | 你决定（DB/对象存储） | 生产环境、跨会话持久化         |

换 backend 不改 agent 代码，只是换文件系统的「实体后端」。第 05 篇会讲 `ModalSandbox` 场景。

---

## 六、自定义中间件如何拼接

`middleware` 参数传入的中间件**会和内置栈合并**，不是替换：

```typescript
import { createDeepAgent } from 'deepagents';
import { createQuickJSMiddleware } from '@langchain/quickjs';

const agent = createDeepAgent({
	model: 'claude-sonnet-4-5',
	middleware: [createQuickJSMiddleware()], // 加一个 JS 沙箱执行中间件
});
```

此时 agent 同时拥有：

- 内置栈的全部能力（规划、文件、子代理、摘要、补丁）
- QuickJS 沙箱内执行 JS 的能力

> 想完全替换内置栈？`createDeepAgent` 不直接暴露这个开关--它是「预设」的代价。若需要极致控制，应直接用 LangGraph 的 `createAgent` 自行拼栈，DeepAgents 的价值就在于「默认栈已经调好了」。

---

## 速查表

| 项           | 要点                                                                   |
| ------------ | ---------------------------------------------------------------------- |
| 安装         | `npm install deepagents` + 按需装模型包                                |
| 默认模型     | `anthropic:claude-sonnet-4-6`                                          |
| 最常用参数   | `model` / `tools` / `systemPrompt`                                     |
| 内置中间件   | todoList / filesystem / subAgent / summarization / patch               |
| 内置工具     | `write_todos`/`task`/`write_file`/`read_file`/`list_files`/`fetch_url` |
| 默认 backend | `StateBackend`（状态里）                                               |
| 自定义中间件 | `middleware` 参数，与内置栈合并                                        |
| 返回值       | 标准 LangGraph agent，支持 `invoke`/`stream`                           |

---

## 一句话总结

`createDeepAgent` = 模型 + 一条默认拼好的 5 件套中间件栈（规划 / 文件系统 / 子代理 / 摘要 / 兼容补丁），你只需要在 `middleware` 追加、在 `tools` 补充、在 `backend` 换存储，其余它都帮你调好了。

下一篇，我们深入前两个中间件--规划与文件系统--看它们如何联手治住「跑偏」和「上下文爆炸」。
