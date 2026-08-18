# 第 4 章：Pydantic 数据校验

## 本章概述

> NestJS 里做请求校验，你需要三件套：`class CreateUserDto` + `class-validator` 装饰器（`@IsString()`、`@MinLength(3)`）+ 全局 `ValidationPipe`。FastAPI 把这三件事合并成了一件事--**继承一个 `BaseModel`，类型标注即校验规则**。本章对照 DTO 体系逐个拆解 Pydantic v2 的字段声明、约束、错误格式与自定义校验器，看完你会发现：NestJS 里「装饰器描述校验、TS 类型描述形状」两套体系并存的割裂感，在 Python 里被一套类型系统统一了。

## 4.1 定位对照：BaseModel vs DTO + class-validator

先看 NestJS 熟悉的写法：

```typescript
// create-user.dto.ts -- NestJS：类型与校验是两套体系
import { IsString, MinLength, IsEmail } from 'class-validator';

export class CreateUserDto {
  @IsString()
  @MinLength(2)
  name: string; // TS 类型说 string，装饰器再说一遍 string

  @IsEmail()
  email: string; // 类型只能写 string，"是邮箱"这件事装饰器才知道
}
```

FastAPI 的同等实现：

```python
# schemas.py -- FastAPI：类型即校验
from pydantic import BaseModel, Field, EmailStr

class CreateUserModel(BaseModel):
    name: str = Field(min_length=2)   # 类型声明 str，Field 补充长度约束
    email: EmailStr                    # 类型本身就是"邮箱"这个语义
```

核心差异一句话：**TypeScript 的类型在编译后被擦除，运行时校验必须靠装饰器重建一套元数据；Python 的类型标注是运行时真实存在的对象**（通过 `__annotations__` 可读取），Pydantic 直接拿它当校验规则的来源。所以 NestJS 是「类型 + 装饰器」双轨制，FastAPI 是「类型」单轨制。

| 职责 | NestJS | FastAPI / Pydantic |
| :-- | :-- | :--- |
| 声明字段类型 | TS 类型标注 | Python 类型标注 |
| 声明约束 | `@MinLength()` 等装饰器 | `Field(min_length=...)` |
| 触发校验 | `ValidationPipe`（需手动挂全局） | **默认开启**，Pydantic 模型做参数即校验 |
| 校验失败 | `BadRequestException`（400） | `422 Unprocessable Entity` |
| 文档生成 | 还需 `@ApiProperty()` 再写一遍 | 自动从模型推导 |

> **命名习惯**：FastAPI 官方教程常把模型放在 `schemas.py`（对应 NestJS 的 `dto/` 目录）。本系列沿用 `XxxIn` / `XxxModel` / `XxxOut` 后缀区分入参与出参，等价于 NestJS 的 `CreateXxxDto` / `XxxResponseDto`。

## 4.2 字段类型声明：基础类型对照表

Pydantic 支持的类型远比 class-validator 的装饰器直观，因为它们就是 Python 内置类型：

```python
from pydantic import BaseModel
from datetime import datetime, date
from decimal import Decimal
from uuid import UUID

class TypesDemo(BaseModel):
    username: str                      # @IsString()
    age: int                           # @IsInt()，传 "18" 字符串会被强转，传 "abc" 报 422
    height: float                      # @IsNumber()，整数 175 也会转成 175.0
    is_active: bool                    # @IsBoolean()，"true"/"1"/1 都能正确解析
    created_at: datetime               # @IsDateString() 且解析成 Date 对象
    birthday: date
    balance: Decimal                   # 金额场景，避免浮点误差（TS 生态用 string 或 decimal.js）
    user_id: UUID                      # "550e8400-..." 自动解析成 UUID 对象
    tags: list[str]                    # @IsArray() + 每项 @IsString()
    profile: dict[str, str]            # Record<string, string>
```

两个值得注意的行为：

1. **宽松转换**：JSON 里的 `"age": "18"` 会被 Pydantic **成功转换**为 `18`（str -> int 在无损时允许）。这相当于 `ValidationPipe({ transform: true })` + `enableImplicitConversion` 的效果，而且是默认行为。
2. **失败即 422**：转换不了（`"abc"` -> int）直接打回，handler 根本不会执行。

## 4.3 默认值与可选字段：`| None` vs `?`

NestJS 的可选字段写 `nickname?: string` 或 `@IsOptional()`。Pydantic 的规则更细致，值得单独记：

