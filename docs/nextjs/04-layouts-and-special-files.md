# 04 - 布局与特殊文件

> 目标：搞懂 `app/` 里那些保留字文件的作用，以及并行路由、拦截路由两个进阶约定

---

## 一、特殊文件全家福

App Router 的每个路由文件夹里可以放这些保留字文件，各自对应渲染流程的一个环节：

| 文件                   | 作用                                    | 是否必需       |
| ---------------------- | --------------------------------------- | -------------- |
| `page.tsx`             | 路由的 UI（让路径可访问）               | 路由必需       |
| `layout.tsx`           | 共享布局，**跨导航不重新渲染**          | 根 layout 必需 |
| `template.tsx`         | 类似 layout，但**每次导航都重新挂载**   | 可选           |
| `loading.tsx`          | 加载中 UI（自动包 Suspense）            | 可选           |
| `error.tsx`            | 错误边界（**必须是 Client Component**） | 可选           |
| `global-error.tsx`     | 替换根 layout 的全局错误边界            | 可选           |
| `not-found.tsx`        | `notFound()` 触发时的 404 UI            | 可选           |
| `global-not-found.tsx` | 全局未匹配路由的 404（Next 15+）        | 可选           |
| `route.ts`             | API 端点（Route Handler，第 08 篇）     | 与 page 二选一 |
| `default.tsx`          | 并行路由的回退 UI                       | 并行路由时用   |

---

## 二、`layout.tsx` -- 嵌套布局

布局是**包裹子路由**的共享 UI。最关键的特性：

> **导航到子路由时，layout 不会重新渲染、不丢状态。** 只有 `children`（当前 page）会换。

```tsx
// app/layout.tsx -- 根布局（必需，必须有 <html> 和 <body>）
import './globals.css';

export default function RootLayout({ children }: { children: React.ReactNode }) {
	return (
		<html lang='zh'>
			<body>
				<Header />
				{children} {/* ← 当前 page 渲染在这里 */}
				<Footer />
			</body>
		</html>
	);
}
```

### 嵌套布局

```
app/
├── layout.tsx              ← 根布局（所有页面共享）
├── dashboard/
│   ├── layout.tsx          ← dashboard 专属布局（侧边栏）
│   └── analytics/
│       └── page.tsx        ← /dashboard/analytics
```

渲染 `/dashboard/analytics` 时，组件嵌套是：

```
<RootLayout>           app/layout.tsx
  <DashboardLayout>    app/dashboard/layout.tsx
    <AnalyticsPage />  app/dashboard/analytics/page.tsx
  </DashboardLayout>
</RootLayout>
```

从 `/dashboard/analytics` 导航到 `/dashboard/settings` 时：`RootLayout`、`DashboardLayout` 都**不重新渲染**，只有 `AnalyticsPage` 换成 `SettingsPage`。侧边栏的状态、滚动位置都保留。

### 根 layout 的硬性要求

- 必须有 `<html>` 和 `<body>` 标签（整个应用只有根 layout 能有）
- 全局样式（`globals.css`）通常在这里 import

---

## 三、`template.tsx` -- 会重新挂载的布局

`template` 和 `layout` 几乎一样，唯一区别：

> **每次导航，template 都会重新挂载**（卸载旧的、挂载新的），state 不保留、effect 重新跑。

```tsx
// app/template.tsx
export default function Template({ children }: { children: React.ReactNode }) {
	return <div className='page-transition'>{children}</div>;
}
```

**何时用 template 而非 layout？**

- 需要每次进入页面都触发入场动画
- 需要每次都重置某个状态
- 需要每次导航都重新执行某个 effect（如埋点）

绝大多数情况用 `layout` 就好。`template` 是「我就想要每次都重来」的特例。

---

## 四、`loading.tsx` -- 加载态（Suspense 的语法糖）

```tsx
// app/dashboard/loading.tsx
export default function Loading() {
	return <Skeleton />; // 骨架屏
}
```

它的等价效果是：Next 自动把当前段的 page 包进 `<Suspense>`，`loading.tsx` 作为 fallback。

```
<Suspense fallback={<Loading />}>
  <Page />
</Suspense>
```

**为什么有用？** Server Component 取数是 `async` 的。取数期间，Next 可以**先发 loading UI 的 HTML**，让用户立刻看到反馈，而不是干等。配合 Streaming（第 07 篇），取数完成后再把真实内容流式推送过去。

> 关键：`loading.tsx` 是**按路由段**生效的。`app/dashboard/loading.tsx` 只在 `/dashboard/*` 路由加载时显示。

---

## 五、`error.tsx` -- 错误边界

```tsx
// app/dashboard/error.tsx
'use client'; // ← 必须是 Client Component！error 组件需要交互（重试按钮）

import { useEffect } from 'react';

export default function Error({
	error, // 错误对象
	reset, // 重置函数，调用后重试渲染该段
}: {
	error: Error & { digest?: string };
	reset: () => void;
}) {
	useEffect(() => {
		console.error(error); // 上报到错误监控
	}, [error]);

	return (
		<div>
			<h2>出错了：{error.message}</h2>
			<button onClick={() => reset()}>重试</button>
		</div>
	);
}
```

**设计要点**：

1. **必须是 Client Component**--错误恢复需要交互（点重试），Server Component 不能有事件
2. **只捕获子段的错误**，不捕获同层 `layout` 的错误（layout 错误会向上冒泡到父段的 error）
3. `reset()` 会重新渲染抛错的段，常用于「重试一次」

