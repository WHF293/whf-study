# 第 10 章：数据库集成：SQLAlchemy

## 本章概述

> NestJS 里持久化是「拼装积木」：TypeORM 或 Prisma 负责 ORM，`@nestjs/typeorm` 的 `forRoot()` 负责连接，`@InjectRepository()` 负责注入，migration 命令负责建表。Python 世界没有 NestJS 那样的官方 ORM 绑定，**SQLAlchemy 一个库把 ORM、连接池、迁移工具链（通过 Alembic）全包了**，而它与 FastAPI 的粘合剂不是模块系统，是第 7 章学过的 `Depends()` + 一个 `yield` 会话依赖。本章用一个完整的 `users` 资源（增查改查）串起全流程：定义模型、管理引擎生命周期、注入会话、分层 DTO，最后补上 Alembic 迁移与异步版选型。

## 10.1 SQLAlchemy 2.0 的定位：TypeORM + Prisma 的合体

先建立坐标系：

| 职责 | NestJS 生态 | Python 生态 |
| :--- | :--- | :--- |
| ORM 与查询 | TypeORM / Prisma Client | SQLAlchemy ORM |
| 连接配置 | `TypeOrmModule.forRoot()` | `create_engine()` 自己管 |
| 实体定义 | `@Entity()` + `@Column()` | `class User(Base)` + `mapped_column()` |
| 数据注入 | `@InjectRepository(User)` | `Depends(get_db)` |
| 迁移 | `prisma migrate` / `typeorm migration` | Alembic（SQLAlchemy 官方配套） |
| 池化 | driver 内置 / Prisma 内置 | SQLAlchemy 内置（QueuePool） |

几个心智差异提前打好预防针：

- **没有 Repository 类**。TypeORM 给你 `repo.find()`、`repo.findOneBy()`，Prisma 给你 `prisma.user.findMany()`；SQLAlchemy 的查询写在 `Session` 上：`session.scalars(select(User).where(...)).all()`。它更像「手写 SQL 的类型化版本」，自由度更高，团队约定更重要。
- **2.0 风格**。SQLAlchemy 2.0 完成了 API 大改版：查询统一走 `select()`（旧版 `session.query()` 仍是兼容层），类型标注全面引入 `Mapped[]`。本系列只讲 2.0 风格，网上旧教程的 `query(User).filter(...)` 可以直接跳过。
- **安装**：`pip install "sqlalchemy[asyncio]"`（含异步支持），迁移另装 `pip install alembic`。SQLite 驱动 Python 自带，PostgreSQL 需要 `pip install psycopg2-binary`（同步）或 `pip install asyncpg`（异步）。

## 10.2 Declarative Base 定义模型：Mapped[] 与 mapped_column()

NestJS + TypeORM 的实体：

```typescript
// user.entity.ts
import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn } from 'typeorm';

@Entity('users')
export class User {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ unique: true })
  email: string;

  @Column()
  name: string;

  @Column({ type: 'boolean', default: true })
  isActive: boolean;

  @CreateDateColumn()
  createdAt: Date;
}
```

SQLAlchemy 2.0 的等价模型：

```python
# models.py
from datetime import datetime

from sqlalchemy import Boolean, DateTime, String, func
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    """所有模型的声明基类。

    对照 TypeORM：那里 @Entity() 装饰器直接挂类上；
    这里所有模型继承同一个 Base，元数据（表清单）收集在 Base.metadata 上，
    Alembic 自动发现表靠的就是它。
    """


class User(Base):
    __tablename__ = "users"  # 对照 @Entity('users') 指定表名

    # Mapped[int] 是 Python 类型标注；mapped_column() 才是列定义（主键、索引等）
    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)

    # Mapped[str] 推断出 VARCHAR；unique=True 对照 @Column({ unique: true })
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    name: Mapped[str] = mapped_column(String(50))

    # Mapped[bool] -> BOOLEAN；default 对照 @Column({ default: true })
    is_active: Mapped[bool] = mapped_column(default=True)

    # 可空列：类型标注写 str | None（Python 3.10+ 联合类型）
    bio: Mapped[str | None] = mapped_column(String(500), default=None)

    # server_default=func.now() 对照 @CreateDateColumn()：由数据库生成默认值
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
```

