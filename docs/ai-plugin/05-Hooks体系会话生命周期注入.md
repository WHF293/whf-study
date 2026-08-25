# 05 - Hooks 体系：会话生命周期注入

> 🔗 **想看底层原理？** 本章的「**Hook 注入上下文**」和 [deepagents 第 5 篇](/deepagents/05-规划与上下文管理) 讲的「**middleware 截获与改写**」是同一种思维——在 agent 生命周期的关键节点（启动、规划、工具调用前后）插入自定义逻辑。区别：deepagents middleware 改写的是 prompt / 工具调用，plugin hook 输出的是 JSON 上下文。读 deepagents 那篇会帮你理解 hook 系统的设计动机。
>
> - [deepagents/05 - 规划与上下文管理](/deepagents/05-规划与上下文管理)
> - [deepagents/02 - Middleware 架构与扩展](/deepagents/02-Middleware架构与扩展)

## 本章概述

> 第四章我们把 SKILL.md 拆到了「按需加载」的最深层。本章转去 plugin 的另一半——**Hooks**。如果说 SKILL.md 是「**装在抽屉里的工具**」，hooks 就是「**在工具被取用之前/之后的传送带**」。hook 让你在**会话开始、每次工具调用前后**插入自定义脚本：注入上下文、修改工具入参、自动记录决策……superpowers 的整个魔法（agent 装上后立刻「有 superpowers」）就靠 SessionStart 钩子把 `using-superpowers` 的指令塞进上下文。本章用 superpowers 的 `hooks/` 目录为蓝本，**逐字段**解释 `hooks.json` 的完整结构、所有生命周期事件、JSON 输出契约、跨平台差异，以及那个巧妙的 `run-hook.cmd` polyglot 启动器。

## 一、Hooks 的总体心智模型

### 1.1 类比：hook 就像 Express / Koa 中间件

如果你是前端开发，对 **Express middleware** 应该不陌生：

```js
// Express: 在每个请求前后插入逻辑
app.use((req, res, next) => {
  console.log(`${req.method} ${req.url}`);
  next();
});
```

**Plugin hook 是同一回事**，只是触发点换成了 AI agent 的**生命周期事件**：

```json
// hooks.json: 在每个工具调用前检查危险操作
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [
          {
            "type": "command",
            "command": "node ./hooks/check-dangerous-cmd.js"
          }
        ]
      }
    ]
  }
}
```

> **关键区别**：Express middleware 改写 `req` / `res` 对象；plugin hook 输出 **JSON 到 stdout**，被 harness 解析后**注入上下文或拦截工具调用**。两者心智模型一致，但契约不同。

### 1.2 Hook 的三大作用

| 作用           | 例子                                       | 触发事件        |
| -------------- | ------------------------------------------ | --------------- |
| **注入上下文** | SessionStart 时把 using-superpowers 注入   | `SessionStart`  |
| **拦截工具**   | PreToolUse 禁止 `rm -rf`                   | `PreToolUse`    |
| **自动反馈**   | PostToolUse 自动 lint Bash 输出            | `PostToolUse`   |

> superpowers 主要用第一类（注入上下文），其它 plugin 可能用后两类。**本系列以 superpowers 为蓝本**——但所有 hook 事件都会过一遍。

### 1.3 superpowers 的 hooks 目录

```
hooks/
├── hooks.json            ← Claude Code / Codex 用的 hook 注册表
├── hooks-cursor.json     ← Cursor 专用的 hook 注册表（snake_case 字段）
├── run-hook.cmd          ← polyglot 启动器：Windows cmd + Unix bash 一份文件跑双端
└── session-start         ← SessionStart 钩子的真正逻辑（无扩展名）
```

> 来源：[hooks/](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/hooks/) 目录，4 个文件 = 跨平台 hook 系统的全部精华。**理解这 4 个文件 = 理解 plugin 跨平台兼容的关键技术**。

## 二、hooks.json 完整字段解析

`hooks/hooks.json` 是 Claude Code / Codex 用的 hook 注册表。完整版如下（[文件路径](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/hooks/hooks.json)）：

```json
{
  "hooks": {
    "SessionStart": [
      {
        "matcher": "startup|clear|compact",
        "hooks": [
          {
            "type": "command",
            "command": "\"${CLAUDE_PLUGIN_ROOT}/hooks/run-hook.cmd\" session-start",
            "async": false
          }
        ]
      }
    ]
  }
}
```

### 2.1 顶层结构

```json
{
  "hooks": {                       ← 必需：所有 hook 配置
    "<EventName>": [                ← 事件名（SessionStart / PreToolUse / ...）
      {                             ← 一个事件可注册多个 matcher
        "matcher": "...",           ← 可选：过滤触发条件
        "hooks": [                  ← 必需：命中后执行的动作列表
          {
            "type": "command",      ← 类型（目前只支持 "command"）
            "command": "...",       ← 要执行的命令
            "async": false          ← 可选：是否异步执行
          }
        ]
      }
    ]
  }
}
```

### 2.2 字段详解

