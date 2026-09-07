# 第 1 章：初见数据库：MySQL vs MongoDB

## 本章概述

> 你写的每一个用户、每一篇文章、每一笔订单，最终都要有个「家」——存放它们、供你快速查找的地方，这就是数据库。前端最常遇到的两个「家」：MySQL（关系型）和 MongoDB（文档型）。本章建立两者的心智模型，让你以后面对「这个项目该用哪个」时不再抓瞎，也为后面所有章节打地基。

> MySQL 官方文档：https://dev.mysql.com/doc/
> MongoDB 官方文档：https://www.mongodb.com/docs/
> Mongoose 文档：https://mongoosejs.com/

## 数据库到底是什么

一句话：**数据库是一个「保证数据不丢、支持高效查找」的、运行在服务器上的程序**。

你可能会想：存数据我用文件不就行了？`fs.writeFile('users.json', ...)`。想象三个场景：

```text
① 两个用户同时下单 → 同时读写 users.json → 数据互相覆盖丢失（并发问题）
② 写到一半服务器断电 → 文件写了一半损坏（持久性问题）
③ 100 万条数据里找 userId=8899 → 每次都全量读文件遍历（性能问题）
```

数据库就是用来专业解决这三件事的：**并发控制（锁/事务）+ 持久化（日志机制）+ 高效查找（索引）**。记住这三个词，它们分别对应本系列的第 5~6 章、第 12 章和第 4 章。

## 两种心智模型：Excel 表格 vs JSON 文档

### MySQL：一切都是表格

MySQL 的世界里，数据长这样——**行列结构，像 Excel / 像二维数组**：

```text
users 表
┌────┬────────┬─────┬──────────────────────┐
│ id │ name   │ age │ email                │
├────┼────────┼─────┼──────────────────────┤
│ 1  │ 蜜璃   │ 19  │ mitsuri@example.com  │
│ 2  │ 炭治郎 │ 15  │ tanjiro@example.com  │
└────┴────────┴─────┴──────────────────────┘
```

关键约束：**每一列的类型和含义在建表时就定死了**（id 必须是整数、email 是字符串），所有行共享同一套列定义。这叫「schema（模式）先行」。

前端类比：

```ts
// MySQL 表 ≈ 一个强类型的二维数组
interface UserRow {
  id: number;
  name: string;
  age: number;
  email: string;
}
const users: UserRow[] = [];
// 想加一个新列（比如 phone）？必须先改表结构（ALTER TABLE），改的是「类型定义」
```

### MongoDB：一切都是 JSON 文档

MongoDB 的世界里，数据长这样——**文档（document），就是你天天打交道的 JSON 对象**：

```js
// users 集合（collection ≈ 表）
{
  _id: ObjectId('6501abc...'),
  name: '蜜璃',
  age: 19,
  email: 'mitsuri@example.com',
  hobbies: ['吃樱饼', '写代码'],   // ← 数组？随便存
  profile: { height: 167, power: '恋之呼吸' },  // ← 嵌套对象？随便存
}
{
  _id: ObjectId('6501abd...'),
  name: '炭治郎',
  age: 15,
  email: 'tanjiro@example.com',
  // ← 这条文档没有 hobbies 字段，也完全没问题！
}
```

关键差异：**同一集合里的文档可以有不同结构**，没有强制的列定义。这叫「schema 灵活」。

前端类比：

```ts
// MongoDB 集合 ≈ 一个宽松类型的对象数组
const users: Record<string, any>[] = [];
// 加字段？下一条文档直接写进去就行，旧的没有也不报错
```

### 一张对照表记牢

| 维度 | MySQL | MongoDB |
| ---- | ----- | ------- |
| 数据形态 | 表（行+列） | 集合（JSON 文档） |
| 结构约束 | schema 先行，列定死 | schema 灵活，字段随意 |
| 术语对照 | database / table / row / column | database / collection / document / field |
| 操作语言 | SQL（声明式） | 方法调用 / JSON 风格查询 |
| 强项 | 结构化数据、事务、复杂关联 | 灵活结构、快速迭代、嵌套数据 |
| 前端类比 | 强类型 TS 接口 | `Record<string, any>` |

## 怎么选：一个决策直觉

给一个够用的判断框架：

**选 MySQL，当你的数据——**
- 结构稳定、关系多：用户-订单-商品这种天然的多表关联
- 需要强事务：转账、扣库存、支付，错一分钱都不行
- 团队/公司主流栈是它（大多数公司的默认答案）

**选 MongoDB，当你的数据——**
- 结构多变、字段不固定：埋点日志、商品属性（不同类目字段不同）
- 嵌套深、JSON 形态天然：内容管理、配置、聊天记录
- 迭代快、想少碰 DDL：字段随需求野蛮生长

一个常见的真实分工：**核心交易数据放 MySQL（不能错），日志/内容/配置放 MongoDB（要灵活），热点缓存放 Redis（要快）**——三者配合而不是二选一。

