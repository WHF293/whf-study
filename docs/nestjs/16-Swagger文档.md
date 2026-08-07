# 第 16 章：Swagger / OpenAPI 文档

## 本章概述

> 文档和代码不一致，是后端最经典的「两个真相」灾难--OpenAPI 的目标就是让代码本身成为文档。

Express 里写 API 文档，主流是 `swagger-jsdoc`：在路由文件上方用 YAML 注释写 OpenAPI 规范，再配 `swagger-ui-express` 暴露 UI。问题是注释和代码分离，改了接口忘改注释是常态。NestJS 用 `@nestjs/swagger` 把文档标注**直接绑到控制器和 DTO 上**，类型即文档、校验即文档，从根上消除「代码与文档不同步」。本章对照 `swagger-jsdoc`，演示装饰器驱动的文档方案。

## 1.1 OpenAPI / Swagger 概念

- **OpenAPI**：一套机器可读的 API 描述规范（前身叫 Swagger 规范），目前主流版本 3.0/3.1。它用一份 JSON/YAML 描述你的 API 有哪些接口、参数、响应。
- **Swagger UI**：把 OpenAPI 规范渲染成可交互网页的工具，能直接在浏览器里发请求试接口。
- **Swagger**：早期规范名 + 工具集总称，规范已捐给 Linux 基金会更名为 OpenAPI，但社区仍习惯叫 Swagger。

| 概念 | Express 生态 | Nest 生态 |
| :-- | :-- | :-- |
| 写规范 | `swagger-jsdoc`（YAML 注释） | `@nestjs/swagger`（装饰器） |
| 渲染 UI | `swagger-ui-express` | `SwaggerModule.setup` |
| 类型来源 | 手写 schema | DTO class 自动推断 |
| 与校验同源 | 否（joi 另写一遍） | 是（class-validator 同一 DTO） |

## 1.2 安装与初始化

```bash
npm i @nestjs/swagger
```

在 `main.ts` 里初始化：

```typescript
// main.ts -- Swagger 初始化
import { NestFactory } from '@nestjs/core';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  // DocumentBuilder 链式构建文档元信息
  const config = new DocumentBuilder()
    .setTitle('My API')
    .setDescription('NestJS 学习项目接口文档')
    .setVersion('1.0')
    // 配置 Bearer 认证方案（配合第 15 章 JWT）
    .addBearerAuth()
    .build();

  // 基于 app 扫描所有控制器/DTO 生成 OpenAPI 文档
  const document = SwaggerModule.createDocument(app, config);
  // 挂载到 /api 路径，访问 http://localhost:3000/api 即是 UI
  SwaggerModule.setup('api', app, document);

  await app.listen(3000);
}
bootstrap();
```

对照 Express：

```javascript
// Express：swagger-jsdoc + swagger-ui-express
const swaggerJsdoc = require('swagger-jsdoc');
const swaggerUi = require('swagger-ui-express');

const spec = swaggerJsdoc({
  definition: { openapi: '3.0.0', info: { title: 'My API', version: '1.0' } },
  apis: ['./routes/*.js'], // 扫描注释
});
app.use('/api', swaggerUi.serve, swaggerUi.setup(spec));
```

> **核心差异**：Express 靠扫描注释字符串，Nest 靠反射扫描装饰器元数据--后者天然与代码强绑定。

## 1.3 DocumentBuilder 配置

`DocumentBuilder` 链式配置文档元信息：

```typescript
const config = new DocumentBuilder()
  .setTitle('My API')                  // 标题
  .setDescription('接口文档')           // 描述
  .setVersion('1.0.0')                  // 版本
  .setContact('蜜璃', 'https://x.com', 'mizui@example.com') // 联系人
  .addTag('users', '用户相关接口')      // 标签分组
  .addTag('auth', '认证相关接口')
  .addBearerAuth()                      // JWT Bearer 认证
  // .addBasicAuth()                    // Basic 认证
  // .addApiKey()                       // API Key
  // .addOAuth2()                       // OAuth2
  .addServer('http://localhost:3000', '本地')
  .addServer('https://api.prod.com', '生产')
  .build();
```

## 1.4 控制器标注

```typescript
// users/users.controller.ts -- 控制器标注
import { Controller, Get, Post, Body, Param, Query } from '@nestjs/common';
import {
  ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiQuery,
} from '@nestjs/swagger';
import { CreateUserDto } from './dto/create-user.dto';
import { UserDto } from './dto/user.dto';

@ApiTags('users')      // 接口分组
@ApiBearerAuth()       // 标记需要 JWT（配合第 15 章）
@Controller('users')
export class UsersController {
  @ApiOperation({ summary: '创建用户' })           // 接口摘要
  @ApiResponse({ status: 201, type: UserDto })     // 响应示例
  @ApiResponse({ status: 400, description: '参数错误' })
  @Post()
  create(@Body() dto: CreateUserDto): UserDto {
    return {} as UserDto;
  }

  @ApiOperation({ summary: '查询用户列表' })
  // 标注 query 参数
  @ApiQuery({ name: 'page', required: false, type: Number, description: '页码' })
  @ApiQuery({ name: 'keyword', required: false, description: '搜索关键词' })
  @Get()
  list(@Query('page') page?: number, @Query('keyword') keyword?: string) {
    return [];
  }

  @ApiOperation({ summary: '获取用户详情' })
  @Get(':id')
  detail(@Param('id') id: string) {
    return {};
  }
}
```

