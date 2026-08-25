# 09 - Codex Plugin 适配

> 🔗 **想看底层原理？** 本章的「**Codex plugin.json 扩展字段 + UI 描述**」是 [deepagents 第 2 篇](/deepagents/02-Middleware架构与扩展) 的「**adapter 模式**」典型应用——同一个 plugin 内核（skills / hooks），用**不同的 manifest schema** 适配不同平台。读 deepagents 那篇理解 adapter 的设计动机，读本章把它用到 Codex。
>
> - [deepagents/02 - Middleware 架构与扩展](/deepagents/02-Middleware架构与扩展)
> - [ai-plugin/02 - 多平台总览与文件布局](/ai-plugin/02-多平台总览与文件布局)
> - [ai-plugin/01 - Plugin 概念与生态地图](/ai-plugin/01-Plugin概念与生态地图)

## 本章概述

> Claude Code 和 Codex **共享同一份** `skills/` 和 `hooks/`，但 **manifest 写法差异巨大**。Codex 的 `.codex-plugin/plugin.json` 多了 30+ 行 `interface` 字段——displayName / shortDescription / longDescription / category / capabilities / defaultPrompt / brandColor / composerIcon / logo……这些字段**Claude 完全不识别**。本章拆解 superpowers 的真版 Codex manifest，对比 Claude 版本，把每个 `interface` 子字段的作用、UI 出现位置、Codex App / Codex CLI 的差异一次讲清。读完后你能写出「**装上后能在 Codex 商店展示出漂亮卡片**」的 plugin。

## 一、Codex plugin.json 完整复刻

打开 superpowers 的 `.codex-plugin/plugin.json`（[文件路径](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/.codex-plugin/plugin.json)）：

```json
{
  "name": "superpowers",
  "version": "5.1.0",
  "description": "An agentic skills framework & software development methodology that works: planning, TDD, debugging, and collaboration workflows.",
  "author": {
    "name": "Jesse Vincent",
    "email": "jesse@fsck.com",
    "url": "https://github.com/obra"
  },
  "homepage": "https://github.com/obra/superpowers",
  "repository": "https://github.com/obra/superpowers",
  "license": "MIT",
  "keywords": [
    "brainstorming",
    "subagent-driven-development",
    "skills",
    "planning",
    "tdd",
    "debugging",
    "code-review",
    "workflow"
  ],
  "skills": "./skills/",
  "interface": {
    "displayName": "Superpowers",
    "shortDescription": "Planning, TDD, debugging, and delivery workflows for coding agents",
    "longDescription": "Use Superpowers to guide agent work through brainstorming, implementation planning, test-driven development, systematic debugging, parallel execution, code review, and finish-the-branch workflows.",
    "developerName": "Jesse Vincent",
    "category": "Coding",
    "capabilities": [
      "Interactive",
      "Read",
      "Write"
    ],
    "defaultPrompt": [
      "I've got an idea for something I'd like to build.",
      "Let's add a feature to this project."
    ],
    "websiteURL": "https://github.com/obra/superpowers",
    "privacyPolicyURL": "https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement",
    "termsOfServiceURL": "https://docs.github.com/en/site-policy/github-terms/github-terms-of-service",
    "brandColor": "#F59E0B",
    "composerIcon": "./assets/superpowers-small.svg",
    "logo": "./assets/app-icon.png",
    "screenshots": []
  }
}
```

**48 行**，比 Claude 版多 27 行——多出来的全部是 `interface` 字段。

## 二、与 Claude plugin.json 的逐字段对比

