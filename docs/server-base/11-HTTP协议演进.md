# 11 - HTTP 协议演进（1.0 / 1.1 / 2.0 / 3.0）

> 🔗 **相关笔记**：
> - [03 - Nginx](/server-base/03-Nginx) — Nginx 配置 HTTP/2、HTTP/3
> - [10 - WebSocket](/server-base/10-WebSocket) — WebSocket 与 HTTP/2、HTTP/3
> - [08 - 前端 dist 部署](/server-base/08-前端dist部署) — 部署时启用 HTTP/2 提升性能

## 本章概述

HTTP 看起来都是「请求-响应」，但 30 年里从 **1.0 → 1.1 → 2.0 → 3.0** 演进了**四次**——每次都解决前一代的核心痛点。

本章讲：
1. HTTP 是什么
2. HTTP 0.9（起源）
3. HTTP 1.0（一请求一连接）
4. HTTP 1.1（长连接、管道）
5. HTTP 2.0（多路复用、二进制分帧、Header 压缩、服务端推送）
6. HTTP 3.0（QUIC，基于 UDP）
7. 性能对比
8. 怎么配置（Node.js / Nginx / Apache）
9. 选型建议
10. 常见陷阱

## 一、HTTP 是什么

### 1.1 一句话

> **HTTP（HyperText Transfer Protocol）= 客户端 / 服务器之间传输超文本（HTML）的应用层协议**。

### 1.2 基本流程

```
[Client]                          [Server]
   │  1. TCP 三次握手                  │
   ├─────────────────────────────────→│
   │◀─────────────────────────────────┤
   ├─────────────────────────────────→│
   │                                  │
   │  2. HTTP Request                 │
   │     GET /index.html HTTP/1.1     │
   │     Host: example.com            │
   ├─────────────────────────────────→│
   │                                  │
   │  3. HTTP Response                │
   │     HTTP/1.1 200 OK              │
   │     Content-Type: text/html      │
   │◀─────────────────────────────────┤
   │                                  │
   │  4. 关闭连接（HTTP/1.0）         │
   │  或 保持连接（HTTP/1.1+）        │
```

### 1.3 关键术语

| 术语 | 含义 |
|------|------|
| **Request** | 客户端请求 |
| **Response** | 服务端响应 |
| **Header** | 头（元信息）|
| **Body** | 体（实际数据）|
| **Method** | 方法（GET / POST / PUT / DELETE...）|
| **Status Code** | 状态码（200 / 404 / 500...）|
| **URL** | 资源地址 |

## 二、HTTP 0.9（1991）

### 2.1 特点

- 只有 `GET` 方法
- 没有 Header
- 只能返回 HTML
- 响应完**立即关闭**连接

```http
GET /index.html

<html>Hello</html>
```

### 2.2 历史意义

> 验证了 Web 协议能跑通——**所有 HTTP 版本的祖先**。

## 三、HTTP 1.0（1996）

### 3.1 核心改进

- 增加 **POST、HEAD** 等方法
- 增加 **Header**（Host、Content-Type、User-Agent、Accept...）
- 增加 **状态码**（200、404、500...）
- 支持**图片、视频、文件**（不仅 HTML）

### 3.2 核心问题

**每请求一连接**——一个网页 5 个资源要建 5 次连接：

```
[Client]                              [Server]
   │  TCP 三次握手                       │
   ├──────────────────────────────────→│
   │◀──────────────────────────────────┤
   ├──────────────────────────────────→│
   │  GET /index.html                  │
   ├──────────────────────────────────→│
   │◀────── 200 OK + index.html ──────┤
   │  关闭连接                          │
   │                                   │
   │  TCP 三次握手（再来）              │
   ├──────────────────────────────────→│
   │  GET /style.css                   │
   │◀────── 200 OK + style.css ───────┤
   │  关闭连接                          │
   │                                   │
   │  ... 5 个资源 = 5 次握手 + 5 次关闭
```

> **慢**！TCP 握手几十毫秒，加上慢启动——**性能糟糕**。

## 四、HTTP 1.1（1997 - 至今主流）

### 4.1 核心改进

#### ① 长连接（Persistent Connection / Keep-Alive）

**默认开启**——一个 TCP 连接可以**复用**：

