# 第 10 章：线上表结构变更：DDL 操作与规范

## 本章概述

> 开发环境里 `ALTER TABLE` 随手一跑，一秒完成；到了线上，同一条 SQL 可能让一张千万行的表「卡住」几分钟甚至几小时——期间所有请求排队、接口超时、用户流失。本章讲清楚：线上改表结构（DDL）到底会发生什么、什么操作危险、以及一套「加字段四步走」的多步上线流程。学完你就敢动线上的表了——而且是规范地动。

> MySQL ALTER TABLE 官方文档：https://dev.mysql.com/doc/refman/8.0/en/alter-table.html
> MySQL 8.0 INSTANT ADD COLUMN：https://dev.mysql.com/doc/refman/8.0/en/innodb-online-ddl-operations.html
> MySQL 8.0 何时需要重建表：https://dev.mysql.com/doc/refman/8.0/en/innodb-online-ddl.html

## 先认识 DDL：它和 DML 不是一回事

前面章节写的都是 **DML**（Data Manipulation Language）——`INSERT` / `UPDATE` / `DELETE` / `SELECT`，操作的是**数据本身**，行级别的。

而 **DDL**（Data Definition Language）改的是**表的结构**——列的定义、索引、约束。类比前端：

```ts
// DML ≈ 修改数组里的元素（改数据，结构不变）
users.push({ id: 3, name: '伊之助' });
users[0].name = '蜜璃酱';

// DDL ≈ 修改 TS 接口定义（改结构，影响所有行）
interface UserRow {
  id: number;
  name: string;
  age: number;
  email: string;
  phone: string;   // ← 新加的，相当于 ALTER TABLE ADD COLUMN
}
```

改数据是「往仓库里搬一箱货」，改结构是「给仓库重新砌墙」。墙砌得好好的，你非要拆一面——所有依赖这面墙的货架都得挪。这就是 DDL 危险的本质：**它影响的是整张表的所有数据**。

## 常见 DDL 操作一览（MySQL）

以下面这张表为基底，过一遍最常用的 DDL：

```sql
CREATE TABLE `orders` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id` BIGINT UNSIGNED NOT NULL,
  `amount` DECIMAL(10, 2) NOT NULL DEFAULT 0,
  `status` VARCHAR(20) NOT NULL DEFAULT 'created',
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4;
```

### 加列：ADD COLUMN

```sql
-- 最常见的需求：给订单加一个「备注」字段
ALTER TABLE `orders`
  ADD COLUMN `remark` VARCHAR(255) NOT NULL DEFAULT '' COMMENT '订单备注';
```

要点都在细节里：

- `NOT NULL DEFAULT ''`：给默认值（后面「实用建议」一节细讲为什么）
- `COMMENT '订单备注'`：注释必须写，三个月后的你会感谢现在的你
- 列加在**表尾**（不指定位置）

### 改列类型：MODIFY COLUMN

```sql
-- 把备注从 255 扩到 500
ALTER TABLE `orders`
  MODIFY COLUMN `remark` VARCHAR(500) NOT NULL DEFAULT '' COMMENT '订单备注';
```

`MODIFY` 只改列的**定义**（类型、默认值、注释），不能改名。注意：**类型变更往往需要重建表**，是大表上最重的 DDL 之一。而且缩小类型（如 VARCHAR(500) → VARCHAR(100)）可能因已有数据超长而失败，扩宽则相对安全。

### 改列名（可顺便改类型）：CHANGE COLUMN

```sql
-- 把 remark 改名为 order_remark（新名在前，旧定义在后，容易写反，注意！）
ALTER TABLE `orders`
  CHANGE COLUMN `remark` `order_remark` VARCHAR(500) NOT NULL DEFAULT '' COMMENT '订单备注';
```

`CHANGE` = 改名 + 可同时改定义。语法是 `旧名 新名 新定义`。它是 DDL 里最容易写错顺序的一条。

### 删列：DROP COLUMN

```sql
-- 删掉不再需要的字段
ALTER TABLE `orders`
  DROP COLUMN `order_remark`;
