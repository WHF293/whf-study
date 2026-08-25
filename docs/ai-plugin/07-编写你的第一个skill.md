# 07 - 编写你的第一个 skill

> 🔗 **想看底层原理？** 本章的「**SKILL.md 渐进式披露 + frontmatter 元数据驱动匹配**」在 [deepagents 第 7 篇](/deepagents/07-Skills技能系统) 里有完整推导——`description` 字段是 agent 唯一索引，全文靠 `Skill` 工具按需展开。读那篇理解 token 经济学，读本章把它变成能跑的文件。
>
> - [deepagents/07 - Skills 技能系统](/deepagents/07-Skills技能系统)
> - [ai-plugin/04 - SKILL.md 系统：按需加载指令](/ai-plugin/04-SKILLmd系统按需加载指令)
> - [ai-plugin/06 - 跨平台 adapter：CLAUDE.md / AGENTS.md / GEMINI.md](/ai-plugin/06-跨平台adapter)

## 本章概述

> 上一章我们搭了一个「能跑」的最简 plugin，里面只有一个 `hello` skill。本章**真正动手**复刻 superpowers 项目里最核心的 skill——`brainstorming`——它**强制 agent 在任何创作工作前先和用户对齐设计**，是 superpowers 14 个 skill 的「总入口」。我们会用**三个版本**迭代它的写法：v1 是「能跑的最小版」、v2 加 anti-pattern + checklist + 流程图、v3 加上跨平台兼容与硬性 HARD-GATE 标记。读完后你不仅能照抄一个 skill，还能理解**为什么**每段都要这样写。

## 一、brainstorming skill 在 superpowers 里的位置

打开 `C:\Users\viruser.v-desktop\.claude\plugins\cache\claude-plugins-official\superpowers\5.1.0\skills\`，14 个 skill 里第一个就是 `brainstorming/`：

```
skills/
├── brainstorming/                ← 本章主角
├── using-superpowers/           ← bootstrap skill，告诉 agent 怎么用 skills
├── writing-plans/                ← 写计划
├── test-driven-development/      ← TDD
├── systematic-debugging/         ← 调试
├── writing-skills/               ← 教你怎么写新 skill（meta!）
├── ...
```

`brainstorming/SKILL.md`（[文件路径](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/skills/brainstorming/SKILL.md)）只有 165 行，但它是**所有 implementation 类 skill 的前置关卡**：

- 写新组件 → 必跑 brainstorming
- 加新功能 → 必跑 brainstorming
- 改行为 → 必跑 brainstorming
- 改配置文件 → 必跑 brainstorming

> 即使「**这只是一个一行配置的修改**」也得跑。**这是 superpowers 的强约束**——它用 skill 把工程纪律**编码进 agent 行为**里。

整个 brainstorming skill 配套资源：

```
skills/brainstorming/
├── SKILL.md                          ← 主文件（frontmatter + 流程）
├── visual-companion.md               ← 浏览器伴侣说明
├── spec-document-reviewer-prompt.md  ← spec 文档评审 prompt 模板
└── scripts/                          ← 浏览器伴侣的 Node 服务
    ├── frame-template.html
    ├── helper.js
    ├── server.cjs
    ├── start-server.sh
    └── stop-server.sh
```

`scripts/` 是**可选**的——只有当用户接受「**Visual Companion**」（视觉伴侣）才会用到。本章我们只关心 `SKILL.md` 本身。

## 二、v1：能跑的最小版

我们先写**最简版**——一个只有 30 行的 SKILL.md，能让 agent 知道「**遇到创作任务就加载我**」。

### 2.1 创建文件

在 `D:\whf\my-plugin\skills\brainstorm\SKILL.md` 创建：

```markdown
---
name: brainstorm
description: "Use when the user wants to create a new feature, build a component, or modify behavior. Helps turn ideas into a design before writing code."
---

# Brainstorm

Before writing any code, you MUST help the user turn their idea into a design.

## Process

