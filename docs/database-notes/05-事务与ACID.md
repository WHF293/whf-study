# 第 5 章：事务与 ACID

## 本章概述

> A 给 B 转账 100 元 = 「A 扣 100」+「B 加 100」两条 UPDATE。如果扣完钱服务器断电，加钱没执行——100 元凭空消失，用户要投诉到倒闭。**事务（Transaction）**就是数据库保证「一组操作要么全成功、要么全当没发生过」的机制，面试必考的 ACID 四特性就是它的说明书。本章以转账为主线讲透事务，并给出 Node.js（mysql2）和 MongoDB 两套可直接抄的代码。

> MySQL 事务官方文档：https://dev.mysql.com/doc/refman/8.0/en/commit.html
> mysql2 事务 API：https://github.com/sidorares/node-mysql2
> MongoDB 事务官方文档：https://www.mongodb.com/docs/manual/core/transactions/

## 从一个会丢钱的事故讲起

转账拆成两条 SQL：

```sql
UPDATE accounts SET balance = balance - 100 WHERE user_id = 'A';  -- A 扣钱
UPDATE accounts SET balance = balance + 100 WHERE user_id = 'B';  -- B 加钱
```

危险时刻表：

```text
时刻1: 执行「A 扣钱」→ 成功（A 少了 100，落库）
时刻2: 执行「B 加钱」之前……
       ├─ 服务器断电 / 进程崩溃
       ├─ 第二条 SQL 报错（B 被删号了 / 连接断了）
       └─ 代码在这中间 throw 了
结果: A 的 100 元消失了，B 没收到钱
```

前端类比，你其实早就见过这种「一半完成」的烂摊子：

```js
// 两次 setState，第二个抛错 → 状态改了一半，UI 不一致
setUserName(newName);          // 成功
setUserAvatar(avatarUrl);      // 抛错 → 名字改了头像没改
```

在 React 里你可能有惰性处理，但钱不能「差不多」。事务的解法：**把两条 SQL 包进一个「要么全做要么全不做」的包裹里**。

```sql
BEGIN;                                                          -- 开个包裹
UPDATE accounts SET balance = balance - 100 WHERE user_id = 'A';
UPDATE accounts SET balance = balance + 100 WHERE user_id = 'B';
COMMIT;                                                         -- 封箱生效
-- 中途任何一步出问题：ROLLBACK; → 撕掉包裹，恢复到 BEGIN 之前
```

## ACID 四特性逐个讲

面试标准题「说说 ACID」。逐个用转账 + 前端类比过一遍：

### A - Atomicity 原子性：全做或全不做

**事务是最小执行单位，不可分割**。要么两条 UPDATE 都生效，要么都不生效，不存在「扣了钱没加钱」的中间态。

类比：网购下单 = 扣库存 + 创建订单 + 扣余额。你不会接受「钱扣了订单没创建」。事务就是把这些步骤捆成一个原子操作——**类似 Promise.all 的语义：一个失败，全部算失败**（准确说 Promise.all 是其余不再继续，事务是已做的也撤销，更像「全有或全无」的数据库版本）。

### C - Consistency 一致性：数据从一个合法状态到另一个合法状态

事务执行前后，**数据的业务规则始终成立**。转账前 A+B 共 200 元，转账后 A+B 还是 200 元——钱不会凭空多出或消失。如果某个事务试图把余额改成 -50 而业务规定余额不能为负，这个事务就该失败回滚。

类比：React 里无论怎么 setState，最终渲染出的 UI 必须是「合法的组件树」。一致性是**目的**，A、I、D 是实现它的手段。

### I - Isolation 隔离性：并发事务互不干扰

A 转 B 的同时，C 也在转 D，两个事务在数据库看来应该像先后执行一样，**不能互相看到对方的中间状态**（比如看到「A 已扣钱但 B 还没到账」的瞬间）。

类比：多人协作编辑文档，如果每人开自己的「草稿副本」，最后由系统合并提交——每个人编辑时看到的都是自己的完整版本，不会被别人的半成品干扰。具体「隔离到什么程度」由隔离级别决定，后面讲。

### D - Durability 持久性：COMMIT 了就永久生效

