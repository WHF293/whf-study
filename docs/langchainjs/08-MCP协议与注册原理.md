# 08 - MCP 协议与注册原理

> 🔗 **想看底层原理？** 之前学过的 tool 是在**同一进程**里定义的 `function`（详见 [04 - 工具与 Agent](/langchainjs/04-工具与Agent)）。MCP（Model Context Protocol）把 tool **跨进程**做——一个独立的「MCP 服务器」跑工具，LLM 客户端通过网络协议调用。本章讲 MCP 的**协议原理、注册机制、调用时机**。
> - [node-llm/04 - 工具调用与Agent循环](/node-llm/04-工具调用与Agent循环)

## 本章概述

之前我们用的 `tool` 是个**本地 JS 函数**——导进 LangChain、绑到模型、调就行了。**但实际生产**经常需要：

- 工具是别的团队写的、跑在别的服务器上
- 工具是别的语言写的（Python、Rust）
- 工具要能热更新（不重启主程序）
- 多个客户端共享同一组工具

MCP（**Model Context Protocol**）就是为解决这个——**一个标准协议**，让 LLM 应用（client）**跨进程、跨语言**调用工具（server）。本章：

1. **协议基础**：JSON-RPC、stdio / HTTP / SSE 三种传输
2. **Client/Server 架构**：谁连谁、谁提供什么
3. **注册机制**：`list_tools` / `list_prompts` / `list_resources` 的元数据交换
4. **调用时机**：懒加载、缓存、call 转发
5. **与 LangGraph 的集成**：MCP tool 怎么变成 LangChain `StructuredTool`

## 一、MCP 是什么

### 1.1 一句话

**MCP = LLM 工具调用的「HTTP 协议」**。

| 类比 | 角色 | 协议 |
|------|------|------|
| HTTP | 客户端-服务器通信 | 浏览器 ↔ Web 服务器 |
| **MCP** | **LLM ↔ 工具** | **LLM 应用 ↔ 工具服务器** |

### 1.2 MCP 提供的能力

| 能力 | 解释 |
|------|------|
| **Tools** | 工具（可被 LLM 调用的函数）|
| **Prompts** | 提示词模板（服务器提供可复用的 prompt）|
| **Resources** | 资源（文件、数据库记录，LLM 可读的「数据」）|
| **Sampling** | 让服务器请求 LLM 完成子任务（双向）|

本章重点：**Tools**——和之前学的 tool 概念对齐。

### 1.3 架构图

```
┌─────────────────┐         ┌─────────────────┐
│   LLM 应用       │         │   MCP Server     │
│  (MCP Client)   │ ◀─────▶ │  (工具实现)      │
│                 │ JSON-RPC│                 │
│  - Claude Code  │  stdio  │  - 文件系统操作  │
│  - Cursor       │   /SSE  │  - Git 操作      │
│  - 自定义 Agent │   /HTTP │  - 数据库查询    │
└─────────────────┘         └─────────────────┘
        │                            │
        ▼                            ▼
   Claude/GPT                   任意语言/进程
   （LLM）                      （Python/JS/Rust）
```

## 二、三种传输方式

MCP 客户端和服务器之间有三种连接方式：

### 2.1 stdio

**最简单**——通过**进程标准输入输出**通信。

- 客户端启动一个**子进程**（服务器）
- 用 `stdin/stdout` 传 JSON-RPC 消息
- 适合：本地工具、单机部署

```
LLM 应用
   │
   ├── spawn subprocess "mcp-server-filesystem"
   │   │
   │   ├── stdin:  {"jsonrpc":"2.0","method":"tools/list","id":1}
   │   │
   │   ├── stdout: {"jsonrpc":"2.0","result":{"tools":[...]}, "id":1}
   │   │
   │   ├── stdin:  {"jsonrpc":"2.0","method":"tools/call","params":{...},"id":2}
   │   │
   │   └── stdout: {"jsonrpc":"2.0","result":{"content":[...]},"id":2}
```

### 2.2 HTTP + SSE（Streamable HTTP）

**远程调用**——通过 HTTP 和 Server-Sent Events 通信。

- 客户端 POST JSON-RPC 到服务器
- 服务器通过 SSE 流式返回结果
- 适合：跨机器、跨网络、远程工具

### 2.3 stdio vs HTTP

