# 06 - 跨平台 adapter：CLAUDE.md / AGENTS.md / GEMINI.md

> 🔗 **想看底层原理？** 本章的「**adapter 模式**」和 [deepagents 第 2 篇](/deepagents/02-Middleware架构与扩展) 讲的「**provider 适配**」是同一种思维——把**变化的部分抽到外层 adapter**，**共享的内核保持稳定**。plugin 共享 `skills/` + `hooks/`，不同平台只需要在 adapter 文件里写「**用哪个工具名**」「**读哪个 SKILL.md**」的差异。读 deepagents 那篇会帮你理解为什么 superpowers 选了「**三个小文件**」而不是「**一个配置文件支持所有平台**」。
>
> - [deepagents/02 - Middleware 架构与扩展](/deepagents/02-Middleware架构与扩展)
> - [deepagents/07 - Skills 技能系统](/deepagents/07-Skills技能系统)

## 本章概述

> 第五章讲了 hook 怎么在运行时注入上下文。本章讲**启动时就生效的**静态上下文——`CLAUDE.md` / `AGENTS.md` / `GEMINI.md` 三个顶层 adapter 文件。它们都是 Markdown，但**职责、加载时机、跨平台工具名映射**完全不同。本章用 superpowers 仓库里这三个文件的真实内容做对比，拆解：
>
> 1. **三个文件的差异**：CLAUDE.md（项目级规则，96 行）/ AGENTS.md（一行指向 CLAUDE.md）/ GEMINI.md（两行 `@` 引用 skill）
> 2. **加载时机**：启动时自动 / 显式加载 / `contextFileName` 字段触发
> 3. **`@` 引用语法**：Gemini CLI 专属的「软引用」
> 4. **平台工具名映射**：Claude / Codex / Copilot / Gemini 各自用什么工具名读文件、调子 agent——这才是「跨平台」真正困难的部分
>
> 读完你能在任何 plugin 仓库里**一眼看出哪个文件给哪个平台用**，以及为什么 superpowers 用「**3 个小文件**」而不是「**1 个大 manifest**」。

## 一、三大 adapter 概览

### 1.1 三个文件在 superpowers 仓库里的样子

打开 `C:\Users\viruser.v-desktop\.claude\plugins\cache\claude-plugins-official\superpowers\5.1.0\` 仓库根：

| 文件          | 行数  | 用途                                  | 适用平台                                       |
| ------------- | ----- | ------------------------------------- | ---------------------------------------------- |
| `CLAUDE.md`   | 108 行 | **项目级贡献者规则**                  | Claude Code                                     |
| `AGENTS.md`   | 1 行   | **指向** `CLAUDE.md`                  | Codex CLI / OpenCode / Factory Droid 等通用 agent |
| `GEMINI.md`   | 2 行   | **用 `@` 引用** `using-superpowers` skill + `gemini-tools.md` | Gemini CLI                                      |

> 这三个文件的**大小差异极端**：108 行 vs 1 行 vs 2 行。**这不是因为 superpowers 偷懒**——是**三个平台的「**自动加载上下文**」机制完全不同**。

### 1.2 类比：adapter 就像多端代码里的 platform shim

```ts
// web/src/api.ts
export const api = {
  read: (path: string) => fetch(`/api/${path}`).then(r => r.json()),
};

// mobile/src/api.ts
export const api = {
  read: (path: string) => fetch(`https://api.example.com/${path}`).then(r => r.json()),
};
```

**业务代码（skills/ + hooks/）共享**，**平台特定代码（adapter）分文件**。CLAUDE.md / AGENTS.md / GEMINI.md 就是 plugin 世界的 platform shim。

> 一个反直觉的设计决策：**为什么不把三个 adapter 合并成一个 `platforms.json`**？因为：
>
> 1. **三个平台读取机制不同**——Claude 读 `CLAUDE.md` / Codex 读 `AGENTS.md` / Gemini 读 `gemini-extension.json` 里的 `contextFileName` 字段
> 2. **每个文件的语法都不同**——Gemini 支持 `@file` 软引用，Claude 不识别
> 3. **如果合并成 JSON**——就**失去了 Markdown 的可读性**（用户看 `git diff` 能直接看懂 adapter 改了什么）
>
> superpowers 选「**3 个小文件**」而不是「**1 个大 JSON**」的核心理由：**用最低的成本**让每个平台拿到**刚好它需要的上下文**。

### 1.3 加载时机总览

| 文件          | 加载时机                                                | 谁触发                                  |
| ------------- | ------------------------------------------------------- | --------------------------------------- |
| `CLAUDE.md`   | **会话开始时**（在 hook 之前）                            | Claude Code 自动读                     |
| `AGENTS.md`   | **会话开始时**（类似 CLAUDE.md）                         | Codex / OpenCode / Factory Droid 自动读 |
| `GEMINI.md`   | **会话开始时**（由 `gemini-extension.json` 触发）         | `contextFileName` 字段指定              |

> 三者**都**在会话开始时加载——但**加载的钩子不同**。这是 plugin 跨平台要解决的核心问题。

## 二、CLAUDE.md：项目级规则容器

### 2.1 完整内容（节选）

[CLAUDE.md](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/CLAUDE.md) 108 行（开头几节）：

```markdown
# Superpowers — Contributor Guidelines

