# 03 - 路由系统

> 目标：搞懂 TanStack Router 的文件路由约定、`$param` 动态路由、类型安全的导航与 search params
> 对照 Next.js：把 `[id]` / `<Link href>` / `searchParams` 的认知迁移，并感受类型安全的碾压优势

---

## 一、核心约定：文件名即路径，但需显式 `createFileRoute`

TanStack Router 也是**文件路由**，但和 Next.js 有两点关键不同：

1. **文件名直接是路径段**（没有 `page.tsx` 后缀）：`about.tsx` -> `/about`
2. **必须显式 `createFileRoute` 导出 `Route`**：类型安全的来源

```
src/routes/
├── __root.tsx              ->  根路由
├── index.tsx               ->  /
├── about.tsx               ->  /about
├── posts.tsx               ->  /posts（布局路由）
└── posts/
    └── $postId.tsx         ->  /posts/:postId
```

### 一个路由文件的骨架

```tsx
// src/routes/about.tsx
import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/about')({
	component: AboutPage,
});

function AboutPage() {
	return <h1>关于</h1>;
}
```

`createFileRoute('/about')` 的路径字符串**必须和文件位置对应**--TanStack 的路由插件会校验。写错会报错。这看似啰嗦，正是类型安全的代价与来源：路由元信息显式化，类型才好推断。

> 对比 Next.js：Next 的 `app/about/page.tsx` 默认导出组件即是页面，无需显式声明。TanStack 多一步 `createFileRoute`，换来的是 `Route` 对象上挂载的所有类型信息（loader、search、params）能被 IDE 精确推断。

---

## 二、动态路由：`$param`

用 `$` 开头的文件名定义动态段（注意是 `$postId`，不是 Next 的 `[id]`）：

```
src/routes/posts/$postId.tsx   ->  /posts/:postId
```

### 读取参数（类型安全）

```tsx
// src/routes/posts/$postId.tsx
import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/posts/$postId')({
	component: PostPage,
});

function PostPage() {
	// ✅ params.postId 是 string，类型精确推断
	const { postId } = Route.useParams();
	return <h1>文章 {postId}</h1>;
}
```

> 对比 Next.js：Next 15+ 的 `params` 是 `Promise`，要 `await`，且类型要手动声明 `Promise<{ id: string }>`。TanStack 的 `Route.useParams()` **同步**且类型**自动推断**--`postId` 永远是 `string`，不用你写类型。

### Splat 路由：`$`

单个 `$` 文件名捕获剩余所有段（类似 Next 的 `[...slug]`）：

```
src/routes/files/$.tsx   ->  /files/*（任意深度）
```

`useParams()` 返回 `{ _splat: 'a/b/c' }`（或类似 splat 字段）。

---

## 三、类型安全的导航：`<Link>` 和 `useNavigate`

这是 TanStack Router 碾压 Next.js 的地方。

### `<Link to>` -- 目标和参数都类型检查

```tsx
import { Link } from '@tanstack/react-router'

// ✅ 正确
<Link to="/posts/$postId" params={{ postId: '42' }}>
  文章 42
</Link>

// ❌ 编译报错：to 拼错
<Link to="/post/$postId" params={{ postId: '42' }} />

// ❌ 编译报错：缺少 params.postId
<Link to="/posts/$postId" />

// ❌ 编译报错：params 多了无关字段
<Link to="/about" params={{ foo: 'bar' }} />
```

> 对比 Next.js：Next 的 `<Link href="/posts/42">` 里 href 是普通字符串，拼错了运行时才 404，参数更没类型检查。TanStack 把这些全变成了**编译期错误**。

### `useNavigate` -- 编程式导航

```tsx
import { useNavigate } from '@tanstack/react-router';

function SearchBox() {
	const navigate = useNavigate();
	return <button onClick={() => navigate({ to: '/posts/$postId', params: { postId: '42' } })}>跳转</button>;
}
```

`navigate` 的 `to` / `params` 同样类型安全。

### `<Navigate>` -- 声明式重定向

```tsx
function OldPage() {
	return <Navigate to='/new-page' />;
}
```

### `redirect` -- 在 loader 里重定向

```tsx
export const Route = createFileRoute('/old')({
	beforeLoad: ({ location }) => {
		if (!isAuthed()) {
			throw redirect({ to: '/login' });
		}
	},
	component: OldPage,
});
```

> `beforeLoad` 是路由渲染前执行的钩子，常用于鉴权重定向（类似 Next 的 middleware，但在路由级）。第 08 篇详讲。

---

## 四、类型安全的 search params（杀手锏）

TanStack Router 最强的特性之一：**URL 查询参数全类型安全**，且可校验。

### 用 `validateSearch` 定义 search 的形状

