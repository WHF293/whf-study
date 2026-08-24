# 第 14 章：实战 MCP--集成与调试

## 本章概述

> 你的 MCP Server 在终端里跑起来了，工具调用也返回了正确结果--但这只是「能跑」。真正的里程碑是：打开 Claude Code，随口说一句「帮我搜一下 xxx」，AI 自己调用了你的 search-server。本章讲完「写好的 server 怎么被真实 AI 应用使用」--图形化测试、接入 Claude Code / Claude Desktop、以及那个让无数人半夜排查的经典大坑：日志写错通道导致协议崩溃。

> 本章对应官网：
> - MCP Inspector：<https://modelcontextprotocol.io/docs/tools/inspector>
> - Claude Code MCP：<https://code.claude.com/docs/en/mcp>

## 14.1 集成全景：三个消费方，一条 stdio

第 11～13 章我们写了三个 MCP Server，它们都通过 **stdio 传输**（标准输入/输出）对外提供服务。谁去连它们？三个消费方：

```
                 ┌─────────────────────────┐
                 │  你的三个 MCP Server     │
                 │  data-server.mjs        │
                 │  shell-server.mjs       │
                 │  search-server.mjs      │
                 └───────────┬─────────────┘
                             │ stdio（JSON-RPC over stdin/stdout）
         ┌───────────────────┼───────────────────┐
         ▼                   ▼                   ▼
   MCP Inspector        Claude Code         Claude Desktop
   （图形化测试台）      （命令行 Agent）      （桌面聊天应用）
   开发期用             日常开发用            演示/尝鲜用
```

用前端的方式类比：MCP Server 是你写的「后端服务」，三个消费方是三种「客户端」--先在 Inspector（Postman）里调通，再接进真实产品（Claude Code / Claude Desktop）。

> ⚠️ 同一个 stdio server 同时只能被一个客户端连接。Inspector 测试时请先关掉 Claude Code 里对该 server 的会话（或反过来），否则可能出现抢占输入流的现象。

## 14.2 MCP Inspector：先在「Postman」里调通

### 14.2.1 启动

```bash
# Windows 用户在 Git Bash / PowerShell 中运行
npx @modelcontextprotocol/inspector node employee-mcp/data-server.mjs
```

命令分两段看：`npx @modelcontextprotocol/inspector` 是测试工具本身，`node employee-mcp/data-server.mjs` 是**传给它的启动命令**--Inspector 会替你拉起 server 进程，然后作为 MCP Client 与之通信。

启动后终端会输出：

```
🔗 Opening inspector with proxy server URL: http://localhost:6274?proxyToken=xxx
```

浏览器自动打开（默认 `http://localhost:6274`）。Inspector 实际上起了两个端口：

| 端口 | 角色 |
| :--- | :--- |
| 6274 | 前端界面（你在浏览器里操作的页面） |
| 6277 | 代理服务器（真正连你的 server，页面通过它转发） |

### 14.2.2 四步走完一遍完整测试

1. **连接**：左侧「Connection Settings」面板已经预填了 `command: node`、`args: employee-mcp/data-server.mjs`，点 **Connect**，状态变绿即握手成功（initialize 请求已通过）
2. **看工具列表**：顶部切到 **Tools** 标签，点 **List Tools**--你第 11 章注册的所有工具（含 name、description、参数 Schema）以表单形式列出，这就是模型「眼中的工具」
3. **手动调用**：选中某个工具（如 `list_employees`），右侧出现按 Schema 生成的参数输入框，填好后点 **Run Tool**，下半屏显示工具返回的 JSON 内容和结构化内容
4. **看原始报文**：切到 **Messages**（历史消息）面板，每一次交互的 JSON-RPC 原始请求/响应都完整记录在案--这是排查「参数没传对」「协议字段写错」的第一现场

> 调试心法：**Tools 面板里看到的 = 模型看到的**。如果某个工具在 Inspector 里参数 Schema 显示不对，模型那边调用也一定失败--先修 server 再谈集成。

## 14.3 接入 Claude Code：项目级 `.mcp.json`

### 14.3.1 配置文件格式

