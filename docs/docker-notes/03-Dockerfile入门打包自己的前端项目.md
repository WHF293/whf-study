# 第 3 章：Dockerfile 入门：打包自己的前端项目

## 本章概述

> 前两章你一直在「用别人做好的镜像」，本章开始造自己的——用一个叫 Dockerfile 的纯文本文件描述「这个镜像怎么构建」，然后 `docker build` 一键产出镜像。如果你写过 npm scripts 或 CI 流水线（GitLab CI / GitHub Actions），Dockerfile 就是它的 Docker 方言：把「装依赖 → 构建 → 启动」这套流程写成代码，从此部署不再靠手敲。

> 官方 Dockerfile 参考：https://docs.docker.com/reference/dockerfile/
> 官方最佳实践：https://docs.docker/build/building/best-practices/
> 中文参考：https://docker-practice.github.io/zh-cn/image/build.html

## Dockerfile 是什么：一次类比先行的理解

用你最熟的两种东西类比：

| 你熟悉的东西 | Dockerfile 对应物 |
| ------------ | ------------------ |
| `package.json` 的 scripts | 构建步骤（RUN 指令） |
| `npm ci && npm run build` 的 CI 流水线 | 整个 Dockerfile 的执行过程 |
| 基础镜像（如 node:20） | 你项目依赖的「底座运行时」 |
| 产出的镜像 | 一个可分发的「编译产物」 |

一个心智模型：**Dockerfile 是「装一台新电脑」的操作清单**。想象你拿到一台全新的空电脑，要跑你的 Node 项目，你会：装操作系统 → 装 Node.js → 建目录 → 拷代码 → npm install → npm start。Dockerfile 就是把这份清单写成 Docker 能执行的格式，而且**每次构建都严格按清单来，环境绝对一致**——这正是 Docker 解决的核心痛点。

## 3.1 七个核心指令速览

先混个脸熟，随后在真实例子里逐个细讲：

```dockerfile
FROM node:20-alpine     # 基础镜像：从哪个「底座」开始
WORKDIR /app            # 设定容器内的工作目录（后续指令都在这里执行）
COPY package*.json ./   # 把宿主机文件拷进镜像
RUN npm ci              # 构建期执行 shell 命令（会产生新的一层）
ENV NODE_ENV=production # 设置环境变量（写入镜像，运行期可读）
EXPOSE 3000             # 声明容器监听的端口（文档性质）
CMD ["node", "server.js"] # 容器启动时执行的默认命令
```

**最重要的一个概念：构建期 vs 运行期。**

```text
构建期（docker build 时）          运行期（docker run 时）
──────────────────────            ─────────────────────
FROM / COPY / RUN / ENV           容器启动，执行 CMD
= npm ci && npm run build         = npm start
= CI 流水线阶段                   = 部署后跑起来的阶段
构建一次，到处运行                同一镜像可起 N 个容器
```

搞混这两个阶段是 Dockerfile 新手 bug 的第一大来源（比如把启动命令写成 RUN）。

## 3.2 实例一：打包一个 Node 服务（Express/Koa 通用）

假设你有这样一个项目：

```text
my-api/
├── package.json
├── package-lock.json
└── server.js
```

在项目根目录新建文件 `Dockerfile`（无扩展名），内容如下，逐行讲解：

