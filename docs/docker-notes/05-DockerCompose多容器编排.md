# 第 5 章：Docker Compose 多容器编排

## 本章概述

> 一个真实的全栈项目，从来不是「一个进程」：前端静态资源要 Nginx 伺服，API 是一个 Node 服务，数据存在 Redis，还有 MySQL……用 `docker run` 一个一个敲？端口、网络、启动顺序、环境变量全是手工活，敲错一个就全盘重来。Docker Compose 的答案是：把这些「怎么跑」全部写进一个 `docker-compose.yml`，然后一条命令 `docker compose up`，整套服务全部起活。作为前端，你早就见过这个模式了——monorepo 根目录的 `package.json` 用 `workspaces` 统一编排所有子包，一条 `npm run dev` 全仓启动。Compose 之于多容器，就是根 package.json 之于 monorepo。

> 官方文档：https://docs.docker.com/compose/
> Compose 文件语法参考：https://docs.docker.com/compose/compose-file/
> 中文参考：https://docker-practice.github.io/zh-cn/compose/

## 为什么需要 Compose：从「命令行杂技」到「声明式编排」

先看不用 Compose 时，跑一个「Node API + Redis」要敲多少命令：

```bash
# 1. 先建一个自定义网络（不然容器互相找不到）
docker network create my-app-net

# 2. 启动 Redis
docker run -d --name redis --network my-app-net redis:7

# 3. 启动 API（注意环境变量、端口、网络、启动顺序全靠脑子记）
docker run -d --name api --network my-app-net \
  -p 3000:3000 \
  -e REDIS_URL=redis://redis:6379 \
  my-api
```

三个命令还算能忍。可当你想停掉重来、换一个环境变量、让同事在自己机器上复现一模一样的环境呢？命令历史里翻半天？这就是「命令式」的痛——和你直接改 DOM 一样，状态全靠手工维护，不可复现。

Compose 的思路是「声明式」——和你写 React 一样：

```text
命令式 docker run  ≈  document.getElementById('app').innerHTML = ...
声明式 compose.yml ≈  ReactDOM.render(<App />, root)  —— 描述「我要什么」，不描述「怎么做的」
```

把「我要什么」写进 yml，剩下交给工具。这就是 Compose。

## 心智模型：Compose ≈ monorepo 的根 package.json

| Docker Compose | monorepo（npm workspaces / pnpm） | 说明 |
| -------------- | --------------------------------- | ---- |
| `docker-compose.yml` | 根目录 `package.json` 的 `workspaces` 字段 | 声明「这套系统有哪些成员」 |
| 一个 service | 一个子包（`packages/api`） | 一个 service = 一个容器 |
| `docker compose up` | `npm run dev`（turbo run dev） | 一条命令全部启动 |
| `docker compose up -d api` | `npm run dev --filter api` | 只启动某一个服务 |
| `docker compose down` | 关掉所有 dev server | 一键全停 |
| 服务名互访（`redis`） | 子包之间 `"api": "workspace:*"` | 成员之间用「名字」引用 |

monorepo 里子包用包名互相 import，Compose 里服务用**服务名**互访（下面细讲，这是本章最重要的一个点）。

> 历史包袱说明：老教程里你会看到 `docker-compose`（带横杠，Python 时代的独立工具）。现在它已合并进 Docker CLI，统一用 `docker compose`（空格）。两者命令参数基本一致，看到 `docker-compose up` 知道等价即可。

## docker-compose.yml 完整语法拆解

先看骨架，再逐字段讲：

```yaml
# docker-compose.yml —— Compose 的世界一切从这开始
# 固定文件名：docker-compose.yml / docker-compose.yaml / compose.yml 都能被自动识别

services:      # 必填：定义这套系统的所有「服务」（每个服务一个容器）
  # ...服务定义

networks:      # 可选：自定义网络（不写会用默认网络，够用）
  # ...

volumes:       # 可选：声明具名数据卷（持久化数据用，见第 4 章）
  # ...
```

顶层只有三块，核心工作量 99% 在 `services` 里。逐个过一遍常用字段：

