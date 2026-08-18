# 第 15 章：测试：TestClient 与 pytest

## 本章概述

> NestJS 的测试栈是 `@nestjs/testing` + Jest + supertest 三件套：`Test.createTestingModule()` 搭建应用、`overrideProvider()` 替换依赖、`supertest(app.getHttpServer())` 发请求。FastAPI 世界的对应物是 **pytest + TestClient**：`TestClient(app)` 在进程内直接调用 ASGI 应用（**不发真实网络请求**），`app.dependency_overrides` 承担 `overrideProvider` 的角色，fixture 则是 `beforeEach` 的进化版。本章把这套测试心智完整迁移过来--写完你会发现，FastAPI 的测试甚至比 NestJS 更省事，因为**不需要先「编译模块」就能跑**。

## 15.1 TestClient：不发网络请求的 supertest

先看 NestJS 里发一个请求的样子：

```typescript
// NestJS：supertest 走的是真实 HTTP（绑定端口，经内核回环）
const moduleRef = await Test.createTestingModule({
  controllers: [UserController],
  providers: [UserService],
}).compile();

const app = moduleRef.createNestApplication();
await app.init(); // 初始化依赖注入容器

request(app.getHttpServer())
  .get('/users/1')
  .expect(200);
```

FastAPI 的 `TestClient`（0.110+ 基于 **httpx**）则在**同一个进程内**直接调用你 app 对象的 ASGI 接口--请求根本没出进程，没有端口、没有网络栈，所以快得多：

```python
# test_main.py -- 第一个测试文件
from fastapi.testclient import TestClient

from main import app  # 直接 import 你的 app 实例

# 相当于 supertest(app.getHttpServer())，但不开端口
client = TestClient(app)

def test_read_root():
    response = client.get("/")  # 直接调用 app，无网络开销
    assert response.status_code == 200
    assert response.json() == {"message": "Hello FastAPI!"}
```

| 维度 | NestJS + supertest | FastAPI + TestClient |
| :--- | :--- | :--- |
| 传输层 | 真实 HTTP（127.0.0.1 回环） | 进程内 ASGI 调用，**零网络** |
| 前置准备 | `createTestingModule` + `app.init()` | `TestClient(app)` 一行 |
| 请求写法 | `request(server).get(url).expect(200)` | `client.get(url)` + `assert` |
| 底层库 | superagent | httpx（API 与 requests 几乎一致） |
| 生命周期事件 | 需要 `app.close()` 释放 | 支持 `with TestClient(app)` 触发 lifespan |

> **心智迁移**：supertest 是「起一个真服务器再自己连自己」，TestClient 是「直接函数调用你的 app」。后者意味着测试里抛出的异常、日志、断点调试都发生在同一进程内--调试体验和单测一样直接。

如果 app 用到了 `lifespan`（如初始化数据库连接池），用上下文管理器形式让启动/关闭钩子正常执行：

```python
from fastapi.testclient import TestClient
from main import app

def test_with_lifespan():
    # with 块进入时执行 startup，退出时执行 shutdown
    # 相当于 NestJS 测试里显式调 await app.init() 和 app.close()
    with TestClient(app) as client:
        response = client.get("/health")
        assert response.status_code == 200
```

## 15.2 pytest 基础：与 Jest 逐条对照

pytest 是 Python 的事实标准测试框架，Jest 的一切概念都有对应物：

| Jest | pytest | 说明 |
| :--- | :--- | :--- |
| `it('xxx', () => {})` | `def test_xxx():` | **函数名以 `test_` 开头即测试用例**，不需要装饰器 |
| `describe('分组')` | class / 文件本身 | `class TestUsers:` 分组，或直接按文件分组 |
| `expect(x).toBe(200)` | `assert x == 200` | 原生 `assert`，pytest 会重写断言输出详细 diff |
| `beforeEach(() => {})` | `@pytest.fixture` | fixture 按参数名自动注入，作用域可配 |
| `it.each([[1,2],[3,4]])` | `@pytest.mark.parametrize` | 15.8 节展开 |
| `jest.fn()` | `unittest.mock.MagicMock` / `mocker` | 配合 pytest-mock 插件 |
| `npm test` / `npx jest` | `pytest` | 命令行直接敲 `pytest` |
| `--watch` | `pytest --watch`（需 pytest-watch） | 或 `ptw` |

