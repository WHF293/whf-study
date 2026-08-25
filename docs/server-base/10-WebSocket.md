# 10 - WebSocket

> 🔗 **相关笔记**：
> - [07 - 集群](/server-base/07-集群) — 多机 WS 集群与消息路由
> - [06 - 消息队列 MQ](/server-base/06-消息队列MQ) — Kafka 做跨实例消息分发
> - [04 - Redis](/server-base/04-Redis) — Redis Pub/Sub 做轻量广播
> - [11 - HTTP 协议演进](/server-base/11-HTTP协议演进) — HTTP/2 / HTTP/3 也能做实时

## 本章概述

「**股票行情实时推送**」「**群聊消息秒达**」「**协同编辑看到对方的光标**」——这些「**双向实时**」的需求，要用 **WebSocket**。

本章讲：
1. 什么是 WebSocket
2. 短轮询 / 长轮询 / SSE / WebSocket 对比
3. HTTP Upgrade 握手
4. **核心问题**：服务端怎么处理 10 万个 ws 连接？线程？协程？事件循环？
5. 实战场景：股票行情广播、群聊消息分发
6. 广播 / 房间 / 频道机制
7. 框架：Socket.IO / ws / Centrifugo
8. 背压 / 心跳 / 断线重连
9. 集群下的 WS（多机）
10. 实战代码

## 一、什么是 WebSocket

### 1.1 一句话

> **WebSocket = 全双工、长连接、基于 TCP 的协议**——客户端和服务端可以**互相主动发消息**。

### 1.2 vs HTTP

| 维度 | HTTP | WebSocket |
|------|------|-----------|
| 连接 | 短（请求-响应）| **长**（一直连着）|
| 方向 | 客户端发起 | **双向** |
| 协议 | HTTP/1.1 起 | 基于 HTTP 升级 |
| 头 | 每次都带 | 升级后头变小 |
| 实时性 | 差（轮询）| 极好（毫秒级）|

### 1.3 类比

> HTTP 像**发电报**——发完就断，下次要重新连接。
> WebSocket 像**打电话**——接通了就一直聊，**双方都能随时说**。

## 二、四种实时方案对比

### 2.1 短轮询（Short Polling）

```
客户端 → 每隔 N 秒发 HTTP 请求
       → 问"有新数据吗？"
       → 服务端答"没有/有"
       → 客户端处理
```

```javascript
setInterval(async () => {
  const data = await fetch('/api/poll').then(r => r.json());
  if (data.hasNew) updateUI(data);
}, 3000);
```

| 优点 | 缺点 |
|------|------|
| 简单 | 大量无效请求 |
| 兼容性好 | 实时性差（3-5 秒延迟）|
| | 浪费带宽和服务资源 |

### 2.2 长轮询（Long Polling）

```
客户端 → 发 HTTP 请求
       → 服务端 hold 住，不立即返回
       → 等有数据才返回
       → 客户端立即再发请求
```

```javascript
async function longPoll() {
  const data = await fetch('/api/long-poll');
  updateUI(data);
  longPoll();  // 立即再来一次
}
longPoll();
```

| 优点 | 缺点 |
|------|------|
| 实时性比短轮询好 | 服务端要 hold 住连接，**占资源** |
| 兼容性好 | 仍要重复建连 |

### 2.3 SSE（Server-Sent Events）

```
客户端 → 一次 HTTP 请求
       → 服务端保持连接
       → 持续推送 data: ... 帧
       → 单向：服务端 → 客户端
```

```javascript
const sse = new EventSource('/api/sse');
sse.onmessage = (e) => updateUI(JSON.parse(e.data));
```

| 优点 | 缺点 |
|------|------|
| 简单（浏览器原生 API）| **单向**（服务端 → 客户端）|
| 自动重连 | 浏览器对连接数有限制（6 个/域）|
| HTTP 友好（CDN / 代理）| 不支持二进制（仅文本）|

### 2.4 WebSocket

```
客户端 ↔ 一次握手后建立长连接 ↔ 服务端
       ↔ 双向实时收发
       ↔ 二进制 / 文本都支持
```

