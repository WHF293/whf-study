# 第 9 章：实战：Docker 部署一个完整网站

## 本章概述

> 学了八章，是时候打一场整仗了。本章从零开始，把一个「Vite/React 前端 + Node API + Redis + Nginx 反向代理」的完整网站用 Docker 部署上线——项目结构、每个 Dockerfile、docker-compose.yml、Nginx 配置，一直到 `docker compose up -d --build` 一条命令全部跑起来。你可以把它理解为：**像部署一个 monorepo 一样，把一整个业务一次性端上去**。

> Compose 文件参考：https://docs.docker.com/compose/compose-file/
> Compose 命令行：https://docs.docker.com/compose/reference/
> Nginx 反向代理：https://docs.nginx.com/nginx/admin-guide/web-server/reverse-proxy/

## 项目长什么样：目标架构

先明确要部署的东西。一个典型的全栈小站（比如一个「留言板」）：

```text
浏览器
  │
  ▼ http://localhost  (80 端口)
┌─────────────────────────────────────┐
│  nginx 容器                          │
│  - /           → 返回 React 静态文件  │
│  - /api/*      → 反向代理到 api 容器  │
└──────────┬──────────────┬───────────┘
           │ 静态文件来自    │ http://api:3000（服务名互访，第 8 章）
           ▼ volume        ▼
┌────────────────┐   ┌────────────────┐
│  web 构建产物    │   │  api 容器       │──▶ ┌──────────────┐
│ (一次性构建)     │   │  Node + Express │    │ redis 容器    │
└────────────────┘   └────────────────┘    │ 存留言、计数    │
                                           └──────────────┘
```

设计决策先说清楚，每一条都对应前面某一章的知识：

- **前端是纯静态产物**：Vite build 出来的就是一堆 html/js/css，由 Nginx 直接托管，不需要一个「Node 前端服务器」（第 3 章多阶段构建的思路，第 6 章 `nginx:alpine` 直接用）。
- **`/api` 由 Nginx 反代到 api 容器**：浏览器只认识一个域名一个端口，跨域问题在网关层消灭（第 8 章服务名 DNS）。
- **Redis 数据挂卷**：容器删了留言还在（第 4 章数据卷）。
- **一条命令起全家桶**：第 5 章 Compose。

## 完整目录树

```text
message-board/
├── docker-compose.yml          # 总指挥：定义 4 个服务怎么跑
├── web/                        # 前端：Vite + React
│   ├── Dockerfile              # 多阶段构建：node 阶段 build，nginx 阶段托管
│   ├── .dockerignore
│   ├── package.json
│   ├── vite.config.ts
│   ├── index.html
│   └── src/
│       ├── main.tsx
│       └── App.tsx             # 留言板 UI，请求 /api/messages
├── api/                        # 后端：Node + Express + Redis
│   ├── Dockerfile
│   ├── .dockerignore
│   ├── package.json
│   └── src/
│       └── index.js            # Express 服务，读写 Redis
└── nginx/
    └── nginx.conf              # 反代 + 静态托管配置（挂载进容器，不重打镜像）
```

对照 monorepo 的心智模型：根目录的 `docker-compose.yml` 就是 workspace 的根 `package.json`（声明有哪些子包、它们怎么协作）；`web`、`api`、`nginx` 是三个子包，各自有「自己的构建方式」（Dockerfile）。

## 各服务的 Dockerfile 与代码

### web：前端（多阶段构建）

```dockerfile
# web/Dockerfile

# ---------- 阶段 1：构建（第 6 章多阶段构建）----------
FROM node:20-alpine AS builder
WORKDIR /app

# 先拷 package 文件再装依赖 —— 吃满层缓存
COPY package.json package-lock.json ./
RUN npm ci

# 再拷源码构建
COPY . .
RUN npm run build
# 此刻 /app/dist 里就是纯静态文件了

# ---------- 阶段 2：托管 ----------
FROM nginx:alpine
# 构建产物拷到 Nginx 默认站点目录
COPY --from=builder /app/dist /usr/share/nginx/html
# 自定义配置下一节挂载，这里不 COPY，改起来更灵活
EXPOSE 80
```

前端代码里请求接口的关键点——**不写域名，只写相对路径**，让 Nginx 帮你把 `/api` 转发出去：

```ts
// web/src/App.tsx（节选）
import { useEffect, useState } from 'react';

interface Message {
  id: string;
  content: string;
}

export default function App() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');

  const refresh = () => {
    // 关键：相对路径 /api/*，而不是 http://localhost:3000
    // 同源请求由 Nginx 反代转发，天然没有跨域问题
    fetch('/api/messages')
      .then((res) => res.json())
      .then(setMessages);
  };

  useEffect(refresh, []);

  const submit = async () => {
    await fetch('/api/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: input }),
    });
    setInput('');
    refresh();
  };

  return (
    <div>
      <h1>留言板</h1>
      <input value={input} onChange={(e) => setInput(e.target.value)} />
      <button onClick={submit}>留言</button>
      <ul>
        {messages.map((m) => (
          <li key={m.id}>{m.content}</li>
        ))}
      </ul>
    </div>
  );
}
```

