# 09 - 工具、MCP 与生产部署

> 🔗 **想看底层原理？** 本章讲「自定义工具、MCP 接入、上生产」，涉及的两个根能力在另外两个系列里有最朴素的实现：langchainjs 教你用 `tool()` + `bindTools()` 把函数变成工具；langgraph 教你用 Checkpointer 做持久化、用 stream 做流式。对照阅读，秒懂 Deep Agents 把「工具接入 + 生产运行时」帮你打包了什么：
> - [langchainjs/04 - 工具与Agent](/langchainjs/04-工具与Agent)
> - [langgraph/05 - 持久化与记忆](/langgraph/05-持久化与记忆)

## 本章概述

> 前 7 篇你已经会用 Deep Agents 的四大支柱了：文件系统、子代理、上下文管理、Skills。但 harness 默认的工具集只覆盖「读写文件 / 派任务 / 搜索」。真要让它干业务活（查数据库、发 PR、调内部 API），得挂自己的工具；要让多个 agent 协作、作为服务暴露给 IDE / 客户端，得上 ACP 服务器；要稳定跑在线上，得吃透它继承自 LangGraph 的运行时与 LangSmith 的可观测。本章是系列收官篇：把工具扩展、MCP 接入、shell 访问、ACP 多 agent 服务器、生产部署一次讲透，最后给一张「何时用哪层」的选择指南。

## 一、自带工具（bring your own）

Deep Agents 的默认 harness 自带 `read_file` / `write_file` / `edit_file` / `ls` / `grep` / `glob` / `task` 一组工具。但真实业务里你几乎一定还要挂自己的工具--查订单、发邮件、调内部 API。

挂在哪？`createDeepAgent` 的 `tools` 参数：

::: code-group
```typescript [TypeScript]
import { ChatOpenAI } from '@langchain/openai';
import { createDeepAgent } from 'deepagents';
import { tool } from '@langchain/core/tools';
import * as z from 'zod';

// 1. 用 LangChain 的 tool() 定义工具（与 langchainjs 完全同构）
const searchOrder = tool(
  async ({ orderId }) => {
    // 真实场景里这里查数据库 / 调内部 API
    return { orderId, status: '已发货', amount: 128.5 };
  },
  {
    name: 'search_order',
    description: '按订单号查询订单状态与金额。当用户问「我的订单」「订单进度」时调用。',
    schema: z.object({
      orderId: z.string().describe('订单号，形如 ORD-2026-0001'),
    }),
  }
);

// 2. 通过 tools 参数挂进 agent（注意：不是 bindTools，是 tools: [...]）
const agent = createDeepAgent({
  model: new ChatOpenAI({ model: 'gpt-4o', temperature: 0 }),
  systemPrompt: '你是客服助手，可以查订单。',
  tools: [searchOrder], // 你的自定义工具，和内置的 read_file 等并列
});

const res = await agent.invoke({
  messages: [{ role: 'user', content: '帮我查下 ORD-2026-0001 发了没' }],
});
```

```python [Python]
from langchain_openai import ChatOpenAI
from deepagents import create_deep_agent
from langchain_core.tools import tool

# 1. 用 LangChain 的 @tool 定义工具（与 langchainjs 完全同构）
@tool
def search_order(order_id: str) -> dict:
    """按订单号查询订单状态与金额。当用户问「我的订单」「订单进度」时调用。"""
    # 真实场景里这里查数据库 / 调内部 API
    return {'orderId': order_id, 'status': '已发货', 'amount': 128.5}

# 2. 通过 tools 参数挂进 agent（注意：不是 bind_tools，是 tools=[...]）
agent = create_deep_agent(
    model=ChatOpenAI(model='gpt-4o', temperature=0),
    system_prompt='你是客服助手，可以查订单。',
    tools=[search_order],  # 你的自定义工具，和内置的 read_file 等并列
)

res = agent.invoke({
    'messages': [{'role': 'user', 'content': '帮我查下 ORD-2026-0001 发了没'}],
})
```
:::

`tools` 数组里的工具与 harness 内置工具**并列**注入给底层 `create_agent`，模型把它们一视同仁地调度。

**对照 langchainjs 第 04 篇**：

| 维度       | langchainjs                      | Deep Agents                           |
| ---------- | -------------------------------- | ------------------------------------- |
| 定义工具   | `tool(fn, { name, schema })`     | **完全一样**（同包 `@langchain/core`）|
| 挂载方式   | `model.bindTools([add])`         | `createDeepAgent({ tools: [...] })`   |
| 工具来源   | 全部手写                         | 内置一组 + 你的自定义工具并列         |
| 调用循环   | `createReactAgent` 或手写        | harness 内置（含文件 / 子代理等）     |

> 关键区别：langchainjs 里你 `bindTools` 到模型上，自己负责 agent 循环；Deep Agents 里你把工具塞进 `tools` 参数，harness 帮你接好循环、并把文件系统工具一并注入。**工具定义那行代码一字不改地从 langchainjs 搬过来**。

工具的执行函数返回值：字符串、数字、对象都行（底层会序列化成 `ToolMessage.content`）。复杂对象建议显式 `JSON.stringify`，避免模型读到 `[object Object]`。

## 二、MCP server 接入