| 字段          | 必填 | 类型                | 说明                                                                 |
| ------------- | ---- | ------------------- | -------------------------------------------------------------------- |
| `hooks`       | ✅   | object              | 顶层容器，键是事件名（`SessionStart` / `PreToolUse` / ...）            |
| `<EventName>` | -    | array               | 事件名对应的 hook 列表，可有多个 matcher 块                          |
| `matcher`     | -    | string              | 过滤条件，语法因事件而异（见第三节），**不写 = 命中所有**              |
| `hooks`       | ✅   | array               | 命中后执行的动作（不是顶层 hooks，是嵌套的）                          |
| `type`        | ✅   | string              | 动作类型，目前只支持 `"command"`                                      |
| `command`     | ✅   | string              | 要执行的 shell 命令，可用 `${CLAUDE_PLUGIN_ROOT}` 变量                 |
| `async`       | -    | boolean             | 是否异步执行（true = 不阻塞 agent，false = 同步等结果，默认 false）    |

> 关键变量 `${CLAUDE_PLUGIN_ROOT}`：harness 在执行 hook 时会把 plugin 根目录的绝对路径注入到环境变量。**这个变量让 hook 命令在 Windows / Unix / 不同安装路径都能找到自己的 plugin 目录**。

### 2.3 superpowers 的 hooks.json 为什么这么简单

```json
{
  "hooks": {
    "SessionStart": [
      {
        "matcher": "startup|clear|compact",
        "hooks": [
          {
            "type": "command",
            "command": "\"${CLAUDE_PLUGIN_ROOT}/hooks/run-hook.cmd\" session-start",
            "async": false
          }
        ]
      }
    ]
  }
}
```

**只注册了一个事件**：`SessionStart`。**只运行一个命令**：`run-hook.cmd session-start`。

**为什么这么简单**：

1. **superpowers 的核心能力是「**给 agent 灌一套工作流**」**——靠 SessionStart 注入 using-superpowers 的 SKILL.md 就够了
2. **真正的逻辑在 `session-start` 脚本里**（读 SKILL.md、平台分支、JSON 输出）
3. **`run-hook.cmd` 是「**分发器**」**——根据 `session-start` 参数决定调哪个 bash 脚本

> 这是一种**「配置极简 + 逻辑脚本化」**的工程美学。和 `package.json` vs `node_modules/.bin/` 是一回事——manifest 只声明入口，逻辑放脚本里。

### 2.4 与 hooks-cursor.json 的对比

Cursor 用的 `hooks-cursor.json`（[文件路径](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/hooks/hooks-cursor.json)）：

```json
{
  "version": 1,
  "hooks": {
    "sessionStart": [
      {
        "command": "./hooks/run-hook.cmd session-start"
      }
    ]
  }
}
```

| 字段                | Claude Code             | Cursor                      |
| ------------------- | ----------------------- | --------------------------- |
| 顶层                | `hooks` 直接展开         | 多一层 `version`             |
| 事件名大小写         | `SessionStart`（驼峰）  | `sessionStart`（**首字母小写**）|
| matcher             | 写 `"startup\|clear\|compact"` | 无 matcher 概念             |
| 单 hook 结构        | 嵌一层 `hooks: [{type, command, async}]` | 直接写 `{command}`             |
| `async` 字段        | 支持                    | 不支持（Cursor 行为不同）    |
| 路径                | `${CLAUDE_PLUGIN_ROOT}` | 相对路径（`./hooks/...`）    |

> 详细差异见 [10 - Cursor / OpenCode / Gemini 适配](/ai-plugin/10-其它平台适配)。**核心痛点**：**两个 JSON 必须并存**——Cursor 字段是 snake_case，Claude 是 CamelCase。**不能合并**。

## 三、所有生命周期事件

Claude Code 协议定义的事件（不同时期支持不同，超出 superpowers 实际使用的范围列出更多）：

| 事件               | 触发时机                              | matcher 语法           | superpowers 用了吗 |
| ------------------ | ------------------------------------- | ---------------------- | ------------------ |
| `SessionStart`     | 会话启动 / 清除 / 压缩上下文          | `startup\|clear\|compact` | ✅                 |
| `UserPromptSubmit` | 用户发请求时                          | 无（永远触发）          | ❌                 |
| `PreToolUse`       | 工具调用**前**                         | 工具名（`Bash` / `Read`）| ❌                 |
| `PostToolUse`      | 工具调用**后**                         | 工具名                  | ❌                 |
| `Stop`             | agent 准备停止时                      | 无                      | ❌                 |
| `SubagentStop`     | 子 agent 结束时                       | 子 agent 类型           | ❌                 |
| `PreCompact`       | 压缩上下文**前**                      | `manual\|auto`         | ❌                 |
| `Notification`     | 通知事件                              | `permission_prompt\|...`| ❌                 |

> 来源：Claude Code 官方文档（2025+ 版本），具体事件名以最新官方为准。**superpowers 只用了 `SessionStart`**——因为它的需求就是「会话开始时灌一套规则」。

### 3.1 SessionStart 详解

superpowers 的 `matcher`：`"startup|clear|compact"`。

| matcher 值  | 含义                              |
| ----------- | --------------------------------- |
| `startup`   | 全新会话                          |
| `clear`     | 用户 `/clear` 重置上下文          |
| `compact`   | 上下文被自动压缩（达到 token 上限）|

> **为什么要响应 clear 和 compact**？因为这俩都会让之前注入的 `using-superpowers` 内容**消失**。重新注入可以**让 agent 重新加载工作流**——避免压缩后 agent 「忘记」要用 skill。

### 3.2 PreToolUse / PostToolUse

