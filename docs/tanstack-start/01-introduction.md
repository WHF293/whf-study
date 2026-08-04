# 01 - TanStack Start 是什么：类型安全的全栈 React

> 面向：熟悉 React、且刚学完 Next.js 的开发者
> 目标：理解 TanStack Start 的定位、它与 Next.js 的核心哲学差异，建立正确的心智模型

---

## 一、TanStack Start 的定位

TanStack Start 是 **TanStack 团队**（React Query、React Router、TanStack Table 那一系列库的作者 Tanner Linsley 等）出品的**全栈 React 框架**。一句话：

> 在 **TanStack Router**（类型安全路由）之上，加了一层服务端运行时--让你能写 Server Functions、做 SSR、部署全栈应用，但**不引入 React Server Components**。

如果你把 Next.js 当作「React + 服务端运行时 + RSC」，那 TanStack Start 是「**React + TanStack Router + Server Functions + SSR**」--它**显式**地处理服务端逻辑，而不是靠 RSC 隐式地让组件跑在服务器上。

### 为什么会有它

TanStack 团队做路由和数据库（Query）多年，他们的核心信念是 **类型安全**。Next.js 的文件路由虽然方便，但类型推断较弱（链接目标、search params、loader 返回值经常是 `any`）。TanStack Start 把「端到端类型安全」做成了一等公民：

- 路由路径、参数、search params **全类型推断**
- `<Link to>` 的 `to` 拼错或参数缺失，**编译期报错**
- loader 的返回值类型**自动流向** `useLoaderData()`
- Server Functions 的入参/出参**端到端类型安全**

---

## 二、与 Next.js 的核心差异（最重要的一张表）

| 维度              | Next.js (App Router)                         | TanStack Start                                              |
| ----------------- | -------------------------------------------- | ----------------------------------------------------------- |
| **组件模型**      | Server Components + Client Components（RSC） | **无 RSC**，组件都是普通 React 组件                         |
| **服务端逻辑**    | 组件 `async/await` + Server Actions          | **Server Functions**（显式抽取）                            |
| **数据加载**      | Server Component 里 `await fetch`            | 路由 **loader**（路由级，类似 React Router）                |
| **路由类型安全**  | 较弱（靠 IDE 插件提示链接）                  | **极强**（路径/参数/search/loader 全推断）                  |
| **路由定义**      | 文件即路由（`page.tsx`）                     | 文件 + `createFileRoute()` 显式定义                         |
| **动态参数**      | `[id]`                                       | `$postId`                                                   |
| **构建工具**      | Turbopack / webpack（私有）                  | **Vite / Vinxi / Rsbuild**（标准工具链）                    |
| **部署**          | 偏向 Vercel                                  | 基于 **Nitro**，任意平台（Vercel/Node/Cloudflare/Deno/...） |
| **图片/字体优化** | 内建 `next/image`、`next/font`               | 无内建，用第三方或自行处理                                  |
| **缓存原语**      | `fetch` 扩展 + Data Cache                    | 依赖 **TanStack Query**（staleTime/gcTime）                 |
| **生态成熟度**    | 极成熟（2016 至今）                          | 较新（1.0 稳定不久）                                        |

---

## 三、最大的心智转变：没有 RSC，靠 Server Functions 显式抽取

这是 Next.js 开发者转 TanStack Start 最需要扭转的认知。

### Next.js 的方式（RSC）

组件**默认跑在服务器**，能直接 `await` 数据库。要交互才加 `'use client'`：

```tsx
// Next.js: Server Component，默认服务端
export default async function Products() {
	const products = await db.product.findMany(); // 直接查库
	return (
		<ul>
			{products.map(p => (
				<li>{p.name}</li>
			))}
		</ul>
	);
}
```

### TanStack Start 的方式（无 RSC）

**所有组件本质上都是「客户端组件」**--它们会被 hydrate、能交互。服务端逻辑必须**显式**地写成一个 Server Function，然后被调用：

```tsx
// 1. 定义 Server Function（只在服务端执行）
export const getProducts = createServerFn().handler(async () => {
	return db.product.findMany(); // 服务端查库
});

// 2. 路由 loader 调用它（服务端预取 + 客户端导航时复用）
export const Route = createFileRoute('/products')({
	loader: () => getProducts(),
	component: Products,
});

// 3. 组件读 loader 数据
function Products() {
	const products = Route.useLoaderData();
	return (
		<ul>
			{products.map(p => (
				<li key={p.id}>{p.name}</li>
			))}
		</ul>
	);
}
```

### 两种哲学的本质区别

|                    | Next.js (RSC)                      | TanStack Start                           |
| ------------------ | ---------------------------------- | ---------------------------------------- |
| 服务端逻辑在哪     | **隐式**：写在组件里，框架决定跑哪 | **显式**：抽成 Server Function，明确边界 |
| 组件能不能 `async` | Server Component 可以              | 不行，组件都是普通同步 React             |
| 数据怎么到组件     | 组件直接 await                     | loader 取好，hook 读                     |
| 心智负担           | 要随时判断「这个组件跑在哪」       | 组件统一是客户端思维，服务端逻辑单独抽   |

