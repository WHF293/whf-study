# 第 6 章：gzip、缓存与跨域配置

## 本章概述

> 这一章是「前端性能优化」在服务器端的落地现场。你在 React 项目里做代码分割、做懒加载、看 Lighthouse 分数，但很多关键优化其实发生在 Nginx 那一行配置里：gzip 让 JS 体积砍掉 70%，缓存策略让二次访问接近零网络成本，而跨域——那个你在前端配了无数次 proxy、在后端装了无数次 cors 中间件的问题——在 Nginx 这里也有一把顺手的螺丝刀。三个主题，一网打尽。

> 官方 gzip 模块文档：https://nginx.org/en/docs/http/ngx_http_gzip_module.html
> 官方 headers 模块文档：https://nginx.org/en/docs/http/ngx_http_headers_module.html
> MDN HTTP 缓存：https://developer.mozilla.org/zh-CN/docs/Web/HTTP/Caching
> MDN CORS：https://developer.mozilla.org/zh-CN/docs/Web/HTTP/CORS

## gzip：传输体积的七折优惠券

### 为什么前端最该关心 gzip

Vite 打包出来的 `index.js` 可能 500KB——但 gzip 之后往往只有 150KB 左右。原理和「npm 包发布时打 tar.gz」一样：文本（尤其 JS/CSS，重复的关键字、变量名超多）压缩率极高。

关键认知：**gzip 是传输时压缩，不是改变文件本身**。

```text
服务器磁盘上：index.js（500KB 原样）
       ↓ 请求带 Accept-Encoding: gzip（现代浏览器都会带）
Nginx 实时压缩
       ↓
网络传输：gzip 字节流（~150KB）
       ↓
浏览器解压 → 得到一模一样的 500KB index.js
```

### 完整配置

```nginx
# http 块级别（对所有 server 生效）
gzip on;                          # 总开关

# 压缩级别 1-9：1 最快压缩率低，9 压缩率高但吃 CPU
# 前端静态资源场景 5 是甜点；级别越高省的流量递减，CPU 开销递增
gzip_comp_level 5;

# 只压缩超过 20 字节的响应（太小的压了反而更大，协议头都不止这个数）
gzip_min_length 20;

# 压缩哪些类型（核心！默认只压缩 text/html）
gzip_types
    text/css
    text/javascript
    application/javascript
    application/json       # 接口响应也能压，列表数据压缩率很可观
    application/xml
    image/svg+xml
    font/woff2;            # woff2 本身已压缩，加不加见仁见智；woff 可以加

# 老浏览器兼容（IE6 时代禁用 gzip 的黑历史，现在基本可以不管，但保留无害）
gzip_vary on;              # 加 Vary: Accept-Encoding 响应头
                           # 告诉 CDN/代理：同一 URL 要按 Accept-Encoding 区分缓存版本

# 静态预压缩（进阶优化，见下文）
gzip_static on;
```

### 两个验证方法

```bash
# 方法一：curl 看响应头
curl -I -H "Accept-Encoding: gzip" https://yoursite.com/index.js
# 看到这两行就成功了：
# Content-Encoding: gzip
# Vary: Accept-Encoding
```

方法二：DevTools → Network → 点击 JS 文件 → Response Headers 里有 `Content-Encoding: gzip`；Size 列会显示「xx KB / xx KB」（传输大小 / 解压大小）两行对比——差距就是 gzip 省的。

### 进阶：gzip_static，把压缩提前到构建时

实时压缩每次请求都要烧 CPU。更优雅的方式是构建时直接产出 `.gz` 文件，Nginx 发现同路径存在 `xxx.js.gz` 就直接发，零 CPU 开销：

```js
// vite.config.js
import viteCompression from 'vite-plugin-compression';

export default {
  plugins: [
    viteCompression(), // 产出 dist/index.js.gz、index.css.gz 等
  ],
};
```

```nginx
gzip_static on;   # 请求 /index.js 时先找 /index.js.gz
                  # 找不到再退回实时压缩（需要 gzip on 也开着）
```

类比：实时 gzip 像每次请求都现场 `zlib.gzipSync()`；gzip_static 像构建时把结果缓存到磁盘——以空间换 CPU，纯赚。

## 缓存：强缓存与协商缓存

这是前端性能优化的核心考点，也是 Nginx 配置的高频需求。先建立完整的心智模型。

