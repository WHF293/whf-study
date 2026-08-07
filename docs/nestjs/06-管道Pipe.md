# 第 6 章：管道 Pipe

## 本章概述

> 参数从 HTTP 进来时是字符串，到了控制器里却要当数字用；email 字段必须符合格式；ID 必须是合法 UUID--这些「数据清洗」的活儿，Express 里你得手写中间件或上 `express-validator`，NestJS 给了你一个专门的位置：管道。

上一章我们用中间件处理了日志、鉴权等横切关注点。但中间件拿不到「这个参数会被哪个控制器方法消费」的信息--它只知道请求来了。NestJS 的**管道**专门负责在参数传入控制器方法**之前**做两件事：**转换**（string → number）和**校验**（值是否合法）。它的位置紧贴路由处理器，是请求生命周期里离业务最近的一道关卡。

## 1.1 管道的两大职责

| 职责 | 说明 | 示例 |
| :-- | :-- | :-- |
| 转换 transform | 把输入值变成期望类型后返回 | `'123'` → `123` |
| 校验 validate | 校验值是否合法，不合法抛异常 | email 格式不对则抛 `BadRequestException` |

```javascript
// Express 写法：手动在路由里校验/转换，混在业务代码里
router.get('/users/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (Number.isNaN(id)) {
    return res.status(400).send('id 必须是数字');
  }
  // ...业务逻辑
});
```

```typescript
// NestJS 写法：用管道声明式校验，控制器里直接拿到 number 类型的 id
import { Controller, Get, Param, ParseIntPipe } from '@nestjs/common';

@Controller('users')
export class UsersController {
  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number) {
    // 这里 id 已经是 number，不需要再 parseInt
    return this.usersService.findOne(id);
  }
}
```

> **对照理解**：Express 把校验逻辑散落在每个路由里；Nest 用管道把校验和类型转换抽成「参数装饰器的一部分」，声明一次，处处生效。

## 1.2 内置管道一览

Nest 自带 6 个常用管道，都从 `@nestjs/common` 导入：

| 管道 | 作用 | 失败时异常 |
| :-- | :-- | :-- |
| `ParseIntPipe` | 字符串 → 整数 | `BadRequestException` |
| `ParseFloatPipe` | 字符串 → 浮点数 | `BadRequestException` |
| `ParseBoolPipe` | 字符串 → 布尔 | `BadRequestException` |
| `ParseArrayPipe` | 字符串 → 数组（需配合 items 校验） | `BadRequestException` |
| `ParseUUIDPipe` | 校验 UUID 格式 | `BadRequestException` |
| `ParseEnumPipe` | 校验值是否在枚举内 | `BadRequestException` |

```typescript
// src/users/users.controller.ts
import { Controller, Get, Param, ParseIntPipe, ParseUUIDPipe } from '@nestjs/common';

@Controller('users')
export class UsersController {
  // GET /users/123 —— id 会被转成 number，非数字则自动 400
  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return { id, type: typeof id }; // type: "number"
  }

  // GET /users/uuid/a3f4... —— 必须是合法 UUID
  @Get('uuid/:uuid')
  findByUuid(@Param('uuid', ParseUUIDPipe) uuid: string) {
    return { uuid };
  }
}
```

> **失败行为**：管道校验失败会自动抛 `BadRequestException`，响应体形如 `{ "statusCode": 400, "message": "Validation failed (numeric string is expected)", "error": "Bad Request" }`。无需手写错误处理。

## 1.3 自定义校验信息与行为

内置管道可以传选项自定义错误信息或异常类型：

```typescript
import { Controller, Get, Param, ParseIntPipe, HttpStatus, BadRequestException } from '@nestjs/common';

@Controller('users')
export class UsersController {
  @Get(':id')
  findOne(
    @Param(
      'id',
      new ParseIntPipe({
        // 自定义错误响应的状态码
        errorHttpStatusCode: HttpStatus.NOT_FOUND, // 改成 404
        exceptionFactory: () => {
          // 完全自定义异常（覆盖默认行为）
          throw new BadRequestException('id 必须是整数哦');
        },
      }),
    )
    id: number,
  ) {
    return { id };
  }
}
```

## 1.4 ParseArrayPipe：校验数组元素

`ParseArrayPipe` 单独用意义不大，需要配合 `items` 选项校验每个元素：

```typescript
import { Controller, Get, Query, ParseArrayPipe } from '@nestjs/common';

@Controller('users')
export class UsersController {
  // GET /users?ids=1,2,3
  @Get()
  findMany(
    @Query('ids', new ParseArrayPipe({ items: Number, separator: ',' }))
    ids: number[],
  ) {
    return { ids }; // [1, 2, 3]
  }
}
```