一旦 `COMMIT` 成功，哪怕下一秒断电重启，这笔转账也一定在。数据库靠 **WAL（预写日志）**实现：提交前先把变更写进日志文件再落盘——类比前端「先 localStorage.setItem 持久化再改内存状态」，断电重启后从日志恢复。

一句话总结（面试可直接背）：**原子性保证全做全不做；一致性保证业务规则不被破坏；隔离性保证并发互不干扰；持久性保证提交了就不丢**。

## BEGIN / COMMIT / ROLLBACK 三板斧

```sql
BEGIN;      -- 开启事务（也可以写 START TRANSACTION）
UPDATE accounts SET balance = balance - 100 WHERE user_id = 'A';
UPDATE accounts SET balance = balance + 100 WHERE user_id = 'B';
COMMIT;     -- 提交：两条改动一起永久生效
```

出问题时：

```sql
BEGIN;
UPDATE accounts SET balance = balance - 100 WHERE user_id = 'A';
-- 发现 B 账户被冻结了，不能加钱
ROLLBACK;   -- 回滚：A 的扣款被撤销，一切恢复原样
```

补充两个细节：

- **自动提交（autocommit）**：MySQL 默认每条 SQL 都是一个微型事务（执行完自动 COMMIT）。所以你平时单条 UPDATE 感知不到事务——只有把多条语句显式包进 BEGIN...COMMIT 才是「用户态事务」。
- **隐式回滚**：事务进行中连接断开 / 进程崩溃，数据库会自动 ROLLBACK 该连接未提交的事务。这就是「崩了也不会丢钱」的兜底。

## Node.js 实战：mysql2 转账事务

重点来了，这是前端写全栈时真正要落地的代码。核心：**事务必须跑在同一个 connection 上**（不能用连接池随机取连接的 `pool.query`）。

```js
const mysql = require('mysql2/promise');

const pool = mysql.createPool({
  host: 'localhost',
  user: 'root',
  password: '123456',
  database: 'shop',
  waitForConnections: true,
  connectionLimit: 10,
});

async function transfer(fromUserId, toUserId, amount) {
  // 1. 从连接池取一条专属连接，整个事务期间独占它
  const conn = await pool.getConnection();
  try {
    // 2. 开启事务：从此到 COMMIT，中间所有 SQL 都跑在 conn 上
    await conn.beginTransaction();

    // 3. A 扣钱（顺带校验余额，affectedRows=0 说明余额不足或账户不存在）
    const [deductResult] = await conn.execute(
      'UPDATE accounts SET balance = balance - ? WHERE user_id = ? AND balance >= ?',
      [amount, fromUserId, amount]
    );
    if (deductResult.affectedRows === 0) {
      throw new Error('余额不足或账户不存在');  // 抛错 → 进 catch → 回滚
    }

    // 4. B 加钱
    const [addResult] = await conn.execute(
      'UPDATE accounts SET balance = balance + ? WHERE user_id = ?',
      [amount, toUserId]
    );
    if (addResult.affectedRows === 0) {
      throw new Error('收款账户不存在');
    }

    // 5. 全部成功 → 提交，改动永久生效
    await conn.commit();
    return { success: true };
  } catch (err) {
    // 6. 任何一步失败 → 回滚，已执行的改动全部撤销
    await conn.rollback();
    throw err;
  } finally {
    // 7. 无论成败，必须把连接还给池！
    //    不释放 → 连接泄漏 → 池耗尽 → 整个服务卡死
    conn.release();
  }
}
```

这段代码有四个必考细节：

1. **`pool.getConnection()` 而不是 `pool.query()`**：事务的 BEGIN、SQL、COMMIT 必须在同一个连接上。`pool.query()` 每次可能拿到不同连接，事务会直接失效（BEGIN 在连接 A，UPDATE 在连接 B，B 里的语句被 autocommit 立即提交）。
2. **try/finally 保证 `conn.release()`**：连接是稀缺资源，泄漏的连接不会自己回来。这是 Node 服务「跑着跑着所有接口超时」的经典元凶之一。
3. **用 `affectedRows` 做业务校验**：把「余额够不够」融进 WHERE 条件，而不是先 SELECT 再判断（先查后改有并发窗口，第 6 章细讲）。
4. **回滚后 throw**：让上层调用方知道失败并决定怎么响应（HTTP 4xx、重试等），事务代码不要吞错。

## 隔离级别通俗版：脏读 / 不可重复读 / 幻读