```dockerfile
# ========== 基础镜像 ==========
# FROM：一切从这里开始。选 node:20-alpine 而不是 node:20
# alpine = 基于 Alpine Linux 的精简版（约 180MB → 约 50MB）
# 类比：引入一个 tree-shaking 过的按需包，而不是全量包
# 注意版本要写死，别用 latest（第 2 章讲过漂移的坑）
FROM node:20-alpine

# ========== 工作目录 ==========
# WORKDIR：相当于 cd，如果目录不存在会自动创建
# 之后所有相对路径的指令（COPY/RUN/CMD）都以它为基准
# 不写 WORKDIR 的话，默认在 / ，文件散落一地，好比项目不分子目录
WORKDIR /app

# ========== 先拷依赖清单，再装依赖 ==========
# 只拷 package*.json 而不是整个项目 —— 这是最重要的缓存优化！
# Docker 的每一层都有缓存：这层文件没变，下次构建直接跳过
# 只要 package.json 不变，npm ci 就命中缓存，改业务代码重新构建只需几秒
# （先 COPY 全部代码的话，改一行代码都会导致依赖重装，构建从 3 秒变 3 分钟）
COPY package*.json ./

# RUN：构建期执行命令。npm ci 严格按 lock 文件安装
# （CI 环境用 ci 而不是 install，这是 npm 官方推荐，行为可复现）
RUN npm ci

# ========== 再拷业务代码 ==========
# 把当前目录（宿主机 . ）拷到容器的 /app 里
# 注意 .dockerignore 会过滤 node_modules 等文件（第 6 章细讲）
COPY . .

# ========== 环境变量 ==========
# 写进镜像的环境变量，运行期 process.env 可读
# 类比：写在镜像里的默认 .env
ENV NODE_ENV=production

# ========== 端口声明 ==========
# 声明「本镜像的服务会监听 3000」
# 它只是文档/说明，并不真正开端口！
# 真正让外部访问靠 docker run -p 3000:3000
# 作用：告诉使用者该映射哪个端口，类似包 README 里写的使用说明
EXPOSE 3000

# ========== 启动命令 ==========
# 容器启动时默认执行：node server.js
# 注意写法是 JSON 数组（exec 格式），不是 shell 字符串
CMD ["node", "server.js"]
```

### 构建它

```bash
# 在 Dockerfile 所在目录执行
# -t (tag) 给镜像起 名字:版本
# .    表示构建上下文是当前目录（COPY 的参照物）
docker build -t my-api:1.0 .

# 输出会逐层显示：
# [1/5] FROM node:20-alpine
# [2/5] WORKDIR /app
# [3/5] COPY package*.json ./      ← 命中缓存时显示 CACHED
# [4/5] RUN npm ci
# [5/5] COPY . .

# 验证镜像已存在
docker images my-api
```

### 运行它

```bash
docker run -d --name api -p 3000:3000 my-api:1.0

# 看日志确认起来了
docker logs api

# 测试接口
curl http://localhost:3000
```

恭喜——你的第一个自制镜像跑起来了。把它 push 到仓库，任何装 Docker 的机器 `docker run` 一下就能起你的服务，**完全不需要在那台机器上装 Node**。

## 3.3 实例二：打包一个 React / Vite 前端项目

前端的 Dockerfile 有一个关键认知：**SPA 构建产物是纯静态文件，容器里只需要一个静态服务器**。Node？构建完就不需要了。

项目结构：

```text
my-react-app/
├── package.json
├── package-lock.json
├── vite.config.ts
├── index.html
└── src/
```

完整 Dockerfile：

```dockerfile
# ========== 第一阶段：构建（类比 CI 里的 build job） ==========
FROM node:20-alpine AS builder
# AS builder 给这个阶段起名，多阶段构建的基础（第 6 章展开）

WORKDIR /app

# 老规矩：先锁清单再装依赖，吃缓存
COPY package*.json ./
RUN npm ci

# 拷源码并构建
COPY . .
RUN npm run build
# 现在 /app/dist 里是编译好的静态文件（vite 默认输出 dist）

# ========== 第二阶段：运行（类比部署静态站到 Nginx） ==========
FROM nginx:alpine
# 换底座！直接丢掉上面整个 Node 阶段

# 把构建产物从 builder 阶段拷到 Nginx 的默认静态目录
COPY --from=builder /app/dist /usr/share/nginx/html

# SPA 路由需要 history 模式回退配置（否则刷新 /about 会 404）
# 这是前端容器化最常见的坑，见下文
COPY nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
```

配套的 `nginx.conf`（放在项目根目录）：

```nginx
server {
    listen 80;

    location / {
        root /usr/share/nginx/html;
        index index.html;
        # 关键：找不到的路径全部回退到 index.html
        # 这是 React Router history 模式 / Vue Router history 模式的容器化标配
        try_files $uri $uri/ /index.html;
    }
}
```

构建与运行：

```bash
docker build -t my-web:1.0 .

docker run -d --name web -p 8080:80 my-web:1.0
# 打开 http://localhost:8080 —— 你的 React 应用上线了

# 试试直接访问 http://localhost:8080/about
# 没有 nginx.conf 的 try_files，这里就是 404
```

