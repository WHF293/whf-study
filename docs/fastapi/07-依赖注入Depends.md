# 第 7 章：依赖注入：Depends

## 本章概述

> 依赖注入是 NestJS 的骨架：`@Injectable()` 标记服务、`providers` 数组注册、构造器参数接收，容器在运行时帮你组装一切。FastAPI 也有依赖注入，但**没有容器**--它用一个函数 `Depends()` 完成了同样的工作，甚至更多（Guards、 Pipes 的活儿它也能干）。本章要完成的最大心智转变是：**NestJS 是「先注册进容器，再从容器解析」，FastAPI 是「参数声明即依赖声明，框架按需调用」**。理解了这一点，你会发现自己写 NestJS 时那套 Service 分层直觉可以原样搬过来，只是语法从「装饰器 + 构造器」变成了「类型标注 + 默认值」。

## 7.1 函数即依赖：Depends() 基本用法

先回忆 NestJS 里注入一个 Service 的完整链路：

```typescript
// user.service.ts
import { Injectable } from '@nestjs/common';

@Injectable() // 1. 标记为可注入
export class UserService {
  private users = [{ id: 1, name: 'Alice' }];
  findOne(id: number) {
    return this.users.find((u) => u.id === id);
  }
}

// user.controller.ts
@Controller('users')
export class UserController {
  // 3. 构造器注入：容器解析 UserService 并塞进来
  constructor(private readonly userService: UserService) {}

  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.userService.findOne(id);
  }
}

// user.module.ts -- 2. 注册进模块，少了这步一切都是空谈
@Module({
  controllers: [UserController],
  providers: [UserService],
})
export class UserModule {}
```

三步走：标记 -> 注册 -> 构造器接收。FastAPI 把这三步压缩成了一个默认值参数：

```python
# main.py -- FastAPI 依赖注入最小示例
from fastapi import Depends, FastAPI

app = FastAPI()


# 一个普通函数就是一个「服务工厂」：谁被 Depends 指着，谁就是依赖
def get_user_service():
    return UserService()


class UserService:
    def __init__(self) -> None:
        self._users = [{"id": 1, "name": "Alice"}]

    def find_one(self, user_id: int) -> dict | None:
        return next((u for u in self._users if u["id"] == user_id), None)


@app.get("/users/{user_id}")
def read_user(
    user_id: int,
    # 关键：默认值 Depends(工厂函数) 声明「这个参数由框架调用工厂来填充」
    service: UserService = Depends(get_user_service),
):
    return service.find_one(user_id)
```

请求到达 `/users/1` 时，FastAPI 发现 `service` 参数挂着 `Depends(get_user_service)`，于是**自己调用** `get_user_service()`，把返回值塞给 `service`，再调用你的处理函数。没有注册环节，没有容器，没有装饰器标记--`Depends()` 指到哪，注入到哪。

> **关键认知**：NestJS 的注入单位是**类**（Token -> 类的映射），FastAPI 的注入单位是**可调用对象**（函数、类的构造器都行）。NestJS 像是从中央仓库领物资，FastAPI 像是现场点单现做。

现代写法推荐用 `Annotated` 类型标注（FastAPI 0.95+ 引入），编辑器体验更好、类型更完整：

```python
from typing import Annotated

@app.get("/users/{user_id}")
def read_user(
    user_id: int,
    service: Annotated[UserService, Depends(get_user_service)],  # 推荐：类型与依赖合一
):
    return service.find_one(user_id)
```

> 本书后续统一使用 `Annotated` 写法。老式「参数默认值」写法在所有版本都能跑，读旧代码时认识即可。

## 7.2 「没有容器」的心智转变

从 NestJS 迁移过来，最大的不适应不是语法，而是「容器去哪了」。对照着看：

| 维度 | NestJS | FastAPI |
| :-- | :--- | :--- |
| 声明方式 | `@Injectable()` 装饰器标记类 | 无需标记，任何可调用对象 |
| 注册方式 | `@Module({ providers: [...] })` | **无注册**，`Depends()` 指到即生效 |
| 解析时机 | 应用启动时构建容器，实例化依赖图 | **每个请求进来时**按需调用 |
| 实例生命周期 | 默认单例，常驻内存 | 默认每请求新建（除非你自己缓存） |
| 查找方式 | 按 Token（类 / 字符串 / Symbol） | 按你传入的函数对象本身 |