```text
# web/.dockerignore
node_modules
dist
```

### api：后端（Express + Redis）

```dockerfile
# api/Dockerfile
FROM node:20-alpine

WORKDIR /app

# 生产依赖才装（第 6 章优化）
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY . .

# 容器内监听端口要用 0.0.0.0，不能用 127.0.0.1
# 否则容器网络里其他容器（nginx）根本连不进来 —— 第 8 章的坑
CMD ["node", "src/index.js"]
```

```js
// api/src/index.js
const express = require('express');
const { createClient } = require('redis');

const app = express();
app.use(express.json());

// 第 8 章核心知识：
// 1. 连接地址用服务名 redis，不是 localhost
// 2. 端口用容器内端口 6379，不是宿主机映射端口
const client = createClient({ url: 'redis://redis:6379' });

// 启动时序：redis 可能还没就绪，带上重试（第 8 章排查 4）
async function connectRedis(retries = 5) {
  for (let i = 0; i < retries; i++) {
    try {
      await client.connect();
      return;
    } catch (e) {
      console.error(`Redis 连接失败，重试 ${i + 1}/${retries}`, e.message);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  process.exit(1);
}

app.get('/api/messages', async (_req, res) => {
  const list = await client.lRange('messages', 0, -1);
  res.json(list.map((content, i) => ({ id: String(i), content })));
});

app.post('/api/messages', async (req, res) => {
  const { content } = req.body;
  if (!content?.trim()) {
    return res.status(400).json({ error: '内容不能为空' });
  }
  await client.rPush('messages', content.trim());
  res.status(201).json({ ok: true });
});

// 监听 0.0.0.0，让容器网络里的 nginx 能访问到
const PORT = 3000;
connectRedis().then(() => {
  app.listen(PORT, '0.0.0.0', () => console.log(`API ready on :${PORT}`));
});
```

```text
# api/.dockerignore
node_modules
```

### nginx：反向代理配置（挂载而非打进镜像）

```nginx
# nginx/nginx.conf

server {
    listen 80;

    # ---------- 前端静态文件 ----------
    root /usr/share/nginx/html;
    index index.html;

    # SPA 路由：刷新 /detail/123 时不要 404，回退到 index.html
    location / {
        try_files $uri $uri/ /index.html;
    }

    # ---------- API 反向代理 ----------
    location /api/ {
        # 关键：这里写的是 Compose 服务名 api，第 8 章的 DNS 解析
        # Nginx 自己也是个容器，和 api 在同一个网络里
        proxy_pass http://api:3000;

        # 转发必要的请求头，后端才能拿到真实信息
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }

    # 静态资源缓存：带 hash 的文件名可以长缓存
    location ~* \.(js|css|png|jpg|svg|woff2)$ {
        expires 30d;
        add_header Cache-Control "public, immutable";
    }

    # 开 gzip，js 体积直接砍半
    gzip on;
    gzip_types text/css application/javascript application/json image/svg+xml;
}
```

**为什么用挂载而不是 `COPY nginx.conf` 进镜像？** 改反代规则是很高频的操作（加个路由、调个缓存策略），挂载的话改完 `docker restart` 即生效，不用重新 build 镜像——类比开发时用 `vite.config.ts` 热更新，而不是把配置编译进产物。这个取舍逻辑和第 4 章「配置文件挂载」完全一致。

Nginx 本身不用写 Dockerfile，直接用官方镜像，见下面的 Compose 文件。

## docker-compose.yml：总指挥

```yaml
# docker-compose.yml
services:

  # ---------- 前端静态站点 ----------
  web:
    build: ./web
    # 注意：web 容器只是「构建并托管静态文件」的生产者
    # 不需要对外发布端口 —— 外部流量统一从 nginx 进来
    restart: unless-stopped

  # ---------- 后端 API ----------
  api:
    build: ./api
    environment:
      - REDIS_URL=redis://redis:6379   # 连接串外置成环境变量，别写死在代码里
    depends_on:
      redis:
        condition: service_healthy     # 等 Redis 真正就绪再启动（第 8 章）
    restart: unless-stopped

  # ---------- Redis ----------
  redis:
    image: redis:7-alpine
    volumes:
      - redis-data:/data               # 数据持久化：容器删了留言还在（第 4 章）
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 3s
      timeout: 3s
      retries: 5
    restart: unless-stopped

  # ---------- Nginx 网关 ----------
  nginx:
    image: nginx:alpine
    ports:
      - "80:80"                        # 全站唯一对外端口
    volumes:
      - ./nginx/nginx.conf:/etc/nginx/conf.d/default.conf:ro   # 配置挂载，ro = 只读更安全
      - web-dist:/usr/share/nginx/html:ro                       # 前端产物（见下方说明）
    depends_on:
      - web
      - api
    restart: unless-stopped

volumes:
  redis-data:
  web-dist:

# 说明：前端产物如何到 nginx 手里？
# web 容器构建后，静态文件在它内部的 /usr/share/nginx/html
# 用共享卷 web-dist 把两个目录接起来（方案见下方「两种产物交接方案」）
```