关键对照点：

- **类型驱动**：`Mapped[str]` 既是 Python 静态类型（Pylance 认），又决定数据库列类型推断（SQLAlchemy 认）--一箭双雕，和 TypeORM 里 TS 类型 + `@Column` 类型二选一声明不同。`Mapped[str | None]` 直接表达可空性，不需要 `nullable: true`。
- `mapped_column()` 内可以覆盖一切：`String(50)` 定长度、`unique=True`、`index=True`、`server_default`（数据库层默认值）与 `default`（Python 层默认值，前者对照数据库 `DEFAULT` 子句，后者只在 INSERT 时由 Python 填充）。
- **关系定义**（`relationship` + `ForeignKey`）留到需要时查文档即可，思想与 `@OneToMany`/`@ManyToOne` 一致：

```python
from sqlalchemy import ForeignKey
from sqlalchemy.orm import relationship

class Post(Base):
    __tablename__ = "posts"
    id: Mapped[int] = mapped_column(primary_key=True)
    # 外键 + 约定命名，对照 @ManyToOne(() => User) @JoinColumn()
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    # 反向关系；lazy="selectin" 类似 TypeORM 的 relations 预加载策略
    user: Mapped["User"] = relationship(back_populates="posts")

# User 侧补：posts: Mapped[list["Post"]] = relationship(back_populates="user")
```

## 10.3 engine 与 SessionFactory：lifespan 里管理连接

NestJS 里连接池交给 `TypeOrmModule.forRootAsync()`，模块销毁时自动断开。FastAPI 没有模块系统，**engine 的创建与释放写进第 8 章的 lifespan**：

```python
# database.py -- 数据库基础设施（对照 TypeOrmModule.forRoot 的配置文件）
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker

# 连接串：开发期用 SQLite，改配置即可切 PostgreSQL
DATABASE_URL = "sqlite:///./app.db"
# PostgreSQL 版："postgresql+psycopg2://user:pass@localhost:5432/mydb"

# engine = 连接池（对照 forRoot 里的连接配置；pool_size 等参数在这里）
engine = create_engine(
    DATABASE_URL,
    echo=False,            # True 时打印每条 SQL，调试期很好用
    pool_pre_ping=True,    # 取连接前探活，防止用到已被数据库断开的连接
    connect_args={"check_same_thread": False},  # 仅 SQLite 需要（FastAPI 多线程访问）
)

# SessionFactory：生产 Session 的工厂，对照 NestJS 里底层被注入的 EntityManager
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
```

```python
# main.py -- lifespan 管理（对照 forRoot 的连接生命周期 + onApplicationShutdown）
from contextlib import asynccontextmanager
from fastapi import FastAPI
from database import engine
from models import Base

@asynccontextmanager
async def lifespan(app: FastAPI):
    # startup：开发期直接建表（生产用 Alembic，见 10.7）
    Base.metadata.create_all(engine)
    yield
    # shutdown：释放连接池，对照 TypeORM 连接的自动 dispose
    engine.dispose()

app = FastAPI(lifespan=lifespan)
```

`expire_on_commit=False` 值得单独一提：默认提交后 ORM 对象的字段会「过期」，下次访问触发重新查询--而会话往往已关闭，于是报 `DetachedInstanceError`。关掉它，提交后对象仍可安全读取，这对「commit 之后还要序列化返回给前端」的 Web 场景几乎是必配。

## 10.4 get_db 依赖：yield 会话的注入

这是 FastAPI + SQLAlchemy 的**标准胶水代码**，逐行理解它：

