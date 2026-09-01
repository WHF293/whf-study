# AI 学习路线：从科普到 harness 的全链路地图

> 这套笔记收录了** 9 个 AI 相关系列、150+ 篇笔记**，横跨科普、概念、实战、原理、框架、编排、模式与生态。
> 本篇是**总路线图**：告诉你先学什么、后学什么、每个阶段解决什么问题、学完能自测什么。
> 所有链接都指向本站内的对应笔记，按顺序点下去就是一条完整的学习路径。

---

## 一句话总路线

> **先建立直觉（what-is-ai），再掌握语言（AI-base），然后裸调看穿本质（node-llm），
> 借框架省力（langchainjs），用图编排驯服复杂（langgraph），
> 最后用 harness 开箱即用（deepagents），拿设计模式沉淀方法论（agent-design-patterns），
> 往生态延伸（ai-plugin），向源码深挖（pi / opencode）。**

---

## 全景路线图

```
 阶段 0            阶段 1            阶段 2              阶段 3
 科普筑基          概念地基          实战三板斧          裸调原理
 (建立直觉)        (掌握语言)        (动手出活)          (看穿本质)
 what-is-ai   →   AI-base 01-06  →  AI-base 07-19   →  node-llm
 (16 篇)          (LLM/Token/…     (FC/MCP/Skill      (原生 fetch 裸调
                   /Prompt/Tool)     实战 + 综合)        OpenAI API)
                                                            │
              ┌─────────────────────────────────────────────┘
              ▼
 阶段 4            阶段 5            阶段 6              阶段 7
 框架工程化        图编排            harness 成品        模式沉淀
 (省力杠杆)        (驯服复杂)        (开箱即用)          (方法论)
 langchainjs  →   langgraph      →  deepagents       →  agent-design-patterns
 (LCEL/组件/       (State/Node/      (middleware/文件    (《Agentic Design
  RAG/记忆)         Edge/多 Agent)    系统/子代理)        Patterns》全书)
                                                            │
              ┌─────────────────────────────────────────────┘
              ▼
 阶段 8            支线 A            支线 B
 生态扩展          源码解剖          服务端地基
 (做插件)          (读实现)          (上生产)
 ai-plugin    →   pi / opencode     server-base / nestjs / fastapi
 (跨平台兼容       (agent harness    (微服务/Redis/Kafka/
  Claude/Codex/    真实源码)          部署，AI 服务的
  Cursor)                             运行时底座)
```

**为什么是这个顺序**：每个阶段都假设你已掌握上一阶段的语言。比如 langgraph 假设你知道「工具调用循环」（AI-base 实战篇手写过）；deepagents 假设你会用 StateGraph 搭图（langgraph 手写过）。跳级可以，但要接受「看得懂结论、看不懂推导」的代价。

---

## 阶段 0：科普筑基 —— what-is-ai

| 系列 | 篇幅 | 定位 |
| ---- | ---- | ---- |
| [AI 是怎么回事](/what-is-ai/) | 16 篇 | 零基础科普，讲人话 |

**解决什么问题**：AI 到底是什么？为什么它有时聪明有时蠢？它说的活该信几分？——**不动代码，只建直觉**。神经网络、训练、注意力、幻觉这些词，读完能跟外行讲明白。

**核心内容**：AI 聪明在哪 / 怎么读懂文字 / 为什么突然变厉害 / 神经网络是什么 / 为什么会撒谎 / 到底有多聪明 / 能不能创造 / 怎么跟 AI 协作不翻车。

**适合谁**：完全零基础，或者「会用 ChatGPT 但不知道背后发生了什么」的人。

**自测检查点**：
- [ ] 能用一段话向非技术朋友解释 LLM 为什么会「一本正经地胡说八道」
- [ ] 能说出 AI 的能力边界（哪些任务它强、哪些它弱、为什么）

---

## 阶段 1：概念地基 —— AI-base 第一~二章

