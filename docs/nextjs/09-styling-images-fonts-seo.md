# 09 - 样式、图片、字体与 SEO

> 目标：把应用打磨成生产级--样式方案、`next/image` 图片优化、`next/font` 字体优化、Metadata API 做 SEO

---

## 一、样式方案

### 1. 全局样式

在根 `layout.tsx` 引入，作用于整个应用：

```tsx
// app/layout.tsx
import './globals.css'; // ← 全局 CSS 只能在这里 import
```

> 全局 CSS 文件（`globals.css`）只能在 `app/` 的**任意 layout/page** 里 import，但惯例放根 layout。Tailwind 的 `@tailwind` 指令就在 `globals.css` 里。

### 2. CSS Modules（组件级样式，推荐）

文件名 `xxx.module.css`，自动局部作用域：

```css
/* app/button/Button.module.css */
.btn {
	padding: 8px 16px;
	border-radius: 4px;
}
.primary {
	background: blue;
	color: white;
}
```

```tsx
// app/button/Button.tsx
import styles from './Button.module.css';

export default function Button({ primary }: { primary?: boolean }) {
	return <button className={`${styles.btn} ${primary ? styles.primary : ''}`}>点击</button>;
}
```

`styles.btn` 编译后是带哈希的类名（如 `Button_btn__a1b2c`），不会污染全局。**Server / Client Component 都能用**。

### 3. Tailwind CSS

`create-next-app` 选 Yes 会自动配好。直接用 class：

```tsx
export default function Card() {
	return <div className='rounded-lg shadow p-4 hover:shadow-lg transition'>...</div>;
}
```

Tailwind 是 Next.js 生态最主流的方案，和 RSC 完全兼容。

### 4. CSS-in-JS 的注意事项

⚠️ 很多传统 CSS-in-JS 库（styled-components、emotion 旧版）依赖**运行时注入样式**，与 Server Components 不兼容（服务端没有 DOM）。

可用的方案：

- **Tailwind**（最推荐，零运行时）
- **CSS Modules**（原生支持）
- **Pigment CSS / Linaria / vanilla-extract**（零运行时 CSS-in-JS，构建时提取）
- styled-components 需要额外配置 SSR，且只能用在 Client Component

> 新项目别用运行时 CSS-in-JS。Server Components 时代，零运行时方案是主流。

---

## 二、`next/image` -- 图片优化

原生 `<img>` 的问题：不自适应尺寸、不转现代格式、不懒加载、引起布局偏移（CLS）。`next/image` 解决全部：

```tsx
import Image from 'next/image';

export default function Hero() {
	return (
		<Image
			src='/hero.jpg' // public/ 下的图片
			alt='封面'
			width={800}
			height={600}
			priority // 首屏大图加 priority，预加载
		/>
	);
}
```

### `next/image` 自动做的事

1. **按设备尺寸响应式生成**（用 `srcset` 给小屏小图）
2. **转现代格式**（AVIF / WebP，浏览器支持就给）
3. **懒加载**（默认 `loading="lazy"`，视口外不加载）
4. **防布局偏移**（必须给 `width`/`height`，预留空间，CLS=0）
5. **缓存优化**（图片处理后缓存到 `.next/cache`）

### 三种用法

#### 已知尺寸的本地/远程图

```tsx
<Image
	src='/a.jpg'
	alt='x'
	width={800}
	height={600}
/>
```

#### 填满父容器（尺寸未知）

```tsx
<div className='relative w-full h-64'>
	<Image
		src='/a.jpg'
		alt='x'
		fill
		style={{ objectFit: 'cover' }}
	/>
</div>
```

`fill` 让图片绝对定位填满父元素，父元素需 `position: relative` + 明确尺寸。

#### 远程图片（必须配白名单）

```tsx
<Image
	src='https://images.unsplash.com/photo-1'
	alt='x'
	width={800}
	height={600}
/>
```

需在 `next.config.ts` 配 `images.remotePatterns`（第 02 篇讲过）。

### `priority` -- 首屏图片必加

首屏可见的大图加 `priority`，会加 `<link rel="preload">` 提前加载，提升 LCP（最大内容绘制）。非首屏的别加，浪费带宽。

> 别用 `next/image` 做 `<Image>` 之外的装饰性小图标--用普通 `<svg>` 或 CSS background 更合适。

---

## 三、`next/font` -- 字体优化

传统字体加载的问题：闪烁（FOUT）、布局偏移、额外网络往返。`next/font` 在**构建时**把字体下载下来自托管：

```tsx
// app/layout.tsx
import { Inter, Roboto } from 'next/font/google';

const inter = Inter({
	subsets: ['latin'],
	display: 'swap', // 字体加载前用回退字体，加载后替换
	variable: '--font-inter', // 暴露为 CSS 变量
});

export default function RootLayout({ children }) {
	return (
		<html
			lang='zh'
			className={inter.variable}
		>
			<body>{children}</body>
		</html>
	);
}
```

### `next/font` 的优势

