# 03 - Nginx

> 🔗 **相关笔记**：
> - [07 - 集群](/server-base/07-集群) — Nginx 是集群的「入口」
> - [08 - 前端 dist 部署](/server-base/08-前端dist部署) — Nginx 托管前端静态资源
> - [01 - 微服务](/server-base/01-微服务) — Nginx 可以做 API Gateway

## 本章概述

**Nginx**（读「engine-x」）是世界上最流行的**Web 服务器 / 反向代理**。

本章讲：
1. Nginx 是什么
2. 为什么快
3. 核心功能（反向代理 / 负载均衡 / 静态资源 / HTTPS）
4. 配置文件结构
5. 常用配置
6. 实战：用 Nginx 部署前端

## 一、Nginx 是什么

### 1.1 一句话

> **Nginx = 高性能 HTTP 服务器 + 反向代理 + 负载均衡器**。

### 1.2 角色

```
用户 → Nginx → 后端服务
         │
         ├─ 静态资源：直接返回文件
         ├─ 动态请求：转发到后端
         ├─ 多个后端：负载均衡
         └─ HTTPS：SSL 终止
```

### 1.3 vs Apache

| 维度 | Nginx | Apache |
|------|-------|--------|
| 架构 | 事件驱动（异步）| 进程/线程模型 |
| 并发 | 轻松 10k+ | 几百到几千 |
| 内存 | 少 | 多 |
| 静态资源 | 极快 | 中等 |
| 动态内容 | 通过 FastCGI | 内置模块 |
| 配置 | 简洁 | 复杂 |
| .htaccess | ❌ | ✅ |

> **类比**：Nginx 像**自助餐厅**——一个服务员服务多个桌子，**高效**。Apache 像**传统餐厅**——一个服务员服务一桌，**慢但服务周到**。

## 二、为什么 Nginx 这么快

### 2.1 事件驱动 + 异步非阻塞

```
传统 Apache（多线程）：
  1 连接 → 1 线程 → 阻塞等待 → 处理 → 返回
  10000 连接 → 10000 线程（内存爆炸）

Nginx（事件驱动）：
  1 个 worker 进程 → 处理 N 个连接（事件循环）
  10000 连接 → 1 个 worker 进程
```

### 2.2 Master-Worker 架构

```
[Master 进程]（管理）
   │
   ├─ [Worker 1]（处理请求）
   ├─ [Worker 2]（处理请求）
   └─ [Worker N]（处理请求）

特点：
  - Worker 数通常 = CPU 核数
  - 异步非阻塞
  - 任意 worker 挂了不影响整体
```

## 三、核心功能

### 3.1 反向代理（Reverse Proxy）

**正向代理**代理**客户端**（如 VPN），**反向代理**代理**服务端**：

```
[客户端] → [Nginx] → [后端服务器 1]
                      [后端服务器 2]
                      [后端服务器 3]

客户端不知道后端有几个服务器，只知道 Nginx。
```

### 3.2 负载均衡（Load Balancing）

把请求**分摊**到多台后端：

```
              [轮询]
[Nginx] ───────────────→ [Server 1]
   │      [权重]      ──→ [Server 2]
   │      [最少连接]   ──→ [Server 3]
   │
   └─ 默认轮询，可配置权重、最少连接、IP 哈希等
```

详见 [07 - 集群](/server-base/07-集群)。

### 3.3 静态资源服务

直接返回**文件**，不经过后端：

```nginx
location /static/ {
  root /var/www;
  expires 30d;  # 浏览器缓存 30 天
}
```

### 3.4 HTTPS / SSL 终止

HTTPS 加解密在 Nginx 上做，后端只用 HTTP：

```
[客户端] --HTTPS--> [Nginx] --HTTP--> [后端]
         加密                内部明文
```

**好处**：后端不用管证书，性能更好。

### 3.5 限流

```nginx
# 每个 IP 每秒最多 10 个请求
limit_req_zone $binary_remote_addr zone=one:10m rate=10r/s;

server {
  location /api/ {
    limit_req zone=one burst=20;
  }
}
```

详见 [02 - 分布式](/server-base/02-分布式) 的「限流」章节。

## 四、配置文件结构

### 4.1 主配置 `/etc/nginx/nginx.conf`

