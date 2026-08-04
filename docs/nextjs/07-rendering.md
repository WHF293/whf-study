# 07 - 渲染策略

> 目标：搞懂 Next.js 如何在 SSR/SSG/ISR/Streaming 间自动判定与切换，以及如何手动控制

---

## 一、核心概念：静态 vs 动态

Next.js 的渲染分两大类，理解它们的判定规则是本篇核心：

|          | 静态渲染（默认）                          | 动态渲染                  |
| -------- | ----------------------------------------- | ------------------------- |
| 何时渲染 | **构建时**（`next build`）一次，生成 HTML | **每次请求**时重新渲染    |
| 缓存     | HTML 被 CDN 缓存，秒开                    | 不缓存（或按 fetch 选项） |
| 适用     | 公开、不因用户变化的内容                  | 带用户身份、实时数据      |

**关键转变**（对比 Pages Router）：App Router **不再靠专门的函数**（`getStaticProps`/`getServerSideProps`）声明渲染模式，而是**自动推断**--取决于你在组件里用了什么。

---

## 二、自动判定规则：用了「动态函数」就变动态

Next.js 在构建时分析每个路由的组件树，判定它是静态还是动态：

### 会让路由变「动态」的（动态函数）

| 用了什么                            | 为什么动态                                   |
| ----------------------------------- | -------------------------------------------- |
| `await cookies()`                   | cookie 因用户而异                            |
| `await headers()`                   | header 因请求而异                            |
| `await searchParams`（page prop）   | URL 查询参数因请求而异                       |
| `await params`（动态路由）          | 但配合 `generateStaticParams` 可静态化，见下 |
| `fetch(url, { cache: 'no-store' })` | 显式不缓存                                   |
| `unstable_noStore()`                | 显式退出静态化                               |

### 会让路由保持「静态」的

- 不用上述任何动态函数
- `fetch` 用 `force-cache` 或 `revalidate`
- 只用 `params`（且有 `generateStaticParams` 枚举了所有值）

> 判定是**整条路由**的：只要路由树里**任何一个组件**用了动态函数，整条路由变动态。所以把动态部分隔离到子组件 + Suspense，能让外层保持静态（见 Streaming）。

---

## 三、`generateStaticParams` -- 预生成动态路由

动态路由 `[id]` 默认是动态渲染的。但如果你想**构建时**就为已知的一批 `id` 生成静态页：

```tsx
// app/products/[id]/page.tsx
export async function generateStaticParams() {
	const products = await fetch('https://api/products').then(r => r.json());
	return products.map((p: { id: string }) => ({ id: p.id }));
	// 返回 [{ id: '1' }, { id: '2' }, ...]
}

export default async function Product({ params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const product = await fetch(`https://api/products/${id}`).then(r => r.json());
	return <h1>{product.name}</h1>;
}
```

构建时，Next 会为 `id=1`、`id=2`... 各生成一个静态 HTML。

### `dynamicParams` -- 未预生成的参数怎么办

```tsx
export const dynamicParams = false; // 默认 true
```

- `true`（默认）：访问没在 `generateStaticParams` 里列出的 `id`（如 `/products/999`），**按需动态生成**并缓存
- `false`：访问未列出的 `id` 直接 **404**

> 典型场景：商品页只预生成 top 100，其余的 `dynamicParams: true` 让用户访问时即时生成（生成后缓存，下次秒开）。这就是 ISR 的效果。

---

## 四、路由段配置：手动控制渲染

每个 `page.tsx` / `layout.tsx` 可以导出配置对象，显式控制行为：

```tsx
// app/products/page.tsx
export const dynamic = 'force-dynamic'; // 强制动态渲染
export const revalidate = 60; // 默认重验证间隔（秒）
export const dynamicParams = true; // generateStaticParams 未列的参数是否动态生成
export const fetchCache = 'auto'; // fetch 默认缓存策略
export const runtime = 'nodejs'; // 运行时：'nodejs' | 'edge'
export const preferredRegion = 'auto'; // 部署区域（Vercel Edge）
```

### `dynamic` 的取值

| 值                | 含义                                                   |
| ----------------- | ------------------------------------------------------ |
| `'auto'`（默认）  | 自动判定                                               |
| `'force-dynamic'` | 强制动态（等价于用了 cookies/headers）                 |
| `'force-static'`  | 强制静态（即使用了动态函数也静态化，动态函数返回空值） |
| `'error'`         | 强制静态，若无法静态化则**构建报错**                   |

> `force-static` 要慎用：它会让你读到的 `cookies()` 变成空值，可能掩盖 bug。多数时候让 `auto` 自动判定即可。

---

## 五、四种渲染策略对照

| 策略          | 怎么实现                                                       | 何时生成 HTML         | 缓存                              |
| ------------- | -------------------------------------------------------------- | --------------------- | --------------------------------- |
| **SSG**       | 默认 + 不用动态函数 + `force-cache`                            | 构建时                | 永久（直到重新部署或 revalidate） |
| **SSR**       | 用动态函数 或 `force-dynamic`                                  | 每次请求              | 不缓存                            |
| **ISR**       | `generateStaticParams` + `revalidate` 或 `dynamicParams: true` | 构建时 + 过期后台刷新 | 带过期                            |
| **CSR**       | 全 Client Component + 客户端取数                               | 浏览器                | 无                                |
| **Streaming** | `<Suspense>` 包裹异步组件                                      | 服务端分块            | 跟随子组件策略                    |

> 注意：Next 15+ 因 `fetch` 默认 `no-store`，一个**没有显式缓存选项**的路由默认倾向动态。要静态化，需 `force-cache` 或 `revalidate`。

---

## 六、Streaming：流式渲染

传统 SSR 是「整个页面取完数 -> 一次性发 HTML」。慢请求会让用户干等。

Streaming 是「**先发能发的，慢的部分留位置，好了再补**」。靠 React 的 `<Suspense>` 实现：

```tsx
// app/dashboard/page.tsx
import { Suspense } from 'react';

