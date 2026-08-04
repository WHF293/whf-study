# 10 - 部署与生产

> 目标：搞懂三种部署方式（Vercel / 自托管 Node / Docker）、环境变量、缓存失效、性能优化与常见坑

---

## 一、三种部署方式

### 1. Vercel（最省心，Next.js 母公司）

```bash
# 方式一：Git 集成
# 在 vercel.com 导入 GitHub 仓库，每次 push 自动部署

# 方式二：CLI
npm i -g vercel
vercel            # 部署预览
vercel --prod     # 部署生产
```

Vercel 原生支持所有 Next.js 特性：ISR、Edge Functions、图片优化、自动 CDN。**零配置**，推代码即部署。适合不想折腾运维的场景。

### 2. 自托管 Node Server（标准方式）

```bash
npm run build      # 生成 .next/ 产物
npm run start      # 启动生产 server（默认监听 3000）
```

要求服务器有 Node.js（18.18+ 或 20+）。这种方式跑的是 Next 自带的 Node server，支持所有特性（SSR、ISR、图片优化）。

```bash
# 自定义端口
PORT=8080 npm run start
```

> 生产用 PM2 / systemd 守护进程，别直接裸跑 `npm run start`。

### 3. Docker（容器化自托管）

用 `output: 'standalone'` 产物做最小镜像：

```ts
// next.config.ts
const nextConfig = {
	output: 'standalone', // 生成自包含的 .next/standalone/
};
```

`Dockerfile`（官方推荐模板简化版）：

```dockerfile
FROM node:20-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:20-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
# standalone 产物已含最小 node_modules
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public
EXPOSE 3000
ENV PORT=3000
CMD ["node", "server.js"]
```

> `standalone` 模式把运行所需的最小 `node_modules` 打进 `.next/standalone/`，镜像可以做到 100-200MB（vs 普通 node_modules 动辄 1GB+）。记得手动拷贝 `.next/static` 和 `public/`（standalone 不含这俩）。

---

## 二、环境变量：构建时 vs 运行时

这是部署最容易踩的坑。回忆第 02 篇：

- **`NEXT_PUBLIC_` 前缀**：构建时**内联**进 JS bundle。改了要**重新 build**。
- **无前缀的服务端变量**：在 `next start` 时从 `process.env` 读取，**运行时可变**。

```bash
# .env
DATABASE_URL=...        # 运行时读取，容器里改 env 就能换 DB
NEXT_PUBLIC_API_URL=... # 构建时固化，改了必须重新 build
```

### 容器化时的影响

```
NEXT_PUBLIC_XXX -> 打进镜像里的 JS 文件，换环境要重新 build 镜像
XXX（服务端）   -> docker run -e XXX=... 运行时注入即可
```

> 经典坑：把 `NEXT_PUBLIC_API_URL` 当运行时变量用，部署后改 env 不生效。记住：带前缀的是构建时，不带的是运行时。

### `runtime` config 的反模式

Next.js **没有** `next.config.js` 的 `publicRuntimeConfig`（Pages Router 有，App Router 移除了）。App Router 的做法：

- 客户端要的配置 -> `NEXT_PUBLIC_` 构建时注入
- 真正运行时可变的配置 -> 放 Server Component / Route Handler 里读 `process.env`，按需通过 API 或 Server Action 传给客户端

---

## 三、缓存失效与 ISR 部署

ISR（`revalidate` / `generateStaticParams` + `dynamicParams`）依赖**文件系统缓存**（`.next/cache`）。不同部署方式的缓存行为：

| 部署方式     | ISR 缓存           | 多实例一致性  |
| ------------ | ------------------ | ------------- |
| Vercel       | 分布式缓存，自动   | ✅ 自动一致   |
| 自托管单实例 | 本地 `.next/cache` | ✅ 单机没问题 |
| 自托管多实例 | 各实例本地缓存     | ⚠️ 不一致     |

> **多实例自托管**的坑：3 台服务器各有各的缓存，`revalidateTag` 只失效当前实例。解决方案：用 Redis 做共享缓存层（需自行集成 `cacheHandler`），或接受最终一致。

`next start` 默认用文件系统缓存。生产要自定义缓存存储（如 Redis），在 `next.config.ts` 配：

```ts
const nextConfig = {
	cacheHandler: require.resolve('./cache-handler.ts'), // 自定义缓存后端
	cacheMaxMemorySize: 0, // 禁用内存缓存，全走自定义 handler
};
```

---

## 四、静态导出（纯 SSG，无 server）

如果应用**完全静态**（无 SSR/ISR/API/动态函数），可以导出成纯 HTML/JS/CSS，放任何静态托管（Nginx、CDN、GitHub Pages）：

```ts
// next.config.ts
const nextConfig = {
	output: 'export', // 生成 out/ 目录，纯静态文件
};
```

```bash
npm run build    # 产物在 out/
```

⚠️ `output: 'export'` 限制很多：

- 不能用 SSR、ISR、Route Handlers、Server Actions、`cookies()`、`headers()`
- 所有页面必须是纯静态
- 适合纯内容站（博客、文档）

> 多数全栈应用用 `standalone`，纯内容站才用 `export`。

---

## 五、性能优化清单

### 1. 路由与组件

