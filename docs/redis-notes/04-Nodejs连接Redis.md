# 第 4 章：Node.js 连接 Redis

## 本章概述

> 前三章在 redis-cli 里敲的所有命令，本章全部变成 Node.js 里一行行的函数调用——`SET` 变 `redis.set()`，`HGETALL` 变 `redis.hgetall()`，规律简单到可以直接口算。我们用 Node 生态最主流的 ioredis 库，从安装连接一路写到「能直接抄进项目的 TypeScript 连接封装」，最后用 docker-compose 把 Node 服务和 Redis 服务编排到一起，跑通你未来全栈项目的标准形态。

> ioredis GitHub：https://github.com/redis/ioredis
> ioredis 文档（API 一览必看）：https://github.com/redis/ioredis#readme
> Redis 官方文档：https://redis.io/docs/latest/

## 为什么选 ioredis

Node 连 Redis 有两大选择：

| | node-redis（官方） | ioredis |
| ---- | ---- | ---- |
| 出品 | Redis 官方 | Redis 官方 GitHub org 收录（原 Alibaba 团队） |
| 风格 | 命令即方法 | 命令即方法，全小写 |
| 特点 | 官方背书，新版很好用 | 稳定老牌，功能全面（Cluster/Pipeline/订阅） |

两者日常用法几乎一样，本系列选 ioredis——文档全、坑少、你在公司项目里大概率遇到它。学完一个，另一个半天就上手。

## 安装与第一个连接

```bash
mkdir redis-demo && cd redis-demo
npm init -y
npm install ioredis
```

### 三种常见连接方式

```js
// connect.js —— 三选一（本地开发用第 1 种，Docker 内服务用第 3 种）

const Redis = require('ioredis');

// 方式一：默认连接（本地无密码）—— 不传参数 = 127.0.0.1:6379
const redis1 = new Redis();

// 方式二：传配置对象（本地/带密码常用）
const redis2 = new Redis({
  port: 6379,
  host: '127.0.0.1',
  password: 'yourpassword',   // 没设密码就删掉这行
  db: 0,
});

// 方式三：连接字符串（URL 形式，最像数据库习惯）
// 有密码时：redis://:yourpassword@127.0.0.1:6379/0   ← 注意密码前有个冒号
const redis3 = new Redis('redis://127.0.0.1:6379/0');
```

ioredis 是惰性连接的——`new Redis()` 不会立刻连，第一条命令发出时才建立连接，所以不用担心初始化顺序。

### 跑通第一段代码

确保第 1 章的 `my-redis` 容器在跑，然后：

```js
// index.js
const Redis = require('ioredis');

const redis = new Redis();   // 连本地 6379

async function main() {
  // SET greeting "hello" EX 60
  await redis.set('greeting', 'hello from node', 'EX', 60);

  // GET greeting
  const value = await redis.get('greeting');
  console.log('取到：', value);        // 取到： hello from node

  // PING
  console.log('探活：', await redis.ping());   // 探活： PONG
}

main();
```

```bash
node index.js
# 取到： hello from node
# 探活： PONG
```

看到这两行输出，恭喜——前三章的命令行知识全部生效了。

## 命令映射规律：Redis 命令 = ioredis 方法

**把命令转成全小写、参数按原顺序传，就是 ioredis 方法。** 没有 API 要背：

```text
SET key value          →  redis.set(key, value)
GET key                →  redis.get(key)
HSET key field value   →  redis.hset(key, field, value)
HGETALL key            →  redis.hgetall(key)
LPUSH key a b c        →  redis.lpush(key, a, b, c)
ZRANGE k 0 -1 WITHSCORES → redis.zrange(key, 0, -1, 'WITHSCORES')
EXPIRE key 60          →  redis.expire(key, 60)
SCAN 0 MATCH user:* COUNT 100 → redis.scan(0, 'MATCH', 'user:*', 'COUNT', 100)
```

