# 08 - API Routes 与 Middleware

> 目标：搞懂 TanStack Start 的 Server Routes（API 端点）、请求级与函数级两层 middleware、与 Next.js 的对照
> 对照 Next.js：把 Route Handlers + Middleware 的认知迁移到 Server Routes + beforeLoad/middleware

---

## 一、Server Routes：TanStack Start 的 API 端点

在 `src/routes/api/` 下建路由文件，用 `server.handlers` 定义 HTTP 端点：

```tsx
// src/routes/api/hello.tsx
import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/api/hello')({
	server: {
		handlers: {
			GET: async () => {
				return Response.json({ message: 'Hello, World!' });
			},
		},
	},
});
```

> 对比 Next.js：Next 的 Route Handler 是 `app/api/hello/route.ts` 里 `export async function GET()`。TanStack 把它**整合进 `createFileRoute`** 的 `server.handlers`，和路由定义放一起。本质相同：基于 Web 标准 `Request`/`Response`。

### 多方法

```tsx
export const Route = createFileRoute('/api/posts')({
	server: {
		handlers: {
			GET: async ({ request }) => {
				const posts = await db.post.findMany();
				return Response.json(posts);
			},
			POST: async ({ request }) => {
				const body = await request.json();
				const post = await db.post.create({ data: body });
				return Response.json(post, { status: 201 });
			},
		},
	},
});
```

### 动态参数

```tsx
// src/routes/api/posts/$postId.tsx
export const Route = createFileRoute('/api/posts/$postId')({
	server: {
		handlers: {
			GET: async ({ params }) => {
				const post = await db.post.findUnique({ where: { id: params.postId } });
				if (!post) return new Response('Not Found', { status: 404 });
				return Response.json(post);
			},
			DELETE: async ({ params }) => {
				await db.post.delete({ where: { id: params.postId } });
				return new Response(null, { status: 204 });
			},
		},
	},
});
```

---

## 二、Server Routes vs Server Functions：用哪个？

这是新手最常困惑的。两者都能处理服务端逻辑，但定位不同：

|           | Server Routes                     | Server Functions             |
| --------- | --------------------------------- | ---------------------------- |
| 有 URL 吗 | ✅ 有（`/api/xxx`）               | ❌ 无（RPC）                 |
| 谁能调用  | 任何 HTTP 客户端、第三方、webhook | 只能从应用内组件/loader      |
| 类型安全  | 普通（手写 request 解析）         | **端到端**（validator 推断） |
| 适合      | 公开 API、webhook、第三方集成     | 应用内数据操作               |

**决策**：

- 需要**被外部调用**（GitHub webhook、第三方回调、公开 REST API）-> **Server Routes**
- 只是**应用内部**前端调服务端 -> **Server Functions**（类型安全、可组合）

> 对比 Next.js：Next 也有同样的区分（Route Handlers vs Server Actions）。TanStack 的 Server Functions 比 Server Actions 类型更强，所以「能用 Server Function 就别用 Server Route」的倾向更明显。

---

## 三、两层 Middleware：分清概念

TanStack Start 有**两层** middleware，容易混淆。务必分清：

### 第一层：Server Function Middleware（函数级）

第 05 篇讲过，用 `createMiddleware` + `.middleware([...])` 附加到**单个 Server Function**：

```tsx
export const getMyOrders = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])    // ← 只对这个 server fn 生效
  .handler(async ({ context }) => { ... })
```

- **粒度**：单个 Server Function
- **作用**：注入 context、校验、日志
- **类比**：没有直接对应，比 Next 的 Server Action 更强

### 第二层：路由级 `beforeLoad`

第 06 篇讲过，在路由渲染前执行，用于**路由级鉴权**：

```tsx
export const Route = createFileRoute('/admin')({
	beforeLoad: async () => {
		if (!isAdmin()) throw redirect({ to: '/login' });
	},
});
```

- **粒度**：路由（及其子路由）
- **作用**：鉴权、重定向、注入 context 给 loader
- **类比**：类似 Next 的 `middleware.ts`（但路由级而非全局）

### 第三层：全局请求 Middleware（Nitro 层，进阶）

TanStack Start 基于 **Nitro**（服务端引擎），支持 Nitro 层的全局请求 middleware--在所有路由前执行。这是进阶能力，通常用于：日志、CORS、自定义 header 等**全局**请求处理。

```ts
// 在 server 配置里注册 Nitro middleware（具体 API 随脚手架/版本，参考官方文档）
// 这层处理「每个 HTTP 请求」级别的横切关注点
```

> 三层各有定位：**Server Function middleware** 管函数级、**beforeLoad** 管路由级、**Nitro middleware** 管全局请求级。多数应用前两层就够，全局层按需。

---

