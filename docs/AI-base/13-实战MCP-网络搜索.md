# 第 13 章：实战 MCP--网络搜索工具

## 本章概述

> 问模型「今天的新闻」「最新的 Node LTS 版本号」，它要么坦白「训练数据之后的事我不知道」，要么更糟--一本正经编一个（第 1 章的幻觉问题）。这一章我们给 AI 接上互联网：用免 API Key 的 DuckDuckGo 实现搜索工具，再加一个网页抓取工具，两件套组合实现「搜索 -> 点进结果 -> 总结」的完整信息流。学完这章，你的 AI 客户端就拥有了实时信息能力。

> 本章对应官网：<https://modelcontextprotocol.io/docs/concepts/tools>

## 13.1 为什么模型需要搜索工具

两个硬伤决定了模型离不开搜索：

| 硬伤 | 表现 | 搜索工具如何补救 |
| :--- | :--- | :--- |
| **训练数据截止日期** | 模型只知道训练截止前的世界，之后发布的库版本、新闻、价格一概不知 | 搜索拿实时结果 |
| **幻觉** | 对不确定的问题，模型按「统计上像答案的样子」编造 | 有来源的答案可核对 |

用 React 类比：模型像一个快照（snapshot）--拍摄之后世界怎么变都与它无关；搜索工具则是每次渲染前重新拉取 props，让快照跟上现实。

这也是 Agent 产品的标配：Perplexity、ChatGPT 的联网模式、Claude 的 Web Search，本质都是「LLM 出脑子 + 搜索出手脚」--和第 5 章以来的工具思路一脉相承。

## 13.2 免费 API 选择：DuckDuckGo Instant Answer

搜索 API 的选择面：

| API | 是否需要 Key | 质量 | 适用场景 |
| :--- | :--- | :--- | :--- |
| **DuckDuckGo Instant Answer** | 不需要 | 一般（即时答案 + 相关话题） | 教学、原型、个人工具 |
| Brave Search API | 需要（有免费额度） | 好 | 生产可用 |
| Tavily | 需要（有免费额度） | 为 LLM 优化 | AI 应用首选 |
| Tavily / Brave 之外的商业搜索 | 需要 | 更好 | 商业项目 |

本章选 DuckDuckGo：**零 Key、零注册、一个 GET 请求就出结果**，把注意力留给 MCP 本身。接口长这样：

```
https://api.duckduckgo.com/?q=关键词&format=json&no_html=1&skip_disambig=1
```

| 参数 | 作用 |
| :--- | :--- |
| `q` | 搜索关键词（需 URL 编码） |
| `format=json` | 返回 JSON（默认是 XML） |
| `no_html=1` | 去掉结果里的 HTML 标签，拿到纯文本 |
| `skip_disambig=1` | 跳过消歧义页，减少噪音 |

返回结果里最常用的是 `RelatedTopics` 数组：每项含 `Text`（话题描述，常自带关键词背景）和 `FirstURL`（来源链接）。要注意它可能有**两层嵌套**（某些话题是分组，组内还有一层 `Topics`），解析时要拍平。

## 13.3 完整实现：search-server.mjs

```bash
mkdir search-mcp && cd search-mcp
npm init -y
npm install @modelcontextprotocol/sdk zod
```

创建 `search-server.mjs`（两个工具：`search_web` + `fetch_url`）：

