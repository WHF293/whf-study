# 11 - Marketplace 与分发

> 🔗 **想看底层原理？** 本章的「**marketplace.json + git URL 解析**」是 AI Plugin 的「**npm registry**」——一个 JSON 描述了「**哪些 plugin 在哪**」，然后用户一条命令拉下来。这和 [deepagents 第 2 篇](/deepagents/02-Middleware架构与扩展) 讲的「**registry 模式**」是同一思路：**插件描述 + 版本号 + 安装入口**，三层结构。读 deepagents 那篇有助于理解「**manifest 校验**」「**版本管理**」「**自动更新**」这些机制的本质。
>
> - [deepagents/02 - Middleware 架构与扩展](/deepagents/02-Middleware架构与扩展)
> - [10 - 其它平台适配](/ai-plugin/10-其它平台适配)（上一章讲的 Cursor/OpenCode/Gemini 适配，本章把它们都打包进 marketplace）

## 本章概述

> 写好一份 plugin 只完成了一半——怎么让**别人**能「**一行命令装上**」？本章讲 AI Plugin 的**分发机制**：`marketplace.json` 完整字段、把自己作为 marketplace 卖自己的玩法、Claude 的 `/plugin marketplace add` / `/plugin install` 命令、版本管理、自动更新、发布到 GitHub。读完你能把自己写的 plugin **正式发布**到 Claude / Codex / Cursor / OpenCode / Gemini 任何一个 marketplace。

## 一、什么是 AI Plugin 的「Marketplace」

类比一下你熟悉的生态：

| 生态       | Marketplace 概念         | 描述文件                            | 用户命令               |
| ---------- | ------------------------ | ----------------------------------- | ---------------------- |
| **npm**    | npm registry              | `package.json`（每个包自己）        | `npm install <pkg>`    |
| **VS Code** | VS Code Marketplace       | `extensionManifest`                 | Extensions UI / `code --install-extension` |
| **AI Plugin** | marketplace.json         | `marketplace.json`（**一个市场里多个 plugin**） | `/plugin install x@y` |

**关键差异**：

- npm 的「**package**」=「**plugin**」——一对一
- AI Plugin 的「**marketplace**」=「**npm registry**」，「**plugin**」=「**package**」——一对多
- **一个 marketplace.json 描述多个 plugin**，用户「**add marketplace**」一次，可以装这个市场里的所有 plugin

superpowers 自己就是「**自卖自**」的玩法——一个 marketplace 里只列一个 plugin（自己）。这个 trick 在第二节细讲。

## 二、`marketplace.json` 完整字段

superpowers 5.1.0 的 `.claude-plugin/marketplace.json`（[文件路径](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/.claude-plugin/marketplace.json)）完整版：

```json
{
  "name": "superpowers-dev",
  "description": "Development marketplace for Superpowers core skills library",
  "owner": {
    "name": "Jesse Vincent",
    "email": "jesse@fsck.com"
  },
  "plugins": [
    {
      "name": "superpowers",
      "description": "Core skills library for Claude Code: TDD, debugging, collaboration patterns, and proven techniques",
      "version": "5.1.0",
      "source": "./",
      "author": {
        "name": "Jesse Vincent",
        "email": "jesse@fsck.com"
      }
    }
  ]
}
```

**字段详解**：

### 2.1 顶层字段（marketplace 本身）

| 字段           | 必填 | 类型     | 说明                                              |
| -------------- | ---- | -------- | ------------------------------------------------- |
| `name`         | ✅   | string   | marketplace 标识。装卸命令要用                     |
| `description`  | ✅   | string   | 一句话说明，marketplace UI 展示用                 |
| `owner`        | ✅   | object   | `{name, email}` 维护者信息                        |
| `plugins`      | ✅   | array    | 这个市场里有哪些 plugin（至少 1 个）                |
| `homepage`     | -    | string   | marketplace 主页 URL                               |
| `metadata`     | -    | object   | 任意自定义元数据（不会被 Claude 解析）              |

> 注意：**`name` 必须全局唯一**。Claude 装 marketplace 时会检查冲突。如果你的 marketplace 名和别人的重名，`/plugin marketplace add` 会失败。

### 2.2 `plugins[]` 数组里的每个 plugin