自定义工具够用，但有种场景很常见：你的工具**已经以 MCP server 形式存在了**--比如团队共用的「发 PR」server、「查监控」server。Deep Agents 不让你重写一遍，README 原话：

> "Tools - bring your own functions or any MCP server"

MCP（Model Context Protocol）是 Anthropic 主推的**工具协议标准**：把工具、资源、提示词抽成统一协议，任何 MCP server 都能被任何 MCP client 消费。Deep Agents 作为 MCP client，可以把任意 MCP server 暴露的工具**直接挂进 agent**。

::: code-group
```typescript [TypeScript]
import { ChatOpenAI } from '@langchain/openai';
import { createDeepAgent } from 'deepagents';
import { MultiServerMCPClient } from '@langchain/mcp-adapters';

// 1. 配置要接入的 MCP server（stdio / SSE / streamable-http 都支持）
const mcpClient = new MultiServerMCPClient({
  github: {
    // 以 stdio 启动一个本地 MCP server 进程
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-github'],
    env: { GITHUB_PERSONAL_ACCESS_TOKEN: process.env.GH_TOKEN },
  },
  // 也可以接远程 SSE / HTTP 的 MCP server
  internal: {
    transport: 'sse',
    url: 'https://internal.example.com/mcp/sse',
  },
});

// 2. 拉取所有 server 暴露的工具（返回 LangChain tool 数组）
const mcpTools = await mcpClient.getTools();

// 3. 和自定义工具一样，塞进 tools 参数
const agent = createDeepAgent({
  model: new ChatOpenAI({ model: 'gpt-4o', temperature: 0 }),
  systemPrompt: '你可以操作 GitHub：发 PR、查 issue、列仓库。',
  tools: mcpTools, // MCP 工具与内置工具并列，模型无感
});

await agent.invoke({
  messages: [{ role: 'user', content: '帮我在 langchain-ai/deepagentsjs 仓库开个 issue 描述某个 bug' }],
});
```

```python [Python]
import os
from langchain_openai import ChatOpenAI
from deepagents import create_deep_agent
from langchain_mcp_adapters.client import MultiServerMCPClient

# 1. 配置要接入的 MCP server（stdio / SSE / streamable-http 都支持）
mcp_client = MultiServerMCPClient({
    'github': {
        # 以 stdio 启动一个本地 MCP server 进程
        'transport': 'stdio',
        'command': 'npx',
        'args': ['-y', '@modelcontextprotocol/server-github'],
        'env': {'GITHUB_PERSONAL_ACCESS_TOKEN': os.environ.get('GH_TOKEN', '')},
    },
    # 也可以接远程 SSE / HTTP 的 MCP server
    'internal': {
        'transport': 'sse',
        'url': 'https://internal.example.com/mcp/sse',
    },
})

# 2. 拉取所有 server 暴露的工具（返回 LangChain tool 数组）
mcp_tools = await mcp_client.get_tools()

# 3. 和自定义工具一样，塞进 tools 参数
agent = create_deep_agent(
    model=ChatOpenAI(model='gpt-4o', temperature=0),
    system_prompt='你可以操作 GitHub：发 PR、查 issue、列仓库。',
    tools=mcp_tools,  # MCP 工具与内置工具并列，模型无感
)

await agent.ainvoke({
    'messages': [{'role': 'user', 'content': '帮我在 langchain-ai/deepagentsjs 仓库开个 issue 描述某个 bug'}],
})
```
:::

MCP 工具被 `mcpClient.getTools()` 转成标准 LangChain `StructuredTool`，所以对 harness 来说**和自定义工具没有任何区别**--同一个 `tools` 数组。

| 工具来源       | 怎么挂                  | 适合场景                     |
| -------------- | ----------------------- | ---------------------------- |
| 自定义函数     | `tool()` 后塞 `tools`   | 业务逻辑、内部 API           |
| MCP server     | `mcpClient.getTools()`  | 团队共用、跨语言、现成 server|
| harness 内置   | 默认就有                | 文件读写、子任务、搜索       |

> 对照 langchainjs：MCP 是「工具的 USB-C 接口」。langchainjs 里你为每个外部服务手写一个 `tool()`；Deep Agents + MCP 让你直接复用任何符合协议的 server，连 npx 启动都帮你封装了。

## 三、shell access：让 agent 跑命令

文件读写之外，长任务 agent 经常要**执行 shell 命令**--跑测试、装依赖、git 操作。Deep Agents 提供 shell 访问能力，且与 [04 篇](/deepagents/04-文件系统与沙箱后端) 的沙箱后端配合，把命令限制在安全边界内。

`LocalShellBackend` 是内置的 shell 后端，提供 `execute`（或等价）工具让 agent 在受控环境里跑命令：

::: code-group
```typescript [TypeScript]
import { ChatOpenAI } from '@langchain/openai';
import { createDeepAgent, LocalShellBackend } from 'deepagents';

// 在沙箱后端里跑 shell（与 04 篇 Deno / Daytona 后端配合更安全）
const agent = createDeepAgent({
  model: new ChatOpenAI({ model: 'gpt-4o', temperature: 0 }),
  systemPrompt: '你是开发助手，可以跑命令、改代码、跑测试。',
  // shell 能力通过 backend 提供，agent 据此拿到 execute 工具
  // 想要更强隔离时，换 Deno / Daytona 后端（见 04 篇）
});

await agent.invoke({
  messages: [
    { role: 'user', content: '在当前项目跑一遍 npm test，把失败的用例贴给我' },
  ],
});
```

