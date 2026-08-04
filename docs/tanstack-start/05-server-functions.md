# 05 - Server Functions

> 目标：搞懂 `createServerFn` 的链式 API（validator/middleware/handler）、如何在组件里调用、与 Next.js Server Actions 的差异
> 对照 Next.js：这是 TanStack Start 替代 Server Actions 的方案，但更强大、更类型安全

---

## 一、Server Functions 是什么

TanStack Start **没有 RSC**，所以服务端逻辑不能「写在组件里」。它的方案是 **Server Functions**：

> 一个用 `createServerFn` 定义的函数，**只在服务端执行**，但能从客户端组件像调普通函数一样调用。框架自动把它编译成一个 RPC 端点。

```tsx
import { createServerFn } from '@tanstack/react-start';

export const getTodos = createServerFn().handler(async () => {
	// 这段代码只在服务端跑，能直接访问 DB
	return db.todo.findMany();
});
```

```tsx
// 客户端组件里像普通函数一样调
const todos = await getTodos();
```

> 对比 Next.js：Next 的 Server Actions 也是「客户端调服务端函数」，但绑定在 `'use server'` 标记上，且通常配合 `<form action>`。TanStack 的 Server Functions 是**独立的、可组合的、链式配置的**函数，不绑定表单，更通用。

---

## 二、链式 API：`validator` / `middleware` / `handler`

Server Function 用**链式调用**配置，每一步都类型安全：

```tsx
import { createServerFn } from '@tanstack/react-start';
import { zodValidator } from '@tanstack/zod-adapter';
import { z } from 'zod';

export const getTodos = createServerFn({ method: 'GET' })
	.validator(zodValidator(z.object({ userId: z.string() }))) // 1. 入参校验
	.middleware([authMiddleware]) // 2. 中间件（注入 context）
	.handler(async ({ data, context }) => {
		// 3. 业务逻辑
		// ✅ data.userId 是 string（validator 推断）
		// ✅ context.session 有类型（middleware 推断）
		return db.todo.findMany({ where: { userId: data.userId } });
	});
```

### 三步分别做什么

#### 1. `.validator(...)` -- 入参校验与类型

用 zod（或其他校验器）定义入参形状。框架运行时校验，且**类型自动流向 handler 的 `data`**：

```tsx
.validator(zodValidator(z.object({
  userId: z.string(),
  completed: z.boolean().optional(),
})))
// handler 里 data: { userId: string; completed?: boolean }
```

> 对比 Next.js：Server Actions 的入参靠手动 `FormData.get` + 手动类型声明，没有内建校验。TanStack 用 validator 一步到位：**运行时校验 + 编译时类型**。

#### 2. `.middleware([...])` -- 中间件链

中间件能在 handler 前执行逻辑，并向 `context` 注入数据（如登录态）：

```tsx
// 定义中间件
import { createMiddleware } from '@tanstack/react-start';

export const authMiddleware = createMiddleware().handler(async ({ next }) => {
	const session = await getSession();
	if (!session) throw new Error('未登录');
	return next({ context: { session } }); // 注入到 context
});
```

```tsx
// 使用
export const getMyOrders = createServerFn({ method: 'GET' })
	.middleware([authMiddleware])
	.handler(async ({ context }) => {
		// ✅ context.session 类型安全
		return db.order.findMany({ where: { userId: context.session.userId } });
	});
```

> 中间件可组合、可叠加。`authMiddleware` + `loggingMiddleware` 链式串联，每个都能向 context 注入。

#### 3. `.handler(...)` -- 业务逻辑

实际执行的函数，接收 `{ data, context }`：

- `data`：validator 校验后的入参
- `context`：middleware 注入的共享状态

返回值类型**自动流向调用方**（端到端类型安全）。

---

## 三、`method: 'GET' | 'POST'`

Server Function 区分 HTTP 方法：

```tsx
// GET（默认）：适合读操作，可被缓存/预取
export const getData = createServerFn().handler(async () => { ... })

// 显式 GET
export const getData = createServerFn({ method: 'GET' }).handler(async () => { ... })

// POST：适合写操作，不会被意外缓存
export const saveData = createServerFn({ method: 'POST' }).handler(async () => { ... })
```

| method        | 何时用        | 特点                     |
| ------------- | ------------- | ------------------------ |
| `GET`（默认） | 读数据        | 可被 loader 预取、可缓存 |
| `POST`        | 写数据/副作用 | 不缓存，每次执行         |

> 对比 Next.js：Server Actions 基本都是 POST（表单提交）。TanStack 显式区分 GET/POST，读操作用 GET 能享受预取和缓存优化。

---

## 四、在组件里调用：`useServerFn`

在客户端组件里用 `useServerFn` hook 包装后调用：