注意：

- 可变参数天然支持：`LPUSH list a b c` → `redis.lpush('list', 'a', 'b', 'c')`
- 选项类参数（`WITHSCORES`、`MATCH`、`EX`）**作为字符串原样传进去**，连大小写都保持和命令行一致——你已经会命令行了，就等于会 API 了

## 操作五大数据类型

把第 2 章的演示全部翻译成 Node 代码。每一段都能直接跑：

### String

```js
// 基本 set / get：不存在时 get 返回 null（不是 undefined！）
await redis.set('article:888:views', 0);
const v = await redis.get('article:888:views');
console.log(typeof v, v);        // string '0' —— 永远是字符串！

// 原子自增（返回数字）
await redis.incr('article:888:views');          // 1
await redis.incrby('article:888:views', 100);   // 101

// 存 JSON —— 先序列化（Redis 没有对象概念）
const user = { name: '蜜璃', age: 19 };
await redis.set('user:1001', JSON.stringify(user));
const raw = await redis.get('user:1001');
const parsed = JSON.parse(raw);                 // 取回时反序列化
console.log(parsed.name);                       // 蜜璃
```

### Hash

```js
// HSET：对象的键值一对对传，也可以传一个对象（ioredis 的便利写法）
await redis.hset('user:1001', 'name', '蜜璃', 'age', 19);
// 等价便利写法：
await redis.hset('user:1001', { name: '蜜璃', age: 19 });

// HGET 单字段
const name = await redis.hget('user:1001', 'name');   // '蜜璃'

// HGETALL 整对象 —— ioredis 直接帮你拼成 JS 对象，比命令行贴心
const user = await redis.hgetall('user:1001');
console.log(user);          // { name: '蜜璃', age: '19' }  ← 值仍是字符串！

// 字段级原子加减（购物车数量）
await redis.hincrby('cart:1001', 'sku:9527', 1);
await redis.hincrby('cart:1001', 'sku:9527', 2);
const count = await redis.hget('cart:1001', 'sku:9527');   // '3'
```

### List

```js
// 队列：生产者 lpush，消费者 brpop
await redis.lpush('mail:queue', JSON.stringify({ to: 'a@b.com' }));
await redis.lpush('mail:queue', JSON.stringify({ to: 'c@d.com' }));

// 区间查看
const all = await redis.lrange('mail:queue', 0, -1);
console.log(all.length);        // 2

// 阻塞弹出：brpop(key, timeout) —— timeout 0 = 无限等待
// 注意：brpop 是少数不能用 await 普通用法的场景？不，它就是普通 Promise，
// 只是要意识到它会"挂住"直到有数据或超时
const [queueName, payload] = await redis.brpop('mail:queue', 5);
if (payload) {
  const mail = JSON.parse(payload);
  console.log('处理邮件：', mail.to);
} else {
  console.log('5 秒没等到任务');
}
```

### Set

```js
// 标签（自动去重）
await redis.sadd('user:1001:tags', '前端', 'Redis', 'Docker');
await redis.sadd('user:1001:tags', '前端');          // 重复添加无效果

const isFan = await redis.sismember('user:1001:tags', 'Redis');   // 1
const tags = await redis.smembers('user:1001:tags');              // ['前端','Redis','Docker']

// 共同好友：交集直接返回数组
await redis.sadd('user:1001:friends', '善逸', '炭治郎');
await redis.sadd('user:1002:friends', '善逸', '祢豆子');
const common = await redis.sinter('user:1001:friends', 'user:1002:friends');
console.log(common);            // ['善逸']
```

### ZSet