**多阶段构建的收益**：最终镜像里只有 Nginx + dist 静态文件（约 30MB），完全不含 Node、node_modules、src 源码。类比：你发布到 CDN 的只有 build 产物，不会把 node_modules 传上去。第 6 章会系统讲这个话题。

## 3.4 实例三：一份真实公司项目的 Dockerfile 逐行解读

来自一个真实项目的 Dockerfile（公司内部环境），它展示的是另一种同样常见的构建风格：

```dockerfile
FROM xxxxxx/business-baseimage-frontend/nginx:v1.16.0
LABEL maintainer "xxxxx@qq.com"
RUN mkdir -p /var/www/html/chartRobat/
COPY ./dist/* /var/www/html/chartRobat/
COPY ./nginx.conf  /usr/local/nginx/conf/
```

只有 5 行，但它背后有一套和实例二不同的架构思路，逐行拆解：

### 第 1 行：FROM 公司内部基础镜像

```dockerfile
FROM xxxxxx/business-baseimage-frontend/nginx:v1.16.0
```

- 这**不是** Docker Hub 上的官方 `nginx` 镜像，而是公司自建的基础镜像仓库里的镜像——名字可以读出来：「业务-基础镜像-前端类 / 底座是 nginx / 版本 v1.16.0」
- 公司运维通常会在里面预装好：定制版 Nginx、监控探针、日志采集 Agent、统一的时区/字体等。**业务镜像基于它构建，就自动继承了这一切**——这就是「底座」的含义，和 `FROM node:20-alpine` 的思想完全一致，只是底座从「官方通用」换成了「公司定制」
- 类比：官方 `nginx` 是 `npm` 上的原版包，公司基础镜像是你团队封装的 `@company/nginx`——默认配置、埋点、规范都提前做好了，业务方拿来就用
- 注意版本号 `v1.16.0` 写得很明确：基础镜像升级由运维统一管理（比如修个安全漏洞），业务侧锁死版本，避免「今天构建突然行为变了」
- 这种镜像一般不在 Docker Hub，构建前需要先 `docker login` 公司的私有镜像仓库，否则 `docker build` 第一步就拉不下来

### 第 2 行：LABEL 维护者信息

```dockerfile
LABEL maintainer "xxxxx@qq.com"
```

- 纯元信息，不影响构建和运行，作用是把「这个镜像谁负责」写进镜像里
- 排查问题时 `docker inspect 镜像` 就能看到维护者邮箱，知道该找谁
- 类比：package.json 里的 `author` 字段——不参与运行，但发布后人人可查

### 第 3 行：RUN 提前创建部署目录

```dockerfile
RUN mkdir -p /var/www/html/chartRobat/
```

- 构建期在镜像里创建网站的部署目录，项目名叫 `chartRobat`
- `-p` 的意思：父目录不存在就一路连着创建，且**目录已存在也不报错**（幂等）——等价于 Node 的 `fs.mkdir(dir, { recursive: true })`
- 不写这行直接 COPY 行不行？很多时候也可以（COPY 会自动建目录），但显式建目录是团队规范的做法：目录结构一目了然，`docker run` 进容器后 `ls /var/www/html` 能看到规划好的站点布局

### 第 4 行：COPY 拷贝构建产物

```dockerfile
COPY ./dist/* /var/www/html/chartRobat/
```

- 把宿主机 `dist/` 下的所有文件拷进镜像的站点目录
- **注意一个关键细节**：这里拷的是 `./dist`，说明 **`npm run build` 不在 Dockerfile 里做**——dist 是在流水线（CI）上先构建好，才执行 `docker build` 的。也就是：

```text
实例二（多阶段构建）：构建代码在容器里做（Dockerfile 里 RUN npm run build）
实例三（本例）    ：构建代码在 CI 上做（Dockerfile 只负责「装货」）
```

两种方案的取舍：

