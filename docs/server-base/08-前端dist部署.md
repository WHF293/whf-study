# 08 - 前端 dist 部署

> 🔗 **相关笔记**：
> - [03 - Nginx](/server-base/03-Nginx) — 前端部署的核心工具
> - [07 - 集群](/server-base/07-集群) — 多机部署、CDN
> - [01 - 微服务](/server-base/01-微服务) — API Gateway 与前端路由

## 本章概述

你用 Vite/Webpack 跑 `npm run build`，生成了一个 `dist/` 目录——这个目录怎么**跑**起来？怎么**上线**？怎么**和后端协作**？

本章讲：
1. dist 目录里有什么
2. 怎么用 Nginx 跑起来
3. SPA 路由（history fallback）
4. 静态资源优化
5. HTTP 缓存策略
6. CDN 加速
7. HTTPS 配置
8. CI/CD 自动化部署
9. 常见踩坑

## 一、dist 目录里有什么

### 1.1 典型结构

```bash
dist/
├── index.html              # 入口 HTML
├── assets/
│   ├── index-abc123.css    # 打包后的 CSS（带 hash）
│   ├── index-def456.js     # 打包后的 JS（带 hash）
│   ├── logo-789xyz.png     # 图片资源
│   └── chunk-vendor.ghi012.js  # 第三方库分包
├── favicon.ico
├── manifest.json           # PWA 清单
└── robots.txt
```

### 1.2 文件名带 hash 是关键

```
index-abc123.js   ← 内容变化 → 文件名变化
index-def456.js   ← 内容不变 → 文件名不变
```

- **强缓存**（`Cache-Control: max-age=31536000`）生效
- 新版本部署时，文件名变了，浏览器自动请求新文件
- **不会**因为缓存导致用户看不到新版本

### 1.3 类比

> dist 像**印刷好的书**——HTML 是封面，JS/CSS 是内容，hash 文件名是**版次号**。新版本 = 新版次 = 浏览器自动取最新版。

## 二、最简部署：用 Nginx 托管

### 2.1 复制 dist 到服务器

```bash
# 本地
npm run build
scp -r dist/ user@server:/var/www/myapp/

# 服务器
ls /var/www/myapp/dist
# index.html  assets/  favicon.ico
```

### 2.2 最简 Nginx 配置

```nginx
server {
  listen 80;
  server_name example.com;
  
  root /var/www/myapp/dist;
  index index.html;
  
  location / {
    try_files $uri $uri/ /index.html;
  }
}
```

**核心**：`try_files $uri $uri/ /index.html;`

- 访问 `/` → 找 `/var/www/myapp/dist/index.html` ✅
- 访问 `/assets/index-abc.js` → 找对应文件 ✅
- 访问 `/about` → 找不到 → fallback 到 `/index.html`（SPA 路由）✅

> 不加 fallback，访问 `/about` 会返回 **404**。

### 2.3 类比

> 整个 dist 是一个**自包含的 SPA 应用**——所有路由都从 index.html 进。`try_files` 是「**找不到就给 index.html**」的兜底。

## 三、SPA 路由 history 模式

### 3.1 两种路由模式

| 模式 | URL 形式 | 服务器要求 |
|------|---------|-----------|
| **hash 模式** | `example.com/#/about` | 简单（任何服务器都行）|
| **history 模式** | `example.com/about` | **需要 fallback**（所有路径返回 index.html）|

### 3.2 为什么 history 模式需要 fallback

```
用户访问 https://example.com/about
   │
   ↓ Nginx 找 /var/www/myapp/dist/about
   │ → 找不到
   │ → 正常 404 ❌
   │
   ↓ 实际应该是：
   │ → 找不到 → 返回 index.html
   │ → JS 读取 /about → 渲染「关于我们」页面
   │ → 用户看到正确内容 ✅
```

### 3.3 完整配置（含 API 代理）

