# 05 - 自定义扩展与实战

> 面向：读完前四篇、要把 DeepAgents 用到真实场景的开发者
> 目标：掌握自定义工具/中间件、extend+run、interruptOn、Skills、沙箱执行、ACP 服务端与生产部署建议

---

## 一、自定义工具

通过 `tools` 参数注入任意 LangChain 兼容工具，与内置工具合并给模型：

```typescript
import { createDeepAgent } from 'deepagents';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';

// 用 LangChain 的 tool() 定义
const queryDbTool = tool(
	async ({ sql }) => {
		// 实际查库
		return JSON.stringify([{ id: 1, name: 'alice' }]);
	},
	{
		name: 'query_db',
		description: '执行只读 SQL 查询',
		schema: z.object({ sql: z.string() }),
	}
);

const agent = createDeepAgent({
	model: new ChatOpenAI({ model: 'gpt-5', temperature: 0 }),
	tools: [queryDbTool], // 与内置 write_file/read_file/task 等一起给模型
	systemPrompt: '你是数据分析师，可查库。',
});
```

要点：

- `tools` 里的是**你的工具**，内置工具（`write_file` 等）由中间件自动加，不需要你重复传
- 工具的 `description` 写清楚，模型靠它判断何时用
- `schema` 用 Zod，模型会按 schema 生成参数

---

## 二、自定义中间件

`middleware` 参数追加你自己的中间件，与内置栈合并（不是替换）：

```typescript
import { createDeepAgent } from 'deepagents';
import { createQuickJSMiddleware } from '@langchain/quickjs';

const agent = createDeepAgent({
	model: 'claude-sonnet-4-5',
	middleware: [createQuickJSMiddleware()], // 加 JS 沙箱执行能力
});
```

适用场景：日志/审计、自定义权限校验、结果后处理、注入额外工具集等。中间件机制本身是 LangGraph 的能力，DeepAgents 复用同一套接口。

---

## 三、extend + run 模式

`runner.extend()` 在不重建 agent 的前提下**派生一个新配置**，适合多场景复用同一基座：

```typescript
const result = await runner
  .extend({ systemPrompt: "你的名字叫 Foo。", tools: [myTool], subagents: [...] })
  .run({ query: "用一下工具", initialFiles: { "/data.txt": "hello world" } });
```

| 能力                         | 说明                                              |
| ---------------------------- | ------------------------------------------------- |
| `extend({...})`              | 派生配置：覆盖 systemPrompt、追加 tools/subagents |
| `run({query, initialFiles})` | 跑一次，可预置初始文件到虚拟文件系统              |
| 复用基座                     | 不用每次都 `createDeepAgent`，配置增量生效        |

`initialFiles` 很实用--直接给 agent 预置一批待处理文件，省去逐个 `write_file`。

---

## 四、人机协作 interruptOn

`interruptOn` 让 agent 在关键动作前**暂停等用户决定**，典型场景是写文件前要人审批：

```typescript
createDeepAgent({
	interruptOn: {
		execute: { allowedDecisions: ['approve', 'edit', 'reject'] },
		write_file: true, // 写文件前中断，等用户批准
	},
});
```

| 配置                          | 行为                                         |
| ----------------------------- | -------------------------------------------- |
| `write_file: true`            | 调 `write_file` 前暂停，等人确认             |
| `execute: {allowedDecisions}` | 对「执行类」动作允许的决策（批准/编辑/拒绝） |

中断后 agent 挂起，外部系统（CLI、Web UI）拿到中断点，把决定回灌给 agent 继续跑。这是把 agent 接进真实业务流程的关键--不让它无人值守地乱写文件。

---

## 五、Skills 技能模式

DeepAgents 鼓励用**技能文件（SKILL.md）**指导 agent 行为，而不是把所有规则塞进 systemPrompt。以 web-research 技能为例，标准流程：

1. 用文件系统工具创建 `research_[topic]/` 文件夹组织文件
2. 用 `write_file` 写 `research_plan.md`（含主问题、2-5 个子主题、预期产出、综合方式）
3. 用 `task` 工具委派子代理分头研究（每个子代理可带 `web_search` 等工具）
4. 子代理把发现写回文件，主代理用 `read_file` 读取并综合

规划指引（避免过度拆分）：

| 任务类型 | 子主题数量            |
| -------- | --------------------- |
| 简单查证 | 1-2 个                |
| 对比分析 | 每元素 1 个（最多 3） |
| 复杂调查 | 3-5 个                |

通过 `skills` 参数指向技能目录，或用 ACP 服务端加载：

```typescript
// 方式一：createDeepAgent 直接指
createDeepAgent({ skills: './skills/' });

// 方式二：ACP 服务端加载（见第七节）
```

技能文件本质是「可复用的任务剧本」，换项目也能直接带过去。

---

## 六、代码执行场景：ModalSandbox / QuickJS

