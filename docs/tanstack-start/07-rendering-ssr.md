# 07 - 渲染与 SSR

> 目标：搞懂 TanStack Start「无 RSC」的渲染模型、SSR 如何工作、`createIsomorphicFn` 如何区分服务端/客户端代码
> 对照 Next.js：这是与 Next 差异最大的一篇--TanStack 没有静态/动态、没有 ISR，渲染模型更简单

---

## 一、无 RSC 的渲染模型

回忆第 01 篇的核心：**TanStack Start 没有 React Server Components**。这意味着：

> **所有组件都是「客户端组件」**--它们都会被 hydrate、都能交互、都有完整生命周期。

这跟 Next.js 截然不同：

|                   | Next.js (RSC)                     | TanStack Start         |
| ----------------- | --------------------------------- | ---------------------- |
| 默认组件类型      | Server Component（服务端，零 JS） | 普通组件（会 hydrate） |
| 组件能 `async` 吗 | Server Component 可以             | ❌ 不能                |
| 组件能交互吗      | Server Component 不能             | 全部能                 |
| 服务端逻辑在哪    | 写在组件里                        | Server Functions       |
| 客户端 bundle     | Server Component 不进             | 所有组件都进           |

**关键推论**：TanStack Start 的客户端 bundle 通常比 Next.js（用了 RSC 的）大--因为没有「零 JS 的服务端组件」。代价是心智更简单（不用区分组件类型），收益是类型安全和统一的心智模型。

---

## 二、SSR：默认开启

TanStack Start **默认开启 SSR**：首次请求时，组件在服务端渲染成 HTML 发给浏览器，再 hydrate。

```
浏览器请求 /posts/42
        │
        ▼
  服务端：
    ├─ beforeLoad + loader 取数
    ├─ 用数据 + 组件树渲染 HTML（SSR）
    └─ HTML + 序列化数据 响应
        │
        ▼
  浏览器：
    ├─ 立刻显示 HTML（首屏可见）
    ├─ 加载 JS
    └─ hydrate（组件变可交互）
```

> 对比 Next.js：Next 的 Server Component 也在服务端渲染 HTML，但它的组件**不会 hydrate**（零 JS）。TanStack 的组件**会 hydrate**--因为它们都是「客户端组件」。所以 TanStack 的 HTML 是「带交互的水合壳」，Next 的 Server Component HTML 是「纯静态」。

---

## 三、`createIsomorphicFn` -- 区分服务端/客户端代码

没有 RSC，怎么写「服务端和客户端不同实现」的代码？用 `createIsomorphicFn`：

```tsx
import { createIsomorphicFn } from '@tanstack/react-start';

const getDeviceInfo = createIsomorphicFn()
	.server(() => ({ type: 'server', platform: process.platform })) // 服务端实现
	.client(() => ({ type: 'client', userAgent: navigator.userAgent })); // 客户端实现

function Footer() {
	const info = getDeviceInfo(); // 在哪跑就用哪个实现
	return <footer>{info.type}</footer>;
}
```

### 与 Next.js 的 Server/Client 边界对照

|                | Next.js                      | TanStack Start                              |
| -------------- | ---------------------------- | ------------------------------------------- |
| 区分方式       | 组件级边界（`'use client'`） | **函数级**（`createIsomorphicFn`）          |
| 粒度           | 整个文件                     | 单个函数                                    |
| 组件类型       | Server / Client 两种         | 一种（都 hydrate）                          |
| 服务端专属代码 | 写在 Server Component 里     | 写在 `.server()` 实现 或 Server Function 里 |

> 哲学差异：Next 在**组件层面**切分服务端/客户端；TanStack 在**函数层面**切分。TanStack 的方式更细粒度--一个组件可以同时用服务端实现和客户端实现的函数，组件本身不用声明身份。

### 何时用 `createIsomorphicFn`

- 读环境信息（服务端读 `process`，客户端读 `navigator`）
- 同一逻辑两套实现（如服务端直接查库 vs 客户端走 RPC）
- 避免 `typeof window !== 'undefined'` 这种运行时判断（用 `createIsomorphicFn` 编译期分流，更干净）

---

## 四、`createServerFn` 与渲染的关系

第 05 篇的 Server Functions 是**服务端独占**的代码--它不参与渲染，只提供数据/操作。`createIsomorphicFn` 是**同构**的（两端都有实现）。区分：

| API                  | 服务端         | 客户端         | 用途                    |
| -------------------- | -------------- | -------------- | ----------------------- |
| `createServerFn`     | ✅ 执行        | ❌ RPC 调用    | 服务端逻辑（取数/写库） |
| `createIsomorphicFn` | ✅ `.server()` | ✅ `.client()` | 两端不同实现的同构逻辑  |
| 普通组件             | ✅ SSR 渲染    | ✅ hydrate     | UI                      |

---

## 五、Streaming（流式渲染）

TanStack Start 支持 Streaming--用 React 的 `<Suspense>` 分块推送：

