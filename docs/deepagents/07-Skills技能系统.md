# 07 - Skills 技能系统

> 🔗 **想看底层原理？** Skills 是「按需加载的工具包」，本质是给 agent 装一组可复用行为。它的对照面是 langchainjs 里的 `bindTools()`--那边工具常驻系统提示，这边技能只在需要时加载。对照阅读，秒懂 Skills 解决了什么 token 痛点：
> - [langchainjs/04 - 工具与Agent](/langchainjs/04-工具与Agent)
> - [langgraph/04 - Agent与工具](/langgraph/04-Agent与工具)

## 本章概述

> 在 [langchainjs 第 4 章](/langchainjs/04-工具与Agent) 你学会了 `tool()` + `bindTools()` 把工具绑到模型上；在 Deep Agents [01 篇](/deepagents/01-入门与harness心智模型) 你看到 harness 内置了 `read_file` / `write_file` / `task` 等工具。但工具一多就有个痛点：**每个工具的 name + description + schema 都常驻在系统提示里，几十个工具一挂，光工具描述就吃掉几千 token**，agent 还没用就先付了「广告费」。Skills 就是解药：把一组操作打包成「技能包」，平时只把技能的 `description` 暴露给 agent，agent 判断「我需要这个技能」时才把完整指令加载进上下文。本章拆解 SKILL.md 结构、目录约定、按需加载机制、skill-creator 元技能。

## 一、Skills 是什么：按需加载的「技能包」

官方 README 一句话定义：

> **Skills - reusable behaviors the agent can load on demand.**
> （技能：agent 可以按需加载的可复用行为。）

关键词是 **on demand（按需）**。这和普通工具有本质区别：

- **普通工具（tools）**：在 `createDeepAgent({ tools })` 或 `model.bindTools()` 里声明后，**整轮会话都常驻在请求里**--每轮调模型，工具描述都跟着发一遍。
- **Skills**：平时只把技能的 `description`（一句话）暴露给 agent；agent 根据当前任务判断「我需要用 X 技能」时，才把该技能的完整 `SKILL.md` 内容**加载进上下文**。

> 类比：普通工具像「随身背着的工具箱」--不管用不用都背着，越背越沉；Skills 像「工具间」--平时只贴一张标签（description）说「这里有锤子」，真要敲钉子时才走进去拿。

每个 skill 的物理形态是一个目录，核心文件是 `SKILL.md`：

```markdown
# 一个 skill = 一个目录 + 一个 SKILL.md

skill-name/
├── SKILL.md          # 必需：元数据 + 指令正文
├── scripts/          # 可选：可执行脚本
├── references/       # 可选：按需加载的文档
└── assets/           # 可选：输出用素材
```

Skills 不是 middleware（注意：[01 篇](/deepagents/01-入门与harness心智模型) 把它列为四大支柱之一是从「能力维度」分，不是「实现维度」）。它是一套**按需加载机制**，由 harness 在 agent 调用前后注入和回收。

## 二、为什么用 Skills 而非普通工具

回到 langchainjs 第 4 章的心智模型：`model.bindTools([add, search, write_file, ...])` 把所有工具描述塞进每轮请求。工具少时无所谓，工具多时就出问题：

| 维度         | 普通工具（tools / bindTools）           | Skills                                  |
| ------------ | --------------------------------------- | ---------------------------------------- |
| 加载时机     | **常驻**：声明后每轮请求都带            | **按需**：agent 判断需要才加载           |
| 占上下文     | 全部工具的 name + description + schema  | 平时只占一行 description；加载后占完整指令 |
| 适合场景     | 高频、轻量、参数明确的原子操作          | 低频、重指令、含脚本/文档的复杂流程      |
| 定义方式     | `tool(fn, { name, description, schema })` | `SKILL.md` + 可选 bundled resources     |
| 复用粒度     | 单个函数                                | 一整套行为（指令 + 脚本 + 文档 + 素材）  |
| 跨 agent 复用 | 拷贝工具定义代码                        | 拷贝整个 skill 目录                      |

