# pi-storage-sqlite-node - SQLite 会话存储后端

> 包路径：`packages/storage/sqlite-node` ｜ 包名：`@earendil-works/pi-storage-sqlite-node` ｜ 依赖：`pi-ai` + `pi-agent-core`

## 一、定位

为 `pi-agent-core` 的会话提供 **Node.js SQLite 持久化后端**。把 agent 会话状态（消息、工具调用、元数据等）存进 SQLite，支持断点续接、历史回放、分支导航。

## 二、为什么独立成包？

核心设计原则（来自 `pi-agent-core` 的 README）：

> SQLite 会话后端和 `node:sqlite` 适配器放在独立包里，这样**核心包不会默认引入运行时内置模块或原生 SQLite 依赖**。后端接受一个运行时特定的 SQLite 工厂，允许未来其他存储后端以独立包形式发布。

好处：
1. `pi-agent-core` 保持纯净，浏览器/其他运行时不被原生 SQLite 拖累。
2. SQLite 工厂由调用方注入，**解耦存储实现与 agent 核心**。
3. 未来可出 `pi-storage-postgres`、`pi-storage-deno-sqlite` 等同形态后端。

## 三、构建特点

```json
"build": "tsgo -p tsconfig.build.json && node ./scripts/prepare-dist.mjs copy-sqlite-migrations"
```

- 用 `tsgo`（TypeScript native preview）编译。
- 构建后跑 `prepare-dist.mjs` 把 SQLite **migrations** 拷进 dist--说明它用迁移管理 schema 演进。

## 四、在项目中的位置

- 位于 `packages/storage/` 目录下（该目录是 workspace 的 `packages/storage/*` 通配根）。
- 构建顺序在 `agent` 之后、`coding-agent` 之前：

  ```
  tui -> ai -> agent -> storage/sqlite-node -> coding-agent -> server
  ```

- `coding-agent` 默认就用它做会话持久化（会话存为 JSONL，但 SQLite 后端提供结构化查询/分支等能力）。
- 既依赖 `pi-ai` 也依赖 `pi-agent-core`（要序列化/反序列化 `AgentMessage`、`Model` 等类型）。

## 五、源码结构

```
packages/storage/sqlite-node/
├── package.json
├── tsconfig.build.json
├── scripts/
│   └── prepare-dist.mjs      # 拷贝 SQLite migrations 到 dist
└── src/
    ├── index.ts              # 主入口，导出后端工厂
    └── ...                   # SQLite 适配器 + 迁移
```

## 六、学习建议

1. 读 `src/index.ts` 看导出的后端工厂签名--它接受一个 SQLite 工厂参数。
2. 看 migrations 目录理解会话 schema（消息表、分支关系、元数据等）。
3. 对比 `pi-agent-core` 的会话接口约定，理解"后端如何被 agent 调用"。
4. 想做自定义存储后端（如 Postgres），以此为模板实现相同契约。
