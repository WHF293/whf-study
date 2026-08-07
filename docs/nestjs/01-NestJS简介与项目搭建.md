# 第 1 章：NestJS 简介与项目搭建

## 本章概述

> 工欲善其事，必先利其器。本章带你认识 NestJS、理解它和 Express 的关系，并从零创建第一个 NestJS 项目跑通 Hello World。

如果你写过 Express，那你其实已经掌握了一半的 NestJS——因为 NestJS 底层默认就是 Express。区别在于：Express 让你手动用 `app.use` 串起中间件、手动 `new` 服务、手动拆分路由文件；而 NestJS 用**装饰器 + 依赖注入 + 模块化**把这些事情规范化了。本章对照 Express，帮你建立这个最核心的映射。

## 1.1 NestJS 是什么

NestJS 是一个用于构建高效、可扩展的 Node.js 服务端应用的框架，使用 TypeScript 编写（也支持纯 JS），深度受 **Angular** 启发。

它的几个关键词：

- **TypeScript 优先**：开箱即用的类型支持，不像 Express 需要自己配 `tsconfig` 和 `@types`。
- **装饰器驱动**：用 `@Controller()`、`@Get()` 等装饰器声明路由和结构，而非命令式调用。
- **依赖注入（DI）**：框架自动管理服务的创建和注入，你只管声明依赖。
- **平台无关**：底层默认用 Express，也可一行切换为 Fastify。

```javascript
// Express 写法：命令式，手动组装一切
const express = require('express');
const app = express();

app.get('/', (req, res) => {
  res.send('Hello World!');
});

app.listen(3000);
```

```typescript
// NestJS 写法：声明式，用装饰器描述结构
import { Controller, Get } from '@nestjs/common';

@Controller() // 声明这是一个控制器（根路由）
export class AppController {
  @Get() // 声明一个 GET / 路由
  getHello(): string {
    return 'Hello World!';
  }
}
```

> **对照理解**：Express 的 `app.get('/', handler)` 是「执行一个注册动作」；NestJS 的 `@Get()` 是「声明一个事实」。框架启动时会扫描这些声明并自动注册路由。

## 1.2 为什么需要 NestJS（Express 的痛点）

Express 用起来很自由，但项目一大就会遇到这些问题：

| 痛点 | Express 的现状 | NestJS 的解法 |
| :-- | :-- | :-- |
| 架构无标准 | 每个团队拆分方式不同，新人难上手 | 模块（Module）统一组织，约定优于配置 |
| 服务依赖混乱 | 手动 `new`、单例要自己管、循环依赖难排查 | 依赖注入容器自动管理生命周期 |
| 横切关注点散乱 | 鉴权、日志、校验全塞进中间件链 | 守卫、拦截器、管道、过滤器各司其职 |
| 类型支持弱 | TS 要自己配，`req.body` 永远是 `any` | TS 一等公民，DTO + 管道带来端到端类型 |
| 测试困难 | mock 依赖全靠手动 | 内置 TestingModule，依赖可一键替换 |

> **一句话**：Express 给你一块画布，NestJS 给你一套图纸。小项目画布够用；团队协作、长期维护的项目，图纸更省心。

## 1.3 环境准备：Node.js 与包管理器

