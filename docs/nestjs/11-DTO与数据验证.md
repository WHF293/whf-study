# 第 11 章：DTO 与数据验证

## 本章概述

> 信任输入，就是背叛系统。在请求进入业务逻辑之前，先把数据洗一遍。

Express 时代我们常用 `joi` 或 `express-validator` 在中间件里手动校验 `req.body`，校验规则散落在路由文件或独立的 schema 文件里。NestJS 把校验规则**内聚到 DTO 类本身**：用装饰器把「字段类型 + 约束」直接写在 class 上，再由 `ValidationPipe` 在路由进入控制器前自动执行。规则和形状绑在一起，校验不再漂泊。

## 1.1 什么是 DTO（Data Transfer Object）

DTO 是「数据传输对象」的缩写，本质上是**明确界定请求/响应数据形状的容器类**。比如创建用户的接口接收 `name`、`email`、`age` 三个字段，那就定义一个 `CreateUserDto` 来声明这三个字段的类型和约束。

初学者第一反应是：「用 `interface` 不就行了吗？」在 NestJS 里不行，原因很关键：

| 维度 | `interface` | `class` |
| :-- | :-- | :-- |
| 编译后是否保留 | 否，TS 编译为 JS 后消失 | 是，运行时依然存在 |
| 能否挂装饰器 | 否（装饰器作用于运行时值） | 是 |
| 能否被 `class-validator` 读取 | 否 | 是 |
| 能否被实例化 | 否 | 是 |

**校验依赖运行时类型信息**。`class-validator` 在请求进来时拿到的是普通 JS 对象，它需要读取「这个字段上挂了哪些装饰器」才能执行校验--而 `interface` 编译完就没了，装饰器无处可挂。所以 DTO 一律用 `class`。

```typescript
// ❌ 错误：interface 无法挂装饰器，运行时校验拿不到元数据
// interface CreateUserDto {
//   name: string;
//   email: string;
// }

// ✅ 正确：class 在运行时存在，装饰器能挂上去
export class CreateUserDto {
  name: string;
  email: string;
  age: number;
}
```

> **对照理解**：Express 里用 `joi` 的 schema 是「和类型定义分离的独立校验对象」；NestJS 的 DTO 是「类型定义与校验规则合二为一」。

## 1.2 安装依赖

NestJS 的校验生态依赖两个库：

```bash
npm i class-validator class-transformer
```

- `class-validator`：提供 `@IsString`、`@IsInt` 等装饰器，基于装饰器元数据执行校验。
- `class-transformer`：把普通对象（plain object）转换成 DTO 类实例，并支持嵌套类型转换。

> 这两个库是 NestJS 校验的事实标准。Nest 本身不打包它们，需要手动安装。

## 1.3 用装饰器声明校验规则

常用装饰器一览：

| 装饰器 | 作用 | 常用参数 |
| :-- | :-- | :-- |
| `@IsString()` | 必须是字符串 | `@IsString({ message: '必须是字符串' })` |
| `@IsInt()` | 必须是整数 | `@IsInt({ max: 150 })` |
| `@IsEmail()` | 必须是合法邮箱 | `@IsEmail({}, { message: '邮箱格式错误' })` |
| `@IsOptional()` | 字段可省略 | 与其他装饰器组合 |
| `@MinLength(n)` | 字符串最小长度 | `@MinLength(2)` |
| `@MaxLength(n)` | 字符串最大长度 | `@MaxLength(20)` |
| `@IsEnum(Enum)` | 必须是枚举值 | `@IsEnum(UserRole)` |
| `@Matches(/regex/)` | 必须匹配正则 | `@Matches(/^[A-Z]/)` |
| `@IsArray()` | 必须是数组 | 需配合 `@ValidateNested` |
| `@IsDateString()` | 必须是 ISO 日期字符串 | -- |

来写一个完整 DTO：