```nginx
server {
  listen 80;
  server_name example.com;
  
  root /var/www/myapp/dist;
  index index.html;
  
  # 前端路由（SPA fallback）
  location / {
    try_files $uri $uri/ /index.html;
  }
  
  # API 反向代理
  location /api/ {
    proxy_pass http://localhost:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    
    # 解决跨域
    add_header Access-Control-Allow-Origin *;
  }
}
```

### 3.4 nginx try_files 工作机制

```
try_files $uri $uri/ /index.html;
        │    │       │
        │    │       └─ 第 3 步：找不到 → 返回 /index.html
        │    └─ 第 2 步：找目录
        └─ 第 1 步：找文件
```

## 四、静态资源优化

### 4.1 gzip 压缩

文本文件（HTML / CSS / JS）能压 60-80%：

```nginx
http {
  gzip on;
  gzip_types text/plain text/css application/json application/javascript text/xml application/xml image/svg+xml;
  gzip_min_length 1000;       # 小于 1KB 不压
  gzip_comp_level 6;          # 压缩等级（1-9）
  gzip_vary on;               # 配合 Accept-Encoding
}
```

> 现代浏览器都支持 gzip。**没开等于浪费 60%+ 带宽**。

### 4.2 Brotli 压缩（更优）

比 gzip 压缩率再高 15-20%：

```nginx
http {
  brotli on;                  # 需要 nginx 编译时加 brotli 模块
  brotli_types text/plain text/css application/json application/javascript text/xml;
  brotli_comp_level 6;
  brotli_min_length 1000;
}
```

### 4.3 HTTP 缓存

**强缓存**（不请求服务器）：

```nginx
server {
  # HTML：每次都重新验证（保证最新）
  location ~* \.html$ {
    expires -1;
    add_header Cache-Control "no-cache, no-store, must-revalidate";
  }
  
  # JS/CSS 带 hash：永久缓存
  location /assets/ {
    expires 1y;
    add_header Cache-Control "public, immutable";
  }
  
  # 图片 / 字体：长缓存
  location ~* \.(jpg|jpeg|png|gif|ico|svg|woff|woff2)$ {
    expires 30d;
    add_header Cache-Control "public";
  }
}
```

**为什么 HTML 不缓存？**

- 用户访问 `https://example.com` → 拿到 `index.html`
- `index.html` 里引用了 `assets/index-abc123.js`（带 hash）
- **如果用户用旧 HTML 引用已被替换的 hash**——JS 加载失败
- HTML **必须**每次校验最新版

**为什么带 hash 的 JS/CSS 永久缓存？**

- 文件名带 hash → 内容变了文件名就变
- 永久缓存没关系——新内容用新文件名
- 节省 99% 的重复下载

### 4.4 缓存策略图

```
┌─ 用户访问 https://example.com
│
├─ 请求 /（HTML）
│  缓存策略：no-cache（每次都验证）
│  → 服务器返回最新 HTML（含最新 hash 的 JS/CSS）
│
└─ HTML 引用 /assets/index-abc123.js
   缓存策略：immutable, 1y（永久）
   → 浏览器直接用缓存，不发请求
   → 直到 HTML 里换成新 hash 才会重新下载
```

## 五、CDN 加速

### 5.1 不用 CDN

```
用户(北京) → 服务器(广州) → 走 100ms
用户(纽约) → 服务器(广州) → 走 200ms
```

### 5.2 用 CDN

```
用户(北京) → CDN 节点(北京) → 缓存命中 5ms
用户(纽约) → CDN 节点(纽约) → 缓存命中 5ms
```

### 5.3 CDN 配置

```nginx
# 源站只负责新文件，CDN 缓存所有静态资源
server {
  root /var/www/myapp/dist;
  
  # 这些路径给 CDN 缓存
  location / {
    add_header Cache-Control "public, max-age=300";  # 5 分钟
  }
  
  # 强制 CDN 重新回源（部署时用）
  location /purge/ {
    allow 127.0.0.1;  # 只允许本机
    deny all;
  }
}
```

### 5.4 部署后通知 CDN 刷新