```tsx
import { zodValidator } from '@tanstack/zod-adapter';
import { z } from 'zod';

export const Route = createFileRoute('/search')({
	validateSearch: zodValidator(
		z.object({
			q: z.string().default(''),
			page: z.number().int().min(1).default(1),
		})
	),
	component: SearchPage,
});

function SearchPage() {
	// ✅ search.q 是 string，search.page 是 number，类型精确！
	const { q, page } = Route.useSearch();
	return (
		<div>
			搜索「{q}」第 {page} 页
		</div>
	);
}
```

### `<Link>` 的 `search` 也类型安全

```tsx
// ✅ 正确：search 字段和类型都对
<Link to="/search" search={{ q: 'hello', page: 2 }}>
  第 2 页
</Link>

// ❌ 编译报错：page 必须是 number
<Link to="/search" search={{ q: 'hello', page: '2' }} />

// ❌ 编译报错：多了未知字段
<Link to="/search" search={{ q: 'hello', foo: 'bar' }} />
```

> 对比 Next.js：Next 的 `searchParams` 是 `Record<string, string | string[]>`，永远是字符串，类型粗糙，要手动转换和校验。TanStack 用 zod 定义形状，**类型 + 运行时校验 + 默认值**一次性解决。这是 TanStack 团队的核心信念：URL 是状态，状态必须类型安全。

### `useSearch` 跨路由读

```tsx
import { useSearch } from '@tanstack/react-router'

function Nav() {
  // strict: false 表示从祖先路由也读
  const search = useSearch({ strict: false })
  ...
}
```

---

## 五、路由树：`routeTree.gen.ts`

TanStack Router 不像 Next 那样「文件即生效」--它需要一份**显式路由树**。这份文件由 Vite 插件**自动生成**：

```ts
// src/routeTree.gen.ts（自动生成，别手改！）
export const routeTree = rootRoute.addChildren([indexRoute, aboutRoute, postsRoute.addChildren([postDetailRoute])]);
```

**工作方式**：

- 开发时，你新建/改名路由文件，插件自动更新 `routeTree.gen.ts`
- 这份文件包含所有路由的类型信息，是类型安全的根基

**规则**：

- ❌ 永远别手改它
- ✅ 通常提交进 git（让 CI 不依赖生成、类型检查更快）
- ⚠️ 类型没更新？重启 dev server 让插件重新生成

> 对比 Next.js：Next 没有这层显式路由树，文件即路由。代价是类型推断弱。TanStack 用一份生成文件换取了强类型--这是设计取舍。

---

## 六、嵌套路由与文件命名

### 点号语法（扁平化嵌套）

TanStack Router 支持用 `.` 代替目录分隔，扁平化文件结构：

```
# 这两种等价
src/routes/posts/$postId.tsx
src/routes/posts.$postId.tsx
```

### 索引路由

```
src/routes/posts/index.tsx   ->  /posts（posts 布局下的首页）
```

---

## 七、导航 API 速查

| API                            | 作用             | 类比 Next.js        |
| ------------------------------ | ---------------- | ------------------- |
| `<Link to params search>`      | 类型安全链接     | `<Link href>`       |
| `useNavigate()`                | 编程式导航       | `useRouter().push`  |
| `<Navigate to>`                | 声明式重定向     | -                   |
| `redirect({ to })`             | loader 里重定向  | `redirect()`        |
| `Route.useParams()`            | 读动态参数       | `params` prop       |
| `Route.useSearch()`            | 读 search params | `searchParams` prop |
| `useSearch({ strict: false })` | 跨路由读 search  | -                   |
| `useLocation()`                | 当前位置信息     | `usePathname`       |

---

## 八、与 Next.js 路由对照速查

| 我想要           | Next.js                        | TanStack Start                                       |
| ---------------- | ------------------------------ | ---------------------------------------------------- |
| 路径 `/about`    | `app/about/page.tsx`           | `src/routes/about.tsx` + `createFileRoute('/about')` |
| 动态 `/posts/42` | `app/posts/[id]/page.tsx`      | `src/routes/posts/$postId.tsx`                       |
| 读参数           | `await params`                 | `Route.useParams()`（同步、有类型）                  |
| 读查询参数       | `await searchParams`（字符串） | `Route.useSearch()`（zod 校验、有类型）              |
| 客户端跳转       | `router.push('/x')`            | `navigate({ to: '/x' })`（类型检查）                 |
| 链接拼错         | 运行时 404                     | **编译报错** ✅                                      |
| 全局 404         | `not-found.tsx`                | `notFoundComponent` / `__root` 配置                  |

---

下一篇讲文件约定的全貌--根路由、嵌套布局、pathless 布局、以及 loading/error/notFound 组件。