| 笔记 | 主题 |
| ---- | ---- |
| [01 - LLM 是什么](/AI-base/01-LLM是什么) | 大模型的定义与工作方式 |
| [02 - Token 详解](/AI-base/02-Token详解) | 计费与长度的基本单位 |
| [03 - Context 上下文](/AI-base/03-Context上下文) | 模型的「工作记忆」与窗口限制 |
| [04 - Prompt 详解](/AI-base/04-Prompt详解) | 怎么跟模型说话才有效 |
| [05 - Tool 与 Function Calling](/AI-base/05-Tool与FunctionCalling) | 让模型调用外部能力的机制 |
| [06 - Agent 的本质](/AI-base/06-Agent的本质) | 从「一问一答」到「循环决策」 |

**解决什么问题**：把科普阶段的直觉**翻译成工程语言**。Token、Context、Prompt、Tool、Agent 这五个词是后面所有系列的通用词汇表——node-llm 谈 token 计费，langgraph 谈上下文管理，deepagents 谈 agent harness，全部建立在这五个概念上。

**自测检查点**：
- [ ] 能解释为什么 Context 窗口满了之后模型会「失忆」
- [ ] 能说清 Function Calling 和 MCP 的关系（提示：一个是机制，一个是协议）

---

## 阶段 2：实战三板斧 —— AI-base 第三~五章

| 主题 | 笔记 | 产出 |
| ---- | ---- | ---- |
| Function Calling 实战 | [07 定义与执行](/AI-base/07-实战FunctionCalling-定义与执行) → [08 多轮循环](/AI-base/08-实战FunctionCalling-多轮循环) → [09 错误处理与并行](/AI-base/09-实战FunctionCalling-错误处理与并行) | 手写最小 Agent 循环 |
| MCP 实战 | [10 协议全景](/AI-base/10-MCP协议全景) → [11 数据获取](/AI-base/11-实战MCP-数据获取) → [12 系统命令执行](/AI-base/12-实战MCP-系统命令执行) → [13 网络搜索](/AI-base/13-实战MCP-网络搜索) → [14 集成与调试](/AI-base/14-实战MCP-集成与调试) | 接入真实 MCP server |
| Skill 实战 | [15 Skill 全景](/AI-base/15-Skill全景) → [16 三要素](/AI-base/16-Skill三要素) → [17 完整案例](/AI-base/17-实战Skill-完整案例) | 给 Agent 装技能包 |
| 收尾 | [18 三者关系与选型](/AI-base/18-三者关系与选型) → [19 综合实战](/AI-base/19-综合实战) | FC / MCP / Skill 怎么选 |

**解决什么问题**：**用最少的抽象层动手**。不引框架，直接拿 SDK 写出一个能循环调工具的 Agent。这一步至关重要——后面所有框架（LangChain/LangGraph/deepagents）封装的都是你在这里手写的东西，见过原件才认得出包装。

**自测检查点**：
- [ ] 手写过「模型返回 tool_call → 执行 → 把结果喂回去 → 循环直到没有 tool_call」的完整循环
- [ ] 能说出 MCP 相比直接 Function Calling 的核心优势（标准化 / 跨应用复用）

---

## 阶段 3：裸调原理 —— node-llm

| 系列 | 篇幅 | 定位 |
| ---- | ---- | ---- |
| [node-llm 学习笔记](/node-llm/) | 9 篇 | Node 原生 `fetch` 裸调 OpenAI，零框架 |

**解决什么问题**：把阶段 2 的实战**打穿到底层**。你会亲手处理：请求体构造、SSE 流式解析、消息历史维护、工具调用循环、向量数据库与语义检索、长期记忆与 RAG，最后封装一个自己的简易 SDK。

**核心路径**：[最小请求](/node-llm/01-最小请求与响应解析) → [系统提示词与角色](/node-llm/02-系统提示词与消息角色) → [多轮对话](/node-llm/03-多轮对话与历史维护) → [工具调用循环](/node-llm/04-工具调用与Agent循环) → [向量库](/node-llm/05-向量数据库与语义检索) → [RAG 与记忆](/node-llm/06-长期记忆与RAG) → [最小案例](/node-llm/07-整合最小可用案例) → [封装 SDK](/node-llm/08-封装为简易版SDK) → [SSE 流式](/node-llm/09-流式输出与SSE解析)

**为什么重要**：deepagents 的 SummarizationMiddleware 在防上下文爆炸、RAG 在检索增强——这些高级概念的全部原料，都在这一层。**这是全站性价比最高的一个系列**：9 篇笔记换来对一切 LLM 应用的祛魅。

