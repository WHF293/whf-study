# 04 - SKILL.md 系统：按需加载指令

> 🔗 **想看底层原理？** 本章是整系列最「理论 + 落地」结合的一篇。`SKILL.md` 就是 [deepagents 第 7 篇](/deepagents/07-Skills技能系统) 讲的「**渐进式披露（progressive disclosure）**」机制的**规范形式**——YAML frontmatter 是元数据层（agent 平时只看这一行），Markdown 正文是按需加载的指令层（Skill 工具调用时才进上下文）。理解 SKILL.md 的每一部分在 token 经济里扮演什么角色，是写好 plugin 的核心。
>
> - [deepagents/07 - Skills 技能系统](/deepagents/07-Skills技能系统)
> - [deepagents/05 - 规划与上下文管理](/deepagents/05-规划与上下文管理)

## 本章概述

> 前三章我们搭好了 plugin 的「壳」：manifest、目录、hooks。第四章开始钻到 plugin 的**心脏**——`SKILL.md`。一个 plugin 装上后，**真正决定 agent 行为的就是一堆 SKILL.md**。本章拆解它的所有组成部分：YAML frontmatter（必填的 name / description）、Markdown 正文（指令主体）、可选的 scripts / references / assets 三个子目录，以及怎么用 `@` 语法引用 references 避免主文档臃肿。最后用 superpowers 的三个真实 SKILL.md 做对比，归纳「写好 SKILL.md」的实战技巧。读完你不仅能读懂别人的 skill，还能**自己写一个**。

## 一、SKILL.md 的总体结构

一个 skill = 一个目录 + 一份 `SKILL.md` + 可选的辅助目录：

```
skills/
└── brainstorming/
    ├── SKILL.md                       ← 必需：frontmatter + Markdown 指令
    ├── scripts/                       ← 可选：可执行脚本
    │   ├── start-server.sh
    │   ├── stop-server.sh
    │   ├── server.cjs
    │   ├── helper.js
    │   └── frame-template.html
    ├── visual-companion.md            ← 按需加载的子文档（references 风格）
    └── spec-document-reviewer-prompt.md  ← 子 prompt 模板
```

> superpowers 的 `skills/brainstorming/` 完整目录（[文件路径](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/skills/brainstorming/)）：一份 160 行的 `SKILL.md`、5 个 scripts 文件、2 个 references 风格文档。**它把所有「视觉化头脑风暴」会用到的工具和模板都打包在一起**——这是 plugin skill 区别于「一份 doc」的关键。

### 1.1 类比 JS / npm 项目

| 类比                            | SKILL.md 对应物            |
| ------------------------------- | -------------------------- |
| npm `package.json` 的 metadata  | YAML frontmatter (`name` + `description`) |
| npm `index.js` 主入口           | Markdown 正文              |
| `node_modules/` 里的依赖        | `references/` 子文档       |
| npm scripts 里的可执行命令      | `scripts/` 目录            |
| 静态资源（icon / template）     | `assets/` 目录             |
| `peerDependencies`              | 跨 skill 引用（`@` 语法）  |

> 一句话：**SKILL.md = npm 包**。frontmatter 是 manifest，正文是入口，子目录是依赖资源。

### 1.2 三层加载模型

`SKILL.md` 在 agent 上下文里经历了**三个状态**：

```
┌──────────────────────────────────────────────────────────┐
│ 状态 0: 未加载                                              │
│   - 文件存在于 skills/<x>/SKILL.md                         │
│   - agent 完全不知道这个 skill 存在                          │
└──────────────────────────────────────────────────────────┘
                          │
                          ▼ 启动 / SessionStart
┌──────────────────────────────────────────────────────────┐
│ 状态 1: 元数据可见（description 阶段）                       │
│   - agent 看到一行 description（平时 100-200 字符）         │
│   - 占 token 极少（每个 skill 约 1 行）                     │
│   - agent 据此判断「现在需不需要加载完整 SKILL.md」            │
└──────────────────────────────────────────────────────────┘
                          │
                          ▼ 描述匹配当前任务
┌──────────────────────────────────────────────────────────┐
│ 状态 2: 完整加载（Skill 工具调用）                            │
│   - 完整 SKILL.md 注入 agent 上下文                          │
│   - Markdown 正文 + 流程图 + checklist 全展开                │
│   - agent 按指令执行流程                                    │
│   - 此时 references / scripts 才能被引用                     │
└──────────────────────────────────────────────────────────┘
```

> **核心思想**：所有 skill 平时只占 1 行（description），**用多少加载多少**。100 个 skill = 100 行 description，而不是 100 份完整 Markdown。这是从 [deepagents/07 - Skills 技能系统](/deepagents/07-Skills技能系统) 继承来的 token 经济。

## 二、YAML frontmatter 详解

`SKILL.md` 最顶部**必须**以 `---` 包围的 YAML 块开头。这里是 agent **唯二**的元数据——`name` 和 `description`。

### 2.1 必填字段：name

```markdown
---
name: brainstorming
description: "You MUST use this before any creative work..."
---
```

superpowers 里所有 skill 的 name：

