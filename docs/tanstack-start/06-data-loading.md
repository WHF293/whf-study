# 06 - 数据加载与 loader

> 目标：搞懂路由 `loader`、`useLoaderData`、`beforeLoad` 提供 context、与 TanStack Query 的缓存配合
> 对照 Next.js：TanStack Start 用「loader + Query 缓存」替代 Next 的「RSC async + fetch 缓存」

---

## 一、路由 loader：数据预取的主线

TanStack Start **没有 RSC**，组件不能直接 `async/await` 取数。数据预取靠路由的 **`loader`**：

```tsx
import { createFileRoute } from '@tanstack/react-router';
import { getPost } from '@/server/posts';

export const Route = createFileRoute('/posts/$postId')({
	// 路由加载时（服务端 SSR + 客户端导航）执行
	loader: async ({ params }) => {
		return getPost({ data: { id: params.postId } }); // 调 Server Function
	},
	component: PostPage,
});

function PostPage() {
	// ✅ 读 loader 数据，类型从 loader 返回值自动推断
	const post = Route.useLoaderData();
	return (
		<article>
			<h1>{post.title}</h1>
			<p>{post.body}</p>
		</article>
	);
}
```

### loader 何时执行

1. **首次访问（SSR）**：服务端执行 loader，数据序列化进 HTML
2. **客户端导航**：客户端执行 loader（内部调 Server Function RPC）
3. **缓存命中**：`staleTime` 内不重新执行，直接用缓存

> 对比 Next.js：Next 的 Server Component 里 `await fetch` 取数。TanStack 把取数**从组件挪到路由**--loader 是路由级的，组件只管渲染。这更接近 React Router 6.4+ 的 data APIs 模型。

---

## 二、`loader` 的参数

```tsx
loader: async ({ params, search, context, abortController }) => {
  // params: 动态参数（类型安全）
  // search: 校验后的 search params（类型安全）
  // context: beforeLoad 注入的共享状态
  // abortController: 用于取消请求
  return ...
}
```

- `params`：`{ postId: string }`，类型从路由路径推断
- `search`：zod 校验后的查询参数，类型安全
- `context`：`beforeLoad` 钩子注入的数据（见下）

> 三个参数**全部类型安全**--这是 TanStack 的招牌。Next 的 loader 等价物（Server Component）要手动声明类型。

---

## 三、`beforeLoad` -- 提供 context 与鉴权

`beforeLoad` 在 loader **之前**执行，常用于：鉴权、提供共享 context、重定向：

```tsx
export const Route = createFileRoute('/dashboard')({
	beforeLoad: async ({ location }) => {
		// 1. 鉴权
		const session = await getSession();
		if (!session) {
			throw redirect({ to: '/login', search: { redirect: location.href } });
		}
		// 2. 注入 context 给 loader 和组件
		return { session }; // ← 这会成为 loader 的 context
	},
	loader: async ({ context }) => {
		// ✅ context.session 有类型
		return getMyData({ data: { userId: context.session.userId } });
	},
	component: Dashboard,
});
```

`beforeLoad` 返回的对象，会作为 `context` 传给**同路由的 loader**，也会**继承给子路由**。所以根路由的 `beforeLoad` 注入的 context，全应用都能用。

> 对比 Next.js：Next 的鉴权散落在 middleware（请求级）或组件内。TanStack 用 `beforeLoad` 把「路由级鉴权 + context 注入」统一起来，且类型沿路由树流动。

---

## 四、`useLoaderData` 与类型流动

loader 的返回值类型**自动流向** `useLoaderData`：

```tsx
export const Route = createFileRoute('/posts/$postId')({
  loader: async ({ params }) => {
    const post = await getPost(params.postId)
    return { post, related: await getRelated(post.id) }   // 返回对象
  },
  component: PostPage,
})

function PostPage() {
  const { post, related } = Route.useLoaderData()
  // ✅ post.title、related[0].title 都有类型，无需手动声明
  return ...
}
```

> 对比 Next.js：Next 的 Server Component 取数结果没有这种「路由级类型流动」--你得手动给数据声明类型或依赖 ORM 推断。TanStack 让 loader 返回值的类型**穿透到组件**，零样板。

---

## 五、与 TanStack Query 集成（缓存）

loader 本身是「每次加载执行一次」。要做缓存、失效、乐观更新，配合 **TanStack Query**：

### 方式一：loader 里用 `ensureQueryData`（预取 + 缓存）

```tsx
import { queryOptions } from '@tanstack/react-query';

const postQuery = (id: string) =>
	queryOptions({
		queryKey: ['post', id],
		queryFn: () => getPost({ data: { id } }),
	});

export const Route = createFileRoute('/posts/$postId')({
	loader: async ({ params, context }) => {
		// 预取并缓存，组件里用 useQuery 直接命中
		await context.queryClient.ensureQueryData(postQuery(params.postId));
	},
	component: PostPage,
});

function PostPage() {
	const { postId } = Route.useParams();
	const { data: post } = useQuery(postQuery(postId)); // 命中 loader 预取的缓存
	return <h1>{post.title}</h1>;
}
```