**自测检查点**：
- [ ] 不查资料能徒手写出「带工具调用的多轮对话」的请求组装逻辑
- [ ] 能解释流式输出时 SSE 每个 `data:` 块里有什么

---

## 阶段 4：框架工程化 —— langchainjs

| 系列 | 篇幅 | 定位 |
| ---- | ---- | ---- |
| [LangChain.js 学习笔记](/langchainjs/) | 11 篇 | 组件化 + LCEL 管道 |

**解决什么问题**：node-llm 里你手写的消息维护、工具注册、检索流程，在这里全部变成**现成组件**。学的是「别人已经把轮子造好了，怎么组合」。

**与上一层的对照**：

| 你在 node-llm 手写的 | langchainjs 给你的 |
| ---- | ---- |
| fetch + 请求体组装 | ChatOpenAI / ChatAnthropic 模型抽象 |
| 手动拼消息数组 | PromptTemplate / MessagesPlaceholder |
| 手写工具执行循环 | `createToolCallingAgent` + AgentExecutor |
| 手写向量检索 | Embeddings + VectorStore |
| 手动维护历史 | RunnableWithMessageHistory |

**核心路径**：[LCEL 心智模型](/langchainjs/01-入门与LCEL心智模型) → [核心组件](/langchainjs/02-核心组件) → [LCEL 进阶](/langchainjs/03-LCEL进阶) → [工具与 Agent](/langchainjs/04-工具与Agent) → [LangGraph 图编排](/langchainjs/05-LangGraph图编排) → [RAG](/langchainjs/06-RAG检索增强) → [记忆持久化](/langchainjs/07-记忆与持久化) → [MCP 注册原理](/langchainjs/08-MCP协议与注册原理) → [Skills 渐进式披露](/langchainjs/09-Skills渐进式披露原理) → [RAG 进阶](/langchainjs/10-RAG进阶与优化) → [问题解答](/langchainjs/11-问题解答)

**自测检查点**：
- [ ] 能用 LCEL 的 `|` 管道符串起「提示词 → 模型 → 输出解析器」
- [ ] 能说出什么时候**不该**用框架（提示：一次性脚本、需要极致控制时，回到 node-llm 的裸调）

---

## 阶段 5：图编排 —— langgraph

| 系列 | 篇幅 | 定位 |
| ---- | ---- | ---- |
| [LangGraph 学习笔记](/langgraph/) | 12 篇 | 状态图编排，驯服循环与分支 |

**解决什么问题**：LangChain 的链是 DAG（无环），但 Agent 的本质是**带循环的图**——工具调用失败要重试、任务没完成要继续、人类审批后要恢复。LangGraph 用 StateGraph + Reducer 把「状态如何在节点间流动」变成一等公民。

**核心路径**：[入门与核心概念](/langgraph/01-入门与核心概念) → [状态与 Reducer](/langgraph/02-状态与Reducer) → [节点边与条件路由](/langgraph/03-节点边与条件路由) → [Agent 与工具](/langgraph/04-Agent与工具) → [持久化与记忆](/langgraph/05-持久化与记忆) → [人机协作](/langgraph/06-人机协作) → [流式输出](/langgraph/07-流式输出) → [多 Agent 编排](/langgraph/08-多Agent编排) → [复杂状态管理](/langgraph/09-复杂状态管理) → [复杂路由设计](/langgraph/10-复杂路由设计) → [人机协作深度](/langgraph/11-人机协作深度) → [上下文管理](/langgraph/12-上下文管理)

**为什么是分水岭**：这一层学完，你就从「会用 AI API 的开发者」变成「能设计多智能体系统的工程师」。deepagents 整个系列都建立在它之上。

**自测检查点**：
- [ ] 能解释 Reducer 为什么是解决「并发节点写同一状态」的关键
- [ ] 能画出带 interrupt（人工审批）的图，并说清 checkpoint 恢复的流程

---

## 阶段 6：harness 成品 —— deepagents

| 系列 | 篇幅 | 定位 |
| ---- | ---- | ---- |
| [DeepAgents 学习笔记](/deepagents/) | 11 篇 | 开箱即用 agent harness（JS/TS 版） |

