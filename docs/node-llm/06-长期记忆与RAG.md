# 第 6 章：长期记忆与 RAG

## 本章概述

> 至此我们有了一切零件：第 1 章的请求解析、第 2 章的 system prompt、第 3 章的短期历史、第 4 章的工具调用、第 5 章的向量检索。本章把这些能力组装成 LLM 应用最经典的模式--**RAG（检索增强生成）**，让 agent 拥有跨会话的长期记忆：用户上周说过的偏好，今天依然记得。概念讲完后，下一章会把全部能力整合成最终案例。

## 6.1 短期记忆 vs 长期记忆

先厘清两种「记忆」的边界：

| 类型     | 载体                 | 生命周期       | 对应章节   |
| :------- | :------------------- | :------------- | :--------- |
| 短期记忆 | `messages` 数组      | 单次会话       | 第 3 章    |
| 长期记忆 | 向量库 / 数据库      | 跨会话、持久   | 本章       |

第 3 章的 `messages` 数组在进程退出或新会话开始时就清空了--它是「工作记忆」，像你在通电话时记住对方刚说的话。长期记忆则是「笔记本」：把重要信息写下来，下次需要时翻出来。

```
短期记忆（messages）        长期记忆（向量库）
  │                           │
  │  当前会话的来回对话        │  跨会话的事实、偏好
  │  容量有限，需截断          │  容量大，按需检索
  │  每次请求全量带上          │  只取相关的几条注入
  └───────────────────────────┘
```

> **类比**：短期记忆像浏览器的 sessionStorage（关标签页就没），长期记忆像 localStorage（跨会话还在）。agent 要真正「认识用户」，两者都得有。

## 6.2 RAG：检索增强生成

**RAG（Retrieval-Augmented Generation）** 是长期记忆的标准实现模式，三步：

```
① 检索（Retrieve）  用户问 "推荐零食"
                      │ 用 query 检索向量库
                      ▼
                   命中 "我对花生过敏"（第 5 章的向量检索）
                      │
② 增强（Augment）    │ 把检索结果拼进 system prompt
                      ▼
                   system: "已知用户信息：对花生过敏"
③ 生成（Generate）   │ 发请求让模型基于增强后的上下文回答
                      ▼
                   "推荐非花生的零食，比如樱饼～"
```

核心思想：**模型本身不存知识，但你可以在每次提问时，把相关的外部信息临时「喂」给它**。这个「喂」的动作就是 RAG。第 2 章我们用 `buildSystemPrompt` 动态注入信息，其实就是最朴素的 RAG--只不过当时信息是硬编码的，现在改成向量检索自动召回。

## 6.3 最简 RAG：检索 + 注入

用第 5 章的 `MiniVectorStore`，实现「检索相关记忆 -> 注入 system」：

```javascript
// 06-rag.mjs -- 最简 RAG
import { chat } from './chat.mjs';
import { embed } from './embeddings.mjs';
import { MiniVectorStore } from './vectorstore.mjs';

// 1. 准备长期记忆库（实际项目从文件加载）
const memory = new MiniVectorStore(embed);
await memory.add('用户对花生过敏');
await memory.add('用户喜欢猫');
await memory.add('用户在学 Node.js');

// 2. RAG 主流程
async function ask(userQuestion) {
  // ① 检索：找最相关的 3 条记忆
  const hits = await memory.search(userQuestion, 3);
  const context = hits.map(h => `- ${h.text}`).join('\n');

  // ② 增强：把记忆注入 system prompt（第 2 章的动态拼接）
  const messages = [
    {
      role: 'system',
      content: `你是蜜璃助手。结合以下已知信息回答用户，` +
               `若信息不足就诚实说不知道。\n已知信息：\n${context}`,
    },
    { role: 'user', content: userQuestion },
  ];

  // ③ 生成
  const data = await chat(messages);
  return data.choices[0].message.content;
}

console.log(await ask('推荐零食'));
// "考虑到你对花生过敏，推荐樱饼、猫形饼干等无花生零食～"
//              ↑ 模型用上了检索到的「花生过敏」
```

注意 `system` 里那句 `若信息不足就诚实说不知道` -- 这是个重要的防幻觉约束：**检索不到相关信息时，别让模型瞎编**。RAG 的可靠性很大程度取决于这种 prompt 约束。

> **对比第 2 章**：第 2 章 `buildSystemPrompt` 注入的是「写死的用户信息」，这里注入的是「向量检索动态召回的相关信息」。从静态到动态，就是 RAG 的进化。

## 6.4 长期记忆的「写入」

光能「读」不够，还得能「写」--agent 要在对话中自动捕捉值得记住的信息。两种策略：

