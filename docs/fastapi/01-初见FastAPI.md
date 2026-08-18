# 第 1 章：初见 FastAPI：两个框架的一次对话

## 本章概述

> 一切从「跑起来」开始。本章你将写出第一个 FastAPI 应用，并用 NestJS 的启动流程做逐行对照--NestJS 需要 `main.ts` + `AppModule` + `NestFactory` 三件套，FastAPI 只需要一个 `FastAPI()` 实例。看完本章你会明白：**NestJS 的启动是在组装一棵依赖树，FastAPI 的启动是在声明一个应用对象**。前者重仪式，后者重直接，但殊途同归。

## 1.1 第一个应用：5 行代码 vs 3 个文件

先看 NestJS 的最小应用（回忆一下脚手架生成的样子）：

```typescript
// app.controller.ts
import { Controller, Get } from '@nestjs/common';

@Controller()
export class AppController {
  @Get()
  getHello(): string {
    return 'Hello Nest!';
  }
}

// app.module.ts
import { Module } from '@nestjs/common';
import { AppController } from './app.controller';

@Module({
  controllers: [AppController], // 控制器必须注册到模块才生效
})
export class AppModule {}

// main.ts
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  await app.listen(3000);
}
bootstrap();
```

三个文件、三层组装：控制器注册进模块、模块交给工厂、工厂创建应用。这是 NestJS 的 Angular 血统--**一切先注册，再使用**。

再看 FastAPI 的同等实现，新建 `main.py`：

```python
# main.py -- FastAPI 最小应用
from fastapi import FastAPI

# 1. 创建应用实例（相当于 NestFactory.create 的产物，但没有 Module 注册环节）
app = FastAPI()

# 2. 装饰器直接把函数注册为路由（相当于 @Controller + @Get 合体）
@app.get("/")
def read_root():
    return {"message": "Hello FastAPI!"}
```

运行（相当于 `npm run start:dev`）：

```bash
fastapi dev main.py
```

打开 `http://127.0.0.1:8000`，返回 `{"message": "Hello FastAPI!"}`。**就这么多**。

> **关键认知**：NestJS 的 `@Controller` 只是标记，路由真正生效靠 `@Module` 的 `controllers` 数组注册；FastAPI 的 `@app.get` 装饰那一刻路由就已注册完毕。没有「先声明后装配」的两步走。这就像 NestJS 是先领结婚证再办婚礼，FastAPI 是领证当天婚礼就办完了。

## 1.2 两个「意外之喜」：自动文档与交互式调试

启动后打开这两个地址：

| 地址 | 是什么 | NestJS 对应 |
| :--- | :--- | :--- |
| `http://127.0.0.1:8000/docs` | Swagger UI 交互文档，**可直接发请求测试** | 需装 `@nestjs/swagger` 并配置一大堆 |
| `http://127.0.0.1:8000/redoc` | ReDoc 阅读型文档 | 无内置对应 |

NestJS 里要让 Swagger 工作你需要：`npm install @nestjs/swagger`、在 `main.ts` 里 `SwaggerModule.setup()`、给每个 DTO 加 `@ApiProperty()`。而 FastAPI 从你的**类型标注和 Pydantic 模型**自动推导出全部文档--这是「类型驱动」设计的第一次亮相，后面 Pydantic 章节会展开。

> 现在就可以试试：打开 `/docs`，展开 `GET /`，点 **Try it out** -> **Execute**。在写任何测试代码之前，这就是你最快的手动调试入口。

## 1.3 启动流程对照：谁在伺服 HTTP？

NestJS 默认跑在 Express（或 Fastify）之上，你写的是「框架之上的框架」：

```
NestJS:  Node http -> Express -> Nest 路由树 -> Guard -> Pipe -> Controller
FastAPI: Uvicorn(ASGI 服务器) -> Starlette -> FastAPI 路由 -> 依赖项 -> 处理函数
```

FastAPI 同样是分层构筑：**Uvicorn** 是 HTTP 服务器（相当于 Node 的 `http` 模块 + 进程管理），**Starlette** 提供 ASGI 微框架能力（相当于 Express 的路由与中间件层），**FastAPI** 在其上加了 Pydantic 校验、依赖注入、OpenAPI 生成。

| 层 | FastAPI 世界 | Node 世界 | 职责 |
| :--- | :--- | :--- | :--- |
| HTTP 服务器 | Uvicorn | Node `http` / `node:cluster` | 接收连接、解析报文 |
| 微框架 | Starlette | Express / Fastify | 路由、中间件、Request/Response 抽象 |
| 工程框架 | FastAPI | NestJS | 校验、DI、文档、结构化 |

> **心智迁移**：NestJS 也可以换底座（`NestFastifyApplication`），FastAPI 则把「底座可换」做成了标准协议--ASGI。任何 ASGI 服务器（Uvicorn、Hypercorn、Daphne）都能伺服任何 ASGI 应用。这相当于 Node 社区如果有一个统一的「HTTP 应用接口协议」。

## 1.4 路由函数：def 还是 async def？

FastAPI 处理函数有两种写法，这是 Python 与 Node 最大的直觉差异：

```python
# 写法一：同步函数（def）-- FastAPI 自动丢到线程池执行，不阻塞事件循环
@app.get("/sync")
def sync_endpoint():
    return {"type": "sync"}

# 写法二：异步函数（async def）-- 与 NestJS 的 async 方法一致，跑在事件循环里
@app.get("/async")
async def async_endpoint():
    return {"type": "async"}
```

