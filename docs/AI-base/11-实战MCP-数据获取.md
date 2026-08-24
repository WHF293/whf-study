# 第 11 章：实战 MCP--数据获取工具

## 本章概述

> 第 10 章我们徒手写了 JSON-RPC 报文，像用原始 XMLHttpRequest 发请求一样硬核。但真实项目里没人手写 XHR--大家用 axios。MCP 也一样：这一章我们换上官方 SDK `@modelcontextprotocol/sdk`，从零实现一个「查员工数据」的 MCP Server，让任何支持 MCP 的 AI 客户端都能查询你的私有数据。这是 MCP 生态里最典型、最高频的场景。

> 本章对应官网：<https://modelcontextprotocol.io/quickstart/server>

## 11.1 从裸协议到官方 SDK

第 10 章手写 JSON-RPC 版 server 的目的，是看清协议的「电线」长什么样。确认原理之后，就该换工具了--就像你理解了 HTTP 报文格式后，日常还是用 fetch/axios。

两者对比：

| 维度 | 手写 JSON-RPC（第 10 章） | 官方 SDK（本章起） |
| :--- | :--- | :--- |
| 协议处理 | 手动解析 `JSON.parse(stdin)` | SDK 自动处理 |
| 方法分发 | 手写 if/else 路由 | `server.tool()` 一行注册 |
| 参数校验 | 手写类型判断 | zod schema 声明式校验 |
| 版本协商 / initialize | 手写响应 | SDK 自动完成 |
| 错误格式 | 手拼 error 对象 | 抛错自动转标准错误响应 |
| 适合场景 | 学原理 | 写生产 |

一句话：**SDK 负责协议，你只负责业务。**

## 11.2 环境准备

新建项目并安装依赖：

```bash
mkdir employee-mcp && cd employee-mcp
npm init -y
npm install @modelcontextprotocol/sdk zod
```

两个包各司其职：

| 包 | 作用 | 前端类比 |
| :--- | :--- | :--- |
| `@modelcontextprotocol/sdk` | McpServer（服务端）与 Client（客户端）的实现 | express 之于 HTTP |
| `zod` | 用 schema 描述并校验工具参数 | React 表单的 yup/zod 校验 |

`.mjs` 后缀让 Node 直接走 ESM，无需任何配置，与本系列示例风格一致。

## 11.3 McpServer 高层 API：注册一个工具只需三步

高层 API 把「一个 MCP 工具」抽象成三件事：

```
server.tool(名字, 描述, 参数Schema, 处理函数)
                    │          │
                    │          └── zod 定义：模型据此「学会」怎么传参
                    └── 返回 { content: [{ type: 'text', text: '...' }] }
```

1. **注册**：`server.tool()` 一行完成--名字和描述会被发送给模型，模型靠它决定「什么时候该调这个工具」
2. **参数 Schema**：用 zod 声明每个参数的类型和含义，SDK 自动转成 JSON Schema 发给模型（还记得第 5 章的 Function Calling parameters 吗？一模一样的东西，SDK 替你生成）
3. **返回**：处理函数返回固定结构 `{ content: [{ type: 'text', text }] }`，`text` 就是模型「看到」的内容

对比第 10 章手写的 `tools/list` 响应、`tools/call` 分发--这三步把几十行样板代码全部吃掉了。

## 11.4 案例设计：一份本地员工数据

场景设定：你们公司有一份员工数据（真实项目中可能是数据库、内部 API），模型完全不知道这些信息。我们做两个工具：

| 工具 | 参数 | 作用 | 类比 |
| :--- | :--- | :--- | :--- |
| `list_employees` | `department`（可选） | 按部门筛选员工，不传返回全部 | 列表接口 `GET /employees?dept=` |
| `get_employee` | `id`（必填） | 查单个员工完整档案 | 详情接口 `GET /employees/:id` |

「列表 + 详情」是数据查询类工具的黄金组合：列表轻量（先让模型看到有什么），详情按需加载（避免一次性塞爆上下文）--和前端「列表页 + 详情页」的懒加载思路完全一致。

创建 `employees.json`：