```js
// 排行榜
await redis.zadd('rank:game', 100, '蜜璃', 250, '炭治郎', 180, '善逸');

// Top3（高→低）：zrevrange 的 WITHSCORES 版返回 [成员, 分数, 成员, 分数...] 扁平数组
const flat = await redis.zrevrange('rank:game', 0, 2, 'WITHSCORES');
// 手动拼成对象数组（ioredis 保留了命令行的扁平输出）
const top3 = [];
for (let i = 0; i < flat.length; i += 2) {
  top3.push({ member: flat[i], score: Number(flat[i + 1]) });
}
console.log(top3);
// [ { member: '炭治郎', score: 250 }, { member: '善逸', score: 180 }, { member: '蜜璃', score: 100 } ]

// 查某人名次和分数
const rank = await redis.zrevrank('rank:game', '善逸');   // 1（第 0 名开始）
const score = await redis.zscore('rank:game', '善逸');    // '180'（字符串！）

// 涨分
await redis.zincrby('rank:game', 60, '蜜璃');
```

### 一处必须警惕的通病

**ioredis 返回的值几乎都是字符串**（ZSCORE 的 `'180'`、HGETALL 的 `{ age: '19' }`），只有 INCR/ZRANK 这类本身就返回整数的命令给数字。做算术前先 `Number()` 一下，别掉进 `'2' + 1 === '21'` 的经典 JS 坑。

## 过期设置

第 3 章的知识在 Node 里的形态：

```js
// 方式一：SET 的 EX 选项（推荐，原子）
await redis.set('session:abc', 'user:1001', 'EX', 1800);

// 毫秒版 PX
await redis.set('ratelimit:user:1001', '1', 'PX', 60000);

// 方式二：事后 EXPIRE
await redis.expire('session:abc', 1800);

// 查剩余时间
const ttl = await redis.ttl('session:abc');    // 1799（-1 永生 / -2 不存在）

// 续期（滑动过期会话）
await redis.expire('session:abc', 1800);

// 取消过期
await redis.persist('session:abc');
```

一个易踩细节：`redis.set('k', 'v', 'EX', 60)` 里 `EX` 和 `60` 作为额外参数传入——别写成 `redis.set('k', 'v', { EX: 60 })`，ioredis 也支持这种对象形式（`set(key, value, 'EX', 60)` 与 `set(key, value, { EX: 60 })` 均可），但团队里统一一种风格即可。

## 封装成工具模块（TypeScript）

散落在业务代码里 `new Redis()` 是新手代码的味道。标准做法：一个单例模块 + 环境变量配置 + 错误处理。这段可以直接抄进你的项目：

```ts
// src/lib/redis.ts
import Redis from 'ioredis';
import { logger } from './logger';   // 你项目的日志工具，没有就 console.log

// ---------- 配置从环境变量来，代码里不写死 ----------
// .env 里准备：
//   REDIS_URL=redis://:password@127.0.0.1:6379/0
//   REDIS_KEY_PREFIX=myapp:          ← 让所有 key 自动带上项目前缀
const REDIS_URL = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379/0';

// ---------- 全局单例 ----------
// Node 的模块缓存机制保证：无论多少个文件 import 这个模块，
// 拿到的都是同一个 Redis 实例（一个 TCP 连接）——就像全局唯一的 store
const globalForRedis = globalThis as unknown as { redis?: Redis };

export const redis: Redis =
  globalForRedis.redis ??
  new Redis(REDIS_URL, {
    keyPrefix: process.env.REDIS_KEY_PREFIX ?? '',  // set('user:1') 实际存成 myapp:user:1
    maxRetriesPerRequest: 2,     // 一条命令最多重试 2 次，避免雪崩式等待
    enableOfflineQueue: true,    // 断线期间命令排队，重连后继续执行（默认行为）
    lazyConnect: false,          // 实例化即自动连接
  });

// 开发环境下的 Next.js / 热重载场景要挂到 globalThis 上，
// 否则每次热更新都会 new 一个新连接，连接数泄漏（写过多 SSR 代码的同学秒懂）
if (process.env.NODE_ENV !== 'production') {
  globalForRedis.redis = redis;
}

// ---------- 事件监听：连接的"健康情况仪表盘" ----------
redis.on('connect', () => logger.info('[redis] 已连接'));
redis.on('ready', () => logger.info('[redis] 就绪，可以接收命令'));
redis.on('error', (err) => {
  // error 事件必须监听！否则 ioredis 抛的连接错误会让 Node 进程直接崩掉
  logger.error('[redis] 连接错误：', err.message);
});
redis.on('close', () => logger.warn('[redis] 连接关闭'));
redis.on('reconnecting', (delay: number) =>
  logger.warn(`[redis] ${delay}ms 后重连...`),
);

// ---------- 通用工具函数：业务里常用的小包装 ----------

/** 取 JSON 缓存：未命中返回 null（含"存过但已过期"两种情况） */
export async function getJSON<T>(key: string): Promise<T | null> {
  const raw = await redis.get(key);
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    // 缓存里存了坏 JSON：清掉并按未命中处理，别让一条脏数据打崩接口
    await redis.del(key);
    return null;
  }
}

/** 存 JSON 缓存：强制要求带过期时间（第 3 章的铁律落到代码层） */
export async function setJSON(
  key: string,
  value: unknown,
  ttlSeconds: number,
): Promise<void> {
  await redis.set(key, JSON.stringify(value), 'EX', ttlSeconds);
}

/** 优雅关闭：进程退出前断开连接，不留孤儿 TCP 连接 */
export async function closeRedis(): Promise<void> {
  await redis.quit();
}

process.on('SIGTERM', () => void closeRedis());
```

