# 04 - 子代理委派

> 面向：读完 03、想搞清主代理如何用 `task` 拆分大任务的开发者
> 目标：掌握 `subagents` 配置、`createSubAgentMiddleware` 参数、专用 vs 通用子代理，跑通主代理委派多子代理的流程

---

## 一、为什么需要子代理

主代理上下文有限且宝贵。一个大研究任务如果全塞给主代理：上下文很快被各路素材填满、串行处理慢、不同子任务互相干扰。子代理解决三件事：

| 痛点       | 子代理怎么解                                        |
| ---------- | --------------------------------------------------- |
| 上下文有限 | 子代理有**独立上下文**，主代理只收回摘要            |
| 专业分工   | 不同子代理配不同工具/prompt（搜索 vs 写作 vs 分析） |
| 并行处理   | 多个 `task` 调用可并行，主代理只管汇总              |

直觉：主代理是「项目经理」，子代理是「专员」。经理不亲自下场查每个细节，而是派专员、收报告、做综合。

---

## 二、task 工具详解

`task` 由 `createSubAgentMiddleware` 提供。主代理调用它就把一个子任务**整个交给一个独立上下文的子代理**：

```typescript
// 模型内部调用（agent 自己决定，你不用手写）：
// task({
//   description: "查 LangGraph 中间件的执行顺序",
//   subagent_type: "researcher"   // 指定用哪个子代理
// })
```

关键特性：

| 特性         | 说明                                                           |
| ------------ | -------------------------------------------------------------- |
| 独立上下文   | 子代理有自己全新的对话历史，不继承主代理的杂乱信息             |
| 隔离工具     | 子代理只带自己配置的工具，不会误用主代理的工具                 |
| 单一返回     | 子代理完成后只把**最终结果**回给主代理，中间过程不污染主上下文 |
| 可并行       | 主代理可连续发多个 `task`，它们互不阻塞                        |
| 文件系统共享 | 子代理和主代理共用同一 `backend`，可读写同一文件系统           |

> 第 03 篇提到「规划出来的子步骤可以靠 task 分发」--现在闭环了：`write_todos` 拆步骤，`task` 派步骤。

---

## 三、subagents 配置

通过 `createDeepAgent` 的 `subagents` 参数注册子代理。每个子代理是一个配置对象：

```typescript
const agent = createDeepAgent({
	model: 'anthropic:claude-sonnet-4-6',
	subagents: [
		{
			name: 'researcher', // 子代理名（subagent_type 用它）
			description: '负责联网搜索和信息查证', // 帮主代理决定何时派它
			prompt: '你是一个研究专员，只负责查资料并把发现写进文件。', // 子代理系统提示
			tools: [webSearchTool], // 子代理专属工具
			model: 'anthropic:claude-sonnet-4-6', // 可用不同模型
		},
		{
			name: 'writer',
			description: '负责把素材整理成报告',
			prompt: '你是一个写作专员，读文件、写报告。',
			tools: [], // 可只用内置文件工具
		},
	],
});
```

| 字段          | 作用                                            |
| ------------- | ----------------------------------------------- |
| `name`        | 子代理标识，主代理用 `subagent_type: name` 指定 |
| `description` | 帮主代理判断「这个子任务该派给谁」              |
| `prompt`      | 子代理的系统提示词，定义它的职责边界            |
| `tools`       | 子代理专属工具（不传则用 `defaultTools`）       |
| `model`       | 子代理模型（不传则用 `defaultModel`）           |

> `description` 极重要：主代理是**根据 description 决定派给哪个子代理**的，写清楚它擅长什么。

---

## 四、createSubAgentMiddleware 的参数

`createSubAgentMiddleware` 在内置栈里默认这样初始化：

```typescript
createSubAgentMiddleware({
	defaultModel: model, // 子代理默认模型（继承主代理）
	defaultTools: effectiveTools, // 子代理默认工具（主代理的自定义工具）
	defaultInterruptOn: interruptOn, // 子代理默认中断策略
	subagents: inlineSubagents, // 你在 createDeepAgent 里配的 subagents
	generalPurposeAgent: false, // 是否启用通用子代理兜底
});
```

| 参数                  | 作用                                                    |
| --------------------- | ------------------------------------------------------- |
| `defaultModel`        | 子代理没指定 model 时用这个                             |
| `defaultTools`        | 子代理没指定 tools 时用这个（通常是主代理的自定义工具） |
| `defaultInterruptOn`  | 子代理没指定中断策略时用这个                            |
| `subagents`           | 子代理配置数组                                          |
| `generalPurposeAgent` | 是否允许「无匹配专用子代理时用一个通用子代理兜底」      |

---

## 五、委派模式：专用子代理 vs 通用子代理

`generalPurposeAgent` 决定主代理在「没有匹配的专用子代理」时的行为：

| 模式         | `generalPurposeAgent` | 行为                                       | 适用场景           |
| ------------ | --------------------- | ------------------------------------------ | ------------------ |
| 仅专用子代理 | `false`（默认）       | 主代理只能派给 `subagents` 里列的子代理    | 任务类型固定、可控 |
| 允许通用兜底 | `true`                | 没匹配专用子代理时，临时生成一个通用子代理 | 任务开放、难穷举   |