```python
from pydantic import BaseModel
from typing import Optional  # 3.10+ 更推荐 | None 写法

class UserFields(BaseModel):
    # 1. 必填字段：只有类型，没有默认值
    name: str

    # 2. 有默认值的字段：类型 = 默认值，缺省时自动填充
    role: str = "user"

    # 3. 可选字段（三种子写法，效果等价）
    nickname: str | None = None          # 推荐：缺省时为 None
    nickname2: Optional[str] = None      # typing.Optional，同上
    nickname3: str | None = "anonymous"  # 可选但有缺省值

    # 4. 大坑预警：只有 | None 没有默认值，仍然是必填！
    avatar: str | None  # 必须传，但允许传 null（对应 TS 的 avatar: string | null，没有 ?）
```

对照表：

| Python 写法 | 含义 | TypeScript 等价 |
| :-- | :--- | :--- |
| `name: str` | 必填，不能为 null | `name: string` |
| `name: str = "x"` | 可省略，缺省 `"x"` | `name: string = "x"` + 参数默认值 |
| `name: str \| None = None` | 可省略，缺省 null | `name?: string \| null` |
| `name: str \| None` | **必填**，但值可为 null | `name: string \| null`（无 `?`） |

> 第四行是最常见的坑：从 TS 的直觉出发，看到 `| None` 就以为是可选--不是。**「可不可省略」由有没有默认值决定，「能不能是 null」由类型里有没有 None 决定**，两件事互相独立。

## 4.4 Field() 约束：对标 class-validator 装饰器

`Field()` 是 Pydantic 的约束中枢，从 `pydantic` 导入（注意：**不是 `dataclasses.field`**，虽然长得像）。对照速查：

```python
from pydantic import BaseModel, Field

class Product(BaseModel):
    # 字符串约束
    name: str = Field(min_length=2, max_length=50)      # @IsString() @Length(2, 50)
    sku: str = Field(pattern=r"^[A-Z]{3}-\d{4}$")        # @Matches(/.../)

    # 数值约束（int/float 通用）
    price: float = Field(gt=0, le=99999)                 # @IsPositive() @Max(99999)
    stock: int = Field(ge=0)                             # @Min(0)
    discount: float = Field(default=1.0, gt=0, le=1)     # 约束 + 默认值组合

    # 集合约束
    tags: list[str] = Field(min_length=1, max_length=10) # @ArrayMinSize(1)（v2 里长度约束叫 min/max_length）

    # 描述与示例（顺带喂给 OpenAPI 文档，一箭双雕）
    description: str = Field(
        default="",
        title="商品描述",                                  # @ApiProperty({ title })
        description="给用户看的商品详情文案",               # @ApiProperty({ description })
        examples=["纯棉 T 恤，2024 夏季款"],                # @ApiProperty({ example })
    )
```

约束参数与装饰器的完整对照：

| 约束 | Pydantic `Field()` | class-validator |
| :-- | :-- | :-- |
| 字符串/数组长度 | `min_length` / `max_length` | `@MinLength()` / `@MaxLength()` / `@Length()` |
| 数值下界 | `gt`（严格大于）/ `ge`（大于等于） | `@Min()`（对应 ge） |
| 数值上界 | `lt`（严格小于）/ `le`（小于等于） | `@Max()`（对应 le） |
| 正则 | `pattern` | `@Matches()` |
| 枚举成员 | 类型直接写 `Literal["a","b"]` 或 `Enum` | `@IsIn()` / `@IsEnum()` |
| UUID/邮箱 | 类型写 `UUID` / `EmailStr` | `@IsUuid()` / `@IsEmail()` |

> 注意 `gt`/`ge` 与 `lt`/`le` 的区别（greater-than / greater-or-**e**qual），这四个缩写来自数学记号 `>` `≥` `<` `≤`。`Field(ge=0)` 才等价 `@Min(0)`，写 `gt=0` 会拒绝 `stock: 0`。

## 4.5 自动校验与 422 错误响应体

Pydantic 模型做完 FastAPI 的参数后，校验自动发生。构造一个会失败的请求看响应：

```python
from fastapi import FastAPI
from pydantic import BaseModel, Field

app = FastAPI()

class CreateUserModel(BaseModel):
    name: str = Field(min_length=2)
    age: int = Field(ge=0, le=150)

@app.post("/users")
def create_user(user: CreateUserModel):
    return {"id": 1, **user.model_dump()}
```

发送不合法的 body：`{"name": "A", "age": 200}`，得到 422 响应：

```json
{
  "detail": [
    {
      "type": "string_too_short",
      "loc": ["body", "name"],
      "msg": "String should have at least 2 characters",
      "input": "A",
      "ctx": {"min_length": 2}
    },
    {
      "type": "int_greater_than_le",
      "loc": ["body", "age"],
      "msg": "Input should be less than or equal to 150",
      "input": 200,
      "ctx": {"le": 150}
    }
  ]
}
```

