# 内置工具 / 会话管理 / 上下文压缩 / 系统提示词与Skill - 源码实现深挖

> **定位**：本文是 [03-pi-coding-agent.md](../03-pi-coding-agent.md) 的**实现细节补充**。03 讲“是什么 / 怎么用”，本文讲“内部具体怎么实现”。建议先读 03 再读本文。
>
> **涉及包**：`packages/coding-agent` + `packages/agent`（harness 层）｜ 版本 0.82.1
>
> **核心问题**：内置工具（read/write/edit/bash/grep/find）怎么实现？会话管理（JSONL 树、/tree /fork /clone）怎么做？上下文压缩算法和触发机制？系统提示词怎么组装注入、skill 怎么按需/自动加载？

## 一、内置工具的具体实现

### 0. 重要前提：存在两套实现

| 套件 | 路径 | 工具类型 | 工具集 | 用途 |
|---|---|---|---|---|
| **A. coding-agent 版（实际使用）** | `packages/coding-agent/src/core/tools/` | `ToolDefinition`（经 `wrapToolDefinition` 包成 `AgentTool`） | read/write/edit/bash/**grep/find/ls** 全部 | pi CLI 实际注册使用 |
| **B. agent harness 版（基础库）** | `packages/agent/src/harness/tools/` | `AgentHarnessTool` | 仅 read/write/edit/bash | pi-agent-core 提供的可复用基础版，无 TUI 渲染、无 grep/find/ls |

**coding-agent 实际使用 A 套**：[agent-session.ts](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/agent-session.ts) 调 `createAllToolDefinitions(cwd, {...})`，引用的全是 A 套文件。下面以 A 套为主。

### 1. read（[read.ts](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/tools/read.ts)）

**Schema**：`path`（必填）、`offset`（1-indexed 起始行）、`limit`（最大行数）。

**execute 逻辑**：
1. `resolveReadPathAsync` 解析路径（含 macOS 截图名 NFD/弯引号变体兼容）
2. `detectImageMimeType` 判断是否图片
3. **图片分支**：读 buffer -> `processImage`（自动缩放到 2000×2000，非 png/jpeg/gif/webp 尝试转 PNG）-> 返回 `[{type:"text"},{type:"image"}]`；非视觉模型追加注释
4. **文本分支**：`toString("utf-8")` -> `split("\n")` -> offset 1-indexed 转 0-indexed -> 有 limit 切片 -> `truncateHead`（默认 2000 行 / 50KB）
5. 截断后追加续读提示：`[Showing lines X-Y of Z. Use offset=N to continue.]`

**特殊设计**：
- **行号显示**：execute 输出**不含行号前缀**，只返回纯文本；行号高亮是 TUI 渲染层 `renderResult` 的事
- **大文件**：靠 offset/limit + truncateHead；首行超 50KB 给 bash fallback（`sed -n ... | head -c ...`）
- **二进制**：无显式检测，只识别图片，其它二进制走文本分支可能乱码
- **可插拔**：`ReadOperations` 接口支持远程后端（如 SSH）覆盖 readFile/access

### 2. write（[write.ts](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/tools/write.ts)）

**Schema**：`path`、`content`。

**execute 逻辑**（包在 `withFileMutationQueue(absolutePath, ...)` 内）：
```typescript
await ops.mkdir(dir);                        // 父目录递归创建 {recursive:true}
await ops.writeFile(absolutePath, content);  // 始终覆盖
return { content: [{type:"text", text:`Successfully wrote ${content.length} bytes to ${path}`}], details: undefined };
```

**特殊设计**：
- **覆盖语义**：始终覆盖（`fsWriteFile`），description 明确 "overwrites if it does"
- **串行化**：`withFileMutationQueue` 按文件 realpath 作 key，同文件写严格串行，不同文件可并行
- **abort 处理**：不通过 abort listener reject（避免释放队列锁），而是每个 await 后检查 `signal.aborted`

### 3. edit（[edit.ts](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/tools/edit.ts) + [edit-diff.ts](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/tools/edit-diff.ts) + [file-mutation-queue.ts](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/tools/file-mutation-queue.ts)）

**Schema**：`path` + `edits: [{oldText, newText}]`（数组形式，支持一次多处替换）。

**prepareArguments 兼容**（[edit.ts:94-118](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/tools/edit.ts#L94-L118)）：在 schema 校验前预处理：
1. **JSON 字符串数组兼容**：某些模型（注释点名 Opus 4.6、GLM-5.1）把 `edits` 发成 JSON 字符串，`JSON.parse` 回填
2. **legacy 单次替换兼容**：模型仍发顶层 `oldText`/`newText`（旧 schema），则 push 进 `edits` 数组

**execute 逻辑**（包在 `withFileMutationQueue` 内）：
```
readFile -> stripBom -> detectLineEnding(CRLF/LF) -> normalizeToLF(统一匹配)
  -> applyEditsToNormalizedContent(edits)  ← 匹配+替换
  -> restoreLineEndings + 还原 BOM
  -> writeFile
  -> generateDiffString + generateUnifiedPatch（存 details 给 UI 预览）
```

**匹配算法**（[edit-diff.ts:304-366](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/tools/edit-diff.ts#L304-L366)）：
- 所有 edits 对**原始内容**匹配（非增量），先精确 `indexOf`，找不到走 fuzzy（`normalizeForFuzzyMatch`：去尾空白、智能引号->ASCII、Unicode 破折号->`-`）
- 每个 oldText 必须唯一（`countOccurrences > 1` 抛 duplicate 错）
- edits 之间不能重叠（`previous.matchIndex + matchLength > current.matchIndex` 抛 overlap 错）
- fuzzy 匹配时用 `applyReplacementsPreservingUnchangedLines` 把改动叠加回原始内容（保留未改动行的原始字节）
- 替换按 matchIndex 降序应用以保持偏移稳定

**file-mutation-queue 串行化**：按文件 realpath 作 key，每文件一个 Promise 链；全局 `registrationQueue` 串行化注册避免并发 map 竞态；释放时清理 map 中属于自己的 chainedQueue。

### 4. bash（[bash.ts](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/tools/bash.ts) + [output-accumulator.ts](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/tools/output-accumulator.ts)）

**Schema**：`command`、`timeout`（秒，可选）。

**节流推送 onUpdate**（`BASH_UPDATE_THROTTLE_MS = 100`）：
```typescript
const scheduleOutputUpdate = () => {
    if (!onUpdate) return;
    updateDirty = true;
    const delay = BASH_UPDATE_THROTTLE_MS - (Date.now() - lastUpdateAt);
    if (delay <= 0) { clearUpdateTimer(); emitOutputUpdate(); return; }
    updateTimer ??= setTimeout(() => { updateTimer = undefined; emitOutputUpdate(); }, delay);
};
```
每 100ms 最多推一次 snapshot；首次先推空占位。

**超时/中断/退出码**（`createLocalBashOperations`）：
- spawn 用 `getShellConfig(shellPath)`，`detached: process.platform !== "win32"`
- 超时：`setTimeout` 到点 `killProcessTree(child.pid)`，exec 抛 `timeout:${timeout}`，execute 转成 `Command timed out after ${secs} seconds`
- 中断：abort 触发 `killProcessTree`，exec 抛 `"aborted"`，转成 `Command aborted`
- 退出码非 0：抛 `Command exited with code ${exitCode}`，**把已有输出拼进错误消息**（保证模型看到部分输出）

**环境变量 PI_* 注入**（`resolveSpawnContext`，[bash.ts:158-184](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/tools/bash.ts#L158-L184)）：先清除再注入，避免污染：
```typescript
if (exposeSessionEnvironment && ctx) {
    env.PI_SESSION_ID = ctx.sessionManager.getSessionId();
    if (sessionFile) env.PI_SESSION_FILE = sessionFile;
    if (model) { env.PI_PROVIDER = model.provider; env.PI_MODEL = model.id; }
    if (ctx.thinkingLevel) env.PI_REASONING_LEVEL = ctx.thinkingLevel;
}
```

**OutputAccumulator**：流式 UTF-8 decoder 增量解码；只保留尾部 `maxRollingBytes`（=2×maxBytes）在内存；超限落临时文件（`tmpdir/pi-bash-XXXXXX.log`），snapshot 用 `truncateTail`（保留尾部，因为错误在末尾）。

### 5. grep（[grep.ts](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/tools/grep.ts)）

**Schema**：`pattern`、`path`、`glob`、`ignoreCase`、`literal`、`context`（前后各 N 行，**不是分开的 -A/-B/-C**）、`limit`（默认 100）。

**底层**：ripgrep（`rg`），通过 `ensureTool("rg", true)` 获取路径，找不到则 reject `"ripgrep (rg) is not available and could not be downloaded"`。

**execute 逻辑**：
```typescript
const args = ["--json", "--line-number", "--color=never", "--hidden"];
if (ignoreCase) args.push("--ignore-case");
if (literal) args.push("--fixed-strings");
if (glob) args.push("--glob", glob);
args.push("--", pattern, searchPath);
```
spawn rg，用 `readline` 读 stdout 的 JSON 流；`event.type === "match"` 收进 matches，到 limit 就 `child.kill()`；退出码 0=有匹配、1=无匹配、其它视为错误；有 context 时用 `ops.readFile` 读文件取上下文行；每行 `truncateLine` 截到 500 字符；整体再过 `truncateHead`。

### 6. find（[find.ts](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/tools/find.ts)）

**Schema**：`pattern`（glob）、`path`、`limit`（默认 1000）。**只有这三个参数**，没有 type/ignore。

**底层**：fd（默认）或自定义 `FindOperations.glob`。`ensureTool("fd", true)`，找不到 reject。

**execute 逻辑**：
```typescript
const args = ["--glob", "--color=never", "--hidden"];
if (!insideGitRepo) args.push("--no-require-git");   // 非 git 仓库修正 fd 行为
args.push("--max-results", String(effectiveLimit));
if (pattern.includes("/")) {                          // 含路径的 pattern
    args.push("--full-path");
    if (!pattern.startsWith("**/")) effectivePattern = `**/${pattern}`;
}
```

**特殊设计**：git 仓库边界处理（fd 在非 git 仓库会忽略 .gitignore，用 `--no-require-git` 修正，引 issue #5960）；`--full-path` + `**/` 前缀补全让 `src/**/*.spec.ts` 类 pattern 正确匹配；尊重 .gitignore（fd 默认）。

### 7. ls（[ls.ts](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/tools/ls.ts)）

**Schema**：`path`、`limit`（默认 500）。

**底层**：纯 Node.js `fs`（`readdir`/`stat`），**不依赖外部命令**。可插拔 `LsOperations`。

**execute 逻辑**：`readdir` -> 按字母序大小写不敏感排序 -> 遍历 stat 判断目录则加 `/` 后缀 -> 到 limit 停 -> `truncateHead`。包含 dotfiles（不像 shell ls 需 `-a`）；空目录返回 `(empty directory)`。

### 8. 工具类型、context、注册、错误处理

**工具类型**：A 套是 `ToolDefinition`（[extensions/types.ts:443-492](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/extensions/types.ts#L443-L492)），经 `wrapToolDefinition` 适配成 `AgentTool`。execute 签名 `(toolCallId, params, signal, onUpdate, ctx: ExtensionContext)`。

**context = `ExtensionContext`**：提供 `model`、`sessionManager`、`thinkingLevel`、`cwd` 等。文件系统/shell 能力不靠 context，而是各工具自己持有 `cwd` + 可插拔 `*Operations` 接口（默认用本地 fs/rg/fd/shell）。

**注册**（[agent-session.ts:2555-2593](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/agent-session.ts#L2555-L2593)）：
- `createAllToolDefinitions` 返回全部 7 个工具
- **默认激活只有 4 个**：`["read", "bash", "edit", "write"]`--grep/find/ls **不在默认激活列表**
- grep/find/ls 通过 `setActiveToolsByName` 按需开启，或通过 `createReadOnlyToolDefinitions`（read/grep/find/ls）在只读/SDK 场景启用
- 聚合工厂：`createAllToolDefinitions`（全部）/ `createCodingToolDefinitions`（编码 4 件套）/ `createReadOnlyToolDefinitions`（只读 4 件套）

**错误处理**：统一 `throw new Error(...)` 模式，由上层捕获并标记 `isError`（execute 返回值不带 isError，isError 是运行时根据 throw 设置）。**“无结果”不是错误**：grep 无匹配返回 `No matches found`、find 无结果返回 `No files found`、ls 空目录返回 `(empty directory)`。

---

## 二、会话管理的具体实现

代码分两层：底层 `pi-agent-core` 的 harness 抽象（[packages/agent/src/harness/session/](https://github.com/earendil-works/pi/blob/main/packages/agent/src/harness/session/jsonl-storage.ts)）和上层 `pi-coding-agent` 的 [SessionManager](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/session-manager.ts)。上层是当前主路径。

### 1. JSONL 物理格式与记录结构

文件第一行是 **header**，后续每行一个 **entry**，整体 append-only。

**Header**（`type:"session"`，`version:3`，`id` uuidv7，`cwd`，`parentSession` fork 时指向源会话）。

**Entry 基类**：`type`、`id`（8 位 hex）、`parentId`（树父节点，根为 null）、`timestamp`。

**一条记录不一定对应一条 AgentMessage**--共有 10 种 entry type：

| type | 说明 | 进 LLM context |
|---|---|---|
| `message` | 包 `AgentMessage`（user/assistant/toolResult） | 是 |
| `thinking_level_change` / `model_change` / `active_tools_change` | 状态变更 | 否 |
| `compaction` | 压缩摘要 + `firstKeptEntryId` + `retainedTail` | 是（summary 当消息） |
| `branch_summary` | 分支摘要 + `fromId` | 是 |
| `custom` / `custom_message` | 扩展私有数据 / 扩展注入消息 | 否 / 是 |
| `label` / `session_info` | 给节点打标签 / 会话显示名 | 否 |
| `leaf` | 底层抽象独有：记录当前活跃叶节点 | 否 |

### 2. 树结构表示

- **父子关系**：每条 entry 的 `parentId` 指向父 entry 的 `id`
- **根节点**：`parentId === null`
- **回溯到根**：`getBranch(fromId?)` 从 leaf 沿 `parentId` 链向上走到底，reverse；底层 `getPathToRootOrCompaction` 遇到 compaction 时按 `firstKeptEntryId` 提前截断
- **找子节点**：`getChildren(parentId)` 遍历过滤 `entry.parentId === parentId`
- **当前叶**：`leafId` 字段。`branch(id)` **仅把 `leafId = id`**，不改任何 entry；下一次 append 时新 entry 的 `parentId = leafId`，自然形成新分支

### 3. SessionManager 方法与两种实现

核心方法：`create` / `open` / `continueRecent` / `inMemory` / `forkFrom` / `appendMessage` / `appendCompaction` / `getBranch` / `getTree` / `branch` / `resetLeaf` / `branchWithSummary` / `createBranchedSession` / `list` / `listAll`。

**inMemory vs 持久化差异**（`_persist` 逻辑）：
- `inMemory` 传 `persist: false`，所有 `_persist` 直接 return
- **延迟落盘**：直到出现第一条 assistant 消息才真正创建文件。之前只缓存内存，避免打开即退出产生空文件。首条 assistant 到达时用 `openSync(file, "wx")` 独占创建并写入全部累积 entries，之后改用 `appendFileSync` 逐条追加

### 4. 存储路径组织

```typescript
getSessionsDir() = join(getAgentDir(), "sessions")  // ~/.pi/agent/sessions
// 按工作目录编码：
const safePath = `--${cwd.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`;
// 例: cwd="d:/whf/pi" -> ~/.pi/agent/sessions/--d-whf-pi--/
// 文件名: <timestamp>_<uuidv7>.jsonl
```

`list(cwd)` 只扫单个项目目录；`listAll()` 遍历 `sessions/` 下所有子目录。

### 5. /tree 命令实现（原地分支，不新建文件）

入口 `showTreeSelector` -> `sessionManager.getTree()` 拿 `SessionTreeNode[]` -> `TreeSelectorComponent` 渲染（扁平化为 FlatNode，带缩进和 ASCII 连接线，支持过滤/搜索/折叠）。选中后调 `session.navigateTree(entryId, {summarize, customInstructions})`。

**navigateTree 是原地分支**：
- 计算要摘要的旧路径段（找公共祖先）
- 可选生成 `branch_summary`（扩展优先，否则 `generateBranchSummary` 调 LLM）
- 按 target 类型决定新 leaf：user/custom_message -> `newLeafId = target.parentId` 并把文本塞回编辑器；其他 -> `newLeafId = targetId`
- 调 `branch(newLeafId)` 或 `resetLeaf()`--**只改内存 leafId，不写文件**；下一次 append 自动在新点长出子树

即：`/tree` 是**原地切换 leaf 指针**，新旧分支共存于同一文件，树通过 `parentId` 自然分叉。

### 6. /fork vs /clone（都新建会话文件）

两者都走 `runtimeHost.fork(entryId, options)`，区别在参数：

| 操作 | position | 断点 | 行为 |
|---|---|---|---|
| `/fork` | `"before"` | 选中 user 消息**之前** | `targetLeafId = selectedEntry.parentId`，把 user 文本带回编辑器；相当于"重写这条 user 提问" |
| `/clone` | `"at"` | 当前 leaf **完整复制** | `targetLeafId = selectedEntry.id`，不限制类型，不取文本 |

**fork 落盘逻辑**：`SessionManager.open(currentSessionFile)` 重开当前文件，再 `createBranchedSession(targetLeafId)` --**新建一个 jsonl 文件**，只包含从根到 `targetLeafId` 的路径（过滤掉 LabelEntry 后重新链接），header 的 `parentSession` 指向原文件。

> 三态对比：`/tree` = 原地分支（同文件，改 leafId）；`/fork` = 新建文件，从 user 消息之前断开；`/clone` = 新建文件，从当前 leaf 完整复制。

### 7. 写入时机

**实时追加，非批量**。每条 entry 在 `_appendEntry` 立即 `_persist`。树结构不被破坏的保证：
- 文件 append-only，永不原地改 entry（`_rewriteFile` 仅在 migration 时整体重写）
- 新 entry 的 `parentId = append 时刻的 leafId`，即便后来 leafId 变了，旧父子关系仍不变，分支永久保留
- `branch()` 只改内存 leafId 不写文件；底层 `JsonlSessionStorage` 则写一条 `LeafEntry` 持久化叶切换（重启可恢复）

### 8. CLI 选项定位会话

`createSessionManager`（[main.ts:264-355](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/main.ts#L264-L355)）优先级：`--no-session` -> inMemory；`--fork <arg>` -> `forkFrom`；`--session <arg>` -> `resolveSessionPath`（路径则 open，否则在 `list(cwd)` 找 `id === arg` 或 `id.startsWith(arg)` 前缀匹配，再 `listAll` 全局找）；`--resume` -> TUI 选择；`--continue` -> `continueRecent`（按 mtime 取最新）；`--session-id <id>` -> 精确匹配。**ID 前缀匹配**是关键：用户只需输入 uuidv7 前几位即可定位。

---

## 三、上下文压缩的具体实现

### 0. 架构分层（重要前提）

- **harness 层**（[packages/agent/src/harness/compaction/](https://github.com/earendil-works/pi/blob/main/packages/agent/src/harness/compaction/compaction.ts)）：只提供纯算法 + 手动 `compact()` API。导出 `prepareCompaction` / `findCutPoint` / `compact` / `shouldCompact` / `estimateContextTokens` 等纯函数。
- **coding-agent 层**（[agent-session.ts](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/agent-session.ts)）：实际产品里自动触发（overflow 恢复 + 阈值主动压缩）的逻辑。

> **harness 不自己触发自动压缩**，只暴露能力和手动入口；自动触发是上层 coding-agent 的职责。

### 1. 压缩算法：哪些压缩、哪些保留、分界点

核心入口 `prepareCompaction`（[compaction.ts:640-713](https://github.com/earendil-works/pi/blob/main/packages/agent/src/harness/compaction/compaction.ts#L640-L713)）：

1. **确定边界起点**：从后往前找最近一次 `compaction` entry，`boundaryStart = prevCompaction.firstKeptEntryId`，把上次 summary 作为 `previousSummary` 做"增量更新"--每次只处理自上次压缩以来的新增消息
2. **找切点** `findCutPoint`（[compaction.ts:396-444](https://github.com/earendil-works/pi/blob/main/packages/agent/src/harness/compaction/compaction.ts#L396-L444)）--**按 token 数，不是按条数**：
   ```typescript
   for (let i = endIndex - 1; i >= startIndex; i--) {
       accumulatedTokens += estimateTokens(entry.message);
       if (accumulatedTokens >= keepRecentTokens) {   // 从后向前累加，达到 keepRecentTokens 停
           // 对齐到该位置之后第一个合法切点
           break;
       }
   }
   ```
   合法切点由 `findValidCutPoints` 定义：`user`/`assistant`/`bashExecution`/`custom`/`branchSummary`/`compactionSummary` 消息，以及 `branch_summary`/`custom_message` entry；**`toolResult` 不是合法切点**（不能把 tool result 和它的 tool call 分开）。
3. **划分三段**：`messagesToSummarize`（被摘要）、`turnPrefixMessages`（切点落在 turn 中间时的前缀）、`retainedTail`（保留的近期消息）

**切点落在 turn 中间**（非 user 消息）时标记 `isSplitTurn`，turn 前缀单独摘要成 "Turn Context" 拼进 summary。

**保留量**：`DEFAULT_COMPACTION_SETTINGS` `keepRecentTokens: 20000`（保留约 2 万 token 近期消息）。

### 2. 摘要怎么生成（调 LLM）

核心 `generateSummaryWithUsage`（[compaction.ts:551-615](https://github.com/earendil-works/pi/blob/main/packages/agent/src/harness/compaction/compaction.ts#L551-L615)），通过 `completeSimpleWithRetries` -> `models.completeSimple`，是**独立请求**（`cacheRetention: "none"`、新 `sessionId`，不写缓存）。

**System prompt**（`SUMMARIZATION_SYSTEM_PROMPT`）：要求只输出结构化摘要，不继续对话。

**User prompt**：`<conversation>序列化的被压缩消息</conversation>` + 可选 `<previous-summary>`（增量更新时）+ `SUMMARIZATION_PROMPT`（首次）或 `UPDATE_SUMMARIZATION_PROMPT`（增量，PRESERVE+ADD+UPDATE）。

- **摘要输入** = `messagesToSummarize` 经 `convertToLlm` + `serializeConversation` 序列化成纯文本；tool result 截断到 2000 字符
- **输出结构**：`## Goal / ## Constraints & Preferences / ## Progress(Done/In Progress/Blocked) / ## Key Decisions / ## Next Steps / ## Critical Context`
- **追加文件元数据**：`extractFileOperations` 从被压缩消息里的 read/write/edit tool call 提取 `readFiles`/`modifiedFiles`，合并上次 compaction 的文件列表（保证文件记忆跨压缩累积），拼成 `<read-files>`/`<modified-files>` 块