**典型场景**：一个「发 PR」技能，包含发 PR 的完整流程指引、一个调 `gh` CLI 的脚本、一份分支命名规范文档。如果做成普通工具，你得把这些都揉进 `description`（又长又难写），或者拆成多个工具（占更多上下文）。做成 skill，平时 agent 只看到一行 `description: "创建 GitHub PR，含分支命名与模板"`，真要发 PR 时才加载完整指引。

> **核心收益**：把「工具描述 token 成本」从 **O(工具数 × 单工具描述)** 降到 **O(技能数 × 一行 description)**，且只在真需要时付完整指令的代价。这正是 Claude Code 用 skill 体系撑起上百个能力而不爆上下文的秘诀。

## 三、SKILL.md 结构（重点）

每个 skill 的核心是 `SKILL.md`，由两部分组成：**YAML frontmatter（元数据）** + **Markdown 指令正文**。

### 3.1 官方结构（原文照录）

```
skill-name/
├── SKILL.md (required)
│   ├── YAML frontmatter metadata (required)
│   │   ├── name: (required)
│   │   └── description: (required)
│   └── Markdown instructions (required)
└── Bundled Resources (optional)
    ├── scripts/          - Executable code (TypeScript/JavaScript/etc.)
    ├── references/       - Documentation intended to be loaded into context as needed
    └── assets/           - Files used in output (templates, icons, fonts, etc.)
```

- **YAML frontmatter 必填两个字段**：`name`（技能标识）、`description`（agent 据此判断是否需要加载）。
- **Markdown 指令正文必填**：告诉 agent 加载该技能后该怎么干活。
- **Bundled Resources 全部可选**：按需挂载脚本、文档、素材。

### 3.2 一个完整的 SKILL.md 示例

以官方 `examples/skills/arxiv-search` 为蓝本，写一个论文搜索技能：

````markdown
---
name: arxiv-search
description: Search arXiv for academic papers by query. Use when the user asks to find research papers, literature reviews, or recent publications on a topic.
---

# arXiv Search

Use this skill to search arXiv for academic papers.

## How to run

Execute the search script via tsx, passing the query and optional max-papers:

```bash
npx tsx scripts/arxiv_search.ts "your search query" --max-papers 5
```

## Output format

The script prints paper metadata (title, authors, abstract, URL) as JSON.
Summarize the top papers for the user; do not dump raw JSON.
````

要点：

| 部分            | 写法                                          | 作用                              |
| --------------- | --------------------------------------------- | --------------------------------- |
| `name`          | 短横线分隔的小写标识（如 `arxiv-search`）     | skill 的唯一标识，用于加载引用    |
| `description`   | 一句话说明「何时用」+「干什么」               | **最关键字段**，agent 据此判断加载 |
| Markdown 正文   | 步骤化指令，含可执行命令、输出格式、注意事项  | 加载后作为 agent 的操作手册       |

> **`description` 是 skill 的「广告位」**：它**永远常驻**在 agent 上下文里（这是 skill 唯一常驻的部分）。写得清楚，agent 才会在对的时机加载；写得模糊，agent 要么漏加载（用不上技能），要么乱加载（浪费 token）。把它当成写给模型的「技能目录条目」--参考 [langchainjs 第 4 章](/langchainjs/04-工具与Agent) 里对工具 `description` 的同样强调。

## 四、目录结构（重点）

一个 skill 可以只有 `SKILL.md`，也可以带一整套资源。完整结构：

```
my-skill/
├── SKILL.md                  # 必需：元数据 + 指令
├── scripts/                  # 可选：可执行代码
│   ├── search.ts             #   TypeScript 脚本
│   ├── format.py             #   或其他语言
│   └── init_skill.ts         #   辅助脚本（初始化/校验）
├── references/               # 可选：按需加载的文档
│   ├── api-spec.md           #   详细 API 规范
│   ├── branch-naming.md      #   分支命名约定
│   └── troubleshooting.md    #   排错手册
└── assets/                   # 可选：输出用素材
    ├── pr-template.md        #   PR 模板
    ├── icon.svg              #   图标
    └── commit-msg.txt        #   commit message 模板
```

