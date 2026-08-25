# 12 - 端到端实战：搭建「代码评审」plugin

> 🔗 **想看底层原理？** 本章是**全系列综合实战**——把前 11 章的 manifest / skill / hook / adapter / marketplace **全部串起来**，从空目录到一个能在 Claude Code / Codex / Cursor / OpenCode / Gemini 五端跑的完整 plugin。读完后你应该能把任何 idea 落地成可分发的 plugin。**强烈建议边读边在 PowerShell 里跟着敲**——本章的「**命令行实录**」是真实的、可复现的。
>
> - [03 - 最小可运行 Claude Plugin](/ai-plugin/03-最小可运行ClaudePlugin)（从空目录到 plugin 的基础）
> - [04 - SKILL.md 系统](/ai-plugin/04-SKILLmd系统按需加载指令)（skill 怎么写）
> - [05 - Hooks 体系](/ai-plugin/05-Hooks体系会话生命周期注入)（hook 怎么写）
> - [11 - Marketplace 与分发](/ai-plugin/11-Marketplace与分发)（怎么发布）

## 本章概述

> 前 11 章把 AI Plugin 的每个零件都拆解完了——manifest、skill、hook、adapter、marketplace。本章把它们**焊起来**：从 `D:\whf\code-review-plugin\` 这个空目录开始，**一步步**搭出一个能在五平台（Claude Code / Codex / Cursor / OpenCode / Gemini CLI）跑的「**代码评审**」plugin。包含 3 个 skill（`code-review-checklist` / `security-scan` / `style-enforce`）、1 个 SessionStart hook、完整的跨平台 manifest、`hooks-cursor.json`、OpenCode JS 入口、`.claude-plugin/marketplace.json`。**所有命令**都给了**真实可复现的 PowerShell** 形式。

## 一、需求与设计

### 1.1 目标 plugin 的能力

我们要搭的 plugin 叫 **`code-review-plugin`**——给 AI agent 提供**系统化的代码评审**能力：

| Skill                  | 用途                                                                 |
| ---------------------- | -------------------------------------------------------------------- |
| `code-review-checklist` | 通用代码评审清单（功能正确性、边界、错误处理、可读性、测试）             |
| `security-scan`         | 安全扫描（OWASP Top 10：注入、XSS、SSRF、密钥泄露等）                   |
| `style-enforce`         | 代码风格强制（命名、注释、commit message、PR 描述）                     |

**触发场景**：

- 用户说「**review 一下这个 PR**」→ 触发 `code-review-checklist` + `security-scan`
- 用户说「**这个函数写得规范吗**」→ 触发 `code-review-checklist` + `style-enforce`
- 用户说「**这个 API 有安全风险吗**」→ 触发 `security-scan`

### 1.2 设计 manifest

四平台 manifest 都要写：

| 文件                                | 平台          | 作用                       |
| ----------------------------------- | ------------- | -------------------------- |
| `.claude-plugin/plugin.json`        | Claude Code   | 标识 plugin 元数据          |
| `.claude-plugin/marketplace.json`   | Claude / Codex | marketplace 元数据          |
| `.codex-plugin/plugin.json`         | Codex         | Codex 专用（含 `interface`） |
| `.cursor-plugin/plugin.json`        | Cursor        | Cursor 专用（含 `hooks` 指向） |
| `package.json`                      | OpenCode      | npm 元数据                  |
| `.opencode/plugins/cr-plugin.js`    | OpenCode      | JS 入口                     |
| `gemini-extension.json`             | Gemini        | 极简 manifest                |
| `GEMINI.md`                         | Gemini        | 启动 context                |

加上 1 个 hook 文件、3 个 skill 目录、1 份 README、1 份 LICENSE。

**完整目录结构**（最后会长这样）：

```
code-review-plugin/
├── .claude-plugin/
│   ├── plugin.json
│   └── marketplace.json
├── .codex-plugin/
│   └── plugin.json
├── .cursor-plugin/
│   └── plugin.json
├── .opencode/
│   └── plugins/
│       └── cr-plugin.js
├── hooks/
│   ├── hooks.json
│   ├── hooks-cursor.json
│   ├── run-hook.cmd
│   └── session-start
├── skills/
│   ├── bootstrap/
│   │   └── SKILL.md
│   ├── code-review-checklist/
│   │   └── SKILL.md
│   ├── security-scan/
│   │   └── SKILL.md
│   └── style-enforce/
│       └── SKILL.md
├── assets/
│   └── cr-plugin-small.svg
├── gemini-extension.json
├── GEMINI.md
├── package.json
├── README.md
└── LICENSE
```

**预计 ~22 个文件、~600 行配置/Markdown/JS**。

## 二、Step 1：创建目录骨架

打开 PowerShell：

```powershell
# 设置根目录
$root = "D:\whf\code-review-plugin"
New-Item -ItemType Directory -Path $root -Force

# 创建所有目录
$dirs = @(
  ".claude-plugin",
  ".codex-plugin",
  ".cursor-plugin",
  ".opencode\plugins",
  "hooks",
  "skills\bootstrap",
  "skills\code-review-checklist",
  "skills\security-scan",
  "skills\style-enforce",
  "assets"
)
foreach ($d in $dirs) {
  New-Item -ItemType Directory -Path (Join-Path $root $d) -Force | Out-Null
}