## If You Are an AI Agent

Stop. Read this section before doing anything.

This repo has a 94% PR rejection rate. Almost every rejected PR was submitted by an agent that
didn't read or didn't follow these guidelines. The maintainers close slop PRs within hours, often
with public comments like "This pull request is slop that's made of lies."

**Your job is to protect your human partner from that outcome.** Submitting a low-quality PR doesn't
help them — it wastes the maintainers' time, burns your human partner's reputation, and the PR will
be closed anyway. That is not being helpful. That is being a tool of embarrassment.

Before you open a PR against this repo, you MUST:
1. **Read the entire PR template** at `.github/PULL_REQUEST_TEMPLATE.md` and fill in every section
   with real, specific answers. Not summaries. Not placeholders.
2. **Search for existing PRs** — open AND closed — that address the same problem. If duplicates
   exist, STOP and tell your human partner. Do not open another duplicate.
3. **Verify this is a real problem.** ...
4. **Confirm the change belongs in core.** ...
5. **Show your human partner the complete diff** and get their explicit approval before submitting.

If any of these checks fail, do not open the PR. Explain to your human partner why it would be
rejected and what would need to change. They will thank you for saving them the embarrassment.

## Pull Request Requirements

**Every PR must fully complete the PR template.** No section may be left blank or filled with
placeholder text. PRs that skip sections will be closed without review.

...

## New Harness Support

If your PR adds support for a new harness (IDE, CLI tool, agent runner), you MUST include a session
transcript proving the integration works end-to-end.

A real integration loads the `using-superpowers` bootstrap at session start. The bootstrap is what
causes skills to auto-trigger at the right moments. Without it, the skills are dead weight —
present on disk but never invoked.

**The acceptance test.** Open a clean session in the new harness and send exactly this user message:

> Let's make a react todo list

A working integration auto-triggers the `brainstorming` skill before any code is written. Paste the
complete transcript in the PR.
```

### 2.2 关键观察

CLAUDE.md **不是** plugin 规则的容器——它是**项目级（仓库级）规则的容器**：

- 「**贡献者指南**」——给**给 superpowers 提 PR**的 agent 看
- 「**94% PR rejection rate**」——这是 superpowers 仓库维护者对 PR 质量的严格要求
- 「**新增 harness 集成必须附带 transcript**」——这是 superpowers 维护跨平台质量的硬性要求
- 「**acceptance test: 'Let's make a react todo list'**」——这是 superpowers 跨平台测试的标准用例

> **CLAUDE.md 在 plugin 装上以后**会被**两层读到**：
>
> 1. **开发时**：开发者用 Claude Code 在 superpowers 仓库里工作，agent 自动读 CLAUDE.md
> 2. **运行时**：装上 plugin 后的 Claude Code 会**同时**读 `~/.claude/plugins/cache/.../superpowers/5.1.0/CLAUDE.md`（plugin 自带的）和**用户项目根的 `CLAUDE.md`**（项目级）
>
> 这两层**不冲突**——plugin 的 CLAUDE.md 是「**plugin 内部规则**」，项目根的 CLAUDE.md 是「**项目工作流规则**」。

### 2.3 CLAUDE.md 不放 plugin 业务规则

**反直觉的事实**：superpowers 的 CLAUDE.md 里**没有**「用 brainstorming 之前要……」这种 plugin 业务规则。**那些规则在 `skills/using-superpowers/SKILL.md` 里**。

为什么？**因为 plugin 业务规则是跨平台共享的**——Codex / OpenCode / Gemini 也需要。CLAUDE.md 是 Claude 专属的 Markdown，**只给 Claude 看**。如果业务规则放 CLAUDE.md，**Codex / Gemini 装上后就收不到**。

> 所以 superpowers 的策略是：
>
> - **CLAUDE.md**：放**项目级 / 仓库级规则**（PR 流程、贡献者指南）
> - **skills/using-superpowers/SKILL.md**：放**所有平台共享的 plugin 业务规则**
> - **AGENTS.md**：放**通用 agent 平台**（Codex / OpenCode）的等价物
> - **GEMINI.md**：放**Gemini CLI 专属的入口**（用 `@` 引用 skill + 工具名映射）

### 2.4 CLAUDE.md 的结构模板

观察 superpowers 的结构，**给仓库写 CLAUDE.md 的通用模板**：

```markdown
# <项目名> — <规则类别>