| 优点 | 缺点 |
|------|------|
| 双向 | 不是 HTTP 协议，**部分代理不友好** |
| 毫秒级 | 需自己实现重连 / 心跳 |
| 二进制支持 | 服务端要管理连接状态 |
| 节省带宽 | |

### 2.5 选型决策

| 场景 | 选 |
|------|---|
| 客户端要发，服务端要推（聊天、协作）| **WebSocket** |
| 只需要服务端推（通知、行情）| **SSE** |
| 简单通知、不想搞 WS | 长轮询 |
| 兼容老浏览器 | 短轮询 |

## 三、WebSocket 握手

### 3.1 协议升级过程

WebSocket 不是从零开始——**用 HTTP 升级**：

```
[Client → Server]
GET /chat HTTP/1.1
Host: example.com
Upgrade: websocket
Connection: Upgrade
Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==
Sec-WebSocket-Version: 13

[Server → Client]
HTTP/1.1 101 Switching Protocols
Upgrade: websocket
Connection: Upgrade
Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=
```

> **101 Switching Protocols**——服务器同意升级，后续用 WebSocket 协议。

### 3.2 类比

> WebSocket 握手像**两个人打电话**：
> 1. 拨号（HTTP 请求）
> 2. 对方接了说「嗨」（101 Switching Protocols）
> 3. **进入通话模式**（WebSocket 双工）

## 四、核心问题：服务端怎么处理 10 万个连接？

> **用户问**：「每一个 ws 连接服务端是建立一个线程还是协程，还是说用别的处理？」

**这是 WebSocket 服务端最核心的架构问题。** 答案取决于你用什么语言/框架——历史上主要有四种模型。

### 4.1 模型一：每连接一线程（传统阻塞 IO）

```
[Client 1] → [Thread 1] → 阻塞读 → 阻塞写
[Client 2] → [Thread 2] → 阻塞读 → 阻塞写
[Client 3] → [Thread 3] → 阻塞读 → 阻塞写
...
[Client 10000] → [Thread 10000]  ← 内存爆炸
```

**代表**：早期 Java `ServerSocket.accept()`、C# 同步 Socket

**问题**：
- 1 个线程 ~1MB 栈空间
- 10 万连接 = 100GB 内存
- **线程切换开销大**——1 万线程切换 1 次开销 ms 级

**现状**：几乎没人用这种模型做 WS 服务了。

### 4.2 模型二：每连接一协程（轻量线程）

```
[Client 1] → [Goroutine 1]（2KB 栈）
[Client 2] → [Goroutine 2]
...
[Client 100 万] → [Goroutine 100 万]  ← 内存还很 OK
```

**代表**：**Go net/http**、**Erlang/Elixir**、Rust tokio

**协程** = **用户态线程**——由运行时调度，**比 OS 线程轻 100-1000 倍**。

| 维度 | OS 线程 | 协程 |
|------|---------|------|
| 创建成本 | ~1MB 栈 + 系统调用 | 几 KB 栈 + 用户态调度 |
| 切换成本 | 微秒级（系统调用）| 纳秒级（用户态）|
| 10 万并发 | 几乎不可能 | **轻松** |
| 适合语言 | 任意 | Go / Erlang / Rust / Python asyncio |

**Go 的实现**（最经典）：

```go
package main

import (
    "net/http"
    "github.com/gorilla/websocket"
)

var upgrader = websocket.Upgrader{
    CheckOrigin: func(r *http.Request) bool { return true },
}

func handleWS(w http.ResponseWriter, r *http.Request) {
    conn, _ := upgrader.Upgrade(w, r, nil)  // HTTP 升级
    defer conn.Close()
    
    // 每个连接一个 goroutine
    for {
        msgType, msg, err := conn.ReadMessage()
        if err != nil {
            break
        }
        // 回显
        conn.WriteMessage(msgType, msg)
    }
}

func main() {
    http.HandleFunc("/ws", handleWS)
    http.ListenAndServe(":8080", nil)
}
```

> Go 的 net/http **每个连接一个 goroutine**——但 goroutine 很轻（2KB 起），10 万连接没问题。

### 4.3 模型三：单线程事件循环（异步非阻塞）

