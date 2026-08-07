# 第 22 章：GraphQL 集成（系列最终章）

## 本章概述

> 给客户端一支笔，让它自己画需要的字段。

REST 的痛点是「端点固定、返回固定」：要查用户的基本信息得调 `/users/:id`，要带上文章又得调 `/users/:id/posts`，来回多次。GraphQL 用**单一端点 + 按需查询字段**解决这个痛点，客户端声明要什么、服务端返回什么。Express 生态里你用 `apollo-server-express` 手写 resolver；NestJS 把 resolver 也纳入 DI 和装饰器体系，复用前面学过的 Service、DTO、守卫、管道。本章对照 Apollo Server，讲清 Code-first 建模、Resolver、DataLoader 与 Subscription，并为整个系列收尾。

## 1.1 GraphQL vs REST：心智转换

REST 是「资源 + 动词」的多端点模型；GraphQL 是「单一端点 + 查询语言」的模型。

| 维度 | REST | GraphQL |
| :-- | :-- | :-- |
| 端点 | 每个资源一个 URL | 单一 `/graphql` |
| 请求 | HTTP 方法 + 路径 | 查询语句（Query/Mutation） |
| 返回 | 服务端决定字段 | 客户端声明字段 |
| 过度获取 | 常见（拉了用不上的字段） | 几乎没有 |
| 不足获取 | 常见（要再调一次） | 一次查询可嵌套关联 |
| 版本 | `/v1` `/v2` | schema 演进，废弃字段而非版本 |
| 缓存 | HTTP 缓存友好 | 需客户端缓存（如 Apollo Client） |

```graphql
# REST：要拿用户和他的文章，至少两次请求
# GET /users/1
# GET /users/1/posts

# GraphQL：一次查询搞定，且只取需要的字段
query {
  user(id: 1) {
    name
    email
    posts {
      title
    }
  }
}
```

> **对照理解**：REST 像菜单点菜（每道菜一个端点），GraphQL 像自助餐（一个端点自己挑）。两者不互斥，Nest 允许同一应用同时提供 REST 和 GraphQL。

## 1.2 安装与初始化

```bash
npm i @nestjs/graphql @nestjs/apollo @apollo/server graphql
```

在 `app.module.ts` 初始化 GraphQL 模块：

```typescript
// app.module.ts -- 初始化 GraphQL
import { Module } from '@nestjs/common';
import { GraphQLModule } from '@nestjs/graphql';
import { ApolloDriver, ApolloDriverConfig } from '@nestjs/apollo';
import { join } from 'path';
import { AppResolver } from './app.resolver';

@Module({
  imports: [
    // forRoot 配置 GraphQL 全局选项
    GraphQLModule.forRoot<ApolloDriverConfig>({
      driver: ApolloDriver,
      // autoSchemaFile：从代码自动生成 schema 文件
      // 不需要手写 .graphql 文件，框架扫描 @ObjectType 等装饰器生成
      autoSchemaFile: join(process.cwd(), 'src/schema.gql'),
      // 开发环境启用 Playground 调试界面
      playground: true,
      debug: true,
    }),
  ],
  providers: [AppResolver],
})
export class AppModule {}
```

启动后访问 `http://localhost:3000/graphql`，会看到 Apollo Sandbox / Playground 调试界面。

对照 Express + apollo-server-express：

```javascript
// Express：手动整合 Apollo Server 与 Express
const { ApolloServer } = require('@apollo/server');
const { expressMiddleware } = require('@apollo/server/express4');
const express = require('express');

const app = express();
const server = new ApolloServer({ typeDefs, resolvers });
await server.start();
app.use('/graphql', expressMiddleware(server));
app.listen(3000);
```

> **差异**：Express 要手写 `typeDefs`（schema 字符串）和 `resolvers` 对象，两套东西容易脱节。Nest 推荐 Code-first，schema 从代码生成，类型和实现永远一致。

## 1.3 Code-first vs Schema-first

Nest 支持两种风格：

| 风格 | 写法 | 优劣 |
| :-- | :-- | :-- |
| Schema-first | 先写 `.graphql` 文件，再用代码生成 TS 类型 | schema 是契约，但代码要跟着 schema 跑生成步骤 |
| Code-first | 先写 TS 类和装饰器，框架自动生成 schema | 类型单一来源，IDE 提示好，**Nest 官方推荐** |

