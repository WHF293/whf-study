# 第 21 章：WebSocket 实时通信

## 本章概述

> 服务器主动开口，才是「实时」的开始。

HTTP 是「客户端问、服务端答」的单向模型。当业务需要服务器主动推送（聊天、通知、股票行情、协同编辑）时，HTTP 轮询既低效又迟钝。WebSocket 让连接保持长开、双向通信，Express 生态里你直接用 `socket.io`，但要手动管理事件绑定、连接上下文、与业务服务的依赖。NestJS 用 `@WebSocketGateway()` 把 socket 事件也声明式化，并能复用前面章节学过的守卫、拦截器、管道。本章对照 `socket.io`，讲清网关、消息处理、房间推送与连接生命周期。

## 1.1 WebSocket 与适用场景

WebSocket 是一种在单个 TCP 连接上进行全双工通信的协议。握手时复用 HTTP，握手后升级为 WebSocket，之后双方可随时互发消息。

适用场景一览：

| 场景 | 为什么用 WS |
| :-- | :-- |
| 即时聊天 | 服务器随时把新消息推给对方 |
| 通知中心 | 后端事件发生即推送，无需前端轮询 |
| 实时行情/看板 | 数据高频更新，轮询成本高 |
| 协同编辑 | 多端状态同步，毫秒级延迟 |
| 在线游戏 | 双向、低延迟指令同步 |

> **对照理解**：Express 用 HTTP 做这些只能靠轮询（`setInterval` 拉接口）或长轮询，效率低、延迟大。WebSocket 一次连接、持续推送，是实时场景的标准解法。

## 1.2 安装与第一个网关

Nest 的 WebSocket 建立在 `socket.io` 之上（也支持 `ws` 原生库）。先安装依赖：

```bash
npm i @nestjs/websockets @nestjs/platform-socket.io socket.io
```

创建一个网关。网关等同于「WebSocket 版的控制器」：

```typescript
// chat.gateway.ts -- 一个最简单的聊天网关
import {
  WebSocketGateway,
  SubscribeMessage,
  MessageBody,
  ConnectedSocket,
} from '@nestjs/websockets';
import { Socket } from 'socket.io';

// @WebSocketGateway() 把这个类标记为网关
// 不传参数时默认与 HTTP 同端口（需在 main.ts 启用）
@WebSocketGateway()
export class ChatGateway {
  // @SubscribeMessage('消息名') 等同于 socket.on('消息名', ...)
  @SubscribeMessage('sendMessage')
  handleMessage(
    @MessageBody() body: { user: string; text: string },
    @ConnectedSocket() client: Socket,
  ): string {
    // 返回值会作为回执发给发送方（ack 回调）
    return `已收到来自 ${body.user} 的消息：${body.text}`;
  }
}
```

把网关注入到模块：

```typescript
// app.module.ts
import { Module } from '@nestjs/common';
import { ChatGateway } from './chat.gateway';

@Module({
  providers: [ChatGateway],
})
export class AppModule {}
```

对照 Express + socket.io 的写法：

```javascript
// Express：手动创建 HTTP server，手动绑定 socket.io
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

io.on('connection', (socket) => {
  socket.on('sendMessage', (body, callback) => {
    callback(`已收到来自 ${body.user} 的消息：${body.text}`);
  });
});

server.listen(3000);
```

> **差异**：Express 是命令式 `socket.on`；Nest 是声明式 `@SubscribeMessage`，事件处理变成可注入、可被 DI 容器管理的 Provider，能直接用上业务 Service。

## 1.3 注入服务器实例与广播

要在任意业务代码里推送消息，需要拿到底层 `socket.io` 的 `Server` 实例。用 `@WebSocketServer()` 装饰器注入：

```typescript
// chat.gateway.ts -- 主动推送消息
import { WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Server } from 'socket.io';

@WebSocketGateway()
export class ChatGateway {
  // @WebSocketServer() 让框架把 Server 实例注入进来
  // 等同于 Express 里 const io = new Server(server) 后拿到 io
  @WebSocketServer()
  server: Server;

  // 这个方法可以被任何 Service 调用，实现业务驱动推送
  broadcastSystemMessage(text: string) {
    // server.emit 广播给所有连接的客户端
    this.server.emit('systemMessage', { text, at: Date.now() });
  }
}
```

广播的几种方式对照：

| API | 行为 | Express/socket.io 等价 |
| :-- | :-- | :-- |
| `server.emit(event, data)` | 广播给**所有**连接 | `io.emit(...)` |
| `client.broadcast.emit(...)` | 广播给**除自己外**的所有连接 | `socket.broadcast.emit(...)` |
| `server.to(room).emit(...)` | 只广播给某个**房间** | `io.to(room).emit(...)` |
| `client.emit(...)` | 只发给**当前客户端** | `socket.emit(...)` |

## 1.4 房间 Rooms：定向推送

房间是 `socket.io` 内置的分组机制，可以把连接归到某个房间，定向推送。典型场景：群聊、按用户角色推送、按租户隔离。

