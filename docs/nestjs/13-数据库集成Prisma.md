# 第 13 章：数据库集成 Prisma

## 本章概述

> 数据库是应用的记忆。记忆要么可靠，要么是灾难。

Express 项目里接 Prisma 的常规姿势是：在某个 `db.js` 里 `export const prisma = new PrismaClient()`，然后到处 `import { prisma } from '../db'`。能用，但连接的生命周期无人管理，单例靠模块缓存侥幸工作，测试时难以替换。NestJS 用「Service 封装 + Module 导出 + 生命周期钩子」把 Prisma 收编为一个标准的可注入 Provider，连接的开启与关闭由框架统一调度。

## 1.1 为什么选 Prisma

Prisma 是一个**类型安全的现代 ORM**，与传统 ORM（TypeORM、Sequelize）相比，它有几个显著特点：

| 特性 | 传统 ORM（TypeORM） | Prisma |
| :-- | :-- | :-- |
| 模型定义 | 实体类 + 装饰器（`@Column` 等） | 独立的 `schema.prisma` 文件 |
| 类型安全 | 运行时反射，类型与实现耦合 | schema 生成 client，类型严格 |
| 查询 API | 链式 QueryBuilder | 对象式查询，无魔法字符串 |
| 迁移工具 | 需手动写迁移类 | `prisma migrate dev` 自动生成 |
| IDE 体验 | 一般 | 极佳（自动补全字段、类型推导完整） |

Prisma 的核心理念是 **schema 优先**：你在一个 `.prisma` 文件里声明数据模型，它生成强类型的 client，所有查询都有完整类型推导。

```typescript
// Prisma 查询：对象式，类型完全推导
const user = await prisma.user.findUnique({
  where: { id: 1 },
  include: { posts: true }, // 自动知道 user 有 posts 关系
});
// user.posts 的类型是 Post[]，无需手动声明
```

> **对照理解**：Express 里 Prisma 是一个「全局单例工具」；NestJS 里 Prisma 是一个「受 DI 容器管理的服务」，生命周期可控、可测试、可替换。

## 1.2 安装与初始化

在已创建的 NestJS 项目中安装 Prisma：

```bash
# 安装 Prisma CLI（开发依赖）和 client（运行时依赖）
npm install prisma --save-dev
npm install @prisma/client
```

初始化 Prisma：

```bash
npx prisma init
```

这条命令会做两件事：

1. 创建 `prisma/schema.prisma` 文件（数据模型定义）。
2. 在项目根目录创建或更新 `.env` 文件，写入一个示例 `DATABASE_URL`。

`.env` 里的示例：

```bash
# .env
DATABASE_URL="postgresql://postgres:123456@localhost:5432/mydb?schema=public"
```

> 此时如果项目已经用 `@nestjs/config`（第 12 章），这个 `DATABASE_URL` 会被自动加载。否则要确保 `dotenv` 能读到它（`prisma` 命令本身会读 `.env`，但运行时 NestJS 应用需要自己加载）。

## 1.3 schema.prisma 基本结构

`schema.prisma` 由三部分组成：`datasource`、`generator`、`model`。

```prisma
// prisma/schema.prisma

// 1. datasource：声明数据库连接信息
datasource db {
  provider = "postgresql"            // 数据库类型：postgresql / mysql / sqlite / mongodb
  url      = env("DATABASE_URL")     // 从环境变量读取连接字符串
}

// 2. generator：声明如何生成 client
generator client {
  provider = "prisma-client-js"      // 生成 JS/TS client（默认且最常用）
}

// 3. model：声明数据表
model User {
  id        Int      @id @default(autoincrement())  // 主键，自增
  email     String   @unique                          // 唯一约束
  name      String?                                   // 可空字段
  role      UserRole  @default(USER)                  // 枚举字段，默认 USER
  createdAt DateTime @default(now())                  // 创建时间
  updatedAt DateTime @updatedAt                       // 更新时间，自动维护

  // 一对多关系：一个用户有多篇文章
  posts Post[]

  @@map("users") // 映射到数据库表名 users（model 名与表名解耦）
}

model Post {
  id        Int      @id @default(autoincrement())
  title     String
  content   String?
  published Boolean  @default(false)
  authorId  Int

  // 多对一关系：多篇文章属于一个用户
  author User @relation(fields: [authorId], references: [id])

  @@map("posts")
}

// 枚举：会生成对应的 TS 类型
enum UserRole {
  USER
  ADMIN
}
```