| 维度 | stdio | HTTP+SSE |
|------|-------|----------|
| 部署 | 同机 | 跨网络 |
| 性能 | 极快（无网络开销）| 有 HTTP 开销 |
| 多客户端 | 1 客户端对应 1 进程 | 多客户端共享 |
| 状态 | 进程内状态 | 需外部存储 |
| 适合 | 本地工具、个人助手 | 团队共享、远程工具 |

## 三、JSON-RPC 协议基础

MCP 用 **JSON-RPC 2.0**——一种轻量 RPC 协议。

### 3.1 请求格式

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "read_file",
    "arguments": { "path": "/etc/hosts" }
  }
}
```

### 3.2 响应格式

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": {
    "content": [
      { "type": "text", "text": "127.0.0.1 localhost\n..." }
    ]
  }
}
```

### 3.3 通知（无响应）

```json
{
  "jsonrpc": "2.0",
  "method": "notifications/initialized"
}
```

> 没有 `id` 字段 = 通知，服务器不返回响应。

## 四、注册机制：`list_tools` 元数据交换

**这是用户最关心的问题——MCP 是怎么「注册」和「调用时机」的。**

### 4.1 三个核心方法

| 方法 | 作用 | 时机 |
|------|------|------|
| `initialize` | 握手 | 连接时调一次 |
| `tools/list` | 列服务器提供的所有 tool | 客户端启动时（懒加载）|
| `tools/call` | 调用指定 tool | LLM 发起 tool_call 时 |

### 4.2 注册时序

```
[Client]                                  [Server]
   │                                          │
   │  1. initialize (握手)                    │
   ├─────────────────────────────────────────▶│
   │◀─────────────────────────────────────────┤
   │     result: { capabilities: {...} }      │
   │                                          │
   │  2. notifications/initialized            │
   ├─────────────────────────────────────────▶│
   │                                          │
   │  3. tools/list (问：你有啥工具？)        │
   ├─────────────────────────────────────────▶│
   │◀─────────────────────────────────────────┤
   │     result: { tools: [                   │
   │       {name:"read_file", desc:"...",      │
   │        inputSchema:{...}},                │
   │       {name:"write_file", ...},           │
   │       {name:"grep", ...}                  │
   │     ]}                                   │
   │                                          │
   │  4. (客户端把 tools 缓存到内存)          │
   │     注入到 LLM 的 tool 列表              │
   │                                          │
```

**关键点**：

- **元数据交换**：客户端不预定义 tool，**通过 `tools/list` 动态发现**
- **缓存**：客户端把 `tools/list` 结果缓存到内存，给 LLM 当 tool 列表
- **Schema 标准**：每个 tool 带 `inputSchema`（JSON Schema 格式），LLM 据此生成参数
- **懒加载**：只有 LLM 真正调 `tools/call` 时才发请求

### 4.3 `tools/list` 返回的结构

```json
{
  "tools": [
    {
      "name": "read_file",
      "description": "读取一个文件的内容",
      "inputSchema": {
        "type": "object",
        "properties": {
          "path": {
            "type": "string",
            "description": "文件绝对路径"
          },
          "encoding": {
            "type": "string",
            "enum": ["utf-8", "ascii"],
            "default": "utf-8"
          }
        },
        "required": ["path"]
      }
    }
  ]
}
```

> 这就是 LangChain `DynamicTool` / `StructuredTool` 的等价物——但**远程**版本。

## 五、调用时机：什么时候真发请求

### 5.1 三层调用链

```
LLM 返回 tool_call(name="read_file", args={...})
       │
       ▼
[LangChain Agent]
  1. 从 tool_call.name 找本地注册的 StructuredTool
  2. 调 tool.invoke(args)
       │
       ▼
[MCP Client 包装层]
  3. 把 invoke 转成 JSON-RPC: tools/call
  4. 通过 stdio/HTTP 发送到服务器
       │
       ▼
[MCP Server]
  5. 解析 JSON-RPC，分发到对应实现
  6. 执行工具逻辑
  7. 把结果包成 JSON-RPC response 返回
       │
       ▼
[返回 LangChain Agent]
  8. 收到结果，包装成 ToolMessage
  9. 再次调 LLM
```

### 5.2 调用时机细分

| 时机 | 行为 | 性能影响 |
|------|------|---------|
| **首次连接** | `initialize` + `tools/list` | 启动慢一次 |
| **LLM 调工具** | `tools/call`（真发请求）| **每次调用都网络往返** |
| **同一 tool 重复调** | 走缓存 schema，每次都发请求 | 缓存只加速 schema |
| **服务器列表变更** | 需重新 `tools/list`（或订阅 `notifications/tools/list_changed`）| 重新加载 |

