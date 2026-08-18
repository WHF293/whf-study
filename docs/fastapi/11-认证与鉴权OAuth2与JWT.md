# 第 11 章：认证与鉴权：OAuth2 与 JWT

## 本章概述

> NestJS 的认证是「全家桶」：`@nestjs/passport` 包装 Passport 生态，`JwtStrategy` 的 `validate()` 回调负责解码，`AuthGuard` 负责拦截，`@Roles()` + `Reflector` 负责元数据鉴权，层层装饰器。FastAPI 一个都不用装--**认证就是一个普通依赖，鉴权就是依赖套依赖**。`OAuth2PasswordBearer` 声明式拿 token，`get_current_user` 解码查库，再嵌一层依赖就实现了 RolesGuard 的全部语义。本章走完官方推荐的完整登录流（哈希、签发、校验、角色），并让 `/docs` 里的 Authorize 按钮亮起来。

## 11.1 OAuth2PasswordBearer：声明式拿 token

NestJS 里从请求头拿 Bearer token 靠 Passport 策略 + Guard 链。FastAPI 的对应物是一个**依赖类**：

```python
from fastapi import FastAPI, Depends
from fastapi.security import OAuth2PasswordBearer

# tokenUrl：告诉 /docs「获取 token 要 POST 到哪个端点」
# 对照 Passport 的 JwtStrategy.extendJWTFromRequest + swagger 的 bearer 配置
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="token")

app = FastAPI()


@app.get("/me")
def read_me(token: str = Depends(oauth2_scheme)):
    # 请求头没有 Authorization: Bearer xxx 时，这个依赖直接抛 401
    # 相当于 Guard 挡在了 handler 之前
    return {"token": token[:10] + "..."}
```

它做了三件事，每一件都对照一个 NestJS 概念：

| 行为 | FastAPI | NestJS |
| :--- | :--- | :--- |
| 提取 `Authorization: Bearer xxx` 头 | `Depends(oauth2_scheme)` | `JwtStrategy` + `AuthGuard("jwt")` |
| 缺 token 时 401 | 依赖内自动 `HTTPException(401)` | Guard `handleRequest` 抛 `UnauthorizedException` |
| 文档集成（Authorize 按钮、安全标记） | 由 `tokenUrl` 自动推导 | `@ApiBearerAuth()` 手动标 |

注意 `tokenUrl="token"` 是**相对路径**，`/docs` 的 Authorize 弹窗会向 `POST /token` 发起表单请求拿 token--所以下一节的登录端点必须接收**表单格式**，这是官方教程的约定，也是新手最常踩的坑。

## 11.2 完整登录流：/token 端点与密码哈希

NestJS 的标准结构是 `AuthController.login()` 调 `AuthService.validateUser()`，后者组合 `UsersService` 查库 + bcrypt 比对。FastAPI 完全同构，只是工具换了名字。

**密码哈希**（对照 `bcrypt` npm 包）。官方教程用 `passlib`，但它与 bcrypt 4.x 有兼容问题，新项目推荐 `pwdlib`：

```bash
pip install "pwdlib[argon2]"        # 新推荐（FastAPI 官方文档已切换）
# 或 pip install "passlib[bcrypt]"  # 老项目常见，注意它会报 bcrypt.__about__ 版本错误
```

```python
# core/security.py -- 密码哈希工具（对照 utils/hash.util.ts）
from pwdlib import PasswordHash

# argon2 是当前推荐的算法（内存难解，抗 GPU 暴力破解）
password_hash = PasswordHash.recommended()

def hash_password(plain: str) -> str:
    return password_hash.hash(plain)

def verify_password(plain: str, hashed: str) -> bool:
    # 对照 bcrypt.compare(plain, hashed)
    return password_hash.verify(plain, hashed)
```

**登录端点**。关键角色是 `OAuth2PasswordRequestForm`--它声明「这个端点接收 OAuth2 密码流的标准表单字段」：