常用控制器装饰器：

| 装饰器 | 作用 | Express 对应（YAML 注释） |
| :-- | :-- | :-- |
| `@ApiTags('users')` | 接口分组 | `tags: [users]` |
| `@ApiOperation({summary})` | 接口摘要 | `summary:` |
| `@ApiResponse({status, type})` | 响应说明 | `responses:` |
| `@ApiBearerAuth()` | 标记需要 Bearer token | `security: [{bearerAuth: []}]` |
| `@ApiExtraModels(X)` | 额外注册未直接引用的模型 | 显式写 schema |

## 1.5 参数标注：@ApiQuery / @ApiParam / @ApiBody

对于直接用 `@Query()` / `@Param()` 取的原始类型参数，用对应装饰器标注：

```typescript
import { ApiQuery, ApiParam, ApiBody } from '@nestjs/swagger';

@ApiParam({ name: 'id', description: '用户 ID', example: '1' })
@Get(':id')
detail(@Param('id') id: string) {}

@ApiQuery({ name: 'status', enum: ['active', 'inactive'], description: '用户状态' })
@Get()
list(@Query('status') status?: string) {}

@ApiBody({ type: CreateUserDto, description: '创建用户数据' })
@Post()
create(@Body() dto: CreateUserDto) {}
```

> **最佳实践**：能用 DTO 就别用 `@ApiQuery` 散装参数。DTO 一次定义，参数、校验、文档三处复用。

## 1.6 DTO 标注：@ApiProperty

这是 Nest Swagger 的精髓所在。复用第 11 章的 DTO（已用 class-validator 校验），加上 `@ApiProperty` 后，文档和校验同源：

```typescript
// users/dto/create-user.dto.ts -- 复用第 11 章 DTO
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString, IsInt, IsEmail, MinLength, IsEnum, IsOptional, Min,
} from 'class-validator';

export enum UserRole {
  ADMIN = 'admin',
  USER = 'user',
}

export class CreateUserDto {
  @ApiProperty({ description: '用户名', example: 'mizui', minLength: 3 })
  @IsString()
  @MinLength(3)
  username: string;

  @ApiProperty({ description: '邮箱', example: 'mizui@example.com' })
  @IsEmail()
  email: string;

  @ApiProperty({ description: '密码', example: '123456', minLength: 6 })
  @IsString()
  @MinLength(6)
  password: string;

  @ApiProperty({ description: '年龄', example: 18, minimum: 0 })
  @IsInt()
  @Min(0)
  age: number;

  @ApiProperty({ description: '角色', enum: UserRole, default: UserRole.USER })
  @IsEnum(UserRole)
  role: UserRole;

  @ApiPropertyOptional({ description: '头像 URL', example: 'https://example.com/a.png' })
  @IsOptional()
  @IsString()
  avatar?: string;
}
```

| 装饰器 / 选项 | 作用 |
| :-- | :-- |
| `@ApiProperty()` | 必填字段 |
| `@ApiPropertyOptional()` | 可选字段 |
| `description` | 字段说明 |
| `example` | 示例值（UI 里预填） |
| `enum` | 枚举可选值 |
| `type` | 显式指定类型（处理数组等） |
| `minimum` / `maximum` | 数值范围 |
| `minLength` / `maxLength` | 字符串长度 |

> **对照 Express**：`swagger-jsdoc` 要在 YAML 里手写 `components/schemas`，与校验完全脱节。Nest 的 DTO 一个 class 同时承载校验规则和文档 schema，改一处全更新。

## 1.7 安全方案

第 15 章实现了 JWT，文档要标出来。`DocumentBuilder` 配方案，控制器用 `@ApiBearerAuth()` 引用：

```typescript
// main.ts -- 三种常见安全方案
const config = new DocumentBuilder()
  // 1. JWT Bearer（最常用）
  .addBearerAuth(
    {
      type: 'http',
      scheme: 'bearer',
      bearerFormat: 'JWT',
      name: 'Authorization',
      description: '输入 JWT token',
      in: 'header',
    },
    'JWT', // 命名，便于 @ApiBearerAuth('JWT') 引用
  )
  // 2. API Key（如 X-API-KEY 头）
  .addApiKey(
    { type: 'apiKey', name: 'X-API-KEY', in: 'header' },
    'ApiKey',
  )
  // 3. OAuth2
  .addOAuth2(
    {
      type: 'oauth2',
      flows: {
        authorizationCode: {
          authorizationUrl: 'https://example.com/oauth/authorize',
          tokenUrl: 'https://example.com/oauth/token',
          scopes: {},
        },
      },
    },
    'OAuth2',
  )
  .build();
```

