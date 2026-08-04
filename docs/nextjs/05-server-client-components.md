# 05 - Server Components 与 Client Components

> 目标：彻底搞懂两类组件的边界、能力边界、props 传递规则，以及如何切分
> 这是 Next.js 心智模型的核心，掌握它就掌握了 Next 的 70%

---

## 一、两类组件对照表

| 维度                                  | Server Components（默认） | Client Components（`'use client'`） |
| ------------------------------------- | ------------------------- | ----------------------------------- |
| 执行位置                              | 服务器                    | 服务器预渲染 + 浏览器水合           |
| 代码进客户端 bundle                   | ❌ 不进                   | ✅ 进                               |
| 能否 `async`                          | ✅ 可以                   | ❌ 不能（用 `use()` 读 promise）    |
| 数据获取                              | 直接 `await` 查 DB/调 API | `useEffect` 里 `fetch`              |
| `useState` / `useEffect`              | ❌                        | ✅                                  |
| 事件处理器 `onClick`                  | ❌                        | ✅                                  |
| 浏览器 API（`window`/`localStorage`） | ❌                        | ✅                                  |
| 访问密钥/DB 连接                      | ✅ 安全                   | ❌ 会泄露                           |
| 导入的依赖                            | 只在服务端用              | 进客户端 bundle                     |

**默认是 Server Component**。你只有在需要交互（state/effect/事件）时，才加 `'use client'` 把某文件变成 Client Component。

---

## 二、`'use client'` 的真实含义：边界，不是身份

新手最大的误解：以为 `'use client'` = 「这个组件只在浏览器跑」。

**实际是**：

> `'use client'` 标记一个**客户端边界**。从这个文件起，它和它**导入的所有模块**会被打进客户端 bundle、能在浏览器水合。但它**仍然会在服务端预渲染一次**（生成初始 HTML）。

```tsx
// app/counter.tsx
'use client'; // ← 边界从这里开始
import { useState } from 'react'; // react 也被打进客户端 bundle

export default function Counter() {
	const [n, setN] = useState(0);
	return <button onClick={() => setN(n + 1)}>{n}</button>;
}
```

`Counter` 在服务端也会执行一次（输出 `<button>0</button>` 的 HTML），然后浏览器加载 JS 后水合，`onClick` 才生效。

### 边界向下传导

```tsx
// app/page.tsx -- Server Component（无 'use client'）
import Counter from './counter'; // 导入 Client Component ✅ 没问题
import { db } from '@/lib/db';

export default async function Page() {
	const data = await db.query(); // 服务端取数
	return (
		<>
			<h1>{data.title}</h1>
			<Counter /> {/* 渲染 Client Component */}
		</>
	);
}
```

Server Component **可以**导入并渲染 Client Component。但反过来：

```tsx
// ❌ 反模式：Client Component 想用服务端能力
'use client'
import { db } from '@/lib/db'     // 这会把 db（含连接串）打进客户端 bundle！
export default function Bad() { ... }
```

从 Client Component 导入的**所有东西**都自动变成客户端模块。所以「服务端专属代码」不能被 Client Component 导入。

---

## 三、props 传递的铁律：不能传函数

Server Component 渲染 Client Component 时，可以传 props，但**有类型限制**：

```tsx
// app/page.tsx -- Server Component
import ClientList from './ClientList';

export default async function Page() {
	const items = await fetchItems();
	return (
		<ClientList
			items={items} // ✅ 可序列化数据（数组、对象、字符串...）
			// onClick={() => ...}     // ❌ 不能传函数！函数无法跨网络序列化
		/>
	);
}
```

**可传**：字符串、数字、布尔、数组、普通对象、`Date`、`Map`/`Set`（Next 会序列化）、Server Action 引用（特殊，见下）。
**不可传**：函数、class 实例、DOM 节点、React 组件（`children` 除外）。

### 例外：Server Actions 可以作为 props 传

Server Action（`'use server'` 函数）是个「函数引用」，但 Next 会把它编译成一个**可序列化的 ID**，客户端调用时实际是发了个 RPC 请求回服务端。所以它能跨边界传递：

```tsx
// app/page.tsx -- Server Component
import DeleteButton from './DeleteButton';

export default function Page() {
	async function deletePost(id: string) {
		'use server'; // ← 标记为 Server Action
		await db.post.delete({ where: { id } });
	}
	return <DeleteButton onDelete={deletePost} />; // ✅ 可以传
}
```

第 06 篇详讲 Server Actions。

---

## 四、`children` 逃生舱：让 Server Component 内容「穿越」Client 边界

一个常见困境：你有个交互式的 `Modal`（Client Component，要控制开关），但想把里面的**静态内容**（来自服务端取数）塞进去。直接传 props 受限。

解法：用 `children`。`children` 是 React 元素，可以跨边界传递：

```tsx
// app/Modal.tsx
'use client';
export default function Modal({ children }: { children: React.ReactNode }) {
	const [open, setOpen] = useState(false);
	return open ? <div className='modal'>{children}</div> : null;
}

// app/page.tsx -- Server Component
import Modal from './Modal';

export default async function Page() {
	const detail = await fetchDetail(); // 服务端取数
	return (
		<Modal>
			{/* 这段内容在服务端渲染，作为 children 传进去 */}
			<h1>{detail.title}</h1>
			<p>{detail.body}</p>
		</Modal>
	);
}
```