| | 多阶段构建（实例二） | CI 构建 + COPY dist（实例三） |
| -- | -------------------- | ---------------------------- |
| 构建环境一致性 | ✅ 容器内构建，环境绝对一致 | 依赖 CI runner 环境 |
| 构建速度 | 每次 build 都可能装依赖 | CI 有缓存，产物直接拷，更快 |
| 镜像构建复杂度 | Dockerfile 较长 | Dockerfile 极简 |
| 适用场景 | 开源/个人项目 | 公司有成熟 CI 流水线 |

实例三这种「Dockerfile 只装货」的风格在公司里非常普遍，因为构建缓存、单测、代码扫描都已经在 CI 流水线上串好了。

- 另外注意 `dist/*` 与 `dist/` 的区别：`dist/*` 把**目录里的内容**拷到目标目录下；`COPY ./dist/ 目录/` 则会把 dist 作为一个子目录放进去。路径差一个 `*`，产物层级完全不同（这也是「文件明明拷了但 404」的常见原因）

### 第 5 行：COPY 覆盖 Nginx 配置

```dockerfile
COPY ./nginx.conf  /usr/local/nginx/conf/
```

- 用项目自己的 `nginx.conf` 覆盖/添加到镜像里 Nginx 的配置目录
- **为什么路径是 `/usr/local/nginx/conf/`，而实例二里是 `/etc/nginx/conf.d/default.conf`？** 因为公司基础镜像里的 Nginx 是源码编译安装的（源码编译默认装到 `/usr/local/nginx`），而官方 `nginx` 镜像是包管理器安装的（配置在 `/etc/nginx`）。**具体路径以你所用基础镜像的约定为准**，不确定时看基础镜像的文档，或 `docker run -it 基础镜像 sh` 进去 `ls` 一眼
- 这份 nginx.conf 里通常写的是：静态目录指向 `/var/www/html/chartRobat/`、SPA 的 `try_files` 回退、gzip、`/api` 反代地址等——第 3、4、6 行拷的东西，就是给它用的

### 五行串起来：这个镜像做了什么

用一句话概括：**基于公司「预装了定制 Nginx」的前端底座镜像，把 CI 上构建好的 dist 产物放到指定站点目录，并换上项目自己的 Nginx 配置**。

执行顺序的完整心智图：

```text
docker build 时（构建期）：
  ① 拉取公司基础镜像（内含定制 Nginx + 监控 + 日志采集）
  ② 镜像里创建站点目录 /var/www/html/chartRobat/
  ③ 把宿主机的 dist/* 装进该目录
  ④ 把项目的 nginx.conf 装进 Nginx 配置目录

docker run 时（运行期）：
  ⑤ 基础镜像自带的启动命令拉起 Nginx（通常在基础镜像里已定义好 CMD）
  ⑥ Nginx 按 ④ 的配置 serve ③ 的静态文件
```

留意一个知识点：这个 Dockerfile **没有写 CMD**——启动 Nginx 的命令继承自基础镜像。`FROM` 的镜像里定义的 `CMD`/`ENTRYPOINT` 会被「继承」下来，只有自己写了才会覆盖。这也是「底座」的另一个好处：连启动方式都统一了。

## 3.5 指令逐个补全

### FROM：选底座

```dockerfile
FROM node:20-alpine     # 精简，体积小，首选（无 glibc，个别原生模块不兼容）
FROM node:20            # 基于 Debian，体积大但兼容性好
FROM nginx:alpine       # 静态服务器底座
FROM ubuntu:22.04       # 极少用于应用镜像
```

选型直觉：**应用镜像用 alpine（小），踩了原生依赖的坑（canvas / sharp / sqlite3）再退回 debian 系**。

### RUN：构建期干活

```dockerfile
RUN npm ci                          # 装依赖
RUN npm run build                   # 构建
RUN apt-get update && apt-get install -y curl   # 装系统包
# 注意 && 连写：一次 RUN 一层，合并写能减少层数（层是占空间的）
```

### COPY vs ADD

```dockerfile
COPY package.json ./        # 拷文件/目录，语义明确，优先用它
ADD app.tar.gz /app         # 会自动解压 tar 包 —— 唯一值得用 ADD 的场景
ADD https://xxx/big.tar.gz  # 会下载远程文件 —— 别用，用 RUN curl/wget 代替（可缓存）
```

