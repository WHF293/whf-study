# 02 - Middleware 架构与扩展

> 🔗 **想看底层原理？** 第 01 章建立了「一切皆 middleware」的心智模型，但没展开 middleware 怎么组装、怎么换、怎么写。本章的「拦截层 / 横切关注点」在 langgraph 里对应的是节点与边（结构）。对照阅读，秒懂「结构」与「横切」的区别，以及为什么 Deep Agents 选了 middleware 而不是再加节点：
> - [langgraph/03 - 节点、边与条件路由](/langgraph/03-节点边与条件路由)（结构：node / edge / Command）
> - [langgraph/04 - Agent与工具](/langgraph/04-Agent与工具)（ReAct 循环 = 被 middleware 包裹的最内层）

## 本章概述

> 第 01 章你看到 `createDeepAgent` 一行就能跑起一个能读写文件、会派子任务、自动摘要的 agent--背后全是 middleware。本章拆开这层壳：middleware 到底是什么、栈怎么组装、内置件有哪些、怎么按 `.name` 移除、怎么追加、harness profile 怎么接管、以及如何手写一个拦截模型调用的自定义 middleware。读完你就掌握了 Deep Agents 唯一的扩展机制。

## 一、middleware 是什么

先复习第 01 章的一句话定义：

> **middleware 是包裹 agent 的拦截层**，能加工具、改系统提示、拦截模型调用。

注意它和 langgraph 节点的本质区别：

|          | langgraph 节点 / 边        | Deep Agents middleware          |
| -------- | -------------------------- | ------------------------------- |
| 定位     | **结构**--图的骨架         | **横切关注点**--能力的叠加层    |
| 改什么   | 改图拓扑（加节点、加边）   | 不改图结构，在调用前后插逻辑    |
| 粒度     | 一个节点 = 一步计算        | 一个 middleware = 一块能力      |
| 组合方式 | 拼成 StateGraph            | 套成栈，顺序穿过                |
| 例子     | `agentNode` / `toolNode`   | `FilesystemMiddleware` / 摘要   |

**对照 langgraph 第 03 章**：那里你用 `addNode` / `addEdge` / `addConditionalEdges` 搭图的「走向」--这是**结构**。Deep Agents 没有改这套结构，agent 循环（模型 <-> 工具）还是 langgraph 的 `create_agent`。它在循环**外面包了一圈 middleware**，每个 middleware 在 agent 的某个阶段插一段逻辑（注入工具、改 systemPrompt、拦截模型调用、派子任务）。

> 一句话：**langgraph 教你搭骨架（节点 + 边），Deep Agents 用 middleware 往骨架上加肉（能力 + 拦截）**。骨架是结构，肉是横切关注点。

来自官方 AGENTS.md 的架构定位：

> middleware-based architecture，middleware 组件在 agent 各阶段拦截并修改行为，agent 状态和交互按顺序穿过 middleware 链，每个 middleware 可影响 system prompt 或执行的其他方面。

这段话有三个关键词，对应本章全部内容：**拦截**（wrapModelCall）、**按顺序穿过**（栈组装）、**影响 system prompt / 其他方面**（能力注入）。

## 二、middleware 栈组装

多个 middleware 依次套在 agent 外，状态和请求**按顺序穿过整条链**。顺序敏感--外层先拦截、最后执行后处理；内层最贴近 agent 循环。

```
              agent.invoke({ messages })
                        │
                        ▼
   ┌─────────────────────────────────────────────────┐
   │ [外] extraMiddleware（你追加的，最后注入）      │  ← 最外层先拦截
   ├─────────────────────────────────────────────────┤
   │      SummarizationMiddleware（太长就摘要）      │
   ├─────────────────────────────────────────────────┤
   │      SubAgentMiddleware  ★必需（task 派子任务） │
   ├─────────────────────────────────────────────────┤
   │      FilesystemMiddleware ★必需（read/write…）  │
   ├─────────────────────────────────────────────────┤
   │ [内] create_agent ← agent 循环（模型 <-> 工具） │  ← 最内层
   └─────────────────────────────────────────────────┘
                        │
                        ▼
                  LangGraph 运行时
```

**为什么顺序敏感**：