注意第 4 行：NestJS 的 `UserService` 默认是单例，`get_user_service()` 默认**每个请求调用一次**、返回新实例。想要「单例」语义？用 `functools.cache` 自己造：

```python
from functools import cache

@cache  # 相当于手动把工厂变成单例 -- 第一次调用后缓存结果
def get_config_service() -> ConfigService:
    return ConfigService(env="production")
```

> **心智迁移**：NestJS 容器替你管理了「什么时候建、建几个」，FastAPI 把这个决定权还给了你--默认请求级，想全局就加 `@cache`。少了魔法，多了两秒钟的思考。这也意味着 Python 的模块系统（`import`）天然承担了「Token 查找」的职责：能 import 到的，就能注入。

## 7.3 依赖嵌套：依赖树

NestJS 的 Provider 之间可以互相注入，形成依赖图。FastAPI 的依赖同样可以依赖其他依赖，形成一棵**依赖树**：

```python
from typing import Annotated

from fastapi import Depends, FastAPI, Header, HTTPException

app = FastAPI()


# 叶子依赖：从请求头解析 token（相当于 Passport 策略做的第一件事）
def extract_token(authorization: str = Header()) -> str:
    if not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="缺少 Bearer token")
    return authorization.removeprefix("Bearer ")


# 中间依赖：自己依赖 extract_token，也被下面的 handler 依赖
def get_current_user(token: Annotated[str, Depends(extract_token)]) -> dict:
    # 真实项目里这里会解码 JWT 并查库，此处示意
    if token != "secret-token":
        raise HTTPException(status_code=401, detail="token 无效")
    return {"id": 1, "name": "Alice", "role": "admin"}


# 顶层：处理函数。它看不到 extract_token，只声明自己要当前用户
@app.get("/me")
def read_me(user: Annotated[dict, Depends(get_current_user)]):
    return user
```

请求到达时，FastAPI 内省每个函数的签名，递归解析出整棵依赖树：

```
read_me
└── get_current_user
    └── extract_token        # 从 Header 取值 -> 校验 -> 抛 401 或返回 token
```

这和 NestJS 启动时解析 Provider 依赖图是同构的，区别只在时机：**NestJS 在启动时解析一次（容器缓存实例），FastAPI 在每个请求到来时解析一次**。

> 两个重要推论：一是**子依赖抛出的异常会直接中断请求**--`extract_token` 抛的 401 会一路向上冒泡，handler 根本不会执行，这正是 Guard 的行为；二是**每一层的参数都会被校验和转换**--`Header()`、`Query()`、`Path()` 这些「参数级依赖」可以出现在依赖函数的签名里，而不只限于 handler。

## 7.4 类作为依赖：__init__ 参数也能被注入

`Depends()` 里不一定放「工厂函数」，也可以直接放**类**--框架会调用它的构造器，并且**构造器的参数同样参与注入与解析**：

```python
from typing import Annotated

from fastapi import Depends, FastAPI

app = FastAPI()


class Pagination:
    # __init__ 的参数就像 handler 的参数一样被解析：
    # skip、limit 会成为查询参数，并自动完成类型转换与校验
    def __init__(self, skip: int = 0, limit: int = Query(default=100, le=200)):
        self.skip = skip
        self.limit = limit


@app.get("/items")
def list_items(pagination: Annotated[Pagination, Depends(Pagination)]):
    # 用类本身作为依赖：FastAPI 调用 Pagination(skip=..., limit=...)
    return {"skip": pagination.skip, "limit": pagination.limit}
```

「类自己依赖自己」的写法 `Depends(Pagination)` 有个更简洁的等价形式--**无参 `Depends()`**，表示「就用我标注的这个类」：

```python
@app.get("/items")
def list_items(pagination: Annotated[Pagination, Depends()]):  # 等价于 Depends(Pagination)
    return {"skip": pagination.skip, "limit": pagination.limit}
```