```python
# deps.py
from collections.abc import Generator

from sqlalchemy.orm import Session

from database import SessionLocal


def get_db() -> Generator[Session, None, None]:
    """每个请求一个 Session，请求结束自动关闭。

    对照 @InjectRepository(User)：
    - 语义相同：handler 声明依赖，框架负责创建与回收
    - 机制不同：NestJS 从容器拿单例 Repository；
      FastAPI 每请求开一个 Session（相当于每请求一个事务边界）
    """
    db = SessionLocal()
    try:
        yield db  # yield 之前 = 请求前（拦截器的 pre-handler）
    finally:
        db.close()  # yield 之后 = 请求后，无论成功还是异常都执行（finally 语义）
```

```python
# 使用侧
@router.get("/users/{user_id}")
def find_user(user_id: int, db: Session = Depends(get_db)):
    ...
```

它解决了三件事：

1. **事务边界**：一个请求一个 Session，天然隔离并发请求的数据可见性。
2. **异常清理**：第 9 章讲过，handler 抛异常时 `finally` 仍执行，会话必被关闭，连接必还连接池。
3. **可测试性**：测试时用 `app.dependency_overrides[get_db]` 换成测试库会话（第 15 章展开），对照 NestJS 测试里 override Repository Provider。

> 若需要「请求内显式事务」（一个接口多次 commit 要么全成功要么全回滚），把 `try` 块改成 `yield db; db.commit()` + `except: db.rollback(); raise` 的写法，语义接近 NestJS 的 `@Transaction()` 装饰器。

## 10.5 CRUD 完整实战：users 资源

把前面的积木拼成完整的增查改查。先看查询语法的心法：**一切查询从 `select()` 开始**：

```python
from sqlalchemy import select
from sqlalchemy.orm import Session

from models import User

# SELECT * FROM users WHERE email = :email LIMIT 1
# 对照 TypeORM: repo.findOneBy({ email })
def get_user_by_email(db: Session, email: str) -> User | None:
    stmt = select(User).where(User.email == email)
    return db.scalars(stmt).first()          # scalars() 取第一列（ORM 对象）

# SELECT * FROM users WHERE is_active = true OFFSET 20 LIMIT 10
# 对照 Prisma: prisma.user.findMany({ where: { isActive: true }, skip: 20, take: 10 })
def list_active_users(db: Session, skip: int = 0, limit: int = 10) -> list[User]:
    stmt = select(User).where(User.is_active).offset(skip).limit(limit)
    return db.scalars(stmt).all()
```

完整的路由层：

```python
# routers/users.py
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from deps import get_db
from models import User
from schemas import UserCreate, UserUpdate, UserOut

router = APIRouter(prefix="/users", tags=["users"])


@router.post("", response_model=UserOut, status_code=201)   # 对照 @Post() + @HttpCode(201)
def create_user(payload: UserCreate, db: Session = Depends(get_db)):
    if db.scalars(select(User).where(User.email == payload.email)).first():
        raise HTTPException(status_code=409, detail="邮箱已被注册")
    user = User(**payload.model_dump())  # Pydantic -> ORM：解包构造（对照 dto 转 entity）
    db.add(user)                         # 对照 repo.create(dto)（只登记，未落库）
    db.commit()                          # 真正执行 INSERT，对照 repo.save()
    db.refresh(user)                     # 取回数据库生成的时间戳/自增 id
    return user


@router.get("/{user_id}", response_model=UserOut)          # 对照 @Get(':id')
def find_user(user_id: int, db: Session = Depends(get_db)):
    user = db.get(User, user_id)         # 按主键查，对照 repo.findOneBy({ id })
    if user is None:
        raise HTTPException(status_code=404, detail="用户不存在")
    return user


@router.get("", response_model=list[UserOut])              # 对照 @Get() 列表
def list_users(skip: int = 0, limit: int = 10, db: Session = Depends(get_db)):
    return db.scalars(select(User).offset(skip).limit(limit)).all()


@router.patch("/{user_id}", response_model=UserOut)        # 对照 @Patch(':id')
def update_user(user_id: int, payload: UserUpdate, db: Session = Depends(get_db)):
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="用户不存在")
    for field, value in payload.model_dump(exclude_unset=True).items():
        # exclude_unset：只取客户端实际传的字段，对照 NestJS 里 PartialType + 忽略 undefined
        setattr(user, field, value)
    db.commit()
    db.refresh(user)
    return user


@router.delete("/{user_id}", status_code=204)              # 对照 @Delete(':id') + 204
def delete_user(user_id: int, db: Session = Depends(get_db)):
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="用户不存在")
    db.delete(user)
    db.commit()
```