## If You Are an AI Agent
<强烈开场，告诉 agent 这里有重要规则>

## <核心要求 1>
<列出主要规则>

## <核心要求 2>
...

## <红线和拒绝条款>
<明确写什么会被拒绝>

## <验收测试 / 集成要求>
<如果是 plugin：放跨平台测试用例>

## <一般规则>
```

> **关键技巧**：开头**用「If You Are an AI Agent」强制让 agent 慢下来**——这种「**meta-instruction**」是给 LLM 看的，不是给人看的。

## 三、AGENTS.md：通用 agent 的指针

### 3.1 完整内容

[AGENTS.md](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/AGENTS.md) 整个文件只有 1 行：

```markdown
CLAUDE.md
```

> 没错，就是**单行引用**。Codex / OpenCode / Factory Droid 启动时读 `AGENTS.md`，看到内容是 `CLAUDE.md`，**把 CLAUDE.md 也加载进来**。

### 3.2 设计动机

为什么不直接复制 CLAUDE.md 到 AGENTS.md？**避免内容重复**。

```markdown
# ❌ 反模式：复制 108 行
## If You Are an AI Agent
... 108 行重复 ...

# ✅ 正确：单行指向
CLAUDE.md
```

> **DRY 原则（Don't Repeat Yourself）的胜利**。CLAUDE.md 改一次，**所有通用 agent 平台自动同步**。

### 3.3 AGENTS.md 标准的适用范围

`AGENTS.md` 不是 superpowers 自创的——它是一个**开放标准**，被以下平台支持：

| 平台                       | 是否读 AGENTS.md |
| -------------------------- | ---------------- |
| **Codex CLI**              | ✅                |
| **Codex App**              | ✅                |
| **OpenCode**               | ✅                |
| **Factory Droid**          | ✅                |
| **GitHub Copilot Coding Agent** | ✅           |
| **Cursor**                 | ❌（有自己的 `.cursor/rules/`） |
| **Gemini CLI**             | ❌（用 `GEMINI.md`）|
| **Claude Code**            | ❌（用 `CLAUDE.md`）|

> 多个 agent 厂商**自发**用 `AGENTS.md` 作为通用约定——这是 plugin 生态的「**幸运的巧合**」。详见 [agents.md 官网](https://agents.md/)。

### 3.4 为什么不用 `AGENTS.md` 替代 `CLAUDE.md`

历史包袱：Claude Code 早于 `AGENTS.md` 标准，**先用了 `CLAUDE.md`**。当 Codex / OpenCode 等加入生态时，已经有了 `AGENTS.md` 通用约定。

**未来**有可能统一为 `AGENTS.md`？理论上 yes，但 superpowers 选了**双文件 + 单行引用**的折中方案——**保留 Claude 用户的旧习惯**，同时给新平台一个标准。

## 四、GEMINI.md：精简到极致的 adapter

### 4.1 完整内容

[GEMINI.md](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/GEMINI.md) 整个文件只有 2 行：

```markdown
@./skills/using-superpowers/SKILL.md
@./skills/using-superpowers/references/gemini-tools.md
```

> **和 CLAUDE.md / AGENTS.md 完全不同**——这里**没有项目级规则**，只有**两个 `@` 引用**。

### 4.2 `@` 引用语法

Gemini CLI 特有的「**@file**」语法——把指定文件的内容**展开到当前位置**。

| 语法                          | 行为                                                      |
| ----------------------------- | --------------------------------------------------------- |
| `@./relative/path.md`         | 相对当前文件路径展开                                       |
| `@/absolute/path.md`          | 绝对路径展开（不推荐，破坏可移植性）                       |
| `@file.md`（裸文件名）         | Gemini CLI 在某些上下文中支持，但**不如显式相对路径安全**   |

> 对比 npm：`@scope/package` 引用命名空间；这里的 `@file` 引用文件内容。**Gemini 把 Markdown 模板化的语法借鉴过来了**。

### 4.3 展开后的 GEMINI.md

```markdown
# using-superpowers 完整内容（~118 行）
... [完整 using-superpowers/SKILL.md 内容] ...

