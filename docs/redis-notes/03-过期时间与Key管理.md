# 第 3 章：过期时间与 Key 管理

## 本章概述

> 用 JS 存缓存时你一定手写过这种代码：存的时候带个时间戳，读的时候判断 `Date.now() - saved.at > 5 * 60 * 1000` 就当它过期。Redis 把这套逻辑内建了——每个 key 都可以挂一个倒计时，到点由 Redis 自动删除，你的代码一行判断都不用写。本章除了过期时间（TTL），还要聊聊那些不显眼但天天用的 Key 管理命令，以及一个能让你线上 Redis 卡死的危险命令。

> 官方文档：https://redis.io/docs/latest/
> EXPIRE 命令详解：https://redis.io/docs/latest/commands/expire/
> 键空间扫描（SCAN）：https://redis.io/docs/latest/commands/scan/

## 过期时间：EXPIRE / TTL / PERSIST

### EXPIRE：给 key 上发条

```text
# EXPIRE key 秒数 —— 设置生存时间（Time To Live）
127.0.0.1:6379> SET session:abc123 "user:1001"
OK
127.0.0.1:6379> EXPIRE session:abc123 60
(integer) 1          # 1 = 设置成功；0 = key 不存在
```

### TTL：查还剩几秒

```text
127.0.0.1:6379> TTL session:abc123
(integer) 58          # 还剩 58 秒

# 返回值有三种特殊含义，务必记住：
#   -1  → key 存在，但没设过期时间（永生）
#   -2  → key 不存在（或已经过期被删了）
#  >=0  → 剩余秒数
```

这个 `-2` 和 JS 里 `undefined` 的感觉很像——「查无此 key」。而 `-1` 是「存在但永不过期」，别把两者搞混。

### PERSIST：取消过期，变回永生

```text
127.0.0.1:6379> PERSIST session:abc123
(integer) 1
127.0.0.1:6379> TTL session:abc123
(integer) -1          # 现在它不会过期了
```

### 毫秒级兄弟

`PEXPIRE / PTTL / PEXPIREAT` 是毫秒精度版本，用法一致。日常秒级够用，写限流器这种毫秒敏感的场景才需要。

### EXPIREAT：到点过期

设置一个绝对时间戳（Unix 秒），到那个时刻过期。适合「固定截止时间」的场景：

```text
# 今晚 24 点整失效的活动缓存（1726099200 换算成你的目标时间戳）
127.0.0.1:6379> SETACT coupon:flash "..." 
127.0.0.1:6379> EXPIREAT coupon:flash 1726099200
(integer) 1
```

### SET 的 EX 选项：设置 + 过期一步到位

第 2 章的 SET 还有个没摊开的用法——**一条命令完成「存值 + 设过期」**，这是实际开发中 99% 的写法：

```text
# SET key value EX 秒数
127.0.0.1:6379> SET session:xyz "user:1002" EX 1800
OK
127.0.0.1:6379> TTL session:xyz
(integer) 1800

# 毫秒版：PX
127.0.0.1:6379> SET ratelimit:user:1001 1 PX 60000
OK

# 还能组合 NX：只在不存在时设置，且带过期 —— 分布式锁的雏形！
127.0.0.1:6379> SET lock:order:9 "token-abc" NX EX 10
OK
```

为什么不推荐 `SET` 完再单独 `EXPIRE`？因为这是两条命令，如果进程在两条之间挂了，就留下一个**永不过期的脏 key**。`SET ... EX` 是原子的，不存在这个窗口。前端类比：

```js
// 两步操作，中间可能被打断（比如页面关闭）
localStorage.setItem('token', t);
setTimeout(() => localStorage.removeItem('token'), 1800_000);  // 页面早关了，token 永远留着

// SET EX ≈ 一个自带过期时间的 storage，写入即声明生命周期，谁来执行都不怕中断
```

### 改值会重置 TTL 吗？——会踩的坑

规则要记牢：

```text
1. 对 key 重新 SET 值      → TTL 被清空（变回永生）！
2. EXPIRE 重复调用         → 覆盖旧的，重新倒计时
3. 对 Hash/List/Set 的元素操作（HSET/LPUSH/SADD）→ 不影响整个 key 的 TTL
4. RENAME 改名             → TTL 跟着走
```