**注意上面这个 yml 还差一环**：`web-dist` 卷怎么被 web 容器填充？在 `web` 服务补上：

```yaml
  web:
    build: ./web
    volumes:
      - web-dist:/usr/share/nginx/html   # 把自己的静态目录同步进共享卷
```

### 两种前端产物交接方案

| 方案 | 做法 | 适合 |
| ---- | ---- | ---- |
| **共享卷**（本例） | web 容器把自己 `html` 目录挂到 `web-dist` 卷，nginx 也挂同一个卷 | 想保持「改前端 → 重新 build → nginx 立即拿到新文件」的联动 |
| **直接打进 nginx 镜像** | 不要 web 服务，写一个多阶段 Dockerfile：builder 构建 + `COPY --from=builder` 进 nginx，`proxy.conf` 也一起 COPY | 更简单、更「一次成型」，前端不常改的首选 |

个人项目推荐**方案二**（更少的活动部件），团队协作、前端频繁发版时方案一更灵活。本章示例用方案一，是为了把「多容器协作」的完整图景展示出来。

## 从零到上线：全流程

万事俱备，走一遍完整流程。

### 1. 启动

```bash
# 在项目根目录（docker-compose.yml 所在处）
docker compose up -d --build
```

这条命令依次做了：

```text
1. 解析 docker-compose.yml，创建网络 message-board_default
2. build web 和 api 的镜像（有缓存则复用）
3. 拉取 redis:7-alpine、nginx:alpine（本地有则跳过）
4. 创建卷 redis-data、web-dist
5. 按依赖顺序启动：redis（等健康检查）→ api → web → nginx
6. -d 后台运行，--build 强制重新构建镜像
```

### 2. 验证

```bash
# 看四个容器是否都是 Up / healthy
docker compose ps
# NAME                  STATUS
# message-board-redis   Up 10 seconds (healthy)
# message-board-api     Up 6 seconds
# message-board-web     Up 6 seconds
# message-board-nginx   Up 5 seconds

# 看日志（出问题时第一反应）
docker compose logs -f api

# 冒烟测试：直接打 API（走 nginx 反代）
curl http://localhost/api/messages
# []

# 浏览器打开 http://localhost —— 留言板页面出来了
```

### 3. 日常迭代

```bash
# 改了前端代码
docker compose up -d --build web

# 改了后端代码
docker compose up -d --build api

# 只改了 nginx.conf（挂载的，不用 build）
docker compose restart nginx

# 看实时日志 / 进容器排查
docker compose logs -f nginx
docker compose exec api sh
```

### 4. 下线与清理

```bash
docker compose down            # 停止并删除容器和网络（redis-data 卷保留）
docker compose down -v         # 连卷一起删 —— 留言数据会消失，慎用
```

### 5. 部署到真实服务器

本地跑通后，上服务器只需要：

```bash
# 服务器上（假设装好了 Docker）
git clone https://github.com/you/message-board.git
cd message-board
docker compose up -d --build
```

**这就是 Docker 的终极价值**：你在本地验证过的整套系统，在服务器上逐字逐句地以同样方式跑起来。没有「装 Node、装 Nginx、配 Redis」的手工流程，没有「在我机器上是好的」。要更新，`git pull && docker compose up -d --build` 即可。

## 上线前 checklist

部署前逐项打勾，覆盖了本系列踩过的所有坑：

