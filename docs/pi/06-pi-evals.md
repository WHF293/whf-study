# pi-evals - 行为评估

> 包路径：`packages/evals` ｜ 包名：`@earendil-works/pi-evals` ｜ 依赖：`pi-coding-agent` ｜ 私有包（不发布）

## 一、定位

Pi 的**行为评估**包，用 [`vitest-evals`](https://www.npmjs.com/package/vitest-evals) 驱动真实 `createAgentSession` 在临时工作区跑，评估 agent 的实际行为，而非 toy benchmark。

核心产物是 `src/pi-harness.ts`，基于 `vitest-evals/harness` 的 `createHarness` 构建。它启动一个真实 agent 会话，在临时工作区执行任务，最终报告：
- 最后一条 assistant 消息
- 完整 transcript
- token 用量

## 二、运行方式

从仓库根运行，需显式指定 provider 和 model：

```bash
npm run eval -- --provider openai-codex --model gpt-5.4
```

在 Pi 的 Bash 工具内运行时，当前会话会注入 `PI_PROVIDER` 和 `PI_MODEL`，所以直接：

```bash
npm run eval
```

即可。runner **要求两个值都存在，绝不回退到其他模型**。

附加参数转发给 Vitest，例如按测试名过滤：

```bash
npm run eval -- -t "capital of France"
```

## 三、认证

由 Pi 的正常 `ModelRuntime` 解析：
- **订阅型 provider**（如 `openai-codex`）：用用户 Pi 配置里的凭证。
- **API 型 provider**：用标准环境变量，如 `OPENAI_API_KEY`。

## 四、在项目中的位置

- **私有包**（`"private": true`），不发布到 npm。
- 是 `coding-agent` 的上层消费者，唯一依赖就是 `pi-coding-agent` + `vitest-evals`。
- 根 `package.json` 的 `eval` 脚本：`npm run eval --workspace @earendil-works/pi-evals --`。

## 五、学习建议

阅读 `src/pi-harness.ts` 理解：
1. 如何用 `createHarness` 搭建评估 harness。
2. 如何在临时工作区启动 `createAgentSession`。
3. 如何收集 transcript 和 token 用量做行为断言。

这是理解"Pi 如何评估自己"的入口，也是编写自定义 eval 的模板。
