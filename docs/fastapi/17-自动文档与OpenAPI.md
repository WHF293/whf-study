# 第 17 章：自动文档与 OpenAPI

## 本章概述

> NestJS 里要得到一份像样的 Swagger 文档，你需要 `@nestjs/swagger` + 在 `main.ts` 里 `SwaggerModule.setup()` + 给每个 DTO 逐字段加 `@ApiProperty()` + 给每个方法加 `@ApiOperation()` / `@ApiTags()`--装饰器几乎和字段声明一样长。FastAPI 从 `app = FastAPI()` 那一刻起，`/docs` 就已经可用，**文档是类型标注的副产品**。本章解释这个「零配置」背后的原理（TS 编译后类型丢失 vs Python 运行时保留类型），再教你从「能用」调到「好用」：摘要、示例、分组、安全方案、定制 schema。

## 17.1 为什么 FastAPI 能零配置，NestJS 不能

一句话：**Python 的类型标注在运行时还在，TypeScript 的类型在编译成 JS 后就没了**。

```python
# Python：这行代码运行时，item_id 是 int、q 是 str 这件事"真实存在"
@app.get("/items/{item_id}")
async def read_item(item_id: int, q: str | None = None):
    ...
# FastAPI 在启动时读函数签名（inspect.signature），逐参数拿到类型，
# 校验规则、OpenAPI schema 全部由此推导，无需任何额外声明
```

```typescript
// TypeScript：interface 编译后消失，运行时只剩 { } 空壳
class CreateUserDto {
  @ApiProperty({ example: 'mitsuri' })   // 没有这行，文档里就是空白
  username: string;
  @IsString()                            // class-validator 靠它做校验
  @ApiProperty()                         // @nestjs/swagger 靠它做文档 ← 两套标注！
  password: string;
}
```

TS 的类型只活在编译期，所以 NestJS 生态必须引入**装饰器元数据**（`reflect-metadata`）在运行时「抄写」类型--校验抄一份（class-validator）、文档再抄一份（@nestjs/swagger），两套体系各自为政。而 Python 3.10+ 的标注是**语言级特性**，运行时可完整读取，加上 Pydantic 模型自带字段约束，**校验与文档天然同源**：

| | NestJS | FastAPI |
| :-- | :--- | :--- |
| 类型信息的载体 | 装饰器元数据（需手动标注） | 函数签名 + Pydantic 模型（自动） |
| 校验来源 | class-validator 装饰器 | 类型标注 + `Field()` 约束 |
| 文档来源 | @nestjs/swagger 装饰器 | 与校验同一份信息 |
| 维护成本 | 同一字段标两遍 | 标一遍（甚至零遍） |
| 文档与实际行为脱节 | 常见（忘加 @ApiProperty） | 几乎不可能 |

> **核心心智**：NestJS 里「代码、校验、文档」是三件事，FastAPI 里是**同一份类型信息的三个投影**。这也是为什么本系列从第 1 章就强调：类型标注是 FastAPI 的命根子--不写类型，不只是没有类型提示，是校验和文档一起塌方。

## 17.2 文档三入口

```python
app = FastAPI()   # 就这一行，三个入口全部就绪
```

| 地址 | 内容 | NestJS 对应 | 适合 |
| :--- | :--- | :--- | :--- |
| `/docs` | Swagger UI，可交互发请求 | `SwaggerModule.setup('docs')` | 开发调试、联调 |
| `/redoc` | ReDoc，三栏阅读型文档 | 需额外配置 | 给前端/外部阅读 |
| `/openapi.json` | 机器可读的 OpenAPI 3.1 schema | `SwaggerModule.loadPluginMetadata` 产物 | 代码生成、导入 Apifox/Postman |

生产环境若想关闭或保护文档：

```python
from fastapi import FastAPI

# 方案一：直接不生成文档（省去路由开销）
app = FastAPI(openapi_url=None)          # 三个入口全部失效

# 方案二：换个隐蔽路径（相当于给 /docs 改挂载点）
app = FastAPI(docs_url="/api-docs", redoc_url=None, openapi_url="/api/schema")

# 方案三：保留但用路由依赖保护（结合第 7 章的依赖注入）
from deps import verify_docs_token
app = FastAPI(dependencies=[Depends(verify_docs_token)])
```

## 17.3 路径操作装饰器参数：补齐人读的信息