三个子目录的定位：

| 目录          | 内容                          | 何时进上下文                        |
| ------------- | ----------------------------- | ----------------------------------- |
| `scripts/`    | 可执行代码（TS/JS/Python 等） | agent 决定执行时 `npx tsx` 调用     |
| `references/` | 详细文档                      | agent 需要深挖细节时主动 `read`     |
| `assets/`     | 模板、图标、字体等输出素材    | agent 生成输出时读取并填入          |

> **关键区分**：`references/` 是「给 agent 看的文档」，`assets/` 是「给用户看的素材」。前者进上下文当知识，后者作为输出基底。别把 PR 模板塞进 `references/`--那是给 agent 读的规范，模板是要填进输出文件的素材，放 `assets/`。

### 4.1 最小 skill vs 完整 skill

```
# 最小 skill：只有 SKILL.md
hello-skill/
└── SKILL.md

# 完整 skill：带全套资源
pr-creator/
├── SKILL.md
├── scripts/
│   └── create_pr.ts        # 调 gh CLI 创建 PR
├── references/
│   ├── conventions.md      # 团队 PR 规范
│   └── review-checklist.md # 评审清单
└── assets/
    └── pr-template.md      # PR 描述模板
```

最小 skill 也能用--只要 `SKILL.md` 写清楚指令，agent 完全可以靠内置工具（`read_file` / `write_file` / `edit_file` / `execute`）完成任务，不需要额外脚本。资源目录是**为复杂场景准备的**，不是必填项。

## 五、按需加载机制

这是 Skills 区别于普通工具的核心。加载流程：

```
┌─────────────────────────────────────────────────────────────┐
│  平时（每轮请求）                                            │
│  ┌───────────────────────────────────────────────────────┐  │
│  │  系统提示 = 基础提示 + 所有 skill 的 description 列表  │  │
│  │  ┌──────────────────────────────────────────────────┐ │  │
│  │  │ - arxiv-search: Search arXiv for papers...       │ │  │
│  │  │ - pr-creator: Create GitHub PR with templates... │ │  │
│  │  │ - log-queryer: Query production logs...          │ │  │
│  │  └──────────────────────────────────────────────────┘ │  │
│  └───────────────────────────────────────────────────────┘  │
│                          ▲ 只有 description 常驻             │
└─────────────────────────────────────────────────────────────┘
                           │
                           │ 用户问「找一下蛋白质折叠的最新论文」
                           ▼
┌─────────────────────────────────────────────────────────────┐
│  agent 判断：需要 arxiv-search 技能                          │
│  ┌───────────────────────────────────────────────────────┐  │
│  │  加载 arxiv-search/SKILL.md 完整内容进上下文          │  │
│  │  ┌──────────────────────────────────────────────────┐ │  │
│  │  │ # arXiv Search                                  │ │  │
│  │  │ ## How to run                                   │ │  │
│  │  │ npx tsx scripts/arxiv_search.ts "..."           │ │  │
│  │  │ ## Output format ...                            │ │  │
│  │  └──────────────────────────────────────────────────┘ │  │
│  └───────────────────────────────────────────────────────┘  │
│                          ▲ 完整指令进上下文                  │
└─────────────────────────────────────────────────────────────┘
                           │
                           │ agent 按指令调 execute 工具跑脚本
                           ▼
                    得到论文列表，汇总给用户
```

要点：

1. **description 永远常驻**：所有已配置 skill 的 `description` 拼成一份「技能目录」，随系统提示每轮发给模型。这部分 token 成本很低（每个技能一句话）。
2. **完整指令按需加载**：agent 判断需要某技能时，harness 把该技能的 `SKILL.md` 正文读进上下文。这一刻才付完整指令的 token 代价。
3. **加载状态独立管理**：`skillsMetadata` 是 state 里的一个字段，记录「哪些 skill 已加载 / 何时加载」。这个字段在 `filterStateForSubagent` 的 `EXCLUDED_STATE_KEYS` 里（见 [06 篇](/deepagents/06-子代理Subagents) 子代理状态过滤），说明 **skill 加载状态不会被传给子代理**--子代理有自己的加载轨迹，不继承主 agent 的 skill 上下文。