增删改的固定节奏是 **`add`/`delete` -> `commit` -> `refresh`**，对照 TypeORM 的 `repo.save()`（它一步做完）--SQLAlchemy 把「登记」与「提交」拆开，给了你在 commit 前多做几件事（如同会话内写多条记录组成事务）的空间。

## 10.6 Pydantic 与 ORM 的分层：from_attributes 转换

TypeORM 的 entity 直接出入参是常见的脏写法；规范做法是 entity（数据库形状）与 DTO（接口形状）分离。FastAPI 侧完全同构：**ORM 模型管存储，Pydantic 模型管接口**，两者间用 `from_attributes` 打通：

```python
# schemas.py -- 接口模型（对照 DTO 目录：create-user.dto.ts / user.dto.ts）
from pydantic import BaseModel, ConfigDict, EmailStr


class UserCreate(BaseModel):
    """入参 DTO：只要客户端该给的"""
    email: EmailStr
    name: str
    bio: str | None = None


class UserUpdate(BaseModel):
    """部分更新 DTO：对照 PartialType(CreateUserDto) -- 全部可选"""
    name: str | None = None
    bio: str | None = None


class UserOut(BaseModel):
    """出参 DTO：对照 @Exclude() 密码后的响应序列化"""
    model_config = ConfigDict(from_attributes=True)  # 允许从 ORM 对象读属性（Pydantic v2 写法）

    id: int
    email: EmailStr
    name: str
    is_active: bool
    bio: str | None
```

`from_attributes=True`（v1 时代叫 `orm_mode`）是**反向转换**的关键：`response_model=UserOut` 时，FastAPI 拿到 ORM 的 `User` 对象，靠它 `UserOut.model_validate(user)` 完成转换--你不需要手写 `UserOut(id=user.id, ...)`。而**正向转换**（DTO -> ORM）在 10.5 的 `User(**payload.model_dump())` 已经演示，即「解包构造」。

两个方向的分工：

```
请求 -> UserCreate（校验） --model_dump()--> User（ORM） --commit--> 数据库
数据库 --> User（ORM） --from_attributes--> UserOut（裁剪） --> 响应
```

> 好处与 NestJS 一致：`UserOut` 不声明 `password_hash` 字段，敏感列就不会出现在响应里；`UserCreate` 没有的字段，客户端传了也进不了数据库。**接口形状即安全边界**。

## 10.7 Alembic 迁移：prisma migrate 的对照

`Base.metadata.create_all()` 只适合开发期玩具，生产改表必须走迁移：可审查、可回滚、可版本化。Alembic 是 SQLAlchemy 官方迁移工具：

```bash
# 1. 初始化（对照 prisma migrate dev 的初始化 / typeorm migration:generate）
alembic init alembic

# 2. 修改 alembic.ini：sqlalchemy.url = postgresql+psycopg2://user:pass@localhost/mydb

# 3. 修改 alembic/env.py，把模型的 Base.metadata 引进来（Alembic 不会自动发现你的模型）
#    from models import Base
#    target_metadata = Base.metadata

# 4. 自动对比模型与数据库，生成迁移脚本（对照 prisma migrate dev --name init）
alembic revision --autogenerate -m "create users table"

# 5. 执行迁移（对照 prisma migrate deploy）
alembic upgrade head

# 回滚一步（对照 prisma migrate resolve，更常用）
alembic downgrade -1
```