业务代码里使用：

```ts
// src/services/userService.ts
import { getJSON, setJSON } from '../lib/redis';

export async function getUser(id: string) {
  const cacheKey = `user:${id}`;            // keyPrefix 会自动补成 myapp:user:id
  const cached = await getJSON<UserInfo>(cacheKey);
  if (cached) return cached;                // 命中，直接返回

  const user = await db.findUser(id);       // 未命中，查数据库
  if (user) {
    await setJSON(cacheKey, user, 600);     // 回写缓存，10 分钟过期
  }
  return user;
}
```

`keyPrefix` 的价值多说一句：它让你在多环境/多项目共用一个 Redis 实例时天然隔离，且**业务代码里的 key 不用到处写死前缀**——这是把第 3 章命名规范工程化的一步。

## 连接池与性能：一次搞清「该建几个连接」

前端同学最容易带着数据库思维来问：「ioredis 的连接池怎么配？」——**ioredis 没有传统连接池的概念，规则很朴素**：

1. **一个 `Redis` 实例 = 一条 TCP 连接**
2. 一条连接上可以并发地发很多命令（ioredis 内部按序发送、按序匹配响应，像 HTTP/1.1 的 pipeline 一样复用）
3. 单条连接跑满 Redis 的十几万 QPS 很难，**普通 Web 服务一个实例完全够用**

什么时候才需要多条连接？

- **订阅模式（pub/sub）**：`redis.subscribe()` 会让这条连接进入订阅态、不能再发普通命令——**必须为订阅单独建一个实例**，这是新手必踩的坑：

```ts
// pub.ts
const publisher = new Redis(REDIS_URL);
await publisher.publish('chat:room:1', JSON.stringify({ from: '蜜璃', text: '嗨' }));

// sub.ts —— 一定要单独 new 一个实例！
const subscriber = new Redis(REDIS_URL);
subscriber.on('message', (channel, message) => {
  console.log(`收到 [${channel}]：`, JSON.parse(message));
});
await subscriber.subscribe('chat:room:1');
```

- **并行批量读写**：一次性读写几千个 key 时，用 `pipeline` 把命令打包（省掉上千次网络往返）：

