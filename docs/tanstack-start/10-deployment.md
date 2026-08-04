# 10 - 部署与生产

> 目标：搞懂 TanStack Start 基于 Nitro 的多平台部署、环境变量、缓存策略、性能优化与常见坑
> 对照 Next.js：TanStack Start 不锁定 Vercel，部署更灵活；但没有 ISR，靠客户端缓存 + CDN

---

## 一、基于 Nitro 的多平台部署（核心优势）

TanStack Start 的服务端基于 **Nitro**（来自 unjs 生态，Nuxt 也用它）。Nitro 的最大本事：**一套代码，多平台部署**，通过 `preset` 切换目标。

| 部署目标                 | preset                                   | 说明              |
| ------------------------ | ---------------------------------------- | ----------------- |
| Node 服务器              | `node-server`（默认）                    | 标准 Node，自托管 |
| Vercel                   | `vercel`                                 | Vercel 平台       |
| Cloudflare Workers/Pages | `cloudflare-pages` / `cloudflare-module` | Edge 运行时       |
| Deno                     | `deno`                                   | Deno Deploy       |
| Bun                      | `bun`                                    | Bun 运行时        |
| Netlify                  | `netlify`                                | Netlify 平台      |
| 静态导出                 | `static`                                 | 纯静态（有限制）  |

> 对比 Next.js：Next 也支持多平台，但**很多高级特性（ISR、图片优化）在非 Vercel 平台要自己搞定或不可用**。TanStack Start 基于 Nitro，各平台能力更一致。这是它「不锁定 Vercel」的核心。

---

## 二、构建与启动

```bash
npm run build      # vinxi build，产出 .output/
npm run start      # 跑 .output/ 里的生产 server
```

### 产物结构

```
.output/
├── server/
│   └── index.mjs    # 生产 server 入口（Node preset 下）
├── public/          # 静态资源
└── ...
```

`node .output/server/index.mjs` 即可启动（默认 3000 端口）。

### 指定 preset

通过环境变量或配置指定部署目标：

```bash
NITRO_PRESET=cloudflare-pages npm run build
# 或在 app.config.ts 里配
```

> 不同 preset 产出不同结构的文件，适配对应平台。比如 Cloudflare 产出 Workers 兼容的 bundle。

---

## 三、三种部署方式

### 1. Node 自托管（最通用）

```bash
npm run build
node .output/server/index.mjs
```

用 PM2 / systemd 守护：

```bash
pm2 start .output/server/index.mjs --name my-app
```

环境变量用 `process.env` 注入（运行时读取，适合换环境不重新 build）。

### 2. Vercel

```bash
# 设 preset（或在 Vercel 仪表盘配）
NITRO_PRESET=vercel npm run build
# 或直接连 Git 仓库，Vercel 自动识别
```

Vercel 上能享受 Edge 网络、自动 HTTPS。

### 3. Docker

```dockerfile
FROM node:20-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/.output ./.output
EXPOSE 3000
CMD ["node", ".output/server/index.mjs"]
```

> 对比 Next.js：Next 的 standalone 产物需要手动拷 `.next/static` 和 `public/`。TanStack 的 `.output/` 自包含，Docker 更简单。

---

## 四、环境变量：构建时 vs 运行时

和 Vite 规则一致（第 02 篇详讲）：

| 变量类型   | 前缀    | 读取方式                   | 何时注入           |
| ---------- | ------- | -------------------------- | ------------------ |
| 服务端变量 | 无前缀  | `process.env.XXX`          | **运行时**（可变） |
| 客户端变量 | `VITE_` | `import.meta.env.VITE_XXX` | **构建时**（内联） |

```bash
# .env
DATABASE_URL=...           # 服务端，运行时读，容器换 env 就能改
VITE_API_URL=...           # 客户端，构建时固化，改了要重新 build
```

### 容器化注意

```
VITE_XXX  -> 打进镜像 JS，换环境要重新 build 镜像
XXX（服务端）-> docker run -e XXX=... 运行时注入即可
```

> 和 Next.js 的 `NEXT_PUBLIC_` 一样的坑：客户端变量是构建时固化的。但前缀和读取方式不同（`VITE_` + `import.meta.env` vs `NEXT_PUBLIC_` + `process.env`）。

---

## 五、缓存策略：没有 ISR，怎么办？

TanStack Start **没有 ISR**（第 07 篇讲过）。要达到「不用每次都取数」的效果，组合用：

### 1. 客户端缓存（TanStack Query）

```tsx
export const Route = createFileRoute('/posts/$postId')({
	loader: async ({ params }) => fetchPost(params.postId),
	staleTime: 60_000, // 1 分钟内复用，不重新加载
});
```

客户端导航时，`staleTime` 内直接用缓存，不显示 loading、不调 Server Function。

### 2. CDN 缓存（部署平台）

给响应设 `Cache-Control`，让 CDN 缓存：

```tsx
// Server Route 里
GET: async () => {
	const data = await fetchData();
	return Response.json(data, {
		headers: { 'Cache-Control': 's-maxage=60, stale-while-revalidate' },
	});
};
```

### 3. Server Function 缓存（进阶）

Server Function 内部可用 Nitro 的缓存 API 缓存结果（参考官方文档 `cachedFunction` 等）。

### 对照 Next.js