```
[Client]                              [Server]
   │  TCP 握手（一次）                   │
   ├──────────────────────────────────→│
   │  GET /index.html                  │
   ├──────────────────────────────────→│
   │◀────── 200 OK + index.html ──────┤
   │                                   │
   │  GET /style.css （复用连接）       │
   ├──────────────────────────────────→│
   │◀────── 200 OK + style.css ───────┤
   │                                   │
   │  GET /app.js （复用）              │
   ├──────────────────────────────────→│
   │◀────── 200 OK + app.js ──────────┤
   │                                   │
   │  ... 一直保持，直到 idle timeout
```

> 节省了**多次 TCP 握手**——一个页面 5 个资源用 1 次连接。

#### ② 管道（Pipelining）

可以**不等响应**就发下一个请求：

```
请求 1 ─────→
请求 2 ─────→ （不等请求 1 返回就发）
请求 3 ─────→ （同理）
              ←─ 响应 1
              ←─ 响应 2
              ←─ 响应 3
```

**问题**：
- **响应必须按请求顺序返回**——头部阻塞（Head-of-Line Blocking）
- 如果响应 1 慢，所有响应都卡住
- **实际上很少用**——浏览器默认关闭

#### ③ Host 头（解决虚拟主机）

```http
GET / HTTP/1.1
Host: example.com  ← 必需！一台服务器可托管多个域
```

> 之前没有 Host 头——**一台服务器只能一个域**。

#### ④ 分块传输（Chunked Transfer）

服务端**边生成边发**——不用等全部生成完：

```http
HTTP/1.1 200 OK
Transfer-Encoding: chunked

5\r\n
hello\r\n
6\r\n
 world\r\n
0\r\n
\r\n
```

> 适合大文件、流式响应。

#### ⑤ 断点续传（Range / Content-Range）

```http
GET /large.mp4 HTTP/1.1
Range: bytes=0-1023  ← 请求第 1 个 1KB
```

服务端返回：

```http
HTTP/1.1 206 Partial Content
Content-Range: bytes 0-1023/10000000
```

> 下载工具用的就是这个。

#### ⑥ 缓存控制（Cache-Control）

```http
Cache-Control: max-age=3600       # 客户端缓存 1 小时
Cache-Control: no-cache           # 每次都验证
Cache-Control: public             # 任何缓存都能存
Cache-Control: private            # 只能浏览器存
```

#### ⑦ 其他

- 新方法：PUT、DELETE、OPTIONS、TRACE、CONNECT
- 更多状态码：100 Continue、206 Partial Content、301/302 重定向

### 4.2 仍然存在的问题

**头部阻塞（Head-of-Line Blocking）**——HTTP/1.1 浏览器实际**最多开 6 个并发连接**（同域），但资源动辄几十个——

**队头阻塞**：

```
连接 1: [请求1]──[等]──[响应1]──[请求4]──[响应4]
连接 2: [请求2]──[等]──[响应2]──[请求5]──[响应5]
连接 3: [请求3]──[等]──[响应3]
                          ↑ 一个慢全卡
```

**Header 重复**——每个请求都带一堆相同 Header（Cookie、User-Agent），浪费带宽。

### 4.3 优化技巧（1.1 时代）

| 技巧 | 做法 |
|------|------|
| **雪碧图 / base64** | 合并小图片 |
| **CSS 合并** | 多个 CSS 合成一个 |
| **域名分片** | 多个域并行下载（img1.com、img2.com）|
| **内联资源** | `<style>` / `<script>` 直接写在 HTML |
| **缓存** | 强缓存 + 协商缓存 |

## 五、HTTP 2.0（2015 - 现代主流）

### 5.1 一句话

> **HTTP/2 = 多路复用 + 二进制分帧 + Header 压缩 + 服务端推送**——彻底解决 1.1 的队头阻塞。

### 5.2 核心特性

#### ① 二进制分帧（Binary Framing）

HTTP/1.1 是**文本协议**，HTTP/2 是**二进制协议**：

```
HTTP/1.1（文本）：
  "GET /index.html HTTP/1.1\r\nHost: example.com\r\n\r\n"
  ← 人能读，机器解析慢

HTTP/2（二进制）：
  [length][type][flags][stream_id][payload...]
  ← 机器解析快，人看不懂
```

**帧**是 HTTP/2 最小单位——所有数据拆成帧。

#### ② 多路复用（Multiplexing）

**一个 TCP 连接**上，**多个请求 / 响应并行**——不再队头阻塞：