```python [Python]
from langchain_openai import ChatOpenAI
from deepagents import create_deep_agent, FilesystemBackend

# 在沙箱后端里跑 shell（与 04 篇 Deno / Daytona 后端配合更安全）
agent = create_deep_agent(
    model=ChatOpenAI(model='gpt-4o', temperature=0),
    system_prompt='你是开发助手，可以跑命令、改代码、跑测试。',
    # shell 能力通过 backend 提供，agent 据此拿到 execute 工具
    # Python 版用 FilesystemBackend 限定工作目录；想要更强隔离时
    # 换 E2B 等云沙箱后端（见 04 篇）
    backend=FilesystemBackend(root_dir='.'),
)

result = agent.invoke({
    'messages': [
        {'role': 'user', 'content': '在当前项目跑一遍 npm test，把失败的用例贴给我'},
    ],
})
```
:::

**安全模型**--官方 README 明确这是 "trust the LLM" model：

> 安全不在「信任 LLM 不做坏事」，而在「tool / sandbox 层强制边界」。LLM 说 `rm -rf /` 也无所谓，只要沙箱把它挡在白名单目录里。

所以 shell access 的正确姿势是：

| 边界层           | 干什么                                       |
| ---------------- | -------------------------------------------- |
| `LocalShellBackend` | 本地受限 shell，适合开发机               |
| Deno / Daytona 后端 | microVM / 云沙箱，命令跑在隔离环境（04 篇）|
| 工具白名单        | 只允许 `git` / `npm` / `node` 等指定命令     |
| workspaceRoot    | 限制 CWD，禁止越界访问                       |

> 绝不在裸生产机上给 agent 无限制 shell。要么用 `LocalShellBackend` 配白名单，要么上 Daytona 云沙箱（04 篇讲过）。这点和 langgraph 的「工具即能力、能力即风险」一致--Deep Agents 只是帮你把沙箱后端做成可插拔。

## 四、ACP 服务器：把 agent 作为服务暴露

到目前为止你的 agent 都是个「库调用」--`agent.invoke()`。但很多场景要让 agent **作为服务**被消费：编辑器（Zed / VSCode）调它、另一个 agent 调它、前端页面调它。

Deep Agents 用 **ACP（Agent Client Protocol）** 解决。`deepagents-acp` 包提供 `startServer`，一行把 agent 暴露成 ACP 服务：

::: code-group
```typescript [TypeScript]
import { startServer } from 'deepagents-acp';

// 最简形式：单个 agent，直接 startServer
await startServer({
  agents: {
    name: 'coding-assistant',
    description: 'AI coding assistant with filesystem access',
  },
  workspaceRoot: process.cwd(), // 工作区根目录（文件工具的沙箱边界）
});
```

```python [Python]
# Python 版 deepagents 无 ACP server（deepagents-acp 为 TS 专属）。
# 若需把 agent 暴露成服务，可自行用 FastAPI 等包一层 agent.invoke；
# 或在 JS/TS 侧用 startServer，Python 侧只做 agent 内核。
from langchain_openai import ChatOpenAI
from deepagents import create_deep_agent, FilesystemBackend

agent = create_deep_agent(
    model=ChatOpenAI(model='gpt-4o', temperature=0),
    system_prompt='AI coding assistant with filesystem access',
    backend=FilesystemBackend(root_dir='.'),  # 工作区根目录（文件工具的沙箱边界）
)
# 暴露成 HTTP/ACP 服务的部分需自行实现（Python 无内置 ACP server）
```
:::

`startServer` 启动后，agent 通过 ACP 协议与外界通信：客户端（Zed 编辑器、自定义前端、另一个 ACP client）按协议发任务，服务器把任务路由给对应 agent，agent 跑完把结果（含流式 token、工具调用、文件改动）回传。

ACP 是**协议**不是传输--底层走 stdio / SSE。`startServer` 默认 stdio，适合被编辑器当外部进程拉起（Zed 直接支持配 `npx deepagents-acp` 作为 agent profile）：

```json
// Zed 配置示例：把 deepagents 当成一个 agent profile
{
  "agent": {
    "profiles": {
      "deepagents": {
        "name": "DeepAgents",
        "command": "npx",
        "args": ["deepagents-acp"]
      }
    }
  }
}
```

> 对照 langgraph：langgraph 的 agent 是「库」，你要自己写 HTTP 服务包它；Deep Agents 的 ACP server 把「服务化」做成了内置选项--协议、传输、工作区路由全包。这才是 harness 的价值：不只给你 agent，还给你「怎么把 agent 暴露出去」的默认答案。

## 五、DeepAgentsServer：多 agent 服务器

单个 agent 不够用？`DeepAgentsServer` 支持挂**多个 agent**，每个 agent 独立配置（model / skills / memory / systemPrompt / interruptOn / backend）。客户端按 `name` 路由到对应 agent。

