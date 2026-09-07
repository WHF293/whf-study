# 第 14 章：工具与 Agent

> [上一章](/LlamaIndex/13-ChatEngine聊天引擎与记忆)我们让 LLM 记住了对话；这一章让它**长出手来**--不光会说，还会"做"：调函数、查知识库、发邮件。这就是 Agent：你给它一盒工具（Tool），它自己决定什么时机拿哪一件。

## 本章概述

用后端生态类比：**Agent ≈ 会自己挑函数调用的路由层**。

- 传统 Express 路由：`app.get("/weather", handler)` --URL 写死了走哪条路，匹配逻辑是你的 `if/else`；
- Agent：把一堆"handler"（工具）连同说明书（name + description + 参数 schema）交给 LLM，**由 LLM 根据用户的自然语言来决定调用哪个 handler、传什么参数**。

所以 Agent 系统的三件套是：

1. **Tool**：一个可执行函数 + 机器可读的"说明书"（JSON schema）；
2. **Agent**：拿着工具列表做推理循环的 LLM 运行时（拿到任务 -> 选工具 -> 执行 -> 看结果 -> 继续 or 收尾）；
3. **记忆（Memory）**：跨轮对话的状态（详见[第 13 章](/LlamaIndex/13-ChatEngine聊天引擎与记忆)）。

## 14.1 Tool 抽象：FunctionTool

### Python：类型注解自动生成 schema

Python 版的 `FunctionTool` 会**读取函数签名和 docstring**，自动生成给 LLM 看的参数 schema--这波"元编程"非常 Python：

```python
# pip install llama-index
from llama_index.core.tools import FunctionTool

def get_weather(city: str, unit: str = "celsius") -> str:
    """查询指定城市的实时天气。

    Args:
        city: 城市名，例如 "上海"
        unit: 温度单位，"celsius" 或 "fahrenheit"
    """
    # 实际项目里这里调用天气 API
    return f"{city} 今天晴，26 {unit}"


# 一行变成工具：函数名 -> name，docstring -> description，
# 类型注解 -> JSON schema（city 是必填 string，unit 是可选 string）
weather_tool = FunctionTool.from_defaults(get_weather)

# 看看 LLM 实际拿到的"说明书"
print(weather_tool.metadata.name)         # get_weather
print(weather_tool.metadata.parameters)   # 自动生成的 JSON schema
```

类比 zod：Python 用**类型注解 + docstring**干 TS 里 `z.object` 干的事，只是"schema 即代码"换成了"代码即 schema"。

### TypeScript：tool() + zod 显式声明

TS 没有运行时类型注解这回事，所以必须用 **zod** 显式定义参数 schema：

```typescript
// npm i llamaindex @llamaindex/openai zod
import { tool } from "llamaindex";
import { z } from "zod";

const weatherTool = tool({
  name: "get_weather",
  description: "查询指定城市的实时天气",
  parameters: z.object({
    city: z.string().describe("城市名，例如 上海"),
    unit: z.string().optional().describe("温度单位，默认 celsius"),
  }),
  execute: ({ city, unit = "celsius" }) => {
    // zod 已经保证参数类型正确，放心用
    return `${city} 今天晴，26 ${unit}`;
  },
});
```

两个语言的关键差异：

1. **schema 来源**：Python 靠反射自动生成；TS 靠 zod 手写（换来的是编译期类型检查，`.describe()` 的内容会进 LLM 看到的 schema）；
2. **描述位置**：Python 的参数说明写在 docstring 的 `Args:` 里；TS 写在各字段的 `.describe()` 里。

## 14.2 QueryEngineTool：把 RAG 变成 Agent 的工具

第 11 章的 QueryEngine 是"一问一答"的固定流水线。把它包成 Tool，就从"唯一出口"变成了 Agent 工具盒里的"其中一件"--这是 **Agentic RAG** 的起点：

```python
# Python
from llama_index.core import VectorStoreIndex, SimpleDirectoryReader
from llama_index.core.tools import QueryEngineTool

index = VectorStoreIndex.from_documents(
    SimpleDirectoryReader("./data").load_data()
)
docs_tool = QueryEngineTool.from_defaults(
    query_engine=index.as_query_engine(),
    name="company_docs",
    description="回答公司内部文档（规章制度、产品手册）相关的问题",
)
```

```typescript
// TypeScript：RouterQueryEngine 等查询引擎工具见第 16 章，
// 给 agent 用时同样先包成 tool，execute 里调用 queryEngine
const docsTool = tool({
  name: "company_docs",
  description: "回答公司内部文档（规章制度、产品手册）相关的问题",
  parameters: z.object({
    query: z.string().describe("要检索的问题"),
  }),
  execute: async ({ query }) => {
    const { message } = await queryEngine.query({ query });
    return message.content;
  },
});
```