| 字段                | Claude 是否有 | Codex 是否有 | 区别                                                                  |
| ------------------- | ------------- | ------------ | --------------------------------------------------------------------- |
| `name`              | ✅            | ✅           | 一致                                                                  |
| `version`           | ✅            | ✅           | 一致                                                                  |
| `description`       | ✅            | ✅           | Codex 描述更详细（codex plugin 市场展示用）                            |
| `author`            | ✅            | ✅           | Codex 多了 `url` 字段                                                 |
| `homepage`          | ✅            | ✅           | 一致                                                                  |
| `repository`        | ✅            | ✅           | 一致                                                                  |
| `license`           | ✅            | ✅           | 一致                                                                  |
| `keywords`          | ✅            | ✅           | 一致                                                                  |
| `skills`            | ❌            | ✅           | **Codex 独有**——明确告诉 Codex 去哪加载 skills 目录                     |
| `interface`         | ❌            | ✅           | **Codex 独有**——UI 展示用字段，包含 13 个子字段                        |
| `interface.displayName` | ❌        | ✅           | 显示名（Codex App 标题）                                              |
| `interface.shortDescription` | ❌   | ✅           | 卡片副标题（marketplace 列表用）                                       |
| `interface.longDescription` | ❌    | ✅           | 详情页正文（plugin 详情页用）                                          |
| `interface.developerName` | ❌      | ✅           | 开发者名（卡片底部署名）                                                |
| `interface.category` | ❌            | ✅           | 分类（marketplace 过滤用）                                              |
| `interface.capabilities` | ❌       | ✅           | 能力声明（badge 用）                                                    |
| `interface.defaultPrompt` | ❌      | ✅           | 默认推荐 prompt 列表（点击即发送）                                     |
| `interface.websiteURL` | ❌         | ✅           | 主页 URL                                                               |
| `interface.privacyPolicyURL` | ❌  | ✅           | 隐私政策 URL                                                           |
| `interface.termsOfServiceURL` | ❌ | ✅           | 服务条款 URL                                                           |
| `interface.brandColor` | ❌        | ✅           | 品牌色（hex 颜色）                                                      |
| `interface.composerIcon` | ❌      | ✅           | 输入框旁的图标                                                          |
| `interface.logo`    | ❌            | ✅           | 大图标（plugin 卡片、详情页）                                          |
| `interface.screenshots` | ❌       | ✅           | 截图列表（详情页用）                                                    |

**结论**：

- **基础字段**（name / version / description / author 等）—— 两个平台通用
- **`skills`** —— Codex 独有，明确指向 skills 目录（Claude 自动从 `skills/` 找）
- **`interface`** —— Codex 独有，13 个子字段全是 UI 展示用

## 三、interface.displayName — 展示名

```json
"displayName": "Superpowers"
```

**作用**：Codex App 标题栏、plugin 卡片顶部、聊天界面顶部的 plugin 名。

**与 `name` 的区别**：

| 字段       | 用途                          | 例子                          |
| ---------- | ----------------------------- | ----------------------------- |
| `name`     | 内部标识（package 风格）       | `superpowers`（全小写、连字符） |
| `displayName` | 用户可见的展示名（Title Case） | `Superpowers`（首字母大写）    |

**类比**：

- npm 项目的 `package.json` 有 `name`（`react`）和 `description`（"A JavaScript library..."）
- 这里 `name` 是 package name（`superpowers`），`displayName` 是 human-readable name（`Superpowers`）

**长度限制**：通常 30 个字符以内，太长会被截断。

## 四、interface.shortDescription — 卡片副标题

```json
"shortDescription": "Planning, TDD, debugging, and delivery workflows for coding agents"
```

**作用**：plugin 卡片副标题、marketplace 列表行的描述。

**与 `description` 的区别**：

| 字段               | 用途                                | 长度建议     |
| ------------------ | ----------------------------------- | ------------ |
| `description`      | 顶部描述（package-style 一行）       | 80 字符      |
| `shortDescription` | 卡片副标题（人类可读、句子）         | 120 字符     |
| `longDescription`  | 详情页正文（多段 Markdown）          | 500+ 字符    |

**superpowers 的对比**：

```json
"description": "An agentic skills framework & software development methodology that works: planning, TDD, debugging, and collaboration workflows.",
"shortDescription": "Planning, TDD, debugging, and delivery workflows for coding agents",
```

- `description`—— 「**An agentic skills framework & software development methodology that works**」是定语
- `shortDescription`—— 「**Planning, TDD, debugging, and delivery workflows for coding agents**」直接列举能力

**类比 npm**：

- `description` 像 GitHub 项目的 "About" 一行简介
- `shortDescription` 像 npm 网站的 "description" 字段（搜索结果展示）

## 五、interface.longDescription — 详情页正文

```json
"longDescription": "Use Superpowers to guide agent work through brainstorming, implementation planning, test-driven development, systematic debugging, parallel execution, code review, and finish-the-branch workflows."
```

**作用**：plugin 详情页正文（Codex App / marketplace 详情页）。

**格式**：通常是**纯文本或 Markdown**——可以用换行分段、列表等。

**建议结构**：

```markdown
[第一段：一句话定位 + 主要能力]

[第二段：解决什么问题 / 适用场景]

[第三段：包含的 skills 列表 / 能力清单]

[第四段：如何使用 / 安装命令]
```

**superpowers 的写法** 是一段连续句子——这是最简版本。**生产 plugin 建议展开成多段**：

