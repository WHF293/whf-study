# 01 - Plugin 概念与生态地图

> 🔗 **想看底层原理？** AI Plugin 的「**按需加载的 SKILL.md**」本质上是 [deepagents 第 7 篇](/deepagents/07-Skills技能系统) 讲的「**渐进式披露（progressive disclosure）**」机制——一份目录约定 + frontmatter 元数据 + Markdown 指令，三件套就能让一个 skill 在合适时机被加载进上下文。读本章之前建议先看那篇，理解 SKILL.md 解决的 token 痛点。
>
> - [deepagents/07 - Skills 技能系统](/deepagents/07-Skills技能系统)
> - [deepagents/01 - 入门与 harness 心智模型](/deepagents/01-入门与harness心智模型)

## 本章概述

> 你已经在用 Claude Code / Codex / Cursor 写代码。每个 AI 编程工具都有自己的「插件机制」：Claude 有 `.claude-plugin`、Codex 有 `.codex-plugin`、Cursor 有 `.cursor-plugin`、OpenCode 有 `plugins/` 目录、Gemini 有 Extension。本章建立 AI Plugin 的核心心智模型：manifest / skill / hook 三大抽象 + 五平台生态地图。读完你就能从「**用别人插件的用户**」变成「**会搭自己插件的开发者**」。

## 一、AI Plugin 是什么

**AI Plugin** = 给 AI 编程助手（Claude Code / Codex / Cursor / OpenCode / Gemini）打包好的一组**可复用能力**——skills、hooks、配置、脚本——让用户「**装上就能用**」，不必自己改配置。

类比一下：

> 如果 Claude Code 是 VS Code，那 **Plugin 就是 VS Code Extension**——一份 `manifest` 描述自己、若干 `skill` 是功能模块、`hook` 是生命周期钩子。一份写好的 plugin 可以**装到所有兼容的 AI 工具**里。

具体来说，AI Plugin 能做三件事：

1. **注入指令**（Skills）—— 把 `SKILL.md` 里的 Markdown 指令按需加载进 agent 上下文
2. **拦截生命周期**（Hooks）—— 在会话开始、工具调用前后插入自定义逻辑
3. **暴露配置**（Manifest）—— 给 plugin 起名、声明作者、声明兼容平台

`superpowers` 项目把这件事做到了极致：一份仓库同时支持 **8 种 AI 工具**（Claude Code、Codex CLI、Codex App、Factory Droid、Gemini CLI、OpenCode、Cursor、GitHub Copilot CLI），所有端共用同一份 `skills/` 和 `hooks/`。

### 与「自己改配置」对比

| 维度       | 自己改配置 / 改提示词                  | 用 AI Plugin                                       |
| ---------- | ------------------------------------- | -------------------------------------------------- |
| 分发方式   | 复制粘贴到每个项目                    | 一行命令安装，跨项目复用                            |
| 能力组织   | 一大坨 `CLAUDE.md`                    | 按场景拆分成多个 SKILL.md（brainstorming / TDD / …） |
| 加载时机   | 常驻在系统提示里                      | agent 按需加载（只占一行 description）              |
| 跨平台     | 只能在某个工具里用                    | 一份 plugin 多端生效                                |
| 维护       | 改一处全改                              | 在 plugin 仓库里改一次，所有用户更新                |

## 二、为什么各 AI 工具都做 plugin

如果你用过 npm / pip / VSCode 扩展，对这个模式不陌生：**生态系统的最大杠杆是插件机制**。

AI 编程工具也是一样。模型本身在变、上下文窗口在扩、能力在涨，但**每个用户的工作流不同**：

- 有的团队要**强制 TDD**
- 有的项目要**特定 commit message 格式**
- 有人要**发 PR 时自动跑 lint**
- 有人要**项目启动时自动读某份规范文档**

如果这些都让官方做，工具就臃肿不堪。**让社区做，工具保持精简**。这就是 plugin 机制的本质：**把工具的「可扩展点」标准化，让第三方能往里塞能力**。

