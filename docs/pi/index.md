# Pi 源码学习文档

> 基于 `pi-main` 仓库（monorepo，包名前缀 `@earendil-works/`），版本 0.82.1

## 一、项目定位

Pi 是一个 **agent harness（智能体框架）** 项目，核心产物是一个可自我扩展的编码 agent（coding agent）。

官方一句话：*Adapt pi to your workflows, not the other way around, without having to fork and modify pi internals.*（让 pi 适配你的工作流，而不是反过来，且无需 fork 修改 pi 内部。）

Pi 的设计哲学是**核心极简 + 极致可扩展**：sub-agents、plan mode、权限弹窗、MCP、内置 to-do 等特性都不内置，而是通过 Extensions 体系让用户自行构建或安装第三方 Pi Package。

## 二、Monorepo 结构

`packages/` 下共 7 个目录、8 个包（storage 是目录，内含 sqlite-node 子包）：

| 目录 | 包名 | 作用 | 是否发布 |
|------|------|------|----------|
| `packages/ai` | `@earendil-works/pi-ai` | 统一多提供商 LLM API | 是 |
| `packages/agent` | `@earendil-works/pi-agent-core` | 有状态 agent 运行时（工具执行 + 事件流） | 是 |
| `packages/coding-agent` | `@earendil-works/pi-coding-agent` | 交互式编码 agent CLI（`pi` 命令） | 是 |
| `packages/tui` | `@earendil-works/pi-tui` | 终端 UI 库（差分渲染） | 是 |
| `packages/server` | `@earendil-works/pi-server` | 实验性服务器包 | 是（实验性） |
| `packages/evals` | `@earendil-works/pi-evals` | 行为评估 | 否（private） |
| `packages/storage/sqlite-node` | `@earendil-works/pi-storage-sqlite-node` | SQLite 会话存储后端 | 是 |

## 三、包依赖关系与构建顺序

构建顺序（来自根 `package.json` 的 `build` 脚本）：

```
tui → ai → agent → storage/sqlite-node → coding-agent → server
```

依赖层次（下层依赖上层）：

```
┌─────────────────────────────────────────────┐
│  server    evals      coding-agent          │  ← 应用层
│             │              │                │
│             └──────────────┤                │
│                            ▼                │
│                       agent (pi-agent-core) │  ← 运行时层
│                            │                │
│              ┌─────────────┤                │
│              ▼             ▼                │
│    storage/sqlite-node    ai (pi-ai)        │  ← 基础设施层
│                            │                │
│                            ▼                │
│                    tui (pi-tui)             │  ← 渲染层（无内部依赖）
└─────────────────────────────────────────────┘
```

- `tui` 是最底层，不依赖任何内部包。
- `ai` 依赖 `tui`（无）实际只依赖外部 SDK；它是 LLM 通信基础。
- `agent` 依赖 `ai`（agent 调 LLM 必须经过 ai）。
- `storage/sqlite-node` 依赖 `ai` + `agent`（为 agent 会话提供持久化）。
- `coding-agent` 依赖 `ai` + `agent` + `tui`，是面向用户的成品。
- `server` 依赖 `coding-agent`，在其上提供 RPC/进程托管。
- `evals` 依赖 `coding-agent`，驱动真实会话做评估。

## 四、分层心智模型

理解 Pi 最重要的一句话：**从下往上，每一层只做一件事，并向上暴露稳定接口。**

| 层 | 包 | 解决的问题 | 关键抽象 |
|----|----|-----------|---------|
| LLM 通信 | `pi-ai` | 怎么用统一接口调几十家 LLM？ | `Models` 集合 + `Provider` 工厂 + API 实现 |
| Agent 循环 | `pi-agent-core` | 怎么让 LLM 反复调工具、维护状态、发事件？ | `Agent` 类 + `agentLoop` + `AgentMessage` |
| 编码能力 | `pi-coding-agent` | 怎么做成一个能读写文件、跑命令的编码助手？ | 内置工具 + 会话管理 + 扩展体系 |
| 终端渲染 | `pi-tui` | 怎么在终端画出无闪烁的交互界面？ | 差分渲染 + 组件树 + Overlay |

`server` 和 `evals` 是 `coding-agent` 的上层消费者，`storage/sqlite-node` 是 `agent` 的可选持久化后端。

## 五、学习路径建议

1. **先读 [01-pi-ai.md](01-pi-ai.md)**：理解 Provider / Models / Context / 流式事件，这是整个项目与 LLM 打交道的地基。
2. **再读 [02-pi-agent-core.md](02-pi-agent-core.md)**：理解 Agent 循环、AgentMessage 与 LLM Message 的桥接、工具执行、事件流。这是 coding-agent 的引擎。
3. **然后读 [03-pi-coding-agent.md](03-pi-coding-agent.md)**：理解成品 CLI 的四种模式、内置工具、会话树、扩展体系。
4. **按需读 [04-pi-tui.md](04-pi-tui.md)**：终端渲染原理，做界面定制时必读。
5. **[05-pi-server.md](05-pi-server.md) / [06-pi-evals.md](06-pi-evals.md) / [07-pi-storage-sqlite-node.md](07-pi-storage-sqlite-node.md)**：上层消费者与存储后端，按兴趣阅读。

## 六、源码实现深挖（deep-dive/）

01-07 是**高层概览**（“是什么 / 怎么用”，面向使用者）。若要理解“内部具体怎么实现”（面向源码阅读者），读 `deep-dive/` 子目录下的源码级笔记：

| 笔记 | 主题 | 补充对象 |
|------|------|----------|
| [deep-dive/01-provider-stream-events.md](deep-dive/01-provider-stream-events.md) | Provider 抽象 / 协议适配 / 流式分发 / 事件系统 | 01-pi-ai + 02-pi-agent-core |
| [deep-dive/02-agent-message-loop-steering.md](deep-dive/02-agent-message-loop-steering.md) | AgentMessage vs LLM Message / 两层 API 与 Agent·agentLoop 关系 / Steering-Followup 实现 | 02-pi-agent-core |
| [deep-dive/03-coding-agent-internals.md](deep-dive/03-coding-agent-internals.md) | 内置工具实现 / 会话管理（JSONL 树 + /tree /fork /clone）/ 上下文压缩 / 系统提示词与 Skill 加载 | 03-pi-coding-agent |

> deep-dive 笔记带具体文件路径与行号引用（GitHub 链接可点击跳转源码），与高层概览互补、不重复。

## 七、快速验证命令（来自仓库根）

```bash
npm install --ignore-scripts   # 安装依赖（不跑生命周期脚本，安全考虑）
npm run build                  # 构建所有包
npm run check                  # Lint + 类型检查
./test.sh                      # 跑测试（无 API key 时跳过 LLM 相关测试）
./pi-test.sh                   # 从源码运行 pi
```

## 八、关键工程约束（来自 AGENTS.md）

- 所有外部直接依赖**精确锁版本**，内部 workspace 包用范围版本。
- 所有包**锁步发版**（lockstep versioning），共享一个版本号。
- 代码用**可擦除 TypeScript 语法**（Node strip-only 模式）：禁用 parameter properties、`enum`、`namespace`、`import =`、`export =`。
- **禁止内联 import**（`await import()`、动态类型导入），只用顶层 import。
- `packages/ai/src/models.generated.ts` 是生成文件，不可手改，要改 `scripts/generate-models.ts`。