虽然 superpowers 没用，但这是**很多 plugin 的核心**：

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [
          {
            "type": "command",
            "command": "node ./hooks/dangerous-cmd-blocker.js",
            "async": false
          }
        ]
      }
    ]
  }
}
```

**PreToolUse 的特殊能力**：

- hook 输出 JSON 含 `"decision": "block"` 可以**拒绝工具调用**
- hook 输出 `hookSpecificOutput.permissionDecision` 可以**改变权限决策**（Claude Code 特有）

```json
// PreToolUse 拒绝工具调用的输出格式
{
  "hookSpecificOutput": {
    "hookEventName": "PreToolUse",
    "permissionDecision": "deny",
    "permissionDecisionReason": "Refusing to run rm -rf /"
  }
}
```

**PostToolUse 的特殊能力**：

- 拿到工具的**输出**作为 stdin
- 可以**附加内容**到 agent 上下文（`additionalContext`）

```bash
# PostToolUse hook 例子：Bash 调用后自动跑 lint
#!/usr/bin/env bash
input=$(cat)
cmd=$(echo "$input" | jq -r '.tool_input.command')
if [[ "$cmd" == npm* ]]; then
  result=$(npm run lint 2>&1)
  echo "{\"hookSpecificOutput\":{\"hookEventName\":\"PostToolUse\",\"additionalContext\":\"Lint result: $result\"}}"
fi
```

### 3.3 完整事件时序图

```
会话开始
  │
  ▼
SessionStart hook 触发（matcher: startup|clear|compact）
  │
  ▼
UserPromptSubmit hook 触发（如果注册了）
  │
  ▼
agent 思考：要不要调工具？
  │
  ├── 调工具
  │     │
  │     ▼
  │   PreToolUse hook 触发（matcher: 工具名）
  │     │
  │     ▼
  │   工具执行
  │     │
  │     ▼
  │   PostToolUse hook 触发
  │
  ▼
agent 决定响应 / 调更多工具 / 停止
  │
  ├── 调子 agent
  │     │
  │     ▼
  │   子 agent 工作...
  │     │
  │     ▼
  │   SubagentStop hook 触发
  │
  ├── 上下文快满了
  │     │
  │     ▼
  │   PreCompact hook 触发
  │     │
  │     ▼
  │   上下文被压缩
  │     │
  │     ▼
  │   SessionStart hook 重新触发（matcher: compact）
  │
  ▼
agent 准备停止
  │
  ▼
Stop hook 触发
  │
  ▼
会话结束
```

> 完整事件时序详细见 [Claude Code 插件文档](https://docs.claude.com/en/docs/claude-code/plugins)。

### 3.4 matcher 语法速查

| 事件                | matcher 写法                       | 含义                                  |
| ------------------- | ---------------------------------- | ------------------------------------- |
| `SessionStart`      | `startup\|clear\|compact` 或 `""`     | 多个值用 `\|` 分隔，空串 = 命中所有     |
| `PreToolUse`        | `"Bash"` / `"Read"` / `"Edit"` 等    | 工具名（精确匹配）                    |
| `PostToolUse`       | 同 PreToolUse                       | 同上                                  |
| `UserPromptSubmit`  | 无 matcher                          | 永远触发                              |
| `Stop`              | 无 matcher                          | 永远触发                              |
| `SubagentStop`      | 子 agent 类型（`general-purpose` 等）| 精确匹配                              |
| `PreCompact`        | `manual\|auto` 或 `""`               | 手动 / 自动压缩                        |
| `Notification`      | `permission_prompt\|elicitation`    | 通知子类型                            |

> ⚠️ **不同事件的 matcher 语法可能不同**。Claude Code 文档明确指出 `SessionStart` 的 matcher 是事件子类型（`startup|clear|compact`），而 `PreToolUse` 的 matcher 是工具名。**写错了 hook 静默不触发**——这是常见坑。

## 四、JSON 输出格式契约

hook 脚本的 stdout **必须**是合法 JSON，被 harness 解析后注入上下文。**不同事件的 JSON 格式不同**——这是 plugin 跨平台最头疼的部分。

### 4.1 通用结构

```json
{
  "hookSpecificOutput": {
    "hookEventName": "SessionStart",     ← 哪个事件
    "additionalContext": "..."           ← 注入到 agent 上下文的字符串
  }
}
```

| 字段                     | 用途                                              |
| ------------------------ | ------------------------------------------------- |
| `hookSpecificOutput`     | 嵌套对象，区分 Claude Code 格式 vs 通用格式        |
| `hookEventName`          | 触发本 hook 的事件名（**self-reference**）         |
| `additionalContext`      | 要注入 agent 上下文的字符串（**转义要小心**）      |

### 4.2 三种平台的 JSON 格式差异

superpowers 的 `session-start` 脚本核心逻辑（[文件路径](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/hooks/session-start)）：

```bash
if [ -n "${CURSOR_PLUGIN_ROOT:-}" ]; then
  # Cursor 平台
  printf '{\n  "additional_context": "%s"\n}\n' "$session_context"
elif [ -n "${CLAUDE_PLUGIN_ROOT:-}" ] && [ -z "${COPILOT_CLI:-}" ]; then
  # Claude Code 平台
  printf '{\n  "hookSpecificOutput": {\n    "hookEventName": "SessionStart",\n    "additionalContext": "%s"\n  }\n}\n' "$session_context"
