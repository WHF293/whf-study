# 第 8 章：实战：网站接入 Redis 完整流程

## 本章概述

> 前七章攒齐了所有零件：会起容器（第 1 章 + Docker 系列）、懂命令（第 2~3 章）、会连接（第 4 章）、会缓存（第 5 章）、会会话/点赞/排行榜（第 6 章）、懂持久化与安全配置（第 7 章）。这一章把它们组装成一辆完整的车——从一个没有 Redis 的 Node 全栈小项目出发，走完「docker-compose 起 Redis → 封装客户端 → 加缓存 → 加 Session → 加排行榜 → 上线检查」全流程。这也是本系列的最后一章，做完这个，你的项目就具备了「生产级」的 Redis 使用姿势。

> 官网：https://redis.io/docs/latest/
> ioredis 文档：https://github.com/redis/ioredis
> Docker Compose 文档：https://docs.docker.com/compose/

## 项目背景与最终架构

假设你有一个博客小站（Node + Express + 任意数据库），现状与目标：

```text
改造前：
浏览器 ──→ Express ──→ 数据库（每次都查，慢）

改造后：
                        ┌──────────────┐
浏览器 ──→ Express ──→  │ Redis 容器    │ ← 缓存 / Session / 点赞 / 排行榜
                        │ (密码+持久化) │
                        └──────────────┘
                        ┌──────────────┐
                        │  数据库       │ ← 只在缓存 miss 时被访问
                        └──────────────┘
```

改造后的目录结构：

```text
my-blog/
├── docker-compose.yml        # 本回主角：一键拉起 Redis
├── redis/
│   └── redis.conf            # 第 7 章的配置模板
├── .env                      # REDIS_PASSWORD 等敏感信息（gitignore！）
├── .env.example              # 给队友看的模板
└── src/
    ├── config/redis.ts       # TypeScript 单例客户端（本回核心）
    ├── utils/cache.ts        # Cache-Aside 封装（第 5 章）
    ├── middleware/auth.ts    # Session 鉴权中间件（第 6 章）
    └── app.ts                # 组装一切
```

## 第一步：docker-compose 起一个生产级的 Redis

### 编写 redis.conf

把第 7 章的推荐配置直接拿来用：

```bash
# my-blog/redis/redis.conf
bind 0.0.0.0                  # 注意：容器内要监听 0.0.0.0 才能被宿主机/其他容器访问
                              # 安全由「不映射到公网端口 + 密码」保证，而不是靠容器内 bind
protected-mode yes
port 6379

requirepass YourStrongPassword123   # 生产换成随机强密码，且放 .env 引用（见下）

# ── 持久化 ──
dir /data
save 3600 1
appendonly yes
appendfsync everysec

# ── 内存 ──
maxmemory 256mb
maxmemory-policy allkeys-lru

loglevel notice
```

**容器内 `bind 0.0.0.0` 的说明**（这是新手最常见的困惑）：容器有自己的网络命名空间，容器内监听 `0.0.0.0` 只表示「容器内所有网卡」，真正的暴露面由 compose 的 `ports` 映射决定。本机开发映射 `127.0.0.1:6379:6379`，外网根本摸不到。

### 编写 docker-compose.yml

```yaml
# my-blog/docker-compose.yml
services:
  redis:
    image: redis:7
    container_name: my-blog-redis
    restart: unless-stopped          # 宿主机重启后自动拉起（生产必备）
    command: ["redis-server", "/etc/redis/redis.conf"]
    ports:
      # 只绑本机回环！写成 "6379:6379" 会监听 0.0.0.0，云服务器上等于裸奔
      - "127.0.0.1:6379:6379"
    volumes:
      - ./redis/redis.conf:/etc/redis/redis.conf   # 配置挂进去
      - ./redis/data:/data                          # 数据挂出来（持久化）
    healthcheck:                     # 健康检查：PING 得通才算活着
      test: ["CMD", "redis-cli", "-a", "YourStrongPassword123", "ping"]
      interval: 10s
      timeout: 3s
      retries: 3
    # 内存上限兜底，防止容器吃光宿主机内存
    deploy:
      resources:
        limits:
          memory: 512M
```

