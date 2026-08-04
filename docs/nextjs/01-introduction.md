# 01 - Next.js 是什么：从 React 到全栈

> 面向：熟悉 React（hooks、组件、props）但没接触过 Next.js 的开发者
> 目标：建立 Next.js 的全局心智模型，理解它与纯 React SPA 的本质差异

---

## 一、Next.js 的定位

Next.js 是 Vercel 维护的 **React 全栈框架**。一句话概括：

> React 只负责「把组件渲染成 UI」，Next.js 把 React 放进一个完整的服务端运行时——补上了路由、数据获取、渲染策略、打包优化、图片/字体优化、以及服务端能力（API、中间件、Server Actions）。

如果你用 Vite + react-router 写过 SPA，你会感觉「一切都在浏览器里发生」：组件渲染、发请求、跳路由。Next.js 改变的是**这些事情发生的地点**——很多可以挪到服务器上，从而带来更快的首屏、更好的 SEO、更小的客户端 bundle。

### 与纯 React SPA 的对比

| 维度           | 纯 React (Vite/CRA)               | Next.js (App Router)                              |
| -------------- | --------------------------------- | ------------------------------------------------- |
| 路由           | 自己装 `react-router`，命令式配置 | **文件系统约定路由**，建文件即建路由              |
| 数据获取       | `useEffect` 里客户端发请求        | Server Component 里直接 `async/await`，服务端取数 |
| 渲染方式       | 纯 CSR（客户端渲染）              | SSR / SSG / ISR / Streaming **按路由可选**        |
| 首屏体验       | 白屏 → 加载 JS → 水合 → 可见      | 服务端直出 HTML，首屏即可见                       |
| SEO            | 差（爬虫看到空壳）                | 好（直出带内容的 HTML）                           |
| 全栈能力       | 需要单独后端                      | Route Handlers / Server Actions 内建              |
| 客户端 JS 体积 | 整个应用都要下载                  | 服务端组件**零 JS**进客户端                       |

关键不是「Next.js 比 React 好」，而是 **Next.js 是 React 的超集**——你写的还是 React 组件，只是多了一套关于「在哪渲染、何时渲染、如何取数」的规则。

---

## 二、最大的认知转变：组件可以跑在服务器上

这是 React 开发者学 Next.js 最需要跨过的一道坎。

在纯 React SPA 里，所有组件最终都跑在浏览器。Next.js 的 **App Router** 引入了 React Server Components（RSC）后，组件被分成两类：

### Server Components（默认）

- 在**服务器**上执行，代码**永远不会**发送到浏览器
- 可以直接 `await` 数据库查询、读文件系统、用密钥调 API
- **不能**用 `useState`、`useEffect`、事件处理器（`onClick` 等）
- 零客户端 JS 开销——它的渲染结果只是 HTML，不进 bundle

```tsx
// app/products/page.tsx —— 这是一个 Server Component（默认就是）
import { db } from '@/lib/db';

export default async function Products() {
	// 直接查数据库，不经过客户端，不暴露连接串
	const products = await db.product.findMany();
	return (
		<ul>
			{products.map(p => (
				<li key={p.id}>{p.name}</li>
			))}
		</ul>
	);
}
```

### Client Components（`'use client'`）

- 你**熟悉的那种 React**：有 `useState`、`useEffect`、事件处理器、浏览器 API
- 会被打包进客户端 bundle，在浏览器里 hydrate

```tsx
'use client'; // ← 这一行标记「客户端边界」
import { useState } from 'react';

export default function Counter() {
	const [n, setN] = useState(0);
	return <button onClick={() => setN(n + 1)}>点击 {n}</button>;
}
```

### 关键直觉：`'use client'` 是「边界」不是「身份」

很多新手以为 `'use client'` 意味着「这个组件只在客户端跑」。**不准确**。它的真实含义是：

> 从这个文件开始，它和它导入的所有模块会被打包进客户端 bundle，能在浏览器 hydrate。它依然会在服务端预渲染一次（生成初始 HTML），然后在客户端水合。

边界是**向下传导**的：一个 Server Component 可以导入并渲染一个 Client Component，但 Client Component 不能反过来导入一个「想保持服务端身份」的组件（导进来的东西都自动变成客户端模块）。

这条规则决定了你如何切分组件——**把交互逻辑下沉到叶子节点，把取数和布局留在上层服务端组件**。后面第 05 篇会专门讲切分策略。

---

## 三、App Router vs Pages Router

Next.js 有两套路由系统：

|          | Pages Router                            | App Router                          |
| -------- | --------------------------------------- | ----------------------------------- |
| 目录     | `pages/`                                | `app/`                              |
| 出现时间 | Next.js 最初（2016）                    | Next.js 13（2022）                  |
| 数据获取 | `getStaticProps` / `getServerSideProps` | Server Component 直接 `async/await` |
| 基础     | 传统 SSR                                | React Server Components             |
| 现状     | 仍维护，**不再有新特性**                | **默认推荐**，未来方向              |

