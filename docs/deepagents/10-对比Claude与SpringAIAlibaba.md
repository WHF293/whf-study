# 10 - 横向对比：Deep Agents vs Claude Code vs Spring AI Alibaba

> 🔗 **全系列收尾篇。** 前九篇我们把 Deep Agents 的 harness 拆了个透（[middleware](/deepagents/02-Middleware架构与扩展) / [路由](/deepagents/03-路由与编排) / [文件系统](/deepagents/04-文件系统与沙箱后端) / [子代理](/deepagents/06-子代理Subagents) / [Skills](/deepagents/07-Skills技能系统) / [上下文管理](/deepagents/05-规划与上下文管理) / [记忆人机](/deepagents/08-记忆与人机协作) / [工具部署](/deepagents/09-工具MCP与生产部署)）。这一篇跳出 Deep Agents 本身，把它和它「致敬」的 Claude Code、面向企业 Java 的 Spring AI Alibaba 放一起，看各自什么场景该用谁。

## 本章概述

> 同样是「做 AI Agent」，三个项目其实不在同一层：Claude Code 是**成品级 agent 产品**，Deep Agents 是**框架级 agent harness**，Spring AI Alibaba 是**平台级 AI 应用框架**。把它们当同类直接比「谁强」是错位的--正确的问法是「我要成品、要框架、还是要平台」。本篇先分清层次，再逐个拆优势与不足，最后给选型决策。

## 一、先分清层次：成品 / 框架 / 平台

这是本篇最重要的认知，先建立它，后面的对比才不会跑偏。

| 项目                  | 层次                 | 一句话定位                                 | 模型                | 开源    | 语言生态             |
| --------------------- | -------------------- | ------------------------------------------ | ------------------- | ------- | -------------------- |
| **Claude Code**       | 成品级 agent 产品    | 装上就能用的通用 agent（CLI/IDE/桌面/Web） | 绑定 Claude（闭源） | ❌ 闭源 | 多端产品             |
| **Deep Agents**       | 框架级 agent harness | 一组可插拔 middleware，自己组装 agent      | 模型无关            | ✅ 开源 | JS/TS（也有 Python） |
| **Spring AI Alibaba** | 平台级 AI 应用框架   | Spring 生态的 AI 应用开发平台 + 通义全家桶 | 默认通义，可换      | ✅ 开源 | Java/Spring Boot     |

> 类比（呼应 [01 篇](/deepagents/01-入门与harness心智模型) 的发动机/裸车/整车）：
>
> - **Claude Code** = 4S 店精装整车：只能买指定款，但精装最好开、上路最快
> - **Deep Agents** = 改装车套件：发动机（LangGraph）+ 套件（middleware）都给你，自己组装，每个零件能换
> - **Spring AI Alibaba** = 商用车底盘平台：面向企业运营，重 4S 体系（Spring 全家桶）、重合规、重集成

**关键**：三者不是「同一个赛道的竞品」。Claude Code 卖的是**开箱体验 + 强模型**；Deep Agents 卖的是**可控可改的 agent 内核**；Spring AI Alibaba 卖的是**企业 Java 生态 + 通义设施**。选型先选层次，再比细节。

## 二、三方速写

### Claude Code（Anthropic）

Anthropic 官方的通用 agent 产品，正是 Deep Agents 官方 README 里写的灵感来源（"Inspired by Claude Code"）。形态上是 CLI / IDE 扩展 / 桌面 / Web 多端产品，背后是 Claude 模型 + 一套成熟的 agent harness。生态完整：Subagents（子代理）、Skills（技能包）、MCP（工具协议）、Hooks（生命周期钩子）、Plan mode（规划）、Memory（CLAUDE.md 持久记忆）、Permissions（权限沙箱）。

> 对照本系列：你会发现 Claude Code 的 Subagents / Skills / MCP / Memory / 权限审批，几乎和 Deep Agents 的 [06 子代理](/deepagents/06-子代理Subagents) / [07 Skills](/deepagents/07-Skills技能系统) / [09 MCP](/deepagents/09-工具MCP与生产部署) / [08 记忆](/deepagents/08-记忆与人机协作) / [08 人机协作](/deepagents/08-记忆与人机协作) 一一对应。**不是巧合--Deep Agents 就是把这些「让通用 agent 好用」的能力，从 Claude Code 式的成品里提炼成开源 middleware。**

