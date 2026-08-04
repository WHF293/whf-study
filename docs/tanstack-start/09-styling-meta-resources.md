# 09 - 样式、Meta 与资源

> 目标：搞懂 TanStack Start 的样式方案、路由级 Meta/SEO、资源处理，以及没有内建 image/font 优化的应对
> 对照 Next.js：TanStack 用标准 Vite 生态，没有 `next/image`/`next/font`，更自由但要自己选方案

---

## 一、样式方案

TanStack Start 基于 Vite，**Vite 的所有样式方案都能用**。和 Next.js App Router 一样，组件都是普通组件，CSS-in-JS 兼容性好（因为无 RSC 的限制）。

### 1. CSS Modules

文件名 `xxx.module.css`，自动局部作用域：

```css
/* src/components/Button.module.css */
.btn {
	padding: 8px 16px;
}
.primary {
	background: blue;
	color: white;
}
```

```tsx
import styles from './Button.module.css';

export function Button({ primary }: { primary?: boolean }) {
	return <button className={`${styles.btn} ${primary ? styles.primary : ''}`}>点击</button>;
}
```

### 2. Tailwind CSS

脚手架可选预装。配好后直接用 class：

```tsx
export function Card() {
	return <div className='rounded-lg shadow p-4 hover:shadow-lg transition'>...</div>;
}
```

> Tailwind 是 TanStack Start 生态最主流方案，和 Vite 搭配成熟。

### 3. CSS-in-JS（更自由）

因为 **TanStack Start 没有 RSC**，传统运行时 CSS-in-JS（styled-components、emotion、vanilla-extract）**都能正常用**，不像 Next.js 受 RSC 限制。

```tsx
import styled from 'styled-components'; // ✅ 正常工作

const Button = styled.button`
	padding: 8px 16px;
	background: blue;
`;
```

> 对比 Next.js：Next 的 RSC 限制了运行时 CSS-in-JS 的使用（要做 SSR 配置、只能 Client Component）。TanStack Start 没这个限制--这是「无 RSC」的一个附带好处。但零运行时方案（Tailwind/CSS Modules/vanilla-extract）仍是性能最优解。

### 4. 全局样式

在根组件 `__root.tsx` 引入：

```tsx
// src/routes/__root.tsx
import '../globals.css';

export const Route = createRootRoute({
	component: RootLayout,
});
```

---

## 二、Meta 与 SEO

TanStack Router 提供**路由级**的 head 管理，通过路由配置的 `head` / `meta`：

### 静态 meta

```tsx
export const Route = createFileRoute('/about')({
	head: () => ({
		title: '关于我们',
		meta: [{ name: 'description', content: '关于我们公司的介绍' }],
	}),
	component: AboutPage,
});
```

### 动态 meta（基于 loader 数据）

```tsx
export const Route = createFileRoute('/posts/$postId')({
	head: ({ loaderData }) => ({
		title: loaderData?.post.title,
		meta: [
			{ name: 'description', content: loaderData?.post.summary },
			{ property: 'og:title', content: loaderData?.post.title },
			{ property: 'og:image', content: loaderData?.post.cover },
		],
	}),
	loader: async ({ params }) => fetchPost(params.postId),
	component: PostPage,
});
```

> `head` 函数能拿到 `loaderData`，所以可以基于数据动态生成 title/description/OG 标签。和 Next.js 的 `generateMetadata` 类似。

### 对照 Next.js

|              | Next.js                                  | TanStack Start                       |
| ------------ | ---------------------------------------- | ------------------------------------ |
| 静态元数据   | `export const metadata`                  | 路由 `head` 选项                     |
| 动态元数据   | `export async function generateMetadata` | 路由 `head: ({ loaderData }) => ...` |
| 模板化 title | `title.template`                         | 在 `__root` 的 `head` 里处理         |
| OG / Twitter | `metadata.openGraph`                     | `head.meta` 数组                     |

> Next 的 metadata API 更高层（对象结构化）；TanStack 的 `head` 更贴近原生（直接生成 meta 标签数组）。能力相当，TanStack 更原始一点。

---

## 三、资源处理

### 1. `public/` 静态资源

放 `public/` 的文件直接按路径访问：

```tsx
<img src='/logo.png' /> // public/logo.png
```

### 2. Vite 资源导入

Vite 支持把资源当模块导入（带哈希、可压缩）：

```tsx
import logo from './logo.png'; // 编译成带哈希的 URL

export function Header() {
	return (
		<img
			src={logo}
			alt='logo'
		/>
	);
}
```

> 对比 Next.js：Next 也支持 `public/` 和资源导入，但 `next/image` 会自动优化。TanStack 需要自己选优化方案（见下）。

---

## 四、没有内建图片优化：怎么办？