**解决什么问题**：长任务自治 Agent 需要的东西——文件系统做草稿、子代理隔离上下文、自动摘要防爆上下文、Skills 跨 agent 复用——langgraph 里你都得手搓。deepagents 把这些**打包成一套带默认值、每一块都能 override 的 harness**，而扩展机制只有一个：**middleware**。

**学习顺序建议**：

1. [入门与 harness 心智模型](/deepagents/01-入门与harness心智模型)：三层架构，先建全局观
2. [Middleware 架构与扩展](/deepagents/02-Middleware架构与扩展) → [路由与编排](/deepagents/03-路由与编排) → [文件系统与沙箱](/deepagents/04-文件系统与沙箱后端)：会用
3. [规划与上下文管理](/deepagents/05-规划与上下文管理) → [子代理](/deepagents/06-子代理Subagents) → [Skills](/deepagents/07-Skills技能系统) → [记忆与人机协作](/deepagents/08-记忆与人机协作) → [工具 MCP 与生产部署](/deepagents/09-工具MCP与生产部署)：四大支柱逐个拆
4. [Middleware 实现原理（进阶）](/deepagents/11-Middleware实现原理)：**能造**——wrapModelCall 洋葱模型、stateSchema 冲突陷阱、langgraph 织入机制
5. [横向对比与选型指南](/deepagents/10-对比Claude与SpringAIAlibaba)：知道什么时候不用它

**自测检查点**：
- [ ] 能手写一个自定义 middleware 往 system prompt 注入信息（第 11 篇的实战节）
- [ ] 能说出 deepagents 相比直接用 langgraph 的取舍（默认值带来的速度 vs 主见的约束）

---

## 阶段 7：模式沉淀 —— agent-design-patterns

| 系列 | 篇幅 | 定位 |
| ---- | ---- | ---- |
| [智能体设计模式](/agent-design-patterns/) | 21 章 + 7 附录 | 《Agentic Design Patterns》全书笔记 |

**解决什么问题**：前面全是「术」，这一层是「道」。提示词链、路由、并行、反思、规划、多智能体协作——这些模式不绑定任何框架，是**跨框架通用的设计词汇**。学完你会发现：deepagents 的内置 middleware 每一个都是某个模式的标准实现。

**怎么读**：不需要按章节顺序通读，更推荐**当字典**——你在某个系列里遇到一个概念（比如 langgraph 的 interrupt），来这里找对应模式（第 13 章人机协同）横向对照。

**四大部分**：[核心模式](/agent-design-patterns/01-提示词链)（链/路由/并行/反思/工具/规划/多智能体）· [认知机制](/agent-design-patterns/08-记忆管理)（记忆/学习/MCP/目标监控）· [容错与扩展](/agent-design-patterns/12-异常处理与恢复)（异常恢复/人机协同/RAG）· [高级架构](/agent-design-patterns/15-智能体间通信A2A)（A2A/资源感知/推理/Guardrails/评估）

---

## 阶段 8：生态扩展 —— ai-plugin

| 系列 | 篇幅 | 定位 |
| ---- | ---- | ---- |
| [AI Plugin 开发](/ai-plugin/) | 14 篇 | 以 obra/superpowers 为案例的跨平台插件 |

**解决什么问题**：前面你造 Agent；这一层你给**别人造好的 Agent**（Claude Code / Codex / Cursor / OpenCode / Gemini）写扩展。SKILL.md 按需加载、Hooks 生命周期注入、跨平台 adapter——一套技能写一次，处处能跑。

**核心路径**：[概念与生态地图](/ai-plugin/01-Plugin概念与生态地图) → [SKILL.md 系统](/ai-plugin/04-SKILLmd系统按需加载指令) → [Hooks 体系](/ai-plugin/05-Hooks体系会话生命周期注入) → [第一个 skill](/ai-plugin/07-编写你的第一个skill) → [跨平台 adapter](/ai-plugin/06-跨平台adapter) → [端到端实战](/ai-plugin/12-端到端实战代码评审plugin)

**前置**：建议至少完成阶段 2 的 Skill 实战（AI-base 15-17 篇），概念上是同一条脉络。

---

## 支线 A：源码解剖 —— pi / opencode

| 系列 | 定位 |
| ---- | ---- |
| [Pi 源码学习](/pi/) | 开源 agent harness「pi」的完整源码笔记：pi-ai / pi-agent-core / pi-coding-agent / pi-tui / pi-server |
| [opencode 源码学习](/opencode/) | 筹备中 |

