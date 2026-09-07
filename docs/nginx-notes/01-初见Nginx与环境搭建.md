# 第 1 章：初见 Nginx 与环境搭建

## 本章概述

> 你写好了一个 React 项目，`npm run build` 产出 dist 目录，然后呢？这堆 HTML/CSS/JS 文件总得有个「人」把它 serve 出去吧——这个「人」就是 Nginx。全世界的网站背后，每三个就有一个是它在默默工作；而前端面试到部署环节，反向代理、负载均衡这些词，说的也都是它。作为前端，你早就和它打过交道了——开发时的 `localhost:5173` 是 Vite 的开发服务器，而上线后的 `www.xxx.com`，背后十有八九就是 Nginx。

> 官网：https://nginx.org/
> 官方文档：https://nginx.org/en/docs/
> 中文参考：https://www.nginx.cn/

## Nginx 是什么（前端视角）

一句话定义：**Nginx 是一个高性能的 Web 服务器，同时也是最好用的反向代理。**

拆开说，「Web 服务器」对前端来说要和「开发服务器」区分清楚——你可能最熟悉的是这两种：

```text
npm run dev   → Vite/Webpack Dev Server   → 本地开发用，热更新，不保证性能
python -m http.server / npx serve         → 应急预览用，玩具级别
```

而 Nginx 是「生产级别」的那一个。同样是把静态文件变成 HTTP 响应，Vite 的 dev server 像便利店的现磨咖啡机，Nginx 像星巴克工厂的产线——前者追求灵活，后者追求**稳、快、能扛**。

它到底做什么？两件事，覆盖了前端 90% 的场景：

1. **Web 服务器**：把服务器磁盘上的文件（你的 dist 目录）以 HTTP 的方式提供出去。请求 `/index.html`，它读文件、塞进响应体、返回。
2. **反向代理**：把请求转发给别的服务（比如你的 Node 后端），再把响应转回来。第 4 章的主角。

```js
// 用 Node 直觉理解「Web 服务器」这件事
// Nginx 干的事，本质上等价于：
const http = require('http');
const fs = require('fs');

http.createServer((req, res) => {
  // 请求 /logo.png → 读取 dist/logo.png → 返回
  const file = fs.readFileSync(path.join(__dirname, 'dist', req.url));
  res.end(file);
}).listen(80);
// 只不过 Nginx 用 C 写、经过极限优化，一台 1 核 1G 的小机器就能扛住上万并发
// ——而你用 Node 手写的这个版本，100 个并发可能就顶不住了
```

### 为什么它这么快（一句话版）

Nginx 采用**事件驱动 + 异步非阻塞 IO** 的架构，少量进程就能处理海量连接。翻译成前端语言：它不是「一个请求开一个线程」这种传统套路，而是像浏览器的事件循环（Event Loop）一样——单线程转起来，IO 一提交就挂起回调去处理下一个请求。具体的 epoll/select 之流属于后端深耕领域，前端阶段知道「它快是因为事件驱动，思路和 JS 的异步一样」就够了，用到再深入。

## 正向代理 vs 反向代理（前端人最晕的概念）

这两个词长得几乎一样，是 90% 前端第一次接触 Nginx 时翻车的地方。先看一句话版本：

- **正向代理**：代理的是**客户端**。服务器不知道真实客户端是谁。
- **反向代理**：代理的是**服务器**。客户端不知道真实服务器是谁。

还是晕？上类比。

### 正向代理：帮你「代购」的朋友

你想买一个国内买不到的东西，找了在日本的朋友帮你买。商店只知道「有个日本顾客买了」，**不知道背后真正想要货的是你**。这个朋友就是正向代理。

前端最熟悉的正向代理场景：

```text
你日常挂的「梯子」           → 正向代理，目标网站不知道真实的你是谁
公司内网的 DevServer proxy   → 正向代理（对浏览器而言），帮你的页面去请求接口
```

对，Vite 配置里那个 `server.proxy` 本质上就是个正向代理！浏览器把请求发给 dev server，dev server 再去请求真正的接口地址——后端看到的请求方是 dev server，不是浏览器。这个认知后面第 4 章会反复用到。

### 反向代理：餐厅的「服务员」

你去餐厅点餐，喊的是服务员，后厨在哪、有几个厨师、谁炒的这盘菜，你完全不知道也不关心。服务员把你的订单递给后厨，菜做好了再端给你。**服务员就是反向代理**。

对食客（客户端）来说，它感知到的「服务提供者」只有一个：服务员（Nginx）。后厨（真正的应用服务：Node、Java、Go……）藏在后面。

```text
浏览器 ──→ www.mysite.com/api/users ──→ Nginx（反向代理）
                                          ├──→ Node 服务 A（本机 3000 端口）
                                          ├──→ Node 服务 B（本机 3001 端口）
                                          └──→ 静态文件 dist/
```

