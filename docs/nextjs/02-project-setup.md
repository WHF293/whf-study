# 02 - 项目创建与配置

> 目标：用 `create-next-app` 搭起项目，逐个搞懂目录结构、`next.config`、TypeScript、环境变量、脚本命令

---

## 一、创建项目

```bash
npx create-next-app@latest my-app
```

会问一连串问题，逐个解释每个选项的**实际影响**：

| 问题             | 选项   | 说明                                                                                    |
| ---------------- | ------ | --------------------------------------------------------------------------------------- |
| TypeScript       | Yes/No | 是否用 TS。**强烈建议 Yes**，Next 对 TS 支持极好                                        |
| ESLint           | Yes/No | 代码检查。建议 Yes                                                                      |
| Tailwind CSS     | Yes/No | 是否预装 Tailwind。按需，Yes 会配好 `tailwind.config` + `globals.css`                   |
| `src/` directory | Yes/No | 是否把 `app/` 放进 `src/`。Yes → `src/app/`；No → 根目录 `app/`。纯组织习惯，无功能差异 |
| App Router       | Yes/No | **一定要 Yes**。No 会退回老的 Pages Router                                              |
| import alias     | `@/*`  | 配 `tsconfig` 的 paths，`@/foo` → `src/foo` 或 `./foo`                                  |
| Turbopack        | Yes/No | Next 15+ 默认用 Turbopack（Rust 写的打包器，替代 webpack），dev/build 更快。建议 Yes    |

完成后进目录跑起来：

```bash
cd my-app
npm run dev    # http://localhost:3000
```

---

## 二、目录结构

一个典型 App Router 项目的骨架：

```
my-app/
├── app/                      # ← 路由根（App Router 核心）
│   ├── layout.tsx            # 根布局（必需，包裹所有页面）
│   ├── page.tsx              # 首页（路由 /）
│   ├── globals.css           # 全局样式
│   ├── loading.tsx           # 根级 loading UI
│   ├── error.tsx             # 根级错误边界
│   ├── not-found.tsx         # 根级 404
│   ├── products/
│   │   ├── page.tsx          # 路由 /products
│   │   ├── layout.tsx        # /products 共享布局
│   │   └── [id]/
│   │       └── page.tsx      # 动态路由 /products/:id
│   └── api/
│       └── hello/
│           └── route.ts      # Route Handler（API 端点）
├── public/                   # 静态资源（图片、favicon），直接 /xxx 访问
├── components/               # 你的通用组件（非路由）
├── lib/                      # 工具函数、db 客户端等
├── next.config.ts            # Next.js 配置
├── tsconfig.json             # TypeScript 配置
├── next-env.d.ts             # Next 自动生成的 TS 声明（别手改）
├── package.json
└── .env / .env.local         # 环境变量
```

**关键约定**：

- `app/` 下的**文件夹**代表 URL 段，`page.tsx` 让该路径可访问
- 只有 `page.tsx` / `route.ts` 会让文件夹变成可访问路由——光建文件夹不建 page，路由不存在
- 文件名是**保留字**：`layout`、`page`、`loading`、`error`、`not-found`、`template`、`route`、`default` 都有特殊含义（第 04 篇详讲）

---

## 三、`next.config` 详解

这是 Next.js 的主配置文件（Next 15 起推荐 `.ts` 后缀）。它是一个导出配置对象的模块：

```ts
// next.config.ts
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
	// 1. React 严格模式（开发期额外渲染检测副作用），默认开
	reactStrictMode: true,

	// 2. 图片优化：哪些远程域名允许 next/image 优化
	images: {
		remotePatterns: [
			{ protocol: 'https', hostname: 'images.unsplash.com' },
			{ protocol: 'https', hostname: 'cdn.example.com' },
		],
		// formats: ['image/avif', 'image/webp'],  // 输出格式
	},

	// 3. 部署模式：'standalone' 把依赖打进产物，适合 Docker 自托管
	//    不设则默认走 Vercel 风格的 .next 输出
	output: 'standalone',

	// 4. 路径前缀（如部署到 https://site.com/blog/）
	// basePath: '/blog',

	// 5. 自定义 webpack（需要改打包行为时，尽量别动）
	// webpack: (config, { isServer }) => { ...; return config },

	// 6. 实验性特性开关（谨慎，可能变更）
	// experimental: { ... },
};

export default nextConfig;
```

### 最常用的几项

#### `images.remotePatterns` —— 远程图片白名单

用 `next/image` 优化**外部**图片时，必须在这里声明域名，否则报错。这是安全限制：图片优化服务会代理请求，不能让人随便指定 URL（否则变成 SSRF 攻击跳板）。

#### `output: 'standalone'` —— 自托管关键

默认构建产物依赖 `node_modules` 一起跑。设 `standalone` 后，`.next/standalone/` 会包含一个**自包含**的 server.js，只需这个目录 + `.next/static` + `public/` 就能跑，Docker 镜像可以做得极小。第 10 篇会用到。

#### `rewrites` / `redirects` / `headers` —— 请求改写

这三个是**运行时**的请求处理（也可以在 `middleware.ts` 做，见第 08 篇）：

