import { defineConfig } from "vitepress";

export default defineConfig({
  title: "老王学习记录",
  description:
    "源码学习与框架笔记：pi / oh-my-pi / opencode / LangChain / Next.js 等",

  // HTML head 标签
  head: [["meta", { name: "theme-color", content: "#5e81ac" }]],

  // 本地直接根路径访问，后续部署到子目录时再改
  base: "/whf-study/",

  // 将各系列首页文件（README.md / 00-目录索引.md）重写为目录 index
  // 使 /series/ 形式的 URL 可直达系列首页，避免 404
  rewrites: {
    "deepagents/00-目录索引.md": "deepagents/index.md",
    "langchainjs/00-目录索引.md": "langchainjs/index.md",
    "langgraph/00-目录索引.md": "langgraph/index.md",
    "nextjs/README.md": "nextjs/index.md",
    "tanstack-start/README.md": "tanstack-start/index.md",
    "python/00-目录索引.md": "python/index.md",
    "ReactNative/00-目录索引.md": "ReactNative/index.md",
    "agent-design-patterns/00-目录索引.md": "agent-design-patterns/index.md",
    "nestjs/00-目录索引.md": "nestjs/index.md",
    "KMP/00-目录索引.md": "KMP/index.md",
    "node-llm/00-目录索引.md": "node-llm/index.md",
    "fastapi/00-目录索引.md": "fastapi/index.md",
    "AI-base/00-目录索引.md": "AI-base/index.md",
    "server-base/00-目录索引.md": "server-base/index.md",
    "ai-plugin/00-目录索引.md": "ai-plugin/index.md",
    "agent-production/00-目录索引.md": "agent-production/index.md",
    "LlamaIndex/00-目录索引.md": "LlamaIndex/index.md",
    "database-notes/00-目录索引.md": "database-notes/index.md",
    "docker-notes/00-目录索引.md": "docker-notes/index.md",
    "linux-notes/00-目录索引.md": "linux-notes/index.md",
    "nginx-notes/00-目录索引.md": "nginx-notes/index.md",
    "redis-notes/00-目录索引.md": "redis-notes/index.md",
    "rxjs/00-目录索引.md": "rxjs/index.md",
  },

  // 主题配置
  themeConfig: {
    // 网站标题
    siteTitle: "老王学习记录",

    // 导航栏
    nav: [
      { text: "首页", link: "/" },
      {
        text: "源码学习",
        items: [
          { text: "Pi", link: "/pi/" },
          { text: "opencode", link: "/opencode/" },
        ],
      },
      {
        text: "AI 相关",
        items: [
          {
            text: "langchain文档",
            items: [
              {
                text: "langchain中文文档",
                link: "https://github.com/WHF293/langchain-zhCN-docs",
              },
              {
                text: "langchain官网文档",
                link: "https://docs.langchain.com/oss/python/langchain/overview",
              },
            ],
          },
          { text: "学习路线", link: "/ai-roadmap/" },
          {
            text: "知识科普",
            items: [
              { text: "AI 是怎么回事", link: "/what-is-ai/" },
              { text: "AI 基础与工具实战", link: "/AI-base/" },
            ],
          },
          {
            text: "设计模式",
            items: [
              { text: "智能体设计模式", link: "/agent-design-patterns/" },
            ],
          },
          {
            text: "开发实战",
            items: [
              { text: "node-llm", link: "/node-llm/" },
              { text: "LangChain.js", link: "/langchainjs/" },
              { text: "LangGraph", link: "/langgraph/" },
              { text: "LlamaIndex", link: "/LlamaIndex/" },
              { text: "DeepAgents", link: "/deepagents/" },
              { text: "AI Plugin 开发", link: "/ai-plugin/" },
              { text: "Agent 生产实践", link: "/agent-production/" },
            ],
          },
        ],
      },
      {
        text: "框架学习",
        items: [
          {
            text: "SSR 框架",
            items: [
              { text: "Next.js", link: "/nextjs/" },
              { text: "TanStack Start", link: "/tanstack-start/" },
            ],
          },
          {
            text: "服务端框架",
            items: [
              { text: "NestJS", link: "/nestjs/" },
              { text: "FastAPI", link: "/fastapi/" },
            ],
          },
          {
            text: "跨端框架",
            items: [
              { text: "React Native", link: "/ReactNative/" },
              { text: "KMP", link: "/KMP/" },
            ],
          },
          {
            text: "响应式库",
            items: [{ text: "RxJS", link: "/rxjs/" }],
          },
        ],
      },
      {
        text: "基础知识",
        items: [
          { text: "Python", link: "/python/" },
          { text: "server-base", link: "/server-base/" },
          { text: "数据库", link: "/database-notes/" },
          {
            text: "部署运维",
            items: [
              {
                text: "学习路线总览",
                link: "/部署运维学习路线",
              },
              { text: "Linux", link: "/linux-notes/" },
              { text: "Docker", link: "/docker-notes/" },
              { text: "Nginx", link: "/nginx-notes/" },
              { text: "Redis", link: "/redis-notes/" },
              {
                text: "金融业务架构总结",
                link: "/金融业务架构认知总结",
              },
            ],
          },
        ],
      },
    ],

    // 侧边栏
    sidebar: {
      "/ai-roadmap/": [
        {
          text: "AI 学习路线",
          items: [
            { text: "总路线图", link: "/ai-roadmap/" },
            { text: "阶段 0：科普筑基", link: "/what-is-ai/" },
            { text: "阶段 1-2：概念与实战", link: "/AI-base/" },
            { text: "阶段 3：裸调原理", link: "/node-llm/" },
            { text: "阶段 4：框架工程化", link: "/langchainjs/" },
            { text: "阶段 5：图编排", link: "/langgraph/" },
            { text: "阶段 6：harness 成品", link: "/deepagents/" },
            { text: "阶段 7：模式沉淀", link: "/agent-design-patterns/" },
            { text: "阶段 8：生态扩展", link: "/ai-plugin/" },
          ],
        },
      ],

      "/pi/": [
        {
          text: "概览",
          items: [{ text: "Pi 源码学习文档", link: "/pi/" }],
        },
        {
          text: "高层概览",
          items: [
            { text: "01-pi-ai：统一 LLM API", link: "/pi/01-pi-ai" },
            {
              text: "02-pi-agent-core：Agent 运行时",
              link: "/pi/02-pi-agent-core",
            },
            {
              text: "03-pi-coding-agent：编码 Agent CLI",
              link: "/pi/03-pi-coding-agent",
            },
            { text: "04-pi-tui：终端 UI 库", link: "/pi/04-pi-tui" },
            { text: "05-pi-server：实验性服务器", link: "/pi/05-pi-server" },
            { text: "06-pi-evals：行为评估", link: "/pi/06-pi-evals" },
            {
              text: "07-pi-storage-sqlite-node：SQLite 存储",
              link: "/pi/07-pi-storage-sqlite-node",
            },
          ],
        },
        {
          text: "源码深挖 deep-dive",
          items: [
            {
              text: "01-Provider 抽象与流式事件",
              link: "/pi/deep-dive/01-provider-stream-events",
            },
            {
              text: "02-AgentMessage 与消息循环",
              link: "/pi/deep-dive/02-agent-message-loop-steering",
            },
            {
              text: "03-coding-agent 内部实现",
              link: "/pi/deep-dive/03-coding-agent-internals",
            },
          ],
        },
      ],

      "/opencode/": [{ text: "opencode 源码学习", link: "/opencode/" }],

      "/agent-design-patterns/": [
        {
          text: "概览",
          items: [
            { text: "目录索引", link: "/agent-design-patterns/" },
            {
              text: "前言：智能体设计模式",
              link: "/agent-design-patterns/00-智能体设计模式",
            },
          ],
        },
        {
          text: "第一部分：核心模式",
          items: [
            {
              text: "第 1 章：提示词链",
              link: "/agent-design-patterns/01-提示词链",
            },
            {
              text: "第 2 章：路由",
              link: "/agent-design-patterns/02-路由决策",
            },
            {
              text: "第 3 章：并行化",
              link: "/agent-design-patterns/03-并行执行",
            },
            {
              text: "第 4 章：反思",
              link: "/agent-design-patterns/04-反思优化",
            },
            {
              text: "第 5 章：工具使用",
              link: "/agent-design-patterns/05-工具调用",
            },
            {
              text: "第 6 章：规划",
              link: "/agent-design-patterns/06-任务规划",
            },
            {
              text: "第 7 章：多智能体协作",
              link: "/agent-design-patterns/07-多智能体协作",
            },
          ],
        },
        {
          text: "第二部分：认知机制",
          items: [
            {
              text: "第 8 章：记忆管理",
              link: "/agent-design-patterns/08-记忆管理",
            },
            {
              text: "第 9 章：学习和适应",
              link: "/agent-design-patterns/09-学习与适应",
            },
            {
              text: "第 10 章：模型上下文协议 (MCP)",
              link: "/agent-design-patterns/10-模型上下文协议MCP",
            },
            {
              text: "第 11 章：目标设定与监控",
              link: "/agent-design-patterns/11-目标设定与监控",
            },
          ],
        },
        {
          text: "第三部分：容错与扩展",
          items: [
            {
              text: "第 12 章：异常处理和恢复",
              link: "/agent-design-patterns/12-异常处理与恢复",
            },
            {
              text: "第 13 章：人机协同",
              link: "/agent-design-patterns/13-人机协同",
            },
            {
              text: "第 14 章：知识检索（RAG）",
              link: "/agent-design-patterns/14-知识检索RAG",
            },
          ],
        },
        {
          text: "第四部分：高级架构",
          items: [
            {
              text: "第 15 章：智能体间通信（A2A）",
              link: "/agent-design-patterns/15-智能体间通信A2A",
            },
            {
              text: "第 16 章：资源感知优化",
              link: "/agent-design-patterns/16-资源感知优化",
            },
            {
              text: "第 17 章：推理技术",
              link: "/agent-design-patterns/17-推理技术",
            },
            {
              text: "第 18 章：Guardrails/安全模式",
              link: "/agent-design-patterns/18-安全护栏模式",
            },
            {
              text: "第 19 章：评估和监控",
              link: "/agent-design-patterns/19-评估与监控",
            },
            {
              text: "第 20 章：优先级排序",
              link: "/agent-design-patterns/20-优先级管理",
            },
            {
              text: "第 21 章：探索和发现",
              link: "/agent-design-patterns/21-探索与发现",
            },
          ],
        },
        {
          text: "附录",
          items: [
            { text: "结论", link: "/agent-design-patterns/22-结论" },
            { text: "术语表", link: "/agent-design-patterns/23-术语表" },
            { text: "术语索引", link: "/agent-design-patterns/24-术语索引" },
            {
              text: "常见问题解答",
              link: "/agent-design-patterns/25-常见问题解答",
            },
            {
              text: "附录 A：高级提示技术",
              link: "/agent-design-patterns/A-高级提示技术",
            },
            {
              text: "附录 B：AI 智能体交互",
              link: "/agent-design-patterns/B-AI智能体交互",
            },
            {
              text: "附录 C：智能体框架概览",
              link: "/agent-design-patterns/C-智能体框架概览",
            },
            {
              text: "附录 D：使用 AgentSpace 构建智能体",
              link: "/agent-design-patterns/D-使用AgentSpace构建智能体",
            },
            {
              text: "附录 E：命令行 AI 智能体",
              link: "/agent-design-patterns/E-命令行AI智能体",
            },
            {
              text: "附录 F：智能体推理引擎剖析",
              link: "/agent-design-patterns/F-智能体推理引擎剖析",
            },
            {
              text: "附录 G：编程实现智能体",
              link: "/agent-design-patterns/G-编程实现智能体",
            },
          ],
        },
      ],

      "/deepagents/": [
        {
          text: "概览",
          items: [{ text: "DeepAgents 学习笔记", link: "/deepagents/" }],
        },
        {
          text: "正文",
          items: [
            {
              text: "01 - 入门与 harness 心智模型",
              link: "/deepagents/01-入门与harness心智模型",
            },
            {
              text: "02 - Middleware 架构与扩展",
              link: "/deepagents/02-Middleware架构与扩展",
            },
            { text: "03 - 路由与编排", link: "/deepagents/03-路由与编排" },
            {
              text: "04 - 文件系统与沙箱后端",
              link: "/deepagents/04-文件系统与沙箱后端",
            },
            {
              text: "05 - 规划与上下文管理",
              link: "/deepagents/05-规划与上下文管理",
            },
            {
              text: "06 - 子代理 Subagents",
              link: "/deepagents/06-子代理Subagents",
            },
            {
              text: "07 - Skills 技能系统",
              link: "/deepagents/07-Skills技能系统",
            },
            {
              text: "08 - 记忆与人机协作",
              link: "/deepagents/08-记忆与人机协作",
            },
            {
              text: "09 - 工具 MCP 与生产部署",
              link: "/deepagents/09-工具MCP与生产部署",
            },
            {
              text: "10 - 对比 Claude 与 Spring AI Alibaba",
              link: "/deepagents/10-对比Claude与SpringAIAlibaba",
            },
            {
              text: "11 - Middleware 实现原理（进阶）",
              link: "/deepagents/11-Middleware实现原理",
            },
          ],
        },
      ],

      "/langchainjs/": [
        {
          text: "概览",
          items: [{ text: "LangChain.js 学习笔记", link: "/langchainjs/" }],
        },
        {
          text: "正文",
          items: [
            {
              text: "01 - 入门与 LCEL 心智模型",
              link: "/langchainjs/01-入门与LCEL心智模型",
            },
            { text: "02 - 核心组件", link: "/langchainjs/02-核心组件" },
            { text: "03 - LCEL 进阶", link: "/langchainjs/03-LCEL进阶" },
            { text: "04 - 工具与 Agent", link: "/langchainjs/04-工具与Agent" },
            {
              text: "05 - LangGraph 图编排",
              link: "/langchainjs/05-LangGraph图编排",
            },
            { text: "06 - RAG 检索增强", link: "/langchainjs/06-RAG检索增强" },
            {
              text: "07 - 记忆与持久化",
              link: "/langchainjs/07-记忆与持久化",
            },
            {
              text: "08 - MCP 协议与注册原理",
              link: "/langchainjs/08-MCP协议与注册原理",
            },
            {
              text: "09 - Skills 渐进式披露原理",
              link: "/langchainjs/09-Skills渐进式披露原理",
            },
            {
              text: "10 - RAG 进阶与优化",
              link: "/langchainjs/10-RAG进阶与优化",
            },
            { text: "11 - 问题解答", link: "/langchainjs/11-问题解答" },
          ],
        },
      ],

      "/langgraph/": [
        {
          text: "概览",
          items: [{ text: "LangGraph 学习笔记", link: "/langgraph/" }],
        },
        {
          text: "正文",
          items: [
            {
              text: "01 - 入门与核心概念",
              link: "/langgraph/01-入门与核心概念",
            },
            {
              text: "02 - 状态与 Reducer",
              link: "/langgraph/02-状态与Reducer",
            },
            {
              text: "03 - 节点、边与条件路由",
              link: "/langgraph/03-节点边与条件路由",
            },
            { text: "04 - Agent 与工具", link: "/langgraph/04-Agent与工具" },
            { text: "05 - 持久化与记忆", link: "/langgraph/05-持久化与记忆" },
            { text: "06 - 人机协作", link: "/langgraph/06-人机协作" },
            { text: "07 - 流式输出", link: "/langgraph/07-流式输出" },
            { text: "08 - 多 Agent 编排", link: "/langgraph/08-多Agent编排" },
            {
              text: "09 - 复杂状态管理",
              link: "/langgraph/09-复杂状态管理",
            },
            {
              text: "10 - 复杂路由设计",
              link: "/langgraph/10-复杂路由设计",
            },
            {
              text: "11 - 人机协作深度",
              link: "/langgraph/11-人机协作深度",
            },
            { text: "12 - 上下文管理", link: "/langgraph/12-上下文管理" },
          ],
        },
      ],

      "/node-llm/": [
        {
          text: "概览",
          items: [{ text: "node-llm 学习笔记", link: "/node-llm/" }],
        },
        {
          text: "正文",
          items: [
            {
              text: "01 - 最小请求与响应解析",
              link: "/node-llm/01-最小请求与响应解析",
            },
            {
              text: "02 - 系统提示词与消息角色",
              link: "/node-llm/02-系统提示词与消息角色",
            },
            {
              text: "03 - 多轮对话与历史维护",
              link: "/node-llm/03-多轮对话与历史维护",
            },
            {
              text: "04 - 工具调用与 Agent 循环",
              link: "/node-llm/04-工具调用与Agent循环",
            },
            {
              text: "05 - 向量数据库与语义检索",
              link: "/node-llm/05-向量数据库与语义检索",
            },
            {
              text: "06 - 长期记忆与 RAG",
              link: "/node-llm/06-长期记忆与RAG",
            },
            {
              text: "07 - 整合最小可用案例",
              link: "/node-llm/07-整合最小可用案例",
            },
            {
              text: "08 - 封装为简易版 SDK",
              link: "/node-llm/08-封装为简易版SDK",
            },
            {
              text: "09 - 流式输出与 SSE 解析",
              link: "/node-llm/09-流式输出与SSE解析",
            },
          ],
        },
      ],

      "/nextjs/": [
        {
          text: "概览",
          items: [{ text: "Next.js 学习笔记", link: "/nextjs/" }],
        },
        {
          text: "正文",
          items: [
            { text: "01 - 入门与核心概念", link: "/nextjs/01-introduction" },
            { text: "02 - 项目创建与配置", link: "/nextjs/02-project-setup" },
            { text: "03 - 路由系统", link: "/nextjs/03-routing" },
            {
              text: "04 - 布局与特殊文件",
              link: "/nextjs/04-layouts-and-special-files",
            },
            {
              text: "05 - Server/Client 组件",
              link: "/nextjs/05-server-client-components",
            },
            { text: "06 - 数据获取与缓存", link: "/nextjs/06-data-fetching" },
            { text: "07 - 渲染策略", link: "/nextjs/07-rendering" },
            {
              text: "08 - Route Handlers 与 Middleware",
              link: "/nextjs/08-route-handlers-middleware",
            },
            {
              text: "09 - 样式/图片/字体/SEO",
              link: "/nextjs/09-styling-images-fonts-seo",
            },
            { text: "10 - 部署与生产", link: "/nextjs/10-deployment" },
          ],
        },
      ],

      "/tanstack-start/": [
        {
          text: "概览",
          items: [
            { text: "TanStack Start 学习笔记", link: "/tanstack-start/" },
          ],
        },
        {
          text: "正文",
          items: [
            {
              text: "01 - 入门与核心概念",
              link: "/tanstack-start/01-introduction",
            },
            {
              text: "02 - 项目创建与配置",
              link: "/tanstack-start/02-project-setup",
            },
            { text: "03 - 路由系统", link: "/tanstack-start/03-routing" },
            {
              text: "04 - 文件约定与布局",
              link: "/tanstack-start/04-file-conventions-layouts",
            },
            {
              text: "05 - Server Functions",
              link: "/tanstack-start/05-server-functions",
            },
            {
              text: "06 - 数据加载与 loader",
              link: "/tanstack-start/06-data-loading",
            },
            {
              text: "07 - 渲染与 SSR",
              link: "/tanstack-start/07-rendering-ssr",
            },
            {
              text: "08 - API Routes 与 Middleware",
              link: "/tanstack-start/08-api-routes-middleware",
            },
            {
              text: "09 - 样式/Meta/资源",
              link: "/tanstack-start/09-styling-meta-resources",
            },
            { text: "10 - 部署与生产", link: "/tanstack-start/10-deployment" },
          ],
        },
      ],

      "/python/": [
        {
          text: "概览",
          items: [{ text: "Python 学习笔记", link: "/python/" }],
        },
        {
          text: "基础语法篇",
          items: [
            {
              text: "01 - 环境搭建与第一个程序",
              link: "/python/01-环境搭建与第一个程序",
            },
            { text: "02 - 变量与数据类型", link: "/python/02-变量与数据类型" },
            { text: "03 - 字符串详解", link: "/python/03-字符串详解" },
            { text: "04 - 列表与元组", link: "/python/04-列表与元组" },
            { text: "05 - 字典与集合", link: "/python/05-字典与集合" },
            { text: "06 - 流程控制", link: "/python/06-流程控制" },
            { text: "07 - 函数基础", link: "/python/07-函数基础" },
            {
              text: "08 - 输入输出与文件操作",
              link: "/python/08-输入输出与文件操作",
            },
          ],
        },
        {
          text: "高级特性篇",
          items: [
            { text: "09 - 面向对象编程", link: "/python/09-面向对象编程" },
            { text: "10 - 异常处理", link: "/python/10-异常处理" },
            { text: "11 - 模块与包", link: "/python/11-模块与包" },
            {
              text: "12 - 推导式与内置函数",
              link: "/python/12-推导式与内置函数",
            },
            { text: "13 - 迭代器与生成器", link: "/python/13-迭代器与生成器" },
            { text: "14 - 装饰器", link: "/python/14-装饰器" },
            { text: "15 - 上下文管理器", link: "/python/15-上下文管理器" },
            { text: "16 - 类型提示", link: "/python/16-类型提示" },
            { text: "17 - 异步编程", link: "/python/17-异步编程" },
            { text: "18 - 常用标准库速览", link: "/python/18-常用标准库速览" },
          ],
        },
      ],

      "/ReactNative/": [
        {
          text: "概览",
          items: [{ text: "React Native 学习笔记", link: "/ReactNative/" }],
        },
        {
          text: "基础篇",
          items: [
            {
              text: "01 - RN 与 Expo 入门",
              link: "/ReactNative/01-RN与Expo入门",
            },
            { text: "02 - 核心组件", link: "/ReactNative/02-核心组件" },
            {
              text: "03 - 样式与 StyleSheet",
              link: "/ReactNative/03-样式与StyleSheet",
            },
            { text: "04 - Flexbox 布局", link: "/ReactNative/04-Flexbox布局" },
            {
              text: "05 - 文本输入与用户交互",
              link: "/ReactNative/05-文本输入与用户交互",
            },
            { text: "06 - 列表与滚动", link: "/ReactNative/06-列表与滚动" },
            { text: "07 - 导航入门", link: "/ReactNative/07-导航入门" },
            {
              text: "08 - 状态与生命周期",
              link: "/ReactNative/08-状态与生命周期",
            },
          ],
        },
        {
          text: "进阶篇",
          items: [
            {
              text: "09 - 网络请求与数据",
              link: "/ReactNative/09-网络请求与数据",
            },
            { text: "10 - 本地存储", link: "/ReactNative/10-本地存储" },
            {
              text: "11 - 平台适配与响应式",
              link: "/ReactNative/11-平台适配与响应式",
            },
            {
              text: "12 - 设备能力与 Expo 模块",
              link: "/ReactNative/12-设备能力与Expo模块",
            },
            { text: "13 - 动画", link: "/ReactNative/13-动画" },
            { text: "14 - 性能优化", link: "/ReactNative/14-性能优化" },
            {
              text: "15 - Expo 构建与配置",
              link: "/ReactNative/15-Expo构建与配置",
            },
            { text: "16 - 测试", link: "/ReactNative/16-测试" },
            { text: "17 - 发布与上架", link: "/ReactNative/17-发布与上架" },
            {
              text: "18 - 常用库与生态速览",
              link: "/ReactNative/18-常用库与生态速览",
            },
          ],
        },
        {
          text: "专题篇",
          items: [
            {
              text: "19 - WebView 与 H5 通信",
              link: "/ReactNative/19-WebView与H5通信",
            },
            {
              text: "20 - JSBridge 通用协议案例集",
              link: "/ReactNative/20-JSBridge通用协议案例集",
            },
            {
              text: "21 - 异常监控与性能监控",
              link: "/ReactNative/21-异常监控与性能监控",
            },
            {
              text: "22 - 小米大屏与小窗适配",
              link: "/ReactNative/22-小米大屏与小窗适配",
            },
            {
              text: "23 - 应用级事件总线与跨页面通信",
              link: "/ReactNative/23-应用级事件总线与跨页面通信",
            },
          ],
        },
      ],

      "/rxjs/": [
        {
          text: "概览",
          items: [{ text: "RxJS 学习笔记", link: "/rxjs/" }],
        },
        {
          text: "基础使用篇",
          items: [
            { text: "01 - 简介与响应式思维", link: "/rxjs/01-RxJS简介与响应式思维" },
            { text: "02 - Observable 与 Observer", link: "/rxjs/02-Observable与Observer" },
            { text: "03 - Subscription 与资源清理", link: "/rxjs/03-Subscription与资源清理" },
            { text: "04 - 创建类操作符", link: "/rxjs/04-创建类操作符" },
            { text: "05 - 转换类操作符", link: "/rxjs/05-转换类操作符" },
            { text: "06 - 过滤类操作符", link: "/rxjs/06-过滤类操作符" },
            { text: "07 - 合并类操作符", link: "/rxjs/07-合并类操作符" },
            { text: "08 - 错误处理与重试", link: "/rxjs/08-错误处理与重试" },
            { text: "09 - Subject 与多播", link: "/rxjs/09-Subject与多播" },
            { text: "10 - 调度器 Scheduler", link: "/rxjs/10-调度器Scheduler" },
            { text: "11 - 工具类与自定义操作符", link: "/rxjs/11-工具类操作符与自定义操作符" },
          ],
        },
        {
          text: "应用场景篇",
          items: [
            { text: "12 - 搜索防抖与竞态处理", link: "/rxjs/12-场景-搜索防抖与竞态处理" },
            { text: "13 - 轮询与自动刷新", link: "/rxjs/13-场景-轮询与自动刷新" },
            { text: "14 - 事件流与拖拽", link: "/rxjs/14-场景-事件流与拖拽" },
            { text: "15 - 请求取消与缓存", link: "/rxjs/15-场景-请求取消与缓存" },
            { text: "16 - React 集成 RxJS", link: "/rxjs/16-场景-React集成RxJS" },
          ],
        },
        {
          text: "实现原理篇",
          items: [
            { text: "17 - Observable 与操作符管道", link: "/rxjs/17-实现原理-Observable与操作符管道" },
            { text: "18 - Subject 与调度器", link: "/rxjs/18-实现原理-Subject与调度器" },
          ],
        },
      ],

      "/nestjs/": [
        {
          text: "概览",
          items: [{ text: "NestJS 学习笔记", link: "/nestjs/" }],
        },
        {
          text: "基础篇",
          items: [
            {
              text: "01 - 简介与项目搭建",
              link: "/nestjs/01-NestJS简介与项目搭建",
            },
            { text: "02 - 控制器与路由", link: "/nestjs/02-控制器与路由" },
            {
              text: "03 - Provider 与依赖注入",
              link: "/nestjs/03-Provider与依赖注入",
            },
            { text: "04 - 模块 Module", link: "/nestjs/04-模块Module" },
          ],
        },
        {
          text: "核心篇",
          items: [
            {
              text: "05 - 中间件 Middleware",
              link: "/nestjs/05-中间件Middleware",
            },
            { text: "06 - 管道 Pipe", link: "/nestjs/06-管道Pipe" },
            { text: "07 - 守卫 Guard", link: "/nestjs/07-守卫Guard" },
            {
              text: "08 - 拦截器 Interceptor",
              link: "/nestjs/08-拦截器Interceptor",
            },
            {
              text: "09 - 异常与异常过滤器",
              link: "/nestjs/09-异常与异常过滤器",
            },
            {
              text: "10 - 自定义装饰器与元数据",
              link: "/nestjs/10-自定义装饰器与元数据",
            },
            { text: "11 - DTO 与数据验证", link: "/nestjs/11-DTO与数据验证" },
          ],
        },
        {
          text: "进阶篇",
          items: [
            { text: "12 - 配置管理", link: "/nestjs/12-配置管理" },
            {
              text: "13 - 数据库集成 Prisma",
              link: "/nestjs/13-数据库集成Prisma",
            },
            { text: "14 - 日志系统", link: "/nestjs/14-日志系统" },
            { text: "15 - 认证与授权", link: "/nestjs/15-认证与授权" },
            { text: "16 - Swagger 文档", link: "/nestjs/16-Swagger文档" },
            { text: "17 - 测试 Testing", link: "/nestjs/17-测试Testing" },
            { text: "18 - 部署与生产实践", link: "/nestjs/18-部署与生产实践" },
          ],
        },
        {
          text: "高级篇",
          items: [
            {
              text: "19 - 定时任务与消息队列",
              link: "/nestjs/19-定时任务与消息队列",
            },
            {
              text: "20 - 微服务 Microservices",
              link: "/nestjs/20-微服务Microservices",
            },
            {
              text: "21 - WebSocket 实时通信",
              link: "/nestjs/21-WebSocket实时通信",
            },
            { text: "22 - GraphQL 集成", link: "/nestjs/22-GraphQL集成" },
          ],
        },
      ],

      "/fastapi/": [
        {
          text: "概览",
          items: [{ text: "FastAPI 学习笔记", link: "/fastapi/" }],
        },
        {
          text: "基础篇",
          items: [
            { text: "01 - 初见 FastAPI", link: "/fastapi/01-初见FastAPI" },
            {
              text: "02 - 路由与路径操作",
              link: "/fastapi/02-路由与路径操作",
            },
            {
              text: "03 - 路径参数、查询参数与类型标注",
              link: "/fastapi/03-路径参数查询参数与类型标注",
            },
            {
              text: "04 - Pydantic 数据校验",
              link: "/fastapi/04-Pydantic数据校验",
            },
            {
              text: "05 - 请求体与嵌套模型",
              link: "/fastapi/05-请求体与嵌套模型",
            },
            {
              text: "06 - 响应模型与序列化",
              link: "/fastapi/06-响应模型与序列化",
            },
          ],
        },
        {
          text: "核心篇",
          items: [
            {
              text: "07 - 依赖注入 Depends",
              link: "/fastapi/07-依赖注入Depends",
            },
            {
              text: "08 - 中间件与请求生命周期",
              link: "/fastapi/08-中间件与请求生命周期",
            },
            {
              text: "09 - 异常处理与统一错误格式",
              link: "/fastapi/09-异常处理与统一错误格式",
            },
          ],
        },
        {
          text: "进阶篇",
          items: [
            {
              text: "10 - 数据库集成 SQLAlchemy",
              link: "/fastapi/10-数据库集成SQLAlchemy",
            },
            {
              text: "11 - 认证与鉴权 OAuth2 与 JWT",
              link: "/fastapi/11-认证与鉴权OAuth2与JWT",
            },
            {
              text: "12 - 模块化项目结构",
              link: "/fastapi/12-模块化项目结构",
            },
            { text: "13 - 异步与并发", link: "/fastapi/13-异步与并发" },
            {
              text: "14 - 后台任务与定时任务",
              link: "/fastapi/14-后台任务与定时任务",
            },
          ],
        },
        {
          text: "实战篇",
          items: [
            {
              text: "15 - 测试 TestClient 与 pytest",
              link: "/fastapi/15-测试TestClient与pytest",
            },
            {
              text: "16 - 流式响应与 WebSocket",
              link: "/fastapi/16-流式响应与WebSocket",
            },
            {
              text: "17 - 自动文档与 OpenAPI",
              link: "/fastapi/17-自动文档与OpenAPI",
            },
            {
              text: "18 - 部署生产实践与迁移指南",
              link: "/fastapi/18-部署生产实践与迁移指南",
            },
          ],
        },
      ],

      "/AI-base/": [
        {
          text: "概览",
          items: [{ text: "AI 基础与工具实战", link: "/AI-base/" }],
        },
        {
          text: "第一章：AI 基础认知",
          items: [
            { text: "01 - LLM 是什么", link: "/AI-base/01-LLM是什么" },
            { text: "02 - Token 详解", link: "/AI-base/02-Token详解" },
            { text: "03 - Context 上下文", link: "/AI-base/03-Context上下文" },
            { text: "04 - Prompt 详解", link: "/AI-base/04-Prompt详解" },
            {
              text: "05 - Tool 与 Function Calling",
              link: "/AI-base/05-Tool与FunctionCalling",
            },
            { text: "06 - Agent 的本质", link: "/AI-base/06-Agent的本质" },
          ],
        },
        {
          text: "第二章：Function Calling 实战",
          items: [
            {
              text: "07 - 定义与执行",
              link: "/AI-base/07-实战FunctionCalling-定义与执行",
            },
            {
              text: "08 - 多轮循环",
              link: "/AI-base/08-实战FunctionCalling-多轮循环",
            },
            {
              text: "09 - 错误处理与并行",
              link: "/AI-base/09-实战FunctionCalling-错误处理与并行",
            },
          ],
        },
        {
          text: "第三章：MCP 实战",
          items: [
            { text: "10 - MCP 协议全景", link: "/AI-base/10-MCP协议全景" },
            { text: "11 - 数据获取工具", link: "/AI-base/11-实战MCP-数据获取" },
            {
              text: "12 - 系统命令执行工具",
              link: "/AI-base/12-实战MCP-系统命令执行",
            },
            { text: "13 - 网络搜索工具", link: "/AI-base/13-实战MCP-网络搜索" },
            { text: "14 - 集成与调试", link: "/AI-base/14-实战MCP-集成与调试" },
          ],
        },
        {
          text: "第四章：Skill 实战",
          items: [
            { text: "15 - Skill 全景", link: "/AI-base/15-Skill全景" },
            { text: "16 - Skill 三要素", link: "/AI-base/16-Skill三要素" },
            { text: "17 - 完整案例", link: "/AI-base/17-实战Skill-完整案例" },
          ],
        },
        {
          text: "第五章：关系与综合",
          items: [
            { text: "18 - 三者关系与选型", link: "/AI-base/18-三者关系与选型" },
            { text: "19 - 综合实战", link: "/AI-base/19-综合实战" },
          ],
        },
      ],

      "/what-is-ai/": [
        {
          text: "概览",
          items: [{ text: "AI是怎么回事", link: "/what-is-ai/" }],
        },
        {
          text: "第一章：拆开黑箱",
          items: [
            {
              text: "01 - AI到底聪明在哪",
              link: "/what-is-ai/01_AI到底聪明在哪-从手机人脸识别说起",
            },
            {
              text: "02 - AI怎么读懂文字",
              link: "/what-is-ai/02_AI怎么读懂文字-国王减去男人等于什么",
            },
            {
              text: "03 - AI是怎么突然变厉害的",
              link: "/what-is-ai/03_AI是怎么突然变厉害的-2012所有人以为他们作弊了",
            },
            {
              text: "04 - 神经网络到底是什么",
              link: "/what-is-ai/04_神经网络到底是什么-6000万个旋钮的真相",
            },
            {
              text: "05 - AI是怎么学会的",
              link: "/what-is-ai/05_AI是怎么学会的-从做错一道题说起",
            },
            {
              text: "06 - ChatGPT为什么能对话",
              link: "/what-is-ai/06_ChatGPT为什么能对话-一篇引用17万次的论文",
            },
            {
              text: "07 - AI为什么会撒谎",
              link: "/what-is-ai/07_AI为什么会撒谎-一个律师被ChatGPT骗了",
            },
            {
              text: "08 - ChatGPT回答你的三秒钟里发生了什么",
              link: "/what-is-ai/08_ChatGPT回答你的三秒钟里发生了什么",
            },
          ],
        },
        {
          text: "第二章：AI能做什么，不能做什么",
          items: [
            {
              text: "09 - AI到底有多聪明",
              link: "/what-is-ai/09_AI到底有多聪明-一份让AI研究者也困惑的成绩单",
            },
            {
              text: "10 - AI能创造吗",
              link: "/what-is-ai/10_AI能创造吗-从一团噪声到一幅画",
            },
            {
              text: "11 - 为什么AI能赢世界冠军却开不好车",
              link: "/what-is-ai/11_为什么AI能赢世界冠军却开不好车",
            },
            {
              text: "12 - 这个框架会过时吗",
              link: "/what-is-ai/12_这个框架会过时吗-AI的天花板和你的判断力",
            },
          ],
        },
        {
          text: "第三章：和AI一起工作",
          items: [
            {
              text: "13 - 怎么让AI听懂你的话",
              link: "/what-is-ai/13_怎么让AI听懂你的话-同一个AI为什么他用得比你好10倍",
            },
            {
              text: "14 - 怎么跟AI协作不翻车",
              link: "/what-is-ai/14_怎么跟AI协作不翻车-AI说的话你该信几分",
            },
            {
              text: "15 - AI写代码有多厉害",
              link: "/what-is-ai/15_AI写代码有多厉害-快了55％但错多了75％",
            },
            {
              text: "16 - AI会取代我们吗",
              link: "/what-is-ai/16_AI会取代我们吗-它不懂孤独是什么意思",
            },
          ],
        },
      ],

      "/agent-production/": [
        {
          text: "概览",
          items: [{ text: "Agent 生产实践", link: "/agent-production/" }],
        },
        {
          text: "正文",
          items: [
            {
              text: "01 - LLM 生产环境三大经典问题与应对",
              link: "/agent-production/01-LLM生产环境三大经典问题与应对",
            },
            {
              text: "02 - Agent 工具调用与回复质量评测机制设计",
              link: "/agent-production/02-Agent工具调用与回复质量评测机制设计",
            },
          ],
        },
      ],

      "/LlamaIndex/": [
        {
          text: "概览",
          items: [{ text: "LlamaIndex 学习笔记", link: "/LlamaIndex/" }],
        },
        {
          text: "正文",
          items: [
            {
              text: "01 - 初识 LlamaIndex 与环境搭建",
              link: "/LlamaIndex/01-初识LlamaIndex与环境搭建",
            },
            {
              text: "02 - Document 与 Node 数据模型",
              link: "/LlamaIndex/02-Document与Node数据模型",
            },
            {
              text: "03 - 数据加载 Reader 全家桶",
              link: "/LlamaIndex/03-数据加载Reader全家桶",
            },
            {
              text: "04 - 文本切分 NodeParser 与 Transformations",
              link: "/LlamaIndex/04-文本切分NodeParser与Transformations",
            },
            {
              text: "05 - Embedding 嵌入模型",
              link: "/LlamaIndex/05-Embedding嵌入模型",
            },
            {
              text: "06 - 索引结构 VectorStoreIndex 与朋友们",
              link: "/LlamaIndex/06-索引结构VectorStoreIndex与朋友们",
            },
            {
              text: "07 - StorageContext 存储与持久化",
              link: "/LlamaIndex/07-StorageContext存储与持久化",
            },
            {
              text: "08 - 向量数据库集成",
              link: "/LlamaIndex/08-向量数据库集成",
            },
            {
              text: "09 - Retriever 检索器",
              link: "/LlamaIndex/09-Retriever检索器",
            },
            {
              text: "10 - NodePostprocessor 后处理与重排",
              link: "/LlamaIndex/10-NodePostprocessor后处理与重排",
            },
            {
              text: "11 - QueryEngine 查询引擎",
              link: "/LlamaIndex/11-QueryEngine查询引擎",
            },
            {
              text: "12 - 响应合成与流式输出",
              link: "/LlamaIndex/12-响应合成与流式输出",
            },
            {
              text: "13 - ChatEngine 聊天引擎与记忆",
              link: "/LlamaIndex/13-ChatEngine聊天引擎与记忆",
            },
            { text: "14 - 工具与 Agent", link: "/LlamaIndex/14-工具与Agent" },
            {
              text: "15 - Workflows 事件驱动工作流",
              link: "/LlamaIndex/15-Workflows事件驱动工作流",
            },
            { text: "16 - 高级 RAG 模式", link: "/LlamaIndex/16-高级RAG模式" },
            {
              text: "17 - 可观测性与评估",
              link: "/LlamaIndex/17-可观测性与评估",
            },
            {
              text: "18 - 多模态与 LlamaParse",
              link: "/LlamaIndex/18-多模态与LlamaParse",
            },
          ],
        },
      ],

      "/database-notes/": [
        {
          text: "概览",
          items: [{ text: "数据库学习笔记", link: "/database-notes/" }],
        },
        {
          text: "正文",
          items: [
            {
              text: "01 - 初见数据库：MySQL vs MongoDB",
              link: "/database-notes/01-初见数据库MySQLvsMongoDB",
            },
            {
              text: "02 - MySQL 入门：库表设计与 CRUD",
              link: "/database-notes/02-MySQL入门库表设计与CRUD",
            },
            {
              text: "03 - MongoDB 入门：集合文档与 CRUD",
              link: "/database-notes/03-MongoDB入门集合文档与CRUD",
            },
            {
              text: "04 - 索引：查询快慢的秘密",
              link: "/database-notes/04-索引查询快慢的秘密",
            },
            { text: "05 - 事务与 ACID", link: "/database-notes/05-事务与ACID" },
            {
              text: "06 - 锁：乐观锁与悲观锁",
              link: "/database-notes/06-锁乐观锁与悲观锁",
            },
            {
              text: "07 - 高级查询：JOIN 与聚合",
              link: "/database-notes/07-高级查询JOIN与聚合",
            },
            {
              text: "08 - 关联建模与反范式",
              link: "/database-notes/08-关联建模与反范式",
            },
            {
              text: "09 - 分库分表：业务场景与拆分思路",
              link: "/database-notes/09-分库分表业务场景与拆分思路",
            },
            {
              text: "10 - 线上表结构变更：DDL 操作与规范",
              link: "/database-notes/10-线上表结构变更DDL操作与规范",
            },
            {
              text: "11 - 云数据库：微信云开发",
              link: "/database-notes/11-云数据库微信云开发",
            },
            {
              text: "12 - 运维常识：备份、连接池与慢查询",
              link: "/database-notes/12-运维常识备份连接池与慢查询",
            },
          ],
        },
      ],

      "/docker-notes/": [
        {
          text: "概览",
          items: [{ text: "Docker 学习笔记", link: "/docker-notes/" }],
        },
        {
          text: "正文",
          items: [
            {
              text: "01 - 初见 Docker 与环境搭建",
              link: "/docker-notes/01-初见Docker与环境搭建",
            },
            {
              text: "02 - 镜像与容器常用命令",
              link: "/docker-notes/02-镜像与容器常用命令",
            },
            {
              text: "03 - Dockerfile 入门：打包自己的前端项目",
              link: "/docker-notes/03-Dockerfile入门打包自己的前端项目",
            },
            {
              text: "04 - 端口映射与数据卷",
              link: "/docker-notes/04-端口映射与数据卷",
            },
            {
              text: "05 - DockerCompose 多容器编排",
              link: "/docker-notes/05-DockerCompose多容器编排",
            },
            {
              text: "06 - 镜像优化与 dockerignore",
              link: "/docker-notes/06-镜像优化与dockerignore",
            },
            {
              text: "07 - 常用软件一键容器化",
              link: "/docker-notes/07-常用软件一键容器化",
            },
            {
              text: "08 - 容器网络基础",
              link: "/docker-notes/08-容器网络基础",
            },
            {
              text: "09 - 实战：Docker 部署一个完整网站",
              link: "/docker-notes/09-实战Docker部署一个完整网站",
            },
          ],
        },
      ],

      "/linux-notes/": [
        {
          text: "概览",
          items: [{ text: "Linux 学习笔记", link: "/linux-notes/" }],
        },
        {
          text: "正文",
          items: [
            {
              text: "01 - 初见 Linux 与连接服务器",
              link: "/linux-notes/01-初见Linux与连接服务器",
            },
            {
              text: "02 - 文件与目录操作命令",
              link: "/linux-notes/02-文件与目录操作命令",
            },
            {
              text: "03 - 文本查看与编辑",
              link: "/linux-notes/03-文本查看与编辑",
            },
            { text: "04 - 权限与用户", link: "/linux-notes/04-权限与用户" },
            {
              text: "05 - 进程与端口管理",
              link: "/linux-notes/05-进程与端口管理",
            },
            {
              text: "06 - 软件安装与环境变量",
              link: "/linux-notes/06-软件安装与环境变量",
            },
            {
              text: "07 - 打包压缩与文件传输",
              link: "/linux-notes/07-打包压缩与文件传输",
            },
            {
              text: "08 - 线上问题排查套路",
              link: "/linux-notes/08-线上问题排查套路",
            },
          ],
        },
      ],

      "/nginx-notes/": [
        {
          text: "概览",
          items: [{ text: "Nginx 学习笔记", link: "/nginx-notes/" }],
        },
        {
          text: "正文",
          items: [
            {
              text: "01 - 初见 Nginx 与环境搭建",
              link: "/nginx-notes/01-初见Nginx与环境搭建",
            },
            {
              text: "02 - 配置文件结构与核心语法",
              link: "/nginx-notes/02-配置文件结构与核心语法",
            },
            {
              text: "03 - 静态网站部署",
              link: "/nginx-notes/03-静态网站部署",
            },
            {
              text: "04 - 反向代理与负载均衡",
              link: "/nginx-notes/04-反向代理与负载均衡",
            },
            {
              text: "05 - HTTPS 证书配置",
              link: "/nginx-notes/05-HTTPS证书配置",
            },
            {
              text: "06 - gzip、缓存与跨域配置",
              link: "/nginx-notes/06-gzip缓存与跨域配置",
            },
            {
              text: "07 - 日志查看与问题排查",
              link: "/nginx-notes/07-日志查看与问题排查",
            },
            {
              text: "08 - 实战部署一个完整的个人网站",
              link: "/nginx-notes/08-实战部署一个完整的个人网站",
            },
          ],
        },
      ],

      "/redis-notes/": [
        {
          text: "概览",
          items: [{ text: "Redis 学习笔记", link: "/redis-notes/" }],
        },
        {
          text: "正文",
          items: [
            {
              text: "01 - 初见 Redis 与环境搭建",
              link: "/redis-notes/01-初见Redis与环境搭建",
            },
            {
              text: "02 - 五大数据类型与基础命令",
              link: "/redis-notes/02-五大数据类型与基础命令",
            },
            {
              text: "03 - 过期时间与 Key 管理",
              link: "/redis-notes/03-过期时间与Key管理",
            },
            {
              text: "04 - Node.js 连接 Redis",
              link: "/redis-notes/04-Nodejs连接Redis",
            },
            {
              text: "05 - 缓存实战：给接口提速",
              link: "/redis-notes/05-缓存实战给接口提速",
            },
            {
              text: "06 - 会话、点赞与排行榜",
              link: "/redis-notes/06-会话点赞与排行榜",
            },
            {
              text: "07 - 持久化与常用配置",
              link: "/redis-notes/07-持久化与常用配置",
            },
            {
              text: "08 - 实战：网站接入 Redis 完整流程",
              link: "/redis-notes/08-实战网站接入Redis完整流程",
            },
          ],
        },
      ],

      "/ai-plugin/": [
        {
          text: "概览",
          items: [{ text: "AI Plugin 学习笔记", link: "/ai-plugin/" }],
        },
        {
          text: "基础篇",
          items: [
            {
              text: "01 - Plugin 概念与生态地图",
              link: "/ai-plugin/01-Plugin概念与生态地图",
            },
            {
              text: "02 - 多平台总览与文件布局",
              link: "/ai-plugin/02-多平台总览与文件布局",
            },
            {
              text: "03 - 最小可运行 Claude Plugin",
              link: "/ai-plugin/03-最小可运行ClaudePlugin",
            },
          ],
        },
        {
          text: "核心机制篇",
          items: [
            {
              text: "04 - SKILL.md 系统：按需加载指令",
              link: "/ai-plugin/04-SKILLmd系统按需加载指令",
            },
            {
              text: "05 - Hooks 体系：会话生命周期注入",
              link: "/ai-plugin/05-Hooks体系会话生命周期注入",
            },
            {
              text: "06 - 跨平台 adapter",
              link: "/ai-plugin/06-跨平台adapter",
            },
          ],
        },
        {
          text: "动手篇",
          items: [
            {
              text: "07 - 编写你的第一个 skill",
              link: "/ai-plugin/07-编写你的第一个skill",
            },
            {
              text: "08 - 编写你的第一个 hook",
              link: "/ai-plugin/08-编写你的第一个hook",
            },
          ],
        },
        {
          text: "平台适配篇",
          items: [
            {
              text: "09 - Codex Plugin 适配",
              link: "/ai-plugin/09-CodexPlugin适配",
            },
            {
              text: "10 - Cursor / OpenCode / Gemini 适配",
              link: "/ai-plugin/10-其它平台适配",
            },
            {
              text: "11 - Marketplace 与分发",
              link: "/ai-plugin/11-Marketplace与分发",
            },
          ],
        },
        {
          text: "实战与发布篇",
          items: [
            {
              text: "12 - 端到端实战：代码评审 plugin",
              link: "/ai-plugin/12-端到端实战代码评审plugin",
            },
            {
              text: "13 - 调试、测试与发布",
              link: "/ai-plugin/13-调试测试与发布",
            },
            {
              text: "14 - 常见陷阱速查",
              link: "/ai-plugin/14-常见陷阱速查",
            },
          ],
        },
      ],

      "/server-base/": [
        {
          text: "概览",
          items: [{ text: "server-base 学习笔记", link: "/server-base/" }],
        },
        {
          text: "基础篇",
          items: [
            { text: "01 - 微服务", link: "/server-base/01-微服务" },
            { text: "02 - 分布式", link: "/server-base/02-分布式" },
            { text: "03 - Nginx", link: "/server-base/03-Nginx" },
            { text: "04 - Redis", link: "/server-base/04-Redis" },
            { text: "05 - Kafka", link: "/server-base/05-Kafka" },
            { text: "06 - 消息队列 MQ", link: "/server-base/06-消息队列MQ" },
            { text: "07 - 集群", link: "/server-base/07-集群" },
            {
              text: "08 - 前端 dist 部署",
              link: "/server-base/08-前端dist部署",
            },
          ],
        },
        {
          text: "补充篇",
          items: [
            { text: "09 - 定时任务", link: "/server-base/09-定时任务" },
            { text: "10 - WebSocket", link: "/server-base/10-WebSocket" },
            {
              text: "11 - HTTP 协议演进",
              link: "/server-base/11-HTTP协议演进",
            },
          ],
        },
        {
          text: "附录",
          items: [
            {
              text: "12 - 待学清单（Roadmap）",
              link: "/server-base/12-待学清单",
            },
          ],
        },
      ],

      "/KMP/": [
        {
          text: "概览",
          items: [{ text: "KMP 学习笔记", link: "/KMP/" }],
        },
        {
          text: "入门篇",
          items: [
            {
              text: "01 - KMP 与 Compose 入门",
              link: "/KMP/01-KMP与Compose入门",
            },
            {
              text: "02 - 环境搭建与第一个项目",
              link: "/KMP/02-环境搭建与第一个项目",
            },
            { text: "03 - Kotlin 语法速览", link: "/KMP/03-Kotlin语法速览" },
            {
              text: "04 - 项目结构与 Gradle 构建",
              link: "/KMP/04-项目结构与Gradle构建",
            },
            {
              text: "05 - expect/actual 跨端机制",
              link: "/KMP/05-expect与actual跨端机制",
            },
          ],
        },
        {
          text: "UI 篇",
          items: [
            { text: "06 - Compose UI 基础", link: "/KMP/06-Compose-UI基础" },
            { text: "07 - 布局与 Modifier", link: "/KMP/07-布局与Modifier" },
            {
              text: "08 - 常用组件与用户交互",
              link: "/KMP/08-常用组件与用户交互",
            },
            {
              text: "09 - 状态管理与重组机制",
              link: "/KMP/09-状态管理与重组机制",
            },
            { text: "10 - 多平台导航", link: "/KMP/10-多平台导航" },
          ],
        },
        {
          text: "进阶篇",
          items: [
            {
              text: "11 - 协程与 Flow 异步编程",
              link: "/KMP/11-协程与Flow异步编程",
            },
            { text: "12 - 网络请求 Ktor", link: "/KMP/12-网络请求Ktor" },
            { text: "13 - 本地存储与序列化", link: "/KMP/13-本地存储与序列化" },
            { text: "14 - 依赖注入 Koin", link: "/KMP/14-依赖注入Koin" },
            {
              text: "15 - 平台特定代码与互操作",
              link: "/KMP/15-平台特定代码与互操作",
            },
          ],
        },
        {
          text: "高级篇",
          items: [
            {
              text: "16 - Compose 跨端 UI 进阶",
              link: "/KMP/16-Compose跨端UI进阶",
            },
            { text: "17 - 性能优化", link: "/KMP/17-性能优化" },
            { text: "18 - 测试", link: "/KMP/18-测试" },
            { text: "19 - 发布与构建", link: "/KMP/19-发布与构建" },
          ],
        },
        {
          text: "附录",
          items: [
            {
              text: "附录 A：常用库与生态速览",
              link: "/KMP/A-常用库与生态速览",
            },
          ],
        },
      ],
    },

    // 搜索配置
    search: {
      provider: "local",
      options: {
        translations: {
          button: {
            buttonText: "搜索文档",
            buttonAriaLabel: "搜索文档",
          },
          modal: {
            noResultsText: "无法找到相关结果",
            resetButtonTitle: "清除查询条件",
            footer: {
              selectText: "选择",
              navigateText: "切换",
              closeText: "关闭",
            },
          },
        },
      },
    },

    // 页脚
    footer: {
      message: "基于开源项目源码学习整理",
      copyright: "© 2026 老王学习记录",
    },

    // 最后更新时间
    lastUpdated: {
      text: "最后更新于",
    },

    // 文档页脚导航
    docFooter: {
      prev: "上一页",
      next: "下一页",
    },

    // 大纲标题
    outlineTitle: "页面导航",
    outline: [2, 3],

    // 返回顶部
    returnToTopLabel: "回到顶部",

    // 菜单
    sidebarMenuLabel: "菜单",

    // 深色模式切换
    darkModeSwitchLabel: "主题",
    darkModeSwitchTitle: "切换到深色模式",
    lightModeSwitchTitle: "切换到浅色模式",
  },

  // Markdown 配置
  markdown: {
    lineNumbers: true,

    // shiki 未内置这些语言，映射到相近语言以消除 "not loaded" 警告
    // 注意：目标必须是真实语言，不能是 txt 等特殊语言（别名无法注册）
    languageAlias: {
      dot: "ini", // graphviz 语法，shiki 无对应语言
      conf: "ini",
      gitignore: "ini",
      proguard: "properties",
      haproxy: "nginx",
      apacheconf: "apache",
    },
  },

  // 最后更新时间
  lastUpdated: true,

  // 清除 URL
  cleanUrls: true,

  // 忽略 localhost 死链（文档中的本地示例地址不参与校验）
  ignoreDeadLinks: "localhostLinks",
});