```json
[
  {
    "id": 1,
    "name": "王铁柱",
    "department": "技术部",
    "title": "前端工程师",
    "email": "tiezhu@demo.dev",
    "skills": ["React", "TypeScript", "Vite"],
    "joinedAt": "2022-03-15"
  },
  {
    "id": 2,
    "name": "李梦琪",
    "department": "技术部",
    "title": "后端工程师",
    "email": "mengqi@demo.dev",
    "skills": ["Node.js", "PostgreSQL", "K8s"],
    "joinedAt": "2021-07-01"
  },
  {
    "id": 3,
    "name": "张子轩",
    "department": "技术部",
    "title": "算法工程师",
    "email": "zixuan@demo.dev",
    "skills": ["PyTorch", "LLM", "RAG"],
    "joinedAt": "2023-02-20"
  },
  {
    "id": 4,
    "name": "陈雨桐",
    "department": "产品部",
    "title": "产品经理",
    "email": "yutong@demo.dev",
    "skills": ["需求分析", "Axure", "数据分析"],
    "joinedAt": "2020-11-08"
  },
  {
    "id": 5,
    "name": "刘一诺",
    "department": "产品部",
    "title": "产品实习生",
    "email": "yinuo@demo.dev",
    "skills": ["竞品调研", "Figma"],
    "joinedAt": "2025-06-01"
  },
  {
    "id": 6,
    "name": "赵思远",
    "department": "设计部",
    "title": "UI 设计师",
    "email": "siyuan@demo.dev",
    "skills": ["Figma", "动效设计", "插画"],
    "joinedAt": "2022-09-12"
  }
]
```

## 11.5 完整实现：data-server.mjs

创建 `data-server.mjs`：

```javascript
// data-server.mjs -- 员工数据查询 MCP Server

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

// 1. 读取本地员工数据（真实项目中这里换成查数据库/内部 API）
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const employees = JSON.parse(
  readFileSync(path.join(__dirname, 'employees.json'), 'utf-8'),
);

// 2. 创建 server 实例：name/version 会在 initialize 握手时上报给客户端
const server = new McpServer({
  name: 'employee-data-server',
  version: '1.0.0',
});

// 3. 工具一：按部门筛选员工列表
server.tool(
  'list_employees',
  '按部门筛选员工列表，不传 department 返回全部员工。返回格式：[ID] 姓名 - 职位（部门）',
  {
    // zod schema：SDK 会自动转成 JSON Schema 发给模型
    department: z
      .string()
      .optional()
      .describe('部门名称，如：技术部、产品部、设计部'),
  },
  async ({ department }) => {
    // department 存在则过滤，否则全量返回
    const list = department
      ? employees.filter((e) => e.department === department)
      : employees;

    // 空结果也是有效回答：明确告诉模型「没有」，避免它瞎编
    if (list.length === 0) {
      return {
        content: [{ type: 'text', text: `未找到部门「${department}」的员工。现有部门：技术部、产品部、设计部` }],
      };
    }

    // 列表只给摘要信息，详情留给 get_employee（保护上下文窗口）
    const text = list
      .map((e) => `[${e.id}] ${e.name} - ${e.title}（${e.department}）`)
      .join('\n');
    return { content: [{ type: 'text', text }] };
  },
);

// 4. 工具二：按 ID 查单个员工详情
server.tool(
  'get_employee',
  '按员工 ID 查询单个员工的完整档案（技能、邮箱、入职时间等）',
  {
    id: z.number().int().describe('员工 ID，可先用 list_employees 查询'),
  },
  async ({ id }) => {
    const emp = employees.find((e) => e.id === id);

    if (!emp) {
      return {
        content: [{ type: 'text', text: `不存在 ID 为 ${id} 的员工，ID 范围：1 ~ ${employees.length}` }],
      };
    }

    // 详情给完整字段，格式化成模型好读的文本
    const text = [
      `姓名：${emp.name}`,
      `部门：${emp.department}`,
      `职位：${emp.title}`,
      `邮箱：${emp.email}`,
      `技能：${emp.skills.join('、')}`,
      `入职：${emp.joinedAt}`,
    ].join('\n');
    return { content: [{ type: 'text', text }] };
  },
);

// 5. 连接 stdio 传输层：从标准输入读请求，往标准输出写响应
const transport = new StdioServerTransport();
await server.connect(transport);
// 注意：这里不能用 console.log！stdout 是协议通道，混入日志会污染报文
```

第 5 步的 `StdioServerTransport` 值得单独说一句：MCP 的 stdio 模式下，客户端（如 Claude Desktop）会**把你的 server 作为子进程启动**，通过它的 stdin/stdout 通信。这就像第 10 章手写的版本--只是现在帧的读写、换行分隔、JSON 解析全由 SDK 包办。

## 11.6 启动测试：MCP Inspector

MCP Inspector 是官方提供的可视化调试客户端，相当于 MCP 世界的「Postman」：

```bash
npx @modelcontextprotocol/inspector node data-server.mjs
```

命令会做两件事：

1. 启动你的 server 作为子进程
2. 打开一个本地 Web 界面（默认 <http://localhost:6274>）

在界面上依次验证：

