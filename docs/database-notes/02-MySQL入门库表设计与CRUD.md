# 第 2 章：MySQL 入门：库表设计与 CRUD

## 本章概述

> 上一章我们建立了心智模型，这一章开始动手：建库、建表、写增删改查。学完本章，你就能独立完成一个中小型项目的数据层设计，并用 Node.js 代码安全地操作 MySQL。**建表 = 定义 TS 接口，CRUD = 操作一个数组**——带着这个类比，SQL 一点也不陌生。

> MySQL 官方教程：https://dev.mysql.com/doc/refman/8.0/en/tutorial.html
> mysql2 文档：https://github.com/sidorares/node-mysql2

## 建库建表：先把「接口」定义好

### CREATE DATABASE：建一个库

库（database）是最大的容器，一个项目通常一个库：

```sql
-- 建库，指定字符集为 utf8mb4（支持 emoji，必选，别用默认的 utf8）
CREATE DATABASE blog_db DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- 进入这个库（之后所有操作默认作用在它身上）
USE blog_db;

-- 看看现在有哪些库
SHOW DATABASES;
```

前端类比：`CREATE DATABASE` ≈ 新建一个项目目录，`USE` ≈ `cd` 进去。

### CREATE TABLE：定义你的「TS 接口」

表是核心。我们用一个博客系统贯穿本章——先建 `articles` 表：

```sql
CREATE TABLE articles (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '文章ID',
  title       VARCHAR(200)  NOT NULL               COMMENT '标题',
  content     TEXT          NOT NULL               COMMENT '正文内容',
  author_name VARCHAR(50)   NOT NULL DEFAULT '匿名' COMMENT '作者名',
  status      TINYINT       NOT NULL DEFAULT 0     COMMENT '状态：0草稿 1已发布',
  views       INT UNSIGNED  NOT NULL DEFAULT 0     COMMENT '浏览量',
  bonus       DECIMAL(10,2) NOT NULL DEFAULT 0.00  COMMENT '打赏金额（元）',
  created_at  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  updated_at  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP
                             ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  PRIMARY KEY (id),
  KEY idx_created_at (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='文章表';
```

#### 逐个拆解字段类型

| 类型 | 用途 | 前端类比 | 注意 |
| ---- | ---- | -------- | ---- |
| `INT UNSIGNED` | 整数（无符号） | `number`（整数） | 存 id、数量、浏览量 |
| `VARCHAR(n)` | 变长字符串，上限 n | `string`（最长 n） | 标题、用户名，**必须给长度** |
| `TEXT` | 长文本 | `string` | 文章正文、富文本，不能有默认值 |
| `DATETIME` | 日期时间 | `Date` | `2026-09-07 10:30:00` |
| `DECIMAL(10,2)` | 精确小数 | —— | **金额必须用它**，FLOAT 有精度误差 |
| `TINYINT` | 小整数 | `0 \| 1` 联合类型 | 常当布尔/枚举用 |

一个经典事故：用 FLOAT 存金额，`0.1 + 0.2 = 0.30000000000000004`——和 JS 浮点数一个毛病，所以金额一律 `DECIMAL`。

#### 几个关键约束关键字

- `PRIMARY KEY (id)`：主键，唯一标识一行。类比：数组里不会重复的唯一 key。
- `NOT NULL`：非空约束，类比 TS 里不加 `?` 的必填字段。
- `DEFAULT`：默认值，类比 `title: string = '匿名'`。
- `AUTO_INCREMENT`：自增，插入时不用传 id，数据库帮你 +1。
- `KEY idx_xxx (字段)`：建索引，加速查询（第 4 章细讲，现在先知道「常查的字段建索引」）。
- `ON UPDATE CURRENT_TIMESTAMP`：行更新时自动刷新时间戳，省去代码里手动 `new Date()`。

对照 TS 接口看，一一对应：

```ts
// 建表语句 ≈ 这个接口
interface Article {
  id: number;          // INT UNSIGNED AUTO_INCREMENT PRIMARY KEY
  title: string;       // VARCHAR(200) NOT NULL
  content: string;     // TEXT NOT NULL
  authorName: string;  // VARCHAR(50) NOT NULL DEFAULT '匿名'
  status: 0 | 1;       // TINYINT
  views: number;       // INT UNSIGNED DEFAULT 0
  bonus: string;       // DECIMAL 驱动会返回字符串，防精度丢失！
  createdAt: Date;     // DATETIME
  updatedAt: Date;     // DATETIME
}
```

注意 `bonus: string`——mysql2 查询 DECIMAL 默认返回字符串（`'9.90'`），这是刻意为之，转成 JS number 会丢精度。

### DESC：看看表长什么样

```sql
DESC articles;
```