NestJS 里所有 handler 天然返回 Promise，你没有选择。FastAPI 里两条路都通：

- `def`：适合调**同步**库（如同步 SQLAlchemy、requests），FastAPI 自动用线程池兜底
- `async def`：适合调**异步**库（如 httpx.AsyncClient、asyncpg），性能最优；但**一旦在 async def 里调了同步阻塞代码，整个服务会被卡死**

> **给 NestJS 老兵的提醒**：这是本系列第一个大坑。第 13 章会专门展开「什么时候用 def、什么时候用 async def」。现阶段记结论：**不确定就用普通 `def`，FastAPI 会保你平安**。

## 1.5 开发热重载与生产启动

开发模式（对应 `nest start --watch`）：

```bash
fastapi dev main.py            # 自动热重载，默认 8000 端口
fastapi dev main.py --port 3000
```

生产模式（对应 `node dist/main.js` + PM2 集群）：

```bash
uvicorn main:app --host 0.0.0.0 --port 8000 --workers 4
```

`main:app` 的意思是「`main.py` 文件里的 `app` 变量」--生产环境不用开发服务器，直接用 Uvicorn 并以多 worker 多进程跑（相当于 PM2 的 cluster 模式，但用的是 Python 的多进程）。`--workers 4` 表示起 4 个进程，充抵 Node 单线程需要 cluster 的场景。

> 对照表：

| 场景 | NestJS | FastAPI |
| :--- | :--- | :--- |
| 开发热重载 | `nest start --watch` | `fastapi dev main.py` |
| 生产启动 | `node dist/main.js` | `uvicorn main:app` |
| 多进程 | PM2 cluster / K8s 多 Pod | `--workers N` / K8s 多 Pod |
| 端口监听 | `app.listen(3000)` | `--port` 参数（代码里不写端口！） |

注意最后一行：NestJS 在代码里写死 `app.listen(3000)`，FastAPI 的 `main.py` 里**没有端口、没有启动代码**，端口交给 Uvicorn 命令行管理。应用与服务器的分离更彻底。

## 1.6 换个视角看「应用状态」

NestJS 里跨 handler 共享的对象（如配置、连接池）通常做成 Provider 注入。FastAPI 的轻量做法是挂到 `app.state`：

```python
from fastapi import FastAPI, Request

app = FastAPI()

@app.on_event("startup")  # 相当于 NestJS 的 onModuleInit 生命周期钩子
async def startup():
    app.state.version = "1.0.0"  # 挂载全局状态
    print("应用启动：初始化数据库连接池（示意）")

@app.on_event("shutdown")  # 相当于 onModuleDestroy
async def shutdown():
    print("应用关闭：释放资源")

@app.get("/version")
def get_version(request: Request):
    # Request 相当于 NestJS handler 里的 @Request() 装饰器取的原生请求
    return {"version": request.app.state.version}
```

> `on_event` 是早期写法，新项目推荐 `lifespan` 上下文管理器（第 8 章与中间件、生命周期一起讲）。这里先用它建立直觉：**NestJS 用生命周期钩子类方法，FastAPI 用注册到 app 上的函数**。

## 常见陷阱与最佳实践

- **在 `async def` 里调用同步阻塞库**：比如 `requests.get()`、同步 SQLAlchemy 查询。整个事件循环会被卡住，所有请求排队。要么换异步库，要么退回普通 `def`。
- **生产环境用 `fastapi dev` 启动**：`fastapi dev` 是开发服务器，性能与稳定性都不适合生产。生产用 `uvicorn` 或 `gunicorn -k uvicorn.workers.UvicornWorker`。
- **到处找 `main.ts` 等价物**：FastAPI 没有「组装根」的概念，`app` 实例在哪创建，哪就是入口。小项目全在一个文件，大项目第 12 章会讲怎么组织。
- **把 Python 当 TypeScript 硬写**：不要建 `controller/`、`service/`、`dto/` 三层空目录再开始。FastAPI 社区更倾向「从单文件开始，长出来再拆」。
- **忘记类型标注**：`def read_root()` 里不写返回类型没影响，但第 3 章起参数类型标注就是校验与文档的来源，是 FastAPI 的命根子。

## 速查表

```
任务                         关键代码
──────────────────────────────────────────────────────────────
创建应用                     app = FastAPI()
注册 GET 路由                @app.get("/")
返回 JSON                    直接 return dict（自动序列化）
开发运行（热重载）           fastapi dev main.py
生产运行                     uvicorn main:app --workers 4
交互式文档                   /docs（Swagger）、/redoc
取原生请求对象               handler 参数加 request: Request
挂全局状态                   app.state.xxx
启动/关闭钩子                @app.on_event("startup" / "shutdown")
```

## 小结

- NestJS 启动三件套（Controller -> Module -> Factory）在 FastAPI 里浓缩为 `FastAPI()` + 装饰器，注册即生效。
- 分层结构一一对应：Uvicorn ↔ Node http、Starlette ↔ Express、FastAPI ↔ NestJS。
- `/docs` 零配置可用，是类型驱动设计送的第一份礼物。
- 处理函数可选 `def` / `async def`：不确定时用 `def`，线程池兜底。
- 代码里不写端口、不写启动逻辑，启动交给 Uvicorn 命令行。

第一个应用跑起来了，但它只会返回写死的内容。下一章我们把路由系统讲透--`APIRouter` 如何对应 `@Controller`，路径、前缀、多文件组织怎么做--见 [路由与路径操作](/fastapi/02-路由与路径操作)。