```tsx
import { Suspense } from 'react';

export default function Dashboard() {
	return (
		<>
			<h1>仪表盘</h1>
			<Suspense fallback={<p>加载用户...</p>}>
				<UserProfile /> {/* 慢：内部用 useLoaderData 或 useQuery */}
			</Suspense>
			<Suspense fallback={<p>加载订单...</p>}>
				<Orders />
			</Suspense>
		</>
	);
}
```

> 对比 Next.js：Next 的 Streaming 靠 Server Component 的 `async/await` + Suspense。TanStack 的 Streaming 靠 TanStack Query 的 `useQuery` + Suspense（数据未就绪时 Suspense 暂停）。机制不同，效果类似：**快的先发，慢的后补**。

---

## 六、没有 SSG / ISR（重要差异）

这是 TanStack Start 与 Next.js 的**重大差异**：

| 渲染策略           | Next.js | TanStack Start      |
| ------------------ | ------- | ------------------- |
| SSG（构建时静态）  | ✅ 支持 | ❌ 无（默认全 SSR） |
| ISR（静态 + 增量） | ✅ 支持 | ❌ 无               |
| SSR（每次请求）    | ✅ 支持 | ✅ 默认             |
| CSR                | ✅ 支持 | ✅ 支持             |
| Streaming          | ✅ 支持 | ✅ 支持             |

> TanStack Start **没有构建时静态生成**和 **ISR**。每个路由都是 SSR（首次）+ 客户端导航（后续）。它依赖**客户端缓存**（TanStack Query 的 staleTime）来达到类似「不用每次都取数」的效果，而不是服务端的静态化。

**这意味着**：

- 纯内容站（博客、文档）TanStack 没有 Next 的 SSG 那种「构建一次永久缓存」的优势
- 但动态应用（后台、SaaS）TanStack 的 SSR + 客户端缓存模型更顺手
- 如果你的应用大部分是静态内容，Next.js 的 SSG/ISR 仍是更好选择

---

## 七、客户端导航 vs 首次 SSR

理解两种渲染路径：

### 首次访问（SSR）

```
请求 -> 服务端 beforeLoad + loader -> SSR HTML -> hydrate
```

### 客户端导航（已 hydrate 后点链接）

```
点 <Link> -> 客户端执行 loader（调 Server Function RPC）
          -> staleTime 内？复用缓存
          -> 过期？显示 pendingComponent + 取数
          -> 取完渲染新组件（无整页刷新）
```

> 对比 Next.js：Next 的客户端导航会重新执行 Server Components（服务端 RSC payload）。TanStack 的客户端导航在**客户端**执行 loader（通过 Server Function RPC），更接近传统 SPA 的导航体验，但数据来自类型安全的服务端函数。

---

## 八、Hydration 注意事项

因为所有组件都会 hydrate，要注意「服务端渲染结果必须和客户端首次渲染一致」：

```tsx
// ❌ 反模式：服务端和客户端渲染不同
function Clock() {
	return <span>{new Date().toLocaleTimeString()}</span>;
	// 服务端渲染时是一个时间，客户端 hydrate 时是另一个 -> mismatch 警告
}

// ✅ 正确：hydrate 后再渲染动态内容
function Clock() {
	const [time, setTime] = useState<string | null>(null);
	useEffect(() => {
		setTime(new Date().toLocaleTimeString());
		const id = setInterval(() => setTime(new Date().toLocaleTimeString()), 1000);
		return () => clearInterval(id);
	}, []);
	return <span>{time ?? '加载中...'}</span>;
}
```

> 对比 Next.js：Next 的 Server Component 也需要注意 hydration mismatch，但 Client Component 只在客户端渲染则无此问题。TanStack 因为**所有组件都 hydrate**，要更注意这点。规则：依赖 `Date`/`Math.random`/`window` 的内容，放 `useEffect` 里。

---

## 九、渲染速查表

| 我想要                  | 用这个                                   |
| ----------------------- | ---------------------------------------- |
| 服务端/客户端不同实现   | `createIsomorphicFn().server().client()` |
| 服务端独占逻辑          | `createServerFn()`                       |
| 流式渲染                | `<Suspense>` + TanStack Query            |
| 首屏数据预取            | 路由 `loader`                            |
| 避免 hydration mismatch | 动态内容放 `useEffect`                   |
| 客户端导航复用数据      | `staleTime`                              |

---

## 十、对照速查：渲染相关

| 场景              | Next.js                 | TanStack Start                   |
| ----------------- | ----------------------- | -------------------------------- |
| 默认组件类型      | Server Component        | 普通组件（hydrate）              |
| 区分服务端/客户端 | `'use client'` 组件边界 | `createIsomorphicFn` 函数级      |
| 静态生成          | SSG（`force-cache`）    | ❌ 无                            |
| 增量静态          | ISR（`revalidate`）     | ❌ 无（用客户端 staleTime 替代） |
| 流式              | Suspense + async        | Suspense + useQuery              |
| 组件能 async      | Server Component 可以   | 不可以                           |

---

下一篇讲 API Routes（Server Routes）和请求级处理。