| Skill                       | name                            |
| --------------------------- | ------------------------------- |
| `skills/brainstorming/`     | `brainstorming`                 |
| `skills/using-superpowers/` | `using-superpowers`             |
| `skills/test-driven-development/` | `test-driven-development` |
| `skills/systematic-debugging/`    | `systematic-debugging`     |
| `skills/writing-plans/`     | `writing-plans`                 |
| `skills/writing-skills/`    | `writing-skills`                |
| `skills/verification-before-completion/` | `verification-before-completion` |

> 来源：[brainstorming/SKILL.md](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/skills/brainstorming/SKILL.md) / [using-superpowers/SKILL.md](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/skills/using-superpowers/SKILL.md) / [test-driven-development/SKILL.md](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/skills/test-driven-development/SKILL.md)

**name 规则**（superpowers 官方规范）：

- ✅ 只允许**字母、数字、连字符**（`a-z`、`0-9`、`-`）
- ✅ 推荐**小写 + 连字符**（kebab-case）——和 npm 包名一致
- ❌ 不能有**括号、空格、下划线、点**
- ❌ 不能有**大写字母**
- ✅ 用**动名词（-ing）** 表达过程：`creating-skills`、`testing-skills`、`debugging-with-logs`
- ✅ 用**清晰的名词短语** 表达技术：`using-superpowers`、`test-driven-development`、`root-cause-tracing`

> 反面例子：`skill-usage`（不如 `using-skills`）、`data-structure-refactoring`（不如 `flatten-with-flags`）、`debugging-techniques`（不如 `root-cause-tracing`）。**name 是 agent 在 description 里交叉引用时的标识**，必须易读、精准。

### 2.2 必填字段：description（灵魂所在）

`description` 是 SKILL.md **最关键的字段**——agent 平时只看到这一行，据此判断要不要加载完整 skill。

对比几个真实例子：

| Skill                       | description（节选）                                                                                          |
| --------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `brainstorming`             | "You MUST use this before any creative work - creating features, building components, adding functionality, or modifying behavior. Explores user intent, requirements and design before implementation." |
| `using-superpowers`         | "Use when starting any conversation - establishes how to find and use skills, requiring Skill tool invocation before ANY response including clarifying questions" |
| `test-driven-development`   | "Use when implementing any feature or bugfix, before writing implementation code"                          |
| `systematic-debugging`      | "Use when debugging any issue, before proposing fixes"                                                      |
| `writing-skills`            | "Use when creating new skills, editing existing skills, or verifying skills work before deployment"          |

**描述规范的 5 条铁律**（来自 `writing-skills/SKILL.md` 的 Claude Search Optimization 章节）：

#### 铁律 1：必须以 "Use when..." 开头

> **为什么**：让 agent 立刻明白「什么时候触发」而不是「这个 skill 做什么」。一个描述只有触发条件时，agent 才能精准匹配当前任务；一个描述描述流程时，agent 可能**只看 description 就动手**而**不读完整 skill**。

```yaml
# ✅ 好：以触发条件开头
description: Use when implementing any feature or bugfix, before writing implementation code

# ❌ 差：描述流程
description: Use for TDD - write test first, watch it fail, write minimal code, refactor
```

> 来源：superpowers 官方专门测过——当 description 描述「code review between tasks」时，Claude 只做一次 review；改成「Use when executing implementation plans with independent tasks」时，Claude 读了完整 skill 做了**两轮 review**（spec compliance + code quality）。**这是 description 写法的核心反直觉**。

#### 铁律 2：绝不总结 skill 的流程

```yaml
# ❌ 错：把流程写进 description
description: Use when executing plans - dispatches subagent per task with code review between tasks

# ✅ 对：只写触发场景
description: Use when executing implementation plans with independent tasks in the current session
```

> 反例的失败模式：agent 看完 description 就照着描述的「dispatch per task with code review」做，**把 skill 正文里的双 review 流程图跳过了**。`writing-skills` 文档专门把这条标红。

#### 铁律 3：第三视角，不要用「I」

```yaml
# ❌ 错：第一人称
description: I can help you with async tests when they're flaky

# ✅ 对：第三人称
description: Use when tests have race conditions, timing dependencies, or pass/fail inconsistently
```

> description 会被注入系统提示，用第一人称会让 agent 困惑「这是谁的视角」。

#### 铁律 4：具体触发场景，不要抽象

```yaml
# ❌ 错：太抽象
description: For async testing

# ❌ 错：绑死技术细节
description: Use when tests use setTimeout/sleep and are flaky

# ✅ 对：描述问题，不要绑技术
description: Use when tests have race conditions, timing dependencies, or pass/fail inconsistently
```

> 「async testing」太抽象，agent 不知道什么时候想起来它。绑死「setTimeout/sleep」又太技术——一个用 Python `asyncio` 的项目不会主动匹配。**写「问题特征」而不是「技术关键词」**。

#### 铁律 5：尽量 500 字符内，frontmatter 整体不超过 1024 字符

> superpowers 官方对 frontmatter 整体长度的硬性限制（来自 `writing-skills/SKILL.md`）：
>
> > **Max 1024 characters total** (frontmatter)
> > **Keep under 500 characters if possible** (description)

description 太长有两个问题：

1. **100 个 skill 拼起来 = 100 行**，每行 100 字符就 1 万 token——挤占真正干活的空间
2. **agent 注意力会跳着读**，过长的 description 关键信息被淹没

### 2.3 可选字段（其它平台扩展）