| 字段           | 必填 | 类型     | 说明                                                                                |
| -------------- | ---- | -------- | ----------------------------------------------------------------------------------- |
| `name`         | ✅   | string   | plugin 名（**和 `.claude-plugin/plugin.json` 里的 name 一致**）                       |
| `description`  | ✅   | string   | plugin 描述（**和 plugin.json 里的 description 一致**）                              |
| `version`      | ✅   | string   | 语义化版本（**和 plugin.json 里的 version 一致**）                                    |
| `source`       | ✅   | string   | **plugin 源码位置**——可以是本地路径 (`"./"`)、git URL、tarball URL                    |
| `author`       | ✅   | object   | `{name, email}`                                                                      |
| `homepage`     | -    | string   | plugin 主页                                                                         |
| `repository`   | -    | string   | 源码仓库 URL                                                                         |
| `license`      | -    | string   | 许可证                                                                              |
| `keywords`     | -    | string[] | 搜索关键字                                                                            |
| `category`     | -    | string   | 分类（`"productivity"` / `"development"` 等）                                         |
| `tags`         | -    | string[] | 标签                                                                                 |
| `icon`         | -    | string   | 图标 URL 或相对路径                                                                   |
| `screenshots`  | -    | array    | 截图 URL 列表（marketplace UI 展示用）                                                |

> **关键约束**：`name` / `version` / `description` 在 `marketplace.json` 和 `plugin.json` 里**必须一致**。Claude 装的时候会**两边都校验**，不一致直接拒绝。

### 2.3 `source` 字段的所有可能形式

| 形式               | 含义                                          | 示例                                              |
| ------------------ | --------------------------------------------- | ------------------------------------------------- |
| `"./"`             | **相对路径**——marketplace.json 自己所在的目录 | superpowers 用的就是这个                          |
| `"./plugins/x"`    | marketplace.json 目录下的子目录                 | `"./plugins/code-review"`                          |
| Git URL            | 从 git 拉（**最常用**）                        | `"https://github.com/owner/repo.git"`             |
| Git URL + 路径     | git 仓库的子目录                                | `"https://github.com/owner/repo.git#subdir=path"` |
| Git URL + ref      | 锁定到特定 commit / tag / branch                | `"https://github.com/owner/repo.git#v5.1.0"`      |
| Tarball URL        | 从压缩包下载                                     | `"https://example.com/plugin-1.0.0.tar.gz"`       |

**最常见的三种**：

```json
// 1. 相对路径（开发期或自卖自）
{ "source": "./" }

// 2. Git URL（最常用的发布方式）
{ "source": "https://github.com/yourname/your-plugin.git" }

// 3. Git URL + 锁定 tag
{ "source": "https://github.com/yourname/your-plugin.git", 
  "ref": "v1.2.0" }
```

> `ref` 字段允许 marketplace 维护者**指定版本**——marketplace 可以装一个比 `plugin.json` 声明的 version 旧的版本（用于「**先在 marketplace 测一个 tag**」「**再合并 main**」的发布流程）。

## 三、「**自己卖自己**」的玩法

superpowers 的 marketplace.json 里 **`source: "./"`**——这是**指向当前目录**的相对路径。

**为什么这么设计？**

superpowers 的 GitHub 仓库 `obra/superpowers` **同时是**：

1. **一个 Claude Plugin**（有 `.claude-plugin/plugin.json`）
2. **一个 marketplace**（有 `.claude-plugin/marketplace.json`）
3. **一个 Codex Plugin**（有 `.codex-plugin/plugin.json`）
4. **一个 Cursor Plugin**（有 `.cursor-plugin/plugin.json`）
5. **一个 OpenCode Plugin**（有 `package.json` + `.opencode/plugins/`）
6. **一个 Gemini Extension**（有 `gemini-extension.json` + `GEMINI.md`）

**用户安装方式**：

```bash
# 1. 把整个仓库作为 marketplace 添加
/plugin marketplace add obra/superpowers

# 2. 列出这个 marketplace 里的 plugin
/plugin marketplace list superpowers-dev
# → superpowers 5.1.0

# 3. 装这个 plugin
/plugin install superpowers@superpowers-dev
```

**「**自卖自**」的好处**：

- **一个 URL 解决所有**——用户不用记两个仓库（plugin 仓库 + marketplace 仓库）
- **开发期迭代快**——marketplace 仓库改了，main 一推，用户下次装就是新版本
- **减少维护成本**——一个 PR 改 plugin.json + marketplace.json + SKILL.md，**一次合并**全套生效

**「**自卖自**」的局限**：

- 只能列**自己**——想给别人分发 plugin 就得开新 marketplace
- `source: "./"` 强制 marketplace.json 必须在 plugin 根——**如果 plugin 在子目录要改成 `"./path/to/plugin"`**

### 3.1 实战：把 `my-plugin` 改成「自卖自」

**Step 1**：在 plugin 根创建 `.claude-plugin/marketplace.json`：