```ts
const nextConfig: NextConfig = {
	async redirects() {
		// 永久重定向：浏览器记住
		return [{ source: '/old-blog', destination: '/blog', permanent: true }];
	},
	async rewrites() {
		// 透明代理：URL 不变，内容来自别处（常用于代理 API 绕过 CORS）
		return [{ source: '/api/proxy/:path*', destination: 'https://api.example.com/:path*' }];
	},
	async headers() {
		// 给某些路径加响应头（CORS、安全头等）
		return [
			{
				source: '/(.*)',
				headers: [{ key: 'X-Content-Type-Options', value: 'nosniff' }],
			},
		];
	},
};
```

> `redirects` 改 URL（浏览器地址栏变），`rewrites` 不改 URL（透明代理）。这是新手最容易混的。

---

## 四、TypeScript 配置

`tsconfig.json` 里 Next 关注的关键项：

```jsonc
{
	"compilerOptions": {
		"target": "ES2017",
		"lib": ["dom", "dom.iterable", "esnext"],
		"module": "esnext",
		"moduleResolution": "bundler",
		"jsx": "preserve", // Next 自己处理 JSX，别让 tsc 转换
		"strict": true,
		"paths": {
			"@/*": ["./src/*"] // import alias，对应 create-next-app 那步
		},
		"plugins": [{ "name": "next" }] // Next 的 TS 插件，提供类型检查
	},
	"include": ["next-env.d.ts", "**/*.ts", "**/*.tsx", ".next/types/**/*.ts"],
	"exclude": ["node_modules"]
}
```

### `next-env.d.ts` —— 别手改

Next 自动生成，引用 `next` 的类型。删了会自动重建。**不要提交删除它的改动**。

### `.next/types/**/*.ts` —— 路由类型校验

构建时 Next 会生成路由类型，确保你 `<Link href="...">` 的 href 和实际路由对得上。所以 `include` 里要保留 `.next/types/**/*.ts`。

### 内置类型工具

Next 提供了精准类型，写组件时常用：

```ts
import type { Metadata, NextPage } from 'next';
import type { ComponentProps } from 'react';
```

---

## 五、环境变量

Next.js 内建 env 加载，**不用装 dotenv**。

### 文件优先级（从高到低）

```
.env.local          # 本地开发覆盖，不提交 git（放密钥）
.env.development    # next dev 时加载
.env.production     # next start / build 时加载
.env                # 所有环境的兜底
```

### 客户端可见性：`NEXT_PUBLIC_` 前缀（重要）

```
# .env
DATABASE_URL=postgres://...        # ← 仅服务端可见（Server Component / Route Handler）
NEXT_PUBLIC_API_URL=https://...    # ← 客户端也可见（会被打进客户端 bundle）
```

**规则**：

- 没有 `NEXT_PUBLIC_` 前缀的变量，只在服务端可用（Server Components、Route Handlers、Server Actions、`next.config`）
- 带 `NEXT_PUBLIC_` 的，构建时**内联**进客户端代码，浏览器能看到——**别放密钥**

> 这是个安全模型而非技术限制：服务端变量不会发给浏览器，保证密钥不泄露。如果你想让客户端读到某个值，必须显式加前缀，等于你主动声明「这个值可以公开」。

### 在代码里读取

```ts
// 服务端或客户端都直接用 process.env
const dbUrl = process.env.DATABASE_URL; // 服务端
const apiUrl = process.env.NEXT_PUBLIC_API_URL; // 客户端也行
```

注意：`process.env.NEXT_PUBLIC_XXX` 是**构建时**替换为字面量，不是运行时读取。所以改了 env 要重新 build。

---

## 六、脚本命令

`package.json` 里四个核心脚本：

```jsonc
{
	"scripts": {
		"dev": "next dev", // 开发：热更新、Turbopack、未优化产物
		"build": "next build", // 生产构建：生成 .next/，做静态分析、类型检查
		"start": "next start", // 跑构建产物（生产模式 server）
		"lint": "next lint" // ESLint（Next 内置规则集）
	}
}
```

### `dev` vs `build` + `start` 的本质区别

- `dev`：**逐个文件按需编译**，改了就热更，不做深度优化。适合开发。
- `build`：**全量构建**，预渲染静态页、生成路由类型、做 tree-shaking、产出优化产物。`start` 跑的是这个产物。

**生产环境必须 `build` + `start`，绝不能拿 `dev` 上线**——`dev` 模式有大量开发期开销（错误覆盖、未压缩、无缓存优化）。

### 端口与主机

```bash
npm run dev -- -p 3001          # 换端口
npm run dev -- -H 0.0.0.0       # 监听所有网卡（手机访问局域网）
```

---

## 七、最小可跑示例

把 `app/page.tsx` 改成：

```tsx
export default function Home() {
	return <h1>你好，Next.js！</h1>;
}
```

`npm run dev` 打开 `localhost:3000`，改文字秒更。这就是 Next 的开发体验基础。

---

## 八、配置速查表

| 我想…              | 改这里                                     |
| ------------------ | ------------------------------------------ |
| 加远程图片域名     | `next.config.ts` → `images.remotePatterns` |
| 代理外部 API       | `next.config.ts` → `rewrites`              |
| 永久跳转旧路径     | `next.config.ts` → `redirects`             |
| 加响应头           | `next.config.ts` → `headers`               |
| 让客户端读到某变量 | env 文件加 `NEXT_PUBLIC_` 前缀             |
| 改 import 别名     | `tsconfig.json` → `paths`                  |
| Docker 自托管      | `next.config.ts` → `output: 'standalone'`  |
| 换端口             | `npm run dev -- -p 端口`                   |

---

下一篇进入路由系统——Next.js 最核心的约定之一：**建文件夹就是建路由**。