```json
"longDescription": "**Superpowers** turns Claude Code from a code generator into a disciplined engineering partner.\n\n## What you get\n\n- 14 skills covering brainstorming, TDD, debugging, code review, and branch finishing\n- Automatic SessionStart context injection (no manual configuration)\n- Cross-platform: works in Claude Code, Codex, Cursor, OpenCode, Gemini\n\n## When to use\n\n- Building any new feature or component\n- Debugging complex issues\n- Reviewing pull requests\n- Refactoring existing code\n\n## How it works\n\nThe plugin installs a `using-superpowers` skill that's automatically injected into every session. The agent then loads other skills on demand based on what you're working on."
```

## 六、interface.developerName — 开发者名

```json
"developerName": "Jesse Vincent"
```

**作用**：plugin 卡片底部、详情页署名的「**开发者**」字段。

**与 `author.name` 的区别**：

| 字段               | 用途                       | 例子               |
| ------------------ | -------------------------- | ------------------ |
| `author.name`      | package 署名（GitHub 用户名）| `Jesse Vincent`    |
| `author.email`     | package 联系邮箱           | `jesse@fsck.com`   |
| `developerName`    | UI 展示的「**开发者**」     | `Jesse Vincent`    |

**通常 `author.name` 和 `developerName` 一致**——但可以不同。例如团队 plugin：

```json
"author": {
  "name": "anthropic-team",
  "email": "team@anthropic.com"
},
"interface": {
  "developerName": "Anthropic Tools Team"
}
```

## 七、interface.category — 分类

```json
"category": "Coding"
"
```

**作用**：marketplace 列表的**分类过滤**。点击「Coding」分类只显示该类的 plugin。

**Codex 允许的值**（截至 2026 年 8 月）：

| 分类           | 适用 plugin                       |
| -------------- | --------------------------------- |
| `Coding`       | 代码生成、调试、重构                 |
| `Productivity` | 任务管理、笔记、自动化                |
| `Research`     | 信息检索、文献分析、数据分析          |
| `Design`       | UI / UX 设计辅助                    |
| `Writing`      | 文档、文案、翻译                    |
| `Education`    | 教学、解释概念                      |
| `Business`     | 商业分析、CRM、ERP                  |
| `Other`        | 其它                               |

> **注意**：category 是**枚举值**，写错会被 marketplace 拒绝安装。

## 八、interface.capabilities — 能力 badge

```json
"capabilities": ["Interactive", "Read", "Write"]
```

**作用**：plugin 卡片上展示的「**能力 badge**」——告诉用户这个 plugin 能做什么。

**Codex 允许的值**：

| 值              | 含义                                       |
| --------------- | ------------------------------------------ |
| `Interactive`   | 与用户对话（提问、确认、收集输入）            |
| `Read`          | 读文件 / 读代码                            |
| `Write`         | 写文件 / 改代码                            |
| `Execute`       | 执行命令（run shell / build）               |
| `Network`       | 访问网络（HTTP / Web fetch）                |
| `Browser`       | 控制浏览器                                  |
| `Vision`        | 处理图像                                    |
| `Audio`         | 处理音频                                    |
| `Memory`        | 跨会话记忆                                  |
| `Plan`          | 制定计划                                    |
| `Reasoning`     | 复杂推理                                    |

**superpowers 选择 `["Interactive", "Read", "Write"]`** 因为它的核心是：

- Interactive（brainstorming 问问题）
- Read（读 SKILL.md / 读文件）
- Write（写 spec 文档 / 改代码）

**建议**：

- 只列**真正用到**的能力——不要为了「看起来更强」加满
- marketplace 可能会**审计**——虚报能力会导致下架

## 九、interface.defaultPrompt — 默认推荐 prompt

```json
"defaultPrompt": [
  "I've got an idea for something I'd like to build.",
  "Let's add a feature to this project."
]
```

**作用**：plugin 详情页、聊天界面**点击即发送**的推荐 prompt 列表。

**用户场景**：

- 装好 plugin → 打开 Codex App → 看到推荐 prompt
- 点击 "I've got an idea for something I'd like to build." → 立即发送到 agent
- agent 看到「**有想法**」→ 自动加载 `brainstorming` skill → 开始问问题

**superpowers 给的两条 prompt 是它的「**杀手锏**」**：

1. "**I've got an idea for something I'd like to build.**" —— 触发 brainstorming
2. "**Let's add a feature to this project.**" —— 触发 TDD / 写作 plans

**写法建议**：

- **2-4 条**为佳——太少显得鸡肋，太多选择困难
- **第一条**必须是「**最常见的入口**」——80% 用户会用这条
- 用**用户口吻**（"I've got..." / "Let's..."）——agent 收到时感觉是用户说的
- 避免**过于具体**——「**Add a CSV export button to the user list page**」是用户场景，**不是**推荐 prompt

**反例**：

