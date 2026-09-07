# 第 1 章：初见 Redis 与环境搭建

## 本章概述

> 如果让你在 Node.js 里存一份「全站都要用的数据」（比如登录用户信息、接口缓存），你会怎么做？大概率是定义一个全局对象，或者塞进一个 Map。问题是——进程一重启就全没了，多个服务之间也共享不了。Redis 干的事，一句话：**把那个「跑在内存里的超大 JS 对象」搬出你的进程，变成一个独立的服务，还顺手附赠了数据库的持久化能力。** 本章我们从零把它跑起来。

> 官网：https://redis.io/
> 官方文档：https://redis.io/docs/latest/
> 中文参考：https://www.redis.com.cn/ 以及 Try Redis 在线体验：https://try.redis.io/

## Redis 是什么（前端视角）

先看一段你最熟悉的代码：

```js
// Node.js 进程里存数据 —— 每个前端都写过的"穷人的数据库"
const store = new Map();

store.set('user:1001', JSON.stringify({ name: '蜜璃', role: 'admin' }));
store.get('user:1001'); // '{"name":"蜜璃","role":"admin"}'
```

这个方案有三个致命伤：

1. **进程一崩全没了**——`pm2 restart` 一下，所有数据清零
2. **进程间不共享**——你的 API 服务和定时任务服务是两个进程，各有一份内存，互相看不见
3. **没有过期机制**——想给数据设个「30 分钟后自动删」？得自己写定时器

Redis 就是解决这三点的：

```text
一个独立运行的内存数据库服务（默认端口 6379）
├── 数据在内存里     → 读写极快（微秒级），像操作本地变量
├── 数据可以持久化   → 定期落盘，重启不丢（第 7 章细讲）
├── 天生网络服务     → 任何进程、任何机器都能连过来共享同一份数据
└── 自带过期时间     → 一条命令给任何 key 设 TTL，到点自动删
```

所以前端记忆口诀：**Redis = 跑在内存里的超大 JS 对象 + 数据库的持久化 + 跨进程共享**。

它和 MySQL 这类传统数据库的关系不是替代，而是分工：

| | MySQL（关系型） | Redis（内存型） |
| ---- | ---- | ---- |
| 数据在哪 | 磁盘 | 内存 |
| 读写速度 | 毫秒级 | 微秒级 |
| 擅长 | 复杂查询、事务、持久存储 | 缓存、计数器、排行榜、会话 |
| 类比 | 「档案柜」——翻找慢但存得久 | 「桌面便签」——伸手就到但桌面有限 |

典型架构（也是你以后项目的样子）：

```text
浏览器 → Node.js 服务 ──→ Redis（先查缓存，快）
                    └──→ MySQL（缓存没有再查，慢，查完写回 Redis）
```

## 为什么快：内存 + 单线程

「Redis 是单线程的，但特别快」——这句话初听很反直觉，但你是前端，你其实天天在用同样的模型：**JS 本身就是单线程 + 事件循环。**

快的原因拆开看：

### 1. 数据全在内存

内存的随机读写是纳秒~百纳秒级，磁盘寻道是毫秒级，差了 4~5 个数量级。就像你查资料：从「桌面便签」看一眼 vs 去「档案室翻柜子」。

### 2. 单线程，没有锁

回忆一下 JS：因为没有两段代码真正并行执行，你写 `count++` 从来不需要加锁，`Map` 也不需要考虑并发写坏。

```js
// JS 里你可以放心这么写，因为单线程保证了原子性
let count = 0;
count++; // 永远不会出现"读到一半被别的线程改了"
```

传统数据库是多线程的，多个连接同时改同一行数据就得加锁、等待，锁竞争是性能杀手。Redis 单线程处理所有命令，**天然串行，一把锁都不用加**，`INCR` 这类计数操作天生原子。

### 3. 阻塞式 I/O 多路复用（事件循环）

单线程为什么不慢？因为它从不傻等。和 Node.js 的 event loop 一个思路——用一个线程监听成千上万个连接，谁就绪就处理谁：

```text
Node.js:            事件循环监听 socket / 定时器 / 文件 I/O
Redis:              事件循环监听客户端连接，来了命令就执行
```

### 4. 那短板呢？

单线程意味着**一个慢命令会卡住所有人**（这就是第 3 章 `KEYS *` 是危险命令的原因——类比你在 JS 主线程里跑了一个 `while` 死循环，整个页面都冻住）。另外它是内存数据库，**容量受内存限制**，天生不适合存海量冷数据。

记住这个对照，后面遇到所有「为什么 Redis 这样设计」的问题都能推出来。

## 安装：Docker 一条命令（推荐）

上一篇 Docker 笔记说过的心法：能用容器就别污染本机。Redis 官方镜像质量很高，这是最推荐的方式：