NestJS 需要 Node.js 18 及以上。前往 [nodejs.org](https://nodejs.org/) 下载 LTS 版本（推荐 20 LTS）。

验证安装：

```bash
node --version
# v20.11.0

npm --version
# 10.2.4
```

> **包管理器选择**：Nest 默认用 `npm`。如果你熟悉 `pnpm`（类似 pip 换 uv 的升级体验），创建项目时可以指定，磁盘占用更小、安装更快。本系列命令以 `npm` 为准，`pnpm` 用户自行替换即可。

## 1.4 安装 Nest CLI 与创建项目

Nest 提供官方脚手架 `@nestjs/cli`，类似 React 的 `create-react-app`、Vue 的 `vue-cli`：

```bash
# 全局安装脚手架
npm i -g @nestjs/cli

# 验证
nest --version
# 10.x.x

# 创建新项目（交互式询问包管理器）
nest new my-first-nest

# 或直接指定包管理器跳过询问
nest new my-first-nest -p npm
```

创建过程中若提示「Which package manager would you ❤ to use?」，按方向键选择 `npm` 回车即可。

> **常见报错**：Windows 上若提示 `nest 不是内部或外部命令`，多半是全局 npm 的 `bin` 目录没加入 PATH。运行 `npm config get prefix` 查看全局安装路径，把其下的目录加入系统 PATH。

## 1.5 项目结构详解

进入项目目录，标准结构如下：

```
my-first-nest/
├── src/
│   ├── app.controller.ts        # 控制器：处理 HTTP 请求
│   ├── app.controller.spec.ts   # 控制器的单元测试
│   ├── app.service.ts           # 服务：业务逻辑
│   ├── app.module.ts            # 根模块：装配整个应用
│   └── main.ts                  # 入口：创建应用、监听端口
├── test/
│   ├── app.e2e-spec.ts          # 端到端测试
│   └── jest-e2e.json            # E2E 测试配置
├── package.json
├── tsconfig.json                # TS 编译配置
├── nest-cli.json                # Nest CLI 配置
└── .eslintrc.js / .prettierrc   # 代码规范
```

对照 Express 项目理解：

| NestJS 文件 | Express 对应 | 作用 |
| :-- | :-- | :-- |
| `main.ts` | `app.js` / `index.js` | 入口，创建应用实例并监听端口 |
| `app.module.ts` | （无直接对应） | 装配控制器与服务，Nest 特有 |
| `app.controller.ts` | `routes/index.js` | 定义路由与请求处理 |
| `app.service.ts` | `services/xxx.js` | 业务逻辑（Express 中需手动管理实例） |
| `*.spec.ts` | `*.test.js` | 单元测试 |

> **关键差异**：Express 项目里 `routes` 和 `services` 只是文件夹约定；NestJS 里 `Controller` 和 `Provider` 是有框架语义的概念，必须通过 `@Module` 注册才能生效。

## 1.6 启动与运行

```bash
cd my-first-nest

# 开发模式：热重载，改代码自动重启（类似 nodemon）
npm run start:dev

# 生产模式：先编译再运行
npm run start:prod

# 普通模式：不监听文件变化
npm run start
```

启动后终端会显示：

```
[Nest] LOG [NestFactory] Starting Nest application...
[Nest] LOG [NestApplication] Nest application successfully started
[Nest] LOG Nest application is listening on port 3000
```

浏览器访问 `http://localhost:3000`，看到 `Hello World!` 即成功。

> **端口冲突**：若 3000 被占用，改 `src/main.ts` 里 `await app.listen(3000)` 的端口号即可。

## 1.7 四个核心文件的协作

这是理解整个 NestJS 的「最小完整闭环」。我们逐个看：

### main.ts —— 应用入口

```typescript
// main.ts —— 应用入口
import { NestFactory } from '@nestjs/common';
import { AppModule } from './app.module';

async function bootstrap() {
  // 创建应用实例，根模块为 AppModule
  // NestFactory.create 底层会创建一个 Express app 并接管
  const app = await NestFactory.create(AppModule);
  // 监听 3000 端口
  await app.listen(3000);
}
bootstrap();
```

对照 Express：

```javascript
// Express 入口：直接创建 app，没有「模块」概念
const express = require('express');
const app = express();
app.listen(3000);
```

### app.module.ts —— 根模块（装配中心）

```typescript
// app.module.ts —— 根模块，组装整个应用
import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';

@Module({
  controllers: [AppController], // 注册控制器（处理路由）
  providers: [AppService],      // 注册服务（可被注入）
})
export class AppModule {}
```

> **理解**：`@Module` 就像一个「清单」，告诉框架这个模块里有哪些控制器、哪些服务。Express 里没有这一层，你需要手动在入口 `app.use('/', router)` 挂载路由。

### app.controller.ts —— 控制器（路由处理）

```typescript
// app.controller.ts —— 处理 HTTP 请求
import { Controller, Get } from '@nestjs/common';
import { AppService } from './app.service';

@Controller() // 根路由
export class AppController {
  // 构造函数注入：Nest 自动把 AppService 的单例传进来
  // 不需要自己 new AppService()
  constructor(private readonly appService: AppService) {}

  @Get() // 对应 GET /
  getHello(): string {
    return this.appService.getHello();
  }
}
```

对照 Express：

```javascript
// Express：路由和处理逻辑往往揉在一起，服务实例要自己管
const express = require('express');
const router = express.Router();
const appService = new AppService(); // 手动创建

router.get('/', (req, res) => {
  res.send(appService.getHello()); // 手动调用
});

module.exports = router;
```

### app.service.ts —— 服务（业务逻辑）

```typescript
// app.service.ts —— 业务逻辑
import { Injectable } from '@nestjs/common';

@Injectable() // 标记为「可注入」，DI 容器会管理它的生命周期
export class AppService {
  getHello(): string {
    return 'Hello World!';
  }
}
```

> **`@Injectable()` 是关键**：加上它，Nest 才会把这类纳入依赖注入容器。其他地方需要用 `AppService` 时，只需在构造函数声明，框架自动注入——不用 `new`、不用管单例。

## 1.8 动手：加一个新接口

在 `AppController` 里加一个返回问候语的接口：

```typescript
// app.controller.ts —— 新增 /greet 接口
import { Controller, Get, Query } from '@nestjs/common';
import { AppService } from './app.service';

@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get()
  getHello(): string {
    return this.appService.getHello();
  }

  // GET /greet?name=蜜璃
  @Get('greet')
  greet(@Query('name') name?: string): string {
    return this.appService.greet(name);
  }
}
```

```typescript
// app.service.ts —— 新增 greet 方法
import { Injectable } from '@nestjs/common';

@Injectable()
export class AppService {
  getHello(): string {
    return 'Hello World!';
  }

  greet(name?: string): string {
    // 有 name 就打招呼，没有就用默认值
    return `你好，${name ?? '陌生人'}！`;
  }
}
```

保存后（`start:dev` 会自动重启），访问：

- `http://localhost:3000/greet` → `你好，陌生人！`
- `http://localhost:3000/greet?name=蜜璃` → `你好，蜜璃！`

对照 Express 实现同样的接口，你需要手动 `app.get('/greet', ...)` 并自己解析 `req.query.name`。NestJS 用 `@Query('name')` 装饰器一步到位，且类型安全。

## 常见陷阱与最佳实践

- **忘记全局安装 CLI**：`nest new` 命令找不到。可用 `npx @nestjs/cli new my-first-nest` 免全局安装临时使用。
- **混用 CommonJS 与 ESM**：Nest 默认 CommonJS（`require`/`module.exports`）。不要在 `.ts` 里直接用 `import.meta` 或顶层 `await`，除非特意配置 ESM。
- **在控制器里写业务逻辑**：从 Express 迁移来的同学容易把数据库查询、复杂逻辑塞进控制器方法。**控制器只做请求/响应编排，业务放 Service**，这是 Nest 的核心约定。
- **手动 new 服务**：写了 `const service = new AppService()` 就绕过了 DI，失去单例和可测试性。**始终通过构造函数注入**。
- **改完代码没生效**：确认是用 `start:dev`（带 watch）而非 `start`（无监听）。手动重启容易忘。
- **端口号写死**：生产环境端口由平台分配。后续第 12 章会用 `@nestjs/config` 统一管理配置。

## 速查表

```
任务                         命令
──────────────────────────────────────────────────────
安装脚手架                   npm i -g @nestjs/cli
创建项目                     nest new <项目名>
开发模式启动（热重载）       npm run start:dev
生产构建                     npm run build
生产运行                     npm run start:prod
生成控制器                   nest g co users
生成服务                     nest g s users
生成模块                     nest g mo users
生成完整 CRUD 资源           nest g resource users
运行单元测试                 npm run test
运行 E2E 测试                npm run test:e2e
```

## 小结

- NestJS 是基于 Express（或 Fastify）封装的工程化框架，核心增量是**装饰器 + 依赖注入 + 模块化**。
- Express 是「执行动作」（`app.get`），NestJS 是「声明事实」（`@Get`），框架启动时扫描装配。
- 四个核心文件闭环：`main.ts`（入口）→ `app.module.ts`（装配）→ `app.controller.ts`（路由）→ `app.service.ts`（逻辑）。
- `@Injectable()` 标记可注入服务，`@Module()` 注册清单，构造函数声明依赖——三者构成 DI 的最小闭环。
- 从 Express 迁移的最大心智转变：**别再手动 `new` 和手动挂路由，交给框架装配**。

下一章我们深入路由系统，从[控制器与路由](02-控制器与路由.md)开始，看看 `@Get`、`@Post`、`@Param`、`@Body` 等装饰器的完整用法。
