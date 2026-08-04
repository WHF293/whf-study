# 04 - 文件约定与布局

> 目标：搞懂 `__root`、嵌套布局、pathless 布局路由，以及路由级的 loading/error/notFound 组件
> 对照 Next.js：把 `layout.tsx` / `loading.tsx` / `error.tsx` / `not-found.tsx` 的认知迁移

---

## 一、`__root.tsx` -- 根路由

每个 TanStack Start 项目必须有 `src/routes/__root.tsx`，它是**所有路由的祖先**，相当于 Next.js 的 `app/layout.tsx`：

```tsx
// src/routes/__root.tsx
import { createRootRoute, Outlet } from '@tanstack/react-router';

export const Route = createRootRoute({
	component: RootLayout,
});

function RootLayout() {
	return (
		<html>
			<body>
				<Header />
				<Outlet /> {/* ← 子路由渲染在这里 */}
				<Footer />
			</body>
		</html>
	);
}
```

### 关键：`<Outlet />`

`<Outlet />` from `@tanstack/react-router` 是**子路由的占位符**--父路由组件里放一个 `<Outlet />`，匹配到的子路由会渲染在那里。这是 TanStack 嵌套布局的核心机制（类似 React Router 6）。

> 对比 Next.js：Next 用 `{children}` prop 接收子路由，不用 `<Outlet />`。TanStack 用 React Router 风格的 `<Outlet />`，更贴近 React Router 用户的习惯。

---

## 二、嵌套布局

父路由文件 + 同名子目录 = 嵌套：

```
src/routes/
├── posts.tsx              ← 父路由（布局）
└── posts/
    ├── index.tsx          →  /posts
    └── $postId.tsx        →  /posts/:postId
```

- `posts.tsx` 是 `/posts/*` 的**布局路由**，它的组件包裹所有子路由
- `posts/index.tsx` 是 `/posts` 本身
- `posts/$postId.tsx` 是 `/posts/:postId`

```tsx
// src/routes/posts.tsx -- 布局路由
import { createFileRoute, Outlet } from '@tanstack/react-router';

export const Route = createFileRoute('/posts')({
	component: PostsLayout,
});

function PostsLayout() {
	return (
		<div className='flex'>
			<Sidebar /> {/* 所有 /posts/* 都有侧边栏 */}
			<main>
				<Outlet />
			</main> {/* 子路由在这里 */}
		</div>
	);
}
```

导航 `/posts` -> `/posts/42` 时：`PostsLayout` **不重新渲染**（布局持久），只有 `<Outlet />` 里的子路由切换。和 Next.js 的 `layout.tsx` 行为一致。

---

## 三、Pathless 布局路由：`_xxx`

用**下划线前缀**的文件名定义**不进 URL**的布局路由（类似 Next.js 的路由组 `(group)`）：

```
src/routes/
├── _auth.tsx              ← pathless 布局（不进 URL）
├── _auth/
│   ├── login.tsx          →  /login
│   └── register.tsx       →  /register
└── _dashboard.tsx
    └── _dashboard/
        └── settings.tsx   →  /settings
```

- `_auth.tsx` 不对应任何 URL，纯粹是 `/login`、`/register` 的共享布局
- `_auth/login.tsx` 的 URL 是 `/login`（不是 `/_auth/login`）

**用途**：给一组路由共享布局或逻辑（如鉴权检查），但不影响 URL。

```tsx
// src/routes/_auth.tsx
import { createFileRoute, Outlet, redirect } from '@tanstack/react-router';

export const Route = createFileRoute('/_auth')({
	beforeLoad: () => {
		// 给所有 _auth 下的路由统一鉴权
		if (!isAuthed()) throw redirect({ to: '/login' });
	},
	component: AuthLayout,
});

function AuthLayout() {
	return (
		<div className='auth-shell'>
			<Outlet />
		</div>
	);
}
```

> 对比 Next.js：Next 用 `(group)` 圆括号文件夹做路由组。TanStack 用 `_` 下划线前缀。语义相同：组织 + 共享布局，不进 URL。

---

## 四、路由级组件：loading / error / notFound

每个路由都能配置三种辅助组件，对应 Next.js 的 `loading.tsx` / `error.tsx` / `not-found.tsx`，但**写在同一个路由定义里**：

```tsx
export const Route = createFileRoute('/posts/$postId')({
  loader: async ({ params }) => fetchPost(params.postId),
  pendingComponent: PostLoading,     // loader 加载时
  errorComponent: PostError,         // loader/渲染出错时
  notFoundComponent: PostNotFound,   // 数据不存在时
  component: PostPage,
})

function PostLoading() { return <p>加载中...</p> }
function PostError({ error }: { error: Error }) {
  return <p>出错了：{error.message}</p>
}
function PostNotFound() { return <p>文章不存在</p> }
function PostPage() { ... }
```

### 对照 Next.js

| 场景     | Next.js                         | TanStack Start                     |
| -------- | ------------------------------- | ---------------------------------- |
| 加载态   | `loading.tsx`（自动 Suspense）  | `pendingComponent`                 |
| 错误边界 | `error.tsx`（Client Component） | `errorComponent`                   |
| 404      | `not-found.tsx` + `notFound()`  | `notFoundComponent` + `notFound()` |