```bash
# -d        后台运行
# --name    容器名叫 my-redis
# -p        端口映射：宿主机 6379 → 容器 6379（6379 是 Redis 默认端口）
# redis     官方镜像；最后面的 redis-server --appendonly yes 是启动命令，
#           --appendonly yes 顺带开启持久化（AOF，第 7 章讲，先照抄）
docker run -d --name my-redis -p 6379:6379 redis:latest redis-server --appendonly yes
```

看到一串容器 ID 就说明起来了。验证一下：

```bash
docker ps
# CONTAINER ID   IMAGE          ...   STATUS        PORTS                    NAMES
# a1b2c3d4e5f6   redis:latest   ...   Up 5 seconds  0.0.0.0:6379->6379/tcp   my-redis

docker logs my-redis
# 1:M 07 Sep 2026 10:00:00.000 * Ready to accept connections tcp
# 看到这行就是就绪了
```

停掉 / 重开 / 彻底删除：

```bash
docker stop my-redis    # 停止（数据在容器内还在）
docker start my-redis   # 再次启动
docker rm -f my-redis   # 强制删除容器（容器内数据会丢，重要数据要挂卷，第 8 章实战讲）
```

### 进阶：带密码启动

生产环境一定要设密码。用 Redis 的命令行参数：

```bash
# --requirepass 设置密码
docker run -d --name my-redis -p 6379:6379 \
  redis:latest redis-server --appendonly yes --requirepass yourpassword
```

连的时候就得 `redis-cli -a yourpassword`（或进入后 `AUTH yourpassword`）。

## 安装：本机直装（备选）

不方便用 Docker 的环境（比如公司受限的开发机）：

- **Windows**：官方不直接支持 Windows。用 WSL2（`wsl --install` 后在 Ubuntu 里 `apt install redis-server`），或者装 tporadowski/redis 的移植版（版本略旧，学习够用）
- **macOS**：`brew install redis`，然后 `redis-server` 启动、`brew services start redis` 常驻
- **Linux**：`apt install redis-server`（Debian/Ubuntu）或 `yum install redis`

本系列后文一律以 Docker 方式为准，命令完全一致。

## redis-cli：和 Redis 对话

`redis-cli` 是官方交互式客户端，相当于 Node 的 REPL——学习阶段 90% 的时间都在这里面敲命令。

```bash
# 进入 Docker 容器内的 redis-cli（Docker 安装方式）
docker exec -it my-redis redis-cli

# 本机安装的话，直接敲
redis-cli
```

看到提示符变化：

```text
127.0.0.1:6379>
```

这个提示符本身就在告诉你：连的是哪台机器（127.0.0.1）哪个端口（6379）。类比打开浏览器控制台看到 `>` 的感觉。

### 第一个命令：PING

```text
127.0.0.1:6379> PING
PONG
```

`PING` 返回 `PONG` 就表示连接正常——和很多系统的 health check 一个道理。你以后写的 Node 服务里，健康检查接口经常就是调一下 Redis 的 `PING`。

### 第二步：SET / GET，感受「超大 JS 对象」

```text
127.0.0.1:6379> SET greeting "hello redis"
OK

127.0.0.1:6379> GET greeting
"hello redis"
```

翻译成 JS 就是：

```js
const redis = {};          // 想象这个对象不在你的进程里，而是一个独立服务
redis['greeting'] = 'hello redis';  // SET greeting "hello redis"
redis['greeting'];                  // GET greeting → "hello redis"
```

注意两点（很 JS 的两点）：

1. **key 永远是字符串**，value 也都是字符串或二进制——不存在真正的嵌套对象，嵌套结构靠第 2 章的数据类型表达
2. **GET 不存在的 key 返回 `(nil)`**，就是 JS 的 `null`，而不是报错：

```text
127.0.0.1:6379> GET not_exists
(nil)
```

### 试试「过期」

给 key 设个 5 秒的生存时间，等 5 秒再取——没有了：

```text
127.0.0.1:6379> SET temp "马上过期"
OK
127.0.0.1:6379> EXPIRE temp 5
(integer) 1
127.0.0.1:6379> GET temp
"马上过期"
127.0.0.1:6379> GET temp     # ← 5 秒后再敲
(nil)
```

用 JS 实现同样效果你得写 setTimeout + delete，而且进程重启定时器就废了。Redis 把它做成了内建能力，这就是第 3 章的主角，先混个脸熟。

### 试试「计数器」

```text
127.0.0.1:6379> SET pv 0
OK
127.0.0.1:6379> INCR pv
(integer) 1
127.0.0.1:6379> INCR pv
(integer) 2
127.0.0.1:6379> INCRBY pv 100
(integer) 102
```

