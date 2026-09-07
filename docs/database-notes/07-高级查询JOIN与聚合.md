# 第 7 章：高级查询：JOIN 与聚合

## 本章概述

> 第 2 章你学会了单表查询——但真实业务里，数据是拆开存的（用户一张表、订单一张表、评论一张表），查询时经常需要「把拆开的数据拼回来」：文章列表要带作者昵称、订单要带商品名、用户中心要统计订单总金额。这就是 JOIN（拼接）和聚合（统计）的舞台。本章用 MySQL 和 MongoDB 双例子讲清楚这两件事，最后补上前端最熟悉的 N+1 问题——你会发现它在数据库的世界里同样致命。

> MySQL JOIN 官方文档：https://dev.mysql.com/doc/refman/8.0/en/join.html
> MySQL 聚合函数文档：https://dev.mysql.com/doc/refman/8.0/en/group-by-functions.html
> MongoDB Aggregation 文档：https://www.mongodb.com/docs/manual/aggregation/

## 为什么要 JOIN：数据拆开存后要拼回来

回忆第 8 章会详细讲的建模原则：**不要把所有数据塞一张表**。用户表存用户信息、文章表存文章内容，文章表里只放一个 `user_id` 指向作者。这样用户改名只改一处，不会出现「改了昵称、历史上千篇文章还挂着旧名字」的惨案。

但代价来了——页面上要展示「文章标题 + 作者昵称」，这两个数据分属两张表。你有两种选择：

```text
选择 A：代码里查两次 —— 先查文章，再拿 user_id 查作者（第 8 节讲的 N+1 问题就在这）
选择 B：数据库一次拼好 —— JOIN，让数据库在服务端把两张表按 user_id 「缝」起来返回
```

JOIN 就是选择 B。前端类比：

```ts
// JOIN 的本质 ≈ 数组按 key 合并
const articles = [{ id: 1, title: 'MySQL 入门', userId: 1 }];
const users = [{ id: 1, name: '蜜璃' }];

// 手动 JOIN：
articles.map(a => ({
  ...a,
  author: users.find(u => u.id === a.userId),  // ← 按 userId 匹配，拼上作者
}))
// [{ id: 1, title: 'MySQL 入门', userId: 1, author: { id: 1, name: '蜜璃' } }]
```

区别在于：JS 的 `find` 是内存遍历，而数据库的 JOIN 可以走索引（第 4 章），百万级数据也是毫秒级。**「拼接」这个动作交给数据库做，往往比搬到应用层做快得多**。

## 准备演示数据

后面的例子都基于这四张表（沿用第 2 章的博客场景）：

```sql
-- 用户表
CREATE TABLE users (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  name VARCHAR(50) NOT NULL,
  age INT
);

-- 文章表：user_id 指向作者
CREATE TABLE articles (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  title VARCHAR(200) NOT NULL,
  user_id BIGINT NOT NULL,   -- 逻辑外键：指向 users.id
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 评论表：一篇文章多条评论
CREATE TABLE comments (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  article_id BIGINT NOT NULL,  -- 指向 articles.id
  user_id BIGINT NOT NULL,     -- 谁评论的
  content TEXT
);

INSERT INTO users (name, age) VALUES ('蜜璃', 19), ('炭治郎', 15), ('伊黑', 21);
INSERT INTO articles (title, user_id) VALUES
  ('MySQL 入门', 1), ('MongoDB 入门', 1), ('索引原理', 3);
-- 注意：user_id = 2 的炭治郎没写过文章；文章 2 没有评论
INSERT INTO comments (article_id, user_id, content) VALUES
  (1, 2, '写得好！'), (1, 3, '学习了'), (3, 1, '期待更新');
```

## INNER JOIN 与 LEFT JOIN：两种拼接策略

### INNER JOIN：只保留两边都匹配得上的

```sql
-- 查每篇文章的标题和作者昵称
SELECT a.title, u.name AS author
FROM articles a                 -- a、u 是表的别名，写起来短
INNER JOIN users u ON a.user_id = u.id;
```

```text
title          | author
---------------|--------
MySQL 入门     | 蜜璃
MongoDB 入门   | 蜜璃
索引原理       | 伊黑
```

三篇文章都能在 users 表里找到作者，所以全保留。**但如果某篇文章的 user_id 是 999（作者被删了），这一行会直接消失**——INNER JOIN 的语义是「两边都有才要」。

### LEFT JOIN：主表全保留，匹配不上填 NULL