**分裂 turn 特殊处理**：`isSplitTurn && turnPrefixMessages.length > 0` 时做**两次** LLM 调用（历史 + turn 前缀），拼成 `{historyText}\n\n---\n\n**Turn Context (split turn):**\n{turnPrefixResult}`。

**存成什么**：摘要文本存进 `CompactionEntry.summary`；构建上下文时转成 `CompactionSummaryMessage`（role `compactionSummary`），再由 `convertToLlm` 包成 user 消息加前缀：`The conversation history before this point was compacted into the following summary:\n<summary>...</summary>`。

### 3. 压缩前后消息数组变化

```
Before: [msg₁, msg₂, ..., msg_K, msg_{K+1}, ..., msg_N]
         \___ 被压缩 ___/  \____ 保留 tail ____/

After:  [CompactionSummaryMessage(summary), msg_K, ..., msg_N]
```

被压缩的前缀被替换成**一条** `CompactionSummaryMessage`，从切点开始的近期消息原样保留。

> **被压缩的消息并没有从 JSONL 删除**。`appendCompaction` 只追加一个 `CompactionEntry` 作为新 leaf，原消息仍在树里。重建上下文时由 `buildContextItems` 决定哪些进 context（[session-manager.ts:418-454](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/session-manager.ts#L418-L454)）。

### 4. token 估算与触发阈值

**单消息估算** `estimateTokens`：保守启发式 `Math.ceil(chars / 4)`，图片按 4800 字符计。

**整体上下文估算** `estimateContextTokens`（[compaction.ts:232-260](https://github.com/earendil-works/pi/blob/main/packages/agent/src/harness/compaction/compaction.ts#L232-L260)）：**优先用 provider 真实 usage**，不纯靠字符估算--找最后一条有 usage 的 assistant 消息，其后的消息才用 `estimateTokens` 估算。

**触发阈值** `shouldCompact`（[compaction.ts:263-266](https://github.com/earendil-works/pi/blob/main/packages/agent/src/harness/compaction/compaction.ts#L263-L266)）：

```typescript
return contextTokens > contextWindow - settings.reserveTokens;
```

**默认阈值**：`reserveTokens: 16384`（约 1.6 万缓冲）、`keepRecentTokens: 20000`、`enabled: true`。例：200k 窗口约在 183k 触发，128k 窗口约在 111k 触发。

### 5. 自动触发的时机（在 coding-agent 层）

自动触发全部在 [agent-session.ts](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/agent-session.ts) 的 `_checkCompaction`（L1953-2042），被调用于两处：**agent_end 之后**（L1096）和 **prompt 提交之前**（L1199-1202）。

**情况 A：上下文溢出恢复（overflow）**（L1979-2011）：
```typescript
if (sameModel && isContextOverflow(assistantMessage, contextWindow)) {
    const willRetry = assistantMessage.stopReason !== "stop";
    if (!willRetry) return await this._runAutoCompaction("overflow", false);  // 成功但超窗，压缩不重试
    if (this._overflowRecoveryAttempted) { /* 报错放弃 */ return false; }
    this._overflowRecoveryAttempted = true;
    // 删掉 state.messages 末尾的错误 assistant 消息（仍存 JSONL，但重试时不要它）
    return await this._runAutoCompaction("overflow", willRetry);  // 压缩后重试当前 turn
}
```
`isContextOverflow` 识别三类溢出：errorMessage 匹配 `OVERFLOW_PATTERNS`；`stopReason==="stop"` 但 input+cacheRead > contextWindow（z.ai 静默溢出）；`stopReason==="length"` 且 output===0 且 input 接近满窗（MiMo 截断式）。**只恢复一次**：`_overflowRecoveryAttempted` 标志保证溢出恢复只尝试一次 compact-and-retry。

**情况 B：接近上限主动触发（threshold）**（L2013-2040）：`shouldCompact(contextTokens, contextWindow, settings)` 为 true 时 `_runAutoCompaction("threshold", false)`--**不重试**，压缩完用户手动继续。还会校验"usage 来源是否在最近一次 compaction 之后"，避免压缩刚完用陈旧大 usage 误触发。

### 6. 手动 /compact

`/compact` 或 `/compact <指令>` -> `handleCompactCommand` -> `session.compact(customInstructions)`（reason="manual"）-> `compact(preparation, model, ..., customInstructions, ...)`。

**自定义指令如何影响摘要**：`customInstructions` 一路传到 `generateSummaryWithUsage`，在 prompt 末尾追加 `Additional focus: ${customInstructions}`--**追加不替换**（branch summary 才支持 replaceInstructions，普通 compaction 只追加）。LLM 会在生成结构化摘要时额外关注用户指定方向。

### 7. session_before_compact 与 session_compact hook

| 事件 | 时机 | 能否阻止 | 能否改摘要 |
|---|---|---|---|
| `session_before_compact` | `prepareCompaction` 之后、`compact()` LLM 调用之前 | 能（返回 `{cancel:true}`） | 能（返回 `{compaction: CompactResult}` 完全绕过 LLM，`fromHook=true` 标记存到 entry） |
| `session_compact` | compaction entry 已 append 之后 | 不能 | 不能（entry 已落盘，纯通知） |

### 8. branch-summarization.ts（分支切换摘要，非普通 compaction）

[branch-summarization.ts](https://github.com/earendil-works/pi/blob/main/packages/agent/src/harness/compaction/branch-summarization.ts) 处理**分支切换时的摘要**，和普通 compaction 是两回事。

**触发**：`/tree` 切换到另一个会话节点时（`navigateTree`）。`collectEntriesForBranchSummary` 从 oldLeaf 沿父链走到与 targetPath 的最近公共祖先，收集"被放弃的分支段"。`generateBranchSummary` 用 `BRANCH_SUMMARY_PROMPT` 摘要，存成 `BranchSummaryEntry` 插入目标分支，告诉 LLM "你之前在那个分支探索了什么"。

| 维度 | compaction | branch-summarization |
|---|---|---|
| 目的 | 释放当前路径上下文 | 切分支时保留对旧分支探索的记忆 |
| 摘要对象 | 当前路径上的旧消息 | 被切走的那个分支段 |
| 触发 | `/compact` / 阈值 / 溢出 | `navigateTree`（/tree 切分支） |
| entry 类型 | `compaction` | `branch_summary` |
| 上下文效果 | 旧消息被 summary 替换 | summary 作为额外上下文插入，目标分支内容不受影响 |
| 支持 replaceInstructions | 否（只追加） | 是 |

### 9. 压缩与 JSONL 历史的关系；/tree 回访看到什么

**JSONL 是完整、不可变的树**。被"压缩掉"的消息仍在 JSONL 里，只是不再出现在**当前活动路径**上。活动路径由 `getPathToRootOrCompaction` 确定：从 leaf 沿父链向上，遇到 compaction entry 就记录 `firstKeptEntryId` 作为停止点。

**/tree 回访看到的是压缩前还是压缩后？取决于导航到哪个节点**：
- 导航到 compaction **之后**的节点：路径遇到 compaction 停在那里 -> 看到**压缩后**视图（summary + retained tail）
- 导航到 compaction **之前**的祖先节点：从该节点向上不经过 compaction -> 看到**压缩前**的原始消息

所以 JSONL 保留全部历史，`/tree` 可回访压缩前任意节点；只是默认 leaf 是 compaction 之后的新链。

---

## 四、系统提示词与 Skill 加载

代码分两层：agent-core 的 harness 层（通用抽象）和 coding-agent 层（实际应用）。**注意：coding-agent 实际使用的是 [Agent 类](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent.ts)（维护 `_state.systemPrompt`），而非 `AgentHarness`**。

### A. 系统提示词

#### A1. 组成与组装顺序

核心函数 [buildSystemPrompt](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/system-prompt.ts)（L28-162）。**默认分支**组装顺序：

1. **身份描述 + Available tools 列表**：固定文案 "You are an expert coding assistant operating inside pi..." + `toolsList`
2. **Guidelines**：动态生成--根据可用工具（如仅有 bash 时加 "Use bash for file operations"）+ 调用方传入的 `promptGuidelines` + 固定 "Be concise" / "Show file paths clearly"
3. **Pi 文档路径说明**：`getReadmePath()`/`getDocsPath()`/`getExamplesPath()` 绝对路径 + "何时该读哪个 docs" 映射表
4. **APPEND_SYSTEM.md 追加内容**
5. **`<project_context>` 块**：遍历 `contextFiles`，每个包成 `<project_instructions path="...">content</project_instructions>`
6. **`<available_skills>` 块**：`formatSkillsForPrompt(skills)` 输出
7. **当前工作目录**：`Current working directory: ${cwd}`

**customPrompt 分支**（有 SYSTEM.md）：用 `customPrompt` **整段替换**第 1-3 步的默认文案，但仍追加 append、contextFiles、skills、cwd。

#### A2. AGENTS.md / CLAUDE.md 加载逻辑

核心 [resource-loader.ts](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/resource-loader.ts)：

- **单目录查找** `loadContextFileFromDir`：按 `["AGENTS.md", "AGENTS.MD", "CLAUDE.md", "CLAUDE.MD"]` 顺序找，取第一个存在的
- **全链路查找** `loadProjectContextFiles`（L88-123）：
  1. 先加载**全局** `~/.pi/agent/` 下的 context file
  2. 从 `cwd` 开始**逐层向上**（`dirname` 循环），每层找 context file，`unshift`（祖先在前、当前在后）
  3. `seenPaths` 去重
  4. 最终拼接顺序：**全局 -> 最远祖先 -> ... -> 当前目录**

优先级靠**拼接顺序**实现（当前目录在后，更具体、覆盖前者）。

#### A3. SYSTEM.md 替换 与 APPEND_SYSTEM.md 追加

- `discoverSystemPromptFile`：优先项目 `<cwd>/.pi/SYSTEM.md`（需 `isProjectTrusted()`），其次全局 `~/.pi/agent/SYSTEM.md`
- `discoverAppendSystemPromptFile`：同上逻辑
- **替换语义**：`customPrompt` 存在时**整段替换**默认的"身份+工具+guidelines+文档"文案，但 contextFiles、skills、cwd 仍会拼接--所以 SYSTEM.md 是"替换基础人设，保留项目上下文"

#### A4. 注入时机与机制

**coding-agent 的每个 turn 流程**（[agent-session.ts](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/agent-session.ts)）：
1. `_rebuildSystemPrompt(toolNames)`（L1021-1055）：从 resourceLoader 取 systemPrompt/appendSystemPrompt/skills/contextFiles，调 `buildSystemPrompt` 得到 `_baseSystemPrompt`。在初始化、工具变更（L939）、资源重载（L2275）时调用
2. 每次 prompt 前（L1224-1253）：emit `before_agent_start` 给扩展，扩展可返回新 systemPrompt -> 存为 `_systemPromptOverride` 并赋给 `this.agent.state.systemPrompt`；否则重置为 `_baseSystemPrompt`
3. Agent 类在 `createContextSnapshot()` 把它发给 LLM

> **结论**：系统提示词**每个 turn 都会重新设置**（base 在资源/工具变化时重建，override 每个 turn 前由扩展决定），不是构造一次永久不变。

#### A5. 除 context 文件外还拼了什么

工具列表（toolSnippets）、动态 guidelines、Pi 文档路径、skills 列表、cwd。**`formatSkillsForPrompt`**（[skills.ts:335-361](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/skills.ts#L335-L361)）生成 `<available_skills>` XML 块，每个 skill 含 `<name>`/`<description>`/`<location>`，**只放元数据不放 content**，过滤掉 `disableModelInvocation=true` 的 skill，并加指示语："Use the read tool to load a skill's file when the task matches its description."

#### A6. before_agent_start hook 能改 systemPrompt

**能。** `emitBeforeAgentStart` 把当前 `_baseSystemPrompt` 传给所有扩展 handler，handler 返回 `result.systemPrompt` -> 写入 `_systemPromptOverride` 和 `this.agent.state.systemPrompt`。下一 turn 若无覆盖则自动恢复 base。

### B. Skill 加载

#### B1. 数据结构（遵循 Agent Skills 标准）

**coding-agent 层 `Skill`**（[skills.ts:74-81](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/skills.ts#L74-L81)）：`name`、`description`、`filePath`、`baseDir`、`sourceInfo`、`disableModelInvocation?`--**没有 `content` 字段**（只存元数据，content 用时现读文件）。

**frontmatter**（`SkillFrontmatter`）：`name?`、`description?`、`disable-model-invocation?`。

**遵循 Agent Skills 标准**（agentskills.io）意味着：
- 文件名 `SKILL.md`，YAML frontmatter（`---` 分隔）
- `name` 必须小写 `a-z0-9-`，最长 64；默认取**父目录名**
- `description` 必填，最长 1024；缺失则该 skill 被跳过
- system prompt 用 `<available_skills>` XML 块暴露

#### B2. 发现路径与逻辑

核心 `loadSkills`（[skills.ts:387-487](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/skills.ts#L387-L487)）。路径来源：
1. **全局**：`~/.pi/agent/skills/`（source `"user"`）
2. **项目**：`<cwd>/.pi/skills/`（source `"project"`）
3. **CLI `--skill`** 路径（source `user`/`project`/`path`）
4. 扩展提供的 skill 路径
5. settings/package-manager 解析出的资源路径

**目录扫描** `loadSkillsFromDirInternal`（L173-275）：目录有 `SKILL.md` -> 当作 skill 根，不再递归；否则递归子目录找；根目录的直接 `.md` 文件也可作 skill；遵守 `.gitignore`/`.ignore`/`.fdignore`；跳过 `.` 开头和 `node_modules`；**name 冲突**先到先得，后到者记 collision diagnostic。

#### B3. 按需加载 `/skill:name`

核心 `_expandSkillCommand`（[agent-session.ts:1301-1325](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/agent-session.ts#L1301-L1325)）：

```typescript
private _expandSkillCommand(text: string): string {
    if (!text.startsWith("/skill:")) return text;
    const skillName = ...;
    const skill = this.resourceLoader.getSkills().skills.find((s) => s.name === skillName);
    if (!skill) return text;                          // 未知 skill 原样透传
    const content = readFileSync(skill.filePath, "utf-8");
    const body = stripFrontmatter(content).trim();
    const skillBlock = `<skill name="${skill.name}" location="${skill.filePath}">\nReferences are relative to ${skill.baseDir}.\n\n${body}\n</skill>`;
    return args ? `${skillBlock}\n\n${args}` : skillBlock;
}
```

- **触发**：在 prompt 文本展开阶段（steer/followUp 也会展开）
- **注入位置**：**作为 user message**（不是 system prompt），展开后整段文本作为用户输入发给 agent
- **格式**：`<skill name=... location=...>` XML 包裹完整正文（去掉 frontmatter），后接用户额外指令 `args`

#### B4. 自动加载（LLM 驱动，无代码匹配）

> ⚠️ **代码层面没有基于 description 的自动激活逻辑**。自动加载是**模型驱动**的：

1. system prompt 里 `<available_skills>` 块列出所有 skill 的 name/description/location
2. 指示语告诉 LLM："Use the read tool to load a skill's file when the task matches its description."
3. LLM 自己判断当前任务是否匹配某 skill 的 description，若匹配则调用 `read` 工具读 `SKILL.md` 完整内容（进入 tool result，进入上下文）

`disableModelInvocation=true` 的 skill **不出现**在 `<available_skills>` 列表里，LLM 看不到，只能通过 `/skill:name` 显式调用。

#### B5. Skill content 进入 LLM 上下文的时机

- **元数据**（name/description/location）：一直在 system prompt 里（每个 turn 都在，因为 `_rebuildSystemPrompt` 把 skills 拼进去）
- **完整 content**：**只在触发时进入**，两种触发方式：
  1. 显式 `/skill:name` -> `_expandSkillCommand` 读文件 -> 作为 user message 注入
  2. LLM 自动 -> 用 `read` 工具读 SKILL.md -> 作为 tool result 进入上下文

> 这样设计是为了控制上下文体积：几十个 skill 的元数据很省 token，完整正文按需加载。

#### B6. `--skill <path>` CLI 选项

`--skill` 收集到 `result.skills`（可多次指定）-> `DefaultResourceLoaderOptions.additionalSkillPaths` -> `reload()` 把 `cliEnabledSkills` 与默认路径合并为 `skillPaths` -> `updateSkillsFromPaths` -> `loadSkills({skillPaths, includeDefaults: false})`。`--no-skills`/`-ns` 时只加载 CLI 显式 `--skill` 路径，跳过默认目录扫描。

---

## 五、一句话回顾四个问题

1. **内置工具**：实际用 coding-agent 版（`ToolDefinition` -> `AgentTool`），7 个工具各有 schema + execute；默认只激活 read/bash/edit/write，grep/find/ls 按需开启；edit 有 prepareArguments 兼容 + fuzzy 匹配 + file-mutation-queue 串行化；bash 有 100ms 节流推送 + PI_* 环境变量注入 + killProcessTree；grep 用 rg、find 用 fd、ls 用纯 fs；统一 throw 错误模式，"无结果"不是错误。
2. **会话管理**：JSONL append-only，首行 header + 10 种 entry type（message 只是其一）；`id`/`parentId` 隐式树，`leafId` 是当前叶；`/tree` 原地分支（改 leafId 不写文件），`/fork`/`/clone` 新建文件（before/at 两种断点）；延迟到首条 assistant 消息才落盘；路径按 cwd 编码 `~/.pi/agent/sessions/--cwd--/`。
3. **上下文压缩**：算法在 harness 层（纯函数），自动触发在 coding-agent 层；切点按 token 不按条数（保留约 2 万 token，toolResult 不是合法切点）；摘要调 LLM 生成结构化 markdown + 文件操作元数据；被压缩消息不删仍在 JSONL，`/tree` 可回访；overflow 压缩后重试（只一次），threshold 压缩不重试；`session_before_compact` hook 可阻止或替换摘要。
4. **系统提示词与 Skill**：系统提示词由 7 部分组装（身份+工具+guidelines+文档+append+context+skills+cwd），SYSTEM.md 整段替换基础人设、APPEND_SYSTEM.md 追加，AGENTS.md/CLAUDE.md 从全局+祖先目录向上拼接，**每个 turn 重新设置**，before_agent_start hook 可覆盖；skill 遵循 Agent Skills 标准（SKILL.md frontmatter），元数据一直在 system prompt，**自动加载是 LLM 驱动**（read 工具读 SKILL.md）非代码匹配，`/skill:name` 显式调用作为 user message 注入。