### 一张对比表终结混乱

| | 正向代理 | 反向代理 |
| ---- | ---- | ---- |
| 代理谁 | 客户端 | 服务端 |
| 谁不知道真相 | **服务器**不知道真实客户端 | **客户端**不知道真实服务器 |
| 生活类比 | 代购 | 餐厅服务员 |
| 前端场景 | 翻墙工具、Vite 的 server.proxy | 上线部署：Nginx 挡在 Node 前面 |
| 谁配置它 | 客户端自己（或本地工具） | 服务器管理员（部署者，也就是你） |

再送一个记忆锚点：**看它站在哪边、藏的是谁**。站在用户这边藏用户 → 正向；站在服务器这边藏服务器 → 反向。

## 安装 Nginx：三种方式

### 方式一：本机直接安装

**Windows：**

1. 到 https://nginx.org/en/download.html 下载稳定版（Stable version）的 zip
2. 解压到不带中文和空格的目录，比如 `D:\nginx`
3. 打开 cmd：

```bash
# 进入解压目录后
cd /d D:\nginx

# 启动
start nginx

# 浏览器打开 http://localhost，看到 "Welcome to nginx!" 即成功
```

**macOS（Homebrew）：**

```bash
brew install nginx

# 启动（不设密码不用 sudo）
nginx

# 默认端口是 8080，浏览器打开 http://localhost:8080 验证
```

**Linux（Ubuntu，服务器上最常见）：**

```bash
sudo apt update
sudo apt install nginx -y

# apt 装完会自动注册为系统服务，通常已经在跑了
sudo systemctl status nginx    # 看到 active (running) 即成功
```

### 方式二：Docker 一条命令（推荐学习用）

如果你跟着 Docker 系列装过 Docker Desktop，这是最干净的方式——不污染本机，随删随建：

```bash
# 拉取并后台运行一个 Nginx
# -d       后台运行
# -p       端口映射：宿主机 8080 → 容器内 80
# --name   容器命名，方便后续操作
# -v       把宿主机目录挂载进容器（先混个眼熟，第 3 章重点用）
docker run -d -p 8080:80 --name my-nginx nginx

# 浏览器打开 http://localhost:8080 验证
```

后面的章节里，命令以「本机安装」为准讲（`nginx -s reload` 这种），Docker 用户把命令换成 `docker exec my-nginx nginx -s reload` 即可，配置文件路径也换成容器内的 `/etc/nginx/`。原理完全相同。

### 方式三：宝塔面板（生产偷懒用）

如果你买了一台阿里云/腾讯云服务器，不想敲命令，可以装宝塔面板，图形界面点一点就能装 Nginx、改配置、发证书。**但注意**：宝塔生成的配置会被拆得很碎、塞进很多它自己的文件里，出了问题排查起来更懵。建议：学习阶段用方式一/二把原理搞懂，宝塔当加速器用，而不是当拐杖用。

### 验证安装

```bash
nginx -v
# 输出类似：nginx version: nginx/1.24.x
```

## 启动、停止、重载

Nginx 的生命周期命令是 `-s`（signal，发信号）系列，可以类比成向一个运行中的进程「派发事件」：

```bash
nginx              # 启动
nginx -s stop      # 立即停止（快速关机）
nginx -s quit      # 优雅停止（处理完当前请求再关，类比页面卸载前等 setTimeout 跑完）
nginx -s reload    # 重载配置文件（最重要！改完配置后不重启服务就生效）

nginx -t           # 检查配置文件语法是否正确（test，改配置后必跑）
```

**`reload` 是本章最值得记住的命令**：生产环境改配置不可能重启服务（正在访问的用户全部掉线），`reload` 会让 Nginx 加载新配置、用新配置处理新请求，旧的请求继续用旧配置跑完，全程无感。类比前端的热更新（HMR）——改了代码不用刷新整个页面。

**推荐工作流**（后面每章都在用）：

```bash
nginx -t           # 1. 先检查语法，报错就回去改
nginx -s reload    # 2. 通过了再重载，让配置生效
```

Windows 用户注意：`nginx -s stop` 后如果 `tasklist | findstr nginx` 还能看到进程，多半是之前的进程没停干净，用 `taskkill /f /im nginx.exe` 清理即可。

## 目录结构

安装好后，Nginx 的家目录长这样（Windows 解压版和 Linux 略有差异，但三个核心目录一致）：

```text
nginx/
├── conf/                  # 所有配置文件的家
│   ├── nginx.conf         # ★ 主配置文件，95% 的场景只改它（第 2 章主角）
│   ├── mime.types         # 文件后缀 → Content-Type 的映射表
│   └── ...
├── html/                  # 默认的静态资源目录（root 指向的地方）
│   ├── index.html         # 你看到的 "Welcome to nginx!" 欢迎页
│   └── 50x.html           # 默认错误页
├── logs/                  # 日志目录（第 7 章主角）
│   ├── access.log         # ★ 访问日志：谁、什么时候、请求了什么
│   ├── error.log          # ★ 错误日志：排错第一现场
│   └── nginx.pid          # 记录 master 进程 PID
└── nginx.exe              # Windows 的可执行文件
```