1. Ask the user what they want to build
2. Ask 3-5 clarifying questions, one at a time
3. Propose a design
4. Get user approval
5. Only then start implementing
```

**两个部分**：

1. **YAML frontmatter**（`---` 包围）—— `name` 是 skill 标识，`description` 是 agent 索引
2. **Markdown 正文**—— 加载后 agent 实际执行的指令

### 2.2 frontmatter 三要素

frontmatter 是 SKILL.md 唯一的「**机器可读**」部分，agent 在没加载正文时只能看到它：

```yaml
---
name: brainstorm                       # 必填，skill 标识
description: "Use when the user wants to create a new feature..."  # 必填，agent 据此判断何时加载
---
```

**`description` 是命门**。它写得好不好，决定 agent 能不能「**找到**」这个 skill。superpowers 的 brainstorming 用了一个**强语气句式**：

> "You MUST use this before any creative work - creating features, building components, adding functionality, or modifying behavior. Explores user intent, requirements and design before implementation."

拆开看：

| 元素           | 写法                                     | 作用                       |
| -------------- | ---------------------------------------- | -------------------------- |
| **触发关键词** | "creative work / features / components / functionality / modifying behavior" | 让 agent 在这些场景下联想到这个 skill |
| **强语气**     | "You MUST use this"                      | 增加权重（agent 倾向更严肃对待） |
| **效果描述**   | "Explores user intent, requirements and design before implementation" | 让 agent 知道加载后会发生什么 |

> 类比 JS 项目：`description` 就像 `package.json` 的 `description` 字段——npm 网站的搜索结果页就靠它决定展示什么。**写得好 = 被找到**。

### 2.3 把 v1 装上看效果

在 Claude Code 的 settings.json 里挂上 plugin（参考 [03 - 最小可运行 Claude Plugin](/ai-plugin/03-最小可运行ClaudePlugin)），新开会话后输入：

```
你：帮我加一个「按日期筛选订单」的功能
```

**预期行为**：
- agent 看到「加功能」→ 在脑中匹配 `description` → 加载 `brainstorm` skill
- agent 按 `Process` 流程走，先问需求、问约束、给方案
- **不会直接动手写代码**

**v1 的局限**：

- 没有「**为什么必须这样做**」的解释
- 没有「**什么场景不要跳过**」的警告
- 没有可视化的流程图，agent 容易漏步骤
- 没有跨平台兼容（Codex / Cursor 的 `Skill` 工具可能用不同名字）

## 三、v2：加上 anti-pattern + checklist + 流程图

v1 能跑，但不够「**严肃**」。superpowers 的真正写法是**让 agent 知道不这样做的后果**。v2 加三样东西：

1. **Anti-Pattern 章节**——警告「这看起来太简单不需要设计」是最大的陷阱
2. **Checklist**——把流程拆成 todo 项，强制 agent 创建任务
3. **`dot` 流程图**——可视化状态机，让分支一目了然

### 3.1 加上 `<HARD-GATE>` 与 anti-pattern

修改 v1，在正文最前面加：

```markdown
<HARD-GATE>
Do NOT invoke any implementation skill, write any code, scaffold any project, or take any implementation action until you have presented a design and the user has approved it. This applies to EVERY project regardless of perceived simplicity.
</HARD-GATE>

## Anti-Pattern: "This Is Too Simple To Need A Design"

Every project goes through this process. A todo list, a single-function utility, a config change — all of them. "Simple" projects are where unexamined assumptions cause the most wasted work. The design can be short (a few sentences for truly simple projects), but you MUST present it and get approval.
```

**`<HARD-GATE>` 标签**是 superpowers 的独家约定——agent 看到这种尖括号包裹的**全大写标签**，会**高度认真对待**。这其实是一种**视觉信号**，类比前端：

> 就像 React 里的 `// eslint-disable-next-line` 注释——给工具看的人类可读标记。

**Anti-Pattern 章节**直接念给 agent 听：不要以为「简单」就能跳过。它是反向的**红队思维**——把「**可能钻空子的理由**」全部列出来，然后逐条击破。

superpowers 的真实 anti-pattern 文案是：

> "Every project goes through this process. A todo list, a single-function utility, a config change — all of them. 'Simple' projects are where unexamined assumptions cause the most wasted work."

这一段**没有新指令**，但它预先堵住了 agent 的合理化路径：「这只是个一行修改啊」、「用户都说了要快速做」、「我直接动手更快」——这些想法都被 anti-pattern 章节**正面否定**。

### 3.2 加上 checklist

在 anti-pattern 后加：

```markdown
## Checklist

You MUST create a task for each of these items and complete them in order:

1. **Explore project context** — check files, docs, recent commits
2. **Ask clarifying questions** — one at a time, understand purpose/constraints/success criteria
3. **Propose 2-3 approaches** — with trade-offs and your recommendation
4. **Present design** — in sections scaled to their complexity, get user approval after each section
5. **Write design doc** — save to `docs/specs/YYYY-MM-DD-<topic>-design.md` and commit
6. **Spec self-review** — quick inline check for placeholders, contradictions, ambiguity, scope
7. **User reviews written spec** — ask user to review the spec file before proceeding
8. **Transition to implementation** — invoke writing-plans skill to create implementation plan
```

**checklist 的妙处**：

- 「**You MUST create a task**」—— 强制 agent 用 `TodoWrite`（Claude Code 的内置工具）把每条转成 todo
- 「**in order**」—— 强制顺序，不能跳
- 每条有**加粗标题**（"Explore project context"）和**破折号说明**（"— check files, docs, recent commits"）——标题是给 agent 看的「**步骤名**」，说明是给用户看的「**这一步做什么**」

> 类比前端：`checklist` 就像 `package.json` 的 `scripts`——`"build": "tsc && vite build"`，每一个命令都**有名字** + **有具体内容**。agent 看到名字就大概知道要做什么，看到内容就知道细节。

### 3.3 加上 `dot` 流程图

在 checklist 后加：

````markdown
## Process Flow

```dot
digraph brainstorming {
    "Explore project context" [shape=box];
    "Ask clarifying questions" [shape=box];
    "Propose 2-3 approaches" [shape=box];
    "Present design sections" [shape=box];
    "User approves design?" [shape=diamond];
    "Write design doc" [shape=box];
    "User reviews spec?" [shape=diamond];
    "Invoke writing-plans skill" [shape=doublecircle];

    "Explore project context" -> "Ask clarifying questions";
    "Ask clarifying questions" -> "Propose 2-3 approaches";
    "Propose 2-3 approaches" -> "Present design sections";
    "Present design sections" -> "User approves design?";
    "User approves design?" -> "Present design sections" [label="no, revise"];
    "User approves design?" -> "Write design doc" [label="yes"];
    "Write design doc" -> "User reviews spec?";
    "User reviews spec?" -> "Write design doc" [label="changes requested"];
    "User reviews spec?" -> "Invoke writing-plans skill" [label="approved"];
}
```
````