```sql
-- 查所有用户及其文章数——包括没写过文章的用户
SELECT u.name, COUNT(a.id) AS article_count
FROM users u
LEFT JOIN articles a ON u.id = a.user_id   -- users 在左 = 主表
GROUP BY u.id;
```

```text
name   | article_count
-------|--------------
蜜璃   | 2
炭治郎 | 0        ← 主表保留，副表匹配不上，a.id 为 NULL
伊黑   | 1
```

**记忆口诀：LEFT JOIN = 左表（主表）全保留，右表（副表）匹配不上的字段填 NULL**。

前端类比——LEFT JOIN 就是 `map + 可选链`：

```ts
// 主表 users 全保留，副表匹配不上给 undefined（≈ SQL 的 NULL）
users.map(u => ({
  name: u.name,
  article: articles.find(a => a.userId === u.id)?.title,  // ?. 匹配不上 → undefined
}))
```

而 INNER JOIN 是 `flatMap`——匹配不上的直接丢弃：

```ts
users.flatMap(u => {
  const article = articles.find(a => a.userId === u.id);
  return article ? [{ name: u.name, article }] : [];   // 匹配不上 → 空数组，被拍扁丢弃
})
```

### Venn 图直觉

```text
INNER JOIN（交集）：            LEFT JOIN（左表全要）：
  ┌─────┬─────┐                  ┌─────┬─────┐
  │     │█████│                  │██████████ │ ←──── 左表整个都要
  │ 左表│交 集│                  │█████│交集 │        交集之外的部分，
  │     │█████│                  │██████████ │        右表字段填 NULL
  └─────┴─────┘                  └─────┴─────┘
```

日常业务里 **90% 的场景用 LEFT JOIN**——「查用户列表带订单信息，没下单的用户也要显示」这种需求，INNER JOIN 会把没订单的用户悄悄吞掉，是经典 bug 来源。

### 一个高频技巧：LEFT JOIN + WHERE 判断 NULL

「查从没写过文章的用户」——反向查询：

```sql
SELECT u.name
FROM users u
LEFT JOIN articles a ON u.id = a.user_id
WHERE a.id IS NULL;   -- 匹配不上的行，副表字段全是 NULL
```

类比 `users.filter(u => !articles.some(a => a.userId === u.id))`。

## GROUP BY 与聚合函数：按 xx 分组统计

JOIN 解决「拼」，聚合解决「算」：「每篇文章有多少评论」「每个用户花了多少钱」「每个月的订单量」——都是**先分组、再对每组算个数/总和/平均**。

前端类比，GROUP BY 就是 `reduce`（或先 groupBy 再 map）：

```ts
// 统计每篇文章的评论数
const result = comments.reduce((acc, c) => {
  acc[c.articleId] = (acc[c.articleId] ?? 0) + 1;
  return acc;
}, {} as Record<number, number>);
// { 1: 2, 3: 1 }
```

### 常用聚合函数

| 函数 | 作用 | JS 类比 |
| ---- | ---- | ------- |
| COUNT() | 数行数 | `arr.length` |
| SUM() | 求和 | `arr.reduce((s, x) => s + x, 0)` |
| AVG() | 平均 | `sum / length` |
| MAX() / MIN() | 最大/最小 | `Math.max(...arr)` / `Math.min(...arr)` |

### 场景一：统计每篇文章的评论数

```sql
SELECT article_id, COUNT(*) AS comment_count
FROM comments
GROUP BY article_id;         -- 按 article_id 把行分堆，每堆数一下数量

-- 进阶：拼上文章标题（JOIN + 聚合组合拳），按评论数倒序
SELECT a.title, COUNT(c.id) AS comment_count
FROM articles a
LEFT JOIN comments c ON c.article_id = a.id   -- LEFT：没评论的文章也算 0 条
GROUP BY a.id, a.title
ORDER BY comment_count DESC;
```

```text
title        | comment_count
-------------|--------------
MySQL 入门   | 2
索引原理     | 1
MongoDB 入门 | 0     ← LEFT JOIN 的功劳，INNER 会丢掉这行
```

### 场景二：用户订单金额汇总

换电商场景（表结构见第 8 章）：

```sql
-- 每个用户的订单数、总金额、平均单额
SELECT u.name,
       COUNT(o.id)          AS order_count,   -- 订单数
       SUM(o.amount)        AS total_amount,  -- 累计消费
       AVG(o.amount)        AS avg_amount     -- 平均单额
FROM users u
LEFT JOIN orders o ON o.user_id = u.id
GROUP BY u.id, u.name;
```