```json
"defaultPrompt": [
  "Run brainstorming on the next request",
  "Use TDD when implementing"
]
```

**问题**——这是「**给 agent 的指令**」，不是「**用户会说的话**」。用户在 plugin 详情页看到「**Run brainstorming on the next request**」会觉得困惑——这不是人话。

## 十、interface.websiteURL / privacyPolicyURL / termsOfServiceURL

```json
"websiteURL": "https://github.com/obra/superpowers",
"privacyPolicyURL": "https://docs.github.com/.../privacy-policy",
"termsOfServiceURL": "https://docs.github.com/.../terms",
```

**作用**：

- `websiteURL`—— plugin 卡片「**Visit website**」按钮
- `privacyPolicyURL`—— 详情页「**Privacy Policy**」链接（Codex App 商店上架强制）
- `termsOfServiceURL`—— 详情页「**Terms of Service**」链接

**与 `homepage` 的区别**：

| 字段              | 用途                          | 出现位置       |
| ----------------- | ----------------------------- | -------------- |
| `homepage`        | package metadata              | npm / marketplace JSON |
| `interface.websiteURL` | UI 展示的「**访问主页**」按钮 | plugin 卡片     |

**通常 `homepage` 和 `websiteURL` 一致**。但 `homepage` 是 manifest 标准字段，`websiteURL` 是 UI 字段——可以不同（例如 `homepage` 是 GitHub repo，`websiteURL` 是项目官网）。

**`privacyPolicyURL` 和 `termsOfServiceURL` 是 CodeX App 商店上架的硬性要求**——必须有，没填会被拒绝。如果你的 plugin 私用，**可以填 GitHub 通用条款的链接**（如 superpowers 这样）。

## 十一、interface.brandColor — 品牌色

```json
"brandColor": "#F59E0B"
```

**作用**：plugin 卡片、icon 边框、UI 元素的主色。`#F59E0B` 是琥珀色。

**格式**：6 位 hex 颜色（`#RRGGBB`），**不要用 3 位简写**（`#F90`）和 8 位带 alpha（`#F59E0BFF`）。

**选色建议**：

- **避开纯色**—— `#000000`（黑）、`#FFFFFF`（白）、`#FF0000`（红）太刺眼
- **选中间色**—— amber / blue / emerald / violet 都是常见品牌色
- **测试对比度**—— 在白底卡片上能不能看清图标？
- **测试深色模式**—— Codex App 支持深色模式，brandColor 在深色下要看得清

**superpowers 用 `#F59E0B`（amber-500）**—— Tailwind CSS 的 amber 色板，对应「**能量 / 创造力**」语义。

## 十二、interface.composerIcon — 输入框旁的小图标

```json
"composerIcon": "./assets/superpowers-small.svg"
"
```

**作用**：聊天输入框**左侧**的小图标（24x24 或 32x32 像素），告诉用户「**当前会话启用了这个 plugin**」。

**文件要求**：

| 项       | 要求                                                          |
| -------- | ------------------------------------------------------------- |
| 格式     | 推荐 SVG（矢量），也支持 PNG                                  |
| 尺寸     | 24x24 像素（SVG 自动缩放）                                     |
| 颜色     | 单色（Codex 自动着色）或品牌色填充                              |
| 路径     | 相对路径，相对于 `plugin.json` 所在目录                         |

**superpowers 用 SVG**（[文件路径](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/assets/superpowers-small.svg)）——矢量图任意缩放不失真。

**与 `logo` 的区别**：

| 字段              | 尺寸    | 位置              |
| ----------------- | ------- | ----------------- |
| `composerIcon`    | 24x24   | 输入框左侧         |
| `logo`            | 256x256 | 卡片、详情页       |

## 十三、interface.logo — 大图标

```json
"logo": "./assets/app-icon.png"
"
```

**作用**：plugin 卡片、详情页顶部的大图标（256x256 或 512x512）。

**文件要求**：

| 项       | 要求                                                          |
| -------- | ------------------------------------------------------------- |
| 格式     | PNG（透明背景）或 SVG                                          |
| 尺寸     | 至少 256x256，建议 512x512                                     |
| 圆角     | Codex 自动应用圆角，不需要预先圆角                              |
| 路径     | 相对路径                                                       |

**superpowers 用 PNG**（[文件路径](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/assets/app-icon.png)）——透明背景 PNG，Codex 自动套用品牌色边框。

**`composerIcon` + `logo` 双图标是 Codex 的特色**——让 plugin 在不同位置都有合适的视觉。

## 十四、interface.screenshots — 截图列表

```json
"screenshots": []
```

**作用**：详情页的「**截图轮播**」——展示 plugin 用起来的实际效果。

