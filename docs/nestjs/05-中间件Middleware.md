# 第 5 章：中间件 Middleware

## 本章概述

> 请求进入应用后第一道关卡，就是中间件。日志、CORS、请求体解析……这些 Express 里耳熟能详的活儿，NestJS 里同样用中间件干，只是注册方式更结构化。

上一章我们用 `@Module` 把控制器和服务组织成了清晰的模块。模块解决的是「东西放哪」的问题，而本章要解决的是「请求进来后、到达控制器前」这段路上要做的通用处理。如果你写过 Express 的 `app.use((req, res, next) => {...})`，那么 NestJS 中间件的职责你已掌握 90%--剩下的 10% 是注册方式的差异：Nest 提供了**函数式**和**类式**两种中间件，类式还能借助依赖注入拿到任意服务，这是 Express 中间件做不到的。

## 1.1 中间件是什么

NestJS 中间件就是在路由处理器**之前**执行的函数，可以访问请求对象（`request`）、响应对象（`response`）以及 `next` 函数。

它的职责和 Express 几乎完全一样：

| 能力 | 说明 |
| :-- | :-- |
| 修改 req/res | 给 `req` 挂载字段、设置响应头等 |
| 提前返回 | 直接 `res.send()` 结束请求，不调 `next()` |
| 传递控制权 | 调 `next()` 把请求交给下一个中间件或路由处理器 |
| 不可替代路由 | 不能像 `@Get()` 那样声明路由，只能挂载到已有路由前 |

```javascript
// Express 中间件：经典的 (req, res, next) 三件套
app.use((req, res, next) => {
  console.log(`${req.method} ${req.url}`);
  next(); // 不调 next()，请求就会卡住
});
```

```typescript
// NestJS 中间件：签名完全一致（基于 Express 的 Request/Response）
import { Request, Response, NextFunction } from 'express';

// 函数式中间件：一个普通函数
function logger(req: Request, res: Response, next: NextFunction) {
  console.log(`${req.method} ${req.url}`);
  next(); // 同样必须调用 next()
}
```

> **对照理解**：NestJS 没有重新发明中间件协议，底层就是 Express 中间件。区别只在「如何注册到应用上」。

## 1.2 函数式中间件

最简单的形态：一个普通函数。适用于无依赖、逻辑简单的场景。

```typescript
// src/common/middleware/logger.middleware.ts
import { Request, Response, NextFunction } from 'express';

// 函数式中间件：无类、无装饰器，就是一个函数
export function loggerMiddleware(req: Request, res: Response, next: NextFunction) {
  const now = new Date().toISOString();
  console.log(`[${now}] ${req.method} ${req.originalUrl}`);
  next(); // 必须 next，否则请求挂起
}
```

注册方式见 1.4 节，通过模块的 `configure(consumer)` 挂载。

## 1.3 类式中间件（推荐）

当中间件需要用到其他服务（比如 ConfigService、Logger 服务）时，函数式就力不从心了。Nest 提供**类式中间件**：用 `@Injectable()` 标记，实现 `NestMiddleware` 接口。

```typescript
// src/common/middleware/auth.middleware.ts
import { Injectable, NestMiddleware, UnauthorizedException } from '@nestjs/common';
import { Request, Response, NextFunction } from 'express';
import { TokenService } from '../../token/token.service';

@Injectable() // 标记为可注入，Nest 才会管理它的依赖
export class AuthMiddleware implements NestMiddleware {
  // 构造函数注入：任意 provider 都能拿来用（Express 中间件做不到）
  constructor(private readonly tokenService: TokenService) {}

  // 必须实现 use 方法，签名与 Express 中间件一致
  use(req: Request, res: Response, next: NextFunction) {
    const token = req.headers.authorization?.replace('Bearer ', '');
    if (!token || !this.tokenService.verify(token)) {
      // 直接抛异常，会被异常过滤器统一处理（第 9 章详讲）
      throw new UnauthorizedException('token 无效');
    }
    // 把解析出的用户挂到 req 上，供后续控制器使用
    (req as any).user = this.tokenService.decode(token);
    next();
  }
}
```

> **核心优势**：类式中间件能注入任意 provider。Express 里你要么全局 `require` 一个单例，要么手动 `new`，依赖关系一团乱麻；Nest 里一切走 DI 容器，可测试性强很多。

