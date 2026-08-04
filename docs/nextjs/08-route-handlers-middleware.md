# 08 - Route Handlers 与 Middleware

> 目标：搞懂怎么在 Next.js 里写 API（Route Handlers），以及如何在请求进入路由前拦截处理（Middleware）

---

## 一、Route Handlers：Next.js 的 API 路由

在 `app/` 下建 `route.ts`，就是一个 API 端点。基于 **Web 标准的 `Request`/`Response`**（不是 Express 那套 `req`/`res`）：

```
app/api/hello/route.ts   ->  GET /api/hello
```

```tsx
// app/api/hello/route.ts
import { NextRequest } from 'next/server';

export async function GET(request: NextRequest) {
	return Response.json({ message: 'hello' });
}
```

### 命名导出 = HTTP 方法

每个文件按需导出对应方法名的函数：`GET`、`POST`、`PUT`、`DELETE`、`PATCH`。没导出的方法返回 405。

```tsx
// app/api/posts/route.ts
import { NextRequest } from 'next/server';

export async function GET(request: NextRequest) {
	const posts = await db.post.findMany();
	return Response.json(posts);
}

export async function POST(request: NextRequest) {
	const body = await request.json();
	const post = await db.post.create({ data: body });
	return Response.json(post, { status: 201 });
}
```

> `route.ts` 和 `page.tsx` **互斥**：一个文件夹要么是页面（`page.tsx`），要么是 API（`route.ts`），不能都有。

---

## 二、`NextRequest` 与 `NextResponse`

`NextRequest` 扩展了标准 `Request`，加了 Next 特有的便捷方法：

```tsx
import { NextRequest, NextResponse } from 'next/server';

export async function GET(request: NextRequest) {
	// 读查询参数
	const searchParams = request.nextUrl.searchParams;
	const q = searchParams.get('q');

	// 读 cookie
	const token = request.cookies.get('token')?.value;

	// 读 header
	const auth = request.headers.get('authorization');

	// 返回 JSON / 重定向 / 改写
	return NextResponse.json({ q });
	// return NextResponse.redirect(new URL('/login', request.url))
	// return NextResponse.rewrite(new URL('/secret', request.url))
}
```

### 动态路由的 Route Handler

```
app/api/posts/[id]/route.ts   ->  /api/posts/42
```

```tsx
export async function GET(
	request: NextRequest,
	{ params }: { params: Promise<{ id: string }> } // ← 同样是 Promise
) {
	const { id } = await params;
	const post = await db.post.findUnique({ where: { id } });
	if (!post) return new Response('Not Found', { status: 404 });
	return Response.json(post);
}
```

---

## 三、Route Handler vs Server Actions：怎么选？

两者都能在服务端执行逻辑，但定位不同：

|          | Route Handler                                   | Server Action                  |
| -------- | ----------------------------------------------- | ------------------------------ |
| URL      | 有明确 URL（`/api/xxx`）                        | 无 URL，是个 RPC               |
| 调用方   | 任何 HTTP 客户端（fetch、curl、第三方 webhook） | 只能从 Next 应用的组件调用     |
| 协议     | HTTP（RESTful）                                 | 框架内部 RPC                   |
| 典型场景 | 公开 API、webhook 接收、第三方集成              | 表单提交、按钮触发的服务端操作 |

**决策**：

- 需要**被外部调用**（GitHub webhook、第三方 API 回调、公开的 REST API）→ Route Handler
- 只是**应用内部**前端触发服务端逻辑（点赞、提交表单、删除）→ Server Action（更简单，类型安全，自动重验证）

---

## 四、Middleware：请求进入路由前的拦截

`middleware.ts`（放在 `app/` 同级或 `src/` 下）是一个**在请求匹配路由之前**执行的函数。常用于：鉴权、重定向、A/B 测试、地理路由、日志。

```tsx
// middleware.ts
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

export function middleware(request: NextRequest) {
	// 检查登录
	const token = request.cookies.get('token')?.value;

	// 保护 /dashboard 路径
	if (request.nextUrl.pathname.startsWith('/dashboard') && !token) {
		return NextResponse.redirect(new URL('/login', request.url));
	}

	return NextResponse.next(); // 放行
}

// 只对这些路径生效
export const config = {
	matcher: ['/dashboard/:path*', '/admin/:path*'],
};
```