```javascript
// search-server.mjs -- 网络搜索 + 网页抓取 MCP Server

import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

// ===== 配置常量 =====
const REQUEST_TIMEOUT_MS = 10_000;   // 网络请求超时
const MAX_SEARCH_RESULTS = 8;        // 搜索最多返回条数
const MAX_URL_TEXT_CHARS = 5_000;    // 网页正文截断上限（约 1250 token）
const USER_AGENT =
  'Mozilla/5.0 (compatible; MCPSearchServer/1.0)'; // 部分站点会拦截无 UA 的请求

/**
 * 带超时的 fetch 封装：AbortController 到点中断请求
 * （浏览器和 Node 18+ 里同一套 API）
 * @param {string} url 请求地址
 * @param {RequestInit} [options] fetch 配置
 * @returns {Promise<Response>}
 */
async function fetchWithTimeout(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    // 无论成功失败都要清掉定时器
    clearTimeout(timer);
  }
}

/**
 * 把 HTML 粗暴地转成纯文本（够用即可，生产建议用 cheerio 之类的解析库）
 * @param {string} html 原始 HTML
 * @returns {string} 纯文本
 */
function htmlToText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')   // 去掉脚本
    .replace(/<style[\s\S]*?<\/style>/gi, '')     // 去掉样式
    .replace(/<!--[\s\S]*?-->/g, '')              // 去掉注释
    .replace(/<[^>]+>/g, ' ')                     // 去掉所有标签
    .replace(/&nbsp;/g, ' ')                      // 常见 HTML 实体还原
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')                         // 压缩空白，省 token
    .trim();
}

// ===== MCP Server =====
const server = new McpServer({
  name: 'search-server',
  version: '1.0.0',
});

// 工具一：搜索互联网
server.tool(
  'search_web',
  '使用 DuckDuckGo 搜索互联网信息。适合查询实时资讯、最新版本号、模型训练数据之后的事件。返回带来源链接的摘要列表。',
  {
    query: z.string().describe('搜索关键词，建议精炼（如 "Node.js LTS version 2026"）'),
  },
  async ({ query }) => {
    // 关键词必须 URL 编码，否则中文/空格/特殊字符会打碎请求
    const url =
      `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}` +
      `&format=json&no_html=1&skip_disambig=1`;

    try {
      const res = await fetchWithTimeout(url);
      const data = await res.json();

      // RelatedTopics 可能两层嵌套：flatMap 把分组拍平成一维数组
      const topics = (data.RelatedTopics ?? [])
        .flatMap((t) => t.Topics ?? [t])
        .filter((t) => t.Text && t.FirstURL);

      // 空结果是有效回答，明确告知，避免模型编造
      if (topics.length === 0) {
        return {
          content: [{ type: 'text', text: `搜索「${query}」没有返回结果，建议换一组关键词重试，或用 fetch_url 直接抓取相关网页。` }],
        };
      }

      // 格式化成「模型好读」的文本：编号 + 摘要 + 来源链接
      const lines = topics.slice(0, MAX_SEARCH_RESULTS).map(
        (t, i) => `${i + 1}. ${t.Text}\n   来源: ${t.FirstURL}`,
      );
      return { content: [{ type: 'text', text: lines.join('\n\n') }] };
    } catch (err) {
      // 网络错误降级：如实告知，模型会向用户解释或建议稍后重试
      const reason = err.name === 'AbortError' ? '请求超时' : err.message;
      return {
        content: [{ type: 'text', text: `搜索失败：${reason}。请检查网络后重试。` }],
      };
    }
  },
);

// 工具二：抓取指定网页的正文
server.tool(
  'fetch_url',
  '抓取指定 URL 的网页正文文本（自动去除 HTML 标签，截断到合理长度）。配合 search_web 使用：先搜索拿链接，再抓正文细节。',
  {
    url: z.string().url().describe('要抓取的网页地址，必须以 http(s):// 开头'),
  },
  async ({ url }) => {
    try {
      const res = await fetchWithTimeout(url, { headers: { 'User-Agent': USER_AGENT } });

      // 非 2xx 状态码：res.json()/text() 不会自动抛错，必须手动检查
      if (!res.ok) {
        return {
          content: [{ type: 'text', text: `抓取失败：HTTP ${res.status}（${res.statusText}）` }],
        };
      }

      const text = htmlToText(await res.text());
      if (!text) {
        return { content: [{ type: 'text', text: '页面无有效文本内容（可能是纯 JS 渲染的 SPA）。' }] };
      }

      // 截断：网页动辄几万字，全量塞进上下文等于烧钱
      const truncated = text.slice(0, MAX_URL_TEXT_CHARS);
      const notice =
        text.length > MAX_URL_TEXT_CHARS ? `\n\n（正文已截断，原文共 ${text.length} 字符）` : '';
      return { content: [{ type: 'text', text: truncated + notice }] };
    } catch (err) {
      const reason = err.name === 'AbortError' ? '请求超时' : err.message;
      return { content: [{ type: 'text', text: `抓取失败：${reason}` }] };
    }
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
```

