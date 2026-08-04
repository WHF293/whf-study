# TanStack Start 从 0 到 1 学习笔记

> 面向**熟悉 React、且刚学完 Next.js** 的开发者
> 基于 **TanStack Start（1.0+）**，覆盖核心 API、项目配置、路由、Server Functions、部署全链路
> **每篇都与 Next.js 对照**，便于迁移理解

---

## 为什么学 TanStack Start

如果你已经会 React 且学过 Next.js，TanStack Start 不是「另一个 Next」，而是**另一种全栈 React 哲学**：

- **端到端类型安全**：路由路径、参数、search params、loader 返回值、Server Function 出入参，**全编译期检查**--这是它碾压 Next.js 的核心
- **无 RSC 的全栈模型**：所有组件都是普通组件，服务端逻辑靠 **Server Functions** 显式抽取，心智更统一
- **TanStack 生态一体化**：与 TanStack Router / Query 天然融合
- **不锁定 Vercel**：基于 **Nitro**，可部署到 Node / Cloudflare / Deno / Bun / Vercel 任意平台

---

## 与 Next.js 的核心差异（一图速记）

```
   Next.js                          TanStack Start
   ────────                         ───────────────
   React + RSC + 服务端缓存          TanStack Router + Server Functions + 客户端缓存
        │                                      │
   ├─ 组件分 Server/Client            ├─ 组件都是普通组件（全 hydrate）
   ├─ 服务端逻辑写在组件里            ├─ 服务端逻辑显式抽成 Server Function
   ├─ 数据：组件 async/await          ├─ 数据：路由 loader
   ├─ 缓存：fetch 扩展 (Data Cache)   ├─ 缓存：TanStack Query (staleTime)
   ├─ 渲染：SSG/SSR/ISR/Streaming     ├─ 渲染：SSR/Streaming（无 SSG/ISR）
   ├─ 类型安全：较弱                  ├─ 类型安全：极强（核心卖点）
   └─ 部署：偏 Vercel                 └─ 部署：Nitro 多平台
```

**一句话**：Next 靠「组件在哪跑」分流，TanStack 靠「loader（取数）+ Server Function（操作）+ 普通组件（渲染）」三个明确角色分流，并把类型安全做到极致。

---

## 学习路径（建议顺序阅读，并与 Next.js 笔记对照）

| # | 笔记 | 主题 | 对照 Next.js |
|---|------|------|--------------|
| 01 | [入门与核心概念](01-introduction.md) | 无 RSC 哲学、与 Next 差异、请求流程 | 01 |
| 02 | [项目创建与配置](02-project-setup.md) | 脚手架、目录结构、app.config、tsconfig、env | 02 |
| 03 | [路由系统](03-routing.md) | `$param`、类型安全 Link、validateSearch | 03 |
| 04 | [文件约定与布局](04-file-conventions-layouts.md) | `__root`、`_layout`、pending/error/notFound | 04 |
| 05 | [Server Functions](05-server-functions.md) | createServerFn、validator、middleware、handler | 05+06 |
| 06 | [数据加载与 loader](06-data-loading.md) | loader、useLoaderData、beforeLoad、TanStack Query | 06 |
| 07 | [渲染与 SSR](07-rendering-ssr.md) | 无 RSC 渲染、createIsomorphicFn、Streaming、无 ISR | 07 |
| 08 | [API Routes 与 Middleware](08-api-routes-middleware.md) | Server Routes、两层 middleware、鉴权 | 08 |
| 09 | [样式/Meta/资源](09-styling-meta-resources.md) | CSS/Tailwind、路由 head、无内建 image/font | 09 |
| 10 | [部署与生产](10-deployment.md) | Nitro 多平台、env、缓存、性能、坑 | 10 |

---

## 核心 API 速览

