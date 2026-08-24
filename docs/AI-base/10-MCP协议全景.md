# 第 10 章：MCP 协议全景

## 本章概述

> 第 7～9 章你的 Agent 每加一个工具，都要改一遍代码、改一遍 tools 定义、重新部署。更糟的是：Claude Desktop、Cursor、你自己的应用……每个 AI 应用都得为每个工具各写一份集成。全行业一起重复造轮子，直到 MCP 出现--它之于 AI 工具，就像 HTTP 之于浏览器与服务器。本章讲清 MCP 的架构与协议本质，最后**不用 SDK 手写一个最小 MCP Server**，让你亲眼确认：MCP 没有魔法，就是「按 JSON-RPC 格式读写标准输入输出」。

> 本章对应官网：
> - MCP 官网：<https://modelcontextprotocol.io>
> - 入门指南：<https://modelcontextprotocol.io/docs/getting-started/intro>

## 10.1 为什么需要 MCP：N × M 问题

没有统一协议时的世界长这样。假设有 3 个 AI 应用、4 个工具提供方：

```
         工具A(天气)  工具B(数据库)  工具C(搜索)  工具D(文件)
Claude      集成1        集成2         集成3       集成4
Cursor      集成5        集成6         集成7       集成8
你的Agent   集成9        集成10        集成11      集成12
```

**N 个应用 × M 个工具 = N × M 份集成代码**，且每个应用的接入方式还不一样。3 × 4 = 12 份勉强管得过来，行业里是 50 应用 × 200 工具 = 10000 份。

MCP（Model Context Protocol，模型上下文协议）把星型依赖改成总线型：**工具方只需实现一次 MCP Server，应用方只需实现一次 MCP Client**：

```
              ┌──────────────────┐
              │   MCP 协议（总线）  │
              └──────────────────┘
                 ▲      ▲      ▲
        ┌────────┘      │      └────────┐
   Claude Desktop   Cursor 应用    你的 Agent     ← N 个 Host，各写 1 份 Client
        │              │              │
        └──────────────┼──────────────┘
                       │
          ┌────────────┼────────────┐
          ▼            ▼            ▼
      天气 Server   数据库 Server   搜索 Server  ← M 个 Server，各写 1 份
```

成本从 **N × M 降到 N + M**，这就是 MCP 的全部商业逻辑。

前端类比：浏览器和 Web 服务器从来不需要「为每个网站写一个浏览器插件」--因为有 HTTP 这个标准协议。**MCP 之于 AI 工具生态，就是 HTTP 之于 Web**；更流行的说法是，MCP 是 AI 的 **USB-C 接口**--外设（工具）造好插上就能用，主机（AI 应用）有一个口就能插所有外设。MCP 由 Anthropic 于 2024 年 11 月开源发布，现已是行业事实标准，OpenAI、Google 等均已支持。

## 10.2 架构三层：Host、Client、Server

| 角色 | 是什么 | 前端类比 | 例子 |
| :--- | :--- | :--- | :--- |
| **Host** | AI 应用本体，面向用户，内置 LLM | 浏览器 | Claude Desktop、Cursor、VS Code(Copilot) |
| **Client** | Host 内部与**某一个** Server 的连接封装，负责协议编解码 | 浏览器里的网络栈（fetch/XHR） | Host 接 3 个 Server 就有 3 个 Client 实例 |
| **Server** | 独立进程，通过标准协议暴露工具/数据 | Web 服务器 | 一个查天气的进程、一个查数据库的进程 |

容易混淆的点：**Client 不是「用户用的客户端」**，它是 Host 里的一个内部组件。一个 Host 进程里跑着多个 Client，每个 Client 管「与一个 Server 的一条连接」：

```
┌─────────── Claude Desktop（Host 进程）───────────┐
│                                                   │
│   ┌────────┐   ┌────────┐   ┌────────┐            │
│   │Client 1│   │Client 2│   │Client 3│   ← 每接一个 Server 一个 Client
│   └───┬────┘   └───┬────┘   └───┬────┘            │
└───────┼────────────┼────────────┼─────────────────┘
        │ stdio      │ stdio      │ HTTP
        ▼            ▼            ▼
   天气Server    文件Server    搜索Server        ← 各自独立进程
   (本地子进程)  (本地子进程)  (远程服务器)
```