这样 Agent 就能"先查资料再回答"：用户问"年假有几天"，LLM 判断需要事实依据 -> 调 `company_docs` -> 拿到检索结果 -> 组织成最终回答。

## 14.3 name / description：工具的"门牌号"，决定选择准确性

LLM 挑工具**完全依据 name 和 description 的文本**（外加参数 schema 里的字段描述）。这就像搜索排名--标题和摘要写得差，再好的页面也没人点：

```python
# ❌ 糟糕的写法：LLM 不知道什么时候该用它
QueryEngineTool.from_defaults(
    query_engine=qe1,
    name="query_engine_1",
    description="a tool for querying",
)

# ✅ 好的写法：说清楚"适合什么问题"、"不适合什么问题"
QueryEngineTool.from_defaults(
    query_engine=qe1,
    name="hr_policy_docs",
    description=(
        "回答公司人事制度问题：年假、报销、考勤、入职离职流程。"
        "仅限人事制度；技术文档问题请用 tech_docs 工具。"
    ),
)
```

实操建议：

- **name 用动词短语**：`search_flights` 好过 `flights`；
- **description 写清边界**：什么时候用、什么时候**不要**用（多工具互相排挤时特别有效）；
- **别给 LLM 20 个工具**：工具越多选择越容易错，常规任务 3~8 个为宜，超了考虑用[第 16 章](/LlamaIndex/16-高级RAG模式)的路由/分层方案。

## 14.4 Python Agent：FunctionAgent vs ReActAgent

新版 LlamaIndex（0.12+）的 Agent 都在 `llama_index.core.agent.workflow` 下，**全部是 async、全部基于第 15 章的 Workflow 构建**：

| | `FunctionAgent` | `ReActAgent` |
|---|---|---|
| 推理方式 | 依赖 LLM 原生 function calling（一次推理直接产出 tool calls） | ReAct 提示词循环：Thought -> Action -> Observation 逐步打印 |
| 适用 LLM | OpenAI / Anthropic 等支持原生工具调用的模型 | 任何能聊天的模型（包括不原生支持 function calling 的） |
| 特点 | 快、省 token | 兼容性最好，慢一些、费 token |

```python
# pip install llama-index-llms-openai
import asyncio
from llama_index.core.agent.workflow import FunctionAgent, ReActAgent
from llama_index.core.tools import FunctionTool
from llama_index.llms.openai import OpenAI

def get_weather(city: str) -> str:
    """查询指定城市的实时天气。"""
    return f"{city} 今天晴，26 度"

weather_tool = FunctionTool.from_defaults(get_weather)
llm = OpenAI(model="gpt-4o-mini")

# 姿势一：FunctionAgent（推荐，走原生 function calling）
agent = FunctionAgent(
    tools=[weather_tool],
    llm=llm,
    system_prompt="你是天气助手，回答前务必查询真实天气。",
)

# 姿势二：ReActAgent（模型不支持原生工具调用时用）
react_agent = ReActAgent(tools=[weather_tool], llm=llm)

async def main():
    response = await agent.run(user_msg="上海和北京今天哪个更热？")
    print(response)

asyncio.run(main())
```

> ⚠️ **旧 API 正在淘汰**：网上大量教程还在写 `from llama_index.core.agent import ReActAgent`（旧的 AgentRunner 体系）。它还能跑，但官方已把重心转到 `agent.workflow` 下的新体系（`await agent.run()` 返回 `AgentOutput`，事件流、记忆、多 Agent 都统一到 Workflow）。新项目**直接用新 API**，看教程时留意导入路径即可区分新旧。

## 14.5 查看 Agent 的"思考步骤"：tool_calls

`agent.run()` 的返回值不只一段文本，还带**本次运行调了哪些工具**--这是调试 Agent 的第一入口：

```python
response = await agent.run(user_msg="上海和北京今天哪个更热？")

print(response)              # 最终自然语言回答
print(response.tool_calls)   # 本次运行的所有工具调用记录
# [{'name': 'get_weather', 'arguments': {'city': '上海'}},
#  {'name': 'get_weather', 'arguments': {'city': '北京'}}]
```

想要更细的"现场直播"，两个办法：