- ✅ 默认 Server Component，Client Component 最小化
- ✅ 用 `<Link>` 自动预取，别用 `<a>`
- ✅ 慢组件包 `<Suspense>` 流式渲染

### 2. 数据

- ✅ 首屏数据在 Server Component 取（别 `useEffect`）
- ✅ 公共数据用 `force-cache` / `revalidate`
- ✅ 单次请求内重复取数用 `cache()` 去重
- ✅ 并行取数用 `Promise.all`

### 3. 资源

- ✅ 图片用 `next/image`，首屏大图加 `priority`
- ✅ 字体用 `next/font`
- ✅ 第三方脚本用 `next/script`（带策略：`afterInteractive` / `lazyOnload`）

### 4. Bundle

- ✅ 大型库动态 `import()` 按需加载
- ✅ 检查 Client Component 没误导入服务端重依赖
- ✅ 用 `next build` 的输出看各路由 bundle 大小

### 5. 渲染

- ✅ 能静态就静态（SSG/ISR）
- ✅ 动态页面用 Streaming
- ✅ `metadata` 完善 SEO

---

## 六、常见坑与排查

### 1. Hydration Mismatch（水合不匹配）

**现象**：控制台警告 "Text content does not match server-rendered HTML"。

**原因**：服务端和客户端渲染出不同内容。常见：

- 用了 `Date.now()` / `Math.random()` / `new Date()`（每次不同）
- 用了 `typeof window !== 'undefined'` 区分环境
- 依赖 `localStorage` 渲染

**解法**：把依赖客户端环境的内容放进 `useEffect`（只在客户端执行），或用 `useEffect` + state 在水合后再渲染动态部分。

### 2. `useSearchParams` 需要 Suspense

**现象**：构建警告 "useSearchParams() should be wrapped in a suspense boundary"。

**解法**：用 `<Suspense>` 包住用了 `useSearchParams` 的组件。

### 3. Server Component 里用了 hooks

**现象**：报错 "You're using a hook but the component is a Server Component"。

**解法**：在该文件顶部加 `'use client'`，或把用了 hook 的部分拆到子 Client Component。

### 4. `params` / `searchParams` 没 await

**现象**：Next 15+ 警告 "params should be awaited"。

**解法**：`const { id } = await params`。Next 15 起它们是 Promise。

### 5. 远程图片不显示

**现象**：`next/image` 报错 hostname not configured。

**解法**：`next.config.ts` 的 `images.remotePatterns` 加该域名。

### 6. 环境变量改了不生效

**现象**：部署后改 env，`NEXT_PUBLIC_` 变量没变。

**解法**：`NEXT_PUBLIC_` 是构建时注入，要重新 build。或改用不带前缀的服务端变量 + 运行时读取。

---

## 七、`next build` 输出怎么看

构建结束会打印路由表，重点看：

```
Route (app)                              Size     First Load JS
┌ ○ /                                    1.2 kB        88 kB
├ ○ /about                               500 B         88 kB
├ ƒ /products/[id]                       2.1 kB        92 kB
└ ƒ /api/posts                           0 B            0 B
First Load JS shared by all              86 kB
```

| 符号            | 含义                        |
| --------------- | --------------------------- |
| `○`             | 静态（SSG/ prerendered）    |
| `ƒ`             | 动态（按请求渲染）          |
| `λ`             | （旧版）动态                |
| `Size`          | 该路由专属 JS               |
| `First Load JS` | 首次加载总 JS（含共享部分） |

> 目标：尽量多的 `○`（静态），`First Load JS` 控制在 100-200kB 以内。看到不该是 `ƒ` 的路由变动态了，检查是否误用了动态函数。

---

## 八、速查表

| 我想要          | 这样做                                        |
| --------------- | --------------------------------------------- |
| 最省心部署      | Vercel                                        |
| 自托管          | `build` + `start`，PM2 守护                   |
| Docker 最小镜像 | `output: 'standalone'`                        |
| 纯静态站        | `output: 'export'`                            |
| 运行时变量      | 无前缀 env，`process.env` 读                  |
| 客户端变量      | `NEXT_PUBLIC_` 前缀，构建时注入               |
| 多实例共享缓存  | 自定义 `cacheHandler` + Redis                 |
| 看 bundle 大小  | `next build` 输出表                           |
| 水合报错        | 排查 `Date`/`Math.random`/`window` 的环境差异 |

---

## 九、系列结语

恭喜你读完了！现在你应该能：

- ✅ 理解 Server/Client 组件的边界与切分
- ✅ 用文件路由组织应用，包括动态路由、路由组、并行/拦截路由
- ✅ 在 Server Component 取数，用 `fetch` 扩展和 Server Actions 处理数据
- ✅ 让 Next 自动选择渲染策略，或手动用 `generateStaticParams`/`dynamic` 控制
- ✅ 写 Route Handler 和 Middleware 处理 API 与拦截
- ✅ 用 `next/image`/`next/font`/Metadata 优化体验和 SEO
- ✅ 部署到 Vercel / 自托管 / Docker

> Next.js 的心智模型和纯 React 最大的不同就是「**组件可以跑在服务器上**」--一旦内化这点，所有 API 都是它的自然推论。继续用 `create-next-app` 起个项目，把这些概念亲手敲一遍，就真正掌握了。

去构建点什么吧！(握拳) 要上了哦！🚀
