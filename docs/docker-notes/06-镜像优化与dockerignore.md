# 第 6 章：镜像优化与 .dockerignore

## 本章概述

> 第一次用 Dockerfile 打包前端项目的人，十个有九个会在 `docker images` 那一刻倒吸一口凉气：一个 vite + React 的静态站，镜像竟然 1.2GB？里面装着完整的 node_modules、node 运行时、构建工具链——而你真正需要的，只是 `dist/` 里那几个静态文件和一个 Nginx。这就像把整个 `node_modules`、webpack、TypeScript 编译器全部上传到服务器，只为了伺服三个 html。本章讲两把瘦身手术刀：`.dockerignore`（类比 `.gitignore`，不该进镜像的文件一开始就别进来）和多阶段构建（类比「本地 `vite build`，只把 dist 部署上线」），顺便讲清 Docker layer 缓存原理——为什么 `COPY package.json` 必须放在 `COPY .` 前面。

> 官方文档·多阶段构建：https://docs.docker.com/build/building/multi-stage/
> 官方文档·.dockerignore：https://docs.docker.com/build/concepts/context/#dockerignore-files
> 中文参考：https://docker-practice.github.io/zh-cn/image/dockerignore.html

## 第一刀：.dockerignore

### 它是什么

`.gitignore` 你天天写——哪些文件不进版本库。`.dockerignore` 一模一样，只是换了个关卡：**哪些文件不进构建上下文**。

先补一个前置知识：执行 `docker build` 时，Docker 会把 Dockerfile 所在目录（构建上下文）的**所有文件**打包发给 Docker 引擎。如果你的项目里有 500MB 的 node_modules、一堆日志、.env 文件——统统都会被打包上传，然后才轮到 Dockerfile 里的 `COPY . .` 把它们抄进镜像。

```bash
docker build -t my-app .
#                               ↑ 这个点就是「构建上下文」目录
# 上下文里的一切都会被打包发给 Docker 引擎——包括你不想给的东西
```

### 怎么写

```text
# .dockerignore —— 放在构建上下文根目录，和 .gitignore 并排

# ── 依赖：容器里会自己 npm ci，绝不要把本机的 node_modules 打进去 ──
node_modules

# ── 构建产物：镜像里会重新 build，本地产物是垃圾 ──
dist
build
.next
.output

# ── 版本控制与 IDE ──
.git
.gitignore
.vscode
.idea

# ── Docker 自己的文件（防止「套娃」）──
Dockerfile
.dockerignore
docker-compose*.yml

# ── 环境变量文件：镜像里带密钥 = 泄露事故 ──
.env
.env.*

# ── 日志与临时文件 ──
*.log
npm-debug.log*
.DS_Store

# ── 文档类大文件 ──
README.md
docs
```

语法和 `.gitignore` 完全同源：`node_modules` 匹配任意层级、`*.log` 通配、`!` 取反（`!dist/keep.me` 例外保留）。

### 不写的代价

- **镜像虚胖**：本机 node_modules 是按你的操作系统装的（Windows/macOS 上还有一堆 `.bin`、平台二进制），打进 Linux 镜像既没用又占空间。
- **构建巨慢**：每次 build 都要上传整个上下文给 Docker 引擎，上下文越大传输越久。
- **缓存失效**（后面细讲）：`COPY . .` 的内容一变，这层缓存就废——日志文件变了也算变。
- **安全事故**：`.env` 里的数据库密码、API Key 被 `COPY . .` 一锅端进镜像。镜像谁 pull 谁都能翻，等于把密钥公开。

其中「平台二进制」问题尤其隐蔽：macOS 上 `npm install` 装的 `esbuild`、`sharp` 都是 macOS 二进制，COPY 进 Linux 容器直接跑不起来。容器里的依赖必须**在容器里装**。

## 第二刀：多阶段构建（Multi-stage Build）

### 前端的老规矩：源码和产物分离

你从来不会把 `vite`、TypeScript、整个 `src/` 部署到线上服务器——本地（或 CI）执行 `vite build`，只把 `dist/` 目录扔给 Nginx/CDN。**构建工具是脚手架，用完就拆；产物才是交付物。**

单阶段 Dockerfile 的问题就是把脚手架和房子一起交付了：

```dockerfile
# ❌ 单阶段构建：把「施工现场」原样交付
FROM node:20            # 1GB 的完整 Node 镜像
WORKDIR /app
COPY . .
RUN npm ci && npm run build   # node_modules、源码、构建工具全在镜像里
EXPOSE 80
# 跑静态文件居然需要整个 Node 运行时 + node_modules……
```

多阶段构建 = 把「npm ci && vite build」和「伺服静态文件」拆成两个独立阶段，最后只把产物带过去：

```dockerfile
# ✅ 多阶段构建：施工现场 vs 交付的房子

# ── 阶段一：builder（施工现场，用完即弃）──
FROM node:20-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci                    # 只装依赖，单独成层（吃缓存，下面细讲）
COPY . .
RUN npm run build             # 产出 /app/dist

# ── 阶段二：运行时（真正交付的房子）──
FROM nginx:alpine
COPY --from=builder /app/dist /usr/share/nginx/html
#                         ↑ 产物        ↑ Nginx 默认静态目录
# 只拷 dist！node_modules、源码、Node 运行时统统留在 builder，不会进入最终镜像
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
```