```typescript
// dto/create-user.dto.ts
import {
  IsString,
  IsInt,
  IsEmail,
  IsOptional,
  MinLength,
  MaxLength,
  IsEnum,
  Min,
  Max,
} from 'class-validator';

// 用户角色枚举
export enum UserRole {
  ADMIN = 'admin',
  USER = 'user',
  GUEST = 'guest',
}

export class CreateUserDto {
  // 用户名：2-20 个字符的字符串
  @IsString({ message: 'name 必须是字符串' })
  @MinLength(2, { message: 'name 至少 2 个字符' })
  @MaxLength(20, { message: 'name 最多 20 个字符' })
  name: string;

  // 邮箱：必须是合法邮箱格式
  @IsEmail({}, { message: 'email 格式不正确' })
  email: string;

  // 年龄：整数且范围 0-150
  @IsInt({ message: 'age 必须是整数' })
  @Min(0, { message: 'age 不能小于 0' })
  @Max(150, { message: 'age 不能大于 150' })
  age: number;

  // 角色：必须是枚举值，可选，默认由业务层处理
  @IsOptional()
  @IsEnum(UserRole, { message: 'role 必须是 admin/user/guest 之一' })
  role?: UserRole;
}
```

对照 Express 用 `joi` 的写法：

```typescript
// Express + joi：校验 schema 与类型定义分离
import Joi from 'joi';

const createUserSchema = Joi.object({
  name: Joi.string().min(2).max(20).required(),
  email: Joi.string().email().required(),
  age: Joi.number().integer().min(0).max(150).required(),
  role: Joi.string().valid('admin', 'user', 'guest'),
});

// 在路由里手动调用
router.post('/users', (req, res, next) => {
  const { error, value } = createUserSchema.validate(req.body);
  if (error) {
    return res.status(400).json({ message: error.details[0].message });
  }
  req.body = value; // 用校验后的值覆盖
  next();
});
```

> **关键差异**：joi 的 schema 是「外挂」的校验对象，要单独维护并与类型同步；NestJS 的 DTO 把约束长在类型上，改一处即生效。

## 1.4 在 Controller 中应用 ValidationPipe

DTO 定义好了，还需要告诉框架「在哪里校验」。最直接的方式是在参数装饰器上挂 `ValidationPipe`：

```typescript
// users.controller.ts
import { Body, Controller, Post, UsePipes } from '@nestjs/common';
import { ValidationPipe } from '@nestjs/common';
import { CreateUserDto } from './dto/create-user.dto';
import { UsersService } from './users.service';

@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  // 方式一：参数级挂载（只校验这一个参数）
  @Post()
  create(@Body(new ValidationPipe()) dto: CreateUserDto) {
    return this.usersService.create(dto);
  }
}
```

更推荐**全局挂载**，一次配置全应用生效：

```typescript
// main.ts -- 全局 ValidationPipe
import { ValidationPipe } from '@nestjs/common';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  // 全局开启校验，所有 @Body / @Query / @Param 都会自动走校验
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,            // 自动剥离 DTO 上未声明的字段
      forbidNonWhitelisted: true, // 有未声明字段直接报错（更严格）
      transform: true,            // 自动把 plain object 转为 DTO 实例，并做类型转换
    }),
  );

  await app.listen(3000);
}
bootstrap();
```

> **对照理解**：Express 里你要在每个路由或全局中间件里手动 `joi.validate`；NestJS 配一次全局管道，所有控制器自动享受。

## 1.5 ValidationPipe 的核心选项

| 选项 | 类型 | 作用 | 推荐值 |
| :-- | :-- | :-- | :-- |
| `whitelist` | `boolean` | 剥离 DTO 上未声明的字段（防多余参数污染） | `true` |
| `forbidNonWhitelisted` | `boolean` | 出现未声明字段时直接抛错（而非静默剥离） | `true`（严格项目） |
| `transform` | `boolean` | 把 plain object 转为 DTO 实例；并将 `@IsInt` 字段从字符串 `"18"` 转成数字 `18` | `true` |
| `disableErrorMessages` | `boolean` | 关闭错误消息（生产环境省带宽） | 生产环境 `true` |
| `stopAtFirstError` | `boolean` | 遇到第一个错误就停止（默认 false，会收集所有错误） | 按需 |
| `forbidUnknownValues` | `boolean` | 拒绝未知类型对象 | `true` |

`transform: true` 的类型转换非常实用。HTTP 来的字段全是字符串，没有它你得手动 `Number(req.body.age)`：