- [ ] **`.dockerignore` 每个含 Dockerfile 的目录都有**——否则 `COPY . .` 会把 node_modules、.git 打进镜像，构建又慢又大（第 6 章）
- [ ] **Dockerfile 里依赖文件先 COPY 再 COPY 源码**——吃满层缓存，改一行代码不用重装依赖（第 3 章）
- [ ] **服务监听 `0.0.0.0` 而不是 `127.0.0.1`**——后者会导致容器间互访被拒（第 8 章）
- [ ] **容器间连接用服务名，配置走环境变量**——`REDIS_URL` 这类不要写死在代码里（第 5、8 章）
- [ ] **`depends_on` 配了 `condition: service_healthy`，或有应用层重试**——应对启动时序（第 8 章）
- [ ] **数据全部挂卷**——数据库数据、上传文件，`docker compose down` 之后必须还能回来（第 4 章）
- [ ] **纯内部服务没有发布 `ports`**——Redis 不写 ports，不暴露给外网（第 8 章）
- [ ] **对外只留一个入口（nginx 的 80/443）**——减少攻击面，也统一了跨域策略
- [ ] **SPA 配了 `try_files ... /index.html`**——否则刷新子路由 404
- [ ] **`restart: unless-stopped` 每个服务都写了**——服务器重启后全家自动拉起
- [ ] **`docker compose down -v` 之前先确认**——它连数据卷一起删
- [ ] **镜像用了具体版本号**——`redis:7-alpine` 而不是 `redis:latest`，避免某天 major 升级把线上打挂（第 7 章）

## 常见陷阱与最佳实践

- **前端代码里写死了 API 地址**（如 `http://localhost:3000`）：一上服务器立刻翻车。永远用相对路径 + Nginx 反代，让「域名/端口」这件事只在网关层存在一次。
- **改了 nginx.conf 却 `docker compose up --build`**：配置是挂载的，build 不会碰它，`docker compose restart nginx` 才对。反过来，改了 Dockerfile 里的东西必须 `--build`，否则跑的还是旧镜像。
- **`up -d` 之后不看 `docker compose ps` 就宣布上线成功**：容器「启动」不等于「健康」，api 可能在无限重启。`ps` 看 STATUS、`logs` 看输出，两眼确认。
- **数据卷和镜像混淆**：`down` 不删卷，但 `down -v` 删；上线环境永远想清楚这份数据丢了要不要紧。
- **在服务器上裸跑 `docker compose` 前没先本地完整跑通**：Compose 的价值就是「本地即预发」，把踩坑留在本地。
- **忘记 `--build`**：`docker compose up -d` 不会重新构建改过的代码，你以为部署了新版本，其实跑的还是旧的。上线固定用 `up -d --build`。
- **健康检查超时给太短**：冷启动慢的服务（首次初始化数据库）配 `start_period`，别让它刚出生就被判死刑。

## 速查表

| 命令 / 配置 | 作用 | 类比 |
| ----------- | ---- | ---- |
| `docker compose up -d --build` | 构建并启动全家桶 | `pnpm install && pnpm build && pnpm start` 一键串起来 |
| `docker compose ps` | 查看本项目容器状态 | `npm run` 中的进程列表 |
| `docker compose logs -f <服务>` | 追某服务日志 | `tail -f` 子包的输出 |
| `docker compose exec <服务> sh` | 进容器排查 | `cd packages/xxx && npm run dev` |
| `docker compose restart <服务>` | 重启某服务（不改镜像） | 重跑某个 script |
| `docker compose up -d --build <服务>` | 只重建某服务 | 只 build 某个子包 |
| `docker compose down` | 下线（保留卷） | 停 dev server |
| `docker compose down -v` | 下线且删卷 | 连缓存一起清，慎用 |
| `proxy_pass http://api:3000` | Nginx 反代到服务名 | 子包间 import |
| `try_files $uri /index.html` | SPA 路由回退 | 前端路由的 history 兜底 |
| `restart: unless-stopped` | 开机自启/崩溃自拉 | PM2 的 autorestart |
| `depends_on` + `healthcheck` | 就绪依赖 | postinstall 前置保证 |

## 小结

恭喜！你从零搭起了一个四容器协作的完整网站：前端 Vite/React 多阶段构建成静态产物、Node API 通过服务名连 Redis、Nginx 统一入口做反代和 SPA 兜底，`docker compose up -d --build` 一条命令完成部署，服务器上 `git pull` + 同一条命令完成更新。回头看第一章那个「在我机器上是好的呀」的问题——现在你的回答是「在我的容器里是好的，在你的容器里也一样」。

这个系列到这里就完结了。回顾一下走过的路：概念（第 1 章）→ 命令（第 2 章）→ Dockerfile（第 3 章）→ 端口与卷（第 4 章）→ Compose（第 5 章）→ 镜像优化（第 6 章）→ 常用软件（第 7 章）→ 网络（第 8 章）→ 综合实战（本章）。这套知识足够你部署和维护任何个人项目级的全栈应用。

本系列完结，推荐继续阅读：本章只用了 Nginx 最基础的反代能力，如果想系统掌握这个「容器世界的门卫」—— location 匹配规则、gzip/brotli、HTTPS 证书、跨域头处理——请移步 [Nginx 学习笔记](../nginx-notes/00-目录索引.md)。
