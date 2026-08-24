# 第 15 章：Skill 全景

## 本章概述

> 到第 14 章为止，你的 AI 已经有手有脚：能查数据、能执行命令、能搜索网络。但还有一个问题没解决--「知道某件事该怎么做」的知识从哪来？把所有说明书都塞进 system prompt？上下文当场爆炸。本章介绍 Anthropic 2025 年提出的 Agent Skills 开放规范：把「某项任务怎么做」打包成一个文件夹，agent 需要时按需加载--这套机制叫**渐进式披露（progressive disclosure）**，它是 Skill 一切设计的出发点。

> 本章对应官网：
> - Claude Code Skills 文档：<https://code.claude.com/docs/en/skills>
> - Anthropic 官方公告：<https://www.anthropic.com/news/skills>

## 15.1 Skill 是什么：一个装着「任务说明书」的文件夹

先给定义：**Skill 是一个文件夹，里面装着完成某项任务所需的完整知识--说明书（SKILL.md）、脚本、模板、参考资料。agent 平时只「知道有这个技能」，用到时才把内容读进来。**

用一个前端工程师秒懂的类比：

- **MCP 工具** ≈ 后端 API--给 AI 提供「能力」（执行动作）
- **Skill** ≈ `node_modules` 里的一个包--给 AI 提供「知识」（怎么做），`package.json` 里那两行 name 和 description 是索引，真正的代码只有 `import` 时才加载

目录形态长这样：

```
pdf-report/                  <- 一个 skill 就是一个文件夹（文件夹名即技能名）
├── SKILL.md                 <- 说明书正文 + YAML 元信息（必需，唯一必需文件）
├── scripts/                 <- 可执行脚本（可选）
│   └── build-pdf.sh
├── templates/               <- 输出模板（可选）
│   └── report.html
└── references/              <- 深度参考资料（可选）
    └── chart-spec.md
```

**SKILL.md 是唯一必需的文件**--也就是说，一个文件夹 + 一个 markdown，就是一个合法的 Skill。脚本、模板、参考资料都是可选增强（第 16 章专门讲）。

## 15.2 为什么需要它：system prompt 的「上下文挤兑」问题

没有 Skill 的时代，让 AI 稳定完成一类任务，只能把操作说明写进 system prompt：

```
你写周报时要先收集 git log，格式是：
1. 本周完成：……
2. 下周计划：……
（此处省略 3000 字）

你导出 PDF 时要注意：
1. 先装 playwright……
（此处省略 4000 字）

你提交代码时要遵循：
（此处省略 5000 字）
```

这就像前端把所有页面的组件、依赖、图片全部打进首屏 bundle--首屏秒开变成首屏秒跪。问题拆开看是三个：

| 问题 | 表现 | 前端类比 |
| :--- | :--- | :--- |
| 上下文挤兑 | 说明书挤占了对话和代码的空间，长对话时模型「失忆」 | bundle 太大，运行时内存吃紧 |
| 无关干扰 | 用户只是闲聊，5 千字的周报规范也在场，干扰模型注意力 | 首页加载了后台管理页的全部 JS |
| 无法复用 | 换个项目只能复制粘贴整段 prompt | 组件没有抽包，到处复制 |

Skill 的解法和前端完全同构：**别全量加载，按需加载。**

## 15.3 核心机制：渐进式披露的三层加载

**渐进式披露（progressive disclosure）**：知识不是一次性塞给模型，而是分三层，只在需要的那一层才加载：

```
第 1 层（常驻）：name + description
    ↓ 仅当 agent 判断「这个任务匹配这个技能」时
第 2 层（按需）：SKILL.md 正文
    ↓ 仅当正文里指向的资料真正被用到时
第 3 层（按需）：references/、templates/ 等文件内容
```

这就是**路由懒加载 / 代码分割**的 agent 版：

| 渐进式披露 | React 应用 |
| :--- | :--- |
| 第 1 层：name + description 常驻 | 首屏只加载路由表（几 KB 的路径配置） |
| 第 2 层：命中后读 SKILL.md | 进入页面才 `import()` 加载组件 chunk |
| 第 3 层：再按需读 references/ | 组件内部的重组件（图表、编辑器）再二次懒加载 |

三层的成本与职责：

| 层级 | 加载时机 | 内容 | 成本量级 |
| :--- | :--- | :--- | :--- |
| 第 1 层 | 会话开始即注入 system prompt | name + description | 每个 skill 几十 token |
| 第 2 层 | agent 判断任务命中该技能 | SKILL.md 正文（操作指南） | 几百～两千 token |
| 第 3 层 | SKILL.md 指引下按需读取 | references/ 深度资料 | 单文件可达数千 token |