```ts
// pipeline：把 N 条命令攒在一个网络包里发出去，再一次性收回来
const pipeline = redis.pipeline();
for (let i = 0; i < 1000; i++) {
  pipeline.set(`tmp:key:${i}`, i, 'EX', 60);
}
const results = await pipeline.exec();   // 一次往返，比循环 await 快一个数量级

// multi：事务版 pipeline（命令打包原子执行）
const [[, newViews]] = await redis
  .multi()
  .incr('article:888:views')
  .expire('article:888:views', 86400)
  .exec();
console.log(newViews);   // [命令错误, 返回值] 的二维数组
```

- **真的需要更多吞吐**：才考虑 `new Redis([...])` 传 Cluster 或按业务拆几个实例。个人项目到不了这一步。

### 错误处理

ioredis 的容错行为（都来自合理默认值，但你要看得懂）：

- **连接断了会自动重连**，期间的命令在离线队列里排队，重连后依次执行（`enableOfflineQueue`）
- **命令执行报错走 Promise reject**——`await redis.get(...)` 记得放在有兜底的 try/catch 或外层统一错误处理里，别让 Redis 抖一下就打崩接口：

```ts
export async function safeGet(key: string): Promise<string | null> {
  try {
    return await redis.get(key);
  } catch (err) {
    logger.error(`[redis] GET ${key} 失败，降级为未命中`, err);
    return null;   // 缓存层失败就当缓存不存在，回源数据库，服务不中断
  }
}
```

这也是缓存思维的雏形：**缓存是加速器不是生命线，它挂了业务要能降级而不是陪葬**——第 5 章会展开成完整模式。

## 实战：docker-compose 编排 Node + Redis

前面 Node 连的都是宿主机映射出来的 `127.0.0.1:6379`。真实部署长什么样？用 docker-compose 把「Node 服务 + Redis」放进同一个 Docker 网络，这是你未来全栈项目的标准形态（Docker 笔记第 5 章的知识在这里接头）。

```yaml
# docker-compose.yml
services:
  redis:
    image: redis:latest
    command: redis-server --appendonly yes --requirepass yourpassword
    volumes:
      - redis-data:/data          # 数据落卷，容器删了数据还在
    # 注意：没写 ports！不需要映射到宿主机——
    # Redis 只被容器网络内的 node 服务访问，不暴露给外部，天然安全
    healthcheck:
      test: ['CMD', 'redis-cli', '-a', 'yourpassword', 'ping']
      interval: 5s

  node:
    build: .                      # 用项目里的 Dockerfile 构建镜像
    ports:
      - '3000:3000'               # 只有 web 服务需要对宿主机暴露
    environment:
      # ★ 关键点：容器网络里，服务名就是主机名——连的是 "redis" 不是 127.0.0.1！
      # 127.0.0.1 在 node 容器里指的是它自己，那里没有 Redis
      - REDIS_URL=redis://:yourpassword@redis:6379/0
      - REDIS_KEY_PREFIX=myapp:
    depends_on:
      redis:
        condition: service_healthy   # 等 Redis 健康检查通过再启动 node

volumes:
  redis-data:
```

```dockerfile
# Dockerfile
FROM node:20-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
CMD ["node", "dist/index.js"]
```

一条命令起飞：

```bash
docker compose up -d --build
docker compose logs -f node
# 看到 [redis] 就绪 的日志，说明 node 容器已经通过服务名 redis 连上了
```

三个关键理解：

1. **服务名即主机名**：compose 会建一个私有网络，`redis` / `node` 这些服务名自动成为可解析的 DNS 名。类比：服务名就是 npm 包名，网络就是 node_modules——同一个网络里互相「import」得到
2. **内部服务不映射端口**：数据库类容器不写 `ports`，只暴露给容器网络；Redis 无密码裸奔公网的历史事故就不会发生在你身上
3. **`depends_on` + healthcheck**：保证启动顺序——Node 起来时 Redis 已经能接客了，不至于冷启动时一堆连接错误（即便有，ioredis 也会自动重连兜底）