一个完整的对照例子：

```python
# pytest 版：test_users.py
from fastapi.testclient import TestClient
from main import app

client = TestClient(app)

# 相当于 describe('GET /users/{id}') 下的一个 it()
def test_get_user_returns_200():
    response = client.get("/users/1")
    # 相当于 expect(res.status).toBe(200)
    assert response.status_code == 200

def test_get_user_not_found():
    response = client.get("/users/999")
    assert response.status_code == 404
    assert response.json() == {"detail": "用户不存在"}
```

```bash
# 运行（相当于 npx jest）
pytest                       # 跑当前目录所有 test_*.py
pytest test_main.py -v      # 单文件 + 详细输出（相当于 jest --verbose）
pytest -k "user and not delete"  # 按名字过滤（相当于 jest -t）
```

> **关键差异**：Jest 用全局 `it`/`expect` 函数，pytest 靠**命名约定**发现测试（`test_*.py` 文件 + `test_*` 函数）。没有导入、没有包一层回调，测试就是普通 Python 函数--这也是 pytest 出名的地方：测试代码和业务代码长得一模一样。

## 15.3 fixture：会自动注入的 beforeEach

Jest 的 `beforeEach` 是「每个用例前都跑一遍」，无论用例需不需要。pytest 的 **fixture** 更聪明：**哪个测试函数声明了哪个 fixture 参数，哪个 fixture 才为它执行**--按需注入，天然是依赖注入：

```python
import pytest
from fastapi.testclient import TestClient
from main import app

# 名字叫 client 的 fixture：任何测试函数声明 client 参数，就会拿到它的返回值
@pytest.fixture
def client():
    # before：准备（这里 with 触发 lifespan）
    with TestClient(app) as c:
        yield c     # yield 之前 = beforeEach，之后 = afterEach
        # after：清理资源

# 声明了 client 参数 -> 自动注入，不需要手动实例化
def test_read_root(client):
    response = client.get("/")
    assert response.status_code == 200
```

对照 Jest 写法感受一下：

```typescript
// Jest：beforeEach 无差别地跑，测试自己从外面拿变量
let client: TestClient;
beforeEach(() => { client = createClient(); });
afterEach(() => { client.close(); });

it('read root', () => {
  const res = client.get('/');
  expect(res.status).toBe(200);
});
```

fixture 还支持**作用域**（scope），这是 beforeEach 做不到的：

```python
@pytest.fixture(scope="session")  # 整个测试会话只执行一次（类似 beforeAll，但按需）
def test_db():
    engine = create_engine("sqlite:///./test.db")
    Base.metadata.create_all(engine)
    yield engine
    engine.dispose()

@pytest.fixture  # 默认 function 级：每个测试函数一份
def db_session(test_db):  # fixture 可以依赖另一个 fixture
    connection = test_db.connect()
    yield connection
    connection.rollback()
    connection.close()
```

> **心智迁移**：把 fixture 理解成「**带作用域 + 自动注入的 beforeEach**」。NestJS 测试里 provider 之间的依赖关系靠 DI 容器解决，pytest 里 fixture 之间的依赖靠**参数声明**解决--同为依赖注入，一个走容器，一个走函数签名。

## 15.4 依赖覆盖：app.dependency_overrides（核心！）

这是本章最重要的对照点。NestJS 测试里替换真实 Service 的方式：

```typescript
// NestJS：overrideProvider 换掉 UserService
const moduleRef = await Test.createTestingModule({
  controllers: [UserController],
  providers: [UserService, UserRepository],
})
  .overrideProvider(UserRepository)  // 把真仓库换成假仓库
  .useClass(FakeUserRepository)
  .compile();
```

FastAPI 的等价物是 `app.dependency_overrides`：**用假函数覆盖 `Depends()` 依赖项**：