不同平台对 frontmatter 的支持略有差异。下表是常见扩展字段：

| 字段        | 用途                                    | 来源           |
| ----------- | --------------------------------------- | -------------- |
| `name`      | skill 标识（必填）                       | 所有平台       |
| `description` | 触发描述（必填）                       | 所有平台       |
| `license`   | skill 许可（MIT / Apache-2.0）          | agentskills.io |
| `allowed-tools` | skill 加载时允许的工具白名单         | 部分平台       |
| `metadata`  | 任意键值对（author / version / tags）  | 部分平台       |
| `model`     | skill 使用的模型                        | 实验性         |

> **实战建议**：superpowers 5.1.0 全系列只用了 `name` + `description` 两个字段。**这两个就够了**。等真的需要扩展时再加。

## 三、Markdown 正文结构

frontmatter 之后是 skill 的**指令主体**——agent 加载完整 skill 后要执行的流程。

### 3.1 superpowers 通用结构模板

打开任何一份 superpowers 的 `SKILL.md`，都会看到**类似的章节顺序**：

```markdown
---
name: <skill-name>
description: Use when <triggering conditions>
---

# <Title>

<核心原则 1-2 句话>

## Overview / When to Use
<适用场景 / 不适用场景>

## Iron Law / Core Principle
<不可违反的红线>

## Checklist
<步骤清单>

## Process Flow
<流程图 / dot graph>

## The Process
<详细步骤>

## Anti-Patterns / Red Flags
<常见错误 + 修正>

## Verification Checklist
<完成前自检>

## When Stuck
<卡壳时的解决思路>
```

> 例：[test-driven-development/SKILL.md](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/skills/test-driven-development/SKILL.md) 完整地演示了这个结构——Overview / When to Use / The Iron Law / Red-Green-Refactor（带流程图）/ Good vs Bad Tests / Why Order Matters / Common Rationalizations / Red Flags / Verification Checklist / When Stuck / Debugging Integration。

### 3.2 三个真实 SKILL.md 对比

| 维度           | brainstorming                            | using-superpowers                              | test-driven-development                       |
| -------------- | ---------------------------------------- | ---------------------------------------------- | ---------------------------------------------- |
| 行数           | 165 行                                   | 118 行                                         | 372 行                                         |
| 核心原则       | "Don't write code without approved design" | "Invoke skills BEFORE any response"           | "No production code without failing test"     |
| 触发条件       | "any creative work"                      | "starting any conversation"                   | "implementing any feature or bugfix"          |
| 流程图         | `dot` digraph（9 步）                    | `dot` digraph（skill invocation 流程）        | `dot` digraph（RED-GREEN-REFACTOR）           |
| 关键结构       | HARD-GATE 标签                          | SUBAGENT-STOP + EXTREMELY-IMPORTANT 标签      | Iron Law 文本框                                |
| 是否引用 references | 是（visual-companion.md）             | 是（gemini-tools / copilot-tools / codex-tools）| 是（testing-anti-patterns.md）                |
| 是否用 scripts | 是（5 个文件）                            | 否                                             | 否                                             |

**关键观察**：

1. **brainstorming** 的 `HARD-GATE` 标签是「**绝对禁止**」的标志——「Do NOT invoke any implementation skill ... until you have presented a design」。这种 XML-style 标签是 superpowers 的**强烈语气**约定，等同于代码里的 hard assertion。
2. **using-superpowers** 的 `EXTREMELY-IMPORTANT` + `SUBAGENT-STOP` 标签负责「**优先级声明**」——子 agent 直接跳过，常规 agent 强制遵守。
3. **test-driven-development** 的「The Iron Law」用代码块框起来：

   ```
   NO PRODUCTION CODE WITHOUT A FAILING TEST FIRST
   ```

   这种**类代码的红线**让 agent 把它当作 spec 一样严格遵守。

### 3.3 HARD-GATE / SUBAGENT-STOP / EXTREMELY-IMPORTANT 标签

superpowers 用三种 XML-style 标签表达**优先级**：

| 标签                  | 含义                                                | 出现位置                                  |
| --------------------- | --------------------------------------------------- | ----------------------------------------- |
| `<HARD-GATE>`         | **绝对禁止**跨越的边界（不满足条件不能做下一步）       | brainstorming                              |
| `<SUBAGENT-STOP>`     | 如果是子 agent 派来的，**直接跳过本 skill**           | using-superpowers 第一段                  |
| `<EXTREMELY-IMPORTANT>` | **强制优先**：比系统提示更优先，必须遵守            | using-superpowers 中段、session-start 注入 |

> 这些标签**不是规范要求**——它们是 superpowers 自己的约定，**用来对抗 agent「理性化」倾向**。比如 `<EXTREMELY-IMPORTANT>` 块里的：

> > "If you think there is even a 1% chance a skill might apply to what you are doing, you ABSOLUTELY MUST invoke the skill."

> 这种「**强行压住 agent 偷懒**」的话术，是 superpowers 的精髓。**写自己的 skill 时**遇到关键流程都可以用。

### 3.4 流程图（Graphviz dot）

superpowers 的 SKILL.md 大量用 `dot` graphviz 语法画流程图。例如 [brainstorming/SKILL.md](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/skills/brainstorming/SKILL.md) 里的：