关键字段说明：

| 语法 | 作用 |
| :-- | :-- |
| `@id` | 标记主键 |
| `@default(autoincrement())` | 自增默认值 |
| `@default(now())` | 默认当前时间 |
| `@updatedAt` | 每次更新自动刷新 |
| `@unique` | 唯一约束 |
| `@relation` | 声明外键关系 |
| `@@map("name")` | 模型映射到指定表名 |
| `@@index([field])` | 创建索引 |

定义好 schema 后，创建数据库表：

```bash
# 开发环境：根据 schema 生成迁移并应用
npx prisma migrate dev --name init

# 这条命令会：
# 1. 在 prisma/migrations/ 下生成迁移文件
# 2. 应用迁移到数据库
# 3. 重新生成 Prisma Client
```

## 1.4 生成 Prisma Client

修改 schema 后，需要重新生成 client：

```bash
npx prisma generate
```

生成的 client 位于 `node_modules/@prisma/client`，在代码里这样引入：

```typescript
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
// prisma.user、prisma.post 等模型可以直接访问
```

> **开发循环**：改 `schema.prisma` -> `npx prisma migrate dev` -> 自动重新生成 client -> 代码里立即有新类型。建议在 `package.json` 加个脚本：
> ```json
> "prisma:generate": "prisma generate",
> "prisma:migrate": "prisma migrate dev"
> ```

## 1.5 封装 PrismaService

Express 里的写法：

```typescript
// Express：全局单例，连接生命周期无人管理
// db.ts
import { PrismaClient } from '@prisma/client';
export const prisma = new PrismaClient();
// 应用退出时连接不会优雅关闭（除非手动 process.on('SIGTERM')）
```

NestJS 的正确做法是封装成 Service，用生命周期钩子管理连接：

```typescript
// prisma/prisma.service.ts
import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  // 继承 PrismaClient：这样 this.user、this.post 都能直接用
  // implements 生命周期接口：让框架在合适时机管理连接

  async onModuleInit() {
    // 模块初始化时连接数据库
    // PrismaClient 是懒连接的，显式 $connect 能在启动时就发现连接问题
    await this.$connect();
  }

  async onModuleDestroy() {
    // 模块销毁时（应用关闭时）断开连接，避免连接泄漏
    // 这对优雅关停至关重要（第 18 章会讲部署实践）
    await this.$disconnect();
  }
}
```

> **关键差异**：Express 的全局单例靠 Node 模块缓存「侥幸」是单例；NestJS 的 `PrismaService` 由 DI 容器保证单例，且连接生命周期与模块绑定，启动时连、关闭时断，可控可测。

## 1.6 封装 PrismaModule 并导出

Service 封装好后，要放进一个 Module 里，并 `exports` 出去供其他模块使用：

```typescript
// prisma/prisma.module.ts
import { Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';

@Module({
  providers: [PrismaService], // 注册 PrismaService
  exports: [PrismaService],   // 导出，其他模块 import 本模块后可注入
})
export class PrismaModule {}
```

然后在根模块导入：

```typescript
// app.module.ts
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from './prisma/prisma.module';
import { UsersModule } from './users/users.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    PrismaModule,   // 全局可用（因为每个业务模块都会 import 它）
    UsersModule,
  ],
})
export class AppModule {}
```

> 如果不想每个业务模块都 import `PrismaModule`，可以用 `@Global()` 装饰器把它标记为全局模块：
> ```typescript
> @Global()
> @Module({ providers: [PrismaService], exports: [PrismaService] })
> export class PrismaModule {}
> ```
> 但全局模块要谨慎使用，会让依赖关系隐式化。小型项目推荐，大型项目建议显式 import。

## 1.7 在 Service 中注入 PrismaService 进行 CRUD

封装好后，业务 Service 只需构造函数注入 `PrismaService`：