```

**线上删列是大忌**（后面流程一节会讲：删列必须是多步上线流程的最后一步，且要观察很久才敢执行）。数据删了就没了，回滚 = 从备份里恢复。

### 加索引：ADD INDEX / ADD UNIQUE INDEX

```sql
-- 给 user_id 加普通索引（第 4 章讲过：外键列、查询条件列要建索引）
ALTER TABLE `orders`
  ADD INDEX `idx_user_id` (`user_id`);

-- 唯一索引：防重复（比如同一用户同一秒不能下两单的场景）
ALTER TABLE `orders`
  ADD UNIQUE INDEX `uk_user_status` (`user_id`, `status`);
```

加索引**不改变数据内容**，只是新建一棵 B+ 树。MySQL 5.6+ 支持在线加索引（不锁写），但大表上仍要扫描全表建树，耗时和行数成正比——千万行的表可能要几分钟。

### MongoDB 对比：根本没有这些

同样的「订单加备注」需求，MongoDB 一条 DDL 都不用写：

```js
// 新代码直接写入新字段，完事
db.orders.insertOne({ userId: 1, amount: 99, remark: '加急' });

// 旧文档没有 remark 字段？查询不受影响
db.orders.find({ remark: '加急' });  // 只命中新写入的
```

这就是第 1 章说的「schema 灵活」在工程上的直接红利——**加字段零 DDL、零锁表**。但 MongoDB 也有自己的坑（本章最后一节讲：应用层兼容）。

## 线上加字段为什么要小心：锁表的前世今生

新手最大的疑问：「不就是加个列吗，为什么大家都这么紧张？」

因为**某些 DDL 在执行期间会锁表**——锁写（所有 INSERT/UPDATE/DELETE 排队）甚至锁读写。想象你的接口正在每秒处理 500 个请求，突然这张表锁写 10 分钟：

```text
ALTER TABLE 开始 → 表被锁 → 30 万个请求排队 → 连接池被占满
→ 上游服务线程池被占满 → 级联雪崩 → 整个系统不可用
```

这不是吓唬人，是真实事故的标准剧本。而且更隐蔽的是：**DDL 是否锁表、锁多久，取决于 MySQL 版本和具体操作类型**——同样的 SQL，在测试环境（小表 + 新版本）秒过，到线上（大表 + 老版本）就是灾难。

### 版本演进：一句话认知即可

不需要成为 DBA，记住这个大致脉络就行：

```text
MySQL 5.5 及以前：加列、加索引基本都要锁表（Copy Table：整表复制一份）
MySQL 5.6 / 5.7：加了 Online DDL —— 加索引不再锁写（Inplace），但加列仍需重建表，大表上耗时巨大
MySQL 8.0：INSTANT 算法 —— 加列「瞬间」完成（只改元数据，不碰数据行）✨
```

MySQL 8.0 的 **INSTANT ADD COLUMN** 是革命性的：加列只修改表的元数据（类比：TS 接口加个可选字段，不用重新编译所有数据），千万行大表也是秒级完成。但注意它的限制：**加列只能加在表尾、一次加多列有限制、删列/改类型仍然不行**——这些还是要走重建表（8.0 也支持更快的并行重建，但仍要扫全表）。

一句话结论：

- **加列（表尾）+ MySQL 8.0 → INSTANT，基本安全**
- **改类型、删列、改列名 → 仍需重建表，大表上必须谨慎（低峰期 + 审核 + 可能用 gh-ost/pt-osc 这类在线变更工具——知道名字即可，用法交给 DBA）**
- **加索引 → 5.6+ 不锁写，但要扫全表，大表耗时注意**

### 大表到底多大才算「大」？

给个务实的直觉（非精确标准）：

| 行数 | DDL 体感 |
| ---- | -------- |
| < 10 万 | 基本随便跑，秒级 |
| 10 万 ~ 100 万 | 秒到分钟级，开始要挑时间 |
| 100 万 ~ 1000 万 | 分钟级，必须低峰期 + 审核 |
| > 1000 万 | 分钟到小时级，走在线变更工具或分批策略，必须 DBA 介入 |

前端自查方法：跑一条 `SELECT COUNT(*)` 前先看看表信息，或直接问后端/DBA「这表多大」。

## 线上变更规范流程：四道保险

任何一家有数据库事故 PTSD 的公司，都会沉淀出一套 DDL 规范。核心就四条：

### 保险一：低峰期执行

凌晨 2~4 点用户最少，即使 DDL 卡住，影响面最小。类比：给商场换扶梯，肯定选闭店之后，而不是周末下午。

```text
反例：周五下午 3 点发版顺手 ALTER TABLE（此时 QPS 高峰）
正例：DDL 变更单预约凌晨 3 点，由发布系统/DBA 定时执行
```

### 保险二：先在测试环境演练

**测试环境跑一遍，量一下耗时**，是预判线上风险最直接的手段：

```sql
-- 在测试库执行，重点观察：耗时、是否报错
ALTER TABLE `orders` ADD COLUMN `remark` VARCHAR(255) NOT NULL DEFAULT '' COMMENT '订单备注';
-- Query OK, 0 rows affected (0.02 sec)  ← 测试环境 2 万行 0.02s
```

注意：测试环境表小，耗时不能线性外推（测试 0.02s ≠ 线上 0.02s），但**语法错误、列名冲突、默认值非法**这类问题在测试环境就能全部暴露。如果公司有「和生产等量级的预发环境」，用它演练更准。

### 保险三：变更 SQL 走审核（工单 / DBA 审批）

成熟公司的标准流程是**工单系统**（Yearning、Archery、字节 Bytebase 这类开源/自研 SQL 审核平台）：

```text
你提交工单：库 + 表 + SQL + 回滚方案
     ↓