```typescript
// chat.gateway.ts -- 房间管理
import {
  WebSocketGateway,
  SubscribeMessage,
  MessageBody,
  ConnectedSocket,
} from '@nestjs/websockets';
import { Socket } from 'socket.io';

@WebSocketGateway()
export class ChatGateway {
  // 加入房间
  @SubscribeMessage('joinRoom')
  handleJoinRoom(
    @MessageBody() room: string,
    @ConnectedSocket() client: Socket,
  ) {
    client.join(room);
    // 给房间内其他人发通知
    client.broadcast.to(room).emit('userJoined', { id: client.id });
    return { joined: room };
  }

  // 在房间内发消息
  @SubscribeMessage('sendRoomMessage')
  handleRoomMessage(
    @MessageBody() body: { room: string; text: string },
    @ConnectedSocket() client: Socket,
  ) {
    // server.to(room).emit 只发给该房间的连接
    this.server.to(body.room).emit('roomMessage', {
      from: client.id,
      text: body.text,
    });
  }

  // 离开房间
  @SubscribeMessage('leaveRoom')
  handleLeaveRoom(
    @MessageBody() room: string,
    @ConnectedSocket() client: Socket,
  ) {
    client.leave(room);
    return { left: room };
  }
}
```

对照 Express + socket.io：

```javascript
// Express：和 Nest 完全一样的 API，但散落在 connection 回调里
io.on('connection', (socket) => {
  socket.on('joinRoom', (room, cb) => {
    socket.join(room);
    socket.broadcast.to(room).emit('userJoined', { id: socket.id });
    cb({ joined: room });
  });
  // ... 更多 socket.on 散落在这里
});
```

> **差异**：Nest 把每个事件处理拆成独立方法，可单独测试、可注入 Service，代码组织清晰。

## 1.5 命名空间与端口

一个网关可以指定独立的 `namespace`（路由前缀）或 `port`（独立端口），适合把不同业务隔离开：

```typescript
// admin.gateway.ts -- 独立命名空间
@WebSocketGateway({ namespace: '/admin' })
export class AdminGateway {
  @SubscribeMessage('ping')
  handlePing() {
    return 'pong';
  }
}

// iot.gateway.ts -- 独立端口
@WebSocketGateway({ port: 4002, cors: { origin: '*' } })
export class IotGateway {
  @SubscribeMessage('deviceData')
  handleData(@MessageBody() data: { deviceId: string; value: number }) {
    // IoT 设备走独立端口，与 HTTP 端口隔离
    this.server.emit('deviceUpdate', data);
  }
}
```

命名空间 vs 房间：

| 概念 | 粒度 | 典型用途 |
| :-- | :-- | :-- |
| namespace | 顶层隔离，类似「应用」 | 区分 `/admin` 和 `/chat` 两套完全独立的逻辑 |
| room | namespace 内的分组 | 群聊、按用户分组 |

## 1.6 连接与断开生命周期

Nest 提供钩子方法处理客户端连接和断开，常用于鉴权、记录在线状态、清理资源：

```typescript
// chat.gateway.ts -- 连接生命周期
import {
  WebSocketGateway,
  WebSocketServer,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';

@WebSocketGateway()
export class ChatGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  server: Server;

  // 网关初始化完成后触发（server 已就绪）
  afterInit(server: Server) {
    console.log('ChatGateway 已就绪');
  }

  // 客户端连接时触发
  handleConnection(client: Socket) {
    console.log(`客户端连接：${client.id}`);
    // 可以在这里校验 token，校验失败 client.disconnect()
  }

  // 客户端断开时触发
  handleDisconnect(client: Socket) {
    console.log(`客户端断开：${client.id}`);
  }
}
```

> **对照 Express**：socket.io 原生只有 `io.on('connection', ...)` 和 `socket.on('disconnect', ...)` 两个回调，逻辑都要塞进去。Nest 拆成独立方法，并补了 `afterInit` 钩子，生命周期更清晰。

## 1.7 复用守卫、拦截器、管道

WebSocket 在 Nest 里不是独立王国，前面章节学的横切关注点全部适用：

```typescript
// ws-jwt.guard.ts -- WebSocket 守卫，复用第 15 章的 JWT 思路
import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { WsException } from '@nestjs/websockets';
import { Socket } from 'socket.io';

@Injectable()
export class WsJwtGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    // context.switchToWs() 拿到 WS 上下文
    const client: Socket = context.switchToWs().getClient<Socket>();
    const token = client.handshake.auth?.token as string | undefined;
    if (!token) {
      throw new WsException('缺少 token');
    }
    // 这里简化校验，实际应复用 JwtService.verify
    if (token !== 'secret') {
      throw new WsException('token 无效');
    }
    return true;
  }
}
```

应用到网关或方法上：