### 启动与验证

```bash
cd my-blog
docker compose up -d

# 验证 1：容器健康
docker compose ps
# NAME               STATUS
# my-blog-redis      Up 20 seconds (healthy)

# 验证 2：密码生效
docker exec my-blog-redis redis-cli ping
# (error) NOAUTH Authentication required. —— 没密码连不上，安全生效

# 验证 3：带密码写入 + 持久化文件落盘
docker exec my-blog-redis redis-cli -a YourStrongPassword123 SET check "ok"
ls ./redis/data
# appendonlydir/  dump.rdb —— 数据在宿主机上了

# 验证 4：重启不丢数据
docker compose restart
docker exec my-blog-redis redis-cli -a YourStrongPassword123 GET check
# "ok"
```

四步全过，你的 Redis 就达到了「删容器不丢数据、外网连不上、没密码进不来」的生产级基线。

### 密码进 .env（不硬编码）

compose 支持环境变量插值，把密码挪到 `.env`：

```yaml
    # docker-compose.yml 里改为
    command: ["redis-server", "/etc/redis/redis.conf", "--requirepass", "${REDIS_PASSWORD}"]
    healthcheck:
      test: ["CMD-SHELL", "redis-cli -a $$REDIS_PASSWORD ping || exit 1"]
```

```bash
# .env（gitignore 掉！）
REDIS_PASSWORD=YourStrongPassword123

# .env.example（提交到 git，给队友看格式）
REDIS_PASSWORD=change-me
```

```bash
# .gitignore 里确保有
.env
redis/data/
```

## 第二步：封装 Redis 客户端模块（TypeScript 单例）

### 为什么是单例

如果不封装，每个文件各自 `new Redis()`，一个 Node 进程会开几十条连接（ioredis 每个实例是一条独立连接池）——连接数暴涨，Redis 的 `maxclients` 被打满。类比前端：你不会在每个组件里 `axios.create()` 一个新实例，而是导出一个全局配置好的实例。

```ts
// src/config/redis.ts —— 全项目唯一出口
import Redis from 'ioredis';
import { redisConfig } from './env';

// ─── 单例：模块级变量 ───
// Node 的模块缓存（类比浏览器的 ES Module 缓存）保证这个文件只执行一次，
// 所以 globalThis 上最多只有一个实例，即使热重载多次 require 也不会重复建连
const globalForRedis = globalThis as unknown as { redis?: Redis };

export const redis =
  globalForRedis.redis ??
  new Redis({
    host: process.env.REDIS_HOST ?? '127.0.0.1',
    port: Number(process.env.REDIS_PORT ?? 6379),
    password: process.env.REDIS_PASSWORD,
    keyPrefix: 'blog:',        // 统一业务前缀（第 3 章命名规范）
    maxRetriesPerRequest: 3,   // 命令失败重试上限，防止故障时请求堆积
    enableOfflineQueue: true,  // 断线期间命令排队，重连后补发（默认行为，显式写出来提醒自己）
    lazyConnect: false,        // 立即建连（默认）
    retryStrategy(times) {
      // 断线重连策略：间隔随次数增大，封顶 3 秒
      return Math.min(times * 100, 3000);
    },
  });

// 开发模式下把实例挂到 globalThis，防止 next dev / nodemon 热重载反复创建连接
if (process.env.NODE_ENV !== 'production') globalForRedis.redis = redis;

// ─── 连接事件监听：出问题第一时间看到日志 ───
redis.on('connect', () => console.log('[redis] connected'));
redis.on('error', (err) => console.error('[redis] error:', err.message));
redis.on('reconnecting', (delay) =>
  console.warn(`[redis] reconnecting in ${delay}ms...`)
);

// ─── 优雅退出：进程结束时关连接，不留悬挂 ───
process.on('SIGINT', async () => {
  await redis.quit();
  process.exit(0);
});

export default redis;
```