第 1 条最坑：缓存更新时无脑 `SET key newValue`，过期时间就悄悄丢了，脏数据永生。正确姿势是更新时也带上 `EX`：

```text
127.0.0.1:6379> SET cache:user:1001 '{"name":"蜜璃"}' EX 600   # 每次更新都带 EX
```

### 过期删除策略：一句话认知

「设了 TTL，Redis 到点就立刻删吗？」——不一定，Redis 用两种策略配合：

1. **惰性删除**：key 过期了先留着，等下次有人访问它时检查发现过期才删（访问时顺手检查，零成本）
2. **定期删除**：后台周期性随机抽查一批设了 TTL 的 key，把其中已过期的删掉（兜底清理没人访问的过期 key）

一句话认知：**过期 key 不保证准点消失，但保证不再被读到（GET 一个已过期 key 返回 nil）**。所以业务逻辑只管「读到 nil = 未命中」，不用担心读到已过期数据。深究源码不在本系列范围。

### 经典应用：登录会话

```text
# 用户登录，生成会话，30 天有效
127.0.0.1:6379> SET sess:abc123 '{"userId":1001}' EX 2592000
OK

# 每次请求校验：GET sess:abc123，有值就续期（滑动过期）
127.0.0.1:6379> EXPIRE sess:abc123 2592000
(integer) 1

# 30 天没访问 → 自动消失 → 强制重新登录。不用写任何清理代码！
```

## Key 命名规范：冒号分层

第 2 章你已经被 `user:1001:cart` 这种 key 刷屏了，现在正式说清楚为什么。

Redis 是一个**扁平的全局 key 空间**——没有数据库、没有表、没有命名空间，所有 key 平铺在一起。就像一个巨大的全局对象：

```js
// 所有人共用一个全局对象，key 不规范就是灾难
globalThis['abc'] = '谁存的？';
globalThis['user_1001_cart_9527'] = '猜猜这是什么';
```

社区约定用**冒号分层**，类比前端的 **BEM 命名**（`block__element--modifier`）：

```text
业务:对象ID:属性

user:1001                 # Hash，用户1001的资料
user:1001:cart            # Hash，用户1001的购物车
user:1001:friends         # Set，好友列表
article:888:views         # String，文章888的浏览量
article:888:likes         # Set，点赞用户集合
rank:game:daily           # ZSet，每日游戏排行
sess:abc123               # String，会话
```

对照 BEM 的感觉：

```css
/* BEM: block__element--modifier */
.user__cart--checked { ... }
```

```text
/* Redis: 业务:ID:属性（用 : 分层） */
user:1001:cart
```

命名建议清单：

- 全小写，单词短小，冒号分层 2~4 层为宜
- key 里放「会变化的维度」：用户 id、文章 id、日期（`rank:game:2026-09-07` 做按天分区）
- 项目多人共用一个 Redis 时，最外层加项目前缀：`myapp:user:1001`
- 不要在 key 里放中文/空格（技术上可行，排查和工具支持都不友好）
- 过长的 key 浪费内存，过短的 key 牺牲可读性（`u:1:c` 省内存但三个月后没人看得懂）——个人项目选可读性

另外有一个「空数据库里的隐形库」——`SELECT n` 可以切换 16 个逻辑数据库（默认 db0），但官方新版本已不建议使用（Redis Cluster 直接砍掉了它），把它忘了就好，靠 key 前缀分区才是正道。

## EXISTS / TYPE / DEL：日常三件套

```text
# EXISTS：key 是否存在（可查多个，返回存在的数量）
127.0.0.1:6379> EXISTS user:1001
(integer) 1
127.0.0.1:6379> EXISTS user:9999
(integer) 0

# TYPE：这个 key 是什么类型 —— 排查 WRONGTYPE 报错的第一步
127.0.0.1:6379> TYPE user:1001
hash
127.0.0.1:6379> TYPE article:888:views
string

# DEL：删除 key（不管什么类型，整个删掉）
127.0.0.1:6379> DEL user:1001
(integer) 1          # 删了 1 个
127.0.0.1:6379> DEL user:1001 user:1002
(integer) 0          # 都不存在，删了 0 个

# UNLINK：DEL 的异步版 —— 删大 key 时先把引用断开，慢慢回收，不阻塞主线程
127.0.0.1:6379> UNLINK big:hash:key
(integer) 1
```