> 对照 langchainjs 第 4 章：那边的 `bindTools()` 是「一次性全绑」，工具描述每轮都全量发；这边的 skill 加载是「渐进式」的，用多少加载多少。这正是长任务 agent 能挂载几十上百个能力而不爆上下文的根本原因。

## 六、配置：skills 指向技能目录

Skills 通过 `skills` 配置项挂载，值是**技能目录路径的数组**。

### 6.1 在 createDeepAgent 里配置

::: code-group
```typescript [TypeScript]
import { ChatOpenAI } from '@langchain/openai';
import { createDeepAgent } from 'deepagents';

const agent = createDeepAgent({
  model: new ChatOpenAI({ model: 'gpt-4o', temperature: 0 }),
  systemPrompt: '你是一个研究助手，能搜索论文、发 PR。',
  // skills 接收目录路径数组，harness 会扫描这些目录下的 SKILL.md
  skills: ['./skills/'],
});
```

```python [Python]
from langchain_openai import ChatOpenAI
from deepagents import create_deep_agent

agent = create_deep_agent(
    model=ChatOpenAI(model='gpt-4o', temperature=0),
    system_prompt='你是一个研究助手，能搜索论文、发 PR。',
    # skills 接收目录路径数组，harness 会扫描这些目录下的 SKILL.md
    skills=['./skills/'],
)
```
:::

`skills: ['./skills/']` 的含义：把 `./skills/` 目录下**每个子目录**当作一个 skill。比如：

```
./skills/
├── arxiv-search/      ← 会被加载
│   └── SKILL.md
├── pr-creator/        ← 会被加载
│   └── SKILL.md
└── log-queryer/       ← 会被加载
    └── SKILL.md
```

也可以指向单个 skill 目录：`skills: ['./skills/arxiv-search', './skills/pr-creator']`，精确控制挂载哪些技能。

### 6.2 在 DeepAgentsServer 里配置

[09 篇](/deepagents/09-工具MCP与生产部署) 会讲 `DeepAgentsServer`（ACP 服务器），它在 agent 配置里同样支持 `skills`：

::: code-group
```typescript [TypeScript]
import { DeepAgentsServer } from 'deepagents-acp';

const server = new DeepAgentsServer({
  agents: [
    {
      name: 'code-agent',
      skills: ['./skills/'],              // 挂载技能目录
      memory: ['./.deepagents/AGENTS.md'], // 跨会话记忆（见 08 篇）
    },
  ],
});

server.listen({ port: 3000 });
```

```python [Python]
# Python 版 deepagents 无独立 ACP server（deepagents-acp 为 TS 专属），
# skills 与 memory 直接在 create_deep_agent 配置，效果等价。
# 多 agent 路由 / ACP 协议见 09 篇。
from langchain_openai import ChatOpenAI
from deepagents import create_deep_agent

agent = create_deep_agent(
    model=ChatOpenAI(model='gpt-4o', temperature=0),
    system_prompt='你是 code-agent。',
    skills=['./skills/'],                 # 挂载技能目录
    memory=['./.deepagents/AGENTS.md'],   # 跨会话记忆（见 08 篇）
)
```
:::

两种入口的 `skills` 字段语义一致：**目录路径数组**。

## 七、scripts / references / assets 各自用途与示例

三个资源目录解决三种不同需求。用「发 PR」技能串起来看：

### 7.1 scripts/：可执行代码

放真正要**跑**的脚本。agent 加载 skill 后，按 SKILL.md 指引用 `execute` 工具（沙箱执行，见 [04 篇](/deepagents/04-文件系统与沙箱后端)）调用这些脚本。

