# 08 - 编写你的第一个 hook

> 🔗 **想看底层原理？** 本章的「**SessionStart 钩子 + JSON 输出契约**」对应 [deepagents 第 8 篇](/deepagents/08-记忆与人机协作) 讲的「**会话级状态注入**」机制——agent 启动时把上下文「**预热**」到 context window，避免每次都重新发现。同时 [deepagents 第 2 篇](/deepagents/02-Middleware架构与扩展) 讲的「**middleware 栈**」能帮你理解 hook 在 agent 生命周期里的位置。
>
> - [deepagents/08 - 记忆与人机协作](/deepagents/08-记忆与人机协作)
> - [deepagents/02 - Middleware 架构与扩展](/deepagents/02-Middleware架构与扩展)
> - [ai-plugin/05 - Hooks 体系：会话生命周期注入](/ai-plugin/05-Hooks体系会话生命周期注入)
> - [ai-plugin/02 - 多平台总览与文件布局](/ai-plugin/02-多平台总览与文件布局)

## 本章概述

> 上一章我们写了 brainstorming skill——一个 165 行的 Markdown 指令包。但**光有 skill 文件躺在那里，agent 怎么知道它的存在**？答案是 hook。superpowers 的核心 trick 是用 `SessionStart` hook 在每次会话启动时**主动注入**「**You have superpowers. Here's how to use skills...**」的提示，让 agent 立刻知道「**该按需加载 `skills/<x>/SKILL.md`**」。本章**手把手复刻**这个 hook——从最简的 `echo` 版到能跨 Windows / Unix 跑的 polyglot 版本，每一步都拆开讲。读完后你能写出「**让 skill 变活**」的钩子。

## 一、为什么需要 hook

先理解 hook 解决的**根本问题**：SKILL.md **本身不会被自动加载**。

回忆 [04 - SKILL.md 系统](/ai-plugin/04-SKILLmd系统按需加载指令) 讲的「**渐进式披露**」——agent **平时只看到** skill 的 frontmatter（一行 description），**正文不进入 context**。只有当 agent **判断**某个 skill 适用，才会用 `Skill` 工具去 `Read` 它。

但 agent 怎么知道**有 skills 这件事**？答案是：**没人告诉它**。

> 类比：一个新员工入职，桌上放了一堆「**部门手册**」——SKILL.md 就是手册，但没人告诉他「**有手册这回事**」。hook 就是入职培训——HR 在员工入职第一天告诉他「**桌上有手册，遇到问题去查**」。

**superpowers 的方案**：

- 在 `hooks/hooks.json` 注册 `SessionStart` 钩子
- 钩子执行 `session-start` 脚本
- 脚本读 `skills/using-superpowers/SKILL.md` 的内容
- 把内容打包成 JSON 输出
- harness 解析 JSON，把 `additionalContext` 字段塞进 agent 的 context window
- agent 现在知道「**有 skills 这套机制，遇到问题就 `Read` SKILL.md**」

**没有这个 hook**，agent 看不到 `using-superpowers/SKILL.md`——它甚至不知道 `skills/` 目录存在。

## 二、v1：最简 echo 版

我们先写**最简版**——一个 `hooks/hooks.json` + 一个 `session-start.bat` / `session-start.sh`，只输出固定字符串。

### 2.1 创建 hooks.json

`D:\whf\my-plugin\hooks\hooks.json`：

```json
{
  "hooks": {
    "SessionStart": [
      {
        "matcher": "startup|clear|compact",
        "hooks": [
          {
            "type": "command",
            "command": "\"${CLAUDE_PLUGIN_ROOT}/hooks/session-start.sh\"",
            "async": false
          }
        ]
      }
    ]
  }
}
```

**字段详解**：

| 字段            | 含义                                                              |
| --------------- | ----------------------------------------------------------------- |
| `SessionStart`  | harness 事件名，驼峰                                              |
| `matcher`       | 触发时机筛选——`startup\|clear\|compact` 表示启动 / 清空 / 压缩上下文时都触发 |
| `hooks`         | 实际执行的动作数组（可以多个）                                     |
| `type: command` | 跑命令行                                                            |
| `command`       | 命令字符串，`${CLAUDE_PLUGIN_ROOT}` 是 harness 注入的环境变量       |
| `async: false`  | 同步等待结果（vs `async: true` 后台跑）                            |

### 2.2 创建 session-start.sh

`D:\whf\my-plugin\hooks\session-start.sh`：

```bash
#!/usr/bin/env bash
echo '{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"You have my-plugin. Use the Skill tool to load skills."}}'
```

就这一行。**Windows** 下还需要 `.bat` 或 `.cmd` 版本（harness 在 Windows 上默认不会用 bash）：

`D:\whf\my-plugin\hooks\session-start.bat`：

```batch
@echo off
echo {"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"You have my-plugin. Use the Skill tool to load skills."}}
```

### 2.3 v1 局限