## 四、鉴权方案对照

| 层级         | Next.js                 | TanStack Start                                      |
| ------------ | ----------------------- | --------------------------------------------------- |
| 全局请求拦截 | `middleware.ts`（Edge） | Nitro middleware                                    |
| 路由级鉴权   | 组件内检查 / middleware | `beforeLoad` + `redirect`                           |
| 函数级鉴权   | Server Action 内手写    | **Server Function `.middleware([authMiddleware])`** |

> TanStack 的鉴权**最干净**：把鉴权逻辑写进 `authMiddleware`，哪个 Server Function 需要就 `.middleware([authMiddleware])` 挂上--**声明式、可复用、context 自动注入**。Next 的 Server Action 要手动在每个 action 里写鉴权。

---

## 五、完整请求处理链路

```
浏览器请求 /api/posts
        │
        ▼
   ① Nitro Server Middleware (全局)   ← CORS、日志、全局 header
        │
        ▼
   ② TanStack 路由匹配 /api/posts
        │
        ▼
   ③ beforeLoad (路由级，若有)        ← 路由鉴权、context 注入
        │
        ▼
   ④ Server Route handler (GET/POST)  ← 业务逻辑
        │
        ▼
   ⑤ Response 返回
```

```
浏览器请求 /dashboard（页面）
        │
        ▼
   ① Nitro Server Middleware (全局)
        │
        ▼
   ② 路由匹配 /dashboard
        │
        ▼
   ③ beforeLoad (路由级)              ← 鉴权，未登录 redirect
        │
        ▼
   ④ loader (调 Server Function)      ← Server Function 内部还有自己的 middleware
        │
        ▼
   ⑤ SSR 渲染 -> HTML
```

---

## 六、读取请求信息

### Server Route 里读 cookie/header

```tsx
export const Route = createFileRoute('/api/me')({
	server: {
		handlers: {
			GET: async ({ request }) => {
				const token = request.headers.get('authorization');
				const cookie = request.headers.get('cookie');
				// 基于 Web 标准 Request
				return Response.json({ token });
			},
		},
	},
});
```

### Server Function 里读 cookie/header

Server Function 用 `getRequestEvent` 访问请求上下文：

```tsx
import { createServerFn, getRequestEvent } from '@tanstack/react-start';

export const getMe = createServerFn().handler(async () => {
	const event = getRequestEvent()!;
	const token = event.request.headers.get('authorization');
	// ...
});
```

> 对比 Next.js：Next 用 `await cookies()` / `await headers()`（来自 `next/headers`）。TanStack 用 `getRequestEvent()` 拿到底层 Web 请求对象。

---

## 七、环境变量在服务端

Server Functions 和 Server Routes 都能用 `process.env` 访问**所有**环境变量（包括密钥）：

```tsx
export const Route = createFileRoute('/api/webhook')({
	server: {
		handlers: {
			POST: async ({ request }) => {
				const secret = process.env.WEBHOOK_SECRET; // ✅ 服务端可见，不泄露客户端
				// 验证签名...
			},
		},
	},
});
```

> 客户端可见的变量要用 `VITE_` 前缀 + `import.meta.env`（第 02 篇讲过）。

---

## 八、速查表

| 我想要                   | 用这个                                                                       |
| ------------------------ | ---------------------------------------------------------------------------- |
| 写公开 API 端点          | Server Route：`createFileRoute('/api/x')({ server: { handlers: { GET } } })` |
| 应用内调服务端           | Server Function（优先）                                                      |
| 接收 webhook             | Server Route                                                                 |
| 路由级鉴权               | `beforeLoad` + `redirect`                                                    |
| 函数级鉴权               | Server Function `.middleware([authMiddleware])`                              |
| 全局请求处理             | Nitro middleware（进阶）                                                     |
| Server Function 里读请求 | `getRequestEvent()`                                                          |
| 服务端环境变量           | `process.env.XXX`                                                            |

---

## 九、对照速查

| 场景             | Next.js                             | TanStack Start                                           |
| ---------------- | ----------------------------------- | -------------------------------------------------------- |
| API 端点         | `app/api/x/route.ts` + `export GET` | `createFileRoute('/api/x')({ server:{handlers:{GET}} })` |
| 应用内服务端逻辑 | Server Actions                      | Server Functions                                         |
| 全局请求拦截     | `middleware.ts`                     | Nitro middleware                                         |
| 路由鉴权         | middleware / 组件内                 | `beforeLoad`                                             |
| 函数级鉴权       | 手写                                | `.middleware([authMiddleware])`                          |
| 读 cookie        | `await cookies()`                   | `getRequestEvent().request`                              |

---

下一篇讲样式、SEO、资源处理--以及 TanStack Start 没有内建 image/font 优化的应对。