`ParseEnumPipe` 类似，需要一个枚举：

```typescript
import { Get, Query, ParseEnumPipe } from '@nestjs/common';

enum Status {
  Active = 'active',
  Inactive = 'inactive',
}

// GET /users?status=active
@Get('search')
search(@Query('status', new ParseEnumPipe(Status)) status: Status) {
  return { status };
}
// /users/search?status=active   -> { status: 'active' }
// /users/search?status=unknown  -> 400 "unknown is not a valid enum value"
```

## 1.5 自定义管道：implements PipeTransform

内置管道不够用时，自己写。实现 `PipeTransform` 接口，提供 `transform(value, metadata)` 方法：

```typescript
// src/common/pipes/parse-int-range.pipe.ts
import { PipeTransform, Injectable, BadRequestException, ArgumentMetadata } from '@nestjs/common';

@Injectable()
export class ParseIntRangePipe implements PipeTransform {
  constructor(
    private readonly min: number,
    private readonly max: number,
  ) {}

  // value：传入的参数值；metadata：参数元数据
  transform(value: any, metadata: ArgumentMetadata) {
    const num = parseInt(value, 10);
    if (Number.isNaN(num)) {
      throw new BadRequestException(`${value} 不是数字`);
    }
    if (num < this.min || num > this.max) {
      throw new BadRequestException(`${num} 不在 ${this.min}-${this.max} 范围内`);
    }
    return num; // 返回值会替换原参数
  }
}
```

`ArgumentMetadata` 描述参数来源：

```typescript
interface ArgumentMetadata {
  type: 'body' | 'query' | 'param' | 'custom'; // 参数来源
  metatype?: new (...args: any[]) => any;      // 参数的 TS 类型（如 CreateUserDto）
  data?: string;                               // 装饰器传的 key（如 @Param('id') 的 'id'）
}
```

使用：

```typescript
@Get(':id')
findOne(@Param('id', new ParseIntRangePipe(1, 100)) id: number) {
  return { id };
}
// /users/50   -> { id: 50 }
// /users/0    -> 400 "0 不在 1-100 范围内"
// /users/abc  -> 400 "abc 不是数字"
```

> **关键点**：`transform` 的**返回值会替换**原参数。这就是「转换」的实现机制--管道返回什么，控制器方法就收到什么。

## 1.6 ValidationPipe：DTO 校验主力（铺垫）

日常开发中，最常见的校验场景是「请求体（body）是否符合 DTO 定义」。Nest 提供 `ValidationPipe`，配合 `class-validator` 和 `class-transformer` 两个库实现声明式校验。这部分**第 11 章 DTO 与数据验证**会详讲，这里先建立印象：

```typescript
// 先安装：npm i class-validator class-transformer
// src/users/dto/create-user.dto.ts
import { IsString, IsInt, MinLength } from 'class-validator';

export class CreateUserDto {
  @IsString()
  @MinLength(2)
  name: string;

  @IsInt()
  age: number;
}
```

```typescript
// src/users/users.controller.ts
import { Body, Controller, Post, ValidationPipe } from '@nestjs/common';
import { CreateUserDto } from './dto/create-user.dto';

@Controller('users')
export class UsersController {
  @Post()
  // ValidationPipe 会按 DTO 上的装饰器校验 body
  create(@Body(new ValidationPipe()) dto: CreateUserDto) {
    return this.usersService.create(dto);
  }
}
```

> **本节只做铺垫**：先记住「`ValidationPipe` + `class-validator` 装饰器 = 声明式 body 校验」，细节看第 11 章。

## 1.7 管道的三个作用范围

管道可以挂在三个层级，从窄到宽：

| 范围 | 写法 | 生效范围 |
| :-- | :-- | :-- |
| 参数级 | `@Param('id', ParseIntPipe)` | 仅该参数 |
| 方法级 | `@UsePipes(ParseIntPipe)` 装饰器 | 该控制器方法的所有参数 |
| 全局级 | `app.useGlobalPipes(...)` 或 `APP_PIPE` | 所有控制器的所有参数 |

```typescript
// main.ts：全局注册，对整个应用生效
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  // 全局 ValidationPipe：所有 DTO 自动校验
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,            // 自动剥离 DTO 未定义的字段
      forbidNonWhitelisted: true, // 有未定义字段直接报错
      transform: true,            // 自动把 body 转成 DTO 类实例
    }),
  );
  await app.listen(3000);
}
bootstrap();
```