### 方式二：直接在 loader 返回数据 + `staleTime`

```tsx
export const Route = createFileRoute('/posts/$postId')({
	loader: async ({ params }) => fetchPost(params.postId),
	staleTime: 10_000, // 10 秒内复用，不重新加载
	gcTime: 5 * 60_000,
	component: PostPage,
});
```

> TanStack Router 内置了类似 Query 的缓存语义（`staleTime`/`gcTime`）。简单场景用路由的 `staleTime` 就够；复杂场景（失效、mutation 后刷新）上 TanStack Query。

---

## 六、缓存对照：TanStack vs Next.js

|          | Next.js                                    | TanStack Start                          |
| -------- | ------------------------------------------ | --------------------------------------- |
| 缓存原语 | `fetch` 扩展（`force-cache`/`revalidate`） | TanStack Query（`staleTime`/`gcTime`）  |
| 按需失效 | `revalidatePath`/`revalidateTag`           | `queryClient.invalidateQueries`         |
| 缓存粒度 | 路径 / 标签                                | **queryKey（任意粒度）**                |
| 缓存位置 | 服务端 Data Cache                          | 客户端 + 服务端（SSR 预取）             |
| 心智模型 | 服务端缓存 + 按需重验证                    | 客户端缓存 + SWR（和 React Query 一样） |

> 核心差异：Next 的缓存主要在**服务端**（Data Cache），用 `revalidate` 控制；TanStack 的缓存主要在**客户端**（TanStack Query），用 `staleTime` 控制。TanStack 的模型对用过 React Query 的人零成本。

---

## 七、并行与依赖取数

### 并行

```tsx
loader: async ({ params }) => {
	const [user, posts] = await Promise.all([getUser(params.id), getUserPosts(params.id)]);
	return { user, posts };
};
```

### 依赖

```tsx
loader: async ({ params }) => {
	const user = await getUser(params.id);
	const posts = await getUserPosts(user.id); // 依赖 user.id
	return { user, posts };
};
```

### 跨路由依赖（`loaderDeps`）

子路由只需父 loader 的一部分数据时，用 `loaderDeps` 精确订阅：

```tsx
export const Route = createFileRoute('/posts')({
	loader: async () => fetchAllPosts(),
	loaderDeps: [], // 不依赖任何 search
	component: PostsList,
});
```

---

## 八、加载状态与错误

loader 期间显示 `pendingComponent`，出错显示 `errorComponent`（第 04 篇讲过）：

```tsx
export const Route = createFileRoute('/posts/$postId')({
	loader: async ({ params }) => fetchPost(params.postId),
	pendingMs: 1000,
	pendingComponent: () => <Skeleton />,
	errorComponent: ({ error }) => <ErrorView error={error} />,
	component: PostPage,
});
```

> 关键：loader 的**加载/错误状态由路由统一管理**，组件不用自己写 `isLoading`/`error` 状态。这是 loader 模型相比 Next「组件内 async」的优势之一--状态管理收敛到路由层。

---

## 九、数据流全景

```
浏览器请求 /posts/42
        │
        ▼
  TanStack Start 服务端
        │
        ├─ 1. beforeLoad：鉴权 + 注入 context
        │
        ├─ 2. loader：用 context 调 Server Function 取数
        │     （服务端执行，可查库）
        │
        ├─ 3. 数据 + 组件树 SSR -> HTML
        │
        ├─ 4. HTML + 序列化数据 响应浏览器
        │
        ▼
  浏览器 hydrate
        │
        ├─ 5. useLoaderData() 拿到 SSR 数据（不重新取）
        │
        └─ 6. 客户端导航到 /posts/43：
              ├─ staleTime 内？-> 复用缓存，不显示 loading
              └─ 过期？-> 重新执行 loader（客户端调 Server Fn）
```

---

## 十、速查表

| 我想要                 | 用这个                                    |
| ---------------------- | ----------------------------------------- |
| 路由级预取数据         | `loader: async ({ params }) => ...`       |
| 组件读 loader 数据     | `Route.useLoaderData()`                   |
| 路由级鉴权             | `beforeLoad` + `redirect`                 |
| 给 loader 注入共享状态 | `beforeLoad` 返回值 -> `context`          |
| 数据缓存               | `staleTime` / `gcTime`，或 TanStack Query |
| 数据失效               | `queryClient.invalidateQueries`           |
| 预取到 Query 缓存      | `ensureQueryData`                         |
| 加载/错误状态          | `pendingComponent` / `errorComponent`     |

---

下一篇讲渲染模型--TanStack Start 的 SSR 如何工作，以及 `createIsomorphicFn` 如何区分服务端/客户端代码。
