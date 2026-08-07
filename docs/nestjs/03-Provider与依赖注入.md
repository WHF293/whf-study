# 第 3 章：Provider 与依赖注入

## 本章概述

> 别再 `new` 了。本章讲清 NestJS 依赖注入容器如何替你管理服务的创建、复用与依赖关系，对照 Express 里「手动 new + 模块内单例」的人肉模式。

在 Express 项目里，服务对象的创建和传递是开发者的责任：你在 `services/user.service.js` 里 `class UserService {}`，然后在路由文件里 `const userService = new UserService()`，再手动传给控制器。模块一多，依赖关系就成一团乱麻——A 依赖 B，B 依赖 C，构造顺序搞错就报错。NestJS 的**依赖注入（DI）容器**接管了这件事：你只声明「我需要 UserService」，框架自动找到（或创建）实例并塞进构造函数。本章拆解 DI 的全部用法。

## 1.1 什么是 IoC 与 DI：为什么要它

**IoC（Inversion of Control，控制反转）** 是一种设计原则：把对象的创建和依赖关系的管理权从代码内部「反转」给外部容器。**DI（Dependency Injection，依赖注入）** 是实现 IoC 的具体手段——由容器在运行时把依赖「注入」到需要它的对象里。

先看 Express 的痛点：

```javascript
// Express：依赖关系靠人肉维护，构造顺序错了就崩
const db = new Database();          // 必须先建
const cache = new Cache();          // 必须先建
const userRepo = new UserRepository(db, cache); // 依赖 db 和 cache
const emailService = new EmailService();        // 独立
const userService = new UserService(userRepo, emailService); // 依赖上面全部

// 路由里手动传入
router.post('/users', (req, res) => {
  userService.create(req.body);
});
```

这段代码的致命问题：**构造顺序是隐式知识**。一旦 `UserRepository` 改成依赖 `Logger`，你得到处改构造调用。单例也要自己保证（否则每个文件 `new` 一份，状态不共享）。

NestJS 用 DI 容器解决：

```typescript
// NestJS：只声明依赖，不负责创建
@Injectable()
export class UserService {
  // 构造函数声明：我需要 UserRepository 和 EmailService
  // 框架自动找到（或创建）实例并注入
  constructor(
    private readonly userRepo: UserRepository,
    private readonly emailService: EmailService,
  ) {}
}
```

> **对照理解**：Express 是「我主动 new 依赖」（拉模式）；NestJS 是「框架把依赖推给我」（推模式）。主动权反转了，所以叫「控制反转」。

## 1.2 @Injectable() 装饰器

`@Injectable()` 是进入 DI 容器的门票。它标记一个类「可被注入」，Nest 启动时会扫描带这个装饰器的类，纳入容器管理。

```typescript
// user.service.ts
import { Injectable } from '@nestjs/common';

@Injectable() // 标记为可注入，DI 容器会管理它的生命周期
export class UserService {
  private users: string[] = ['蜜璃', '炭治郎'];

  findAll(): string[] {
    return this.users;
  }

  create(name: string): string {
    this.users.push(name);
    return `用户 ${name} 已创建`;
  }
}
```

加了 `@Injectable()` 后，还需要在某个 `@Module()` 的 `providers` 数组里注册，容器才会真正认识它（模块详见第 4 章）：

```typescript
// user.module.ts
import { Module } from '@nestjs/common';
import { UserService } from './user.service';
import { UsersController } from './users.controller';

@Module({
  controllers: [UsersController],
  providers: [UserService], // 注册到这里，容器才会管理 UserService
})
export class UserModule {}
```

> **没注册会怎样**：报错 `Nest can't resolve dependencies of the UserService (...)`。框架找不到 provider，无法注入。这是初学者最常见的报错之一。

## 1.3 构造函数注入（推荐）vs 属性注入

NestJS 支持两种注入方式，**构造函数注入是默认且推荐的方式**。