> 对照 NestJS：这相当于一个 `@Injectable()` 的 `PaginationService`，其构造参数却能像 Controller 参数一样接收 `@Query()`--NestJS 里你要自己写 Pipe 或 Factory Provider 才能做到，FastAPI 里这是默认行为。类依赖是把「可注入的值」和「参数解析」打包复用的利器，7.8 节的分页依赖会实战它。

## 7.5 依赖缓存：同一请求内只算一次

如果一棵依赖树里，同一个依赖被引用了多次（比如 `get_db` 同时被 `get_current_user` 和 handler 需要），FastAPI **在每个请求内只调用它一次**，后续引用拿缓存值：

```python
from typing import Annotated

from fastapi import Depends, FastAPI

app = FastAPI()

def get_db() -> dict:
    print("get_db 被调用")  # 打印一次还是两次？答案是：一次
    return {"connection": "db-session-obj"}


def get_user_repo(db: Annotated[dict, Depends(get_db)]) -> str:
    return f"repo holding {db['connection']}"


def get_order_repo(db: Annotated[dict, Depends(get_db)]) -> str:
    return f"order-repo holding {db['connection']}"


@app.get("/demo")
def demo(
    user_repo: Annotated[str, Depends(get_user_repo)],
    order_repo: Annotated[str, Depends(get_order_repo)],
):
    # get_db 在这棵树里被引用了两次，但只执行一次
    return {"user_repo": user_repo, "order_repo": order_repo}
```

对照 NestJS：这近似于 `Scope.REQUEST` 的 Provider--同一个请求内拿到同一个实例，请求结束丢弃。但 FastAPI 的缓存粒度是「依赖函数本身」，与 Provider 的多种 Scope 相比：

| 语义 | NestJS Scope | FastAPI 对应做法 |
| :-- | :--- | :--- |
| 应用级单例 | `Scope.DEFAULT`（默认） | 工厂函数加 `@functools.cache` |
| 请求级实例 | `Scope.REQUEST` | 默认行为（每请求调用 + 请求内缓存） |
| 每次注入新实例 | `Scope.TRANSIENT` | `Depends(get_x, use_cache=False)` |

`use_cache=False` 同时兼任了「Transient」和「同请求内确实需要多次执行」两种场景（例如一个依赖每次调用应当读取不同的东西时）。

## 7.6 yield 依赖：前置/后置逻辑，数据库会话的标准姿势

到目前为止的依赖函数都用 `return` 返回值。FastAPI 还支持在依赖里用 `yield`--**yield 之前的代码在 handler 之前执行，之后的代码在 handler 结束后执行**：

```python
from collections.abc import Generator

from fastapi import Depends, FastAPI

app = FastAPI()


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()          # ① 前置：开启数据库会话（handler 之前）
    try:
        yield db                 # ② 把会话交给 handler 使用
    finally:
        db.close()               # ③ 后置：无论成功还是异常，关闭会话


@app.get("/users/{user_id}")
def read_user(user_id: int, db: Session = Depends(get_db)):
    return db.get(User, user_id)
```

执行时序：

```
请求 -> [① 开会话] -> handler 执行 -> [③ 关会话] -> 返回响应 -> 后台任务
```

这段代码同时对应了 NestJS 里的**两个**概念：

- `yield` 前的部分 ≈ **Interceptor 的 pre-handle 段**（`next.handle()` 之前）
- `yield` 后的部分 ≈ **Interceptor 的 post-handle 段** + 资源清理（`onModuleDestroy` 的 finally 语义）

用 TypeScript 表达就是：

```typescript
// yield 依赖的语义等价物：一个包裹 handler 的拦截器
@Injectable()
export class DbSessionInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler) {
    const db = createSession();       // ① 前置
    this.requestHolder.set('db', db); //   塞给 handler（FastAPI 用 yield 值直接传）
    return next.handle().pipe(
      finalize(() => db.close()),     // ③ 后置：无论成败都关闭
    );
  }
}
```

三个必须记住的细节：