JS 对照，一眼懂：

```js
obj[key] !== undefined;   // EXISTS key
typeof obj[key];          // TYPE key（结构体的"形状"）
delete obj[key];          // DEL key
```

`DEL` 和 `UNLINK` 的区别值得强调：Redis 单线程，`DEL` 一个百万元素的大集合要同步清理完才能处理下一条命令——期间所有请求排队（主线程卡死，就像 JS 里跑了个大同步循环）。**生产环境删大 key 一律用 `UNLINK`。**

## KEYS 的危险与 SCAN

### KEYS：看起来美好，实则危险

```text
# 按模式查所有匹配的 key
127.0.0.1:6379> KEYS user:*
1) "user:1001"
2) "user:1001:cart"
...

127.0.0.1:6379> KEYS *
1) ...所有 key，一个不落全部返回
```

为什么危险？**KEYS 是 O(N) 全量扫描，扫描期间阻塞整个 Redis。** 库里有 100 万个 key，一次 `KEYS *` 可能让所有业务请求卡顿几秒。类比你在 JS 主线程跑了：

```js
// 页面有 100 万条数据，你跑了这个——UI 冻住，什么都点不了
for (const item of allData) {
  result.push(item.match(pattern));
}
```

事故剧本（真实发生过无数次）：开发同学在线上排查问题，顺手在运维工具里敲了 `KEYS *`，Redis 卡 3 秒，排队中的请求超时雪崩，业务故障。所以铁律：**线上环境禁用 KEYS，包括 `KEYS user:*` 这种看起来"范围小"的写法——它同样要扫全库才能知道匹配哪些。**

个人学习、本地开发、key 总数几千以内：随便用，没问题。

### SCAN：分批游标遍历

SCAN 是安全替代品——**每次只捞一小批，把游标交还给你，下次接着来**。有点像分页，但页码是一个不透明的游标值：

```text
# SCAN 游标 模式 COUNT 每批数量
# 从游标 0 开始
127.0.0.1:6379> SCAN 0 MATCH user:* COUNT 100
1) "34"                       # 下一批的游标
2) 1) "user:1001"             # 本批捞到的 key
127.0.0.1:6379> SCAN 34 MATCH user:* COUNT 100
1) "0"                        # 游标回到 0，遍历结束！
2) 1) "user:1001:cart"
```

规则：从 `SCAN 0` 开始，拿返回的新游标继续 SCAN，直到游标再次返回 `0`——一轮完整遍历结束。每批只花微秒，批与批之间 Redis 可以正常处理其他请求，不阻塞。

JS 类比——像处理超大数组的分片模式：

```js
// 处理 100 万条数据不冻住主线程：分片 + 让出执行权
async function processChunked(arr, size = 100) {
  for (let i = 0; i < arr.length; i += size) {
    handle(arr.slice(i, i + size));
    await new Promise(r => setTimeout(r));   // SCAN 的"批与批之间"就是这个感觉
  }
}
```

注意两点：

1. **COUNT 是提示不是承诺**——返回数量可能略多略少，无所谓，接着扫就是
2. **SCAN 不保证快照一致性**——遍历期间被改动的 key 可能漏掉或重复出现，对"清理临时 key"这类任务完全够用；要强一致就别指望遍历，改用明确的一组 key

第 2 章说过的大集合遍历，对应家族成员：`SSCAN`（Set）、`HSCAN`（Hash）、`ZSCAN`（ZSet），用法同 SCAN 只是多了个 key 参数：

```text
127.0.0.1:6379> HSCAN user:1001 0 COUNT 10
```

## FLUSHDB：最后的大杀器（慎之又慎）

```text
# 清空当前数据库的所有 key —— 数据库里一颗核弹
127.0.0.1:6379> FLUSHDB
OK

# FLUSHALL 清空所有数据库（如果用了 SELECT 多 db）
```