最佳实践：**一律 COPY，除非你要自动解压本地 tar**。

### CMD vs ENTRYPOINT

两个都是「容器启动命令」，区别容易晕：

```dockerfile
# CMD：默认命令，docker run 时可被后面的参数整体覆盖
CMD ["node", "server.js"]
# docker run my-api            → 执行 node server.js
# docker run my-api sh         → 执行 sh（CMD 被覆盖！）

# ENTRYPOINT：固定入口，docker run 的参数会追加给它
ENTRYPOINT ["node"]
CMD ["server.js"]
# docker run my-api            → node server.js
# docker run my-api dev.js     → node dev.js（参数追加）
```

日常前端项目用 CMD 就够了；写通用工具镜像（如 dockerize 类）才需要 ENTRYPOINT。记住一个坑：**CMD 写成 shell 格式 `CMD node server.js` 会经过 shell 解析，SIGTERM 传不到 node 进程，`docker stop` 变成 10 秒强杀**——统一用 JSON 数组格式 `CMD ["node", "server.js"]` 最稳。

### ENV vs ARG

```dockerfile
ARG NODE_VERSION=20       # 构建期变量，只活在 build 阶段，不进镜像
FROM node:${NODE_VERSION} # ARG 常用于参数化基础镜像版本

ENV NODE_ENV=production   # 运行期变量，写进镜像，容器里 process.env 可读
# docker run -e NODE_ENV=development 可覆盖 ENV 的值
```

类比：ARG 是 CI 的流水线变量（构建完就没了），ENV 是镜像自带的 `.env`。

### EXPOSE 的真相

再强调一次：**EXPOSE 只是声明，不开通任何端口**。开通靠 `docker run -p`。它的价值是给人和给编排工具（Compose / K8s）读的元信息——「本服务监听 3000」。

## 3.6 构建上下文与 .dockerignore

`docker build -t xx .` 最后那个 `.` 是「构建上下文」——Docker 会把这个目录打包发给构建器，Dockerfile 里所有 `COPY .` 的 `.` 都指它。

两个直接后果：

1. **上下文越大构建越慢**：把 `D:/` 当上下文是不存在的，永远在项目根目录构建。
2. **node_modules 会被拷进去**：宿主机的 node_modules（Windows 平台的二进制依赖）拷进 Linux 容器会导致原生模块报错，还会撑爆镜像体积。

所以项目根目录必须有 `.dockerignore`（语法同 `.gitignore`）：

```text
node_modules
dist
.git
*.log
.env
Dockerfile
```

类比：`.gitignore` 防止垃圾进仓库，`.dockerignore` 防止垃圾进镜像。

## 3.7 调试构建失败

构建是逐层执行的，看报错发生在第几层：

```bash
docker build -t my-api:1.0 .
# Step 4/7 : RUN npm ci
#  ---> Running in 4f5e6d7a8b9c
# npm ERR! code E404
# 报错行上方会显示是哪一步挂了

# 常见排查：
# 1. npm ci 失败 → lock 文件和 package.json 不同步 → 本地先 npm install 更新 lock
# 2. COPY 报文件不存在 → 检查 .dockerignore 是否误杀 + 上下文目录对不对
# 3. alpine 装不上原生模块 → 换 debian 基础镜像试试

# 构建到一半失败，可以基于最后的层起个容器手动复现：
docker run -it my-api:1.0 sh   # 成功构建后进去手动跑命令看现场
```

## 常见陷阱与最佳实践

