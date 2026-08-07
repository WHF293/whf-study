# 第 7 章：守卫 Guard

## 本章概述

> 「这个请求有没有权限进来？」--这个问题在 Express 里通常写成 `authMiddleware`，但在 NestJS 里有一个更合适的位置：守卫。

上一章管道解决了「数据对不对」的问题。但有些事管道管不了：**这个用户能不能访问这个接口？**这需要拿到当前路由的元数据（比如该接口要求的角色）来判断。NestJS 的**守卫**就是为鉴权而生的：它返回一个 `boolean`，`true` 放行、`false` 拒绝。和中间件最大的区别是--守卫能拿到 `ExecutionContext`，知道请求**最终会匹配到哪个控制器方法**。

## 1.1 守卫是什么

守卫是一个标了 `@Injectable()`、实现 `CanActivate` 接口的类。核心方法 `canActivate(context)` 返回 `boolean` 或 `Promise<boolean>`：

```typescript
import { Injectable, CanActivate, ExecutionContext } from '@nestjs/common';

@Injectable()
export class SimpleGuard implements CanActivate {
  // 返回 true 放行，false 则抛 ForbiddenException
  canActivate(context: ExecutionContext): boolean {
    return true; // 这里写鉴权逻辑
  }
}
```

| 返回值 | 行为 |
| :-- | :-- |
| `true` | 请求继续往下走（管道 → 控制器） |
| `false` | 抛 `ForbiddenException`，请求被拒绝 |
| 抛异常 | 直接进入异常过滤器（第 9 章） |

```javascript
// Express 写法：用中间件做鉴权
function authMiddleware(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ message: '未登录' });
  }
  next();
}
app.use('/admin', authMiddleware); // 挂到特定路径
```

```typescript
// NestJS 写法：用守卫做鉴权，更声明式
import { Controller, Get, UseGuards } from '@nestjs/common';
import { AuthGuard } from './auth.guard';

@Controller('admin')
export class AdminController {
  @UseGuards(AuthGuard)
  @Get('data')
  getAdminData() {
    return { secret: '...' };
  }
}
```

> **对照理解**：Express 的 auth 中间件和 Nest 的守卫干的是同一件事，但守卫的注册更声明式（装饰器一贴），且能拿到执行上下文（见 1.2）。

## 1.2 ExecutionContext：守卫的超能力

这是守卫和中间件最本质的区别。中间件只能拿到 `req/res/next`，**不知道**这个请求最终会匹配到哪个控制器方法。而守卫能拿到 `ExecutionContext`：

```typescript
import { Injectable, CanActivate, ExecutionContext } from '@nestjs/common';

@Injectable()
export class DebugGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    // 拿到当前要执行的控制器类
    const controllerClass = context.getClass();
    // 拿到当前要执行的控制器方法
    const handlerMethod = context.getHandler();
    // 拿到原生 HTTP 请求对象（基于 Express）
    const request = context.switchToHttp().getRequest();

    console.log(`即将调用 ${controllerClass.name}.${handlerMethod.name}`);
    console.log(`请求路径: ${request.url}`);
    return true;
  }
}
```

| 方法 | 返回 | 说明 |
| :-- | :-- | :-- |
| `getClass()` | 控制器类 | 例如 `UsersController` |
| `getHandler()` | 控制器方法 | 例如 `findOne` |
| `switchToHttp()` | HTTP 上下文 | 可再 `.getRequest()` / `.getResponse()` |
| `getType()` | 上下文类型 | `'http'` / `'ws'` / `'rpc'` |

> **关键差异**：中间件在路由匹配**之前**执行，守卫在路由匹配**之后**执行--所以守卫知道目标处理器是什么。这是守卫能做「基于路由元数据鉴权」的根本原因。

## 1.3 应用守卫：@UseGuards

守卫可以用 `@UseGuards()` 装饰器挂在控制器或方法上，参数可以是**类**或**实例**：

```typescript
import { Controller, Get, UseGuards } from '@nestjs/common';
import { AuthGuard } from './auth.guard';
import { PublicGuard } from './public.guard';

// 方式 1：传类（推荐，DI 容器会注入依赖）
@Controller('users')
@UseGuards(AuthGuard) // 控制器级：对该控制器下所有方法生效
export class UsersController {
  @Get('profile')
  getProfile() {
    return { name: '蜜璃' };
  }

  // 方式 2：方法级，会与控制器级守卫叠加
  @Get('public')
  @UseGuards(PublicGuard) // 这个接口单独再加一个守卫
  getPublic() {
    return { msg: '无需登录' };
  }
}

// 方式 3：传实例（无依赖时可用，但失去了 DI）
// @UseGuards(new NoAuthGuard())
```