```json
{
  "name": "my-plugin-marketplace",
  "description": "My plugin's own marketplace",
  "owner": {
    "name": "Your Name",
    "email": "you@example.com"
  },
  "plugins": [
    {
      "name": "my-plugin",
      "description": "My awesome plugin",
      "version": "1.0.0",
      "source": "./",
      "author": {
        "name": "Your Name",
        "email": "you@example.com"
      },
      "homepage": "https://github.com/yourname/my-plugin",
      "repository": "https://github.com/yourname/my-plugin.git",
      "license": "MIT"
    }
  ]
}
```

**Step 2**：在 `my-plugin/.claude-plugin/plugin.json` 里写**同样的** name/version/description：

```json
{
  "name": "my-plugin",
  "version": "1.0.0",
  "description": "My awesome plugin",
  "author": {
    "name": "Your Name",
    "email": "you@example.com"
  },
  "homepage": "https://github.com/yourname/my-plugin",
  "repository": "https://github.com/yourname/my-plugin",
  "license": "MIT"
}
```

**Step 3**：推到 GitHub，告诉用户安装命令：

```bash
/plugin marketplace add https://github.com/yourname/my-plugin
/plugin install my-plugin@my-plugin-marketplace
```

## 四、Claude 的 `/plugin` 命令全集

Claude Code 的 `/plugin` 命令是 marketplace 的**用户界面**。完整命令清单：

| 命令                                                          | 作用                                                                |
| ------------------------------------------------------------- | ------------------------------------------------------------------- |
| `/plugin`                                                     | 进入 plugin 管理 UI（**不是命令，是入口**）                          |
| `/plugin marketplace add <url>`                               | 添加一个 marketplace（URL 形式）                                      |
| `/plugin marketplace add <owner>/<repo>`                      | 添加一个 marketplace（GitHub 简写形式）                              |
| `/plugin marketplace list`                                    | 列出已添加的所有 marketplace                                          |
| `/plugin marketplace remove <name>`                           | 移除一个 marketplace                                                 |
| `/plugin install <plugin>@<marketplace>`                      | 装一个 plugin                                                        |
| `/plugin install <plugin>@<marketplace> <version>`            | 装指定版本的 plugin                                                   |
| `/plugin update <plugin>`                                     | 更新一个已装的 plugin                                                |
| `/plugin update --all`                                        | 更新所有已装的 plugin                                                |
| `/plugin remove <plugin>`                                     | 卸载一个 plugin                                                      |
| `/plugin list`                                                | 列出所有已装的 plugin                                                 |
| `/plugin enable <plugin>` / `/plugin disable <plugin>`        | 启用/禁用 plugin（**禁用后文件保留但不生效**）                          |
| `/plugin validate <path>`                                     | 校验一个 plugin 目录的格式                                            |
| `/plugin doctor <plugin>`                                     | 诊断 plugin 的加载问题                                                |

### 4.1 安装一个 marketplace 的三种 URL 形式

```bash
# 1. 完整 GitHub URL
/plugin marketplace add https://github.com/anthropics/claude-plugins-official

# 2. GitHub 简写（自动转成 https://github.com/<owner>/<repo>）
/plugin marketplace add anthropics/claude-plugins-official

# 3. 本地路径（开发期）
/plugin marketplace add D:\whf\my-plugin
```

### 4.2 装 plugin 的命名空间语法

`/plugin install <plugin>@<marketplace>` 里的 `<marketplace>` 是 **marketplace 的 `name` 字段**（不是 URL、不是仓库名）。

```bash
# 装 superpowers from superpowers-dev marketplace
/plugin install superpowers@superpowers-dev

# 装 superpowers from claude-plugins-official marketplace
/plugin install superpowers@claude-plugins-official
```

**同一个 plugin 在不同 marketplace 出现时**，用 `<marketplace>` 后缀区分。这避免「**两个 marketplace 都有叫 brainstorming 的 plugin**」的冲突。

### 4.3 装指定版本

```bash
# 装 1.0.0 版
/plugin install my-plugin@my-marketplace 1.0.0

# 装 latest（不指定版本）
/plugin install my-plugin@my-marketplace
```

> Claude 装的时候会读 `marketplace.json` 的 `version` 字段做对比。如果 marketplace 里的 version 比本地已装的新，会**自动更新**（除非显式锁定版本）。

## 五、Codex / Cursor / OpenCode / Gemini 的 marketplace 命令

### 5.1 Codex

Codex 用 `/plugins` UI，**不是 `/plugin marketplace add` 命令**：