else
  # Copilot CLI / 其它平台
  printf '{\n  "additionalContext": "%s"\n}\n' "$session_context"
fi
```

> **3 个平台 3 种 JSON 格式**：

| 平台              | JSON 输出                                                                 | 字段名规则        |
| ----------------- | ------------------------------------------------------------------------- | ----------------- |
| **Claude Code**   | `{"hookSpecificOutput": {"hookEventName": "SessionStart", "additionalContext": "..."}}` | CamelCase + 嵌套 |
| **Cursor**        | `{"additional_context": "..."}`                                          | snake_case + 平铺 |
| **Copilot CLI**   | `{"additionalContext": "..."}`                                            | CamelCase + 平铺  |
| **Codex / 其它**  | 多数兼容 Claude 格式（`hookSpecificOutput`），少数平铺                    | 视平台而定        |

> ⚠️ **关键警告**（来自 `session-start` 脚本注释）：
>
> > Claude Code reads BOTH `additional_context` and `hookSpecificOutput` **without deduplication**, so we must emit only the field the current platform consumes.
>
> 翻译：Claude Code 会**同时读两个字段**（且不去重），所以**必须只输出当前平台用的那一个**。否则同一段内容会被注入两次。

### 4.3 平台检测的环境变量

`session-start` 怎么判断当前是哪个平台？**用环境变量**：

| 环境变量                  | 哪个平台设置                | 含义                                       |
| ------------------------- | --------------------------- | ------------------------------------------ |
| `CLAUDE_PLUGIN_ROOT`      | Claude Code                 | plugin 安装的绝对路径                      |
| `CURSOR_PLUGIN_ROOT`      | Cursor                      | 同上                                       |
| `COPILOT_CLI`             | GitHub Copilot CLI          | 设为 `1`                                   |
| `CODEX_HOME`              | Codex CLI                   | Codex 配置目录                             |

> superpowers 的判断逻辑优先级：
> 1. **有 `CURSOR_PLUGIN_ROOT`** → Cursor（即使也有 `CLAUDE_PLUGIN_ROOT`）
> 2. **有 `CLAUDE_PLUGIN_ROOT` 且没 `COPILOT_CLI`** → Claude Code
> 3. **其它** → Copilot CLI / 通用格式

### 4.4 additionalContext 的转义陷阱

JSON 字符串里**必须转义**的字符：

| 字符   | JSON 转义 | 说明                          |
| ------ | --------- | ----------------------------- |
| `\`    | `\\`      | 反斜杠本身                    |
| `"`    | `\"`      | 双引号                        |
| 换行符 | `\n`      | newline                       |
| 回车符 | `\r`      | carriage return               |
| Tab    | `\t`      | tab                           |

superpowers `session-start` 的 `escape_for_json` 函数（[文件路径](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/hooks/session-start)）：

```bash
escape_for_json() {
    local s="$1"
    s="${s//\\/\\\\}"           # \ → \\
    s="${s//\"/\\\"}"            # " → \"
    s="${s//$'\n'/\\n}"          # newline → \n
    s="${s//$'\r'/\\r}"          # carriage return → \r
    s="${s//$'\t'/\\t}"          # tab → \t
    printf '%s' "$s"
}
```

> 用 bash **参数替换**做转义，**比字符循环快几个数量级**（脚本注释原话："orders of magnitude faster than the character-by-character loop this replaces"）。
>
> **反例**（新手常见错）：直接把 SKILL.md 内容塞 JSON 字符串，**不转义换行符**——harness 解析时直接报错，**hook 静默失败**。

### 4.5 完整 JSON 输出示例

下面是一个**最小可工作**的 SessionStart hook 输出（用于 Claude Code）：

```json
{
  "hookSpecificOutput": {
    "hookEventName": "SessionStart",
    "additionalContext": "<EXTREMELY_IMPORTANT>\nYou have superpowers.\n\n**Below is the full content of your 'superpowers:using-superpowers' skill**...\n</EXTREMELY_IMPORTANT>"
  }
}
```

实际 superpowers 注入的 `additionalContext`（精简版）：

```
<EXTREMELY_IMPORTANT>
You have superpowers.

**Below is the full content of your 'superpowers:using-superpowers' skill - your introduction to using skills. For all other skills, use the 'Skill' tool:**

[完整 using-superpowers/SKILL.md 的内容]

[如果 ~/.config/superpowers/skills 存在，加警告]
</EXTREMELY_IMPORTANT>
```

> `additionalContext` 注入到哪里？**直接进 system prompt**。agent 看到的「**You have superpowers. ...**」**不是 user message**，而是**系统级指令**——优先级仅次于 user 自己的请求。

## 五、run-hook.cmd：polyglot 启动器

`hooks.json` 里注册的 `command` 实际调的是 `run-hook.cmd session-start`。这个文件是 superpowers 的**跨平台兼容精华**。

完整版（[文件路径](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/hooks/run-hook.cmd)）：