```python
# 生产依赖：查真数据库
def get_user_repo(db: Session = Depends(get_db)) -> UserRepo:
    return UserRepo(db)

# 测试替身：返回内存假数据
class FakeUserRepo:
    def get(self, user_id: int):
        return User(id=user_id, name="测试用户") if user_id == 1 else None

# --- 测试文件 ---
from fastapi.testclient import TestClient
from main import app
from deps import get_user_repo

def override_user_repo():       # 替身函数：签名不必与原函数一致，只要返回值兼容
    return FakeUserRepo()

app.dependency_overrides[get_user_repo] = override_user_repo  # 注册覆盖
client = TestClient(app)

def test_get_user():
    response = client.get("/users/1")
    assert response.status_code == 200
    assert response.json()["name"] == "测试用户"

# 用完记得清理，避免污染其他测试
app.dependency_overrides.clear()
```

用 fixture 规范化（推荐写法，相当于把 override 收进 beforeEach/afterEach）：

```python
import pytest
from fastapi.testclient import TestClient
from main import app
from deps import get_user_repo

@pytest.fixture
def client_with_fake_repo():
    app.dependency_overrides[get_user_repo] = lambda: FakeUserRepo()
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()   # afterEach：恢复真实依赖
```

| | NestJS | FastAPI |
| :-- | :--- | :--- |
| 替换粒度 | Provider（类/token） | `Depends()` 引用的**函数** |
| 替换方式 | `.overrideProvider(X).useClass/useValue/useFactory` | `app.dependency_overrides[X] = fake_fn` |
| 生效范围 | 该 testing module 实例 | `app` 实例全局（记得 clear） |
| 前置条件 | 重新 compile 模块 | 直接生效，无需重建 app |

> **为什么 FastAPI 覆盖的是函数而不是类？** 回忆第 7 章：FastAPI 的依赖项就是一个个可调用对象，`Depends(get_user_repo)` 拿函数本身当 key。所以「换 Provider」在这里变成「换函数」--容器不存在，覆盖表就是最简容器。

## 15.5 测试数据库策略：内存库 + 临时库 fixture

集成测试需要真数据库但不想污染开发库。两种主流做法，都离不开 fixture：

**方案一：SQLite 内存库**（最快，适合大多数集成测试）：

```python
# conftest.py（见 15.9 节）或 test_db.py
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from models import Base
from deps import get_db          # 生产依赖：yield 一个 Session

# SQLite 内存库 + StaticPool：让所有连接共享同一个内存实例
test_engine = create_engine(
    "sqlite://",                          # 特殊地址：纯内存
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,                 # 关键！否则每个连接各建一个空库
)
TestingSession = sessionmaker(bind=test_engine)

@pytest.fixture(scope="session", autouse=True)
def setup_tables():
    Base.metadata.create_all(test_engine)  # 相当于 beforeAll 里 synchronize: true
    yield

@pytest.fixture
def db_session():
    session = TestingSession()
    yield session
    session.rollback()                     # 每个测试后回滚，测试间互不影响
    session.close()

@pytest.fixture
def client(db_session):
    # 把 get_db 依赖覆盖成「返回测试 Session」
    def override_get_db():
        yield db_session
    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()
```

**方案二：每个测试用独立临时库文件**（需要真库特性时，如 PostgreSQL 特有语法）：

```python
@pytest.fixture
def tmp_db_url(tmp_path):  # tmp_path 是 pytest 内置 fixture：自动管理的临时目录
    return f"sqlite:///{tmp_path}/test.db"
```

> 对照 NestJS：`@nestjs/typeorm` 的测试常用 `useValue` 覆盖整个数据源，或用 Testcontainers 起真库容器。Python 世界同样有 `testcontainers-python`，用法思路一致：fixture 里起容器、yield 连接串、测完销毁。

## 15.6 完整示例：POST + 认证接口的测试

把前面的能力串起来：注册 -> 登录拿 token -> 带 token 请求受保护接口。对照 NestJS 里「先 `POST /auth/login` 再带 Bearer 请求」的经典套路：