```yaml
services:
  api:
    image: node:20-alpine        # 方式一：直接用现成镜像（类比 npm install 一个发布好的包）
    # build: ./api               # 方式二：本地构建（类比指向 workspace 里的本地子包）
    # build:
    #   context: ./api           #   构建上下文目录
    #   dockerfile: Dockerfile   #   使用的 Dockerfile，不写默认找这个名

    container_name: my-api       # 固定容器名（不写则自动生成 项目名-服务名-序号）

    ports:
      - "3000:3000"              # 端口映射，和 docker run -p 一模一样："宿主端口:容器端口"

    volumes:
      - ./api:/app               # bind mount：本地目录挂进容器，改代码即时生效
      - api-data:/app/data       # 具名卷：持久化数据（需在顶层 volumes 声明）

    environment:                 # 环境变量，类比 vite 的 .env 文件
      - NODE_ENV=production
      - REDIS_URL=redis://redis:6379   # 注意：这里写的是「服务名」redis！

    depends_on:                  # 声明依赖：先启动 redis 再启动 api
      - redis

    networks:
      - my-net                  # 加入自定义网络（不写默认就在 default 网络）

    restart: unless-stopped      # 崩溃自动重启策略（服务器部署常用）

    command: node server.js      # 覆盖镜像默认启动命令（类比 npm pkg 的 scripts 覆写）

networks:
  my-net:                        # 定义网络，同一网络内服务可用服务名互访

volumes:
  api-data:                      # 声明具名卷，数据不随容器消失
```

几个字段值得多说两句：

**`image` vs `build`** —— 就像「用 npm 上发布好的包」vs「用 workspace 里的本地源码」。数据库类服务（redis、mysql）直接 `image`；自己的应用代码用 `build`。两者也可同时写：`build` 构建，`image` 给构建结果起名。

**`environment` 的两种写法**：

```yaml
environment:
  # 数组写法（list 风格）
  - NODE_ENV=production
  - REDIS_URL=redis://redis:6379

environment:
  # 映射写法（object 风格）
  NODE_ENV: production
  REDIS_URL: redis://redis:6379
```

效果等价，选顺眼的。更工程化的做法是用 `env_file` 引入文件：

```yaml
env_file:
  - .env.production     # 类比 vite build --mode production 加载 .env.production
```

**`depends_on` 只管启动顺序，不管「就绪」** —— 这是新手最容易踩的坑：它保证 redis 容器**启动**了才启动 api，但不保证 redis **能接受连接**了。MySQL 启动要几秒钟初始化，API 一连就 ECONNREFUSED。解法在「常见陷阱」一节展开。

## 实战：编写「前端 + Node API + Redis」完整编排

场景：一个经典的留言板小项目——React 前端（vite build 产物交给 Nginx），Node API 读写 Redis。

目录结构（标准 monorepo 味道）：

```text
my-app/
├── docker-compose.yml     # 根编排文件，类比根 package.json
├── frontend/
│   ├── Dockerfile         # 多阶段：build 出 dist 再扔给 nginx（第 6 章细讲）
│   └── src/
├── api/
│   ├── Dockerfile
│   ├── package.json
│   └── server.js
└── .env                   # 敏感配置不进 git，类比前端 .env.local
```

完整的 `docker-compose.yml`：

```yaml
# 一套「前端 + Node API + Redis」的完整编排
services:

  # ─────────── 前端：Nginx 伺服静态资源 ───────────
  frontend:
    build:
      context: ./frontend          # 构建上下文是 frontend 目录
    container_name: my-app-frontend
    ports:
      - "8080:80"                  # 浏览器访问 http://localhost:8080
    depends_on:
      - api                        # 前端依赖 api（其实只是启动顺序习惯）
    restart: unless-stopped

  # ─────────── API：Node 服务 ───────────
  api:
    build:
      context: ./api
    container_name: my-app-api
    ports:
      - "3000:3000"                # 暴露 API 端口方便 curl 调试
    environment:
      NODE_ENV: production
      REDIS_URL: redis://redis:6379   # 关键！主机名是服务名 redis，不是 localhost
      PORT: "3000"
    depends_on:
      - redis                      # 先起 redis 再起 api
    restart: unless-stopped

  # ─────────── Redis：缓存/存储 ───────────
  redis:
    image: redis:7-alpine          # alpine 版更小，前端项目够用
    container_name: my-app-redis
    volumes:
      - redis-data:/data           # Redis 的持久化目录挂到具名卷，容器删了数据还在
    # 不写 ports：有意不暴露给宿主机，只允许网络内的服务访问（更安全）

volumes:
  redis-data:                      # 声明具名卷
```

逐段讲透几个关键设计：

**1. 为什么 API 连 Redis 写 `redis://redis:6379` 而不是 `redis://localhost:6379`？**