1. **自托管**：字体文件下载到你自己的域名，不向 Google 发请求（隐私 + 速度）
2. **零布局偏移**：自动注入 `size-adjust`，回退字体和目标字体尺寸匹配
3. **构建时内联**：字体 CSS 内联进 HTML，无额外往返
4. **支持本地字体**：`next/font/local` 加载 `woff2` 文件

### 本地字体

```tsx
import localFont from 'next/font/local';

const myFont = localFont({
	src: './fonts/MyFont.woff2',
	display: 'swap',
	variable: '--font-my',
});
```

> 别再用 `<link href="https://fonts.googleapis.com/...">` 了。`next/font` 是 Next 时代的标准做法。

---

## 四、Metadata API -- SEO 与社交分享

App Router 用**导出 `metadata` 对象**（静态）或 **`generateMetadata` 函数**（动态）管理 `<head>`：

### 静态 metadata

```tsx
// app/page.tsx
import type { Metadata } from 'next';

export const metadata: Metadata = {
	title: '我的应用',
	description: '一个很棒的应用',
};

export default function Page() {
	return <h1>首页</h1>;
}
```

### 动态 metadata（根据数据生成）

```tsx
// app/products/[id]/page.tsx
import type { Metadata } from 'next';

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
	const { id } = await params;
	const product = await fetchProduct(id);
	return {
		title: product.name,
		description: product.description,
		openGraph: {
			// 社交分享卡片
			title: product.name,
			images: [product.imageUrl],
		},
	};
}
```

> `generateMetadata` 和 `page` 共享 `params`，Next 会**并行**调用它们取数，不阻塞渲染。

### 根 layout 的 metadata 是默认值

```tsx
// app/layout.tsx
export const metadata: Metadata = {
	title: { default: '我的应用', template: '%s | 我的应用' },
	description: '默认描述',
};
```

- `title.default`：子页面不设 title 时用这个
- `title.template`：子页面设了 title 时套模板（如子页 title 是「关于」，渲染成「关于 | 我的应用」）

### 常用 metadata 字段

```tsx
export const metadata: Metadata = {
  title: '...',
  description: '...',
  keywords: ['react', 'nextjs'],
  openGraph: {              // Facebook / 微信 等分享卡片
    title: '...', images: [...], type: 'website',
  },
  twitter: {                // Twitter 卡片
    card: 'summary_large_image', images: [...],
  },
  robots: { index: true, follow: true },   // 爬虫指令
  alternates: { canonical: 'https://...' }, // 规范化 URL
}
```

---

## 五、SEO 配套文件

### `sitemap.ts` -- 站点地图（给搜索引擎）

```tsx
// app/sitemap.ts
import type { MetadataRoute } from 'next';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
	const posts = await getAllPosts();
	return [
		{ url: 'https://example.com', lastModified: new Date() },
		...posts.map(p => ({
			url: `https://example.com/blog/${p.slug}`,
			lastModified: p.updatedAt,
		})),
	];
}
```

访问 `/sitemap.xml` 自动生成。

### `robots.ts` -- 爬虫规则

```tsx
// app/robots.ts
import type { MetadataRoute } from 'next';

export default function robots(): MetadataRoute.Robots {
	return {
		rules: { userAgent: '*', allow: '/', disallow: '/admin' },
		sitemap: 'https://example.com/sitemap.xml',
	};
}
```

访问 `/robots.txt` 自动生成。

### `manifest.ts` -- PWA 清单（可选）

```tsx
// app/manifest.ts
import type { MetadataRoute } from 'next';
export default function manifest(): MetadataRoute.Manifest {
	return { name: '我的应用', start_url: '/', display: 'standalone' };
}
```

### JSON-LD 结构化数据

在页面里直接输出结构化数据，帮助搜索引擎理解内容：

```tsx
export default function Product({ product }) {
	const jsonLd = {
		'@context': 'https://schema.org',
		'@type': 'Product',
		name: product.name,
		price: product.price,
	};
	return (
		<>
			<script
				type='application/ld+json'
				dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
			/>
			<h1>{product.name}</h1>
		</>
	);
}
```

---

## 六、速查表

| 我想要                 | 用这个                                    |
| ---------------------- | ----------------------------------------- |
| 组件局部样式           | CSS Modules（`xxx.module.css`）           |
| 快速写样式             | Tailwind                                  |
| 全局样式               | `app/globals.css` + 根 layout import      |
| 优化图片               | `next/image` + 必填 width/height 或 fill  |
| 远程图片               | 配 `images.remotePatterns`                |
| 首屏大图               | `<Image priority />`                      |
| 优化字体               | `next/font/google` 或 `next/font/local`   |
| 页面 title/description | 导出 `metadata` 或 `generateMetadata`     |
| 社交分享卡片           | `metadata.openGraph` / `metadata.twitter` |
| 站点地图               | `app/sitemap.ts`                          |
| 爬虫规则               | `app/robots.ts`                           |
| 结构化数据             | JSON-LD `<script>`                        |

---

下一篇是最后一篇--部署与生产环境，把应用送上线。