自动审核：语法检查、风险识别（大表？锁表操作？无 WHERE 的 UPDATE？）
     ↓
DBA 人工审批：确认可行、指定执行时间
     ↓
定时低峰执行 → 工单记录留档（出问题能追溯）
```

类比：直接 `git push` 到 main vs 走 PR review。**没有 review 的 DDL 就是没有 review 的 rm -rf**——语法没问题的 SQL 也可能是业务上错误的 SQL（改错列、删错索引）。

### 保险四：新旧代码兼容（多步上线）——最重要的一条

这是本章的精华。核心原则：**代码和表结构不能同时大变，要用「多次小步上线」代替「一次大上线」**。

经典场景：订单表要加 `remark` 字段，旧代码不认识它，新代码要写入它。错误的上线顺序会导致：旧代码 INSERT 没带 remark → 报错；或 DDL 还没执行新代码先上线 → 列不存在 → 全部请求 500。

**正确的四步走**（背下来）：

```text
第 1 步：执行 DDL 加字段（带 DEFAULT，表尾）
        ↓ 此时旧代码照常跑：INSERT 不带 remark 列 → 自动填默认值，完全兼容
第 2 步：发新代码（写入 remark，读 remark 时容忍默认值）
        ↓ 新旧文档/行并存：旧行 remark=''，新行有真实值，代码都能处理
第 3 步：迁移历史数据（分批 UPDATE，把存量行补上 remark）
        ↓ 全表数据就绪
第 4 步：观察一段时间（一周~一月），确认旧字段/旧逻辑无人再用，才敢删旧字段
```

为什么顺序不能乱？每一步都保证「**当前线上跑的所有代码，在当前表结构下都能正常工作**」：

- 先加字段再发代码：DDL 有默认值兜底，旧代码的 INSERT 不受影响
- 删字段放最后且要拖很久：可能有你不知道的旧脚本、报表、下游服务还在读它

迁移历史数据的代码也有讲究——**大表禁止一条 UPDATE 全量刷**（一个巨型事务，锁+ binlog 爆炸），要分批：

```js
// Node.js 分批迁移存量数据（每次 1000 条，循环刷）
const mysql = require('mysql2/promise');
const pool = mysql.createPool({ host: 'localhost', user: 'root', password: '123456', database: 'shop' });