## 1.4 在模块中注册：configure(consumer)

类式中间件不能像 Express 那样 `app.use(AuthMiddleware)` 直接挂--必须通过模块的 `configure(consumer)` 方法注册。模块需要实现 `NestModule` 接口。

```typescript
// src/app.module.ts
import { Module, NestModule, MiddlewareConsumer } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { loggerMiddleware } from './common/middleware/logger.middleware';
import { AuthMiddleware } from './common/middleware/auth.middleware';
import { TokenModule } from './token/token.module';

@Module({
  imports: [TokenModule], // AuthMiddleware 依赖 TokenService，需要导入其模块
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule implements NestModule {
  // configure 在应用启动时被调用一次，consumer 是中间件注册器
  configure(consumer: MiddlewareConsumer) {
    consumer
      // apply 接收一个或多个中间件，按顺序执行
      .apply(loggerMiddleware, AuthMiddleware)
      // forRoutes 限定生效路由；不写则对所有路由生效
      .forRoutes('users'); // 仅 /users 开头的路由经过这两个中间件
  }
}
```

`forRoutes` 支持多种形式：

```typescript
// 形式 1：字符串路径
.forRoutes('users');             // 匹配 /users 及子路径

// 形式 2：多个路径
.forRoutes('users', 'posts');    // 同时匹配 /users 和 /posts

// 形式 3：带方法的 RouteInfo 对象
import { RequestMethod } from '@nestjs/common';
.forRoutes(
  { path: 'users', method: RequestMethod.GET },
  { path: 'posts', method: RequestMethod.POST },
);

// 形式 4：控制器类，对该控制器下所有路由生效
.forRoutes(UsersController);

// 形式 5：通配符，匹配所有路由
.forRoutes('*');
```

> **对照 Express**：Express 是 `app.use('/users', authMiddleware)`；Nest 是 `consumer.apply(authMiddleware).forRoutes('users')`。语义一致，但 Nest 多了类型检查和控制器级别绑定。

## 1.5 全局中间件 app.use()

有些中间件（如 helmet、cors）需要作用于**所有路由**，且无依赖。这时可以直接在 `main.ts` 用 `app.use()` 注册--和 Express 一模一样。

```typescript
// main.ts
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import helmet from 'helmet';
import * as compression from 'compression';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  // 全局中间件：直接用 app.use，与 Express 完全一致
  app.use(helmet());           // 安全头
  app.use(compression());      // gzip 压缩
  // 注意：这里不能直接用「类式中间件」，因为类式需要 DI 容器介入
  // 类式全局中间件请用 APP_MIDDLEWARE token（见 1.7）

  await app.listen(3000);
}
bootstrap();
```

> **关键区别**：`app.use()` 只能注册**无依赖的函数式中间件**。类式中间件因为要走 DI 容器（要注入服务），必须通过模块的 `configure(consumer)` 或 `APP_MIDDLEWARE` 注册。

## 1.6 中间件执行顺序

一条请求经过多个中间件时，按注册顺序依次执行。Nest 的顺序规则：

```
请求进入
   ↓
全局中间件（app.use 注册的，按代码顺序）
   ↓
模块级中间件（consumer.apply 注册的，按 apply 参数顺序）
   ↓
守卫 Guard（第 7 章）
   ↓
拦截器 Interceptor 前半段（第 8 章）
   ↓
管道 Pipe（第 6 章）
   ↓
路由处理器（@Get/@Post 等控制器方法）
   ↓
拦截器 Interceptor 后半段
   ↓
异常过滤器（如抛错，第 9 章）
   ↓
响应返回
```

```typescript
// 验证顺序的小实验
consumer
  .apply(
    (req, res, next) => { console.log('中间件 1 - before'); next(); console.log('中间件 1 - after'); },
    (req, res, next) => { console.log('中间件 2 - before'); next(); console.log('中间件 2 - after'); },
  )
  .forRoutes('*');

// 一次请求的输出：
// 中间件 1 - before
// 中间件 2 - before
// （路由处理器执行）
// 中间件 2 - after
// 中间件 1 - after
// 即经典的「洋葱模型」，与 Koa 的 async 中间件一致
```