```dot
digraph brainstorming {
    "Explore project context" [shape=box];
    "Visual questions ahead?" [shape=diamond];
    "Offer Visual Companion\n(own message, no other content)" [shape=box];
    "Ask clarifying questions" [shape=box];
    "Propose 2-3 approaches" [shape=box];
    "Present design sections" [shape=box];
    "User approves design?" [shape=diamond];
    "Write design doc" [shape=box];
    "Spec self-review\n(fix inline)" [shape=box];
    "User reviews spec?" [shape=diamond];
    "Invoke writing-plans skill" [shape=doublecircle];

    "Explore project context" -> "Visual questions ahead?";
    "Visual questions ahead?" -> "Offer Visual Companion\n(own message, no other content)" [label="yes"];
    ...
}
```

> 渲染规则：各种 plugin harness 通常支持把 `dot` 代码块渲染成 SVG / PNG。**流程图比纯文字 checklist 更难被 agent 跳过**——视觉信号更强。

> 反模式（`writing-skills/SKILL.md` 里强调的）：**不要在流程图节点里塞代码**——节点应该用动名词短语（"Check test fails"），让 agent 复制流程图当 todo list。

## 四、可选目录：scripts / references / assets

SKILL.md 主体之外，三个**可选子目录**承担「配套资源」角色：

### 4.1 scripts/：可执行脚本

装在 skill 同目录下的脚本可以**在 agent 上下文里直接调用**（agent 用 Bash 工具执行）。

superpowers 真实例子——`skills/brainstorming/scripts/`：

```
scripts/
├── start-server.sh         ← 启动 visual companion 本地 HTTP 服务
├── stop-server.sh          ← 停止服务
├── server.cjs              ← Node 实现的 HTTP server
├── helper.js               ← 浏览器端 helper
└── frame-template.html     ← 浏览器页面模板
```

**使用方式**（[visual-companion.md](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/skills/brainstorming/visual-companion.md)）：

```bash
# 在 agent 上下文里，agent 直接 Bash 执行
scripts/start-server.sh --project-dir /path/to/project

# 返回 JSON
{
  "type": "server-started",
  "port": 52341,
  "url": "http://localhost:52341",
  "screen_dir": "/path/to/project/.superpowers/brainstorm/12345-1706000000/content",
  "state_dir": "/path/to/project/.superpowers/brainstorm/12345-1706000000/state"
}
```

> **类比 npm**：`scripts/` 就是 `package.json` 里的 `"scripts"` 字段——平台无关的执行入口。区别是 npm scripts 是声明式（`"build": "tsc"`），plugin scripts 是真实可执行文件。

**scripts 的设计原则**：

1. **跨平台**：用 `bash` + 必要的环境探测（避免 `#!/usr/bin/env python3` 这类强依赖）
2. **幂等**：重复运行不破坏状态
3. **JSON 输出**：让 agent 容易解析
4. **退出码规范**：`0` 成功 / `1` 失败 / `2` 用法错误

### 4.2 references/：按需加载的子文档

`references/` 目录是 SKILL.md 的「**附录 / 字典 / 工具书**」——平时不加载，agent 真正需要时才读。

#### 4.2.1 子文档 vs 主文档的边界

superpowers 的划分原则（来自 `writing-skills/SKILL.md`）：

> **Keep inline:**
> - Principles and concepts
> - Code patterns (< 50 lines)
> - Everything else
>
> **Separate files for:**
> 1. **Heavy reference** (100+ lines) - API docs, comprehensive syntax
> 2. **Reusable tools** - Scripts, utilities, templates

也就是：< 50 行的代码片段放正文；> 100 行的 API 文档、子 prompt 模板放 references。

#### 4.2.2 superpowers 的 references 真实案例

| 主 SKILL.md                  | references 文件                                          | 用途                                  |
| ---------------------------- | -------------------------------------------------------- | ------------------------------------- |
| `using-superpowers/SKILL.md` | `references/gemini-tools.md`                             | Gemini CLI 工具名映射表（53 行）       |
| `using-superpowers/SKILL.md` | `references/copilot-tools.md`                            | Copilot CLI 工具名映射表（42 行）     |
| `using-superpowers/SKILL.md` | `references/codex-tools.md`                              | Codex 工具名映射 + 沙箱注意事项（62 行）|
| `test-driven-development/SKILL.md` | `testing-anti-patterns.md`                        | TDD 反模式（独立成文件）                |
| `systematic-debugging/SKILL.md` | `find-polluter.sh` + `test-academic.md` + `test-pressure-1.md` 等 | 系统化调试的多角度辅助材料  |
| `brainstorming/SKILL.md`     | `visual-companion.md` + `spec-document-reviewer-prompt.md` | 视觉化伴侣的完整指南 + 子 prompt 模板  |

> 关键观察：`using-superpowers` 主文档只讲「**何时用 skill 工具**」，**所有平台特定的工具名映射**（`Skill` 对应 `activate_skill` 还是 `skill`）都丢到 references。**主文档保持平台无关**。

#### 4.2.3 `@` 引用语法

superpowers 用 `@file.md` 语法在 SKILL.md 正文里**软引用** references：

[test-driven-development/SKILL.md](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/skills/test-driven-development/SKILL.md) 末尾：