需要让 agent 真正跑代码时，换 `backend` 为沙箱，或加沙箱中间件。

### ModalSandbox（容器级隔离，跑 Python 等）

```typescript
import { ModalSandbox } from '@langchain/modal';
import { ChatAnthropic } from '@langchain/anthropic';
import { createDeepAgent } from 'deepagents';

const sandbox = await ModalSandbox.create({
	imageName: 'python:3.12-slim',
	timeoutMs: 600_000,
});
try {
	const agent = createDeepAgent({
		model: new ChatAnthropic({ model: 'claude-sonnet-4-20250514' }),
		systemPrompt: '你是一个能访问沙箱的编程助手。',
		backend: sandbox, // 文件系统落到沙箱容器里
	});
	const result = await agent.invoke({
		messages: [{ role: 'user', content: '创建一个 hello world Python 程序并运行' }],
	});
} finally {
	await sandbox.close(); // 用完必关
}
```

### QuickJS 中间件（沙箱内执行 JS）

```typescript
import { createQuickJSMiddleware } from '@langchain/quickjs';

const agent = createDeepAgent({
	model: 'claude-sonnet-4-5',
	middleware: [createQuickJSMiddleware()], // 加一个 JS 执行工具
});
```

| 方案             | 隔离级别   | 适用                    |
| ---------------- | ---------- | ----------------------- |
| `ModalSandbox`   | 容器级     | 跑 Python、需要真实环境 |
| `QuickJS` 中间件 | 进程内沙箱 | 跑轻量 JS、不想起容器   |

---

## 七、ACP 服务端：把 agent 暴露为服务

用 `deepagents-acp` 把 agent 暴露成可调用服务：

```typescript
import { startServer } from 'deepagents-acp';

await startServer({
	agents: {
		name: 'my-agent',
		description: '我的自定义 agent',
		skills: ['./skills/'], // 加载技能目录
	},
});
```

启动后外部客户端可通过 ACP 协议调用你的 agent，适合把 agent 接进更大系统或对多团队提供服务。

---

## 八、部署与生产建议

| 维度     | 建议                                                                  |
| -------- | --------------------------------------------------------------------- |
| 持久化   | 传 `checkpointer`（如基于 Postgres/Redis 的），支持断点续跑、崩溃恢复 |
| 长期记忆 | 传 `store`，跨会话记住用户偏好/历史事实                               |
| 模型选型 | 规划/综合用强模型（sonnet-4 级），子代理查证可用更便宜模型降本        |
| 成本控制 | 子代理独立上下文 = 可并行 + 可分别选模型；善用文件系统减少重复调用    |
| 权限     | 用 `permissions` 约束文件读写边界；危险动作配 `interruptOn` 人审      |
| 沙箱     | 跑用户代码一律走 `ModalSandbox`/`QuickJS`，别让 agent 直接碰宿主      |
| 可观测性 | `list_files` + todo state 是天然进度面板；配合 LangGraph 追踪调链     |
| 流式     | 用 `agent.stream()`/`streamEvents()` 给前端实时反馈                   |

```typescript
// 生产配置骨架
const agent = createDeepAgent({
  model: new ChatAnthropic({ model: "claude-sonnet-4-20250514" }),
  systemPrompt: "...",
  tools: [...],
  checkpointer: postgresCheckpointer,   // 断点续跑
  store: longTermStore,                  // 跨会话记忆
  permissions: [onlyWorkspaceRule],      // 限制写范围
  interruptOn: { write_file: true },     // 写文件前人审
});
```

---

## 速查表

| 能力          | 入口                                                |
| ------------- | --------------------------------------------------- |
| 自定义工具    | `tools` 参数（LangChain `tool()`）                  |
| 自定义中间件  | `middleware` 参数（与内置栈合并）                   |
| 派生配置      | `runner.extend({...}).run({query, initialFiles})`   |
| 人机协作      | `interruptOn: { write_file: true, execute: {...} }` |
| Skills 技能   | `skills: "./skills/"` 或 ACP `skills` 字段          |
| 沙箱跑 Python | `backend: ModalSandbox`                             |
| 沙箱跑 JS     | `middleware: [createQuickJSMiddleware()]`           |
| 暴露为服务    | `startServer({ agents: {...} })`（deepagents-acp）  |
| 持久化        | `checkpointer`                                      |
| 长期记忆      | `store`                                             |
| 权限          | `permissions`                                       |

---

## 一句话总结

真实场景的 DeepAgents = 自定义工具/中间件扩展能力 + `extend+run` 复用配置 + `interruptOn` 人审 + Skills 剧本 + 沙箱执行 + ACP 服务化 + `checkpointer`/`store` 持久化--把这些拼对，agent 就能安全稳定地跑在生产里。

这是本系列的最后一篇。回头按 README 的索引表查漏补缺，然后去搭一个属于你自己的 DeepAgents 项目吧。