```python
from datetime import datetime, timedelta, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.security import OAuth2PasswordRequestForm
from sqlalchemy import select
from sqlalchemy.orm import Session

from core.security import verify_password, create_access_token
from deps import get_db, oauth2_scheme  # oauth2_scheme 见 11.1
from models import User

router = APIRouter()


@router.post("/token")
def login(
    form_data: Annotated[OAuth2PasswordRequestForm, Depends()],  # 表单：username/password 字段
    db: Session = Depends(get_db),
):
    """对照 NestJS 的 AuthService.validateUser + login 两步合一。

    OAuth2PasswordRequestForm 强制接收 application/x-www-form-urlencoded，
    字段名固定为 username / password -- 与 /docs 的 Authorize 弹窗约定一致。
    """
    # 1. 查用户（对照 UsersService.findByUsername）
    user = db.scalars(select(User).where(User.email == form_data.username)).first()

    # 2. 校验（统一返回 401，不提示「用户不存在」还是「密码错误」，防枚举）
    if user is None or not verify_password(form_data.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="用户名或密码错误",
            headers={"WWW-Authenticate": "Bearer"},  # OAuth2 规范要求
        )

    # 3. 签发 token（sub 是 JWT 标准声明，放用户标识）
    access_token = create_access_token({"sub": str(user.id)})
    return {"access_token": access_token, "token_type": "bearer"}
    # 返回形状是 OAuth2 规范约定，/docs 靠它把 token 存进 Authorize
```

对照 NestJS 版登录：

```typescript
// NestJS 等价流程（auth.service.ts）
async validateUser(email: string, pass: string) {
  const user = await this.usersService.findByEmail(email);   // 查库
  if (user && await bcrypt.compare(pass, user.passwordHash)) // 比对
    return user;
  return null;                                               // Guard 层抛 401
}
// auth.controller.ts
@UseGuards(LocalAuthGuard)
@Post('login')
login(@Req() req) {
  return this.authService.login(req.user);  // this.jwtService.sign({ sub: user.id })
}
```

流程一致，差异只在：NestJS 用 `LocalAuthGuard` + `/login`，FastAPI 用 `OAuth2PasswordRequestForm` 依赖 + `/token`（端点名可与 `tokenUrl` 对齐任意路径）。

## 11.3 创建与解码 JWT：pyjwt 的 sign/verify

NestJS 用 `@nestjs/jwt` 的 `JwtService.sign()` / `verifyAsync()`。Python 侧官方教程用 `python-jose`，但该库维护乏力，**推荐 `pyjwt`**：

```bash
pip install pyjwt            # 纯 JWT 编解码
# pip install "pyjwt[crypto]"  # 若用 RS256 等非对称算法
```

```python
# core/security.py 追加 -- JWT 工具（对照 JwtService）
from datetime import datetime, timedelta, timezone

import jwt                    # pyjwt
from jwt.exceptions import InvalidTokenError

# 生产环境从环境变量读，绝不硬编码（对照 ConfigService.get('JWT_SECRET')）
import os
SECRET_KEY = os.environ["JWT_SECRET"]
ALGORITHM = "HS256"           # 对照 JwtModule.register({ signOptions: { expiresIn } })
TOKEN_EXPIRE_MINUTES = 30


def create_access_token(payload: dict) -> str:
    # 对照 this.jwtService.sign(payload, { expiresIn: '30m' })
    to_encode = payload.copy()
    expire = datetime.now(timezone.utc) + timedelta(minutes=TOKEN_EXPIRE_MINUTES)
    to_encode.update({"exp": expire})           # exp 是标准声明，pyjwt 自动校验过期
    return jwt.encode(to_encode, SECRET_KEY, algorithm=ALGORITHM)


def decode_access_token(token: str) -> dict:
    """解码并校验。签名错 / 过期 / 被篡改都抛异常。

    抛什么异常是策略问题：
    - 抛 jwt 异常 -> 上层 get_current_user 转 401（下面这么写）
    - 或在这里直接 raise HTTPException(401)，让上层少一步
    """
    return jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
    # InvalidTokenError 家族：ExpiredJWTError、InvalidSignatureError ...
```

API 对照：

| 任务 | @nestjs/jwt | pyjwt |
| :-- | :--- | :--- |
| 签发 | `jwtService.sign({sub}, {expiresIn})` | `jwt.encode({...}, key, algorithm)` |
| 校验解码 | `jwtService.verifyAsync(token)` | `jwt.decode(token, key, algorithms)` |
| 过期声明 | `expiresIn: '30m'` | `payload["exp"] = now + 30m` |
| 非对称算法 | `RS256` + 公私钥对 | 同名算法，`pip install pyjwt[crypto]` |

