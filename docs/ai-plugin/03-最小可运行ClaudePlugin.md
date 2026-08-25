# 03 - 最小可运行 Claude Plugin

> 🔗 **想看底层原理？** 本章的「**plugin 加载与 manifest 解析**」对应 [deepagents 第 2 篇](/deepagents/02-Middleware架构与扩展) 的「**create_agent + middleware 栈**」——底层都是「**解析配置 → 注册组件 → 启动时挂载**」的流程。理解 Claude Code 怎么解析 `plugin.json`，就理解了一切 plugin 工具怎么解析 manifest。
>
> - [deepagents/02 - Middleware 架构与扩展](/deepagents/02-Middleware架构与扩展)
> - [deepagents/07 - Skills 技能系统](/deepagents/07-Skills技能系统)

## 本章概述

> 前两章讲完了「plugin 是什么」和「文件怎么组织」。本章**动手**——从 `mkdir my-plugin` 开始，到能在 Claude Code 装上并加载一个 skill，总共 5 个文件、20 行配置。读完后你能搭出**任何** Claude Plugin 的骨架，再填自己的 skills。

## 一、5 个文件，20 行配置

最小可运行的 Claude Plugin 长这样：

```
my-plugin/
├── .claude-plugin/
│   └── plugin.json
├── skills/
│   └── hello/
│       └── SKILL.md
└── README.md
```

就这么多。**没有 hooks 也能跑**——hooks 是可选的。

### 文件 1：`.claude-plugin/plugin.json`

```json
{
  "name": "my-plugin",
  "version": "0.1.0",
  "description": "My first AI plugin"
}
```

> superpowers 的 `.claude-plugin/plugin.json`（[文件路径](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/.claude-plugin/plugin.json)）在此基础上多了 `author` / `homepage` / `repository` / `license` / `keywords`。**生产环境建议加全**，发布到 marketplace 时会校验。

**字段详解**：

| 字段           | 必填 | 类型     | 说明                              |
| -------------- | ---- | -------- | --------------------------------- |
| `name`         | ✅   | string   | plugin 标识，全小写，可含连字符     |
| `version`      | ✅   | string   | 语义化版本（如 `1.0.0`）           |
| `description`  | ✅   | string   | 一句话说明，marketplace 展示用     |
| `author`       | ✅   | object   | `{name, email}`，署名用            |
| `homepage`     | -    | string   | 主页 URL                           |
| `repository`   | -    | string   | 源码 URL                           |
| `license`      | -    | string   | 许可证名（`MIT` / `Apache-2.0` 等）|
| `keywords`     | -    | string[] | 搜索关键字                          |

### 文件 2：`skills/hello/SKILL.md`

```markdown
---
name: hello
description: "Use when the user greets you or asks for a friendly hello. Says hi in a memorable way."
---

# Hello

When this skill is invoked, respond with:

> Hello from my-plugin! 👋
> You are using a Claude Plugin skill.

Then return control to the user.
```

**结构**：

1. **YAML frontmatter**（`---` 包围）：必填 `name` + `description`，agent 据此判断是否加载
2. **Markdown 正文**：skill 加载后 agent 该执行的指令

> superpowers 的 SKILL.md（如 [brainstorming/SKILL.md](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/skills/brainstorming/SKILL.md)）一般 100-200 行，包含 checklist / 流程图 / 原则。hello 这种演示用 10 行就够。

### 文件 3：`README.md`

```markdown
# My Plugin

A minimal Claude Plugin example.

## Installation

Add to your Claude Code settings or install via marketplace.

## Skills

- `hello` - says hi
```

> README 是**市场展示用**——marketplace 校验时读它生成展示卡。即使私用也建议写上，**好习惯**。

## 二、目录创建全过程

来实际操作一遍。在 PowerShell 里：