```bash
# 打开 plugin 搜索 UI
/plugins

# 在 UI 里搜索 "superpowers"
# → 选 Install Plugin
```

或者在 `~/.codex/config.toml` 里手动加：

```toml
[plugins]
my-plugin = { source = "https://github.com/yourname/my-plugin.git" }
```

### 5.2 Cursor

Cursor 用 `/add-plugin <name>` 直接装**已注册的 plugin 名**。`marketplace.json` 不是必填——Cursor 内建了一个 marketplace。

```bash
# 在 Cursor Agent chat 里说：
/add-plugin superpowers

# 或者在 Cursor 的 Marketplace UI 里搜索安装
```

### 5.3 OpenCode

OpenCode 不用 marketplace——直接 `opencode.json` 加 git URL：

```json
{
  "plugin": [
    "my-plugin@git+https://github.com/yourname/my-plugin.git"
  ]
}
```

### 5.4 Gemini CLI

Gemini 用 `gemini extensions` 子命令：

```bash
# 装
gemini extensions install https://github.com/yourname/my-plugin

# 更新
gemini extensions update my-plugin

# 列已装的 extension
gemini extensions list

# 卸载
gemini extensions uninstall my-plugin
```

### 5.5 GitHub Copilot CLI

Copilot CLI 用和 Claude 类似的命令（**但**目前 marketplace 协议**还不稳定**，建议等官方文档）：

```bash
copilot plugin marketplace add owner/repo
copilot plugin install plugin@marketplace
```

### 5.6 五平台命令速查表

| 平台        | 添加 marketplace                       | 装 plugin                          | 更新                                |
| ----------- | -------------------------------------- | ---------------------------------- | ----------------------------------- |
| **Claude**  | `/plugin marketplace add <url>`        | `/plugin install <x>@<y>`          | `/plugin update <x>` / `--all`       |
| **Codex**   | `/plugins` UI                          | `/plugins` UI                      | `/plugins` UI                       |
| **Cursor**  | (无 marketplace 命令)                  | `/add-plugin <name>`               | 重启 Cursor                         |
| **OpenCode**| (无 marketplace，opencode.json)         | `opencode.json` 加 plugin           | 重新 `npm install`                  |
| **Gemini**  | (无 marketplace，extensions 命令)      | `gemini extensions install <url>`  | `gemini extensions update <name>`   |
| **Copilot** | `copilot plugin marketplace add <url>` | `copilot plugin install <x>@<y>`   | `copilot plugin update <x>`         |

## 六、版本管理：semver + Git Tags

### 6.1 为什么用语义化版本

`marketplace.json` 里的 `version` 字段**必须是 semver 格式**（`MAJOR.MINOR.PATCH`）。Claude 据此判断是否需要更新。

**约定**：

| 版本变化                | 含义                                       | 用户应该做什么                 |
| ----------------------- | ------------------------------------------ | ------------------------------ |
| `1.0.0` → `1.0.1`       | 修复 bug，不改 API                          | 直接更新（`/plugin update`）    |
| `1.0.0` → `1.1.0`       | 加新 skill、新 hook（**兼容旧用法**）         | 直接更新                       |
| `1.0.0` → `2.0.0`       | 改 manifest 字段、改 hook 输出格式（**破坏性**） | 用户需要看迁移文档              |

> 类比 npm：`^1.0.0` 等价于「**装 >=1.0.0 <2.0.0**」。Claude 的 marketplace 行为类似——装最新 minor，但 major 升级需要用户**显式操作**。

### 6.2 Git tag 和 marketplace version 的关系

**两种做法**：

**做法 A：marketplace.json 是「**latest**」**

```json
{
  "name": "my-plugin",
  "version": "1.2.0"
}
```

每次发布时手动改 `version`。Git tag 是**可选的**（建议打，但 Claude 不强制要求）。

**做法 B：marketplace.json 用 git tag 锁版本**

```json
{
  "name": "my-plugin",
  "version": "1.2.0",
  "source": "https://github.com/yourname/my-plugin.git",
  "ref": "v1.2.0"
}
```

Claude 装的时候按 `ref` 拉代码。**好处**：可以同时维护多个版本（marketplace 维护者决定推哪个）。

> superpowers 早期版本是做法 A（`source: "./"`），但 README 里推荐**做法 B**——锁定 tag，避免 main 分支坏了导致所有用户装不上。

### 6.3 发布一个新版本的标准流程

以 superpowers 为例：