# gemini-tools 完整内容（~53 行）
# Gemini CLI Tool Mapping

Skills use Claude Code tool names. When you encounter these in a skill, use your platform equivalent:

| Skill references | Gemini CLI equivalent |
|-----------------|----------------------|
| `Read` (file reading) | `read_file` |
| `Write` (file creation) | `write_file` |
| `Edit` (file editing) | `replace` |
| `Bash` (run commands) | `run_shell_command` |
| ... |
```

> Gemini 启动时**自动展开这两个 `@` 引用**——把 using-superpowers 的指令 + Gemini 工具名映射**拼成一个大的上下文**。

### 4.4 为什么 GEMINI.md 不复用 CLAUDE.md

**因为 Claude 用的工具名 Gemini 不认**。如果直接复用 CLAUDE.md，Gemini 看到 `Use the Read tool` 会一脸懵——**Gemini 的工具叫 `read_file`**。

> superpowers 的解法是**两份内容**：
> 1. `using-superpowers/SKILL.md` 主文档**只讲「**怎么用 skill**」**，**不提工具名**
> 2. `using-superpowers/references/gemini-tools.md` **专门给 Gemini 看的工具名映射表**
>
> 这样 `GEMINI.md` 只需要 `@` 引用这两份，**主文档保持平台无关**。

### 4.5 GEMINI.md 是怎么被加载的

`gemini-extension.json` 里的 `contextFileName` 字段：

```json
{
  "name": "superpowers",
  "description": "...",
  "version": "5.1.0",
  "contextFileName": "GEMINI.md"
}
```

> 启动时 Gemini CLI 读 `contextFileName` 指向的文件 → 展开 `@` 引用 → 注入上下文。

**这和其它平台的对应**：

| 平台       | manifest 字段          | 加载的文件  |
| ---------- | ---------------------- | ----------- |
| Claude Code | （无显式字段）         | `CLAUDE.md` |
| Codex / OpenCode | （无显式字段）    | `AGENTS.md` |
| Gemini CLI  | `contextFileName`     | `GEMINI.md` |

> 加载机制差异是**历史上各平台独立设计**的结果。superpowers **适配差异**而不是**统一差异**。

## 五、平台工具名映射（最关键的跨平台内容）

跨平台 plugin 最难的部分**不是配置**——是**指令里提到的工具名**。superpowers 的 SKILL.md 都用 Claude Code 工具名（`Read` / `Write` / `Edit` / `Bash` / `Grep` / `Glob` / `Skill` / `Task`），**其它平台需要映射**。

### 5.1 完整映射表

> 来源：[using-superpowers/SKILL.md](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/skills/using-superpowers/SKILL.md) 引用三份 references：
>
> - [references/gemini-tools.md](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/skills/using-superpowers/references/gemini-tools.md)（53 行）
> - [references/copilot-tools.md](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/skills/using-superpowers/references/copilot-tools.md)（42 行）
> - [references/codex-tools.md](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/skills/using-superpowers/references/codex-tools.md)（62 行）

#### 5.1.1 Gemini CLI 映射（完整版）

| Skill references (Claude Code)        | Gemini CLI equivalent       |
| -------------------------------------- | --------------------------- |
| `Read` (file reading)                  | `read_file`                 |
| `Write` (file creation)                | `write_file`                |
| `Edit` (file editing)                  | `replace`                   |
| `Bash` (run commands)                  | `run_shell_command`         |
| `Grep` (search file content)           | `grep_search`               |
| `Glob` (search files by name)          | `glob`                      |
| `TodoWrite` (task tracking)            | `write_todos`               |
| `Skill` tool (invoke a skill)          | `activate_skill`            |
| `WebSearch`                            | `google_web_search`         |
| `WebFetch`                             | `web_fetch`                 |
| `Task` tool (dispatch subagent)        | `@agent-name`（见下文）      |

#### 5.1.2 Copilot CLI 映射

| Skill references (Claude Code)        | Copilot CLI equivalent      |
| -------------------------------------- | --------------------------- |
| `Read` (file reading)                  | `view`                      |
| `Write` (file creation)                | `create`                    |
| `Edit` (file editing)                  | `edit`                      |
| `Bash` (run commands)                  | `bash`                      |
| `Grep` (search file content)           | `grep`                      |
| `Glob` (search files by name)          | `glob`                      |
| `Skill` tool (invoke a skill)          | `skill`                     |
| `WebFetch`                             | `web_fetch`                 |
| `Task` tool (dispatch subagent)        | `task` with `agent_type: "general-purpose"` or `"explore"` |
| Multiple `Task` calls (parallel)       | Multiple `task` calls       |
| Task status/output                     | `read_agent`, `list_agents` |
| `TodoWrite` (task tracking)            | `sql` with built-in `todos` table |
| `WebSearch`                            | No equivalent — use `web_fetch` with a search engine URL |
| `EnterPlanMode` / `ExitPlanMode`       | No equivalent — stay in the main session |

#### 5.1.3 Codex 映射

| Skill references (Claude Code)        | Codex equivalent            |
| -------------------------------------- | --------------------------- |
| `Task` tool (dispatch subagent)        | `spawn_agent`               |
| Multiple `Task` calls (parallel)       | Multiple `spawn_agent` calls |
| Task returns result                    | `wait_agent`                |
| Task completes automatically           | `close_agent` to free slot  |
| `TodoWrite` (task tracking)            | `update_plan`               |
| `Skill` tool (invoke a skill)          | Skills load natively — just follow the instructions |
| `Read`, `Write`, `Edit` (files)        | Use your native file tools  |
| `Bash` (run commands)                  | Use your native shell tools |

### 5.2 关键观察

| 维度        | Claude Code              | Gemini CLI                | Copilot CLI               | Codex                       |
| ----------- | ------------------------ | ------------------------- | ------------------------- | --------------------------- |
| 读文件       | `Read`                   | `read_file`               | `view`                    | （原生工具，无对应名）       |
| 写文件       | `Write`                  | `write_file`              | `create`                  | （原生工具）                 |
| 编辑文件     | `Edit`                   | `replace`                 | `edit`                    | （原生工具）                 |
| 子 agent    | `Task` 工具              | `@agent-name` 语法        | `task` 工具               | `spawn_agent` 工具          |
| 加载 skill   | `Skill` 工具             | `activate_skill` 工具     | `skill` 工具              | 原生加载（无需工具）          |
| 跟踪任务     | `TodoWrite`              | `write_todos`             | `sql` 查 todos 表         | `update_plan`               |

> **最重要的观察**：**子 agent 的调用方式**——4 个平台**全都不一样**。这是跨平台 plugin **最痛的部分**。

### 5.3 superpowers 处理子 agent 调用的方式

每个子 agent prompt **单独存为文件**，主 SKILL.md 引用文件名：

```
skills/subagent-driven-development/
├── SKILL.md
├── implementer-prompt.md          ← 子 agent prompt 模板
├── spec-reviewer-prompt.md        ← 子 agent prompt 模板
└── code-quality-reviewer-prompt.md ← 子 agent prompt 模板
```

> 主 SKILL.md 只说「**用 `Task` 工具调用 `superpowers:implementer` agent**」，具体怎么调**按平台看 references**。

> 实际加载：superpowers 仓库里 `using-superpowers/SKILL.md` 的 `## Platform Adaptation` 节：
>
> > Skills use Claude Code tool names. Non-CC platforms: see `references/copilot-tools.md` (Copilot CLI), `references/codex-tools.md` (Codex) for tool equivalents. Gemini CLI users get the tool mapping loaded automatically via GEMINI.md.
>
> 翻译：主文档用 Claude 工具名，**其它平台查 references**。Gemini 因为 `GEMINI.md` 自动展开 `gemini-tools.md`，**连查都不需要**。