- 写死了提示字符串——**每次都注入同一句话**。如果 `using-superpowers/SKILL.md` 改了，hook 不会跟着改。
- Windows 用户需要 `.bat` + `.sh` 两个文件——**维护成本翻倍**。
- 注入的字符串里如果有特殊字符（引号、换行），`echo` 直接输出会**破坏 JSON 格式**。

下面我们逐个解决。

## 三、v2：读 SKILL.md 注入版

v2 让 hook **从 `SKILL.md` 读内容再注入**——这样改 SKILL.md 不用动 hook。

### 3.1 Bash 版（Unix）

`D:\whf\my-plugin\hooks\session-start`（**无扩展名**，原因见下文）：

```bash
#!/usr/bin/env bash
# SessionStart hook for my-plugin

set -euo pipefail

# 1. 找到 plugin 根目录
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PLUGIN_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

# 2. 读 using-superpowers 的 SKILL.md
using_superpowers_content=$(cat "${PLUGIN_ROOT}/skills/using-superpowers/SKILL.md")

# 3. 构造 session context
session_context="<EXTREMELY_IMPORTANT>
You have my-plugin.

**Below is the full content of your 'my-plugin:using-superpowers' skill - your introduction to using skills. For all other skills, use the 'Skill' tool:**

${using_superpowers_content}
</EXTREMELY_IMPORTANT>"

# 4. 用 jq 安全生成 JSON（如果可用）
if command -v jq >/dev/null 2>&1; then
  jq -n \
    --arg ctx "$session_context" \
    --arg ev "SessionStart" \
    '{hookSpecificOutput: {hookEventName: $ev, additionalContext: $ctx}}'
else
  # 5. 退化方案：手工转义
  escaped=$(echo "$session_context" | sed 's/\\/\\\\/g; s/"/\\"/g; s/$/\\n/' | tr -d '\n' | sed 's/\\n$//')
  printf '{\n  "hookSpecificOutput": {\n    "hookEventName": "SessionStart",\n    "additionalContext": "%s"\n  }\n}\n' "$escaped"
fi
```

**关键设计**：

- **无扩展名**：superpowers 的所有 hook 脚本都**没有 `.sh` 后缀**——因为 Claude Code 在 Windows 上检测到 `.sh` 会**自动** prepend `bash` 跑，但我们的脚本第一行就是 `#!/usr/bin/env bash`，重复了。**无扩展名**避开这个自动检测。
- **`set -euo pipefail`**：任何错误立即失败，不让半截 JSON 进 context
- **`jq` 优先**：用 `jq` 安全构造 JSON，避免手工转义出错
- **退化方案**：没有 `jq` 时手工转义（`\\` → `\\\\`、`"` → `\\"`、换行 → `\\n`）

### 3.2 为什么文件名要无扩展名

这是 superpowers 的隐藏细节。在 `run-hook.cmd`（[文件路径](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/hooks/run-hook.cmd)）的注释里写得很清楚：

```
REM Hook scripts use extensionless filenames (e.g. "session-start" not
REM "session-start.sh") so Claude Code's Windows auto-detection -- which
REM prepends "bash" to any command containing .sh -- doesn't interfere.
```

**翻译**：Windows 上 Claude Code 看到命令里有 `.sh` 会**自动 prepend `bash`**——但你的脚本已经有 `#!/usr/bin/env bash` shebang，**两个 bash 一起跑会报错**。**用无扩展名**避开这个自动行为。

### 3.3 修改 hooks.json 指向新脚本

```json
{
  "hooks": {
    "SessionStart": [
      {
        "matcher": "startup|clear|compact",
        "hooks": [
          {
            "type": "command",
            "command": "\"${CLAUDE_PLUGIN_ROOT}/hooks/session-start\"",
            "async": false
          }
        ]
      }
    ]
  }
}
```

注意 `command` 末尾**没有 `.sh` 后缀**——保持一致。

### 3.4 v2 局限

- 仍是 Unix-only——Windows 用户**用不了**
- 手工转义函数**脆弱**——遇到 `\`、`"`、换行之外的特殊字符可能挂
- 没有跨平台分支（Cursor / Codex / Copilot 的 JSON 格式不同）

下面我们用 superpowers 的真版解决所有问题。

## 四、v3：cross-platform polyglot + 多平台 JSON 格式

v3 完整复刻 superpowers 的方案：**一个 `run-hook.cmd` 启动器 + 一个无扩展名的 bash 脚本**，**Windows / Unix 都能跑**。

### 4.1 目录结构

```
hooks/
├── hooks.json          ← Claude Code / Codex 入口
├── hooks-cursor.json   ← Cursor 入口（snake_case 字段名）
├── run-hook.cmd        ← polyglot 启动器
└── session-start       ← 真正的 hook 逻辑（bash）
```

### 4.2 run-hook.cmd —— polyglot 启动器

`D:\whf\whf-study\ai-plugin\hooks\run-hook.cmd`（完整版，复刻 superpowers）：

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

这个文件**既是合法的 batch 脚本，也是合法的 bash 脚本**——polyglot 技巧。

#### 4.2.1 polyglot 怎么工作

`CMDBLOCK` 标签是关键。拆开看：