这是 TanStack Start 相比 Next.js 的**明显短板**--没有 `next/image`。应对方案：

### 方案一：用 `<img>` + 第三方优化

- **unpic**：通用图片优化组件，支持多家 CDN（Cloudflare Images、Imgix、Shopify...）
- **next-image 的移植**：社区有兼容组件
- 直接用 CDN：把图片传到 Cloudflare Images / Imgix，URL 参数控制尺寸格式

```tsx
import { Image } from 'unpic/react';

<Image
	src='https://cdn.example.com/photo.jpg'
	width={800}
	height={600}
/>;
```

### 方案二：用 `<img>` + 手动最佳实践

```tsx
<img
	src='/photo.jpg'
	alt='...'
	width={800}
	height={600} // 防布局偏移（CLS）
	loading='lazy' // 懒加载
	decoding='async'
/>
```

> 对比 Next.js：Next 的 `next/image` 自动做响应式、格式转换、懒加载、防 CLS。TanStack 要么用第三方（unpic），要么手动写这些属性。**这是用 TanStack Start 的实际成本之一**。

---

## 五、没有内建字体优化

Next.js 有 `next/font` 自动自托管字体、消除布局偏移。TanStack Start 没有，方案：

### 方案一：`@fontsource`（自托管）

```bash
npm install @fontsource/inter
```

```tsx
// src/routes/__root.tsx
import '@fontsource/inter/400.css';
import '@fontsource/inter/700.css';
```

字体文件打进 bundle，自托管，不依赖 Google Fonts CDN。

### 方案二：CSS `@font-face` 手动定义

```css
/* globals.css */
@font-face {
	font-family: 'MyFont';
	src: url('/fonts/MyFont.woff2') format('woff2');
	font-display: swap; /* 加载前用回退，防闪烁 */
}
```

### 方案三：用 Google Fonts（不推荐生产）

```tsx
// __root.tsx 的 head 里
<link
	href='https://fonts.googleapis.com/...'
	rel='stylesheet'
/>
```

> 对比 Next.js：`next/font` 一行搞定自托管 + 零 CLS。TanStack 要用 `@fontsource` 或手写 `@font-face`，多几步但可控。

---

## 六、SEO 配套文件

TanStack Start **没有** Next.js 那样的 `sitemap.ts` / `robots.ts` 文件约定。方案：

### sitemap

写一个 Server Route 动态生成：

```tsx
// src/routes/sitemap.xml.tsx
export const Route = createFileRoute('/sitemap.xml')({
	server: {
		handlers: {
			GET: async () => {
				const posts = await getAllPosts();
				const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://example.com/</loc></url>
  ${posts.map(p => `<url><loc>https://example.com/posts/${p.slug}</loc></url>`).join('')}
</urlset>`;
				return new Response(xml, { headers: { 'Content-Type': 'application/xml' } });
			},
		},
	},
});
```

### robots.txt

放 `public/robots.txt`，或用 Server Route 动态生成。

### JSON-LD

在组件里输出结构化数据（和 Next 一样）：

```tsx
<script
	type='application/ld+json'
	dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
/>
```

> 对比 Next.js：Next 有 `sitemap.ts`/`robots.ts` 的文件约定自动生成。TanStack 要自己写 Server Route，稍麻烦但灵活。

---

## 七、速查表

| 我想要                 | 用这个                                   |
| ---------------------- | ---------------------------------------- |
| 组件局部样式           | CSS Modules                              |
| 快速写样式             | Tailwind                                 |
| 运行时 CSS-in-JS       | styled-components/emotion（无 RSC 限制） |
| 全局样式               | `__root.tsx` import css                  |
| 页面 title/description | 路由 `head` 选项                         |
| 动态 SEO               | `head: ({ loaderData }) => ...`          |
| 自托管字体             | `@fontsource/*`                          |
| 图片优化               | unpic 或 CDN 或手动 `<img>` 属性         |
| sitemap                | Server Route 生成 XML                    |
| 结构化数据             | JSON-LD `<script>`                       |

---

## 八、对照速查

| 场景      | Next.js                         | TanStack Start        |
| --------- | ------------------------------- | --------------------- |
| 样式      | Tailwind / CSS Modules          | 相同（Vite 生态）     |
| CSS-in-JS | 受 RSC 限制                     | 无限制 ✅             |
| 元数据    | `metadata` / `generateMetadata` | 路由 `head`           |
| 图片优化  | `next/image`（内建）            | 第三方（unpic）/ 手动 |
| 字体优化  | `next/font`（内建）             | `@fontsource` / 手动  |
| sitemap   | `app/sitemap.ts`                | Server Route          |
| robots    | `app/robots.ts`                 | Server Route / public |

---

下一篇是最后一篇--部署与生产，把应用送上线（多平台，不锁定 Vercel）。
