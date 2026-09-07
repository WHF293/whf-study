# 第 1 章：初见 Docker 与环境搭建

## 本章概述

> 「在我机器上是好的呀！」——每个程序员都说过这句话。Docker 就是终结这句话的终极武器：把你的应用连同它运行所需的一切（Node 版本、系统依赖、配置文件）打包成一个「集装箱」，搬到任何机器上都能原样跑起来。作为前端，你早就享受过这种模式了——npm 包不就是把代码和依赖锁在 package.json 里，谁 install 谁都能跑吗？

> 官网：https://www.docker.com/
> 官方文档：https://docs.docker.com/
> 中文参考：https://docker-practice.github.io/zh-cn/

## 为什么要用 Docker（前端视角）

想象你写了一个 Node.js 全栈小项目，要在服务器上部署：

**没有 Docker 的世界：**

1. 登录服务器，装 Node.js（装哪个版本？和本地一致吗？）
2. 装 PM2 管理进程
3. 装 Nginx，手写配置
4. 装 Redis、MySQL……每一步都可能在「服务器环境和你本地不一样」上翻车

**有 Docker 的世界：**

```bash
docker compose up -d
```

一条命令，前端、后端、数据库、Nginx 全部按你定义好的方式跑起来。卸载也干净——容器删了就什么都不剩，不像本机装软件那样留一堆残留。

一句话总结：**Docker 让「部署」从一连串手工操作，变成一份可以版本管理的代码文件。**

## 三大核心概念：镜像 / 容器 / 仓库

用你最熟悉的 npm 生态类比，一秒理解：

| Docker | npm 生态 | 说明 |
| ------ | -------- | ---- |
| 镜像（Image） | `node_modules` 里的某个包 | 只读的模板，包含运行所需的一切 |
| 容器（Container） | 一个正在运行的包实例 | 镜像的运行实例，可以启动/停止/删除 |
| 仓库（Registry） | npmjs.com | 存放镜像的地方，Docker Hub 是官方默认仓库 |

再展开一点：

- **镜像是只读的**：就像你 `npm install react` 装下来的 React 代码，你不会去改它。想定制？基于它「再构建一层」（后面写 Dockerfile 就是干这个，类比你不改 React 源码，而是写自己的组件包一层）。
- **容器是镜像跑起来的进程**：一个镜像可以同时跑 N 个容器，互不干扰——就像同一个 `react` 包可以被多个项目同时 install 使用。
- **`docker pull` ≈ `npm install`，`docker run` ≈ 把包装好后启动它。**

还有一个关键差异要提前建立认知：**容器是「用完即弃」的**。容器内部产生的数据（比如用户注册信息），默认会随容器删除而消失。这不是 bug，是设计哲学——容器应该像纯函数，状态外置（第 4 章的「数据卷」就是解决这个的）。

```ts
// 用前端思维理解容器
const runContainer = (image: Image) => Process; // 每次调用产生一个全新进程
// 容器内部写入的数据 = 函数内部的局部变量，函数结束就没了
// 数据卷（Volume） = 把状态存到外部，类比 Redux 全局 store
```

## 安装 Docker

### Windows / macOS：安装 Docker Desktop

1. 到 https://www.docker.com/products/docker-desktop/ 下载对应安装包
2. 一路下一步安装（Windows 需要开启 WSL2，安装器会自动提示）
3. 安装完启动 Docker Desktop，看到鲸鱼图标即成功

### 验证安装

```bash
# 查看 Docker 版本
docker --version
# 输出类似：Docker version 27.x.x, build xxxxxxx

# 运行你的第一个容器 —— 经典的 Hello World
docker run hello-world
```

`docker run hello-world` 会输出一段欢迎信息，它干的事情值得逐帧看一遍（这是理解 Docker 工作流的钥匙）：

```text
1. 本地找不到 hello-world 镜像
2. 去 Docker Hub（默认仓库）拉取镜像        ← 类比 npm install 从 registry 下载包
3. 基于镜像创建并启动一个容器                ← 类比 require() 引入并执行
4. 容器打印欢迎信息后自动退出
```

### 国内拉取慢怎么办

