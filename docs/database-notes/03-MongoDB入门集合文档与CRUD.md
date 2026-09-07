# 第 3 章：MongoDB 入门：集合文档与 CRUD

## 本章概述

> MySQL 用「表 + SQL」，MongoDB 用「集合 + 方法调用」——对前端来说，后者简直像母语：定义 Schema ≈ 写 TS interface，CRUD ≈ 操作对象数组。本章继续用「博客文章 + 评论」贯穿，讲清 Mongoose 建模、增删改查全套，以及 `$set` 不用导致的「整篇文档被替换」大坑。学完你会拿到一张 mysql2 ↔ Mongoose 的写法对照表，两种数据库自由切换。

> MongoDB 官方 CRUD 文档：https://www.mongodb.com/docs/manual/crud/
> Mongoose 官方文档：https://mongoosejs.com/docs/index.html

## 为什么用 Mongoose：给「宽松的 JSON」穿上类型外衣

第 1 章说过，MongoDB 本身 schema 灵活——灵活是双刃剑：字段拼错不报错、类型随意的文档混进集合也没人拦。**Mongoose 就是 MongoDB 的「TS 时刻」**：用 Schema 声明结构 + 校验规则，让插入的数据先过一遍类型检查。

类比关系记牢：

```text
MongoDB 原生  : Mongoose          ≈ JavaScript : TypeScript
collection    : Schema + Model    ≈ 对象       : interface + 构造函数
mongosh       : Model 方法        ≈ 手写 JS    : 带类型的调用
```

### 安装与连接

```bash
npm install mongoose
```

```js
// db.js
const mongoose = require('mongoose');

mongoose.connect('mongodb://127.0.0.1:27017/blog');
// 连接是惰性的，真正操作时才会用到，不用 await 也行

mongoose.connection.on('error', (err) => console.error('Mongo 连接失败', err));
```

## 定义 Schema 和 Model：写一个 TS interface

还是博客文章。Mongoose 版的「建表」：

```js
const mongoose = require('mongoose');
const { Schema } = mongoose;

// ① Schema ≈ TS interface：声明字段、类型、校验规则
const articleSchema = new Schema({
  title: {
    type: String,
    required: true,                          // 必填，等价 NOT NULL
    trim: true,                              // 自动去首尾空格
    maxlength: 200,
  },
  content: {
    type: String,
    required: true,
  },
  authorName: {
    type: String,
    default: '匿名',                         // 等价 DEFAULT '匿名'
  },
  status: {
    type: Number,
    enum: [0, 1],                            // 只允许 0(草稿)/1(已发布)
    default: 0,
  },
  views: {
    type: Number,
    default: 0,
    min: 0,
  },
  tags: [String],                            // ← 数组直接存！MySQL 要单独建表
  deleted: {
    type: Boolean,
    default: false,                          // 软删除标记，同上一章
  },
}, {
  timestamps: true,   // ← 自动维护 createdAt / updatedAt，等价两个 DEFAULT CURRENT_TIMESTAMP
});

// ② 给常用查询字段建索引（等价 KEY idx_xxx）
articleSchema.index({ title: 'text' });
articleSchema.index({ createdAt: -1 });

// ③ Model ≈ 构造函数/类：拿到它就能 CRUD
const Article = mongoose.model('Article', articleSchema);
// 集合名默认取复数小写 → 'articles'
```

和第 2 章的建表语句逐条对照：

| MySQL 建表 | Mongoose Schema |
| ---- | ---- |
| `title VARCHAR(200) NOT NULL` | `type: String, required: true, maxlength: 200` |
| `author_name DEFAULT '匿名'` | `default: '匿名'` |
| `status TINYINT`（靠注释约定枚举） | `enum: [0, 1]`（真校验！） |
| `created_at DEFAULT CURRENT_TIMESTAMP` | `timestamps: true` |
| `KEY idx_xxx (字段)` | `schema.index({ 字段: 1 })` |
| `comments` 单独建表 + 外键 | 可以直接内嵌（第 8 章细讲选型） |

Mongoose 的校验比 MySQL 建表约束更「业务化」：`required`、`enum`、`min/max`、`match`（正则），插入不合法数据时直接抛 ValidationError——**把数据问题挡在写入之前，而不是等查询时才发现一堆脏数据**。