```markdown
## Testing Anti-Patterns

When adding mocks or test utilities, read @testing-anti-patterns.md to avoid common pitfalls:
- Testing mock behavior instead of real behavior
- Adding test-only methods to production classes
- Mocking without understanding dependencies
```

[using-superpowers/SKILL.md](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/skills/using-superpowers/SKILL.md) 关键段：

```markdown
## Platform Adaptation

Skills use Claude Code tool names. Non-CC platforms: see `references/copilot-tools.md` (Copilot CLI),
`references/codex-tools.md` (Codex) for tool equivalents. Gemini CLI users get the tool mapping
loaded automatically via GEMINI.md.
```

**`@` 引用的好处**：

| 引用方式              | 行为                          | token 代价              |
| --------------------- | ----------------------------- | ----------------------- |
| `@file.md`            | **软引用**——agent 看到 `@` 时**有需要才读** | 平时 0 token            |
| 硬链接 `[file.md](path)` | 链接形式，不强制加载        | 平时 0 token            |
| `Read` 工具直接读      | 立即全量加载                  | **一次性 100% token**   |
| `@skills/x/SKILL.md`   | **立即强制加载**整个 skill    | **200k+ context 警告**   |

> ⚠️ **跨 skill 引用要慎重**：superpowers `writing-skills/SKILL.md` 明确警告：
>
> > - ❌ Bad: `@skills/testing/test-driven-development/SKILL.md` (force-loads, burns context)
> > - ❌ Bad: `See skills/testing/test-driven-development` (unclear if required)
> > - ✅ Good: `**REQUIRED SUB-SKILL:** Use superpowers:test-driven-development`
>
> 跨 skill 引用用**纯文字提示 + skill 名称**，不要用 `@` 强制加载。

#### 4.2.4 references 的命名规范

| 命名                          | 用途                                       |
| ----------------------------- | ------------------------------------------ |
| `<platform>-tools.md`         | 平台工具名映射（gemini-tools / copilot-tools / codex-tools） |
| `<topic>-prompt.md`           | 子 agent 用的 prompt 模板（`spec-document-reviewer-prompt.md`）|
| `<topic>-reviewer-prompt.md`  | 评审型 subagent prompt 模板                |
| `testing-anti-patterns.md`    | 反模式清单（独立成文件）                    |
| `<topic>-example.<ext>`       | 示例代码（`condition-based-waiting-example.ts`）|

> 类比：references/ 就是 skill 的 `node_modules`——按需引用的辅助资源。

### 4.3 assets/：输出用素材

`assets/` 目录装**输出给用户看的素材**——模板、icon、截图、占位图。

superpowers 的 `assets/` 目录：

```
assets/
└── superpowers-small.svg    ← Codex App 用的 plugin icon
```

`.codex-plugin/plugin.json` 里引用：

```json
{
  "interface": {
    "composerIcon": "./assets/superpowers-small.svg",
    "logo": "./assets/app-icon.png"
  }
}
```

> **设计原则**：
> 1. 路径用**相对**（`./assets/x.svg`），不要硬编码绝对路径
> 2. icon 推荐 **SVG**——小、可缩放、跨平台渲染一致
> 3. 截图放 `assets/screenshots/`，marketplace 校验时会读

> **常见误区**：把 agent 内部用的辅助文件（脚本 / 文档）塞到 `assets/`。正确的是：**脚本 → `scripts/`、文档 → `references/`、只用于最终展示的资源 → `assets/`**。

## 五、按需加载机制：与 deepagents 的对应

### 5.1 agent 是怎么「找到」一个 skill 的

回忆 [deepagents/07 - Skills 技能系统](/deepagents/07-Skills技能系统) 里的加载流程：

```
1. 启动 / SessionStart
   ↓
2. agent 收到 system prompt + skills/<x>/SKILL.md 的所有 description
   ↓
3. 用户发请求："Let's make a react todo list"
   ↓
4. agent 看 description 列表：
   - brainstorming: "Use when creating features..."     ← 匹配
   - test-driven-development: "Use when implementing..."  ← 也匹配
   - using-superpowers: "Use when starting conversation" ← 已加载
   ↓
5. agent 用 Skill 工具调用 brainstorming → 完整 SKILL.md 加载进上下文
   ↓
6. 按 skill 指令执行流程：先 brainstorming（设计）→ writing-plans → TDD → ...
```

> superpowers 实际多了一个前置步骤：**SessionStart hook 注入 using-superpowers 的完整 SKILL.md**。这样 agent 不用先调 Skill 工具就知道「看到相关任务就去 Skill 工具查」。

### 5.2 描述匹配的精度问题

description 写得不好会**直接导致 agent 找不到 skill**：

| description                                    | 触发概率 | 问题                                |
| ---------------------------------------------- | -------- | ----------------------------------- |
| `"useful tools"`                               | 几乎 0   | 太抽象                              |
| `"For TDD"`                                    | 低       | 没说「什么时候」                    |
| `"Use when implementing features or bugfixes"` | 高       | 触发条件清晰                        |
| `"You MUST use this before any creative work"` | 极高     | 强烈语气 + 明确边界                  |

> superpowers 的 brainstorming 用「**You MUST**」开头——这是故意的。description 里的命令式语气比礼貌的「Use when」更让 agent 重视。**这跟传统提示工程的「please / could you」完全相反**。