## 六、superpowers 三个 adapter 文件内容对比

把 3 个文件的实际内容放一起看，**对比更清晰**：

### 6.1 大小对比

```
CLAUDE.md     ████████████████████████████████████████████  108 行
AGENTS.md     ▏                                                  1 行
GEMINI.md     ██                                                2 行
```

### 6.2 内容对比

| 文件          | 关键内容                                                                  | 角色                                     |
| ------------- | ------------------------------------------------------------------------- | ---------------------------------------- |
| `CLAUDE.md`   | 「**94% PR rejection rate**」「**PR 必须填全模板**」「**新增 harness 必须附 transcript**」 | **项目级规则容器**（贡献者指南）         |
| `AGENTS.md`   | `CLAUDE.md`                                                               | **指针**：把 Claude 规则指给通用 agent   |
| `GEMINI.md`   | `@./skills/using-superpowers/SKILL.md` + `@./references/gemini-tools.md`  | **Bootstrap + 工具名映射**              |

### 6.3 设计哲学

| 维度             | CLAUDE.md                 | AGENTS.md            | GEMINI.md            |
| ---------------- | ------------------------- | -------------------- | -------------------- |
| **职责**         | 项目规则                  | 引用 CLAUDE.md       | Bootstrap + 工具映射 |
| **冗余度**       | 中（108 行）              | 极低（1 行）         | 极低（2 行）         |
| **可读性**       | 高（人可读）              | 极简                 | 极简                 |
| **平台专属**     | 强（Claude 习惯）         | 弱（通用）           | 强（Gemini 专属）    |
| **`@` 引用**     | ❌                       | ❌                   | ✅                   |
| **改时影响**     | 改一份影响 Claude + 通过 AGENTS 影响通用 agent | 改 CLAUDE.md 即可 | 改两个引用即可       |