**`dot` 块是什么**？

- Graphviz 的 DOT 语言，描述有向图
- 多数 AI 编程助手（Claude Code / Codex / Cursor）**能识别**并渲染——把代码块变成**真实可视的流程图**
- 即使不能渲染，agent 也能**自己解析文本**走流程

**形状约定**（Graphviz 标准）：

| 形状             | 含义         | 用法                  |
| ---------------- | ------------ | --------------------- |
| `box`            | 普通步骤     | 流程节点              |
| `diamond`        | 判断/分支    | 用户的 yes/no 决策     |
| `doublecircle`   | 终点         | 流程结束（terminal state） |

superpowers 用 `doublecircle` 标「**Invoke writing-plans skill**」—— 强调这是**唯一终点**：

> "**The terminal state is invoking writing-plans.** Do NOT invoke frontend-design, mcp-builder, or any other implementation skill. The ONLY skill you invoke after brainstorming is writing-plans."

这是 superpowers 的**铁律**——brainstorming 跑完只能进 writing-plans，不能跳到其它实现 skill。这个文字说明 + 流程图 `doublecircle` 双重保险。

### 3.4 v2 完整版

把上面的章节拼起来，v2 完整版约 80 行：

```markdown
---
name: brainstorm
description: "You MUST use this before any creative work - creating features, building components, adding functionality, or modifying behavior. Explores user intent, requirements and design before implementation."
---

# Brainstorming Ideas Into Designs

Help turn ideas into fully formed designs through natural collaborative dialogue.

<HARD-GATE>
Do NOT invoke any implementation skill, write any code, scaffold any project, or take any implementation action until you have presented a design and the user has approved it. This applies to EVERY project regardless of perceived simplicity.
</HARD-GATE>

## Anti-Pattern: "This Is Too Simple To Need A Design"

Every project goes through this process. A todo list, a single-function utility, a config change — all of them. "Simple" projects are where unexamined assumptions cause the most wasted work. The design can be short (a few sentences for truly simple projects), but you MUST present it and get approval.

## Checklist

You MUST create a task for each of these items and complete them in order:

1. **Explore project context** — check files, docs, recent commits
2. **Ask clarifying questions** — one at a time, understand purpose/constraints/success criteria
3. **Propose 2-3 approaches** — with trade-offs and your recommendation
4. **Present design** — in sections scaled to their complexity, get user approval after each section
5. **Write design doc** — save to `docs/specs/YYYY-MM-DD-<topic>-design.md` and commit
6. **Spec self-review** — quick inline check for placeholders, contradictions, ambiguity, scope
7. **User reviews written spec** — ask user to review the spec file before proceeding
8. **Transition to implementation** — invoke writing-plans skill to create implementation plan

## Process Flow

```dot
digraph brainstorming {
    "Explore project context" [shape=box];
    "Ask clarifying questions" [shape=box];
    "Propose 2-3 approaches" [shape=box];
    "Present design sections" [shape=box];
    "User approves design?" [shape=diamond];
    "Write design doc" [shape=box];
    "User reviews spec?" [shape=diamond];
    "Invoke writing-plans skill" [shape=doublecircle];

    "Explore project context" -> "Ask clarifying questions";
    "Ask clarifying questions" -> "Propose 2-3 approaches";
    "Propose 2-3 approaches" -> "Present design sections";
    "Present design sections" -> "User approves design?";
    "User approves design?" -> "Present design sections" [label="no, revise"];
    "User approves design?" -> "Write design doc" [label="yes"];
    "Write design doc" -> "User reviews spec?";
    "User reviews spec?" -> "Write design doc" [label="changes requested"];
    "User reviews spec?" -> "Invoke writing-plans skill" [label="approved"];
}
```

## Key Principles

- **One question at a time** - Don't overwhelm with multiple questions
- **Multiple choice preferred** - Easier to answer than open-ended when possible
- **YAGNI ruthlessly** - Remove unnecessary features from all designs
- **Explore alternatives** - Always propose 2-3 approaches before settling
- **Incremental validation** - Present design, get approval before moving on
- **Be flexible** - Go back and clarify when something doesn't make sense
```

80 行看起来比 v1 长很多，但**每一段都有用**。对比 superpowers 原版 165 行，v2 是它约 50% 的浓缩版，**足够日常使用**。

## 四、v3：跨平台兼容 + 硬性 HARD-GATE + references/ 拆分

v2 已经够好用，但 superpowers 的真版还有**三个增强**：

1. **把视觉伴侣说明拆成 `references/visual-companion.md`**
2. **每个章节加更多「**应当做什么**」的细化指令**
3. **完整保留 frontmatter 的强语气 + HARD-GATE 提示**

我们用 v3 复刻 superpowers 的**真正结构**。

### 4.1 拆出 `references/`

长内容拆出去是 superpowers 的标准做法。`SKILL.md` 只放**主流程**，细节放 `references/<topic>.md`。

```
skills/brainstorming/
├── SKILL.md                       ← 主流程（80 行）
├── references/
│   └── visual-companion.md        ← 浏览器伴侣详细说明（150 行）
└── scripts/                       ← 浏览器伴侣 Node 服务
    └── ...
```

`SKILL.md` 引用 references：