### 5.3 token 经济：为什么要「按需」

简单算一笔账：

- 假设 1 个 plugin 装 10 个 skill
- 每个 skill 主 SKILL.md 平均 200 行（~1000 token）
- **常驻模式**（所有 SKILL.md 都在上下文）：10000 token
- **按需模式**（只有 description）：10 × 100 = 1000 token
- **加载时**：额外 1000 token（一个完整 skill）

| 模式          | 启动时 token | 加载 skill 时 token  | 总成本             |
| ------------- | ------------ | -------------------- | ------------------ |
| 常驻          | 10000        | 0                    | **10000**          |
| 按需          | 1000         | 1000                 | **2000**（只用 1 个 skill）|
| 节省          | 90%          | —                    | **80%+**           |

> **这就是为什么 plugin 不能把所有指令塞 CLAUDE.md**。CLAUDE.md 是常驻的，SKILL.md 是按需的。**该用哪个的判断**见 [01 - Plugin 概念与生态地图](/ai-plugin/01-Plugin概念与生态地图) 第七节。

### 5.4 渐进式披露的完整图

把 superpowers 实际行为画成图：

```
SessionStart
    │
    ▼
hook 注入 using-superpowers 的完整 SKILL.md
    │
    ▼
agent 看到 "You have superpowers..." + 用 using-superpowers 的工作流
    │
    ▼
用户发请求：我要做一个 todo list
    │
    ▼
agent 按 using-superpowers 流程：
    1. 看 brainstorming description → 匹配 → Skill 工具加载
    2. 按 brainstorming 流程跑：问问题 → 设计 → spec → user 批准
    3. 设计批准后 → writing-plans description → Skill 工具加载
    4. 按 writing-plans 流程拆任务
    5. 实施时 → test-driven-development description → Skill 工具加载
    6. 按 TDD 流程：RED → GREEN → REFACTOR
    7. 完成后 → verification-before-completion description → Skill 工具加载
    8. 自检 → 完成
```

> 这就是「**skill 链**」——一个 skill 完成后 agent 主动看下一个 skill 的 description，匹配就加载。每个 skill 加载时长 1-2K token，**全程上下文里只有当前活跃的 skill**。

## 六、写好 description 的实战技巧

### 6.1 5 个反例 + 5 个正例

来自 [writing-skills/SKILL.md](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/skills/writing-skills/SKILL.md) 的实战对比：

```yaml
# ❌ 反例 1: 太抽象
description: For async testing

# ❌ 反例 2: 第一人称
description: I can help you with async tests when they're flaky

# ❌ 反例 3: 绑死技术
description: Use when tests use setTimeout/sleep and are flaky

# ❌ 反例 4: 总结流程
description: Use for TDD - write test first, watch it fail, write minimal code, refactor

# ❌ 反例 5: 不说何时用
description: Helps debug issues

# ✅ 正例 1: 描述问题
description: Use when tests have race conditions, timing dependencies, or pass/fail inconsistently

# ✅ 正例 2: 强语气 + 明确边界
description: You MUST use this before any creative work - creating features, building components,
  adding functionality, or modifying behavior. Explores user intent, requirements and design before implementation.

# ✅ 正例 3: 触发时机 + 强指令
description: Use when starting any conversation - establishes how to find and use skills,
  requiring Skill tool invocation before ANY response including clarifying questions

# ✅ 正例 4: 简洁触发条件
description: Use when implementing any feature or bugfix, before writing implementation code

# ✅ 正例 5: 明确不适用
description: Use when debugging any issue, before proposing fixes
```

### 6.2 description 长度对照

| Skill                       | description 字符数（估算） |
| --------------------------- | ------------------------ |
| `brainstorming`             | 200 字符                  |
| `using-superpowers`         | 200 字符                  |
| `test-driven-development`   | 90 字符                   |
| `systematic-debugging`      | 60 字符                   |
| `writing-skills`            | 120 字符                  |

> 都**远低于 500 字符上限**。**短的、精准的 description 比长的更易触发**——因为 agent 在一长串 description 里更容易锁定短句。

### 6.3 description 里的「绝对」语气

superpowers 习惯用「**MUST**」「**NEVER**」「**You ABSOLUTELY**」等绝对词：

```yaml
description: "You MUST use this before any creative work..."
description: "requiring Skill tool invocation before ANY response including clarifying questions"
description: "Use when implementing any feature or bugfix, **before writing implementation code**"
```

> 这是反直觉的——传统提示工程讲究「soft language」（"please consider..."）。但 description 是**注入系统提示的指令**，不是用户的请求，**越绝对越有效**。这跟 [deepagents/05 - 规划与上下文管理](/deepagents/05-规划与上下文管理) 讲的「**硬约束**」心智一致。

## 七、references 的引用方式详解

### 7.1 三种引用方式

| 方式           | 例子                                       | 行为                          |
| -------------- | ------------------------------------------ | ----------------------------- |
| **软引用（推荐）** | `@references/foo.md` 或 `see references/foo.md` | agent 看到需要时用 Read 工具读 |
| **硬引用**     | 直接 `Read` 工具调用                        | 立即加载（破坏按需）          |
| **嵌入**       | 把内容直接复制到主 SKILL.md                  | 增大主文档（破坏分层）        |