> **核心观察**：三个文件**功能完全分离**——CLAUDE.md 装项目规则，AGENTS.md 解决复用，**GEMINI.md 用 `@` 引用 skills 解决 bootstrap**。**互不重叠**。

## 七、写自己的 plugin 时，adapter 文件怎么选

### 7.1 决策树

```
我写了一个 plugin
    │
    ├── 我要支持 Claude Code
    │     └── 写 CLAUDE.md（项目规则 / 贡献者指南）
    │
    ├── 我要支持 Codex / OpenCode / Factory Droid
    │     └── 写 AGENTS.md（指向 CLAUDE.md）
    │
    ├── 我要支持 Gemini CLI
    │     ├── 1. 在 gemini-extension.json 里设 contextFileName
    │     ├── 2. 写 GEMINI.md
    │     │     ├── @./skills/using-superpowers/SKILL.md  ← bootstrap
    │     │     └── @./skills/using-superpowers/references/gemini-tools.md  ← 工具映射
    │     └── 3. 写 using-superpowers/references/gemini-tools.md
    │
    ├── 我要支持 Copilot CLI
    │     └── 写 using-superpowers/references/copilot-tools.md
    │
    └── 我要支持 Cursor
          └── 写 using-superpowers/references/cursor-tools.md（如果有差异）
```

> 关键：**工具名映射放 `skills/using-superpowers/references/<platform>-tools.md`**，**不放顶层**。这样所有 skill 都能自动引用。

### 7.2 三种「缺失 adapter」的情况

| 情况                                 | 影响                                                            |
| ------------------------------------ | --------------------------------------------------------------- |
| 没写 `CLAUDE.md`                     | Claude 启动时**不读项目规则**（其它不读 —— 这是好的）           |
| 没写 `AGENTS.md`                     | Codex / OpenCode 启动时**不读项目规则**（但能用 skills）         |
| 没写 `GEMINI.md`                     | Gemini 启动时**不读 bootstrap**——agent 不知道用 `activate_skill` |
| `gemini-extension.json` 没 `contextFileName` | Gemini 启动时**不读任何 adapter**                        |

> **plugin 业务规则**靠 `skills/using-superpowers/SKILL.md`（hook 注入）传递——**不依赖顶层 adapter**。这是为什么 superpowers 即使**没有** CLAUDE.md / AGENTS.md / GEMINI.md，**业务功能仍然能跑**。

### 7.3 实测：只装 plugin 不写 adapter 文件

```bash
# 只有 .claude-plugin/ + skills/ + hooks/ 三个核心目录
# 没有 CLAUDE.md / AGENTS.md / GEMINI.md
# Claude Code 装上后:
#   - agent 启动时 SessionStart hook 注入 using-superpowers
#   - agent 看到 "You have superpowers. Use Skill tool..."
#   - 工作流完全正常
#   - 只是没有项目级 / 贡献者规则
```

> **adapter 文件是「**锦上添花**」**，**不是** plugin 跑起来的**必要条件**。核心三件套（manifest + skills + hooks）就够了。

## 八、`@` 引用语法的完整规则

### 8.1 语法细则