```python
# test_auth_flow.py -- 完整认证链路测试
import pytest
from fastapi.testclient import TestClient
from main import app
from deps import get_db

class FakeUser:
    """预置一个已注册用户（真实项目里通过 db_session fixture 写入）"""

AUTH_USER = {"username": "mitsuri", "password": "love-hashira"}

@pytest.fixture
def client():
    with TestClient(app) as c:
        yield c

def test_register(client):
    response = client.post(
        "/auth/register",
        json={"username": "mitsuri", "password": "love-hashira", "nickname": "蜜璃"},
    )
    # 相当于 expect(res.status).toBe(201)
    assert response.status_code == 201
    assert response.json()["username"] == "mitsuri"
    assert "password" not in response.json()   # 响应模型裁剪：密码绝不外泄

def test_login_and_access_profile(client):
    # 1. 登录拿 token（OAuth2PasswordRequestForm 格式，见第 11 章）
    login = client.post(
        "/auth/token",
        data={"username": "mitsuri", "password": "love-hashira"},  # 表单而非 JSON
    )
    assert login.status_code == 200
    token = login.json()["access_token"]

    # 2. 带 token 请求受保护接口
    profile = client.get(
        "/users/me",
        headers={"Authorization": f"Bearer {token}"},   # 与 supertest.set() 同理
    )
    assert profile.status_code == 200
    assert profile.json()["username"] == "mitsuri"

def test_access_without_token(client):
    response = client.get("/users/me")
    assert response.status_code == 401     # 依赖项抛 HTTPException(401)
```

> **注意**：登录接口如果用 `OAuth2PasswordRequestForm`（第 11 章方案），请求体是**表单格式**，测试里要传 `data=` 而不是 `json=`。这是从 supertest 迁移过来最容易踩的一个点。

## 15.7 参数化测试：@pytest.mark.parametrize

Jest 的 `it.each` 在 pytest 里是装饰器，且**直接列出参数组合**，可读性更好：

```python
import pytest

@pytest.mark.parametrize(
    ("username", "expected_status"),       # 参数名元组
    [
        ("mitsuri", 200),                  # 每行一组：正常
        ("", 422),                         # 空用户名：Pydantic 校验失败
        ("a" * 300, 422),                  # 超长：min_length/max_length 拦截
        ("x@bad name!", 422),              # 非法字符：pattern 拦截
    ],
)
def test_get_user_validation(client, username, expected_status):
    response = client.get(f"/users/{username}")
    assert response.status_code == expected_status
```

对照 Jest：

```typescript
it.each([
  ['mitsuri', 200],
  ['', 422],
])('GET /users/%s -> %i', async (username, expected) => {
  const res = await request(server).get(`/users/${username}`);
  expect(res.status).toBe(expected);
});
```

运行输出里 pytest 会把每组参数单独列为一行，失败能精确定位到哪组数据--体验与 `it.each` 的逐条报告一致。参数之间有依赖时还可以「笛卡尔积」（多个 parametrize 装饰器叠加）或用 `pytest.param(..., id="用例名")` 给每组起名字。

## 15.8 测试目录结构与 conftest.py

推荐的项目结构（对照 `src/` + `test/` 或 Nest 内联 `*.spec.ts` 两种流派，Python 社区主流是独立目录）：

```
my-project/
├── app/
│   ├── __init__.py
│   ├── main.py            # app 实例
│   ├── routers/
│   └── deps.py            # 公共依赖（get_db 等）
├── tests/
│   ├── __init__.py
│   ├── conftest.py        # ★ 共享 fixture，自动被所有测试发现，无需 import
│   ├── test_auth.py
│   ├── test_users.py
│   └── test_items.py
├── pytest.ini             # 或 pyproject.toml 里 [tool.pytest.ini_options]
└── requirements-dev.txt   # 相当于 devDependencies
```

`conftest.py` 是 pytest 的魔法文件：**同目录及子目录的测试自动可用其中的 fixture**，不用写一行 import。上面 15.5 节的 `client` fixture 放进 `tests/conftest.py`，所有测试文件直接声明参数即可。

配置与依赖：