```markdown
If the user accepts the companion, read the detailed guide before proceeding:
`skills/brainstorming/references/visual-companion.md`
```

agent 看到这一行，**按需**用 `Read` 工具去读那个文件。**这就是「**渐进式披露**」的真功夫**——平时只占 80 行上下文，需要时再展开。

> 类比 JS：就像 `import()` 动态加载——`import('./visual-companion.md')` 只在用户接受伴侣时才执行。`SKILL.md` 主体保持精简。

### 4.2 完整 frontmatter + 标题结构

v3 的 frontmatter 完全照搬 superpowers：

```yaml
---
name: brainstorming
description: "You MUST use this before any creative work - creating features, building components, adding functionality, or modifying behavior. Explores user intent, requirements and design before implementation."
---
```

注意是 `brainstorming`（复数）—— superpowers 的命名是「brainstorming ideas into designs」这个完整短语，**单数**版本太笼统，**复数**更准确表达「**这一类工作**」。

v3 的章节顺序严格按 superpowers：

1. 标题 + 副标题
2. `<HARD-GATE>`
3. Anti-Pattern 章节
4. Checklist
5. Process Flow（dot 图）
6. The Process（详细步骤）
7. After the Design
8. Key Principles
9. Visual Companion（带 references 引用）

### 4.3 The Process 章节——把每步讲透

v2 的 checklist 只列步骤名，v3 在 checklist 后加一节「**The Process**」，把每步**详细**讲一遍：

```markdown
## The Process

**Understanding the idea:**

- Check out the current project state first (files, docs, recent commits)
- Before asking detailed questions, assess scope: if the request describes multiple independent subsystems (e.g., "build a platform with chat, file storage, billing, and analytics"), flag this immediately. Don't spend questions refining details of a project that needs to be decomposed first.
- For appropriately-scoped projects, ask questions one at a time to refine the idea
- Prefer multiple choice questions when possible, but open-ended is fine too
- Only one question per message - if a topic needs more exploration, break it into multiple questions
- Focus on understanding: purpose, constraints, success criteria

**Exploring approaches:**

- Propose 2-3 different approaches with trade-offs
- Present options conversationally with your recommendation and reasoning
- Lead with your recommended option and explain why

**Presenting the design:**

- Once you believe you understand what you're building, present the design
- Scale each section to its complexity: a few sentences if straightforward, up to 200-300 words if nuanced
- Ask after each section whether it looks right so far
- Cover: architecture, components, data flow, error handling, testing
- Be ready to go back and clarify if something doesn't make sense
```

**加粗小标题**（`**Understanding the idea:**`）相当于**二级 checklist**——把第一阶段再拆成 6 个子要点。agent 在跑「**Ask clarifying questions**」时，会按这 6 条**逐条执行**。

> 类比：checklist 是「**骨架**」，The Process 是「**血肉**」。骨架强制顺序，血肉解释每一步的子规则。

### 4.4 Design for isolation 原则

v3 多了一节「**Design for isolation and clarity**」，讲的是**设计本身的原则**：

```markdown
**Design for isolation and clarity:**

- Break the system into smaller units that each have one clear purpose, communicate through well-defined interfaces, and can be understood and tested independently
- For each unit, you should be able to answer: what does it do, how do you use it, and what does it depend on?
- Can someone understand what a unit does without reading its internals? Can you change the internals without breaking consumers? If not, the boundaries need work.
- Smaller, well-bounded units are also easier for you to work with - you reason better about code you can hold in context at once, and your edits are more reliable when files are focused. When a file grows large, that's often a signal that it's doing too much.
```

这一节**不是流程**，是**设计哲学**——告诉 agent 在做设计时**应该如何思考**。

> 类比 SOLID 原则——「**单一职责**」不是某一步的 checklist，而是**贯穿所有设计决策的思维方式**。

### 4.5 Spec Self-Review 步骤

v3 在「**After the Design**」章节加了 spec 自检：

```markdown
**Spec Self-Review:**
After writing the spec document, look at it with fresh eyes:

1. **Placeholder scan:** Any "TBD", "TODO", incomplete sections, or vague requirements? Fix them.
2. **Internal consistency:** Do any sections contradict each other? Does the architecture match the feature descriptions?
3. **Scope check:** Is this focused enough for a single implementation plan, or does it need decomposition?
4. **Ambiguity check:** Could any requirement be interpreted two different ways? If so, pick one and make it explicit.

Fix any issues inline. No need to re-review — just fix and move on.
```

这是 superpowers 的**元规则**——**对自己产出的 spec 做自检**。四个检查项（占位符 / 一致性 / 范围 / 歧义）覆盖了**90% 的 spec 缺陷**。

### 4.6 User Review Gate

写完 spec 后还有一个**用户确认环节**：

```markdown
**User Review Gate:**
After the spec review loop passes, ask the user to review the written spec before proceeding:

> "Spec written and committed to `<path>`. Please review it and let me know if you want to make any changes before we start writing out the implementation plan."

Wait for the user's response. If they request changes, make them and re-run the spec review loop. Only proceed once the user approves.
```

**`<path>` 这种尖括号占位符**是 superpowers 的约定——agent 看到就知道要**替换**成实际路径。

### 4.7 Visual Companion 章节

最后是 Visual Companion——告诉 agent **是否**以及**何时**用浏览器伴侣：