> **关键**：MCP 工具的「注册」是**元数据缓存**（加速 LLM 决策），不是「调用缓存」。每次 LLM 真要调工具时，**客户端都要发一次 JSON-RPC 请求到服务器**。

### 5.3 性能开销

| 传输 | 每次调用额外开销 |
|------|---------------|
| stdio | 几毫秒（进程内 RPC）|
| HTTP+SSE（局域网）| 10-50ms |
| HTTP+SSE（公网）| 100-500ms |

> 如果 tool 调用本身就要 1-2 秒（数据库查询、API 调用），网络开销占比小。如果 tool 是「简单计算」，MCP 反而是负担——**这种场景用本地 tool 更好**。

## 六、实战：写一个 MCP Server

### 6.1 Python 端（用 `mcp` 库）

```python
# server.py
from mcp.server import Server
from mcp.server.stdio import stdio_server
from mcp.types import Tool, TextContent
import json

app = Server("my-tools")

@app.list_tools()
async def list_tools():
    return [
        Tool(
            name="add",
            description="两个数相加",
            inputSchema={
                "type": "object",
                "properties": {
                    "a": {"type": "number"},
                    "b": {"type": "number"},
                },
                "required": ["a", "b"],
            },
        ),
        Tool(
            name="get_weather",
            description="查询天气",
            inputSchema={
                "type": "object",
                "properties": {
                    "city": {"type": "string"},
                },
                "required": ["city"],
            },
        ),
    ]

@app.call_tool()
async def call_tool(name: str, arguments: dict):
    if name == "add":
        return [TextContent(type="text", text=str(arguments["a"] + arguments["b"]))]
    elif name == "get_weather":
        # 实际查天气 API
        return [TextContent(type="text", text=f"{arguments['city']} 晴 25°C")]
    raise ValueError(f"Unknown tool: {name}")

if __name__ == "__main__":
    asyncio.run(stdio_server(app))
```

### 6.2 JS 客户端（用 LangChain MCP 适配器）

::: code-group

```typescript
import { MultiServerMCPClient } from '@langchain/mcp-adapters';
import { ChatOpenAI } from '@langchain/openai';
import { createReactAgent } from '@langchain/langgraph/prebuilt';

// 1. 创建 MCP 客户端（连接多个服务器）
const mcpClient = new MultiServerMCPClient({
  filesystem: {
    command: 'python',
    args: ['./server.py'],
    transport: 'stdio',
  },
  // 可以同时连多个：
  // github: { url: 'http://localhost:3001', transport: 'http' },
});

// 2. 获取工具（这里触发 tools/list，注册元数据）
const tools = await mcpClient.getTools();
// tools = [StructuredTool(name='add', ...), StructuredTool(name='get_weather', ...)]

// 3. 和本地 tool 一样用
const model = new ChatOpenAI({ model: 'gpt-4o' }).bindTools(tools);
const agent = createReactAgent({ llm: model, tools });

const result = await agent.invoke({
  messages: [{ role: 'user', content: '北京今天多少度？' }],
});
```

```python
from langchain_mcp_adapters.client import MultiServerMCPClient
from langchain_openai import ChatOpenAI
from langgraph.prebuilt import create_react_agent

# 1. 创建 MCP 客户端
mcp_client = MultiServerMCPClient({
    'filesystem': {
        'command': 'python',
        'args': ['./server.py'],
        'transport': 'stdio',
    },
})

# 2. 获取工具（触发 tools/list）
tools = await mcp_client.get_tools()

# 3. 用
model = ChatOpenAI(model='gpt-4o').bind_tools(tools)
agent = create_react_agent(model, tools)

result = await agent.ainvoke({
    'messages': [{'role': 'user', 'content': '北京今天多少度？'}]
})
```

:::

## 七、注册时机的高级话题

### 7.1 启动时注册 vs 懒注册

| 模式 | 行为 | 适合 |
|------|------|------|
| **启动时全部注册** | 启动时 `getTools()` 一次 | 工具数少（<20）、启动慢点无所谓 |
| **懒注册** | 第一次 invoke 时才 `getTools()` | 工具多、想加快启动 |
| **按需注册** | 按用户/任务类型加载不同服务器 | 多租户 |

::: code-group