### 浏览器缓存的决策流程

```text
浏览器要请求 index.js
    ↓
强缓存命中？（Cache-Control: max-age 未过期）
    ├── 是 → 直接用本地缓存，请求都不发（Network 面板显示 200 from disk cache / memory cache）
    └── 否 ↓
发请求问服务器（带 If-None-Match / If-Modified-Since）
    ↓
协商缓存命中？（服务器判断文件没变）
    ├── 是 → 返回 304 Not Modified（无响应体，只有头）→ 用本地缓存
    └── 否 → 返回 200 + 新文件
```

用 React 类比：

```ts
// 强缓存 = memo 化的组件：props 没变连 render 都不执行（连请求都不发）
// 协商缓存 = useEffect 的依赖数组：还是要跑一下（发请求），
//            但 diff 一下发现没变（304），不重新计算（不传响应体）
const Comp = memo(() => <div>cached</div>);        // 强缓存
const [v] = useMemo(() => compute(x), [x]);        // 协商缓存：依赖变了才算
```

### Nginx 配置两种缓存

```nginx
# 强缓存：expires / Cache-Control
location ~* \.(js|css|png|jpg|jpeg|gif|webp|woff2)$ {
    # expires 30d 会自动生成：Cache-Control: max-age=2592000
    expires 30d;
    add_header Cache-Control "public";
    # public   = 浏览器和 CDN 都可以缓存
    # private  = 只有浏览器可以（比如带用户身份的响应）
    # no-store = 完全不缓存
    root /var/www/yoursite/dist;
}

# 协商缓存：Nginx 默认开着！
# 静态文件默认带两个头：
#   Last-Modified: 文件修改时间
#   ETag: 文件内容的指纹（inode+mtime+size 算出来的哈希）
# 浏览器下次请求带 If-None-Match / If-Modified-Since，
# Nginx 自动比对，没变就返回 304
```

验证协商缓存：DevTools 里勾上 Network 面板的「Disable cache」**取消勾选**，刷新页面，看到 JS 文件 Status 是 `304`、Size 显示几百字节（只有头）就对了。

### 为什么「强缓存」可能是个坑

强缓存 30 天意味着：**这 30 天里文件就算更新了，用户看到的还是旧的**（请求都不发，服务器根本没机会告诉他变了）。这就引出了前端工程化的经典组合——

## 带文件 hash 的长缓存 + index.html 不缓存

Vite/webpack 打包产物自带内容 hash：

```text
dist/
├── index.html                 ← 引用下面这些带 hash 的文件
├── assets/index-BwYk9XxL.js   ← 内容变 → 文件名变
└── assets/index-C4jJ3kDf.css  ← 内容不变 → 文件名不变，缓存继续用
```

这就像给每个版本的资源发了一个**不可变的身份证号**：`index-BwYk9XxL.js` 这个 URL 对应的内容**永远**是这个内容，所以可以放心缓存一年。而 `index.html` 是「目录页」，它必须每次都拿到最新的，才能知道该引用哪个新 hash 文件。

Nginx 配置就是按这个策略一分为二：

```nginx
server {
    listen 80;
    server_name yoursite.com;
    root /var/www/yoursite/dist;

    # ① 带 hash 的静态资源：放心大胆缓存一年
    # Vite 默认产物在 /assets/ 下，文件名形如 index-BwYk9XxL.js
    location /assets/ {
        expires 1y;
        add_header Cache-Control "public, immutable";
        # immutable 是点睛之笔：告诉浏览器「这个 URL 的内容永生不变，
        # 过期内连协商缓存（发 304 请求）都不用做」
        # 刷新页面（F5）时浏览器会跳过协商直接用缓存，进一步提升速度
    }

    # ② index.html：绝不缓存，每次都拿最新版
    location / {
        add_header Cache-Control "no-cache";
        # 注意 no-cache 不是「不缓存」！是「可以缓存，但每次用之前必须协商（发请求验证）」
        # 真正不缓存是 no-store
        # no-cache 保证：html 永远是新的 → 引用的新 hash 文件自然被拉取
        try_files $uri $uri/ /index.html;
    }
}
```

整个更新流程闭环如下：