```markdown
## Visual Companion

A browser-based companion for showing mockups, diagrams, and visual options during brainstorming. Available as a tool — not a mode.

**Offering the companion:** When you anticipate that upcoming questions will involve visual content (mockups, layouts, diagrams), offer it once for consent:
> "Some of what we're working on might be easier to explain if I can show it to you in a web browser. I can put together mockups, diagrams, comparisons, and other visuals as we go. This feature is still new and can be token-intensive. Want to try it? (Requires opening a local URL)"

**This offer MUST be its own message.** Do not combine it with clarifying questions, context summaries, or any other content.

If they agree to the companion, read the detailed guide before proceeding:
`skills/brainstorming/references/visual-companion.md`
```

注意三件事：

- "**This offer MUST be its own message**"—— 必须独立成一条消息，不能和其它内容混
- "**Available as a tool — not a mode**"—— 是**工具**不是**状态**，别把它当成切换
- 用 `Read` 工具**按需**展开 references/visual-companion.md

### 4.8 v3 完整版结构

最终 v3 完整版约 165 行（与 superpowers 一致），结构如下：

```markdown
---
name: brainstorming
description: "..."
---

# Brainstorming Ideas Into Designs
[一段总览]

<HARD-GATE>
[...]
</HARD-GATE>

## Anti-Pattern: "This Is Too Simple To Need A Design"
[一段反模式]

## Checklist
[8 条步骤]

## Process Flow
[dot 流程图]

**The terminal state is invoking writing-plans.** [...]

## The Process
[三个子节：**Understanding the idea / Exploring approaches / Presenting the design**]

**Design for isolation and clarity:** [...]
**Working in existing codebases:** [...]

## After the Design
[3 个子节：**Documentation / Spec Self-Review / User Review Gate / Implementation**]

## Key Principles
[6 条原则]

## Visual Companion
[如何用、何时用、references 引用]
```

每一节都是**有目的的**。下面我们做个**对比表**，说明为什么是这 8 节。

## 五、为什么是这 8 节？—— SKILL.md 的解剖

把 superpowers 的 brainstorming 拆成**四个层次**，理解每一层在做什么：

| 层次           | 章节                                    | 作用                                       |
| -------------- | --------------------------------------- | ------------------------------------------ |
| **强制层**     | `<HARD-GATE>`                           | 视觉信号，让 agent 高度认真                |
| **反例层**     | Anti-Pattern                            | 堵住 agent 的合理化借口                    |
| **流程层**     | Checklist + dot Flow + The Process     | 强制顺序 + 可视化 + 细节展开                |
| **原则层**     | Key Principles + Design for isolation   | 跨场景适用的思维方式                        |
| **元层**       | Spec Self-Review + User Review Gate     | 对自己产出物的自检 + 用户确认              |
| **能力扩展层** | Visual Companion                        | 跨工具的增强（浏览器伴侣）                 |

**类比软件设计**：

- **强制层** = TypeScript 的 `readonly` 关键字（编译期阻止修改）
- **反例层** = ESLint 的 `no-explicit-any` 规则（编码规范上禁止）
- **流程层** = CI pipeline（顺序执行的步骤）
- **原则层** = Clean Code（贯穿全局的指导思想）
- **元层** = code review（产出后再检查）
- **能力扩展层** = 插件机制（按需加载的额外功能）

## 六、frontmatter 写法详解

frontmatter 是 SKILL.md 的**唯一机器可读部分**——agent 没加载正文时只能看到它。**所以它写得好不好 = skill 找得到找不到**。

### 6.1 必填字段

| 字段           | 必填 | 作用                          | 写法建议                                       |
| -------------- | ---- | ----------------------------- | ---------------------------------------------- |
| `name`         | ✅   | skill 标识符，目录名应一致     | 复数 / 动名词形式（`brainstorming` 而非 `brainstorm`） |
| `description`  | ✅   | agent 索引 + 触发依据         | 强语气 + 触发关键词 + 效果描述                |

### 6.2 description 写法的三种流派

看 superpowers 14 个 skill 的 description 写法，能总结出**三种流派**：

**流派 1：强语气 + 关键词列举**（最常见）

```yaml
description: "You MUST use this before any creative work - creating features, building components, adding functionality, or modifying behavior. Explores user intent, requirements and design before implementation."
```

> "You MUST use this before any X - [列举触发场景]. [做这件事的效果]."

**流派 2：纯触发条件**（轻量 skill）

```yaml
description: "Use when starting any conversation - establishes how to find and use skills, requiring Skill tool invocation before ANY response including clarifying questions"
```

> "Use when [场景] - [效果描述]"

**流派 3：步骤型**（强约束 skill）

```yaml
description: "Use when implementing any feature or bugfix - establishes TDD: write test first, watch it fail, write code, watch it pass, refactor"
```

> "Use when [场景] - [具体步骤]"

**对比 superpowers 的 brainstorming（流派 1）和 TDD skill**：

| Skill         | description 风格                                  |
| ------------- | ------------------------------------------------- |
| brainstorming | "You MUST use this before any creative work..."（强语气 + 列举） |
| using-superpowers | "Use when starting any conversation..."（轻量触发） |
| TDD           | "Use when implementing any feature or bugfix..."（步骤型） |

**经验法则**：

