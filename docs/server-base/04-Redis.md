# 04 - Redis

> 🔗 **相关笔记**：
> - [02 - 分布式](/server-base/02-分布式) — 分布式锁、分布式 ID
> - [06 - 消息队列 MQ](/server-base/06-消息队列MQ) — Redis Stream 也是一种 MQ
> - [07 - 集群](/server-base/07-集群) — Redis Cluster

## 本章概述

**Redis**（Remote Dictionary Server）是**最流行的内存数据结构存储**。

本章讲：
1. Redis 是什么
2. 为什么快
3. 数据结构
4. 持久化（RDB / AOF）
5. 主从复制 / 哨兵 / Cluster
6. 常见使用场景
7. 缓存三大问题（穿透 / 击穿 / 雪崩）
8. 分布式锁

## 一、Redis 是什么

### 1.1 一句话

> **Redis = 基于内存的 Key-Value 数据库，支持多种数据结构**。

### 1.2 角色

| 角色 | 用途 |
|------|------|
| **缓存** | 加速热点数据读取（最常见）|
| **数据库** | 简单场景当 DB 用 |
| **分布式锁** | 跨进程互斥 |
| **限流** | 计数器 / 滑动窗口 |
| **排行榜** | 有序集合 |
| **消息队列** | Stream / Pub-Sub |
| **分布式 ID** | INCR |
| **会话存储** | Session / Token |

### 1.3 类比

> Redis 像**电脑内存条**——极快，但贵（不能存太大）。MySQL 像**硬盘**——慢，但便宜（能存很多）。
> **最佳实践**：Redis 缓存热点数据，MySQL 存全量数据。

## 二、为什么 Redis 这么快

### 2.1 速度

- 单机 QPS：~10 万+
- 内存操作：纳秒级
- 延迟：< 1ms

### 2.2 原因

| 原因 | 解释 |
|------|------|
| **内存操作** | 数据在内存中，比磁盘快 10万+ 倍 |
| **单线程** | 无锁、无线程切换 |
| **I/O 多路复用** | epoll 模型，1 个线程处理 N 个连接 |
| **C 语言实现** | 接近硬件 |
| **简单数据结构** | 底层用 dict + skiplist + ziplist 等高效结构 |

> **类比**：Redis 像**乐高积木的精品店**——每块积木**预先造好**（内存中），客人来了直接拿（无 IO）。MySQL 像**建材市场**——每样东西都得**现造**（查磁盘）。

### 2.3 单线程的误解

- Redis **核心 IO 是单线程**（命令执行）
- 实际是**多线程**的：网络 I/O（Redis 6+）、持久化（AOF / RDB fork）

## 三、数据结构

### 3.1 基础

| 类型 | 用途 | 例子 |
|------|------|------|
| **String** | 字符串、数字、bitmap | 缓存、计数器、分布式 ID |
| **Hash** | 字段-值对 | 用户资料、对象 |
| **List** | 双向链表 | 消息队列、栈 |
| **Set** | 无序集合 | 标签、共同好友 |
| **Sorted Set (ZSet)** | 有序集合 | 排行榜、滑动窗口 |
| **Stream** | 消息流（Redis 5+）| 消息队列 |
| **HyperLogLog** | 基数统计 | UV 统计 |
| **Bitmap** | 位图 | 用户签到、活跃统计 |
| **Geospatial** | 地理坐标 | 附近的人 |

### 3.2 实战例子

```bash
# String
SET user:1001:name "Alice"
INCR article:42:views  # 自增
SET lock:order_123 "uuid" NX EX 10  # 分布式锁

# Hash
HSET user:1001 name "Alice" age 30 email "alice@x.com"
HGETALL user:1001

# List
LPUSH queue:email "task1" "task2"  # 任务队列
RPOP queue:email  # 取出任务

# Set
SADD article:42:tags "tech" "redis" "cache"
SINTER article:42:tags article:43:tags  # 交集（共同标签）

# Sorted Set
ZADD leaderboard 100 "alice" 200 "bob"  # 排行榜
ZREVRANGE leaderboard 0 9 WITHSCORES  # Top 10
ZINCRBY leaderboard 50 "alice"  # 加分
```

## 四、持久化

Redis 数据在**内存**——重启就没了。需要持久化。

### 4.1 RDB（快照）

- 周期性把整个内存 dump 到磁盘（`dump.rdb`）
- 文件紧凑、恢复快
- **缺点**：可能丢最后一次快照后的数据

```conf
# redis.conf
save 900 1      # 900 秒内至少 1 个 key 变化 → 触发
save 300 10     # 300 秒内至少 10 个
save 60 10000   # 60 秒内至少 10000 个
```

### 4.2 AOF（追加日志）

- 把每个写命令追加到 `appendonly.aof`
- 数据更安全（最多丢 1 秒）
- **缺点**：文件大、恢复慢

```conf
appendonly yes
appendfsync everysec  # 每秒 fsync 一次（默认）
```