::: code-group
```typescript [TypeScript]
import { DeepAgentsServer } from 'deepagents-acp';

const server = new DeepAgentsServer({
  agents: [
    {
      name: 'code-agent',
      description: 'Full-featured coding assistant',
      model: 'claude-sonnet-4-5-20250929',
      skills: ['./skills/'],          // 技能目录（07 篇）
      memory: ['./.deepagents/AGENTS.md'], // 持久记忆（08 篇）
    },
    {
      name: 'reviewer',
      description: 'Code review specialist',
      model: 'claude-sonnet-4-5-20250929',
      systemPrompt: 'You are a code review expert. 只评审、不改代码。',
      // 可以配 interruptOn 让敏感操作走审批（08 篇）
    },
  ],
  serverName: 'my-deepagents-acp',
  serverVersion: '1.0.0',
  workspaceRoot: process.cwd(),
  debug: true, // 开调试日志（写到 stderr，不污染 ACP 的 stdout 通道）
});

await server.start();
```

```python [Python]
# Python 版 deepagents 无 DeepAgentsServer（deepagents-acp 为 TS 专属）。
# 多 agent 路由可在 Python 侧自行实现：定义多个 create_deep_agent，
# 按需 dispatch（见 03 篇路由与编排）。每个 agent 独立配置 model/skills/memory。
from langchain_anthropic import ChatAnthropic
from deepagents import create_deep_agent

code_agent = create_deep_agent(
    model=ChatAnthropic(model='claude-sonnet-4-5-20250929', temperature=0),
    system_prompt='Full-featured coding assistant',
    skills=['./skills/'],                 # 技能目录（07 篇）
    memory=['./.deepagents/AGENTS.md'],   # 持久记忆（08 篇）
)

reviewer = create_deep_agent(
    model=ChatAnthropic(model='claude-sonnet-4-5-20250929', temperature=0),
    system_prompt='You are a code review expert. 只评审、不改代码。',
    # 可以配 interrupt_on 让敏感操作走审批（08 篇）
)

# 路由：按任务类型分发到对应 agent（Python 无内置 ACP 路由，自行实现）
```
:::

每个 agent 配置字段含义：

| 字段          | 作用                                           | 详见      |
| ------------- | ---------------------------------------------- | --------- |
| `name`        | agent 标识，客户端按此路由                     | -         |
| `description` | 给客户端看的「这个 agent 干什么」              | -         |
| `model`       | 模型名（字符串）或模型实例                     | 01 篇     |
| `skills`      | 技能目录 / 文件路径数组                        | 07 篇     |
| `memory`      | 持久记忆文件（AGENTS.md）                      | 08 篇     |
| `systemPrompt`| 自定义系统提示                                 | 01 篇     |
| `interruptOn` | 敏感工具调用前暂停等审批                       | 08 篇     |
| `backend`     | 文件系统后端（见下一节）                       | 04 篇     |

多 agent 架构一图速记：

```
              ACP 客户端（Zed / VSCode / 前端 / 另一个 agent）
                              │  ACP 协议（stdio / SSE）
                              ▼
                ┌──────────────────────────────┐
                │      DeepAgentsServer         │
                │   serverName / workspaceRoot  │
                └──────────────────────────────┘
                              │ 按 name 路由
           ┌──────────────────┼──────────────────┐
           ▼                  ▼                  ▼
     ┌──────────┐       ┌──────────┐       ┌──────────┐
     │code-agent│       │ reviewer │       │  …更多   │
     │ model A  │       │ model B  │       │          │
     │ skills[] │       │ systemP  │       │          │
     │ memory[] │       │ interrupt│       │          │
     │ backend  │       │ backend  │       │          │
     └────┬─────┘       └────┬─────┘       └────┬─────┘
          │                  │                  │
          └──────────────────┼──────────────────┘
                             ▼
            共享 workspaceRoot（文件系统沙箱边界）
                             │
                             ▼
              底层各自是 createDeepAgent -> LangGraph
              （streaming / checkpointing / LangSmith 全继承）
```

> 对照 langgraph 第 08 篇多 Agent 编排：那里你用 Send API / 子图手搓多 agent 路由；Deep Agents 的 `DeepAgentsServer` 把「多 agent + 路由 + 服务化」一次打包。但本质还是那张图--每个 agent 内部仍是一个 `CompiledStateGraph`。

## 六、自定义 backend 与多 agent

[04 篇](/deepagents/04-文件系统与沙箱后端) 讲过 backend 决定文件操作落到哪（内存 / 磁盘 / 云沙箱）。在单 agent 里 backend 挂在 `createDeepAgent`；在多 agent 服务器里，backend 可以**在服务器级配置**，用 `CompositeBackend` 把多个 backend 按路径前缀合并：

::: code-group
```typescript [TypeScript]
import { DeepAgentsServer } from 'deepagents-acp';
import { CompositeBackend, FilesystemBackend, StateBackend } from 'deepagents';

const server = new DeepAgentsServer({
  agents: {
    name: 'custom-agent',
    // 服务器级 backend：按路径前缀路由到不同后端
    backend: new CompositeBackend({
      routes: [
        // /workspace/* 落真实磁盘（持久化、可跨进程）
        { prefix: '/workspace', backend: new FilesystemBackend({ rootDir: './workspace' }) },
        // 其余路径用 StateBackend（ephemeral，随 agent 状态存于 Checkpointer）
        { prefix: '/', backend: (config) => new StateBackend(config) },
      ],
    }),
  },
  workspaceRoot: process.cwd(),
});
```