**superpowers 留空**——可能是因为还没有截图。**生产 plugin 强烈建议填 3-5 张**：

```json
"screenshots": [
  "./assets/screenshot-1.png",
  "./assets/screenshot-2.png",
  "./assets/screenshot-3.png"
]
```

**截图内容建议**：

- **第一张**：安装成功后的 Codex 界面
- **第二张**：触发 plugin 后的对话示例
- **第三张**：plugin 生成的产物（如 spec 文档、test 文件）
- **可选第四张**：对比展示（如不用 plugin vs 用 plugin 的对话差异）

**截图规范**：

- 16:9 比例（1920x1080 或 1280x720）
- PNG 或 JPG，文件 < 1MB
- 文字清晰可读
- 突出 plugin 相关的部分（不要截整个屏幕）

## 十五、skills 字段——明确指向 skills 目录

```json
"skills": "./skills/"
```

**作用**：告诉 Codex 「**plugin 的 skills 在哪个目录**」。

**与 Claude 的区别**：

- Claude Code **自动**从 `skills/` 加载——不需要 manifest 声明
- Codex **要求**显式声明——`"skills": "./skills/"`

**路径规则**：

- 必须是**相对路径**——相对于 `plugin.json` 所在目录（`/your-plugin/.codex-plugin/../skills/`）
- 必须以 `/` 结尾——表示是目录
- 必须是**单一目录**——不支持数组（与 npm 风格一致）

**类比**：

- 就像 npm 的 `main` 字段——明确指 package 入口
- Claude 自动找 = TypeScript 自动找 `index.ts`（约定）
- Codex 显式声明 = 显式 `main: "dist/index.js"`（配置）

## 十六、写自己的 Codex plugin.json

回到 `D:\whf\my-plugin`，加 `.codex-plugin/plugin.json`：

```powershell
# 1. 创建目录
New-Item -ItemType Directory -Path "D:\whf\my-plugin\.codex-plugin" -Force

# 2. 写 plugin.json
@'
{
  "name": "my-plugin",
  "version": "0.2.0",
  "description": "Brainstorming-first plugin: turn ideas into designs before writing code",
  "author": {
    "name": "Your Name",
    "email": "you@example.com",
    "url": "https://github.com/yourname"
  },
  "homepage": "https://github.com/yourname/my-plugin",
  "repository": "https://github.com/yourname/my-plugin",
  "license": "MIT",
  "keywords": ["brainstorming", "design", "skills"],
  "skills": "./skills/",
  "interface": {
    "displayName": "My Plugin",
    "shortDescription": "Brainstorming and design skills for coding agents",
    "longDescription": "**My Plugin** teaches your agent to brainstorm before writing code. Built on the superpowers framework.\n\n## What's included\n\n- `brainstorming` skill - turn ideas into designs\n- `tdd` skill - test-driven development workflow",
    "developerName": "Your Name",
    "category": "Coding",
    "capabilities": ["Interactive", "Read", "Write"],
    "defaultPrompt": [
      "I've got an idea for something I'd like to build.",
      "Help me debug this issue"
    ],
    "websiteURL": "https://github.com/yourname/my-plugin",
    "privacyPolicyURL": "https://github.com/yourname/my-plugin/blob/main/PRIVACY.md",
    "termsOfServiceURL": "https://github.com/yourname/my-plugin/blob/main/TERMS.md",
    "brandColor": "#3B82F6",
    "composerIcon": "./assets/icon-small.svg",
    "logo": "./assets/icon-large.png",
    "screenshots": [
      "./assets/screenshot-1.png"
    ]
  }
}
'@ | Out-File -Encoding utf8 "D:\whf\my-plugin\.codex-plugin\plugin.json"

# 3. 准备 assets 目录
New-Item -ItemType Directory -Path "D:\whf\my-plugin\assets" -Force

# 把图标放进去（用占位 PNG 即可）
# composerIcon: 24x24 SVG
# logo: 256x256 PNG
```

**关键点**：

- `skills: "./skills/"` 显式声明
- `interface.*` 13 个子字段全部填上
- 图标文件**必须真实存在**——marketplace 校验时会看
- `defaultPrompt` 用「**用户口吻**」而不是「**给 agent 的指令**」

## 十七、Codex App vs Codex CLI 差异

Codex 有**两种产品形态**，manifest 处理方式不同：

### 17.1 Codex App