```bash
# 1. 改代码 + 改 plugin.json 的 version
#    plugin.json:  "version": "5.1.0"  →  "version": "5.2.0"
#    marketplace.json: 同步改

# 2. 跑测试
npm test

# 3. 提交
git add .
git commit -m "Release v5.2.0: <改动概述>"

# 4. 打 tag
git tag -a v5.2.0 -m "Release v5.2.0"

# 5. 推
git push origin main --tags

# 6. 在 GitHub 上写 release notes
#    → Draft a new release → 选 v5.2.0 tag → 写 changelog
```

**用户的更新体验**：

```bash
# 用户侧一行命令
/plugin update superpowers
# → Claude 检查 marketplace.version (5.2.0) > 本地已装 (5.1.0)
# → 拉 v5.2.0 tag → 替换本地文件
# → 完成
```

## 七、自动更新：superpowers 的实现

### 7.1 Claude 端

Claude **每次启动时**检查 marketplace 的 version。如果 marketplace.version > 本地.version，**会弹一个更新提示**：

```
Plugin update available:
  superpowers: 5.1.0 → 5.2.0
Run /plugin update superpowers to install.
```

用户跑 `/plugin update` 时，Claude：

1. 拉最新的 marketplace.json
2. 比对 version
3. 拉对应 source（git URL / tag / 本地路径）
4. **整个目录替换**到 `~/.claude/plugins/cache/<marketplace>/<plugin>/<version>/`
5. **下次新会话**加载新版

**重要的细节**：Claude **不会在运行时切换**已加载的 plugin——**新会话才生效**。这是**安全机制**，避免加载到一半时 plugin 文件被换掉导致崩溃。

### 7.2 OpenCode 端

OpenCode 没用 marketplace 协议——**更新是 npm 的事**。用户必须自己重跑：

```bash
cd ~/.config/opencode
npm install my-plugin@git+https://github.com/yourname/my-plugin.git
```

**这有个大坑**：某些 OpenCode + Bun 版本会**把 git 依赖 pin 在 lockfile 里**——重启 OpenCode **不会**自动拉新版本。需要清缓存：

```bash
rm -rf ~/.bun/install/cache  # 或对应的 npm 缓存目录
```

superpowers 的 [INSTALL.md](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/.opencode/INSTALL.md) 里明确写了**锁版本**的备用方法：

```json
{
  "plugin": ["superpowers@git+https://github.com/obra/superpowers.git#v5.0.3"]
}
```

> 这个 `#v5.0.3` 是 **git ref 后缀**——OpenCode 装的时候会 checkout 这个 tag，避免被 main 拉走。

### 7.3 Gemini 端

Gemini 有 `gemini extensions update <name>` 命令：

```bash
gemini extensions update superpowers
```

实现原理：

1. 检查 `gemini-extension.json` 的 version
2. 对比本地已装的 version
3. 从 source URL 拉最新
4. 替换

## 八、发布到 GitHub：完整 checklist

### 8.1 发布前必查

- [ ] `.claude-plugin/plugin.json` 字段全（`name` / `version` / `description` / `author`）
- [ ] `.claude-plugin/marketplace.json` 字段全（`name` / `description` / `owner` / `plugins`）
- [ ] marketplace.json 里 plugin 的 `name` / `version` / `description` **和 plugin.json 一致**
- [ ] `README.md` 存在且**有 install 章节**（marketplace 校验时读 README 拿展示文案）
- [ ] `LICENSE` 存在（marketplace 校验时检查）
- [ ] git tag `v<version>` 已打
- [ ] git tag push 了（`git push origin --tags`）

### 8.2 实战：用 `gh` CLI 自动化发布

```powershell
# 1. 假设你的 plugin 在 D:\whf\my-plugin，GitHub 仓库是 yourname/my-plugin

# 2. 进入目录
cd D:\whf\my-plugin

# 3. 改 plugin.json 的 version
$version = "1.2.0"
$json = Get-Content .claude-plugin/plugin.json -Raw | ConvertFrom-Json
$json.version = $version
$json | ConvertTo-Json -Depth 10 | Set-Content .claude-plugin/plugin.json

# 4. 同步改 marketplace.json
$json2 = Get-Content .claude-plugin/marketplace.json -Raw | ConvertFrom-Json
$json2.plugins[0].version = $version
$json2 | ConvertTo-Json -Depth 10 | Set-Content .claude-plugin/marketplace.json

# 5. 提交 + 打 tag + 推
git add .
git commit -m "Release v$version"
git tag -a "v$version" -m "Release v$version"
git push origin main --tags

# 6. 在 GitHub 上创建 release
gh release create "v$version" --generate-notes
```

> **小贴士**：`gh release create --generate-notes` 会**自动从 commit 历史生成 changelog**——不用手写。