```typescript
// 控制器引用方案名
import { ApiBearerAuth } from '@nestjs/swagger';

@ApiBearerAuth('JWT')   // 引用上面命名的 JWT 方案
@Controller('users')
export class UsersController {}
```

在 Swagger UI 右上角点 Authorize 填 token，后续所有标了 `@ApiBearerAuth` 的接口会自动带 `Authorization: Bearer xxx` 头。

## 1.8 自动生成 Swagger UI 与 OpenAPI JSON

`SwaggerModule.setup` 同时提供两个端点：

- `GET /api` -- Swagger UI（可交互网页）
- `GET /api-json` -- 原始 OpenAPI JSON（给其他工具消费）

如果想导出 JSON 文件入库或给前端生成 SDK：

```typescript
// main.ts -- 启动时导出 OpenAPI JSON
import { writeFileSync } from 'fs';

const document = SwaggerModule.createDocument(app, config);
SwaggerModule.setup('api', app, document);

// 写入文件，可提交到仓库或上传文档平台
writeFileSync('./openapi.json', JSON.stringify(document, null, 2));
```

生产环境关闭文档是个常见考虑：

```typescript
// 仅非生产环境挂载 Swagger
if (process.env.NODE_ENV !== 'production') {
  SwaggerModule.setup('api', app, document);
}
```

> **最佳实践**：前端可用 `openapi-typescript` 或 `openapi-generator` 基于 `openapi.json` 自动生成 TS 类型和请求客户端，实现「后端改接口，前端类型自动更新」。

## 常见陷阱与最佳实践

- **DTO 不加 `@ApiProperty`**：Nest 无法从 TS 类型自动推断运行时 schema（TS 类型编译后丢失），不加装饰器文档里字段全是空。
- **改了 DTO 忘看文档**：装饰器和代码在一起，但还是有人忘加。可在 CI 里校验 `openapi.json` 是否能正常生成。
- **生产环境暴露文档**：内部 API 文档泄露是安全隐患。生产环境用环境判断关闭 Swagger，或加 IP 白名单守卫。
- **`@ApiResponse` 不写 type**：不指定 `type` 时响应体是空对象，前端拿不到结构。返回数组用 `type: UserDto, isArray: true`。
- **enum 用字符串字面量**：`@ApiProperty({ enum: ['a','b'] })` 能用但类型不安全。定义 `enum` 类型再用，配合 `@IsEnum` 校验。
- **DTO 复用导致响应暴露密码字段**：登录返回的 DTO 和入库的 DTO 共用一个 class 会把 `password` 写进文档。拆成 `CreateUserDto` 和 `UserDto` 分别标注。
- **文件上传接口没标 multipart**：用 `@ApiConsumes('multipart/form-data')` + `@ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } })`。

## 速查表

```
任务                              装饰器 / 方法
──────────────────────────────────────────────────────────
安装                              npm i @nestjs/swagger
初始化文档                        DocumentBuilder + SwaggerModule.createDocument
挂载 UI                           SwaggerModule.setup('api', app, document)
控制器分组                        @ApiTags('users')
接口摘要                          @ApiOperation({ summary })
响应说明                          @ApiResponse({ status, type })
Query 参数                        @ApiQuery({ name, required, enum })
Path 参数                         @ApiParam({ name, example })
Body 说明                         @ApiBody({ type: X })
DTO 必填字段                      @ApiProperty({ description, example })
DTO 可选字段                      @ApiPropertyOptional()
枚举字段                          @ApiProperty({ enum: UserRole })
Bearer 认证方案                   addBearerAuth() + @ApiBearerAuth()
导出 OpenAPI JSON                 GET /api-json 或 writeFileSync
```

## 小结

- OpenAPI 是机器可读的 API 规范，Swagger UI 是它的可视化渲染；规范已捐给 Linux 基金会，社区仍叫 Swagger。
- Express 用 `swagger-jsdoc` 写 YAML 注释，文档与代码分离；Nest 用 `@nestjs/swagger` 装饰器，文档与代码强绑定。
- `DocumentBuilder` 链式配置文档元信息（标题、版本、标签、安全方案），`SwaggerModule.setup` 挂载 UI。
- 控制器用 `@ApiTags`/`@ApiOperation`/`@ApiResponse` 标注，DTO 用 `@ApiProperty` 标注--后者与第 11 章 class-validator 同源，校验即文档。
- 安全方案 `addBearerAuth` 配合第 15 章 JWT，UI 里 Authorize 后接口自动带 token。
- 生产实践：环境判断关闭文档，`openapi.json` 供前端自动生成类型和 SDK。

下一章保证代码质量，看 [测试 Testing](17-测试Testing.md)。