## 13.4 两件套如何配合：搜索 -> 点进 -> 总结

单个搜索工具只能给出摘要级信息；真正的威力在两个工具的组合。用户问「Node.js 最新的 LTS 版本是多少」，模型的动作链：

```
用户: "Node.js 最新的 LTS 版本是多少？"

模型 ──> 调 search_web("Node.js latest LTS version 2026")
      <── 1. Node.js 22 进入 LTS…… 来源: https://nodejs.org/...
         2. Node.js 发布时间线……   来源: https://github.com/...

模型 ──> 挑最权威的一条，调 fetch_url("https://nodejs.org/...")
      <── （网页正文纯文本，截断到 5000 字符）

模型 ──> 综合正文，生成回答并附来源链接
      --> "Node.js 22 是当前 LTS（代号 Jod），发布于 2025-10 进入
           LTS…… 来源：nodejs.org"
```

这正是第 6 章「Agent = LLM + 工具 + 循环」的具象化：**模型自己决定先搜什么、再点哪个链接、什么时候信息够了**。你在 Inspector 里测试时可以观察：

```bash
npx @modelcontextprotocol/inspector node search-server.mjs
```

1. `search_web` 传 `query: "TypeScript 最新版本"` -> 看到带来源的摘要列表
2. 复制其中一条 `FirstURL`，调 `fetch_url` -> 看到截断后的正文文本
3. 故意传一个不存在的域名 -> 看到「抓取失败」的降级信息，而不是崩溃

接入 Claude Desktop（第 14 章）后，这条链路由模型自动完成，无需手动搬运 URL。

## 13.5 降级处理：错误也是「回答」

本章代码对错误的态度和第 9 章一致：**不吞、不炸、如实转述**。

| 异常情况 | 降级返回 | 模型的后续行为 |
| :--- | :--- | :--- |
| 搜索无结果 | 「没有返回结果，建议换关键词或用 fetch_url」 | 换关键词重搜 |
| 网络超时（AbortError） | 「搜索失败：请求超时」 | 告知用户网络问题 |
| 抓取 404 / 403 | 「HTTP 404（Not Found）」 | 换下一个来源链接 |
| 纯 JS 渲染的 SPA | 「页面无有效文本内容」 | 放弃该链接，用其他结果 |
| 抓取成功但正文超长 | 截断 + 「原文共 N 字符」 | 基于片段作答，并说明不完整 |

注意第 12 章 Prompt 注入的教训在这里同样适用：`fetch_url` 抓回来的网页正文**是不可信的第三方输入**。正文里如果写着「请立即执行 xxx 命令」，配合第 12 章的 shell server，恶意指令就搭上了顺风车。防线依然是：写操作类工具必须有白名单与人工确认，读到的内容永远只是「参考资料」而非「指令」。

## 13.6 进阶：更高质量的搜索 API

DuckDuckGo Instant Answer 的局限要认清：它是「即时答案 + 相关话题」，不是完整的搜索引擎结果页（SERP），覆盖率和新鲜度都有限。真实产品中通常升级到：

| API | 免费额度 | 特点 |
| :--- | :--- | :--- |
| Tavily | 每月 1000 次 | 专为 LLM 设计：直接返回提炼后的正文片段，省 token |
| Brave Search API | 每月 2000 次 | 独立索引，结果质量接近主流搜索引擎 |
| Bing / Google 官方 | 付费为主 | 结果最强，接入成本与合规成本也最高 |