async function migrate() {
  while (true) {
    // 每批只取「还没迁移的」1000 条主键
    const [rows] = await pool.query(
      'SELECT id FROM orders WHERE remark IS NULL AND remark_migrated = 0 LIMIT 1000'
    );
    if (rows.length === 0) break; // 全部迁完，退出

    // 一批一个小事务，快进快出，不长时间持锁
    await pool.query('UPDATE orders SET remark_migrated = 1 WHERE id IN (?)', [rows.map(r => r.id)]);
    await sleep(100); // 批间歇一口气，给线上正常请求让路
  }
}
migrate();
```

类比 React：「不要一次性 setState 一个巨型对象让整棵树重渲染，要拆成多次小更新」——数据迁移同理，**化整为零，每次影响最小**。

## 程序发布与 SQL 变更：两条独立的流程

前面讲的是「怎么安全地执行一条 DDL」，但真实场景里你面对的问题是：**Java / NestJS 后端系统要发布新版了，SQL 变更是怎么跟着一起上线的？程序发布会自动执行 SQL 吗？**

先给结论：**程序发布的单位是「代码」，SQL 变更的单位是「工单」——它们是两条独立的流程，SQL 需要人工审批后先于代码执行。**

### 真实公司的发布全流程

```text
开发提测：代码（含新字段相关的读写逻辑）+ SQL 变更脚本
     ↓
代码流程：CI 构建 → 测试环境验证 → 生产发布（镜像/jar 部署）
     ↓                                    ↑ 两者独立进行
SQL 流程：提交工单 → 平台自动审核 → DBA 人工审批 → 低峰期执行
     ↓
上线日：先执行 SQL 工单 → 验证表结构 → 再发布后端代码 → 冒烟验证
```

为什么 SQL 不跟着程序自动跑？三个理由：

| 理由 | 说明 |
| ---- | ---- |
| **危险等级不同** | 代码发错了可以回滚重发（分钟级）；DDL 执行错了（DROP 错列）几乎不可逆，回滚要靠备份恢复（小时级起步） |
| **锁表风险要人判断** | 大表 ALTER 可能锁表几分钟，必须挑低峰期、限流执行——时机判断需要人拍板 |
| **权限分离** | 开发通常**没有生产库写权限**（最小权限原则），生产 SQL 只能通过工单平台代执行，这是审计和追责的要求 |

SQL 工单平台（开源的 Archery、Yearning、Bytebase，云上的阿里云 DMS）会自动拦截高危语句：无 WHERE 的 UPDATE、影响行数超阈值的 DML、黑名单操作——被拦下的工单要么被打回改写，要么强制降级为分批执行。

### 另一条路线：Migration 工具（脚本进版本库）

并不是所有团队都走人工工单，另一条主流路线是把 SQL 脚本**纳入代码版本管理、由工具按序自动执行**：

| 技术栈 | 工具 | 机制 |
| ------ | ---- | ---- |
| Java | **Flyway / Liquibase** | 脚本命名 `V1__init.sql`、`V2__add_remark.sql` 进 git，应用启动时对比版本表，自动执行没跑过的 |
| NestJS | **TypeORM migrations / Prisma Migrate / Sequelize migration** | 同理，`migration:run` 按时间戳顺序执行，`migration:revert` 回滚 |

```ts
// NestJS + TypeORM 的一个 migration 文件——它就是一个带版本号的 SQL 脚本
export class AddRemark1700000000000 implements MigrationInterface {
  // up：向前执行
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE orders ADD COLUMN remark VARCHAR(255) NOT NULL DEFAULT '' COMMENT '订单备注'`
    );
  }
  // down：回滚（加列的回滚就是删列——注意这会丢数据，所以 down 常常是空实现或抛错）
  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE orders DROP COLUMN remark`);
  }
}
```

migration 的真正价值不是「自动执行」，而是：**每一次结构变更都有版本、有顺序、有记录**——哪个环境执行到哪个版本一目了然，不会出现「测试库加了字段、生产库忘了加」的低级事故。

但生产环境怎么执行 migration，各公司落地不同：

```text
开发/测试环境：migration 随发布自动执行（快速迭代，错了推倒重来）
生产环境：三种姿势
  ① 发布系统在 CI/CD 里触发 migration:run，但触发前有人工审批卡点
  ② migration 脚本导出为 SQL 工单，仍走 DBA 平台人工执行
  ③ 应用启动时自动跑（startup hook）——只有个人项目/小团队敢用