### 4.3 选型

| 场景 | 选 |
|------|---|
| 缓存（可丢）| RDB 即可 |
| 重要数据 | AOF 或两者都开 |
| 高性能 | RDB（恢复快）|
| 高安全 | AOF（最多丢 1 秒）|

## 五、集群架构

### 5.1 主从复制（Replication）

```
[Master] --复制--> [Slave 1]（只读）
            --复制--> [Slave 2]（只读）
```

- Master 处理写，Slave 同步
- Slave 处理读（读写分离）
- **Master 挂了要手动切**——用 Sentinel 解决

### 5.2 哨兵（Sentinel）

```
[Master] --监控--> [Sentinel 1]
[Slave 1] --监控--> [Sentinel 2]
[Slave 2] --监控--> [Sentinel 3]
```

- Sentinel 集群**自动**检测 Master 挂了
- **自动选新 Master**（Slave 中投票）
- **自动切换**应用连接
- 至少 3 个 Sentinel（过半票决）

### 5.3 Redis Cluster

**真正的分布式**——数据分片（sharding）：

```
[Client]
   │
   ↓
[Cluster 16384 slot]
   │
   ├──→ [Master A] 持 0-5460 槽
   │     └──→ [Slave A1]（备份）
   ├──→ [Master B] 持 5461-10922 槽
   │     └──→ [Slave B1]
   └──→ [Master C] 持 10923-16383 槽
         └──→ [Slave C1]
```

- **16384 个 hash slot** 分给多个 Master
- Key 用 `CRC16(key) % 16384` 算在哪个槽
- 每个 Master 有 1+ 个 Slave 备份
- **自动故障转移**（类似 Sentinel）

### 5.4 选型

| 规模 | 架构 |
|------|------|
| < 10G 数据 | 单机 |
| < 100G 读写分离 | Master + 多个 Slave + Sentinel |
| > 100G | Redis Cluster |
| 超大规模 | Codis / Redis Enterprise |

## 六、常见使用场景

### 6.1 缓存

```python
# 读
def get_user(user_id):
    key = f'user:{user_id}'
    cached = redis.get(key)
    if cached:
        return json.loads(cached)  # 命中缓存
    
    # 未命中，查 DB
    user = db.query_user(user_id)
    redis.setex(key, 3600, json.dumps(user))  # 缓存 1 小时
    return user
```

### 6.2 分布式锁

```bash
# 加锁
SET lock:order_123 "uuid" NX EX 10

# 解锁（Lua 保证原子）
if redis.call("get", KEYS[1]) == ARGV[1] then
    return redis.call("del", KEYS[1])
end
```

### 6.3 限流

```python
# 滑动窗口限流
def is_allowed(user_id, max_per_min=60):
    key = f'rate:{user_id}:{int(time.time() // 60)}'
    count = redis.incr(key)
    redis.expire(key, 60)
    return count <= max_per_min
```

### 6.4 排行榜

```bash
ZADD leaderboard 100 "alice" 200 "bob" 300 "charlie"
ZREVRANGE leaderboard 0 9 WITHSCORES  # Top 10
```

### 6.5 消息队列

Redis 5+ 的 **Stream** 类型：

```bash
# 生产
XADD mystream * field1 value1 field2 value2

# 消费
XREAD BLOCK 0 STREAMS mystream $
```

详见 [06 - 消息队列 MQ](/server-base/06-消息队列MQ)。

## 七、缓存三大问题

### 7.1 缓存穿透（Cache Penetration）

**问题**：查询一个**根本不存在**的数据，缓存永远不命中，每次都查 DB。

**场景**：黑客用不存在的 user_id 查用户，DB 被打爆。

**解决**：
- **空值缓存**：`user:99999` → null，缓存 5 分钟
- **布隆过滤器**：先查布隆，不在直接返回

### 7.2 缓存击穿（Cache Breakdown）

**问题**：某个**热点 key** 过期瞬间，**大量请求**同时打到 DB。

**场景**：某明星离婚，缓存过期，所有请求同时查 DB。

**解决**：
- **永不过期**：不设 TTL，后台异步更新
- **互斥锁**：只让一个请求查 DB，其他等待
- **逻辑过期**：value 里带过期时间，异步刷新

### 7.3 缓存雪崩（Cache Avalanche）

**问题**：**大量 key 同时过期**（或 Redis 挂了），所有请求打 DB。

**场景**：所有缓存都设 1 小时过期，1 小时后全失效。

**解决**：
- **过期时间加随机值**：`EX 3600 + random(0, 600)`（错峰过期）
- **Redis 高可用**：Cluster 模式
- **多级缓存**：本地缓存 + Redis
- **熔断降级**：DB 压力大时返回默认数据

## 八、分布式锁

详见 [02 - 分布式](/server-base/02-分布式) 第七节，这里给 Redis 版本：

### 8.1 单 Redis 节点