评论 Model 一并定义，本章后面用：

```js
const commentSchema = new Schema({
  articleId: {
    type: Schema.Types.ObjectId,   // 引用文章的 _id，类型是 ObjectId
    required: true,
    index: true,
  },
  nickname: { type: String, required: true },
  content: { type: String, required: true, maxlength: 1000 },
}, { timestamps: true });

const Comment = mongoose.model('Comment', commentSchema);
```

## ObjectId 深入一点：不只是个随机串

每条文档自动有 `_id`，默认是 ObjectId——一个 24 位十六进制字符串，比如 `66e1a2b3c4d5e6f7a8b9c0d1`。它不是随机数，**内部藏着生成时间**：

```text
66e1a2b3 | c4d5e6 | f7a8 | b9c0d1
前 4 字节    中间5字节  随机   计数器
= 时间戳     = 机器标识  = 进程  = 自增
```

前 4 字节是** Unix 时间戳（秒）**，所以可以从 id 反推创建时间：

```js
const id = new mongoose.Types.ObjectId('66e1a2b3c4d5e6f7a8b9c0d1');
console.log(id.getTimestamp());  // 2024-09-11T... 这个 id 的诞生时刻
```

实用推论：

1. **ObjectId 天然按时间递增**——`sort({ _id: -1 })` ≈ 按创建时间倒序，还能做游标分页：`WHERE _id < 上一页最后一条的 _id`（同 MySQL 的 id 游标分页）。
2. 前端拿到 `_id` 注意是**字符串**还是 ObjectId 对象：`find({ _id: '66e1...' })` 传字符串 Mongoose 会自动转型，但自己 `JSON.stringify` 拼条件时容易踩类型不匹配的坑。
3. 对比 MySQL 自增 id：ObjectId 是**客户端生成的**，不依赖数据库计数器——分布式环境下不需要「先插入再拿 id」。

## CRUD：像操作对象数组一样自然

### 增：create / insertMany

```js
// create ≈ new + save，返回完整文档（含 _id 和时间戳）
const article = await Article.create({
  title: '为什么我放弃了 Redux',
  content: '正文省略...',
  authorName: '蜜璃',
  status: 1,
  tags: ['前端', '状态管理'],
});
console.log(article._id);        // 66e1...
console.log(article.createdAt);  // 自动生成

// 批量插入
await Article.insertMany([
  { title: 'CSS 布局三十年进化史', content: '...', authorName: '炭治郎', status: 1 },
  { title: '我的第一篇草稿', content: '...', authorName: '蜜璃' },
]);

// 校验失败会抛错，比如 status: 2 不在 enum 里
// → ValidationError: `2` is not a valid enum value for path `status`
```

### 查：find + 条件操作符

```js
// find 返回「文档数组」，findOne 返回单条或 null
const published = await Article.find({ status: 1, deleted: false });

// 只取部分字段（等价 SELECT 指定列）：第二个参数是「字段投影」
const list = await Article.find(
  { deleted: false },
  'title views createdAt'   // 取这三列；'-' 前缀表示排除，如 '-content'
);
```

MongoDB 查询条件不是 SQL 的 `>` `<` `IN`，而是**操作符对象**——一个 key 对应一个「操作符袋」：

| SQL | MongoDB 操作符 | 前端类比 |
| ---- | ---- | ---- |
| `views > 100` | `{ views: { $gt: 100 } }` | `v > 100` |
| `views >= 100` | `{ views: { $gte: 100 } }` | `v >= 100` |
| `views < 100` | `{ views: { $lt: 100 } }` | `v < 100` |
| `status IN (0, 1)` | `{ status: { $in: [0, 1] } }` | `[0,1].includes(s)` |
| `title LIKE '%前端%'` | `{ title: /前端/ }` 或 `{ title: { $regex: '前端' } }` | `includes` |
| `a AND b` | `{ a: 1, b: 2 }`（同一对象多 key） | `&&` |
| `a OR b` | `{ $or: [{ a: 1 }, { b: 2 }] }` | `\|\|` |

实战组合——「已发布、浏览量 100~500、标题含前端、按时间倒序、第 2 页」：