> **传类 vs 传实例**：传类（`AuthGuard`）时 Nest 会通过 DI 容器实例化，能注入任意服务；传实例（`new AuthGuard()`）则是手动 new，无法注入。**需要依赖时一律传类**。

## 1.4 实战：基于角色的鉴权（Reflector + 元数据）

最常见的场景：不同接口要求不同角色。做法是用 `@SetMetadata` 给路由打标签，守卫里用 `Reflector` 读取：

```typescript
// src/common/decorators/roles.decorator.ts
import { SetMetadata } from '@nestjs/common';

// 自定义装饰器：等价于 @SetMetadata('roles', [...])
// 但语义更清晰，使用时写 @Roles('admin') 而非 @SetMetadata('roles', ['admin'])
export const Roles = (...roles: string[]) => SetMetadata('roles', roles);
```

```typescript
// src/users/users.controller.ts
import { Controller, Get } from '@nestjs/common';
import { Roles } from '../common/decorators/roles.decorator';

@Controller('users')
export class UsersController {
  @Get('list')
  @Roles('admin', 'editor') // 标记：需要 admin 或 editor 角色
  list() {
    return [];
  }

  @Get('profile')
  @Roles('user') // 标记：普通用户即可
  profile() {
    return {};
  }
}
```

```typescript
// src/common/guards/roles.guard.ts
import { Injectable, CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

@Injectable()
export class RolesGuard implements CanActivate {
  // 注入 Reflector：Nest 提供的元数据读取工具
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    // 读取当前处理器上标记的 roles 元数据
    const requiredRoles = this.reflector.get<string[]>('roles', context.getHandler());
    // 没标记 roles 的接口，默认放行（公开接口）
    if (!requiredRoles) {
      return true;
    }

    // 拿到当前请求的 user（假设已被 AuthMiddleware 解析到 req 上）
    const request = context.switchToHttp().getRequest();
    const user = request.user;

    // 用户角色是否在允许列表里
    const hasRole = requiredRoles.some((role) => user?.roles?.includes(role));
    return hasRole; // false 则抛 ForbiddenException
  }
}
```

挂上守卫：

```typescript
@Controller('users')
@UseGuards(RolesGuard) // 全控制器生效
export class UsersController {
  @Get('list')
  @Roles('admin', 'editor')
  list() { /* ... */ }
}
```

> **流程**：请求 → 守卫读路由元数据 `roles` → 拿到 `req.user` → 判断是否包含 → `true` 放行 / `false` 拒绝。中间件做不了这件事，因为它拿不到 `roles` 元数据。

## 1.5 全局守卫

要给所有接口加守卫（比如全局登录校验），用 `useGlobalGuards` 或 `APP_GUARD`：

```typescript
// main.ts：全局注册（无依赖时可用）
import { NestFactory } from '@nestjs/core';
import { Reflector } from '@nestjs/core';
import { AppModule } from './app.module';
import { RolesGuard } from './common/guards/roles.guard';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  // 注意：useGlobalGuards 不走 DI，依赖要手动 new 传进去
  app.useGlobalGuards(new RolesGuard(new Reflector()));
  await app.listen(3000);
}
bootstrap();
```

```typescript
// app.module.ts：全局注册（推荐，能注入依赖）
import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { RolesGuard } from './common/guards/roles.guard';

@Module({
  providers: [
    // 全局守卫：DI 容器会自动注入 RolesGuard 的依赖（如 Reflector）
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule {}
```

> **两种注册的区别**：`useGlobalGuards` 在 `main.ts` 写，依赖要手动 `new` 传进去；`APP_GUARD` 在模块里写，依赖走 DI 容器自动注入。**需要注入服务时用 `APP_GUARD`**。

## 1.6 守卫的执行位置

守卫在请求生命周期中的位置：

```
请求进入
   ↓
中间件 Middleware（第 5 章）
   ↓
守卫 Guard ← 本章（在路由匹配之后，所以能拿到 ExecutionContext）
   ↓
拦截器 Interceptor 前半段（第 8 章）
   ↓
管道 Pipe（第 6 章）
   ↓
控制器方法
   ↓
拦截器 Interceptor 后半段
   ↓
异常过滤器（如抛错，第 9 章）
   ↓
响应返回
```

```typescript
// 守卫失败时的标准做法：抛 401 或 403
import {
  Injectable, CanActivate, ExecutionContext,
  UnauthorizedException, ForbiddenException,
} from '@nestjs/common';

@Injectable()
export class AuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest();
    if (!request.user) {
      throw new UnauthorizedException('请先登录'); // 401
    }
    return true;
  }
}

// 角色不足时：抛 403
if (!hasRole) {
  throw new ForbiddenException('权限不足'); // 403
}
```

