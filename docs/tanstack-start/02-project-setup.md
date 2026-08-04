# 02 - 项目创建与配置

> 目标：用脚手架搭起 TanStack Start 项目，搞懂目录结构、配置文件、TypeScript、环境变量、脚本命令
> 对照 Next.js：把 `next.config.ts` / `app/` 的认知迁移到 `app.config.ts` / `src/routes/`

---

## 一、创建项目

```bash
npm create @tanstack/router@latest
# 或
npx degit tanstack/router/examples/react/start-basic my-app
```

脚手架会问几个问题（包管理器、TypeScript 等），完成后：

```bash
cd my-app
npm install
npm run dev    # http://localhost:3000
```

> TanStack Start 的脚手架基于 **TanStack Router** 的 start 模板。和 Next 的 `create-next-app` 一样开箱即用，但底层是 Vite 生态。

---

## 二、目录结构

典型 TanStack Start 项目骨架：

```
my-app/
├── src/
│   ├── routes/                  # ← 路由根（核心）
│   │   ├── __root.tsx           # 根路由（必需，类似 Next 的 app/layout.tsx）
│   │   ├── index.tsx            # 路由 /
│   │   ├── about.tsx            # 路由 /about
│   │   ├── posts.tsx            # 路由 /posts（布局路由）
│   │   ├── posts/
│   │   │   └── $postId.tsx      # 动态路由 /posts/:postId
│   │   └── api/
│   │       └── hello.tsx        # Server Route（API 端点）
│   ├── routeTree.gen.ts         # ← 自动生成的路由树（别手改！）
│   ├── router.tsx               # Router 实例配置
│   └── entry-client/            # 客户端入口
│       ...                      # （脚手架可能拆分）
├── public/                      # 静态资源
├── app.config.ts                # TanStack Start 配置（Vite/Vinxi）
├── tsconfig.json
├── package.json
└── .env
```

### 与 Next.js 的关键差异

|          | Next.js            | TanStack Start                  |
| -------- | ------------------ | ------------------------------- |
| 路由根   | `app/`             | `src/routes/`                   |
| 根布局   | `app/layout.tsx`   | `src/routes/__root.tsx`         |
| 页面文件 | `page.tsx`         | 直接 `xxx.tsx`（无 page 后缀）  |
| 动态段   | `[id]/page.tsx`    | `$id.tsx`                       |
| 路由树   | 隐式（文件即路由） | **显式生成** `routeTree.gen.ts` |

**最重要的区别**：Next.js 是「建文件即生效」，TanStack Start 有一份**自动生成的路由树** `routeTree.gen.ts`--由 TanStack Router 的 Vite 插件在开发时自动维护。**永远别手改它**，它会在你新增路由文件时自动更新。

---

## 三、配置文件：`app.config.ts`

TanStack Start 的主配置文件，本质是一个 **Vite 配置**加上 TanStack 的插件：

```ts
// app.config.ts
import { defineConfig } from '@tanstack/react-start/config';
// 或从 vinxi 导入 defineConfig（取决于脚手架版本）

export default defineConfig({
	// Vite 选项都能用
	server: {
		port: 3000,
	},
	// TanStack Start 特有配置
	react: {
		// React 19 相关
	},
	// 虚拟模块：路由树生成
	// （插件自动处理，通常不用手动配）
});
```

### 构建工具的演进（重要）

TanStack Start 的构建工具在演进，目前有两种主流配置方式：

**方式一：Vite + Vinxi（经典脚手架）**

```ts
// app.config.ts
import { defineConfig } from '@tanstack/react-start/config';
export default defineConfig({
	/* vite 选项 */
});
```

**方式二：Rsbuild（新版可选）**

```ts
// rsbuild.config.ts
import { defineConfig } from '@rsbuild/core';
import { pluginReact } from '@rsbuild/plugin-react';
import { tanstackStart } from '@tanstack/react-start/plugin/rsbuild';

export default defineConfig({
	server: { port: 3000 },
	plugins: [pluginReact(), tanstackStart()],
});
```

> 脚手架默认用 Vite/Vinxi。Rsbuild 是较新的可选方案（更快）。两者能力基本一致，按脚手架给你的来即可，别混用。

### 对比 Next.js 的 `next.config`

| 配置需求       | Next.js                 | TanStack Start                   |
| -------------- | ----------------------- | -------------------------------- |
| 改端口         | `next dev -- -p`        | `app.config.ts` -> `server.port` |
| 图片白名单     | `images.remotePatterns` | 无内建，自行处理                 |
| 重定向/改写    | `redirects`/`rewrites`  | 路由内处理或部署平台配置         |
| 自定义 webpack | `webpack`               | Vite 的 `build.rollupOptions`    |
| 自托管产物     | `output: 'standalone'`  | Nitro 预设（见第 10 篇）         |

> Next 的 `next.config` 是私有配置；TanStack Start 直接用 Vite 配置--你能用 Vite 全部生态（插件、优化选项）。

---

## 四、TypeScript 配置

TanStack Start 是 **TS 优先**框架，`tsconfig.json` 推荐配置：