**关键洞察：第 1 层的 description 是「路由表条目」，它决定了技能会不会被命中。** 所以官方要求 description 用第三人称写清「这个技能做什么、什么时候该用它」--和第 14 章讲的 MCP 工具 description 是模型的工具路由表，完全同一个道理。

## 15.4 SKILL.md 的写法：YAML frontmatter + 正文

SKILL.md 由两部分组成：顶部 YAML frontmatter（元信息，机器读）+ 下面 markdown 正文（操作指南，模型读）。

### 15.4.1 frontmatter 字段一览

```markdown
---
name: weekly-report
description: 生成团队周报。当用户要求写周报、总结本周工作、
  或提到 weekly report 时使用。从 git log 收集提交并按团队规范输出。
license: MIT
allowed-tools:
  - Bash(git log:*)
  - Read
metadata:
  version: 1.0.0
---

# 周报生成

## 流程
1. 运行 scripts/collect-git-log.sh 收集本周提交
2. 按 templates/weekly-report.md 的结构组织内容
3. 写作规范见 references/writing-guide.md
...
```

| 字段 | 必填 | 作用 | 约束 |
| :--- | :--- | :--- | :--- |
| `name` | 是 | 技能唯一标识 | 小写字母、数字、连字符，≤64 字符 |
| `description` | 是 | **触发依据**：写清能力与使用时机 | ≤1024 字符，第三人称 |
| `license` | 否 | 许可证（SPDX 标识符） | 分享/开源时建议加 |
| `allowed-tools` | 否 | 该技能预授权的工具（省去逐次确认） | 遵循所在 agent 的权限语法 |
| `metadata` | 否 | 自由元信息（如版本号） | 建议至少放 `version` |

两个容易踩的约束：`name` 不写规范（如大写、含空格）会加载失败；`description` 只写「处理周报」这种模糊话术，模型命中不了（第 3 层再优秀也没机会上场）。

### 15.4.2 最小可用 Skill

一个最小 skill 只有文件夹 + 一个文件：

```
.claude/skills/commit-style/
└── SKILL.md
```

```markdown
---
name: commit-style
description: 按 Conventional Commits 规范生成 Git 提交信息。
  当用户要求提交代码、写 commit message 时使用。
---

# 提交信息规范

## 格式
<type>(<scope>): <subject>

type 只能是：feat / fix / docs / style / refactor / test / chore

## 规则
- subject 用中文，不超过 50 字，结尾不加句号
- body 说清「为什么」而不是「改了什么」（diff 自己会说话）
- 破坏性变更必须加 BREAKING CHANGE 脚注

## 示例
feat(auth): 新增微信扫码登录

引入 passport-wechat，与现有 session 体系打通，
替代已废弃的账号密码登录入口。
```

把它放进项目的 `.claude/skills/` 目录，重启会话，说「帮我提交代码」--agent 会自动读取这个 SKILL.md 并照做。**没有注册中心、没有构建步骤：文件夹放对位置，技能即生效。**

## 15.5 算一笔 token 账：渐进式披露省了多少

设一个团队给 agent 配了 5 个 skill，每个 SKILL.md 正文约 4000 token（含 references 全文）。对比「全量塞 system prompt」和「渐进式披露」在一次「帮我写周报」请求中的开销：

| 组成部分 | 全量塞 system prompt | 渐进式披露 |
| :--- | :--- | :--- |
| 周报 skill（命中） | 4000 | 第 1 层 50 + 第 2 层正文 1500 = 1550 |
| PDF 导出 skill（未命中） | 4000 | 第 1 层 50 |
| 代码审查 skill（未命中） | 4000 | 第 1 层 50 |
| 数据库规范 skill（未命中） | 4000 | 第 1 层 50 |
| 部署流程 skill（未命中） | 4000 | 第 1 层 50 |
| **合计** | **20000** | **1750** |

即便命中后把 references/ 里一份 1200 token 的写作规范也读进来（第 3 层），总计也不过 2950 token，**约为全量方案的 15%**。三个额外收益：

1. **省下的上下文还给了对话与代码**--模型「看得见」更多有效信息，回答质量反而更高
2. **省钱**：system prompt 是每次请求都要付费的常驻开销（第 2 章 token 计费）
3. **可扩展**：skill 从 5 个加到 50 个，常驻成本只从 250 涨到 2500 token；全量方案直接涨到 20 万 token，彻底不可行