```
TCP 连接（一个）:
  Stream 1: [请求1]──→ ──[响应1帧]──[响应1帧]──→
  Stream 3: [请求3]──→ ──[响应3帧]──→
  Stream 5: ─────────[响应5帧]──[响应5帧]──→
  Stream 7: [请求7]──→
                ↑ 全部并发，互不阻塞
```

> 一个连接处理几十个请求——**解决 HTTP/1.1 的最大痛点**。

#### ③ Header 压缩（HPACK）

- HTTP/1.1：每个请求都带**相同 Header**（Cookie、UA）——**浪费带宽**
- HTTP/2：**双方维护 Header 表**——重复 Header 只传**索引**

```
第一次：
  :method GET
  :path /index.html
  :authority example.com
  
第二次（只传差异）：
  :path /about.html
```

> 节省 50%+ 的 Header 带宽。

#### ④ 服务端推送（Server Push）

服务端**主动**推资源——不等客户端请求：

```
[Client]                                [Server]
   │  GET /index.html                     │
   ├────────────────────────────────────→│
   │                                      │
   │  服务端预测：客户端要 style.css       │
   │◀────────── PUSH style.css ──────────┤
   │                                      │
   │  200 OK + index.html                  │
   │◀─────────────────────────────────────┤
   │                                      │
   │  客户端已经有 style.css，不用再请求
```

> **实际很少用**——预测不一定准，浏览器实现也有限制。HTTP/2 PUSH 在 Chrome 已被废弃。

#### ⑤ 请求优先级（Prioritization）

- 客户端可以**告诉服务端**哪个资源重要
- 重要的先推

#### ⑥ 流量控制（Flow Control）

每个 Stream 有自己的**流量窗口**——可以精细控制速率。

### 5.3 HTTP/2 解决 vs 没解决

| 问题 | HTTP/1.1 | HTTP/2 |
|------|----------|--------|
| TCP 握手多次 | 优化（长连接）| ✅ 单连接 |
| 队头阻塞（HTTP 层）| ❌ 严重 | ✅ **彻底解决** |
| 队头阻塞（TCP 层）| ❌ | ⚠️ **还有**（一个包丢全等）|
| Header 重复 | ❌ 浪费 | ✅ HPACK 压缩 |
| 服务端主动推 | ❌ | ✅ Server Push（少用）|
| 加密 | 可选 | 实际**强制** HTTPS（浏览器要求）|

### 5.4 HTTP/2 的局限

> **TCP 层的队头阻塞**——一个包丢了，**整个 TCP 连接**所有 Stream 都要等。HTTP/3 才彻底解决。

## 六、HTTP 3.0 / QUIC（2018 - 2022 - 未来）

### 6.1 核心思想

> **HTTP/3 = HTTP/2 + QUIC（基于 UDP）**——从 TCP 换到 UDP，从根本上解决队头阻塞。

### 6.2 QUIC 是什么

**QUIC** = **Quick UDP Internet Connections**——Google 设计，跑在 UDP 上：

```
[HTTP/2] → [TLS] → [TCP] → [IP]    ← TCP 队头阻塞
[HTTP/3] → [QUIC（自带 TLS）] → [UDP] → [IP]  ← QUIC 多路复用
```

### 6.3 核心特性

| 特性 | 解释 |
|------|------|
| **基于 UDP** | 不再依赖 TCP |
| **多路复用（彻底）** | 每个 Stream **独立**，丢一个不影响其他 |
| **0-RTT 握手** | 第二次连接 0 往返，**首屏极快** |
| **内置 TLS 1.3** | 加密是默认 |
| **连接迁移** | 切换 WiFi/4G **连接不断**（用 Connection ID）|
| **前向纠错** | 部分丢包能自动恢复 |

### 6.4 0-RTT 握手

```
[HTTP/1.1 + TLS 1.3]  第一次：1-RTT  第二次：1-RTT
[HTTP/2 + TLS 1.3]    第一次：1-RTT  第二次：1-RTT
[HTTP/3 + QUIC]        第一次：1-RTT  第二次：**0-RTT**（直接发数据）
```

> **第二次访问页面快 100ms+**——尤其对移动端优化巨大。

### 6.5 队头阻塞对比