```

「生产库上应用一启动就自动跑 DDL」为什么危险？因为它把最危险的操作放在了无人看守的时刻——凌晨发布、DDL 卡住、没人盯守，事故就是这样过夜加倍的。

### 顺序铁律：先 SQL 还是先发代码？

实际操作中最容易搞错的就是这个顺序，原则只有一条：**每一步之后，线上跑的所有代码和当前表结构都必须互相兼容**。

```text
✅ 加字段（后向兼容，DDL 先行）：
  ① 执行 ALTER ADD COLUMN（带 DEFAULT）
     旧代码不认识新列，但 INSERT 少写一列有默认值兜底 → 不受影响
  ② 发布新代码（开始写入新列）
  ③ 分批迁移历史数据
  ④ 观察期后（下个版本）再删旧字段（如果有）

❌ 先发代码再加字段：
  新代码 SELECT remark → 生产库没有这列 → 全线 Unknown column 报错

✅ 删字段（前向不兼容，代码先行）：
  ① 先发「不再读写该列」的新代码
  ② 观察一个发布周期，确认无残留引用（包括旧脚本、报表、下游服务）
  ③ 再提 DROP COLUMN 工单
```

一句话总结：**加字段 SQL 先行（默认值兜底），删字段代码先行（确认无人用）**——方向正好相反。

### 前端视角的对照

你其实早就见过同款模式：

```text
后端发布 + SQL 工单审批  ≈  前端发布 + CDN 缓存刷新等待
                            代码先上，旧缓存要等 TTL 过期（index.html 立即生效、hash 资源永久有效）

migration 的 up/down     ≈  git 的 commit / revert
                            都有版本、都可追溯，但有些操作 revert 不回来（删列 ≈ force push）

先加字段再发代码          ≈  先加可选 CSS 类再上 JS（新 JS 找不到类会报错，新类没人用则无害）
```

## 新增字段的实用建议（避坑清单）

### 建议 1：永远带 DEFAULT

```sql
-- ✅ 好：有默认值，旧代码 INSERT 不写这列也不报错
ALTER TABLE `orders` ADD COLUMN `source` VARCHAR(20) NOT NULL DEFAULT 'app' COMMENT '订单来源';

-- ❌ 坏：NOT NULL 且无默认值 —— 线上地狱
ALTER TABLE `orders` ADD COLUMN `source` VARCHAR(20) NOT NULL COMMENT '订单来源';
```

后者的问题：DDL 执行的一瞬间，**线上正在跑的所有旧代码的 INSERT 语句全部报错**——因为它们的 INSERT 明确列出了所有列，却不知道新列的存在，而新列 NOT NULL 又无默认值，MySQL 拒绝插入。这就是「NOT NULL 无默认值坑线上」的经典事故。

### 建议 2：加在表尾

```sql
-- ✅ 好：不指定位置 = 加在表尾（MySQL 8.0 才能享受 INSTANT）
ALTER TABLE `orders` ADD COLUMN `source` VARCHAR(20) NOT NULL DEFAULT 'app';