> superpowers 实践：**绝大多数 references 用软引用**——`@file.md` 或文字提示「see references/xxx」。**只有极少数关键 subagent prompt 用文件路径 + skill 主动 Read**。

### 7.2 `@` 语法的具体行为

- `@./path/to/file.md`：**软引用**——agent 看到 `@` 时**根据上下文决定**是否 Read
- `@file.md`（不带路径）：**同目录引用**——agent 会找当前 SKILL.md 同目录的 `references/`
- `@/absolute/path`：通常不推荐——破坏可移植性

superpowers 的 `@` 引用基本都**不带路径**或**用相对路径**：

```markdown
When adding mocks or test utilities, read @testing-anti-patterns.md to avoid common pitfalls:
```

> `testing-anti-patterns.md` 在 `skills/test-driven-development/` 目录下，agent 自动在同目录找。

### 7.3 反模式：把 references 内容塞主文档

```markdown
# ❌ 错：主文档 500 行，references 模式硬塞
## Testing Anti-Patterns (inlined 100+ lines here)
... 100 行内容 ...

# ✅ 对：主文档只给概要 + 软引用
## Testing Anti-Patterns

When adding mocks or test utilities, read @testing-anti-patterns.md:
- Testing mock behavior instead of real behavior
- Adding test-only methods to production classes
- Mocking without understanding dependencies
```

> 为什么要这样：**主文档是 hot path**（每次任务都可能加载），references 是 cold path（特定场景才需要）。**冷热分离是 token 经济的关键**。

### 7.4 实战：什么时候拆 references

| 场景                                    | 拆 / 不拆 | 理由                              |
| --------------------------------------- | --------- | --------------------------------- |
| 50 行代码示例                            | 不拆      | 直接放主文档                       |
| 100+ 行 API 文档                         | 拆        | 平时不读                          |
| 平台特定的工具名映射表                    | 拆        | 只有非 Claude 平台需要             |
| 完整的 subagent prompt 模板             | 拆        | 只有 dispatch 时用                |
| 反模式清单（10+ 条）                      | 可拆可合   | 看使用频率                        |
| 流程图（dot 语法）                        | 不拆      | 流程图是 hot path                  |

> 经验值：**主文档 200-400 行最舒服**。超过 500 行就开始考虑拆 references。

## 八、superpowers 三个 SKILL.md 的元信息对比

为了帮助理解「写一个 skill」是什么体感，下面是 superpowers 三个最常被引用的 skill 的元信息：

| 字段                  | brainstorming                                    | using-superpowers                              | test-driven-development                       |
| --------------------- | ------------------------------------------------ | ---------------------------------------------- | ---------------------------------------------- |
| name                  | `brainstorming`                                  | `using-superpowers`                            | `test-driven-development`                     |
| description 字符数    | ~200                                             | ~200                                            | ~90                                            |
| 主文档行数            | 165                                              | 118                                             | 372                                            |
| scripts 数量          | 5                                                | 0                                               | 0                                              |
| references 数量       | 2（visual-companion / spec-document-reviewer-prompt）| 3（gemini-tools / copilot-tools / codex-tools）| 1（testing-anti-patterns）                    |
| 关键标签              | `<HARD-GATE>`                                    | `<SUBAGENT-STOP>`, `<EXTREMELY-IMPORTANT>`      | 无特殊标签，但有「The Iron Law」               |
| 流程图                | 9 步 dot graph                                   | skill_flow dot graph                            | RED-GREEN-REFACTOR 循环图                      |
| 调用的其它 skill       | writing-plans（下一步）                          | 所有 skill                                      | writing-skills（提到 TDD→技能元学习）         |
| 维护者                | obra/superpowers                                 | obra/superpowers                                | obra/superpowers                                |

> **观察**：
> 1. `using-superpowers` 极短——118 行主文档，因为它的**唯一职责是教 agent 用 Skill 工具**
> 2. `test-driven-development` 最长——372 行，因为 TDD 涉及大量反模式 + 案例对比
> 3. `brainstorming` 中等——165 行，但带 5 个 scripts（visual companion 是重功能）

## 九、自己写 SKILL.md 的完整流程

总结前 8 节，写一个自己的 SKILL.md 推荐流程：

### 步骤 1：明确触发条件（写 description）

> 用 1 句话回答：「用户说 / 做什么时，应该加载这个 skill？」
>
> 要求：第三人称、以 "Use when..." 开头、< 200 字符。

### 步骤 2：明确核心原则（写第一段 Overview）

> 用 1-2 句话回答：「这个 skill 的最高原则是什么？违反什么算严重错误？」
>
> 例（TDD）："No production code without a failing test first"

### 步骤 3：列 checklist

> 5-9 步的线性流程，每步动词开头（"Write failing test"、"Run npm test"……）。
>
> **不要超过 9 步**——超过就拆 references。

### 步骤 4：画流程图（可选但推荐）

> 用 dot 语法画关键决策点（菱形）和动作（方框）。**节点用动名词短语**。

### 步骤 5：写 anti-pattern / red flags

> 「**这些想法意味着你在偷懒**」——列 5-10 条「常见的偷懒借口 + 真相」。
>
> 这是 superpowers 最有特色的一节。

### 步骤 6：写 verification checklist

> 「**完成前自检**」——5-10 个 checkbox。
>
> 例（TDD）：「每个新函数都有测试？」「看过测试失败？」「最小代码通过？」