> TanStack Start 的哲学：**别让组件关心自己在哪跑**。组件永远是「React 组件」，服务端能力是「你显式调用的函数」。这更接近传统 React + API 的心智，但通过 Server Functions 消除了手写 API 的负担。

---

## 四、核心 API 速览（先认个脸）

| API                        | 作用                          | 类比 Next.js                              |
| -------------------------- | ----------------------------- | ----------------------------------------- |
| `createFileRoute('/path')` | 定义一个路由                  | `page.tsx` 文件约定                       |
| `Route.useLoaderData()`    | 读路由 loader 数据            | Server Component 的 `await` 结果          |
| `createServerFn()`         | 定义服务端函数                | Server Actions                            |
| `useServerFn(fn)`          | 在组件里调 Server Function    | 直接调 Server Action                      |
| `createIsomorphicFn()`     | 同一函数服务端/客户端不同实现 | Server/Client Component 边界              |
| `<Link to>`                | 类型安全导航                  | `<Link href>`                             |
| `useNavigate()`            | 编程式导航                    | `useRouter().push`                        |
| `loader`                   | 路由级数据预取                | （无直接对应，类似 `getServerSideProps`） |

---

## 五、一次请求的流程（对照 Next.js）

```
浏览器请求 /products
        │
        ▼
  TanStack Start 服务器（Nitro）
        │
        ├─ 1. 匹配路由 /products -> src/routes/products.tsx
        │
        ├─ 2. 执行该路由的 loader（服务端）
        │     └─ loader 调用 getProducts() Server Function -> 查库
        │
        ├─ 3. 用 loader 数据 + 组件树做 SSR，生成 HTML
        │     （组件本身是普通 React，SSR 时在服务端渲染一次）
        │
        ├─ 4. HTML + 序列化的 loader 数据 + JS bundle 响应浏览器
        │
        ▼
  浏览器收到 HTML -> 立即可见
        │
        ├─ 5. hydrate：组件水合为可交互
        ├─ 6. 之后客户端导航时：
        │     - loader 会在客户端再执行（调 Server Function）
        │     - 用 TanStack Query 缓存（staleTime 控制新鲜度）
        └─ 7. 交互操作（提交表单）-> 调 Server Function
```

**关键差异**：Next.js 靠「组件在哪跑」分流；TanStack Start 靠「loader（取数）+ Server Function（操作）+ 普通组件（渲染）」三个明确角色分流。首次请求 SSR，后续客户端导航走 loader + 缓存。

---

## 六、什么时候选 TanStack Start 而非 Next.js

**选 TanStack Start 如果：**

- 你极度重视**类型安全**，受够了 Next 的 `any`
- 你已经在用 **TanStack Query / Router**，想要一体化
- 你想要**无 RSC 的全栈模型**（团队不想学 RSC 心智）
- 你需要**部署到非 Vercel 平台**（Cloudflare Workers、Deno、Bun 等）
- 你喜欢**标准工具链**（Vite 生态）

**选 Next.js 如果：**

- 要**最成熟生态**和最多教程/招聘
- 需要 **RSC** 带来的极致 bundle 优化（服务端组件零 JS）
- 需要 **ISR**（TanStack Start 主要是 SSR，无内建 ISR）
- 需要 `next/image`、`next/font` 等内建优化
- 部署到 **Vercel**，享受零配置

---

## 七、本系列学习路径（与 Next.js 笔记对照）

本系列 10 篇，结构与你刚学的 Next.js 笔记一一对照，便于迁移理解：

| #   | 主题                     | 对照 Next.js                                      |
| --- | ------------------------ | ------------------------------------------------- |
| 01  | 入门与核心概念           | 01（无 RSC 哲学）                                 |
| 02  | 项目创建与配置           | 02（app.config/Vite 替代 next.config）            |
| 03  | 路由系统                 | 03（`$param` 替代 `[id]`，类型安全路由）          |
| 04  | 文件约定与布局           | 04（`__root`/`_layout` 替代 layout.tsx）          |
| 05  | Server Functions         | 05+06（替代 Server/Client 组件 + Server Actions） |
| 06  | 数据加载与 loader        | 06（loader 替代 RSC async 取数）                  |
| 07  | 渲染与 SSR               | 07（SSR，无 SSG/ISR）                             |
| 08  | API Routes 与 Middleware | 08（Server Routes 替代 Route Handlers）           |
| 09  | 样式/Meta/资源           | 09（无内建 image/font）                           |
| 10  | 部署与生产               | 10（Nitro 多平台替代 Vercel 锁定）                |

> 建议对照着读：每篇都会点明「这跟 Next.js 的 X 对应，但有何不同」。

---

## 八、一句话总结

TanStack Start = **TanStack Router（类型安全路由）+ Server Functions（显式服务端逻辑）+ SSR + Nitro（多平台部署）**。

它的核心主张：**不要让组件关心自己在哪跑，而是把服务端逻辑显式抽成函数**。配合端到端类型安全，写起来更像「类型安全的全栈 React」，而非 Next 那种「RSC 心智体操」。

下一篇，搭项目，逐项讲配置。