为什么要分出独立的 Server 进程？--**隔离与复用**。工具崩了不连累 Host；权限可以按进程授予（文件 Server 只给它一个目录的读权限）；同一个天气 Server 能被所有支持 MCP 的 Host 复用。

## 10.3 传输方式：stdio 与 Streamable HTTP

Client 和 Server 之间怎么传消息？MCP 定义了两种标准传输：

| 传输方式 | 通信通道 | 适用场景 | 类比 |
| :--- | :--- | :--- | :--- |
| **stdio** | Server 作为 Host 的**本地子进程**，读写标准输入/输出 | 本地工具（操作文件、跑命令） | 父子进程管道 |
| **Streamable HTTP** | HTTP POST（+ 可选 SSE 流） | 远程/多用户共享的 Server | 普通的 Web API |

stdio 的规则简单到惊人：

- Host 把 Server 作为子进程拉起来（比如 `node weather-server.mjs`）
- Host 往 Server 的 **stdin** 写 JSON-RPC 消息，Server 往 **stdout** 写响应
- 每条消息一行（换行分隔），UTF-8 编码；`stderr` 留给日志（不污染协议通道）

注意：stdout 是协议专用通道，**千万别往里 `console.log` 调试信息**--一行乱入的日志就能让 Client 的 JSON 解析失败。调试信息全部走 `console.error`（stderr），这是新手写 MCP Server 的头号坑。

Streamable HTTP 则是给远程 Server 用的：Client 向 Server 的 HTTP 端点 POST JSON-RPC 消息，Server 可同步返回或以 SSE 流式返回，适合团队共享的内部工具服务。

## 10.4 协议本质：JSON-RPC 2.0

剥掉所有包装，MCP 的消息格式就是 **JSON-RPC 2.0**--一个只有四个字段的老牌轻量协议。一条真实的 `tools/call` 请求长这样：

```json
// Host -> Server（写进 Server 的 stdin）
{
  "jsonrpc": "2.0",
  "id": 3,
  "method": "tools/call",
  "params": {
    "name": "get_weather",
    "arguments": { "city": "北京市" }
  }
}
```

```json
// Server -> Host（写进 stdout）
{
  "jsonrpc": "2.0",
  "id": 3,
  "result": {
    "content": [
      { "type": "text", "text": "26度，晴" }
    ]
  }
}
```

JSON-RPC 2.0 的字段规则一表看全：

| 字段 | 请求 | 响应 | 说明 |
| :--- | :--- | :--- | :--- |
| `jsonrpc` | 必填 | 必填 | 固定 `"2.0"` |
| `id` | 必填 | 必填（同值） | 数字或字符串，用于配对请求与响应 |
| `method` | 必填 | 无 | 要调用的方法，如 `tools/list` |
| `params` | 可选 | 无 | 方法参数对象 |
| `result` | 无 | 二选一 | 成功结果 |
| `error` | 无 | 二选一 | `{ code, message }`，如方法不存在用 code `-32601` |

两个特殊规则：**没有 `id` 的消息是「通知」（notification），无需也无法响应**，比如客户端发来的 `notifications/initialized`；**`result` 与 `error` 互斥且必有其一**（对应同一个 `id` 的请求）。

眼熟吗？`{ id, method, params }` 配 `{ id, result }`，这就是跨进程版的函数调用序列化。你在第 7 章写的 Function Calling 是「模型 ↔ 你的代码」之间的调用协议，MCP 把同样的模式标准化到了「你的代码 ↔ 工具进程」之间。

## 10.5 生命周期：握手、发现、调用

一次完整的 Client-Server 交互分三个阶段：

```
阶段一：initialize 握手
Client                          Server
  │ ── initialize（协议版本、能力声明）──▶ │
  │ ◀── result（协议版本、能力、serverInfo）│
  │ ── notifications/initialized（通知）─▶ │   ← 通知，无需响应
  │                                        │
阶段二：发现工具
  │ ── tools/list ──────────────────────▶ │
  │ ◀── result（工具清单：名字/描述/schema）│   ← 对应 Function Calling 的 tools 定义
  │                                        │
阶段三：调用工具（Host 把工具清单交给 LLM，
  │  LLM 决定调用后由 Client 发起）
  │ ── tools/call {name, arguments} ────▶ │
  │ ◀── result {content: [...]}           │   ← 对应你执行工具函数并返回结果
```