本系列全部用 Code-first。配置 `autoSchemaFile` 即启用 Code-first，框架启动时扫描装饰器生成 `schema.gql`。

## 1.4 定义对象类型：@ObjectType

对象类型是 GraphQL 的「返回模型」，对应数据结构：

```typescript
// models/user.model.ts -- 用户对象类型
import { ObjectType, Field, Int } from '@nestjs/graphql';
import { Post } from './post.model';

@ObjectType() // 标记为 GraphQL 对象类型
export class User {
  @Field(() => Int) // 显式指定类型，TS 的 number 在 GraphQL 里默认 Float
  id: number;

  @Field() // 字符串可省略类型参数，自动从 TS 推断
  name: string;

  @Field()
  email: string;

  @Field(() => [Post], { nullable: true }) // 数组用 () => [Type]
  posts?: Post[]; // 用户的关联文章，可空
}
```

```typescript
// models/post.model.ts
import { ObjectType, Field, Int } from '@nestjs/graphql';

@ObjectType()
export class Post {
  @Field(() => Int)
  id: number;

  @Field()
  title: string;

  @Field({ nullable: true }) // 可空字段用 { nullable: true }
  content?: string;
}
```

> **对照理解**：Express+Apollo 里你要先写 `type User { id: Int! name: String! ... }` 的 schema 字符串，再写对应的 TS 接口，两份。Nest 一份装饰器类搞定，schema 自动生成。

## 1.5 Resolver：查询与变更

Resolver 是 GraphQL 的「控制器」，对应 REST 的 Controller：

```typescript
// user.resolver.ts -- 用户解析器
import { Resolver, Query, Mutation, Args, Int, ResolveField } from '@nestjs/graphql';
import { UserService } from './user.service';
import { PostService } from './post.service';
import { User } from './models/user.model';
import { Post } from './models/post.model';
import { CreateUserInput } from './dto/create-user.input';

@Resolver(() => User) // 声明这个 resolver 处理 User 类型
export class UserResolver {
  constructor(
    private readonly userService: UserService, // 直接注入 Service
    private readonly postService: PostService,
  ) {}

  // @Query 对应 GraphQL query，读操作
  @Query(() => User, { nullable: true })
  async user(@Args('id', () => Int) id: number): Promise<User | null> {
    return this.userService.findById(id);
  }

  @Query(() => [User])
  async users(): Promise<User[]> {
    return this.userService.findAll();
  }

  // @Mutation 对应 GraphQL mutation，写操作
  @Mutation(() => User)
  async createUser(@Args('input') input: CreateUserInput): Promise<User> {
    return this.userService.create(input);
  }

  // @ResolveField 处理 User 类型上的关联字段
  // 当查询 user { posts { title } } 时触发
  @ResolveField(() => [Post])
  async posts(@Parent() user: User): Promise<Post[]> {
    return this.postService.findByUserId(user.id);
  }
}
```

对照 Express + Apollo 的 resolver 写法：

```javascript
// Express+Apollo：resolver 是个对象，key 是类型名
const resolvers = {
  Query: {
    user: (_, { id }) => userService.findById(id),
    users: () => userService.findAll(),
  },
  Mutation: {
    createUser: (_, { input }) => userService.create(input),
  },
  User: {
    posts: (user) => postService.findByUserId(user.id), // 关联字段
  },
};
// resolver 里手动调 service，service 实例要自己管或靠外部 DI
```

> **差异**：Apollo 的 resolver 是普通对象，service 实例要自己注入或全局单例；Nest 的 resolver 是 `@Injectable` 类，service 通过构造函数自动注入，和第 3 章的 DI 完全一致。

## 1.6 输入类型：复用第 11 章 DTO

Mutation 的入参用 `@InputType`，结构和第 11 章的 DTO 一致，可直接复用 `class-validator` 装饰器：

