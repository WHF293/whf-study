# 第 8 章：拦截器 Interceptor

## 本章概述

> 切面如水，绕方法而行；不扰其内，却润其前后。

在 Express 里，若想在「每个请求处理前后」插入逻辑（记日志、计时、统一响应格式），通常只能写一个高阶函数手动包裹 handler，或在中间件里 `next()` 前后塞代码，而「后处理」还得靠 `res.on('finish')` 这种事件钩子。NestJS 把这件事抽象成了**拦截器**，借鉴 AOP（面向切面编程）思想，让你在不修改原方法的前提下，优雅地织入横切逻辑。本章对照 Express 的包装函数与 Koa 的洋葱模型，讲清拦截器的核心机制与 RxJS 用法。

## 8.1 什么是拦截器：AOP 视角

拦截器是 NestJS 请求链路中的「双面胶」--它能在控制器方法执行**之前**和**之后**插入逻辑，还能**改写**返回结果。它是唯一能同时触达「前处理」与「后处理」的组件（守卫、管道都只在控制器执行前生效）。

AOP（Aspect-Oriented Programming）的核心思想：把「日志、计时、缓存、响应包装」这类**横切关注点**从业务方法中抽离，集中到一处维护。拦截器就是 NestJS 对 AOP 的落地。

```typescript
// 拦截器的最小骨架
import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';

@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  // context: 执行上下文，可拿到 request/response/class/handler
  // next: 调用句柄，next.handle() 触发控制器方法，返回 Observable
  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    const now = Date.now();
    console.log('请求进入控制器前...');

    return next.handle().pipe(
      // tap 不改变流，只在订阅时执行副作用
      tap(() => console.log(`控制器耗时 ${Date.now() - now}ms`)),
    );
  }
}
```

对照 Express 的写法：

```javascript
// Express：手动包装一个高阶函数，包裹路由 handler
function withTiming(handler) {
  return (req, res, next) => {
    const start = Date.now();
    console.log('请求进入...');
    // 痛点：响应是命令式 res.send，后处理只能靠事件钩子
    res.on('finish', () => {
      console.log(`耗时 ${Date.now() - start}ms`);
    });
    handler(req, res, next);
  };
}

app.get('/users', withTiming((req, res) => res.send(users)));
```

> **对照理解**：Express 把「前/后处理」硬塞进中间件链，且后处理要靠 `res.on('finish')`；NestJS 用 RxJS 的 Observable 天然拿到「方法返回之后」的流，前后逻辑对称地写在一个 `intercept` 里。

## 8.2 ExecutionContext 与 CallHandler

拦截器签名有两个核心参数：

| 参数 | 类型 | 作用 |
| :-- | :-- | :-- |
| `context` | `ExecutionContext` | 拿到当前请求的 `Request`/`Response`、所属 Class、Handler。可跨 HTTP/RPC/WS |
| `next` | `CallHandler` | 调用 `next.handle()` 才会真正执行控制器方法，返回 `Observable` |

```typescript
import { Injectable, NestInterceptor, ExecutionContext, CallHandler } from '@nestjs/common';
import { Observable } from 'rxjs';

@Injectable()
export class DemoInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    // 切换到 HTTP 上下文拿到原生 Request
    const req = context.switchToHttp().getRequest<Request>();
    console.log('当前路径：', req.url);

    // 关键：next.handle() 之前是「前处理」
    // 它返回一个 Observable，订阅之后才会执行控制器方法
    return next.handle().pipe(
      // 这里的回调在「控制器返回之后、响应发出之前」执行 -> 即「后处理」
    );
  }
}
```

> **关键心智**：`next.handle()` 返回的是**冷 Observable**（lazy）--你不 `return` 它（或不订阅），控制器方法根本不会执行。这跟 Express 的 `next()` 一调就立刻进入下一个中间件完全不同。

## 8.3 RxJS 速成：Observable 与 Promise

对前端同学来说，Observable 可粗略理解为「可订阅多次、可流式推送的 Promise」。在拦截器里，控制器返回值就是 Observable 的「下一次推送」。

| 维度 | Promise | Observable |
| :-- | :-- | :-- |
| 推送次数 | 单值（resolve 一次） | 多值（可多次 next） |
| 惰性 | 否（创建即执行） | 是（订阅才执行） |
| 取消 | 无法取消 | 可 `unsubscribe` |
| 操作符链 | `.then` 链 | `pipe(map, tap, catchError, ...)` |

