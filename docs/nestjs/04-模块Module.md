# 第 4 章：模块 Module

## 本章概述

> 模块是 NestJS 的装配单元。本章对照 Express「文件夹约定 + require 互引」的松散组织方式，讲清 `@Module()` 如何用一份清单把控制器、服务、依赖关系收拢成可复用的边界。

Express 项目里，模块化全靠约定：`routes/users.js` require `services/user.service.js`，`services/user.service.js` 再 require `repositories/user.repo.js`——谁该引用谁、谁能用哪个服务，没有任何强制约束，全靠开发者自觉。NestJS 用 `@Module()` 装饰器把这种约定升级为**显式装配清单**：每个模块声明自己有哪些控制器、提供哪些服务、依赖哪些模块、对外暴露什么。本章拆解模块的全部用法。

## 1.1 @Module() 装饰器四要素

`@Module()` 接收一个对象，包含四个核心字段：

```typescript
// user.module.ts
import { Module } from '@nestjs/common';
import { UsersController } from './users.controller';
import { UserService } from './user.service';
import { DatabaseModule } from '../database/database.module';

@Module({
  controllers: [UsersController],  // 本模块的控制器（处理路由）
  providers: [UserService],         // 本模块的服务（可被注入）
  imports: [DatabaseModule],        // 依赖的其他模块
  exports: [UserService],           // 对外暴露的服务（别的模块能用）
})
export class UserModule {}
```

四个字段对照表：

| 字段 | 作用 | Express 对应 |
| :-- | :-- | :-- |
| `controllers` | 注册本模块的路由控制器 | `app.use('/users', userRouter)` |
| `providers` | 注册本模块的 provider（Service 等） | `const svc = new Service()` |
| `imports` | 引入其他模块，使用其 exports | `require('./database')` |
| `exports` | 声明哪些 provider 对外可见 | `module.exports = { svc }` |

> **对照理解**：Express 的 `require` 是「我拿到对方导出的所有东西」；NestJS 的 `imports` 是「我只能拿到对方 `exports` 出来的东西」——边界由 `exports` 严格控制，比 Express 的全盘暴露更安全。

根模块 `AppModule` 把所有 Feature Module 装配到一起：

```typescript
// app.module.ts -- 根模块，应用的总装配中心
import { Module } from '@nestjs/common';
import { UserModule } from './user/user.module';
import { PostModule } from './post/post.module';

@Module({
  imports: [UserModule, PostModule], // 装配所有 Feature Module
})
export class AppModule {}
```

`main.ts` 只需把 `AppModule` 交给 `NestFactory`：

```typescript
// main.ts
import { NestFactory } from '@nestjs/common';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  await app.listen(3000);
}
bootstrap();
```

## 1.2 模块即装配单元：exports 决定对外暴露

模块的 `exports` 是它的**公开 API**。只有 `exports` 列出的 provider，才能被 import 它的模块使用；没 export 的 provider 是模块内部私有的。

```typescript
// user.module.ts
@Module({
  controllers: [UsersController],
  providers: [
    UserService,        // 核心服务
    UserInternalHelper, // 内部辅助服务
  ],
  exports: [UserService], // 只暴露 UserService，UserInternalHelper 是私有的
})
export class UserModule {}
```

```typescript
// post.module.ts
import { Module } from '@nestjs/common';
import { UserModule } from '../user/user.module';

@Module({
  imports: [UserModule], // 引入 UserModule
  // 这里可以注入 UserService（被 export 了）
  // 但无法注入 UserInternalHelper（没 export）
})
export class PostModule {}
```

> **对照 Express**：Express 里 `services/user.internal.js` 只要被 `require` 就能拿到，没有可见性控制。NestJS 的 `exports` 类似 TypeScript 的 `export` 关键字——没 export 就是模块私有，强制边界清晰。

## 1.3 共享模块：导出 provider 供其他模块使用