- **boot 类 skill**（using-superpowers）→ 流派 2，简短
- **process 类 skill**（brainstorming）→ 流派 1，强语气 + 触发场景列举
- **implementation 类 skill**（TDD）→ 流派 3，强约束 + 步骤

### 6.3 常见 description 错误

| 错误                                          | 为什么错                                        |
| --------------------------------------------- | ----------------------------------------------- |
| `description: "useful tools"`                 | 没有触发条件，agent 不知道何时加载              |
| `description: "helps with brainstorming"`     | 描述自己做什么 ≠ 描述何时用                      |
| `description: "Use when needed"`              | "needed" 是什么？agent 没法判断                  |
| 漏写 `description`                            | skill 完全不会被 agent 找到                      |
| 用「**I**」或「**we**」开头                   | description 是给 agent 看的元数据，不是用户故事  |

**正面 vs 反面例子**：

```yaml
# ❌ 错：含糊
description: "Brainstorming tool"
description: "Use this for design"
description: "I help with creative work"

# ✅ 对：强语气 + 触发场景 + 效果
description: "You MUST use this before any creative work - creating features, building components, adding functionality, or modifying behavior. Explores user intent, requirements and design before implementation."
```

## 七、Markdown 正文写法的关键约定

正文是 agent 加载后看到的**全部指令**。superpowers 用了一些**约定俗成**的写法：

### 7.1 必用：`<HARD-GATE>` / `<EXTREMELY-IMPORTANT>` / `<SUBAGENT-STOP>`

尖括号 + 全大写 + 连字符标签是 superpowers 的「**严重性标签**」：

| 标签                    | 含义                                       |
| ----------------------- | ------------------------------------------ |
| `<HARD-GATE>`           | 硬关卡——未满足条件绝对不能继续              |
| `<EXTREMELY-IMPORTANT>` | 极其重要——违反等同于严重错误                |
| `<SUBAGENT-STOP>`       | 子 agent 专用——主流程不需要时跳过本 skill   |
| `<important-reminder>`  | 提示性——在第一次回复时必须告诉用户某事      |

**它们不改变指令**——是给 agent 看的「**语气加重**」。类比：

> 就像邮件里写 "**URGENT**" 或「**请务必**」——技术上不影响内容，但接收方会**格外认真**。

### 7.2 必用：checklist 形式 + 加粗标题

```markdown
1. **Explore project context** — check files, docs, recent commits
2. **Ask clarifying questions** — one at a time, understand purpose/constraints/success criteria
3. **Propose 2-3 approaches** — with trade-offs and your recommendation
```

**加粗标题 + 破折号说明**的格式是 superpowers 的标准：

- 加粗部分：步骤名（"Explore project context"）
- 破折号后：做什么（"check files, docs, recent commits"）

agent 在 TodoWrite 时**会优先用加粗部分**作为任务名，**短而清晰**。

### 7.3 推荐：dot 流程图

```dot
digraph skill_name {
    "Step 1" [shape=box];
    "Step 2" [shape=box];
    "Decision?" [shape=diamond];
    "Done" [shape=doublecircle];
    
    "Step 1" -> "Step 2";
    "Step 2" -> "Decision?";
    "Decision?" -> "Step 2" [label="no"];
    "Decision?" -> "Done" [label="yes"];
}
```

**形状约定**（Graphviz 标准）：

| 形状              | 含义       | 用法          |
| ----------------- | ---------- | ------------- |
| `box`             | 普通步骤   | 默认          |
| `diamond`         | 判断节点   | yes/no 分支   |
| `ellipse`         | 状态       | 较少用         |
| `doublecircle`    | 终点       | 流程结束       |
| `parallelogram`   | 输入/输出  | 偶尔用        |

**绝大多数 AI 工具能识别 `dot` 代码块并渲染成图**。即使不渲染，agent 也能解析文本走流程。

### 7.4 推荐：`<HARD-GATE>` 紧贴标题

```markdown
# Brainstorming Ideas Into Designs

Help turn ideas into fully formed designs and specs through natural collaborative dialogue.

<HARD-GATE>
Do NOT invoke any implementation skill...
</HARD-GATE>
```

**HARD-GATE 放在「**总览段**」之后、「**Anti-Pattern**」之前**——agent 一加载就能立即看到约束，不用先读完 80 行才知道。

### 7.5 推荐：原则章节放最后

```markdown
## Key Principles

- **One question at a time** - Don't overwhelm with multiple questions
- **Multiple choice preferred** - Easier to answer than open-ended when possible
- **YAGNI ruthlessly** - Remove unnecessary features from all designs
- **Explore alternatives** - Always propose 2-3 approaches before settling
- **Incremental validation** - Present design, get approval before moving on
- **Be flexible** - Go back and clarify when something doesn't make sense
```

**原则章节放最后**是因为它是**横切性内容**——agent 在任何一步都可以回查。如果放最前，会被淹没在 HARD-GATE 和 checklist 里。

## 八、把 skill 装到自己 plugin 的完整流程

回到 `D:\whf\my-plugin`，把 brainstorming skill 装进去：

