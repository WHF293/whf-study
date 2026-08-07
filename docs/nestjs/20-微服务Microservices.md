# 第 20 章：微服务 Microservices

## 本章概述

> 一个应用只做一件事，但一群应用协同可以做任何事。

在 Express 的世界里，「应用」几乎等同于「HTTP 服务」：你 `app.listen(3000)`，所有交互都走 HTTP 请求。当你想做服务间通信，就得自己引入 RPC 框架（grpc-js、amqplib）或消息中间件（bull、redis），不同传输层 API 各异、风格割裂。NestJS 的微服务模块把这一切抽象成统一的 `@MessagePattern` 装饰器：**业务代码不变，传输层用 transporter 切换**。本章对照 Express，讲清微服务的创建、消息模式、客户端调用与传输层选型。

## 1.1 什么是 Nest 微服务

Nest 微服务是一个**与传输层无关**的应用实例，它不再监听 HTTP，而是通过 transporter（TCP、Redis、NATS、RabbitMQ、gRPC、Kafka 等）接收和发送消息。

```typescript
// 普通 HTTP 应用：监听 HTTP 端口，处理的是 HTTP 请求
const app = await NestFactory.create(AppModule);
await app.listen(3000);

// 微服务应用：监听 transporter 端口，处理的是「消息」
const app = await NestFactory.createMicroservice(AppModule, {
  transport: Transport.TCP, // 用 TCP 作为传输层
  options: { host: '0.0.0.0', port: 4001 },
});
await app.listen();
```

> **对照理解**：Express 里你想做 RPC 得另装 `grpc-js`，想做消息队列得另装 `amqplib`，两套完全不同的 API。Nest 把它们抽象成同一个 `@MessagePattern` 接口，传输层只是配置项。

## 1.2 创建第一个微服务

先安装微服务包：

```bash
npm i @nestjs/microservices
```

改造 `main.ts`，把 HTTP 应用换成 TCP 微服务：

```typescript
// main.ts -- 创建一个 TCP 微服务
import { NestFactory } from '@nestjs/core';
import { Transport, MicroserviceOptions } from '@nestjs/microservices';
import { AppModule } from './app.module';

async function bootstrap() {
  // createMicroservice 返回的是一个 INestMicroservice 实例
  // 它不再处理 HTTP，只处理消息
  const app = await NestFactory.createMicroservice<MicroserviceOptions>(
    AppModule,
    {
      transport: Transport.TCP, // 默认传输层，无需额外依赖
      options: {
        host: '0.0.0.0',
        port: 4001,
      },
    },
  );
  await app.listen();
  console.log('微服务监听 4001');
}
bootstrap();
```

在控制器里用 `@MessagePattern` 声明消息处理逻辑：

```typescript
// app.controller.ts -- 微服务控制器
import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';

@Controller()
export class AppController {
  // 收到模式为 { cmd: 'get_user' } 的消息时触发
  // 返回值会自动回传给发送方（请求-响应模式）
  @MessagePattern({ cmd: 'get_user' })
  getUser(@Payload() data: { id: number }) {
    return { id: data.id, name: '蜜璃', role: '恋柱' };
  }
}
```

对照 Express 做 RPC 的写法：

```javascript
// Express + grpc-js：需要手写 proto、手动注册、手动序列化
const grpc = require('@grpc/grpc-js');
const protoLoader = require('@grpc/proto-loader');
const packageDef = protoLoader.loadSync('user.proto');
const proto = grpc.loadPackageDefinition(packageDef);
const server = new grpc.Server();
server.addService(proto.UserService.service, {
  getUser: (call, callback) => {
    callback(null, { id: call.request.id, name: '蜜璃' });
  },
});
server.bindAsync('0.0.0.0:4001', grpc.ServerCredentials.createInsecure());
```

> **差异**：Express+grpc-js 是命令式注册；Nest 是声明式装饰器。切换传输层时 Express 要重写整套调用代码，Nest 只需改 `transport` 配置。

## 1.3 两种消息模式：请求-响应 vs 事件驱动

Nest 微服务有且只有两种消息模式，理解它们的区别是核心：