`localhost` 在容器里指的是**容器自己**——API 容器里又没有 Redis！Compose 会把同一套编排里的所有服务放进同一个网络，并自动配好 DNS：服务名 `redis` 直接解析到 Redis 容器的内部 IP。这就是 monorepo 里 `import { api } from '@my-app/api'` 的容器版——**用名字引用成员，而不是硬编码「路径/IP」**。

**2. 为什么 Redis 不写 `ports`？**

`ports` 是「暴露给宿主机（也就是你的浏览器 / 局域网）」。API 和 Redis 走内部网络互访**不需要** ports。少暴露一个端口就少一个被攻击面——本机调试时数据库通常不该让外部随便连。想临时用客户端连进去 debug？`docker compose exec redis redis-cli` 走进来即可（第 7 章细讲）。

**3. `volumes: redis-data:/data` 在防什么？**

防「容器一删数据蒸发」。Redis 容器删了重建（升级镜像、改配置都算重建），具名卷 `redis-data` 里的数据原地不动——类比你把组件状态提升到 Redux store，组件销毁重建，状态还在。忘了挂卷的下场见「常见陷阱」。

**4. API 的 Dockerfile 长什么样（简版）？**

```dockerfile
# api/Dockerfile —— 简版示意，完整优化见第 6 章
FROM node:20-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci                       # 先只装依赖，吃缓存（第 6 章细讲为什么）
COPY . .
EXPOSE 3000
CMD ["node", "server.js"]
```

## 核心命令：up / down / ps / logs

写好 yml，接下来是每天的日常操作。

```bash
# ── 启动 ──
docker compose up                 # 前台启动，日志直接刷屏（第一次调试用）
docker compose up -d              # 后台启动（生产/日常用，-d = detach）
docker compose up -d --build      # 强制重新构建镜像（改了 Dockerfile 后必须！）
docker compose up -d api          # 只启动 api（及它依赖的 redis）

# ── 查看 ──
docker compose ps                 # 查看本套服务状态，输出类似：
# NAME               IMAGE        STATUS         PORTS
# my-app-frontend    my-app-...   Up 2 minutes   0.0.0.0:8080->80/tcp
# my-app-api         my-app-...   Up 2 minutes   0.0.0.0:3000->3000/tcp
# my-app-redis       redis:7-...  Up 2 minutes   6379/tcp

# ── 日志（多容器时最常用） ──
docker compose logs               # 所有服务的日志合在一起刷
docker compose logs -f api        # 只看 api，-f 持续跟随（类比 tail -f）
docker compose logs --tail 100    # 只看最近 100 行

# ── 停止与清理 ──
docker compose stop               # 停止容器，容器和网络还保留（下次 start 秒起）
docker compose start              # 再次启动
docker compose down               # 停止并删除容器 + 网络（数据卷保留）
docker compose down -v            # 连数据卷一起删！清空 redis 数据，慎用
docker compose restart api        # 重启单个服务
```

重点提醒两个：

- **`up -d` 不等于「重新部署」**。改了源码后 `docker compose up -d`，Compose 发现服务没变就直接跳过——你得 `--build` 强制重建镜像，或者 `docker compose build api` 先构建。这是「我明明改了代码怎么没生效」的第一大来源。
- **`down -v` 是核弹**。它连 `volumes` 声明的具名卷一起删，Redis/MySQL 的数据会全部蒸发。`down` 不带 `-v` 才是日常安全操作。

单服务操作也和 `docker` 原生命令无缝衔接——Compose 起的容器就是普通容器：

```bash
docker compose exec api sh              # 进 api 容器的 shell（类比 ssh 进服务器）
docker compose exec redis redis-cli     # 直接进 redis 客户端
docker compose logs -f api | grep ERROR # 日志管道过滤，老朋友了
```

## 服务间互访实战验证

光说不练假把式。验证「服务名互访」，起个最小例子：

```yaml
# docker-compose.yml
services:
  redis:
    image: redis:7-alpine
  api:
    image: curlimages/curl:8.8.1     # 借个带 curl 的镜像做实验
    depends_on:
      - redis
    command: sleep 3600               # 让容器保持运行
```

```bash
docker compose up -d

# 进 api 容器，用「服务名」当主机名访问 redis
docker compose exec api sh -c "wget -qO- redis:6379 || true"
# redis 对 HTTP 请求会回复一段错误信息，但关键是：DNS 解析成功了！
# 说明「服务名 → 容器 IP」这条路是通的。

docker compose down
```

反面对照，在 API 里写 `redis://localhost:6379` 会得到 `ECONNREFUSED 127.0.0.1:6379`——因为容器里的 localhost 是它自己。记住这条错误信息，以后一眼识案。