Claude Code 读取项目根目录下的 `.mcp.json`，核心是 `mcpServers` 字段，每个 server 一条：

```json
// .mcp.json -- 放在项目根目录（可提交进 Git，团队共享）
{
  "mcpServers": {
    "data-server": {
      "command": "node",
      "args": ["employee-mcp/data-server.mjs"],
      "env": {}
    },
    "shell-server": {
      "command": "node",
      "args": ["shell-mcp/shell-server.mjs"],
      // 敏感值用 ${VAR} 插值：运行时从你的环境变量取，不落盘
      "env": {
        "SHELL_SERVER_ALLOWED_DIR": "${HOME}/code"
      }
    },
    "search-server": {
      "command": "node",
      "args": ["search-mcp/search-server.mjs"],
      // Key 走环境变量插值，配置文件里永远不出现明文
      "env": {
        "SEARCH_API_KEY": "${SEARCH_API_KEY}"
      }
    }
  }
}
```

字段说明：

| 字段 | 作用 | 备注 |
| :--- | :--- | :--- |
| `command` | 启动命令 | Windows 上 `node` / `npx` 都可直接写 |
| `args` | 命令参数数组 | 路径相对项目根目录，建议用正斜杠 `/`（跨平台安全） |
| `env` | 注入的环境变量 | 支持 `${VAR}` 与 `${VAR:-默认值}` 插值 |
| `type` | 传输类型 | stdio 可省略（默认值），SSE/HTTP 需显式声明 |

把第 11～13 章的三个 server 全部注册后，团队任何人 clone 仓库、启动 Claude Code，都会提示是否信任并加载这些 MCP server--这就是「工具即代码」。

### 14.3.2 命令行方式：`claude mcp add`

不想手写 JSON 也可以用命令（等价于往 `.mcp.json` 里加一条）：

```bash
# 语法：claude mcp add <名称> -s project -- <启动命令> <参数...>
# --  之后是原样传给 shell 的启动命令
claude mcp add data-server -s project -- node employee-mcp/data-server.mjs
claude mcp add shell-server -s project -- node shell-mcp/shell-server.mjs
claude mcp add search-server -s project -- node search-mcp/search-server.mjs

# 查看已注册的 server（含连接状态检查）
claude mcp list

# 查看单个 server 的详细配置
claude mcp get search-server
```

`-s` 指定作用域，这是理解 Claude Code MCP 配置的关键：

| 作用域 | 存储位置 | 可见范围 |
| :--- | :--- | :--- |
| `-s local`（默认） | 项目内部配置（不进 Git） | 只有你，只在这个项目 |
| `-s project` | `.mcp.json`（进 Git） | 团队所有成员 |
| `-s user` | 全局配置 | 你的所有项目 |

### 14.3.3 会话内验证：`/mcp`

启动 `claude` 进入会话后，输入 `/mcp` 可以看到所有 server 的连接状态和工具清单。三个 server 全绿、工具数量正确，集成成功。

## 14.4 接入 Claude Desktop：`claude_desktop_config.json`

Claude Desktop（桌面客户端）读取的配置文件位置因系统而异，Windows 上是：

```
%APPDATA%\Claude\claude_desktop_config.json
```

（资源管理器地址栏直接粘贴 `%APPDATA%\Claude` 回车即可定位；macOS 是 `~/Library/Application Support/Claude/`。）

```json
// claude_desktop_config.json -- 注意：这里必须用绝对路径，且 JSON 不支持注释
{
  "mcpServers": {
    "data-server": {
      "command": "node",
      "args": ["D:/code/whf/whf-study/docs/AI-base/employee-mcp/data-server.mjs"]
    },
    "search-server": {
      "command": "node",
      "args": ["D:/code/whf/whf-study/docs/AI-base/search-mcp/search-server.mjs"],
      "env": {
        "SEARCH_API_KEY": "你的 Key（桌面端不支持插值，只能明文或留空改用系统环境变量）"
      }
    }
  }
}
```

三个与 Claude Code 不同的注意点：

