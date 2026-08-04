# 03 - 路由系统

> 目标：搞懂 App Router 的文件路由约定--建文件夹就是建路由，以及动态路由、路由组、导航 API

---

## 一、核心约定：文件夹 = URL 段

App Router 用**文件系统**定义路由。规则只有一句：

> `app/` 下的**文件夹**对应 URL 的一段；要让某个路径**可访问**，在该文件夹里建 `page.tsx`。

```
app/
├── page.tsx              →  /
├── about/
│   └── page.tsx          →  /about
├── blog/
│   ├── page.tsx          →  /blog
│   └── first-post/
│       └── page.tsx      →  /blog/first-post
```

**为什么光建文件夹访问会 404？** 因为 `page.tsx` 才是「这个路由渲染什么」的定义。文件夹只是路径容器，可以只放 `layout`/`loading` 等共享文件而不放 `page`--那它就是一个**不直接可访问、但被子路由共享布局**的中间节点。

> 文件夹名里的 `page`、`layout`、`loading`、`error`、`not-found`、`template`、`route`、`default` 是**保留字**，别用它们当普通文件夹名。

---

## 二、动态路由

用方括号 `[]` 包裹的文件夹是动态段：

```
app/products/[id]/page.tsx    →  /products/42  /products/abc
```

### 读取参数（Next 15+ 重要变化：`params` 是 Promise）

```tsx
// app/products/[id]/page.tsx
export default async function Product({
	params,
}: {
	params: Promise<{ id: string }>; // ← 注意是 Promise！
}) {
	const { id } = await params; // ← 必须 await
	const product = await fetchProduct(id);
	return <h1>{product.name}</h1>;
}
```

> Next 15 起，`params` 和 `searchParams` 都是**异步的 Promise**，必须 `await`。这是为了配合 Streaming 和并行渲染--框架需要先开始渲染，再等待动态数据解析。老教程里 `params: { id: string }` 直接解构的写法**已过时**，运行时会警告。

### 多段动态路由

```
app/blog/[category]/[slug]/page.tsx   →  /blog/tech/nextjs-intro
```

`params` 会是 `{ category: 'tech', slug: 'nextjs-intro' }`。

### Catch-all：`[...slug]`

捕获**任意深度**的剩余段，打包成数组：

```
app/shop/[...slug]/page.tsx
```

| URL                    | params.slug             |
| ---------------------- | ----------------------- |
| `/shop`                | ❌ 不匹配（至少要一段） |
| `/shop/clothes`        | `['clothes']`           |
| `/shop/clothes/shirts` | `['clothes', 'shirts']` |

### Optional Catch-all：`[[...slug]]`

比 catch-all 多个**可选**--零段也匹配：

```
app/docs/[[...slug]]/page.tsx
```

| URL                     | params.slug           |
| ----------------------- | --------------------- |
| `/docs`                 | `[]`（空数组）        |
| `/docs/getting-started` | `['getting-started']` |

> 用途：文档站点。`/docs` 显示首页，`/docs/a/b/c` 都进同一个组件，按 slug 数组渲染面包屑。

---

## 三、路由组：`(group)` -- 组织但不入 URL

用**圆括号**包文件夹名，它**不出现在 URL 里**，纯粹用于代码组织：

```
app/
├── (marketing)/
│   ├── about/page.tsx      →  /about        （不是 /(marketing)/about）
│   └── pricing/page.tsx    →  /pricing
└── (dashboard)/
    ├── layout.tsx          →  仅 dashboard 用这套布局
    └── settings/page.tsx   →  /settings
```

**核心用途**：给**同一层级**的不同组应用**不同布局**。营销页和后台页共享根 `layout.tsx`，但各自有独立的二级布局。

⚠️ **陷阱**：不同路由组里如果出现**相同 URL**（比如 `(marketing)/about` 和 `(shop)/about` 都映射到 `/about`），构建会报错--Next 不知道用哪个。路由组只是组织手段，不解决冲突。

---

## 四、私有文件夹：`_folder` -- 完全脱离路由

下划线开头的文件夹**被路由完全忽略**：

```
app/
├── _components/            →  不会被当成路由，纯放组件
│   └── Card.tsx
└── page.tsx
```

用途：把某路由专属的组件/工具放一起，又不希望它们变成路由。和 `components/`（放 `app/` 外）的区别是：私有文件夹**就近放在路由目录里**，强调归属。