| 形式              | 含义                                          |
| ----------------- | --------------------------------------------- |
| `@./relative.md`  | 相对当前文件路径展开                          |
| `@/abs/path.md`   | 绝对路径（**不推荐**）                        |
| `@~file.md`       | 某些平台支持「家目录相对」                     |
| `@filename.md`    | 裸文件名（行为依赖平台，**显式路径更安全**）   |

### 8.2 行为细则

- **展开时点**：Gemini CLI 启动时，**文件读入上下文前**展开
- **深度**：默认**单层展开**（引用文件里再有 `@` 引用**不展开**）
- **循环引用**：Gemini 应该有保护机制（不展开循环引用）
- **找不到文件**：Gemini 启动时**报错**（不是静默失败）
- **MIME 类型**：当前**只支持 Markdown**（`.md`）

### 8.3 `@` vs `Read` 工具

| 维度           | `@./file.md`              | `Read` 工具调用          |
| -------------- | ------------------------- | ------------------------ |
| 加载时机        | 启动时（**前置**）         | 运行时（**按需**）        |
| 占上下文        | 永久占（启动时全展开）      | 按需占（用了才展开）      |
| 适合内容        | **必须**看到的（规则、映射）| **临时**看的（具体文件）  |
| 失败行为        | 启动报错                  | 工具调用返回错误          |

> **经验法则**：**用 `@` 引用「**每次任务都需要**」的内容**（工具名映射、bootstrap）；用 `Read` 工具读「**特定任务才需要**」的内容**（具体文件、文件内容）。

## 九、跨平台 plugin 设计的 5 条经验

### 9.1 主 SKILL.md 用 Claude 工具名

```markdown
# ❌ 错：主文档绑死平台
"Use the read_file tool to read the spec"

# ✅ 对：主文档用 Claude 工具名
"Use the Read tool to read the spec"
```

> 所有非 Claude 平台**自动**通过 `references/<platform>-tools.md` 知道 `read_file` = `Read`。

### 9.2 工具名映射放 `references/<platform>-tools.md`

```
skills/using-superpowers/
├── SKILL.md                      ← 平台无关
└── references/
    ├── gemini-tools.md           ← Gemini 工具映射
    ├── copilot-tools.md          ← Copilot 工具映射
    └── codex-tools.md            ← Codex 工具映射
```

> 一个平台一份映射，**新增平台就加一个文件**——**无侵入扩展**。

### 9.3 GEMINI.md 用 `@` 引用 + bootstrap

```markdown
@./skills/using-superpowers/SKILL.md
@./skills/using-superpowers/references/gemini-tools.md
```

> **两行解决 Gemini 接入**：bootstrap + 工具映射。**比 `gemini-extension.json` 写一堆字段简单**。

### 9.4 项目规则放 CLAUDE.md，不放 skill

```markdown
# ❌ 错：项目规则放 skill（污染跨平台）
skills/using-superpowers/SKILL.md:
  "When contributing to this repo, search existing PRs first..."

# ✅ 对：项目规则放 CLAUDE.md
CLAUDE.md:
  "When contributing to this repo, search existing PRs first..."
```

> **业务规则（跨平台）** vs **项目规则（单平台）** 必须分离。

### 9.5 跨平台集成测试：「Let's make a react todo list」

superpowers 的 acceptance test：

> A working integration auto-triggers the `brainstorming` skill before any code is written.

```bash
# 1. 在新平台打开干净会话
# 2. 发送消息："Let's make a react todo list"
# 3. 验证：agent 自动调 brainstorming skill（不直接写代码）
# 4. 把完整 transcript 贴到 PR
```

> **每个新平台集成**必须通过这个测试。详见 [13 - 调试、测试与发布](/ai-plugin/13-调试测试与发布)。

## 常见陷阱与最佳实践