拦截器里常用的 RxJS 操作符：

| 操作符 | 作用 | 类比 |
| :-- | :-- | :-- |
| `map(x => y)` | 转换流的输出 | `Promise.then(x => y)` |
| `tap(fn)` | 副作用，不改流 | `console.log` 中间层 |
| `catchError(fn)` | 捕获错误转新流 | `Promise.catch` |
| `timeout(ms)` | 超时抛错 | `Promise.race` + setTimeout |
| `switchMap(fn)` | 切换到新 Observable | 异步扁平化（类似连续 `await`） |

## 8.4 实战一：统一响应格式拦截器

最经典的用例--把所有接口返回包成 `{ code, data, message }`，前端不用每个接口都判一层。

```typescript
// common/interceptors/transform.interceptor.ts
import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';

// 统一响应体结构
interface Response<T> {
  code: number;
  data: T;
  message: string;
}

@Injectable()
export class TransformInterceptor<T>
  implements NestInterceptor<T, Response<T>>
{
  intercept(context: ExecutionContext, next: CallHandler): Observable<Response<T>> {
    // map 把控制器返回的 data 转成统一格式
    return next.handle().pipe(
      map((data) => ({
        code: 0,
        data,
        message: 'success',
      })),
    );
  }
}
```

全局注册：

```typescript
// main.ts
import { NestFactory } from '@nestjs/common';
import { AppModule } from './app.module';
import { TransformInterceptor } from './common/interceptors/transform.interceptor';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  // 全局注册拦截器
  app.useGlobalInterceptors(new TransformInterceptor());
  await app.listen(3000);
}
bootstrap();
```

> **对照 Express**：要做这件事，你得封装一个 `sendOk(res, data)` 工具函数，并要求所有路由都调用它。一旦某个路由忘了调，格式就乱了。NestJS 在拦截器层统一拦截，控制器完全无感。

## 8.5 实战二：超时拦截器

控制器若依赖外部服务（DB、第三方 API），可能 hang 死。用 `timeout` 操作符统一兜底：

```typescript
// common/interceptors/timeout.interceptor.ts
import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
  RequestTimeoutException,
} from '@nestjs/common';
import { Observable, throwError, TimeoutError } from 'rxjs';
import { catchError, timeout } from 'rxjs/operators';

@Injectable()
export class TimeoutInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    return next.handle().pipe(
      // 5 秒未返回则抛 TimeoutError
      timeout(5000),
      // 把 RxJS 的 TimeoutError 转成 Nest 的异常，让异常过滤器统一处理
      catchError((err: unknown) => {
        if (err instanceof TimeoutError) {
          return throwError(() => new RequestTimeoutException('请求超时'));
        }
        return throwError(() => err);
      }),
    );
  }
}
```

> `timeout(5000)` 会在 5 秒后自动取消订阅，等价于 Promise 里的 `Promise.race([task, timerReject])`，但更声明式。

## 8.6 实战三：缓存拦截器

利用拦截器 + 内存 `Map` 实现简单响应缓存（生产环境用 `cache-manager`，这里演示原理）：

```typescript
// common/interceptors/cache.interceptor.ts
import { Injectable, NestInterceptor, ExecutionContext, CallHandler } from '@nestjs/common';
import { Observable, of } from 'rxjs';
import { tap } from 'rxjs/operators';

@Injectable()
export class CacheInterceptor implements NestInterceptor {
  private cache = new Map<string, unknown>();

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    const req = context.switchToHttp().getRequest<{ url: string }>();
    const key = req.url;

    // 命中缓存：直接返回 of(cached)，根本不调用控制器
    if (this.cache.has(key)) {
      console.log('命中缓存：', key);
      return of(this.cache.get(key));
    }

    // 未命中：调用控制器，把结果写入缓存
    return next.handle().pipe(
      tap((data) => this.cache.set(key, data)),
    );
  }
}
```

> `of(value)` 类比 `Promise.resolve(value)`--直接返回一个已完成流，跳过控制器执行。

## 8.7 实战四：结构化日志拦截器

结合前处理 + 后处理 + 异常捕获，输出结构化日志：