```nginx
# 全局块
user www-data;
worker_processes auto;  # worker 数量
error_log /var/log/nginx/error.log;
pid /run/nginx.pid;

# events 块（连接模型）
events {
  worker_connections 1024;  # 每个 worker 最大连接数
}

# http 块（HTTP 服务的全局配置）
http {
  include /etc/nginx/mime.types;
  sendfile on;
  keepalive_timeout 65;
  
  # 引入所有站点配置
  include /etc/nginx/conf.d/*.conf;
  include /etc/nginx/sites-enabled/*;
}
```

### 4.2 站点配置（推荐每个站点一个文件）

`/etc/nginx/sites-available/myapp.conf`：

```nginx
server {
  listen 80;
  server_name example.com www.example.com;
  
  # 根目录（静态文件）
  root /var/www/myapp/dist;
  index index.html;
  
  # 路由规则
  location / {
    try_files $uri $uri/ /index.html;  # SPA history 路由
  }
  
  # API 代理
  location /api/ {
    proxy_pass http://localhost:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
  }
}
```

### 4.3 配置文件层级

```
nginx.conf              # 全局
└─ http                 # HTTP 全局
   ├─ upstream          # 负载均衡池
   ├─ server 1          # 虚拟主机
   │   ├─ location 1   # 路由规则
   │   └─ location 2
   └─ server 2
       └─ location
```

## 五、常用配置

### 5.1 反向代理

```nginx
server {
  listen 80;
  server_name api.example.com;
  
  location / {
    proxy_pass http://localhost:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}
```

### 5.2 负载均衡

```nginx
upstream backend {
  # 多种策略选一种
  ip_hash;  # 同一 IP 总是到同一后端（粘性 session）
  
  server 10.0.0.1:3000 weight=3;  # 权重 3
  server 10.0.0.2:3000 weight=2;  # 权重 2
  server 10.0.0.3:3000;          # 权重 1
  server 10.0.0.4:3000 backup;   # 备份机（其他全挂了才用）
}

server {
  location / {
    proxy_pass http://backend;
  }
}
```

**策略**：

| 策略 | 行为 | 适合 |
|------|------|------|
| **轮询（默认）** | 按顺序 | 各机器性能相同 |
| **权重** | 按 weight 比例 | 机器性能不同 |
| **ip_hash** | 同一 IP 同一机器 | 需 session 粘性 |
| **least_conn** | 最少连接的机器 | 长连接 |
| **least_time** | 响应最快的机器 | 机器性能差异大 |
| **fair** | 响应时间优先 | 需要第三方模块 |
| **random** | 随机 | 一般不用 |

### 5.3 静态资源 + 缓存

```nginx
server {
  root /var/www/static;
  
  # 图片缓存 30 天
  location ~* \.(jpg|jpeg|png|gif|ico|svg)$ {
    expires 30d;
    add_header Cache-Control "public, immutable";
  }
  
  # CSS/JS 缓存 7 天
  location ~* \.(css|js)$ {
    expires 7d;
  }
  
  # HTML 不缓存（总是最新的）
  location ~* \.html$ {
    expires -1;
    add_header Cache-Control "no-cache, no-store, must-revalidate";
  }
}
```

### 5.4 gzip 压缩

```nginx
http {
  gzip on;
  gzip_types text/plain text/css application/json application/javascript text/xml application/xml;
  gzip_min_length 1000;
  gzip_comp_level 6;
}
```

> 文本文件压缩率 60-80%，**非常有用**。

### 5.5 HTTPS

```nginx
server {
  listen 443 ssl http2;
  server_name example.com;
  
  ssl_certificate /etc/letsencrypt/live/example.com/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/example.com/privkey.pem;
  
  # 强制 HTTPS
  # error_page 497 https://$host$request_uri;
}

# HTTP 重定向到 HTTPS
server {
  listen 80;
  server_name example.com;
  return 301 https://$server_name$request_uri;
}
```

> Let's Encrypt 提供**免费**证书，90 天自动续期。

### 5.6 限流

```nginx
http {
  # 定义限流区
  limit_req_zone $binary_remote_addr zone=api_limit:10m rate=10r/s;
  limit_req_zone $binary_remote_addr zone=login_limit:10m rate=1r/s;
  
  server {
    # API 限流：每秒 10 个，突发 20
    location /api/ {
      limit_req zone=api_limit burst=20 nodelay;
      proxy_pass http://backend;
    }
    
    # 登录限流：每秒 1 个（防爆破）
    location /api/login {
      limit_req zone=login_limit burst=5;
      proxy_pass http://backend;
    }
  }
}
```