「共享模块」就是把 provider export 出来，让多个模块复用。典型场景：数据库连接、日志服务、工具类。

```typescript
// database/database.module.ts -- 共享数据库连接
import { Module } from '@nestjs/common';
import { DatabaseService } from './database.service';

@Module({
  providers: [DatabaseService],
  exports: [DatabaseService], // 暴露给所有 import 它的模块
})
export class DatabaseModule {}

// user/user.module.ts
@Module({
  imports: [DatabaseModule], // 引入后可注入 DatabaseService
  providers: [UserService],
})
export class UserModule {}

// post/post.module.ts
@Module({
  imports: [DatabaseModule], // 同样引入，同样能用
  providers: [PostService],
})
export class PostModule {}
```

> **注意**：`DatabaseService` 在整个应用仍是单例（DEFAULT 作用域）。多个模块 import 它，拿到的是同一个实例。NestJS 保证 `exports` 出来的 provider 全局唯一，不会因为多处 import 而创建多份。

## 1.4 全局模块 @Global()

正常情况下，要用某个模块的 provider，必须在每个使用的模块里 `imports` 它。如果是个被到处用的基础模块（如 Logger、Config），每个模块都写一遍 `imports` 很烦。`@Global()` 解决这个问题。

```typescript
// logger/logger.module.ts
import { Global, Module } from '@nestjs/common';
import { LoggerService } from './logger.service';

@Global() // 标记为全局模块
@Module({
  providers: [LoggerService],
  exports: [LoggerService], // 全局暴露，无需到处 import
})
export class LoggerModule {}

// app.module.ts -- 只在根模块 import 一次
@Module({
  imports: [LoggerModule, UserModule, PostModule],
})
export class AppModule {}

// user.service.ts -- 直接注入，不用在 UserModule 里 import LoggerModule
@Injectable()
export class UserService {
  constructor(private readonly logger: LoggerService) {} // 全局可用
}
```

| 对比 | 普通模块 | 全局模块 |
| :-- | :-- | :-- |
| 装饰器 | `@Module()` | `@Global() @Module()` |
| 使用方式 | 每个使用的模块都要 `imports` | 根模块 `imports` 一次，全局可用 |
| 可见性 | 仅 import 它的模块 | 所有模块 |
| 适用场景 | 业务模块 | 基础设施：Logger、Config、Cache |

> **慎用全局模块**：全局模块降低了显式依赖的清晰度——看到 `constructor(private logger: LoggerService)` 不知道这服务从哪来。**只对真正全局的基础设施用**（Logger、Config），业务模块不要做成全局。

## 1.5 动态模块：forRoot / forFeature / register / registerAsync

前面的模块都是**静态模块**——装配清单在编译时固定。NestJS 还支持**动态模块**：根据运行时参数动态配置 providers。这是 NestJS 生态（ConfigModule、TypeOrmModule 等）的核心模式。

```typescript
// 动态模块的基本形态
import { DynamicModule, Module } from '@nestjs/common';

@Module({})
export class DatabaseModule {
  // 静态方法返回一个 DynamicModule
  static forRoot(options: DbOptions): DynamicModule {
    return {
      module: DatabaseModule,
      providers: [
        {
          provide: 'DB_OPTIONS',
          useValue: options, // 把传入的配置作为 provider
        },
        DatabaseService,
      ],
      exports: [DatabaseService],
    };
  }
}

// 使用时传参
@Module({
  imports: [
    DatabaseModule.forRoot({ host: 'localhost', port: 5432 }),
  ],
})
export class AppModule {}
```

NestJS 生态约定了四种动态模块方法命名，对应不同使用场景：