1. **异常不会被吞**：handler 里抛出的异常会从 `yield` 处「穿回」依赖函数。如果你写了 `except` 块又不想吞掉它，必须 `raise` 出去（FastAPI 文档专门警告过这个坑）。
2. **teardown 在响应发送前执行**（FastAPI 0.106+ 的行为）：所以 teardown 里抛 `HTTPException` 还来得及改变响应。而 `BackgroundTasks` 在响应**之后**执行，且后台任务拿到的依赖值在 teardown 前就已确定。
3. **`finally` 是铁律**：连接池泄漏十有八九是忘了 `try/finally`，流量高峰直接耗尽连接。

## 7.7 依赖的三级作用域：路由 / 路由器 / 全局

NestJS 的 `@UseGuards()` 可以贴在方法、控制器、全局（`APP_GUARD`）三级。FastAPI 的依赖同样有三级挂载点：

```python
from typing import Annotated

from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.routing import APIRouter

app = FastAPI()


# 一段鉴权逻辑：无 token 或 token 不对就 401
def verify_token(x_token: str = Header()) -> None:
    if x_token != "secret":
        raise HTTPException(status_code=401, detail="invalid token")


def verify_admin(x_role: str = Header()) -> None:
    if x_role != "admin":
        raise HTTPException(status_code=403, detail="admin only")


# ── 三级作用域对照 ──────────────────────────────────────────

# 级别三（全局）：应用创建时声明，对所有路由生效 -- 相当于 APP_GUARD
app = FastAPI(dependencies=[Depends(verify_token)])


# 级别二（路由器级）：整个 router 的所有路由生效 -- 相当于 @UseGuards 挂在 Controller 类上
admin_router = APIRouter(
    prefix="/admin",
    dependencies=[Depends(verify_admin)],  # 叠加在全局 verify_token 之上
)


# 级别一（路由级）：只对单个路由生效 -- 相当于 @UseGuards 挂在方法上
@admin_router.get("/stats")
def get_stats():  # 注意：verify_token + verify_admin 都会先执行，但签名里看不到它们
    return {"stats": "ok"}


app.include_router(admin_router)
```

| 作用域 | FastAPI | NestJS | 生效范围 |
| :-- | :--- | :--- | :--- |
| 方法级 | 路由函数参数里的 `Depends()` | `@UseGuards(G)` 贴方法 | 单个路由 |
| 控制器级 | `APIRouter(dependencies=[...])` | `@UseGuards(G)` 贴类 | 该 router 全部路由 |
| 全局级 | `FastAPI(dependencies=[...])` 或 `include_router(..., dependencies=[...])` | `APP_GUARD` provider | 所有路由 |

注意一个语义差异：router / app 级依赖声明的目的是**「执行并拦截」**（如鉴权），它们通常不返回值、也不出现在 handler 签名里--这更像 Guard；而参数里的 `Depends()` 目的是**「取值注入」**--这才是经典 DI。同一个机制，两种用法。

## 7.8 实战：鉴权 Guard 与分页依赖

把前面几节组装成两个日常高频的依赖。

### 鉴权 Guard 依赖（对照 JwtAuthGuard）

```python
from typing import Annotated

from fastapi import Depends, FastAPI, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
from jose import jwt  # pip install python-jose[cryptography]
from pydantic import BaseModel

app = FastAPI()

# 声明「token 从 OAuth2 密码流获取」-- /docs 会因此出现 Authorize 按钮
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="token")


class CurrentUser(BaseModel):
    id: int
    name: str
    role: str


def get_current_user(token: Annotated[str, Depends(oauth2_scheme)]) -> CurrentUser:
    """相当于 JwtAuthGuard + req.user 赋值，一步到位"""
    credentials_error = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="token 无效或过期",
        headers={"WWW-Authenticate": "Bearer"},
    )
    try:
        payload = jwt.decode(token, "secret-key", algorithms=["HS256"])
    except jwt.JWTError:
        raise credentials_error
    return CurrentUser(id=payload["sub"], name=payload["name"], role=payload["role"])


def require_admin(user: Annotated[CurrentUser, Depends(get_current_user)]) -> CurrentUser:
    """角色 Guard：叠在 get_current_user 之上 -- 相当于 RolesGuard"""
    if user.role != "admin":
        raise HTTPException(status_code=403, detail="需要 admin 角色")
    return user


@app.get("/me")
def read_me(user: Annotated[CurrentUser, Depends(get_current_user)]):
    return user  # 等价于 NestJS 中 @UseGuards(JwtAuthGuard) + @Request() req 后用 req.user


@app.delete("/users/{user_id}", status_code=204)
def delete_user(user_id: int, admin: Annotated[CurrentUser, Depends(require_admin)]):
    ...  # 只有 admin 能走到这里
```