```
[Client 1]  ─┐
[Client 2]  ─┤
[Client 3]  ─┼──→ [单线程事件循环] → epoll/kqueue 多路复用
...         ─┤
[Client 10 万] ─┘
```

**代表**：**Node.js**、**Redis**、**Nginx**

```javascript
const WebSocket = require('ws');
const wss = new WebSocket.Server({ port: 8080 });

wss.on('connection', (ws) => {
  // 这里是单线程，但回调异步
  ws.on('message', (data) => {
    // 处理消息（不能有 CPU 密集操作，会卡住所有连接）
    ws.send(`echo: ${data}`);
  });
});

// 同一进程能处理 10 万 + WebSocket 连接
// 关键：不能有同步阻塞操作
```

**优势**：
- 内存极少（一个连接几 KB）
- 没有线程切换成本
- 编程模型简单

**劣势**：
- **不能用 CPU 密集操作**（会卡死所有连接）
- 单核瓶颈（多核要启多进程）

> **Node.js = 单线程 + 异步回调**——所有连接都在一个事件循环里，靠 epoll 高效轮询。

### 4.4 模型四：多 Reactor 线程池（Netty 模型）

```
[Client 1]  ─┐
[Client 2]  ─┼──→ [Reactor 1]（accept + dispatch）
...         ─┤        │
[Client 10 万] ─┘      ├──→ [IO Thread Pool]（读写）
                        ├──→ [Business Thread Pool]（业务处理）
                        └──→ 各种线程池分工
```

**代表**：**Java Netty**、**Vert.x**、**Python Twisted**

**Netty 例子**（Java）：

```java
EventLoopGroup bossGroup = new NioEventLoopGroup(1);   // accept
EventLoopGroup workerGroup = new NioEventLoopGroup(); // 读写

ServerBootstrap b = new ServerBootstrap();
b.group(bossGroup, workerGroup)
 .channel(NioServerSocketChannel.class)
 .childHandler(new WebSocketInitializer());

// 一个连接由 workerGroup 中的一个 EventLoop 处理
// 但业务逻辑可以丢到独立的业务线程池
```

**优势**：
- 充分利用多核
- 业务和 IO 分离
- 性能极强（百万级连接）

**劣势**：
- 复杂
- 调优难

### 4.5 四种模型对比

| 模型 | 代表 | 内存/连接 | 100 万连接可行性 | 编程难度 |
|------|------|----------|-----------------|---------|
| **每连接一线程** | 传统 Java | 1MB | ❌ 不可能 | 中 |
| **每连接一协程** | Go / Erlang | 几 KB | ✅ 轻松 | 低 |
| **单线程事件循环** | Node.js / Redis | 几 KB | ✅ 轻松（单核）| 低 |
| **多 Reactor 线程池** | Netty / Vert.x | 几 KB | ✅ 轻松 | 高 |

> **现代 WS 服务端**几乎都用**协程**或**事件循环**——Java 走 Netty，Go 走 goroutine，Node.js 走 event loop。

### 4.6 类比

> **线程模型像餐厅**：
> - **每桌一服务员**（每连接一线程）：服务员闲着等点单——**浪费人力**。
> - **每桌自助点单机**（事件循环）：一个服务员看着所有机器，机器响了去处理——**高效**。
> - **多服务员分区**（多 Reactor）：每个服务员负责一片区域——**最高效**。

## 五、实战场景

### 5.1 股票行情

**需求**：5000 只股票，10 万用户订阅。行情变化 → 推送给订阅者。

**架构**：

```
[交易所行情源] --推送--> [行情网关]
                            │
                            ↓ 解析、归一化
                      [Kafka topic: market]
                            │
              ┌─────────────┼─────────────┐
              ↓             ↓             ↓
        [WS 服务 A]    [WS 服务 B]    [WS 服务 C]
        客户端 1-3 万  客户端 3-6 万  客户端 6-10 万
```

**关键设计**：
- **广播**而不是单播——一只股票更新，所有订阅者收到
- **房间/频道**机制——客户端 `SUBSCRIBE stock:AAPL`
- **跨实例路由**——用 Kafka / Redis Pub/Sub 在 WS 节点间分发