```typescript
// 方式一：构造函数注入（推荐）
@Injectable()
export class UserService {
  // 通过构造函数参数声明依赖
  // private readonly 修饰符会自动创建同名属性，TS 语法糖
  constructor(
    private readonly userRepo: UserRepository,
    private readonly logger: Logger,
  ) {}

  findAll() {
    this.logger.log('查询用户'); // 直接用 this.userRepo / this.logger
    return this.userRepo.findAll();
  }
}
```

```typescript
// 方式二：属性注入（不推荐，仅特殊场景）
import { Injectable, Inject } from '@nestjs/common';

@Injectable()
export class UserService {
  // 用 @Inject 标注属性注入
  @Inject(UserRepository)
  private userRepo: UserRepository; // 属性没有 readonly，运行时才赋值

  findAll() {
    // 在构造函数里 userRepo 还没注入，不能用
    return this.userRepo.findAll(); // 这里才能用
  }
}
```

| 对比项 | 构造函数注入 | 属性注入 |
| :-- | :-- | :-- |
| 推荐度 | 推荐 | 不推荐 |
| 依赖可用时机 | 实例化完成即可用 | 构造函数执行时还是 undefined |
| 类型安全 | 强（readonly 强制） | 弱（属性可能未赋值） |
| 测试友好 | 直接传参 mock | 要手动 set 属性 |
| 适用场景 | 绝大多数业务 | 继承链很深、避免子类重复写构造函数 |

> **从 Express 迁移的提醒**：Express 里 `this.service = new Service()` 是属性赋值，迁移时别图方便用属性注入。Nest 的最佳实践就是构造函数注入，配合 `private readonly` 一行搞定。

## 1.4 Provider 的四种形式

`providers` 数组里每一项不一定是类，它可以是四种形式之一。理解这四种形式，才能灵活装配。

```typescript
// 方式一：useClass（默认，最常见）
@Module({
  providers: [
    // 简写：等价于 { provide: UserService, useClass: UserService }
    UserService,
  ],
})
export class UserModule {}

// 方式二：useValue（注入常量、mock、配置对象）
@Module({
  providers: [
    {
      provide: 'CONFIG',           // token：字符串标识
      useValue: {                  // 直接给的值
        apiUrl: 'https://api.test',
        timeout: 5000,
      },
    },
  ],
})
export class UserModule {}

// 方式三：useFactory（动态创建，可依赖其他 provider）
@Module({
  providers: [
    {
      provide: 'DB_CONNECTION',
      useFactory: (config: ConfigService) => {
        // 工厂函数，可注入其他 provider 作为参数
        return createDbConnection(config.get('DB_URL'));
      },
      inject: [ConfigService], // 声明工厂函数的依赖
    },
  ],
})
export class UserModule {}

// 方式四：useExisting（别名，复用已有 provider）
@Module({
  providers: [
    UserService,
    {
      provide: 'UserAlias',     // 用 UserAlias 这个名字
      useExisting: UserService, // 实际指向同一个 UserService 实例
    },
  ],
})
export class UserModule {}
```

四种形式对照：

| 形式 | 用途 | 典型场景 |
| :-- | :-- | :-- |
| `useClass` | 注入一个类的单例 | 绝大多数业务 Service |
| `useValue` | 注入一个固定值 | 配置对象、mock 数据、常量 |
| `useFactory` | 动态创建，可依赖其他 provider | 数据库连接、第三方 SDK 初始化 |
| `useExisting` | 给已有 provider 起别名 | 接口抽象 + 具体实现切换 |

> **对照 Express**：Express 里这些全靠 `module.exports = xxx` 手动导出，没有统一注册表。NestJS 的 `providers` 数组就是依赖清单，一目了然。

## 1.5 自定义 token 与 @Inject(token)

当 provider 的 `provide` 不是类而是字符串/符号时（如上面的 `'CONFIG'`），注入时要用 `@Inject(token)` 显式指定。

```typescript
// user.service.ts
import { Inject, Injectable } from '@nestjs/common';

@Injectable()
export class UserService {
  // 字符串 token 必须用 @Inject 显式指定
  constructor(
    @Inject('CONFIG') private readonly config: { apiUrl: string; timeout: number },
  ) {}

  getUrl() {
    return this.config.apiUrl; // 拿到 useValue 注入的值
  }
}
```