```typescript
// dto/create-user.input.ts -- 输入类型（可复用 HTTP 的 DTO）
import { InputType, Field } from '@nestjs/graphql';
import { IsEmail, IsString, MinLength } from 'class-validator';

@InputType() // 标记为 GraphQL 输入类型
export class CreateUserInput {
  @Field()
  @IsString()
  @MinLength(2, { message: '名字至少 2 个字符' })
  name: string;

  @Field()
  @IsEmail({}, { message: '邮箱格式不正确' })
  email: string;
}
```

在 `main.ts` 启用全局 `ValidationPipe`，GraphQL 和 REST 共用：

```typescript
// main.ts -- 全局 ValidationPipe，REST 和 GraphQL 都生效
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  // 全局管道，GraphQL 的 mutation 入参也会被校验
  app.useGlobalPipes(new ValidationPipe({ whitelist: true }));
  await app.listen(3000);
}
bootstrap();
```

> **关键**：DTO 在 REST 和 GraphQL 间是通用的。HTTP 接口用 `@Body()` 接收的 DTO，GraphQL 用 `@Args('input')` 接收的 `@InputType`，可以是同一个类（同时加 `@InputType` 和 class-validator 装饰器即可）。这是 Nest 把横切关注点统一化的体现。

## 1.7 N+1 问题与 DataLoader

`@ResolveField` 处理关联字段时，最常见的坑是 N+1：查 10 个用户再查各自的文章，会触发 1 + 10 次数据库查询。

```typescript
// 问题代码：N+1 查询
@ResolveField(() => [Post])
async posts(@Parent() user: User): Promise<Post[]> {
  // 每个 user 单独查一次，10 个用户就是 10 次查询
  return this.postService.findByUserId(user.id);
}
```

解决方案是 DataLoader：把单次请求内的多次查询合并成一次批量查询。

```bash
npm i dataloader
```

```typescript
// post.loader.ts -- DataLoader 批量查询
import * as DataLoader from 'dataloader';
import { PostService } from './post.service';

@Injectable()
export class PostLoader {
  constructor(private readonly postService: PostService) {}

  create() {
    // DataLoader 会把同一 tick 内的多个 load(userId) 合并
    return new DataLoader<number, any[]>(async (userIds: number[]) => {
      // 一次性查出所有用户的文章
      const posts = await this.postService.findByUserIds(userIds as number[]);
      // 按用户分组返回，顺序必须和 userIds 一致
      return userIds.map((id) => posts.filter((p) => p.userId === id));
    });
  }
}
```

```typescript
// user.resolver.ts -- 用 DataLoader 解决 N+1
@Resolver(() => User)
export class UserResolver {
  constructor(
    private readonly userService: UserService,
    private readonly postLoader: PostLoader,
  ) {}

  @ResolveField(() => [Post])
  async posts(@Parent() user: User): Promise<Post[]> {
    // 同一次 query 内的多个 user.posts 会被合并成一次批量查询
    const loader = this.postLoader.create();
    return loader.load(user.id);
  }
}
```

> **对照理解**：Express+Apollo 里解决 N+1 也是用 DataLoader，思路一致。Nest 的优势是 DataLoader 可以做成可注入的 Provider，与 Service、Resolver 同生命周期管理。

## 1.8 Subscription：基于 WebSocket 的实时数据

GraphQL 的 Subscription 用 WebSocket 实现服务器主动推送：

```bash
npm i graphql-ws ws
```

配置 `main.ts` 启用 WS：

```typescript
// main.ts -- 启用 GraphQL Subscription
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  // GraphQL 模块的 subscriptions 配置在 AppModule 里
  await app.listen(3000);
}
bootstrap();
```

```typescript
// app.module.ts -- 启用 subscription
import { GraphQLModule } from '@nestjs/graphql';
import { ApolloDriver, ApolloDriverConfig } from '@nestjs/apollo';

@Module({
  imports: [
    GraphQLModule.forRoot<ApolloDriverConfig>({
      driver: ApolloDriver,
      autoSchemaFile: join(process.cwd(), 'src/schema.gql'),
      // subscriptions 用 graphql-ws 协议
      subscriptions: {
        'graphql-ws': true,
      },
    }),
  ],
})
export class AppModule {}
```

在 resolver 里定义 subscription 并用 `PubSub` 推送事件：