```bash
# 阿里云 CDN
aliyun cdn RefreshObjectCaches --ObjectPath https://example.com/index.html

# 腾讯云 CDN
tccli cdn PurgeUrlsCache --Urls https://example.com/index.html
```

**或者**用「**版本化 URL**」避免刷新：

```nginx
# 用版本号目录
location /v2/ {
  root /var/www/myapp/dist;
}
```

> **最佳实践**：HTML 在源站，静态资源走 CDN + 永久缓存。

## 六、HTTPS 配置

### 6.1 Let's Encrypt 免费证书

```bash
# 安装 certbot
sudo apt install certbot python3-certbot-nginx

# 自动获取并配置证书
sudo certbot --nginx -d example.com -d www.example.com

# 自动续期（已配置好）
sudo certbot renew --dry-run
```

### 6.2 手动 Nginx 配置

```nginx
server {
  listen 443 ssl http2;
  server_name example.com;
  
  ssl_certificate /etc/letsencrypt/live/example.com/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/example.com/privkey.pem;
  
  # 推荐配置（中等强度）
  ssl_protocols TLSv1.2 TLSv1.3;
  ssl_ciphers ECDHE-ECDSA-AES256-GCM-SHA384:ECDHE-RSA-AES256-GCM-SHA384;
  ssl_prefer_server_ciphers on;
  
  # HSTS（强制 HTTPS）
  add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
  
  # ... 业务配置
}

# HTTP 重定向到 HTTPS
server {
  listen 80;
  server_name example.com;
  return 301 https://$server_name$request_uri;
}
```

### 6.3 HTTP/2 / HTTP/3

```nginx
# HTTP/2（推荐）
listen 443 ssl http2;

# HTTP/3（QUIC，需要 nginx 1.25+）
listen 443 quic reuseport;
add_header Alt-Svc 'h3=":443"';
```

**HTTP/2 优势**：
- 多路复用（一个连接并行多个请求）
- Header 压缩
- 服务端推送

## 七、CORS 跨域

### 7.1 前端开发时的跨域

```nginx
# 解决开发时的跨域（仅开发用）
server {
  listen 8080;
  root /var/www/myapp/dist;
  
  # API 反代
  location /api/ {
    proxy_pass http://localhost:3000;
    add_header Access-Control-Allow-Origin *;
    add_header Access-Control-Allow-Methods "GET, POST, PUT, DELETE, OPTIONS";
    add_header Access-Control-Allow-Headers "Content-Type, Authorization";
    
    if ($request_method = OPTIONS) {
      return 204;
    }
  }
}
```

### 7.2 Vite 开发代理

```typescript
// vite.config.ts
export default defineConfig({
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
});
```

### 7.3 生产环境：同域部署

**生产最佳实践**：**前后端同域**——避免跨域：

```
https://example.com/           → 前端
https://example.com/api/...    → 后端（反代到 backend）
```

> **不要**前端在 example.com，后端在 api.example.com 然后配 CORS——**多一道麻烦**。

## 八、CI/CD 自动化部署

### 8.1 简单流程

```
Git Push
   ↓
[CI 服务器]
   ├─ 拉代码
   ├─ npm install
   ├─ npm run build
   ├─ rsync dist/ 到生产服务器
   └─ 通知 Nginx reload
```

### 8.2 GitHub Actions 例子

`.github/workflows/deploy.yml`：

```yaml
name: Deploy
on:
  push:
    branches: [main]

jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v3
      
      - name: Setup Node
        uses: actions/setup-node@v3
        with:
          node-version: '20'
          cache: 'npm'
      
      - name: Install
        run: npm ci
      
      - name: Build
        run: npm run build
        env:
          VITE_API_URL: ${{ secrets.API_URL }}
      
      - name: Deploy
        uses: easingthemes/ssh-deploy@main
        with:
          SSH_PRIVATE_KEY: ${{ secrets.SSH_KEY }}
          ARGS: '-rltgoDzvO --delete'
          SOURCE: 'dist/'
          REMOTE_HOST: ${{ secrets.HOST }}
          REMOTE_USER: deploy
          TARGET: /var/www/myapp/dist
          
      - name: Reload Nginx
        uses: appleboy/ssh-action@master
        with:
          host: ${{ secrets.HOST }}
          username: deploy
          key: ${{ secrets.SSH_KEY }}
          script: sudo nginx -s reload
```