```text
+-------------+------------------+------+-----+-------------------+
| Field       | Type             | Null | Key | Default           |
+-------------+------------------+------+-----+-------------------+
| id          | int unsigned     | NO   | PRI | NULL              |
| title       | varchar(200)     | NO   |     | NULL              |
| content     | text             | NO   |     | NULL              |
| author_name | varchar(50)      | NO   |     | 匿名              |
| status      | tinyint          | NO   |     | 0                 |
| views       | int unsigned     | NO   |     | 0                 |
| bonus       | decimal(10,2)    | NO   |     | 0.00              |
| created_at  | datetime         | NO   |     | CURRENT_TIMESTAMP |
| updated_at  | datetime         | NO   |     | CURRENT_TIMESTAMP |
+-------------+------------------+------+-----+-------------------+
```

这就是运行时的「接口定义查看器」——拿到任何陌生表，先 `DESC` 一下。

再建一张评论表，本章后面 join 场景用得上：

```sql
CREATE TABLE comments (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT,
  article_id INT UNSIGNED NOT NULL COMMENT '所属文章ID',
  nickname   VARCHAR(50)  NOT NULL,
  content    VARCHAR(1000) NOT NULL,
  created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_article_id (article_id)  -- 按文章查评论是高频操作，建索引
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='评论表';
```

## INSERT：往数组里 push

```sql
-- 插入一条：字段名和值一一对应，id/时间戳有默认值不用传
INSERT INTO articles (title, content, author_name, status)
VALUES ('为什么我放弃了 Redux', '正文省略...', '蜜璃', 1);

-- 批量插入：一次 push 多条，比循环单条快得多
INSERT INTO articles (title, content, author_name, status) VALUES
  ('CSS 布局三十年进化史', '正文...', '炭治郎', 1),
  ('我的第一篇草稿', '还没写完...', '蜜璃', 0);
```

前端类比：

```ts
articles.push({ title: '为什么我放弃了 Redux', content: '...', authorName: '蜜璃', status: 1 });
// id、createdAt 由「数据库层面的默认值」填充，相当于一个中央化的构造函数
```

## SELECT：查询就是 filter

### 基础查询与 WHERE

```sql
-- 查全部（开发调试用，生产别对大表 SELECT *）
SELECT * FROM articles;

-- 只取需要的列（好习惯，省带宽也更快）
SELECT id, title, views FROM articles;

-- WHERE：filter 条件
SELECT * FROM articles WHERE status = 1;
SELECT * FROM articles WHERE views > 100 AND status = 1;
SELECT * FROM articles WHERE author_name = '蜜璃' OR views > 1000;
```

前端类比：

```ts
articles.filter(a => a.views > 100 && a.status === 1);
```

### IN / BETWEEN：多值与区间

```sql
-- IN：命中集合中任意一个（类比 includes）
SELECT * FROM articles WHERE status IN (0, 1);

-- BETWEEN：闭区间，含两端（类比 >= && <=）
SELECT * FROM articles WHERE views BETWEEN 100 AND 500;

-- 模糊查询：LIKE，% 匹配任意字符
SELECT * FROM articles WHERE title LIKE '%Redux%';   -- 包含
SELECT * FROM articles WHERE title LIKE '为什么%';    -- 开头是
```

### ORDER BY + LIMIT：排序与分页

```sql
-- 按浏览量倒序取前 10（类比 sort + slice）
SELECT id, title, views FROM articles
ORDER BY views DESC
LIMIT 10;

-- 分页：LIMIT 每页条数 OFFSET 跳过条数
-- 第 1 页（每页 10 条）：跳过 0 条
SELECT id, title FROM articles ORDER BY id DESC LIMIT 10 OFFSET 0;
-- 第 2 页：跳过 10 条
SELECT id, title FROM articles ORDER BY id DESC LIMIT 10 OFFSET 10;
-- 常见简写：LIMIT 偏移量, 条数
SELECT id, title FROM articles ORDER BY id DESC LIMIT 10, 10;
```

前端类比，一模一样的思路：

```ts
const page = 2, pageSize = 10;
articles
  .sort((a, b) => b.id - a.id)
  .slice((page - 1) * pageSize, page * pageSize);
```

记住换算公式：**OFFSET = (页码 - 1) × 每页条数**。

### 聚合快览（第 7 章细讲）

```sql
SELECT COUNT(*) AS total FROM articles WHERE status = 1;
-- 一行代码拿到「总数」，列表页分页器就靠它
```

## UPDATE：改数据，一定要带 WHERE

```sql
-- 把 id=1 的文章改为已发布
UPDATE articles SET status = 1, views = views + 1 WHERE id = 1;
```

**血泪警告：UPDATE 不带 WHERE = 更新全表。** 一条 `UPDATE articles SET status = 0` 会让所有文章变草稿。生产事故排行榜常年第一名。养成两个习惯：