**GROUP BY 的铁律**：SELECT 里出现的非聚合列，必须出现在 GROUP BY 里。逻辑上很好理解——按 user_id 分堆后，一堆里可能有多个 name？不，id 和 name 一一对应没问题；但如果有多个 title，数据库不知道展示哪个。MySQL 严格模式下会直接报错（`ONLY_FULL_GROUP_BY`），别关掉这个模式，它在保护你。

### HAVING：对分组结果再过滤

「只要累计消费超过 1000 的用户」——WHERE 说过滤的是**原始行**，而「累计消费」是分组后才算出来的，WHERE 够不着，要用 HAVING：

```sql
SELECT u.name, SUM(o.amount) AS total_amount
FROM users u
JOIN orders o ON o.user_id = u.id
GROUP BY u.id, u.name
HAVING SUM(o.amount) > 1000;   -- HAVING 过滤的是「分组后的结果」，可以用聚合函数
```

执行顺序直觉（也是 SQL 书写顺序和执行顺序的差异）：

```text
FROM + JOIN  →  WHERE  →  GROUP BY  →  HAVING  →  SELECT  →  ORDER BY  →  LIMIT
  先拼表        过滤行     分堆        过滤堆      选列展示     排序        截断
```

类比 JS 管道：`rows.filter(WHERE).groupBy(GROUP BY).filter(HAVING).map(SELECT).sort().slice(LIMIT)`。

## MongoDB 聚合管道：filter / reduce / sort 的链式哲学

MongoDB 没有 JOIN 语法（准确说有 $lookup，后面讲），复杂查询全靠**聚合管道（aggregation pipeline）**：把文档流过一条流水线，每个阶段（stage）加工一次。

核心心智模型：**管道 ≈ Array 的链式调用**：

```js
// JS 版直觉
orders
  .filter(o => o.status === 'paid')   // $match
  .reduce(...)                        // $group
// 排序截断                                $sort / $limit
```

准备数据（沿用第 3 章的 Mongoose 场景）：

```js
// comments 集合
db.comments.insertMany([
  { articleId: 1, userId: 2, content: '写得好！' },
  { articleId: 1, userId: 3, content: '学习了' },
  { articleId: 3, userId: 1, content: '期待更新' },
])
```

### 四个核心阶段

```js
db.comments.aggregate([
  // $match ≈ filter：先过滤，越早过滤管道越省力（还能走索引）
  { $match: { userId: { $ne: 3 } } },

  // $group ≈ reduce：按 articleId 分堆，每堆算 count
  { $group: {
      _id: '$articleId',              // 分组键，$articleId 表示「取文档的 articleId 字段」
      commentCount: { $sum: 1 },      // 每堆 +1，就是 COUNT(*)
  } },

  // $sort ≈ sort：按评论数倒序
  { $sort: { commentCount: -1 } },

  // $limit ≈ slice：取前 10
  { $limit: 10 },
])
// 输出：[{ _id: 1, commentCount: 1 }, { _id: 3, commentCount: 1 }]
```

常用阶段速览（不用背，用的时候查）：

| 阶段 | 作用 | JS 类比 |
| ---- | ---- | ------- |
| `$match` | 过滤文档 | `filter()` |
| `$group` | 分组统计 | `reduce()` / groupBy |
| `$sort` | 排序 | `sort()` |
| `$limit` / `$skip` | 截断/跳过 | `slice()` |
| `$project` | 选取/重命名字段 | `map()` 挌字段 |
| `$lookup` | 关联另一个集合 | JOIN |
| `$unwind` | 把数组字段拆成多条文档 | `flatMap()` |

### $lookup：MongoDB 的 JOIN

场景：评论列表要展示评论者昵称，昵称在 users 集合里。

```js
db.comments.aggregate([
  {
    $lookup: {
      from: 'users',             // 被关联的集合（副表）
      localField: 'userId',      // 本集合的字段
      foreignField: '_id',       // users 集合里匹配的字段
      as: 'author',              // 匹配结果放进 author 字段（注意：是数组！）
    },
  },
  // author 是数组（因为可能匹配多条），单值场景配一个 $unwind 拍扁：
  { $unwind: '$author' },
  // $project 挑需要的字段，像 map 挑 key
  { $project: { content: 1, 'author.name': 1, _id: 0 } },
])
// 输出：[{ content: '写得好！', author: { name: '炭治郎' } }, ...]
```

注意 `as` 的结果永远是**数组**——这是 $lookup 和 SQL JOIN 最大的体感差异，忘记 $unwind 是新手最常见的坑。另外：**$lookup 性能不如 MySQL JOIN**，副集合的关联字段没索引时是灾难。MongoDB 的设计哲学是「尽量靠建模避免 lookup」（第 8 章的内嵌 vs 引用就是为此）。