### 5.7 负载均衡 + 健康检查

```nginx
upstream backend {
  server 10.0.0.1:3000 max_fails=3 fail_timeout=30s;
  server 10.0.0.2:3000 max_fails=3 fail_timeout=30s;
}

# 主动健康检查（需要 nginx-plus 或第三方模块）
server {
  location /health {
    proxy_pass http://backend;
  }
}
```

## 六、常用命令

```bash
# 检查配置
sudo nginx -t

# 重新加载（不中断服务）
sudo nginx -s reload

# 启动
sudo nginx

# 停止
sudo nginx -s stop

# 查看版本
nginx -v
nginx -V  # 详细（含编译参数）
```

## 七、实战：用 Nginx 部署前端 SPA

详见 [08 - 前端 dist 部署](/server-base/08-前端dist部署)，这里先给最小例子：

```nginx
server {
  listen 80;
  server_name example.com;
  root /var/www/myapp/dist;
  index index.html;
  
  # SPA history 路由 fallback
  location / {
    try_files $uri $uri/ /index.html;
  }
  
  # 静态资源缓存
  location /assets/ {
    expires 1y;
    add_header Cache-Control "public, immutable";
  }
  
  # API 代理
  location /api/ {
    proxy_pass http://localhost:3000;
  }
}
```

## 八、常见反向代理 / Web 服务器对比

| 工具 | 特点 | 适合 |
|------|------|------|
| **Nginx** | 性能强、配置简洁 | 通用首选 |
| **Apache** | 模块丰富、.htaccess | 传统 PHP 应用 |
| **HAProxy** | TCP/HTTP 负载均衡强 | 专业 LB |
| **Caddy** | 配置最简、自动 HTTPS | 小项目 |
| **Envoy** | Service Mesh 专用 | 微服务 |
| **Traefik** | 自动服务发现 | K8s / Docker |
| **ALB（AWS）** | 云厂商托管 | AWS 用户 |

## 速查表

| 需求 | 配置 |
|------|------|
| 反向代理 | `proxy_pass http://backend;` |
| 负载均衡 | `upstream` 块 + `proxy_pass` |
| 静态资源 | `root` + `try_files` |
| HTTPS | `ssl_certificate` + `listen 443 ssl` |
| gzip | `gzip on;` + `gzip_types` |
| 限流 | `limit_req_zone` + `limit_req` |
| 缓存 | `expires` + `add_header Cache-Control` |
| SPA 路由 | `try_files $uri $uri/ /index.html;` |

## 常见陷阱

- **❌ 反向代理没传 header**：后端拿不到真实 IP / Host。**必加 `proxy_set_header`**。
- **❌ 没配 gzip**：纯文本能压 70%，**没开就是浪费带宽**。
- **❌ 静态资源没缓存**：每次都重新下载。**hash 文件名 + 强缓存**。
- **❌ HTTPS 没强制**：用户可能 HTTP 访问泄漏。**301 重定向到 HTTPS**。
- **❌ 限流设太严**：正常用户被误伤。**监控 + 调参**。
- **❌ 配置文件改完没 reload**：改了不生效。**改完跑 `nginx -s reload`**。
- **❌ 用 root 跑 Nginx**：安全风险。**用 www-data 用户**。
- **❌ 一个 server 块管所有**：配置混乱。**每个站点一个文件**。

## 小结

- **Nginx = 高性能 Web 服务器 + 反向代理 + 负载均衡器**
- **为什么快**：事件驱动 + 异步非阻塞 + Master-Worker 架构
- **核心功能**：反向代理、负载均衡、静态资源、HTTPS、限流
- **配置文件**：`nginx.conf`（全局）+ `sites-enabled/*`（站点）
- **基本模式**：`upstream`（后端池） + `server`（虚拟主机） + `location`（路由）
- **前端部署**首选工具——SPA 部署、API 代理、静态资源全搞定

下一章讲服务端的「**加速器**」——Redis，详见 [04 - Redis](/server-base/04-Redis)。