1. 写 UPDATE/DELETE 时**先写 WHERE 再补 SET**；
2. 拿不准时，先把 WHERE 条件拿去 SELECT 一遍，确认影响的就是那几行：

```sql
-- 先看要改哪些行
SELECT id FROM articles WHERE author_name = '蜜璃' AND status = 0;
-- 确认无误后再改
UPDATE articles SET status = 1 WHERE author_name = '蜜璃' AND status = 0;
```

前端类比：

```ts
// 带条件更新
articles.filter(a => a.id === 1).forEach(a => { a.status = 1; a.views++; });
// 不带 WHERE ≈ articles.forEach(a => a.status = 1) —— 全军覆没
```

## DELETE 与软删除：数据尽量「假删」

```sql
-- 物理删除：真的删了，找不回来
DELETE FROM comments WHERE id = 5;
```

但真实业务里，**直接 DELETE 是危险操作**——用户要恢复、要审计、要防误删。业界主流做法是**软删除（soft delete）**：加一个 `deleted` 标记字段，查询时过滤掉。

```sql
-- 给表加软删标记（0正常 1已删除）
ALTER TABLE articles ADD COLUMN deleted TINYINT NOT NULL DEFAULT 0 COMMENT '是否删除';

-- 「删除」= 打标记
UPDATE articles SET deleted = 1 WHERE id = 1;

-- 所有查询都要带上过滤条件，只看未删除的
SELECT * FROM articles WHERE deleted = 0 AND status = 1;

-- 定期由后台任务真正清理（不是你的代码现场做）
```

什么时候允许物理删除：评论这种低价值数据、或法务要求（GDPR 删除用户数据）。核心业务数据一律软删。

## Node.js 连接 MySQL：mysql2/promise

### 安装与连接

```bash
npm install mysql2
```

```js
// db.js —— 统一的连接出口
const mysql = require('mysql2/promise');

// 创建连接池（别用单连接，池会复用连接，第 12 章细讲）
const pool = mysql.createPool({
  host: '127.0.0.1',
  port: 3306,
  user: 'root',
  password: '123456',
  database: 'blog_db',
  connectionLimit: 10,   // 池大小
  waitForConnections: true,
});

module.exports = pool;
```

### CRUD 全套示例

```js
const pool = require('./db');

// 增：query 返回 [result]，insertId 是新行的主键
async function createArticle({ title, content, authorName }) {
  const [result] = await pool.query(
    'INSERT INTO articles (title, content, author_name) VALUES (?, ?, ?)',
    [title, content, authorName]
  );
  return result.insertId;
}

// 查：query 返回 [rows]，rows 就是对象数组
async function getArticles({ page = 1, pageSize = 10 }) {
  const offset = (page - 1) * pageSize;
  const [rows] = await pool.query(
    'SELECT id, title, views, created_at FROM articles WHERE deleted = 0 AND status = 1 ORDER BY id DESC LIMIT ? OFFSET ?',
    [pageSize, offset]
  );
  // rows: [{ id: 1, title: '...', views: 42, created_at: Date, ... }, ...]
  return rows;
}

// 改：affectedRows 是受影响行数，可用于判断「改没改到」
async function publishArticle(id) {
  const [result] = await pool.query(
    'UPDATE articles SET status = 1 WHERE id = ? AND deleted = 0',
    [id]
  );
  return result.affectedRows > 0;
}

// 删：软删除
async function softDeleteArticle(id) {
  const [result] = await pool.query(
    'UPDATE articles SET deleted = 1 WHERE id = ?',
    [id]
  );
  return result.affectedRows > 0;
}
```

### 重点：参数化查询，防 SQL 注入

**这一节是全章最重要的 5 分钟。** 先看反面教材：

```js
// ❌ 字符串拼接——千古罪人写法
const sql = `SELECT * FROM articles WHERE title = '${ userInput }'`;
// 用户输入：' OR '1'='1
// 拼出来的 SQL：SELECT * FROM articles WHERE title = '' OR '1'='1'
// → 条件永真，全表数据泄露！甚至可以拼 DROP TABLE
```

用户输入一旦被拼进 SQL，攻击者就能「越权改写你的 SQL 语句」——这就是 SQL 注入，历史上无数数据泄露事件的元凶。

正确做法：**用 `?` 占位符，参数单独传数组**，驱动会把值安全转义，输入永远只是「值」，不可能变成「SQL 的一部分」：

```js
// ✅ 参数化：占位符 ? + 参数数组，用户输入永远被当纯数据
await pool.query(
  'SELECT * FROM articles WHERE title = ? AND author_name = ?',
  [userInput, '蜜璃']
);

// ✅ IN 也要参数化（先按个数生成占位符）
const ids = [1, 5, 9];
const placeholders = ids.map(() => '?').join(',');   // '?,?,?'
await pool.query(
  `SELECT * FROM articles WHERE id IN (${placeholders})`,
  ids
);

// LIKE 的通配符在参数里，不在 SQL 里
await pool.query(
  'SELECT * FROM articles WHERE title LIKE ?',
  [`%${keyword}%`]
);
```

