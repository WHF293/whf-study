# 第 16 章：流式响应与 WebSocket

## 本章概述

> 「一秒钟内给出首字」是 LLM 应用的生死线。NestJS 里你会用 `StreamableFile`、`res.write()` 分块输出，或 `@Sse()` 装饰器做服务器推送，实时双向则上 `@WebSocketGateway()`。FastAPI 把这三件事都做成了「一等公民」：`StreamingResponse` 接受**生成器**、SSE 只是换一个 `media_type`、WebSocket 则是 `@app.websocket` 装饰器 + 显式的 `accept/receive/send` 流程。本章核心对照点：**Nest 的 Gateway 是「类 + 事件回调」模型，FastAPI 的 WebSocket 是「路由 + 显式循环」模型**--前者框架替你管理连接，后者你自己握住连接的完整生命周期。

## 16.1 StreamingResponse：生成器即流

NestJS 的流式输出依赖底层 Express 的分块响应：

```typescript
// NestJS：手动 res.write 分块
@Get('report')
getReport(@Res() res: Response) {
  res.setHeader('Content-Type', 'text/plain');
  for (const chunk of bigData()) {
    res.write(chunk);          // 逐块写出
  }
  res.end();
}
```

FastAPI 的 `StreamingResponse` 接受**任何迭代器/生成器**，框架逐个取出并推给客户端：

```python
from fastapi import FastAPI
from fastapi.responses import StreamingResponse
import time

app = FastAPI()

def generate_report():
    """同步生成器：每产出一行，客户端就立即收到一行"""
    for i in range(5):
        time.sleep(1)                      # 模拟耗时计算
        yield f"第 {i + 1} 行结果\n"       # yield 即推送，不等全部完成

@app.get("/report")
def report():
    return StreamingResponse(
        generate_report(),                 # 生成器作为响应体
        media_type="text/plain",
    )
```

关键差异一览：

| | NestJS | FastAPI |
| :-- | :--- | :--- |
| 写出方式 | `res.write()` 手动调用 | 生成器 `yield`，框架驱动 |
| 与平台耦合 | 绑定 Express/Fastify 的 Response 对象 | 只依赖迭代器协议，框架无关 |
| 异步流 | `res.write` + 手动 await | `async def` + `async for`，天然整合 |
| 文件流 | `StreamableFile` | `FileResponse`（自动支持 Range） |

异步生成器（推荐，真实项目多为 IO 密集）：

```python
async def generate_rows():
    async for row in fake_db_cursor():    # 异步游标逐行产出
        yield row

@app.get("/rows")
async def rows():
    return StreamingResponse(generate_rows(), media_type="text/plain")
```

> **心智迁移**：Nest 里「流」是你拿着 `res` 一勺一勺喂；FastAPI 里「流」是你声明一个生成器，框架当你的「喂食员」。你只负责**产出数据的节奏**，传输细节（分块编码、背压）交给框架。

## 16.2 SSE：换一个 media_type 的事

SSE（Server-Sent Events）在 FastAPI 里没有任何专用抽象，就是 `StreamingResponse` + 约定的报文格式 `text/event-stream`：

```python
import asyncio

@app.get("/events")
async def sse_events():
    async def event_stream():
        while True:
            data = await get_latest_status()      # 异步拉取最新状态
            # SSE 报文格式：data: 开头，两个换行结尾（协议约定，不是框架 API）
            yield f"data: {data}\n\n"
            await asyncio.sleep(2)                # 每 2 秒推一次

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",           # 唯一的"SSE 配置"
        headers={"Cache-Control": "no-cache"},    # 防代理缓冲
    )
```

对照 NestJS 的 `@Sse()` 装饰器：

```typescript
// NestJS：专用装饰器 + Observable，框架帮你组装 event-stream 报文
@Sse('events')
events(): Observable<MessageEvent> {
  return interval(2000).pipe(map(() => ({ data: getLatestStatus() })));
}
```

| | NestJS `@Sse()` | FastAPI |
| :-- | :--- | :--- |
| 声明方式 | 专用装饰器 | 普通 `StreamingResponse` + media_type |
| 数据源 | RxJS Observable | async 生成器 |
| 报文组装 | 框架完成 | 自己拼 `data: ...\n\n` |
| 心跳/断线 | 需额外处理 | 需额外处理 |

> 前端消费端完全一致：`new EventSource('/events')` + `onmessage`。服务端换框架，客户端代码一行不用改。

## 16.3 实战：流式返回 LLM 生成的逐段文本

LLM 场景的标准链路：**上游异步产 token，下游逐 token 转发**。FastAPI 里就是一个 async 生成器做管道：