### 关键特性

1. **运行在 Edge Runtime**（默认）--轻量、冷启动极快，但只能用 Edge 兼容的 API（不能用 Node 原生模块如 `fs`、`child_process`）
2. **每次匹配的请求都执行**，包括静态资源（除非用 `matcher` 限定）
3. **能修改请求/响应**：重定向、改写 URL、设 header、设 cookie

### `matcher` -- 限定生效路径

不配 `matcher`，middleware 会对**每个请求**（含静态文件）执行，浪费性能。务必配：

```tsx
export const config = {
	matcher: [
		'/dashboard/:path*', // /dashboard 及其子路径
		'/((?!api|_next/static|_next/image|favicon.ico).*)', // 排除这些
	],
};
```

第二条是常用正则：匹配所有路径，但**排除** `api`、静态资源、图片优化、favicon。`(?!...)` 是负向先行断言。

---

## 五、Middleware 能做的事

### 1. 鉴权重定向

```tsx
if (!token && path.startsWith('/admin')) {
	return NextResponse.redirect(new URL('/login', request.url));
}
```

### 2. 透明改写（URL 不变，内容来自别处）

```tsx
// 根据 cookie 做 A/B 测试
const bucket = request.cookies.get('bucket')?.value;
if (path === '/home') {
	return NextResponse.rewrite(new URL(bucket === 'b' ? '/home-b' : '/home-a', request.url));
}
```

### 3. 设置请求 header（传给下游 Route Handler / Server Component）

```tsx
const requestHeaders = new Headers(request.headers);
requestHeaders.set('x-user-id', userId);
return NextResponse.next({
	request: { headers: requestHeaders },
});
```

### 4. 设置响应 cookie

```tsx
const response = NextResponse.next();
response.cookies.set('ab-variant', 'b', { httpOnly: true });
return response;
```

---

## 六、Middleware 的限制

⚠️ 重要：Middleware **不能**直接查数据库或做重计算。它运行在 Edge Runtime，设计目标是「快速、轻量、每个请求都跑」。

- ❌ 不能用 `fs`、`child_process` 等 Node API
- ❌ 不宜做重查询（应把鉴权逻辑做成「验证 token 签名」这种轻操作，查库放 Route Handler / Server Action）
- ✅ 适合：JWT 验签、cookie 读取、header 修改、URL 改写

如果鉴权需要查库，常见架构是：**Middleware 只验签**（轻），**真正的权限校验放 Server Component / Server Action**（重）。

### 切换到 Node Runtime（不推荐）

```tsx
export const config = {
  runtime: 'nodejs',    // 可用 Node API，但失去 Edge 速度优势
  matcher: [...],
}
```

> 多数场景保持 Edge。只有确实需要 Node API 才切。

---

## 七、完整请求处理链路

理解 Route Handler 和 Middleware 在整个链路的位置：

```
浏览器请求 /api/posts
        │
        ▼
   ① Middleware (Edge)         ← 鉴权/重定向/改写，最先执行
        │
        ▼
   ② Next 路由匹配
        │
        ▼
   ③ Route Handler / Server Component   ← 执行业务逻辑
        │
        ▼
   ④ Response 返回
```

- **Middleware** 是「门卫」：拦在所有路由前，做轻量拦截
- **Route Handler** 是「API 端点」：处理具体 HTTP 请求
- **Server Component / Server Action** 是「页面/操作」：渲染和数据变更

---

## 八、速查表

| 我想要                   | 用这个                                     |
| ------------------------ | ------------------------------------------ |
| 写一个 GET/POST API      | `app/api/xxx/route.ts` + 导出 `GET`/`POST` |
| 表单提交到服务端         | Server Action（优先）                      |
| 接收第三方 webhook       | Route Handler                              |
| 所有请求前鉴权           | `middleware.ts` + `matcher`                |
| A/B 测试改写 URL         | Middleware `NextResponse.rewrite`          |
| 限定 middleware 生效路径 | `config.matcher`                           |
| 设响应 cookie            | `NextResponse.next()` + `.cookies.set`     |
| 公开 REST API            | Route Handler                              |
| 应用内按钮触发服务端逻辑 | Server Action                              |

---

下一篇讲样式、图片优化、字体、SEO--把应用打磨成「生产级」的最后一块拼图。