```typescript
// 模块内全局注册（推荐，便于注入依赖）
import { Module } from '@nestjs/common';
import { APP_PIPE } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';

@Module({
  providers: [
    { provide: APP_PIPE, useClass: ValidationPipe }, // 全局管道
  ],
})
export class AppModule {}
```

> **两种全局注册的差别**：`app.useGlobalPipes()` 在 `main.ts` 里写，**无法注入依赖**（要手动 `new`）；`APP_PIPE` 在模块里注册，**可以注入**任意 provider。需要依赖时用后者。

## 1.8 管道与异常过滤器的关系

管道校验失败抛出的异常（如 `BadRequestException`）会被**异常过滤器**统一捕获处理。这是 Nest 请求生命周期里很重要的一环：

```
请求 → 中间件 → 守卫 → 拦截器(前) → 管道 → 控制器
                                              ↓ 抛异常
                                          异常过滤器 → 响应
```

```typescript
// 管道抛异常的标准做法：抛 Nest 内置 HttpException 或其子类
import { BadRequestException } from '@nestjs/common';
throw new BadRequestException('id 必须是数字');
// 不要 throw new Error('...') —— 那会被当成未知错误，返回 500
```

> **衔接**：异常过滤器的细节看第 9 章。这里只需记住：**管道里抛异常要抛 `HttpException` 家族**，这样才会被正确处理成 4xx 响应。

## 常见陷阱与最佳实践

- **忘了在 `main.ts` 注册全局 `ValidationPipe`**：DTO 上的 `@IsString()` 等装饰器**不会自动生效**，必须配合 `ValidationPipe` 才行。新手最常踩的坑。
- **管道里 `throw new Error()`**：抛原生 `Error` 会被当成未处理异常，返回 500。**始终抛 `HttpException` 家族**（`BadRequestException` 等），才能得到正确的 4xx。
- **在管道里做副作用**（写日志、改数据库）：管道是纯函数式的转换/校验，**不该有副作用**。要日志用拦截器或中间件。
- **混淆管道和守卫**：管道管「数据对不对」，守卫管「有没有权限」。校验用户角色是守卫的活，不是管道的。
- **参数级管道每次请求都 `new`**：`@Param('id', new ParseIntPipe())` 在每次请求都会 new 一个实例，开销可忽略。但自定义管道若构造昂贵，考虑用 `useClass` 形式让 DI 复用。
- **`transform: true` 没开**：`ValidationPipe` 默认不把 plain object 转成 DTO 类实例，`dto instanceof CreateUserDto` 会是 `false`。需要类型转换时记得开。
- **全局管道 + 参数级管道冲突**：全局 `ValidationPipe` 和参数级 `ParseIntPipe` 会**都执行**，按范围从宽到窄依次运行，后执行的可以覆盖前者的结果。

## 速查表

```
任务                                  做法
──────────────────────────────────────────────────────────────────────
参数转整数                            @Param('id', ParseIntPipe)
参数转浮点                            @Param('x', ParseFloatPipe)
校验 UUID                            @Param('uuid', ParseUUIDPipe)
校验枚举值                            @Param('status', new ParseEnumPipe(Status))
数组参数校验                          new ParseArrayPipe({ items: Number, separator: ',' })
自定义错误信息                        new ParseIntPipe({ exceptionFactory: () => ... })
自定义管道                            @Injectable implements PipeTransform
参数级管道                            @Param('id', ParseIntPipe)
方法级管道                            @UsePipes(SomePipe)
全局管道（无依赖）                    app.useGlobalPipes(new SomePipe())
全局管道（有依赖）                    providers: [{ provide: APP_PIPE, useClass: SomePipe }]
DTO body 校验                         ValidationPipe + class-validator 装饰器（第 11 章）
管道抛异常                            throw new BadRequestException('msg')
```

## 小结

- 管道在参数传入控制器方法**之前**执行，做两件事：**转换**（返回新值替换原值）和**校验**（不合法抛 `HttpException`）。
- 6 个内置管道覆盖了 int/float/bool/array/uuid/enum 的常见转换校验，参数级一行装饰器即可生效。
- 自定义管道实现 `PipeTransform`，`transform(value, metadata)` 的返回值会替换原参数--这是转换的核心机制。
- 三个作用范围：参数级、方法级、全局级（`useGlobalPipes` 或 `APP_PIPE`）。需要依赖注入时用 `APP_PIPE`。
- 管道抛的异常会被异常过滤器捕获（第 9 章），所以**只抛 `HttpException` 家族**，别抛原生 `Error`。
- `ValidationPipe` + `class-validator` 是 DTO 校验的主力，细节看第 11 章。

下一章解决「这个请求有没有权限」的问题，看 [守卫 Guard](07-守卫Guard.md)。
