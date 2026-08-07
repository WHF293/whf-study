# 第 17 章：测试 Testing

## 本章概述

> 没被测试覆盖的代码，迟早会被一次「小小的改动」击穿。

在 Express 里写测试，你多半是 `jest` + `supertest` 直接上：手动 `new Service(dependency)`、手动构造 mock 对象、手动 `app.listen` 后发请求。能用，但 mock 依赖全靠手工接线，一旦服务依赖变多就痛苦。NestJS 因为有依赖注入容器，测试时可以用 `Test.createTestingModule()` 一行 `overrideProvider()` 替换任意依赖，让单元测试和 E2E 测试都变得极其规整。本章对照 Express，拆解 NestJS 的三层测试体系。

## 1.1 测试分层

NestJS 把测试分成三层，各司其职：

| 层级 | 测什么 | 是否起框架 | 是否走 HTTP | Express 对应 |
| :-- | :-- | :-- | :-- | :-- |
| 单元测试 | 纯逻辑（Service / 工具类） | 否 | 否 | jest 测函数 |
| 集成测试 | 模块协作（Controller + Service） | 是（TestingModule） | 否 | jest + 手动接线 |
| E2E 测试 | 整个应用对外接口 | 是（完整 app） | 是（supertest） | jest + supertest |

> **对照理解**：Express 项目里这三层界限很模糊，因为没框架帮你隔离。NestJS 用 `TestingModule` 把「起不起框架」「替不替依赖」做成可配置项，分层天然清晰。

## 1.2 Jest 基础回顾

NestJS 默认用 Jest（也可换 Vitest）。核心 API 极简：

```typescript
// 示例：纯函数的 Jest 测试，无任何 Nest 依赖
// src/math.util.spec.ts
import { add } from './math.util';

describe('add 函数', () => {
  // beforeEach 在每个 it 之前执行，用于重置状态
  beforeEach(() => {
    // 这里可以重置 mock 调用记录等
    jest.clearAllMocks();
  });

  it('应该返回两数之和', () => {
    expect(add(1, 2)).toBe(3);
  });

  it('应该处理负数', () => {
    expect(add(-1, -2)).toBe(-3);
  });
});
```

四个核心 API：

| API | 作用 | Express 测试中同样用 |
| :-- | :-- | :-- |
| `describe` | 分组，把相关用例归到一起 | 是 |
| `it` / `test` | 一个测试用例 | 是 |
| `expect` | 断言，`toBe`/`toEqual`/`toHaveBeenCalled` 等 | 是 |
| `beforeEach` / `afterEach` | 每个用例前后的钩子 | 是 |

## 1.3 单元测试：测 Service

这是最纯粹的测试，只测业务逻辑，依赖全部 mock 掉。假设有一个 `UserService`，它依赖一个 `DatabaseService`：

```typescript
// src/users/user.service.ts
import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';

@Injectable()
export class UserService {
  // 构造函数注入 DatabaseService，测试时要替换它
  constructor(private readonly db: DatabaseService) {}

  async findUser(id: number) {
    // 调用依赖的方法
    const user = await this.db.findById(id);
    if (!user) {
      throw new Error('用户不存在');
    }
    return { ...user, label: `用户#${user.id}` };
  }
}
```

用 Nest 的 `Test.createTestingModule()` 来测：

```typescript
// src/users/user.service.spec.ts
import { Test } from '@nestjs/testing';
import { UserService } from './user.service';
import { DatabaseService } from '../database/database.service';

describe('UserService', () => {
  let service: UserService;
  // 用一个对象作为 mock，方法都是 jest.fn()
  const mockDb = {
    findById: jest.fn(),
  };

  beforeEach(async () => {
    // 创建测试模块：声明真正要测的 provider，并替换它的依赖
    const moduleRef = await Test.createTestingModule({
      providers: [
        UserService, // 真实的 UserService
        // 把 DatabaseService 替换成 mockDb
        { provide: DatabaseService, useValue: mockDb },
      ],
    }).compile();

    // 从容器里取出真实的 UserService（其依赖已被替换）
    service = moduleRef.get<UserService>(UserService);
  });

  afterEach(() => {
    jest.clearAllMocks(); // 每个用例后清掉调用记录
  });

  it('应该返回带 label 的用户', async () => {
    // 安排：让 mock 的 findById 返回一个假用户
    mockDb.findById.mockResolvedValue({ id: 1, name: '蜜璃' });

    // 执行
    const result = await service.findUser(1);

    // 断言：返回值被加工过
    expect(result).toEqual({ id: 1, name: '蜜璃', label: '用户#1' });
    // 断言：依赖方法被以正确参数调用
    expect(mockDb.findById).toHaveBeenCalledWith(1);
  });

  it('用户不存在时应该抛错', async () => {
    mockDb.findById.mockResolvedValue(null); // 模拟查不到

    await expect(service.findUser(999)).rejects.toThrow('用户不存在');
  });
});
```

对照 Express 风格的写法：

```typescript
// Express 风格：手动 new，手动塞 mock，没有框架帮忙
const mockDb = { findById: jest.fn() };
const service = new UserService(mockDb as any); // 用 as any 绕过类型