**globalThis 技巧解释**：Next.js dev、nodemon 这类热重载工具会重新加载模块，模块缓存失效，模块级 `new Redis()` 会重复执行导致连接堆积。挂到 `globalThis`（全局对象，热重载不重建它）就永远只有一个实例。这正是 Prisma 官方客户端的同款做法，你可能在 Next.js 项目里见过。

### 顺手封装 Cache-Aside 工具（第 5 章的 TS 版）

```ts
// src/utils/cache.ts
import { redis } from '../config/redis';

/** TTL 加随机抖动，防缓存雪崩 */
export const ttlWithJitter = (base: number, jitter = 0.2): number =>
  Math.floor(base + base * jitter * Math.random());

/**
 * Cache-Aside：先查缓存，miss 则执行 queryFn 并回写
 * 空结果也短暂缓存（防穿透），见第 5 章
 */
export async function cached<T>(
  key: string,
  queryFn: () => Promise<T>,
  ttl = 300
): Promise<{ data: T | null; hit: boolean }> {
  const raw = await redis.get(key);
  if (raw !== null) {
    return { data: JSON.parse(raw) as T | null, hit: true };
  }

  const data = await queryFn();
  await redis.set(
    key,
    JSON.stringify(data ?? null),
    'EX',
    data === null ? 30 : ttlWithJitter(ttl) // 空值短缓存 30s
  );
  return { data, hit: false };
}

/** 写操作后删缓存（先库后删，见第 5 章） */
export async function invalidate(...keys: string[]) {
  if (keys.length > 0) await redis.del(...keys);
}
```

## 第三步：给接口加缓存

以热门文章接口为例，改造前后对比：

```ts
// src/routes/posts.ts —— 改造前：每个请求都查库
import { Router } from 'express';
import { queryHotPostsFromDB } from '../db';

export const postsRouter = Router();

postsRouter.get('/hot', async (req, res) => {
  const data = await queryHotPostsFromDB(); // ~800ms，每个请求都来一遍
  res.json(data);
});

// ─────────────────────────────────────────────

// src/routes/posts.ts —— 改造后：三行接入缓存
import { Router } from 'express';
import { queryHotPostsFromDB, updatePostInDB } from '../db';
import { cached, invalidate } from '../utils/cache';

export const postsRouter = Router();

// 读：走 Cache-Aside
postsRouter.get('/hot', async (req, res) => {
  const { data, hit } = await cached('hot:posts', queryHotPostsFromDB, 300);
  res.json({ ...data, source: hit ? 'cache' : 'db' });
});

// 写：先改库，再删缓存（下次读自动重建）
postsRouter.put('/:id', async (req, res) => {
  await updatePostInDB(req.params.id, req.body);
  await invalidate(`post:${req.params.id}`, 'hot:posts');
  res.json({ msg: 'updated' });
});
```

验证：

```bash
curl http://localhost:3000/api/posts/hot
# {"list":[...],"source":"db"}        ← 第一次：查库

curl http://localhost:3000/api/posts/hot
# {"list":[...],"source":"cache"}     ← 第二次：3ms，来自缓存
```

## 第四步：给登录加 Session

```ts
// src/routes/auth.ts —— 第 6 章代码的 TS 化
import { Router } from 'express';
import crypto from 'crypto';
import { redis } from '../config/redis';

export const authRouter = Router();

const SESSION_TTL = 7 * 24 * 3600; // 7 天，单位秒

interface SessionUser {
  id: number;
  nickname: string;
}

authRouter.post('/login', async (req, res) => {
  const user = await verifyUser(req.body.username, req.body.password); // 查库 + bcrypt
  if (!user) return res.status(401).json({ msg: '用户名或密码错误' });

  const sessionId = crypto.randomUUID();
  const sessionUser: SessionUser = { id: user.id, nickname: user.nickname };
  // 最小必要信息，绝不存密码
  await redis.set(
    `session:${sessionId}`,
    JSON.stringify(sessionUser),
    'EX',
    SESSION_TTL
  );

  res.cookie('sessionId', sessionId, {
    httpOnly: true,
    sameSite: 'lax',
    maxAge: SESSION_TTL * 1000,
  });
  res.json({ msg: '登录成功', nickname: user.nickname });
});

authRouter.post('/logout', async (req, res) => {
  const sessionId = req.cookies?.sessionId;
  if (sessionId) await redis.del(`session:${sessionId}`);
  res.clearCookie('sessionId');
  res.json({ msg: '已登出' });
});
```