本地学习随便炸，生产环境敲这个之前先想三秒你连的是哪个环境。不少工具默认连着生产 Redis，命令行历史里的 `FLUSHALL` 就是事故报告素材。

## 常见陷阱与最佳实践

- **SET 覆盖清空 TTL**：更新缓存值时忘带 `EX`，key 变永生，脏数据赖着不走。养成习惯：**所有 SET 缓存必带 EX**。
- **线上跑 KEYS * / KEYS pattern**：单线程会被全量扫描卡住。线上遍历一律 SCAN。如果团队用 redis-cli 脚本，考虑直接 `rename-command KEYS ""` 禁用它（第 7 章配置里讲）。
- **DEL 大 key 阻塞**：删除可能很大的 key（用户全部粉丝、历史日志）用 `UNLINK`。
- **把 TTL -1 和 -2 搞混**：`-1` 是「永不过期」，`-2` 是「不存在」。判断「缓存未命中」用 GET 是 nil，别用 TTL。
- **key 命名随缘**：`set1`、`temp`、`data_2024_new` 三个月后没人认识。今天就定好 `业务:id:属性` 的冒号规范，配 BEM 的肌肉记忆来记。
- **以为 EXPIREAT 的时间戳是毫秒**：`EXPIREAT` 收秒，`PEXPIREAT` 才是毫秒。JS 里 `Date.now()` 是毫秒，别直接喂给 `EXPIREAT`。
- **以为过期 key 会准点消失**：过期删除是惰性 + 定期，不精确到点。但已过期 key 一定读不到，业务逻辑无感。真正要小心的是**监控内存**——大量过期但未被清理的 key 仍占内存。
- **在 Redis 里 SELECT 切库做"环境隔离"**：test 环境用 db1、prod 用 db0？踩雷重灾区。用不同实例或至少不同 key 前缀隔离。

## 速查表

| 命令 | 作用 | JS 类比 |
| ---- | ---- | ---- |
| `EXPIRE key 秒` | 设置生存时间 | setTimeout 自动 delete |
| `PEXPIRE key 毫秒` | 毫秒版 | 同上 |
| `EXPIREAT key 时间戳(秒)` | 到固定时刻过期 | — |
| `TTL key` | 剩余秒数（-1 永生 / -2 不存在） | — |
| `PTTL key` | 剩余毫秒 | — |
| `PERSIST key` | 取消过期 | clearTimeout |
| `SET k v EX 秒` | 存值 + 过期一步到位（推荐） | — |
| `SET k v PX 毫秒` | 毫秒版 | — |
| `SET k v NX EX 秒` | 不存在才设 + 过期（锁雏形） | `??=` |
| `EXISTS key [key...]` | 是否存在 | `key in obj` |
| `TYPE key` | 查类型 | `typeof` |
| `DEL key [key...]` | 同步删除 | `delete obj[k]` |
| `UNLINK key` | 异步删除（大 key 用它） | — |
| `RENAME key newkey` | 改名（TTL 保留） | — |
| `KEYS pattern` | 全量模式匹配（**线上禁用**） | — |
| `SCAN 游标 MATCH m COUNT n` | 分批游标遍历 | 分片处理大数组 |
| `HSCAN / SSCAN / ZSCAN` | 集合类的分批遍历 | — |
| `FLUSHDB` / `FLUSHALL` | 清库 / 清所有库（危险） | `obj = {}` |

## 小结

本章给 Redis 的「自动清理」和「日常管理」补齐了：TTL 三件套（EXPIRE/TTL/PERSIST）+ 万能的 `SET ... EX`（以后你写的每一条缓存 SET 都应该带上它）；冒号分层命名法（当 BEM 来记）；EXISTS/TYPE/DEL 三件套；以及两条保命铁律——线上遍历用 SCAN 不用 KEYS，删大 key 用 UNLINK 不用 DEL。

命令行的功课到这里就齐了。下一章我们回到最熟悉的领域——打开 VS Code，用 ioredis 把前面所有命令变成 Node.js 里一行行的函数调用，并把它封装成一个能直接抄进项目的 TypeScript 工具模块。

下一章：[第 4 章：Node.js 连接 Redis](04-Nodejs连接Redis.md)