```typescript
// chat.gateway.ts -- 应用守卫、管道、拦截器
import { UseGuards, UseInterceptors, UsePipes } from '@nestjs/common';
import { ValidationPipe } from '@nestjs/common';
import { LoggingInterceptor } from './logging.interceptor';
import { WsJwtGuard } from './ws-jwt.guard';

@WebSocketGateway()
@UseGuards(WsJwtGuard)               // 整个网关都鉴权
@UseInterceptors(LoggingInterceptor) // 整个网关都走日志拦截器
export class ChatGateway {
  // 单独再叠加管道，校验消息体
  @SubscribeMessage('sendMessage')
  @UsePipes(new ValidationPipe({ whitelist: true }))
  handleMessage(@MessageBody() body: { user: string; text: string }) {
    return body;
  }
}
```

> **核心要点**：`WsException` 是 WS 专用异常，会被框架捕获并回传错误事件给客户端；普通 `HttpException` 在 WS 上下文里不生效。这是从 HTTP 迁移到 WS 时最容易踩的坑。

## 1.8 服务端推送的完整示例

把上面所有概念串起来：一个 Service 在业务事件发生时主动推送：

```typescript
// notification.service.ts -- 业务 Service 主动推送
import { Injectable } from '@nestjs/common';
import { ChatGateway } from './chat.gateway';

@Injectable()
export class NotificationService {
  // 直接注入网关，调用其暴露的方法
  constructor(private readonly chatGateway: ChatGateway) {}

  async notifyUser(userId: string, message: string) {
    // 假设用户连接时已 join(`user:${userId}`)
    this.chatGateway.server
      .to(`user:${userId}`)
      .emit('notification', { message, at: Date.now() });
  }
}
```

```typescript
// app.module.ts
import { Module } from '@nestjs/common';
import { ChatGateway } from './chat.gateway';
import { NotificationService } from './notification.service';

@Module({
  providers: [ChatGateway, NotificationService],
})
export class AppModule {}
```

> **关键**：业务代码不直接操作 `socket.io`，而是通过注入网关调用其方法。这让推送逻辑可测试、可替换。

## 常见陷阱与最佳实践

- **网关没注册到模块 providers**：忘了把 `ChatGateway` 加进 `@Module({ providers })`，连接事件全无响应。和控制器不同，网关也是 Provider，必须注册。
- **用 `HttpException` 抛 WS 错误**：WS 上下文里抛 `HttpException` 不会被正确捕获，要用 `WsException`。守卫、管道里抛错都遵循此规则。
- **在 `handleConnection` 里做重活**：连接钩子里查数据库、调远程服务会阻塞握手。重活应异步触发，钩子只做轻量校验。
- **跨实例广播失效**：默认 `socket.io` 的房间存在单进程内存里。多实例部署时，A 实例的客户端不在 B 实例的房间里，广播会丢。需要用 `@nestjs/platform-socket.io` + Redis adapter（`socket.io-redis`）做跨实例同步。
- **CORS 没配**：前端跨域连 WS 会被浏览器拒。`@WebSocketGateway({ cors: { origin: '*' } })` 或指定白名单。
- **客户端 emit 没等回执**：`socket.emit('sendMessage', body)` 不带 callback 时，服务端 `@SubscribeMessage` 的返回值会丢失。客户端要用 `socket.emit('sendMessage', body, (ack) => {...})` 才能收到回执。
- **把网关当 HTTP 控制器用**：WS 适合实时推送，不适合做 CRUD。需要持久化的数据仍走 HTTP + 数据库，WS 只负责通知。

## 速查表

```
任务                                说明
──────────────────────────────────────────────────────────────────────
声明网关                            @WebSocketGateway() 或 @WebSocketGateway({ namespace, port, cors })
注入 Server 实例                    @WebSocketServer() server: Server
处理客户端消息                      @SubscribeMessage('事件名') + @MessageBody() / @ConnectedSocket()
返回回执                            方法返回值自动作为 ack 回调发给发送方
广播给所有连接                      server.emit(event, data)
广播给除自己外的连接                client.broadcast.emit(...)
定向推送到房间                      server.to(room).emit(...)
客户端加入房间                      client.join(room) / client.leave(room)
连接生命周期                        实现 OnGatewayInit / OnGatewayConnection / OnGatewayDisconnect
WS 异常                             throw new WsException('消息')
复用守卫/拦截器/管道                @UseGuards / @UseInterceptors / @UsePipes（和 HTTP 一致）
跨实例广播                          配置 Redis adapter（socket.io-redis）
```

## 小结

- Nest 用 `@WebSocketGateway()` 把 `socket.io` 的事件处理声明式化，网关本质是「WS 版的控制器」，可注入 Service、可被 DI 容器管理。
- `@SubscribeMessage` 处理客户端消息，返回值即回执；`@WebSocketServer` 注入 Server 实例用于主动推送。
- 房间 `to(room).emit` 做定向推送，命名空间 `namespace` 做顶层隔离，二者粒度不同。
- 复用前面章节的守卫、拦截器、管道，但异常要用 `WsException` 而非 `HttpException`。
- 多实例部署需要 Redis adapter 同步房间状态，这是从单机迁移到集群最容易漏的一环。

最后一章看另一种 API 风格--[GraphQL 集成](22-GraphQL集成.md)。