it('应该返回用户', async () => {
  mockDb.findById.mockResolvedValue({ id: 1, name: '蜜璃' });
  const result = await service.findUser(1);
  expect(result.label).toBe('用户#1');
});
```

> **差异核心**：Express 测试里你得手动 `new UserService(mockDb)`，依赖多了就一长串构造参数；NestJS 的 `Test.createTestingModule()` 走 DI 容器，声明一次替换，容器自动接线，依赖再多也是 `overrideProvider` 一行。

## 1.4 mock 依赖的两种方式

`overrideProvider` 支持两种替换形式：

```typescript
// 方式一：useValue，直接给一个现成对象
const moduleRef = await Test.createTestingModule({
  providers: [UserService, DatabaseService],
})
  .overrideProvider(DatabaseService)
  .useValue({ findById: jest.fn().mockResolvedValue({ id: 1 }) })
  .compile();

// 方式二：useFactory，工厂函数，适合需要动态生成 mock 的场景
const moduleRef = await Test.createTestingModule({
  providers: [UserService, DatabaseService],
})
  .overrideProvider(DatabaseService)
  .useFactory({
    // 工厂可以有自己的依赖
    inject: [/* 其他 token */],
    // 返回 mock 对象
    provide: DatabaseService,
    useFactory: () => ({
      findById: jest.fn().mockResolvedValue({ id: 1 }),
    }),
  })
  .compile();
```

| 方式 | 适用场景 | Express 类比 |
| :-- | :-- | :-- |
| `useValue` | mock 行为固定、简单 | `const dep = { fn: jest.fn() }` |
| `useClass` | mock 是一个完整类实现 | `class FakeDep implements Dep {}` |
| `useFactory` | mock 需依据其他依赖动态构造 | 工厂函数手动造对象 |

## 1.5 单元测试：测 Controller

Controller 的测试思路一样：mock 掉它依赖的 Service，只验证「路由是否调用了 Service、返回是否正确」。

```typescript
// src/users/user.controller.ts
import { Controller, Get, Param } from '@nestjs/common';
import { UserService } from './user.service';

@Controller('users')
export class UserController {
  constructor(private readonly users: UserService) {}

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.users.findUser(Number(id));
  }
}
```

```typescript
// src/users/user.controller.spec.ts
import { Test } from '@nestjs/testing';
import { UserController } from './user.controller';
import { UserService } from './user.service';

describe('UserController', () => {
  let controller: UserController;
  // mock 掉整个 UserService
  const mockUserService = {
    findUser: jest.fn(),
  };

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [UserController],
      providers: [{ provide: UserService, useValue: mockUserService }],
    }).compile();

    controller = moduleRef.get<UserController>(UserController);
  });

  afterEach(() => jest.clearAllMocks());

  it('GET /users/:id 应该委托给 service.findUser', async () => {
    mockUserService.findUser.mockResolvedValue({ id: 1, name: '蜜璃' });

    const result = await controller.findOne('1');

    expect(mockUserService.findUser).toHaveBeenCalledWith(1);
    expect(result).toEqual({ id: 1, name: '蜜璃' });
  });
});
```

> **测行为不测实现**：这里只断言「service 被以参数 `1` 调用」和「返回值正确」，不关心 Controller 内部怎么转换。Service 的具体逻辑由 Service 自己的测试覆盖。

## 1.6 E2E 测试：HTTP 端到端

E2E 测试起一个完整的 Nest 应用，用 supertest 发真实 HTTP 请求。这是最接近用户行为的测试。

```typescript
// test/user.e2e-spec.ts
import { Test, INestApplication } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import * as request from 'supertest';

describe('UserController (E2E)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    // 用真实的 AppModule 起一个完整应用
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init(); // 初始化应用，注入所有依赖
  });

  afterAll(async () => {
    await app.close(); // 测试结束清理资源
  });

  it('GET /users/1 应返回 200 和用户对象', async () => {
    // supertest 发请求，不真正监听端口
    const response = await request(app.getHttpServer()).get('/users/1');

    expect(response.status).toBe(200);
    expect(response.body).toHaveProperty('id');
  });

  it('GET /users/不存在 应返回错误', async () => {
    const response = await request(app.getHttpServer()).get('/users/99999');

    // 假设抛错被全局过滤器转成 404 或 500
    expect(response.status).toBeGreaterThanOrEqual(400);
  });
});
```

E2E 测试里仍可 mock 依赖（比如把数据库换成内存实现）：

```typescript
// E2E 中也可以 overrideProvider，但只替换跨模块边界的重依赖
const moduleRef = await Test.createTestingModule({
  imports: [AppModule],
})
  .overrideProvider(DatabaseService)
  .useValue({ findById: jest.fn().mockResolvedValue({ id: 1, name: '蜜璃' }) })
  .compile();
