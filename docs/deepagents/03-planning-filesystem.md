# 03 - 规划与文件系统

> 面向：读完 02、想搞清 agent 如何自我规划与用文件管理上下文的开发者
> 目标：掌握 `write_todos` / 文件系统工具 / 自动摘要的协作机制，跑通一个完整研究任务

---

## 一、规划：write_todos 工具

`todoListMiddleware` 向 agent 暴露 `write_todos` 工具。它的运作方式不是「开发者写死流程」，而是**让模型自己维护待办清单**：

1. 拿到任务后，模型先调 `write_todos` 写一份初始计划
2. 每完成一步，模型再调 `write_todos` 更新状态（已完成 / 进行中 / 待办）
3. todo 状态存在 agent state 里，模型每一步都能看到当前进度

```
   用户: "研究 X 并写报告"
        │
        ▼
   模型调 write_todos(["查资料","整理要点","写 report.md"])  ← 规划
        │
        ▼
   模型执行第 1 步 -> 调 write_todos 更新([✓查资料, →整理要点, 写报告])
        │
        ▼
   模型执行第 2 步 -> 调 write_todos 更新([✓✓, →写报告])
        │
        ▼
   模型执行第 3 步 -> 调 write_todos 更新([✓✓✓]) -> 收尾
```

### 为什么规划能治「跑偏」和「遗忘」

| 问题       | 没 todo 时                     | 有 todo 时                             |
| ---------- | ------------------------------ | -------------------------------------- |
| 跑偏       | 模型被中途信息带偏，忘了原目标 | 每步都对照清单，偏离了能自己发现并拉回 |
| 遗忘       | 长任务里漏掉某步骤，事后才察觉 | 清单可见，漏没漏一目了然               |
| 进度不可见 | 外部观察者不知道它进行到哪     | state 里的 todo 直接反映进度           |

注意：`write_todos` 是**模型主动调用**的，不是硬约束。模型如果偷懒不更新，agent 也不会强制--但实际效果上，有这个工具存在就足够引导大多数模型好好规划。

---

## 二、task 工具：先作为「委派子任务」入口

`task` 工具由 `createSubAgentMiddleware` 提供，作用是**把一个子任务委派给独立上下文的子代理**。本篇先了解它的入口角色：

```typescript
// 模型内部会这样调用（你不用手写，是 agent 自己决定的）
// task({ description: "查 LangGraph 的中间件机制", subagent_type: "researcher" })
```

为什么这里先提它？因为**规划 + 委派**是 DeepAgents 处理复杂任务的核心组合：

- `write_todos` 决定「要做什么、按什么顺序」
- `task` 决定「哪些步骤派给子代理、哪些自己做」

具体 `task` 的参数、子代理配置、专用 vs 通用，第 04 篇会深入。这里只需记住：规划出来的子步骤，可以靠 `task` 分发出去。

---

## 三、文件系统工具

`createFilesystemMiddleware` 提供四个工具，围绕一个**虚拟文件系统**运作（存储位置由 `backend` 决定）：

| 工具         | 作用                      | 典型用途                   |
| ------------ | ------------------------- | -------------------------- |
| `write_file` | 写文件（路径 + 内容）     | 落盘草稿、报告、子代理产出 |
| `read_file`  | 读文件                    | 主代理读取子代理写回的成果 |
| `list_files` | 列目录                    | 查看已有哪些中间产物       |
| `fetch_url`  | 抓取 URL 内容存进文件系统 | 拉网页/文档作为研究素材    |

```typescript
// agent 内部典型调用链（模型自己决定，不用你写）：
// 1. fetch_url("https://langchain.com")     -> 存成 /raw/langchain.html
// 2. read_file("/raw/langchain.html")        -> 提取要点
// 3. write_file("/notes.md", "...要点...")   -> 落盘笔记
// 4. list_files("/")                         -> 看看有啥
```

`permissions` 参数可以约束读写边界（比如只允许写 `/workspace/` 下），第 05 篇会讲。

---

## 四、为什么用文件系统管上下文

这是 DeepAgents 最反直觉但最关键的设计之一。对比两种做法：

| 做法         | 普通 agent                 | DeepAgents                       |
| ------------ | -------------------------- | -------------------------------- |
| 中间产物存放 | 全部塞进对话历史           | 落盘到虚拟文件系统               |
| token 消耗   | 随步数线性增长，几十轮就爆 | 对话只留指针，token 稳定         |
| 跨子代理共享 | 难（要靠主代理转述）       | 天然共享（子代理直接 read_file） |
| 中间产物复用 | 无法                       | 可（下次任务直接 read）          |
| 可观测性     | 只能翻对话日志             | `list_files` 一眼看清产出        |