```typescript
// 1. forRoot：应用级一次性配置（根模块调用一次）
import { ConfigModule } from '@nestjs/config';

@Module({
  imports: [
    ConfigModule.forRoot({  // 全局加载 .env，只调一次
      isGlobal: true,
      envFilePath: '.env',
    }),
  ],
})
export class AppModule {}

// 2. forFeature：在某个具体模块里注册子特性
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from './user.entity';

@Module({
  imports: [
    // 在 UserModule 里注册 User 实体对应的 Repository
    TypeOrmModule.forFeature([User]),
  ],
})
export class UserModule {}

// 3. register：每次调用都是独立配置实例
import { MulterModule } from '@nestjs/platform-express';

@Module({
  imports: [
    MulterModule.register({  // 注册一次性配置
      dest: './uploads',
    }),
  ],
})
export class UploadModule {}

// 4. registerAsync / forRootAsync：异步配置，依赖其他 provider
import { TypeOrmModule } from '@nestjs/typeorm';

@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      // 用工厂函数，注入 ConfigService 读取环境变量
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        host: config.get('DB_HOST'),
        port: config.get<number>('DB_PORT'),
        username: config.get('DB_USER'),
        password: config.get('DB_PASSWORD'),
        database: config.get('DB_NAME'),
        autoLoadEntities: true,
        synchronize: false, // 生产环境务必关闭
      }),
    }),
  ],
})
export class AppModule {}
```

四种方法命名约定：

| 方法 | 用途 | 典型调用方 | 例子 |
| :-- | :-- | :-- | :-- |
| `forRoot` | 全局一次性配置 | 根模块（AppModule） | `ConfigModule.forRoot()`、`TypeOrmModule.forRoot()` |
| `forFeature` | 注册某个领域的子特性 | Feature Module | `TypeOrmModule.forFeature([User])` |
| `register` | 每次独立配置 | 任何模块 | `MulterModule.register({...})` |
| `registerAsync` / `forRootAsync` | 异步配置（依赖其他 provider） | 任何模块 | `TypeOrmModule.forRootAsync({ inject: [ConfigService] })` |

> **对照 Express**：Express 里这种「按配置初始化连接」全靠手动写异步函数 + `module.exports`，没有统一模式。NestJS 的动态模块把这件事标准化了——看到 `forRoot` 就知道是全局配置，看到 `forFeature` 就知道是子特性注册。

## 1.6 Feature Module 拆分最佳实践

随着应用增长，把所有控制器和服务堆在 `AppModule` 里会失控。NestJS 推荐**按业务领域**拆分 Feature Module，每个领域一个独立文件夹。

推荐目录结构：

```
src/
├── app.module.ts              # 根模块：只做装配
├── common/                    # 跨领域共享的东西
│   ├── decorators/
│   ├── filters/
│   ├── interceptors/
│   ├── pipes/
│   └── guards/
├── user/                      # 用户领域
│   ├── user.module.ts
│   ├── user.controller.ts
│   ├── user.service.ts
│   ├── user.repository.ts
│   ├── dto/
│   │   ├── create-user.dto.ts
│   │   └── update-user.dto.ts
│   └── user.entity.ts
├── post/                      # 文章领域
│   ├── post.module.ts
│   ├── post.controller.ts
│   ├── post.service.ts
│   └── ...
└── config/                    # 配置模块
    ├── config.module.ts
    └── config.service.ts
```

每个 Feature Module 是自包含的：

```typescript
// user/user.module.ts -- 用户领域的自包含装配单元
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UserController } from './user.controller';
import { UserService } from './user.service';
import { UserRepository } from './user.repository';
import { User } from './user.entity';

@Module({
  imports: [TypeOrmModule.forFeature([User])], // 注册本领域的实体
  controllers: [UserController],               // 本领域的路由
  providers: [UserService, UserRepository],     // 本领域的服务
  exports: [UserService],                       // 只暴露必要的
})
export class UserModule {}
```

```typescript
// app.module.ts -- 根模块只做装配，不写业务
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UserModule } from './user/user.module';
import { PostModule } from './post/post.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forRoot({ type: 'sqlite', database: 'app.db' }),
    UserModule,  // 装配用户领域
    PostModule,  // 装配文章领域
  ],
})
export class AppModule {}
```