**策略一：显式记忆**。用户说「记住 XX」时存。

```javascript
if (userText.startsWith('记住：')) {
  await memory.add(userText.slice(3));
  return '蜜璃记下啦！';
}
```

**策略二：自动记忆**。每轮对话后，让模型判断有没有值得长期记住的事实，有则提取并存储。这才是「智能」的记忆：

```javascript
// 让模型从对话中提取值得长期记住的事实
async function maybeRemember(userText, reply) {
  const extractData = await chat([
    {
      role: 'system',
      content: `分析以下对话，提取值得长期记住的用户事实（偏好、个人信息、重要决定）。
只输出 JSON 数组，如 ["用户对花生过敏"]。没有则输出 []。`,
    },
    { role: 'user', content: `用户：${userText}\n助手：${reply}` },
  ]);
  const facts = JSON.parse(extractData.choices[0].message.content || '[]');
  for (const fact of facts) {
    await memory.add(fact); // 写入长期记忆
    console.log(`  [记忆] ${fact}`);
  }
}
```

> 自动记忆的本质：**用一次额外的 LLM 调用，把非结构化对话压缩成结构化事实存进向量库**。这是「反思」模式的雏形--agent 不只回答，还会从对话中「学到」东西。

## 6.5 记忆的维护

记忆库不是只增不减的垃圾堆，需要维护：

| 问题         | 现象                       | 解法                           |
| :----------- | :------------------------- | :----------------------------- |
| 重复记忆     | 多次存「用户喜欢猫」       | 写入前检索，相似度超阈值则更新 |
| 信息过时     | 「用户在学 Node」后来改学 Go | 让模型判断新事实是否覆盖旧的   |
| 记忆膨胀     | 库越来越大，检索变慢       | 定期摘要合并、或上专用向量库   |
| 冲突矛盾     | 「喜欢猫」和「不喜欢猫」并存 | 保留带时间戳的版本，取最新     |

去重的最小实现：

```javascript
async add(text, meta = {}) {
  // 写入前先查相似度，超过 0.9 视为重复，跳过
  const dup = await this.search(text, 1);
  if (dup.length && dup[0].score > 0.9) {
    return; // 已有高度相似的记忆，不重复存
  }
  const vector = await this.embed(text);
  this.records.push({ text, vector, meta, at: Date.now() });
}
```

## 常见陷阱与最佳实践

- **检索结果不相关**：top-k 太大或语料太杂时，会召回无关记忆污染上下文。设个相似度阈值（如 `< 0.5` 的不注入）。
- **注入太多记忆撑爆上下文**：每条记忆都占 token，top-k 控制在 3-5 条，长记忆先摘要。
- **自动记忆提取出错**：模型可能把无关信息当事实存。在提取 prompt 里加严格约束，或要求返回带「置信度」的字段过滤。
- **忘调 save**：内存里的记忆进程退出就没了。每次写入后 `save`，或定期落盘。
- **短期长期混淆**：别把整段对话原文塞进向量库--那是短期记忆该干的。长期记忆只存「提取后的事实」。
- **embedding 和 chat 用错模型**：检索用 `text-embedding-3-small`，对话用 `gpt-4o-mini`，别混。
- **隐私与安全**：长期记忆可能含敏感信息，落盘文件注意权限，别提交到 Git，生产环境加密存储。

## 速查表

```
任务                         关键代码
──────────────────────────────────────────────────────────────
RAG 检索                     memory.search(query, 3)
注入 system                  system: `已知信息：\n${context}`
显式记忆                     memory.add(text)
自动记忆                     让模型提取事实 -> JSON -> memory.add
持久化                       memory.load('memory.json') / memory.save(...)
去重                         写入前 search，相似度>0.9 跳过
防幻觉约束                   system 加「信息不足就说不知道」
```

## 小结

- 短期记忆（`messages`）管会话内，长期记忆（向量库）管跨会话，两者互补。
- RAG 三步：检索相关记忆 -> 注入 system prompt -> 模型生成。第 2 章的动态 system 是它的雏形。
- 自动记忆用一次额外 LLM 调用把对话压缩成事实存入向量库，让 agent 能「学习」。
- 完整 agent 的架构 = 人设 system + RAG 长期记忆 + 短期历史 + 工具循环 + 记忆维护。

---

概念到此就绪。但前面各章的代码都是片段--真要跑起来一个整合了全部能力的 agent，还需要把它们组装到一起。下一章就是这个最终案例，见 [整合最小可用案例](/node-llm/07-整合最小可用案例)。

回到 [目录索引](/node-llm/00-目录索引)。