```ts
// src/middleware/auth.ts —— 鉴权中间件（带滑动续期）
import type { NextFunction, Request, Response } from 'express';
import { redis } from '../config/redis';

const SESSION_TTL = 7 * 24 * 3600;

export async function auth(
  req: Request & { user?: { id: number; nickname: string } },
  res: Response,
  next: NextFunction
) {
  const sessionId = req.cookies?.sessionId;
  if (!sessionId) return res.status(401).json({ msg: '未登录' });

  const key = `session:${sessionId}`;
  const raw = await redis.get(key);
  if (!raw) return res.status(401).json({ msg: '登录已过期' });

  req.user = JSON.parse(raw);
  await redis.expire(key, SESSION_TTL); // 滑动续期：活跃用户不掉线
  next();
}
```

## 第五步：给点赞页加排行榜

一个接口同时完成「点赞 + 记录 + 上榜」，pipeline 一站打包（第 6 章的组合技）：

```ts
// src/routes/likes.ts
import { Router } from 'express';
import { redis } from '../config/redis';
import { auth } from '../middleware/auth';
import { cached } from '../utils/cache';

export const likesRouter = Router();

// ── 点赞：SADD + 两个 ZINCRBY，pipeline 一次往返 ──
likesRouter.post('/posts/:id/like', auth, async (req, res) => {
  const { id: postId } = req.params;
  const userId = req.user!.id;

  const [[, added], ,] = await redis
    .pipeline()
    .sadd(`post:${postId}:likes`, userId)
    .zincrby('rank:posts:hot', 1, postId)
    .zincrby('rank:users:active', 1, String(userId))
    .exec();

  res.json({ liked: true, isFirst: added === 1 });
});

// ── 取消点赞 ──
likesRouter.delete('/posts/:id/like', auth, async (req, res) => {
  const { id: postId } = req.params;
  await redis
    .pipeline()
    .srem(`post:${postId}:likes`, req.user!.id)
    .zincrby('rank:posts:hot', -1, postId) // 负分回落
    .exec();
  res.json({ liked: false });
});

// ── 文章详情：带点赞状态 ──
likesRouter.get('/posts/:id/status', auth, async (req, res) => {
  const { id: postId } = req.params;
  const [liked, count] = await Promise.all([
    redis.sismember(`post:${postId}:likes`, req.user!.id),
    redis.scard(`post:${postId}:likes`),
  ]);
  res.json({ liked: liked === 1, likeCount: count });
});

// ── 排行榜 Top 10（ID + 分数来自 ZSet，详情走缓存）──
likesRouter.get('/rank/top', async (req, res) => {
  // 榜单本身缓存 60 秒，进一步扛流量
  const { data } = await cached(
    'rank:top10',
    async () => {
      const flat = await redis.zrevrange('rank:posts:hot', 0, 9, 'WITHSCORES');
      const list: Array<{ postId: string; score: number }> = [];
      for (let i = 0; i < flat.length; i += 2) {
        list.push({ postId: flat[i], score: Number(flat[i + 1]) });
      }
      return list;
    },
    60
  );
  res.json(data);
});

// ── 我的名次 ──
likesRouter.get('/rank/my', auth, async (req, res) => {
  const [rank, score] = await Promise.all([
    redis.zrevrank('rank:users:active', String(req.user!.id)),
    redis.zscore('rank:users:active', String(req.user!.id)),
  ]);
  if (rank === null) return res.json({ rank: null, msg: '尚未上榜' });
  res.json({ rank: rank + 1, score: Number(score) });
});
```

### 组装入口