## 多环境：overrides 文件

实际项目至少两套环境：开发要热更新挂源码，生产要稳定。Compose 支持「基础文件 + 覆盖文件」：

```bash
# 自动叠加：先读 docker-compose.yml，再用 docker-compose.override.yml 覆盖同名字段
docker compose up -d
# 手动指定：生产环境
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d
```

```yaml
# docker-compose.prod.yml —— 生产覆盖：不打端口洞、不加 debug 卷
services:
  api:
    ports: !Override []          # 覆盖为空：生产环境不把 3000 暴露给宿主机
  redis:
    ports: !Override []
```

类比 `vite build --mode` 用 `.env.production` 覆盖 `.env`——基础配置共享，差异显式声明。

## 常见陷阱与最佳实践

- **改了代码 `up -d` 没反应**：`up` 只在「服务定义变了」时重建容器。改源码/Dockerfile 后要 `docker compose up -d --build`。这条能省你半小时的「为什么没生效」。
- **`depends_on` 不等于「依赖已就绪」**：它只等容器启动，不等服务可连接。MySQL 初始化要几秒，API 开局就连接大概率失败。最佳实践：应用侧做**连接重试**（几乎所有数据库客户端库都支持 `retryStrategy` / `connectTimeout`），别指望编排层解决。
- **容器里连兄弟服务用 `localhost`**：报 `ECONNREFUSED` 九成是这个。同一 Compose 网络内用**服务名**当主机名。
- **端口冲突**：`ports: "3000:3000"` 要求宿主机 3000 空闲，被占用会报 `port is already allocated`。本地调试改成 `"3001:3000"` 即可（容器内代码不用动，它只知道自己监听 3000）。
- **yml 缩进用 Tab**：YAML 只允许空格缩进，Tab 会直接报解析错误。两个空格，和你的 `.prettierrc` 保持一致。
- **敏感信息硬编码进 yml**：密码、密钥别写死在 compose 文件里（它要进 git 的）。用 `env_file: .env` + `.gitignore` 掉 `.env`，和前端处理 API Key 一模一样。
- **顺手 `down -v`**：`-v` 删数据卷，数据库数据全没。日常清理只用 `down`；确认真要重置数据才加 `-v`。
- **服务名起得随性**：服务名就是网络里的 DNS 名，也是 `exec`/`logs` 的参数。起 `svc1`、`test2` 这种名字，两个月后自己都看不懂。
- **最佳实践**：compose 文件进 git、`.env` 不进 git；每个项目一个独立目录（Compose 默认用目录名当项目名，隔离不同项目的容器/网络/卷）。

## 速查表

| 命令 | 作用 | monorepo 类比 |
| ---- | ---- | ------------- |
| `docker compose up` | 前台启动全部服务 | `npm run dev` |
| `docker compose up -d` | 后台启动 | `npm run dev &` |
| `docker compose up -d --build` | 重新构建并启动 | 改代码后重新 dev |
| `docker compose up -d <svc>` | 只启动某服务 | `--filter` 单包启动 |
| `docker compose ps` | 查看服务状态 | `turbo ls` |
| `docker compose logs -f <svc>` | 跟随某服务日志 | 终端里的 dev server 输出 |
| `docker compose exec <svc> sh` | 进服务容器 | — |
| `docker compose build` | 只构建不启动 | `turbo build` |
| `docker compose stop` | 停止但保留容器 | Ctrl+C 后进程还在可 resume |
| `docker compose start` | 启动已停止的服务 | — |
| `docker compose restart <svc>` | 重启某服务 | — |
| `docker compose down` | 删容器 + 网络（留卷） | 关全部 dev server |
| `docker compose down -v` | 连数据卷一起删（慎用） | `rm -rf node_modules` + 数据 |

## 小结

本章把「多容器」从手工杂技变成了声明式编排：`docker-compose.yml` 声明 services（image 或 build）、ports、volumes、environment、depends_on、networks，`up/down/logs/ps` 一套命令管理全套服务；最核心的一条心法——**同网络内服务用服务名互访，容器里没有 localhost**。Compose 就是容器世界的 monorepo 根 package.json。

不过我们的 `build` 还是个「简版」：构建出来的镜像可能有 1GB，里面塞满了 node_modules 和构建工具。下一章讲怎么把镜像瘦下来——多阶段构建 + .dockerignore，1GB 到 50MB 的魔法。

下一章：[第 6 章：镜像优化与 .dockerignore](06-镜像优化与dockerignore.md)