```js
const page = 2, pageSize = 10;
const list = await Article
  .find({
    deleted: false,
    status: 1,
    views: { $gte: 100, $lte: 500 },   // BETWEEN 的等价写法
    title: { $regex: '前端' },          // 模糊查询
  })
  .sort({ createdAt: -1 })              // ORDER BY created_at DESC
  .skip((page - 1) * pageSize)          // OFFSET
  .limit(pageSize);                     // LIMIT

// 计数：列表页分页器
const total = await Article.countDocuments({ deleted: false, status: 1 });
```

链式调用 `.find().sort().skip().limit()` 和 `arr.filter().sort().slice()` 的思路完全同构——Mongoose 的 API 就是照着数组方法的心智设计的。

### 改：updateOne + $set（本章最大的坑）

```js
// ✅ 正确姿势：$set 只改指定字段
await Article.updateOne(
  { _id: articleId, deleted: false },   // 第一个参数 = WHERE 条件
  { $set: { status: 1 } }               // 第二个参数 = 要改的字段
);

// 原子自增（等价 views = views + 1）
await Article.updateOne(
  { _id: articleId },
  { $inc: { views: 1 } }
);
```

**大坑警告：不用 $set = 整篇文档被替换。**

```js
// ❌ 危险写法：直接传对象
await Article.updateOne(
  { _id: articleId },
  { status: 1 }
);
```

上面这条在**原生 MongoDB 驱动**里会把匹配到的文档**整体替换成 `{ status: 1 }`**——title、content、views 全没了，只剩一个 status 字段，等于把对象重新赋值覆盖了：

```ts
// 等价的前端事故
const article = articles.find(a => a._id === id);
articles[0] = { status: 1 };   // ← 整个对象被换掉了，旧字段全丢
```

好消息是 **Mongoose 会拦截**：默认不允许整体替换，要求显式 `$set`（或用 `replaceOne` 明确表达意图）。但如果你用的是原生驱动 `mongodb` 包、或看到老项目里的 `update`（已废弃）写法，这个坑依然真实存在。记忆方式：**`$set` 是「改属性」，没有 `$set` 是「换对象」**。

顺带对比 MySQL：`UPDATE ... SET status = 1` 天然只改指定列，不存在这个问题——这是两种数据模型（行 vs 文档）带来的语义差异。

### 删：deleteOne（同样优先软删）

```js
// 物理删除，deletedCount 是删掉的条数（等价 affectedRows）
const res = await Article.deleteOne({ _id: articleId });
console.log(res.deletedCount);   // 1

// 软删除：和上一章同款思路，用 $set 打标记
await Article.updateOne({ _id: articleId }, { $set: { deleted: true } });
// 之后所有查询都带 deleted: false
```

## 和 mysql2 写法对照表

同一个「博客文章」需求，两种代码直接对抄：

| 需求 | mysql2 (pool.query) | Mongoose |
| ---- | ---- | ---- |
| 连接 | `mysql.createPool({...})` | `mongoose.connect(url)` |
| 建表/建模 | `CREATE TABLE ...` | `new Schema({...})` + `mongoose.model()` |
| 插入 | `INSERT INTO articles (title) VALUES (?)`, [title] | `Article.create({ title })` |
| 拿新 id | `result.insertId` | `article._id`（插入前就有） |
| 条件查 | `WHERE status = ? AND views > ?` | `find({ status: 1, views: { $gt: 100 } })` |
| IN | `WHERE id IN (?, ?, ?)` | `{ _id: { $in: [id1, id2] } }` |
| 模糊 | `LIKE ?`, [`%前端%`] | `{ title: { $regex: '前端' } }` |
| 排序 | `ORDER BY created_at DESC` | `.sort({ createdAt: -1 })` |
| 分页 | `LIMIT ? OFFSET ?` | `.skip(n).limit(m)` |
| 计数 | `SELECT COUNT(*)` | `countDocuments(filter)` |
| 更新 | `UPDATE SET status = ? WHERE id = ?` | `updateOne({ _id }, { $set: { status: 1 } })` |
| 自增 | `SET views = views + 1` | `{ $inc: { views: 1 } }` |
| 删除 | `DELETE WHERE id = ?` | `deleteOne({ _id })` |
| 影响行数 | `result.affectedRows` | `res.modifiedCount / deletedCount` |
| 防注入 | 占位符 `?` 参数化 | 查询条件是对象结构，天然不存在注入 |