### 5.2 群聊

**需求**：N 人群聊，一个人发消息，其他人全收到。

**架构**：

```
[用户 A 发消息] → [WS 服务] → [Kafka topic: room-123]
                                     │
                  ┌──────────────────┼──────────────────┐
                  ↓                  ↓                  ↓
            [WS 服务 1]        [WS 服务 2]        [WS 服务 3]
            推送 B              推送 C              推送 D
```

**关键设计**：
- 群消息 → 推送到群对应的 topic
- 所有 WS 服务订阅自己负责的群的 topic
- **每个 WS 服务只推**自己持有的连接

### 5.3 房间/频道机制

**大多数 WS 框架都支持**——客户端订阅频道：

```javascript
// 客户端
ws.send(JSON.stringify({ type: 'subscribe', channel: 'stock:AAPL' }));
ws.send(JSON.stringify({ type: 'subscribe', channel: 'room:42' }));

// 服务端
ws.on('message', (data) => {
  const { type, channel } = JSON.parse(data);
  if (type === 'subscribe') {
    channelManager.subscribe(ws, channel);
  }
});
```

## 六、常用框架

### 6.1 框架对比

| 框架 | 语言 | 特点 |
|------|------|------|
| **ws** | Node.js | 极简、底层 |
| **Socket.IO** | Node.js | **最流行**，自动重连/房间/降级到长轮询 |
| **uWebSockets.js** | Node.js / C++ | 极致性能（10x ws）|
| **gorilla/websocket** | Go | Go 主流选择 |
| **Centrifugo** | Go | **专门的实时消息服务器**，独立部署 |
| **Netty** | Java | 高性能、复杂 |
| **Spring WebSocket** | Java | Spring 集成 |
| **FastAPI WebSocket** | Python | FastAPI 集成 |
| **websockets** | Python (asyncio) | 主流选择 |
| **Phoenix Channels** | Elixir | 极强并发 |

### 6.2 Socket.IO（Node.js 最流行）

```javascript
const io = require('socket.io')(3000);

io.on('connection', (socket) => {
  console.log('连接:', socket.id);
  
  // 房间订阅
  socket.on('join-room', (roomId) => {
    socket.join(roomId);
  });
  
  // 群发到房间
  socket.on('room-message', ({ roomId, msg }) => {
    io.to(roomId).emit('message', msg);
  });
  
  // 全员广播
  io.emit('global', '系统通知');
  
  // 单独发给某人
  io.to(socketId).emit('private', 'hi');
  
  socket.on('disconnect', () => {
    console.log('断开:', socket.id);
  });
});
```

**客户端**：

```javascript
const socket = io('https://example.com');

socket.on('connect', () => {
  socket.emit('join-room', 'room-42');
});

socket.on('message', (msg) => {
  console.log('收到:', msg);
});
```

**优势**：
- 自动重连
- 房间/命名空间
- 降级到长轮询（兼容老浏览器）
- **ack 机制**确认消息送达

### 6.3 ws（Node.js 极简版）

```javascript
const WebSocket = require('ws');
const wss = new WebSocket.Server({ port: 8080 });

wss.on('connection', (ws) => {
  ws.on('message', (data) => {
    // 广播给所有人
    wss.clients.forEach(client => {
      if (client.readyState === WebSocket.OPEN) {
        client.send(data);
      }
    });
  });
});
```

**优势**：极简、性能好（仅次于 uWebSockets）
**劣势**：没有房间、自动重连、ack 等高级功能——**自己实现**

### 6.4 Centrifugo（独立实时消息服务器）

```
[业务服务] --HTTP/gRPC/Kafka--> [Centrifugo] --WebSocket--> [客户端]
              发消息                广播、房间、鉴权
```

**优势**：
- 业务服务和实时服务**解耦**
- 自带鉴权、JWT、Channel 权限
- 支持 WebSocket / SSE / HTTP-streaming
- 横向扩展简单（多实例 + Redis）

## 七、背压 / 心跳 / 断线重连

### 7.1 心跳（Ping/Pong）

**目的**：保持连接活跃 + 检测对端是否还活着。