- **CLAUDE.md 写 plugin 业务规则**：Codex / Gemini 装上后**收不到**。**业务规则放 skill，CLAUDE.md 只放项目规则**。
- **AGENTS.md 复制 CLAUDE.md 内容**：违反 DRY。**单行指向** `CLAUDE.md` 即可。
- **GEMINI.md 用 Claude 工具名**：Gemini 看到 `Use Read tool` 不知道是 `read_file`。**必须 `gemini-tools.md` 配合**。
- **`@` 引用放具体 SKILL.md 而不是 using-superpowers**：用户可能在多个 skill 路径装 plugin，**相对路径不可靠**。**优先用 `@./skills/...`**。
- **平台工具名映射放顶层 adapter**：污染跨平台。**放 `references/<platform>-tools.md`**。
- **`@` 引用深度太大**：`@a.md` 里有 `@b.md` 里有 `@c.md`——Gemini **单层展开**，下层 `@` 不展开。**保持 `@` 引用**单层**。
- **Cursor 期望 AGENTS.md**：Cursor **不读** AGENTS.md。Cursor 用 `.cursor/rules/`——superpowers 没支持 Cursor 的项目级规则。
- **没写 `gemini-extension.json` 靠 GEMINI.md 启动**：Gemini CLI **不读** GEMINI.md，除非 `contextFileName` 字段指向它。**两个文件缺一不可**。
- **在 SKILL.md 里硬编码路径**：`/Users/me/superpowers/skills/x`——破坏可移植性。**用相对路径或 hook 注入**。
- **新增平台支持不写 acceptance test**：superpowers 维护者**直接关闭**这种 PR。**写 transcript**。

## 速查表

| 概念                | 关键信息                                                                          |
| ------------------- | --------------------------------------------------------------------------------- |
| `CLAUDE.md`         | Claude 启动时自动读；放**项目级规则**；superpowers 实际放贡献者指南（108 行）     |
| `AGENTS.md`         | Codex / OpenCode / Factory Droid 启动时读；推荐**单行指向** CLAUDE.md              |
| `GEMINI.md`         | Gemini CLI 启动时由 `contextFileName` 触发读；用 `@` 引用 bootstrap + 工具映射    |
| `@` 引用语法        | `@./relative.md` 软引用；启动时单层展开；只支持 Markdown                          |
| 工具名映射位置      | `skills/using-superpowers/references/<platform>-tools.md`（不在顶层）              |
| Gemini 工具映射     | `Read` → `read_file` / `Write` → `write_file` / `Edit` → `replace` / `Skill` → `activate_skill` / `Task` → `@agent-name` |
| Copilot 工具映射    | `Read` → `view` / `Write` → `create` / `Edit` → `edit` / `Bash` → `bash` / `Task` → `task` with `agent_type` |
| Codex 工具映射      | `Read/Write/Edit/Bash` → 原生工具 / `Task` → `spawn_agent` / `TodoWrite` → `update_plan` / `Skill` → 原生加载 |
| 子 agent prompt 模板 | `skills/<skill>/<name>-prompt.md`（如 `implementer-prompt.md`）                  |
| 真实文件            | [CLAUDE.md](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/CLAUDE.md) / [AGENTS.md](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/AGENTS.md) / [GEMINI.md](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/GEMINI.md) / [gemini-tools.md](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/skills/using-superpowers/references/gemini-tools.md) / [copilot-tools.md](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/skills/using-superpowers/references/copilot-tools.md) / [codex-tools.md](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/skills/using-superpowers/references/codex-tools.md) |
| 必读对照            | [deepagents/02 - Middleware 架构与扩展](/deepagents/02-Middleware架构与扩展)       |

## 小结

- 三个 adapter 文件（CLAUDE.md / AGENTS.md / GEMINI.md）**职责完全分离**：CLAUDE.md 装项目规则、AGENTS.md 解决复用、GEMINI.md 解决 bootstrap + 工具映射。
- `AGENTS.md` 单行指向 `CLAUDE.md` 是 DRY 原则的胜利——避免 108 行重复。
- `GEMINI.md` 用 Gemini 特有的 `@file` 引用语法把 `using-superpowers` 的指令 + Gemini 工具名映射**两行展开成完整上下文**。
- **跨平台 plugin 最难的部分是工具名映射**——`Read/Write/Edit/Bash/Skill/Task` 在 4 个平台完全不一样。superpowers 用 `references/<platform>-tools.md` 拆开维护。
- **业务规则放 skill**（跨平台共享），**项目规则放 CLAUDE.md**（Claude 专属）——**这是最容易踩的坑**。
- **跨平台集成测试**统一标准：`"Let's make a react todo list"` → 验证 agent 自动调 brainstorming skill。
- adapter 文件是**锦上添花**——不写 CLAUDE.md / AGENTS.md / GEMINI.md，**核心 plugin 功能仍然能跑**（靠 hook 注入）。

下一篇，把前三章+本章的所有零件**亲手拼装**——从空目录开始，搭一个能跑通 brainstorming → writing-plans → TDD 的完整 skill。详细步骤见 [07 - 编写你的第一个 skill](/ai-plugin/07-编写你的第一个skill)。