对照 NestJS 的 `ValidationPipe` 错误体（`BadRequestException`，状态码 400）：

```json
{
  "message": ["name must be longer than or equal to 2 characters", "age must not be greater than 150"],
  "error": "Bad Request",
  "statusCode": 400
}
```

关键差异：

- **状态码**：FastAPI 用 422（语义上「格式是 JSON 但语义不合法」），NestJS 默认 400。前端错误处理要注意区分；想统一格式可注册全局异常处理器（第 9 章）。
- **定位字段 `loc`**：`["body", "name"]` 精确到「哪个参数的哪个字段」，嵌套模型会继续往下钻（第 5 章见）。
- **错误类型 `type`**：Pydantic v2 每种错误有稳定标识（`string_too_short`、`int_parsing` 等），比 message 字符串更适合程序化处理。

## 4.6 model_config：ConfigDict 与 extra 行为

NestJS 的 `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true })` 控制多余字段怎么办。Pydantic 把这类配置挂在模型类上，用 `model_config`：

```python
from pydantic import BaseModel, ConfigDict

class StrictUser(BaseModel):
    # Pydantic v2 推荐写法：ConfigDict（v1 是 class Config: ... 内部类，已过时）
    model_config = ConfigDict(extra="forbid")

    name: str
    age: int
```

`extra` 的三种取值对照 ValidationPipe：

| Pydantic `extra` | 行为 | NestJS 对应 |
| :-- | :--- | :--- |
| `"ignore"`（**默认**） | 多余字段静默丢弃 | `whitelist: true`（剥掉多余字段放行） |
| `"forbid"` | 多余字段触发 422 | `whitelist: true, forbidNonWhitelisted: true` |
| `"allow"` | 多余字段原样保留在实例上 | 不传 whitelist（默认全收） |

实测 `extra="forbid"` 后发送 `{"name": "蜜璃", "age": 18, "isAdmin": true}`：

```json
{
  "detail": [
    {
      "type": "extra_forbidden",
      "loc": ["body", "isAdmin"],
      "msg": "Extra inputs are not permitted",
      "input": true
    }
  ]
}
```

> **安全视角**：`extra="ignore"` 的默认行为防住了「_mass assignment_ 攻击」--恶意注入 `isAdmin` 字段不会进入模型实例，因为构造实例时就被剥掉了。但如果你后面用 `dict` 手动透传数据，这个保护就不存在了，所以涉及权限字段时更推荐 `forbid`，让攻击者直接吃 422。

## 4.7 自定义校验器：@field_validator

class-validator 里写自定义逻辑，是加一个 `@ValidateIf` 组合或自定义约束装饰器；Pydantic 直接在模型里写方法：

```python
from pydantic import BaseModel, field_validator, model_validator

class SignupModel(BaseModel):
    username: str
    password: str
    password_confirm: str

    @field_validator("username")
    @classmethod  # 必须加：v2 的校验器是类方法
    def username_alphanumeric(cls, v: str) -> str:
        # v 是已经通过类型转换与 Field 约束的值
        if not v.replace("_", "").isalnum():
            raise ValueError("用户名只能包含字母、数字、下划线")  # 抛 ValueError 即校验失败
        return v  # 必须返回值；也可以在这里做规范化（如 v = v.strip().lower()）

    @model_validator(mode="after")  # 跨字段校验，等价 v1 的 @root_validator
    def passwords_match(self) -> "SignupModel":
        if self.password != self.password_confirm:
            raise ValueError("两次密码不一致")
        return self  # mode="after" 时必须返回 self
```

NestJS 的同等跨字段校验通常要出 DTO 体系--写自定义 `ValidatorConstraint` 或在 Service 里手动比对（class-validator 的 `@ValidateIf` 很难优雅表达「两字段相等」）。**Pydantic 把单字段校验（`field_validator`）和多字段校验（`model_validator`）都收在模型内部**，这是 DTO 写法真正占便宜的地方。

两个细节：

- 校验器里抛 `ValueError`（或 `AssertionError`），Pydantic 会把它包装成 422 响应；抛别的异常会变成 500，别抛错。
- `mode="before"` 的 model_validator 可以在字段解析**之前**拿到原始 dict，适合处理遗留格式的数据清洗（较少用）。

## 4.8 语义类型：EmailStr / HttpUrl

Pydantic 内置了一批「自带校验语义」的类型，替代 `@IsEmail()`、`@IsUrl()` 这类装饰器：

```python
from pydantic import BaseModel, EmailStr, HttpUrl, IPvAnyAddress, PositiveInt

class Contact(BaseModel):
    email: EmailStr            # "not-an-email" -> 422
    homepage: HttpUrl          # 强制 http/https 开头，且必须是合法 URL
    server_ip: IPvAnyAddress   # IPv4 或 IPv6
    port: PositiveInt          # 内置约束类型，等价 Field(gt=0)
```