```javascript
// 服务端定期 ping
setInterval(() => {
  wss.clients.forEach((ws) => {
    if (!ws.isAlive) return ws.terminate();
    ws.ping();
  });
}, 30000);

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
});
```

### 7.2 背压（Backpressure）

**问题**：服务端发消息太快，客户端处理不过来。

**表现**：客户端 buffer 堆积 → 内存爆。

**解决**：
- **TCP 滑动窗口**自动处理
- 客户端**主动限速**
- 监控**socket.bufferedAmount**——> 1MB 暂停发送
- 服务端**丢弃非关键消息**（如行情变化快时合并推送）

```javascript
// 客户端检查背压
if (ws.bufferedAmount > 1024 * 1024) {
  ws.pause();  // 暂停接收
}
```

### 7.3 断线重连

**客户端**：

```javascript
class ResilientWS {
  constructor(url) {
    this.url = url;
    this.connect();
  }
  
  connect() {
    this.ws = new WebSocket(this.url);
    
    this.ws.onopen = () => {
      console.log('已连接');
      this.retryDelay = 1000;
      // 重新订阅之前的频道
      this.resubscribe();
    };
    
    this.ws.onclose = () => {
      console.log(`断开，${this.retryDelay}ms 后重连`);
      setTimeout(() => this.connect(), this.retryDelay);
      this.retryDelay = Math.min(this.retryDelay * 2, 30000);  // 指数退避
    };
    
    this.ws.onmessage = (e) => this.handleMessage(e.data);
  }
  
  send(data) {
    if (this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(data);
    } else {
      // 排队等连接恢复
      this.queue.push(data);
    }
  }
}
```

**Socket.IO 内置自动重连**——不用手写。

### 7.4 消息确认（ack）

**问题**：客户端收到消息但没处理崩溃了。

**解决**：
- **业务 ack**——客户端收到后回 ack，服务端重试
- **消息 ID**——去重
- **断线补发**——重连时拉离线消息

## 八、集群下的 WebSocket

**单机能处理几十万连接**，但要**横向扩展**怎么办？

### 8.1 挑战

- 用户 A 连接到服务器 1
- 用户 B 连接到服务器 2
- A 给 B 发消息——B 在另一台服务器

### 8.2 解法

**方案 1：Redis Pub/Sub**

```
[WS 服务 1]  [WS 服务 2]  [WS 服务 3]
    ↕           ↕           ↕
[Redis Pub/Sub channel: chat:room-42]
```

- 服务 1 收到 A 的消息 → 发到 Redis channel
- 所有 WS 服务都订阅 channel → 自己负责的连接是否在房间里，是就推

**方案 2：Kafka（更稳）**

```
[WS 服务 1]  [WS 服务 2]  [WS 服务 3]
    ↕           ↕           ↕
[Kafka topic: chat-events]
```

- 消息写到 Kafka，所有 WS 服务消费
- Kafka 保证消息**不丢**

**方案 3：一致性哈希（Sticky Session）**

- 用户**总是**连到同一台服务器
- Nginx `ip_hash` 负载均衡
- 缺点：扩缩容时要 rehash

### 8.3 推荐：Redis Pub/Sub（小）/ Kafka（大）

## 九、Nginx 反向代理 WebSocket

```nginx
# 必须设置 Upgrade 和 Connection 头
upstream ws_backend {
  server 10.0.0.1:8080;
  server 10.0.0.2:8080;
}

server {
  listen 80;
  server_name ws.example.com;
  
  location / {
    proxy_pass http://ws_backend;
    
    # WebSocket 关键 header
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    
    # 长连接超时
    proxy_read_timeout 600s;  # 10 分钟
    proxy_send_timeout 600s;
  }
}
```

> **关键**：`Upgrade` 和 `Connection: upgrade` 两个 header 不传，Nginx 不会升级协议。

## 十、实战代码

### 10.1 Node.js + ws + 房间广播