- **摘要要在文件 / 子任务之前**：先压缩历史，再让后续 middleware 基于精简后的状态工作，省 token。
- **工具注入顺序影响 systemPrompt 拼接**：每个 middleware 可以往 systemPrompt 追加自己的说明（Filesystem 加「用 read_file 读文件」、SubAgent 加「用 task 派子任务」），顺序决定说明的前后。
- **wrapModelCall 是洋葱模型**：外层先进入、最后退出；内层先执行模型调用、结果逐层外抛。和 langchainjs 的 LCEL 管道、Express/Koa 的 middleware 一个套路。

::: code-group

```typescript [TypeScript]
import { ChatOpenAI } from '@langchain/openai';
import { createDeepAgent } from 'deepagents';

// 默认栈已含必需 scaffolding + SummarizationMiddleware
// 你传的 middleware 会插入到合适位置
const agent = createDeepAgent({
  model: new ChatOpenAI({ model: 'gpt-4o', temperature: 0 }),
  systemPrompt: '你是研究助手，善于规划、读写文件、汇总结果。',
  // middleware: [...]  ← 你的自定义件，见第六节
});

// 状态 / 请求依次穿过：摘要 -> 子代理 -> 文件系统 -> agent 循环
const result = await agent.invoke({
  messages: [{ role: 'user', content: '把项目结构写到 tree.md' }],
});
```

```python [Python]
from langchain_openai import ChatOpenAI
from deepagents import create_deep_agent

# 默认栈已含必需 scaffolding + SummarizationMiddleware
# 你传的 middleware 会插入到合适位置
agent = create_deep_agent(
    model=ChatOpenAI(model='gpt-4o', temperature=0),
    system_prompt='你是研究助手，善于规划、读写文件、汇总结果。',
    # middleware=[...]  ← 你的自定义件，见第六节
)

# 状态 / 请求依次穿过：摘要 -> 子代理 -> 文件系统 -> agent 循环
result = agent.invoke({
    'messages': [{'role': 'user', 'content': '把项目结构写到 tree.md'}],
})
```

:::

> 对照 langgraph：栈不是图，没有边和条件路由。它是一条**固定的拦截链**，靠顺序而非拓扑决定行为。需要拓扑变化（动态跳转、并行扇出）时，退回 langgraph 手搓子图，再作为子代理挂回 harness（见 [06 篇](/deepagents/06-子代理Subagents)）。

## 三、内置 middleware 详解

`createDeepAgent` 默认给你装好一组 middleware。记住哪些**必需**、哪些**可换**：

| middleware               | 必需？ | 作用                                | 详见                       |
| ------------------------ | ------ | ----------------------------------- | -------------------------- |
| `FilesystemMiddleware`   | ★必需  | 注入 read/write/edit/ls/grep/glob 工具，接可插拔后端 | [04 篇](/deepagents/04-文件系统与沙箱后端) |
| `SubAgentMiddleware`     | ★必需  | 注入 task 工具，派子任务到隔离上下文 | [06 篇](/deepagents/06-子代理Subagents) |
| `SummarizationMiddleware` | 可移除 | 主动摘要 + 溢出兜底（ContextOverflow） | [05 篇](/deepagents/05-规划与上下文管理) |
| Skills 加载机制          | 可选   | 按需加载 SKILL.md 技能包            | [07 篇](/deepagents/07-Skills技能系统) |

源码里白纸黑字定义了必需集合：

```typescript
// profiles/harness/types.ts
export const REQUIRED_MIDDLEWARE_NAMES = new Set([
  'FilesystemMiddleware',
  'SubAgentMiddleware',
]);
```

这两个是 **scaffolding（脚手架）**--agent 的「文件草稿」和「子任务派发」是长任务 agent 的地基，移除后 harness 就不是 harness 了。所以尝试把它们写进 `excludedMiddleware` 会在**构造时 throw**（见第四节）。其余的（如 `SummarizationMiddleware`）不在集合里，可安全移除。

每个内置件一句话定位：

- **FilesystemMiddleware**：把 6 个文件工具（`read_file` / `write_file` / `edit_file` / `ls` / `grep` / `glob`）注入 agent，背后接一个可替换的 `BackendProtocol`（内存 / Deno / Daytona / QuickJS）。文件是 agent 的「外部记忆」，不占对话 token。
- **SubAgentMiddleware**：注入 `task` 工具，主 agent 用它把子任务派给一个**隔离上下文窗口**的子 agent，跑完只把结果合并回主状态，避免主上下文被细节撑爆。
- **SummarizationMiddleware**：在 `wrapModelCall` 里判断消息长度，超阈值就主动摘要；真溢出了捕获 `ContextOverflowError` 紧急摘要。这是长任务的保命件。
- **Skills 加载机制**：把 SKILL.md 描述的技能包**按需**（而非默认）注入--agent 判断需要某个技能时才加载其工具 / 脚本 / 参考资料，不占基础上下文。