```powershell
# 1. 创建目录结构
$pluginRoot = "D:\whf\my-plugin"
New-Item -ItemType Directory -Path "$pluginRoot\.claude-plugin" -Force
New-Item -ItemType Directory -Path "$pluginRoot\skills\hello" -Force

# 2. 创建 plugin.json
@'
{
  "name": "my-plugin",
  "version": "0.1.0",
  "description": "My first AI plugin"
}
'@ | Out-File -Encoding utf8 "$pluginRoot\.claude-plugin\plugin.json"

# 3. 创建 SKILL.md
@'
---
name: hello
description: "Use when the user greets you or asks for a friendly hello. Says hi in a memorable way."
---

# Hello

When this skill is invoked, respond with:

> Hello from my-plugin! 👋
> You are using a Claude Plugin skill.
'@ | Out-File -Encoding utf8 "$pluginRoot\skills\hello\SKILL.md"

# 4. 创建 README.md
@'
# My Plugin

A minimal Claude Plugin example.

## Skills

- `hello` - says hi
'@ | Out-File -Encoding utf8 "$pluginRoot\README.md"

Write-Host "✅ Created $pluginRoot"
```

> 类比 JS 项目：`package.json` + `index.js` + `README.md` 就能跑，plugin 也是一样——**最小骨架三个文件**。更多配置按需加。

## 三、本地加载 plugin

Claude Code 支持**本地目录直接加载**——不需要先发布到 marketplace。两种方式：

### 方式 A：通过 settings.json 注册

在 `~/.claude/settings.json` 里加：

```json
{
  "plugins": {
    "my-plugin": {
      "path": "D:\\whf\\my-plugin"
    }
  }
}
```

重启 Claude Code 会话，plugin 即可用。

### 方式 B：通过 marketplace 命令

先让本地目录「**成为 marketplace**」：

在 `D:\whf\my-plugin` 下加一个 `.claude-plugin/marketplace.json`：

```json
{
  "name": "my-marketplace",
  "description": "Local dev marketplace",
  "owner": { "name": "Me" },
  "plugins": [
    {
      "name": "my-plugin",
      "description": "My first AI plugin",
      "version": "0.1.0",
      "source": "./"
    }
  ]
}
```

然后在 Claude Code 里：

```bash
/plugin marketplace add D:\whf\my-plugin
/plugin install my-plugin@my-marketplace
```

> 这就是 superpowers `.claude-plugin/marketplace.json`（[文件路径](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/.claude-plugin/marketplace.json)）做的事——`source: "./"` 指向当前目录。详见 [11 - Marketplace 与分发](/ai-plugin/11-Marketplace与分发)。

### 方式 C：开发期软链（推荐）

开发时把 plugin 软链到 Claude 的缓存目录，**改完立刻生效**：

```powershell
# Windows 上创建符号链接
$cacheDir = "$env:USERPROFILE\.claude\plugins\cache\local-dev\my-plugin\0.1.0"
New-Item -ItemType Directory -Path $cacheDir -Force
New-Item -ItemType SymbolicLink -Path "$cacheDir\plugin-files" -Target "D:\whf\my-plugin"
```

> 但 Windows 的符号链接需要**管理员权限**或**开发者模式开启**。普通用户用方式 A 即可。

## 四、验证 plugin 是否生效

装好后，在 Claude Code 里：

```
你：hi
```

预期 agent 回复：

```
Hello from my-plugin! 👋
You are using a Claude Plugin skill.
```

**没生效？** 按下表排查：

| 现象                                  | 排查                                                 |
| ------------------------------------- | ---------------------------------------------------- |
| Agent 不认识 `my-plugin`              | 检查 `~/.claude/settings.json` 的路径是否正确         |
| Agent 知道但 skill 加载不了           | 检查 `skills/hello/SKILL.md` 的 YAML frontmatter      |
| Agent 加载了但行为不对                 | 检查 `description` 字段是否清楚说明触发条件            |
| 报错「plugin not found」               | 路径用绝对路径，且**用双反斜杠**（PowerShell 字符串）  |
| 改了文件没生效                         | 重启 Claude Code 会话（plugin 在会话开始时加载）       |

## 五、给 plugin 加个 hook（可选）

如果想 SessionStart 时给 agent 注入提示，加 `hooks/hooks.json`：

```json
{
  "hooks": {
    "SessionStart": [
      {
        "matcher": "startup|clear|compact",
        "hooks": [
          {
            "type": "command",
            "command": "echo '{\"hookSpecificOutput\":{\"hookEventName\":\"SessionStart\",\"additionalContext\":\"You have my-plugin. Use the Skill tool to load skills.\"}}'"
          }
        ]
      }
    ]
  }
}
```