```typescript
// post.resolver.ts -- 订阅新文章
import { Resolver, Mutation, Subscription, Args } from '@nestjs/graphql';
import { PubSub } from 'graphql-subscriptions';
import { Post } from './models/post.model';

// PubSub 是内存级事件总线，生产环境可换 Redis
const pubSub = new PubSub();

@Resolver(() => Post)
export class PostResolver {
  // Mutation 触发后推送事件
  @Mutation(() => Post)
  async createPost(@Args('title') title: string): Promise<Post> {
    const post = { id: Date.now(), title };
    // 推送名为 'postAdded' 的事件
    pubSub.publish('postAdded', { postAdded: post });
    return post;
  }

  // 客户端订阅 'postAdded'，有新文章时自动收到推送
  @Subscription(() => Post, {
    // 可选 filter，按参数过滤推送
    filter: (payload, variables) =>
      payload.postAdded.title.includes(variables.keyword),
  })
  postAdded(@Args('keyword') keyword: string) {
    // 返回 AsyncIterator，框架自动处理 WS 推送
    return pubSub.asyncIterator('postAdded');
  }
}
```

客户端订阅：

```graphql
subscription {
  postAdded(keyword: "Nest") {
    id
    title
  }
}
```

> **对照理解**：这和第 21 章的 WebSocket 思路一致，只是套了 GraphQL 的语法。生产环境 `PubSub` 要换成 `graphql-redis-subscriptions` 做跨实例广播。

## 1.9 调试：Apollo Sandbox

启动后访问 `http://localhost:3000/graphql`，会看到 Apollo Sandbox（或旧版 Playground）界面。可以直接写 query/mutation/subscription 调试，查看自动生成的 schema 文档。

```graphql
# 在 Sandbox 里测试
mutation {
  createUser(input: { name: "蜜璃", email: "mitsuri@example.com" }) {
    id
    name
  }
}

query {
  users {
    id
    name
    posts {
      title
    }
  }
}
```

> **小技巧**：开发时把 `autoSchemaFile` 指向 `src/schema.gql` 并加入 git，方便审查 schema 变更；生产环境可用 `autoSchemaFile: true` 直接生成到内存，不写文件。

## 常见陷阱与最佳实践

- **`@Field()` 不指定数组类型**：写 `@Field() posts: Post[]` 不会自动推断为数组类型，必须 `@Field(() => [Post])`。这是从 TS 类型推断的常见坑。
- **N+1 查询**：`@ResolveField` 里逐个查关联是最常见的性能陷阱。务必用 DataLoader 批量化，可用 `explain` 或日志观察 SQL 数量。
- **DTO 没加 `@InputType`**：复用 HTTP 的 DTO 时只加了 class-validator，GraphQL 不认。Mutation 入参对应的类必须加 `@InputType()`。
- **用 `HttpException` 抛 GraphQL 错误**：GraphQL 上下文里抛 `HttpException` 不会被正确序列化，应该用 `GraphQLError` 或抛普通 Error 由 Apollo 统一处理。
- **Subscription 单实例部署**：默认 `PubSub` 是内存级，多实例部署时 A 实例推送的事件 B 实例的客户端收不到。生产环境换 Redis-based PubSub。
- **schema 文件冲突**：`autoSchemaFile` 生成的文件如果手动改了，下次启动会被覆盖。这个文件是产物，不要手改。
- **过度使用 GraphQL**：GraphQL 不是 REST 的替代品，简单的 CRUD 用 REST 更直白、缓存更友好。GraphQL 适合「客户端字段需求多变、关联查询复杂」的场景。

## 速查表

```
任务                              说明
──────────────────────────────────────────────────────────────────────
初始化 GraphQL                    GraphQLModule.forRoot({ driver: ApolloDriver, autoSchemaFile })
定义对象类型                      @ObjectType() + @Field()
定义输入类型（复用 DTO）          @InputType() + @Field() + class-validator
查询（读）                        @Query(() => Type)
变更（写）                        @Mutation(() => Type)
关联字段                          @ResolveField(() => Type) + @Parent()
参数                              @Args('name', () => Type)
解决 N+1                          DataLoader 批量查询
订阅（实时推送）                  @Subscription(() => Type) + PubSub.publish/asyncIterator
调试界面                          访问 /graphql（Apollo Sandbox）
异常                              throw new GraphQLError('消息')
```

