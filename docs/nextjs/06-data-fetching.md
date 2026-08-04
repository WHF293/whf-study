# 06 - 数据获取与缓存

> 目标：搞懂 Next.js 对 `fetch` 的扩展、缓存语义、按需重验证、Server Actions，以及服务端取数的最佳实践

---

## 一、Server Component 里直接 `async/await`

这是 Next.js 最爽的数据获取方式--在 Server Component 里直接写同步式的异步代码：

```tsx
// app/products/page.tsx
export default async function Products() {
	// 这是在服务器上执行的，可以用任何服务端能力
	const res = await fetch('https://api.example.com/products');
	const products = await res.json();
	return (
		<ul>
			{products.map(p => (
				<li key={p.id}>{p.name}</li>
			))}
		</ul>
	);
}
```

对比 SPA 的 `useEffect` 取数：这里**首屏 HTML 就带数据**，不用等 JS 加载、不用二次请求。而且 `fetch` 在这里是**服务端发起的**，不暴露给浏览器，可以带密钥。

---

## 二、Next.js 对 `fetch` 的扩展：缓存控制

Next.js **扩展了原生 `fetch`**，加了两个选项控制缓存行为：

```tsx
// 1. 强制缓存（类似 SSG）
const a = await fetch(url, { cache: 'force-cache' });

// 2. 不缓存（类似 SSR）-- Next 15+ 的默认行为
const b = await fetch(url, { cache: 'no-store' });

// 3. 时间增量重验证（ISR）：缓存，但最多 10 秒后过期
const c = await fetch(url, { next: { revalidate: 10 } });

// 4. 打标签，便于按需失效
const d = await fetch(url, { next: { tags: ['products'] } });
```

### ⚠️ Next 15+ 的重大变化

> **Next 15 起，`fetch` 默认不再缓存**（即默认 `no-store`）。

在 Next 14 及之前，`fetch` 默认是 `force-cache`（能缓存就缓存）。Next 15 把默认改成了 `no-store`--**你要主动 opt-in 缓存**。这是一个**安全优先**的变更：避免新手不小心缓存了不该缓存的数据（如用户私有内容）。

| 想要                         | 怎么写                                    |
| ---------------------------- | ----------------------------------------- |
| 每次请求都重新取（实时数据） | 默认即可（或显式 `cache: 'no-store'`）    |
| 缓存起来复用（公共静态数据） | `cache: 'force-cache'`                    |
| 缓存 + 定时更新              | `next: { revalidate: 秒数 }`              |
| 缓存 + 手动失效              | `next: { tags: [...] }` + `revalidateTag` |

### 三种缓存的语义图

```
force-cache:           请求1 → [缓存] → 后续请求都返回缓存（直到手动失效）
no-store (默认):        每次请求 → 真实数据源
revalidate: 10:        请求1 → 缓存；10秒内的请求 → 缓存；
                       第11秒请求 → 仍返回旧缓存 + 后台刷新；
                       下一次请求 → 新缓存
```

`revalidate` 的「先返回旧的、后台刷新新的」叫 **stale-while-revalidate**，体验最好。

---

## 三、`unstable_noStore` -- 给非 fetch 数据退出缓存

如果你不是用 `fetch`（比如直接查 ORM），想强制每次都取最新：

```tsx
import { unstable_noStore as noStore } from 'next/cache';

export default async function Products() {
	noStore(); // ← 等价于 cache: 'no-store'，阻止该组件被静态化
	const products = await db.product.findMany();
	return <ul>...</ul>;
}
```

> 函数名带 `unstable_` 前缀，说明 API 还可能变。但它是最通用的「我要动态」标记--不管你用不用 fetch。

---

## 四、按需重验证：`revalidatePath` / `revalidateTag`

时间增量（`revalidate`）是**被动**过期。Next 还支持**主动**失效--在数据变更时立刻清缓存：

```tsx
// 在 Server Action 或 Route Handler 里
import { revalidatePath, revalidateTag } from 'next/cache'

export async function createPost() {
  'use server'
  await db.post.create({ data: { ... } })

  revalidatePath('/blog')          // 失效 /blog 路由的所有缓存
  revalidateTag('posts')           // 失效所有打 'posts' 标签的 fetch
}
```

- **`revalidatePath('/blog')`**：按**路径**失效。适合「我改了这个页面的数据，让这个页面重新生成」。
- **`revalidateTag('posts')`**：按**标签**失效。适合「我改了 posts 数据，让所有 fetch posts 的地方都失效」--一个标签可能跨多个路由，一次失效全部。

> 标签失效更解耦：数据生产方不关心哪个页面用了它，只管打标签；页面失效由框架统一处理。

---

## 五、缓存函数：`cache()`（React 特性）

同一个请求里多次调用同一个取数函数，想自动去重？用 React 的 `cache`：

```tsx
import { cache } from 'react';
import { db } from '@/lib/db';

export const getUser = cache(async (id: string) => {
	return db.user.findUnique({ where: { id } });
});
```

```tsx
// 在不同组件里都调用 getUser('1')，实际只查一次 DB
await getUser('1'); // 组件 A
await getUser('1'); // 组件 B ← 命中缓存，不重复查询
```

> 这解决的是「**单次请求内**的去重」，不是跨请求缓存。一次 HTTP 请求里，多个组件需要同一个用户数据，`cache` 保证只查一次 DB。跨请求的缓存由 `fetch` 的选项控制。

---

## 六、`cookies()` 与 `headers()` -- 读取请求上下文

Server Component / Route Handler 里读请求的 cookie 和 header：

```tsx
import { cookies, headers } from 'next/headers'

export default async function Page() {
  const cookieStore = await cookies()        // ← Next 15+ 是 async！
  const token = cookieStore.get('token')?.value

  const headerStore = await headers()        // ← 同样 async
  const ua = headerStore.get('user-agent')
  ...
}
```