```python
import httpx

@app.get("/chat")
async def chat(q: str):
    async def token_stream():
        """把上游 LLM 的流式响应逐段转发给客户端"""
        async with httpx.AsyncClient() as http:
            async with http.stream("POST", "https://api.llm.example/v1/chat") as upstream:
                async for chunk in upstream.aiter_text():   # 异步逐段读取
                    yield chunk                              # 立即转发，不做缓冲

    return StreamingResponse(
        token_stream(),
        media_type="text/plain; charset=utf-8",
        headers={"X-Accel-Buffering": "no"},   # 告诉 nginx 别缓冲（见 16.7 与第 18 章）
    )
```

对照 Node 侧的两种等价实现：

```typescript
// Express：axios stream + res.write 手动搬运
const upstream = await axios.post(llmUrl, body, { responseType: 'stream' });
upstream.data.on('data', (chunk) => res.write(chunk));
upstream.data.on('end', () => res.end());

// 或者 NestJS 常见的 fetch 写法
const resp = await fetch(llmUrl);
for await (const chunk of resp.body) {   // ReadableStream 异步迭代
  res.write(chunk);
}
```

| 概念 | Node | FastAPI/Python |
| :-- | :--- | :--- |
| 逐段读上游 | `for await (chunk of resp.body)` | `async for chunk in upstream.aiter_text()` |
| 逐段写下游 | `res.write(chunk)` | `yield chunk` |
| 流式 HTTP 客户端 | axios `{responseType:'stream'}` / fetch | `httpx.AsyncClient().stream()` |

> **两个坑**：一是中间层（nginx、云网关）默认会缓冲响应再一次性下发，务必加 `X-Accel-Buffering: no` 或配置 `proxy_buffering off`，否则「流式」名存实亡；二是生成器里抛异常时客户端会收到不完整响应，生产上要在生成器内 try/except 并 `yield` 一段错误标记后 return。

## 16.4 WebSocket 端点：装饰器路由 vs 类事件

NestJS 的 WebSocket 是 `@nestjs/websockets` + `@WebSocketGateway()` 的**类事件模型**：

```typescript
// NestJS：Gateway 类，框架自动管理连接并派发事件
@WebSocketGateway(8080)
export class ChatGateway {
  @WebSocketServer() server: Server;              // 框架注入的全局 server

  handleConnection(client: Socket) { ... }        // 生命周期钩子：连接建立
  handleDisconnect(client: Socket) { ... }        // 生命周期钩子：连接断开

  @SubscribeMessage('chat')                       // 消息即事件
  onChat(client: Socket, payload: string): void {
    this.server.emit('chat', payload);            // 广播
  }
}
```

FastAPI 的 WebSocket 是**路由 + 显式循环**模型，没有事件派发，连接的每一步都由你显式调用：

```python
from fastapi import FastAPI, WebSocket, WebSocketDisconnect

app = FastAPI()

@app.websocket("/ws")                 # 也是一个"路由"，装饰器注册
async def websocket_endpoint(ws: WebSocket):     # 参数即连接对象
    await ws.accept()                 # 1. 显式接受握手（也可拒绝，见 16.7）
    while True:
        data = await ws.receive_text()           # 2. 显式等待一条消息
        await ws.send_text(f"echo: {data}")      # 3. 显式回一条消息
```

两种模型的本质差异：

| 维度 | NestJS Gateway | FastAPI WebSocket |
| :-- | :--- | :--- |
| 组织形式 | 一个类，多个事件方法 | 一个函数，一条连接的主循环 |
| 连接管理 | 框架 + socket.io 托管 | 自己 accept/close、自己存连接 |
| 消息模型 | `@SubscribeMessage('事件名')` 派发 | 自己 `receive` 后按内容路由 |
| 协议 | 默认 socket.io（私有协议） | 原生 WebSocket 标准 |
| 广播 | `server.emit`（房间/命名空间内置） | 自写 ConnectionManager（见 16.6） |
| 断线感知 | `handleDisconnect` 钩子 | `WebSocketDisconnect` 异常 |

> **心智迁移**：Nest 的 Gateway 像入住酒店--前台（框架）替你登记、退房、传话；FastAPI 的 WebSocket 像露营--帐篷（连接）自己搭自己收，但**每一晚发生了什么你全程在场**。显式模型的回报是：没有隐藏魔法，连接生命周期一目了然；代价是广播、房间这类基础设施要自己搭（也就二十行，见下节）。

## 16.5 全流程 API：accept / receive / send / close