---

## 五、导航：三种方式

### 1. `<Link>` -- 首选，客户端导航

```tsx
import Link from 'next/link'

<Link href="/about">关于</Link>
<Link href={`/products/${id}`}>商品</Link>
```

`<Link>` 做了三件 `<a>` 不会做的事：

1. **客户端路由切换**：不整页刷新，只更新变化的部分
2. **预取**：链接进入视口时，后台预取目标路由的代码和数据（production 默认开），点下去秒开
3. **保留滚动/状态**：跨页面保留部分客户端状态

> 对比 react-router 的 `<Link>`：Next 的 Link 自动处理代码分割和预取，你不用配 `Routes`。

### 2. `useRouter` -- 编程式导航（Client Component）

```tsx
'use client';
import { useRouter } from 'next/navigation';

export default function SearchBox() {
	const router = useRouter();
	return <button onClick={() => router.push('/results?q=hello')}>搜索</button>;
}
```

| 方法                   | 作用                                                         |
| ---------------------- | ------------------------------------------------------------ |
| `router.push(href)`    | 客户端跳转（入栈历史）                                       |
| `router.replace(href)` | 替换当前历史（不入栈）                                       |
| `router.back()`        | 后退                                                         |
| `router.refresh()`     | 刷新当前路由的 Server Components（重新取数，不丢客户端状态） |

⚠️ 注意导入路径：App Router 里是 `next/navigation`（不是 Pages Router 的 `next/router`）。

### 3. `redirect` -- 服务端跳转

```tsx
import { redirect } from 'next/navigation';

export default async function OldPage() {
	redirect('/new-page'); // 在 Server Component / Server Action / Route Handler 里
}
```

`redirect` 在服务端执行，返回一个特殊响应让浏览器跳转。适合「条件跳转」（如未登录跳登录页），也用于表单提交后的 PRG 模式。

---

## 六、读取当前路径：`usePathname`

```tsx
'use client';
import { usePathname } from 'next/navigation';

export default function Nav() {
	const pathname = usePathname(); //  '/about'
	// 常用于高亮当前导航项
	return <nav>{pathname === '/about' ? '【关于】' : '关于'}</nav>;
}
```

只能 Client Component 用（它依赖浏览器 URL）。

---

## 七、查询参数：`searchParams`

URL `?q=hello&page=2` 怎么读？取决于组件类型：

### Server Component：作为 `searchParams` prop（也是 Promise）

```tsx
export default async function Search({ searchParams }: { searchParams: Promise<{ q?: string; page?: string }> }) {
	const { q, page } = await searchParams;
	const results = await search(q, Number(page));
	return <ResultsList items={results} />;
}
```

### Client Component：`useSearchParams` hook

```tsx
'use client';
import { useSearchParams } from 'next/navigation';

export default function SearchBox() {
	const searchParams = useSearchParams();
	const q = searchParams.get('q'); //  'hello'
	const page = searchParams.get('page'); //  '2'
	return <input defaultValue={q ?? ''} />;
}
```

> ⚠️ `useSearchParams` 在静态预渲染时会让该组件进入 Suspense 边界（因为它依赖动态的 URL）。Next 会要求你用 `<Suspense>` 包住它，否则构建警告。这是「动态函数」的副作用，第 07 篇详讲。

---

## 八、路由速查表

| 我想要…                     | 这么做                                          |
| --------------------------- | ----------------------------------------------- |
| 路径 `/about`               | `app/about/page.tsx`                            |
| 路径 `/products/42`         | `app/products/[id]/page.tsx`                    |
| 路径 `/docs/a/b/c` 任意深度 | `app/docs/[...slug]/page.tsx`                   |
| 文档首页 + 任意深度         | `app/docs/[[...slug]]/page.tsx`                 |
| 组织代码但不入 URL          | `app/(group)/...`                               |
| 放组件不当路由              | `app/_components/` 或 `app/` 外的 `components/` |
| 客户端跳转                  | `<Link>` 或 `router.push`                       |
| 服务端条件跳转              | `redirect()`                                    |
| 读 URL 查询参数（服务端）   | `searchParams` prop                             |
| 读 URL 查询参数（客户端）   | `useSearchParams()`                             |

---

下一篇讲路由目录里的那些**特殊文件**--`layout`、`loading`、`error`、`not-found`，以及进阶的并行路由和拦截路由。