```

对照 Express 的 E2E：

```typescript
// Express E2E：自己起 app，手动 listen，再 supertest
import app from '../src/app';
import * as request from 'supertest';

it('GET /users/1', async () => {
  const res = await request(app).get('/users/1');
  expect(res.status).toBe(200);
});
```

> **关键差异**：Express 里要 mock 数据库连接很麻烦（往往要改 `app.js` 暴露工厂函数）；NestJS 的 `overrideProvider` 在 E2E 里同样一行生效，因为整个应用都建立在 DI 容器之上。

## 1.7 测试覆盖率

Nest 自带 `package.json` 脚本，加 `--coverage` 即可统计：

```bash
# 运行单元测试并生成覆盖率报告
npm run test:cov

# 配置（package.json 中默认已有）
# "test:cov": "jest --coverage"
```

执行后会在 `coverage/` 目录生成 HTML 报告，浏览器打开 `coverage/lcov-report/index.html` 可看每个文件覆盖率：

| 指标 | 含义 | 建议阈值 |
| :-- | :-- | :-- |
| `Stmts` | 语句覆盖 | ≥ 80% |
| `Branch` | 分支覆盖（if/else） | ≥ 70% |
| `Funcs` | 函数覆盖 | ≥ 80% |
| `Lines` | 行覆盖 | ≥ 80% |

在 `package.json` 的 jest 配置里可强制阈值：

```json
{
  "jest": {
    "coverageThreshold": {
      "global": {
        "statements": 80,
        "branches": 70,
        "functions": 80,
        "lines": 80
      }
    }
  }
}
```

低于阈值时 `npm run test:cov` 会以非零码退出，CI 上可直接拦住不合格的提交。

## 常见陷阱与最佳实践

- **测实现而非测行为**：断言里写满「私有变量值」「内部调用顺序」，一旦重构就全红。**只断言公开契约**：输入和输出。
- **测试间共享状态**：A 用例改了 mock 的返回值，B 用例莫名失败。**每个 `it` 前用 `beforeEach` 重置 mock**（`jest.clearAllMocks()`）。
- **E2E 里用真实数据库**：E2E 应连测试库或内存库，**绝不用生产库**。Prisma 可用单独的 `DATABASE_URL` 指向测试实例。
- **mock 返回 undefined 不报错**：`jest.fn()` 默认返回 `undefined`，TypeScript 不一定提示。**养成 `mockResolvedValue` 显式设返回值的习惯**。
- **忘了 `app.init()` 或 `app.close()`**：E2E 不 `init()` 时 supertest 拿不到可用实例；不 `close()` 会泄漏连接，导致 jest 进程不退出。**用 `beforeAll`/`afterAll` 配对管理**。
- **在 Controller 测试里测 Service 逻辑**：职责混淆。Controller 测试只验证「转发是否正确」，Service 逻辑交给 Service 的测试。

## 速查表

```
任务                                   写法
──────────────────────────────────────────────────────────────────
创建测试模块                           Test.createTestingModule({...}).compile()
替换依赖（值）                         .overrideProvider(X).useValue(obj)
替换依赖（工厂）                       .overrideProvider(X).useFactory({...})
取真实实例                             moduleRef.get<SomeService>(SomeService)
起完整应用（E2E）                      moduleRef.createNestApplication(); await app.init()
发 HTTP 请求（E2E）                    request(app.getHttpServer()).get('/x')
mock 异步返回                          jest.fn().mockResolvedValue(data)
断言被调用                              expect(fn).toHaveBeenCalledWith(args)
断言抛错                                await expect(p).rejects.toThrow(msg)
运行单元测试                            npm run test
运行 E2E 测试                           npm run test:e2e
覆盖率                                  npm run test:cov
监视模式                                npm run test:watch
```

## 小结

- NestJS 测试分三层：**单元测试**测纯逻辑、**集成测试**测模块协作、**E2E 测试**测 HTTP 端到端。
- `Test.createTestingModule()` 是测试入口，配合 `overrideProvider()` 一行替换任意依赖，这是 DI 容器带来的最大红利。
- 测 Service：mock 掉它的依赖，验证业务逻辑；测 Controller：mock 掉 Service，验证转发正确。
- E2E 用 `createNestApplication()` + `app.init()` 起完整应用，supertest 发请求，仍可 `overrideProvider`。
- 用 `--coverage` 配 `coverageThreshold` 在 CI 上守住质量底线。

下一章把应用推向生产，看 [部署与生产实践](18-部署与生产实践.md)。