```
[Connect] -> 左侧出现 server 名 employee-data-server
[Tools]   -> 看到 list_employees 和 get_employee，参数 schema 已从 zod 生成
           -> 选中 list_employees，department 留空，点 Run Tool
           -> 返回 6 行员工摘要
           -> 填入「技术部」再跑一次 -> 只剩 3 行
           -> 选中 get_employee，id 填 1 -> 返回王铁柱完整档案
           -> id 填 99 -> 返回「不存在」的明确提示
```

第 14 章会把 server 接入 Claude Desktop 真正对话，届时你可以直接问「技术部都有谁？谁的技能里有 LLM？」，模型会自己决定先调 `list_employees` 还是直接 `get_employee`。

## 11.7 为什么数据查询是 MCP 最典型的场景

回头看第 1 章那张「LLM 不能做什么」的表：模型没有你的私有数据。而现实中几乎每家公司都有：

- 内部数据库 / ERP / CRM
- 团队文档、Confluence、飞书知识库
- 业务系统的实时状态（订单、库存、日志）

MCP 出现之前，让模型碰到这些数据只有两条路：把数据塞进 prompt（受上下文窗口限制，且泄露风险大），或者每个应用各写一套 Function Calling 接入（重复造轮子）。MCP 的价值用一个类比就能说清：

```
USB 之前：每个外设一种接口，键盘一个口、鼠标一个口、U盘一个口
USB 之后：统一接口，即插即用

Function Calling：每个 AI 应用各自实现一遍数据接入
MCP：写一次 server，所有支持 MCP 的客户端（Claude Desktop、
     Cursor、Cline……）即插即用
```

数据获取类工具是这个生态里最安全的起点：**只读、无副作用**--即使模型抽风乱调一百次 `list_employees`，数据也毫发无损。

## 常见陷阱与最佳实践

**陷阱一：在 server 里用 console.log 打日志**

> stdio 模式下 stdout 是 JSON-RPC 协议通道，`console.log` 的输出会混进协议报文，直接导致客户端解析失败。调试日志要写 stderr：`console.error(...)`。

**陷阱二：一次返回所有数据「省得模型多调几次」**

> 模型每调一次工具，结果都进入上下文窗口并按 token 计费。6 条员工数据无所谓，6000 条呢？列表给摘要、详情按需取，和前端「分页 + 详情接口」一个道理。

**陷阱三：工具描述随便写一句**

> 模型完全靠名字和描述决定何时调用、如何传参。`list_employees` 的描述里写明「不传 department 返回全部」，模型才知道这个参数可以省略。描述写得越精确，误调用越少。

**陷阱四：空结果返回空字符串**

> 返回空文本时模型会困惑，可能编造答案。明确返回「未找到部门 X 的员工」，并把有效选项（现有部门）告诉模型，它就能引导用户修正问题。

**最佳实践：**

- 工具粒度对齐用户的问题，而不是对齐数据库的表--用户问「会 LLM 的人有谁」，你要提供的是能回答这个问题的组合，而不是让模型自己 join
- 参数用 `.describe()` 写清取值含义，枚举值优先在描述里列出来
- 先用 Inspector 把每个工具跑通，再接入真实客户端（第 14 章）

## 速查表

| 概念 | 一句话解释 | 所在章节 |
| :--- | :--- | :--- |
| `@modelcontextprotocol/sdk` | MCP 官方 TypeScript SDK | 本章起 |
| `McpServer` | 高层服务端 API，屏蔽 JSON-RPC 细节 | 本章 |
| `server.tool()` | 注册工具：名字 + 描述 + zod schema + 处理函数 | 本章 |
| zod schema | 声明式参数校验，自动转 JSON Schema 给模型 | 本章 |
| `{ content: [{ type, text }] }` | 工具返回的标准结构，text 是模型看到的全部 | 本章 |
| `StdioServerTransport` | 标准输入输出传输层，客户端以子进程方式启动 server | 本章，第 10 章 |
| MCP Inspector | 官方可视化调试客户端，MCP 版 Postman | 本章，第 14 章展开 |
| 只读工具 | 无副作用的工具（查询类），MCP 生态最安全的起点 | 本章 |

## 小结

- 官方 SDK 用 `server.tool()` + zod + 固定返回结构，把第 10 章几十行协议代码压缩成几行业务代码
- 「列表 + 详情」是数据查询工具的黄金组合：列表给摘要保护上下文，详情按需加载
- 数据获取是 MCP 最典型的场景：模型没有你的私有数据，而 MCP 让你写一次 server、所有客户端即插即用
- stdio 模式下 stdout 属于协议，日志必须走 stderr

下一章：[第 12 章：实战 MCP--系统命令执行工具](12-实战MCP-系统命令执行.md) -- 数据查询只读无害，接下来这章要给模型真正的「执行权」：运行系统命令。这是最强大的工具，也是最危险的一章--我们会用白名单、危险模式检测、超时熔断、输出截断四道防线，把权限关进笼子。