本地开发同理：你在宿主机写代码调试时连 `redis://127.0.0.1:6379`（容器做了端口映射），部署到容器网络里时连 `redis://redis:6379`——所以配置走 `REDIS_URL` 环境变量，一处分环境，代码零改动。

## 常见陷阱与最佳实践

- **没有监听 error 事件**：`redis.on('error', ...)` 不写的话，连接抖动会以未捕获异常的形式把 Node 进程干掉。工具模块里必须监听。
- **Next.js 热重载连接泄漏**：开发模式每次热更新都重新加载模块、`new Redis()` 一条新连接，几轮刷新后 `maxclients` 报错。解法就是上面封装里的 `globalThis` 单例挂载（Next.js 官方文档对 Prisma 也是同样套路）。
- **忘拿返回值当字符串**：`zscore` 返回 `'180'`、`hgetall` 的值全是字符串。做算术前 `Number()`。
- **订阅和普通命令共用一个实例**：`subscribe()` 之后这条连接只能收消息，再 `get()` 直接报错。发布和订阅各建一个实例。
- **循环里逐条 await**：读 500 个 key 就发 500 个网络往返。用 `pipeline`（或 `mget`）打包，快一个数量级。
- **缓存读写不 try/catch**：Redis 一抖，接口跟着 500。记住「缓存挂了要降级回源」而不是「缓存挂了就完蛋」。
- **容器里连 127.0.0.1**：compose 网络里 `127.0.0.1` 是容器自己。连服务名 `redis`。这是容器化后排名第一的连接报错原因。
- **密码拼在 URL 里漏了冒号**：`redis://:password@host`，密码前必须有个 `:`（用户名留空的写法）。
- **SET 不带 EX**：第 3 章讲过的永生脏 key，在第 4 章的 `setJSON` 封装里直接从函数签名上强制掉了——好 API 设计让坑没法踩。

## 速查表

| 操作 | ioredis 写法 |
| ---- | ---- |
| 连接（默认本地） | `new Redis()` |
| 连接（配置对象） | `new Redis({ port, host, password, db })` |
| 连接（URL） | `new Redis('redis://:pwd@host:6379/0')` |
| String | `set(k, v, 'EX', 秒)` / `get(k)` / `incr(k)` / `incrby(k, n)` |
| Hash | `hset(k, {..})` / `hget(k, f)` / `hgetall(k)` / `hincrby(k, f, n)` |
| List | `lpush(k, v)` / `rpop(k)` / `brpop(k, 秒)` / `lrange(k, 0, -1)` |
| Set | `sadd(k, v)` / `smembers(k)` / `sismember(k, v)` / `sinter(k1, k2)` |
| ZSet | `zadd(k, score, member)` / `zrevrange(k, 0, 2, 'WITHSCORES')` / `zincrby(k, n, m)` |
| 过期 | `expire(k, 秒)` / `ttl(k)` / `persist(k)` |
| 扫描 | `scan(游标, 'MATCH', 模式, 'COUNT', n)` |
| 管道 | `redis.pipeline().set(..).get(..).exec()` |
| 事务 | `redis.multi().incr(..).expire(..).exec()` |
| 订阅 | `sub.subscribe(频道)` + `sub.on('message', cb)` |
| 优雅关闭 | `await redis.quit()` |

## 小结

本章把命令行技能全面翻译成了 Node.js 生产力：ioredis 的「命令全小写即方法」规律、五大数据类型的代码实操、过期控制的落地，以及一份可直接复用的 TypeScript 单例封装（globalThis 防泄漏、error 监听防崩溃、setJSON 强制 TTL）。容器编排部分要带走一句话：**compose 网络里，服务名就是主机名**。

工具就位了，接下来的三章全是收获期——先用缓存给慢接口提速（Cache-Aside 模式与三大经典缓存问题），再用 Set/ZSet 做出点赞和排行榜。

下一章：[第 5 章：缓存实战：给接口提速](05-缓存实战给接口提速.md)