```
HTTP/1.1: TCP 队头阻塞 + HTTP 队头阻塞（双重）
HTTP/2:   HTTP 队头阻塞 ✅ 解决；TCP 队头阻塞 ❌ 还在
HTTP/3:   TCP 队头阻塞 ✅ 解决；HTTP 队头阻塞 ✅ 一直解决
```

### 6.6 部署现状

- Cloudflare 全站启用
- Google 全站启用
- 国内 CDN（阿里、腾讯）支持
- Nginx 1.25+ 正式支持（需编译时加 `--with-http_v3_module`）

## 七、性能对比

### 7.1 同一页面加载时间（参考值）

| 协议 | 100ms RTT | 200ms RTT | 400ms RTT |
|------|-----------|-----------|-----------|
| HTTP/1.1（6 并发）| 1.0s | 1.8s | 3.2s |
| HTTP/2 | 0.6s | 0.9s | 1.4s |
| HTTP/3 | 0.5s | 0.7s | 1.1s |

> 高延迟网络（4G/5G、跨海）HTTP/3 优势最明显。

### 7.2 特性对比

| 特性 | 1.0 | 1.1 | 2.0 | 3.0 |
|------|-----|-----|-----|-----|
| 长连接 | ❌ | ✅ | ✅ | ✅ |
| 多路复用 | ❌ | ❌（管道不实用）| ✅ | ✅（更强）|
| Header 压缩 | ❌ | ❌ | ✅ HPACK | ✅ QPACK |
| 二进制分帧 | ❌ | ❌ | ✅ | ✅ |
| 服务端推送 | ❌ | ❌ | ✅（已废）| ❌ |
| 传输层 | TCP | TCP | TCP | UDP (QUIC) |
| 内置加密 | ❌ | ❌ | 实际强制 | ✅ 强制 |
| 0-RTT | ❌ | ❌ | ❌ | ✅ |

## 八、怎么配置

### 8.1 Node.js

**默认 HTTP/1.1**——需要 HTTPS 才能上 HTTP/2：

```javascript
import https from 'https';
import http2 from 'http2';
import fs from 'fs';

// HTTP/1.1（默认）
https.createServer({
  key: fs.readFileSync('key.pem'),
  cert: fs.readFileSync('cert.pem'),
}, (req, res) => {
  res.end('Hello HTTP/1.1');
}).listen(443);

// HTTP/2（推荐）
http2.createSecureServer({
  key: fs.readFileSync('key.pem'),
  cert: fs.readFileSync('cert.pem'),
}, (req, res) => {
  res.end('Hello HTTP/2');
}).listen(443);
```

**Express.js**：

```javascript
import spdy from 'spdy';

spdy.createServer({
  key: fs.readFileSync('key.pem'),
  cert: fs.readFileSync('cert.pem'),
  spdy: { protocols: ['h2', 'http/1.1'] },  // 兼容
}, app).listen(443);
```

**HTTP/3（Node.js 18+ 实验性）**：

```javascript
// 需 Node 18+，实验性
const { createSecureServer } = await import('node:http2');
// 或用 quic 库
```

### 8.2 Nginx

**HTTP/1.1**（默认）：

```nginx
server {
  listen 80;
  # ...
}
```

**HTTP/1.1 + HTTP/2**（推荐）：

```nginx
server {
  listen 443 ssl http2;  # ← 加 http2 关键字
  server_name example.com;
  
  ssl_certificate /path/to/cert.pem;
  ssl_certificate_key /path/to/key.pem;
  
  # ...
}
```

**HTTP/1.1 + HTTP/2 + HTTP/3**（前沿）：

```nginx
# Nginx 1.25+ 编译时需带 --with-http_v3_module
server {
  listen 443 ssl;
  # 启用 HTTP/2
  http2 on;  # 或 listen 443 ssl http2;
  
  # 启用 HTTP/3
  add_header Alt-Svc 'h3=":443"; ma=86400';
  
  # 旧 HTTP 监听
  listen 443 quic reuseport;  # Nginx 1.25+
  
  # ...
}
```

**强制 HTTPS**：

```nginx
server {
  listen 80;
  server_name example.com;
  return 301 https://$server_name$request_uri;
}
```

### 8.3 Apache

```apacheconf
# 启用 HTTP/2（需要 Apache 2.4.17+ + mod_http2）
LoadModule http2_module modules/mod_http2.so

<VirtualHost *:443>
  Protocols h2 http/1.1    # 同时支持 HTTP/2 和 1.1
  SSLEngine on
  SSLCertificateFile /path/to/cert.pem
  SSLCertificateKeyFile /path/to/key.pem
  # ...
</VirtualHost>
```