核心直觉：**把「对话历史」当工作内存，把「文件系统」当硬盘**。对话里只放当前需要的指针（「我已把笔记写到 /notes.md」），真正的内容在文件里。这样长任务也不会 token 爆炸。

---

## 五、自动摘要 summarization

`createSummarizationMiddleware` 解决「历史还是不可避免变长」的问题。它**不需要 agent 主动调用**，而是每次穿过栈时自动检查：

```
   工具结果回灌上下文
        │
        ▼
   summarization 中间件检查 token 用量
        │
        ├─ 未超阈值 ──→ 直接放行
        │
        └─ 超阈值 ──→ 调模型把旧历史压成摘要
                        │
                        ▼
                   用摘要替换旧历史
                        │
                        ▼
                   上下文变短，继续循环
```

| 特性       | 说明                                        |
| ---------- | ------------------------------------------- |
| 触发方式   | 自动，agent 无感                            |
| 触发条件   | 对话 token 接近模型上限                     |
| 压缩内容   | 旧的历史消息（保留近期 + 工具调用关键信息） |
| 与文件系统 | 协同：重要产物已落盘，摘要不会丢关键信息    |

这就是为什么 DeepAgents 能跑很长很长的任务：**文件系统挡住「产物堆积」，摘要挡住「对话堆积」，双保险**。

---

## 六、一个完整示例：agent 自己规划 + 写文件 + 综合

把规划、文件系统、摘要串起来看一个真实任务流：

```typescript
import { createDeepAgent } from 'deepagents';

const agent = createDeepAgent({
	systemPrompt: '你是一个研究助手，任务完成后把报告写到 report.md。',
});

const result = await agent.invoke({
	messages: [{ role: 'user', content: '研究 LangGraph 的中间件机制，写一份 500 字摘要到 report.md' }],
});
```

agent 内部会自动走这样的流程：

```
1. write_todos([
     "用 fetch_url 拉 LangGraph 文档",
     "read_file 提取中间件相关内容",
     "整理成 500 字摘要",
     "write_file 写到 report.md"
   ])

2. fetch_url("https://langchain-ai.github.io/langgraphjs/...")  -> /raw/lg.html

3. read_file("/raw/lg.html")  -> 提取要点
   (此时上下文开始变长，但要点会被写到 /notes.md)

4. write_file("/notes.md", "...中间件要点...")

5. write_todos 更新进度 [✓✓→写报告]

6. read_file("/notes.md")  -> 只读笔记，不读原始 HTML（省 token）

7. write_file("report.md", "...500 字摘要...")

8. write_todos([✓✓✓✓])  -> 收尾，返回最终回复
```

整个过程你只写了一行 `invoke`。规划、抓取、落盘、综合、进度跟踪，全是中间件栈 + 模型协作完成的。如果中途上下文变长，`summarization` 会自动压缩；如果某步太大，`task` 会把它派给子代理。

---

## 速查表

| 工具/能力     | 来源中间件              | 作用                               |
| ------------- | ----------------------- | ---------------------------------- |
| `write_todos` | todoListMiddleware      | 维护/更新待办清单                  |
| `task`        | subAgentMiddleware      | 委派子任务给独立上下文子代理       |
| `write_file`  | filesystemMiddleware    | 写文件到虚拟文件系统               |
| `read_file`   | filesystemMiddleware    | 读文件                             |
| `list_files`  | filesystemMiddleware    | 列目录                             |
| `fetch_url`   | filesystemMiddleware    | 抓 URL 存进文件系统                |
| 自动摘要      | summarizationMiddleware | token 超限时自动压缩历史（无工具） |

| 设计原则   | 说明                               |
| ---------- | ---------------------------------- |
| 对话当内存 | 只留指针，不放产物                 |
| 文件当硬盘 | 中间产物全落盘                     |
| 双保险     | 文件系统挡产物堆积，摘要挡对话堆积 |

---

## 一句话总结

规划（`write_todos`）让 agent 不跑偏，文件系统（`write_file`/`read_file`/...）让上下文不爆炸，自动摘要兜底长对话--三者联手，DeepAgents 才能稳跑长任务。

下一篇，我们深入 `task` 工具和子代理委派机制，看主代理如何把大任务拆给独立上下文的子代理并行处理。