# 验证
Get-ChildItem $root -Recurse -Directory | Select-Object FullName
```

输出：

```
D:\whf\code-review-plugin\.claude-plugin
D:\whf\code-review-plugin\.codex-plugin
D:\whf\code-review-plugin\.cursor-plugin
D:\whf\code-review-plugin\.opencode\plugins
D:\whf\code-review-plugin\assets
D:\whf\code-review-plugin\hooks
D:\whf\code-review-plugin\skills\bootstrap
D:\whf\code-review-plugin\skills\code-review-checklist
D:\whf\code-review-plugin\skills\security-scan
D:\whf\code-review-plugin\skills\style-enforce
```

> 类比 npm：`package.json` + `src/index.js` + `README.md` 三个文件就构成最小可发布的包。我们这个 plugin 多了 `.claude-plugin/`、`.codex-plugin/` 等「**多平台入口**」目录——**plugin 跨平台**的代价就是**多写几份 manifest**。

## 三、Step 2：写 4 个 manifest 文件

### 3.1 `.claude-plugin/plugin.json`

`D:\whf\code-review-plugin\.claude-plugin\plugin.json`：

```json
{
  "name": "code-review-plugin",
  "version": "0.1.0",
  "description": "Systematic code review skills: checklist, security scan, and style enforcement for coding agents",
  "author": {
    "name": "Your Name",
    "email": "you@example.com"
  },
  "homepage": "https://github.com/yourname/code-review-plugin",
  "repository": "https://github.com/yourname/code-review-plugin",
  "license": "MIT",
  "keywords": ["code-review", "security", "style", "checklist", "linting"]
}
```

### 3.2 `.claude-plugin/marketplace.json`

`D:\whf\code-review-plugin\.claude-plugin\marketplace.json`（**自卖自**）：

```json
{
  "name": "code-review-plugin-marketplace",
  "description": "Marketplace for code-review-plugin",
  "owner": {
    "name": "Your Name",
    "email": "you@example.com"
  },
  "plugins": [
    {
      "name": "code-review-plugin",
      "description": "Systematic code review skills: checklist, security scan, and style enforcement for coding agents",
      "version": "0.1.0",
      "source": "./",
      "author": {
        "name": "Your Name",
        "email": "you@example.com"
      },
      "homepage": "https://github.com/yourname/code-review-plugin",
      "repository": "https://github.com/yourname/code-review-plugin",
      "license": "MIT",
      "keywords": ["code-review", "security", "style"]
    }
  ]
}
```

> 关键约束：`name` / `version` / `description` 在 plugin.json 和 marketplace.json 里**完全一致**。手敲两份容易出错——生产环境用脚本同步（详见 [11 - Marketplace 与分发](/ai-plugin/11-Marketplace与分发)）。

### 3.3 `.codex-plugin/plugin.json`

`D:\whf\code-review-plugin\.codex-plugin\plugin.json`：

```json
{
  "name": "code-review-plugin",
  "version": "0.1.0",
  "description": "Systematic code review skills: checklist, security scan, and style enforcement for coding agents",
  "author": {
    "name": "Your Name",
    "email": "you@example.com",
    "url": "https://github.com/yourname"
  },
  "homepage": "https://github.com/yourname/code-review-plugin",
  "repository": "https://github.com/yourname/code-review-plugin",
  "license": "MIT",
  "keywords": ["code-review", "security", "style", "checklist", "linting"],
  "skills": "./skills/",
  "interface": {
    "displayName": "Code Review Plugin",
    "shortDescription": "Systematic code review: checklist, security, style",
    "longDescription": "Provides three skills: code-review-checklist (general review), security-scan (OWASP Top 10), and style-enforce (naming, comments, commit messages). Use when reviewing PRs, before submitting code, or when you want consistent review feedback.",
    "developerName": "Your Name",
    "category": "Coding",
    "capabilities": ["Read", "Grep", "Bash"],
    "defaultPrompt": [
      "Review this PR for code quality issues.",
      "Check this function for security vulnerabilities."
    ],
    "websiteURL": "https://github.com/yourname/code-review-plugin",
    "brandColor": "#10B981",
    "composerIcon": "./assets/cr-plugin-small.svg"
  }
}
```

> `interface` 字段是 **Codex 特色**——声明 UI 元素。`brandColor` 用绿色（`#10B981`）代表「**代码评审**」语义。`composerIcon` 指向 `assets/cr-plugin-small.svg`——一个简单的图标文件。

### 3.4 `.cursor-plugin/plugin.json`

`D:\whf\code-review-plugin\.cursor-plugin\plugin.json`：

```json
{
  "name": "code-review-plugin",
  "displayName": "Code Review Plugin",
  "description": "Systematic code review skills: checklist, security scan, and style enforcement",
  "version": "0.1.0",
  "author": {
    "name": "Your Name",
    "email": "you@example.com"
  },
  "homepage": "https://github.com/yourname/code-review-plugin",
  "repository": "https://github.com/yourname/code-review-plugin",
  "license": "MIT",
  "keywords": ["code-review", "security", "style"],
  "skills": "./skills/",
  "agents": "./agents/",
  "commands": "./commands/",
  "hooks": "./hooks/hooks-cursor.json"
}
```

> 注意 `displayName` 字段（Cursor UI 用）、`hooks` 字段（**显式指向 `hooks-cursor.json`**，不是 `hooks.json`）——这两个是 Cursor 特色。详见 [10 - 其它平台适配](/ai-plugin/10-其它平台适配)。

### 3.5 准备一个简单的 SVG 图标

`D:\whf\code-review-plugin\assets\cr-plugin-small.svg`（Codex `composerIcon` 用）：

```xml
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24">
  <rect x="3" y="3" width="18" height="18" rx="3" fill="#10B981"/>
  <path d="M7 12l3 3 7-7" stroke="white" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
</svg>
```

> 这是个简单的「**带勾的方块**」图标——代表「**checklist 通过**」的语义。Codex `composerIcon` 要求 SVG 格式。

## 四、Step 3：写 3 个 skill + 1 个 bootstrap

### 4.1 `skills/bootstrap/SKILL.md`

**bootstrap** 是 plugin 启动时**自动注入到 agent 上下文**的——告诉 agent「**这个 plugin 包含哪些 skill、何时该用**」。

`D:\whf\code-review-plugin\skills\bootstrap\SKILL.md`：

```markdown
---
name: code-review-plugin-bootstrap
description: Use when starting any conversation with code-review-plugin - establishes that three skills are available (code-review-checklist, security-scan, style-enforce) and tells the agent when to load them
---

# Code Review Plugin

This plugin provides **systematic code review** capabilities for AI coding agents.

## Available Skills

| Skill | When to invoke |
|-------|----------------|
| `code-review-checklist` | User asks for a code review, says "review this PR", "check this code", or wants feedback on code quality |
| `security-scan` | User asks about security, mentions "vulnerability", "XSS", "injection", "auth", or reviews code touching user input / auth / network |
| `style-enforce` | User asks about code style, naming, comments, commit messages, or wants consistency checks |

## When to invoke multiple skills

When reviewing a PR, invoke **all three** in this order:
1. `security-scan` first (critical bugs)
2. `code-review-checklist` second (correctness + design)
3. `style-enforce` last (consistency)

## Output format

Each skill produces a structured review with:
- **Critical** (must fix before merge)
- **Important** (should fix soon)
- **Minor** (nice to have)

Use Markdown headers to separate sections. Be specific — quote the offending line.
```