> 四大支柱 = Filesystem + SubAgent + Summarization + Skills。它们全是 middleware，全可 override / replace（除两个必需的不能移除，但能换实现）。

## 四、移除与追加

`createDeepAgent`（以及 `registerHarnessProfile`）暴露两个旋钮：`excludedMiddleware` 删、`extraMiddleware` 加。

### excludedMiddleware：按 `.name` 移除

每个 middleware 都有 `.name` 属性（如 `'SummarizationMiddleware'`）。`excludedMiddleware` 接收名字数组，按名匹配移除：

::: code-group

```typescript [TypeScript]
import { ChatOpenAI } from '@langchain/openai';
import { createDeepAgent } from 'deepagents';

const agent = createDeepAgent({
  model: new ChatOpenAI({ model: 'gpt-4o' }),
  systemPrompt: '你是一个短对话助手，不需要摘要。',
  // 按 .name 移除：不要自动摘要
  excludedMiddleware: ['SummarizationMiddleware'],
});
```

```python [Python]
from langchain_openai import ChatOpenAI
from deepagents import (
    create_deep_agent,
    register_harness_profile,
    HarnessProfile,
    SummarizationMiddleware,
)

# Python 版按 class 移除：通过 profile 注册 excluded_middleware
register_harness_profile('gpt-4o', HarnessProfile(
    excluded_middleware={SummarizationMiddleware},  # 不要自动摘要
))

agent = create_deep_agent(
    model=ChatOpenAI(model='gpt-4o'),
    system_prompt='你是一个短对话助手，不需要摘要。',
)
```

:::

两条铁律（来自源码类型注释）：

1. **不能包含必需 scaffolding 名**（`FilesystemMiddleware` / `SubAgentMiddleware`）。写了会在**构造时 throw**，不是运行时--早失败早知道。
2. **默认 `[]`**（不移除任何件）。

> 类型定义原文：「Cannot include required scaffolding names (`FilesystemMiddleware`, `SubAgentMiddleware`) - attempting to do so throws at construction time.」

### extraMiddleware：追加，支持零参工厂

`extraMiddleware` 把额外 middleware **追加到用户 middleware 之后**（即更靠外）。两种形态：

::: code-group

```typescript [TypeScript]
// 形态 A：静态数组（每次构造共享同一批实例）
const agent = createDeepAgent({
  model: new ChatOpenAI({ model: 'gpt-4o' }),
  extraMiddleware: [myLoggingMiddleware],
});

// 形态 B：零参工厂（每次构造返回全新实例）
const agent2 = createDeepAgent({
  model: new ChatOpenAI({ model: 'gpt-4o' }),
  extraMiddleware: () => [createMyStatefulMiddleware()],
});
```

```python [Python]
from langchain_openai import ChatOpenAI
from deepagents import create_deep_agent

# 形态 A：直接传实例列表（无状态件可共享同一实例）
agent = create_deep_agent(
    model=ChatOpenAI(model='gpt-4o'),
    middleware=[my_logging_middleware],
)

# 形态 B：带状态的件，每次构造时传新实例
# （Python 无需工厂形态：class 自带实例状态，每次 new 即隔离）
agent2 = create_deep_agent(
    model=ChatOpenAI(model='gpt-4o'),
    middleware=[MyStatefulMiddleware()],  # 每次构造都是全新实例
)
```

:::

**什么时候必须用工厂**？当 middleware **带 mutable state**（可变状态）时。

::: code-group

```typescript [TypeScript]
// 一个带计数器的 middleware：统计本轮调用了几次模型
function createCallCounterMiddleware() {
  let callCount = 0; // ← 可变状态，每个 agent 实例应独立
  return createMiddleware({
    name: 'CallCounterMiddleware',
    wrapModelCall(request, handler) {
      callCount += 1;
      console.log(`第 ${callCount} 次调用模型`);
      return handler(request);
    },
  });
}

// ❌ 用静态数组：多个 agent 共享同一个闭包变量，计数串了
// extraMiddleware: [createCallCounterMiddleware()]  // 只构造一次！

// ✅ 用工厂：每次 createDeepAgent 都拿全新实例，状态隔离
const agent = createDeepAgent({
  model: new ChatOpenAI({ model: 'gpt-4o' }),
  extraMiddleware: () => [createCallCounterMiddleware()],
});
```