对照第 7～9 章的知识点：

| MCP 阶段 | 你已学过的对应物 |
| :--- | :--- |
| `initialize` 握手 | 无对应（HTTP 版的 TCP 三次挥手，协商版本和能力） |
| `tools/list` 发现 | 请求体里的 `tools` 数组（工具的 JSON Schema 定义） |
| `tools/call` 调用 | 你的 `toolImpls[name](args)` + `role:'tool'` 回传 |

所以 MCP 做的事：把「工具定义 + 工具执行」从你的应用代码里抽出来，放进一个独立进程，用标准协议连接。**Host 侧的 Agent Loop（第 8 章）一行都不用改**--只是「执行工具」这一步从本地函数调用变成了跨进程 JSON-RPC。

## 10.6 三大原语：tools、resources、prompts

MCP Server 能提供三种东西，叫「原语（primitives）」：

| 原语 | 是什么 | 谁控制执行 | Function Calling 对应物 | 例子 |
| :--- | :--- | :--- | :--- | :--- |
| **tools** | 可执行函数，有副作用 | **模型决定调用**，代码执行 | 完全对应 `tools` 数组 | 查天气、发邮件、执行命令 |
| **resources** | 只读数据源，无副作用 | **应用（用户）决定加载** | 无直接对应 | 文件内容、数据库表结构、日志 |
| **prompts** | 预设提示词模板 | **用户主动触发**（如斜杠命令） | 无直接对应 | `/code-review` 展开成一段完整评审提示词 |

三者的分界线是**控制权归谁**：

- tools 的控制权在**模型**--它根据用户意图自主决定何时调用（这就是第 5 章讲的 Tool 使用模式）
- resources 的控制权在**应用**--模型只能「看到」被加载进上下文的资源，不能自己去拉
- prompts 的控制权在**用户**--像斜杠命令一样显式选择展开

三个原语也对应三个方法组：`tools/list` + `tools/call`、`resources/list` + `resources/read`、`prompts/list` + `prompts/get`。本章手写 Server 只实现 tools（最核心、最常用的一组），11～14 章实战继续深入。

## 10.7 手写最小 MCP Server：10-mcp-from-scratch.mjs

不用任何 SDK（官方 `@modelcontextprotocol/sdk` 下章再用），纯 Node 实现，约 130 行。保存为 `10-mcp-from-scratch.mjs`：