| 拆分原则 | 说明 |
| :-- | :-- |
| 按业务领域拆 | user、post、order 各自一个模块，不要按技术层拆（controllers/、services/） |
| 自包含 | 模块内的 controller/service/entity/dto 都放在同目录 |
| 最小暴露 | `exports` 只列其他模块真正需要的东西 |
| 单一入口 | 对外只暴露 `xxx.module.ts`，内部文件不被外部直接引用 |

> **对照 Express**：Express 项目也常按领域拆文件夹，但没有模块边界——`post.service.js` 可以 `require('../user/user.internal.js')` 拿到用户模块的私有服务，依赖关系随意蔓延。NestJS 的 `@Module` + `exports` 把这种蔓延堵死了，强制你思考「这个服务该不该对外暴露」。

## 常见陷阱与最佳实践

- **所有东西堆在 AppModule**：从 Express 迁来没拆模块习惯，控制器、服务全注册在根模块。应用一变大就难以维护。**按业务领域拆 Feature Module**。
- **provider 没 export 就想跨模块用**：在 A 模块 providers 里注册，B 模块直接注入——报错 `Nest can't resolve dependencies`。必须在 A 模块 `exports` 里加上，并在 B 模块 `imports` A。
- **业务模块做成全局**：滥用 `@Global()`，导致依赖关系不可见。全局模块只用于基础设施（Logger、Config），业务模块保持显式 import。
- **循环 import 模块**：A 模块 import B，B 又 import A。用 `forwardRef` 解，但优先重构——把公共部分抽到第三个模块。
- **按技术层拆模块**：把所有 controller 放一个模块、所有 service 放一个模块。正确做法是按业务领域拆，每个领域自包含。
- **动态模块方法名乱起**：自己写动态模块不用 `forRoot`/`forFeature`/`register` 约定命名，让别人看不懂。遵循生态约定。
- **`forRoot` 在多个模块重复调用**：`forRoot` 是全局一次性配置，只在 AppModule 调用一次；在 Feature Module 里误调 `forRoot` 会覆盖全局配置。

## 速查表

```
任务                         写法
──────────────────────────────────────────────────────────
声明模块                     @Module({ controllers, providers, imports, exports })
注册控制器                   controllers: [UserController]
注册服务                     providers: [UserService]
引入其他模块                  imports: [UserModule]
暴露服务给其他模块           exports: [UserService]
标记全局模块                 @Global() @Module({...})
根模块装配                   AppModule.imports: [所有 Feature Module]
动态模块-全局配置            XxxModule.forRoot(options)
动态模块-子特性              XxxModule.forFeature([Entity])
动态模块-独立配置            XxxModule.register(options)
异步动态模块                 XxxModule.forRootAsync({ inject, useFactory })
循环引用模块                 imports: [forwardRef(() => BModule)]
生成模块骨架                 nest g mo user
```

## 小结

- `@Module()` 四要素：`controllers`（路由）、`providers`（服务）、`imports`（依赖）、`exports`（对外暴露）。比 Express 的 `require` 多了 `exports` 这道可见性边界。
- 共享模块靠 `exports` 暴露 provider，多个模块 import 拿到的是同一个单例；全局模块 `@Global()` 只 import 一次，慎用于业务模块。
- 动态模块用 `forRoot`/`forFeature`/`register`/`registerAsync` 标准化「按配置装配」的场景，是 NestJS 生态（ConfigModule、TypeOrmModule 等）的核心模式。
- Feature Module 按业务领域拆分，每个领域自包含（controller/service/dto/entity 同目录），根模块只做装配。
- 模块边界强制你思考「什么该对外暴露」，避免 Express 项目里依赖关系随意蔓延的乱象。

下一章进入请求处理链路，从 [中间件 Middleware](05-中间件Middleware.md) 开始。