```python [Python]
from langchain_openai import ChatOpenAI
from deepagents import create_deep_agent


# 一个带计数器的 middleware：统计本轮调用了几次模型
# 实现深代理的 AgentMiddleware 协议（拦截模型调用用 wrap_model_call）
class CallCounterMiddleware:
    def __init__(self):
        self.call_count = 0  # ← 实例属性，每个 agent 实例独立

    def wrap_model_call(self, state, runtime, *, request, call_next):
        self.call_count += 1
        print(f'第 {self.call_count} 次调用模型')
        return call_next(request)


# Python 里无需工厂形态：class 自带实例状态，每次 new 就天然隔离
agent = create_deep_agent(
    model=ChatOpenAI(model='gpt-4o'),
    middleware=[CallCounterMiddleware()],  # 每次构造都是全新实例
)
```

:::

> 类比 langchainjs 的 RunnableLambda：无状态的可复用单例；有状态的每次 new。`extraMiddleware` 的工厂形态就是「每次 new」的等价物。默认 `[]`（不追加）。

## 五、harness profile：registerHarnessProfile

当你想给**同一个模型**统一一组 middleware 策略（比如「用 gpt-4o 就一律关掉摘要、挂上日志」），用 `registerHarnessProfile` 注册一个 profile：

::: code-group

```typescript [TypeScript]
import { registerHarnessProfile } from 'deepagents';

// 给某个模型注册默认 middleware 策略
registerHarnessProfile('gpt-4o', {
  excludedMiddleware: ['SummarizationMiddleware'], // 用这个模型就不要摘要
  extraMiddleware: () => [createLoggingMiddleware()], // 顺带挂日志
});

// 之后所有 model: 'gpt-4o' 的 createDeepAgent 都套用这套策略
const agent = createDeepAgent({
  model: 'gpt-4o',
  systemPrompt: '...',
});
```

```python [Python]
from deepagents import (
    create_deep_agent,
    register_harness_profile,
    HarnessProfile,
    SummarizationMiddleware,
)

# 给某个模型注册默认 middleware 策略
register_harness_profile('gpt-4o', HarnessProfile(
    excluded_middleware={SummarizationMiddleware},  # 用这个模型就不要摘要
    extra_middleware=[LoggingMiddleware()],         # 顺带挂日志
))

# 之后所有 model='gpt-4o' 的 create_deep_agent 都套用这套策略
agent = create_deep_agent(
    model='gpt-4o',
    system_prompt='...',
)
```

:::

**关键规则：profile 的 `excludedMiddleware` 优先于自定义替换。**

这条规则有个专门的测试守护，名字很直白：

```
lets profile middleware exclusions win over custom replacements
```

意思是：哪怕你在 `createDeepAgent` 里传入一个**自定义的同名 middleware**想替换掉默认的，只要 profile 把那个名字排除了，**排除规则仍生效**--栈里就是不会有那个名字的 middleware。源码测试片段：

```typescript
registerHarnessProfile('override-test:model', {
  excludedMiddleware: ['SummarizationMiddleware'],
});
const custom = createCustomSummarizationMiddleware();

createDeepAgent({
  model: 'override-test:model',
  middleware: [custom], // 想用自定义摘要件替换
});

const middleware = getMiddlewareStack('main');
// 断言：栈里就是没有 SummarizationMiddleware（哪怕你传了 custom）
expect(middleware.some((entry) => entry.name === 'SummarizationMiddleware')).toBe(false);
```

> 这条优先级是为了让运维 / 平台层能通过 profile **强制**某些策略（如「生产环境禁用某件」），不被业务层的自定义覆盖。记住：profile 的排除是「一票否决」。

## 六、自定义 middleware

### AgentMiddleware 接口

一个 middleware 本质是一个带 `name` 和若干钩子的对象。用 `createMiddleware` 工厂构造，主要钩子：