> **何时用字符串 token**：注入非类的东西（配置、字符串、第三方对象）时。注入类时**不要用字符串 token**，直接用类引用，让 TS 自动推断类型，更安全。

更规范的做法是用**抽象类**作为 token：

```typescript
// 抽象类作为 token（NestJS 官方推荐，比 interface 强，因为编译后仍存在）
export abstract class LoggerService {
  abstract log(msg: string): void;
}

// 具体实现
@Injectable()
export class ConsoleLogger implements LoggerService {
  log(msg: string) {
    console.log(msg);
  }
}

// 注册时绑定
@Module({
  providers: [
    {
      provide: LoggerService,  // token 是抽象类
      useClass: ConsoleLogger, // 实际用 ConsoleLogger
    },
  ],
})
export class AppModule {}
```

这样切换实现只改 `useClass` 一处，调用方无感知。

> **为什么不用 interface**：`interface` 是 TS 编译期概念，编译后不存在，运行时无法作为 token。抽象类 `abstract class` 编译后仍保留，可以当 token。

## 1.6 作用域：DEFAULT / REQUEST / TRANSIENT

NestJS 默认所有 provider 都是**单例**（整个应用生命周期一个实例）。需要时可以用 `@Scope()` 改变作用域。

```typescript
import { Injectable, Scope } from '@nestjs/common';

// 作用域一：DEFAULT（默认，单例）
@Injectable() // 等价于 @Injectable({ scope: Scope.DEFAULT })
export class SingletonService {
  // 整个应用只有一个实例，所有注入方共享
}

// 作用域二：REQUEST（每个请求一个实例）
@Injectable({ scope: Scope.REQUEST })
export class RequestScopedService {
  // 每个HTTP请求创建一个新实例，请求结束销毁
  // 适合存当前请求的用户身份、追踪 ID
}

// 作用域三：TRANSIENT（每次注入都新建）
@Injectable({ scope: Scope.TRANSIENT })
export class TransientService {
  // 每个注入点都拿到独立实例，互不影响
}
```

三种作用域对比：

| 作用域 | 实例数量 | 性能 | 适用场景 |
| :-- | :-- | :-- | :-- |
| `DEFAULT` | 应用级单例 | 最优 | 绝大多数无状态 Service |
| `REQUEST` | 每请求一个 | 有开销（每次构造） | 请求上下文：当前用户、追踪 ID |
| `TRANSIENT` | 每注入一个 | 最差 | 完全独立、不可共享的状态机 |

> **强烈警告**：REQUEST 作用域会拖慢整个依赖链——一旦某个 provider 是 REQUEST 作用域，**注入它的所有 provider 也会变成 REQUEST 作用域**（因为单例不能持有请求级实例的引用）。无充分理由不要用。

Express 里没有作用域概念，单例全靠 `module.exports = new Service()` 这种模式手动保证，请求级状态则塞进 `req` 对象传递。

## 1.7 循环依赖与 forwardRef()

A 依赖 B，B 又依赖 A，这就是循环依赖。NestJS 容器初始化时会卡住——先建谁都不行。

```typescript
// 错误示例：循环依赖，容器无法解析
@Injectable()
export class UserService {
  constructor(private readonly postService: PostService) {} // 依赖 PostService
}

@Injectable()
export class PostService {
  constructor(private readonly userService: UserService) {} // 又依赖 UserService
}
```

解法是 `forwardRef()`：延迟解析依赖，两边都要用。

```typescript
// users.service.ts
import { Injectable, forwardRef, Inject } from '@nestjs/common';

@Injectable()
export class UserService {
  constructor(
    // 用 forwardRef 延迟解析 PostService
    @Inject(forwardRef(() => PostService))
    private readonly postService: PostService,
  ) {}
}

// posts.service.ts
import { Injectable, forwardRef, Inject } from '@nestjs/common';

@Injectable()
export class PostService {
  constructor(
    // 另一侧也必须用 forwardRef
    @Inject(forwardRef(() => UserService))
    private readonly userService: UserService,
  ) {}
}
```

