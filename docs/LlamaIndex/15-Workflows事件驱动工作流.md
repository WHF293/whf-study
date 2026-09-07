# 第 15 章：Workflows：事件驱动工作流

> ⚠️ **本章核心功能仅 Python 支持**：`@workflow.step` / `Context` / 检查点恢复 / LlamaDeploy 这一整套 Workflows 体系只在 Python 版（`llama_index.core.workflow`）中完整实现。TS 的 `@llamaindex/workflow` 包确实存在且已公开一套**轻量事件流 API**（`createWorkflow` + `zodEvent`，见 15.8 节），但形态与 Python 完全不同，且没有检查点、并发控制、流程图导出等能力；更复杂的编排 TS 侧常用 LangGraph.js / XState 替代。
>
> [上一章](/LlamaIndex/14-工具与Agent)的 Agent 是"LLM 自己决定下一步调哪个工具"；这一章反过来--**下一步做什么由你的代码说了算**，LLM 只是其中某些环节的执行者。这就是 Workflows：事件驱动的编排层。

## 本章概述

用前端生态类比：**自定义 Event ≈ DOM 事件 / EventTarget，step ≈ addEventListener**。

```text
前端：  el.addEventListener("click", handler)     -- 事件触发 -> 处理器执行
LlamaIndex：@step 装饰的方法监听某类 Event          -- 事件到达 -> step 执行 -> 发新事件
```

- 你定义若干 `Event` 类型（自定义"事件名 + 载荷"）；
- 用 `@workflow.step` 把方法注册成"某类事件的监听器"；
- Workflow 引擎负责事件派发：step 返回什么 Event，就触发监听该 Event 的下一个 step；
- `StartEvent` 是入口事件，`StopEvent` 是终点事件。

对比第 14 章：Agent 是**自治的**（LLM 拿主意），Workflow 是**确定性的**（你拿主意，LLM 干活）。两者不冲突--`AgentWorkflow` 就是把 Agent 跑在 Workflow 这个 runtime 上。

## 15.1 @workflow.step：事件驱动模型

```python
# pip install llama-index
from llama_index.core.workflow import (
    Workflow,
    StartEvent,
    StopEvent,
    Event,
    step,
)

# 自定义事件：继承 Event，属性就是载荷（类比 CustomEvent 的 detail）
class QueryEvent(Event):
    query: str

class AnswerEvent(Event):
    answer: str


class MyRAGFlow(Workflow):
    @step
    async def start(self, ctx: Context, ev: StartEvent) -> QueryEvent:
        # 入口：接收用户输入，"派发"出第一个自定义事件
        return QueryEvent(query=ev.query)

    @step
    async def retrieve(self, ctx: Context, ev: QueryEvent) -> AnswerEvent:
        # 监听 QueryEvent（类比 addEventListener("QueryEvent", ...)）
        answer = f"关于「{ev.query}」检索到的答案……"
        return AnswerEvent(answer=answer)

    @step
    async def finish(self, ctx: Context, ev: AnswerEvent) -> StopEvent:
        # 终点：StopEvent 的 result 就是 workflow.run() 的返回值
        return StopEvent(result=ev.answer)


# 运行
async def main():
    flow = MyRAGFlow(timeout=60, verbose=True)
    result = await flow.run(query="什么是 RAG？")
    print(result)

import asyncio
asyncio.run(main())
```

要点：

- 一个 step 声明监听什么 Event（参数类型）、产出什么 Event（返回类型），引擎据此静态推导出整张事件流转图；
- 返回类型可以写联合（如 `QueryEvent | StopEvent`）表达分支；
- 一个 step 可以监听**多类事件**：`async def h(self, ctx, ev: EventA | EventB)`。

## 15.2 Context：共享状态与并发

`Context` 是整个运行周期的"公共 store"，类比 React 的 Context / 一个请求作用域的状态容器：