生成的迁移脚本是一份可编辑的 Python 文件（`alembic/versions/xxx_create_users_table.py`），`autogenerate` 之后**务必人工审查**--它对类型变更、改名的检测有盲区，这一点与 prisma 的迁移脚本同样需要 review。命令对照：

| 任务 | Prisma | TypeORM | Alembic |
| :-- | :--- | :--- | :--- |
| 生成迁移 | `migrate dev --name x` | `migration:generate -n x` | `revision --autogenerate -m x` |
| 应用迁移 | `migrate deploy` | `migration:run` | `upgrade head` |
| 回滚 | `migrate resolve` | `migration:revert` | `downgrade -1` |
| 迁移历史 | `migrate status` | `migration:show` | `history` |

## 10.8 异步 SQLAlchemy：async_sessionmaker + asyncpg

第 1 章埋的坑在这里兑现：**如果 handler 是 `async def` 却用同步 SQLAlchemy，每个查询都会卡住整个事件循环**。高并发服务应走全异步链路：

```bash
pip install asyncpg alembic   # asyncpg：PostgreSQL 异步驱动
```

```python
# database.py -- 异步版（差异用注释标出）
from sqlalchemy.ext.asyncio import (
    AsyncSession,          # 异步会话
    async_sessionmaker,
    create_async_engine,
)

DATABASE_URL = "postgresql+asyncpg://user:pass@localhost:5432/mydb"
# 注意驱动名是 +asyncpg；SQLite 异步版为 sqlite+aiosqlite:///./app.db

engine = create_async_engine(DATABASE_URL, pool_pre_ping=True)
AsyncSessionLocal = async_sessionmaker(engine, expire_on_commit=False)


async def get_db():  # 对照第 7 章的异步 yield 依赖
    async with AsyncSessionLocal() as db:  # async with 自动 close
        yield db
```

```python
# 查询侧：async def + await 执行
from sqlalchemy import select

@router.get("", response_model=list[UserOut])
async def list_users(db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(User).limit(10))
    return result.scalars().all()
```

增删改差异：`await db.commit()`、`await db.refresh(user)`，`db.get` 变 `await db.get(User, id)`。

**同步还是异步？选型建议**：

| 场景 | 推荐 | 理由 |
| :--- | :--- | :--- |
| 内部管理后台、低并发 | 同步 + `def` handler | 代码简单，线程池兜底足够 |
| 高并发 API、IO 密集 | 全异步链路 | 事件循环吞吐优势才能兑现 |
| 混合（历史代码） | 逐步迁移 | 同步库调用的接口保持 `def`，别硬塞进 `async def` |

判断标准只有一条：**handler 的 `def`/`async def` 必须与它调用的库的同步/异步一致**。异步 SQLAlchemy 配 `def` handler 是浪费，同步 SQLAlchemy 配 `async def` handler 是事故。

## 10.9 总对照表：TypeORM -> SQLAlchemy 概念映射

```
TypeORM / Prisma 概念           SQLAlchemy 对应
──────────────────────────────────────────────────────────────────
@Entity('users')                class User(Base): __tablename__ = 'users'
@Column({ unique: true })       mapped_column(unique=True)
@PrimaryGeneratedColumn()       mapped_column(primary_key=True)
@CreateDateColumn()             server_default=func.now()
@ManyToOne / @OneToMany         ForeignKey() + relationship()
Repository (repo.findOneBy)     Session: db.get(User, id)
Repository (repo.find)          db.scalars(select(User).where(...)).all()
qb.whereAnd / where 等值          select().where(User.email == x)
repo.save(entity)               db.add() + db.commit() + db.refresh()
repo.remove(entity)             db.delete() + db.commit()
TypeOrmModule.forRoot()         create_engine() + lifespan
@InjectRepository(User)         db: Session = Depends(get_db)
prisma migrate / typeorm:mig    alembic revision --autogenerate + upgrade
PartialType(CreateUserDto)      UserUpdate（字段全可选的 BaseModel）
ClassSerializerInterceptor      response_model=UserOut + from_attributes
```