```python [Python]
# Python 版无 DeepAgentsServer；CompositeBackend 直接在 create_deep_agent 配置。
from langchain_openai import ChatOpenAI
from deepagents import (
    create_deep_agent, CompositeBackend, FilesystemBackend, StateBackend,
)

agent = create_deep_agent(
    model=ChatOpenAI(model='gpt-4o', temperature=0),
    system_prompt='你是 custom-agent。',
    # 服务器级 backend：按路径前缀路由到不同后端
    backend=CompositeBackend({
        # /workspace/* 落真实磁盘（持久化、可跨进程）
        '/workspace': FilesystemBackend(root_dir='./workspace'),
        # 其余路径用 StateBackend（ephemeral，随 agent 状态存于 Checkpointer）
        '/': StateBackend(),
    }),
)
```
:::

`CompositeBackend` 的意义：**一个 agent 同时享受两种存储**--草稿、临时笔记放 `/`（StateBackend，随会话结束消失，见 [05 篇](/deepagents/05-规划与上下文管理) 卸载到磁盘）；正式产出放 `/workspace`（FilesystemBackend，落盘留存）。路径前缀决定每条 `write_file` 走哪个后端。

内置 backend 一览（[04 篇](/deepagents/04-文件系统与沙箱后端) 详述，此处速查）：

| Backend              | 存哪                     | 适用               |
| -------------------- | ------------------------ | ------------------ |
| `StateBackend`       | agent 状态（随 Checkpointer） | ephemeral 草稿 |
| `FilesystemBackend`  | 真实磁盘                 | 持久产出           |
| `StoreBackend`       | LangGraph BaseStore      | 跨会话共享         |
| `CompositeBackend`   | 多 backend 按前缀合并    | 混合存储           |
| `LocalShellBackend`  | 本地 shell              | 命令执行           |
| `LangSmithSandbox`   | LangSmith 沙箱           | 隔离执行 / 生产     |
| `ContextHubBackend`  | context hub             | 多 agent 共享上下文|

## 七、上生产：继承 LangGraph + LangSmith

Deep Agents 不是玩具--README 明确把它定位为 production-ready：

> "Production-ready - built on LangGraph (streaming, persistence, checkpointing) with first-class tracing, evaluation, and deployment via LangSmith"

这句话拆成两半理解：

### 7.1 继承 LangGraph 运行时

`createDeepAgent` 返回的是 `CompiledStateGraph`，所以 langgraph 的生产特性**全部继承**：

| 特性          | langgraph 怎么用                       | Deep Agents 一样能用                  |
| ------------- | -------------------------------------- | ------------------------------------- |
| streaming     | `graph.stream(input, { streamMode })` | `agent.stream(input, { streamMode })`|
| persistence   | `compile({ checkpointer })`            | `createDeepAgent({ checkpointer })`  |
| checkpointing | Checkpointer 存状态快照                | 同上，断点续跑                        |
| thread_id     | `{ configurable: { thread_id } }`     | 完全一样                              |
| interrupt     | `interrupt()` / `interruptBefore`      | `interruptOn`（08 篇）                |

streaming 的 `messages` 模式还能流式拿到工具调用过程：

::: code-group
```typescript [TypeScript]
import { AIMessageChunk, ToolMessage } from '@langchain/core/messages';

// 流式拿 token + 工具调用（subgraphs: true 连子 agent 的事件也收）
for await (const [namespace, chunk] of await agent.stream(
  { messages: [{ role: 'user', content: '调研量子计算并写报告' }] },
  { streamMode: 'messages', subgraphs: true }
)) {
  const [message] = chunk;
  const isSubagent = namespace.some((s: string) => s.startsWith('tools:'));
  const source = isSubagent ? 'subagent' : 'main';
  if (AIMessageChunk.isInstance(message) && message.tool_call_chunks?.length) {
    for (const tc of message.tool_call_chunks) {
      if (tc.name) console.log(`[${source}] Tool: ${tc.name}`);
      if (tc.args) process.stdout.write(tc.args);
    }
  }
  if (ToolMessage.isInstance(message)) {
    console.log(`[${source}] Result: ${message.text?.slice(0, 100)}`);
  }
}
```

```python [Python]
from langchain_core.messages import AIMessageChunk, ToolMessage

# 流式拿 token + 工具调用（subgraphs=True 连子 agent 的事件也收）
for namespace, chunk in agent.stream(
    {'messages': [{'role': 'user', 'content': '调研量子计算并写报告'}]},
    stream_mode='messages',
    subgraphs=True,
):
    message = chunk[0]  # messages 模式下 chunk = (message, metadata)
    is_subagent = any(str(s).startswith('tools:') for s in (namespace or []))
    source = 'subagent' if is_subagent else 'main'
    if isinstance(message, AIMessageChunk) and message.tool_call_chunks:
        for tc in message.tool_call_chunks:
            if tc.get('name'):
                print(f'[{source}] Tool: {tc["name"]}')
            if tc.get('args'):
                print(tc['args'], end='')
    if isinstance(message, ToolMessage):
        text = message.content if isinstance(message.content, str) else str(message.content)
        print(f'[{source}] Result: {text[:100]}')
```
:::