**Windows cmd.exe 看这个文件**：

```batch
: << 'CMDBLOCK'              ← 跳到标签 CMDBLOCK（但没有这个标签，所以是注释）
@echo off
REM ...
if ...
if ...
CMDBLOCK                     ← 标签定义（但前面是 goto，所以这行不可达）
```

- cmd 看到 `:` 开头的行—— 这是**标签**声明，但前面的 `:` 后接 `<<` 实际是错语法
- 等等—— `:` 在 cmd 里是 `goto` 标签，但**没有 `<<` 语法**——所以 cmd 看到这一行会**报错**吗？

**重看**：其实 `:` 单独一行是合法 batch 命令——`:` 是 batch 的「**什么也不做**」命令（类似 bash 的 `true`）。所以：

- `:` 执行（什么也不做）
- `<< 'CMDBLOCK'` —— cmd 不认识，**作为参数传给 `:` 命令**（被忽略）
- `@echo off` —— 关闭命令回显
- `REM ...` —— 注释
- `if ...` —— 真正的逻辑
- ...
- `CMDBLOCK` —— 又一个参数（被忽略）

**bash 看这个文件**：

```bash
: << 'CMDBLOCK'              ← here-doc，CMDBLOCK 之前的内容被当作 here-doc 输入
@echo off
REM ...
CMDBLOCK                     ← here-doc 结束符

# Unix: run the named script directly
SCRIPT_DIR=...
exec bash "${SCRIPT_DIR}/${SCRIPT_NAME}" "$@"
```

- `:` 是 no-op
- `<< 'CMDBLOCK' ... CMDBLOCK` 是 here-doc——here-doc 的内容**被传给 stdin 但不被执行**（`:` 不读 stdin，所以完全丢弃）
- 下面真正的 bash 代码才开始执行

**类比 JS**：

```js
// 假装是 polyglot
true;`CMDBLOCK
@echo off
REM ...
CMDBLOCK`;

// 真正的 JS
console.log("hello");
```

- 在某种解释器里，`` `CMDBLOCK...CMDBLOCK` `` 是模板字符串，**被丢弃**
- 在另一种解释器里，模板字符串不识别，整个块是注释