> ⚠️ Next 15+ 把 `cookies()` / `headers()` 改成了**异步函数**，必须 `await`。老教程里同步调用 `cookies()` 的写法已过时。

### 副作用：它们让路由变「动态」

`cookies()` 和 `headers()` 是**动态函数**--它们的值因请求而异。一旦你在某路由用了它们，Next 就把这个路由标记为**动态渲染**（每次请求都重新执行），不会静态化。这是合理的：带用户身份的页面本来就不该静态缓存。第 07 篇详讲动态/静态判定。

---

## 七、Server Actions：在客户端调用服务端函数

Server Actions 是 Next.js 最强大的全栈特性--**直接从 Client Component 调用一个服务端函数**，框架自动处理 RPC。

### 定义方式一：文件级 `'use server'`

```tsx
// app/actions.ts
'use server'; // ← 整个文件所有导出都是 Server Action

import { revalidatePath } from 'next/cache';
import { db } from '@/lib/db';

export async function createPost(formData: FormData) {
	const title = formData.get('title') as string;
	await db.post.create({ data: { title } });
	revalidatePath('/blog');
}
```

### 在 Client Component 里用

```tsx
// app/NewPost.tsx
'use client';
import { createPost } from './actions';

export default function NewPost() {
	return (
		<form action={createPost}>
			{' '}
			{/* ← 直接当 form action！ */}
			<input name='title' />
			<button type='submit'>发布</button>
		</form>
	);
}
```

### 也可以在 Server Component 里直接用（渐进增强）

```tsx
// app/blog/new/page.tsx -- Server Component
import { createPost } from '@/app/actions';

export default function NewPostPage() {
	return (
		<form action={createPost}>
			{' '}
			{/* 即使禁用 JS 也能工作！ */}
			<input name='title' />
			<button>发布</button>
		</form>
	);
}
```

> **渐进增强**：`<form action={serverAction}>` 在 JS 没加载时，会退化为原生表单提交（POST 到当前 URL），服务端照样执行 action。这是 Next.js 表单的杀手锏--SEO 和弱网下都能用。

### 定义方式二：内联函数级 `'use server'`

```tsx
// app/page.tsx -- Server Component
import DeleteButton from './DeleteButton';

export default function Page() {
	async function deletePost(id: string) {
		'use server'; // ← 单个函数标记
		await db.post.delete({ where: { id } });
		revalidatePath('/blog');
	}
	return <DeleteButton onDelete={deletePost} />; // 作为 props 传给 Client
}
```

### `useFormStatus` / `useActionState` -- 表单状态

配合 Server Actions，Next/React 提供了表单状态 hooks：

```tsx
'use client';
import { useActionState } from 'react';
import { createPost } from './actions';

export default function NewPost() {
	const [state, formAction, isPending] = useActionState(createPost, null);
	return (
		<form action={formAction}>
			<input name='title' />
			<button disabled={isPending}>{isPending ? '提交中...' : '发布'}</button>
			{state?.error && <p>{state.error}</p>}
		</form>
	);
}
```

| hook                              | 作用                                              |
| --------------------------------- | ------------------------------------------------- |
| `useActionState(action, initial)` | 拿到 action 的返回值 + pending 状态               |
| `useFormStatus()`                 | 在表单**子组件**里读 pending（做按钮 loading 态） |

> Server Actions 提交后默认会**重验证**当前路由的数据，刷新出最新内容，无需手动 `router.refresh()`。

---

## 八、数据获取模式

### 并行取数

```tsx
export default async function Page() {
	// 两个请求同时发出
	const [user, posts] = await Promise.all([fetch(url1).then(r => r.json()), fetch(url2).then(r => r.json())]);
	return (
		<User
			user={user}
			posts={posts}
		/>
	);
}
```

### 顺序取数（有依赖）

```tsx
const user = await fetch(url1).then(r => r.json());
const posts = await fetch(`${url2}?uid=${user.id}`).then(r => r.json()); // 依赖 user.id
```

### 流式取数（先发快的，慢的后发）

```tsx
export default async function Page() {
	const fast = await fetch(url_fast).then(r => r.json()); // 先取快的
	return (
		<>
			<FastContent data={fast} />
			<Suspense fallback={<Skeleton />}>
				<SlowContent /> {/* 内部 await 慢请求，独立流式 */}
			</Suspense>
		</>
	);
}

async function SlowContent() {
	const slow = await fetch(url_slow).then(r => r.json()); // 不会阻塞 fast
	return <div>{slow}</div>;
}
```

> 流式取数的关键：**把慢的部分拆成独立组件 + `<Suspense>` 包裹**。快的先到先显示，慢的后到后补。第 07 篇详讲。

---

## 九、速查表

| 我想要                | 用这个                                     |
| --------------------- | ------------------------------------------ |
| Server Component 取数 | 直接 `async function` + `await fetch`      |
| 缓存公共数据          | `fetch(url, { cache: 'force-cache' })`     |
| 实时数据              | 默认（`no-store`）                         |
| 定时刷新              | `fetch(url, { next: { revalidate: 秒 } })` |
| 数据变更后清缓存      | `revalidatePath` / `revalidateTag`         |
| 单次请求内去重        | `cache()` from React                       |
| 读 cookie/header      | `await cookies()` / `await headers()`      |
| 表单提交到服务端      | Server Action + `<form action>`            |
| 客户端调服务端函数    | Server Action（`'use server'`）            |
| 非请求数据退出静态化  | `unstable_noStore()`                       |

---

下一篇讲渲染策略--Next 如何在 SSR/SSG/ISR/Streaming 间自动选择，以及你如何手动控制。