```tsx
'use client'; // TanStack Start 组件默认就是客户端，无需此标记（这里只是类比说明）
import { useServerFn } from '@tanstack/react-start';
import { useQuery } from '@tanstack/react-query';
import { getTodos } from './serverFunctions';

function TodoList() {
	const getTodosFn = useServerFn(getTodos);

	const { data, isLoading } = useQuery({
		queryKey: ['todos'],
		queryFn: () => getTodosFn(),
	});

	if (isLoading) return <p>加载中...</p>;
	return (
		<ul>
			{data.map(t => (
				<li key={t.id}>{t.title}</li>
			))}
		</ul>
	);
}
```

> `useServerFn` 让 Server Function 在客户端环境正确调用（处理 RPC）。配合 TanStack Query，能享受缓存、重试、失效等能力。

### 直接调用 vs `useServerFn`

- **在 loader 或服务端代码里**：直接调 `await getTodos()`（都是服务端，无需包装）
- **在客户端组件里**：用 `useServerFn(getTodos)` 包装后调

---

## 五、表单提交（mutation）

写操作的典型场景：

```tsx
// server function
export const createTodo = createServerFn({ method: 'POST' })
	.validator(zodValidator(z.object({ title: z.string() })))
	.handler(async ({ data }) => {
		return db.todo.create({ data: { title: data.title } });
	});
```

```tsx
// 客户端组件
import { useServerFn } from '@tanstack/react-start';
import { useMutation, useQueryClient } from '@tanstack/react-query';

function NewTodo() {
	const queryClient = useQueryClient();
	const createTodoFn = useServerFn(createTodo);

	const mutation = useMutation({
		mutationFn: (title: string) => createTodoFn({ data: { title } }),
		onSuccess: () => {
			queryClient.invalidateQueries({ queryKey: ['todos'] }); // 刷新列表
		},
	});

	return (
		<form
			onSubmit={e => {
				e.preventDefault();
				mutation.mutate(new FormData(e.currentTarget).get('title') as string);
			}}
		>
			<input name='title' />
			<button disabled={mutation.isPending}>添加</button>
		</form>
	);
}
```

> 对比 Next.js：Next 的 Server Actions 配 `<form action>` 有**渐进增强**（无 JS 也能提交）。TanStack Start 的 Server Functions **更依赖 JS**（本质是 RPC），渐进增强弱一些，但类型安全和可组合性强很多。这是哲学差异：TanStack 走「SPA + 类型安全全栈」路线，Next 走「Web 标准 + 渐进增强」路线。

---

## 六、Server Functions vs Server Actions 对照

|              | Next.js Server Actions | TanStack Server Functions    |
| ------------ | ---------------------- | ---------------------------- |
| 定义         | `'use server'` 标记    | `createServerFn()` 链式      |
| 入参校验     | 手动                   | **`.validator()` + zod**     |
| 中间件       | 无内建                 | **`.middleware()` 链**       |
| context 注入 | 无                     | **middleware 注入**          |
| HTTP 方法    | 基本 POST              | **GET/POST 显式区分**        |
| 绑定表单     | 是（`<form action>`）  | 否（通用函数）               |
| 渐进增强     | 强（无 JS 可用）       | 弱（依赖 JS）                |
| 类型安全     | 较弱                   | **端到端强类型**             |
| 可组合性     | 一般                   | **高（独立函数，任意组合）** |

---

## 七、Server Function 的本质：类型安全的 RPC

```
客户端调用 getTodos({ data: { userId: '1' } })
        │
        ▼
  框架把它序列化为 HTTP 请求
        │
        ▼
  服务端：validator 校验 -> middleware 执行 -> handler 执行
        │
        ▼
  返回值序列化回客户端
        │
        ▼
  客户端拿到**完全类型匹配**的结果
```

你写的是普通函数调用，框架替你处理 HTTP 序列化、校验、错误传递。类型从 validator/handler 一路流到调用方，**全程编译期检查**。

---

## 八、组织 Server Functions

约定放 `src/server/` 或每个特性目录的 `serverFunctions.ts`：

```
src/
├── server/
│   ├── auth.ts          # 登录相关 server fn
│   ├── todos.ts         # todo 相关
│   └── middleware.ts    # 共享 middleware（authMiddleware 等）
├── routes/
```

> Server Function 文件**不需要**特殊标记（不像 Next 的 `'use server'`）。`createServerFn` 调用本身就把它的代码限定在服务端--框架保证它不会进客户端 bundle。

---

## 九、速查表

| 我想要         | 用这个                                      |
| -------------- | ------------------------------------------- |
| 定义服务端函数 | `createServerFn().handler(...)`             |
| 校验入参       | `.validator(zodValidator(z.object({...})))` |
| 注入登录态     | `.middleware([authMiddleware])`             |
| 读操作         | `{ method: 'GET' }`（默认）                 |
| 写操作         | `{ method: 'POST' }`                        |
| 组件里调用     | `useServerFn(fn)`                           |
| loader 里调用  | 直接 `await fn()`                           |
| 刷新数据       | TanStack Query 的 `invalidateQueries`       |

---

下一篇讲数据加载--路由 loader 与 TanStack Query 的配合，这是 TanStack Start 取数的主线。