```typescript
// users/users.service.ts
import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';

@Injectable()
export class UsersService {
  // 注入 PrismaService，Nest 会把单例传进来
  constructor(private readonly prisma: PrismaService) {}

  // 创建用户
  async create(dto: CreateUserDto) {
    return this.prisma.user.create({
      data: {
        email: dto.email,
        name: dto.name,
        role: dto.role,
      },
    });
  }

  // 查询所有用户，支持分页
  async findAll(skip = 0, take = 10) {
    return this.prisma.user.findMany({
      skip,                    // 跳过条数
      take,                    // 取多少条
      orderBy: { createdAt: 'desc' }, // 按创建时间倒序
    });
  }

  // 查询单个用户，包含其文章
  async findOne(id: number) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      include: { posts: true }, // 一次性带出关联的 posts
    });
    if (!user) {
      throw new NotFoundException(`用户 ${id} 不存在`);
    }
    return user;
  }

  // 更新用户
  async update(id: number, dto: UpdateUserDto) {
    // 更新不存在的 id 会抛错，用 try/catch 或先 findUnique
    return this.prisma.user.update({
      where: { id },
      data: {
        name: dto.name,
        role: dto.role,
      },
    });
  }

  // 删除用户
  async remove(id: number) {
    return this.prisma.user.delete({
      where: { id },
    });
  }
}
```

控制器调用 Service（控制器不碰 Prisma）：

```typescript
// users/users.controller.ts
import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { UsersService } from './users.service';
import { CreateUserDto } from './dto/create-user.dto';

@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Post()
  create(@Body() dto: CreateUserDto) {
    return this.usersService.create(dto);
  }

  @Get()
  findAll(@Query('skip') skip?: string, @Query('take') take?: string) {
    return this.usersService.findAll(
      skip ? Number(skip) : 0,
      take ? Number(take) : 10,
    );
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.usersService.findOne(Number(id));
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.usersService.remove(Number(id));
  }
}
```

> **分层原则**：Controller 只做 HTTP 编排，Service 用 Prisma 操作数据库，PrismaService 只负责连接管理。三层各司其职，是 Nest 的标准架构。

## 1.8 事务

事务保证多个操作要么全部成功，要么全部回滚。Prisma 提供两种事务方式。

**方式一：顺序查询事务**（适合多个独立操作）：

```typescript
// 转账示例：A 扣钱 + B 加钱，必须同时成功或失败
async transfer(fromId: number, toId: number, amount: number) {
  // $transaction 接收一个数组，按顺序执行
  // 任意一个抛错，整个事务回滚
  const [from, to] = await this.prisma.$transaction([
    this.prisma.user.update({
      where: { id: fromId },
      data: { balance: { decrement: amount } }, // 原子减
    }),
    this.prisma.user.update({
      where: { id: toId },
      data: { balance: { increment: amount } }, // 原子加
    }),
  ]);

  return { from, to };
}
```

**方式二：交互式事务**（适合有条件判断的逻辑）：

```typescript
// 交互式事务：可以写任意逻辑，包括 if/for
async transferWithCheck(fromId: number, toId: number, amount: number) {
  return this.prisma.$transaction(async (tx) => {
    // tx 是事务内的 PrismaClient，所有操作共享同一连接
    const from = await tx.user.findUnique({ where: { id: fromId } });
    if (!from) throw new Error('付款方不存在');
    if (from.balance < amount) throw new Error('余额不足');

    await tx.user.update({
      where: { id: fromId },
      data: { balance: { decrement: amount } },
    });
    await tx.user.update({
      where: { id: toId },
      data: { balance: { increment: amount } },
    });

    return { success: true };
  });
  // 函数正常返回 -> 提交事务
  // 抛错 -> 自动回滚
}
```

> **事务超时**：默认 5 秒。长事务会持有数据库锁影响并发，复杂业务拆小。交互式事务里不要做外部 HTTP 调用。

## 1.9 软删除约定与 Prisma 扩展

软删除（标记 `deletedAt` 而非物理删除）是常见需求。Prisma 不内置软删除，需要用**中间件**或**扩展（Extension）**统一处理。

新版本推荐用 **Prisma Extension**（中间件已不推荐）：