模块层面如果有循环引用，`imports` 也要用 `forwardRef`：

```typescript
@Module({
  imports: [forwardRef(() => PostModule)], // 延迟导入
})
export class UserModule {}
```

> **最佳实践：先重构，再用 forwardRef**。循环依赖通常是设计问题——考虑把公共逻辑抽到第三个 Service，让 A 和 B 都依赖它，而不是互相依赖。`forwardRef` 是逃生通道，不是常规手段。Express 里这种问题更隐蔽：因为依赖关系靠人肉维护，循环引用往往运行时才报 `Maximum call stack exceeded`，调试更痛苦。

## 常见陷阱与最佳实践

- **忘记在 `providers` 数组注册**：`@Injectable()` 加了但没注册，运行时报 `Nest can't resolve dependencies`。每个新 Service 都要进对应 Module 的 `providers`。
- **手动 `new` Service**：从 Express 迁来的肌肉记忆。一旦 `new`，就绕过了 DI，单例、mock、作用域全部失效。**始终通过构造函数注入**。
- **滥用 REQUEST 作用域**：以为「每请求一个实例」很酷，实则拖慢整条依赖链。除非真的需要存请求级状态，否则保持 DEFAULT。
- **用 `interface` 作 provider token**：`interface` 编译后不存在，运行时无法作为 token。要用抽象类（`abstract class`）或字符串。
- **属性注入图省事**：迁移时图省事用 `@Inject` 属性注入，丢失了构造函数注入的类型安全和测试便利。坚持构造函数注入 + `private readonly`。
- **循环依赖滥用 `forwardRef`**：见到循环就 `forwardRef`，掩盖设计问题。优先重构出第三方 Service 解耦。
- **`useFactory` 忘了写 `inject`**：工厂函数用了依赖却不声明 `inject`，运行时拿到 `undefined`。`inject` 数组里的顺序要和工厂函数参数顺序一致。

## 速查表

```
任务                         写法
──────────────────────────────────────────────────────────
标记类可注入                 @Injectable()
构造函数注入（推荐）         constructor(private svc: Service)
属性注入（不推荐）           @Inject(Service) private svc: Service
简写注册 provider            providers: [UserService]
useClass 形式                { provide: UserService, useClass: UserService }
useValue 形式                { provide: 'CONFIG', useValue: {...} }
useFactory 形式              { provide: 'X', useFactory: (d) => ..., inject: [D] }
useExisting 别名             { provide: 'Alias', useExisting: Real }
注入字符串 token             @Inject('CONFIG') config: T
请求级作用域                 @Injectable({ scope: Scope.REQUEST })
瞬时作用域                   @Injectable({ scope: Scope.TRANSIENT })
解决循环依赖                 @Inject(forwardRef(() => B))
模块循环引用                 imports: [forwardRef(() => BModule)]
```

## 小结

- IoC 是原则（控制权交给容器），DI 是手段（容器注入依赖）。NestJS 用 DI 容器替你管理 Service 的创建、复用和依赖关系，告别 Express 的人肉 `new`。
- `@Injectable()` 是进入容器的门票，配合 `@Module` 的 `providers` 注册生效；构造函数注入是默认推荐方式，配合 `private readonly` 一行声明依赖。
- Provider 四种形式覆盖所有装配需求：`useClass`（类）、`useValue`（常量）、`useFactory`（动态创建）、`useExisting`（别名）。
- 作用域默认是 DEFAULT 单例，REQUEST/TRANSIENT 有性能开销，慎用；循环依赖用 `forwardRef` 解，但优先重构。
- 字符串/符号 token 注入用 `@Inject(token)`；类 token 直接构造函数声明，让 TS 自动推断类型。

下一章我们把控制器和服务组织成模块，看看 [模块 Module](04-模块Module.md) 如何装配整个应用。