类型能推导「参数是什么」，推不出「这个接口干嘛的」。人读的信息需要显式补充，对照 `@ApiOperation` / `@ApiTags` / `@Deprecated()`：

```python
app = FastAPI()

@app.post(
    "/items/",
    status_code=201,                       # 文档里同时改变默认响应码（见 17.5）
    summary="创建商品",                     # 相当于 @ApiOperation({ summary })
    description="**幂等**：同名商品返回已有记录。"   # 支持 Markdown，相当于 description
                  " 需要管理员权限。",
    tags=["items"],                        # 相当于 @ApiTags('items')，见 17.8
    deprecated=False,                      # 设为 True 相当于 @Deprecated()，Swagger 上划线
    response_description="创建成功后的完整商品",     # 200 响应的说明文字
)
async def create_item(item: Item):
    ...
```

| 装饰器参数 | @nestjs/swagger 对应 | 作用 |
| :-- | :--- | :--- |
| `summary` | `@ApiOperation({ summary })` | 接口一行摘要 |
| `description` | `@ApiOperation({ description })` | 详细说明（Markdown） |
| `tags` | `@ApiTags('items')` | 文档分组（见 17.8） |
| `deprecated=True` | `@Deprecated()` + `@ApiOperation({ deprecated: true })` | 标记弃用 |
| `response_description` | `@ApiOkResponse({ description })` | 成功响应说明 |
| `status_code` | `@HttpCode(201)` | 成功响应码（文档+行为） |
| `response_model` | `@ApiOkResponse({ type })` | 成功响应结构（文档+裁剪） |

> 注意最后两行：NestJS 里 `@HttpCode` / 序列化拦截器是行为，`@ApiResponse({type})` 是文档，分开维护；FastAPI 的 `status_code` / `response_model` **既是行为又是文档**，改一处两边同步。

## 17.4 示例：Body(examples=...) 与 Field(examples=[...])

示例值是文档里最影响联调效率的部分。FastAPI 有两层入口，对照 `@ApiProperty({ example })`：

**模型层：`Field(examples=[...])`**（相当于 DTO 上的 @ApiProperty example）：

```python
from pydantic import BaseModel, Field

class Item(BaseModel):
    name: str = Field(examples=[" sakura-mochi "], description="商品名称")
    price: float = Field(
        examples=[12.5],
        gt=0,                                   # 约束同样进文档：Swagger 显示 minimum: 0, exclusive
        description="单价，必须大于 0",
    )
    tags: list[str] = Field(default=[], examples=[["甜品", "季节限定"]])
```

**接口层：`Body(openapi_examples=...)`**（相当于 `@ApiBody({ examples })`，给整个请求体配多组示例）：

```python
from fastapi import Body

@app.post("/items/")
async def create_item(
    item: Item = Body(
        openapi_examples={                       # 命名示例组，Swagger 里下拉选择
            "普通商品": {
                "summary": "最简创建",
                "value": {"name": "樱饼", "price": 12.5, "tags": ["甜品"]},
            },
            "带完整标签": {
                "summary": "含可选项",
                "value": {"name": "草莓大福", "price": 15.0,
                          "tags": ["甜品", "新品", "限量"]},
            },
        },
    ),
):
    ...
```

> Pydantic v2 中 `Field(example=...)`（单数）已废弃为 `examples=[...]` 列表；旧的 `schema_extra` / `Field(json_schema_extra={...})` 仍可用作逃生舱，塞任意 JSON Schema 关键字。

## 17.5 status_code + response_model 即文档

第 6 章讲过 `response_model` 的裁剪行为，这里强调它**同时是文档的响应结构声明**：

```python
class UserIn(BaseModel):
    username: str
    password: str          # 入参有密码

class UserOut(BaseModel):
    id: int
    username: str          # 出参没有密码 -- 文档里 POST /users 的响应结构就没有

@app.post("/users/", response_model=UserOut, status_code=201)
async def create_user(user: UserIn) -> UserOut:    # 返回类型标注也会进文档
    ...
```

打开 `/docs`，POST /users 的请求 schema 是 `UserIn`、响应 schema 是 `UserOut`、响应码 201--**一行文档装饰器都没写**。多种成功/错误响应也能声明（对照 `@ApiOkResponse` / `@ApiNotFoundResponse`）：