1. **必须绝对路径**：桌面应用不知道你的「项目根目录」在哪
2. **不支持 `${VAR}` 插值**：要么明文（个人电脑可接受），要么在 server 代码里读系统环境变量
3. **改完必须完全重启 Claude Desktop**：它不会热加载配置；工具图标出现在输入框下方的「工具」菜单里，说明加载成功

排查桌面端问题的日志位置：`%APPDATA%\Claude\logs\mcpServer*.log`--server 的 stderr 输出会被记录在这里（这正是 14.5 节的价值所在）。

## 14.5 最经典的坑：日志必须写 stderr

### 14.5.1 坑的原理

stdio 传输的通道约定：

```
server 进程
  ├─ stdout ──→ 专用于 JSON-RPC 消息（协议通道，只能出现合法 JSON）
  └─ stderr ──→ 随便写（日志通道，client 会忽略或转存日志文件）
```

你在调试时随手写的 `console.log('收到调用')` 走的是 **stdout**--这行中文日志混进了 JSON-RPC 消息流，client 解析直接失败，表现通常是：**server「连上了」但工具列表拉不下来**，或某次调用后连接莫名断掉。这是 MCP 新手命中率最高的 bug，没有之一。

用前端的类比：相当于你在 SSE 流里 `document.write()` 了一段调试文本--响应体被污染，`JSON.parse` 必炸。

### 14.5.2 给 shell-server 打日志补丁

把第 12 章的 shell-server 里所有 `console.log` 换成 `console.error`：

```javascript
// ❌ 错误：console.log 写 stdout，会污染 JSON-RPC 通道
// console.log(`[shell-server] 执行命令: ${cmd}`);

// ✅ 正确：console.error 写 stderr，不影响协议，还能被客户端日志收集
console.error(`[shell-server] 执行命令: ${cmd}`);
console.error(`[shell-server] 退出码: ${code}, 耗时: ${Date.now() - start}ms`);
```

推荐在 server 生命周期关键节点各加一条 stderr 日志，形成最小可观测性：

```javascript
// 一个极简的 stderr 日志工具：带时间戳，统一前缀，方便 grep
const log = (...args) => {
  console.error(`[shell-server ${new Date().toISOString()}]`, ...args);
};

log('server 启动');                    // 进程拉起
log('已注册工具: run_command, list_dir'); // initialize 完成
log('工具调用: run_command', { cmd });   // 每次调用入口
log('工具返回: ok, 输出 128 字节');       // 每次调用出口
```

验证方法：在终端手动 `node shell-mcp/shell-server.mjs` 启动，日志出现在终端（stderr 也打到终端）；而用 Inspector 连接后，Messages 面板里的 JSON-RPC 流干干净净--两边互不干扰，各得其所。

## 14.6 实测：一句话触发 search-server

配置完成后，启动 `claude`，来一次真实对话：

```
你：帮我搜一下 VitePress 最新版本是多少

Claude（内部过程）：
  1. 识别「最新版本」是实时信息 → 需要搜索工具
  2. 扫描可用工具 → 命中 search-server 的 web_search
  3. 发起工具调用（首次使用会弹权限确认，选 Yes）
  4. 拿到搜索结果，组织成回答

Claude：根据搜索结果，VitePress 最新版本是 1.x.x……（附来源链接）
```

这一刻值得停一下：**你没有写任何「if 包含『搜索』就调某工具」的代码**。模型的决策依据只有工具的 name 和 description（第 11 章我们强调过 description 要写「什么时候用」--现在它兑现了）。这也解释了一个反直觉现象：把 `web_search` 的 description 改成含糊的「搜索相关功能」，模型命中率立刻下降--工具描述就是模型的「路由表」。

## 14.7 常见故障排查表