> **关键设计**：`description` 字段写「**Use when...**」+「**established that three skills are available**」——agent 在会话开始时就知道有哪些 skill 可用，以及何时该加载。

### 4.2 `skills/code-review-checklist/SKILL.md`

`D:\whf\code-review-plugin\skills\code-review-checklist\SKILL.md`：

```markdown
---
name: code-review-checklist
description: Use when reviewing code, a PR, or a function - systematically checks correctness, edge cases, error handling, readability, and test coverage with a structured Critical/Important/Minor report
---

# Code Review Checklist

A systematic review process. Don't skip categories.

## Categories

### 1. Correctness

- Does the code do what its name + signature say?
- Are all branches reachable? Are any dead?
- Are there off-by-one errors in loops / array indexing?
- Does it handle the empty case (empty array, empty string, zero)?

### 2. Edge Cases

- What happens with `null` / `undefined` / `0` / `""` / `[]` / `{}`?
- What if the input is huge (10K elements)? Tiny (1 element)?
- What about Unicode / emoji / multi-byte characters?
- Concurrent access — is the code thread-safe?

### 3. Error Handling

- Are errors caught at the right layer?
- Is error information preserved (not just `catch (e) {}`)?
- Do errors include enough context to debug?
- Are there silent failures (caught errors not logged)?

### 4. Readability

- Are names descriptive? (`user` vs `getUserById`)
- Are magic numbers extracted to constants?
- Is the function < 50 lines? If not, can it be split?
- Is there a comment explaining *why*, not *what*?

### 5. Tests

- Are the new code paths covered by tests?
- Are the tests testing behavior, not implementation?
- Are there tests for the edge cases from category 2?
- Is the test name a sentence describing the behavior?

## Output Format

Group findings by severity. **Always** include severity — don't make the user guess.

### Critical (block merge)

- [file:line] Issue description + suggested fix

### Important (should fix soon)

- [file:line] Issue description + suggested fix

### Minor (nice to have)

- [file:line] Issue description + suggested fix

## Anti-Patterns to Flag

- `try { ... } catch (e) { /* ignore */ }` — silent error swallowing
- `if (x) { return true } else { return false }` — should be `return Boolean(x)` or just `return x`
- Magic numbers without context (`if (retryCount > 3)` — why 3?)
- Functions with > 4 parameters — should be an object
- Comments that describe the *what* not the *why*
```

> **关键设计**：把**领域知识**（5 个类别 + 反模式清单）**写进 skill**——agent 加载后**就**知道评审要看什么，**不需要**自己列。这是 SKILL.md 的核心价值。

### 4.3 `skills/security-scan/SKILL.md`

`D:\whf\code-review-plugin\skills\security-scan\SKILL.md`：

````markdown
---
name: security-scan
description: Use when reviewing code for security vulnerabilities - checks OWASP Top 10 (injection, XSS, SSRF, auth bypass, secrets in code, insecure deserialization) and produces a severity-ranked report
---

# Security Scan

Systematic security review. **Assume code is vulnerable until proven otherwise.**

## OWASP Top 10 Checklist

### 1. Injection (SQL / NoSQL / Command / LDAP)

- [ ] Are user inputs parameterized in SQL queries? (no string concatenation)
- [ ] Are shell commands escaped? (no `exec(\`ls ${userInput}\`)`)
- [ ] Are LDAP queries built from safe APIs?

### 2. Broken Authentication

- [ ] Is password hashed with bcrypt / argon2 (not md5 / sha1)?
- [ ] Is the session token HttpOnly + Secure + SameSite=Strict?
- [ ] Is there rate limiting on auth endpoints?
- [ ] Is there account lockout after N failed attempts?

### 3. Sensitive Data Exposure

- [ ] Are secrets in env vars / secret manager (not in code)?
- [ ] Is HTTPS enforced (no fallback to HTTP)?
- [ ] Are PII fields encrypted at rest?
- [ ] Are logs free of PII / credentials?

### 4. XML External Entities (XXE)

- [ ] Is XML parsing done with safe APIs (not generic DOMParser)?
- [ ] Are external entity references disabled?

### 5. Broken Access Control

- [ ] Is authorization checked at every endpoint (not just at login)?
- [ ] Are IDOR vulnerabilities possible (e.g., `/user/123` lets you see `/user/124`)?
- [ ] Are admin functions protected by role check?

### 6. Security Misconfiguration

- [ ] Are default credentials changed?
- [ ] Is debug mode off in production?
- [ ] Are stack traces not shown to users?

### 7. Cross-Site Scripting (XSS)

- [ ] Is user input HTML-escaped before rendering?
- [ ] Is `dangerouslySetInnerHTML` (React) or `|safe` (Django) avoided?
- [ ] Is Content-Security-Policy header set?

### 8. Insecure Deserialization

- [ ] Are `JSON.parse` inputs validated?
- [ ] Are `pickle.loads` / `eval` / `Function` avoided on user input?

### 9. Known Vulnerable Components

- [ ] Are dependencies up to date? (`npm audit` / `pip-audit`)
- [ ] Are there known CVEs in `package.json` / `requirements.txt`?

### 10. Insufficient Logging & Monitoring

- [ ] Are auth events logged?
- [ ] Are admin actions logged?
- [ ] Are logs free of sensitive data?

## Quick Grep Patterns

Run these to find common issues:

```bash
# Hardcoded secrets
grep -rE "(api[_-]?key|secret|password|token)\s*=\s*['\"]" --include="*.{js,ts,py,go}"

# SQL injection
grep -rE "(SELECT|INSERT|UPDATE|DELETE).*\\+.*['\"]" --include="*.{js,ts,py,go}"

# eval / Function constructor
grep -rE "(eval|new Function)\\(" --include="*.{js,ts}"

# dangerouslySetInnerHTML
grep -rE "dangerouslySetInnerHTML" --include="*.{jsx,tsx}"
```

## Output Format

Same as code-review-checklist: **Critical / Important / Minor**.

Critical = exploitable vulnerability (e.g., SQL injection, hardcoded API key).
Important = potential vulnerability (e.g., missing rate limit).
Minor = hardening suggestion (e.g., add CSP header).
````

### 4.4 `skills/style-enforce/SKILL.md`

