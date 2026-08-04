# pi-coding-agent — 交互式编码 Agent CLI

> 包路径：`packages/coding-agent` ｜ 包名：`@earendil-works/pi-coding-agent` ｜ 依赖：`pi-ai` + `pi-agent-core` + `pi-tui` ｜ 可执行文件：`pi`

## 一、定位

这是 Pi 项目的**面向用户成品**——一个终端里的编码 agent，即 `pi` 命令。它在 `pi-agent-core` 之上组装出"能读写文件、跑命令、管会话、可扩展"的编码助手。

核心定位：**极简内核 + 极致可扩展**。不内置 sub-agents、plan mode、权限弹窗、MCP、to-do，而是通过 Extensions 体系让用户自建或装第三方包。

## 二、四种运行模式

| 模式 | 触发 | 用途 |
|------|------|------|
| Interactive（默认） | `pi` | 交互式 TUI 会话 |
| Print / JSON | `pi -p` / `pi --mode json` | 一次性输出，适合脚本 |
| RPC | `pi --mode rpc` | stdin/stdout 上 LF 分隔的 JSONL，供非 Node 进程集成 |
| SDK | `import { createAgentSession }` | 嵌入自家应用 |

SDK 用法：

```typescript
import { createAgentSession, ModelRuntime, SessionManager } from '@earendil-works/pi-coding-agent';
const modelRuntime = await ModelRuntime.create();
const { session } = await createAgentSession({
  sessionManager: SessionManager.inMemory(),
  modelRuntime,
});
await session.prompt('What files are in the current directory?');
```

RPC 关键约束：**必须按 `\n` 分割记录**，不能用 Node `readline`（它还会按 Unicode 分隔符分割，会破坏 JSON 内部）。

## 三、内置工具

默认给模型这些工具（可用 `--tools` / `--exclude-tools` / `--no-builtin-tools` / `--no-tools` 控制）：

| 工具 | 作用 |
|------|------|
| `read` | 读文件（用户在 IDE 打开的就是 `packages/agent/src/harness/tools/read.ts`，但 coding-agent 这层会组装业务语义） |
| `write` | 写文件 |
| `edit` | 编辑文件 |
| `bash` | 执行 shell 命令 |
| `grep` | 内容搜索 |
| `find` | 文件查找 |
| `ls` | 列目录 |

bash 工具运行的命令会收到会话元数据环境变量：`PI_SESSION_ID`、`PI_SESSION_FILE`、`PI_PROVIDER`、`PI_MODEL`、`PI_REASONING_LEVEL`。

## 四、会话管理

### 存储格式

会话存为 **JSONL 文件**，每条记录有 `id` 和 `parentId`，形成**树结构**——支持原地分支，无需新建文件。自动存到 `~/.pi/agent/sessions/`，按工作目录组织。

### 分支能力

| 操作 | 说明 |
|------|------|
| `/tree` | 在会话树中导航，选任意历史点继续，分支间切换，单文件保留全部历史 |
| `/fork` | 从之前某条 user 消息新建会话文件 |
| `/clone` | 复制当前活跃分支到新会话文件 |
| `--fork <path\|id>` | 从 CLI 直接 fork 已有会话 |

### Compaction（压缩）

长会话耗尽上下文窗口时的对策：摘要旧消息、保留近期消息。**有损**，但完整历史仍在 JSONL（用 `/tree` 回访）。

- 手动：`/compact` 或 `/compact <自定义指令>`
- 自动：默认开启，上下文溢出时触发（恢复并重试），或接近上限时主动触发。可通过 `/settings` 或 `settings.json` 配置。

## 五、扩展体系（Pi 的灵魂）