```text
你 deploy 了新版本（index.html 引用了 index-NEW.js）
    ↓
用户访问 → index.html 是 no-cache，协商后拿到 200 新版
    ↓
html 里引用 /assets/index-NEW.js → 浏览器没见过，请求，下载，缓存一年
    ↓
旧的 index-OLD.js 缓存自然作废（没人再引用它）
```

**这套组合是前端部署缓存策略的标准答案**，面试也常问：为什么 html 不能强缓存？——因为它是指向新 hash 文件的唯一入口，它被缓存死，用户就永远进不了新版本。

## 跨域：CORS 的两种 Nginx 解法

### 先复习：为什么会跨域

浏览器的同源策略：协议 + 域名 + 端口任一不同就是跨域。`https://yoursite.com` 的页面请求 `http://api.yoursite.com:3000` 就是跨域。**跨域是浏览器的行为**——curl、服务器之间互相请求从来不存在跨域。这也是为什么 Nginx 能解决它：让浏览器以为所有请求都来自同一个域。

### 方案一：反向代理（推荐，前端零改动）

第 4 章的反代在这里发威：让 `api.yoursite.com` 的请求经过 Nginx 转发到后端，浏览器全程只跟 `yoursite.com` 打交道：

```nginx
server {
    listen 443 ssl;
    server_name yoursite.com;
    # ...ssl 配置...

    # 前端静态资源
    location / {
        root /var/www/yoursite/dist;
        try_files $uri $uri/ /index.html;
    }

    # 后端接口：把 /api 开头的请求转发给 Node 服务
    location /api/ {
        proxy_pass http://127.0.0.1:3000;
        # 关键：浏览器看到请求是发往 yoursite.com/api/xxx 的（同源），
        # 实际由 Nginx 转发到本机 3000 端口的 Node —— 跨域根本没机会发生
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
}
```

这和 Vite 开发时的 `server.proxy` 是同一个思想，只是从开发服务器换成了生产环境的 Nginx：

```js
// vite.config.js —— 你早就用过这套了
export default {
  server: {
    proxy: {
      '/api': 'http://localhost:3000',  // 开发时代理
    },
  },
};
// 生产环境：Nginx 的 proxy_pass 干同样的事
```

### 方案二：add_header 手动加 CORS 响应头

当后端部署在**真的不同域名**下（比如用了第三方 API、或前后端分属不同域），Nginx 可以在响应里手动补上 CORS 头，扮演「帮后端加中间件」的角色（等价于 Express 的 `app.use(cors())`）：

```nginx
# 在被跨域访问的服务端（如 api.yoursite.com）的 server 块里
server {
    listen 443 ssl;
    server_name api.yoursite.com;
    # ...ssl 配置...

    # CORS 需要三个头，一个都不能少
    add_header Access-Control-Allow-Origin "https://yoursite.com" always;
    # 指定允许的前端域（不能用 * 如果要带 cookie）
    add_header Access-Control-Allow-Methods "GET, POST, PUT, DELETE, OPTIONS" always;
    # 允许的 HTTP 方法
    add_header Access-Control-Allow-Headers "Content-Type, Authorization" always;
    # 允许前端自定义携带的请求头（axios 常带 Authorization）

    # 预检请求（preflight）：浏览器发 OPTIONS 先探路，必须单独放行并直接返回
    if ($request_method = OPTIONS) {
        return 204;   # 204 No Content：预检成功的标准返回
        # 上面的 add_header 会一并带上（因为写了 always）
    }

    location / {
        proxy_pass http://127.0.0.1:3000;
    }
}
```

三个必须理解的细节：

1. **预检请求（OPTIONS）**：浏览器对「非简单请求」（带 Authorization、Content-Type: application/json 的 POST 等）会先发一个 OPTIONS 请求问服务器「我能不能跨域」。这个请求必须被正确响应，**很多 405 Method Not Allowed 就是后端/网关没处理 OPTIONS 导致的**。
2. **`always` 参数**：`add_header xxx "yyy" always` 表示 4xx/5xx 响应也带上这个头。不加 always 时，错误响应会丢掉 CORS 头，前端看到的报错就从「接口 500」变成莫名其妙的 CORS 错误，排查方向直接被带偏。
3. **带 cookie 的跨域**需要三处同时配置：`Access-Control-Allow-Credentials true`、`Access-Control-Allow-Origin` 必须是具体域名（不能 `*`）、前端 fetch 要 `credentials: 'include'`。