> **与 Koa 对比**：NestJS 中间件的洋葱模型行为与 Koa 的 `app.use(async (ctx, next) => { await next(); })` 一致。但 Nest 也支持同步中间件（不返回 Promise）。

## 1.7 类式中间件的全局注册：APP_MIDDLEWARE

如果类式中间件既要全局生效、又要注入依赖，可以用 `APP_MIDDLEWARE` token 在根模块的 `providers` 里注册：

```typescript
// src/app.module.ts
import { Module } from '@nestjs/common';
import { APP_MIDDLEWARE } from '@nestjs/core';
import { LoggerMiddleware } from './common/middleware/logger.middleware';

@Module({
  providers: [
    // 全局注册类式中间件：useClass 表示用 DI 容器实例化
    { provide: APP_MIDDLEWARE, useClass: LoggerMiddleware },
  ],
})
export class AppModule {}
```

> **选择建议**：日常用 `configure(consumer)` 即可（更直观、可限定路由）；只有需要全局且带依赖时才用 `APP_MIDDLEWARE`。

## 常见陷阱与最佳实践

- **忘了调 `next()`**：从 Express 迁移来的同学最容易犯。中间件不调 `next()`，请求会一直挂起直到超时。异常分支也要 `next(err)` 或抛异常，别静默返回。
- **在 `app.use()` 里塞类式中间件**：`app.use(AuthMiddleware)` 不行，类式必须走 `configure(consumer)` 或 `APP_MIDDLEWARE`。`app.use` 只接收函数。
- **中间件里做业务逻辑**：中间件是「横切关注点」（日志、鉴权、CORS），具体业务（增删改查）放控制器和 Service。这是和 Express 一样的纪律。
- **`forRoutes` 路径写错**：路径**不带前导斜杠**（`'users'` 不是 `'/users'`），且不含模块路径前缀（模块前缀在 `@Controller('users')` 上）。
- **以为中间件能拦住所有请求**：中间件在路由匹配**之前**执行，但 Nest 的中间件**不知道**后续会匹配到哪个控制器方法。如果要做「知道目标路由」的鉴权，用第 7 章的守卫。
- **依赖未在模块中提供**：类式中间件注入的服务，其所属模块必须在 `imports` 里导入，否则启动时报 `Nest can't resolve dependencies`。
- **重复注册全局 helmet/cors**：`main.ts` 里 `app.use(helmet())` 一次就够，别在每个模块里再 `configure` 一遍。

## 速查表

```
任务                                  做法
──────────────────────────────────────────────────────────────────────
写一个无依赖中间件                  导出一个普通函数 (req, res, next) => {...}
写一个需要 DI 的中间件              @Injectable + implements NestMiddleware
模块里注册中间件                    AppModule implements NestModule，configure(consumer)
限定路由生效                        consumer.apply(...).forRoutes('users')
绑定到控制器                        .forRoutes(UsersController)
全局无依赖中间件                    main.ts 里 app.use(fn)
全局类式中间件（带依赖）            providers: [{ provide: APP_MIDDLEWARE, useClass: X }]
排除某些路由                        .exclude({ path: 'auth', method: RequestMethod.POST })
获取请求方法/路径                    req.method / req.originalUrl
中间件抛错                          throw new XxxException()，会被异常过滤器捕获
```

## 小结

- NestJS 中间件底层就是 Express 中间件，签名 `(req, res, next)` 完全一致，职责也一样：日志、鉴权、CORS、压缩等横切关注点。
- 两种形态：**函数式**（简单无依赖）和**类式**（`@Injectable` + `NestMiddleware`，可注入任意服务，是 Nest 的增量能力）。
- 注册方式：函数式可用 `app.use()`；类式必须在模块的 `configure(consumer)` 里通过 `consumer.apply().forRoutes()` 注册，或用 `APP_MIDDLEWARE` 全局注册。
- 执行顺序遵循洋葱模型：全局 → 模块级 → 守卫 → 拦截器 → 管道 → 控制器，中间件是最早的一环。
- 中间件的局限：它**不知道**后续匹配哪个路由处理器。要做基于路由元数据的鉴权，得用下一章的守卫。

下一章看请求到达控制器前的数据「转换与校验」利器--[管道 Pipe](06-管道Pipe.md)。