> **安全提醒**：`algorithms` 参数必须显式传，不允许 `None`。pyjwt 旧版的「算法混淆攻击」（`alg: none` / RS256 公钥当 HS256 密钥）都因不限定算法而起，显式白名单是最有效的防御。

## 11.4 get_current_user：解码 + 查库的 validate() 回调

Passport 的核心设计是 `JwtStrategy.validate()`：解码成功后回调你写的函数，返回值成为 `req.user`。FastAPI 的 `get_current_user` 依赖把它显式化：

```python
# deps.py 追加
from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from core.security import decode_access_token
from database import SessionLocal
from models import User

oauth2_scheme = OAuth2PasswordBearer(tokenUrl="token")


def get_current_user(
    token: str = Depends(oauth2_scheme),   # 依赖嵌套：先拿 token（401 在这一层）
    db: Session = Depends(get_db),         # 再拿会话（依赖可以组合依赖！）
) -> User:
    """对照 JwtStrategy.validate()：解码 -> 查库 -> 返回 User。

    返回值就是「注入物」：handler 里 user: User = Depends(get_current_user)，
    完全等价于 NestJS 的 @Request() req 然后用 req.user。
    """
    credentials_exc = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="凭证无效或已过期",
        headers={"WWW-Authenticate": "Bearer"},
    )
    try:
        payload = decode_access_token(token)
        user_id = int(payload.get("sub", 0))
    except Exception:  # 解码失败（签名错/过期/格式错）统一 401
        raise credentials_exc

    user = db.get(User, user_id)  # 查库兜底：用户可能已被删除/禁用
    if user is None or not user.is_active:
        raise credentials_exc
    return user
```

**依赖嵌套**是本节最值得复用的模式：`get_current_user` 依赖 `oauth2_scheme`（提取+401）和 `get_db`（会话），FastAPI 自动解析整棵依赖树、同一请求内共享结果（`get_db` 只执行一次）。这等于免费获得了 NestJS「Guard 链 + 请求级 Provider 缓存」的能力。

## 11.5 用依赖组合实现 Guard：current_user 注入

NestJS 用 `@UseGuards(JwtAuthGuard)` 保护路由，FastAPI 用一个参数声明：

```python
# routers/users.py
from fastapi import APIRouter, Depends
from models import User
from deps import get_current_user

router = APIRouter(prefix="/users", tags=["users"])


@router.get("/me")                                    # 对照 @UseGuards(JwtAuthGuard) @Get('me')
def read_me(current_user: User = Depends(get_current_user)):
    return current_user


@router.patch("/me")
def update_me(current_user: User = Depends(get_current_user)):
    # current_user 就是当前登录用户，对照 @CurrentUser() 装饰器取 req.user
    ...
```

对照表：

| NestJS | FastAPI |
| :-- | :--- |
| `@UseGuards(JwtAuthGuard)` | `user: User = Depends(get_current_user)` |
| `req.user` / `@CurrentUser()` | `user` 参数本身 |
| Guard 类 + `canActivate()` | 依赖函数 |
| 路由级 Guard | 路由参数上加依赖 |
| **全局 Guard**（`APP_GUARD`） | `dependencies=[Depends(get_current_user)]` 挂 router/app |

全局认证的写法（对照 `APP_GUARD` provider）：

```python
# 整个 router（或整个 app）下的所有路由都要求登录
router = APIRouter(
    prefix="/admin",
    dependencies=[Depends(get_current_user)],  # 注意：此形态拿不到 user 对象，只做拦截
)
```

需要「全部拦截 + 拿 user」时，仍逐路由声明 `Depends(get_current_user)` 参数；`dependencies=[...]` 只做守门不做注入。

## 11.6 角色/权限校验：依赖嵌套实现 RolesGuard

NestJS 的经典组合是自定义装饰器 + Reflector 读元数据：

```typescript
// NestJS：@Roles() 装饰器 + RolesGuard
@SetMetadata('roles', ['admin'])
@UseGuards(JwtAuthGuard, RolesGuard)
@Delete('users/:id')
remove(@Param('id') id: string) { ... }
```