### 8.3 把 plugin 提交到 Claude 官方 marketplace

**这是**「**流量最大**」的分发方式——`/plugin install x@claude-plugins-official` 装上的 plugin 会被**所有 Claude Code 用户看到**。

**提交流程**：

1. 仓库 fork [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official)
2. 在 `plugins/` 目录下加你的 plugin（每个 plugin 一个目录）
3. 改 `marketplace.json`（在仓库根），加你的 plugin 条目
4. 提 PR

**审核要求**（根据 superpowers 5.1.0 的 PR 模板）：

- 必填：`name` / `version` / `description` / `author` / `repository` / `license`
- README 必填
- 至少 1 个 skill
- **跨平台测试**（如果声明支持 5 个平台，至少要 3 个平台的 transcript）
- **新平台支持必须附端到端测试**（[superpowers 5.1.0 release notes](file:///C:/Users/viruser.v-desktop/.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/RELEASE-NOTES.md) 里明确要求）

> Claude 官方审核**比 npm 严**——主要因为 plugin 拿到的是**agent 上下文**，恶意 plugin 可以注入任意指令。所以 marketplace 维护者会对 PR 做**人工 review**。

## 九、把自己注册到多个平台

一个 plugin 想被**多平台**用户装上，需要**每平台都注册一次**：

| 平台        | 注册方式                                                                  |
| ----------- | ------------------------------------------------------------------------- |
| **Claude**  | PR 到 `anthropics/claude-plugins-official` **或**自建 marketplace           |
| **Codex**   | PR 到 `openai/plugins`（[github.com/openai/plugins](https://github.com/openai/plugins)） |
| **Cursor**  | Cursor Marketplace（**官方机制**，在 Cursor 客户端 UI 里）                  |
| **OpenCode**| `opencode.json` 加 git URL（**用户自己装**，不用注册）                       |
| **Gemini**  | `gemini extensions install <url>`（**用户自己装**，不用注册）                |
| **Copilot** | Copilot Marketplace（**官方机制**）                                         |
| **Factory Droid** | `droid plugin marketplace add <url>`（**用户自建**）                    |

**简化策略**：

- **小团队 / 个人项目**——只发布到 Claude 官方 marketplace + 文档里教用户怎么在 OpenCode / Gemini 手动装
- **大公司**——可以建自己的 marketplace，把内部所有 plugin 集中分发

## 十、调试 marketplace 的常见问题

### 10.1 `/plugin marketplace add` 失败

**错误 1：`marketplace.json not found`**

```
Error: marketplace.json not found at the URL
```

原因：URL 不对，或者 marketplace.json 不在仓库根的 `.claude-plugin/` 目录。

调试：

```bash
# 确认 URL 能访问
curl -I https://github.com/yourname/my-plugin/blob/main/.claude-plugin/marketplace.json

# 确认 raw 文件能下载
curl https://raw.githubusercontent.com/yourname/my-plugin/main/.claude-plugin/marketplace.json
```

**错误 2：`name conflict`**

```
Error: marketplace name "my-marketplace" already exists
```

原因：marketplace name 全局唯一，重名了。改名：

```json
{
  "name": "yourname-my-marketplace",   ← 加个前缀
  ...
}
```

**错误 3：`plugin.json validation failed`**

```
Error: plugin.json is missing required field: "version"
```

原因：marketplace.json 里的 plugin 条目和 `.claude-plugin/plugin.json` 不一致。

调试：

```bash
# 1. 读 marketplace.json
curl https://raw.githubusercontent.com/.../main/.claude-plugin/marketplace.json

# 2. 读 plugin.json
curl https://raw.githubusercontent.com/.../main/.claude-plugin/plugin.json

# 3. 对比 name/version/description 是否完全一致
```

### 10.2 `/plugin install` 失败

**错误 1：`plugin not found in marketplace`**

```
Error: plugin "my-plugin" not found in marketplace "my-marketplace"
```

原因：marketplace 里的 plugin 名和 `plugin.json` 不一致，或者用了错的 marketplace 后缀。

调试：

```bash
# 列出 marketplace 里的所有 plugin
/plugin marketplace list my-marketplace

# 确认你 install 时用的 <plugin> 名字和列表里的一致
```

**错误 2：`source not accessible`**

```
Error: failed to clone source repository
```

原因：git URL 不对，或者仓库是私有的（Claude 没法 clone 私有仓库）。

调试：

```bash
# 确认 git URL 能 clone
git clone <source>

# 如果是私有仓库，marketplace 也没法装——改成公开仓库
```

### 10.3 更新不生效

**症状**：`/plugin update superpowers` 跑完后，新会话还是旧版本。

**原因 1**：marketplace.version 没改。Claude 看到 `5.1.0` → `5.1.0`（无变化）就不更新。

**原因 2**：plugin 在 GitHub 上 tag 没打。Claude 拉 `source` 时拉不到对应 ref。

**原因 3**：用户没**新开会话**。Claude 是**新会话才加载**新 plugin，**当前会话不会切换**。

**调试流程**：

```bash
# 1. 确认 marketplace.json 的 version 是新的
curl https://raw.githubusercontent.com/.../main/.claude-plugin/marketplace.json | grep version

# 2. 确认 git tag 存在
git ls-remote --tags https://github.com/.../my-plugin.git

# 3. 强制装新版（绕开 marketplace 缓存）
/plugin install my-plugin@my-marketplace 1.2.0  # 指定版本号

# 4. 重启 Claude Code 新会话
```

## 十一、CI/CD：自动化发布

**理想流程**：每次 push 到 main，CI 自动跑测试 + 改 version + 打 tag + 推 release。

### 11.1 GitHub Actions 示例

`.github/workflows/release.yml`：

```yaml
name: Release

on:
  push:
    branches: [main]

jobs:
  release:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - name: Setup Node
        uses: actions/setup-node@v4
        with:
          node-version: 20

      - name: Install deps
        run: npm ci

      - name: Test
        run: npm test

      - name: Bump version
        id: bump
        run: |
          # 从 latest tag 算下一个 version
          CURRENT=$(git describe --tags --abbrev=0 2>/dev/null || echo "v0.0.0")
          echo "current=$CURRENT"
          # 简单 patch bump（实际项目用 release-please / standard-version）
          VERSION=${CURRENT#v}
          IFS='.' read -ra PARTS <<< "$VERSION"
          PARTS[2]=$((PARTS[2] + 1))
          NEW_VERSION="${PARTS[0]}.${PARTS[1]}.${PARTS[2]}"
          echo "new_version=v$NEW_VERSION" >> $GITHUB_OUTPUT
          echo "version=$NEW_VERSION" >> $GITHUB_OUTPUT

      - name: Update plugin.json
        run: |
          VERSION=${{ steps.bump.outputs.version }}
          jq ".version = \"$VERSION\"" .claude-plugin/plugin.json > tmp && mv tmp .claude-plugin/plugin.json
          jq ".plugins[0].version = \"$VERSION\"" .claude-plugin/marketplace.json > tmp && mv tmp .claude-plugin/marketplace.json

      - name: Commit + tag
        run: |
          VERSION=${{ steps.bump.outputs.new_version }}
          git config user.name "github-actions[bot]"
          git config user.email "github-actions[bot]@users.noreply.github.com"
          git add .claude-plugin/plugin.json .claude-plugin/marketplace.json
          git commit -m "chore: release $VERSION"
          git tag -a "$VERSION" -m "Release $VERSION"
          git push origin main --tags

      - name: Create release
        uses: softprops/action-gh-release@v1
        with:
          tag_name: ${{ steps.bump.outputs.new_version }}
          generate_release_notes: true
```

**生产环境建议**：用 [release-please](https://github.com/googleapis/release-please) 或 [standard-version](https://github.com/conventional-changelog/standard-version) 替代手写 bump 逻辑——它们读 commit message 自动判断 bump 类型（`feat:` → minor，`fix:` → patch，`BREAKING CHANGE:` → major）。

## 十二、和 deepagents 的对照

本章的「**marketplace + 版本管理**」对应 [deepagents 第 2 篇](/deepagents/02-Middleware架构与扩展) 讲的「**Registry 模式**」：

| AI Plugin 概念       | Deepagents 等价物            |
| -------------------- | ---------------------------- |
| `marketplace.json`   | **Registry manifest**（注册表） |
| `plugins[]` 数组     | **Registry entries**（注册项） |
| `/plugin install`    | `MiddlewareRegistry.load()`  |
| `version` 字段        | semver 兼容性约束             |
| `source` 字段        | **Provider 工厂**            |
| git URL              | **Remote provider**           |

**共同模式**：

- **注册表模式**：把**「**有哪些可用的东西**」**和「**东西怎么用**」分开
- **声明式发现**：用户用 `name` 找东西，不用记 URL
- **版本约束**：semver 让生态**有序演进**，不破坏性升级
- **本地缓存**：装过的 plugin 在 `~/.claude/plugins/cache/`——**断网也能用**

> **核心抽象**：「**声明 + 发现 + 拉取 + 缓存**」——这是任何 plugin 系统的**最小骨架**。理解了 AI Plugin 的 marketplace，就理解了 VS Code / Chrome / Sublime / JetBrains 的扩展机制。

## 常见陷阱与最佳实践

- **`marketplace.json` 的 plugin name/version/description 必须和 `plugin.json` 一致**——不一致直接装不上。**用脚本**（CI 或本地）保证同步。
- **`source: "./"` 是「**自卖自**」的玩法**——简单但只能列自己。要分发多个 plugin 用 `source: "https://github.com/..."` 指向外部仓库。
- **Git tag 必打**——不打的 tag Claude 没法用 ref 锁版本。`git push origin --tags` 别忘了。
- **`/plugin install x@y` 的 `y` 是 marketplace 的 `name` 字段**——**不是 URL 也不是仓库名**。搞混会报「plugin not found in marketplace」。
- **marketplace 全局唯一**——`name` 重复会冲突，建议加前缀（`yourname-my-marketplace`）。
- **更新是新会话才生效**——跑完 `/plugin update` 后**必须新开会话**，当前会话**不会**切换 plugin。
- **OpenCode 不支持自动更新**——必须重跑 `npm install` 或清 Bun 缓存。生产环境建议锁 git tag。
- **Cursor Marketplace 是官方的**——`/add-plugin` 装的是官方 marketplace 里的 plugin，**不能加第三方 marketplace**。
- **Gemini 的 `gemini extensions update` 不会检查 marketplace**——它直接拉 source URL，**自己**判断 version。
- **发布到 Claude 官方 marketplace 要走 PR 审核**——准备好端到端测试 transcript。

## 速查表

| 项                    | 关键信息                                                                 |
| --------------------- | ------------------------------------------------------------------------ |
| Marketplace manifest  | `.claude-plugin/marketplace.json`（**和 plugin.json 放同目录**）          |
| 顶层字段              | `name`（全局唯一）/ `description` / `owner` / `plugins[]`                  |
| plugins[] 条目        | `name` / `description` / `version` / `source` / `author`                |
| `source` 形式         | `"./"` / git URL / tarball URL / git URL + ref                          |
| Claude 装命令         | `/plugin marketplace add <url>` + `/plugin install <x>@<y>`              |
| Codex 装命令          | `/plugins` UI                                                            |
| Cursor 装命令         | `/add-plugin <name>`                                                     |
| OpenCode 装方法        | `opencode.json` 加 `"plugin": ["x@git+..."]`                              |
| Gemini 装命令         | `gemini extensions install <url>`                                        |
| 自卖自玩法            | marketplace.json 的 `source: "./"`                                       |
| 版本号格式            | semver `MAJOR.MINOR.PATCH`                                               |
| Git tag 命名约定      | `v<version>`（如 `v5.1.0`）                                              |
| 更新生效时机          | **新会话**（plugin 在会话开始时加载）                                      |
| 缓存目录              | `~/.claude/plugins/cache/<marketplace>/<plugin>/<version>/`               |
| 官方 marketplace       | `anthropics/claude-plugins-official`（PR 审核）                          |
| 自动发布              | GitHub Actions + release-please / standard-version                       |

## 小结

- **Marketplace = 「**AI Plugin 的 npm**」**——一个 JSON 描述了「**哪些 plugin 在哪**」，用户一条命令拉下来。
- **`marketplace.json` 的核心是 `plugins[]` 数组**——每个 plugin 至少要有 `name` / `version` / `description` / `source` / `author`。
- **「**自卖自**」玩法**——`source: "./"` 让 plugin 仓库自己当 marketplace，**最简的发布方式**。
- **五平台的 marketplace 命令各不相同**——Claude 走命令，Codex 走 UI，Cursor 内建，OpenCode 走 `opencode.json`，Gemini 走 extensions 子命令。
- **版本管理靠 semver + Git tag**——`marketplace.json.version` 和 git tag `v<version>` 是**两个独立但相关的机制**。
- **更新是新会话才生效**——这是**安全机制**，避免运行中切换 plugin 导致崩溃。
- **CI/CD 自动化**——GitHub Actions + release-please/standard-version 替代手写 bump 流程。

下一篇，把这一路学到的所有内容**整合起来**——从空目录到一个能在多平台跑的完整 plugin：写 manifest、写 2-3 个 skill、写 SessionStart hook、写 marketplace.json、本地加载、跨平台适配——见 [12 - 端到端实战：搭建「代码评审」plugin](/ai-plugin/12-端到端实战代码评审plugin)。