**新项目一律用 App Router。** 本系列只讲 App Router。如果你看老教程满屏 `getServerSideProps`，那是 Pages Router，别照搬。

> 一个项目里两套路由可以共存（`pages/` 和 `app/` 同时存在），但新代码请写进 `app/`。

---

## 四、渲染策略概览

Next.js 最强大的能力之一：**同一种组件写法，可以按路由选择不同的渲染策略**。

| 策略          | 全称                            | 何时生成 HTML         | 典型场景                   |
| ------------- | ------------------------------- | --------------------- | -------------------------- |
| **CSR**       | Client-Side Rendering           | 浏览器运行 JS 后      | 纯交互后台（无需 SEO）     |
| **SSR**       | Server-Side Rendering           | 每次请求时，服务端    | 个性化、实时数据（仪表盘） |
| **SSG**       | Static Site Generation          | 构建时一次性          | 博客、文档、营销页         |
| **ISR**       | Incremental Static Regeneration | 构建时 + 过期后台更新 | 电商商品页、新闻           |
| **Streaming** | 流式渲染                        | 服务端分块推送        | Suspense 包裹的慢组件      |

纯 React SPA 只有 CSR 一种。Next.js 让你**在同一棵组件树里混合**：页面外壳静态生成，里面用 `Suspense` 包住的慢部分流式推送。

> 重要（Next 15+ 变化）：渲染策略**不再靠专门的函数**（如 `getServerSideProps`）声明，而是由「你是否用了动态函数（`cookies()`/`headers()`/`searchParams`）」和「`fetch` 的缓存选项」**自动推断**。第 07 篇详讲。

---

## 五、一次请求的完整流程（数据流全景）

理解这张图，就理解了 Next.js 的一半：

```
浏览器请求 /products
        │
        ▼
  Next.js 服务器
        │
        ├─ 1. 匹配 app/products/page.tsx 路由
        │
        ├─ 2. 从根 layout 向下渲染 Server Components 树
        │     ├─ app/layout.tsx   (根布局，服务端)
        │     ├─ app/products/layout.tsx (可选嵌套布局)
        │     └─ app/products/page.tsx  ← 这里 await 查数据库
        │
        ├─ 3. 遇到 Client Components → 服务端预渲染其初始 HTML，
        │     同时把它们打进客户端 bundle（供 hydrate）
        │
        ├─ 4. 遇到 <Suspense> → 先发已就绪的 HTML，慢的部分留 placeholder
        │
        ├─ 5. 把完整 HTML（含流式 chunk）响应给浏览器
        │
        ▼
  浏览器收到 HTML → 立即可见（不用等 JS）
        │
        ├─ 6. 下载客户端 JS bundle
        ├─ 7. hydrate：让 Client Components 变成交互式
        └─ 8. 之后交互由 Client Components 接管
```

对比 SPA：SPA 是「先下载全部 JS → 再渲染 → 再取数」，首屏全黑。Next.js 是「服务端先把内容渲染好发你 → 你立刻看到内容 → JS 到了再补交互」。

---

## 六、本系列学习路径

本系列共 10 篇，按「能跑起来 → 懂路由 → 懂组件 → 懂数据 → 懂渲染 → 懂部署」递进：

| 篇  | 主题                         | 关键词                                                  |
| --- | ---------------------------- | ------------------------------------------------------- |
| 01  | 入门与核心概念               | RSC 心智模型、App vs Pages、渲染策略概览                |
| 02  | 项目创建与配置               | create-next-app、next.config、env、tsconfig             |
| 03  | 路由系统                     | 文件路由、动态路由、路由组、Link/useRouter              |
| 04  | 布局与特殊文件               | layout/template、loading/error/not-found、并行/拦截路由 |
| 05  | Server/Client 组件           | 边界切分、props 限制、组合模式                          |
| 06  | 数据获取与缓存               | fetch 缓存、revalidate、Server Actions                  |
| 07  | 渲染策略                     | SSR/SSG/ISR/Streaming、动态函数、generateStaticParams   |
| 08  | Route Handlers 与 Middleware | API 路由、中间件、redirect/rewrite                      |
| 09  | 样式/图片/字体/SEO           | CSS Modules、Tailwind、next/image、next/font、metadata  |
| 10  | 部署与生产                   | Vercel/自托管/Docker、环境变量、缓存失效                |

> 建议顺序阅读，每篇都假设你已读过前面的内容。代码示例均基于 Next.js 15+ / App Router。

---

## 七、一句话总结

Next.js = **React + 服务端运行时 + 文件路由 + 渲染策略调度 + 全栈能力**。

你写的还是 React 组件，但你多了一个维度的控制力：**这个组件在哪跑、什么时候跑、数据从哪来**。掌握这个维度，就是从「React 开发者」到「Next.js 开发者」的全部转变。

下一篇，我们用 `create-next-app` 搭一个真实项目，逐项讲清每个配置文件的作用。
