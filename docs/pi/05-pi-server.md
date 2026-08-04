# pi-server - 实验性服务器包

> 包路径：`packages/server` ｜ 包名：`@earendil-works/pi-server` ｜ 依赖：`pi-coding-agent` ｜ 可执行文件：`server`

## 一、定位

**实验性**包，处于活跃开发中，**API、CLI、行为均不稳定**，可能随时变更或移除。

它在 `pi-coding-agent` 之上提供**服务器形态**的 Pi：把 agent 会话托管在长驻进程里，供多客户端/多会话/远程集成使用。与 `coding-agent` 的 RPC 模式（单进程 stdin/stdout JSONL）不同，server 面向的是更高阶的进程托管与并发会话场景。

## 二、源码结构

```
packages/server/src/
├── cli.ts          # CLI 入口（bin: server -> dist/cli.js）
├── index.ts        # 包主入口
├── serve.ts        # 启动服务器
├── handler.ts      # 请求处理
├── supervisor.ts   # 进程/会话监督
├── rpc-process.ts  # RPC 进程管理（与 coding-agent RPC 模式对接）
├── radius.ts       # （可能是会话/资源半径相关）
├── storage.ts      # 存储
├── config.ts       # 配置
├── types.ts        # 类型
└── ipc/            # 进程间通信
```

## 三、CLI

```bash
server --help
```

> 因处于实验阶段，README 极简，仅指向 `--help`。具体子命令和行为以源码和 `--help` 输出为准。

## 四、在项目中的位置

- 是**最上层消费者**之一（另一个是 `evals`）。
- 唯一依赖是 `pi-coding-agent`，通过它复用全部 agent 能力。
- 与 `coding-agent` 的 RPC 模式互补：
  - **RPC 模式**：单次进程、stdin/stdout、适合嵌入式集成。
  - **server**：长驻、监督多 RPC 进程、适合多会话/多客户端的服务化部署。

## 五、学习建议

由于该包实验性很强且文档稀少，阅读策略：
1. 先读 `cli.ts` 看命令入口和可用参数。
2. 读 `serve.ts` 理解服务器启动流程。
3. 读 `supervisor.ts` + `rpc-process.ts` 理解如何监督和管理多个 agent 子进程。
4. 读 `ipc/` 理解进程间通信协议。

不建议基于此包构建稳定生产系统，除非接受其 API 可能随时变更的风险。