```typescript
// prisma/prisma.extension.ts
import { Prisma } from '@prisma/client';

// 定义一个软删除扩展
// 给所有 model 加一个 deletedAt 字段，并自动过滤已删除记录
export const softDeleteExtension = Prisma.defineExtension({
  name: 'softDelete',
  query: {
    // 拦截所有 model 的查询，自动加上 deletedAt: null 条件
    $allOperations: async ({ model, operation, args, query }) => {
      if (['findMany', 'findFirst', 'findUnique', 'count'].includes(operation)) {
        // 给 where 条件追加 deletedAt: null
        args.where = { ...args.where, deletedAt: null };
      }
      return query(args);
    },
  },
});
```

在 `PrismaService` 里启用扩展：

```typescript
// prisma/prisma.service.ts
import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { softDeleteExtension } from './prisma.extension';

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  async onModuleInit() {
    await this.$connect();
    // 启用软删除扩展，所有查询自动过滤 deletedAt
    // 注意：$extends 会返回一个新 client，需要重新赋值或用属性
    this.$extends(softDeleteExtension);
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
```

> 软删除的坑不少（唯一约束冲突、关联查询要级联过滤等），生产项目建议在 schema 设计阶段就考虑清楚，或干脆物理删除 + 审计表。扩展机制也可用于权限过滤、自动填充 `createdAt` 等。

## 常见陷阱与最佳实践

- **直接 `new PrismaClient()` 在业务代码里**：绕过了 DI，失去单例保证和生命周期管理。**永远通过 `PrismaService` 注入**。
- **忘记 `onModuleDestroy` 断开连接**：应用热重载时连接堆积，最终耗尽数据库连接池。`$disconnect` 是必须的。
- **控制器里直接用 Prisma**：把数据库操作和 HTTP 处理混在一起，无法测试和复用。Controller -> Service -> PrismaService 三层分明。
- **事务里做外部调用**：交互式事务持有数据库连接，里面发 HTTP 请求会拉长事务、占用连接。事务里只做数据库操作。
- **不生成迁移直接改库**：`prisma db push` 只同步 schema 不生成迁移文件，生产环境必须用 `prisma migrate` 留下迁移历史。
- **`findMany` 不分页**：数据量大了直接拖垮内存。接口强制 `take` 上限（如 100）。
- **N+1 查询**：循环里查关联数据。用 `include` 或 `select` 一次性带出，或用 DataLoader（第 22 章会讲）。

## 速查表

```
任务                              做法
──────────────────────────────────────────────────────────────
安装 Prisma                       npm i prisma -D && npm i @prisma/client
初始化                            npx prisma init
定义模型                          在 prisma/schema.prisma 写 model
创建迁移并应用                    npx prisma migrate dev --name <name>
生成 client                       npx prisma generate
查看数据库（GUI）                 npx prisma studio
封装 Service                      extends PrismaClient + OnModuleInit/Destroy
模块导出                          PrismaModule { exports: [PrismaService] }
查询所有                          prisma.user.findMany({ skip, take })
查询单个带关联                    prisma.user.findUnique({ include: { posts: true } })
创建                              prisma.user.create({ data: {...} })
更新                              prisma.user.update({ where, data })
删除                              prisma.user.delete({ where })
顺序事务                          prisma.$transaction([op1, op2])
交互式事务                        prisma.$transaction(async (tx) => {...})
软删除                            Prisma Extension（$extends）
```

## 小结

- Prisma 是 schema 优先的类型安全 ORM，`schema.prisma` 定义模型，`prisma generate` 产出强类型 client。
- NestJS 中封装 `PrismaService extends PrismaClient`，用 `OnModuleInit`/`OnModuleDestroy` 管理连接生命周期，替代 Express 的全局裸单例。
- `PrismaModule` 导出 `PrismaService`，业务 Service 构造函数注入，三层分明（Controller -> Service -> PrismaService）。
- 事务有顺序查询（`$transaction([op1, op2])`）和交互式（`$transaction(async (tx) => {...})`）两种，按场景选用。
- 软删除等横切需求用 Prisma Extension 统一处理，避免散落在每个查询里。

下一章完善可观测性，看 [日志系统](14-日志系统.md)。