## 常见陷阱与最佳实践

- **Session 跨请求复用**：Session 不是线程安全对象，永远走 `get_db` 每请求一个。把 `SessionLocal()` 存全局变量是并发事故的起点。
- **忘了 `expire_on_commit=False`**：commit 后访问字段触发 `DetachedInstanceError`。理解机制（提交即过期）再决定关闭与否；Web 场景直接关。
- **`autogenerate` 不审查就提交**：Alembic 检测不出「列改名」（会生成 drop + add，数据丢失）、部分类型变更。迁移脚本必须 code review。
- **同步引擎配 `async def`**：事件循环被每个查询阻塞，压测 throughput 断崖式下跌。全链路一致性是铁律（10.8）。
- **在 handler 里写复杂查询**：小项目无妨，规模上来后把查询函数集中到 `crud/` 或 service 层（第 12 章的结构），别让 SQL 细节漏到路由层。
- **N+1 查询**：`relationship` 默认懒加载，循环里访问关联属性会打一堆 SQL。用 `select(User).options(selectinload(User.posts))` 预加载，思路同 TypeORM 的 `relations`/`leftJoinAndSelect`。
- **SQLite 的 `check_same_thread`**：只有 SQLite 需要 `connect_args={"check_same_thread": False}`，PostgreSQL/MySQL 不需要，照抄配置到生产会困惑。

## 速查表

```
任务                              关键代码
──────────────────────────────────────────────────────────────────
定义模型基类                      class Base(DeclarativeBase): ...
定义列                            id: Mapped[int] = mapped_column(primary_key=True)
可空列                            bio: Mapped[str | None] = mapped_column(default=None)
建引擎（同步/异步）                create_engine(url) / create_async_engine(url)
会话工厂                          sessionmaker / async_sessionmaker(engine)
每请求会话依赖                    def get_db(): yield SessionLocal() ... finally close
按主键查                          db.get(User, id)
条件查询                          db.scalars(select(User).where(User.email == e)).first()
列表 + 分页                       select(User).offset(skip).limit(limit)
新增                              db.add(u); db.commit(); db.refresh(u)
部分更新                          model_dump(exclude_unset=True) + setattr 循环
删除                              db.delete(u); db.commit()
Pydantic <- ORM                   model_config = ConfigDict(from_attributes=True)
Pydantic -> ORM                   User(**payload.model_dump())
生成迁移                          alembic revision --autogenerate -m "msg"
应用 / 回滚迁移                   alembic upgrade head / downgrade -1
```

## 小结

- SQLAlchemy 一库身兼 TypeORM（ORM）+ 连接池 + Prisma Migrate（Alembic 迁移）三职，与 FastAPI 的粘合靠 `Depends(get_db)` 的 yield 会话。
- 2.0 风格：`Mapped[]` 类型标注 + `mapped_column()` 定义列，`select().where()` 统一查询入口，抛别旧教程的 `session.query()`。
- engine 生命周期放 lifespan（`create_all`/`dispose`），对照 `TypeOrmModule.forRoot` 的托管方式。
- ORM 模型与 Pydantic 模型必须分层：`from_attributes` 做 ORM->DTO，`model_dump()` 做 DTO->ORM，接口形状即安全边界。
- 异步选型的唯一铁律是 handler 与驱动同步/异步一致；高并发走 asyncpg + `async_sessionmaker` 全异步链路。
- 生产改表交给 Alembic，`autogenerate` 之后必须人工审查迁移脚本。

数据能存能取了，接下来给这套 users 资源加上登录与鉴权：OAuth2PasswordBearer 怎么对照 Passport 策略、`get_current_user` 依赖怎么复刻 JwtAuthGuard--见 [认证与鉴权：OAuth2 与 JWT](/fastapi/11-认证与鉴权OAuth2与JWT)。