```typescript
// 懒注册模式
let _tools: StructuredTool[] | null = null;
const getToolsLazy = async () => {
  if (!_tools) {
    _tools = await mcpClient.getTools();
  }
  return _tools;
};

// 按需注册模式
const mcpClient = new MultiServerMCPClient({
  // 根据用户角色动态加
});

async function setupForUser(role) {
  if (role === 'developer') {
    mcpClient.connect('filesystem', { command: 'python', args: ['./fs.py'], transport: 'stdio' });
    mcpClient.connect('github', { url: 'http://localhost:3001', transport: 'http' });
  } else if (role === 'analyst') {
    mcpClient.connect('database', { url: 'http://localhost:3002', transport: 'http' });
  }
  await mcpClient.initialize();
  return mcpClient.getTools();
}
```

```python
_tools = None
async def get_tools_lazy():
    global _tools
    if _tools is None:
        _tools = await mcp_client.get_tools()
    return _tools

# 按需注册
async def setup_for_user(role):
    if role == 'developer':
        await mcp_client.connect('filesystem', command='python', args=['./fs.py'], transport='stdio')
    elif role == 'analyst':
        await mcp_client.connect('database', url='http://localhost:3002', transport='http')
    return mcp_client.get_tools()
```

:::

### 7.2 工具变更：服务器推送

MCP 支持**服务器主动通知**工具列表变化：

```json
{
  "jsonrpc": "2.0",
  "method": "notifications/tools/list_changed"
}
```

客户端收到后应**重新 `tools/list`**。LangChain MCP 适配器通常支持自动重新加载。

### 7.3 客户端订阅：双向通信

MCP 还支持服务器**反向调用 LLM**（sampling）——服务器可以要求客户端帮它调 LLM 完成子任务。**高级用法**，适合复杂多步工具。

## 八、MCP vs 本地 Tool

| 维度 | 本地 Tool | MCP Tool |
|------|----------|----------|
| 定义位置 | 同一进程 | 跨进程（可能跨机器）|
| 性能 | 极快（直接调用）| 有网络/进程开销 |
| 多语言 | 必须 JS/TS | 任意语言 |
| 热更新 | 需重启 | 重新 `tools/list` 即可 |
| 多客户端 | 每客户端一份定义 | 服务器共享 |
| 安全边界 | 不明显 | 进程隔离（沙箱友好）|
| 调试 | 简单 | 需调试两端 |
| 适合 | 应用核心工具 | 通用工具、第三方工具 |

### 8.1 什么时候用 MCP

**适合 MCP**：

- 工具要**给多个应用共享**（团队、公司级）
- 工具用别的语言写（Python ML 工具、Rust 高性能工具）
- 工具**危险**，需要进程隔离（数据库操作、文件删除）
- 工具**经常更新**，不想每次重启主程序

**不适合 MCP**：

- 工具是**简单计算**（MCP 开销 > 工具本身耗时）
- 工具**只用一次**，没必要抽成服务
- **强延迟敏感**（毫秒级响应）
- 团队规模小，自己写本地 tool 更快

## 九、LangGraph 与 MCP 的集成

### 9.1 MCP 工具当普通 Tool 用

`mcpClient.getTools()` 返回的就是 LangChain `StructuredTool` 数组——**完全和本地 tool 等价**：

::: code-group

```typescript
const mcpTools = await mcpClient.getTools();
const localTools = [myLocalTool, anotherLocalTool];
const allTools = [...mcpTools, ...localTools];

// 1. 直接给 createReactAgent
const agent = createReactAgent({ llm: model, tools: allTools });

// 2. 或在 LangGraph 图里用
const toolNode = new ToolNode(allTools);
const graph = new StateGraph(MessagesAnnotation)
  .addNode('agent', agentNode)
  .addNode('tools', toolNode)
  .addEdge(START, 'agent')
  .addConditionalEdges('agent', shouldUseTool, ['tools', END])
  .addEdge('tools', 'agent')
  .compile();
```

```python
mcp_tools = await mcp_client.get_tools()
local_tools = [my_local_tool, another_local_tool]
all_tools = mcp_tools + local_tools

# 直接给 create_react_agent
agent = create_react_agent(model, all_tools)

# 或 LangGraph 图
tool_node = ToolNode(all_tools)
graph = (
    StateGraph(MessagesAnnotation)
    .add_node('agent', agent_node)
    .add_node('tools', tool_node)
    .add_edge(START, 'agent')
    .add_conditional_edges('agent', should_use_tool, ['tools', END])
    .add_edge('tools', 'agent')
    .compile()
)
```