**什么时候读**：完成阶段 6（deepagents）之后。你会带着「middleware 应该怎么设计」「provider 该怎么抽象」这些问题去读真实生产级源码，每一步都有对照。deepagents 第 11 篇的洋葱模型，在 pi 的源码里能看到工业级实现。

---

## 支线 B：服务端地基 —— server-base / nestjs / fastapi

| 系列 | 定位 |
| ---- | ---- |
| [server-base](/server-base/) | 微服务 / 分布式 / Nginx / Redis / Kafka / MQ / 集群 / 部署 |
| [NestJS](/nestjs/) | Node 服务端框架：模块 / 守卫 / 拦截器 / Prisma / WebSocket |
| [FastAPI](/fastapi/) | Python 服务端框架：Pydantic / 依赖注入 / OAuth2 / 流式响应 |

**什么时候读**：deepagents 第 9 篇（[工具 MCP 与生产部署](/deepagents/09-工具MCP与生产部署)）会撞上「上生产」这三个字——ACP 服务器、流式响应、鉴权、部署，全是服务端功课。这条支线就是为它准备的，按需插入，不必提前学。

---

## 时间预估与学习节奏

按**每天 1~1.5 小时业余时间**估算：

| 阶段 | 系列 | 建议时长 | 节奏 |
| ---- | ---- | ---- | ---- |
| 0 | what-is-ai | 1 周 | 通勤路上读，当放松 |
| 1 + 2 | AI-base | 2~3 周 | 每篇代码都要亲手跑 |
| 3 | node-llm | 2 周 | 全站重点，慢一点没关系 |
| 4 | langchainjs | 2~3 周 | 对照 node-llm 学 |
| 5 | langgraph | 3~4 周 | 全站难点，多画图 |
| 6 | deepagents | 2~3 周 | 对照 langgraph 学 |
| 7 | agent-design-patterns | 并行穿插 | 当字典查，不通读 |
| 8 | ai-plugin | 2 周 | 项目驱动 |
| **合计** | | **约 4~6 个月** | |

---

## 三条学习建议

1. **别跳过手写阶段（阶段 2~3）**。直接上框架的人，调试时面对的是三层抽象叠加的黑箱；手写过的人面对的是自己认识的代码。这是全站所有系列反复强调的分水岭。
2. **每学一层，回头对照一层**。学 langchainjs 时对照 node-llm（它封装了什么？），学 deepagents 时对照 langgraph（它帮你搓了什么？）——每个系列的目录索引页都写了「与前后系列的关系」，就是为这个设计的。
3. **以产出倒逼输入**。每个阶段结束做一个能跑的小东西：阶段 2 结束做一个天气查询 Agent；阶段 3 结束做带记忆的 CLI 聊天；阶段 5 结束做多 Agent 协作 demo；阶段 6 结束用 deepagents 复刻阶段 5 的 demo，体感差距。

---

## 常见问题

**Q：我是前端，只想快速上手做 AI 应用，最短路径是什么？**

what-is-ai（挑感兴趣的读）→ AI-base 01-06 → AI-base 07-09（FC 实战）→ deepagents 01-02 → deepagents 05-09。约 3~4 周，能做出能跑的东西，代价是对底层是黑箱。

**Q：Python 版怎么办？**

本站实战系列以 JS/TS 为主。概念层（阶段 0/1/7）完全语言无关；框架层 LangChain/LangGraph/deepagents 均有 Python 版且 API 形态相近，概念可直接迁移。FastAPI 系列（支线 B）是 Python 侧的补充。

**Q：先学 agent-design-patterns 还是先学框架？**

先框架（阶段 4~6）再读模式。模式是「从实现里抽出来的经验」，没见过实现直接读模式，只能背名字；见过实现再读，每一条都是「哦，原来我做过的事叫这个名字」。

---

## 下一步

从 [AI 是怎么回事](/what-is-ai/) 开始，或者如果你已有基础，直接跳到 [AI-base 目录索引](/AI-base/)。

> 这条路线没有终点——harness 之上还有源码（pi / opencode），模式之外还有新论文。地图会过时，但「手写 → 封装 → 模式」这个学习顺序不会。去跑起来吧！🚀