- **一条 COPY 拷全部 + 一次 RUN npm install**：最典型的反模式。改一行代码 → 缓存全失效 → 重装依赖。永远「先 COPY package*.json → RUN npm ci → 再 COPY . .」。
- **RUN 里写启动命令**：`RUN npm start` 会在构建期启动然后立即退出，服务不会存活。启动用 CMD，RUN 只做构建期的活。
- **SPA 不配 try_files**：容器化前端刷新非根路由 404，十有八九是缺 `try_files $uri $uri/ /index.html`。
- **把 node_modules 拷进镜像**：Windows 下载的 node_modules 含平台二进制，进 Linux 容器必炸。`.dockerignore` 写上 node_modules，容器内重新 `npm ci`。
- **CMD 用 shell 格式**：`CMD npm start` 会导致 SIGTERM 传递失效，优雅停机变强杀。用 `CMD ["npm", "start"]` 或直接 `CMD ["node", "server.js"]`。
- **机密信息进镜像**：`ENV DB_PASSWORD=xxx` 或 COPY .env 会把密码永久烙进镜像层，push 后全公司可见。敏感配置运行期 `-e` 注入或用 secrets 方案。
- **latest tag 到处飞**：镜像至少打 `1.0` 这样的显式版本，发布时同推一个 `latest` 作「最新指针」。回滚 = 换回旧版本号。
- **镜像里塞开发依赖**：`ENV NODE_ENV=production` 让 npm ci 跳过 devDependencies（或用 `npm ci --omit=dev`），镜像小一半。
- **基础镜像用 latest**：`FROM node:latest` 半年后重新构建，Node 大版本都换了。锁 `node:20-alpine`；公司基础镜像同理，锁 `v1.16.0` 这样的显式版本。
- **公司私有镜像没 login 就构建**：`FROM` 私有仓库镜像时，先 `docker login 仓库地址`，否则第一步拉取就失败。配置覆盖路径以基础镜像文档为准（源码编译装的 Nginx 在 `/usr/local/nginx`，官方镜像在 `/etc/nginx`）。
- **COPY dist/* 和 COPY dist/ 分不清**：`dist/*` 拷的是目录内容，`dist/` 会把 dist 作为子目录塞进去——层级差一层，页面 404 的经典原因。

## 速查表

| 指令 | 作用 | 类比 |
| ---- | ---- | ---- |
| `FROM 镜像:tag` | 指定基础镜像 | 项目的运行时底座 |
| `LABEL K=V` | 写入镜像元信息 | package.json 的 author |
| `WORKDIR /app` | 设置工作目录 | cd + mkdir |
| `COPY src dst` | 拷贝宿主机文件进镜像 | 复制文件进容器 |
| `ADD src dst` | 拷贝并自动解压 tar | 优先用 COPY |
| `RUN 命令` | 构建期执行命令 | CI 里的构建步骤 |
| `ENV K=V` | 运行期环境变量 | 镜像内建 .env |
| `ARG K=V` | 构建期变量 | 流水线参数 |
| `EXPOSE 端口` | 声明监听端口 | 仅文档，不开端口 |
| `CMD ["cmd", "arg"]` | 默认启动命令 | npm start |
| `ENTRYPOINT ["cmd"]` | 固定入口命令 | 传参追加给入口 |
| `COPY --from=builder 路径` | 从其他构建阶段拷贝 | 多阶段构建核心 |

构建与相关命令：

| 命令 | 作用 |
| ---- | ---- |
| `docker build -t 名:tag .` | 构建镜像（. 为上下文） |
| `docker build -t 名:tag -f path/Dockerfile .` | 指定 Dockerfile 路径 |
| `docker build --build-arg K=V .` | 传入 ARG 变量 |
| `docker history 镜像` | 查看镜像各层怎么来的 |
| `docker tag A B && docker push B` | 打标签并推送 |

## 小结

本章你学会了 Dockerfile 的核心七指令（FROM/WORKDIR/COPY/RUN/ENV/EXPOSE/CMD），亲手打包了一个 Node 服务和一个 React/Vite 前端，还逐行解读了一份公司真实项目的 Dockerfile（内部基础镜像 + CI 构建 dist + Dockerfile 只装货的风格，并且认识了 CMD 可从基础镜像继承、`dist/*` 与 `dist/` 的层级差异），掌握了「先拷清单再装依赖」的缓存心法、多阶段构建的雏形，以及 CMD/ENTRYPOINT、EXPOSE 的真相。核心心智模型就一句话：**Dockerfile = 面向 Docker 的构建流水线，构建期产出镜像，运行期执行 CMD**。

现在你能把自己的项目打包成镜像了，但 `docker run -p 3000:3000` 里那个端口映射的细节、以及「容器删了数据就没了」的问题还悬而未决。下一章把这两件事一次性讲透。

下一章：[第 4 章：端口映射与数据卷](04-端口映射与数据卷.md)
