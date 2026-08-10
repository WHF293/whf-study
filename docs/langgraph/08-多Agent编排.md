# 08 - 多 Agent 编排

> 🔗 **想看底层原理？** node-llm 第 7 章是单 Agent-一个 `respond` 函数包揽所有能力。当能力变多（查天气 + 写代码 + 查数据库），单 Agent 的 prompt 和工具列表会膨胀失控。LangGraph 的多 Agent 把它拆成多个子 Agent，用图编排。对照阅读，理解「单函数」到「多 Agent 协作」的演进：
> - [node-llm/07 - 整合最小可用案例](/node-llm/07-整合最小可用案例)

## 本章概述

> 一个 Agent 塞太多工具和职责，prompt 变长、决策变差、难维护。多 Agent 的思路：拆成多个专精的小 Agent，用图编排它们协作。本章讲 supervisor（主管调度）、子图组合、Send 扇出（map-reduce）三种模式。

## 一、为什么需要多 Agent

node-llm 第 7 章的全能力 Agent 把 RAG + 工具 + 记忆塞在一个 `respond` 里。能力少时够用，多了就出问题：

| 问题           | 单 Agent 的困境                 | 多 Agent 的解法              |
| -------------- | ------------------------------- | ---------------------------- |
| 工具太多       | 模型在 20 个工具里选，容易选错  | 每个 Agent 只管 2-3 个工具   |
| prompt 太长    | 一个 system 塞所有规则          | 每个 Agent 专注自己的职责    |
| 难维护         | 改一处怕影响全局                | 独立子 Agent，互不干扰       |
| 难并行         | 串行跑完所有步骤                | 多个 Agent 并行处理          |

> 多 Agent 不是把简单事搞复杂-是单 Agent 真的扛不住时的拆分策略。小项目别上。

## 二、supervisor 模式：主管调度

最经典的多 Agent 模式-一个 supervisor Agent 负责路由，把任务分给专精的 worker Agent：

```
              ┌──▶ weatherAgent（查天气）
supervisor ───┼──▶ coderAgent（写代码）
              └──▶ dbAgent（查数据库）
```

supervisor 不干活，只决定「这个用户问题该交给谁」：

::: code-group

```typescript
import { StateGraph, START, END, Annotation } from '@langchain/langgraph';

const State = Annotation.Root({
  messages: Annotation<BaseMessage[]>({ reducer: (p,n) => [...p, ...n], default: () => [] }),
  next: Annotation<string>(), // supervisor 决定下一个 worker
});

// supervisor：读消息，决定交给哪个 worker
async function supervisor(state) {
  const resp = await supervisorLlm.invoke([
    { role: 'system', content: '你是路由器。根据用户问题决定交给谁：weather / coder / db / END' },
    ...state.messages,
  ]);
  return { next: resp.content.trim() };
}

// 各 worker：专精一个领域
async function weatherAgent(state) {
  const resp = await weatherLlm.invoke(state.messages); // 只绑天气工具
  return { messages: [resp] };
}

const graph = new StateGraph(State)
  .addNode('supervisor', supervisor)
  .addNode('weather', weatherAgent)
  .addNode('coder', coderAgent)
  .addNode('db', dbAgent)
  .addEdge(START, 'supervisor')
  .addConditionalEdges('supervisor', state => state.next, ['weather', 'coder', 'db', END])
  .addEdge('weather', 'supervisor') // worker 完成后回 supervisor
  .addEdge('coder', 'supervisor')
  .addEdge('db', 'supervisor')
  .compile();
```

```python
from typing import Annotated, TypedDict
from langgraph.graph import StateGraph, START, END
from langgraph.graph.message import add_messages

class State(TypedDict):
    messages: Annotated[list, add_messages]  # 消息累加
    next: str  # supervisor 决定下一个 worker

# supervisor：读消息，决定交给哪个 worker
async def supervisor(state):
    resp = await supervisor_llm.ainvoke([
        {'role': 'system', 'content': '你是路由器。根据用户问题决定交给谁：weather / coder / db / END'},
        *state['messages'],
    ])
    return {'next': resp.content.strip()}

# 各 worker：专精一个领域
async def weather_agent(state):
    resp = await weather_llm.ainvoke(state['messages'])  # 只绑天气工具
    return {'messages': [resp]}

graph = (
    StateGraph(State)
    .add_node('supervisor', supervisor)
    .add_node('weather', weather_agent)
    .add_node('coder', coder_agent)
    .add_node('db', db_agent)
    .add_edge(START, 'supervisor')
    .add_conditional_edges('supervisor', lambda state: state['next'], ['weather', 'coder', 'db', END])
    .add_edge('weather', 'supervisor')  # worker 完成后回 supervisor
    .add_edge('coder', 'supervisor')
    .add_edge('db', 'supervisor')
    .compile()
)
```