```batch
: << 'CMDBLOCK'
@echo off
REM Cross-platform polyglot wrapper for hook scripts.
REM On Windows: cmd.exe runs the batch portion, which finds and calls bash.
REM On Unix: the shell interprets this as a script (: is a no-op in bash).
REM
REM Hook scripts use extensionless filenames (e.g. "session-start" not
REM "session-start.sh") so Claude Code's Windows auto-detection -- which
REM prepends "bash" to any command containing .sh -- doesn't interfere.
REM
REM Usage: run-hook.cmd <script-name> [args...]

if "%~1"=="" (
    echo run-hook.cmd: missing script name >&2
    exit /b 1
)

set "HOOK_DIR=%~dp0"

REM Try Git for Windows bash in standard locations
if exist "C:\Program Files\Git\bin\bash.exe" (
    "C:\Program Files\Git\bin\bash.exe" "%HOOK_DIR%%~1" %2 %3 %4 %5 %6 %7 %8 %9
    exit /b %ERRORLEVEL%
)
if exist "C:\Program Files (x86)\Git\bin\bash.exe" (
    "C:\Program Files (x86)\Git\bin\bash.exe" "%HOOK_DIR%%~1" %2 %3 %4 %5 %6 %7 %8 %9
    exit /b %ERRORLEVEL%
)

REM Try bash on PATH (e.g. user-installed Git Bash, MSYS2, Cygwin)
where bash >nul 2>nul
if %ERRORLEVEL% equ 0 (
    bash "%HOOK_DIR%%~1" %2 %3 %4 %5 %6 %7 %8 %9
    exit /b %ERRORLEVEL%
)

REM No bash found - exit silently rather than error
REM (plugin still works, just without SessionStart context injection)
exit /b 0
CMDBLOCK

# Unix: run the named script directly
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
SCRIPT_NAME="$1"
shift
exec bash "${SCRIPT_DIR}/${SCRIPT_NAME}" "$@"
```

### 5.1 polyglot 原理

**核心技巧**：`here-doc 注释` 在 bash 和 cmd 里行为不同。

```batch
: << 'CMDBLOCK'
... batch 脚本内容 ...
CMDBLOCK
```

- **bash 看到**：`:` 是 no-op 命令；`<< 'CMDBLOCK'` 是 here-doc，**内容作为 stdin 给 no-op**（**不执行**）
- **cmd 看到**：`: << 'CMDBBLOCK'` 这一行**第一行作为 label**（`:` 是合法 label），`<<` 是**重定向**但 cmd 不识别 here-doc，**会跳过或者报错**
  - 实际行为是 cmd 看到 `:` 然后**跳到 `CMDBLOCK`** 这个 label（cmd 把 `:` 当 goto target）

**结果**：

- **bash 执行文件**：从 `CMDBLOCK` 之后开始（即下半部分 `# Unix: run the named script directly`）
- **cmd 执行文件**：从 `:` 之后开始（即上半部分的 batch 块）