### 8.3 蓝绿部署（Zero Downtime）

```bash
# 当前在 /var/www/myapp → /var/www/myapp_v1
# 新版本部署到 /var/www/myapp_v2

# 用符号链接切换
ln -sfn /var/www/myapp_v2 /var/www/myapp.new
mv -T /var/www/myapp.new /var/www/myapp  # 原子切换

# 或者用 Nginx 配置指向不同目录
```

### 8.4 容器化部署

```dockerfile
# Dockerfile
FROM nginx:alpine
COPY dist/ /usr/share/nginx/html/
COPY nginx.conf /etc/nginx/conf.d/default.conf
```

```bash
docker build -t myapp-frontend:v1 .
docker push registry.example.com/myapp-frontend:v1

# 部署
docker pull registry.example.com/myapp-frontend:v1
docker stop myapp-frontend
docker run -d --name myapp-frontend -p 80:80 myapp-frontend:v1
```

## 九、完整生产配置

```nginx
# /etc/nginx/sites-available/myapp.conf

# 强制 HTTPS
server {
  listen 80;
  server_name example.com www.example.com;
  return 301 https://example.com$request_uri;
}

# 主站
server {
  listen 443 ssl http2;
  server_name example.com;
  
  ssl_certificate /etc/letsencrypt/live/example.com/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/example.com/privkey.pem;
  
  # 安全 header
  add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
  add_header X-Frame-Options "SAMEORIGIN";
  add_header X-Content-Type-Options "nosniff";
  add_header X-XSS-Protection "1; mode=block";
  
  # gzip
  gzip on;
  gzip_types text/plain text/css application/json application/javascript text/xml application/xml image/svg+xml;
  gzip_min_length 1000;
  gzip_comp_level 6;
  
  # 根目录
  root /var/www/myapp/dist;
  index index.html;
  
  # SPA fallback
  location / {
    try_files $uri $uri/ /index.html;
  }
  
  # HTML 不缓存
  location ~* \.html$ {
    expires -1;
    add_header Cache-Control "no-cache, no-store, must-revalidate";
  }
  
  # JS/CSS 带 hash → 永久缓存
  location /assets/ {
    expires 1y;
    add_header Cache-Control "public, immutable";
  }
  
  # 图片 / 字体
  location ~* \.(jpg|jpeg|png|gif|ico|svg|woff|woff2)$ {
    expires 30d;
    add_header Cache-Control "public";
  }
  
  # API 反代
  location /api/ {
    proxy_pass http://localhost:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
  
  # 健康检查
  location /health {
    access_log off;
    return 200 "ok\n";
    add_header Content-Type text/plain;
  }
}
```

## 十、常见踩坑

### 10.1 部署后页面空白

**原因**：SPA history 模式没配 fallback。

```nginx
# ❌ 缺这句
location / { }

# ✅ 加上 fallback
location / {
  try_files $uri $uri/ /index.html;
}
```

### 10.2 静态资源 404

**原因**：`root` 路径错或 build 路径错。

```bash
# 服务器上检查
ls -la /var/www/myapp/dist/
# 应该看到 index.html 和 assets/

# 看 Nginx 错误日志
sudo tail -f /var/log/nginx/error.log
```

### 10.3 API 跨域

**原因**：前端和后端不同域。

**解决**：用 Nginx 反代（见 7.3）。

### 10.4 看不到新版本

**原因**：浏览器缓存了旧 HTML。

**解决**：

1. **HTML 不缓存**（已配）
2. **或者**：文件名带 hash（自动破缓存）
3. **或者**：部署时用版本号 URL

### 10.5 JS / CSS 文件太大

**解决**：