**安装提示**：`EmailStr` 和其他字符串语义类型依赖校验库，第一次使用会报错提示。装上即可：

```bash
pip install "pydantic[email]"
# 或在项目一开始就装全家桶
pip install "fastapi[standard]"  # 已包含 email 依赖
```

不装的话启动就抛 `ImportError: email-validator is not installed`--这是新手第一天最常撞见的报错之一。

## 4.9 心智总结：类型即校验

把本章的对照收拢成一张心智地图：

- **TS 的类型是「编译期注释」**：擦除后运行时一无所有，所以 NestJS 需要 class-validator 用装饰器把校验信息重新「刻」回运行时，`@nestjs/swagger` 再刻一遍给文档用。同一份元数据，写了三遍（TS 类型、装饰器、ApiProperty）。
- **Python 的类型是「运行时对象」**：`__annotations__` 在运行时完整可读，Pydantic 读它做校验，FastAPI 读它生成 OpenAPI。**写一遍，校验与文档全部到位**。
- **代价**：mypy / pyright 静态检查时，Pydantic 校验器方法体内部的类型不保证成立（校验是运行时行为），所以 `field_validator` 里仍要防御式编程；类型检查器与运行时校验是互补而非替代关系--pyright 帮你抓住「代码写错了」，Pydantic 帮你抓住「数据传错了」。

## 常见陷阱与最佳实践

- **`str | None` 不等于可选**：没有默认值就是必填。可选必须写 `str | None = None`，这是 TS 直觉下最容易踩的坑。
- **误用 `dataclasses.field`**：`from dataclasses import field` 与 `from pydantic import Field` 长得像但完全不同，导入时看清楚。
- **`gt` 与 `ge` 混淆**：`stock: int = Field(gt=0)` 会拒绝 `0`，库存场景应该用 `ge=0`。
- **校验器里抛普通 Exception**：只有 `ValueError` / `AssertionError` 会转成 422，其余全是 500。
- **忘记装 `pydantic[email]`**：`EmailStr` 用不了且报错信息很长，第一时间检查依赖。
- **过度依赖默认的 `extra="ignore"`**：涉及权限、金额的入参模型建议显式 `extra="forbid"`，把恶意字段挡在门外并留下 422 日志。
- **在模型里写业务逻辑**：`field_validator` 适合「格式与不变量」校验（如两次密码一致），查库判重这类有副作用校验应该放到依赖项或 Service（第 7 章）。

## 速查表

```
任务                          关键代码
───────────────────────────────────────────────────────────────────
定义模型                      class User(BaseModel):
必填字段                      name: str
可选字段                      name: str | None = None
默认值                        role: str = "user"
字符串长度约束                Field(min_length=2, max_length=50)
数值范围约束                  Field(ge=0, le=150) / gt / lt
正则匹配                      Field(pattern=r"^...")
枚举                          Literal["a", "b"] 或 Enum
邮箱 / URL 类型               EmailStr / HttpUrl（需 pip install "pydantic[email]"）
禁止多余字段                  model_config = ConfigDict(extra="forbid")
单字段自定义校验              @field_validator("name") + @classmethod
跨字段校验                    @model_validator(mode="after")
校验失败状态码                422，错误在 response.detail[].loc/msg
转 dict / 从 dict 建          user.model_dump() / User.model_validate(data)
```

## 小结

- `BaseModel` 一个动作合并了 NestJS 的 DTO 类型、class-validator 装饰器、ApiProperty 文档三件套。
- 类型标注即校验规则：Python 类型运行时可读，这是与 TS「类型擦除」的根本分野。
- `| None` 与默认值是两件独立的事：前者管「能不能是 null」，后者管「能不能省略」。
- `Field()` 的 `min_length/ge/le/pattern` 与 class-validator 装饰器一一对应，还顺带生成文档示例。
- `ConfigDict(extra="forbid")` 等价 `whitelist + forbidNonWhitelisted`；默认 `ignore` 已防 mass assignment。
- 自定义校验器分两级：`@field_validator` 单字段、`@model_validator(mode="after")` 跨字段，抛 `ValueError` 即 422。
- 校验失败返回 422 而非 NestJS 的 400，`detail[].loc` 可精确定位到字段。

模型本身会写了，但它怎么接到请求上、又怎么一层层嵌套成真实业务里的复杂结构？下一章讲请求体的声明方式与嵌套模型--见 [请求体与嵌套模型](/fastapi/05-请求体与嵌套模型)。