```typescript
// transform: false 时，dto.age 实际是字符串 "18"（HTTP 天然是字符串）
// transform: true 时，class-transformer 会根据 @IsInt 把 "18" 转成 18

// 同时 transform 还会把对象变成真正的 DTO 实例
// dto instanceof CreateUserDto === true（开启时）
```

## 1.6 嵌套对象校验

请求体里如果有嵌套对象（比如用户里套一个地址），需要用 `@ValidateNested` + `@Type`：

```typescript
// dto/address.dto.ts
import { IsString, MinLength, MaxLength } from 'class-validator';

export class AddressDto {
  @IsString()
  @MinLength(2)
  @MaxLength(50)
  city: string;

  @IsString()
  @MinLength(5)
  @MaxLength(100)
  street: string;
}

// dto/create-user.dto.ts
import { Type } from 'class-transformer';
import { ValidateNested, IsString } from 'class-validator';

export class CreateUserDto {
  @IsString()
  name: string;

  // 嵌套对象必须同时标注这两个装饰器
  // @ValidateNested：对嵌套对象内的字段执行校验
  // @Type(() => AddressDto)：告诉 class-transformer 把这个字段转成 AddressDto 实例
  //   （TS 的类型标注在运行时不存在，必须用 @Type 显式指定）
  @ValidateNested()
  @Type(() => AddressDto)
  address: AddressDto;
}
```

> **必坑提示**：`@ValidateNested` 单独使用无效，必须配 `@Type(() => X)`。因为运行时 TS 类型 `address: AddressDto` 会被擦除，框架需要 `@Type` 才知道该转成哪个类。

## 1.7 数组校验

数组的校验有两种常见场景。

**场景一：基本类型数组**（如字符串数组），用 `@IsArray` + `@IsString` 的 `each` 选项：

```typescript
import { IsArray, IsString } from 'class-validator';

export class CreateTagDto {
  // each: true 表示对数组中每个元素应用 @IsString
  @IsArray()
  @IsString({ each: true })
  tags: string[];
}
```

**场景二：对象数组**（如批量创建用户），需用 `@ValidateNested` + `@Type`：

```typescript
import { IsArray, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

export class CreateUsersBatchDto {
  @IsArray()
  @ValidateNested({ each: true }) // 对数组每个元素执行嵌套校验
  @Type(() => CreateUserDto)      // 每个元素转成 CreateUserDto 实例
  users: CreateUserDto[];
}
```

## 1.8 自定义校验器

内置装饰器不够用时，用 `@ValidatorConstraint` + `registerDecorator` 写自定义规则。比如校验手机号格式：

```typescript
// validators/is-phone.ts
import {
  ValidatorConstraint,
  ValidatorConstraintInterface,
  ValidationArguments,
  registerDecorator,
  ValidationOptions,
} from 'class-validator';

// 1. 定义校验器类：实现 validate 方法
@ValidatorConstraint({ name: 'isPhone', async: false })
export class IsPhoneConstraint implements ValidatorConstraintInterface {
  // 返回 true 表示校验通过
  validate(phone: string, args: ValidationArguments) {
    if (typeof phone !== 'string') return false;
    // 简单的中国大陆手机号正则
    return /^1[3-9]\d{9}$/.test(phone);
  }

  // 校验失败时的默认消息
  defaultMessage(args: ValidationArguments) {
    return `${args.property} 不是合法的手机号`;
  }
}

// 2. 包装成装饰器，方便在 DTO 中使用
export function IsPhone(validationOptions?: ValidationOptions) {
  return function (object: Object, propertyName: string) {
    registerDecorator({
      target: object.constructor,
      propertyName: propertyName,
      options: validationOptions,
      constraints: [],
      validator: IsPhoneConstraint,
    });
  };
}
```

在 DTO 里像内置装饰器一样使用：

```typescript
import { IsString } from 'class-validator';
import { IsPhone } from '../validators/is-phone';

export class CreateUserDto {
  @IsString()
  name: string;

  // 用自定义装饰器，和内置的完全一致
  @IsPhone({ message: '请输入有效的手机号' })
  phone: string;
}
```

> 自定义校验器也支持异步（`async: true`），可查数据库做唯一性校验，但要注意性能与超时。