```python
import uuid
import time

def acquire_lock(lock_name, expire=10):
    identifier = str(uuid.uuid4())
    # NX: 只在 key 不存在时设置
    # EX: 过期时间（秒）
    if redis.set(lock_name, identifier, nx=True, ex=expire):
        return identifier
    return None

def release_lock(lock_name, identifier):
    # Lua 脚本：get + del 原子
    lua = """
    if redis.call('get', KEYS[1]) == ARGV[1] then
        return redis.call('del', KEYS[1])
    else
        return 0
    end
    """
    redis.eval(lua, 1, lock_name, identifier)
```

### 8.2 Redlock（多 Redis 节点）

**问题**：单 Redis 挂了怎么办？主从切换时锁可能丢。

**Redlock 算法**：

1. 拿当前时间 T1
2. 依次向 N（≥3）个 Redis 节点申请锁
3. 拿全部用时 < 锁过期时间，且过半数成功
4. 真正获得锁（有效时间 = 过期 - 拿锁耗时）
5. 失败时**全部释放**

```python
from rediscluster import RedisCluster

nodes = [
    {'host': 'redis1', 'port': 6379},
    {'host': 'redis2', 'port': 6379},
    {'host': 'redis3', 'port': 6379},
]

# Redisson 库封装了 Redlock
from redlock import Redlock
redlock = Redlock(nodes)
lock = redlock.lock("order_123", 10000)  # 锁 10 秒
if lock:
    try:
        # 业务逻辑
        pass
    finally:
        redlock.unlock(lock)
```

## 九、淘汰策略（Eviction）

内存满了怎么办？

| 策略 | 行为 |
|------|------|
| **noeviction**（默认）| 报错，不淘汰 |
| **allkeys-lru** | 淘汰最少使用的 key（**最常用**）|
| **allkeys-lfu** | 淘汰最不经常使用的（Redis 4+）|
| **volatile-lru** | 在带过期时间的 key 里 LRU |
| **volatile-ttl** | 淘汰最快过期的 |
| **allkeys-random** | 随机淘汰 |

```conf
# redis.conf
maxmemory 2gb
maxmemory-policy allkeys-lru
```

## 十、Redis vs Memcached

| 维度 | Redis | Memcached |
|------|-------|-----------|
| 数据结构 | 丰富 | 仅 String |
| 持久化 | ✅ | ❌ |
| 集群 | ✅ Cluster | 一致性 hash |
| 性能 | 极高 | 极高 |
| 适合 | 大多数场景 | 纯缓存场景 |

> **新项目选 Redis**——功能多、生态好、工具全。

## 速查表

| 需求 | 命令 / 配置 |
|------|------------|
| 字符串 | `SET key value EX 60` |
| 哈希 | `HSET key field value` |
| 列表 | `LPUSH` / `RPOP` |
| 集合 | `SADD` / `SINTER` |
| 有序集合 | `ZADD` / `ZREVRANGE` |
| 分布式锁 | `SET key uuid NX EX 10` |
| 原子操作 | Lua 脚本 |
| 持久化 | `save 3600 1` / `appendonly yes` |
| 主从 | `replicaof master-ip port` |
| 淘汰 | `maxmemory-policy allkeys-lru` |

## 常见陷阱

- **❌ 当数据库用**：Redis 是内存存储，**不能当主库**。丢了不心疼的数据才行。
- **❌ 存大 value**：Redis 单 key 最好 < 1MB，**大 value 阻塞主线程**。
- **❌ 用 KEYS 查**：生产环境**绝对禁止** `KEYS *`，会阻塞。
  - 用 `SCAN` 替代。
- **❌ 缓存无过期时间**：内存爆。**所有 key 都设 TTL**。
- **❌ 分布式锁不带过期**：进程挂了锁永远不释放。**必带 EX**。
- **❌ 解锁不验证身份**：可能误删别人的锁。**用 Lua 脚本 get+del**。
- **❌ 不设淘汰策略**：内存爆了写不进。**设 `maxmemory-policy`**。
- **❌ 大事务 / 多 key 写**：用 `MULTI/EXEC` 或 Lua 脚本，**别用一堆 SET**。

## 小结

- **Redis = 内存 KV 存储**，速度快（10万+ QPS）
- **数据结构丰富**：String / Hash / List / Set / ZSet / Stream 等
- **持久化**：RDB（快照）/ AOF（日志）
- **高可用**：主从 + Sentinel（自动切换）/ Cluster（分布式）
- **场景**：缓存、分布式锁、限流、排行榜、MQ、ID
- **缓存三大问题**：穿透（空值/布隆）/ 击穿（互斥锁/永不过期）/ 雪崩（错峰过期）
- **分布式锁**：单 Redis（SET NX EX）/ Redlock（多节点）
- **淘汰策略**：`allkeys-lru` 最常用

下一章讲服务端的「**事件流管道**」——Kafka，详见 [05 - Kafka](/server-base/05-Kafka)。