```python
from fastapi import WebSocket

@app.websocket("/ws/{room}")
async def chat(ws: WebSocket, room: str):        # 路径参数与 HTTP 路由同语法
    await ws.accept()                            # 完成 WebSocket 握手（101 响应）

    # 发送各类型消息
    await ws.send_text("欢迎")                    # 纯文本
    await ws.send_bytes(b"\x01\x02")             # 二进制
    await ws.send_json({"type": "system", "msg": f"房间 {room}"})   # JSON

    while True:
        # 接收：不同类型用不同方法，收文本也 JSON 也行
        data = await ws.receive_text()           # 或 receive_json() / receive_bytes()
        if data == "bye":
            await ws.close(code=1000)            # 主动关闭（1000 = 正常关闭）
            break
        await ws.send_text(data)
```

**鉴权**：WebSocket 浏览器 API 不能自定义 header，token 通常走查询参数或首条消息，且**拒绝要发生在 accept 之前**：

```python
@app.websocket("/ws")
async def secure_ws(ws: WebSocket, token: str = ""):      # token 放在 ?token=xxx
    user = verify_token(token)                             # 复用第 11 章的 JWT 校验
    if user is None:
        await ws.close(code=1008)                          # 1008 = 策略违反
        return
    await ws.accept()                                      # 通过才握手
```

> 对照 Nest：Guard 在 Gateway 上也能用（`@UseGuards` 挂在类/方法上），FastAPI 没有 WebSocket 专用 Guard，鉴权逻辑就写在函数开头——这正是显式模型的又一体现。

## 16.6 ConnectionManager：自己搭广播与房间

Nest 里 `server.to(room).emit(...)` 开箱即用，FastAPI 需要一个手写的管理器（官方文档推荐的标准写法）：

```python
from collections import defaultdict

class ConnectionManager:
    """连接管理器：自己维护「房间 -> 连接列表」的映射"""

    def __init__(self):
        self.rooms: dict[str, list[WebSocket]] = defaultdict(list)

    async def connect(self, room: str, ws: WebSocket):
        await ws.accept()
        self.rooms[room].append(ws)              # 相当于 socket.io 的 join(room)

    def disconnect(self, room: str, ws: WebSocket):
        self.rooms[room].remove(ws)              # 相当于 leave(room)

    async def broadcast(self, room: str, message: dict):
        """对房间内所有连接广播 -- 相当于 server.to(room).emit('msg', data)"""
        dead: list[WebSocket] = []
        for ws in self.rooms[room]:
            try:
                await ws.send_json(message)
            except RuntimeError:                  # 发送失败视为已断开
                dead.append(ws)
        for ws in dead:                           # 顺手清理死连接
            self.disconnect(room, ws)

manager = ConnectionManager()

@app.websocket("/ws/chat/{room}")
async def chat_room(ws: WebSocket, room: str):
    await manager.connect(room, ws)
    try:
        while True:
            data = await ws.receive_json()
            await manager.broadcast(room, {"sender": data.get("sender"),
                                          "msg": data.get("msg")})
    except WebSocketDisconnect:
        manager.disconnect(room, ws)              # 相当于 handleDisconnect
        await manager.broadcast(room, {"type": "system", "msg": "有人离开了"})
```

对照表：

| socket.io / Nest 能力 | ConnectionManager 实现 |
| :-- | :--- |
| `server.emit(...)` 全局广播 | 遍历所有房间所有连接 |
| `server.to(room).emit(...)` | `manager.broadcast(room, msg)` |
| `client.join/leave(room)` | `rooms[room]` 列表的 append/remove |
| `handleDisconnect` | `except WebSocketDisconnect` 分支 |
| 命名空间（namespace） | 再加一层 dict 键，或多个 manager 实例 |

> **多 worker 警报**：这个 manager 是**进程内字典**。一旦像第 18 章那样 `--workers 4` 起四个进程，不同进程里的连接互相看不见，广播会丢一半。跨进程广播需要 Redis Pub/Sub 这类外部队列做中继--这与 Node cluster 下 socket.io 需要 `@socket.io/redis-adapter` 是同一个问题、同一个解法。

## 16.7 断线与异常处理

WebSocket 的异常处理走**异常即信号**的路子：

```python
from fastapi import WebSocket, WebSocketDisconnect

@app.websocket("/ws")
async def robust_ws(ws: WebSocket):
    await ws.accept()
    try:
        while True:
            data = await ws.receive_text()
            try:
                await handle_message(data)          # 业务异常单独兜住，不断连接
            except ValueError as e:
                await ws.send_json({"type": "error", "msg": str(e)})
    except WebSocketDisconnect as e:
        # 客户端断开：code 1000 正常关闭，1001 页面刷新/跳转，1006 异常断开
        print(f"连接断开: code={e.code}")
    except Exception:
        # 未知异常：尽力礼貌关闭再让异常冒泡记录日志
        await ws.close(code=1011)                   # 1011 = 服务端内部错误
        raise
```