### Mongoose 里的 aggregate 写法

实际项目中你大概率用 Mongoose，管道语法完全一样，只是挂在 Model 上：

```ts
import mongoose from 'mongoose';

// 统计每篇文章的评论数，带文章标题
const Comment = mongoose.model('Comment', commentSchema);
const Article = mongoose.model('Article', articleSchema);

const result = await Comment.aggregate([
  // 先 $lookup 把文章信息拼进来（≈ 先 JOIN）
  {
    $lookup: {
      from: 'articles',            // 注意：这里写的是 MongoDB 集合名（Mongoose 会自动复数化）
      localField: 'articleId',
      foreignField: '_id',
      as: 'article',
    },
  },
  { $unwind: '$article' },
  // 按文章标题分组计数（≈ GROUP BY title + COUNT）
  {
    $group: {
      _id: '$article.title',
      commentCount: { $sum: 1 },
    },
  },
  { $sort: { commentCount: -1 } },
]);
// [{ _id: 'MySQL 入门', commentCount: 2 }, ...]
```

一个 Mongoose 特有的坑：`$lookup.from` 要写**集合名**（mongoose.model('Article') 默认集合叫 `articles`），不是 model 名。对不上时 $lookup 静默返回空数组——不报错、就是查不到，排查起来很费头发。

## N+1 查询问题：前端数据获取的通病，数据库同样有

### 什么是 N+1

需求：文章列表页，每篇文章显示作者昵称。天真写法：

```ts
// ❌ N+1：1 次查列表 + N 次查作者
const articles = await Article.find().limit(20);        // 1 次查询
const result = await Promise.all(
  articles.map(a => User.findById(a.userId)),            // 20 次查询！
);
```

20 篇文章 = 21 次数据库往返。列表 50 条就是 51 次，每次网络往返哪怕只有 2ms，光是等待就是 100ms 起步，还把数据库连接池（第 12 章）占满。**数据量涨、接口就线性变慢，这就是 N+1**。

前端同学其实早就见过它——GraphQL resolver 的经典坑一模一样：

```ts
// GraphQL resolver 里的 N+1，同款问题
const postResolvers = {
  Post: {
    // 列表返回 N 个 Post，这个 resolver 就被调 N 次，查 N 次 DB
    author: (post) => User.findById(post.authorId),  // ❌
  },
};
```

React 里用 `useEffect` 在子组件里各自 fetch 数据，也是 N+1 的变体——只不过发生在浏览器端，浪费的是用户带宽。

### 解法一：JOIN / $lookup（数据库一次拼好）

```sql
-- MySQL：一次查询搞定
SELECT a.title, u.name AS author
FROM articles a
JOIN users u ON a.user_id = u.id
LIMIT 20;
```

```js
// MongoDB：$lookup 一次搞定（也可以一次查文章再批量查用户，见解法二）
db.articles.aggregate([
  { $limit: 20 },
  { $lookup: { from: 'users', localField: 'userId', foreignField: '_id', as: 'author' } },
  { $unwind: '$author' },
  { $project: { title: 1, 'author.name': 1 } },
])
```

### 解法二：批量查询（应用层手动拼，GraphQL 的 DataLoader 就是这个思路）

```ts
// ✅ 2 次查询：先拿列表，再用 $in 批量拿作者，代码里拼
const articles = await Article.find().limit(20);         // 1 次
const userIds = [...new Set(articles.map(a => a.userId))]; // 去重
const users = await User.find({ _id: { $in: userIds } });  // 1 次，$in ≈ WHERE id IN (...)

// 拼装（用 Map 做 O(1) 查找，别嵌套 find，那是 O(n²)）
const userMap = new Map(users.map(u => [u.id, u]));
const result = articles.map(a => ({
  ...a,
  authorName: userMap.get(a.userId)?.name ?? '未知用户',
}));
```

`WHERE id IN (...)` 对应 MongoDB 的 `{ _id: { $in: [...] } }`——**主键批量查是数据库最擅长的事**，几百个 id 也是一次往返。

### 两种解法怎么选

```text
关联数据简单（取几个字段）        → JOIN / $lookup，一次往返，省事
GraphQL、关联层级复杂、有缓存需求  → 批量查询 + DataLoader（自动合并 + 缓存）
```

原则只有一条：**把「N 次小查询」压成「1~2 次批量查询」**。写完列表接口，看一眼日志里实际执行的 SQL 条数，是防 N+1 最朴素的办法。

## 常见陷阱与最佳实践