和 NestJS 相比少了很多仪式：没有 `PassportStrategy`、没有 `validate()` 回调、没有 `APP_GUARD` 注册--`get_current_user` 这一个函数就是 Strategy + Guard + `req.user` 的合体。第 11 章会展开完整的 JWT 方案。

### 分页参数依赖（对照自定义 Pipe 或 Decorator）

```python
from typing import Annotated

from fastapi import Depends, Query


class Pagination:
    """把散落的 skip/limit 收拢成一个可复用的依赖类"""
    def __init__(
        self,
        skip: int = Query(default=0, ge=0),
        limit: int = Query(default=20, ge=1, le=100),
    ):
        self.skip = skip
        self.limit = limit

    @property
    def window(self) -> slice:
        return slice(self.skip, self.skip + self.limit)


@app.get("/orders")
def list_orders(pagination: Annotated[Pagination, Depends()]):
    return {"window": f"[{pagination.skip}, {pagination.skip + pagination.limit})"}


@app.get("/products")
def list_products(pagination: Annotated[Pagination, Depends()]):
    ...  # 复用：同样的分页规则、同样的文档展示、同样的校验
```

在 NestJS 里做同样的事，你需要自定义装饰器 + `createParamDecorator` 或者每个 Controller 方法重复写两个 `@Query()` 参数。FastAPI 的类依赖天然就是「参数包」。

### 测试时替换依赖（对照 overrideProvider）

NestJS 测试用 `Test.createTestingModule().overrideProvider()`，FastAPI 用 `dependency_overrides`：

```python
from fastapi.testclient import TestClient

def test_read_me():
    app.dependency_overrides[get_current_user] = lambda: CurrentUser(
        id=99, name="TestUser", role="admin"
    )  # 把真鉴权换成假用户 -- 等价于 overrideProvider(JwtAuthGuard).useValue(fakeGuard)
    try:
        resp = TestClient(app).get("/me")
        assert resp.json()["name"] == "TestUser"
    finally:
        app.dependency_overrides.clear()  # 别忘了清理，避免污染其他测试
```

## 7.9 与 NestJS DI 的能力差异总结

| 能力 | NestJS | FastAPI | 说明 |
| :-- | :--- | :--- | :--- |
| 注入单位 | 类 / Token | 可调用对象 | FastAPI 无 Token 概念，`import` 即查找 |
| 字符串 Token 注入 | 支持（`@Inject('CONFIG')`） | 无原生支持 | FastAPI 用模块级变量 + `@cache` 工厂模拟 |
| 循环依赖检测 | 启动期检测并报错 | 无检测 | Python 循环 import 直接炸，靠代码组织避免 |
| Scope 体系 | DEFAULT / REQUEST / TRANSIENT | 无体系，默认请求级 | 单例靠 `@cache`，瞬时靠 `use_cache=False` |
| 模块边界隔离 | Module 划定可见性 | 无，import 可达即可注入 | 大项目需自觉分层（第 12 章） |
| 条件/异步 Provider | Factory / Async Provider | 普通函数 + `async def` 皆可 | 依赖函数同步异步混用无碍 |
| 请求内缓存 | REQUEST scope 自带 | 内建（`use_cache=False` 可关） | 语义相近 |
| 测试替换 | `overrideProvider` | `dependency_overrides` | 心智一致 |
| 副作用能力 | 无（靠 Guard/Interceptor） | yield 前后段 | 一个机制覆盖多个 NestJS 概念 |

> 一句话总结：NestJS 的 DI 是「全功能 IoC 容器」，FastAPI 的 DI 是「请求级函数组装器」。前者胜在大规模项目的治理能力，后者胜在直观、零注册、一个函数走天下。FastAPI 甚至用 Depends 一个机制覆盖了 NestJS 里 Guard、Pipe、Interceptor、Provider 四个概念的领地--这是它最像「瑞士军刀」的部分。