- 桌面应用（macOS / Windows）
- 完整的 plugin 市场 UI
- 加载 `interface.*` 字段，**展示完整卡片**（logo / brandColor / screenshots / defaultPrompt 全部生效）
- 装在 `~/Library/Application Support/Codex/plugins/`（macOS）或 `%APPDATA%\Codex\plugins\`（Windows）

### 17.2 Codex CLI

- 命令行工具（npm 安装：`npm i -g @openai/codex`）
- 文本界面，**部分** `interface.*` 字段会显示在 `codex plugin list` 输出里
- 装在 `~/.codex/plugins/`

**字段支持矩阵**：

| 字段                          | Codex App | Codex CLI |
| ----------------------------- | --------- | --------- |
| `displayName`                 | ✅        | ✅        |
| `shortDescription`            | ✅        | ✅        |
| `longDescription`             | ✅        | ❌        |
| `developerName`               | ✅        | ✅        |
| `category`                    | ✅        | ✅        |
| `capabilities`                | ✅        | ✅        |
| `defaultPrompt`               | ✅        | ❌        |
| `websiteURL`                  | ✅        | ✅        |
| `privacyPolicyURL`            | ✅        | ❌        |
| `termsOfServiceURL`           | ✅        | ❌        |
| `brandColor`                  | ✅        | ❌        |
| `composerIcon`                | ✅        | ❌        |
| `logo`                        | ✅        | ❌        |
| `screenshots`                 | ✅        | ❌        |

**结论**：

- **必填字段**（所有产品形态通用）：`displayName` / `shortDescription` / `developerName` / `category` / `capabilities` / `websiteURL`
- **Codex App 专用**：`longDescription` / `defaultPrompt` / `brandColor` / `composerIcon` / `logo` / `screenshots` / `privacyPolicyURL` / `termsOfServiceURL`

如果你**只支持 Codex CLI**，可以省掉 8 个字段。但**支持 App 上架就要全填**。

## 十八、安装到 Codex

### 18.1 Codex CLI 安装

**本地路径安装**（开发用）：

```bash
# 在 Codex CLI 配置目录创建符号链接
mkdir -p ~/.codex/plugins/
ln -s /path/to/my-plugin ~/.codex/plugins/my-plugin
```

**从 GitHub 安装**（发布后）：

```bash
# 先在 ~/.codex/marketplaces.json 注册 marketplace
cat > ~/.codex/marketplaces.json <<EOF
{
  "my-marketplace": {
    "source": "https://github.com/yourname/my-plugin",
    "ref": "main"
  }
}
EOF

# 然后安装
codex plugin install my-plugin@my-marketplace
```

### 18.2 Codex App 安装

桌面应用里：

1. 打开 Codex App
2. 进入 **Settings → Plugins**
3. 点击 **Add Plugin from Disk**
4. 选择 plugin 目录（包含 `.codex-plugin/plugin.json` 的目录）
5. 重启 Codex App

或者**从 marketplace**（如果有 marketplace.json）：

1. **Settings → Plugins → Browse Marketplace**
2. 搜索 `my-plugin`
3. 点击 **Install**

### 18.3 验证安装

```bash
# Codex CLI
codex plugin list                  # 列出已装 plugin
codex plugin info my-plugin        # 看详细信息
```

**预期输出**：

```
Name:        my-plugin
Display:     My Plugin
Version:     0.2.0
Category:    Coding
Capabilities: Interactive, Read, Write
Description: Brainstorming and design skills for coding agents
Website:     https://github.com/yourname/my-plugin
```

**如果装不上**——按下面的「**常见错误**」排查。

### 18.4 常见错误

| 错误信息                                  | 原因                                                    |
| ----------------------------------------- | ------------------------------------------------------- |
| `Plugin not found`                        | 路径错 / `name` 字段缺失                                |
| `Invalid manifest: missing required field` | 必填字段缺失（`name` / `version` / `skills`）            |
| `interface.brandColor must be hex`        | `brandColor` 不是 `#RRGGBB` 格式                        |
| `interface.category invalid`              | `category` 不是允许的枚举值                              |
| `Logo file not found`                     | `logo` 路径不存在                                       |
| `Plugin conflicts with existing`          | 另一个 plugin 同名                                       |
| `Marketplace rejected`                    | 商店审核拒绝（违反规范 / 缺少 privacy policy 等）        |

## 十九、Codex 的 `skills` 目录约定

Codex 对 `skills/` 目录的约定**和 Claude 一致**——

```
skills/
└── <skill-name>/
    ├── SKILL.md              ← 必需
    ├── scripts/              ← 可选
    ├── references/           ← 可选
    └── assets/               ← 可选
```

**好消息**：一份 `skills/`，两个平台通用。这是 superpowers 能同时跑通 8 端的核心原因。

**小差异**：

- Codex 对 `description` 字段的**最长长度**限制可能更短（建议 200 字符以内）
- Codex 对 `references/` 内的子文档**不能跨目录引用**（`../` 被禁止）