### 8.4 CDN（Cloudflare / 阿里云）

- Cloudflare：控制台一键开启 HTTP/2、HTTP/3
- 阿里云：CDN 域名管理 → HTTPS 配置 → 开启 HTTP/2、HTTP/3

## 九、选型建议

### 9.1 现状（2024-2025）

| 协议 | 现状 |
|------|------|
| HTTP/1.0 | 几乎绝迹 |
| HTTP/1.1 | **仍广泛支持**（老系统、API）|
| HTTP/2 | **新项目默认** |
| HTTP/3 | **快速增长**（CDN 已支持）|

### 9.2 推荐策略

| 场景 | 推荐 |
|------|------|
| 新建 Web 服务 | **HTTP/2**（必须 HTTPS）|
| 高延迟 / 移动端优先 | **HTTP/3** |
| API / 内部系统 | HTTP/1.1（够用）|
| 实时通信 | WebSocket（HTTP/2 不能完全替代）|

### 9.3 升级路径

```
HTTP/1.1（当前）
   ↓ 加 HTTPS（必须）
HTTP/2（用 `listen 443 ssl http2`）
   ↓ 加 HTTP/3 支持（Nginx 1.25+ / Cloudflare）
HTTP/3
```

## 十、常见陷阱

- **❌ HTTP/2 没启用 HTTPS**：浏览器**只在 HTTPS 上**支持 HTTP/2。**必须先上 HTTPS**。
- **❌ 域名分片还用 HTTP/1.1 思路**：HTTP/2 一个连接够用，**分片反而慢**。
- **❌ 还在合并 CSS / JS**：HTTP/2 多路复用，**不合并**反而能并行。
- **❌ 启用 HTTP/2 但服务端 push**：Chrome 已废弃，**别用**。
- **❌ HTTP/2 后还雪碧图**：HTTP/2 多路复用，单图更快。
- **❌ HTTP/3 部署在不支持的 CDN**：先查 CDN 是否支持。
- **❌ HTTP/2 配错 ALPN**：客户端无法协商到 h2。**检查 OpenSSL 版本**。
- **❌ 强制 HTTP/3 拒绝旧客户端**：保留 1.1/2 fallback。

## 速查表

| 任务 | 配置 |
|------|------|
| Node.js HTTP/2 | `http2.createSecureServer` |
| Nginx HTTP/2 | `listen 443 ssl http2;` |
| Nginx HTTP/3 | `add_header Alt-Svc 'h3=":443"'` + 编译时加模块 |
| Apache HTTP/2 | `LoadModule http2_module` + `Protocols h2 http/1.1` |
| 强制 HTTPS | Nginx `return 301 https://$host$request_uri;` |
| 验证 HTTP/2 | `curl -I --http2 https://example.com` |
| 验证 HTTP/3 | `curl -I --http3 https://example.com`（curl 7.88+）|

## 与其他协议的关系

| 协议 | 关系 |
|------|------|
| **HTTPS** | HTTP + TLS/SSL（可跑在 1.1/2/3 上）|
| **WebSocket** | 独立协议，握手用 HTTP Upgrade，可跑在 HTTP/1.1 / 2 |
| **gRPC** | 基于 HTTP/2 |
| **HTTP/2 Server Push** | 已废弃（Chrome 废弃）|
| **QUIC** | HTTP/3 的传输层，**也可独立用** |

## 小结

- **HTTP 1.0**：每请求一连接，**慢**
- **HTTP 1.1**：长连接（默认开启）、断点续传、缓存控制；**仍有队头阻塞**
- **HTTP 2.0**：**二进制 + 多路复用 + Header 压缩**——彻底解决 HTTP 层队头阻塞
- **HTTP 3.0**：**基于 UDP（QUIC）**——彻底解决 TCP 层队头阻塞，0-RTT 握手
- **现代推荐**：HTTP/2（必 HTTPS），高延迟场景上 HTTP/3
- **Nginx 配置**：`listen 443 ssl http2;` 一行开启
- **不再需要**：域名分片、合并 CSS、雪碧图（HTTP/2 后）

🎉 **server-base 系列 11 篇笔记全部完成！** 回到 [00 - 目录索引](/server-base/00-目录索引) 看整体地图。