最后一行值得注意：MongoDB 查询是**结构化的对象**，用户输入只能作为「值」出现在对象里，天然没有 SQL 注入问题——但 `$regex` 直接拼用户输入仍可能被构造恶意正则（ReDoS），模糊搜索的输入也要清洗。

## 常见陷阱与最佳实践

- **不用 `$set` 直接 update**：原生驱动下整篇文档被替换成你传的对象，其余字段全丢。永远 `$set`（Mongoose 有保护，原生驱动没有）。
- **Schema 里忘了 `timestamps: true`**：然后手动维护 createdAt，忘传就 forever undefined。
- ** ObjectId 类型混乱**：`_id` 在 JS 里是 ObjectId 对象，`JSON.stringify` 后是字符串。用字符串查没问题（Mongoose 自动转），但比较两个 id 时注意类型。另：`_id == id`（双等号）在 ObjectId 上做了特殊处理能过，`===` 就 false——统一 `String(a) === String(b)` 最稳。
- **深分页用 skip**：`skip(100000)` 同样要先「数」过 10 万条，越翻越慢。大列表改游标分页：`find({ _id: { $lt: lastId } }).limit(10)`（利用 ObjectId 时间戳有序）。
- **Schema 灵活 ≠ 随便存**：不用 Mongoose 校验、字段名一会 camelCase 一会 snake_case，三个月后集合自己都不敢查。命名规范 + required + enum 一个不能少。
- **把评论无限内嵌进文章**：文档上限 16MB，热帖几十万评论会把文档撑爆。评论量大时单独建集合（本章的 Comment 做法），内嵌 vs 引用的选型第 8 章专讲。
- **countDocuments vs count**：老的 `.count()` 是元数据估算可能不准，精确计数用 `countDocuments`。
- **查询不带 deleted 过滤**：软删方案的最大成本就是每条查询都要记得过滤。可以在 Schema 层用 Mongoose 插件（如 mongoose-delete）统一注入，避免靠人肉记忆。

## 速查表

| 操作 | Mongoose 写法 | 备注 |
| ---- | ---- | ---- |
| 建模 | `new Schema({...}, { timestamps: true })` | `mongoose.model('X', schema)` |
| 插入 | `Article.create(obj)` / `insertMany(arr)` | 返回带 _id 的文档 |
| 查多条 | `Article.find(filter, '字段')` | 投影字符串选列 |
| 查单条 | `Article.findOne(filter)` / `findById(id)` | null 表示没有 |
| 条件 | `{ $gt / $gte / $lt / $lte / $in / $regex / $or }` | 对照 SQL 操作符 |
| 排序 | `.sort({ field: -1 })` | 1 升序 -1 降序 |
| 分页 | `.skip((page-1)*size).limit(size)` | 深分页用 `_id` 游标 |
| 计数 | `countDocuments(filter)` | 精确计数 |
| 更新 | `updateOne(filter, { $set: {...} })` | **必须 $set** |
| 自增 | `{ $inc: { field: 1 } }` | 原子操作 |
| 删除 | `deleteOne(filter)` | `res.deletedCount` |
| id 时间 | `ObjectId(id).getTimestamp()` | 前 4 字节是时间戳 |

## 小结

本章用「博客文章 + 评论」走完了 MongoDB 实战闭环：Mongoose 用 Schema/Model 给文档穿上类型外衣（类比 TS interface + 构造函数，校验比 MySQL 建表更业务化）；CRUD 全套——create/find（$gt/$in/$regex 条件操作符、sort+skip+limit 分页、countDocuments 计数）、updateOne 必须带 `$set`（不带 = 整篇文档被替换，本章最大坑）、deleteOne 优先软删；ObjectId 深挖了一层：前 4 字节是时间戳，天然有序可做游标分页、客户端生成适配分布式；最后一张 mysql2 ↔ Mongoose 对照表让两个数据库自由互译。至此，两种数据库的「操作说明书」都齐了。

但无论是 SQL 的 WHERE 还是 MongoDB 的 filter，我们都还没回答一个关键问题：**为什么有的查询毫秒返回，有的却慢到超时？** 这就是下一章的主角——索引。

下一章：[第 4 章：索引：查询快慢的秘密](04-索引查询快慢的秘密.md)