> 类比：VS Code 之所以强，不是因为微软自己写了所有功能，而是因为**有 4 万个 Extension**。AI 编程工具也走这条路子——Claude 的 [claude-plugins-official](https://github.com/anthropics/claude-plugins-official)、Codex 的 [openai/plugins](https://github.com/openai/plugins) 都是在建市场。

## 三、核心三件套：manifest / skill / hook

任何 AI plugin 都由三个核心部件组成：

```
your-plugin/
├── .claude-plugin/         ← manifest：我是谁、我支持什么
│   └── plugin.json
├── skills/                 ← skills：按需加载的指令包
│   └── brainstorming/
│       └── SKILL.md
└── hooks/                  ← hooks：会话生命周期钩子
    └── hooks.json
```

### 3.1 Manifest：plugin 的身份证

每个平台都有自己的 manifest 目录（`.claude-plugin` / `.codex-plugin` / `.cursor-plugin`），里面放一个 JSON：

```json
{
  "name": "my-plugin",
  "version": "1.0.0",
  "description": "My awesome plugin"
}
```

> superpowers 的 `.claude-plugin/plugin.json` 完整版（[文件路径](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/.claude-plugin/plugin.json)）：
>
> ```json
> {
>   "name": "superpowers",
>   "description": "Core skills library for Claude Code: TDD, debugging, collaboration patterns, and proven techniques",
>   "version": "5.1.0",
>   "author": { "name": "Jesse Vincent", "email": "jesse@fsck.com" },
>   "homepage": "https://github.com/obra/superpowers",
>   "repository": "https://github.com/obra/superpowers",
>   "license": "MIT",
>   "keywords": ["skills", "tdd", "debugging", "collaboration", "best-practices", "workflows"]
> }
> ```

### 3.2 Skill：按需加载的指令包

一个 skill = 一个目录 + 一份 `SKILL.md`：

```
skills/
└── brainstorming/
    ├── SKILL.md             ← 必需：frontmatter + Markdown 指令
    ├── scripts/             ← 可选：可执行脚本
    ├── references/          ← 可选：按需加载的文档
    └── assets/              ← 可选：输出用素材
```

`SKILL.md` 结构：

```markdown
---
name: brainstorming
description: "You MUST use this before any creative work - ..."
---

# Brainstorming Ideas Into Designs

Help turn ideas into fully formed designs...

<HARD-GATE>
Do NOT invoke any implementation skill ... until you have presented a design ...
</HARD-GATE>
```

YAML frontmatter 必填两个字段：`name`（技能标识）+ `description`（agent 据此判断是否需要加载）。这是和 deepagents 的 skill 系统**完全一致**的约定。

> superpowers 的 `skills/brainstorming/SKILL.md` 完整版（[文件路径](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/skills/brainstorming/SKILL.md)）：一份 160 行的 Markdown，涵盖 anti-pattern 警告、checklist、流程图、原则等。

### 3.3 Hook：会话生命周期钩子

`hooks/hooks.json` 描述在哪些事件点触发哪些脚本：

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

> superpowers 的 `hooks/hooks.json`（[文件路径](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/hooks/hooks.json)）只注册了一个 SessionStart 钩子，用来在每次会话开始时**把 `using-superpowers` 的内容注入到 agent 上下文**——这就是为什么「装上 superpowers 后 agent 会自动检查相关 skill」的关键。

## 四、五大平台生态地图

AI Plugin 生态里目前主流的五个平台（按市场份额）：

| 平台                | Plugin 目录               | Manifest 文件                            | Hook 协议          | 特点                           |
| ------------------- | ------------------------- | ---------------------------------------- | ------------------ | ------------------------------ |
| **Claude Code**     | `.claude-plugin/`         | `plugin.json`                            | JSON + `hookSpecificOutput` | 官方主推，生态最完善           |
| **Codex CLI / App** | `.codex-plugin/`          | `plugin.json`（含 `interface` 字段）    | JSON               | OpenAI 官方，界面信息最丰富     |
| **Cursor**          | `.cursor-plugin/`         | `plugin.json`                            | `additional_context`（snake_case） | 强 IDE 集成                   |
| **OpenCode**        | `.opencode/plugins/`      | `superpowers.js`（直接是 JS 入口）       | 编程式             | 灵活但门槛高                   |
| **Gemini CLI**      | 仓库根                    | `gemini-extension.json`                  | `contextFileName` 指向 GEMINI.md | Google 官方                   |

> 注意：**Cursor 的 hooks 输出格式和 Claude 不一样**——Cursor 用 `additional_context`，Claude 用 `hookSpecificOutput.additionalContext`。superpowers 的 `session-start` 脚本里有专门处理这个差异的代码（[文件路径](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/hooks/session-start)）——这是写跨平台 plugin 最容易踩的坑之一。

详细对比见 [02 - 多平台总览与文件布局](/ai-plugin/02-多平台总览与文件布局)。

## 五、一次 plugin 安装到加载的完整流程

以 Claude Code 为例，理解这张图就理解 plugin 怎么生效的：

```
1. 用户执行 /plugin install my-plugin@marketplace
   │
   ▼
2. Claude 从 marketplace.json 拉取 plugin 仓库
   │
   ▼
3. 解析 .claude-plugin/plugin.json → 拿到 name/version/...
   │
   ▼
4. 把 plugin 目录复制到 ~/.claude/plugins/cache/<marketplace>/<name>/<version>/
   │
   ▼
5. 新会话启动 → 触发 SessionStart hook
   │
   ▼
6. hooks/hooks.json 中声明的命令被执行
   │
   ▼
7. hook 脚本把 JSON 输出返回给 Claude → 注入 additionalContext
   │
   ▼
8. agent 看到 using-superpowers 的指令 → 后续按需加载 skills/<x>/SKILL.md
```

> superpowers 在第 7 步会注入「**You have superpowers.**」的提示，告诉 agent：所有 SKILL.md 都在那里，遇到对应场景就 `Skill` 工具加载。这一步是 plugin **从死文件变活行为**的关键。详见 [08 - 编写你的第一个 hook](/ai-plugin/08-编写你的第一个hook)。

## 六、能用 AI Plugin 做什么

举几个真实场景，看 plugin 能解决什么问题：

| 场景                      | 装什么 plugin                                                | 解决什么痛点                                          |
| ------------------------- | ------------------------------------------------------------ | ----------------------------------------------------- |
| 强制团队 TDD 流程         | superpowers 的 `test-driven-development` skill             | 防止 agent 跳过测试直接写代码                          |
| 调研 + 自动写报告         | deepagents 的 plan / filesystem skill + agent harness       | 长任务要拆解、文件做草稿、自动摘要                      |
| 跑通 PR 全流程            | 自定义 plugin 的 `finishing-a-development-branch` skill     | 提交前自动 lint、测、review                            |
| 跨工具同一套工作流        | 一份 plugin 多端装                                          | 团队成员用 Claude / Codex / Cursor 不同工具，规则统一  |
| 项目级编码规范            | 项目根目录的 `.claude-plugin/` + 项目 SKILL.md              | 不用复制粘贴规范文档，agent 直接读                      |

> superpower 自己就是个典型例子：它装上后让 Claude **从「直接写代码的 agent」变成「会问问题、会写 plan、会 TDD、会 review 的工程师」**。这是 plugin 能做到的最深的能力注入。

## 七、与「直接改系统提示」的本质区别

很多新手会问：「我自己写个 `CLAUDE.md` 也能给 agent 加规则，为啥还要 plugin？」

核心区别在**加载时机**：

| 维度       | `CLAUDE.md` 规则                              | Plugin skill                                   |
| ---------- | -------------------------------------------- | ---------------------------------------------- |
| 加载时机   | **常驻**：每轮请求都发                        | **按需**：agent 判断需要才加载                  |
| 占上下文   | 全量（可能几千 token）                         | 平时一行 description；加载后占完整指令          |
| 适合场景   | 项目级**通用**规则（命名规范、commit 格式）    | 复杂**流程**（TDD、brainstorming、debugging）   |
| 跨项目     | 每个项目一份                                  | 装一次，跨所有项目                              |
| 工具切换   | Claude 专属                                   | 一份 plugin 多工具通用                          |

> 类比：`CLAUDE.md` 像「**公司墙上贴的标语**」——每天上班都能看到；Plugin skill 像「**工具间的设备使用手册**」——平时没人看，真要用某台机器时去查。两者配合最佳：标语定调，手册给步骤。

## 常见陷阱与最佳实践

- **把 plugin 当万能解药**：plugin 适合**跨项目复用的能力**，项目级的特殊规则仍然用 `CLAUDE.md`。
- **frontmatter 写得过短**：`description` 字段是 agent 判断「是否加载这个 skill」的唯一依据，写得太模糊（如 `description: "useful tools"`）agent 永远找不到它。**好的 description 要包含「use when...」**。
- **SKILL.md 写得太长**：单个 skill 超过 500 行就拆成 `SKILL.md` + `references/`。按需加载的精髓是「**用多少加载多少**」。
- **hooks 输出格式搞错**：Claude 用 `hookSpecificOutput.additionalContext`，Cursor 用 `additional_context`，Copilot 用 `additionalContext`。同一个 plugin 想多端跑就得写**平台分支**。
- **plugin 跨平台不写测试**：superpowers 的 PR 模板明确要求**新平台支持必须附带端到端测试 transcript**（详见 [13 - 调试、测试与发布](/ai-plugin/13-调试测试与发布)）。
- **Windows / Unix 兼容**：hook 脚本在不同 shell 下语法差异巨大，superpowers 的 `run-hook.cmd` 用了「**多语言 polyglot 脚本**」技巧（一个文件 cmd / bash 都能跑），详见 [08 - 编写你的第一个 hook](/ai-plugin/08-编写你的第一个hook)。

## 速查表

| 项              | 关键信息                                                              |
| --------------- | --------------------------------------------------------------------- |
| 三件套          | manifest（JSON 描述）/ skill（SKILL.md 指令）/ hook（生命周期钩子）    |
| 五平台          | Claude Code / Codex / Cursor / OpenCode / Gemini                     |
| superpowers 仓库 | `C:\Users\viruser.v-desktop\.claude\plugins\cache\claude-plugins-official\superpowers\5.1.0\` |
| 对应 GitHub     | https://github.com/obra/superpowers                                  |
| 核心心智        | 跨平台共享 `skills/` + `hooks/`，各端只是 manifest 差异              |
| 加载机制        | SessionStart 注入 using-X 提示 → agent 按 description 匹配 → Skill 工具加载完整 SKILL.md |
| 必读对照        | [deepagents/07 - Skills 技能系统](/deepagents/07-Skills技能系统)         |

## 小结

- AI Plugin = 给 AI 编程助手打包的**可复用能力包**，三件套：manifest + skill + hook。
- 它解决两个痛点：**跨项目复用**（团队 / 个人）+ **跨工具复用**（Claude / Codex / Cursor 等）。
- 五平台共享同一份 `skills/` 和 `hooks/`，manifest 略有差异；hooks 输出格式是最大坑点。
- superpowers 是当前最完整的多平台 plugin 案例，本系列以它为蓝本。

下一篇，进入文件层细节：每个平台的 manifest 怎么写、`skills/` 和 `hooks/` 怎么放、哪些字段是必填——见 [02 - 多平台总览与文件布局](/ai-plugin/02-多平台总览与文件布局)。