多个事务同时跑，互相能「看见」多少对方的中间状态？这就是隔离级别要解决的问题。用转账场景把三个经典问题讲清楚：

### 脏读：读到了别人没提交的数据（可能被回滚掉）

```text
事务1：A 扣 100（还没 COMMIT）
事务2：此时查 A 余额 → 读到了「已扣款」的 900 元，据此做了风控拦截
事务1：ROLLBACK（比如收款账户异常，扣款撤销）
结果：A 实际还是 1000 元，但事务2 拿着 900 这个「从未存在过的数字」做了决策
```

读到未提交的数据 = 读到「脏」数据。这是最低级的错误，MySQL 默认隔离级别下就不会发生。

### 不可重复读：同一事务里两次读同一行，结果不一样

```text
事务1：查 A 余额 → 1000 元
        （事务2 在此刻执行并提交了：A 扣 100，余额变 900）
事务1：再查 A 余额 → 900 元
结果：事务1 只不过是读两次余额，前后对不上，逻辑没法写
```

类比：一个函数执行到一半，依赖的全局变量被人改了——「读一致性」被破坏。MySQL 默认的 **REPEATABLE READ（可重复读）** 解决了它：事务开始后多次读同一行结果一致。

### 幻读：同一事务里两次按条件查，行数变了

```text
事务1：统计所有余额 < 100 的账户 → 10 行
        （事务2 此刻新注册并提交了一个余额 50 的新账户）
事务1：再查同样的条件 → 11 行（多了一个「幻影」行）
```

跟不可重复读的区别：那是「同一行的值变了」，这是「符合条件的行数变了」。MySQL 的 REPEATABLE READ 通过 MVCC + 间隙锁在很大程度上避免了幻读，日常开发不用纠结边界 case。

### 隔离级别怎么记

| 级别 | 能防住 | 通俗理解 |
| ---- | ------ | -------- |
| READ UNCOMMITTED | 什么都防不住 | 裸奔，别用 |
| READ COMMITTED | 脏读 | 只能看别人提交过的 |
| **REPEATABLE READ（MySQL 默认）** | 脏读 + 不可重复读 | 我事务里读到的世界定格在我开始那一刻 |
| SERIALIZABLE | 全防（含幻读） | 事务排队串行执行，最安全最慢 |

前端开发者记住这三句就够面试用：

1. MySQL 默认 **REPEATABLE READ**，Oracle/PostgreSQL 默认 READ COMMITTED；
2. 级别越高越安全也越慢（SERIALIZABLE 相当于给事务排队）；
3. 日常业务用默认级别即可，**知道三个「读」问题的名字和含义**比背级别细节重要。

```sql
-- 查看当前隔离级别
SELECT @@transaction_isolation;
-- 改成读已提交（极少需要改，知道命令即可）
SET SESSION transaction_isolation = 'READ-COMMITTED';
```

## MongoDB 的事务：4.0+ 支持但有条件

MongoDB 4.0 之前不支持多文档事务——这也是「重要交易数据选 MySQL」的原因之一。4.0+ 支持了，但写法和限制都值得注意。

```js
const { MongoClient } = require('mongodb');
const client = new MongoClient('mongodb://localhost:27017');

async function transfer(session, fromId, toId, amount) {
  const db = client.db('shop');
  const accounts = db.collection('accounts');

  // 事务内的所有操作都要显式传 session！
  const deduct = await accounts.updateOne(
    { _id: fromId, balance: { $gte: amount } },   // 条件里带余额校验
    { $inc: { balance: -amount } },
    { session }                                    // ← 关键
  );
  if (deduct.modifiedCount === 0) throw new Error('余额不足');

  const add = await accounts.updateOne(
    { _id: toId },
    { $inc: { balance: amount } },
    { session }                                    // ← 关键
  );
  if (add.modifiedCount === 0) throw new Error('收款账户不存在');
}

async function main() {
  // 1. 事务必须挂在 session 上
  const session = client.startSession();
  try {
    // 2. withTransaction：回调成功自动 commit，抛错自动 abort
    await session.withTransaction(async () => {
      await transfer(session, 'A', 'B', 100);
    });
  } finally {
    // 3. 用完关 session
    await session.endSession();
  }
}
```