> **守卫 vs 管道**：守卫管「身份和权限」（你是谁、能不能进），管道管「数据对不对」（参数格式、DTO 校验）。守卫先于管道执行，避免对没权限的请求做无谓的校验。

## 1.7 多个守卫的协作

一个接口可以叠多个守卫，按声明顺序执行：

```typescript
@UseGuards(AuthGuard, RolesGuard) // 先验证登录，再验证角色
@Get('admin')
getAdminData() {
  return { secret: 'admin data' };
}
```

```typescript
// AuthGuard：未登录 → 401
// RolesGuard：已登录但角色不足 → 403
// 都通过 → 进入管道和控制器
```

> **短路行为**：任一守卫返回 `false` 或抛异常，后续守卫**不再执行**，请求直接被拒绝。所以 `AuthGuard` 应该排在 `RolesGuard` 前面--没登录就谈不上角色。

## 常见陷阱与最佳实践

- **用中间件做鉴权**：能跑，但拿不到路由元数据（如 `@Roles`），写不出声明式的角色鉴权。**鉴权一律用守卫**，中间件留给日志/CORS 等通用处理。
- **守卫里做副作用**（写日志、改 DB）：守卫应该**只判断**，副作用用拦截器（第 8 章）。
- **抛 `Error` 而非 `HttpException`**：守卫里 `throw new Error('xxx')` 会被当成未知异常返回 500。**抛 `UnauthorizedException`（401）或 `ForbiddenException`（403）**。
- **忘了处理「未标记 roles」的情况**：`reflector.get('roles', handler)` 返回 `undefined` 时要 `return true`（放行），否则所有未标记的接口都被拒绝。
- **`useGlobalGuards` 里传带依赖的守卫**：`app.useGlobalGuards(new AuthGuard())` 时 `AuthGuard` 的依赖不会自动注入。**用 `APP_GUARD` 注册**才能走 DI。
- **守卫和管道职责混淆**：校验 token 格式（是不是 JWT）放管道，校验 token 有效性（用户存不存在、有没有权限）放守卫。
- **全局守卫 + 局部守卫冲突**：全局守卫会**先于**控制器/方法级守卫执行，两者都通过才放行。想给某些接口「跳过全局守卫」可用元数据标记 + Reflector 判断。
- **守卫返回 `false` 不抛异常**：返回 `false` 会自动抛 `ForbiddenException`，但**自定义错误信息需要手动抛**：`throw new ForbiddenException('具体原因')`。

## 速查表

```
任务                                  做法
──────────────────────────────────────────────────────────────────────
定义守卫                              @Injectable implements CanActivate
方法级应用                            @UseGuards(AuthGuard)
控制器级应用                          @Controller('x') @UseGuards(AuthGuard)
传类（可注入依赖）                    @UseGuards(AuthGuard)
传实例（无依赖）                      @UseGuards(new NoAuthGuard())
全局守卫（无依赖）                    app.useGlobalGuards(new X())
全局守卫（有依赖）                    providers: [{ provide: APP_GUARD, useClass: X }]
获取控制器类                          context.getClass()
获取控制器方法                        context.getHandler()
获取 HTTP 请求                        context.switchToHttp().getRequest()
给路由打元数据                        @SetMetadata('roles', ['admin']) 或自定义装饰器
读取元数据                            reflector.get('roles', context.getHandler())
合并方法+类元数据                     reflector.getAllAndOverride('roles', [handler, class])
未登录抛 401                          throw new UnauthorizedException()
无权限抛 403                          throw new ForbiddenException()
```

## 小结

- 守卫是为**鉴权**而生的组件，返回 `boolean` 决定请求是否继续，`false` 或抛异常即拒绝。
- 守卫和中间件的本质区别：守卫在路由匹配**之后**执行，能拿到 `ExecutionContext`，知道目标控制器和方法；中间件拿不到这些信息。
- 用 `@UseGuards()` 在控制器/方法上应用，全局用 `useGlobalGuards` 或 `APP_GUARD`（需要依赖时用后者）。
- `@SetMetadata` + `Reflector` 是声明式角色鉴权的标准模式：路由标记所需角色，守卫读取并判断。
- 守卫在生命周期中位于中间件之后、管道之前；多个守卫按顺序执行，任一失败即短路。
- 守卫只抛 `HttpException` 家族（`UnauthorizedException` / `ForbiddenException`），异常会被第 9 章的异常过滤器统一处理。

下一章看能在请求前后都插手的「切面」--[拦截器 Interceptor](08-拦截器Interceptor.md)。