需要检查的要点：

- **`WebSocketDisconnect` 是正常流程的一部分**，不是错误--没有它 `while True` 循环永远不会停。
- **`receive_*` 与 `close` 都可能抛异常**：对端已断开时再 receive 会抛 `WebSocketDisconnect`，再 send 会抛 `RuntimeError`。所以 16.6 的 broadcast 里要 try 包裹 send。
- **客户端重连**是前端职责（浏览器原生 WebSocket 不自动重连），服务端把 `on reconnect` 当作全新连接处理即可。socket.io 的自动重连+事件补偿是它的私有增强，原生协议没有。
- **测试**：第 15 章的 TestClient 同样支持 WebSocket--`with client.websocket_connect("/ws") as ws: ws.send_text("hi"); assert ws.receive_text() == "echo: hi"`，集成测试无需起真服务器。

## 常见陷阱与最佳实践

- **在同步生成器里做阻塞 IO 还不换线程**：同步 `def` 生成器整体跑在线程池里没问题，但混进 `async def` 生成器就会卡事件循环--流式场景每卡一次，所有正在流式传输的客户端一起卡。
- **SSE 报文格式写错**：`data:` 后必须有内容，结尾必须是 `\n\n`（两个换行）。少一个换行客户端就收不到事件，且没有任何报错。
- **忘了 `X-Accel-Buffering: no`**：nginx 默认缓冲整个响应，「流式」变成「等完了一次性给」。SSE 同理还要 `proxy_read_timeout` 调大，否则长连接被网关掐断。
- **accept 之前就 send**：握手未完成就发送会抛错。鉴权失败的拒绝路径是 `close(code)`，不是发送错误消息。
- **多 worker 下的内存版 ConnectionManager**：连接分属不同进程，广播静默丢失。要么单 worker 跑 WebSocket 服务，要么上 Redis Pub/Sub。
- **无限循环没有退出条件**：`while True` 必须依赖 `WebSocketDisconnect` 退出；在循环外再包一层 `try/finally` 做连接表清理，防止连接对象泄漏。
- **用 WebSocket 传大文件**：WebSocket 消息整体驻留内存，大文件走 HTTP 分块下载（`FileResponse` 支持断点续传），WebSocket 只做信令。

## 速查表

```
任务                          关键代码
──────────────────────────────────────────────────────────────────
流式响应                      StreamingResponse(gen(), media_type="text/plain")
异步生成器                    async def g(): ... yield chunk
SSE                           media_type="text/event-stream"，报文 f"data: {x}\n\n"
转发上游流                    async for c in resp.aiter_text(): yield c
禁用代理缓冲                  headers={"X-Accel-Buffering": "no"}
WebSocket 端点                @app.websocket("/ws")
接受握手                      await ws.accept()
收文本 / 收 JSON              await ws.receive_text() / receive_json()
发文本 / 发 JSON              await ws.send_text(s) / send_json(obj)
关闭连接                      await ws.close(code=1000)
客户端断开                    except WebSocketDisconnect as e: e.code
广播（自建）                  ConnectionManager.rooms + send_json 循环
握手前拒绝                    await ws.close(code=1008)（未 accept 时）
测试 WebSocket                with client.websocket_connect("/ws") as ws
```

## 小结

- `StreamingResponse` 接受（异步）生成器，`yield` 即推送--Nest 里 `res.write()` 的职责在这里由框架代劳。
- SSE 没有专用抽象：`text/event-stream` + `data: ...\n\n` 报文约定即可，消费端与 `@Sse()` 场景完全一致。
- LLM 流式转发的公式：`async for chunk in 上游流: yield chunk`，注意禁用中间层缓冲。
- WebSocket 是「路由 + 显式循环」模型，与 Nest Gateway 的「类 + 事件」模型相对；accept/receive/send/close 全部显式调用。
- 广播与房间需要手写 ConnectionManager（约二十行），跨进程广播要 Redis Pub/Sub，与 Node cluster 下 socket.io 的处境相同。
- 断线处理靠 `WebSocketDisconnect` 异常而非钩子，业务异常与连接异常要分开捕获。

流式与实时通了，回头看看 FastAPI 一直在默默送你的另一份大礼--零配置生成的 OpenAPI 文档，以及如何把它调教成团队级的接口契约。下一章见 [自动文档与 OpenAPI](/fastapi/17-自动文档与OpenAPI)。