::: code-group
```typescript [TypeScript]
// pr-creator/scripts/create_pr.ts
import { execSync } from 'node:child_process';

// 用 gh CLI 创建 PR（agent 调 execute 工具跑此脚本）
const branch = process.argv[2];
const title = process.argv[3];
const bodyFile = process.argv[4];

execSync(
  `gh pr create --base main --head ${branch} --title "${title}" --body-file "${bodyFile}"`,
  { stdio: 'inherit' }
);
console.log(`PR created from ${branch}`);
```

```python [Python]
# pr-creator/scripts/create_pr.py
import subprocess
import sys

# 用 gh CLI 创建 PR（agent 调 execute 工具跑此脚本）
branch = sys.argv[1]
title = sys.argv[2]
body_file = sys.argv[3]

subprocess.run(
    ['gh', 'pr', 'create', '--base', 'main', '--head', branch,
     '--title', title, '--body-file', body_file],
    check=True,
)
print(f'PR created from {branch}')
```
:::

SKILL.md 里写明调用方式：

````markdown
## Create a PR

```bash
npx tsx scripts/create_pr.ts <branch> "<title>" <body-file-path>
```
````

> **为什么用脚本而不是做成普通工具？** 脚本可以很重（几百行、依赖一堆包、做复杂逻辑），但**不占 agent 上下文**--agent 只需要知道「调这个命令」。如果做成 `tool()`，脚本逻辑要么塞进 description（爆上下文），要么暴露成工具的执行函数（仍是常驻工具，违背 skill 初衷）。

### 7.2 references/：按需加载的文档

放**给 agent 看的详细规范**。平时不进上下文，agent 需要深挖时主动用 `read_file` 读。

```markdown
<!-- pr-creator/references/conventions.md -->
# 团队 PR 规范

## 分支命名
- feature/xxx-描述
- fix/xxx-描述
- hotfix/xxx-描述

## Title 格式
<type>(<scope>): <subject>
例: feat(auth): add OAuth2 login

## Body 必含
- 动机
- 改动点（要点列表）
- 测试方式
- Breaking changes（如有）
```

SKILL.md 里指引 agent 何时读：

```markdown
## Before creating PR

Read `references/conventions.md` to follow team branch naming and title format.
```

> **关键**：references 是**按需**读的。SKILL.md 只在「需要规范细节」时才让 agent `read_file('references/conventions.md')`。如果把规范全塞进 SKILL.md 正文，每次加载该 skill 都付完整规范 token--哪怕这次只是改个 typo。

### 7.3 assets/：输出用素材

放**要填进输出文件的模板/图标/字体**。agent 生成 PR 描述、报告、配置文件时读取这些素材作为基底。

```markdown
<!-- pr-creator/assets/pr-template.md -->
## 动机
<!-- 为什么做这个改动？ -->

## 改动点
<!-- 要点列表，每点一行 -->

## 测试方式
<!-- 如何验证？ -->

## Breaking Changes
<!-- 如无写 None -->
```

SKILL.md 指引 agent 用模板：

```markdown
## PR body

Read `assets/pr-template.md`, fill in each section based on the diff,
write to a temp file, then pass its path to create_pr.ts.
```

### 7.4 三者协作的完整流程

```
agent 加载 pr-creator skill
        │
        ├─ 1. read references/conventions.md   ← 拿到命名规范
        │      （决定分支名、title 格式）
        │
        ├─ 2. read assets/pr-template.md        ← 拿到 PR body 模板
        │      填入本次改动的动机/改动点/测试方式
        │      写到 /tmp/pr-body.md
        │
        └─ 3. execute: npx tsx scripts/create_pr.ts \
                 feature/add-login "feat(auth): add OAuth2 login" /tmp/pr-body.md
                                                     ↑ 跑脚本真正发 PR
```

三个目录各司其职：**references 给 agent 知识，assets 给输出基底，scripts 干活**。

## 八、skill-creator：创建其他 skill 的元技能