```python
from fastapi.responses import JSONResponse

@app.get("/users/{user_id}", responses={
    404: {"description": "用户不存在",
          "content": {"application/json": {"example": {"detail": "用户不存在"}}}},
})
async def get_user(user_id: int):
    ...
```

## 17.6 定制 OpenAPI schema：custom_openapi

需要在 schema 里改 title、版本、全局说明，或叠加自定义扩展字段（如给网关、Apifox 识别的 `x-` 字段）时，重写 `app.openapi`：

```python
from fastapi import FastAPI
from fastapi.openapi.utils import get_openapi

app = FastAPI()

def custom_openapi():
    if app.openapi_schema:              # 缓存：只生成一次
        return app.openapi_schema
    openapi_schema = get_openapi(
        title="蜜璃的甜品店 API",        # 相当于 DocumentBuilder().setTitle(...)
        version="2.5.0",                # .setVersion(...)
        description="本系列示例项目，NestJS 视角讲解",   # .setDescription(...)
        routes=app.routes,
    )
    # 任意自定义修改，比如全局加一个扩展字段
    openapi_schema["info"]["x-logo"] = {"url": "https://example.com/logo.png"}
    app.openapi_schema = openapi_schema
    return app.openapi_schema

app.openapi = custom_openapi            # 覆盖默认生成函数
```

对照 NestJS：

```typescript
const config = new DocumentBuilder()
  .setTitle('蜜璃的甜品店 API')
  .setVersion('2.5.0')
  .setDescription('本系列示例项目')
  .addBearerAuth()                       // 安全方案也在这里声明（见 17.7）
  .build();
const document = SwaggerModule.createDocument(app, config);
SwaggerModule.setup('docs', app, document);
```

| 定制项 | NestJS DocumentBuilder | FastAPI |
| :-- | :--- | :--- |
| 标题/版本/描述 | `.setTitle/.setVersion/.setDescription` | `FastAPI(title=, version=, description=)` 或 custom_openapi |
| 服务器地址 | `.addServer` | `FastAPI(servers=[...])` |
| 联系人/协议 | `.setContact/.setLicense` | `FastAPI(contact=..., license_info=...)` |
| 自定义扩展 | 需后处理 document 对象 | custom_openapi 里直接改 dict |

## 17.7 Swagger 的 Authorize：安全方案与第 11 章的呼应

第 11 章认证方案选型在这里直接影响文档体验：

**方案 A：OAuth2PasswordBearer（推荐）**--文档右上角出现 Authorize 按钮，可输入账号密码直接在 Swagger 里完成登录：

```python
from fastapi.security import OAuth2PasswordBearer

oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/auth/token")   # tokenUrl 指向登录接口

@app.get("/users/me")
async def me(token: str = Depends(oauth2_scheme)):
    ...
```

`/docs` 页面点 Authorize -> 输入 username/password -> Swagger 自动 POST `/auth/token` 拿 token 并给后续所有请求加上 `Authorization: Bearer ...`。**前提**：登录接口的表单参数用 `OAuth2PasswordRequestForm` 声明，这样 schema 里才描述得出「这里收用户名密码」。

**方案 B：HTTPBearer**--只在文档里声明 Bearer 头，token 需要自己先拿：

```python
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
security = HTTPBearer()      # 文档显示 Authorize 按钮，直接粘贴 token

@app.get("/users/me")
async def me(cred: HTTPAuthorizationCredentials = Depends(security)):
    ...    # cred.credentials 就是 token 字符串
```

| | NestJS | FastAPI |
| :-- | :--- | :--- |
| 声明安全方案 | DocumentBuilder `.addBearerAuth()` | security 依赖（`OAuth2PasswordBearer` / `HTTPBearer`）|
| 标注受保护接口 | `@ApiBearerAuth()` 逐个加 | handler 里 `Depends(security)` 即自动标注 |
| 文档内登录 | 需自定义 login 端点配合 | OAuth2 方案原生支持，一键式 |

> 又见同一个模式：NestJS 里行为（Guard）和文档（@ApiBearerAuth）分两处维护，FastAPI 里 `Depends(security)` 一处声明，校验与文档同时就位。

## 17.8 文档分组：tags 的两级配置

接口多了以后 `/docs` 一屏放不下，用 tags 分组（相当于 `@ApiTags` + swagger 插件排序）：