```powershell
# 1. 创建目录
New-Item -ItemType Directory -Path "D:\whf\my-plugin\skills\brainstorming\references" -Force

# 2. 把 v3 完整版 SKILL.md 写到 skills/brainstorming/SKILL.md
# (内容参考 4.8 节)

# 3. 可选：拆出去的 visual-companion.md
# （初版可以先写 10 行的占位说明，等以后再补）
@'
# Visual Companion

浏览器伴侣详细说明（占位）。

启用后，agent 会用 `scripts/server.cjs` 启动一个本地 HTTP 服务，在浏览器里展示 mockup / 草图 / 架构图。
'@ | Out-File -Encoding utf8 "D:\whf\my-plugin\skills\brainstorming\references\visual-companion.md"

# 4. 修改 plugin.json 描述，加上 keywords
$pluginJson = @'
{
  "name": "my-plugin",
  "version": "0.2.0",
  "description": "Brainstorming-first plugin: turn ideas into designs before writing code",
  "keywords": ["brainstorming", "design", "skills"]
}
'@
$pluginJson | Out-File -Encoding utf8 "D:\whf\my-plugin\.claude-plugin\plugin.json"

# 5. 升级 version 号（marketplace 靠 version 判更新）
```

新开会话后输入「**帮我加一个用户登录功能**」，应该会看到：

1. agent 创建一串 todo：Explore / Ask questions / Propose / Present / Write / Review / Plan
2. 第一条是 "**Explore project context**"——agent 主动读 README、查 git log
3. 然后才问问题

如果 agent 还是直接动手，**说明 description 写得太弱**——回到第 6.2 节调一下。

## 九、跨平台兼容：让 skill 也能在 Codex / Cursor / Gemini 跑

superpowers 的 brainstorming 在 Claude / Codex / Cursor / OpenCode / Gemini / Copilot 全部能跑——它是怎么做到的？

**核心原则**：**`SKILL.md` 正文**是**平台无关的**（用 `Skill` 工具的通用说法，不绑定具体工具名），平台特定的工具名映射放在**顶层 adapter**（`GEMINI.md` / `AGENTS.md`）。

superpowers 的 `using-superpowers/SKILL.md`（[文件路径](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/skills/using-superpowers/SKILL.md)）的写法：

```markdown
## How to Access Skills

**In Claude Code:** Use the `Skill` tool. When you invoke a skill, its content is loaded and presented to you—follow it directly. Never use the Read tool on skill files.

**In Copilot CLI:** Use the `skill` tool. Skills are auto-discovered from installed plugins. The `skill` tool works the same as Claude Code's `Skill` tool.

**In Gemini CLI:** Skills activate via the `activate_skill` tool. Gemini loads skill metadata at session start and activates the full content on demand.

**In other environments:** Check your platform's documentation for how skills are loaded.
```

**注意**：

- 它**不把工具名硬编码在每个 skill 里**——而是集中在 `using-superpowers/SKILL.md` 这一个「**meta skill**」里
- 每个具体 skill（brainstorming / TDD / debugging）只写 `use the Skill tool` 这样的通用说法
- 平台特定的工具名通过 `references/codex-tools.md` / `references/copilot-tools.md` / `references/gemini-tools.md` 提供

**这是 superpowers 的设计精髓**——**把变化的部分（工具名）抽到外层**。

### 9.1 给自己的 plugin 写跨平台兼容

如果你想让 brainstorming 在 Codex / Gemini 也能用，参考 `using-superpowers` 的做法：

1. `SKILL.md` 正文**只写通用说法**（"use the Skill tool" / "create todos"）
2. 在 `using-superpowers/SKILL.md`（或 `README.md`）里**说明各平台的工具名映射**
3. 如果平台差异巨大（OpenCode 是 JS 接口），写 `references/opencode-tools.md`

**对初学者**：先跑通 Claude 一个平台，等你真要支持第二个平台时再处理兼容。

## 十、写自己的第二个 skill：TDD 简化版

学完 brainstorming，我们写一个**互补的 skill**——TDD 简化版。两个 skill 配合使用：

```markdown
---
name: tdd
description: "Use when implementing any feature or bugfix - enforces test-driven development: write test first, watch it fail, write minimal code, watch it pass, then refactor."
---

# Test-Driven Development

Write the test first. Watch it fail. Write the code. Watch it pass. Refactor.

<HARD-GATE>
Do NOT write any production code without a failing test that requires it.
</HARD-GATE>

## Anti-Pattern: "I'll Write Tests After"

Tests written after the code passes whatever tests exist, not what the code should do. TDD forces you to specify behavior BEFORE implementation. Skipping it is how bugs get shipped.

## Checklist

You MUST create a task for each of these items:

1. **Write a failing test** — one assertion of the new behavior
2. **Run the test** — confirm it fails for the right reason
3. **Write minimal code** — just enough to make the test pass
4. **Run the test** — confirm it now passes
5. **Refactor** — clean up while keeping tests green
6. **Commit** — with a clear message

## Process Flow

```dot
digraph tdd {
    "Write failing test" [shape=box];
    "Test fails?" [shape=diamond];
    "Write minimal code" [shape=box];
    "Test passes?" [shape=diamond];
    "Refactor" [shape=box];
    "Tests still green?" [shape=diamond];
    "Commit" [shape=doublecircle];
    
    "Write failing test" -> "Test fails?";
    "Test fails?" -> "Write minimal code" [label="yes"];
    "Test fails?" -> "Fix test" [label="no, wrong reason"];
    "Fix test" -> "Write failing test";
    "Write minimal code" -> "Test passes?";
    "Test passes?" -> "Refactor" [label="yes"];
    "Test passes?" -> "Write minimal code" [label="no"];
    "Refactor" -> "Tests still green?";
    "Tests still green?" -> "Refactor" [label="no, fix"];
    "Tests still green?" -> "Commit" [label="yes"];
}
```

## Key Principles

- **Red-green-refactor** - The cycle is sacred
- **One assertion per test** - Easier to diagnose failures
- **Minimal code** - Resist the urge to add features
- **Refactor with confidence** - Tests are your safety net
```