对照 MySQL 版，心智上完全同构：`session.withTransaction` ≈ `beginTransaction + commit + rollback`，每个操作传 `session` ≈ 每条 SQL 用同一个 `conn`。

### 三个必须知道的限制

1. **单机模式不支持事务，必须是副本集（Replica Set）**——你本地 `docker run mongo` 起的单机实例，一开事务就报错。开发环境要起副本集（一条命令：`docker run mongo --replSet rs0` 再 `rs.initiate()`，或直接用 Atlas 免费集群）。**面试常考：MongoDB 事务为什么需要副本集？**——事务需要稳定的日志与恢复机制，副本集才有这套基础设施。
2. **默认 60 秒超时**：长事务会被强制中止，别在事务里做慢操作（调外部接口、发 HTTP 请求是大忌）。
3. **性能明显低于单文档操作**：能用「单文档原子性」解决的，不要上多文档事务。比如把「订单 + 明细」设计成一个嵌套文档，一次 `updateOne` 天然原子——这也是 MongoDB 建模哲学（第 8 章展开）。

## 常见陷阱与最佳实践

- **事务不是越长越安全，是越短越好**：事务持有锁（第 6 章），拖得越长并发越差。事务里绝不调外部 API / 发消息 / sleep——「在事务里调了个 HTTP 接口超时」是慢事务的经典事故。
- **忘了 `conn.release()`**：finally 里必须释放连接。泄漏的连接会拖死整个连接池，表现为全站接口随机超时。
- **用 `pool.query()` 跑事务**：多条语句散落在不同连接上，事务形同虚设还不会报错——数据不一致的隐形炸弹。事务一律 `getConnection` + 全程用 `conn`。
- **先 SELECT 判断再 UPDATE**：「查余额够不够 → 再扣」两步之间别人可能已经把钱扣走。把校验条件写进 UPDATE 的 WHERE 里，靠 affectedRows 判断（本章代码示范的写法）。
- **事务内捕获错误却吞掉不回滚**：catch 里至少 `rollback()` 再重新抛出，否则部分改动会被 autocommit 掉。
- **能不用多文档事务就不用（MongoDB）**：优先靠单文档原子性建模；事务是兜底手段不是日常手段。
- **别滥用事务包只读查询**：单条 SELECT 没必要 BEGIN/COMMIT；批量只读统计加事务也不会更快。

## 速查表

| 概念 | MySQL | MongoDB | 说明 |
| ---- | ----- | ------- | ---- |
| 开启事务 | `BEGIN` / `conn.beginTransaction()` | `session.startSession()` + `withTransaction` | 一组操作打包 |
| 提交 | `COMMIT` / `conn.commit()` | 回调成功自动 commit | 永久生效 |
| 回滚 | `ROLLBACK` / `conn.rollback()` | 回调抛错自动 abort | 全部撤销 |
| 前置条件 | 无 | 需要副本集 | 单机不支持 |
| 默认隔离级别 | REPEATABLE READ | 快照隔离（类似） | 防脏读/不可重复读 |
| 事务超时 | innodb_lock_wait_timeout 等 | 默认 60s | 别在事务里做慢事 |
| Node 连接 | `pool.getConnection()` 独占 conn | 全程传 `session` | 必须同一连接/会话 |

ACID 速记：**A**tomic 全做全不做 / **C**onsistent 业务规则不破 / **I**solated 并发互不扰 / **D**urable 提交永不丢。

## 小结

本章以转账为主线讲透了事务：多条 SQL 必须「同生共死」，用 BEGIN/COMMIT/ROLLBACK 包裹；ACID 四特性分别是原子性（全做全不做）、一致性（规则不破）、隔离性（并发不扰）、持久性（提交不丢）；Node.js 里要用 `pool.getConnection()` 独占连接跑事务且 finally 释放；隔离级别记住脏读/不可重复读/幻读三个问题和 MySQL 默认 REPEATABLE READ 即可；MongoDB 4.0+ 用 session + withTransaction 实现事务，但需要副本集、有超时限制、性能不如单文档原子操作。

事务解决了「一批操作要么全做要么全不做」，但还有一个问题它管不了：两个事务**同时**改同一行（比如秒杀扣库存），谁先谁后？这就是下一章「锁」的领地。

下一章：[第 6 章：锁：乐观锁与悲观锁](06-锁乐观锁与悲观锁.md)