:::

> supervisor 就是第 03 章 `Command(goto)` 路由的应用-一个中枢节点根据状态决定去哪个 worker，worker 完成后回中枢。node-llm 第 7 章如果要做多 Agent，得手写一堆 if/else 调用不同函数；LangGraph 用图清晰表达。

## 三、子图组合

第 03 章讲过子图。多 Agent 里每个 Agent 可以是一张独立的子图（带自己的 State、工具、循环），然后组合进主图：

::: code-group

```typescript
// 每个 worker 是独立的 ReAct Agent（子图）
const weatherAgent = createReactAgent({ llm, tools: [getWeather] });
const coderAgent = createReactAgent({ llm, tools: [runCode] });

// 主图把它们当节点
const graph = new StateGraph(State)
  .addNode('supervisor', supervisorNode)
  .addNode('weather', weatherAgent)  // 子图作为节点
  .addNode('coder', coderAgent)      // 子图作为节点
  .addEdge(START, 'supervisor')
  .addConditionalEdges('supervisor', route, ['weather', 'coder', END])
  .addEdge('weather', 'supervisor')
  .addEdge('coder', 'supervisor')
  .compile();
```

```python
# 每个 worker 是独立的 ReAct Agent（子图）
weather_agent = create_react_agent(llm, tools=[get_weather])
coder_agent = create_react_agent(llm, tools=[run_code])

# 主图把它们当节点
graph = (
    StateGraph(State)
    .add_node('supervisor', supervisor_node)
    .add_node('weather', weather_agent)  # 子图作为节点
    .add_node('coder', coder_agent)      # 子图作为节点
    .add_edge(START, 'supervisor')
    .add_conditional_edges('supervisor', route, ['weather', 'coder', END])
    .add_edge('weather', 'supervisor')
    .add_edge('coder', 'supervisor')
    .compile()
)
```

:::

> 每个子 Agent 独立开发、独立调试，主图只管编排。这是分而治之-比 node-llm 第 7 章把所有逻辑塞一个函数好维护。

## 四、Send 扇出：map-reduce

多个 Agent 并行处理一批任务，最后聚合（第 03 章的 `Send`）：

::: code-group

```typescript
import { Send } from '@langchain/langgraph';

// 路由：为每个子任务扇出一个 worker
function fanOut(state) {
  return state.tasks.map(task => new Send('worker', { task }));
}

const graph = new StateGraph(State)
  .addNode('splitter', splitterNode)    // 拆分任务
  .addNode('worker', workerAgent)       // 并行多实例
  .addNode('aggregator', aggregateNode) // 聚合结果
  .addEdge(START, 'splitter')
  .addConditionalEdges('splitter', fanOut, ['worker'])
  .addEdge('worker', 'aggregator')      // 所有 worker 完成后聚合
  .addEdge('aggregator', END)
  .compile();

// 例：并行总结 5 篇文档
await graph.invoke({
  tasks: ['doc1', 'doc2', 'doc3', 'doc4', 'doc5'].map(readDoc),
});
// 5 个 worker 并行总结，aggregator 合并成一份报告
```

```python
from langgraph.types import Send

# 路由：为每个子任务扇出一个 worker
def fan_out(state):
    return [Send('worker', {'task': task}) for task in state['tasks']]

graph = (
    StateGraph(State)
    .add_node('splitter', splitter_node)    # 拆分任务
    .add_node('worker', worker_agent)       # 并行多实例
    .add_node('aggregator', aggregate_node) # 聚合结果
    .add_edge(START, 'splitter')
    .add_conditional_edges('splitter', fan_out, ['worker'])
    .add_edge('worker', 'aggregator')      # 所有 worker 完成后聚合
    .add_edge('aggregator', END)
    .compile()
)

# 例：并行总结 5 篇文档
graph.invoke({
    'tasks': [read_doc(d) for d in ['doc1', 'doc2', 'doc3', 'doc4', 'doc5']],
})
# 5 个 worker 并行总结，aggregator 合并成一份报告
```

:::

> node-llm 要并行得自己 `Promise.all(workers.map(w => w(task)))`。LangGraph 的 `Send` 把并行扇出做成了图的原生能力，且聚合、状态管理都自动。

## 五、Agent 间通信

多 Agent 间怎么传数据？通过共享 State：

::: code-group