| 钩子              | 时机                     | 能干什么                                   |
| ----------------- | ------------------------ | ------------------------------------------ |
| `stateSchema`     | 声明期                   | 给 agent state 加字段（如 memoryContents） |
| `beforeAgent(state)` | agent 开始前          | 预加载 state（读文件、拉记忆），返回部分更新 |
| `wrapModelCall(request, handler)` | 模型调用前 | 拦截 / 改写请求（改 systemMessage、截断 messages、注入工具），再 `return handler(...)` |

`wrapModelCall` 是洋葱模型：外层先进入、把改写后的 request 交给 `handler`，handler 内部会调用更内层的 middleware，最终调用模型。这是拦截模型调用的**唯一入口**。

### 官方真实示例：MemoryMiddleware

源码里 `MemoryMiddleware` 是「在 wrapModelCall 里往 systemPrompt 追加内容」的范本：

```typescript
return createMiddleware({
  name: 'MemoryMiddleware',
  stateSchema: MemoryStateSchema,

  async beforeAgent(state) {
    // agent 开始前：从后端加载记忆到 state
    if ('memoryContents' in state && state.memoryContents != null) {
      return undefined; // 已加载，跳过
    }
    const contents = {};
    for (const path of sources) {
      const content = await loadMemoryFromBackend(backend, path);
      if (content) contents[path] = content;
    }
    return { memoryContents: contents }; // 部分更新 state
  },

  wrapModelCall(request, handler) {
    // 模型调用前：把记忆拼到 systemMessage 末尾
    const memoryContents = request.state?.memoryContents || {};
    const memorySection = formatMemory(memoryContents);

    const existing = request.systemMessage.content;
    const blocks = typeof existing === 'string'
      ? [{ type: 'text', text: existing }]
      : existing;

    const newSystemMessage = new SystemMessage({
      content: [...blocks, { type: 'text', text: memorySection }],
    });

    return handler({ ...request, systemMessage: newSystemMessage });
  },
});
```

模式很清晰：`beforeAgent` 预载 state → `wrapModelCall` 读 state、改 request、`return handler(改后的 request)`。

### 自定义示例：替换默认摘要

官方提供了 `createCustomSummarizationMiddleware()` 工厂，让你用自己的摘要逻辑替换默认件：

::: code-group

```typescript [TypeScript]
import { ChatOpenAI } from '@langchain/openai';
import { createDeepAgent, createCustomSummarizationMiddleware } from 'deepagents';

// 用工厂造一个自定义摘要件（可配阈值 / 摘要模型 / 提示词）
const customSummary = createCustomSummarizationMiddleware({
  // 你的配置：阈值、摘要用的模型、摘要提示词等
});

const agent = createDeepAgent({
  model: new ChatOpenAI({ model: 'gpt-4o' }),
  systemPrompt: '你是长任务研究助手。',
  middleware: [customSummary], // 注入自定义件
});
```

```python [Python]
from langchain_openai import ChatOpenAI
from deepagents import create_deep_agent, create_summarization_middleware

# 用工厂造一个自定义摘要件（可配摘要模型 / 后端等）
custom_summary = create_summarization_middleware(
    model=ChatOpenAI(model='gpt-4o-mini'),  # 用更便宜的模型做摘要
    # 其它配置：阈值、后端等
)

agent = create_deep_agent(
    model=ChatOpenAI(model='gpt-4o'),
    system_prompt='你是长任务研究助手。',
    middleware=[custom_summary],  # 注入自定义件
)
```

:::

如果想**完全手写**一个拦截模型调用的件（比如日志 / 限流 / 审计），照 `MemoryMiddleware` 的骨架来：

::: code-group

```typescript [TypeScript]
import { createMiddleware } from 'deepagents';

function createLoggingMiddleware() {
  return createMiddleware({
    name: 'LoggingMiddleware',

    wrapModelCall(request, handler) {
      // 拦截：记录每次模型调用的消息数
      const msgCount = request.messages?.length ?? 0;
      console.log(`[Logging] 即将调用模型，消息数=${msgCount}`);

      // 交给下一层（最终到模型）
      const result = handler(request);

      // 后处理（洋葱：内层返回后再做）
      console.log(`[Logging] 模型调用完成`);
      return result;
    },
  });
}

const agent = createDeepAgent({
  model: new ChatOpenAI({ model: 'gpt-4o' }),
  extraMiddleware: () => [createLoggingMiddleware()],
});
```