```javascript
// 10-mcp-from-scratch.mjs -- 零依赖手写 MCP Server
// 揭示 MCP 的本质：按 JSON-RPC 格式读写标准输入输出
// 运行：node 10-mcp-from-scratch.mjs（由 MCP Host 作为子进程拉起，或管道喂消息测试）

import { createInterface } from 'node:readline';

// ── 工具实现（和第 8 章的本地工具一模一样）──────────────────

const weatherDb = { 北京市: '26度，晴', 上海市: '31度，多云' };

const toolImpls = {
  get_weather: ({ city }) => weatherDb[city] ?? `暂无 ${city} 的天气数据`,
  calculate: ({ expression }) => {
    if (!/^[\d+\-*/().\s]+$/.test(expression)) {
      throw new Error('表达式不合法，只支持数字和加减乘除括号');
    }
    return String(Function(`"use strict"; return (${expression})`)());
  },
};

// tools/list 返回的工具清单（就是 Function Calling 的 tools 数组换了个位置放）
const TOOL_LIST = [
  {
    name: 'get_weather',
    description: '查询指定城市的实时天气',
    inputSchema: {
      type: 'object',
      properties: { city: { type: 'string', description: '完整城市名，如"北京市"' } },
      required: ['city'],
    },
  },
  {
    name: 'calculate',
    description: '计算算术表达式的值，支持加减乘除和括号',
    inputSchema: {
      type: 'object',
      properties: { expression: { type: 'string', description: '算术表达式，如 "26 - 20"' } },
      required: ['expression'],
    },
  },
];

// ── JSON-RPC 响应工具函数 ──────────────────────────────────

/** 往 stdout 写一条 JSON-RPC 消息（一行一条，换行分隔） */
function reply(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

/** 成功响应：回传与请求相同的 id */
function ok(id, result) {
  reply({ jsonrpc: '2.0', id, result });
}

/** 错误响应：JSON-RPC 标准错误码 */
function fail(id, code, message) {
  reply({ jsonrpc: '2.0', id, error: { code, message } });
}

// ── 方法路由：MCP 协议的三个核心方法 ────────────────────────

/**
 * 处理一条 JSON-RPC 请求并返回响应
 * @param {object} req 解析出的请求对象
 */
function handleRequest(req) {
  switch (req.method) {
    // 阶段一：initialize 握手——协商协议版本、声明能力
    case 'initialize':
      ok(req.id, {
        // 回显客户端请求的协议版本（保持兼容的标准做法）
        protocolVersion: req.params?.protocolVersion ?? '2025-06-18',
        capabilities: { tools: {} }, // 声明：本 Server 提供工具能力
        serverInfo: { name: 'minimal-weather-server', version: '1.0.0' },
      });
      break;

    // 阶段二：tools/list——把工具清单交给 Host（Host 再交给 LLM）
    case 'tools/list':
      ok(req.id, { tools: TOOL_LIST });
      break;

    // 阶段三：tools/call——执行工具，返回 content 数组
    case 'tools/call': {
      const { name, arguments: args } = req.params ?? {};
      const fn = toolImpls[name];
      if (!fn) {
        // 工具不存在：isError 标记让 Host 知道这是业务错误（可回传给模型自我修正）
        ok(req.id, { content: [{ type: 'text', text: `未知工具: ${name}` }], isError: true });
        break;
      }
      try {
        const result = fn(args ?? {});
        ok(req.id, { content: [{ type: 'text', text: String(result) }] });
      } catch (err) {
        // 执行报错：不崩进程，错误同样作为 content 返回（第 9 章的心法）
        ok(req.id, { content: [{ type: 'text', text: `工具执行失败: ${err.message}` }], isError: true });
      }
      break;
    }

    default:
      // 方法不存在：JSON-RPC 标准错误码 -32601
      fail(req.id, -32601, `Method not found: ${req.method}`);
  }
}

// ── stdin 监听：MCP stdio 传输的核心 ────────────────────────

// 逐行读取 stdin（每行一条 JSON-RPC 消息）
const rl = createInterface({ input: process.stdin });

rl.on('line', (line) => {
  const text = line.trim();
  if (!text) return;

  // 非法 JSON：回 JSON-RPC 解析错误（code -32700）
  let req;
  try {
    req = JSON.parse(text);
  } catch {
    fail(null, -32700, 'Parse error');
    return;
  }

  // 没有 id 的是「通知」，按协议不响应（如 notifications/initialized）
  if (req.id === undefined) {
    process.stderr.write(`[通知] ${req.method}（无需响应）\n`); // 日志走 stderr！
    return;
  }

  handleRequest(req);
});

// 调试日志一律走 stderr，stdout 是协议专用通道
process.stderr.write('MCP Server 已启动，等待 stdin 消息...\n');
```

先不接任何 Host，用管道手动喂消息验证（PowerShell 用 `Write-Output ... | node ...`，Git Bash 如下）：

```bash
# 一条命令模拟完整握手 -> 发现 -> 调用
echo '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"test","version":"1.0"}}}
{"jsonrpc":"2.0","id":2,"method":"tools/list"}
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"get_weather","arguments":{"city":"北京市"}}}' \
  | node 10-mcp-from-scratch.mjs
```

输出（stdout 的三行响应，stderr 的日志会混在终端里但协议层互不干扰）：

```json
{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-06-18","capabilities":{"tools":{}},"serverInfo":{"name":"minimal-weather-server","version":"1.0.0"}}}
{"jsonrpc":"2.0","id":2,"result":{"tools":[{"name":"get_weather","description":"查询指定城市的实时天气","inputSchema":{...}},...]}}
{"jsonrpc":"2.0","id":3,"result":{"content":[{"type":"text","text":"26度，晴"}]}}
```