```typescript
const State = Annotation.Root({
  messages: MessagesAnnotation.spec.messages, // 对话历史（共享）
  code: Annotation<string>(),      // coder 写的代码
  reviewResult: Annotation<string>(), // reviewer 的审查结果
});

// coder 写代码，存到 state.code
async function coderAgent(state) {
  const code = await writeCode(state.messages);
  return { code, messages: [new AIMessage(`我写了代码：${code}`)] };
}

// reviewer 读 state.code，审查
async function reviewerAgent(state) {
  const review = await reviewCode(state.code);
  return { reviewResult: review, messages: [new AIMessage(`审查结果：${review}`)] };
}
```

```python
from typing import Annotated, TypedDict
from langgraph.graph.message import add_messages
from langchain_core.messages import AIMessage

class State(TypedDict):
    messages: Annotated[list, add_messages]  # 对话历史（共享）
    code: str            # coder 写的代码
    review_result: str   # reviewer 的审查结果

# coder 写代码，存到 state['code']
async def coder_agent(state):
    code = await write_code(state['messages'])
    return {'code': code, 'messages': [AIMessage(content=f'我写了代码：{code}')]}

# reviewer 读 state['code']，审查
async def reviewer_agent(state):
    review = await review_code(state['code'])
    return {'review_result': review, 'messages': [AIMessage(content=f'审查结果：{review}')]}
```

:::

> Agent 间不直接调用，通过 State 共享数据。coder 写到 `state.code`，reviewer 从 `state.code` 读。这是第 02 章 State 作为「黑板」的多 Agent 应用。

## 六、完整示例：supervisor + 两个专精 Agent

::: code-group

```typescript
import { createReactAgent } from '@langchain/langgraph/prebuilt';
import { StateGraph, START, END, Annotation } from '@langchain/langgraph';
import { ChatOpenAI } from '@langchain/openai';

const llm = new ChatOpenAI({ model: 'gpt-4o-mini' });

const State = Annotation.Root({
  messages: Annotation<any[]>({ reducer: (p, n) => [...p, ...n], default: () => [] }),
  next: Annotation<string>(),
});

// 两个专精 Agent（子图）
const weatherAgent = createReactAgent({
  llm, tools: [getWeather],
  // 修改 state.messages 格式适配
});
const coderAgent = createReactAgent({
  llm, tools: [runCode],
});

// supervisor：路由
async function supervisor(state) {
  const resp = await llm.invoke([{
    role: 'system',
    content: '根据问题决定：weather(天气) / coder(代码) / END(完成)。只输出一个词。',
  }, ...state.messages]);
  return { next: resp.content.trim() };
}

const graph = new StateGraph(State)
  .addNode('supervisor', supervisor)
  .addNode('weather', weatherAgent)
  .addNode('coder', coderAgent)
  .addEdge(START, 'supervisor')
  .addConditionalEdges('supervisor', s => s.next, ['weather', 'coder', END])
  .addEdge('weather', 'supervisor')
  .addEdge('coder', 'supervisor')
  .compile();

const result = await graph.invoke({
  messages: [{ role: 'user', content: '北京天气？然后写个算平均温度的代码' }],
  next: '',
});
// supervisor 路由到 weather -> 回 supervisor -> 路由到 coder -> 回 supervisor -> END
```

```python
from langgraph.prebuilt import create_react_agent
from langgraph.graph import StateGraph, START, END
from typing import Annotated, TypedDict
from langgraph.graph.message import add_messages
from langchain_openai import ChatOpenAI

llm = ChatOpenAI(model='gpt-4o-mini')

class State(TypedDict):
    messages: Annotated[list, add_messages]
    next: str

# 两个专精 Agent（子图）
weather_agent = create_react_agent(llm, tools=[get_weather])
coder_agent = create_react_agent(llm, tools=[run_code])

# supervisor：路由
async def supervisor(state):
    resp = await llm.ainvoke([{
        'role': 'system',
        'content': '根据问题决定：weather(天气) / coder(代码) / END(完成)。只输出一个词。',
    }, *state['messages']])
    return {'next': resp.content.strip()}

graph = (
    StateGraph(State)
    .add_node('supervisor', supervisor)
    .add_node('weather', weather_agent)
    .add_node('coder', coder_agent)
    .add_edge(START, 'supervisor')
    .add_conditional_edges('supervisor', lambda s: s['next'], ['weather', 'coder', END])
    .add_edge('weather', 'supervisor')
    .add_edge('coder', 'supervisor')
    .compile()
)

result = graph.invoke({
    'messages': [{'role': 'user', 'content': '北京天气？然后写个算平均温度的代码'}],
    'next': '',
})
# supervisor 路由到 weather -> 回 supervisor -> 路由到 coder -> 回 supervisor -> END
```