另外补充一个行业事实：MySQL 和 MongoDB 在新版本中正在互相「抄作业」——MySQL 8.0 支持 JSON 列类型，MongoDB 4.0+ 也支持了多文档事务。选型边界在模糊，但心智模型的差异（表格 vs 文档）始终存在。

## 动手跑起来（Docker 一条命令）

不需要安装任何东西，用 Docker 起两个数据库（见 [Docker 笔记第 7 章](../docker-notes/07-常用软件一键容器化.md)）：

```bash
# MySQL：设置 root 密码为 123456
docker run -d --name mysql -p 3306:3306 \
  -e MYSQL_ROOT_PASSWORD=123456 \
  mysql:8.0

# MongoDB
docker run -d --name mongo -p 27017:27017 mongo:7
```

**MySQL 的连接方式**：它没有官方的交互命令行入口给业务用（mysql 客户端主要给管理用），日常开发用 GUI 工具或 Node 代码连接。常用 GUI：

- Navicat / DBeaver（通用，支持两者）
- MySQL Workbench（官方）
- MongoDB Compass（MongoDB 官方，强烈推荐）

**MongoDB 的连接方式**：`docker exec -it mongo mongosh` 可直接进入交互式 Shell（和 redis-cli 一个体验）：

```js
// mongosh 里直接写 JS
db.users.insertOne({ name: '蜜璃', age: 19 })
db.users.find({ name: '蜜璃' })
// 输出：[{ _id: ..., name: '蜜璃', age: 19 }]
```

看，MongoDB 的 Shell 直接说 JS——这就是它对前端友好的原因。

## 感受同一个需求在两种数据库里的样子

需求：「查询年龄大于 14 岁、名字含『炭』的用户，按年龄倒序」

**MySQL（SQL，声明式——只说『要什么』不说『怎么找』）：**

```sql
SELECT * FROM users
WHERE age > 14 AND name LIKE '%炭%'
ORDER BY age DESC;
```

**MongoDB（方法调用——像 filter + sort 的链式调用）：**

```js
db.users
  .find({ age: { $gt: 14 }, name: /炭/ })  // $gt = greater than
  .sort({ age: -1 });
```

前端类比：

```ts
users
  .filter(u => u.age > 14 && u.name.includes('炭'))
  .sort((a, b) => b.age - a.age);
```

是不是一模一样的思路？**查询的本质就是把「筛选条件」翻译成数据库听得懂的语言**。后面的章节无非是把这个翻译做得越来越精细。

## 常见陷阱与最佳实践

- **「MongoDB 不需要设计」的误解**：schema 灵活 ≠ 不需要设计。字段命名混乱、结构随意生长的集合，三个月后连自己都查不动。该有的建模思考一点不能少（第 8 章专讲）。
- **「MySQL 比 MongoDB 高级/低级」的站队**：两者是不同场景的答案，不是竞争对手的段位之争。开口就贬低其中一个，面试官会扣分。
- **把 MongoDB 当「大 JSON 文件」用**：文档可以无限嵌套，但单个文档上限 16MB。往里塞巨型数组（比如几十万条消息）是新手经典事故。
- **id 的执念**：MongoDB 主键叫 `_id`（自动生成的 ObjectId），MySQL 通常用自增 `id`。写代码时别搞混了。
- **本地开发用 SQLite/内存库代替**：行为有差异（并发、类型），本地尽量还是 Docker 起 MySQL/Mongo，和线上一致。

## 速查表

| 概念 | MySQL | MongoDB | 前端类比 |
| ---- | ----- | ------- | -------- |
| 数据库 | database | database | 一个项目/一个域 |
| 表/集合 | table | collection | 二维数组 / 对象数组 |
| 行/文档 | row | document | `{...}` |
| 列/字段 | column | field | 对象的 key |
| 主键 | id（自增） | _id（ObjectId） | 唯一 key |
| 查全部 | `SELECT * FROM t` | `db.t.find()` | `arr.filter(() => true)` |
| 条件查 | `WHERE age > 14` | `{ age: { $gt: 14 } }` | `u.age > 14` |
| 模糊查 | `LIKE '%炭%'` | `/炭/` | `includes('炭')` |
| 排序 | `ORDER BY age DESC` | `.sort({ age: -1 })` | `sort()` |

## 小结

本章建立了数据库的两套心智模型：**MySQL = 强类型表格（Excel/TS 接口），MongoDB = 宽松 JSON 文档（Record<string, any>）**；知道了选型直觉（结构化+事务选 MySQL，灵活+嵌套选 MongoDB，实际项目常三者配合含 Redis）；并用 Docker 跑起了两个数据库，感受了同一个查询需求在 SQL 和 MongoDB 查询里的对应写法。查询的本质 = 把筛选条件翻译成数据库的语言。

下一章正式进入 MySQL 的世界：建库建表、增删改查全套 SQL——前端的第一份「数据库操作说明书」。

下一章：[第 2 章：MySQL 入门：库表设计与 CRUD](02-MySQL入门库表设计与CRUD.md)