## 1.9 错误响应格式解读与统一

校验失败时，`ValidationPipe` 默认抛出 `BadRequestException`，响应体大致长这样：

```json
{
  "statusCode": 400,
  "message": [
    "name 至少 2 个字符",
    "email 格式不正确",
    "age 必须是整数"
  ],
  "error": "Bad Request"
}
```

`message` 是数组，包含所有字段的错误信息。如果想统一成自家项目的响应格式（比如 `{ code, data, message }`），用全局异常过滤器拦截 `BadRequestException` 即可（见第 9 章）。

```typescript
// 一个最小示例：把校验错误统一成 { code: 400, message, errors }
import { ExceptionFilter, Catch, BadRequestException } from '@nestjs/common';

@Catch(BadRequestException)
export class ValidationExceptionFilter implements ExceptionFilter {
  catch(exception: BadRequestException, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse();
    const exceptionResponse = exception.getResponse() as any;

    response.status(exception.getStatus()).json({
      code: 400,
      message: '参数校验失败',
      errors: Array.isArray(exceptionResponse.message)
        ? exceptionResponse.message
        : [exceptionResponse.message],
    });
  }
}
```

## 常见陷阱与最佳实践

- **DTO 用 `interface` 而非 `class`**：编译后元数据丢失，校验装饰器完全不生效。DTO **永远是 class**。
- **嵌套校验忘了 `@Type`**：只写 `@ValidateNested` 不写 `@Type(() => X)`，嵌套字段不会被转换也不会被校验，坑极深。
- **全局管道和参数管道混用**：已经配了全局 `ValidationPipe`，又在 `@Body()` 上挂一个，会校验两次。选其一即可。
- **不开启 `whitelist`**：客户端塞 `isAdmin: true` 进来也能进业务层，安全风险。生产环境务必 `whitelist: true` + `forbidNonWhitelisted: true`。
- **不开启 `transform`**：`age` 拿到的是字符串 `"18"`，存数据库类型错乱；`dto instanceof CreateUserDto` 也是 `false`。
- **DTO 当响应模型用**：请求 DTO 和响应 DTO 分开（`CreateUserDto` vs `UserResponseDto`），避免把内部字段（如密码哈希）意外返回给客户端。
- **把业务校验塞进 DTO**：DTO 只做格式校验。像「邮箱是否已注册」这种业务校验放 Service 里。

## 速查表

```
任务                              做法
──────────────────────────────────────────────────────────────
定义 DTO                          export class XxxDto {}
安装校验依赖                      npm i class-validator class-transformer
标记字符串字段                    @IsString() @MinLength(2) @MaxLength(20)
标记整数字段                      @IsInt() @Min(0) @Max(150)
标记可选字段                      @IsOptional()
标记枚举字段                      @IsEnum(SomeEnum)
标记邮箱                          @IsEmail()
正则匹配                          @Matches(/^[A-Z]/)
嵌套对象校验                      @ValidateNested() + @Type(() => SubDto)
对象数组校验                      @ValidateNested({ each: true }) + @Type(() => ItemDto)
基本类型数组                      @IsString({ each: true }) + @IsArray()
参数级启用校验                    @Body(new ValidationPipe()) dto
全局启用校验                      app.useGlobalPipes(new ValidationPipe({...}))
剥离未声明字段                    whitelist: true
有未声明字段就报错                forbidNonWhitelisted: true
自动类型转换 + 实例化             transform: true
自定义校验器                      @ValidatorConstraint + registerDecorator
```

## 小结

- DTO 是界定请求形状的 class，**必须用 class 而非 interface**，因为校验依赖运行时元数据。
- `class-validator` 用装饰器把校验规则内聚到字段上，`class-transformer` 负责把 plain object 转成 DTO 实例。
- `ValidationPipe` 是承载校验的管道，推荐全局配置 `whitelist + forbidNonWhitelisted + transform` 三件套。
- 嵌套对象校验要 `@ValidateNested` + `@Type(() => X)` 成对出现，数组加 `each: true`。
- 内置不够时用 `@ValidatorConstraint` + `registerDecorator` 写自定义校验器，规则可复用。

下一章管理应用配置和环境变量，看 [配置管理](12-配置管理.md)。