:::

### 9.2 错误处理：MCP 服务器挂了

MCP 服务器**可能挂掉**——做好 fallback：

::: code-group

```typescript
const tools = await mcpClient.getTools().catch(e => {
  console.error('MCP server failed:', e);
  return [];  // fallback：返回空工具列表
});

const allTools = [...tools, ...localTools];
```

```python
try:
    tools = await mcp_client.get_tools()
except Exception as e:
    print(f'MCP server failed: {e}')
    tools = []

all_tools = tools + local_tools
```

:::

### 9.3 工具版本管理

MCP 服务器可能**升级**——返回的工具 schema 可能变。生产环境：

- **固定 MCP 服务器版本**（`server v1.2.3`）
- **不要用浮动的 `latest`**
- 升级时**先灰度**

## 十、MCP 生态

### 10.1 常见 MCP 服务器

| 服务器 | 提供什么 | 链接 |
|--------|---------|------|
| **@modelcontextprotocol/server-filesystem** | 文件读写、搜索 | npm |
| **@modelcontextprotocol/server-github** | GitHub API（issue、PR）| npm |
| **@modelcontextprotocol/server-postgres** | PostgreSQL 查询 | npm |
| **@modelcontextprotocol/server-git** | git 命令 | npm |
| **@modelcontextprotocol/server-puppeteer** | 浏览器自动化 | npm |
| **@modelcontextprotocol/server-slack** | Slack 操作 | npm |

### 10.2 支持 MCP 的客户端

- Claude Desktop
- Cursor
- Continue.dev
- 自定义应用（用 LangChain MCP 适配器）

## 速查表

| 任务 | 实现 |
|------|------|
| 启动 stdio MCP 客户端 | `MultiServerMCPClient({ name: { command, args, transport: 'stdio' } })` |
| 启动 HTTP MCP 客户端 | `MultiServerMCPClient({ name: { url, transport: 'http' } })` |
| 拿工具（触发注册）| `await client.getTools()` |
| 关闭连接 | `await client.close()` |
| 工具列表变化 | 订阅 `notifications/tools/list_changed` |
| LLM 调 MCP 工具 | `tools/call` JSON-RPC，客户端自动转发 |

## 常见陷阱

- **❌ 把 MCP 当万能解药**：简单计算别用 MCP，性能差。
- **❌ 工具版本不固定**：服务器升级导致 schema 变，客户端崩。
- **❌ 启动时连所有 MCP 服务器**：启动慢，按需连。
- **❌ MCP 服务器挂了没 fallback**：必须 catch 错误，至少能跑（工具少几个）。
- **❌ 安全边界没设**：MCP 工具能访问文件系统、数据库——别给不可信来源开放。
- **❌ 调试只看客户端**：MCP 问题**两端都可能**——客户端配错、服务器实现错、网络问题。
- **❌ `getTools()` 频繁调**：每次都触发 `tools/list`，缓存起来。

## 与原生实现对比

| 概念 | node-llm 手写 | LangChain MCP |
|------|---------------|---------------|
| 工具定义 | `function` | 远程 MCP 服务器 |
| 工具注册 | 启动时 import | 运行时 `tools/list` |
| 工具调用 | 直接 `await` | JSON-RPC 转发 |
| 跨进程 | 不可 | 原生支持 |
| 跨语言 | 不可 | 任意语言 |
| 热更新 | 不可 | 服务器独立更新 |
| 性能 | 最快 | 有网络开销 |

## 小结

- **MCP = LLM 工具的「HTTP 协议」**：标准化、跨进程、跨语言。
- **三种传输**：stdio（同机）、HTTP+SSE（远程）、Streamable HTTP（HTTP 演进版）。
- **注册机制 = `tools/list` 元数据交换**：客户端启动时问服务器「你有啥」，服务器返回 schema，客户端缓存给 LLM。
- **调用时机**：LLM 真要调时，客户端发 `tools/call` JSON-RPC，服务器执行并返回结果。
- **何时用 MCP**：工具要共享、跨语言、需要进程隔离、热更新。
- **何时不用 MCP**：简单工具、延迟敏感、自己人开发。
- **LangChain MCP 适配器**让 MCP 工具**完全等价本地 tool**——`getTools()` 之后就是普通 `StructuredTool` 数组。

下一篇讲 Skills 渐进式披露——另一种「按需加载」思路，详见 [09 - Skills 渐进式披露原理](/langchainjs/09-Skills渐进式披露原理)。