20 行，**结构完全镜像 brainstorming**——frontmatter + HARD-GATE + Anti-Pattern + Checklist + dot Flow + Key Principles。**这就是模板**。

## 十一、和 deepagents 第 7 篇的对照

[deepagents/07 - Skills 技能系统](/deepagents/07-Skills技能系统) 讲了 skill 的「**渐进式披露**」机制。本章的 SKILL.md 写法是它的**具体落地**：

| deepagents 概念       | 本章对应写法                                     |
| --------------------- | ------------------------------------------------ |
| skill description 元数据 | YAML frontmatter 的 `description` 字段       |
| 工具调用触发          | `use the Skill tool`（`using-superpowers` 中）   |
| 加载后是 Markdown 指令 | SKILL.md 正文                                 |
| 拆 references/        | `references/visual-companion.md`                |
| 拆 scripts/           | `scripts/server.cjs`（visual companion）         |

> 一句话：**deepagents 第 7 篇告诉你 SKILL.md 为什么这样设计，本章告诉你怎么写出来**。

## 常见陷阱与最佳实践

- **description 写成「**这 skill 是什么**」而不是「**何时用**」**：agent 只能根据 description 决定何时加载，写成「**Use when...**」是黄金标准。
- **HARD-GATE 漏写**：brainstorming 这种「**必须先做的事**」必须用 `<HARD-GATE>` 包裹，否则 agent 会合理化跳过。
- **checklist 不强制创建 todo**：superpowers 的写法是「**You MUST create a task for each of these items**」——不是建议，是**强约束**。
- **dot 流程图忘记标 doublecircle 终点**：agent 可能误以为可以跳到其它 skill。**`shape=doublecircle` 标终点** + 文字说明「**The terminal state is invoking writing-plans**」双重保险。
- **SKILL.md 写超 300 行**：拆 `references/<topic>.md`，用 `Read` 工具按需展开。
- **平台工具名硬编码在每个 skill 里**：所有 skill 都该写「**use the Skill tool**」的通用说法，平台映射集中在 `using-superpowers` 或 `references/`。
- **Anti-Pattern 漏写**：它是「**红队思维**」——主动列出「**不这样做的理由**」，堵住 agent 的合理化路径。
- **Visual Companion 默认开启**：很多场景用不上浏览器伴侣，agent 应该**按需**问用户是否启用，而不是**默认**用。

## 速查表

| 章节             | 作用                              | 必填？       |
| ---------------- | --------------------------------- | ------------ |
| frontmatter      | name + description 元数据         | ✅ 必填      |
| `<HARD-GATE>`    | 视觉信号，强制约束                | 强约束 skill 必填 |
| Anti-Pattern     | 堵住合理化借口                    | 强约束 skill 必填 |
| Checklist        | 强制步骤 + TodoWrite              | ✅ 必填      |
| dot Flow         | 流程可视化 + 终点明确             | 复杂 skill 推荐 |
| The Process      | 每步详细展开                      | 复杂 skill 推荐 |
| Key Principles   | 横切性原则                        | 推荐         |
| After the Design | spec 自检 + 用户确认              | brainstorming 类必填 |
| Visual Companion | 跨工具能力扩展                    | 可选         |
| references/      | 长内容按需展开                    | 超过 200 行时拆 |

| 形状（dot）         | 含义       | 用法       |
| ------------------- | ---------- | ---------- |
| `box`               | 普通步骤   | 默认       |
| `diamond`           | 判断节点   | yes/no     |
| `doublecircle`      | 终点       | 流程结束   |

| description 流派    | 用法                   | 例子                       |
| ------------------- | ---------------------- | -------------------------- |
| 强语气 + 关键词列举 | process 类强约束 skill | brainstorming               |
| 纯触发条件          | bootstrap 类轻量 skill | using-superpowers           |
| 步骤型              | implementation 类      | TDD                         |

## 小结

- SKILL.md = YAML frontmatter（机器可读）+ Markdown 正文（agent 执行的指令）。
- frontmatter 的 `description` 决定 agent **能不能找到**这个 skill——必须包含「**Use when...**」+ 触发关键词 + 效果描述。
- 正文的标准结构：`<HARD-GATE>` + Anti-Pattern + Checklist + dot Flow + The Process + Key Principles。
- **三层强制**：HARD-GATE（视觉信号）+ Anti-Pattern（堵住合理化）+ Checklist（强制 TodoWrite）。
- **渐进式披露**：SKILL.md 主体保持精简（80-200 行），长内容拆到 `references/<topic>.md`，用 `Read` 工具按需展开。
- **跨平台兼容**：SKILL.md 正文只写通用说法（"use the Skill tool"），平台特定工具名集中在 meta skill 或 `references/`。

下一篇，我们把 skill 变成「**活的**」——用 SessionStart hook 在每次会话开始时把 skill 注入到 agent 上下文，包括 Windows / Unix 双兼容的 polyglot 技巧——见 [08 - 编写你的第一个 hook](/ai-plugin/08-编写你的第一个hook)。