`INCR` 是原子自增——想想你如果用 MySQL 做「页面每访问一次 +1」，高并发下要处理锁；在 Redis 里这是一个不会被任何并发打断的单线程操作。**网站计数器 / 秒杀库存 / 限流，全靠这一招。**

### 退出和帮助

```text
127.0.0.1:6379> QUIT        # 退出 cli（或 Ctrl+D）
```

命令忘了大小写？Redis 命令**不区分大小写**（`set` 和 `SET` 等价），但社区约定全大写，本系列遵守。想查某个命令用法：https://redis.io/docs/latest/commands/ 搜命令名即可。

## 认识 INFO：给 Redis 做个体检

最后一个必会命令，看看这个服务内部长什么样：

```text
127.0.0.1:6379> INFO server
# Server
redis_version:7.x.x
...
127.0.0.1:6379> INFO memory
# Memory
used_memory_human:1.5M       # 当前用了多少内存
...
```

`INFO` 输出一大坨运行状态，类比浏览器 DevTools 的 Performance 面板。现在不用深究，知道「内存用了多少」在这里看就行。

## 图形化工具：Another Redis Desktop Manager

命令行练手感，图形界面帮你看清「库里到底存了什么」。推荐开源的 Another Redis Desktop Manager：

1. 到 https://github.com/qishibo/Another-Redis-Desktop-Manager 下载安装
2. 新建连接：Host 填 `127.0.0.1`，Port 填 `6379`，有密码就填密码
3. 连上后左侧能看到所有 key，点开能看 value、TTL 倒计时

前端类比：redis-cli 之于图形工具，就像 DevTools Console 之于 Elements 面板——一个用来操作，一个用来观察。

## 常见陷阱与最佳实践

- **Docker 删容器 = 数据全丢**：`docker rm` 掉 my-redis 后再重新 run，之前 SET 的 key 全没了。学习期无所谓，但心里要有数——重要场景要么挂载数据卷（`-v redis-data:/data`），要么接受「缓存丢了就丢了」（缓存本来就可以重建，这正是缓存的哲学）。
- **127.0.0.1 连不上**：Docker 方式忘了 `-p 6379:6379` 端口映射，宿主机根本访问不到容器内端口。`docker ps` 的 PORTS 列检查一下。
- **生产裸奔不设密码**：Redis 默认无密码，历史上大量 Redis 被勒索/挖矿就是因为暴露公网且无密码。哪怕本地开发也建议养成设密码的习惯。
- **拿 Redis 当唯一数据库存重要数据**：它是「内存数据库」，持久化是兜底不是主业（第 7 章）。订单、支付流水这类数据请进 MySQL，Redis 做缓存加速。
- **纠结「单线程是不是很弱」**：不是。它的单线程 + 内存模型轻松跑到 10 万+ QPS，你个人项目的流量离它的瓶颈还差好几个数量级。真到那一步再说。
- **Windows 直装踩坑**：官方不出 Windows 版。如果必须本机跑，优先 WSL2；tporadowski 移植版学习可用，但别用在生产。

## 速查表

| 命令 | 作用 | JS 类比 |
| ---- | ---- | ---- |
| `docker run -d --name my-redis -p 6379:6379 redis:latest` | Docker 起 Redis | — |
| `docker exec -it my-redis redis-cli` | 进入交互客户端 | 打开 Node REPL |
| `redis-cli -h 主机 -p 端口 -a 密码` | 连接远程/带密码实例 | — |
| `PING` | 探活，返回 PONG | health check |
| `SET key value` | 存字符串 | `obj[key] = value` |
| `GET key` | 取字符串，不存在返回 `(nil)` | `obj[key]` → `undefined/null` |
| `EXPIRE key 秒` | 设置生存时间 | setTimeout 后自动 delete |
| `INCR key` | 原子自增 1 | `obj[key]++`（但无并发问题） |
| `INCRBY key n` | 原子自增 n | `obj[key] += n` |
| `INFO [section]` | 查看服务运行状态 | Performance 面板 |
| `QUIT` | 退出 cli | — |

## 小结

本章你建立了 Redis 的核心心智模型——「跑在内存里的超大 JS 对象 + 数据库的持久化」；理解了它为什么快（内存 + 单线程无锁 + 事件循环，全是 JS 玩家熟悉的配方）；并用 Docker 五分钟跑起来了一个实例，在 redis-cli 里完成了 PING / SET / GET / EXPIRE / INCR 的初体验。

`INCR` 返回的 `(integer)`、`GET` 空值返回的 `(nil)` 这些输出格式先眼熟——下一章我们正式搬出 Redis 的五大数据类型，看看这个「超大 JS 对象」里除了字符串还能装什么：嵌套对象、数组、Set、自动排序的排行榜……每一种都有前端的熟面孔等着对号入座。

下一章：[第 2 章：五大数据类型与基础命令](02-五大数据类型与基础命令.md)