官方仓库 `examples/skills/skill-creator/SKILL.md` 提供了一个**元技能**--它的作用是帮 agent 创建其他 skill。这是个很精妙的设计：skill 体系自己用 skill 来扩展。

### 8.1 skill-creator 的工作流

skill-creator 定义了一套 skill 创建流程：

1. **理解技能**：和用户对齐技能要解决什么问题，给出具体示例。
2. **规划资源**：决定该 skill 需要哪些 scripts / references / assets。
3. **初始化**：跑 `scripts/init_skill.ts <skill-name> --path <output-dir>` 生成目录骨架。
4. **编辑**：实现脚本、写 references、写 SKILL.md 指令正文。
5. **校验**：跑 `scripts/quick_validate.ts` 检查结构完整性。
6. **迭代**：根据真实使用反馈调整。

### 8.2 初始化命令

```bash
# 初始化一个新 skill 的目录骨架
npx tsx scripts/init_skill.ts <skill-name> --path <output-directory>

# 示例：初始化到 deepagents 默认 skills 目录
npx tsx scripts/init_skill.ts my-new-skill --path ~/.deepagents/agent/skills
```

`init_skill.ts` 会创建标准目录结构（SKILL.md + scripts/ + references/ + assets/），并填入 frontmatter 模板。

### 8.3 元技能的意义

skill-creator 体现了 skill 体系的**自举性**：

| 传统做法                          | skill-creator 做法                       |
| --------------------------------- | ---------------------------------------- |
| 开发者手写每个 skill 目录         | agent 按流程生成骨架，开发者填内容       |
| 结构靠人记，容易漏字段            | `init_skill.ts` 保证结构完整            |
| 校验靠肉眼                        | `quick_validate.ts` 自动检查             |
| 新技能上手要看文档                | agent 自己就是 skill 专家，问它就行      |

> 类比：这就像 LangChain 的 `tool()` 帮你规范工具定义--skill-creator 帮你规范 skill 定义。它把「如何写一个好 skill」这件事本身也沉淀成了一个 skill。

## 与普通工具对比

把前面散落的对比收拢成一张总表，作为选型依据：

| 维度           | 普通工具（tools）                      | Skills                                  |
| -------------- | -------------------------------------- | ---------------------------------------- |
| 加载时机       | 常驻，每轮请求都带                     | 按需，agent 判断需要才加载               |
| 上下文成本     | 全部工具描述常驻                       | 仅 description 常驻，正文按需加载       |
| 定义载体       | `tool(fn, { name, description, schema })` | `SKILL.md`（YAML frontmatter + markdown） |
| 复用粒度       | 单个函数                               | 一整套行为（指令+脚本+文档+素材）       |
| 跨 agent 复用  | 拷贝工具代码                           | 拷贝 skill 目录                          |
| 适合场景       | 高频、轻量、参数明确的原子操作         | 低频、重指令、含脚本文档的复杂流程       |
| 执行方式       | agent 调用工具函数                     | agent 按 SKILL.md 指令调 execute 跑脚本  |
| 状态管理       | 工具调用进 messages                    | skillsMetadata 独立字段，不传子代理      |
| 典型例子       | `add` / `search` / `read_file`         | `arxiv-search` / `pr-creator` / `skill-creator` |

**选型建议**：

- 参数简单、调用频繁、所有任务都可能用到的 -> **普通工具**（如 `read_file` / `write_file`，Deep Agents 已内置）。
- 流程复杂、含多步指引、需要脚本/文档辅助、只在特定场景用的 -> **Skill**（如 `pr-creator` / `arxiv-search`）。
- 两者**不互斥**：一个 agent 可以同时挂普通工具和 skills，harness 会协调它们。

## 常见陷阱与最佳实践