### `global-error.tsx` -- 接管根 layout 的错误

`error.tsx` 包在根 `layout` 内部，所以**根 layout 自己崩了它接不住**。`global-error.tsx` 替代根 layout 接管这种致命错误：

```tsx
// app/global-error.tsx
'use client';
export default function GlobalError({ error, reset }: { error: Error; reset: () => void }) {
	return (
		<html>
			<body>
				<h1>全局错误</h1>
				<button onClick={reset}>重试</button>
			</body>
		</html>
	);
}
```

注意它**必须包含 `<html>` 和 `<body>`**--因为此时根 layout 已经挂了，它要临时顶上整个文档结构。

---

## 六、`not-found.tsx` -- 404 UI

两种触发场景：

1. **主动调用** `notFound()`（来自 `next/navigation`）：

```tsx
import { notFound } from 'next/navigation';

export default async function Product({ params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const product = await fetchProduct(id);
	if (!product) {
		notFound(); // ← 抛出，渲染最近的 not-found.tsx
	}
	return <h1>{product.name}</h1>;
}
```

2. **URL 没匹配到任何路由**：Next 默认会渲染根 `not-found.tsx`。

### `global-not-found.tsx`（Next 15+ 新增）

专门处理「全局未匹配路由」的 404，和「`notFound()` 主动触发」的 404 分开定制。这样你可以让「数据不存在」和「路径不存在」显示不同页面。

> `notFound()` 还会自动注入 `<meta name="robots" content="noindex" />`，告诉爬虫别索引这个 404 页。

---

## 七、并行路由：`@slot` -- 一个布局里塞多个独立页面

普通路由一个段只渲染一个 page。并行路由用 `@` 开头的文件夹，让一个 layout **同时渲染多个独立的子路由**。

```
app/
├── layout.tsx          ← 接收 @analytics 和 @team 作为 props
├── @analytics/
│   └── page.tsx        ← 独立路由
├── @team/
│   └── page.tsx        ← 独立路由
└── page.tsx            ← 默认插槽（对应 children）
```

```tsx
// app/layout.tsx
export default function Layout({
	children,
	analytics,
	team,
}: {
	children: React.ReactNode;
	analytics: React.ReactNode;
	team: React.ReactNode;
}) {
	return (
		<div className='dashboard'>
			<main>{children}</main>
			<aside>{analytics}</aside>
			<section>{team}</section>
		</div>
	);
}
```

**核心价值**：各个插槽**独立流式渲染**。`@analytics` 慢，不会阻塞 `@team`--先到的先显示。

### `default.tsx` -- 插槽的回退

当 Next 无法恢复某插槽的历史状态（比如直接刷新某个 URL，而该插槽没有对应的当前路由），用 `default.tsx` 兜底：

```tsx
// app/@analytics/default.tsx
export default function Default() {
	return <div>暂无数据</div>;
}
```

**典型场景**：仪表盘、模态框布局、多栏独立内容。是高级特性，普通 CRUD 应用用得少。

---

## 八、拦截路由：`(..)` -- 在当前布局内打开别人的页面

拦截路由让一个路由**在不离开当前布局的情况下**渲染另一个路由的内容。最经典的例子：**模态框**。

场景：`/photo/123` 是一个独立相册详情页；但在 `/feed` 信息流里点照片，你想**用模态框打开**它，而不是跳走。

```
app/
├── feed/
│   ├── page.tsx
│   └── (..)photo/[id]/page.tsx   ← 拦截 /photo/:id，在 feed 布局内渲染
├── photo/
│   └── [id]/page.tsx             ← 真正的 /photo/:id 全页
```

### 路径约定（类似相对路径）

| 约定            | 拦截的目标层级 |
| --------------- | -------------- |
| `(.)photo`      | 同级           |
| `(..)photo`     | 上一级         |
| `(..)(..)photo` | 上两级         |
| `(...)photo`    | 从根开始       |

### 模态框工作流（拦截 + 并行路由 + history）

1. 在 `/feed` 点照片 -> 用 `router.push('/photo/123')`
2. 因为 `(..)photo/[id]` 拦截了它，Next 在 feed 布局内渲染模态框版本（不离开 feed）
3. 但 URL 确实变成了 `/photo/123`，刷新/分享这个 URL 时，走的是 `app/photo/[id]/page.tsx`（全页版本）
4. 关闭模态框 `router.back()`，回到 feed

> 这套模式叫「路由模态框」--既有模态框的体验，又有可分享的 URL 和刷新一致性。是 Next.js 路由最优雅的特性之一，但也最绕，初学知道有这个能力即可。

---

## 九、特殊文件速查表

| 我想要…               | 用这个                           |
| --------------------- | -------------------------------- |
| 所有页面共享导航栏    | `app/layout.tsx`                 |
| 某段路由专属侧边栏    | `app/段/layout.tsx`              |
| 每次进页面都重置/动画 | `template.tsx`                   |
| 取数时显示骨架屏      | `loading.tsx`                    |
| 捕获子段渲染错误      | `error.tsx`（client）            |
| 兜底根 layout 崩溃    | `global-error.tsx`（client）     |
| 数据不存在显示 404    | `notFound()` + `not-found.tsx`   |
| 一页多栏独立流式      | 并行路由 `@slot` + `default.tsx` |
| 模态框打开其他路由    | 拦截路由 `(..)xxx`               |

---

下一篇进入 Next.js 的灵魂：Server Components 与 Client Components 的边界如何切分。