```python
app = FastAPI(
    openapi_tags=[                     # 定义分组的元信息（名称、描述、顺序）
        {"name": "items", "description": "商品管理：增删改查与库存"},
        {"name": "users", "description": "用户：注册、登录、个人信息"},
        {"name": "admin", "description": "管理员专用接口"},
    ]
)

@app.get("/items/", tags=["items"])
async def list_items(): ...

@app.get("/admin/stats", tags=["admin", "items"])   # 可以属于多个分组
async def stats(): ...
```

没有 `openapi_tags` 时，tags 依然生效（按字母排序）；加上后可控制**展示顺序**与每组说明。对照 Nest：`@ApiTags('items')` 打标 + DocumentBuilder 不参与排序，描述要靠 `@ApiOperation` 硬塞。

## 常见陷阱与最佳实践

- **不写类型标注还指望文档**：`def f(item_id)` 没有标注，OpenAPI 里就是无类型无校验的透传参数。文档质量 = 类型标注质量。
- **生产环境裸奔 /docs**：内部系统无所谓；对外产品建议 `openapi_url=None` 或用依赖保护，避免接口结构全量泄露。
- **改了文档描述却看不到变化**：Swagger UI 有缓存，强刷或访问 `/openapi.json` 确认；custom_openapi 一定要缓存 `app.openapi_schema`，否则每次请求重新生成。
- **混用 example（单数）与 examples**：Pydantic v2 规范是 `examples=[...]` 列表；单数写法静默失效不报错，最容易白忙一场。
- **security 依赖只加了但没在文档用**：Authorize 按钮出现的前提是至少一个路由 `Depends` 了 security 对象；想在文档中标注但不想真的校验，用 `Depends(security, use_cache=True)` 并在实现里放行。
- **响应结构与实际返回不符**：`response_model` 声明了却 return 了一个不兼容对象，运行时会抛出序列化错误（ResponseValidationError）--这其实是文档与行为强绑定的「福报」，报错比文档撒谎好。
- **description 里忘了 Markdown 能力**：`description` 支持 Markdown，接口的业务规则、幂等性说明、错误码表都写在这里，别挤在 summary。

## 速查表

```
任务                          关键代码
──────────────────────────────────────────────────────────────────
三个文档入口                  /docs  /redoc  /openapi.json
关闭文档                      FastAPI(openapi_url=None)
改文档地址                    FastAPI(docs_url="/api-docs")
接口摘要/详情                 @app.get(..., summary=..., description=...)
分组打标                      tags=["items"]（路由装饰器上）
分组排序与说明                FastAPI(openapi_tags=[{"name":..., "description":...}])
标记弃用                      deprecated=True
字段示例/说明                 Field(examples=[...], description=...)
请求体多组示例                Body(openapi_examples={"名称": {"value": {...}}})
声明响应模型                  response_model=UserOut + status_code=201
多种响应码说明                responses={404: {"description": ...}}
定制 schema                   def custom_openapi(): ... ; app.openapi = custom_openapi
文档内登录                    OAuth2PasswordBearer(tokenUrl="/auth/token")
仅 Bearer 声明               HTTPBearer() 作为依赖
全局保护文档                  FastAPI(dependencies=[Depends(guard)])
```

## 小结

- Python 类型运行时保留 + Pydantic 模型，使校验与 OpenAPI 文档同源--NestJS 需要两套装饰器维护的信息，FastAPI 一份类型信息全部覆盖。
- 三个文档入口零配置可用：`/docs` 调试、`/redoc` 阅读、`/openapi.json` 供工具消费。
- 人读信息（summary/description/tags/deprecated）用路由装饰器参数补充，对照 `@ApiOperation` / `@ApiTags`。
- 示例分两层：`Field(examples=)` 管字段，`Body(openapi_examples=)` 管整个请求体的多组示例。
- `status_code` / `response_model` 既是行为也是文档，一处声明两边同步。
- 安全方案由 `OAuth2PasswordBearer` / `HTTPBearer` 依赖自动声明，Swagger 的 Authorize 可直接完成文档内登录。
- 需要 title/version 之外的定制时，用 custom_openapi 函数接管生成过程。

至此，一个能被测试（第 15 章）、能推流（第 16 章）、文档齐全的 API 就绪了。最后一步：把它部署到生产环境，并用一张完整的迁移对照表收束整个系列。下一章见 [部署、生产实践与迁移指南](/fastapi/18-部署生产实践与迁移指南)。