```javascript
const WebSocket = require('ws');

const wss = new WebSocket.Server({ port: 8080 });

// 房间：name → Set<ws>
const rooms = new Map();

function joinRoom(ws, roomName) {
  if (!rooms.has(roomName)) rooms.set(roomName, new Set());
  rooms.get(roomName).add(ws);
  ws._rooms = ws._rooms || new Set();
  ws._rooms.add(roomName);
}

function broadcastToRoom(roomName, data) {
  const room = rooms.get(roomName);
  if (!room) return;
  const msg = JSON.stringify(data);
  room.forEach(client => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(msg);
    }
  });
}

wss.on('connection', (ws) => {
  ws.on('message', (raw) => {
    const { type, room, data } = JSON.parse(raw);
    
    if (type === 'join') {
      joinRoom(ws, room);
    } else if (type === 'message') {
      broadcastToRoom(room, { type: 'message', from: ws._id, data });
    }
  });
  
  ws.on('close', () => {
    // 清理房间
    if (ws._rooms) {
      ws._rooms.forEach(r => rooms.get(r)?.delete(ws));
    }
  });
});
```

### 10.2 Python (asyncio + websockets)

```python
import asyncio
import websockets
import json

rooms = {}  # room_name -> set of websockets

async def handle(ws):
    try:
        async for raw in ws:
            data = json.loads(raw)
            if data['type'] == 'join':
                rooms.setdefault(data['room'], set()).add(ws)
            elif data['type'] == 'message':
                # 广播
                msg = json.dumps({'type': 'message', 'data': data['data']})
                if data['room'] in rooms:
                    await asyncio.gather(*[c.send(msg) for c in rooms[data['room']]])
    finally:
        # 清理
        for r in rooms.values():
            r.discard(ws)

async def main():
    async with websockets.serve(handle, 'localhost', 8080):
        print('WS 服务启动')
        await asyncio.Future()  # 永久运行

asyncio.run(main())
```

## 速查表

| 场景 | 选 |
|------|---|
| Node.js 通用 | Socket.IO（功能全）/ ws（极简）|
| Go 通用 | gorilla/websocket + Go 标准库 |
| Java 高性能 | Netty |
| Python 异步 | websockets / FastAPI WebSocket |
| 独立实时服务 | Centrifugo |
| 客户端要发 | WebSocket |
| 只服务端推 | SSE |
| 老浏览器 | 短轮询 / Socket.IO（自动降级）|

## 常见陷阱

- **❌ WebSocket 不做心跳**：NAT 路由会断开空闲连接。**30 秒 ping 一次**。
- **❌ 客户端没断线重连**：网络抖动就断。**用 Socket.IO 或自己写**。
- **❌ 不限制每用户连接数**：一个用户开 100 个 tab = 100 个连接。**服务端限流**。
- **❌ 消息不确认**：客户端崩了消息丢。**ack 机制 + 重发**。
- **❌ 不监控连接数**：10 万连接突然 8 万不知道为啥掉。**实时监控**。
- **❌ Nginx 后面跑 WS 没配 Upgrade header**：握手不通过。**必加 4 个 header**。
- **❌ 集群里用本地内存存房间**：用户 A、B 在不同机器互发不到。**用 Redis/Kafka 分发**。
- **❌ CPU 密集操作在事件循环里**：Node.js 直接卡死。**用 Worker Threads 异步处理**。
- **❌ 大消息**：每帧几 MB——**WS 适合小消息**。**大文件用 HTTP + Range**。

## 小结

- **WebSocket = 双向长连接**——适合实时场景（聊天/行情/协作）
- **握手 = HTTP Upgrade**——101 Switching Protocols
- **服务端怎么处理连接？**
  - 线程模型：几乎不用
  - **协程模型**（Go）：每连接一个 goroutine
  - **事件循环**（Node.js）：单线程 epoll，靠回调
  - **多 Reactor**（Netty）：分 IO 线程和业务线程
- **房间/频道**：订阅机制——一个客户端可订阅多个频道
- **集群方案**：Redis Pub/Sub（小）/ Kafka（大）
- **必备功能**：心跳、背压、断线重连、ack
- **Nginx 反代**：必加 `Upgrade` 和 `Connection: upgrade` header

下一章讲 HTTP 协议演进——HTTP 1.0/1.1/2.0/3.0 的区别和配置，详见 [11 - HTTP 协议演进](/server-base/11-HTTP协议演进)。