-- ❌ 坏：AFTER 强行插到中间 —— 瞬间失去 INSTANT 资格，需要重建表
ALTER TABLE `orders` ADD COLUMN `source` VARCHAR(20) NOT NULL DEFAULT 'app' AFTER `status`;
```

列的物理顺序对功能毫无影响（永远别 `SELECT *`，永远显式写列名），没必要为了「看着整齐」把它插到中间。

### 建议 3：变更 SQL 写全注释和 IF EXISTS 防重

```sql
-- 加列前先查一把，防止工单重复执行报错
SELECT * FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = 'shop' AND TABLE_NAME = 'orders' AND COLUMN_NAME = 'source';
-- 没查到再执行 ADD；MySQL 8.0 之前没有 IF NOT EXISTS（8.0 部分支持），全靠先查后改
```

## MongoDB 的优势与应用层兼容

### 优势：加字段零 DDL

回到开头的需求，MySQL 要走四步，MongoDB 是这样的：

```js
// 直接写入带新字段的文档，没有任何 DDL
db.orders.insertOne({ userId: 1, amount: 99, remark: '加急', source: 'app' });
```

没有任何「表结构」需要变更，字段写进去就存在了。这就是文档型数据库对快速迭代业务的友好之处——**需求频繁加字段的项目（CMS、埋点、商品中心），MongoDB 能省掉大量 DDL 工序**。

### 但要小心：应用层兼容要自己兜底

DDL 没了，但「新旧数据并存」的问题**一个都没少**，只是从数据库层挪到了应用层：

```js
// 陷阱代码：旧文档没有 remark 字段，直接用会出问题
const remark = order.remark.length;        // ❌ undefined.length → TypeError，接口 500
const remark = order.remark || '';         // ⚠️ 能跑，但如果 remark 是 0/false 会被吞（第 12 章 review 规范同款问题）
const remark = order.remark ?? '';         // ✅ 只兜 null/undefined，语义最准
```

正确姿势是**在 Schema 层统一兜默认值**，业务代码拿到的永远是稳定结构：

```ts
// Mongoose：schema 定义 default，旧文档读出来也会被补上默认值
import { Schema, model } from 'mongoose';

const orderSchema = new Schema(
  {
    userId: { type: Number, required: true },
    amount: { type: Number, required: true },
    remark: { type: String, default: '' },   // ← 旧文档没有 remark？读出来自动是 ''
    source: { type: String, default: 'app' } // ← 同上
  },
  { versionKey: false }
);