逐行拆关键点：

- `FROM node:20-alpine AS builder` —— `AS` 给阶段起名。起名后才能被后面的 `COPY --from=builder` 引用，名字比数字（`--from=0`）可读得多。
- `COPY --from=builder /app/dist ...` —— 从 builder 阶段**只**拷指定路径。这是两个阶段之间唯一的传送门：没拷的东西全部丢弃。
- 第二阶段基于 `nginx:alpine` —— 最终镜像里根本没有 Node。就像线上服务器从不关心你用没用 TypeScript 写的源码。

### Node API 项目也适用

前端常见误区：多阶段构建只是「静态站 + Nginx」的招。其实 Node 服务同样受益——**devDependencies 不该进生产镜像**：

```dockerfile
# Node API 的多阶段构建：devDependencies 留在 builder
FROM node:20-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci                       # 装全部依赖（含 dev：TS、类型、测试工具）
COPY . .
RUN npm run build                # 假设 tsc 编译到 dist/

FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev            # 只装生产依赖！
COPY --from=builder /app/dist ./dist
EXPOSE 3000
CMD ["node", "dist/server.js"]
```

TypeScript、ESLint、测试框架全是 devDependencies，几百 MB 就这么省下来了——和你 `npm install --production` 部署的老智慧完全一致。

## 瘦身前后对比

以一个典型 vite + React 项目为例（`docker images` 实测大致量级）：

| 方案 | 镜像体积 | 镜像里装了什么 |
| ---- | -------- | -------------- |
| 单阶段，`FROM node:20`，node 伺服静态文件 | ~1.1 GB | Node 全量运行时 + node_modules + 源码 + dist |
| 单阶段，`FROM node:20-alpine` | ~450 MB | 同上，基础镜像小了 |
| 多阶段，`nginx:alpine` 伺服 dist | **~50 MB** | Nginx + 几个静态文件 |
| 多阶段 + nginx:alpine + gzip 后的 dist | ~30 MB | 同上，产物更小 |

1GB → 50MB，20 倍的差距。实际收益不只是「看着舒服」：

- **拉取/推送快**：CI 每次部署 pull 镜像，50MB 和 1GB 是秒级和分钟级的区别。
- **启动快**：容器创建时镜像层只读挂载，层少而小，扩容更快。
- **攻击面小**：镜像里没有 Node、没有 node_modules，就没有那些依赖的 CVE 漏洞。Nginx 伺服静态文件，连业务代码都没有。

## Layer 缓存原理：为什么 COPY package.json 要放在 COPY . 前面

这是本章最值得吃透的原理，也是面试常客。

### Dockerfile 每条指令 = 一层

Docker 构建镜像像千层饼：`FROM`、`RUN`、`COPY` 每条指令都生成一层（layer），层层叠成最终镜像。关键机制是**层缓存**：

```text
构建时，Docker 从上往下逐层检查：
  这层的「输入」和上次构建时一模一样？
    ├─ 是 → 直接复用缓存层，跳过执行（毫秒级）
    └─ 否 → 这层重新执行，且【后面所有层全部作废重建】
```

注意那个「连坐」规则：**某一层缓存失效，其后所有层全部重建**。类比链式哈希——前面变一个字符，后面全变。

### 两种指令的失效判定

| 指令 | 缓存失效条件 |
| ---- | ------------ |
| `RUN npm ci` | 指令文本变了 |
| `COPY A B` | A 指向的**文件内容**变了（内容哈希对比，不看时间戳） |

### 错误顺序 vs 正确顺序

```dockerfile
# ❌ 错误写法：改一行代码，重装全部依赖
COPY . .                        # 源码任何文件一变 → 这层缓存失效
RUN npm ci                      # 连坐！每次都重新下载安装全部依赖
# 后果：改一个字符的 CSS，也要等 3 分钟的 npm ci

# ✅ 正确写法：先拷依赖清单，再拷源码
COPY package.json package-lock.json ./   # 只要依赖清单没变，这层永远命中缓存
RUN npm ci                                 # 缓存命中 → 秒过
COPY . .                                   # 源码变了只作废这一层
```

这个套路你已经会了——它就是 **`npm ci` 缓存**的镜像版。CI 里你配置 `actions/cache` 时 key 用 `hashFiles('**/package-lock.json')`：锁文件没变就直接恢复 node_modules，跳过安装。Docker 的 layer 缓存干的是同一件事，只不过粒度从「整个 node_modules 目录」细化到了「每条指令一层」。

「先 COPY 不常变的，再 COPY 常变的」是排序总纲：

```dockerfile
COPY package.json package-lock.json ./   # 最不常变：依赖清单
RUN npm ci                                # 不常变：依赖安装结果
COPY . .                                  # 常变：源码
RUN npm run build                         # 常变：构建产物
```

### 亲手验证缓存效果