1. **代码分割**：`React.lazy()` / `import()`
2. **分包**：`splitChunks` / Vite 自动
3. **压缩**：terser / esbuild
4. **CDN 加速**

### 10.6 部署后样式错乱

**原因**：相对路径 vs 绝对路径。

```html
<!-- ❌ 相对路径（部署到子目录会失败）-->
<link rel="stylesheet" href="./assets/index.css">

<!-- ✅ 绝对路径或 root-relative -->
<link rel="stylesheet" href="/assets/index.css">
```

Vite 默认用 `base: '/'` 输出绝对路径，没问题。

### 10.7 favicon 404

**解决**：

```nginx
location = /favicon.ico {
  log_not_found off;  # 不记错误日志
  access_log off;
}
```

### 10.8 性能问题

| 问题 | 解决 |
|------|------|
| 首屏慢 | SSR / SSG / 预渲染 |
| 资源大 | 代码分割 + 压缩 + CDN |
| 请求多 | HTTP/2 多路复用 |
| TTFB 高 | CDN 缓存 + 后端优化 |

## 十一、完整部署清单

### 11.1 上线前检查

- [ ] `npm run build` 成功
- [ ] `dist/index.html` 存在
- [ ] 资源文件名带 hash
- [ ] 所有静态资源路径正确（绝对路径）
- [ ] 后端 API URL 已配置（生产环境 URL）
- [ ] 没有 .env / 测试代码泄漏

### 11.2 Nginx 配置检查

- [ ] `try_files` fallback 配置（SPA 必需）
- [ ] gzip 开启
- [ ] HTML 不缓存 / 静态资源永久缓存
- [ ] HTTPS 配置（生产必须）
- [ ] HTTP → HTTPS 301 重定向
- [ ] CORS 配置（如果是跨域）
- [ ] API 反代配置

### 11.3 部署检查

- [ ] `nginx -t` 配置测试通过
- [ ] `nginx -s reload` 平滑加载
- [ ] 浏览器能访问
- [ ] 路由刷新不 404
- [ ] API 调用正常
- [ ] 控制台无错误
- [ ] 移动端能访问

### 11.4 监控

- [ ] 错误日志监控
- [ ] 访问日志分析
- [ ] 性能监控（首屏 / TTFB / FPS）
- [ ] 用户量 / 错误率告警

## 速查表

| 需求 | 解决方案 |
|------|---------|
| SPA 路由 | `try_files $uri $uri/ /index.html;` |
| 静态资源永久缓存 | `expires 1y; Cache-Control: public, immutable;` |
| HTML 不缓存 | `expires -1; Cache-Control: no-cache;` |
| gzip 压缩 | `gzip on; gzip_types text/plain ...;` |
| HTTPS | Let's Encrypt + `listen 443 ssl` |
| API 代理 | `proxy_pass http://backend;` |
| 跨域 | 反代到同域，或 `add_header Access-Control-Allow-Origin` |
| 自动化部署 | GitHub Actions / GitLab CI |
| 容器化 | Dockerfile + `nginx:alpine` |
| 性能优化 | CDN + HTTP/2 + 代码分割 + 缓存 |

## 小结

- **dist = 静态文件包**——HTML + JS + CSS + 资源
- **核心配置**：`try_files` SPA fallback + 资源永久缓存 + HTML 不缓存
- **gzip / Brotli** 省 60-80% 带宽
- **CDN + HTTP/2 + HTTPS** 性能与安全双赢
- **前后端同域**——避免跨域麻烦
- **CI/CD + 蓝绿部署**——零停机发布
- **常见踩坑**：SPA 404、缓存不刷新、API 跨域、路径错
- **生产检查清单**：上线前 / 配置 / 部署 / 监控四步走

> 前端 dist 部署是「**前端 → 服务端**」的第一步。深入其他主题看 [03 - Nginx](/server-base/03-Nginx)、[07 - 集群](/server-base/07-集群)。

---

🎉 **server-base 8 篇笔记全部完成！** 回到 [00 - 目录索引](/server-base/00-目录索引) 看整体地图。