### Deep Agents（LangChain）

本系列主角。LangChain 出品的开源 agent harness，套在 LangGraph 的 `create_agent` 之上，把文件系统、子代理、上下文管理、Skills 打包成可插拔 middleware。模型无关（接 OpenAI / Anthropic / 通义 / 本地任意），每一块能 override/replace。详见 [01 篇](/deepagents/01-入门与harness心智模型)。

### Spring AI Alibaba（阿里）

阿里基于 Spring AI 的扩展框架。Spring AI 是 Spring 官方的 AI 应用开发标准抽象（ChatClient / Advisor / Memory / RAG / Tool Calling / MCP），Spring AI Alibaba 在其上叠加：通义全系模型接入（Qwen / 百炼 / DashScope）、Graph 图编排（节点/边/条件路由）、多 Agent 协作、阿里云设施（向量检索 / OSS / Nacos）、可观测与国内合规。面向 Java/Spring Boot 企业级 AI 应用。

> 说明：本篇对 Spring AI Alibaba 的描述基于其公开定位与核心能力层级，具体 API / 版本以[官方文档](https://java2ai.com/)为准（和本系列一贯原则一致：笔记当地图，官方文档当字典）。

## 三、能力矩阵对比

按维度逐项对比。✅ = 一等公民/原生 · ⚪ = 能做但要自己搭 · ❌ = 不主打/不支持。

| 维度                    | Claude Code      | Deep Agents                                                            | Spring AI Alibaba       |
| ----------------------- | ---------------- | ---------------------------------------------------------------------- | ----------------------- |
| 形态                    | 成品产品（多端） | 库/框架                                                                | 框架 + 平台             |
| 模型绑定                | 仅 Claude        | 任意                                                                   | 默认通义，可换          |
| 开源可改                | ❌ 闭源黑盒      | ✅ 全可 override/replace                                               | ✅ 开源                 |
| Agent 自主循环          | ✅ 成熟          | ✅ 内置                                                                | ⚪ Graph 里搭           |
| 文件系统即上下文        | ✅               | ✅ 一等公民（[04 篇](/deepagents/04-文件系统与沙箱后端)）              | ⚪ 自己接               |
| 子代理隔离上下文        | ✅ Subagents     | ✅ task 工具（[06 篇](/deepagents/06-子代理Subagents)）                | ⚪ 多 Agent 框架        |
| Skills 按需加载         | ✅               | ✅ SKILL.md（[07 篇](/deepagents/07-Skills技能系统)）                  | ⚪ 自行设计             |
| 上下文自动摘要/兜底     | ✅               | ✅ SummarizationMiddleware（[05 篇](/deepagents/05-规划与上下文管理)） | ⚪ 自己实现             |
| 人机协作 interrupt/审批 | ✅               | ✅ interruptOn（[08 篇](/deepagents/08-记忆与人机协作)）               | ⚪ Graph 里实现         |
| 图编排（节点/边/条件）  | 内部黑盒         | 继承 LangGraph（[lg/03](/langgraph/03-节点边与条件路由)）              | ✅ Graph 原生           |
| RAG / 向量检索          | ⚪ 工具接        | ⚪ 工具接                                                              | ✅ 原生全家桶           |
| MCP 支持                | ✅               | ✅（[09 篇](/deepagents/09-工具MCP与生产部署)）                        | ✅                      |
| 企业生态集成            | 弱               | 中                                                                     | ✅ Spring/Nacos/阿里云  |
| 国内合规/私有化         | ❌ 受限          | ⚪ 自部署                                                              | ✅ 阿里云国内区         |
| 可观测                  | ✅               | ✅ LangSmith                                                           | ✅ Spring Observability |
| 上手成本                | 最低（装即用）   | 中（要懂 LangGraph）                                                   | 中高（要懂 Spring）     |
| 生产案例成熟度          | ✅ 大规模商用    | 较新                                                                   | ✅ 企业落地多           |

> 读这张表的窍门：**左半边（agent 自治能力）Claude Code 和 Deep Agents 打平且领先；右半边（企业集成/合规/RAG）Spring AI Alibaba 领先。** 各自强项正好分布在不同的需求轴上。

## 四、Claude Code：优势与不足

### 优势

- **开箱即用的体验最成熟**：装上就能用，CLI/IDE/桌面/Web 多端，是当前通用编码 agent 的行业标杆。不用写一行 harness 代码。
- **模型 × harness × 生态三位一体**：Claude 模型在编码/长任务/agentic 评测上顶级，harness 经大规模真实使用打磨，Subagents/Skills/MCP/Hooks/Plan/Memory/Permissions 生态完整。
- **正是 Deep Agents 的「老师」**：能让通用 agent 真正好用的默认值，已被 Claude Code 验证过--Deep Agents 是把这些默认值提炼开源。
- **官方高速迭代**：文档、社区、真实案例丰富，踩坑有人陪。

### 不足

- **绑定闭源模型**：agent 循环只能跑在 Claude 上。想用通义/GPT/本地模型做自治 agent？Claude Code 不给你这个口子。
- **harness 是黑盒**：内部 agent 循环、上下文管理策略、中间件全闭源，没法深度改造（对比 Deep Agents 的 middleware 全可 override/replace）。
- **成本与速率**：按 token/订阅计费，受 Anthropic 速率配额和区域限制，重负载贵且可能排队。
- **合规与私有化**：海外服务，国内企业可能面临网络、数据合规、私有化部署限制。

## 五、Deep Agents：优势与不足

### 优势

- **开源、模型无关**：接 OpenAI/Anthropic/通义/本地任意模型，底座随便换。
- **harness 内部全透明可改**：四大支柱都是 middleware，加/换/删/自定义，每一块能 override/replace（[02 篇](/deepagents/02-Middleware架构与扩展)）。
- **长任务自治能力是一等公民**：文件系统即外部记忆、子代理隔离上下文、自动摘要兜底、Skills 按需加载、人机协作审批--全打包好默认值。
- **站在 LangGraph 肩上**：继承 streaming/persistence/checkpoint/interrupt；三层可组合（LangGraph ↔ `create_agent` ↔ Deep Agents），不满意能退回手搓图（[01 篇](/deepagents/01-入门与harness心智模型)）。
- **JS/TS 友好**：前端/全栈团队无痛上手，生产部署有 ACP 服务器 + LangSmith 可观测（[09 篇](/deepagents/09-工具MCP与生产部署)）。

### 不足

- **相对新、案例少**：生态和生产案例不如 Claude Code 丰富（毕竟 Claude Code 已大规模商用）。
- **没有成品形态**：它是库不是产品，IDE/CLI 体验要自己集成。
- **体验吃模型**：不绑强模型是自由也是风险--接的模型弱，agent 就弱。Claude Code 的优势有一部分来自 Claude 本身强。
- **重后端/企业 Java 场景不主流**：JS/TS 在传统企业后端不如 Spring。
- **文档/社区规模**：小于 Spring AI 和 Claude 官方。

## 六、Spring AI Alibaba：优势与不足

### 优势

- **Java/Spring 企业级 AI 应用的事实选择**：依赖注入、自动配置、可观测、Nacos 配置中心与现有 Spring 业务系统/微服务/中间件天然融合。
- **Spring AI 标准抽象 + 通义全家桶**：ChatClient/Advisor/Memory/RAG/Tool/MCP 标准化，叠加 Qwen/百炼/DashScope 全系模型 + 阿里云向量检索/OSS 等设施，RAG 一条龙原生支持。
- **Graph + 多 Agent**：节点/边/条件路由/多 agent 协作在 Java 侧原生落地（对标 LangGraph 的编排能力）。
- **国内合规与中文场景**：模型/服务在阿里云国内区域，数据合规、网络稳定、中文优化--国内企业落地最省心。
- **开源可私有化**：可自部署、可换模型（也支持 OpenAI 等），不绑死通义。

### 不足

- **定位偏「应用编排框架」而非「自治 agent harness」**：Deep Agents 式的「文件系统即上下文 / 子代理隔离 / Skills 按需加载 / 上下文自动摘要」不是它的核心范式，要做需自己在 Graph 里搭。
- **Agent 自治的「开箱默认值」不够厚**：没有现成的 SummarizationMiddleware 兜底、task 子代理工具、SKILL.md 机制等打包件，长任务 agent 的胶水得自己补。
- **Java 生态前沿节奏偏慢**：AI 新范式（最新 agent harness 理念）在 Java 侧落地有滞后。
- **全家桶优势主要在通义生态内**：默认绑通义，体验受通义模型当前能力上限影响（虽可换，但换掉就少了全家桶协同）。
- **文档/国际案例**：规模小于 LangChain 系和 Anthropic。

## 七、选型指南

按场景给答案：

| 你的场景                                                          | 选谁                                                        | 理由                                    |
| ----------------------------------------------------------------- | ----------------------------------------------------------- | --------------------------------------- |
| 要装上就用、最强通用/编码 agent，不在乎绑 Claude                  | **Claude Code**                                             | 成品体验最佳，模型 + harness + 生态一体 |
| 要开源、模型无关、自己掌控 agent 内核，JS/TS 栈做长任务自治 agent | **Deep Agents**                                             | harness 全可改，长任务能力一等公民      |
| Java/Spring 企业级 AI 应用，阿里云/通义生态，国内合规，重业务集成 | **Spring AI Alibaba**                                       | 企业集成 + RAG + 合规原生               |
| 想要 Deep Agents 的 agent 内核 + 通义模型/国内部署                | **Deep Agents 接通义**                                      | 开源 harness 换国内模型底座             |
| 企业外壳 + agent 内核分层                                         | **Spring AI Alibaba 做外壳 + 调 Deep Agents/Claude 做内核** | 平台管业务集成，框架管 agent 自治       |

> 决策一句话：**要成品买 Claude Code，要可控内核用 Deep Agents，要企业 Java 平台选 Spring AI Alibaba。** 三者还能混搭--平台 + 框架 + 模型分层组合，而不是非此即彼。

## 小结

- **先分层次再比细节**：Claude Code 是成品、Deep Agents 是框架、Spring AI Alibaba 是平台，三者不在同一层，别直接比「谁强」。
- **三方各有所长**：Claude Code 强在开箱体验 + 强模型；Deep Agents 强在开源可控 + 长任务自治；Spring AI Alibaba 强在企业 Java 生态 + 通义设施 + 国内合规。
- **可混搭**：平台（SAA）管业务集成 + 框架（Deep Agents）管 agent 内核 + 模型按需选，分层组合而非非此即彼。

十篇笔记，一条线走完：前九篇把 Deep Agents 这个开源 agent harness 从心智模型拆到生产部署；第十篇把它放回市场，和「成品标杆」Claude Code、「企业平台」Spring AI Alibaba 同台对比。

**贯穿全系列的主线没变**（呼应 [01 篇](/deepagents/01-入门与harness心智模型)）：Deep Agents 没有魔法，底层就是 LangGraph 的 agent 循环；它把长任务 agent 反复要写的胶水打包成可插拔 middleware。而放到更大的视野里--Claude Code 验证了这些能力「让通用 agent 好用」，Deep Agents 把它们开源化、可改化，Spring AI Alibaba 把 agent 能力沉到企业 Java 平台。**同一个趋势，三种落地姿态。**

> 类比终章（呼应 01 篇）：LangGraph 是发动机，`create_agent` 是裸车，Deep Agents 是改装整车套件，Claude Code 是 4S 店精装整车，Spring AI Alibaba 是商用车底盘平台。你要的是上路最快、还是改装自由、还是企业运营？答案取决于场景，不取决于谁「绝对更好」。

回到 [00 - 目录索引](/deepagents/00-目录索引) 看全系列地图，或跳到 [langgraph 系列](/langgraph/00-目录索引) / [langchainjs 系列](/langchainjs/00-目录索引) 补原理课。