### 排查跨域问题的正确姿势

```text
1. 控制台报 CORS 错 → 看报错里缺哪个头（缺 Origin？缺 Methods？）
2. F12 Network → 找到红色请求：
   - 是 OPTIONS 且返回 405/404 → 预检没放行，加 OPTIONS 处理
   - 是正常请求但响应头里没有 Access-Control-* → add_header 没加对位置
     （add_header 有继承规则：location 里只要有任何 add_header，
      就不再继承 server 级的同名指令，这是天坑）
3. curl 模拟验证（绕过浏览器，确认服务器端行为）：
   curl -I -X OPTIONS -H "Origin: https://yoursite.com" \
        -H "Access-Control-Request-Method: POST" https://api.yoursite.com/api/user
```

## 常见陷阱与最佳实践

- **gzip_types 忘了写**：默认只压缩 `text/html`，你的 JS/CSS/JSON 全在裸奔。配置后必须用 `curl -H "Accept-Encoding: gzip" -I` 验证。
- **图片也开 gzip**：png/jpg/webp 本身就是压缩格式，再压一遍纯属浪费 CPU（可能还变大）。gzip_types 里不要放它们。
- **index.html 设了强缓存**：用户反馈「发版了怎么没更新」，九成是 html 被强缓存。html 必须 `no-cache`，带 hash 的资源才配 `immutable`。
- **混淆 no-cache 和 no-store**：`no-cache` = 可缓存但每次要验证（html 想要的）；`no-store` = 完全不缓存（敏感数据才用）。名字是历史遗留的坑。
- **location 里加 add_header 后丢失 CORS 头**：`add_header` 只在当前级别**没有任何 add_header** 时才继承上级。location 里加了一个 `Cache-Control`，server 级的 CORS 头就全丢了——要么全部写进 location，要么全部写在 server 级。
- **`Access-Control-Allow-Origin: *` + cookie**：这个组合浏览器直接拒绝。带凭证时必须写具体域名。
- **只配了 proxy_pass 没配 OPTIONS 放行**：反代方案下如果后端对 OPTIONS 返回 405，跨域照样报错——反代解决的是「同源」，预检是浏览器的另一道流程。
- **gzip 和 CDN**：如果前面套了 CDN，`gzip_vary on` 必加，否则 CDN 可能把 gzip 版本缓存给不支持 gzip 的客户端。

## 速查表

| 目标 | 配置 |
| ---- | ---- |
| 开启 gzip | `gzip on; gzip_comp_level 5;` |
| 压缩 JS/CSS/JSON | `gzip_types text/css application/javascript application/json;` |
| 验证 gzip | `curl -I -H "Accept-Encoding: gzip" <url>` 看 `Content-Encoding: gzip` |
| 构建时预压缩 | `gzip_static on;` + vite-plugin-compression |
| 强缓存 | `expires 30d;`（自动生成 Cache-Control: max-age） |
| 永不缓存 | `add_header Cache-Control "no-store";` |
| 协商缓存 | 静态文件默认有 ETag/Last-Modified，返回 304 |
| hash 资源长缓存 | `expires 1y; add_header Cache-Control "public, immutable";` |
| html 不缓存 | `add_header Cache-Control "no-cache";` |
| CORS 三件套 | `Access-Control-Allow-Origin / -Methods / -Headers` + `always` |
| 预检放行 | `if ($request_method = OPTIONS) { return 204; }` |
| 反代解决跨域 | `location /api/ { proxy_pass http://127.0.0.1:3000; }` |

## 小结

这一章配齐了上线前的最后两块拼图：gzip（传输体积打七折，记得 `gzip_types` 和验证方法）和缓存策略（强缓存/协商缓存的心智模型 + hash 长缓存与 html no-cache 的黄金组合——这是前端部署的标准答案）；跨域则掌握了反代（生产版 Vite proxy）和 add_header 手动加 CORS 头两套方案，以及 `add_header` 继承陷阱这个大坑。

到这里，一个「快、稳、无跨域报错」的网站已经配完了。但配置是死的，线上是活的——下一章讲怎么从日志里看出「到底发生了什么」，这是独立排障能力的开始。

下一章：[第 7 章：日志查看与问题排查](07-日志查看与问题排查.md)