| 症状 | 大概率原因 | 排查步骤 |
| :--- | :--- | :--- |
| `claude mcp list` 显示连接失败 | `command`/`args` 路径不对，进程根本没起来 | 终端手动执行 `node xxx-server.mjs`，确认无报错且不立即退出 |
| server 启动就退出 | 顶层 `await` 抛异常（如环境变量缺失） | 手动运行看报错；给启动逻辑加 try/catch，把错误写到 stderr |
| 连接成功但工具列表为空 | 注册工具的代码在 `connect` 之后才执行，或 ListTools 处理器有 bug | 用 Inspector 验证（它会直接暴露 ListTools 的响应）；检查工具注册顺序 |
| 工具列表正常，调用时挂起 | 工具 handler 里 `console.log` 污染了 stdout（见 14.5） | 全局搜索 `console.log` 换成 `console.error` |
| 调用超时无返回 | handler 忘了 return 结果，或 Promise 永远 pending | 检查每个 handler 的返回路径；给 fetch 加 `AbortSignal.timeout(10_000)` |
| Claude Desktop 里看不到工具 | 配置文件路径/格式错误，或没重启 | 确认文件在 `%APPDATA%\Claude\`、JSON 可解析（逗号！）、应用完全退出后重开 |
| 环境变量读不到 | `.mcp.json` 的 `env` 没配置，或插值变量名拼错 | `claude mcp get xxx` 查看最终生效配置 |

排查的总原则一句话：**先让 server 脱离一切客户端独立跑通，再怀疑客户端**。终端里 `node xxx-server.mjs` 是一切排查的起点。

## 常见陷阱与最佳实践

**陷阱一：`console.log` 打日志（说了三遍因为它值三遍）**

> stdio 传输下 stdout 是协议专属通道。调试日志一律 `console.error`。如果确实需要结构化日志上报给 client，MCP SDK 提供了 `server.sendLoggingMessage()`，但教学与排错场景 stderr 足够。

**陷阱二：`.mcp.json` 里提交明文 Key**

> 用 `${SEARCH_API_KEY}` 插值 + 团队各自维护本地环境变量。Claude Desktop 场景不支持插值，就把读环境变量的逻辑写进 server 代码。

**陷阱三：相对路径在 Claude Desktop 失效**

> Claude Code 以项目根为工作目录，相对路径可用；Claude Desktop 不一定--桌面端配置一律绝对路径。

**最佳实践：**

- 开发流程固定为：**终端裸跑 → Inspector 全工具过一遍 → 接 Claude Code 实测 → 最后才上 Claude Desktop**
- server 的 `initialize` 握手阶段做「启动自检」：环境变量缺失就往 stderr 打 FATAL 并退出，让 `claude mcp list` 第一时间暴露问题
- 相对路径统一用 `/`（Windows 的 Node 也认），避免 `\` 在 JSON 里的转义问题
- 每次改完 `.mcp.json`，用 `/mcp` 命令或重启会话确认加载状态，别凭感觉

## 速查表

| 命令/配置 | 作用 |
| :--- | :--- |
| `npx @modelcontextprotocol/inspector node xxx.mjs` | 启动图形化测试台 |
| `claude mcp add <名> -s project -- node xxx.mjs` | 注册到项目级 `.mcp.json` |
| `claude mcp list` / `claude mcp get <名>` | 查看/检查 server |
| `/mcp`（会话内） | 查看连接状态与工具清单 |
| `.mcp.json` 的 `mcpServers` | 多 server 注册的标准格式 |
| `${VAR}` 插值 | `.mcp.json` 中引用环境变量 |
| `%APPDATA%\Claude\claude_desktop_config.json` | Claude Desktop 的 MCP 配置 |
| `console.error` | stdio server 唯一合法的日志出口 |
| `%APPDATA%\Claude\logs\` | Claude Desktop 的 MCP 日志位置 |

## 小结

- 三个消费方一条通道：Inspector 用于开发期测试，Claude Code 是日常主力，Claude Desktop 用于演示
- `.mcp.json` 的 `mcpServers` + `${VAR}` 插值让工具配置「即代码、即文档、即团队资产」
- stdio server 的 stdout 是 JSON-RPC 专属通道，**日志只能写 stderr**--记住这一条，能省掉一半的 MCP 排错时间
- 工具的 description 是模型的路由表，连接一切正常但模型不调用时，先检查描述质量

下一章：[第 15 章：Skill 全景](15-Skill全景.md) -- MCP 解决了「让 AI 有手」，但如果每次都把所有知识塞进 system prompt，上下文马上被撑爆。Anthropic 的 Skill 规范用「渐进式披露」优雅地解决了这个问题。