| 模式 | 装饰器 | 行为 | 类比 |
| :-- | :-- | :-- | :-- |
| 请求-响应 | `@MessagePattern` | 接收消息并**返回结果**给发送方 | HTTP 请求 |
| 事件驱动 | `@EventPattern` | 接收事件，**不返回**（fire-and-forget） | `EventEmitter.emit` |

```typescript
// orders.controller.ts -- 同一控制器可同时处理两种模式
import { Controller } from '@nestjs/common';
import { MessagePattern, EventPattern, Payload } from '@nestjs/microservices';

@Controller()
export class OrdersController {
  // 请求-响应：调用方等待返回值
  @MessagePattern({ cmd: 'get_order' })
  getOrder(@Payload() data: { id: string }) {
    return { id: data.id, status: 'paid', amount: 99.5 };
  }

  // 事件驱动：调用方不等待，只通知「事情发生了」
  @EventPattern('order.created')
  handleOrderCreated(@Payload() data: { orderId: string; userId: string }) {
    // 这里只做副作用：发邮件、扣库存、记日志……
    // 不需要返回值，返回了也不会被回传
    console.log(`订单 ${data.orderId} 已创建，归属用户 ${data.userId}`);
  }
}
```

> **选型建议**：需要查询结果、强一致性的用 `@MessagePattern`；只是通知、可异步处理、解耦上下文的用 `@EventPattern`。和 Express 里「HTTP 请求」与「EventEmitter」的取舍一致。

## 1.4 客户端：如何调用微服务

微服务自己不发起调用，需要一个 HTTP 应用作为「客户端」去 `send` / `emit`。先注册客户端代理：

```typescript
// app.module.ts -- 注册微服务客户端
import { Module } from '@nestjs/common';
import { ClientsModule, Transport } from '@nestjs/microservices';
import { AppController } from './app.controller';

@Module({
  imports: [
    // ClientsModule 注册一个可注入的 ClientProxy
    ClientsModule.register([
      {
        name: 'USER_SERVICE', // 注入令牌
        transport: Transport.TCP,
        options: { host: '127.0.0.1', port: 4001 },
      },
    ]),
  ],
  controllers: [AppController],
})
export class AppModule {}
```

在控制器里注入并使用：

```typescript
// app.controller.ts -- 通过 ClientProxy 调用微服务
import { Controller, Get, Param } from '@nestjs/common';
import { ClientProxy, Inject } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';

@Controller('users')
export class AppController {
  // 用 @Inject 注入对应令牌的代理
  constructor(@Inject('USER_SERVICE') private readonly userClient: ClientProxy) {}

  // GET /users/1 -> 调用微服务的 { cmd: 'get_user' }
  @Get(':id')
  async getUser(@Param('id') id: string) {
    // send 返回的是 Observable（冷流），需要 subscribe 或转 Promise
    // 模式必须和微服务端 @MessagePattern 的参数一致
    return firstValueFrom(
      this.userClient.send({ cmd: 'get_user' }, { id: +id }),
    );
  }

  // GET /users/1/notify -> 发送事件（不等待返回）
  @Get(':id/notify')
  notifyUser(@Param('id') id: string) {
    // emit 返回 Observable<void>，事件发出即结束
    // 微服务端用 @EventPattern('user.notified') 接收
    this.userClient.emit('user.notified', { userId: +id });
    return { ok: true };
  }
}
```

> **关键点**：`send` 返回的是 RxJS `Observable`，是「冷流」--不订阅就不会真正发送。要么 `firstValueFrom` 转 Promise（推荐），要么 `.subscribe()`。

异步配置（从环境变量读连接信息）用 `registerAsync`：

```typescript
// app.module.ts -- 异步注册客户端
import { Module } from '@nestjs/common';
import { ClientsModule, Transport } from '@nestjs/microservices';
import { ConfigModule, ConfigService } from '@nestjs/config';

@Module({
  imports: [
    ConfigModule.forRoot(),
    ClientsModule.registerAsync([
      {
        name: 'USER_SERVICE',
        imports: [ConfigModule],
        inject: [ConfigService],
        useFactory: (config: ConfigService) => ({
          transport: Transport.TCP,
          options: {
            host: config.get<string>('USER_SERVICE_HOST', '127.0.0.1'),
            port: config.get<number>('USER_SERVICE_PORT', 4001),
          },
        }),
      },
    ]),
  ],
})
export class AppModule {}
```