### 步骤 7：决定是否拆 references

> 任何 > 100 行的内容（API 文档、prompt 模板、平台特定映射）拆 references。
>
> 用 `@file.md` 软引用，主文档只放 1-2 行概要。

### 步骤 8：用 TDD 测 skill 本身

> **写 skill 也是 TDD**。先让 agent 跑一个 baseline（没有 skill），记录它「偷懒」的话术；再写 skill 堵住；再跑同样场景验证。详见 [07 - 编写你的第一个 skill](/ai-plugin/07-编写你的第一个skill)。

## 常见陷阱与最佳实践

- **description 写成流程摘要**：「Use for TDD - write test, watch fail, write code, refactor」——agent 看完就照做，**跳过完整 skill**。永远只写「Use when...」。
- **frontmatter 整体超 1024 字符**：加载会失败或截断。每个 description 控制在 < 500 字符。
- **name 用大写 / 下划线 / 空格**：`TestDrivenDevelopment`（错） / `test_driven_development`（错） / `test driven development`（错）。统一用 kebab-case。
- **SKILL.md 写到 1000 行**：硬塞 references / assets 内容。**该拆就拆**。
- **references 用绝对路径引用**：`@/Users/me/skill/foo.md`——破坏可移植性。**永远用相对路径或裸文件名**。
- **跨 skill 强制加载**：`@skills/test-driven-development/SKILL.md` —— 烧 200K context。**用纯文字 + skill 名称提示**。
- **subagent prompt 塞主文档**：`implementer-prompt.md` 200 行内容全塞 SKILL.md——平时不读也会占 token。**拆 references**。
- **assets 和 scripts 混淆**：icon / 截图 / 模板放 `assets/`；可执行文件放 `scripts/`。manifest 里只引用 `assets/`。
- **目录名 ≠ skill name**：目录 `tdd` 但 frontmatter `name: test-driven-development`——容易导致 `Skill` 工具调用错。**保持一致**。
- **没有 verification checklist**：agent 完成 skill 后不知道「自检什么」。**永远加 5-10 个 checkbox**。
- **没有 anti-pattern 章节**：agent 容易掉进同样的坑。**至少列 3-5 条「常见借口 + 真相」**。

## 速查表

| 概念                | 关键信息                                                       |
| ------------------- | -------------------------------------------------------------- |
| SKILL.md 位置       | `skills/<skill-name>/SKILL.md`                                 |
| 必填 frontmatter    | `name`（kebab-case）/ `description`（"Use when..." 开头）       |
| description 长度    | < 500 字符，整体 frontmatter < 1024 字符                       |
| 必填正文            | Overview / When to Use / Checklist / Process / Anti-pattern / Verification |
| 可选目录            | `scripts/`（可执行）/ `references/`（按需文档）/ `assets/`（输出素材）|
| references 引用     | `@file.md` 软引用，避免 `@` 跨 skill 强制加载                  |
| 关键标签            | `<HARD-GATE>`（绝对禁止）/ `<SUBAGENT-STOP>`（子 agent 跳过）/ `<EXTREMELY-IMPORTANT>`（强约束）|
| 流程图语法          | `dot` graphviz（`digraph` / `shape=box` / `shape=diamond`）     |
| description 语气    | 命令式（MUST / NEVER / You ABSOLUTELY），不用软语言            |
| 加载机制            | description 注入 system prompt → 描述匹配 → Skill 工具调用 → 完整 SKILL.md 注入 |
| 真实案例            | [brainstorming/SKILL.md](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/skills/brainstorming/SKILL.md) / [using-superpowers/SKILL.md](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/skills/using-superpowers/SKILL.md) / [test-driven-development/SKILL.md](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/skills/test-driven-development/SKILL.md) |
| 必读对照            | [deepagents/07 - Skills 技能系统](/deepagents/07-Skills技能系统) |

## 小结

- SKILL.md = 「**渐进式披露**」机制的规范形式：frontmatter 平时 1 行，正文按需全量加载。
- **frontmatter 是命门**：`name` 用 kebab-case，`description` 用「Use when...」开头，< 500 字符，**只写触发条件不写流程**。
- **正文结构**：Overview → Checklist → Process Flow → Anti-pattern → Verification Checklist。**主文档 200-400 行最舒服**。
- **三个子目录分工清晰**：`scripts/` 可执行、`references/` 按需文档、`assets/` 输出素材。
- **`@` 引用是关键技巧**：references 软引用避免主文档臃肿；**跨 skill 引用用纯文字 + skill 名**，不要 `@` 强制加载。
- **superpowers 的精髓**：HARD-GATE / SUBAGENT-STOP / EXTREMELY-IMPORTANT 等强约束标签 + 命令式 description + 详细的 anti-pattern 清单。**这是对抗 agent 「偷懒」的系统性手段**。
- **写 skill 也是 TDD**：先跑 baseline、记录偷懒话术、再写 skill 堵住、再跑同样场景验证。

下一篇，从「**声明式的指令**」转到「**执行式的钩子**」——hook 怎么在会话开始、工具调用前后注入上下文，理解 plugin 的另一半力量——见 [05 - Hooks 体系：会话生命周期注入](/ai-plugin/05-Hooks体系会话生命周期注入)。