export const Order = model('Order', orderSchema);
// 读旧文档：order.remark === ''（而不是 undefined），业务代码安心用
```

这就是 MongoDB 版的「多步上线」——虽然没有 DDL 步骤，但「新代码容忍旧文档」这一步**不能省**。区别只是：MySQL 靠 `DEFAULT` 在数据库层兜底，MongoDB 靠 Schema default 在应用层兜底。

一句话总结两者：

```text
MySQL：    结构变更重（DDL），变更后数据结构统一，代码省心
MongoDB：  结构变更零成本，但结构不统一的风险由代码承担
—— 本质是第 1 章心智模型差异在工程流程上的投影
```

## 线上 DDL Checklist（贴工位版）

每次线上表结构变更，对照打勾：

```text
□ 1. 必要性：真的需要改结构吗？能否用预留字段/JSON 列/新表代替？
□ 2. 表规模确认：目标表多少行？>100 万行走 DBA / 在线变更工具
□ 3. 测试环境演练通过：语法正确、无列名冲突、记录了耗时
□ 4. 加列三件套：带 DEFAULT、加在表尾、写 COMMENT
□ 5. 绝不 NOT NULL 无默认值（除非全表已回填再收紧）
□ 6. 走工单审核：SQL + 影响评估 + 回滚方案，DBA 审批
□ 7. 约定低峰期执行（凌晨），执行人在线盯守
□ 8. 多步上线顺序正确：先加字段 → 再发代码 → 再迁数据 → 最后删旧
□ 9. 删字段/删索引：确认无下游依赖（旧脚本、报表、其他服务），观察期足够
□ 10. 迁移历史数据分批执行（每批千条级 + sleep），禁止单条巨型 UPDATE
□ 11. 回滚方案明确：DDL 本身难回滚（删列=删数据），靠备份兜底（第 12 章讲备份）
□ 12. 执行后验证：SHOW CREATE TABLE 核对结构 + 业务接口冒烟
□ 13. 顺序铁律：加字段 SQL 先于代码、删字段代码先于 SQL；SQL 工单与代码发布各自走流程，不混在一起
□ 14. 用了 migration 工具的，确认脚本已随代码提交（开发/测试已执行），生产执行方式（自动/工单）与团队约定一致
```

执行后验证的 SQL：

```sql
-- 看最终表结构，逐字段核对
SHOW CREATE TABLE `orders`\G
```

## 常见陷阱与最佳实践

- **「测试环境秒级，线上也肯定快」**：测试表 2 万行、线上表 2000 万行，差三个数量级。DDL 耗时和行数成正比（除 INSTANT 外），务必按线上规模评估。
- **周五下午发版顺手改表**：DDL 变更要挑低峰期、要有 DBA 盯守。周五下午出事 = 全组周末泡汤，行业默认「周五不发版、更不改表」。
- **一条 ALTER 塞多个操作**：`ALTER TABLE t ADD COLUMN a..., ADD COLUMN b..., DROP COLUMN c`——DDL 是原子的（8.0），要么全成要么全败，但混入高风险操作会让「安全的加列」被「危险的删列」连坐。建议按风险等级拆开提交。
- **直接 DROP COLUMN 删旧字段**：删列不可回滚（数据直接没了）。必须确认无任何代码/脚本/报表引用后再删，且留足观察期。心里没底就先留着，废弃字段占的那点存储远比删错列的代价便宜。
- **以为 MongoDB 加字段就万事大吉**：DDL 没了，旧文档兼容问题还在。Mongoose Schema 层给 default、代码用 `??` 兜底，一个都不能少。
- **用 GUI 工具在线上点「设计表」改结构**：GUI 生成的 ALTER 语句你看不到全文，等于把变更权交给了工具。线上 DDL 必须走可审计的 SQL 工单。
- **忽略字符集/排序规则**：新加的 VARCHAR 列如果和表字符集不一致（表 utf8mb4、列 utf8），后续 JOIN/比较会出现隐式转换导致索引失效。建列时不指定 charset 就会继承表的，通常没问题——但用 GUI 改表时容易带出不一致，工单审核能拦住。

## 速查表

| 操作 | MySQL 语法 | 危险度（大表） | 说明 |
| ---- | ---------- | -------------- | ---- |
| 加列（表尾） | `ALTER TABLE t ADD COLUMN c INT NOT NULL DEFAULT 0` | 8.0 低（INSTANT）/ 5.7 高 | 必带 DEFAULT |
| 改类型 | `ALTER TABLE t MODIFY COLUMN c VARCHAR(500)` | 高 | 需重建表 |
| 改列名 | `ALTER TABLE t CHANGE COLUMN old new 定义` | 高 | 需重建表，注意新旧名顺序 |
| 删列 | `ALTER TABLE t DROP COLUMN c` | 高且不可回滚 | 多步上线的最后一步 |
| 加索引 | `ALTER TABLE t ADD INDEX idx_c (c)` | 中 | 5.6+ 不锁写，但扫全表 |
| 加唯一索引 | `ALTER TABLE t ADD UNIQUE INDEX uk_c (c)` | 中 | 注意存量数据可能已重复导致失败 |
| 删索引 | `ALTER TABLE t DROP INDEX idx_c` | 低 | 元数据操作，秒级 |
| MongoDB 加字段 | （无 DDL，直接写入） | 零 | 应用层用 Schema default 兜底 |

多步上线顺序速记：

```text
加字段(带默认值) → 发新代码 → 分批迁历史数据 → 观察期 → 删旧字段
   DDL            部署          数据操作          时间        DDL(最后!)
```

## 小结

本章把「线上改表」这件事讲透了：DDL（ALTER TABLE）改的是表结构，影响全表，与 DML 有本质区别；大表 DDL 有锁表/耗时风险，MySQL 8.0 的 INSTANT 让「表尾加列」变得安全，但改类型/删列/改列名仍需重建表，必须低峰期 + 工具辅助；线上变更四道保险——低峰期、测试演练、工单审核、多步上线兼容；程序发布与 SQL 变更是两条独立流程——Java 的 Flyway、NestJS 的 TypeORM migrations 把脚本纳入版本管理，但生产执行仍有人工审批卡点，顺序铁律是「加字段 SQL 先行、删字段代码先行」；加字段三件套——带 DEFAULT、加表尾、写 COMMENT；MongoDB 免 DDL 但要在应用层（Mongoose default + `??`）兜旧文档的兼容。最后留了一张可以贴在工位的 14 条 DDL checklist。

到这里，本系列的「线上进阶」部分（分库分表 → DDL 规范）就完成了。下一章换个轻松又实用的方向——不用自己搭数据库的「云数据库」，以微信小程序云开发为例。

下一章：[第 11 章：云数据库：微信云开发](11-云数据库微信云开发.md)