```ts
// src/app.ts
import express from 'express';
import cookieParser from 'cookie-parser';
import { postsRouter } from './routes/posts';
import { authRouter } from './routes/auth';
import { likesRouter } from './routes/likes';

const app = express();
app.use(express.json());
app.use(cookieParser());

app.use('/api', postsRouter);
app.use('/api', authRouter);
app.use('/api', likesRouter);

const PORT = Number(process.env.PORT ?? 3000);
app.listen(PORT, () => console.log(`http://localhost:${PORT}`));
```

```bash
# 跑起来
npm run dev

# 完整流程冒烟测试
curl -X POST http://localhost:3000/api/login \
  -H "Content-Type: application/json" \
  -d '{"username":"miri","password":"sakura123"}' -c cookies.txt
curl -X POST http://localhost:3000/api/posts/1/like -b cookies.txt
curl http://localhost:3000/api/rank/top
# [{"postId":"1","score":1}]
```

## 上线 Checklist

部署到服务器前，逐项打勾：

### 安全（最重要，出事就是大事）

- [ ] **强密码**：`requirepass` 是 16 位以上随机串（`openssl rand -hex 16` 生成），放 `.env`，`.gitignore` 掉 `.env`
- [ ] **不暴露公网**：compose 里端口写 `127.0.0.1:6379:6379`（不是 `6379:6379`）；云安全组不放行 6379
- [ ] **protected-mode 开启**：默认就是 yes，确认没人手贱关掉
- [ ] **升级到非 root 用户跑容器**（进阶，可暂时跳过）

### 数据（删容器不丢数据）

- [ ] **数据卷挂载**：`./redis/data:/data`，且 conf 里 `dir /data`
- [ ] **AOF 开启**：`appendonly yes` + `appendfsync everysec`
- [ ] **RDB 兜底**：`save 3600 1` 保留，dump.rdb 是你的灾备快照
- [ ] **验证过重启**：`docker compose down && up` 后数据还在（本回第一步的验证 4）
- [ ] **定期备份 dump.rdb**：最简单的方式——cron 定时 `cp` 到别处/对象存储

### 内存（不被 OOM 杀掉）

- [ ] **maxmemory 设了上限**：一般不超过机器内存一半
- [ ] **淘汰策略符合用途**：纯缓存 `allkeys-lru`；存了 Session/排行榜就 `noeviction` 或 `volatile-lru` 并留足余量
- [ ] **容器内存限制**：compose `deploy.resources.limits.memory` 兜底

### 监控：会用 INFO 命令

上线后唯一的体检工具，`INFO` 返回一大坨，挑关键段落看：

```bash
redis-cli -a $REDIS_PASSWORD INFO server | grep -E 'redis_version|uptime_in_days'
# redis_version:7.4.0
# uptime_in_days:12        —— 跑了多久没重启（频繁归零说明在崩溃重启）

redis-cli -a $REDIS_PASSWORD INFO memory | grep -E 'used_memory_human|maxmemory_human|maxmemory_policy'
# used_memory_human:45.12M   —— 实际用量
# maxmemory_human:256M       —— 上限（持续逼近 80% 就该扩容）
# maxmemory_policy:allkeys-lru

redis-cli -a $REDIS_PASSWORD INFO stats | grep -E 'keyspace_hits|keyspace_misses|evicted_keys'
# keyspace_hits:154322       —— 缓存命中数
# keyspace_misses:8712       —— 未命中数（命中率 = hits/(hits+misses)，>90% 才算健康）
# evicted_keys:0             —— 因内存满被淘汰的 key（持续增长说明该扩内存了）

redis-cli -a $REDIS_PASSWORD INFO clients | grep connected_clients
# connected_clients:3        —— 连接数（异常暴涨说明有代码在循环建连）