一条铁律：**SQL 语句里永远不出现模板字符串拼接的用户输入**。代码评审看到 `` `...${userInput}...` `` 直接打回。同理，`query()` 用 `?`；如果要用 `pool.execute()`（预编译，可稍微提速），同样是占位符写法。

## 常见陷阱与最佳实践

- **UPDATE/DELETE 忘写 WHERE**：全表更新/删除，头号生产事故。先写 WHERE，拿不准先 SELECT 验证。
- **金额用 FLOAT/DOUBLE**：精度丢失。一律 `DECIMAL(10,2)`，且注意驱动返回的是字符串。
- **`SELECT *` 上生产**：列一多传输和解析都慢，且表加字段后代码拿到意外数据。明确列出需要的列。
- **拼接 SQL 导致注入**：永远参数化，占位符 `?` + 数组。没有例外。
- **不用软删除**：核心数据物理删了就没了。加 `deleted` 字段，查询统一过滤。代价是所有查询都要记得带 `deleted = 0`——用 ORM 或统一封装规避遗漏。
- **utf8 而不是 utf8mb4**：MySQL 的 utf8 是残缺的三字节实现，存不了 emoji。建库建表都指定 utf8mb4。
- **LIMIT 深分页**：`LIMIT 100000, 10` 要先扫过 10 万行，越翻越慢。大列表用「游标分页」：`WHERE id < 上一页最小id LIMIT 10`（第 4 章结合索引再讲）。
- **时区问题**：DATETIME 存的是字面时间不带时区，连接时统一时区（连接配置 `timezone: '+08:00'`），否则差 8 小时的经典 bug。
- **VARCHAR 长度随手写 500**：长度是真实约束，按业务上限给，别拍脑袋。

## 速查表

| 操作 | SQL | 前端类比 |
| ---- | --- | -------- |
| 建库 | `CREATE DATABASE db DEFAULT CHARACTER SET utf8mb4;` | 新建项目目录 |
| 建表 | `CREATE TABLE t (...字段+约束...);` | `interface T {...}` |
| 看结构 | `DESC t;` | 查看接口定义 |
| 插入 | `INSERT INTO t (a, b) VALUES (?, ?);` | `arr.push({...})` |
| 查询 | `SELECT a, b FROM t WHERE 条件;` | `filter` + 取列 |
| 多值匹配 | `WHERE id IN (1, 2)` | `includes` |
| 区间 | `WHERE v BETWEEN 1 AND 9` | `>= 1 && <= 9` |
| 模糊 | `WHERE title LIKE '%x%'` | `includes` |
| 排序 | `ORDER BY v DESC` | `sort` |
| 分页 | `LIMIT 条数 OFFSET 偏移` | `slice(start, end)` |
| 计数 | `SELECT COUNT(*) FROM t;` | `arr.length`（服务端版） |
| 更新 | `UPDATE t SET a = ? WHERE 条件;` | 找到行改字段 |
| 删除 | `DELETE FROM t WHERE 条件;` | `splice`（生产用软删） |
| 加字段 | `ALTER TABLE t ADD COLUMN ...;` | 接口加可选字段 |

| Node 侧（mysql2/promise） | 返回值 | 用途 |
| ---- | ---- | ---- |
| `pool.query(sql, params)` | `[rows]` / `[result]` | 通用执行 |
| `result.insertId` | number | INSERT 后拿新 id |
| `result.affectedRows` | number | UPDATE/DELETE 影响行数 |

## 小结

本章完成了 MySQL 的第一次实战闭环：**建库建表 = 定义强类型接口**（字段类型 INT/VARCHAR/TEXT/DATETIME/DECIMAL + 约束 PRIMARY KEY/NOT NULL/DEFAULT/AUTO_INCREMENT），`DESC` 查看结构；CRUD 全套——INSERT 是 push、SELECT 是 filter（WHERE/IN/BETWEEN/LIKE/ORDER BY/LIMIT 分页）、UPDATE 必须带 WHERE、删除优先软删除；最后用 mysql2/promise 在 Node 里跑通增删改查，并记住了全章最重要的一条铁律：**永远参数化查询，防 SQL 注入**。

下一章转向 MongoDB：不用写 SQL，用 Mongoose 定义 Schema，像操作 JSON 一样存取数据——顺便对照着看，你会发现两者殊途同归。

下一章：[第 3 章：MongoDB 入门：集合文档与 CRUD](03-MongoDB入门集合文档与CRUD.md)