Docker Hub 在国内访问不稳定，可以配置镜像加速器。打开 Docker Desktop → Settings → Docker Engine，在 JSON 中添加：

```json
{
  "registry-mirrors": ["https://docker.m.daocloud.io"]
}
```

点 Apply & Restart 生效。这个 JSON 就是 Docker 的全局配置文件（Linux 上位于 `/etc/docker/daemon.json`）。

## 跑一个真正有用的容器：Nginx

概念听完了，来点实际的——用 Docker 跑一个 Nginx web 服务器，感受「零安装、一条命令起服务」：

```bash
# -d    后台运行（detach）
# -p    端口映射：把宿主机的 8080 端口转发到容器内的 80 端口
# --name 给容器起个名字，方便后续操作
docker run -d -p 8080:80 --name my-nginx nginx
```

然后浏览器打开 `http://localhost:8080`，看到 Nginx 的欢迎页了吧？**你没有在本机安装任何 Nginx**，它活在一个隔离的容器里。

看看现在跑着的容器：

```bash
docker ps
# CONTAINER ID   IMAGE   ...   STATUS         PORTS                   NAMES
# a1b2c3d4e5f6   nginx   ...   Up 10 seconds  0.0.0.0:8080->80/tcp    my-nginx
```

停掉并清理：

```bash
docker stop my-nginx   # 停止容器
docker rm my-nginx     # 删除容器（注意：删的是容器，nginx 镜像还在本地）
```

这一套 `run → ps → stop → rm` 就是后面每天都 会用的基本节奏。

## Docker Desktop 图形界面速览

命令行是根本，但 Docker Desktop 的 GUI 对新手很友好，可以直观看到：

- **Containers**：当前所有容器（含已停止的），一键 start/stop/查看日志
- **Images**：本地镜像列表，占用空间一目了然
- **Volumes**：数据卷（第 4 章）

建议：学习期间命令行和 GUI 结合用——命令行练手感，GUI 帮你建立「容器里到底有什么」的直觉。

## 常见陷阱与最佳实践

- **把容器当虚拟机用**：容器不是小型虚拟机，不要试图 `docker run` 一个 Ubuntu 然后像登录服务器一样在里面长期手工装软件。正确的做法是把「装软件的过程」写成 Dockerfile（第 3 章），让一切可复现。
- **混淆镜像和容器**：`docker rm` 删容器，`docker rmi` 删镜像。类比：卸载一个运行中的包实例 ≠ 从 node_modules 删除这个包。
- **Windows 上没开 WSL2**：Docker Desktop 依赖 WSL2，如果提示虚拟化错误，先在 PowerShell（管理员）执行 `wsl --install` 并重启。
- **忘记配镜像加速**：拉取超时不是网络坏了，先检查 registry-mirrors 配置。
- **数据放在容器里**：任何想持久化的数据（数据库文件、上传的图片）都不要只存在容器内部，第 4 章数据卷解决。

## 速查表

| 命令 | 作用 | npm 类比 |
| ---- | ---- | -------- |
| `docker --version` | 查看版本 | `npm -v` |
| `docker pull <镜像>` | 拉取镜像 | `npm install <pkg>`（只下载） |
| `docker run <镜像>` | 创建并启动容器 | 下载 + 执行 |
| `docker run -d` | 后台运行 | — |
| `docker run -p 宿主:容器` | 端口映射 | — |
| `docker run --name xx` | 指定容器名 | — |
| `docker ps` | 查看运行中容器 | `npm ls` |
| `docker ps -a` | 查看所有容器（含停止） | — |
| `docker stop <容器>` | 停止容器 | — |
| `docker rm <容器>` | 删除容器 | — |
| `docker rmi <镜像>` | 删除镜像 | 卸载包 |

## 小结

本章你建立了 Docker 的心智模型：镜像≈npm 包、容器≈运行实例、仓库≈npm registry；并亲手跑了 `hello-world` 和一个 Nginx 容器，体验了「零安装起服务」。端口映射 `-p 8080:80` 先混个眼熟，第 4 章细讲。

命令不用背，用三次自然就熟了。下一章我们集中过一遍日常高频命令，让你能熟练地「操纵」容器。

下一章：[第 2 章：镜像与容器常用命令](02-镜像与容器常用命令.md)