> 对照 langgraph 第 05 篇：Checkpointer 那套「`thread_id` 隔离会话、状态快照可恢复」在 Deep Agents 里**原封不动**。生产部署第一个要做的就是接 Checkpointer（Postgres / Redis），否则进程重启状态全丢。

### 7.2 LangSmith：一等公民的可观测

Deep Agents 与 LangSmith 深度集成--tracing（追踪）、evaluation（评估）、monitoring（监控）开箱即用。因为底层是 LangGraph，tracing 不用改一行代码，配好环境变量就自动生效。

**第一步：拿 API key。** 到 [smith.langchain.com](https://smith.langchain.com) 注册账号 -> 创建 organization -> 创建 project（如 `my-deepagents-prod`）-> 在 project settings 里生成 API key（形如 `ls__xxx`）。

**配环境变量：**

::: code-group
```bash [Shell (TS/通用)]
# 必须：开启 tracing + 鉴权 + 归属项目
export LANGSMITH_TRACING=true
export LANGSMITH_API_KEY=ls__xxx
export LANGSMITH_PROJECT=my-deepagents-prod

# 可选：自托管 / 企业版改 endpoint（云版用默认值即可）
export LANGSMITH_ENDPOINT=https://api.smith.langchain.com
```

```bash [.env (Python)]
# 写入 .env 文件，用 python-dotenv 加载；或同样用 export 在 shell 里设
LANGSMITH_TRACING=true
LANGSMITH_API_KEY=ls__xxx
LANGSMITH_PROJECT=my-deepagents-prod

# 可选：自托管 / 企业版改 endpoint（云版用默认值即可）
LANGSMITH_ENDPOINT=https://api.smith.langchain.com
```
:::

配好后每次 `agent.invoke` 都会在 LangSmith 里生成一条完整 trace：

```
agent.invoke({ messages: [...] })
        │
        ▼
  LangSmith trace（一条树状调用链）
  ├── Agent Run（这次 invoke 的总入口：总耗时 / 总 token / 总费用 / 最终状态）
  │   ├── 模型调用 #1（prompt token / completion token / 延迟 / 费用）
  │   │   └── 返回了 task 工具调用
  │   ├── task 工具调用 -> SubAgentMiddleware
  │   │   └── 子 agent 的 trace（subgraphs: true 时单独成子树，否则折叠）
  │   ├── 模型调用 #2（读工具结果，再推理）
  │   ├── SummarizationMiddleware 摘要动作（压了多少消息、省了多少 token）
  │   └── 模型调用 #N（最终回答）
  └── 最终输出
```

**trace 逐层看什么：**

| 层级 | 看什么 | 排查什么问题 |
| --- | --- | --- |
| Agent Run | 总耗时 / 总 token / 总费用 | 单次调用是否失控（recursionLimit 烧爆） |
| 模型调用 | prompt/completion token、延迟 | 哪一轮推理最贵、上下文是否膨胀 |
| 工具调用 | 入参、返回、耗时 | 工具是否被反复误调、返回是否过大 |
| 子 agent | 子树 token / 步数 | 子任务是否跑偏、是否该拆得更细 |
| 摘要动作 | 压缩前后 token | 摘要触发是否过晚、是否丢关键信息 |

**eval：用测试集回归对比。** tracing 只看单次，eval 让你系统性回答「改了 prompt / 换了模型 / 加了 middleware，agent 变好还是变坏」：

1. 在 LangSmith 建 **dataset**（一组 input + 期望 output / 轨迹）
2. 选 **evaluator**（评判标准）：轨迹级（trajectory，看工具调用序列对不对）、答案级（final answer，看最终输出）、或自定义（LLM-as-judge）
3. 把 agent 跑到 dataset 上（LangSmith SDK 的 run-on-dataset），每条 input 生成一条带评分的 trace
4. 在 UI 里横向对比不同版本（模型 / prompt / middleware）的通过率、平均分、单条差异

**monitoring：线上仪表盘。** 项目页自动聚合线上 trace：延迟分布（P50 / P95 / P99）、失败率、token 消耗、费用趋势。可设 **alert**（失败率超阈值、延迟飙升时通知）。生产环境的 agent 没有这个等于盲飞。

**给 trace 打标：metadata / tags。** 多用户、多场景混在一个 project 里时，给每次调用打标便于过滤：

::: code-group
```typescript [TypeScript]
// 用 config 传 metadata 和 tags，trace 上会带上
await agent.invoke(
  { messages: [{ role: 'user', content: '帮我生成周报' }] },
  {
    metadata: { userId: 'u-123', scenario: 'weekly-report' },
    tags: ['prod', 'v1.2'],
  }
);
// LangSmith UI 里按 tag=prod / scenario=weekly-report 过滤
```

```python [Python]
# 用 config 传 metadata 和 tags，trace 上会带上
result = agent.invoke(
    {'messages': [{'role': 'user', 'content': '帮我生成周报'}]},
    {
        'metadata': {'userId': 'u-123', 'scenario': 'weekly-report'},
        'tags': ['prod', 'v1.2'],
    },
)
# LangSmith UI 里按 tag=prod / scenario=weekly-report 过滤
```
:::

> 对照 langgraph 第 7 章：那里 streaming 是「实时看 token 流」，LangSmith 是「事后看完整调用链」。两者正交：streaming 调实时体验，tracing 调事后归因。Deep Agents 把这两套都从 LangGraph 继承下来，一行不漏。

### 7.3 部署要点清单

| 要点              | 怎么做                                                    | 不做的后果            |
| ----------------- | --------------------------------------------------------- | --------------------- |
| Checkpointer 持久化 | 接 Postgres / Redis，`createDeepAgent({ checkpointer })`  | 重启状态全丢、无法断点续跑 |
| thread_id 隔离    | 每会话传 `{ configurable: { thread_id } }`                | 会话串状态            |
| 资源清理          | MCP client / shell 进程用完关掉                           | 句柄泄漏、进程堆积    |
| recursionLimit    | 按任务设（默认 10000，线上可调低防失控）                  | 单次调用烧爆 token    |
| backend 选型      | 生产用 `FilesystemBackend` / `LangSmithSandbox`，别用内存 | 产出丢失 / 无隔离     |
| 工具白名单        | shell 只放必要命令；MCP server 只接可信来源               | LLM 误操作搞坏环境    |
| 环境变量          | API key 走 env 不入码；`DEBUG=true` 日志走 stderr         | key 泄露 / 污染 ACP 通道 |

## 八、何时用哪层：Deep Agents vs create_agent vs LangGraph

系列走到这，你手里有三层选择。README 给了清晰的三层指南：

> - **Use Deep Agents when you want the full harness.**
> - **Use LangChain's `create_agent` when you want a lighter harness without the bundled middleware.**
> - **Drop to LangGraph when the agent loop itself isn't the right shape and you need a custom graph.**

翻译成决策表：

| 你的场景                                   | 选哪层                 | 理由                              |
| ------------------------------------------ | ---------------------- | --------------------------------- |
| 长任务、要文件草稿 / 子任务 / 上下文管理   | **Deep Agents**        | 四大支柱开箱即用                  |
| 想要 agent 循环但不要 bundled middleware  | LangChain `create_agent` | 轻量 harness，自己加需要的        |
| agent 循环本身不是正确形状（多分支 / 复杂状态机） | **LangGraph**          | 任意 StateGraph                   |
| 已有 LangGraph 图想挂进 harness            | Deep Agents + sub-agent| 任意 `CompiledStateGraph` 可当子代理 |

最后那条很关键--README 原话："any LangGraph CompiledStateGraph can be passed in as a sub-agent"。这意味着你**不会被 harness 困住**：需要自定义编排时退回 LangGraph 手搓一张图，再挂回 Deep Agents 当子代理（[06 篇](/deepagents/06-子代理Subagents)）。

> 类比（贯穿全系列）：LangGraph 是发动机，`create_agent` 是裸车，Deep Agents 是带导航、空调、自动驾驶的整车。三者**可组合**--你能开走整车，也能拆了重装，还能把自制的零件塞回整车。

## 与 langgraph / langchainjs 对比

| 维度         | langchainjs                | langgraph                      | Deep Agents                       |
| ------------ | -------------------------- | ------------------------------ | --------------------------------- |
| 工具定义     | `tool()` + zod             | 同上                           | 同上（同包）                      |
| 工具挂载     | `model.bindTools()`        | `createReactAgent({ tools })`  | `createDeepAgent({ tools })`      |
| MCP 接入     | 自己接 `mcp-adapters`      | 自己接                         | 同样用 `mcp-adapters`，塞 `tools` |
| shell 访问   | 自己写工具                 | 自己写节点                     | `LocalShellBackend` / 沙箱后端    |
| 服务化       | 自己写 HTTP                | 自己写                         | `deepagents-acp` ACP 服务器       |
| 多 agent     | 自己编排                   | Send API / 子图                | `DeepAgentsServer` agents 数组    |
| streaming    | 无原生                     | `graph.stream`                 | **继承 langgraph**                |
| 持久化       | 自己接                     | Checkpointer                   | **继承 langgraph**                |
| 可观测       | LangSmith（手动）          | LangSmith（手动）              | **first-class LangSmith**         |
| 适用层       | 组件 / LCEL                | 图编排                         | 长任务 harness                    |

## 常见陷阱与最佳实践

- **把自定义工具和 MCP 工具分开维护**：没必要。两者都是 LangChain tool，塞同一个 `tools` 数组即可。分开只会让你以为有两条路径。
- **MCP server 不关连接**：`MultiServerMCPClient` 持有进程 / 连接，进程退出前要清理，否则句柄泄漏。长跑服务里尤其注意。
- **shell 给到生产裸机上**：致命。永远配白名单或上 Deno / Daytona / LangSmithSandbox。"trust the LLM" model 的边界在 sandbox 层，不在 LLM 自觉。
- **忘记接 Checkpointer 就上线**：没 Checkpointer 的 agent 进程一重启状态全丢，`thread_id` 也找不到历史。生产第一个 PR 就是接 Postgres Checkpointer。
- **`recursionLimit` 用默认 10000 上生产**：默认为长任务留足空间，但线上单次调用跑 10000 步会烧爆预算。按任务调低（如 100-500），并配监控告警。
- **LangSmith tracing 没开**：Deep Agents 把 LangSmith 当一等公民，不开等于裸奔。线上出问题没 trace，只能靠日志猜。一行 env 变量的事，没理由不做。
- **`debug: true` 日志写到 stdout**：ACP 协议走 stdout，调试日志必须走 stderr（README 明确）。混了会让 ACP 通道解析炸掉。
- **多 agent 共用 workspaceRoot 没隔离**：多个 agent 写同一个目录会互相踩文件。要么按 agent 分子目录，要么各自配 `CompositeBackend` 的不同 `rootDir`。

## 速查表

| 任务              | 关键代码                                                                |
| ----------------- | ----------------------------------------------------------------------- |
| 自定义工具        | `tool(fn, { name, description, schema })` 后塞 `tools: [...]`           |
| 接 MCP server     | `new MultiServerMCPClient({...}); const tools = await client.getTools()`|
| shell 访问        | `LocalShellBackend` / Deno / Daytona 后端（04 篇）                      |
| 单 agent ACP 服务 | `startServer({ agents: {name, description}, workspaceRoot })`           |
| 多 agent 服务器   | `new DeepAgentsServer({ agents: [...], serverName, workspaceRoot })`    |
| 服务器级 backend  | `backend: new CompositeBackend({ routes: [{prefix, backend}] })`        |
| 流式（含工具调用）| `agent.stream(input, { streamMode: 'messages', subgraphs: true })`      |
| 持久化            | `createDeepAgent({ checkpointer })` + `{ configurable: { thread_id } }`|
| LangSmith tracing | `LANGSMITH_TRACING=true` + `LANGSMITH_API_KEY` + `LANGSMITH_PROJECT`    |
| 三层选择          | Deep Agents（全 harness）/ `create_agent`（轻量）/ LangGraph（自定义图）|

## 小结

- **工具扩展三件套**：自定义工具（`tool()` + `tools` 参数）、MCP server（`mcpClient.getTools()`）、shell 访问（`LocalShellBackend` + 沙箱）。三者都汇入同一个 `tools` 数组，harness 一视同仁。
- **ACP 服务器**让 agent 从「库调用」变成「服务」：`startServer` 单 agent、`DeepAgentsServer` 多 agent，按 `name` 路由。
- **多 agent + CompositeBackend**：服务器级配置多 agent，每个 agent 可挂混合 backend（草稿走 StateBackend、产出走 FilesystemBackend）。
- **生产部署**继承 LangGraph 全套（streaming / persistence / checkpointing / thread_id / interrupt），叠加 LangSmith 一等公民的 tracing / eval / monitoring。部署清单：Checkpointer、thread_id、资源清理、recursionLimit、backend 选型、工具白名单、env 变量。
- **三层选择指南**：要全 harness 用 Deep Agents；要轻量 harness 用 `create_agent`；agent 循环形状不对用 LangGraph。三层可组合，任意 `CompiledStateGraph` 能当 Deep Agent 的子代理。

---

### 全系列回顾

九篇笔记，从 harness 心智模型到生产部署，一条线走完：

| #   | 主题                  | 核心收获                                                  |
| --- | --------------------- | --------------------------------------------------------- |
| 01  | harness 心智模型      | Deep Agents = `create_agent` + middleware 栈，三层架构    |
| 02  | Middleware 架构与扩展 | 加 / 换 / 删 middleware，harness profile                  |
| 03  | 文件系统与沙箱后端    | BackendProtocol、node-vfs/Deno/Daytona，read/write/edit   |
| 04  | 规划与上下文管理      | todos 计划、SummarizationMiddleware、溢出兜底             |
| 05  | 子代理 Subagents      | task 工具、filterStateForSubagent、隔离上下文             |
| 06  | Skills 技能系统       | SKILL.md、frontmatter、按需加载                           |
| 07  | 记忆与人机协作        | memory/AGENTS.md、interruptOn 审批                        |
| 08  | 工具、MCP 与生产部署  | 自定义/MCP/shell 工具、ACP 多 agent 服务器、LangSmith 上生产 |

**一根主线贯穿全系列**：Deep Agents 没有魔法，底层就是你在 langgraph 手写的 agent 循环；它把长任务 agent 反复要写的胶水--文件系统、子代理、上下文管理、Skills、记忆、人机协作、工具接入、服务化、可观测--打包成**可插拔的 middleware 和可配置的 backend**，给了带默认值的现成实现，且每一块都能 override / replace。

> 类比收尾（呼应 01 篇）：LangGraph 是发动机，`create_agent` 是裸车，Deep Agents 是带导航、空调、自动驾驶的整车。这九篇教你怎么开走整车、怎么拆了重装、怎么把自制零件塞回去。现在，去建个 harness 跑起来吧。

系列收尾篇：[10 - 横向对比与选型指南](/deepagents/10-对比Claude与SpringAIAlibaba)，看 Deep Agents 与 Claude Code、Spring AI Alibaba 同台对比。

回到 [00 - 目录索引](/deepagents/00-目录索引) 看全系列地图，或跳到 [langgraph 系列](/langgraph/00-目录索引) / [langchainjs 系列](/langchainjs/00-目录索引) 补原理课。