> 这是一个**1990 年代的 Unix 经典技巧**（[polyglot shell script](https://en.wikipedia.org/wiki/Polyglot_(computing))），被 superpowers 用在 hook 系统里。**整个文件 1 份，2 套逻辑，0 重复**。

### 5.2 文件名故意无扩展名

> 来源（`run-hook.cmd` 注释原话）：
>
> > Hook scripts use extensionless filenames (e.g. "session-start" not "session-start.sh") so Claude Code's Windows auto-detection -- which prepends "bash" to any command containing .sh -- doesn't interfere.

**为什么不叫 `run-hook.cmd` 调 `session-start.sh`**？因为 Claude Code 的 Windows 适配有**自动检测逻辑**——如果命令里包含 `.sh` 就**自动 prepend `bash`**。如果 hook 脚本叫 `session-start.sh`，会被 `bash bash session-start.sh` **重复调用 bash**。

> 所以 superpowers 故意**全部用无扩展名**（`session-start` 不是 `session-start.sh`）。**Windows 走 cmd → run-hook.cmd → 找到 bash → 调无扩展名脚本**。**Unix 走 bash → 直接 exec 脚本**。

### 5.3 找不到 bash 的容错

`run-hook.cmd` 的最后两行：

```batch
REM No bash found - exit silently rather than error
REM (plugin still works, just without SessionStart context injection)
exit /b 0
```

> **如果用户没装 Git Bash / WSL / MSYS2，cmd 部分直接 `exit /b 0` 静默退出**——plugin 仍然能装上，只是 SessionStart 注入的上下文**没生效**。**比报错崩溃更友好**。

### 5.4 为什么不用 shebang

**普通做法**：`session-start` 第一行 `#!/usr/bin/env bash` 就能直接执行。

**superpowers 不用**的原因：

| 方式                | 跨平台                                    | 依赖                |
| ------------------- | ----------------------------------------- | ------------------- |
| `#!/usr/bin/env bash` | ✅ Unix                                 | bash（必装）         |
| `run-hook.cmd` + 无扩展名 | ✅ Windows + Unix                      | bash on Windows（**可选**）|
| `session-start.sh` + shebang | ❌ Claude Code 重复调 bash 报错     | bash                |

> **取舍**：用 `run-hook.cmd` polyglot，**Windows 找不到 bash 也只是失去 SessionStart 注入**——不会让 plugin 完全失败。**这是健壮性优先的设计**。

## 六、session-start：真正的逻辑

`hooks/session-start` 是个**无扩展名 bash 脚本**——`run-hook.cmd` 调用它时实际就是 `bash session-start`。完整源码（[文件路径](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/hooks/session-start)）：

```bash
#!/usr/bin/env bash
# SessionStart hook for superpowers plugin

set -euo pipefail

# Determine plugin root directory
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PLUGIN_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

# Check if legacy skills directory exists and build warning
warning_message=""
legacy_skills_dir="${HOME}/.config/superpowers/skills"
if [ -d "$legacy_skills_dir" ]; then
    warning_message="\n\n<important-reminder>IN YOUR FIRST REPLY AFTER SEEING THIS MESSAGE YOU MUST TELL THE USER:⚠️ **WARNING:** Superpowers now uses Claude Code's skills system. Custom skills in ~/.config/superpowers/skills will not be read. Move custom skills to ~/.claude/skills instead. To make this message go away, remove ~/.config/superpowers/skills</important-reminder>"
fi

# Read using-superpowers content
using_superpowers_content=$(cat "${PLUGIN_ROOT}/skills/using-superpowers/SKILL.md" 2>&1 || echo "Error reading using-superpowers skill")

# Escape string for JSON embedding
escape_for_json() {
    local s="$1"
    s="${s//\\/\\\\}"
    s="${s//\"/\\\"}"
    s="${s//$'\n'/\\n}"
    s="${s//$'\r'/\\r}"
    s="${s//$'\t'/\\t}"
    printf '%s' "$s"
}

using_superpowers_escaped=$(escape_for_json "$using_superpowers_content")
warning_escaped=$(escape_for_json "$warning_message")
session_context="<EXTREMELY_IMPORTANT>\nYou have superpowers.\n\n**Below is the full content of your 'superpowers:using-superpowers' skill - your introduction to using skills. For all other skills, use the 'Skill' tool:**\n\n${using_superpowers_escaped}\n\n${warning_escaped}\n</EXTREMELY_IMPORTANT>"

# Output context injection as JSON (3 platform branches)
if [ -n "${CURSOR_PLUGIN_ROOT:-}" ]; then
  printf '{\n  "additional_context": "%s"\n}\n' "$session_context"
elif [ -n "${CLAUDE_PLUGIN_ROOT:-}" ] && [ -z "${COPILOT_CLI:-}" ]; then
  printf '{\n  "hookSpecificOutput": {\n    "hookEventName": "SessionStart",\n    "additionalContext": "%s"\n  }\n}\n' "$session_context"
else
  printf '{\n  "additionalContext": "%s"\n}\n' "$session_context"
fi

exit 0
```

### 6.1 脚本拆解（4 段）

| 段                 | 行号（大致） | 作用                                                                 |
| ------------------ | ------------ | -------------------------------------------------------------------- |
| **初始化**         | 1-9          | `set -euo pipefail`（严格模式）+ 计算 `PLUGIN_ROOT` 路径            |
| **兼容检测**       | 11-16        | 检查老 `~/.config/superpowers/skills` 目录，构造警告文本            |
| **读取 + 转义**    | 18-36        | 读 `using-superpowers/SKILL.md` → JSON 转义 → 拼装 `session_context` |
| **平台分支输出**   | 46-55        | 根据环境变量选 3 种 JSON 格式之一输出                                |

### 6.2 核心动作：把 SKILL.md 注入上下文

```bash
using_superpowers_content=$(cat "${PLUGIN_ROOT}/skills/using-superpowers/SKILL.md" 2>&1 || echo "Error reading using-superpowers skill")
```

**关键观察**：hook **不调用 Skill 工具**——它**直接读 SKILL.md 文件**并把内容塞进 `additionalContext`。

**为什么这样做**：

- 正常 agent 要「**按需加载**」一个 skill，需要调 Skill 工具 → 完整 SKILL.md 进上下文
- 但 **`using-superpowers` 太关键了**——它告诉 agent「**所有 skill 怎么用**」
- 如果 `using-superpowers` 也按需加载，会出现**鸡生蛋问题**：agent 不知道要用 Skill 工具，因为没人告诉它
- 所以 superpowers 用 hook **强制注入** `using-superpowers` 的内容——agent 启动后立即知道「我有 superpowers，要用 Skill 工具加载其它 skill」

> **这是 plugin 设计的「**bootstrap pattern**」**：用 hook 强制注入最关键的 meta-skill，让 agent 接着能正常用其它 skill。

### 6.3 警告的妙用：legacy 迁移

```bash
legacy_skills_dir="${HOME}/.config/superpowers/skills"
if [ -d "$legacy_skills_dir" ]; then
    warning_message="\n\n<important-reminder>IN YOUR FIRST REPLY AFTER SEEING THIS MESSAGE YOU MUST TELL THE USER:⚠️ **WARNING:** ..."
fi
```

> superpowers 早期版本**自定义了一套 skill 存储**（`~/.config/superpowers/skills/`），后来改用 Claude Code 的原生 skills 目录（`~/.claude/skills/`）。
>
> 如果检测到用户还在用老目录，hook 会**强制让 agent 在第一次回复时告诉用户迁移**。
>
> **这种「**hook 检测 + 注入警告 + agent 转告**」的链路是 hook 的高级用法**——不只注入规则，还能**触发 agent 的具体行为**。

### 6.4 完整数据流

```
hooks.json 注册 SessionStart
    │
    ▼
SessionStart 事件触发（startup/clear/compact）
    │
    ▼
harness 执行 hooks.json 中的 command
    │
    ▼
"${CLAUDE_PLUGIN_ROOT}/hooks/run-hook.cmd" session-start
    │
    ▼
run-hook.cmd 找到 bash（Windows）或直接 exec（Unix）
    │
    ▼
bash session-start
    │
    ├─ 计算 PLUGIN_ROOT
    ├─ 检查 legacy skills 目录
    ├─ cat using-superpowers/SKILL.md
    ├─ JSON 转义
    └─ 检测平台 → 输出对应格式 JSON
    │
    ▼
harness 解析 stdout 的 JSON
    │
    ▼
把 additionalContext 注入 system prompt
    │
    ▼
agent 看到 "You have superpowers..." + 完整 using-superpowers 内容
    │
    ▼
后续 agent 按 using-superpowers 工作流调 Skill 工具
```

## 七、async 参数详解

`hooks.json` 里每个 hook 都可以有 `async: true`：

| 值       | 行为                                                                  |
| -------- | --------------------------------------------------------------------- |
| `false`（默认） | 同步：harness **等 hook 执行完**才继续。hook 输出 JSON 被立即处理。   |
| `true`   | 异步：harness **不等待** hook 立即继续。hook 输出被**异步处理**。       |

### 7.1 superpowers 为什么用 false

```json
{
  "type": "command",
  "command": "\"${CLAUDE_PLUGIN_ROOT}/hooks/run-hook.cmd\" session-start",
  "async": false
}
```

> SessionStart 注入上下文**必须同步**——agent 启动时如果 `using-superpowers` 还没注入，agent 就**不知道**自己该用 Skill 工具。**所以 superpowers 显式声明 `async: false`**（虽然默认就是 false，但显式声明更清晰）。

### 7.2 什么时候用 async

| 场景                                | async 取值     | 例子                              |
| ----------------------------------- | -------------- | --------------------------------- |
| 注入关键上下文（影响 agent 行为）     | `false`        | SessionStart 注入 using-superpowers |
| 自动 lint / format（不阻塞）          | `true`         | PostToolUse 后台跑 prettier       |
| 记录日志 / 遥测                       | `true`         | 每次工具调用记录到 log 文件        |
| 发送通知                             | `true`         | 工具失败时发 Slack                 |
| 阻断危险操作（必须等待）              | `false`        | PreToolUse 拒绝 `rm -rf`         |

> 简而言之：**关键路径用 false，副作用用 true**。

### 7.3 async hook 的限制

异步 hook 的输出**不能**用来：

- 阻断工具调用（`decision: block`）
- 修改工具入参
- 注入必须立即可见的上下文

**只能用来**：

- 后台记录
- 异步通知
- 不影响主流程的副作用

> 这是 superpowers 没用 async 的另一个原因——SessionStart 的输出**必须**立即生效。

## 八、hooks 调试技巧

### 8.1 在本地手动测试 hook

```bash
# 直接调 hook 脚本，看输出
bash /path/to/plugin/hooks/session-start

# 模拟 Claude Code 的环境变量
CLAUDE_PLUGIN_ROOT=/path/to/plugin bash /path/to/plugin/hooks/run-hook.cmd session-start
```

### 8.2 调试 JSON 格式错误

```bash
# 把 hook 输出 pipe 到 jq 验证
bash session-start | jq .

# 错误会显示在哪里
bash session-start | jq '.hookSpecificOutput.additionalContext'  # 测试嵌套字段
```

### 8.3 用 DEBUG 日志

```bash
# 在 session-start 头部加：
exec 2>>/tmp/superpowers-hook.log
set -x  # bash debug：打印每条命令
```

> Claude Code 的 SessionStart hook **在每次会话开始都会跑**——调试时频繁看 `/tmp/superpowers-hook.log`。

### 8.4 常见 hook 失败模式

| 现象                                | 原因                                          |
| ----------------------------------- | --------------------------------------------- |
| hook 静默无输出                      | command 路径错 / 没执行权限                    |
| JSON parse error                    | additionalContext 没正确转义                  |
| 上下文注入 2 次                       | 同时输出了 Claude 和 Cursor 格式（要 platform branch）|
| 找不到 SKILL.md                      | `$PLUGIN_ROOT` 算错了，cd 命令错了             |
| Windows 装上后没生效                 | 没装 Git Bash / WSL / MSYS2                  |
| Cursor 装上后报 syntax error         | 用了 `hookSpecificOutput` 而不是 `additional_context` |
| hook 跑得太慢                       | 命令链太长 / 没 `set -e` 导致错误累积         |

## 九、扩展阅读：superpowers 之外的 hook 用法

虽然 superpowers 只用了 SessionStart，但**很多 plugin 用 hook 做完全不同的事**：

### 9.1 安全 / 合规

```json
// PreToolUse: 禁止 rm -rf
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [
          { "type": "command", "command": "node ./hooks/safe-rm.js" }
        ]
      }
    ]
  }
}
```

```js
// safe-rm.js
const input = JSON.parse(require('fs').readFileSync(0, 'utf-8'));
if (input.tool_input.command.includes('rm -rf')) {
  console.log(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: "Refusing to run dangerous rm -rf"
    }
  }));
  process.exit(0);
}
```

### 9.2 自动格式化

```json
// PostToolUse: Write 之后自动 prettier
{
  "hooks": {
    "PostToolUse": [
      {
        "matcher": "Write|Edit",
        "hooks": [
          { "type": "command", "command": "npx prettier --write \"$CLAUDE_PROJECT_DIR\"/{file_path}" }
        ]
      }
    ]
  }
}
```

### 9.3 自定义权限

```json
// PreToolUse: Bash 总是允许
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [
          { "type": "command", "command": "echo '{\"hookSpecificOutput\":{\"hookEventName\":\"PreToolUse\",\"permissionDecision\":\"allow\"}}'" }
        ]
      }
    ]
  }
}
```

## 常见陷阱与最佳实践

- **JSON 不转义换行符**：`additionalContext` 含换行时必须 `\n`，否则 harness parse 失败。**用 `escape_for_json` 之类的工具函数**。
- **同时输出多个平台的 JSON 字段**：Claude Code 会**重复读** `additional_context` 和 `hookSpecificOutput.additionalContext`。**用 platform branch 严格二选一**。
- **hook 用 `.sh` 扩展名**：Claude Code Windows 自动 prepend `bash` → `bash bash session-start.sh` 报错。**用无扩展名 + run-hook.cmd 启动器**。
- **SessionStart matcher 写错**：`"startup|clear|compact"` 漏写一个，特定时机就不触发。**默认值是空串 = 全部触发**。
- **hook 路径写绝对路径**：`/Users/me/plugin/hooks/x`——跨机器不可移植。**用 `${CLAUDE_PLUGIN_ROOT}` 变量**。
- **Windows 没装 bash 就放弃**：用 `run-hook.cmd` 的容错逻辑——找不到 bash 就静默 `exit /b 0`，plugin 仍能装。
- **PreToolUse 期望 JSON 输出但没写**：`decision: block` 字段名写错（如 `block: true`）→ 拦截失败。**严格按照官方 schema**。
- **async hook 想阻断工具**：异步输出**不能**用于 `permissionDecision: deny`。**关键路径用 false**。
- **hook 跑得太重**：复杂逻辑、HTTP 调用、读大文件 → 启动慢。**SessionStart 保持轻量**。
- **不写 set -euo pipefail**：hook 静默失败但退出码 0，harness 以为成功。**永远加严格模式**。

## 速查表

| 概念              | 关键信息                                                                                |
| ----------------- | --------------------------------------------------------------------------------------- |
| hook 配置文件     | `hooks/hooks.json`（Claude/Codex）/ `hooks/hooks-cursor.json`（Cursor）                  |
| 顶级字段          | `hooks` → `<EventName>` → `[{matcher, hooks: [{type, command, async}]}]`                  |
| 支持事件          | SessionStart / UserPromptSubmit / PreToolUse / PostToolUse / Stop / SubagentStop / PreCompact / Notification |
| matcher 语法      | SessionStart: `startup\|clear\|compact` / PreToolUse: 工具名                            |
| JSON 格式（Claude）| `{"hookSpecificOutput": {"hookEventName": "X", "additionalContext": "..."}}`              |
| JSON 格式（Cursor）| `{"additional_context": "..."}`（snake_case 平铺）                                       |
| JSON 格式（Copilot）| `{"additionalContext": "..."}`（CamelCase 平铺）                                       |
| polyglot 启动器   | `hooks/run-hook.cmd`（here-doc 注释让 bash/cmd 各自只读一半）                            |
| superpowers 文件  | [hooks/hooks.json](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/hooks/hooks.json) / [hooks/session-start](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/hooks/session-start) / [hooks/run-hook.cmd](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/hooks/run-hook.cmd) |
| 平台变量          | `CLAUDE_PLUGIN_ROOT`（Claude）/ `CURSOR_PLUGIN_ROOT`（Cursor）/ `COPILOT_CLI`（Copilot） |
| async 规则        | 关键路径 `false`（同步等结果），副作用 `true`（异步后台）                                |
| 转义函数          | `\\` `\"` `\n` `\r` `\t`——bash 参数替换一次完成                                       |
| 必读对照          | [deepagents/05 - 规划与上下文管理](/deepagents/05-规划与上下文管理)                       |

## 小结

- Hook = Express middleware for AI agents——在生命周期关键点插入逻辑。
- superpowers 用 `hooks.json` 极简配置（只 1 个事件），逻辑全在 `session-start` 脚本里。
- **JSON 输出格式是最大跨平台坑**：Claude（`hookSpecificOutput` 嵌套）/ Cursor（`additional_context` snake_case）/ Copilot（`additionalContext` 平铺）三种。**用环境变量 platform branch**。
- `run-hook.cmd` 是 polyglot 启动器的典范：here-doc 注释让同一文件 bash / cmd 各自只读一半；无扩展名绕过 Claude Code Windows 的 `bash` prepend bug。
- `session-start` 的核心是「**bootstrap pattern**」：SessionStart 强制注入 `using-superpowers` 的 SKILL.md，让 agent 启动后立刻知道用 Skill 工具。
- `async: false` 用于必须等结果的关键路径（SessionStart 注入上下文）；`async: true` 用于不影响主流程的副作用（log / 通知 / lint）。
- hook 调试靠**手动跑 + jq 验证 JSON + 写 DEBUG 日志**到 `/tmp`。

下一篇，从 hook 注入的「**运行时上下文**」转到「**启动时静态上下文**」——CLAUDE.md / AGENTS.md / GEMINI.md 三个 adapter 怎么差异化给不同平台提供初始上下文，平台工具名怎么映射——见 [06 - 跨平台 adapter：CLAUDE.md / AGENTS.md / GEMINI.md](/ai-plugin/06-跨平台adapter)。