```bash
docker build -t cache-test .        # 第一次：全程执行，较慢
# 输出里每层前面显示  CACHED 的就是命中缓存的层：
# => CACHED [2/5] COPY package.json package-lock.json ./
# => CACHED [3/5] RUN npm ci

# 现在改一下 src 里的某个组件，再构建：
docker build -t cache-test .
# => CACHED [2/5] COPY package.json package-lock.json ./   ← 依赖层还是缓存！
# => CACHED [3/5] RUN npm ci                               ← npm ci 秒过！
# => [4/5] COPY . .                                        ← 只有从这里开始重建

# 再验证反面：往 package.json 加一个依赖试试，npm ci 那层立刻作废
```

`CACHED` 这个词，就是 Docker 在告诉你「npm ci 的钱我省下了」。

### BuildKit 缓存挂载（进阶选读）

npm ci 除了下载还有解包写盘，即使命中 layer 缓存，首次安装仍慢。BuildKit 提供缓存挂载，把下载缓存持久化到层之外：

```dockerfile
# syntax=docker/dockerfile:1
RUN --mount=type=cache,target=/root/.npm npm ci
# 把 npm 的下载缓存目录挂成缓存卷，重装依赖时复用 tarball，不用重新下载
```

类比：layer 缓存 = 「整个 node_modules 直接恢复」，缓存挂载 = 「至少 npm 的下载包别重新下」。前者失效时后者兜底。现代 Docker Desktop 默认启用 BuildKit，照抄即可。

## 常见陷阱与最佳实践

- **没有 .dockerignore，`COPY . .` 把 node_modules 打进镜像**：除了体积，还有跨平台二进制问题（macOS 装的 esbuild 在 Linux 容器里跑不起来）。依赖必须在容器里装。
- **`.env` 被打进镜像**：`docker history 镜像名` 能看到每层执行过的操作，密钥进镜像等于公开。环境变量用 `docker run -e` / Compose 的 `env_file` 在**运行时**注入，永远不写进构建。
- **改了代码没重新 build**：镜像里的代码是构建那一刻的快照，改源码必须 `docker compose up -d --build` 或 `docker build` 重来（第 5 章的老坑，根因在这）。
- **多阶段 COPY 全目录**：`COPY --from=builder /app .` 会把 node_modules 一起带过来，多阶段就白搞了。精确到 `dist` 这样的产物路径。
- **指令顺序乱排**：把 `COPY . .` 放在 `RUN npm ci` 前面，等于主动放弃缓存。排序原则：不常变的在前，常变的在后。
- **用 `npm install` 而不是 `npm ci`**：`npm install` 可能悄悄升级版本，且依赖解析更慢；`npm ci` 严格按 lock 文件安装、可复现、还会自动删掉不符的 node_modules。镜像构建永远用 `npm ci`。
- **迷信 alpine 万能**：少数 npm 包（sharp、canvas、sqlite3）依赖平台二进制，alpine（musl libc）上可能装不上或装错版本。报错时可换 `node:20-slim`（Debian 系，兼容性好，体积略大）。
- **最佳实践**：`.dockerignore` 从项目第一天就写（和 `.gitignore` 一起创建）；镜像里只留运行时必需品；`docker images` 定期 review，谁的镜像异常大就查谁的 Dockerfile。

## 速查表

| 操作 | 命令 / 写法 | 说明 |
| ---- | ----------- | ---- |
| 查看镜像体积 | `docker images` | SIZE 列，瘦身效果一目了然 |
| 查看镜像分层历史 | `docker history <镜像>` | 每层多大、执行了什么 |
| 构建时命中缓存 | 构建输出 `CACHED` | 该层直接复用 |
| 多阶段：命名阶段 | `FROM xxx AS builder` | AS 起名 |
| 多阶段：跨阶段拷贝 | `COPY --from=builder /app/dist /目标` | 只带走产物 |
| 只装生产依赖 | `npm ci --omit=dev` | Node API 第二阶段 |
| 缓存挂载 | `RUN --mount=type=cache,target=/root/.npm npm ci` | BuildKit 特性 |
| 忽略文件 | `.dockerignore`（构建上下文根目录） | 语法同 .gitignore |
| 小基础镜像 | `node:20-alpine` / `nginx:alpine` | 体积约为完整版零头 |

## 小结

本章给镜像做了两刀手术：`.dockerignore` 从源头挡住 node_modules、.env 等不该进镜像的文件（写法与 `.gitignore` 同源）；多阶段构建把「builder 施工现场」和「运行时交付物」分离，静态站交给 `nginx:alpine`，1GB 瘦到 50MB——正是 `vite build` 产物与源码分离思想在容器里的翻版。最后吃透了 layer 缓存的连坐机制：**不常变的指令排前面，所以 `COPY package.json` 必须在 `COPY . .` 之前**，让 `npm ci` 尽可能命中 `CACHED`。

到这里，你自己的应用已经能打包得又小又快。下一章换个方向：不用写一行 Dockerfile，直接用现成镜像一键跑起 MySQL、Redis、PostgreSQL、MongoDB——本机从此再也不用装数据库。

下一章：[第 7 章：常用软件一键容器化](07-常用软件一键容器化.md)