对照 Express 调用远程服务：

```javascript
// Express：要么手写 HTTP 客户端调用另一个 HTTP 服务
const axios = require('axios');
router.get('/users/:id', async (req, res) => {
  const { data } = await axios.get(`http://user-service:4001/users/${req.params.id}`);
  res.json(data);
});
// 要么引入 grpc-js / amqplib，又是一套完全不同的 API
```

## 1.5 Hybrid 应用：HTTP 与微服务共存

很多时候你不想把应用拆成两个进程：对外提供 HTTP，对内用微服务通信。Nest 提供 **Hybrid 应用**，一个进程同时跑 HTTP 和微服务：

```typescript
// main.ts -- Hybrid 应用
import { NestFactory } from '@nestjs/core';
import { Transport, MicroserviceOptions } from '@nestjs/microservices';
import { AppModule } from './app.module';

async function bootstrap() {
  // 1. 先创建普通 HTTP 应用
  const app = await NestFactory.create(AppModule);

  // 2. 再把一个微服务「挂」到这个 HTTP 应用上
  app.connectMicroservice<MicroserviceOptions>({
    transport: Transport.TCP,
    options: { host: '0.0.0.0', port: 4001 },
  });

  // 3. startAll 会同时启动 HTTP 和所有挂载的微服务
  await app.startAllListening();
  console.log('HTTP 监听 3000，微服务监听 4001');
}
bootstrap();
```

> **对照理解**：Express 里你想同时跑 HTTP 和 TCP 得开两个 server、写两套 handler。Nest 把它们统一在一个应用上下文里，共享同一套 DI 容器，控制器里既能写 `@Get` 也能写 `@MessagePattern`。

## 1.6 常用 Transport 类型

不同 transporter 满足不同场景，业务代码（`@MessagePattern`）不变，只换配置：

| Transport | 适用场景 | 依赖包 | 特点 |
| :-- | :-- | :-- | :-- |
| `TCP` | 本地开发、简单内网 | 内置 | 默认，零依赖 |
| `REDIS` | Pub/Sub、轻量事件 | `ioredis` | 适合事件广播 |
| `NATS` | 高吞吐、服务发现 | `nats` | 轻量、低延迟 |
| `RABBITMQ` | 任务队列、可靠投递 | `amqplib` | 经典 AMQP，支持 ACK |
| `GRPC` | 强类型 RPC、跨语言 | `@grpc/grpc-js` + proto | 性能高、契约明确 |
| `KAFKA` | 日志流、事件溯源 | `kafkajs` | 高吞吐、可回放 |
| `MQTT` | IoT、低带宽 | `mqtt` | 适合海量设备 |

以 Redis 为例，切换只需改配置：

```typescript
// main.ts -- Redis transporter，适合做事件广播
import { NestFactory } from '@nestjs/core';
import { Transport, MicroserviceOptions } from '@nestjs/microservices';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.createMicroservice<MicroserviceOptions>(
    AppModule,
    {
      transport: Transport.REDIS,
      options: {
        host: '127.0.0.1',
        port: 6379,
      },
    },
  );
  await app.listen();
}
bootstrap();
```

gRPC 则需要额外提供 `.proto` 文件作为契约：

```typescript
// gRPC 微服务配置
const app = await NestFactory.createMicroservice<MicroserviceOptions>(
  AppModule,
  {
    transport: Transport.GRPC,
    options: {
      package: 'user',           // proto 里的 package 名
      protoPath: join(__dirname, 'user.proto'),
      url: '0.0.0.0:4001',
    },
  },
);
```

> **选型建议**：内部服务间强类型调用选 gRPC；事件广播选 Redis/NATS；任务队列选 RabbitMQ；日志/数据流选 Kafka。和你在 Express 项目里独立选库的思路一致，只是 Nest 把 API 统一了。

## 1.7 何时用微服务

微服务不是银弹，对照单体 HTTP 应用的取舍：

| 维度 | 单体 HTTP | 微服务 |
| :-- | :-- | :-- |
| 启动成本 | 一个进程、一套部署 | 多进程、需要服务发现 |
| 团队规模 | 适合小团队 | 适合多团队并行 |
| 通信开销 | 进程内函数调用 | 网络序列化 |
| 独立部署 | 整体一起上 | 可按服务灰度 |
| 故障隔离 | 一挂全挂 | 单服务故障可熔断 |
| 数据一致性 | 单库事务 | 需 Saga / 最终一致 |

> **经验法则**：业务边界清晰、团队超过 2 个、需要独立伸缩某些模块时再上微服务。早期单体 + 良好模块拆分（第 4 章的 `@Module`）往往够用。

## 常见陷阱与最佳实践

- **忘了 `firstValueFrom`**：`userClient.send(...)` 返回的是冷 Observable，不订阅不会真正发送。新手直接 `return this.userClient.send(...)` 以为能返回数据，实际请求没发出。要么 `firstValueFrom` 转 Promise，要么在控制器返回 Observable 让框架自动订阅。
- **模式不匹配**：客户端 `send({ cmd: 'getUser' }, ...)` 与服务端 `@MessagePattern({ cmd: 'get_user' })` 大小写不一致，消息石沉大海。约定一套命名规范并集中定义常量。
- **用 `@MessagePattern` 做纯通知**：不需要返回值的场景却用请求-响应模式，发送方会一直等响应，浪费资源。纯通知用 `@EventPattern` + `emit`。
- **Hybrid 应用忘了 `startAllListening`**：只调 `app.listen()` 不会启动微服务，必须用 `app.startAllListening()` 或显式 `await app.startAllMicroservices()` 后再 `app.listen()`。
- **把业务逻辑塞进客户端控制器**：客户端控制器应只做「转发 + 编排」，业务逻辑放对应 Service，遵循和 HTTP 控制器一致的分层。
- **同步链路过长**：A → B → C → D 的请求-响应链路会让延迟叠加。跨服务的查询考虑缓存，跨服务的事件用 `@EventPattern` 解耦。

## 速查表

```
任务                                  说明
──────────────────────────────────────────────────────────────────────
创建微服务                            NestFactory.createMicroservice(AppModule, options)
创建 Hybrid 应用                      app.connectMicroservice(options) + app.startAllListening()
请求-响应（服务端）                   @MessagePattern({ cmd: 'xxx' })
事件驱动（服务端）                    @EventPattern('xxx')
请求-响应（客户端）                   clientProxy.send(pattern, payload) -> Observable
事件驱动（客户端）                    clientProxy.emit(pattern, payload) -> Observable<void>
注册客户端代理                        ClientsModule.register([{ name, transport, options }])
异步注册客户端                        ClientsModule.registerAsync([{ name, imports, inject, useFactory }])
Observable 转 Promise                 firstValueFrom(obs) 或 obs.toPromise()（已废弃）
切换传输层                            改 transport 字段，业务代码不变
```

## 小结

- Nest 微服务把传输层抽象成 transporter，业务代码用统一的 `@MessagePattern` / `@EventPattern` 声明，切换 TCP / Redis / gRPC / Kafka 只改配置。
- 两种消息模式要分清：`@MessagePattern` 是请求-响应（有返回值），`@EventPattern` 是事件驱动（fire-and-forget）。
- 客户端通过 `ClientsModule.registerAsync` 注册 `ClientProxy`，用 `send` 发请求、`emit` 发事件，返回值是 RxJS Observable 需手动转 Promise。
- Hybrid 应用让一个进程同时跑 HTTP 和微服务，适合渐进式拆分。
- 微服务不是默认选项：单体 HTTP + 良好模块拆分往往够用，团队规模和业务边界才是拆分信号。

下一章实现服务器主动推送，看 [WebSocket 实时通信](21-WebSocket实时通信.md)。