## 常见陷阱与最佳实践

- **在 yield 依赖里用 `except` 吞掉异常**：handler 的异常会从 `yield` 处抛回，如果 `except` 后不 `raise`，错误就消失了（客户端收到 200，日志里什么都没有）。要记录就记录，记录完务必 `raise`。
- **忘了 `try/finally` 关闭资源**：`yield` 之后的关闭逻辑若不在 `finally` 里，handler 抛异常时 teardown 的部分代码可能被跳过，连接池慢慢泄漏。
- **误以为依赖是单例**：默认每请求重建。数据库引擎、配置这类重对象应挂在 `app.state`（见 1.6 节）或用 `@functools.cache` 工厂，**每请求会话才用 yield 依赖**。
- **类依赖的 `__init__` 参数没有默认值**：每个构造参数都会变成请求参数，无默认值意味着「必填」，`GET /items` 会莫名要求一个 query 参数。给参数配上类型默认值或 `Query(default=...)`。
- **无参 `Depends()` 的误用**：它表示「用类型标注的类本身做依赖」，`Annotated[UserService, Depends()]` 等价于 `Depends(UserService)`，而不是「自动找容器」--没有容器可找。
- **重复造 Guard 轮子**：鉴权请直接用 `fastapi.security` 里的 `OAuth2PasswordBearer` / `APIKeyHeader`，它们会让 `/docs` 出现锁图标，自己手写 `Header()` 解析则不会。
- **测试后不清理 `dependency_overrides`**：`clear()` 要放在 `finally`，否则假依赖会泄漏到同进程的其他测试。
- **依赖树过深**：嵌套三四层以上的依赖树会让调试变难（断点要跳好几个函数）。依赖是复用手段，不是分层表演；能一个函数说清的事别拆三个。

## 速查表

```
任务                              关键代码
──────────────────────────────────────────────────────────────────
参数级注入（handler）             user = Depends(get_current_user)
推荐写法（编辑器友好）            Annotated[UserService, Depends(get_service)]
类作为依赖（构造参数可注入）      Annotated[Pagination, Depends(Pagination)]
类依赖简写                        Annotated[Pagination, Depends()]
子依赖                            def dep(x = Depends(leaf)): ...
关闭同请求缓存                    Depends(get_x, use_cache=False)
单例工厂                          @functools.cache + def get_x(): ...
前置/后置逻辑                     def dep(): yield value; cleanup()
路由级依赖                        路由函数参数
路由器级依赖                      APIRouter(dependencies=[Depends(verify)])
全局依赖                          FastAPI(dependencies=[Depends(verify)])
测试覆盖依赖                      app.dependency_overrides[real] = fake
```

## 小结

- `Depends()` 的注入单位是可调用对象：函数、类构造器皆可，无需 `@Injectable()` 标记，更无 `providers` 注册。
- 心智转变：NestJS「注册进容器再解析、默认单例」，FastAPI「参数声明即依赖、默认每请求调用、请求内缓存」。
- 依赖可以嵌套成树，子依赖抛出的异常直接中断请求--因此 Depends 一个机制同时覆盖了 NestJS 的 Provider、Guard、Pipe（部分）、Interceptor（部分）四个角色。
- 类作为依赖时，`__init__` 参数也参与解析与校验，是构建「参数包」（如分页）的利器。
- `yield` 依赖给出前置/后置时序，是数据库会话的标准姿势；`finally` + 异常重抛是铁律。
- 三级作用域：路由参数 -> `APIRouter(dependencies=[...])` -> `FastAPI(dependencies=[...])`，对照 `@UseGuards` 的方法/控制器/全局。
- 测试用 `app.dependency_overrides` 替换依赖，心智等同 `overrideProvider`。

依赖注入解决的是「值怎么进来」的问题。但有些逻辑需要看到**整个请求与响应的流转**--比如给每个响应加耗时头、统一压缩、处理 CORS。这就轮到中间件出场了。下一章讲透中间件写法、洋葱模型，以及那张最重要的「请求生命周期全景图」，见 [中间件与请求生命周期](/fastapi/08-中间件与请求生命周期)。