```python [Python]
from langchain_openai import ChatOpenAI
from deepagents import create_deep_agent


# 完全手写一个拦截模型调用的件（日志 / 限流 / 审计同理）
# 实现深代理的 AgentMiddleware 协议：拦截用 wrap_model_call
class LoggingMiddleware:
    def wrap_model_call(self, state, runtime, *, request, call_next):
        # 拦截：记录每次模型调用的消息数
        msg_count = len(request.get('messages', []))
        print(f'[Logging] 即将调用模型，消息数={msg_count}')

        # 交给下一层（最终到模型）
        result = call_next(request)

        # 后处理（洋葱：内层返回后再做）
        print('[Logging] 模型调用完成')
        return result


agent = create_deep_agent(
    model=ChatOpenAI(model='gpt-4o'),
    middleware=[LoggingMiddleware()],
)
```

:::

> 对照 langgraph：langgraph 里要实现「每次模型调用前后插逻辑」，你得包一层节点函数或在节点内手动埋点。Deep Agents 用 `wrapModelCall` 把这事标准化了--不用动图结构，挂个 middleware 就行。

## 七、middleware 如何组合

把前面几节拼起来，看一次 `invoke` 如何穿过整条链：

```
agent.invoke({ messages })
    │
    ▼
1. beforeAgent 阶段（各 middleware 预载 state）
   │  MemoryMiddleware.beforeAgent  → 加 memoryContents
   │  其它件.beforeAgent            → 各自预载
   └──> state 就绪
    │
    ▼
2. wrapModelCall 阶段（洋葱式拦截模型调用）
   │  [外] LoggingMiddleware.wrapModelCall      记录 → 调 handler
   │   [中] SummarizationMiddleware.wrapModelCall 判断摘要 → 调 handler
   │    [内] FilesystemMiddleware.wrapModelCall   注入文件工具说明 → 调 handler
   │      → create_agent 真正调模型
   │    ← 内层返回
   │   ← 中层后处理
   │  ← 外层后处理
   └──> 模型响应 / 工具调用循环
    │
    ▼
3. 工具执行（middleware 注入的工具被 agent 调用）
   │  调 write_file → FilesystemMiddleware 执行 → 写到 backend
   │  调 task       → SubAgentMiddleware 派子任务 → 结果合并回 state
   └──> 回到步骤 2 继续循环，直到模型判定完成
```

**state 是顺序传递的共享总线**：每个 middleware 在 `beforeAgent` 返回的部分更新会合并进 state，后续 middleware 和 agent 循环都能读到（如 `MemoryMiddleware` 写的 `memoryContents`，`wrapModelCall` 里就能从 `request.state` 取到）。这和 langgraph 的 State + Reducer 一个思路--状态是节点 / middleware 间的通信介质。

> 关键：middleware 之间**不直接调用**，只通过 state 和 request 间接协作。要共享数据就写进 state（声明 `stateSchema`），要改行为就改 request（在 `wrapModelCall` 里）。松耦合，可任意增删。

## 与 langgraph 对比

| 概念         | langgraph 手写                       | Deep Agents middleware                     |
| ------------ | ------------------------------------ | ------------------------------------------ |
| 扩展机制     | 加节点 / 加边 / 子图                 | 加 / 换 / 删 middleware                    |
| 拦截模型调用 | 包一层节点函数 / 手动埋点            | `wrapModelCall(request, handler)` 标准化   |
| 改系统提示   | 在节点里拼 messages                  | middleware 在 wrapModelCall 改 systemMessage |
| 预载状态     | 节点里读外部 Store                   | `beforeAgent(state)` 钩子                  |
| 共享数据     | State + Reducer                      | stateSchema + state（同一套）              |
| 组合方式     | 拼图拓扑（条件边 / Send / 子图）     | 套栈，顺序穿过（洋葱模型）                 |
| 移除能力     | 删节点 / 删边（改图）                | `excludedMiddleware: ['Name']`（按名）     |
| 复用带状态件 | 每次 new 一个节点函数                | `extraMiddleware: () => [new 件]`（工厂）  |
| 平台级策略   | 无直接对应                           | `registerHarnessProfile`（排除优先）       |

> 一句话：langgraph 用**结构**（节点 + 边）表达「怎么走」，Deep Agents 用**横切**（middleware 栈）表达「加什么能力」。两者不冲突--middleware 包在最内层的 `create_agent`（一张 langgraph 图）外面，需要复杂拓扑时随时退回 langgraph 手搓子图。

## 常见陷阱与最佳实践