```python
from llama_index.core.workflow import Context

class DownloadEvent(Event):
    url: str

class DoneEvent(Event):
    result: str


class ParallelFlow(Workflow):
    @step
    async def start(self, ctx: Context, ev: StartEvent) -> DownloadEvent:
        urls = ["a.com", "b.com", "c.com"]
        await ctx.store.set("num_to_collect", len(urls))  # 写共享状态
        # send_event：主动派发多个同类事件 -> 形成并发分支！
        for url in urls:
            ctx.send_event(DownloadEvent(url=url))
        return None

    @step(num_workers=3)  # 该 step 允许 3 个实例并发执行（默认 1）
    async def download(self, ctx: Context, ev: DownloadEvent) -> DoneEvent:
        await asyncio.sleep(1)  # 模拟 IO
        return DoneEvent(result=f"done: {ev.url}")

    @step
    async def combine(self, ctx: Context, ev: DoneEvent) -> StopEvent | None:
        n = await ctx.store.get("num_to_collect")
        # collect_events：攒齐 n 个 DoneEvent 才继续，否则返回 None 等下一个
        events = ctx.collect_events(ev, [DoneEvent] * n)
        if events is None:
            return None
        return StopEvent(result=", ".join(e.result for e in events))
```

三个并发原语记牢：

- `ctx.send_event(ev)`：手动派发（一次循环里发多个 = 扇出）；
- `ctx.collect_events(ev, [类型列表])`：攒齐指定组合才放行（汇合点）；
- `@step(num_workers=N)`：该 step 的并发度（默认串行）。

另外 `handler = flow.run(...)` 返回的是 handler 而不是结果，`await handler` 拿结果，运行中可以 `await handler.ctx.store.get(...)` 从外面读状态。

## 15.3 绘制流程图：draw_all_possible_flows

Workflow 的流转图是从类型签名推导出来的，可以直接导出成 HTML 可视化（`graphviz` 生成）：

```python
# pip install llama-index-workflow（或随核心包）+ graphviz
from llama_index.core.workflow import draw_all_possible_flows

draw_all_possible_flows(MyRAGFlow, filename="rag_flow.html")
# 还有"只画这次实际执行路径"的版本：
from llama_index.core.workflow import draw_most_recent_execution

handler = MyRAGFlow().run(query="test")
await handler
draw_most_recent_execution(handler, filename="recent.html")
```

"可能路径"vs"实际路径"的区分，类比测试里的静态分析 vs 覆盖率报告--前者帮你看全逻辑，后者帮你定位一次运行到底走了哪条分支。

## 15.4 Workflow 作为 Agent runtime

第 14 章的 `AgentWorkflow` 与 `FunctionAgent` 底层全是本节的 Workflow--Agent 运行时的每个工具调用都是一次事件派发。所以你可以**手写 step 把 Agent 塞进流程**，实现完全定制的多 Agent 流水线：

```python
from llama_index.core.agent.workflow import FunctionAgent
from llama_index.llms.openai import OpenAI

llm = OpenAI(model="gpt-4o-mini")
researcher = FunctionAgent(name="researcher", tools=[...], llm=llm, system_prompt="只查资料")
writer = FunctionAgent(name="writer", llm=llm, system_prompt="只负责写作")


class ReportFlow(Workflow):
    @step
    async def research(self, ctx: Context, ev: StartEvent) -> ResearchDone:
        result = await researcher.run(user_msg=ev.topic)
        return ResearchDone(material=str(result))

    @step
    async def write(self, ctx: Context, ev: ResearchDone) -> StopEvent:
        report = await writer.run(user_msg=f"根据素材写报告：{ev.material}")
        return StopEvent(result=str(report))
```

每个环节还能插入人类审批（human-in-the-loop）：`agent.run()` 返回 handler 后 `async for event in handler.stream_events()` 监听 `InputRequiredEvent`，用 `handler.ctx.send_event(...)` 把人的决定送回去。

## 15.5 检查点与恢复：WorkflowCheckpointer

长流程跑一半崩了不想从头再来？`WorkflowCheckpointer` 会在每个 step 边界自动存档：

```python
# pip install llama-index-workflow
from llama_index.core.workflow.checkpointer import WorkflowCheckpointer

ckptr = WorkflowCheckpointer(workflow=ParallelFlow())

handler = ckptr.run(query="...")   # 正常跑，边界处自动存 checkpoint
await handler

# 从某个历史检查点续跑（而不是从头）
some_run_id = list(ckptr.checkpoints.keys())[0]
ckpt = ckptr.checkpoints[some_run_id][0]
handler = ckptr.run_from(ckpt)
await handler
```