**关键差异**：

- Next 把这些拆成**单独文件**（`loading.tsx`、`error.tsx`）
- TanStack 把它们**集中在一个路由定义里**，作为 `createFileRoute` 的选项

> TanStack 的做法更内聚--一个路由的所有相关配置（组件、loader、错误处理）都在一处，不用跳多个文件。代价是单个路由文件略长。

### `notFound()` 触发 404

```tsx
import { notFound } from '@tanstack/react-router';

export const Route = createFileRoute('/posts/$postId')({
	loader: async ({ params }) => {
		const post = await fetchPost(params.postId);
		if (!post) throw notFound(); // ← 触发 notFoundComponent
		return post;
	},
	notFoundComponent: () => <p>文章不存在</p>,
	component: PostPage,
});
```

---

## 五、`pendingComponent` 与 `staleTime`

`pendingComponent` 在 loader **首次**加载时显示。但 TanStack Router 有缓存机制（配合 TanStack Query 的 `staleTime`），第二次访问可能不显示 loading：

```tsx
export const Route = createFileRoute('/posts/$postId')({
	loader: async ({ params }) => fetchPost(params.postId),
	pendingMs: 1000, // loader 超过 1 秒才显示 pendingComponent（避免闪烁）
	staleTime: 10_000, // 数据 10 秒内视为新鲜，不重新加载
	gcTime: 5 * 60_000, // 离开路由后内存保留 5 分钟
	pendingComponent: Loading,
	component: PostPage,
});
```

| 选项        | 作用                                                 |
| ----------- | ---------------------------------------------------- |
| `pendingMs` | loader 跑多久后才显示 loading（防闪烁，默认 1000ms） |
| `staleTime` | 数据新鲜期，期内不重新取（默认 0，每次都取）         |
| `gcTime`    | 离开路由后缓存保留多久（默认 5 分钟）                |

> 对比 Next.js：Next 的 `loading.tsx` 每次导航都显示（除非用缓存）。TanStack 借鉴 TanStack Query 的 `staleTime`，**数据新鲜时直接复用、不显示 loading**--体验更流畅。这是它「Query 血统」的体现。

---

## 六、全局 404 与错误

### 全局 404

在 `__root.tsx` 配 `notFoundComponent`，处理所有未匹配路由：

```tsx
export const Route = createRootRoute({
	notFoundComponent: () => <h1>404 - 页面不存在</h1>,
	component: RootLayout,
});
```

### 全局错误

`errorComponent` 配在 `__root` 上，捕获所有路由未自行处理的错误：

```tsx
export const Route = createRootRoute({
	errorComponent: ({ error }) => <h1>应用出错了：{error.message}</h1>,
	component: RootLayout,
});
```

> 子路由自己的 `errorComponent` 优先；没配的冒泡到根。和 Next 的 `error.tsx` 冒泡到 `global-error.tsx` 类似。

---

## 七、特殊文件/约定速查

| 约定                | 作用                         | 类比 Next.js            |
| ------------------- | ---------------------------- | ----------------------- |
| `__root.tsx`        | 根路由（必需）               | `app/layout.tsx`        |
| `index.tsx`         | 索引路由                     | `page.tsx`（在目录下）  |
| `$param.tsx`        | 动态段                       | `[param]/page.tsx`      |
| `$.tsx`             | splat（catch-all）           | `[...slug]/page.tsx`    |
| `_xxx.tsx`          | pathless 布局（不进 URL）    | `(group)` 路由组        |
| `a.b.tsx`           | 扁平化嵌套（等价 `a/b.tsx`） | -                       |
| `<Outlet />`        | 子路由占位                   | `{children}`            |
| `pendingComponent`  | 加载态                       | `loading.tsx`           |
| `errorComponent`    | 错误边界                     | `error.tsx`             |
| `notFoundComponent` | 404                          | `not-found.tsx`         |
| `beforeLoad`        | 渲染前钩子（鉴权等）         | `middleware.ts`（部分） |

---

## 八、对照速查：我想…

| 我想要         | Next.js             | TanStack Start                   |
| -------------- | ------------------- | -------------------------------- |
| 根布局         | `app/layout.tsx`    | `__root.tsx` + `<Outlet />`      |
| 子路由占位     | `{children}`        | `<Outlet />`                     |
| 某段共享布局   | `app/段/layout.tsx` | `段.tsx` 布局路由                |
| 组织但不入 URL | `(group)`           | `_xxx.tsx`                       |
| 加载骨架       | `loading.tsx`       | `pendingComponent` + `pendingMs` |
| 错误边界       | `error.tsx`         | `errorComponent`                 |
| 404            | `not-found.tsx`     | `notFoundComponent`              |
| 全局 404       | 根 `not-found.tsx`  | `__root` 的 `notFoundComponent`  |
| 数据新鲜时复用 | （需手动缓存）      | `staleTime`（内置）              |

---

下一篇进入 TanStack Start 的灵魂特性--Server Functions（对照 Next 的 Server Actions）。