```python
# 办法一：构造时开 verbose（打印每一步思考与工具调用）
agent = FunctionAgent(tools=[weather_tool], llm=llm, verbose=True)

# 办法二：流式消费事件（Agent 本质是 Workflow，事件体系见第 15 章）
from llama_index.core.agent.workflow import (
    ToolCallResultEvent,
    AgentStream,
)

handler = agent.run(user_msg="上海今天适合跑步吗？")
async for ev in handler.stream_events():
    if isinstance(ev, AgentStream):
        print("[思考]", ev.delta)            # 正在生成的文字
    elif isinstance(ev, ToolCallResultEvent):
        print("[工具]", ev.tool_name, "->", str(ev.tool_output)[:80])
response = await handler
```

TS 侧对应地，`agent()` 的结果也能拿到中间消息与工具调用记录：

```typescript
const result = await mathAgent.run("How much is 5 + 5?");
console.log(result.data.result);   // 最终回答
console.log(result.data.message);  // 最后一条 assistant 消息
// verbose: true 时会在控制台打印每一步工具调用
```

## 14.6 AgentWorkflow：多 Agent 协作（Python）

多个 Agent 各管一摊、互相"转交"，就用 `AgentWorkflow`。每个 Agent 是一个"岗位"，LLM 通过一个内置的 `Handoff` 工具决定把任务转给谁：

```python
from llama_index.core.agent.workflow import AgentWorkflow, FunctionAgent

researcher = FunctionAgent(
    name="researcher",
    description="负责从内部文档查资料的一手信息。",
    tools=[docs_tool],
    llm=OpenAI(model="gpt-4o-mini"),
    system_prompt="你只负责查资料，查完把素材转给 writer 写成报告。",
)

writer = FunctionAgent(
    name="writer",
    description="负责把素材整理成结构清晰的中文报告。",
    llm=OpenAI(model="gpt-4o-mini"),
    system_prompt="你负责写作。缺素材就转回 researcher。",
)

# root_agent 是入口；Agent 之间靠 Handoff 工具跳转
workflow = AgentWorkflow(agents=[researcher, writer], root_agent="researcher")

response = await workflow.run(user_msg="帮我整理一份关于新员工入职流程的简报")
print(response)
```

流程像一家小公司：`root_agent` 接需求 -> 干活或 `Handoff` 给同事 -> 最终某个 Agent 产出答案。想完全自定义每个环节（不局限于"Agent 间转交"），就用[第 15 章](/LlamaIndex/15-Workflows事件驱动工作流)的裸 Workflow。

## 14.7 TypeScript 的 agent() 用法

TS 的 Agent 不在 `llamaindex` 主包里，而是来自 `@llamaindex/workflow` 包的 `agent()` 工厂函数，工具则用主包的 `tool()`（配 zod）：

```typescript
// npm i llamaindex @llamaindex/openai @llamaindex/workflow zod
import { openai } from "@llamaindex/openai";
import { agent } from "@llamaindex/workflow";
import { tool } from "llamaindex";
import { z } from "zod";

const sumNumbers = tool({
  name: "sumNumbers",
  description: "Use this function to sum two numbers",
  parameters: z.object({
    a: z.number().describe("The first number"),
    b: z.number().describe("The second number"),
  }),
  execute: ({ a, b }) => `${a + b}`,
});

const divideNumbers = tool({
  name: "divideNumbers",
  description: "Use this function to divide two numbers",
  parameters: z.object({
    a: z.number().describe("The dividend"),
    b: z.number().describe("The divisor"),
  }),
  execute: ({ a, b }) => `${a / b}`,
});

// 创建 Agent：本质是一个"预组装好的 Workflow"
const mathAgent = agent({
  tools: [sumNumbers, divideNumbers],
  llm: openai({ model: "gpt-4o-mini" }),
  verbose: true, // 打印每一步工具调用
});

// 运行：传自然语言，LLM 自己决定先加后除
const response = await mathAgent.run("How much is 5 + 5? then divide by 2");
console.log(response.data.result);
```

TS 还支持让 Agent 返回**结构化输出**（zod 校验），相当于"函数的返回值签名"：

```typescript
const result = await weatherAgent.run("What's the weather in Tokyo?", {
  responseFormat: z.object({
    temperature: z.number(),
    humidity: z.number(),
  }),
});
console.log(result.data.object); // { temperature: 72, humidity: 50 }
```

## 14.8 记忆与多工具调试

**记忆**：新 Agent 体系里记忆通过 `memory` 参数传入（默认用 `ChatMemoryBuffer`），用法、自定义与淘汰关系详见[第 13 章](/LlamaIndex/13-ChatEngine聊天引擎与记忆)：