## 小结

- GraphQL 用单一端点 + 按需字段解决 REST 的过度获取与不足获取，Nest 用 `@nestjs/graphql` 把它纳入 DI 和装饰器体系。
- Code-first 是官方推荐：先写 `@ObjectType` / `@InputType` 类，框架自动生成 schema，类型单一来源。
- Resolver 是 GraphQL 版的控制器，`@Query` / `@Mutation` / `@ResolveField` 对应查询、变更、关联字段，Service 通过构造函数注入。
- DTO 在 REST 和 GraphQL 间通用，`ValidationPipe` 同时校验两端，体现横切关注点统一化。
- N+1 用 DataLoader 批量化，Subscription 用 PubSub + WebSocket 推送，多实例部署都要换 Redis 方案。

## 系列总结

至此，NestJS 学习笔记 22 章完整走完。回顾整条路径：

1. **基础核心篇（1-9 章）**：从项目搭建、控制器路由，到依赖注入、模块化，再到中间件、管道、守卫、拦截器、异常过滤器--这七层构成了 Nest 请求生命周期的固定链路：`请求 → 中间件 → 守卫 → 拦截器（前）→ 管道 → 控制器 → 拦截器（后）→ 异常过滤器 → 响应`。这是理解 NestJS 一切行为的基石。
2. **数据与配置篇（10-13 章）**：自定义装饰器与元数据、DTO 校验、配置管理、Prisma 数据库集成--把「请求-业务-数据」这条主链路打通，具备了生产级数据能力。
3. **工程化进阶篇（14-18 章）**：日志、认证授权、Swagger 文档、测试、部署--把单体应用从「能跑」推向「可维护、可观测、可上线」。
4. **生态扩展篇（19-22 章）**：定时任务与消息队列、微服务、WebSocket、GraphQL--打开 Nest 之外的通信范式，理解框架如何把不同传输层统一在装饰器与 DI 之下。

NestJS 的核心心智可以收敛为四个词：

- **声明式**：用装饰器描述「事实」（`@Get`、`@MessagePattern`、`@SubscribeMessage`、`@Query`），框架启动时扫描装配，而非命令式注册。
- **依赖注入**：所有 Service、Gateway、Resolver、Loader 都是 `@Injectable`，构造函数声明依赖，容器管理生命周期，杜绝手动 `new`。
- **模块化**：`@Module` 是装配清单，把控制器、Provider、导入导出组织成可复用的边界，大型应用的代码组织有标准答案。
- **请求生命周期链路**：中间件 → 守卫 → 拦截器 → 管道 → 控制器 → 异常过滤器，七层各司其职，横切关注点从不和业务逻辑混在一起。

这四个心智一旦内化，你读任何 Nest 项目都会有一种「知道每一块代码该放哪」的确定感--这正是框架相对于裸 Express 的最大价值。

后续深入方向，留给独立的探索：

- **DDD 分层**：把 Module 拆成 `domain / application / infrastructure / presentation` 四层，让业务规则与技术细节彻底解耦。
- **CQRS**：用 `@nestjs/cqrs` 把读和写分成两套模型，适合读写差异大、需要事件溯源的场景。
- **事件溯源**：把状态变更记录为不可变事件序列，可重放重建任意时刻状态，适合金融、审计场景。
- **多租户与 SaaS 架构**：结合动态模块、数据库 schema 隔离、租户守卫，构建支持多租户的 SaaS 后端。
- **Serverless 部署**：Nest 可适配 AWS Lambda、Cloudflare Workers 等无服务器平台，结合第 18 章的部署实践做冷启动优化。

NestJS 的学习曲线在「理解装饰器和 DI」之后会变得平缓--后面所有章节都只是在不同的传输层和业务场景里重复这套心智。当你能不假思索地回答「这个逻辑该放 Controller、Service 还是 Provider」时，你就真的掌握了 NestJS。

祝你在后端工程化的路上越走越远。系列完结，但学习才刚开始。