FastAPI 的思路更直接：**做一个「依赖工厂」，产出校验角色的依赖**：

```python
# deps.py 追加
from collections.abc import Callable
from typing import Literal

from fastapi import Depends, HTTPException, status


def require_roles(*roles: str) -> Callable:
    """依赖工厂：返回一个「校验角色」的依赖。

    用法：admin_user: User = Depends(require_roles("admin"))
    对照：@Roles('admin') + RolesGuard 的组合，语义完全一致。
    """

    def role_checker(current_user: User = Depends(get_current_user)) -> User:
        # 嵌套复用 get_current_user：没登录在这里 401，登录了但角色不够 403
        if current_user.role not in roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"需要权限：{' / '.join(roles)}",
            )
        return current_user

    return role_checker
```

```python
# 使用侧
@router.delete("/users/{user_id}", status_code=204)
def delete_user(
    user_id: int,
    db: Session = Depends(get_db),
    admin: User = Depends(require_roles("admin")),  # 对照 @Roles('admin')
):
    ...
```

两层异常的语义与 NestJS Guard 链一致：**未登录 401（get_current_user 抛），已登录无权限 403（role_checker 抛）**。还差一个 `User.role` 字段，给第 10 章的模型补上：

```python
# models.py 的 User 增加角色列
Role = Literal["user", "admin"]  # 或用 sqlalchemy.Enum + Python enum 类
role: Mapped[str] = mapped_column(default="user")
```

进阶：如果想要 NestJS `Reflector` 那种「端点元数据 + 一个全局 Guard」的风格，FastAPI 也支持 `security` 之外的路由级依赖参数（`APIRouter(dependencies=[...])`，见 11.5），但**依赖工厂 + 参数声明**是最符合 FastAPI 品格的做法--鉴权逻辑显式出现在函数签名里，可读、可测、可组合。

## 11.7 /docs 的 Authorize 按钮与 BearerAuth 配置对照

跑完前面的代码，打开 `/docs` 会发现右上角多了 **Authorize** 按钮（绿色锁标）。工作原理：

1. 任何路由声明了 `Depends(oauth2_scheme)`，OpenAPI schema 就给该路由标上 `security: OAuth2PasswordBearer`；
2. `tokenUrl="token"` 告诉 Swagger UI：Authorize 弹窗里输入用户名密码后，`POST /token`（表单格式）换 token；
3. 之后所有带锁的路由，Try it out 时自动带上 `Authorization: Bearer <token>`。

操作流：`/docs` -> 右上角 **Authorize** -> 输入 username/password -> Authorize -> 展开带锁的路由 -> Try it out -> Execute。

NestJS 侧要达到同样效果，需要三步手动配置：

```typescript
// NestJS：让 Swagger 认识 Bearer 认证
// 1. main.ts 配置 BearerAuth
const config = new DocumentBuilder()
  .addBearerAuth()          // 声明认证方案
  .build();
// 2. Controller 上标记
@ApiBearerAuth()            // 每个受保护 controller 都要标
@UseGuards(JwtAuthGuard)
export class UsersController {}
// 3. AuthController 上配表单登录（@ApiTags + OAuth2 自定义较多）
```

| | FastAPI | NestJS + @nestjs/swagger |
| :--- | :--- | :--- |
| 声明认证方案 | `OAuth2PasswordBearer(tokenUrl=...)` 一处 | `addBearerAuth()` + 每个 controller `@ApiBearerAuth()` |
| 登录端点表单协议 | `OAuth2PasswordRequestForm` 内置 | 需手写 DTO + 表单适配 |
| Authorize 按钮自动出现 | 是（路由有该依赖即亮锁标） | 需逐个标注 |
| Try it out 带 token | 自动 | 自动（标注后） |

如果想显式自定义文档中的认证方案（比如改名为 JWT、加描述），也可以手动挂：

```python
from fastapi import FastAPI
from fastapi.security import OAuth2PasswordBearer

app = FastAPI(
    swagger_ui_parameters={"persistAuthorization": True},  # 刷新页面不丢 token，很实用
)
# 更细粒度的自定义（对照 addBearerAuth({ type: 'http', bearerFormat: 'JWT' })）
from fastapi.openapi.models import OAuthFlows as OAuthFlowsModel, SecuritySchemeType
# 一般用默认 OAuth2PasswordBearer 即可，此处知道可定制即可
```