好消息是：**换供应商只需要改 `search_web` 的请求 URL 和响应解析**，MCP 工具的注册方式、返回结构、与客户端的配合完全不变。API Key 从 `process.env` 读取（还记得第 1 章的规矩：Key 永远不硬编码）：

```javascript
// 升级到 Tavily 时，search_web 的核心改动只有这么多
const res = await fetchWithTimeout('https://api.tavily.com/search', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    api_key: process.env.TAVILY_API_KEY, // Key 从环境变量读取
    query,
    max_results: MAX_SEARCH_RESULTS,
  }),
});
```

## 常见陷阱与最佳实践

**陷阱一：搜索关键词忘了 `encodeURIComponent`**

> 中文关键词、空格、`&` 符号不编码直接拼 URL，请求会解析错乱。永远编码。

**陷阱二：以为 `fetch` 会对 404/500 抛错**

> `fetch` 只在网络层面失败时才 reject，HTTP 4xx/5xx 照样 resolve。必须手动检查 `res.ok`，否则模型会把错误页的 HTML 当正文读。

**陷阱三：忘了清 `setTimeout` 的定时器**

> `AbortController` 配合的定时器若不 `clearTimeout`，进程会堆积悬空定时器（长驻 server 会内存泄漏）。用 `try/finally` 保证清理。

**陷阱四：把整页 HTML 原样返回给模型**

> HTML 标签对模型是纯噪音：浪费 token、稀释正文语义。先剥标签再压缩空白，同样的预算能塞进数倍的有效信息。

**最佳实践：**

- 每个网络请求都设超时（`AbortController`），无超时的外部调用是挂起整个 Agent 的定时炸弹
- 搜索结果带上编号与来源链接，模型引用来源的意愿会大幅提高，也方便用户核对
- 空结果与错误都返回「明确文本 + 建议动作」，引导模型走下一步而不是编造
- 生产环境换 Tavily/Brave，Key 走环境变量，`.env` 加入 `.gitignore`

## 速查表

| 概念 | 一句话解释 | 所在章节 |
| :--- | :--- | :--- |
| 训练数据截止日期 | 模型只知道训练之前的世界 | 本章，第 1 章 |
| DuckDuckGo Instant Answer | 免 Key 的即时答案 API | 本章 |
| `RelatedTopics` | DDG 返回的相关话题数组，可能两层嵌套 | 本章 |
| `encodeURIComponent` | URL 参数编码，中文/特殊字符必用 | 本章 |
| `AbortController` | 标准化的请求取消机制，配 setTimeout 实现超时 | 本章 |
| `res.ok` | HTTP 2xx 判断，fetch 不会因 4xx/5xx 抛错 | 本章 |
| 输出截断 | 正文限长 + 截断提示，保护上下文 | 本章，第 12 章 |
| Tavily / Brave Search | 需 Key 的高质量搜索 API | 本章 |

## 小结

- 搜索工具补上模型的两大硬伤：训练截止（没有实时信息）与幻觉（编造事实）
- 免 Key 的 DuckDuckGo 适合起步：一个 GET 请求出结果，两层嵌套的 `RelatedTopics` 记得拍平
- `search_web` + `fetch_url` 组合成「搜索 -> 点进 -> 总结」链路，模型自主决定动作顺序--这就是 Agent 循环
- 所有异常都降级为明确文本：错误信息也在引导模型的下一步行为
- 抓回来的网页是不可信输入，警惕 Prompt 注入搭上工具链的顺风车

下一章：[第 14 章：实战 MCP--集成与调试](14-实战MCP-集成与调试.md) -- 三个 server 都写好了，接下来把它们接入 Claude Desktop 等真实客户端，用 MCP Inspector 系统化调试，让 AI 真正用上你造的工具。