| 机制 | 是什么 | 放哪 |
|------|--------|------|
| **Extensions** | TS 模块，加自定义工具/命令/快捷键/事件处理器/UI 组件 | `~/.pi/agent/extensions/`、`.pi/extensions/`、Pi Package |
| **Skills** | 按需能力包，遵循 [Agent Skills 标准](https://agentskills.io)，`/skill:name` 调用或自动加载 | `~/.pi/agent/skills/`、`.pi/skills/` 等 |
| **Prompt Templates** | 可复用 prompt 的 Markdown 文件，`/name` 展开 | `~/.pi/agent/prompts/`、`.pi/prompts/` |
| **Themes** | 主题（内置 `dark`/`light`），热重载 | `~/.pi/agent/themes/`、`.pi/themes/` |
| **Pi Packages** | 通过 npm 或 git 打包分享上述资源 | `pi install npm:@foo/pi-tools` |

Extension 示例：

```typescript
export default function (pi: ExtensionAPI) {
  pi.registerTool({ name: 'deploy', ... });
  pi.registerCommand('stats', { ... });
  pi.on('tool_call', async (event, ctx) => { ... });
}
```

Extension 默认导出可 async，pi 会等 async factory 完成再继续启动（便于一次性初始化，如拉远程模型列表）。

**能做什么**：自定义工具/替换内置工具、sub-agents、plan mode、自定义 compaction、权限门、自定义编辑器/UI、status line、Git 检查点、SSH/沙箱执行、MCP 集成、甚至让 pi 看起来像 Claude Code、运行 Doom……

### 项目信任（Project Trust）

含项目本地设置/资源/`.agents/skills` 的目录，首次进入时 pi 会**询问是否信任**。信任前只加载 context 文件、用户全局扩展、CLI `-e` 扩展；项目本地扩展/设置在信任后才加载。`/trust` 保存决策供后续会话用（需重启生效）。

非交互模式不弹窗，用 `defaultProjectTrust`（`ask`/`always`/`never`）控制，或 `--approve`/`--no-approve` 单次覆盖。

## 六、交互式界面组成

从上到下：
- **Startup header**：快捷键提示、加载的 AGENTS.md、prompt templates、skills、extensions
- **Messages**：用户消息、assistant 响应、工具调用与结果、通知、错误、扩展 UI
- **Editor**：输入区，边框颜色表示 thinking level
- **Footer**：工作目录、会话名、token/cache 用量（↑输入 ↓输出 R缓存读 W缓存写 CH命中率）、成本、上下文用量、当前模型

### 编辑器能力

| 特性 | 操作 |
|------|------|
| 文件引用 | `@` 模糊搜索项目文件 |
| 路径补全 | `Tab` |
| 多行 | `Shift+Enter`（Windows Terminal 用 `Ctrl+Enter`） |
| 外部编辑器 | `Ctrl+G` 打开 `$VISUAL`/`$EDITOR`/Notepad/`nano` |
| 剪贴板 | `Ctrl+V` 粘贴图片或文本（Windows 用 `Alt+V`），可拖拽图片 |
| Bash | `!command` 跑并把输出给 LLM，`!!command` 跑但不给 |

### 消息队列（运行时介入）

| 键 | 作用 |
|----|------|
| `Enter` | 排 **steering** 消息，当前 turn 工具执行完 after 投递 |
| `Alt+Enter` | 排 **follow-up** 消息，agent 全部工作完成后投递 |
| `Escape` | 中断，把排队消息恢复到编辑器 |
| `Alt+Up` | 取回排队消息到编辑器 |

## 七、Context 文件与 System Prompt

启动时从 `~/.pi/agent/AGENTS.md`（全局）、父目录向上走、当前目录加载 `AGENTS.md`（或 `CLAUDE.md`），全部拼接。`--no-context-files`/`-nc` 禁用。

替换默认 system prompt：`.pi/SYSTEM.md`（项目）或 `~/.pi/agent/SYSTEM.md`（全局）。追加不替换：`APPEND_SYSTEM.md`。

## 八、设计哲学（为什么不做某些功能）

| 不内置 | 理由 / 替代 |
|--------|-------------|
| MCP | 用 CLI 工具带 README（Skills）或写扩展加 MCP 支持 |
| Sub-agents | tmux 起 pi 实例，或自建扩展，或装包 |
| 权限弹窗 | 容器化运行，或自建确认流扩展 |
| Plan mode | 把计划写文件，或自建扩展 |
| 内置 to-do | 模型易混淆，用 TODO.md 或自建 |
| 后台 bash | 用 tmux，全可观察、可直接交互 |

核心思想：**这些特性都有多种合理实现，强行内置一种反而限制用户。**

## 九、源码结构

```
packages/coding-agent/src/
├── cli.ts                # CLI 入口（bin: pi -> dist/cli.js）
├── main.ts               # 主流程
├── rpc-entry.ts          # RPC 模式入口（dist/rpc-entry.js）
├── config.ts             # 配置加载
├── migrations.ts         # 配置迁移
├── package-manager-cli.ts # pi install/remove/update/list/config
├── cli/                  # CLI 参数解析、args、help
├── core/                 # 核心业务（model-resolver、session、export-html 等）
├── modes/                # 四种运行模式实现
│   ├── interactive/      # 交互式 TUI（含 theme/、assets/）
│   └── ...
├── extensions/           # 扩展加载与 ExtensionAPI
├── bun/                  # Bun 二进制构建相关（cli.js）
└── utils/
```

### 构建产物

- Node 包：`dist/cli.js`（`pi` 命令）。
- Bun 二进制：`bun build --compile` 产出单文件 `pi`，附带 `photon_rs_bg.wasm`（图像处理）等资产。
- 发版含 `npm-shrinkwrap.json`，从根 lockfile 生成，锁定传递依赖；lifecycle script 有显式 allowlist。

## 十、关键 CLI 选项速查

```bash
pi [options] [@files...] [messages...]

# 模式
pi -p "..."                  # print 模式
pi --mode json               # JSON 事件流
pi --mode rpc                # RPC 模式

# 模型
pi --provider openai --model gpt-4o "..."
pi --model openai/gpt-4o "..."
pi --model sonnet:high "..." # provider 别名 + thinking 简写
pi --thinking high "..."
pi --list-models

# 会话
pi -c                        # 继续最近会话
pi -r                        # 浏览选历史会话
pi --session <id>            # 用指定会话
pi --fork <id>               # fork 指定会话
pi --no-session              # 临时模式不保存

# 工具
pi --tools read,grep -p "..."        # 只允许这些工具（只读模式）
pi --exclude-tools ask_question      # 排除某工具
pi --no-builtin-tools                # 禁用内置工具，保留扩展工具

# 资源
pi -e ./my-ext.ts            # 加载扩展
pi --no-extensions           # 禁用扩展发现
pi --skill <path>            # 加载 skill
```