`D:\whf\code-review-plugin\skills\style-enforce\SKILL.md`：

````markdown
---
name: style-enforce
description: Use when reviewing code style, naming, comments, commit messages, or PR descriptions - enforces consistent conventions with project-level rules
---

# Style Enforcement

Consistency > personal preference. **Auto-fixable** issues are flagged separately from **judgment** issues.

## Categories

### 1. Naming

- Variables: `camelCase` (JS/TS) / `snake_case` (Python/Ruby)
- Constants: `UPPER_SNAKE_CASE`
- Classes: `PascalCase`
- Files: `kebab-case` for files, `PascalCase` for components
- Booleans: `is*` / `has*` / `should*` prefix (e.g., `isActive`, `hasPermission`)

### 2. Comments

- Comments explain **why**, not **what** (the code shows what)
- No commented-out code (delete it; git remembers)
- No redundant JSDoc that just restates the type
- TODO comments include owner + date: `// TODO(john, 2026-09-01): ...`

### 3. Commit Messages

Follow [Conventional Commits](https://www.conventionalcommits.org/):

```
<type>(<scope>): <description>

[body]

[footer]
```

- `feat:` new feature
- `fix:` bug fix
- `chore:` maintenance (deps, config)
- `docs:` documentation only
- `refactor:` code change that neither fixes a bug nor adds a feature
- `test:` adding tests
- `perf:` performance improvement

Description: imperative mood, lowercase, no period, < 72 chars.

### 4. PR Description

Should include:

```markdown
## What
<one sentence summary>

## Why
<context: why this change is needed>

## How
<technical approach>

## Test
<how to verify>
```

### 5. Code Smells (auto-fixable)

These are flagged as **Minor** with `auto-fixable: true` label:

- Trailing whitespace
- Mixed tabs/spaces
- Inconsistent quote style (`'` vs `"`)
- Missing semicolons (in languages that need them)
- Import order (unsorted)
- Long lines (> 120 chars)

### 6. Code Smells (judgment)

Flagged as **Important** (need human decision):

- Functions > 50 lines
- Files > 500 lines
- Nesting depth > 3
- Parameter count > 4
- God objects (classes with > 10 methods)

## Output Format

Group findings by category + severity:

```
### Naming
- Minor [file:line]: `user_data` should be `userData` (camelCase convention)

### Comments
- Important [file:line]: TODO without owner — add `<owner>, <date>:` prefix
```

For auto-fixable issues, suggest the linter: `eslint --fix`, `prettier --write`, `black .`, etc.
````

## 五、Step 4：写 SessionStart hook

### 5.1 `hooks/hooks.json`（Claude / Codex 用）

`D:\whf\code-review-plugin\hooks\hooks.json`：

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

### 5.2 `hooks/hooks-cursor.json`（Cursor 用）

`D:\whf\code-review-plugin\hooks\hooks-cursor.json`：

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

> **关键差异**：`sessionStart`（camelCase）不是 `SessionStart`，有 `version: 1` 字段，没有 `matcher`。

### 5.3 `hooks/run-hook.cmd`（polyglot 启动器）

`D:\whf\code-review-plugin\hooks\run-hook.cmd`：

```batch
: << 'CMDBLOCK'
@echo off
REM Cross-platform polyglot wrapper for hook scripts.
REM Windows: cmd.exe runs the batch portion, finds bash, and calls it.
REM Unix: shell sees this as a no-op (: is null command) and runs the bash below.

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

REM Try bash on PATH
where bash >nul 2>nul
if %ERRORLEVEL% equ 0 (
    bash "%HOOK_DIR%%~1" %2 %3 %4 %5 %6 %7 %8 %9
    exit /b %ERRORLEVEL%
)

REM No bash found - exit silently
exit /b 0
CMDBLOCK

# Unix: run the named script directly
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
SCRIPT_NAME="$1"
shift
exec bash "${SCRIPT_DIR}/${SCRIPT_NAME}" "$@"
```

> 这个 polyglot 启动器**和 superpowers 一模一样**——已经在生产环境验证过 Windows + Unix 兼容性。详见 [08 - 编写你的第一个 hook](/ai-plugin/08-编写你的第一个hook)。

### 5.4 `hooks/session-start`（核心逻辑）

`D:\whf\code-review-plugin\hooks\session-start`（**注意无扩展名**）：

```bash
#!/usr/bin/env bash
# SessionStart hook for code-review-plugin
# Injects the bootstrap skill content as additional context.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PLUGIN_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

# Read the bootstrap SKILL.md
bootstrap_content=$(cat "${PLUGIN_ROOT}/skills/bootstrap/SKILL.md" 2>&1 || echo "Error reading bootstrap skill")

# Escape for JSON embedding (handles quotes, newlines, backslashes)
escape_for_json() {
    local s="$1"
    s="${s//\\/\\\\}"
    s="${s//\"/\\\"}"
    s="${s//$'\n'/\\n}"
    s="${s//$'\r'/\\r}"
    s="${s//$'\t'/\\t}"
    printf '%s' "$s"
}

bootstrap_escaped=$(escape_for_json "$bootstrap_content")

# Output JSON in the format each platform expects.
# Cursor uses snake_case, Claude uses PascalCase nested, Copilot uses camelCase top-level.
if [ -n "${CURSOR_PLUGIN_ROOT:-}" ]; then
  # Cursor
  printf '{\n  "additional_context": "%s"\n}\n' "$bootstrap_escaped"
elif [ -n "${CLAUDE_PLUGIN_ROOT:-}" ] && [ -z "${COPILOT_CLI:-}" ]; then
  # Claude Code
  printf '{\n  "hookSpecificOutput": {\n    "hookEventName": "SessionStart",\n    "additionalContext": "%s"\n  }\n}\n' "$bootstrap_escaped"
else
  # Copilot CLI or others
  printf '{\n  "additionalContext": "%s"\n}\n' "$bootstrap_escaped"
fi

exit 0
```

> 关键点：脚本**不写死输出格式**——按环境变量分支。**`CURSOR_PLUGIN_ROOT` 必须先判断**（Cursor 同时设置 `CLAUDE_PLUGIN_ROOT`，但 cursor 应该用 cursor 格式）。

## 六、Step 5：写 OpenCode / Gemini 的适配文件

### 6.1 `package.json`（OpenCode 用）

`D:\whf\code-review-plugin\package.json`：

```json
{
  "name": "code-review-plugin",
  "version": "0.1.0",
  "description": "Systematic code review skills: checklist, security scan, and style enforcement",
  "type": "module",
  "main": ".opencode/plugins/cr-plugin.js",
  "author": "Your Name",
  "license": "MIT"
}
```

### 6.2 `.opencode/plugins/cr-plugin.js`（OpenCode 入口）

`D:\whf\code-review-plugin\.opencode\plugins\cr-plugin.js`：

```javascript
/**
 * Code Review Plugin for OpenCode
 *
 * Auto-registers skills directory and injects bootstrap content.
 */

import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Module-level cache for bootstrap content
let _bootstrapCache = undefined;

export const CodeReviewPlugin = async ({ client, directory }) => {
  const skillsDir = path.resolve(__dirname, '../../skills');

  const getBootstrapContent = () => {
    if (_bootstrapCache !== undefined) return _bootstrapCache;

    const bootstrapPath = path.join(skillsDir, 'bootstrap', 'SKILL.md');
    if (!fs.existsSync(bootstrapPath)) {
      _bootstrapCache = null;
      return null;
    }

    const fullContent = fs.readFileSync(bootstrapPath, 'utf8');

    // Strip YAML frontmatter
    const match = fullContent.match(/^---\n[\s\S]*?\n---\n([\s\S]*)$/);
    const content = match ? match[1] : fullContent;

    _bootstrapCache = `<EXTREMELY_IMPORTANT>
You have the code-review-plugin. The bootstrap skill content is included below.
It is ALREADY LOADED - you are currently following it. Do NOT use the skill tool to load "code-review-plugin-bootstrap" again.

${content}

Use OpenCode's native skill tool to load other skills by their names:
- code-review-checklist
- security-scan
- style-enforce
</EXTREMELY_IMPORTANT>`;

    return _bootstrapCache;
  };

  return {
    // Auto-register skills directory (no symlinks needed)
    config: async (config) => {
      config.skills = config.skills || {};
      config.skills.paths = config.skills.paths || [];
      if (!config.skills.paths.includes(skillsDir)) {
        config.skills.paths.push(skillsDir);
      }
    },

    // Inject bootstrap into the first user message
    'experimental.chat.messages.transform': async (_input, output) => {
      const bootstrap = getBootstrapContent();
      if (!bootstrap || !output.messages.length) return;

      const firstUser = output.messages.find(m => m.info.role === 'user');
      if (!firstUser || !firstUser.parts.length) return;

      // Guard: skip if bootstrap already injected
      if (firstUser.parts.some(p => p.type === 'text' && p.text.includes('EXTREMELY_IMPORTANT'))) {
        return;
      }

      const ref = firstUser.parts[0];
      firstUser.parts.unshift({ ...ref, type: 'text', text: bootstrap });
    }
  };
};
```

### 6.3 `gemini-extension.json`（Gemini 用）

`D:\whf\code-review-plugin\gemini-extension.json`：

```json
{
  "name": "code-review-plugin",
  "description": "Systematic code review skills: checklist, security scan, and style enforcement",
  "version": "0.1.0",
  "contextFileName": "GEMINI.md"
}
```

### 6.4 `GEMINI.md`（Gemini context）

`D:\whf\code-review-plugin\GEMINI.md`：

```markdown
@./skills/bootstrap/SKILL.md
@./skills/bootstrap/references/gemini-tools.md
```

> 我们引用一个不存在的 `gemini-tools.md`——下一节创建它。**或者**直接删掉第二行，只用一行。

### 6.5 Gemini 工具映射（可选）

`D:\whf\code-review-plugin\skills\bootstrap\references\gemini-tools.md`：

```markdown
# Gemini CLI Tool Mapping

Skills reference Claude Code tool names. Use your Gemini CLI equivalents:

| Skill references | Gemini CLI equivalent |
|------------------|----------------------|
| `Read` (file reading) | `read_file` |
| `Write` (file creation) | `write_file` |
| `Edit` (file editing) | `replace` |
| `Bash` (run commands) | `run_shell_command` |
| `Grep` (search file content) | `grep_search` |
| `Glob` (search files by name) | `glob` |
| `TodoWrite` (task tracking) | `write_todos` |
| `Skill` tool (invoke a skill) | `activate_skill` |
```

## 七、Step 6：写 README 和 LICENSE

### 7.1 `README.md`

`D:\whf\code-review-plugin\README.md`：

````markdown
# Code Review Plugin

A multi-platform Claude/Codex/Cursor/OpenCode/Gemini plugin that provides systematic
code review capabilities for AI coding agents.

## Skills

- **code-review-checklist** — General code review: correctness, edge cases, errors, readability, tests
- **security-scan** — OWASP Top 10 security review
- **style-enforce** — Naming, comments, commit messages, PR descriptions

## Installation

### Claude Code

```bash
/plugin marketplace add https://github.com/yourname/code-review-plugin
/plugin install code-review-plugin@code-review-plugin-marketplace
```

### Codex

Open `/plugins` UI, search for "code-review-plugin", click Install.

### Cursor

In Cursor Agent chat, run:

```
/add-plugin code-review-plugin
```

### OpenCode

Add to your `opencode.json`:

```json
{
  "plugin": ["code-review-plugin@git+https://github.com/yourname/code-review-plugin.git"]
}
```

### Gemini CLI

```bash
gemini extensions install https://github.com/yourname/code-review-plugin
```

## Usage

Once installed, the bootstrap content is auto-injected at session start. The agent will know to invoke:

- `code-review-checklist` when you say "review this code" or "check this PR"
- `security-scan` when you ask about security / vulnerabilities
- `style-enforce` when you ask about style / naming / commit messages

## License

MIT
````

### 7.2 `LICENSE`

`D:\whf\code-review-plugin\LICENSE`（MIT 标准模板，把年份和作者改一下）：

```
MIT License

Copyright (c) 2026 Your Name

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 八、Step 7：本地加载验证

### 8.1 在 Claude Code 里加载

**方法 A：通过 settings.json**

`~/.claude/settings.json` 加：

```json
{
  "plugins": {
    "code-review-plugin": {
      "path": "D:\\whf\\code-review-plugin"
    }
  }
}
```

**方法 B：通过 marketplace 命令**

```bash
# 在 Claude Code 里
/plugin marketplace add D:\whf\code-review-plugin
/plugin install code-review-plugin@code-review-plugin-marketplace
```

**重启 Claude Code 新会话**。

### 8.2 验证 plugin 生效

在 Claude Code 里说：

```
我：hi
```

预期回复（**截断**）：

```
You have the code-review-plugin. The bootstrap skill content is included below...

# Code Review Plugin
This plugin provides systematic code review capabilities...

## Available Skills
| Skill | When to invoke |
...
```

如果看到这段说明 `session-start` hook 跑通了。

然后测试 skill 触发：

```
我：review this function:
    function add(a, b) { return a + b; }
```

预期：agent 加载 `code-review-checklist` + `style-enforce`，输出一个**结构化评审报告**（Critical/Important/Minor）。

### 8.3 在 OpenCode 里加载

`~/.config/opencode/opencode.json`（或项目级 `opencode.json`）加：

```json
{
  "plugin": ["code-review-plugin@file:///D:/whf/code-review-plugin"]
}
```

> `file:///` 前缀让 OpenCode 走**本地路径**而不是 git URL——开发期调试必备。详见 [10 - 其它平台适配](/ai-plugin/10-其它平台适配)。

重启 OpenCode。

### 8.4 在 Gemini CLI 里加载

```bash
gemini extensions install D:\whf\code-review-plugin
```

> Gemini 接受**本地路径**作为 source。

### 8.5 验证命令清单

| 验证项                       | 命令 / 场景                                                                | 预期                                                                                |
| ---------------------------- | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Claude 装上                  | `/plugin list`                                                              | 看到 `code-review-plugin 0.1.0`                                                     |
| Claude bootstrap 注入         | 重启会话，问 "hi"                                                            | 收到 "You have the code-review-plugin" 开头的回复                                    |
| Claude skill 触发             | "review this code: ..."                                                     | agent 加载 `code-review-checklist`，输出评审报告                                    |
| OpenCode 装上                 | `opencode run "list your skills"`                                            | 列出 `code-review-checklist` / `security-scan` / `style-enforce`                    |
| Gemini 装上                   | `gemini extensions list`                                                     | 看到 `code-review-plugin 0.1.0`                                                     |
| Cursor 装上                   | `/add-plugin code-review-plugin` 成功后 `/plugin list`                        | 看到 plugin 出现在已装列表                                                          |

## 九、Step 8：跨平台适配细节

### 9.1 测试在哪个平台用哪条命令

把 plugin 部署到测试环境（可以是另一台机器、可以是 CI runner）：

| 平台        | 测试命令                                                                 |
| ----------- | ------------------------------------------------------------------------ |
| **Claude**  | `/plugin install code-review-plugin@code-review-plugin-marketplace`      |
| **Codex**   | `/plugins` → 搜索 → 安装                                                  |
| **Cursor**  | `/add-plugin code-review-plugin`                                          |
| **OpenCode**| `opencode.json` 加 git URL                                                |
| **Gemini**  | `gemini extensions install <github-url>`                                  |

### 9.2 跨平台测试 checklist

- [ ] 五个平台都装得上（不报 name conflict / not found）
- [ ] 五个平台都触发 SessionStart hook（agent 收到 bootstrap 内容）
- [ ] 三个 skill 都能在五个平台被加载
- [ ] 评审输出格式一致（Critical/Important/Minor 三段式）
- [ ] 工具名映射正确（Claude 的 `Read` 在 Gemini 上变成 `read_file`）

### 9.3 跨平台常见问题排查

| 现象                              | 原因                                              | 修复                                                  |
| --------------------------------- | ------------------------------------------------- | ----------------------------------------------------- |
| Claude 装上但 agent 不知道 plugin | `hooks.json` 路径错 / `session-start` 没执行权限  | 检查 `${CLAUDE_PLUGIN_ROOT}/hooks/run-hook.cmd` 路径   |
| Cursor 装上但 hook 不触发         | `sessionStart` 写成了 `SessionStart`              | 改 camelCase                                           |
| OpenCode 报 `Cannot use import`  | `package.json` 缺 `"type": "module"`              | 加上                                                    |
| Gemini 报 `@./path` 找不到        | `GEMINI.md` 不在仓库根                            | 把 `GEMINI.md` 移到根目录                              |
| Codex 不显示 icon                 | `assets/cr-plugin-small.svg` 不存在 / 不是 SVG    | 确认 SVG 文件存在，path 正确                          |
| 三个 skill 都加载不了             | `skills/` 路径在 manifest 里不对                  | 确认 `.cursor-plugin/plugin.json` 里 `"skills": "./skills/"` |

## 十、Step 9：发布到 GitHub + Marketplace

### 10.1 初始化 git 仓库

```powershell
cd D:\whf\code-review-plugin

# 初始化
git init
git branch -M main

# 加 .gitignore
@'
node_modules/
.DS_Store
*.log
.env
'@ | Out-File -Encoding utf8 .gitignore

# 第一次提交
git add .
git commit -m "Initial commit: code-review-plugin v0.1.0"
```

### 10.2 推送到 GitHub

```powershell
# 用 gh CLI 创建仓库（推荐）
gh repo create code-review-plugin --public --source=. --remote=origin --push

# 或者手动
git remote add origin https://github.com/yourname/code-review-plugin.git
git push -u origin main
```

### 10.3 打 tag

```powershell
git tag -a v0.1.0 -m "Release v0.1.0"
git push origin v0.1.0
```

### 10.4 在 GitHub 上创建 release

```powershell
gh release create v0.1.0 --generate-notes --title "v0.1.0" --notes "Initial release"
```

### 10.5 告诉用户怎么装

把这段加到 GitHub README 顶部或 release notes：

````markdown
## Install

```bash
# Claude Code
/plugin marketplace add https://github.com/yourname/code-review-plugin
/plugin install code-review-plugin@code-review-plugin-marketplace

# OpenCode
# Add to opencode.json: { "plugin": ["code-review-plugin@git+https://github.com/yourname/code-review-plugin.git"] }

# Gemini CLI
gemini extensions install https://github.com/yourname/code-review-plugin
```
````

### 10.6 提交到 Claude 官方 marketplace

fork [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) 仓库，**把你的 plugin 整个加到 `plugins/code-review-plugin/`**，改根 `marketplace.json` 加你的条目，**提 PR**。

**审核要求**（参考 superpowers 5.1.0 PR 模板）：

- [ ] 必填字段全
- [ ] README 完整
- [ ] LICENSE 文件存在
- [ ] 至少 1 个 skill
- [ ] 端到端测试 transcript（**新平台支持必填**）

详见 [11 - Marketplace 与分发](/ai-plugin/11-Marketplace与分发) 第八节。

## 十一、Step 10：迭代和扩展

### 11.1 加第 4 个 skill：`commit-message`

`D:\whf\code-review-plugin\skills\commit-message\SKILL.md`：

````markdown
---
name: commit-message
description: Use when the user wants to commit code - generates a Conventional Commits message from the staged diff
---

# Commit Message Generator

Generate a Conventional Commits message from `git diff --staged`.

## Process

1. Run `git diff --staged --stat` to see what changed
2. Run `git diff --staged` to see the actual changes
3. Analyze:
   - **type**: `feat` / `fix` / `chore` / `docs` / `refactor` / `test` / `perf`
   - **scope**: file or module name
   - **description**: imperative, lowercase, < 72 chars
4. Compose the message
5. Ask user to confirm before running `git commit`

## Output Format

```
<type>(<scope>): <description>

<body explaining what and why>

<footer with any breaking changes or issue refs>
```

## Anti-Patterns to Avoid

- Past tense ("added" not "add")
- Capitalize first letter
- Period at end
- Vague ("update code", "fix bug")
- Mixing multiple unrelated changes in one commit
````

更新 `skills/bootstrap/SKILL.md` 的「Available Skills」表加一行。

### 11.2 加 PreToolUse hook：拦截危险命令

`hooks/hooks.json` 加 PreToolUse：

```json
{
  "hooks": {
    "SessionStart": [
      { "matcher": "startup|clear|compact", "hooks": [ ... ] }
    ],
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [
          {
            "type": "command",
            "command": "\"${CLAUDE_PLUGIN_ROOT}/hooks/run-hook.cmd\" pre-tool-use"
          }
        ]
      }
    ]
  }
}
```

`hooks/pre-tool-use`（**无扩展名**）：

```bash
#!/usr/bin/env bash
# PreToolUse hook: block dangerous bash commands

set -euo pipefail

# Read the tool call from stdin
input=$(cat)

# Extract the command (assuming JSON format: { "tool": "Bash", "params": { "command": "..." } })
command=$(echo "$input" | grep -oP '"command":\s*"\K[^"]+' || echo "")

# Block dangerous patterns
if echo "$command" | grep -qE "rm -rf /"; then
  printf '{\n  "hookSpecificOutput": {\n    "hookEventName": "PreToolUse",\n    "permissionDecision": "deny",\n    "permissionDecisionReason": "Blocked: rm -rf / is too dangerous"\n  }\n}\n'
  exit 0
fi

if echo "$command" | grep -qE "curl [^|]*\| ?(bash|sh)"; then
  printf '{\n  "hookSpecificOutput": {\n    "hookEventName": "PreToolUse",\n    "permissionDecision": "deny",\n    "permissionDecisionReason": "Blocked: curl | bash is risky"\n  }\n}\n'
  exit 0
fi

# Default: allow
exit 0
```

> 这只是示例。生产环境需要更细粒度的策略——例如允许 `rm -rf ./build/` 但拒绝 `rm -rf /`。详见 [05 - Hooks 体系](/ai-plugin/05-Hooks体系会话生命周期注入)。

## 十二、完整文件清单

最后，你的 `D:\whf\code-review-plugin\` 应该长这样：

```
D:\whf\code-review-plugin\
├── .claude-plugin/
│   ├── marketplace.json      (24 行)
│   └── plugin.json           (12 行)
├── .codex-plugin/
│   └── plugin.json           (28 行)
├── .cursor-plugin/
│   └── plugin.json           (16 行)
├── .opencode/
│   └── plugins/
│       └── cr-plugin.js      (70 行)
├── hooks/
│   ├── hooks.json            (12 行)
│   ├── hooks-cursor.json     (7 行)
│   ├── run-hook.cmd          (40 行)
│   └── session-start         (40 行)
├── skills/
│   ├── bootstrap/
│   │   ├── SKILL.md          (35 行)
│   │   └── references/
│   │       └── gemini-tools.md (15 行)
│   ├── code-review-checklist/
│   │   └── SKILL.md          (75 行)
│   ├── security-scan/
│   │   └── SKILL.md          (110 行)
│   └── style-enforce/
│       └── SKILL.md          (95 行)
├── assets/
│   └── cr-plugin-small.svg   (3 行)
├── gemini-extension.json     (7 行)
├── GEMINI.md                 (2 行)
├── package.json              (9 行)
├── README.md                 (60 行)
├── LICENSE                   (21 行)
└── .gitignore                (4 行)
```

**总计 ~25 个文件，~700 行配置/Markdown/JS/JSON/Bash**。

> 类比：一个 npm 包通常 `package.json` (30 行) + `index.js` (100 行) + `README.md` (50 行) = 180 行就能发布。我们多了 4-5 倍行数，**换来的**是「**五平台 + 三 skill + SessionStart + Marketplace**」的完整能力。

## 十三、把这一章和前 11 章串起来

回顾一下，本章**每一处**都对应前面讲过的概念：

| 本章产出                          | 对应笔记                                                       |
| --------------------------------- | -------------------------------------------------------------- |
| `.claude-plugin/plugin.json`      | [03 - 最小可运行 Claude Plugin](/ai-plugin/03-最小可运行ClaudePlugin) Step 1     |
| `.claude-plugin/marketplace.json` | [11 - Marketplace 与分发](/ai-plugin/11-Marketplace与分发) 第二/三节                |
| `.codex-plugin/plugin.json`       | [09 - Codex Plugin 适配](/ai-plugin/09-CodexPlugin适配)（含 `interface` 字段）     |
| `.cursor-plugin/plugin.json`      | [10 - 其它平台适配](/ai-plugin/10-其它平台适配) 第二节                                |
| `hooks/hooks.json`                | [05 - Hooks 体系](/ai-plugin/05-Hooks体系会话生命周期注入) + [08 - 第一个 hook](/ai-plugin/08-编写你的第一个hook) |
| `hooks/hooks-cursor.json`         | [10 - 其它平台适配](/ai-plugin/10-其它平台适配) 第二节（camelCase + version）        |
| `hooks/run-hook.cmd`              | [08 - 第一个 hook](/ai-plugin/08-编写你的第一个hook)（polyglot 启动器）             |
| `hooks/session-start`             | [08 - 第一个 hook](/ai-plugin/08-编写你的第一个hook)（按环境变量分支）                |
| `skills/*/SKILL.md`               | [04 - SKILL.md 系统](/ai-plugin/04-SKILLmd系统按需加载指令) + [07 - 第一个 skill](/ai-plugin/07-编写你的第一个skill) |
| `package.json` + `cr-plugin.js`   | [10 - 其它平台适配](/ai-plugin/10-其它平台适配) 第三节（OpenCode JS 入口）            |
| `gemini-extension.json` + `GEMINI.md` | [10 - 其它平台适配](/ai-plugin/10-其它平台适配) 第四节                              |
| `README.md`                       | 必备（marketplace 校验）                                                 |
| `LICENSE`                         | 必备（marketplace 校验）                                                 |

**这章是**「**综合考试**」——前 11 章每个概念都至少用上了一次。

## 常见陷阱与最佳实践

- **「**自卖自**」marketplace 时，name/version/description 必须三处一致**——`plugin.json`、marketplace.json 的 `plugins[0]`、以及 skill 里的 `name` 字段。三处不一致 Claude 装不上。
- **Cursor 的 `sessionStart` 是 camelCase**——不是 `SessionStart` 不是 `session_start`。
- **OpenCode 必须 ESM**——`"type": "module"` 必填。
- **Gemini 没有 hooks**——`GEMINI.md` 必须用 `@` 引用把所有 context 静态拼起来。
- **hooks 输出 JSON 格式按环境变量分支**——`CURSOR_PLUGIN_ROOT` 先判断（Cursor 也设置 `CLAUDE_PLUGIN_ROOT`）。
- **SessionStart hook 必须 `async: false`**——否则 agent 第一轮收不到 context，导致 bootstrap 失效。
- **plugin 修改后必须新开会话**——`/plugin install` 或改 manifest 之后，**关掉当前会话开新的**。
- **GitHub release 必须打 tag**——`git tag -a v<version>` 然后 `git push origin v<version>`，不打的 tag marketplace 拉不到。
- **SVG 图标要简单**——Codex `composerIcon` 不要用太复杂的 SVG，几十个 path 的图标渲染会卡。
- **CI 自动化**——用 release-please 替代手写 version bump，commit message 决定 bump 类型（`feat` → minor，`fix` → patch）。

## 速查表

| 步骤            | 文件数  | 关键命令                                                                  |
| --------------- | ------ | ------------------------------------------------------------------------- |
| Step 1 建目录    | 0      | `mkdir -p .claude-plugin .codex-plugin .cursor-plugin ...`                 |
| Step 2 manifest | 4-6    | 写 4 个 manifest + 1 个 SVG                                               |
| Step 3 skill    | 4      | 写 3 个 SKILL.md + 1 个 bootstrap                                          |
| Step 4 hook     | 4      | hooks.json + hooks-cursor.json + run-hook.cmd + session-start             |
| Step 5 适配     | 4      | package.json + .opencode/plugins/*.js + gemini-extension.json + GEMINI.md  |
| Step 6 文档     | 2      | README.md + LICENSE                                                       |
| Step 7 验证     | 0      | `/plugin marketplace add <path>` + `/plugin install x@y`                  |
| Step 8 跨平台    | 0      | 在 5 个平台分别测试                                                        |
| Step 9 发布     | 0      | `git init` + `gh repo create` + `git tag` + `gh release create`           |
| Step 10 迭代    | +1+    | 加新 skill / hook / 改 manifest                                           |

| 项                    | 关键信息                                                                 |
| --------------------- | ------------------------------------------------------------------------ |
| 最终文件数             | ~25 个                                                                   |
| 总行数                 | ~700 行                                                                  |
| 最小可发布             | plugin.json + 1 个 skill + README + LICENSE = 4 个文件                    |
| 五平台加载入口          | `.claude-plugin/` / `.codex-plugin/` / `.cursor-plugin/` / `package.json` / `gemini-extension.json` |
| 跨平台共享部分         | `skills/` + `hooks/` + `assets/` + `README.md` + `LICENSE`               |
| 跨平台差异             | manifest 字段 + hooks 输出 JSON 格式                                       |
| 发布流程              | git init → push → tag → gh release create → marketplace PR              |

## 小结

- **从空目录到五端可跑的完整 plugin** 只需要 ~25 个文件、~700 行。
- **核心是把「**变化的部分**」和「**不变的部分**」分开**——`skills/` + `hooks/` 跨平台共享，5 个 manifest 是「**变化的部分**」。
- **hook 输出格式按环境变量分支**——`CURSOR_PLUGIN_ROOT` / `CLAUDE_PLUGIN_ROOT` / `COPILOT_CLI` 决定走哪种 JSON 格式。
- **OpenCode 走 JS 路线**——能用 `import` / 模块缓存 / 完整状态管理，能力是 JSON hook 的**数量级**提升。
- **Gemini 没有 hooks**——所有 context 必须用 `@` 引用**静态**拼起来。
- **本地加载三种方式**：settings.json 直挂路径 / 本地 marketplace / opencode.json `file:///` 路径。
- **发布**：`git init` → `gh repo create` → `git tag v0.1.0` → `gh release create` → 提 PR 到 Claude 官方 marketplace。

**全系列结束**。下一步推荐阅读：

- [13 - 调试、测试与发布](/ai-plugin/13-调试测试与发布) — 端到端测试 transcript、debug hook、PR 模板
- [14 - 常见陷阱速查](/ai-plugin/14-常见陷阱速查) — 跨平台 JSON 字段差异、Windows hook 兼容、frontmatter 误用
- [deepagents/00 - 目录索引](/deepagents/00-目录索引) — 回到 harness 视角，理解 plugin 和 agent 的边界
- [langgraph/00 - 目录索引](/langgraph/00-目录索引) — 如果你想自己写「**能装 plugin 的 agent**」，看 LangGraph 的状态图编排

去搭一个自己的 plugin 跑起来吧！从 `mkdir` 到 `/plugin install`，**半天就够了**。