- **`description` 写得含糊**：agent 靠 description 决定何时加载 skill。写「搜索论文」不如写「Search arXiv for academic papers by query. Use when the user asks to find research papers or literature reviews.」--点明「能干什么」+「何时用」。参考 [langchainjs 第 4 章](/langchainjs/04-工具与Agent) 对工具 description 的同样要求。
- **把所有细节塞进 SKILL.md 正文**：正文越长，加载时 token 成本越高。详细规范放 `references/`，让 agent 按需 `read_file`；只有「必读才能干活」的核心指令放正文。
- **scripts 里写复杂逻辑却没说清调用方式**：agent 不会猜脚本参数。SKILL.md 里必须写明 `npx tsx scripts/xxx.ts <arg1> "<arg2>"` 的完整调用形式，参考官方 arxiv-search 的写法。
- **混淆 references 和 assets**：references 是给 agent 读的知识（规范、API 文档），assets 是给输出填的素材（模板、图标）。放错位置会让 agent 误用--比如把 PR 模板放 references，agent 会当文档读而不是当模板填。
- **skill 目录路径写错**：`skills: ['./skills/']` 是相对工作目录的路径。进程的 cwd 不对时会扫不到 skill。生产环境建议用绝对路径或从配置根目录拼路径。
- **指望 skill 替代系统提示**：skill 是「能力包」，不是「角色设定」。agent 的人设、领域约束、输出格式总要求还是要写进 `systemPrompt`（见 [01 篇](/deepagents/01-入门与harness心智模型)）。skill 只负责「怎么干某件具体事」。
- **不校验就上线**：写完 skill 跑一遍 skill-creator 的 `quick_validate.ts`，检查 frontmatter 字段、目录结构是否完整。结构错的 skill 可能静默加载失败，agent 表现得像没这个技能。

## 速查表

| 项                 | 关键信息                                                              |
| ------------------ | --------------------------------------------------------------------- |
| 定义               | Skills = reusable behaviors the agent can load on demand              |
| 核心               | 每个 skill = `SKILL.md`（必需）+ 可选 bundled resources               |
| SKILL.md 必填      | YAML frontmatter `name` + `description` + Markdown 指令正文          |
| 资源目录           | `scripts/`（可执行）/ `references/`（按需文档）/ `assets/`（输出素材） |
| 配置               | `createDeepAgent({ skills: ['./skills/'] })`                         |
| Server 配置        | `agents: [{ name, skills: ['./skills/'], memory: [...] }]`           |
| 加载机制           | description 常驻；SKILL.md 正文按需加载                               |
| 状态字段           | `skillsMetadata`（在 `EXCLUDED_STATE_KEYS`，不传子代理）              |
| 元技能             | `examples/skills/skill-creator/SKILL.md`（含 init_skill.ts / quick_validate.ts） |
| 初始化命令         | `npx tsx scripts/init_skill.ts <name> --path <dir>`                   |
| 对照 langchainjs   | `bindTools()` 常驻 vs Skills 按需加载                                 |

## 小结

- Skills 是 Deep Agents 四大支柱之一，本质是**按需加载的可复用行为包**：平时只把 `description` 暴露给 agent，需要时才加载完整 `SKILL.md` 进上下文，把工具描述的 token 成本从「常驻全量」降到「按需增量」。
- 每个 skill 的物理形态是一个目录，核心是 `SKILL.md`（YAML frontmatter `name` + `description` + Markdown 指令正文），可选挂 `scripts/` / `references/` / `assets/` 三类资源。
- 按需加载靠 `skillsMetadata` 状态字段管理，该字段不传子代理，保证主子 agent 的 skill 加载轨迹互相隔离。
- 配置入口是 `skills: ['./skills/']`，指向技能目录；`DeepAgentsServer` 的 agent 配置同样支持。
- skill-creator 元技能体现了体系自举：用 skill 来规范 skill 的创建（init -> edit -> validate -> iterate）。
- 选型：高频轻量原子操作用普通工具，低频重指令复杂流程用 skill，两者可共存。

下一篇，深入 harness 的记忆与人机协作机制：跨会话的 `memory` / `AGENTS.md`、`interruptOn` 审批流--见 [08 - 记忆与人机协作](/deepagents/08-记忆与人机协作)。