export default function Dashboard() {
	return (
		<>
			<h1>仪表盘</h1>
			<Suspense fallback={<p>加载用户...</p>}>
				<UserProfile /> {/* 慢：查 DB */}
			</Suspense>
			<Suspense fallback={<p>加载订单...</p>}>
				<Orders /> {/* 慢：调外部 API */}
			</Suspense>
		</>
	);
}

async function UserProfile() {
	const user = await db.user.findFirst(); // 慢查询
	return <div>{user.name}</div>;
}

async function Orders() {
	const orders = await fetch('https://api/orders').then(r => r.json());
	return (
		<ul>
			{orders.map(o => (
				<li key={o.id}>{o.id}</li>
			))}
		</ul>
	);
}
```

### 发生了什么

1. 服务器立刻发出 `<h1>` + 两个 `<p>加载中...</p>` 的 HTML
2. `UserProfile` 查完，服务器**流式追加**一段 `<script>` 把第一个 fallback 替换成真实内容
3. `Orders` 完成后再追加替换第二个

用户从第一字节起就看到内容在逐步填充，而不是白屏干等。

### `loading.tsx` 是 Streaming 的语法糖

第 04 篇讲过 `loading.tsx` 自动包 Suspense。本质就是 Streaming--取数期间显示 loading，取完流式替换。

### 关键价值：慢组件不拖累快组件

没有 Streaming，一个慢查询让整个页面卡住。有了 Streaming，**快的先到先显示，每个 Suspense 边界独立流式**。这是 Next.js 性能体验的核心机制。

---

## 七、静态 + 动态混合

一棵路由树可以混合策略。常见模式：

```tsx
// app/blog/[slug]/page.tsx
export async function generateStaticParams() {
	return (await getAllSlugs()).map(slug => ({ slug }));
}

export const revalidate = 60; // 每 60 秒后台刷新

export default async function Post({ params }: { params: Promise<{ slug: string }> }) {
	const { slug } = await params;
	// force-cache 让这个 fetch 用 ISR 缓存
	const post = await fetch(`${API}/posts/${slug}`, {
		next: { revalidate: 60, tags: [`post-${slug}`] },
	}).then(r => r.json());

	return (
		<article>
			<h1>{post.title}</h1>
			<Suspense fallback={<CommentsSkeleton />}>
				<Comments postId={post.id} /> {/* 评论区用动态流式 */}
			</Suspense>
		</article>
	);
}
```

- 文章主体：ISR（构建时生成 + 60 秒刷新）
- 评论区：动态流式（实时加载）

一个页面，三种策略共存。这是 Next.js 渲染模型的威力。

---

## 八、如何选择渲染策略（决策树）

```
这个页面的数据是否因用户/请求而异？
├─ 否（公开内容，如博客、营销页）
│   └─ 静态（SSG）或 ISR
│       └─ 数据多久变一次？
│           ├─ 几乎不变 → SSG（force-cache）
│           └─ 定期变 → ISR（revalidate）
│           └─ 变更时主动失效 → SSG + revalidateTag
├─ 是（用户私有、实时）
│   └─ 动态（SSR）
│       └─ 有慢部分吗？
│           ├─ 有 → Streaming（Suspense）
│           └─ 没有 → 普通动态
└─ 纯客户端交互（无 SEO 需求）
    └─ CSR（Client Component 取数）
```

---

## 九、速查表

| 想要               | 配置                                                                |
| ------------------ | ------------------------------------------------------------------- |
| 构建时静态生成     | 默认 + `fetch` 用 `force-cache`                                     |
| 动态路由预生成     | `generateStaticParams`                                              |
| 未预生成参数 404   | `export const dynamicParams = false`                                |
| 每次请求重新渲染   | 用 `cookies`/`headers` 或 `export const dynamic = 'force-dynamic'`  |
| 定时刷新静态页     | `export const revalidate = 秒` 或 `fetch({ next: { revalidate } })` |
| 流式渲染           | `<Suspense>` 包裹异步组件                                           |
| 慢部分不拖累快部分 | 把慢的拆成独立 Suspense 边界                                        |

---

下一篇讲 Route Handlers（写 API）和 Middleware（请求拦截）。