- **INNER JOIN 吞数据**：「用户列表带订单数」用了 INNER JOIN，没下过单的用户整行消失。默认倾向 LEFT JOIN，确认「必须有匹配才要」时才用 INNER。
- **JOIN 的 ON 条件写漏**：多表 JOIN 时 ON 条件漏写（比如只关联了 user 没限定 article），产生笛卡尔积——行数爆炸（M×N），一个小表也能把内存打爆。JOIN 完 `COUNT(*)` 验一下行数是不是符合预期。
- **GROUP BY 漏列**：SELECT 里的非聚合列必须全进 GROUP BY，MySQL 严格模式会报 `sql_mode=only_full_group_by` 错误。别通过改 sql_mode 绕过，改 SQL。
- **WHERE 里用聚合条件**：`WHERE COUNT(*) > 3` 直接报错。过滤原始行用 WHERE，过滤分组结果用 HAVING——执行顺序 WHERE 在 GROUP BY 之前，那时还没有「组」。
- **COUNT(\*) vs COUNT(col)**：`COUNT(*)` 数所有行；`COUNT(col)` 数 col 非 NULL 的行，语义不同。想数总数用 `COUNT(*)`（MySQL 对它有专门优化）。
- **$lookup 忘了结果是数组**：`as` 进来的永远是数组，取值前 `$unwind` 或用 `$arrayElemAt: ['$author', 0]`，不然前端拿到的 author 是 `[{...}]`。
- **$lookup.from 写成 Model 名**：Mongoose 里要写集合名（复数形式），写错不报错只返回空，遇到「lookup 查不到」先检查这里。
- **聚合管道没先 $match**：$match 放管道最前面才能走索引、减少后续阶段的数据量；放在 $group 后面就成了全表扫描后的过滤，慢一个数量级。
- **N+1 不止在数据库**：GraphQL resolver、子组件各自 fetch、循环里 await 查询，全是同款病。核心药方都一样：批量化（$in / DataLoader / BFF 聚合接口）。

## 速查表

| 需求 | MySQL | MongoDB | JS 类比 |
| ---- | ----- | ------- | ------- |
| 两表拼接 | `INNER JOIN t2 ON ...` | `$lookup` | 按 key 合并数组 |
| 主表全保留 | `LEFT JOIN t2 ON ...` | `$lookup` + `$unwind`（preserveNullAndEmptyArrays） | `map` + `?.` |
| 只留交集 | `INNER JOIN` | `$lookup` + `$unwind` | `flatMap` |
| 反查没关联的 | `LEFT JOIN ... WHERE t2.id IS NULL` | `$lookup` + `$match: { t2: { $size: 0 } }` | `filter` + `!some` |
| 分组统计 | `GROUP BY x` | `$group: { _id: '$x' }` | `reduce` |
| 计数 | `COUNT(*)` | `$sum: 1` | `length` / `reduce` |
| 求和 | `SUM(col)` | `$sum: '$col'` | `reduce((s,x)=>s+x)` |
| 平均 | `AVG(col)` | `$avg: '$col'` | `sum/length` |
| 过滤原始行 | `WHERE` | `$match`（放前面） | `filter` |
| 过滤分组结果 | `HAVING` | `$group` 后再 `$match` | groupBy 后 filter |
| 排序 | `ORDER BY x DESC` | `$sort: { x: -1 }` | `sort()` |
| 批量主键查 | `WHERE id IN (...)` | `{ _id: { $in: [...] } }` | Set + filter |
| 挑字段 | `SELECT a, b` | `$project: { a: 1, b: 1 }` | `map` 挑 key |
| 数组拍扁 | — | `$unwind` | `flatMap` |

## 小结

本章补齐了「多表协同」的最后一块：**JOIN 负责把拆开存的数据拼回来**（INNER 只留交集、LEFT 主表全保留填 NULL——map + 可选链的直觉），**聚合负责分组统计**（GROUP BY ≈ reduce，WHERE 过滤行、HAVING 过滤组）；MongoDB 用**聚合管道**表达同样的事（$match/$group/$sort ≈ filter/reduce/sort，$lookup ≈ JOIN），Mongoose 里 aggregate 语法一致但注意集合名坑；最后认识了跨前端和数据库的通病 **N+1**——解法永远是批量化：JOIN 一次拼好，或 $in 两次查询手动拼。

JOIN 拼接的前提是数据「拆开存」——那什么时候该拆、什么时候该合？MongoDB 内嵌还是引用？下一章讲建模层面的这些抉择。

下一章：[第 8 章：关联建模与反范式](08-关联建模与反范式.md)