类比前端的"表单草稿自动保存"：每答完一题存一版，刷新页面能从最近一版继续。生产上长任务（多 Agent 报告生成、批量文档处理）强烈建议开启。

## 15.6 超时与重试

```python
from llama_index.core.workflow.retry_policy import LinearDelayRetryPolicy

class RobustFlow(Workflow):
    @step(timeout=30)  # 单个 step 超时 30 秒
    async def call_llm(self, ctx: Context, ev: SomeEvent) -> NextEvent:
        ...

# 全局兜底：整个 workflow 超时 + 失败 step 的重试策略
flow = RobustFlow(
    timeout=300,
    retry_policy=LinearDelayRetryPolicy(delay=2, maximum_retries=3),
)
```

LLM API 偶发限流/超时是常态，重试策略建议默认配上（类比 axios-retry 之于 HTTP 客户端）。

## 15.7 对比 LangGraph：事件驱动 vs 节点边

如果你看过本仓库的 [LangChain.js 笔记](/langchainjs/) 和 [LangGraph 笔记](/langgraph/)，会发现两者定位高度重叠，但抽象哲学不同：

| | LlamaIndex Workflows | LangGraph |
|---|---|---|
| 基本单位 | **事件**（Event）+ 监听器（step） | **节点**（Node）+ **边**（Edge） |
| 流转方式 | step 按返回的事件类型触发下游 | 显式连边 / 条件边函数 |
| 心智模型 | DOM 事件 / 发布订阅 | 状态机 / 数据流图 |
| 类型安全 | 靠事件类型签名推导 | 靠 State 与边的定义 |
| 检查点 | WorkflowCheckpointer | Checkpointer（saver 体系） |

事件驱动的好处是**松耦合**：新增一个"监听 X 事件"的 step 不用改任何现有代码，就像前端加一个 `addEventListener`；代价是流转关系藏在类型签名里，没有 LangGraph 那样一眼看穿整张图直观（所以 15.3 的流程图工具很重要）。

## 15.8 TS 替代方案

> ⚠️ **仅 Python 支持（完整体系）**：`@workflow.step`、`Context`、`num_workers`、`draw_all_possible_flows`、`WorkflowCheckpointer`、`retry_policy` 均无 TS 对应实现。

TS 的 `@llamaindex/workflow` 包目前公开的是一套**较新的轻量事件流 API**：`createWorkflow()` + `zodEvent()` 定义事件 + `workflow.handle()` 注册处理器，运行时手动 `sendEvent` 起流、消费 `stream`：

```typescript
// npm i @llamaindex/workflow llamaindex zod
import {
  createWorkflow,
  zodEvent,
  handler,
} from "@llamaindex/workflow";
import { z } from "zod";

// 事件 = zod schema（校验即类型）
const queryEvent = zodEvent(z.object({ query: z.string() }));
const answerEvent = zodEvent(z.object({ answer: z.string() }));

const flow = createWorkflow();

// 注册"监听器"：收到 queryEvent -> 返回 answerEvent
flow.handle(
  [queryEvent],
  handler(({ data }) => {
    return answerEvent.with({ answer: `关于「${data.query}」的答案……` });
  }),
);

async function main() {
  const { stream, sendEvent } = flow.createContext();
  sendEvent(queryEvent.with({ query: "什么是 RAG？" })); // 起点

  for await (const event of stream) {
    if (answerEvent.include(event)) {
      console.log(event.data.answer); // 终点
      break;
    }
  }
}
```

它与 Python 版的差距要心里有数：没有 `Context` 共享 store（可用 `createStatefulMiddleware` 做状态中间件）、没有 `collect_events`/`num_workers` 这类并发原语、没有检查点恢复与流程图导出。更重的编排需求，TS 社区一般直接用 **LangGraph.js**（图模型，见[langgraph 笔记](/langgraph/00-目录索引)）或 **XState**（状态机老牌选手）。

## 15.9 LlamaDeploy：把 Workflow 部署成服务