```jsonc
{
	"compilerOptions": {
		"jsx": "react-jsx",
		"moduleResolution": "Bundler",
		"module": "ESNext",
		"target": "ES2022",
		"skipLibCheck": true,
		"strictNullChecks": true,
		"strict": true, // TanStack 强烈推荐开 strict
		"paths": {
			"~/*": ["./src/*"], // 常用别名（脚手架通常配 ~/）
			"@/*": ["./src/*"]
		}
	}
}
```

### 类型安全的关键：`routeTree.gen.ts`

这份自动生成的文件**包含所有路由的类型信息**。`<Link to="/posts/$postId">` 的 `to`、`params`、loader 返回值类型，全靠它推断。

**所以**：

- 别手改 `routeTree.gen.ts`
- 别把它加进 `.gitignore`（虽然自动生成，但提交它能让 CI 不依赖生成步骤，且类型检查更快）
- 新增路由后如果类型没更新，重启 dev server 让插件重新生成

---

## 五、环境变量

TanStack Start 基于 Vite/Nitro，环境变量规则与 Next.js **不同**：

### 服务端：`process.env`（全可见）

Server Functions、API Routes、loader 里直接用 `process.env`：

```ts
// server function
export const getData = createServerFn().handler(async () => {
	const dbUrl = process.env.DATABASE_URL; // ✅ 服务端全可见
	return query(dbUrl);
});
```

### 客户端：`import.meta.env` + `VITE_` 前缀（Vite 约定）

要让浏览器读到环境变量，必须用 **Vite 的约定**：

```
# .env
DATABASE_URL=...           # 仅服务端（process.env）
VITE_API_URL=https://...   # 客户端可见（import.meta.env.VITE_API_URL）
```

```ts
// 客户端组件
const apiUrl = import.meta.env.VITE_API_URL; // ✅ 构建时内联
```

### 对比 Next.js

|            | Next.js                       | TanStack Start                                 |
| ---------- | ----------------------------- | ---------------------------------------------- |
| 服务端变量 | `process.env.XXX`             | `process.env.XXX`（相同）                      |
| 客户端变量 | `process.env.NEXT_PUBLIC_XXX` | `import.meta.env.VITE_XXX`                     |
| 读取方式   | 都用 `process.env`            | 服务端 `process.env`，客户端 `import.meta.env` |

> ⚠️ 这是 Next.js 转 TanStack Start 常踩的坑：客户端变量不再是 `NEXT_PUBLIC_` 前缀 + `process.env`，而是 **`VITE_` 前缀 + `import.meta.env`**。这是 Vite 的规则，TanStack Start 继承了它。

### 优先级与文件

和 Next 类似，Vite 支持 `.env`、`.env.local`、`.env.development`、`.env.production`，优先级从高到低：`.local` > 环境特定 > 通用。`.env.local` 不提交 git。

---

## 六、脚本命令

`package.json` 典型脚本：

```jsonc
{
	"scripts": {
		"dev": "vinxi dev", // 开发：Vite + 热更新
		"build": "vinxi build", // 生产构建
		"start": "vinxi start", // 跑构建产物
		"typecheck": "tsc --noEmit" // 类型检查（TanStack 项目必备）
	}
}
```

> 用 Rsbuild 脚手架的话，命令可能是 `rsbuild dev/build/preview`。原理一致。

### 与 Next.js 对照

|          | Next.js        | TanStack Start                                      |
| -------- | -------------- | --------------------------------------------------- |
| 开发     | `next dev`     | `vinxi dev`                                         |
| 构建     | `next build`   | `vinxi build`                                       |
| 启动     | `next start`   | `vinxi start`                                       |
| 类型检查 | （build 时含） | `tsc --noEmit`（独立脚本，TanStack 项目通常单独跑） |

> TanStack Start 项目通常把 `typecheck` 作为独立脚本和 CI 步骤--因为类型安全是它的核心卖点，类型必须干净。

---

## 七、最小可跑示例

把 `src/routes/index.tsx` 改成：

```tsx
import { createFileRoute } from '@tanstack/react-router';

// 定义路由（路径 '/' 由文件位置决定，但需显式 createFileRoute）
export const Route = createFileRoute('/')({
	component: Home,
});

function Home() {
	return <h1>你好，TanStack Start！</h1>;
}
```

`npm run dev` 打开 `localhost:3000`，改文字秒更。

注意与 Next 的区别：Next 的 `page.tsx` 默认导出组件即页面；TanStack Start **必须显式 `createFileRoute` 并导出 `Route`**--这是它类型安全的来源（路由元信息显式声明，类型才好推断）。

---

## 八、配置速查表

| 我想…                 | 改这里                                           |
| --------------------- | ------------------------------------------------ |
| 改端口                | `app.config.ts` -> `server.port`                 |
| 让客户端读到变量      | `.env` 用 `VITE_` 前缀，代码用 `import.meta.env` |
| 服务端变量            | `process.env.XXX`                                |
| 改 import 别名        | `tsconfig.json` -> `paths`                       |
| 加 Vite 插件          | `app.config.ts` -> `vite.plugins`                |
| 路由不生效/类型没更新 | 重启 dev，检查 `routeTree.gen.ts` 是否生成       |
| 类型检查              | `npm run typecheck`                              |

---

下一篇讲路由系统--TanStack Router 的文件路由和它傲视 Next.js 的类型安全。