```python
from llama_index.core.memory import ChatMemoryBuffer

agent = FunctionAgent(
    tools=[weather_tool],
    llm=llm,
    memory=ChatMemoryBuffer.from_defaults(token_limit=4000),
)
# 第一次 run 的对话会被记住，第二次 run 能接着聊
```

**多工具调试清单**（工具一多必出问题，按这个顺序排查）：

1. **先单测工具本身**：`weather_tool(...)` 直接调用能跑通吗？工具自己有 bug，Agent 表现就是"玄学"；
2. **打印 schema**：确认 LLM 看到的 name/description/参数描述和你想的一致；
3. **开 verbose / 消费事件流**：看它**为什么**选错工具，八成是 description 没写清边界；
4. **缩小区间**：先 2 个工具跑通，再加第 3 个--工具间的"语义打架"是逐步引入的；
5. **限制死循环**：`agent.run(..., max_runs=20)` 防止工具间互相踢皮球停不下来。

> ⚠️ **仅 Python 支持**：Python 的 Agent 生态远超 TS。LlamaHub 上有海量现成工具包（agent packs）--Google 搜索/ Gmail / Calendar、Slack、Notion、SQL、code interpreter 等，`pip install llama-index-tools-google` 后 `from llama_index.tools.google import GoogleSearchToolSpec` 几行就能给 Agent 装上。TS 侧基本没有对应的工具包生态，需要自己用 `tool()` 手写封装各家 API。

## 常见陷阱与最佳实践

1. **description 敷衍是第一大 bug 来源**。LLM 只看文本选工具，"查询数据"这种描述等于没写；写清适用场景与不适用场景。
2. **Python 忘 `await agent.run()`**。新 Agent 全是 async，同步上下文里要用 `asyncio.run(main())` 包一层。
3. **混用新旧教程**。`from llama_index.core.agent import ReActAgent`（旧 AgentRunner）与 `agent.workflow`（新）代码长得像但 API 不同，认准新体系。
4. **工具抛异常要接住**。工具内部异常建议 try/catch 后返回一句"工具暂时不可用：xxx"的字符串，让 LLM 有机会换路走，而不是整个 run 崩掉。
5. **别让工具返回超大文本**。检索工具返回几十万字符会把上下文撑爆，在工具内部先截断/摘要。
6. **TS 别忘了 zod 的 `.describe()`**。光有 `z.string()` 没有描述，LLM 猜参数含义全靠运气。
7. **多 Agent 转交要有终止条件**。`AgentWorkflow` 里两个 Agent 互相 Handoff 可能死循环，用 `max_runs` 兜底。

## 速查表

| 需求 | Python | TS |
|---|---|---|
| 函数变工具 | `FunctionTool.from_defaults(fn)` | `tool({ name, description, parameters: z.object, execute })` |
| RAG 变工具 | `QueryEngineTool.from_defaults(query_engine=..., ...)` | 手写 `tool()` 包 `queryEngine.query()` |
| 创建 Agent | `FunctionAgent(tools=..., llm=...)` | `agent({ tools, llm })`（`@llamaindex/workflow`） |
| 兼容性优先 | `ReActAgent(tools=..., llm=...)` | `agent()` 内部即 ReAct 式循环 |
| 运行 | `await agent.run(user_msg="...")` | `await myAgent.run("...")` |
| 看工具调用 | `response.tool_calls` | `verbose: true` / `result.data.message` |
| 结构化输出 | `output_cls`（Pydantic） | `run(msg, { responseFormat: zodSchema })` |
| 多 Agent 协作 | `AgentWorkflow(agents=..., root_agent=...)` | ❌ 手动编排多个 `agent()` 互调 |
| 现成工具生态 | LlamaHub 工具包（Google/Slack/SQL…） | ❌ 自己封装 |

## 小结

- Tool = 函数 + 说明书；Python 靠类型注解/docstring 自动生成 schema，TS 靠 zod 显式声明；
- `name`/`description` 是 LLM 选工具的唯一依据，值得像写 API 文档一样认真写；
- Python 新 Agent 体系：`FunctionAgent`（原生 function calling，首选）与 `ReActAgent`（兼容性强），都基于 Workflow、都是 async；
- `response.tool_calls` 与事件流/verbose 是调试 Agent 的两把螺丝刀；
- TS 用 `@llamaindex/workflow` 的 `agent()` + `tool()`，核心路径可用，但多 Agent 编排与工具包生态远不如 Python。

单个 Agent 的推理循环毕竟还是"一杆子到底"。想让"检索 -> 加工 -> 写作 -> 审核"每个环节都由你亲手控制吗？--[下一章：Workflows 事件驱动工作流](/LlamaIndex/15-Workflows事件驱动工作流)。