```bash
pip install pytest httpx            # httpx 是 TestClient 的底层依赖
```

```ini
# pytest.ini -- 相当于 jest.config.js
[pytest]
testpaths = tests            # 只在 tests/ 下找测试
addopts = -v --tb=short      # 默认参数：详细输出 + 精简 traceback
```

常用命令对照：

```
任务                          Jest                        pytest
─────────────────────────────────────────────────────────────────
跑全部                        npx jest                    pytest
跑单个文件                    jest test_auth.ts           pytest tests/test_auth.py
按名字过滤                    jest -t "login"             pytest -k "login"
监视模式                      jest --watch                ptw（pytest-watch）
覆盖率                        jest --coverage             pytest --cov=app
```

## 常见陷阱与最佳实践

- **忘记清理 dependency_overrides**：覆盖是挂在 app 实例上的全局状态，测试结束不 `clear()` 会泄漏到其他测试文件。务必在 fixture 的 `yield` 之后清理。
- **TestClient 之外另起 uvicorn 再测**：不需要。TestClient 走进程内调用，起真服务器反而慢且引入端口冲突。需要测「真实网络行为」（如 CORS 头、gzip）时才考虑 httpx.AsyncClient + ASGITransport。
- **SQLite 内存库不共享**：默认每个连接各自一个空库，必须加 `poolclass=StaticPool`，否则「建表了却查不到」的灵异现象等着你。
- **测试间数据互相污染**：每个测试的 session fixture 结束时 `rollback()`，或每个用例重建表。不要依赖测试执行顺序（pytest 默认按文件目录序，与 Jest 一样不保证逻辑顺序）。
- **在 `json=` 里发表单**：`OAuth2PasswordRequestForm` 等表单接口要用 `client.post(url, data={...})`；`json=` 只用于 JSON Body。
- **fixture 全用 function 作用域导致过慢**：建表、建引擎这类重操作放 `scope="session"`，每测试隔离只留给 session/事务层。
- **同步 client 里测 WebSocket**：TestClient 也支持 `with client.websocket_connect("/ws") as ws`，下一章的 WebSocket 端点同样可以用它做集成测试。

## 速查表

```
任务                          关键代码
──────────────────────────────────────────────────────────────────
进程内测试客户端              client = TestClient(app)
触发 lifespan                 with TestClient(app) as client: ...
GET 请求                      client.get("/users/1")
POST JSON                     client.post("/users", json={...})
POST 表单                     client.post("/token", data={...})
带请求头                      client.get(url, headers={"Authorization": f"Bearer {t}"})
断言状态码                    assert response.status_code == 200
断言响应体                    assert response.json() == {...}
替换依赖                      app.dependency_overrides[get_x] = fake_x
清理覆盖                      app.dependency_overrides.clear()
测试前置/后置                 @pytest.fixture + yield
一次性前置                    @pytest.fixture(scope="session")
参数化                        @pytest.mark.parametrize(("a","b"), [...])
共享 fixture                  放进 tests/conftest.py
运行                          pytest / pytest -k "login" / pytest --cov=app
```

## 小结

- `TestClient` 基于 httpx，进程内直调 ASGI 应用，不发真实网络请求--supertest 的零开销替身。
- pytest 靠命名约定发现测试：`test_*.py` + `test_*` 函数，`assert` 原生断言，Jest 概念全部有对应物。
- fixture 是「带作用域、自动注入的 beforeEach」，fixture 之间靠参数声明互相依赖。
- `app.dependency_overrides[依赖函数] = 替身` 等价于 `overrideProvider().useValue()`，用完必须清理。
- 测试数据库首选 SQLite 内存库 + `StaticPool` + 每测试回滚；需要真库特性时上 testcontainers。
- `@pytest.mark.parametrize` 对照 `it.each`；`conftest.py` 是免 import 的共享 fixture 层。

测试到位了，接下来处理两类「长连接」场景--流式响应与 WebSocket，也就是 LLM 时代后端最常被要求的能力。下一章见 [流式响应与 WebSocket](/fastapi/16-流式响应与WebSocket)。
