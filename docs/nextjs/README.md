# Next.js 从 0 到 1 学习笔记

> 面向**熟悉 React、但没接触过 Next.js** 的开发者
> 基于 **Next.js 15+ / App Router**，覆盖核心 API、项目配置、路由、渲染、部署全链路

---

## 为什么要学 Next.js

如果你已经会 React，Next.js 不是「另一门框架」，而是给 React 加了一个**服务端运行时**--让你能控制「组件在哪渲染、何时渲染、数据从哪来」。它带来：

- **更好的首屏与 SEO**：服务端直出 HTML，不再是 SPA 白屏
- **文件即路由**：建文件夹就是建路由，告别 `react-router` 配置
- **全栈一体**：Server Component 取数、Server Actions 写库、Route Handler 写 API，前后端同一代码库
- **更小的客户端 bundle**：Server Component 零 JS 进浏览器

---

## 学习路径（建议顺序阅读）

| #   | 笔记                                                            | 主题                                                    | 关键词                                        |
| --- | --------------------------------------------------------------- | ------------------------------------------------------- | --------------------------------------------- |
| 01  | [入门与核心概念](01-introduction.md)                            | RSC 心智模型、App vs Pages、渲染策略概览、请求流程全景  | Server/Client Component、渲染策略             |
| 02  | [项目创建与配置](02-project-setup.md)                           | create-next-app、目录结构、next.config、tsconfig、env   | 配置、环境变量、脚本命令                      |
| 03  | [路由系统](03-routing.md)                                       | 文件路由、动态路由、catch-all、路由组、导航 API         | `[id]`、`@slot`、Link、useRouter              |
| 04  | [布局与特殊文件](04-layouts-and-special-files.md)               | layout/template、loading/error/not-found、并行/拦截路由 | Suspense、错误边界、路由模态框                |
| 05  | [Server/Client 组件](05-server-client-components.md)            | 边界切分、props 限制、组合模式、children 逃生舱         | `'use client'`、props 序列化                  |
| 06  | [数据获取与缓存](06-data-fetching.md)                           | fetch 扩展、缓存语义、按需重验证、Server Actions        | `revalidate`、`revalidateTag`、`'use server'` |
| 07  | [渲染策略](07-rendering.md)                                     | 静态/动态自动判定、generateStaticParams、Streaming      | SSG/SSR/ISR、Suspense、`dynamic`              |
| 08  | [Route Handlers 与 Middleware](08-route-handlers-middleware.md) | API 路由、中间件、redirect/rewrite、Edge Runtime        | `route.ts`、`middleware.ts`、matcher          |
| 09  | [样式/图片/字体/SEO](09-styling-images-fonts-seo.md)            | CSS Modules/Tailwind、next/image、next/font、Metadata   | 图片优化、字体优化、SEO                       |
| 10  | [部署与生产](10-deployment.md)                                  | Vercel/自托管/Docker、env、缓存失效、性能优化、常见坑   | standalone、ISR 缓存、hydration               |

---

## 核心心智模型（一图速记）

```
                    ┌─────────────────────────────────┐
                    │   Next.js = React + 服务端运行时  │
                    └─────────────────────────────────┘
                                    │
        ┌───────────────┬───────────┴───────────┬───────────────┐
        ▼               ▼                       ▼               ▼
   文件路由         组件模型               渲染策略           全栈能力
   app/ 文件夹      Server Component       SSG/SSR/ISR       Server Actions
   = URL 段         (默认, 零 JS)          自动判定 +         Route Handlers
                   Client Component       Streaming          Middleware
                   ('use client')
```

**一句话**：你写的还是 React 组件，但多了一个维度--**这个组件在哪跑、什么时候跑、数据从哪来**。掌握这个维度，就是从 React 到 Next.js 的全部转变。

---

## 如何使用这套笔记

1. **按 01 → 10 顺序通读**，每篇都假设读过前面的内容
2. 每篇末尾有**速查表**，可当手册随时回查
3. 读完后用 `npx create-next-app@latest` 起个项目，亲手敲一遍概念
4. 遇到具体问题，按下方「我想理解…」索引定位

---

## 我想理解…（一句话索引）

| 我想理解…                          | 看这篇                                |
| ---------------------------------- | ------------------------------------- |
| Next.js 到底比 React 多了什么      | [01](01-introduction.md)              |
| `create-next-app` 每个选项什么意思 | [02](02-project-setup.md)             |
| `next.config` 怎么配               | [02](02-project-setup.md)             |
| 环境变量为什么客户端读不到         | [02](02-project-setup.md)             |
| 怎么定义路由 `/products/:id`       | [03](03-routing.md)                   |
| 路由组 `(group)` 干嘛用            | [03](03-routing.md)                   |
| 怎么编程式跳转                     | [03](03-routing.md)                   |
| 布局为什么不重新渲染               | [04](04-layouts-and-special-files.md) |
| 怎么做加载骨架屏                   | [04](04-layouts-and-special-files.md) |
| 怎么做 404 页面                    | [04](04-layouts-and-special-files.md) |
| 怎么做模态框路由                   | [04](04-layouts-and-special-files.md) |
| 什么时候加 `'use client'`          | [05](05-server-client-components.md)  |
| 为什么不能给客户端组件传函数       | [05](05-server-client-components.md)  |
| Server Component 怎么取数          | [06](06-data-fetching.md)             |
| fetch 缓存怎么控制                 | [06](06-data-fetching.md)             |
| 数据改了怎么清缓存                 | [06](06-data-fetching.md)             |
| 怎么写表单提交                     | [06](06-data-fetching.md)             |
| 页面什么时候静态、什么时候动态     | [07](07-rendering.md)                 |
| 怎么做流式渲染                     | [07](07-rendering.md)                 |
| 怎么写 API 接口                    | [08](08-route-handlers-middleware.md) |
| 怎么做登录拦截                     | [08](08-route-handlers-middleware.md) |
| 图片怎么优化                       | [09](09-styling-images-fonts-seo.md)  |
| 怎么设页面 title/SEO               | [09](09-styling-images-fonts-seo.md)  |
| 怎么部署                           | [10](10-deployment.md)                |
| Docker 怎么打镜像                  | [10](10-deployment.md)                |
| 水合报错怎么排查                   | [10](10-deployment.md)                |

---

## 版本说明

- 笔记基于 **Next.js 15+ / App Router**
- 已覆盖 Next 15 的重大变化：`fetch` 默认 `no-store`、`params`/`searchParams`/`cookies`/`headers` 异步化、`global-not-found` 等
- 老的 **Pages Router**（`getStaticProps`/`getServerSideProps`）不在本系列范围内，新项目请用 App Router

---

## 参考资源

- [Next.js 官方文档](https://nextjs.org/docs)（权威，遇到细节以官方为准）
- [React Server Components RFC](https://github.com/reactjs/rfcs/blob/main/text/0188-server-components.md)（理解 RSC 设计动机）
- [Next.js Learn](https://nextjs.org/learn)（官方交互式教程）

> 建议把这 10 篇当「地图」，官方文档当「字典」--地图帮你建立全局，字典解决具体 API。

---

去构建点什么吧！🚀