看，**没有 SDK、没有魔法、没有神秘框架**。MCP Server 的本质：一个监听 stdin、按 JSON-RPC 2.0 路由三个方法（`initialize` / `tools/list` / `tools/call`）、往 stdout 写响应的普通 Node 程序。官方 SDK 帮你做的只是：方法路由注册、类型定义、传输层封装（stdio / HTTP 双实现）、会话管理--全是工程包装，协议本身就这么大点事。

要接入 Claude Desktop，只需在其配置文件（`claude_desktop_config.json`）里把 Server 注册为子进程命令（`"command": "node", "args": [".../10-mcp-from-scratch.mjs"]`），重启后它就会拉起你的 Server、完成握手、拿到工具清单，模型即可调用 `get_weather`。完整集成与调试流程见第 14 章。

## 常见陷阱与最佳实践

**陷阱一：往 stdout 打调试日志**

> stdout 是协议专用通道，一行 `console.log('调试')` 会让 Client 的 JSON 解析直接失败，连接崩掉。所有日志走 `console.error`（stderr），或用日志文件。

**陷阱二：把「通知」当请求响应**

> `notifications/initialized` 这类消息没有 `id`，按 JSON-RPC 规范**不需要响应**。给它回了响应，Client 可能解析异常。判断标准：有 `id` 才响应。

**陷阱三：以为 MCP 取代了 Function Calling**

> MCP 不是 Function Calling 的替代品，是它的「外置标准化」。Host 内部依然跑着第 7～9 章那套 tools 定义 + Agent Loop，只是执行工具的一步改成了「Client 向 Server 发 tools/call」。两层协议是叠加关系。

**最佳实践：**

- 先用管道手动喂 JSON-RPC 消息测试 Server（如 10.7 的 echo 命令），再接 Host 调试--排除环境噪音
- 工具的 `inputSchema` 写法和 Function Calling 的 `parameters` 完全同构，第 5 章的 description 写作技巧这里原样适用
- initialize 响应里回显客户端请求的 `protocolVersion`，写死旧版本可能导致新客户端协商失败断连
- 教学阶段手写协议层看清本质；生产项目直接用官方 SDK（`@modelcontextprotocol/sdk`），附赠类型与 Inspector；远程多用户场景用 Streamable HTTP 并加鉴权

## 速查表

```
概念               一句话解释
──────────────────────────────────────────────────────────────
MCP                模型上下文协议：AI 工具的标准化连接层（AI 界的 HTTP / USB-C）
N×M 问题           无协议时每个应用 × 每个工具各写一份集成；MCP 降为 N+M
Host               AI 应用本体（Claude Desktop、Cursor）
Client             Host 内与某一个 Server 的连接（一 Server 一 Client）
Server             独立进程，暴露 tools/resources/prompts
stdio 传输         Server 作为本地子进程，stdin/stdout 传 JSON-RPC（换行分隔）
Streamable HTTP    远程 Server 的 HTTP 传输（POST + 可选 SSE）
JSON-RPC 2.0       {jsonrpc,id,method,params} 请求 + {jsonrpc,id,result|error} 响应
initialize         握手：协商协议版本、声明能力（响应里回显客户端的 protocolVersion）
tools/list         发现：返回工具清单（name/description/inputSchema）
tools/call         调用：传 name + arguments，返回 content 数组
tools              可执行函数，模型决定调用（对应 Function Calling）
resources          只读数据源，应用决定加载
prompts            提示词模板，用户主动触发
```

## 小结

- MCP 解决 N × M 集成爆炸：工具方写一次 Server，应用方写一次 Client，成本降为 N + M
- 架构三层：Host（AI 应用）内的多个 Client，各自连一个独立进程的 Server
- 协议本质是 JSON-RPC 2.0，生命周期就三步：initialize 握手 -> tools/list 发现 -> tools/call 调用
- 三大原语按控制权划分：tools 归模型、resources 归应用、prompts 归用户
- 手写 100 行验证了：MCP Server = 读 stdin + 路由三个方法 + 写 stdout，没有魔法

协议看穿了，接下来上真家伙--用官方 SDK 从零写一个查数据的 MCP Server。下一章：[第 11 章：实战 MCP--数据获取工具](11-实战MCP-数据获取.md)。