|            | Next.js                      | TanStack Start                  |
| ---------- | ---------------------------- | ------------------------------- |
| 静态生成   | SSG                          | ❌                              |
| 增量静态   | ISR（`revalidate`）          | ❌                              |
| 服务端缓存 | Data Cache + `revalidateTag` | Nitro 缓存（手动）              |
| 客户端缓存 | （较弱）                     | **TanStack Query**（强）        |
| 按需失效   | `revalidatePath/Tag`         | `queryClient.invalidateQueries` |

> Next.js 在「服务端静态化」上更强（SSG/ISR 适合内容站）；TanStack 在「客户端缓存」上更强（TanStack Query 适合动态应用）。选型时这是关键考量。

---

## 六、性能优化清单

### 1. 路由与数据

- ✅ 用 `loader` 预取首屏数据（SSR 直出）
- ✅ 设合理的 `staleTime`，避免重复取数
- ✅ 慢数据用 `<Suspense>` 流式渲染
- ✅ 用 `ensureQueryData` 预取下一页数据

### 2. Bundle

- ✅ 大型库动态 `import()` 按需加载
- ✅ 用 Vite 的 `build.rollupOptions` 做手动分块
- ✅ 注意：所有组件都会进客户端 bundle（无 RSC），更要控制依赖体积

### 3. 资源

- ✅ 字体用 `@fontsource` 自托管 + `font-display: swap`
- ✅ 图片用 unpic 或 CDN 优化
- ✅ 静态资源走 CDN

### 4. 部署

- ✅ 选离用户近的 preset（Cloudflare Workers 全球 Edge）
- ✅ 给静态资源设长缓存 + 内容哈希
- ✅ 启用 HTTP/2 / Brotli

---

## 七、常见坑

### 1. hydration mismatch

所有组件都 hydrate，注意 `Date`/`Math.random`/`window` 的服务端/客户端差异。动态内容放 `useEffect`。（第 07 篇详讲）

### 2. `VITE_` 变量改了不生效

客户端变量是构建时内联，改 env 要重新 build。或改用服务端变量 + `process.env`。

### 3. Server Function 进了客户端 bundle

确认 Server Function 用 `createServerFn` 定义，且没有在客户端模块顶层直接执行。框架会 tree-shake 掉实现，只保留 RPC 调用桩。

### 4. `routeTree.gen.ts` 类型不更新

新增路由后类型没刷新？重启 dev server 让 Vite 插件重新生成。别手改这个文件。

### 5. Cloudflare Workers 下用了 Node API

Edge preset 不支持完整 Node API（如 `fs`）。需要 Node API 的逻辑放 Server Function（Node preset）或改用 Edge 兼容 API。选 preset 时注意运行时差异。

### 6. 没有 ISR 导致内容站性能差

纯内容站（博客/文档）用 TanStack Start 没有 SSG 优势，每次首访都 SSR。考虑：用 CDN 缓存 SSR 响应，或这类站点用 Next.js/Astro 更合适。

---

## 八、`build` 输出怎么看

```bash
npm run build
```

Vite 会输出各 chunk 大小：

```
Output  dist/client/...
  .output/public/...
  ✓ built in 3.2s
Output  dist/server/...
  .output/server/index.mjs
  ✓ built in 1.1s
```

关注：

- **client** 产物大小（所有组件都进，要控制）
- 大依赖是否该动态 import
- 是否有意外打进 client 的服务端代码

---

## 九、速查表

| 我想要          | 这样做                                    |
| --------------- | ----------------------------------------- |
| Node 自托管     | `build` + `node .output/server/index.mjs` |
| 部署 Cloudflare | `NITRO_PRESET=cloudflare-pages build`     |
| Docker          | 拷 `.output/` 运行                        |
| 运行时变量      | `process.env`（服务端）                   |
| 客户端变量      | `VITE_` + `import.meta.env`（构建时）     |
| 缓存数据        | `staleTime` / TanStack Query / CDN        |
| 刷新数据        | `queryClient.invalidateQueries`           |
| 看产物大小      | `build` 输出                              |

---

## 十、系列结语（兼与 Next.js 总对照）

恭喜读完！现在你应该能：

- ✅ 理解 TanStack Start「无 RSC + Server Functions」的全栈模型
- ✅ 用类型安全的 TanStack Router 组织路由（`$param`、`validateSearch`、`<Link to>`）
- ✅ 用 `loader` 预取数据、`useLoaderData` 类型安全地消费
- ✅ 写 `createServerFn`（validator + middleware + handler）处理服务端逻辑
- ✅ 用 `createIsomorphicFn` 区分服务端/客户端代码
- ✅ 写 Server Routes 暴露 API、用 `beforeLoad` 做路由鉴权
- ✅ 基于 Nitro 部署到任意平台

### TanStack Start vs Next.js：何时选谁

**选 TanStack Start**：重类型安全、用 TanStack Query 生态、不想学 RSC、要部署多平台（尤其 Edge）、动态应用为主。

**选 Next.js**：要 RSC 的 bundle 优势、需要 SSG/ISR、要 `next/image`/`next/font`、内容站、生态成熟度优先。

> 两者不是对立，而是两种全栈 React 哲学：**Next = RSC + 服务端缓存**，**TanStack = 类型安全 + 客户端缓存**。理解两套模型，你就掌握了当代全栈 React 的全貌。

去构建点什么吧！(握拳) 要上了哦！🚀