用前端项目类比一下就亲切了：

| Nginx | 前端项目 | 说明 |
| ---- | ---- | ---- |
| `conf/nginx.conf` | `vite.config.js` | 一切的入口，改行为都来这 |
| `conf/mime.types` | `package.json` 的依赖声明 | 声明「用什么」，一般不动它 |
| `html/` | `dist/` | 静态资源产物目录 |
| `logs/access.log` | `console.log` / 埋点 | 出了事回来查 |
| `nginx -s reload` | `npm run dev` 的 HMR | 不停机应用新配置 |

重点认识 `logs/` 下的两个日志：以后网站 404、502、接口挂了，第一反应应该是 `tail -f logs/error.log`（Linux）或直接打开文件（Windows）看现场，而不是瞎猜。

## 看一眼主配置文件（预热）

打开 `conf/nginx.conf`，把注释去掉后，骨架大概长这样：

```nginx
# 全局块：影响 Nginx 整体
worker_processes  1;    # 工作进程数，一般设为 CPU 核数

# events 块：影响连接处理
events {
    worker_connections  1024;    # 每个进程的最大连接数
}

# http 块：HTTP 服务的一切配置都包在这（第 2 章开始的主战场）
http {
    include       mime.types;

    # server 块：一个「网站」
    server {
        listen       80;          # 监听端口
        server_name  localhost;   # 域名

        # location 块：网站下的某类路径
        location / {
            root   html;         # 静态文件根目录
            index  index.html;   # 默认首页
        }
    }
}
```

现在不用看懂任何细节，只需要建立一个画面感：**配置文件就是一棵嵌套的树，http 里套 server，server 里套 location**——这个结构和 React 组件树的嵌套惊人地相似，第 2 章我们会用组件类比把它彻底讲透。

## 常见陷阱与最佳实践

- **80 端口被占用**：Windows 上常见报错 `bind() to 0.0.0.0:80 failed (10013/10048)`，多半是 IIS 或其他程序占了 80。`netstat -ano | findstr :80` 找到占用进程，或者改用其他端口（第 2 章讲 listen）。
- **Windows 路径用中文/空格**：`D:\我的 nginx\` 这种路径会导致启动失败，务必纯英文。
- **改了配置不 reload**：改完 nginx.conf 直接去刷新浏览器发现「没生效」，Nginx 不会自动读新配置，必须 `nginx -s reload`。
- **reload 前不 -t**：配置有语法错误时直接 reload 可能导致服务异常，养成 `nginx -t` → `nginx -s reload` 的肌肉记忆。
- **Docker 容器里改配置忘了挂载**：容器一删，配置就没了。学习阶段图快可以 `docker exec` 进去改，但要记得：真正部署时用 `-v` 挂载宿主机文件（第 8 章实战讲）。
- **把 Nginx 和 Node 对立起来**：不是「选 Nginx 还是选 Node 写服务」——Node 提供业务接口，Nginx 挡在前面做静态资源 + 反向代理，二者是配合关系，第 4 章见。

## 速查表

| 命令 | 作用 | 前端类比 |
| ---- | ---- | ---- |
| `nginx -v` | 查看版本 | `npm -v` |
| `nginx` | 启动 | `npm start` |
| `nginx -s stop` | 立即停止 | `kill -9` |
| `nginx -s quit` | 优雅停止 | 优雅关闭 |
| `nginx -s reload` | 重载配置（不停机） | HMR 热更新 |
| `nginx -t` | 检查配置语法 | `tsc --noEmit` 类型检查 |
| `docker run -d -p 8080:80 nginx` | Docker 方式起 Nginx | — |

| 目录/文件 | 作用 |
| ---- | ---- |
| `conf/nginx.conf` | 主配置文件（改这） |
| `html/` | 默认静态资源目录 |
| `logs/access.log` | 访问日志 |
| `logs/error.log` | 错误日志（排错第一现场） |

## 小结

本章你建立了对 Nginx 的第一印象：它是生产级的 Web 服务器 + 反向代理，快是因为事件驱动（思路同 JS 异步）；用「代购 vs 餐厅服务员」分清了正向与反向代理；学会了三种安装方式、`reload`/`-t` 这对黄金命令，也认识了 conf/html/logs 三大目录。

你已经能跑起一个 Nginx 并看到欢迎页了，但一切都还藏在那份默认的 nginx.conf 里。下一章我们把配置文件拆开揉碎：块结构、常用指令、以及前端路由部署的头号大坑——location 匹配规则。

下一章：[第 2 章：配置文件结构与核心语法](02-配置文件结构与核心语法.md)