- **试图移除必需 scaffolding**：把 `'FilesystemMiddleware'` / `'SubAgentMiddleware'` 写进 `excludedMiddleware` 会在**构造时 throw**。这俩是地基，要换实现就传自定义同名件，别排除。
- **带状态的 middleware 用静态数组**：`extraMiddleware: [createXxxMiddleware()]` 只构造一次，多个 agent 实例共享闭包变量，状态会串。有 mutable state 一律用工厂 `() => [...]`。
- **以为 middleware 之间能直接调用**：middleware 只通过 state + request 协作，不直接引用彼此。要共享数据就声明 `stateSchema` 写进 state，别想「从 middleware A 调 middleware B 的方法」。
- **忽略 wrapModelCall 的洋葱顺序**：外层先进入、最后退出。日志 / 审计放外层，摘要 / 工具注入放内层更贴近模型。顺序错了（如日志在摘要内层）会漏记录被截断前的状态。
- **profile 排除被自定义替换「绕过」的错觉**：哪怕你传了同名 custom 件，只要 profile 排除了那个名字，栈里就是没有。别花时间调试「为什么我的 custom 没生效」--先查 profile。
- **移除 SummarizationMiddleware 后跑长任务**：摘要件可移除不代表该随便移。长任务几百轮下来必爆 token，移了就得自己兜底（外部截断 / 换更大窗口模型），否则跑到一半 `ContextOverflowError`。
- **middleware 名字拼写错**：`excludedMiddleware` 按 `.name` 字符串匹配，拼写错（如 `'Summarization'` 漏 `Middleware`）静默不生效--既不报错也不移除。复制源码常量名最稳。

## 速查表

| 项                          | 关键信息                                                                |
| --------------------------- | ----------------------------------------------------------------------- |
| 核心 API                    | `createDeepAgent({ model, tools, systemPrompt, middlewares, skills, memory })` |
| 移除 middleware             | `excludedMiddleware: string[]`（按 `.name` 匹配，默认 `[]`）            |
| 追加 middleware             | `extraMiddleware: AgentMiddleware[] \| (() => AgentMiddleware[])`（默认 `[]`） |
| 必需 scaffolding（不可移除）| `FilesystemMiddleware` / `SubAgentMiddleware`（构造时 throw 守护）       |
| 可移除的                    | `SummarizationMiddleware` 等                                             |
| 注册平台策略                | `registerHarnessProfile(model, { excludedMiddleware, extraMiddleware })` |
| profile 排除优先级          | 高于自定义替换（profile excluded 一票否决）                              |
| 创建 middleware             | `createMiddleware({ name, stateSchema?, beforeAgent?, wrapModelCall? })` |
| 拦截模型调用                | `wrapModelCall(request, handler)` → `return handler(改后的 request)`    |
| 预载 state                  | `beforeAgent(state)` → 返回部分更新                                      |
| 自定义摘要工厂              | `createCustomSummarizationMiddleware()`                                  |
| 组合模式                    | 洋葱模型，state 顺序传递，松耦合                                         |

## 小结

- middleware 是 Deep Agents **唯一的扩展机制**：包裹 agent 的拦截层，能加工具、改系统提示、拦截模型调用。对照 langgraph 的节点 / 边是「结构」，middleware 是「横切关注点」。
- 栈按顺序穿过：外层先拦截、内层最贴 agent 循环。`beforeAgent` 预载 state，`wrapModelCall` 洋葱式拦截模型调用，state 是共享总线。
- 内置件里 `FilesystemMiddleware` / `SubAgentMiddleware` 是**必需 scaffolding**（构造时 throw 守护），`SummarizationMiddleware` 等可移除。
- `excludedMiddleware` 按名移除，`extraMiddleware` 追加（带状态用工厂）；`registerHarnessProfile` 注册平台策略，其排除规则**优先于自定义替换**。
- 自定义件照 `createMiddleware({ name, beforeAgent, wrapModelCall })` 骨架写，`wrapModelCall(request, handler)` 是拦截模型调用的唯一入口。

> middleware 不改图结构，只在调用前后插逻辑--这是它与 langgraph 节点的本质分野。需要拓扑变化时退回 langgraph，需要横切能力时挂 middleware。

下一篇，回答「harness 内部到底有没有路由」--固定循环为何不做条件路由、需要路由时四层外包（子图 / name / prefix / thread_id）--见 [03 路由与编排](/deepagents/03-路由与编排)。