```typescript
// common/interceptors/logging.interceptor.ts
import { Injectable, NestInterceptor, ExecutionContext, CallHandler } from '@nestjs/common';
import { Observable, throwError } from 'rxjs';
import { tap, catchError } from 'rxjs/operators';

@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    const req = context.switchToHttp().getRequest<{ method: string; url: string }>();
    const { method, url } = req;
    const now = Date.now();

    console.log(`[REQ] ${method} ${url}`);

    return next.handle().pipe(
      // 正常返回：打印耗时
      tap(() => console.log(`[RES] ${method} ${url} ${Date.now() - now}ms`)),
      // 异常：打印后再向上抛，交给异常过滤器
      catchError((err) => {
        console.error(`[ERR] ${method} ${url} ${Date.now() - now}ms`, err.message);
        return throwError(() => err);
      }),
    );
  }
}
```

## 8.8 洋葱模型：多个拦截器的执行顺序

多个拦截器组成「洋葱」--先进后出，前处理外层先跑，后处理内层先跑。假设注册顺序 `[A, B]`：

```
请求进入
  -> A 前处理
    -> B 前处理
      -> 控制器方法
    -> B 后处理
  -> A 后处理
响应返回
```

```typescript
@Injectable()
export class AInterceptor implements NestInterceptor {
  intercept(ctx: ExecutionContext, next: CallHandler) {
    console.log('A 前');
    return next.handle().pipe(tap(() => console.log('A 后')));
  }
}

@Injectable()
export class BInterceptor implements NestInterceptor {
  intercept(ctx: ExecutionContext, next: CallHandler) {
    console.log('B 前');
    return next.handle().pipe(tap(() => console.log('B 后')));
  }
}

// 使用：@UseInterceptors(AInterceptor, BInterceptor)
// 输出顺序：A 前 -> B 前 -> B 后 -> A 后
```

> **对照 Koa**：Koa 的洋葱模型靠 `async/await` 自然形成，`await next()` 之前是前，之后是后。NestJS 用 RxJS 的 `pipe` 实现了同样的「外层包裹内层」语义--`next.handle()` 之后的操作符就是「后处理」。两者心智一致，只是异步原语不同。

## 常见陷阱与最佳实践

- **忘记 return next.handle()**：拦截器不返回 `next.handle()` 的 Observable，控制器方法永远不会执行。这是从 Express `next()` 习惯迁移过来最常见的坑。
- **在拦截器里直接抛同步错误**：应使用 `throwError(() => err)` 走 RxJS 错误通道，否则异常不会被 Nest 的异常层捕获。
- **拦截器和守卫混淆**：守卫只做「能不能访问」的布尔判定（在拦截器之前），拦截器做「执行前后逻辑」。鉴权放守卫，日志/缓存放拦截器。
- **全局拦截器用 new 实例化**：`app.useGlobalInterceptors(new X())` 无法注入依赖。如需在拦截器里用 `ConfigService` 等服务，改用 `APP_INTERCEPTOR` provider 注册。
- **改写响应时破坏流式语义**：`map` 必须返回新值，不能在回调里做异步副作用却忘记返回。需要异步操作用 `switchMap`。
- **缓存拦截器全局共用一个 Map**：演示用可以，生产环境记得加容量上限和过期策略，否则内存会持续涨。

## 速查表

```
任务                         说明
──────────────────────────────────────────────────────────────
实现拦截器                   implements NestInterceptor
拦截器方法签名               intercept(context, next)
触发控制器                   next.handle() 返回 Observable
前处理                       next.handle() 调用之前的代码
后处理                       next.handle().pipe(tap/map/...) 里的回调
转换响应                     pipe(map(data => newShape))
捕获异常转新流                pipe(catchError(err => throwError(...)))
超时                         pipe(timeout(ms))
返回冷流不调控制器            of(value) 直接返回
全局注册（无依赖）           app.useGlobalInterceptors(new X())
全局注册（需注入）           { provide: APP_INTERCEPTOR, useClass: X }
局部注册                     @UseInterceptors(X, Y)
执行顺序                     洋葱模型：先进后出，前外后内
```

## 小结

- 拦截器是 NestJS 对 AOP 的落地，能同时织入「前处理」与「后处理」，是 Express 包装函数的工程化升级。
- `next.handle()` 返回 RxJS Observable；调用前是前处理，`pipe` 里的操作符是后处理。
- 常用 RxJS 操作符：`map` 转换响应、`tap` 副作用、`catchError` 错误处理、`timeout` 超时、`switchMap` 异步切换。
- 经典实战：统一响应格式、超时兜底、缓存、结构化日志。
- 多个拦截器遵循洋葱模型，与 Koa `await next()` 的语义对称。

下一章处理请求链路中抛出的错误，看 [异常与异常过滤器](09-异常与异常过滤器.md)。