> 完整 polyglot 教程见 [08.2 - run-hook.cmd 详解](#8-run-hookcmd-详解)，下面我们看真正的 hook 逻辑。

### 4.3 session-start —— 真正的 hook 逻辑

`D:\whf\whf-study\ai-plugin\hooks\session-start`（无扩展名，复刻 superpowers）：

```bash
#!/usr/bin/env bash
# SessionStart hook for my-plugin

set -euo pipefail

# Determine plugin root directory
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PLUGIN_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

# Check if legacy skills directory exists and build warning
warning_message=""
legacy_skills_dir="${HOME}/.config/superpowers/skills"
if [ -d "$legacy_skills_dir" ]; then
    warning_message="\n\n<important-reminder>IN YOUR FIRST REPLY AFTER SEEING THIS MESSAGE YOU MUST TELL THE USER:⚠️ **WARNING:** ...</important-reminder>"
fi

# Read using-superpowers content
using_superpowers_content=$(cat "${PLUGIN_ROOT}/skills/using-superpowers/SKILL.md" 2>&1 || echo "Error reading using-superpowers skill")

# Escape string for JSON embedding using bash parameter substitution.
# Each ${s//old/new} is a single C-level pass - orders of magnitude
# faster than the character-by-character loop this replaces.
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
session_context="<EXTREMELY_IMPORTANT>\nYou have my-plugin.\n\n**Below is the full content of your 'my-plugin:using-superpowers' skill - your introduction to using skills. For all other skills, use the 'Skill' tool:**\n\n${using_superpowers_escaped}\n\n${warning_escaped}\n</EXTREMELY_IMPORTANT>"

# Output context injection as JSON.
# Cursor hooks expect additional_context (snake_case).
# Claude Code hooks expect hookSpecificOutput.additionalContext (nested).
# Copilot CLI (v1.0.11+) and others expect additionalContext (top-level, SDK standard).
# Claude Code reads BOTH additional_context and hookSpecificOutput without
# deduplication, so we must emit only the field the current platform consumes.
#
# Uses printf instead of heredoc to work around bash 5.3+ heredoc hang.
# See: https://github.com/obra/superpowers/issues/571
if [ -n "${CURSOR_PLUGIN_ROOT:-}" ]; then
  # Cursor sets CURSOR_PLUGIN_ROOT (may also set CLAUDE_PLUGIN_ROOT)
  printf '{\n  "additional_context": "%s"\n}\n' "$session_context"
elif [ -n "${CLAUDE_PLUGIN_ROOT:-}" ] && [ -z "${COPILOT_CLI:-}" ]; then
  # Claude Code sets CLAUDE_PLUGIN_ROOT without COPILOT_CLI
  printf '{\n  "hookSpecificOutput": {\n    "hookEventName": "SessionStart",\n    "additionalContext": "%s"\n  }\n}\n' "$session_context"
else
  # Copilot CLI (sets COPILOT_CLI=1) or unknown platform — SDK standard format
  printf '{\n  "additionalContext": "%s"\n}\n' "$session_context"
fi

exit 0
```

**5 个核心模块**：

1. **路径解析**（`SCRIPT_DIR` / `PLUGIN_ROOT`）
2. **warning 构造**（可选——检查老的 skills 目录）
3. **SKILL.md 读取** + `escape_for_json` 转义
4. **构造 session_context**（`<EXTREMELY_IMPORTANT>` 包裹）
5. **平台分支**（Cursor / Claude Code / Copilot / 其它）

下面逐个拆解。

## 五、escape_for_json 函数详解

这是 superpowers 的**精华函数**——把任意字符串安全地嵌入 JSON 字符串字段：

```bash
escape_for_json() {
    local s="$1"
    s="${s//\\/\\\\}"     # 1. 反斜杠 \ → \\
    s="${s//\"/\\\"}"     # 2. 双引号 " → \"
    s="${s//$'\n'/\\n}"   # 3. 换行 → \n
    s="${s//$'\r'/\\r}"   # 4. 回车 → \r
    s="${s//$'\t'/\\t}"   # 5. 制表符 → \t
    printf '%s' "$s"
}
```

### 5.1 `${s//old/new}` 是什么

Bash 的「**参数替换**」语法——`${var//pattern/replacement}` 表示**全局替换** `pattern` 为 `replacement`。

```bash
s="hello world"
echo "${s//o/0}"     # hell0 w0rld
```

**关键优势**：**单次 C 级操作**，比字符循环快几个数量级。superpowers 的注释里直接说：

```
# Each ${s//old/new} is a single C-level pass - orders of magnitude
# faster than the character-by-character loop this replaces.
```

### 5.2 为什么是这 5 个替换

JSON 字符串字段的转义规则（[RFC 8259](https://datatracker.ietf.org/doc/html/rfc8259#section-7)）：

| 原始字符 | JSON 转义 | 原因                                       |
| -------- | --------- | ------------------------------------------ |
| `\`      | `\\`      | 反斜杠是转义前缀本身，必须先转               |
| `"`      | `\"`      | 双引号是字符串边界，必须转                   |
| 换行     | `\n`      | JSON 字符串不允许裸换行                     |
| 回车     | `\r`      | JSON 字符串不允许裸回车                     |
| 制表符   | `\t`      | JSON 字符串不允许裸制表符                   |

**顺序很重要**：必须**先转 `\`**！否则后续转 `\\n` 时会先把已经转的 `\\` 弄错。

```bash
# ❌ 错：先转 \n 会把后面的 \n 转义错乱
s="${s//\n/\\n}"   # \n → \\n
s="${s//\\/\\\\}"   # \\ → \\\\ —— 现在 \\n 又被双重转义了

# ✅ 对：先转 \
s="${s//\\/\\\\}"   # \ → \\
s="${s//\n/\\n}"   # \n → \\n —— 这时 \n 还在，但转义正常
```

### 5.3 `$'\n'` 是什么

`$'\n'` 是 bash 的 **ANSI-C quoting**——把 `\n` 解释成真实的换行符（一个字符）。所以：

```bash
s="line1
line2"
echo "${s//$'\n'/\\n}"   # line1\nline2
```

**对比**：

```bash
s="line1\nline2"   # 这里是字面 "\n" 两个字符，不是换行
echo "${s//\n/\\n}" # 没效果，因为没有真实换行符
```

### 5.4 为什么不直接用 jq

很多场景下 `jq` 是更好的选择（自动处理所有转义）：

```bash
using_superpowers_content=$(cat "${PLUGIN_ROOT}/skills/using-superpowers/SKILL.md")
jq -n \
  --arg ctx "$using_superpowers_content" \
  --arg ev "SessionStart" \
  '{hookSpecificOutput: {hookEventName: $ev, additionalContext: $ctx}}'
```

但 superpowers 选择**手写转义**——原因是**性能**和**依赖最小化**：

- `jq` 不一定预装（尤其在 Windows 的 Git Bash 环境）
- 转义函数 5 行 bash 就能搞定，依赖更少
- 大字符串（SKILL.md 经常 100+ KB）时手工转义**比 jq 调用快**

> **经验法则**：小字符串用 `jq`，大字符串用 `escape_for_json`。

## 六、平台分支详解

superpowers 的 hook 根据**环境变量**决定输出 JSON 格式：

```bash
if [ -n "${CURSOR_PLUGIN_ROOT:-}" ]; then
  # Cursor
  printf '{\n  "additional_context": "%s"\n}\n' "$session_context"
elif [ -n "${CLAUDE_PLUGIN_ROOT:-}" ] && [ -z "${COPILOT_CLI:-}" ]; then
  # Claude Code
  printf '{\n  "hookSpecificOutput": {\n    "hookEventName": "SessionStart",\n    "additionalContext": "%s"\n  }\n}\n' "$session_context"
else
  # Copilot CLI / 其它
  printf '{\n  "additionalContext": "%s"\n}\n' "$session_context"
fi
```

### 6.1 三种 JSON 输出格式

| 平台            | 字段路径                              | 例子                                                                                       |
| --------------- | ------------------------------------- | ------------------------------------------------------------------------------------------ |
| Claude Code     | `hookSpecificOutput.additionalContext` | `{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"..."}}`         |
| Cursor          | `additional_context`（snake_case）    | `{"additional_context":"..."}`                                                              |
| Copilot CLI / 其它 | `additionalContext`（top-level）   | `{"additionalContext":"..."}`                                                              |

**为什么 Cursor 字段名不同**？

- Cursor 的 hooks 协议是**更早的**——沿用了 `additional_context` 命名（snake_case）
- Claude Code 是**较新的**——用了**嵌套的** `hookSpecificOutput` 字段（为了**多事件类型**共用同一个 JSON 结构）
- Copilot CLI 用了 SDK 标准——**top-level** `additionalContext`（camelCase）

### 6.2 `${CLAUDE_PLUGIN_ROOT:-}` 是什么

`${VAR:-default}` 是 bash 的「**如果未设置则用默认值**」语法。`${CLAUDE_PLUGIN_ROOT:-}` 表示「**如果 `CLAUDE_PLUGIN_ROOT` 未设置或为空，视为空字符串**」。

```bash
[ -n "${CURSOR_PLUGIN_ROOT:-}" ]   # 如果 CURSOR_PLUGIN_ROOT 非空
[ -z "${COPILOT_CLI:-}" ]          # 如果 COPILOT_CLI 为空
```

**为什么需要 `:-`？** 因为 bash 默认**未定义变量**展开为空字符串，但 `-z` 检查会**报错「unbound variable」**——尤其在 `set -u` 模式下。`${VAR:-}` 显式处理未定义情况。

### 6.3 关键注释：Claude Code 双重读取

superpowers 的注释里有一条很关键的设计说明：

```
# Claude Code reads BOTH additional_context and hookSpecificOutput without
# deduplication, so we must emit only the field the current platform consumes.
```

**翻译**：Claude Code 会**同时**读 `additional_context` 和 `hookSpecificOutput.additionalContext`——如果两个都有，**会重复注入**。所以**必须只发一个**。

这是**只有读过源码**才会知道的细节——superpowers 把它写在注释里就是为了避免后人踩坑。

### 6.4 printf vs heredoc

superpowers 用 `printf` 而不是 heredoc：

```bash
# ✅ 用 printf
printf '{\n  "additional_context": "%s"\n}\n' "$session_context"

# ❌ 不用 heredoc
cat <<EOF
{
  "additional_context": "$session_context"
}
EOF
```

**为什么**？superpowers 的注释（[issue #571](https://github.com/obra/superpowers/issues/571)）：

```
# Uses printf instead of heredoc to work around bash 5.3+ heredoc hang.
```

**bash 5.3+** 在某些场景下 heredoc 会**挂起**（已知 bug）——`printf` 不受影响。

## 七、运行流程图

整个 hook 的运行流程（dot 图）：

```dot
digraph session_start {
    "User opens Claude Code" [shape=box];
    "SessionStart event fires" [shape=box];
    "harness reads hooks.json" [shape=box];
    "Platform: Windows?" [shape=diamond];
    "run-hook.cmd (batch)" [shape=box];
    "Find Git Bash" [shape=box];
    "run-hook.cmd (bash)" [shape=box];
    "Bash found?" [shape=diamond];
    "exec session-start" [shape=box];
    "Read using-superpowers/SKILL.md" [shape=box];
    "escape_for_json" [shape=box];
    "CURSOR_PLUGIN_ROOT set?" [shape=diamond];
    "Output Cursor JSON" [shape=box];
    "CLAUDE_PLUGIN_ROOT set, COPILOT_CLI not set?" [shape=diamond];
    "Output Claude JSON" [shape=box];
    "Output Copilot JSON" [shape=box];
    "Harness parses additionalContext" [shape=box];
    "Inject into agent context" [shape=box];

    "User opens Claude Code" -> "SessionStart event fires";
    "SessionStart event fires" -> "harness reads hooks.json";
    "harness reads hooks.json" -> "Platform: Windows?";
    "Platform: Windows?" -> "run-hook.cmd (batch)" [label="yes"];
    "Platform: Windows?" -> "run-hook.cmd (bash)" [label="no"];
    "run-hook.cmd (batch)" -> "Find Git Bash";
    "Find Git Bash" -> "Bash found?";
    "Bash found?" -> "exec session-start" [label="yes"];
    "Bash found?" -> "Silent exit (no SessionStart injection)" [label="no"];
    "Bash found?" -> "exec session-start";
    "run-hook.cmd (bash)" -> "exec session-start";
    "exec session-start" -> "Read using-superpowers/SKILL.md";
    "Read using-superpowers/SKILL.md" -> "escape_for_json";
    "escape_for_json" -> "CURSOR_PLUGIN_ROOT set?";
    "CURSOR_PLUGIN_ROOT set?" -> "Output Cursor JSON" [label="yes"];
    "CURSOR_PLUGIN_ROOT set?" -> "CLAUDE_PLUGIN_ROOT set, COPILOT_CLI not set?" [label="no"];
    "CLAUDE_PLUGIN_ROOT set, COPILOT_CLI not set?" -> "Output Claude JSON" [label="yes"];
    "CLAUDE_PLUGIN_ROOT set, COPILOT_CLI not set?" -> "Output Copilot JSON" [label="no"];
    "Output Cursor JSON" -> "Harness parses additionalContext";
    "Output Claude JSON" -> "Harness parses additionalContext";
    "Output Copilot JSON" -> "Harness parses additionalContext";
    "Harness parses additionalContext" -> "Inject into agent context";
}
```

**关键观察**：

- Windows 路径要 **3 个 fallback**（`C:\Program Files\Git\bin\bash.exe` → `C:\Program Files (x86)\Git\bin\bash.exe` → `where bash`）
- 找不到 bash 时**静默退出**——plugin 仍然能用，只是不注入 SessionStart context
- 平台分支是**单向 if-elif-else**——只发当前平台消费的字段

## 八、run-hook.cmd 详解

回到 `run-hook.cmd`（[文件路径](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/hooks/run-hook.cmd)），逐行解释：

### 8.1 头部 polyglot

```batch
: << 'CMDBLOCK'
```

- Windows cmd：`:` 是 no-op，整行是合法命令
- bash：`:` + `<< 'CMDBLOCK'` 是「**here-doc 输入丢弃**」——内容到下一个 `CMDBLOCK` 之前都被视为 here-doc，但 stdin 被丢弃

### 8.2 Windows 启动 bash 的 3 个 fallback

```batch
if exist "C:\Program Files\Git\bin\bash.exe" (
    "C:\Program Files\Git\bin\bash.exe" "%HOOK_DIR%%~1" %2 %3 %4 %5 %6 %7 %8 %9
    exit /b %ERRORLEVEL%
)
if exist "C:\Program Files (x86)\Git\bin\bash.exe" (
    "C:\Program Files (x86)\Git\bin\bash.exe" "%HOOK_DIR%%~1" %2 %3 %4 %5 %6 %7 %8 %9
    exit /b %ERRORLEVEL%
)

where bash >nul 2>nul
if %ERRORLEVEL% equ 0 (
    bash "%HOOK_DIR%%~1" %2 %3 %4 %5 %6 %7 %8 %9
    exit /b %ERRORLEVEL%
)
```

**3 个查找路径**：

1. **`C:\Program Files\Git\bin\bash.exe`**—— Git for Windows 的标准安装路径（64-bit）
2. **`C:\Program Files (x86)\Git\bin\bash.exe`**—— 32-bit Git for Windows
3. **`where bash`**—— 用户自定义安装的 bash（MSYS2 / Cygwin / WSL 等）

**`%HOOK_DIR%%~1`** 是 batch 的参数拼接——`%~1` 是**去掉引号的第一个参数**（脚本名），`%HOOK_DIR%` 是当前脚本所在目录（`%~dp0`）。

**`%2 %3 ... %9`**—— 透传第 2 到第 9 个参数（bash 接受最多 9 个）。

**找不到 bash 时**：

```batch
exit /b 0
```

**静默退出**（return code 0）——plugin 仍然能加载，只是 `SessionStart` 不注入 context。**不报错**——避免破坏用户体验。

> 为什么不报错？superpowers 的设计哲学：**「**graceful degradation**」**——能跑就跑，跑不起来也别让 plugin 装不上。

### 8.3 Unix 路径

```bash
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
SCRIPT_NAME="$1"
shift
exec bash "${SCRIPT_DIR}/${SCRIPT_NAME}" "$@"
```

**`exec`** 替换当前进程——`run-hook.cmd` 自身变成 `bash session-start "$@"`。比 fork 一个子进程再 wait 更快。

**`shift`** 移除第一个参数（脚本名），剩下的是透传给 `session-start` 的。

## 九、修改 hooks.json 指向 run-hook.cmd

`D:\whf\my-plugin\hooks\hooks.json`：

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

**注意 `command` 末尾**：

- 不是 `session-start.sh`
- 不是 `session-start.bat`
- 是 `session-start`（**无扩展名**）

`run-hook.cmd` 接收 `session-start` 作为第一个参数，找到对应脚本并执行。

## 十、给 Cursor 写 hooks-cursor.json

`D:\whf\my-plugin\hooks\hooks-cursor.json`：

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

**关键差异**：

| 字段              | Claude Code         | Cursor           |
| ----------------- | ------------------- | ---------------- |
| 事件名            | `SessionStart`（驼峰）| `sessionStart`（**小写驼峰**）|
| 顶层结构          | `hooks.SessionStart` | `hooks.sessionStart` |
| matcher           | 需要               | **不需要**       |
| type              | 需要 `command`      | **不需要**（直接 `command` 字段） |
| hooks 数组        | 需要               | **不需要**（直接对象数组） |

**Cursor 的 hooks JSON 整体更扁**——少一层嵌套。

## 十一、调试 hook

### 11.1 看 hook 是否执行

最简单：让 hook 输出一个**独特的字符串**到 stderr，然后在 Claude Code 里看：

```bash
# 临时改 session-start 末尾
echo "DEBUG: hook ran at $(date)" >&2
```

新开会话后，如果看到日志里有 `DEBUG: hook ran at ...`——hook 跑起来了。

### 11.2 看 hook 输出

hook 的 stdout 会被 harness 解析为 JSON。把 JSON 也输出到 stderr 调试：

```bash
# 临时改 session-start 的 printf 之前
echo "DEBUG JSON: ${session_context}" >&2
```

这样能看到「**agent 实际收到的字符串**」长什么样。

### 11.3 常见错误

| 现象                            | 原因                                                |
| ------------------------------- | --------------------------------------------------- |
| hook 没执行                     | `hooks.json` 路径错 / SessionStart 拼错             |
| hook 跑但 agent 没反应          | JSON 输出格式错（少字段、多了字段、转义错）          |
| Windows 上 hook 跑不了         | 找不到 Git Bash                                    |
| 转义错乱（agent 看到乱码）      | `escape_for_json` 漏了某字符                        |
| 注入内容里有多余的反斜杠        | 转义函数顺序错（先转 \n 再转 \）                    |
| 平台不生效（Cursor / Codex）    | 字段名拼错 / 没写平台分支                            |

### 11.4 PowerShell 调试命令

```powershell
# 直接跑 session-start 看输出
$env:CLAUDE_PLUGIN_ROOT = "D:\whf\my-plugin"
& "D:\whf\my-plugin\hooks\run-hook.cmd" session-start

# 看返回的 JSON 是否合法
& "D:\whf\my-plugin\hooks\run-hook.cmd" session-start | ConvertFrom-Json
```

如果 `ConvertFrom-Json` 报错——**JSON 不合法**，问题在 `escape_for_json` 或 `printf` 格式串。

## 十二、hook 在 agent 生命周期里的位置

理解 hook 在 agent 启动流程里的位置：

```dot
digraph agent_lifecycle {
    "User opens Claude Code" [shape=ellipse];
    "Load settings.json" [shape=box];
    "Load plugins from cache" [shape=box];
    "For each plugin: read .claude-plugin/plugin.json" [shape=box];
    "SessionStart event fires" [shape=box];
    "Read hooks.json" [shape=box];
    "Execute SessionStart commands" [shape=box];
    "Collect hook stdout (JSON)" [shape=box];
    "Parse hookSpecificOutput.additionalContext" [shape=box];
    "Append to system prompt" [shape=box];
    "Agent ready for user message" [shape=ellipse];
    "User types message" [shape=ellipse];
    "Skill tool invoked?" [shape=diamond];
    "Read SKILL.md" [shape=box];
    "Inject SKILL.md into context" [shape=box];
    "Agent uses skill instructions" [shape=box];
    "Agent responds" [shape=ellipse];

    "User opens Claude Code" -> "Load settings.json";
    "Load settings.json" -> "Load plugins from cache";
    "Load plugins from cache" -> "For each plugin: read .claude-plugin/plugin.json";
    "For each plugin: read .claude-plugin/plugin.json" -> "SessionStart event fires";
    "SessionStart event fires" -> "Read hooks.json";
    "Read hooks.json" -> "Execute SessionStart commands";
    "Execute SessionStart commands" -> "Collect hook stdout (JSON)";
    "Collect hook stdout (JSON)" -> "Parse hookSpecificOutput.additionalContext";
    "Parse hookSpecificOutput.additionalContext" -> "Append to system prompt";
    "Append to system prompt" -> "Agent ready for user message";
    "Agent ready for user message" -> "User types message";
    "User types message" -> "Skill tool invoked?";
    "Skill tool invoked?" -> "Read SKILL.md" [label="yes"];
    "Skill tool invoked?" -> "Agent responds" [label="no"];
    "Read SKILL.md" -> "Inject SKILL.md into context";
    "Inject SKILL.md into context" -> "Agent uses skill instructions";
    "Agent uses skill instructions" -> "Agent responds";
}
```

**观察**：

- `SessionStart` 在 agent **还没收到用户消息前**就执行
- hook 的输出**直接进 system prompt**（不是 user message）
- `Skill` 工具是**用户消息后**才可能被调用的——是「**按需**」
- SessionStart 是「**预先**」注入

## 十三、和 deepagents 第 8 篇的对照

[deepagents/08 - 记忆与人机协作](/deepagents/08-记忆与人机协作) 讲了**会话级状态注入**。本章的 SessionStart hook 是它的**具体实现**：

| deepagents 概念                | 本章对应写法                                  |
| ------------------------------ | --------------------------------------------- |
| 会话级 context 注入            | `SessionStart` hook                          |
| 注入时机（启动时）             | `matcher: "startup\|clear\|compact"`          |
| 注入内容（system prompt 扩展） | `hookSpecificOutput.additionalContext`        |
| 多端兼容（不同平台字段名不同） | 平台分支（Cursor / Claude / Copilot）         |
| 跨 shell 兼容                  | polyglot 启动器（`run-hook.cmd`）             |

> 一句话：**deepagents 第 8 篇讲 context 注入的设计动机，本章讲怎么用 hook 把 skill 内容塞进去**。

## 常见陷阱与最佳实践

- **hook 文件用 `.sh` 扩展名**：Windows 上 Claude Code 会自动 prepend `bash`，与 shebang 冲突。**用无扩展名**。
- **手工转义函数漏字符**：JSON 转义**必须**覆盖 `\` / `"` / 换行 / 回车 / 制表符——少一个就 JSON 不合法。
- **`escape_for_json` 顺序错**：必须**先转 `\`**！否则 `\\n` 会被双重转义。
- **Windows 找不到 bash 直接报错**：应该**静默退出**（return code 0）——plugin 仍能加载，只是没有 SessionStart 注入。
- **同时输出 `additional_context` 和 `hookSpecificOutput.additionalContext`**：Claude Code 会**重复注入**——必须只发一个。
- **用 heredoc 输出 JSON**：bash 5.3+ 有 heredoc hang bug——**用 printf**。
- **不写平台分支**：Cursor 期望 `additional_context`，Claude 期望 `hookSpecificOutput.additionalContext`，**不分支就直接失败**。
- **hook 输出非 JSON**：harness 无法解析，整个 SessionStart 失败。**printf 格式串要严格匹配**。
- **透传参数用 `%2 %3 ... %9`**：batch 只支持 9 个参数，超过的用 `shift` 或 `for` 循环。
- **不要把环境变量当全局变量**：每次 hook 启动**是新 shell**，环境变量不会自动保留——必须用 `${VAR:-}` 显式判空。

## 速查表

| 平台            | JSON 字段路径                              |
| --------------- | ------------------------------------------ |
| Claude Code     | `hookSpecificOutput.additionalContext`     |
| Cursor          | `additional_context`（snake_case）         |
| Copilot CLI / 其它 | `additionalContext`（top-level）        |

| Bash 语法               | 作用                                   |
| ----------------------- | -------------------------------------- |
| `${s//old/new}`         | 全局字符串替换                         |
| `${VAR:-default}`       | VAR 未设置时用 default                 |
| `[ -n "${VAR}" ]`       | VAR 非空                               |
| `[ -z "${VAR}" ]`       | VAR 为空                               |
| `set -euo pipefail`     | 任何错误立即失败                       |
| `exec cmd`              | 替换当前进程                           |
| `shift`                 | 移除第一个位置参数                     |
| `$'\n'`                 | ANSI-C quoting（真实换行符）           |

| 必须转义的字符  | 转义后       | 顺序 |
| --------------- | ------------ | ---- |
| `\`              | `\\`         | 1st  |
| `"`              | `\"`         | 2nd  |
| `\n`（换行）     | `\n`         | 3rd  |
| `\r`（回车）     | `\r`         | 4th  |
| `\t`（制表符）   | `\t`         | 5th  |

| Windows bash 查找顺序                     |
| ----------------------------------------- |
| 1. `C:\Program Files\Git\bin\bash.exe`    |
| 2. `C:\Program Files (x86)\Git\bin\bash.exe` |
| 3. `where bash`（PATH 上的 bash）          |
| 4. 静默退出                                |

| 文件                | 作用                                        |
| ------------------- | ------------------------------------------- |
| `hooks.json`        | Claude Code / Codex 入口（驼峰）            |
| `hooks-cursor.json` | Cursor 入口（snake_case）                   |
| `run-hook.cmd`      | polyglot 启动器（Windows + Unix）            |
| `session-start`     | 真正逻辑（无扩展名 bash 脚本）              |

## 小结

- SessionStart hook 是**让 skill 变活**的关键——它告诉 agent「**有 skills 这件事**」。
- **三层结构**：`hooks.json`（注册） + `run-hook.cmd`（启动器） + `session-start`（逻辑）。
- **polyglot 启动器**：用 `: << 'CMDBLOCK' ... CMDBLOCK` 让一个文件**既是 batch 也是 bash**——Windows / Unix 双兼容。
- **`escape_for_json`** 用 bash 参数替换 `${s//old/new}` 把任意字符串安全嵌入 JSON——**5 个字符、5 行代码、C 级性能**。
- **平台分支**：根据 `CURSOR_PLUGIN_ROOT` / `CLAUDE_PLUGIN_ROOT` / `COPILOT_CLI` 环境变量发不同 JSON 字段。
- **graceful degradation**：找不到 bash 时静默退出，不让 plugin 装不上。

下一篇，把视野扩展到 Codex——同样是 plugin.json，但多了一个 `interface` 字段，能控制 Codex App / CLI 的完整 UI——见 [09 - Codex Plugin 适配](/ai-plugin/09-CodexPlugin适配)。