## 二十、Codex 商店上架清单

如果你想发布到 Codex 公开 marketplace（[github.com/openai/plugins](https://github.com/openai/plugins)）：

- [ ] **README.md** —— 完整使用说明
- [ ] **LICENSE** —— MIT / Apache-2.0
- [ ] **`.codex-plugin/plugin.json`** —— 完整填写 14 个 interface 字段
- [ ] **`skills/`** —— 至少 1 个 skill，frontmatter 合规
- [ ] **`assets/icon-small.svg`** —— composerIcon，24x24 单色 SVG
- [ ] **`assets/icon-large.png`** —— logo，512x512 透明背景 PNG
- [ ] **`assets/screenshot-1.png` ~ `screenshot-3.png`** —— 16:9 截图
- [ ] **PRIVACY.md** —— 隐私政策（Codex App 上架强制）
- [ ] **TERMS.md** —— 服务条款（Codex App 上架强制）
- [ ] **`.codex-plugin/marketplace.json`**（可选）—— 把自己作为 marketplace 注册

**提交 PR** 到 [github.com/openai/plugins](https://github.com/openai/plugins)，仓库里有 [CONTRIBUTING.md](https://github.com/openai/plugins/blob/main/CONTRIBUTING.md) 详细说明。

## 二十一、跨平台复用 plugin.json

`plugin.json` 字段**没法跨平台复用**——Claude 和 Codex schema 完全不同。两种应对方式：

### 21.1 写两份 JSON（推荐）

```
your-plugin/
├── .claude-plugin/
│   └── plugin.json         ← 21 行（Claude）
└── .codex-plugin/
    └── plugin.json         ← 48 行（Codex，含 14 字段 interface）
```

**优点**：清晰、各自最优；**缺点**：维护两份。

### 21.2 脚本生成（不推荐）

写一个 `scripts/build-manifest.js`，从一份 source-of-truth 生成多份：

```js
// scripts/build-manifest.js
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const shared = JSON.parse(fs.readFileSync(path.join(root, 'manifest.source.json'), 'utf8'));

// 生成 Claude 版本
const claude = {
  name: shared.name,
  version: shared.version,
  description: shared.description,
  author: { name: shared.author.name, email: shared.author.email },
  homepage: shared.homepage,
  repository: shared.repository,
  license: shared.license,
  keywords: shared.keywords
};
fs.writeFileSync(path.join(root, '.claude-plugin/plugin.json'), JSON.stringify(claude, null, 2));

// 生成 Codex 版本
const codex = {
  ...shared,
  skills: './skills/',
  interface: shared.interface
};
fs.writeFileSync(path.join(root, '.codex-plugin/plugin.json'), JSON.stringify(codex, null, 2));
```

**优点**：单 source of truth；**缺点**：

- 增加了 build 步骤
- 调试时不知道「**实际安装的 JSON**」长啥样
- 多数 AI 编程助手不识别 `.claude-plugin/plugin.json` 是「**生成的**」——直接读

**结论**：**99% 的场景写两份 JSON**。superpowers 自己也是这么做的。

## 二十二、跨平台 adapter 配套文件

Codex 通常还需要一个 `AGENTS.md`（[文件路径](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/AGENTS.md)）——

```markdown
CLAUDE.md
```

**就这一行**——它把 `CLAUDE.md` 的内容**指给** Codex / OpenCode / Factory Droid 看。这是 superpowers 的「**adapter 偷懒技巧**」——不用为每个平台写一份规则文件。

`CLAUDE.md`（[文件路径](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/CLAUDE.md)）是**完整的贡献者指南**——96 行，告诉 Claude 怎么给 superpowers 提 PR。Codex / OpenCode 装上后看到 `AGENTS.md` 一行字 `CLAUDE.md`，**等价于**自动展开 96 行内容。

**为什么不直接复制 `CLAUDE.md` 到 `AGENTS.md`**？

- `CLAUDE.md` 名字对 Codex 无意义
- `AGENTS.md` 是**通用名**——Codex / OpenCode / Factory Droid 都能识别
- `AGENTS.md` 里 `CLAUDE.md` 是「**include**」语义——让 agent 去读那个文件

详见 [06 - 跨平台 adapter：CLAUDE.md / AGENTS.md / GEMINI.md](/ai-plugin/06-跨平台adapter)。

## 常见陷阱与最佳实践

- **`description` 和 `shortDescription` 写一样**：失去 UI 分层意义。`description` 应该**更抽象**（产品定位），`shortDescription` 应该**更具体**（能力列表）。
- **`defaultPrompt` 写成 agent 指令**：写成「**给 agent 的指令**」（"Use brainstorming"）而不是「**用户口吻**」（"I've got an idea..."）。
- **`category` 写不存在的枚举值**：marketplace 校验会拒绝。先查允许的值。
- **`brandColor` 用 3 位 hex 简写**：Codex 只接受 `#RRGGBB`，不要 `#F90`。
- **`composerIcon` 用 PNG**：推荐 SVG，矢量缩放不失真。
- **`logo` 路径用绝对路径或 URL**：必须相对路径（`./assets/...`）。
- **`privacyPolicyURL` 留空**：Codex App 上架强制。**私用可以填 GitHub 通用链接**。
- **`interface.screenshots` 留空**：上架被拒前没事，但商店里卡片会显得很单薄。
- **`skills` 字段写绝对路径**：必须是相对路径，以 `/` 结尾。
- **Codex CLI 和 App 字段差异没注意**：只支持 CLI 时可以省 8 个字段，但要支持 App 上架**必须全填**。
- **忘记更新 `version` 字段**：marketplace 靠 version 判断更新，不升 version 就不更新。
- **manifest 修改后没重启 Codex**：plugin manifest 在启动时加载，**改完必须重启**。
- **跨平台字段不一致**：Claude 和 Codex 的 `name` / `version` 应该一致——marketplace 跨平台搜索时按这些字段匹配。

## 速查表

| interface 字段          | 必填（Codex App）| 用途                          | 长度建议     |
| ----------------------- | ---------------- | ----------------------------- | ------------ |
| `displayName`           | ✅               | UI 展示名                      | < 30 字符    |
| `shortDescription`      | ✅               | 卡片副标题                     | < 120 字符   |
| `longDescription`       | ✅               | 详情页正文                     | 500+ 字符    |
| `developerName`         | ✅               | 开发者署名                     |              |
| `category`              | ✅               | 分类过滤                       | 枚举值       |
| `capabilities`          | ✅               | 能力 badge                     | 1-5 个       |
| `defaultPrompt`         | ✅               | 推荐 prompt                    | 2-4 条       |
| `websiteURL`            | ✅               | 主页                           | URL          |
| `privacyPolicyURL`      | ✅               | 隐私政策（上架强制）            | URL          |
| `termsOfServiceURL`     | ✅               | 服务条款（上架强制）            | URL          |
| `brandColor`            | ✅               | 品牌色                         | `#RRGGBB`    |
| `composerIcon`          | ✅               | 输入框旁图标（24x24 SVG）       | 相对路径     |
| `logo`                  | ✅               | 大图标（512x512 PNG）           | 相对路径     |
| `screenshots`           | 可选             | 截图列表                       | 3-5 张        |

| 字段          | Claude 是否有 | Codex 是否有 |
| ------------- | ------------- | ------------ |
| `skills`      | ❌（隐式）     | ✅（显式）    |
| `interface.*` | ❌            | ✅（14 字段） |
| `author.url`  | ❌            | ✅           |

| Codex 产品形态 | 支持的 interface 字段数 |
| -------------- | ----------------------- |
| Codex App      | 14（全支持）             |
| Codex CLI      | 6（核心字段）            |

| 安装方式       | 命令                                              |
| -------------- | ------------------------------------------------- |
| 本地路径（CLI）| `ln -s /path/to/plugin ~/.codex/plugins/<name>`   |
| Marketplace（CLI）| `codex plugin install <name>@<marketplace>`    |
| App 本地盘     | Settings → Plugins → Add Plugin from Disk         |
| App Marketplace| Settings → Plugins → Browse Marketplace           |

## 小结

- Codex `plugin.json` 比 Claude 多 `skills` 字段 + `interface.*` 14 个子字段。
- `interface` 是 Codex App 商店的**完整 UI 描述**——logo / brandColor / category / defaultPrompt 全在这。
- **`description` 三层结构**：`description`（package-style 1 行）+ `shortDescription`（卡片副标题）+ `longDescription`（详情页正文）。
- **`defaultPrompt` 用用户口吻**——不是给 agent 的指令。
- **图标双轨**：`composerIcon`（24x24 SVG，输入框旁）+ `logo`（512x512 PNG，卡片 / 详情页）。
- **Codex App 字段必填，CLI 字段可省**——但目标上架就全填。
- **跨平台靠「**多份 manifest + 共享 skills/**」**——而不是脚本生成。

下一篇，把视野扩展到剩余三个平台——Cursor（snake_case hooks）、OpenCode（JS 入口）、Gemini（contextFileName）——见 [10 - 其它平台适配](/ai-plugin/10-其它平台适配)。