| API | 作用 | 类比 Next.js |
|-----|------|--------------|
| `createFileRoute('/path')` | 定义路由 | `page.tsx` 文件约定 |
| `Route.useLoaderData()` | 读 loader 数据 | Server Component 的 `await` 结果 |
| `Route.useParams()` / `useSearch()` | 读参数/search（类型安全） | `params` / `searchParams` prop |
| `createServerFn()` | 定义服务端函数 | Server Actions |
| `useServerFn(fn)` | 组件里调 Server Function | 直接调 Server Action |
| `createIsomorphicFn()` | 服务端/客户端不同实现 | Server/Client Component 边界 |
| `<Link to params search>` | 类型安全导航 | `<Link href>` |
| `useNavigate()` | 编程式导航 | `useRouter().push` |
| `beforeLoad` | 路由渲染前钩子（鉴权/context） | middleware（部分） |
| `validateSearch` | 类型安全 search params | （无对应，Next 的 searchParams 弱类型） |
| `head` | 路由级 SEO/meta | `metadata` / `generateMetadata` |

---

## 我想理解…（一句话索引）

| 我想理解… | 看这篇 |
|-----------|--------|
| TanStack Start 和 Next.js 到底差在哪 | [01](01-introduction.md) |
| 没有 RSC 怎么写服务端逻辑 | [01](01-introduction.md) / [05](05-server-functions.md) |
| 客户端环境变量为什么读不到 | [02](02-project-setup.md) |
| `routeTree.gen.ts` 是什么能删吗 | [02](02-project-setup.md) / [03](03-routing.md) |
| 动态路由怎么写 | [03](03-routing.md) |
| `<Link to>` 为什么能类型检查 | [03](03-routing.md) |
| URL 查询参数怎么做类型安全 | [03](03-routing.md) |
| 嵌套布局/根布局怎么写 | [04](04-file-conventions-layouts.md) |
| loading/error/404 组件怎么配 | [04](04-file-conventions-layouts.md) |
| 怎么写 Server Function（带校验/中间件） | [05](05-server-functions.md) |
| Server Function vs Server Action | [05](05-server-functions.md) |
| 路由怎么预取数据 | [06](06-data-loading.md) |
| loader 数据怎么类型安全地读 | [06](06-data-loading.md) |
| 路由级鉴权怎么做 | [06](06-data-loading.md) / [08](08-api-routes-middleware.md) |
| 怎么区分服务端/客户端代码 | [07](07-rendering-ssr.md) |
| 为什么没有 SSG/ISR | [07](07-rendering-ssr.md) |
| 怎么写 API 端点 | [08](08-api-routes-middleware.md) |
| 两层 middleware 有什么区别 | [08](08-api-routes-middleware.md) |
| 没有 next/image 怎么优化图片 | [09](09-styling-meta-resources.md) |
| 怎么设页面 SEO | [09](09-styling-meta-resources.md) |
| 怎么部署到 Cloudflare/Deno | [10](10-deployment.md) |
| 没有 ISR 怎么缓存 | [10](10-deployment.md) |
| hydration mismatch 怎么排查 | [07](07-rendering-ssr.md) / [10](10-deployment.md) |

---

## 版本说明

- 笔记基于 **TanStack Start 1.0+**（稳定版）及 **TanStack Router**
- 已覆盖核心 API：`createFileRoute`、`createServerFn`（链式 validator/middleware/handler）、`createIsomorphicFn`、Server Routes（`server.handlers`）、`beforeLoad`、`validateSearch`
- 构建工具处于演进期（Vite/Vinxi ↔ Rsbuild），第 02 篇已说明两种配置方式，按脚手架给你的来即可

---

## 参考资源

- [TanStack Start 官方文档](https://tanstack.com/start/latest/docs/framework/react)（权威，API 细节以官方为准）
- [TanStack Router 文档](https://tanstack.com/router/latest)（路由核心，Start 建立在它之上）
- [TanStack Start vs Next.js](https://tanstack.com/start/latest/docs/framework/react/start-vs-nextjs)（官方对比，与本系列对照阅读）
- [从 Next.js 迁移](https://tanstack.com/start/latest/docs/framework/react/migrate-from-next-js)（官方迁移指南）

> 建议把这 10 篇当「地图」，官方文档当「字典」。配合你刚学的 Next.js 笔记对照阅读，能快速建立两套全栈 React 模型的完整认知。

---

去构建点什么吧！🚀