## 常见陷阱与最佳实践

- **tokenUrl 与实际登录端点对不上**：`OAuth2PasswordBearer(tokenUrl="token")` 指向 `POST /token`（相对根路径）。若路由挂在 `APIRouter(prefix="/auth")`，要写 `tokenUrl="auth/token"`，否则 Authorize 弹窗永远 404。
- **给 `/token` 传 JSON**：`OAuth2PasswordRequestForm` 只吃表单（`application/x-www-form-urlencoded`）。前端用 axios 时注意 `new URLSearchParams({username, password})`，Postman 选 x-www-form-urlencoded。
- **把敏感信息塞进 JWT payload**：JWT 只是 Base64 编码，**不是加密**，客户端可随意解码。只放 `sub`、`exp` 等最小声明；要查的角色、状态等以数据库为准（get_current_user 查库的意义所在）。
- **只解码不查库**：token 有效期内用户可能被禁用/删除。`get_current_user` 的查库步骤不是多余，是安全兜底；对性能敏感可加短 TTL 缓存。
- **密码哈希用 bcrypt 直接调**：手动拼接盐、截断密码（bcrypt 只取前 72 字节）都是坑。用 `pwdlib`/`passlib` 封装好的 API；passlib 配 bcrypt>=4.0 会报 `AttributeError: __about__`，锁版本或迁移 pwdlib。
- **401 与 403 混用**：未认证（没 token / token 无效）用 401 + `WWW-Authenticate: Bearer` 头；已认证但权限不足用 403。与 NestJS Guard 的默认行为保持一致。
- **JWT_SECRET 硬编码进仓库**：`os.environ["JWT_SECRET"]` 缺失直接崩（这是好事，fail fast），生产用环境变量或密钥管理服务。

## 速查表

```
任务                              关键代码
──────────────────────────────────────────────────────────────────
声明 token 提取依赖               oauth2_scheme = OAuth2PasswordBearer(tokenUrl="token")
登录端点（表单协议）              OAuth2PasswordRequestForm = Depends()
密码哈希 / 校验                   pwdlib: hash() / verify()
签发 JWT                          jwt.encode({"sub": id, "exp": ...}, SECRET, algorithm="HS256")
解码 JWT                          jwt.decode(token, SECRET, algorithms=["HS256"])
当前用户依赖                      def get_current_user(token=Depends(...), db=Depends(...)) -> User
保护路由（对照 @UseGuards）       user: User = Depends(get_current_user)
全局守门（对照 APP_GUARD）        APIRouter(dependencies=[Depends(get_current_user)])
角色校验（对照 @Roles+RolesGuard） Depends(require_roles("admin"))
401 规范响应                      HTTPException(401, headers={"WWW-Authenticate": "Bearer"})
Authorize 弹窗记住 token          FastAPI(swagger_ui_parameters={"persistAuthorization": True})
```

## 小结

- FastAPI 认证 = 普通依赖：`OAuth2PasswordBearer` 提取 Bearer token 并自动 401，对照 Passport 策略 + AuthGuard 的组合。
- 完整登录流与 NestJS 的 AuthService + UsersService 结构一一对应：查库 -> `verify_password` -> 签发 token；登录端点用 `OAuth2PasswordRequestForm` 吃表单。
- pyjwt 的 `encode`/`decode` 对照 JwtService 的 `sign`/`verify`；`algorithms` 必须显式白名单，`exp` 由 pyjwt 自动校验。
- `get_current_user` 就是 `validate()` 回调的显式版：解码 + 查库兜底，返回值直接注入 handler。
- 角色鉴权用「依赖工厂」`require_roles("admin")` 复刻 `@Roles()` + RolesGuard，401/403 分层语义一致。
- `/docs` 的 Authorize 按钮由 `tokenUrl` 自动接线，对照 NestJS 侧 `addBearerAuth` + `@ApiBearerAuth` 的手动三连。

认证就位，users 资源也有了骨架，下一章把这些散落的路由、模型、依赖组织成可维护的项目结构--FastAPI 版的「Module 划分」--见 [模块化项目结构](/fastapi/12-模块化项目结构)。