**为什么能传？** 因为 `children` 是已经渲染好的 React 元素描述（可序列化），不是「客户端要执行的函数」。Next 把它当作 props 传递，Modal 在客户端水合时接收。这个模式极其常用，记住它。

---

## 五、切分原则：交互下沉，取数上浮

一句话策略：

> **Server Component 尽量大，Client Component 尽量小。**

具体规则：

1. **能是 Server Component 就别加 `'use client'** -- 默认就是，别手贱加
2. **只有需要 state/effect/事件的叶子节点才做 Client Component** -- 一个按钮、一个表单输入
3. **Client Component 之上的容器都保持 Server** -- 这样取数、布局都不进客户端 bundle
4. **Client Component 内部别取数** -- 数据由 Server Component 取好，通过 props 传下来

### 好的切分示例

```tsx
// app/products/page.tsx -- Server Component（取数 + 布局）
import { db } from '@/lib/db'
import ProductCard from './ProductCard'
import SearchBar from './SearchBar'

export default async function Products() {
  const products = await db.product.findMany()  // 服务端取数
  return (
    <>
      <SearchBar />              {/* Client：有交互 */}
      <ul>
        {products.map(p => (
          <ProductCard key={p.id} product={p} />  {/* 可以是 Server 或 Client */}
        ))}
      </ul>
    </>
  )
}
```

```tsx
// app/products/SearchBar.tsx -- Client Component（只有交互逻辑）
'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';

export default function SearchBar() {
	const [q, setQ] = useState('');
	const router = useRouter();
	return (
		<input
			value={q}
			onChange={e => setQ(e.target.value)}
			onKeyDown={e => e.key === 'Enter' && router.push(`/products?q=${q}`)}
		/>
	);
}
```

`SearchBar` 是叶子、纯交互，做成 Client。它不取数、不依赖服务端能力。外层 `Products` 保持 Server，负责取数和列表渲染。

### 反模式：在 Client Component 里 `useEffect` 取数

```tsx
// ❌ 反模式
'use client'
import { useEffect, useState } from 'react'

export default function Products() {
  const [products, setProducts] = useState([])
  useEffect(() => {
    fetch('/api/products').then(r => r.json()).then(setProducts)
  }, [])
  return <ul>{products.map(...)}</ul>
}
```

问题：

- 首屏白屏（要等 JS 加载 + 请求往返）
- 多了一次 API 往返（客户端再请求 `/api/products`）
- 取数逻辑在客户端，无法利用服务端缓存
- SEO 丢失（爬虫看到空列表）

**正确做法**：把取数提到 Server Component，用 `async/await`，结果作为 props 传给 Client Component。这正是 Next.js 的设计意图。

> 当然有例外：实时性极强、纯用户行为驱动的数据（如「按一下加载更多」），用 Client Component 取也合理。但**首屏数据**应尽量在服务端取。

---

## 六、`'use client'` 的几种位置

```tsx
// 1. 文件顶部（最常见）-- 整个文件是 Client Component
'use client'
import { useState } from 'react'
export default function C() { ... }

// 2. 在 Server Component 文件里，往下传导
//    只要某文件标了 'use client'，它导入的就都是客户端
```

`'use client'` 必须在**文件最顶部**（任何 import 之前）。一个文件要么是 Server 要么是 Client，不能混。

### 多个边界

```tsx
// app/page.tsx (Server) → 导入 A.tsx (Client) → A 导入 B.tsx
// B.tsx 不需要再写 'use client'，因为从 A 开始已经是客户端边界了
```

但为了清晰，每个**会被独立当作 client 入口**的文件都写上 `'use client'` 是好习惯。

---

## 七、何时该用 Client Component（清单）

- ✅ 有 `useState` / `useReducer`
- ✅ 有 `useEffect` / `useLayoutEffect`
- ✅ 有事件处理器（`onClick`、`onChange`...）
- ✅ 用浏览器 API（`window`、`localStorage`、`navigator`）
- ✅ 用第三方 hooks 库（前提是它依赖客户端特性）
- ✅ 用 `useSearchParams` / `usePathname` / `useRouter`

其他场景，**默认 Server Component**。

---

## 八、速查表

| 场景                     | 选谁                                       |
| ------------------------ | ------------------------------------------ |
| 取数 + 渲染列表          | Server                                     |
| 表单输入、按钮交互       | Client                                     |
| 访问数据库               | Server（绝不在 Client）                    |
| 用 `window`              | Client                                     |
| 静态营销页               | Server                                     |
| 实时图表动画             | Client                                     |
| 把服务端数据塞进交互组件 | Server 取数，props 或 children 传给 Client |
| 跨边界传「点击回调」     | 用 Server Action 而非普通函数              |

---

下一篇讲数据获取与缓存--Server Component `async/await` 背后的 `fetch` 扩展、缓存策略、Server Actions。