:::

## 与原生实现对比

| 能力         | node-llm 手写（第 7 章）        | LangGraph                    |
| ------------ | ------------------------------- | ---------------------------- |
| 单 Agent     | 一个 `respond` 函数             | `createReactAgent`           |
| 多 Agent     | 手写 if/else 调不同函数         | supervisor + 子图            |
| 路由         | 手写 `if (topic === 'weather')` | `addConditionalEdges`        |
| 并行         | `Promise.all`                   | `Send` 扇出                  |
| Agent 间通信 | 函数参数 / 全局变量             | 共享 State                   |
| 模块化       | 拆函数                          | 子图（独立 Agent）           |
| 编排可视化   | 看代码脑补                      | 图结构可导出                 |

> node-llm 第 7 章是单 Agent 的极限-再复杂就该上 LangGraph 多 Agent。底层还是 `fetch` + 工具循环，但组织方式从「一个大函数」变成「图编排多个专精 Agent」。

## 常见陷阱与最佳实践

- **别过早多 Agent**：单 Agent 能搞定就别拆。多 Agent 增加路由复杂度和延迟（supervisor 多一轮调用）。工具 < 5 个、职责清晰时，单 Agent 够用。
- **supervisor 的 prompt 要精准**：supervisor 只做路由，prompt 要明确「只输出 worker 名，别废话」。否则它可能自己回答而不路由。
- **worker 的 State 要对齐**：子图 Agent 的 State 要和主图兼容，`messages` 字段格式要对上。
- **避免环路过深**：`supervisor -> worker -> supervisor` 循环要确保能到 END，否则 `recursion_limit` 报错。
- **共享 State 字段要设计好**：Agent 间通过 State 通信，字段名和类型要约定清楚。别让多个 Agent 乱写同一字段（reducer 冲突）。
- **并行 worker 要无状态**：`Send` 扇出的 worker 并发执行，别依赖共享可变状态，每个实例独立。
- **调试用 `streamMode: 'updates'`**：多 Agent 流程复杂，流式看每个节点输出有助于定位卡在哪。

## 速查表

| 任务           | 关键代码                                                    |
| -------------- | ----------------------------------------------------------- |
| supervisor 路由 | `.addConditionalEdges("supervisor", s => s.next, [...workers, END])` |
| worker 回 supervisor | `.addEdge("worker", "supervisor")`                   |
| 子图当 Agent   | `.addNode("weather", weatherAgent)`（weatherAgent 是图）   |
| 并行扇出       | `return state.tasks.map(t => new Send("worker", {t}))`     |
| Agent 间通信   | 共享 State 字段（coder 写 `state.code`，reviewer 读）       |
| 调大步数       | `graph.invoke(input, { recursionLimit: 50 })`              |

## 小结

- 多 Agent 三模式：**supervisor**（主管路由）、**子图组合**（独立 Agent 拼装）、**Send 扇出**（map-reduce 并行）。
- 它们是 node-llm 第 7 章单 Agent 的演进-当工具多、职责杂时，把一个大函数拆成图编排的多个专精 Agent。
- Agent 间通过共享 State 通信，不直接调用。这是第 02 章 State「黑板」模式的规模化应用。

---

🎉 **系列完结！** 八篇走完，LangGraph 的全貌清晰了：

- **01-03**：State/Node/Edge 三要素 + Reducer + 路由（图的骨架）
- **04-05**：Agent 与工具 + 持久化记忆（让图能行动、能记住）
- **06-08**：人机协作 + 流式 + 多 Agent（图的进阶能力）

而每一步，你都能在姊妹篇 [node-llm](/node-llm/00-目录索引) 找到对应的最简原生实现-LangGraph 没有魔法，它内部就是你手写过的那些 `while` 循环、`if/else` 路由、`messages` 数组、`memory.save()`。框架帮你做的是：结构化成图、自动持久化每步、支持中断恢复、统一流式接口、多 Agent 编排。

> **node-llm 教你手写 Agent 循环，LangGraph 教你把循环图化、可中断、可持久化、可多 Agent 协作。** 两个系列合起来，就是从「裸 fetch」到「复杂智能体编排」的完整阶梯。

呐呐，蜜璃觉得超开心的！你现在会手写底层（node-llm）、会用框架提效（langchainjs）、还会编排复杂智能体（LangGraph），三个系列对照着看，原理到工程到编排全打通啦！要不要去吃樱饼庆祝？诶嘿嘿~ 🌸

回到 [目录索引](/langgraph/00-目录索引)。