> ⚠️ **仅 Python 支持**：LlamaDeploy（`pip install llama-deploy`）没有 TS 版本。

Workflow 写好后，LlamaDeploy 可以把它包装成一个**消息队列驱动的服务**：部署 core（任务队列 + API server），把 workflow 注册进去，外部应用（甚至另一个语言的 HTTP 客户端）投递任务、消费结果。类比把一个函数部署成消息队列 worker：解耦、可横向扩容、天然支持长任务异步。这是 LlamaIndex 版"Agent 生产线"上生产的关键一环，TS 项目只能另选部署方案（如自建 HTTP 服务 + 任务队列）。

## 常见陷阱与最佳实践

1. **忘记 `StopEvent`**。没有任何 step 返回 `StopEvent`，流程会一直等到 `timeout` 然后报错。分支多的流程尤其要检查每条路径都有终点。
2. **step 里做重活不 await**。Workflow 是 asyncio 体系，同步阻塞调用（requests、time.sleep）会卡死整个事件循环，换 `aiohttp` / `asyncio.sleep`。
3. **并发分支忘了汇合逻辑**。`send_event` 发了 N 个事件，接收端要用 `collect_events` 攒齐；只写普通 `@step` 会导致"每来一个事件就跑一遍下游"。
4. **把 Workflow 当 Agent 用（或反过来）**。流程确定、环节可控用 Workflow；需要 LLM 自主决策用 Agent/AgentWorkflow。别在 Workflow 里写巨型 if/else 模拟工具选择--那是在重新发明第 14 章。
5. **事件载荷塞大对象**。Event 会经过序列化（尤其开 checkpoint 时），大文本/二进制放 `ctx.store`，事件里只放引用。
6. **调试先开 `verbose=True`**，配合 `draw_most_recent_execution` 看实际路径，比盲猜快十倍。
7. **生产必配超时 + 重试**。`Workflow(timeout=...)` 与 `retry_policy` 是你的 axios-retry，别裸奔。

## 速查表

| 需求 | Python | TS |
|---|---|---|
| 定义事件 | `class MyEvent(Event)` | `zodEvent(z.object({...}))` |
| 注册处理步骤 | `@step` 装饰 async 方法 | `flow.handle([event], handler(...))` |
| 入口/终点 | `StartEvent` / `StopEvent(result=...)` | 手动 `sendEvent` 起流 / 监听到目标事件后 break |
| 共享状态 | `await ctx.store.set/get` | `createStatefulMiddleware`（较简陋） |
| 并发扇出/汇合 | `ctx.send_event` + `ctx.collect_events` + `num_workers` | ❌ 手写 Promise.all |
| 流程图 | `draw_all_possible_flows(...)` | ❌ |
| 检查点恢复 | `WorkflowCheckpointer` + `run_from(ckpt)` | ❌ |
| 超时/重试 | `Workflow(timeout=, retry_policy=)`、`@step(timeout=)` | ❌ 手写 |
| Agent 运行时 | `AgentWorkflow` / 手写 step 调 `agent.run()` | `agent()` 本身基于 workflow 包 |
| 部署成服务 | LlamaDeploy | ❌ 自建 HTTP + 队列 |

## 小结

- Workflow = 事件 + 监听器：自定义 `Event` 像 DOM 事件，`@step` 像 `addEventListener`，`StartEvent`/`StopEvent` 划定起止；
- `Context` 提供共享 store 与并发原语（`send_event`/`collect_events`/`num_workers`）；
- 检查点、超时重试、流程图导出让长流程可以上生产；Agent 本身就跑在这套 runtime 上；
- 与 LangGraph 的区别是哲学之争：事件驱动（松耦合、加监听器零侵入）vs 图模型（显式连边、一眼看全）；
- 这一套**仅 Python 完整可用**：TS 只有轻量的 `createWorkflow` + `zodEvent`，重型编排请移步 LangGraph.js / XState。

工具、Agent、Workflow 都齐了，是时候回到 RAG 主线，把前面所有章节的零件组装成真正的"高级流水线"了--[下一章：高级 RAG 模式](/LlamaIndex/16-高级RAG模式)。