重启会话后，agent 会收到额外上下文「**You have my-plugin. ...**」。这是让 skill **被动触发**的关键。

> superpowers 的 hook 真正复杂在「**读 SKILL.md 内容并注入**」（详见 [hooks/session-start](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/hooks/session-start)）。最小版直接 `echo` 字符串就够。

## 六、完整目录树

最终你的 `D:\whf\my-plugin` 长这样：

```
D:\whf\my-plugin\
├── .claude-plugin/
│   ├── marketplace.json      （可选，做本地 marketplace）
│   └── plugin.json
├── skills/
│   └── hello/
│       └── SKILL.md
├── hooks/                    （可选）
│   └── hooks.json
└── README.md
```

5-7 个文件，**第一个能跑通的 plugin 完成**。

## 七、加上第二、第三个 skill

plugin 的价值在于**能力包**。继续加 skill：

```powershell
# 创建第二个 skill
New-Item -ItemType Directory -Path "D:\whf\my-plugin\skills\bye" -Force
@'
---
name: bye
description: "Use when the user says goodbye or ends a session. Responds with a warm farewell."
---

# Bye

When this skill is invoked, respond with:

> Goodbye from my-plugin! 👋
> See you next time!
'@ | Out-File -Encoding utf8 "D:\whf\my-plugin\skills\bye\SKILL.md"

# 第三个 skill
New-Item -ItemType Directory -Path "D:\whf\my-plugin\skills\help" -Force
@'
---
name: help
description: "Use when the user asks what this plugin can do, or asks for help. Lists all available skills."
---

# Help

When this skill is invoked, list the available skills:

- `hello` - Says hi
- `bye` - Says goodbye
- `help` - This help message
'@ | Out-File -Encoding utf8 "D:\whf\my-plugin\skills\help\SKILL.md"
```

每个 skill 一个目录、一份 `SKILL.md`，互不干扰。

## 常见陷阱与最佳实践

- **plugin name 冲突**：装多个 plugin 时 `name` 必须**全局唯一**。建议加前缀（如 `team-foo`、`org-bar`）。
- **version 写 1.0.0 而不是 0.1.0**：marketplace 校验要求 semver 格式，**0.x 算 pre-release**。
- **JSON 末尾不能有逗号**：`.json` 文件格式错就装不上，**末尾字段不要加逗号**。
- **路径分隔符**：PowerShell 字符串里用 `\\`（双反斜杠），POSIX shell 用 `/`。
- **改完不重启无效**：plugin 的 manifest 和 hooks 在**会话开始时**加载，改完**必须新开会话**。
- **YAML frontmatter 错就整个 skill 失效**：缩进、空格、引号都要对。建议用 `---` 后换行、`name:` 和 `description:` 紧贴左对齐。
- **description 写得太模糊**：agent 找不到 skill。**好的 description 要包含「Use when...」**。

## 速查表

| 项              | 关键信息                                                |
| --------------- | ------------------------------------------------------- |
| 最小文件数      | 3（plugin.json + SKILL.md + README.md）                  |
| manifest 路径   | `.claude-plugin/plugin.json`                            |
| skill 路径      | `skills/<skill-name>/SKILL.md`                          |
| 必填字段        | `name` / `version` / `description`                      |
| 本地加载        | `~/.claude/settings.json` 加 `path`                     |
| Marketplace 加载| `.claude-plugin/marketplace.json` + `source: "./"`      |
| 修改生效时机    | 新会话（plugin 在会话开始时加载）                       |
| 验证方式        | 在 Claude Code 里触发 skill 描述的场景                  |

## 小结

- 最小可运行 plugin = **3 个文件**：`.claude-plugin/plugin.json` + `skills/<x>/SKILL.md` + `README.md`。
- 本地加载两种方式：settings.json 直接挂路径，或本地 marketplace。
- plugin 的 hooks 和 skills 在**会话开始时**加载，改完必须重启会话。
- **YAML frontmatter 是关键**：`name` + `description` 必填，后者决定 agent 何时加载。

下一篇，深入 plugin 的**核心能力**——SKILL.md 的渐进式披露原理、与 deepagents skill 系统的关系、按需加载机制——见 [04 - SKILL.md 系统：按需加载指令](/ai-plugin/04-SKILLmd系统按需加载指令)。