> 注意量级感：**skill 数量越多，渐进式披露的省略曲线越陡**。5 个 skill 省一个数量级，50 个 skill 省两个数量级。这就是它作为「开放规范」的野心--支撑一个生态级的技能目录。

## 15.6 Skill 生态：规范、宿主与目录

Agent Skills 是**开放规范**（SKILL.md 的格式约定），任何 agent 宿主都可以实现它。目前最主要的两个宿主：

| 宿主 | 技能放置位置 | 说明 |
| :--- | :--- | :--- |
| Claude Code（项目级） | `<项目根>/.claude/skills/<name>/SKILL.md` | 随仓库提交，团队共享 |
| Claude Code（用户级） | `~/.claude/skills/<name>/SKILL.md` | 个人技能，跨项目生效 |
| claude.ai（网页端） | 设置里的「能力/ Capabilities」目录 | 官方与社区 skill 的市场，可启停 |
| 其他 agent | 各自约定 | 规范开放，实现自由 |

项目级与用户级的取舍，和 npm 的 `devDependencies` vs 全局安装一个逻辑：

- **项目级**：技能跟着仓库走，新同事 clone 下来即拥有--团队规范类 skill（提交规范、周报模板）放这里
- **用户级**：属于你个人的工作习惯（个人笔记格式偏好），不该强加给团队--放用户级

在 Claude Code 会话里输入 `/skills` 可查看当前加载的全部技能；`claude skill` 相关命令可创建脚手架。未来你写完的 skill 也可以打成 zip 分享给别人--因为规范是开放的，收到的人解压放进自己的 skills 目录即可使用。

## 常见陷阱与最佳实践

**陷阱一：description 写成「功能列表」而不是「触发条件」**

> ❌ `description: 周报模板`--模型不知道何时该用。
> ✅ `description: 生成团队周报。当用户要求写周报、总结本周工作时使用`。
> 自测法：把 description 单独拿给一个不了解上下文的人看，他能判断「什么任务该找这个技能」吗？

**陷阱二：SKILL.md 写成百科全书**

> 正文塞进所有细节，第 2 层加载成本逼近全量方案。正文的定位是「操作指南 + 路由表」：流程写清楚，细节丢给 references/（第 3 层）。

**陷阱三：name 与文件夹名不一致**

> 规范要求 `name` 字段与文件夹名匹配（小写连字符）。不一致时部分宿主直接拒绝加载，且报错信息很隐晦。

**最佳实践：**

- 一个 skill 只做一类任务（原子性），「周报 + 月报 + OKR」请拆成三个
- frontmatter 的 `allowed-tools` 只授权真正需要的工具，最小权限原则
- SKILL.md 正文用「流程编号 + 何时调用什么」的结构写，模型执行成功率远高于大段散文
- 每个 skill 加 `metadata.version`，团队协作时好排查「谁用的是旧版规范」

## 速查表

| 概念 | 一句话解释 | 所在章节 |
| :--- | :--- | :--- |
| Skill | 装着任务完整知识（说明书/脚本/模板/资料）的文件夹 | 本章 |
| SKILL.md | 唯一必需文件：frontmatter 元信息 + 正文操作指南 | 本章 |
| 渐进式披露 | 三层按需加载：描述 → 正文 → 深度资料 | 本章，第 16 章展开第 3 层 |
| frontmatter | YAML 元信息块：name/description/license/allowed-tools | 本章 |
| 第 1 层 | name + description，常驻，几十 token，决定命中 | 本章 |
| 第 2 层 | SKILL.md 正文，命中后加载 | 本章 |
| 第 3 层 | references/ 深度资料，真正用到才读 | 本章，第 16 章实战 |
| `.claude/skills/` | Claude Code 的项目级技能目录 | 本章 |
| Skill vs MCP | Skill 给知识（怎么做），MCP 给能力（能做什么） | 本章，第 18 章系统对比 |

## 小结

- Skill = 任务知识的标准化打包：文件夹 + SKILL.md，放对目录即生效
- 核心机制是渐进式披露三层加载，等价于前端的「路由懒加载」：首屏（system prompt）只带路由表（name + description），命中才加载组件（正文），进组件才加载重组件（references）
- description 是路由表条目，写「什么时候用」比写「是什么」重要得多
- 5 个 skill 的场景下，渐进式披露把 2 万 token 的常驻开销压到 3 千以内，且 skill 越多优势越大

下一章：[第 16 章：Skill 三要素](16-Skill三要素.md) -- 一个生产级 skill 光有 SKILL.md 还不够：script 管「精确」、template 管「一致」、resource 管「深度」。三要素如何分工协作，用一个周报生成 skill 完整拆给你看。