# 一图流体检（懒人版）
redis-cli -a $REDIS_PASSWORD INFO | grep -E 'used_memory_human|keyspace_hits|keyspace_misses|evicted_keys|connected_clients|uptime_in_days'
```

把命中率检查做成每日脚本都行——命中率骤降往往意味着「缓存失效逻辑出 bug 了」或「穿透攻击」。

### 健康检查

- [ ] compose `healthcheck` 配了 `redis-cli ping`（本回第一步已配）
- [ ] 应用侧有 redis `error` 事件日志（`src/config/redis.ts` 已配），接上告警更好

## 常见陷阱与最佳实践

- **compose 端口写成 `"6379:6379"`**：默认监听宿主机 `0.0.0.0`，云服务器上 6379 直接对公网开放。永远写 `"127.0.0.1:6379:6379"`，除非你明确知道为什么要开放。
- **容器内 `bind 127.0.0.1` 导致宿主机连不上**：容器内的回环地址只是容器自己。容器内要 `bind 0.0.0.0`，安全交给端口映射 + 密码。这与第 7 章「宿主机直装 Redis」的建议相反，分清场景。
- **每个文件 `new Redis()`**：连接数随文件数暴涨。全项目只从 `src/config/redis.ts` 导入同一个实例；Next.js 记得用 globalThis 防热重载重复建连。
- **`.env` 提交到了 git**：密码泄露等于裸奔。检查 `.gitignore`，用 `.env.example` 代替真值入库。
- **上线后才想起来没挂数据卷**：先挂卷再写数据。事后补救要 `docker cp` 把容器内的 dump.rdb 拷出来，手忙脚乱还容易丢。
- **淘汰策略与数据性质不匹配**：Session 存在 `allkeys-lru` 的实例里，内存一满登录态随机失效，用户莫名其妙被登出——查一天都查不出来。缓存和重要数据要么分实例，要么用 `volatile-lru` 并给 Session 都设 TTL。
- **不验证持久化就上线**：挂载写错一个字母，`dir` 指向了未挂载路径，重启后数据全没。本回第一步的「验证 4」每次部署都值得跑一遍。
- **不做冒烟测试就发版**：登录 → 点赞 → 排行榜，三条 curl 的事（本回末尾），能拦住 90% 的低级事故。

## 速查表

上线最小路径：

```text
1. redis.conf（密码 / bind 0.0.0.0 / AOF / maxmemory）
2. docker-compose.yml（127.0.0.1 端口映射 / 两个 volumes / healthcheck）
3. docker compose up -d + 四步验证（健康 / 密码 / 落盘 / 重启不丢）
4. .env 管密码，.gitignore 掉 .env 和 redis/data/
5. src/config/redis.ts 单例，全项目统一导入
6. cached() 加缓存，auth 中间件加 Session，pipeline 打包点赞
7. 上线 checklist 过一遍：安全 / 数据 / 内存 / 监控
```

INFO 关键指标：

| 指标 | 含义 | 健康值 |
| ---- | ---- | ------ |
| `used_memory_human` | 内存用量 | < maxmemory 的 80% |
| `keyspace_hits / misses` | 命中/未命中 | 命中率 > 90% |
| `evicted_keys` | 被淘汰的 key 数 | 稳定不涨 |
| `connected_clients` | 连接数 | 与应用实例数匹配，不异常暴涨 |
| `uptime_in_days` | 运行天数 | 不频繁归零 |

## 小结

这一章把整个系列串成了完整闭环：docker-compose 拉起带密码、带持久化、带健康检查的 Redis；TypeScript 单例客户端（globalThis 防热重载）全项目共享；三行代码给接口接上 Cache-Aside 缓存；Session 中间件管住登录态；pipeline 打包点赞 + 排行榜；最后用上线 checklist 和 INFO 命令守住安全、数据、内存三条底线。

回望整个系列：第 1~3 章把它当「命令行玩具」，第 4~6 章把它接进 Node 干活，第 7~8 章把它推向生产。你已经超过绝大多数「只知道 SET 和 GET」的使用者了。剩下的事——集群、主从、Redlock——等你的项目真的长大到需要它们时，再来学不迟。

---

**🎉 三大系列（Docker / Nginx / Redis）全部完结！**

- 回顾：[Docker 学习笔记](../docker-notes/00-目录索引.md)
- 回顾：[Nginx 学习笔记](../nginx-notes/00-目录索引.md)
- 回顾：[Redis 学习笔记目录](00-目录索引.md)

下一站，把这三个系列组合起来——用 Docker 部署 Nginx + Node + Redis 的完整架构，你已经具备所有拼图了。