```
   主代理要派一个子任务
        │
        ▼
   查 subagents 里有没有 description 匹配的?
        │
        ├─ 有 ──> 派给该专用子代理
        │
        └─ 没有 ──> generalPurposeAgent?
                     │
                     ├─ false ──> 报错/主代理自己做
                     │
                     └─ true  ──> 临时造一个通用子代理兜底
```

DeepAgents 默认 `false`，因为它鼓励你**显式声明子代理边界**，更可控、更可观测。

---

## 六、子代理与文件系统协作

子代理和主代理**共享同一 `backend`**，这是委派模式能高效运作的关键：

```
   主代理
     │
     │ task("研究 X，把发现写到 /research/x.md")
     ▼
   子代理（独立上下文）
     │ fetch_url / 搜索 / 分析
     │ write_file("/research/x.md", "...发现...")
     ▼
   返回主代理："已完成，结果在 /research/x.md"
     │
     │ task("研究 Y，写到 /research/y.md")
     ▼
   另一个子代理（独立上下文）
     │ ... write_file("/research/y.md", ...)
     ▼
   返回主代理
     │
     │ read_file("/research/x.md")  <- 主代理只读摘要，不读原始素材
     │ read_file("/research/y.md")
     ▼
   write_file("report.md", "...综合报告...")
```

为什么这样省 token：

- 子代理的**全部中间过程**（搜索结果、网页原文、分析草稿）都留在它自己的独立上下文里，**不进主代理上下文**
- 主代理只收回「结果在哪」的指针 + 子代理的简短汇报
- 主代理按需 `read_file` 只读最终产物

对比「主代理自己全干」：原始素材会全部堆进主上下文，几十轮就爆。子代理模式让主上下文始终保持「干净」。

---

## 七、一个示例：主代理规划 -> 委派多个研究子代理 -> 汇总

```typescript
import { createDeepAgent } from 'deepagents';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';

const webSearchTool = tool(async ({ query }) => `搜索 ${query} 的结果...`, {
	name: 'web_search',
	schema: z.object({ query: z.string() }),
});

const agent = createDeepAgent({
	model: 'anthropic:claude-sonnet-4-6',
	systemPrompt: '你是项目经理，拆任务、派研究员、汇总报告。',
	subagents: [
		{
			name: 'researcher',
			description: '联网搜索并把发现写成笔记文件',
			prompt: '你是研究专员。查到资料后用 write_file 写到指定路径。',
			tools: [webSearchTool],
		},
	],
});

const result = await agent.invoke({
	messages: [
		{
			role: 'user',
			content: '对比 LangGraph 和 CrewAI 的子代理机制，写一份对比报告到 compare.md',
		},
	],
});
```

agent 内部流程：

```
1. write_todos([
     "派研究员查 LangGraph 子代理机制 -> /notes/lg.md",
     "派研究员查 CrewAI 子代理机制 -> /notes/crewai.md",
     "读两份笔记综合成对比报告 -> compare.md",
   ])

2. task({ description: "查 LangGraph 子代理机制，写到 /notes/lg.md", subagent_type: "researcher" })
   -> 子代理独立搜索、分析、write_file，主代理只收「已完成」

3. task({ description: "查 CrewAI 子代理机制，写到 /notes/crewai.md", subagent_type: "researcher" })
   -> 另一个独立子代理

4. read_file("/notes/lg.md") + read_file("/notes/crewai.md")

5. write_file("compare.md", "...对比报告...")

6. write_todos([✓✓✓]) -> 返回
```

主代理上下文里只有任务描述 + 两个子代理的简短汇报 + 两份笔记内容，**没有一滴原始搜索结果**。

---

## 速查表

| 概念                  | 要点                                                  |
| --------------------- | ----------------------------------------------------- |
| `task` 工具           | 主代理把子任务委派给独立上下文的子代理                |
| 子代理上下文          | 完全独立，不继承主代理历史                            |
| `subagents` 配置字段  | `name` / `description` / `prompt` / `tools` / `model` |
| `description` 作用    | 主代理靠它判断派给谁--务必写清擅长什么                |
| `defaultModel/Tools`  | 子代理没显式指定时的兜底                              |
| `generalPurposeAgent` | 是否允许无匹配时用通用子代理兜底（默认 false）        |
| 文件系统共享          | 子代理与主代理共用 backend，靠文件回传成果            |
| 省 token 关键         | 子代理中间过程留在自己上下文，主代理只收指针 + 摘要   |

---

## 一句话总结

子代理委派 = 主代理用 `task` 把子任务派给独立上下文的专员，专员在共享文件系统里落盘成果，主代理只读最终产物--上下文干净、可并行、能专业分工。

下一篇，我们讲自定义扩展与实战：加自己的工具/中间件、人机协作中断、Skills 技能模式、沙箱执行、ACP 服务端和生产部署建议。
