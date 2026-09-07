# 第 5 章：HTTPS 证书配置

## 本章概述

> 浏览器地址栏那把小锁，就是 HTTPS 的存在证明。作为前端，你每天都在 `https://` 下开发，但一旦要自己部署网站，就会碰到一连串问题：证书是什么？为什么有免费和收费的？Let's Encrypt 怎么用？本地开发怎么搞出一个小锁？这一章把 HTTPS 配置一次性讲透——配置本身不超过二十行，难的是理解背后那张「证书」到底是个什么东西。

> 官方文档：https://nginx.org/en/docs/http/configuring_https_servers.html
> Let's Encrypt：https://letsencrypt.org/zh-cn/
> Certbot 官网：https://certbot.eff.org/
> mkcert（本地自签证书）：https://github.com/FiloSottile/mkcert

## 证书是什么：公证处盖章类比

HTTPS = HTTP + TLS 加密。加密本身不难，难的是：**浏览器怎么知道 `www.yoursite.com` 的公钥真的是你的，而不是中间人伪造的？**

类比一下：

1. 你写了一份声明（你的域名 + 你的公钥），这叫**证书签名请求（CSR）**
2. 你把声明交给公证处（**证书颁发机构，CA**），公证处核实你的身份后盖章——这个章就是**证书（Certificate）**
3. 任何人（浏览器）收到你的声明时，看到章是它认识的公证处盖的（浏览器和操作系统内置了一批受信任的 CA 根证书），就信了

用前端的话说：

```ts
// HTTPS 握手的信任链，类比 npm 包的信任链
interface Certificate {
  domain: string;      // 这张证书属于哪个域名
  publicKey: string;   // 服务器的公钥
  issuer: string;      // 谁签发的（CA）
  validUntil: Date;    // 有效期，通常 90 天（Let's Encrypt）或 1 年
}

// 浏览器的验证逻辑
const verify = (cert: Certificate): boolean => {
  return (
    cert.domain === location.hostname &&  // 域名对得上
    cert.validUntil > new Date() &&       // 没过期
    trustedCAs.includes(cert.issuer)      // 签发者在系统内置的信任列表里
  );
};
```

所以「买证书」买的不是加密技术，而是**让一个受信任的机构替你背书**。Let's Encrypt 的伟大之处在于：它把这个背书流程完全自动化了，免费、90 天有效期、自动续期——对个人项目来说零成本。

## 手动配置一张证书：ssl_certificate 三件套

先看最核心的形态。假设你已经拿到了两个文件：

- `fullchain.pem`：你的证书 + 中间证书链（类比：声明 + 公证处的资质证明，浏览器需要完整链条才能验章）
- `privkey.pem`：你的私钥（**绝对不能泄露**，泄露了等于公章被偷）

Nginx 配置：

```nginx
# /etc/nginx/conf.d/yoursite.conf
server {
    # HTTPS 监听 443 端口，启用 http2（多路复用，一个连接并行跑多个请求）
    listen 443 ssl;
    http2 on;                      # Nginx 1.25.1+ 的新写法；老版本写 listen 443 ssl http2;

    server_name www.yoursite.com;

    # 三件套：证书 + 私钥 + TLS 协议版本
    ssl_certificate     /etc/nginx/ssl/fullchain.pem;   # 证书（含中间链）
    ssl_certificate_key /etc/nginx/ssl/privkey.pem;     # 私钥

    # 只允许 TLS 1.2 及以上（TLS 1.0/1.1 已不安全，现代浏览器都支持 1.3）
    ssl_protocols TLSv1.2 TLSv1.3;

    # 指定安全的加密套件（不懂就抄这行，这是 Mozilla 推荐的中间兼容级别）
    ssl_ciphers ECDHE-ECDSA-AES128-GCM-SHA256:ECDHE-RSA-AES128-GCM-SHA256;

    # 会话复用：同一客户端再次握手时不用重新走完整握手流程，减少 RTT
    ssl_session_cache shared:SSL:10m;
    ssl_session_timeout 10m;

    # 安全相关的响应头（顺手加上）
    add_header Strict-Transport-Security "max-age=31536000" always;
    # HSTS：告诉浏览器「接下来一年都用 HTTPS 访问我，别试 http:// 了」

    location / {
        root /var/www/yoursite/dist;
        index index.html;
        try_files $uri $uri/ /index.html;   # SPA 路由兜底
    }
}
```

改完老规矩：

```bash
sudo nginx -t && sudo nginx -s reload   # 先测试语法，再热加载
```

配置本身就这么点。真正的重点是**怎么搞到那两个 pem 文件**——这就是下面 Let's Encrypt + Certbot 的主场。

## Let's Encrypt + Certbot：免费证书全自动

### 原理：HTTP-01 验证

Certbot 向 Let's Encrypt 申请证书前，CA 要确认你真的控制这个域名。验证方式（challenge）最常用的是 HTTP-01：

```text
1. Certbot 告诉 CA：我要为 www.yoursite.com 申请证书
2. CA 说： prove it！请在 http://www.yoursite.com/.well-known/acme-challenge/<随机串>
   放一个我给你的内容
3. Certbot 在服务器上生成这个文件，Nginx 把它 serve 出去
4. CA 访问这个 URL，内容对上了 → 身份确认，发证
```

类比：你想证明「这个微信号是我的」，平台让你在朋友圈发一条指定暗号，它看到了就信了。

### 安装与申请（Ubuntu 为例）

```bash
# 安装 certbot 和 nginx 插件
sudo apt update
sudo apt install certbot python3-certbot-nginx
```

申请证书有两种姿势。

**姿势一：全自动（推荐）**——Certbot 直接读你的 Nginx 配置，自动改写：

```bash
# Certbot 会自动：
# 1. 找到 server_name 匹配的 server 块
# 2. 完成 HTTP-01 验证
# 3. 把 ssl_certificate 等配置写进你的配置文件
# 4. 自动配好 HTTP → HTTPS 跳转
sudo certbot --nginx -d www.yoursite.com -d yoursite.com
```

**姿势二：只拿证书，配置自己写**——适合配置管理严格的场景：

```bash
# --webroot：把验证文件放在指定目录，不影响正在运行的 Nginx
sudo certbot certonly --webroot -w /var/www/yoursite/dist \
  -d www.yoursite.com -d yoursite.com
```

成功后文件在这里（路径是 Certbot 固定的，不用猜）：

```text
/etc/letsencrypt/live/www.yoursite.com/
├── fullchain.pem   # → ssl_certificate 用这个
├── privkey.pem     # → ssl_certificate_key 用这个
├── cert.pem        # 只有你的证书（不含中间链，别单用）
└── chain.pem       # 只有中间链
```

### 自动续期：唯一必须自动化的事

Let's Encrypt 证书有效期只有 **90 天**——这是刻意的，逼你把续期自动化。好消息是 Certbot 装好后就自带了定时器：

```bash
# 查看自动续期定时器是否在跑
systemctl list-timers | grep certbot
# 通常每天检查两次，证书剩余 30 天内自动续

# 手动测试续期流程（--dry-run 走一遍但不真申请，不会触发限额）
sudo certbot renew --dry-run

# 注意：certonly 模式下续期后证书文件变了，但 Nginx 不会自动重载
# 需要加一个 hook：
sudo certbot renew --deploy-hook "nginx -s reload"
# 或者写在 /etc/letsencrypt/renewal-hooks/deploy/reload-nginx.sh 里
```

忘了续期会怎样？浏览器直接给你标红「您的连接不是私密连接」，用户看到就想跑——所以**上线 checklist 里必须有「续期定时器正常」这一项**（第 8 章会再提）。

## HTTP 自动跳转 HTTPS

有了 HTTPS 之后，还要照顾那些手输 `http://` 或点了旧链接的用户——必须 301 永久重定向到 HTTPS：

```nginx
# 80 端口只干一件事：跳转
server {
    listen 80;
    server_name www.yoursite.com yoursite.com;

    # 301 = 永久重定向，浏览器/搜索引擎会记住，之后直接访问 https
    return 301 https://$host$request_uri;
    # $host     = 访问的域名（两个域名都跳到各自的 https 版本）
    # $request_uri = 原始路径 + 查询参数，保证 /article/1?a=2 不丢参数
}

# 443 端口干正事（上一节的配置）
server {
    listen 443 ssl;
    server_name www.yoursite.com;
    # ...
}
```

注意一个例外：**如果用 HTTP-01 验证，ACME 验证请求不能被跳转搞丢**。Let's Encrypt 实际会跟随跳转，但很多教程会保留这样一个块避免意外：

```nginx
server {
    listen 80;
    server_name www.yoursite.com;

    # Certbot 验证路径单独放行（虽然 LE 会跟随 301，但直连更稳）
    location /.well-known/acme-challenge/ {
        root /var/www/certbot;
    }

    # 其余全部跳转
    location / {
        return 301 https://$host$request_uri;
    }
}
```

## 本地开发：mkcert 一秒拥有小锁

线上用 Let's Encrypt，但它在本地没用——`localhost` 没法走 HTTP-01 验证。以前大家用 `openssl req -x509` 自签证书，结果浏览器狂报警告（因为自签证书不在系统信任列表里）。**mkcert** 解决了这个问题：它在本地创建一个你自己的「迷你 CA」，并把它加入系统信任列表，然后用这个 CA 给 localhost 签证书——浏览器一看，签发者在信任列表里，绿锁通过。

```bash
# 安装（Windows 推荐用 scoop 或 choco）
scoop install mkcert
# macOS: brew install mkcert

# 第一步：把本地 CA 装进系统信任列表（只需一次）
mkcert -install

# 第二步：给本地域名签证书
mkcert localhost 127.0.0.1 myapp.test
# 生成两个文件：
# localhost+2.pem   （证书）
# localhost+2-key.pem（私钥）

# 第三步：Nginx 使用（比如本机起的 Nginx，或 Docker 挂载进去）
```

本地 Nginx 配置：

```nginx
server {
    listen 443 ssl;
    server_name localhost;

    ssl_certificate     D:/certs/localhost+2.pem;     # 路径换成你的
    ssl_certificate_key D:/certs/localhost+2-key.pem;

    location / {
        # 反代到本地 Vite/React 开发服务器
        proxy_pass http://127.0.0.1:5173;
        # 场景：调试「必须在 HTTPS 下才能用的 API」
        # 如摄像头 getUserMedia、剪贴板、Service Worker、某些支付 SDK
    }
}
```

用 React 类比理解 mkcert 的价值：原生自签证书像自己 mock 的 `fetch`——你自己知道自己 mock 了，但浏览器（第三方）不认；mkcert 像把 mock server 注册进了系统的「真实名单」，所有走系统信任链的程序都认。

## 上线后：混合内容（Mixed Content）问题

配置完 HTTPS，最常见的事故是：**页面通过 HTTPS 加载了，但里面引用了 HTTP 资源**。

```html
<!-- 页面是 https:// 加载的，但图片是 http:// -->
<img src="http://cdn.othersite.com/logo.png">
<!-- Chrome 控制台报错：
Mixed Content: The page at 'https://yoursite.com' was loaded over HTTPS,
but requested an insecure image -->
```

浏览器对混合内容的处理分两级：

| 类型 | 例子 | 浏览器行为 |
| ---- | ---- | ---------- |
| 被动混合内容 | `<img>`、`<audio>`、`<video>` | 大多还能显示，但控制台警告，地址栏锁变「不安全」 |
| 主动混合内容 | `<script>`、`<link>`、`fetch`/`XHR` 到 http:// | **直接拦截，请求根本不发出去** |

排查套路：

1. 打开 DevTools → Console，搜 `Mixed Content`
2. 在 Network 面板把协议列调出来（右键表头勾选 Protocol），看哪个请求是 `http`
3. 修复方式优先级：
   - 资源改成 `https://`（绝大多数 CDN/公共 API 都支持）
   - 协议相对写法 `//cdn.othersite.com/logo.png`（自动跟随页面协议，老代码常见但不推荐新写）
   - 干脆把资源搬到自己域名下（自己的 Nginx 已经是 HTTPS 了）

一个隐蔽来源：**CSP 升级**——如果你不想逐个改，可以加响应头让浏览器自动升级：

```nginx
# 所有 http:// 子资源请求自动升级为 https://
add_header Content-Security-Policy "upgrade-insecure-requests";
```

但注意：如果对方服务器不支持 HTTPS，升级后请求会失败。治本还是把资源全部换成 https。

## 常见陷阱与最佳实践

- **只配 `cert.pem` 不配 `fullchain.pem`**：少了中间证书，部分浏览器（尤其 Android 老机型和 curl）验证失败，但你自己电脑上测试又是好的——最阴险的一类问题。永远用 `fullchain.pem`。
- **证书过期忘了续**：Let's Encrypt 90 天有效期 + 没有自动续期 = 三个月后网站红锁。上线当天就验证 `systemctl list-timers | grep certbot` 和 `certbot renew --dry-run`。
- **私钥权限太开放**：`privkey.pem` 应该只有 root 可读（`chmod 600`）。泄露私钥 = 别人可以冒充你的域名，CA 检测到会吊销证书。
- **80 端口被跳转规则全占了**：HTTP-01 验证需要走 80 端口，如果 80 端口整体 `return 301`，务必确认 `/.well-known/acme-challenge/` 路径能到达验证文件，否则续期会失败。
- **TLSv1.0/1.1 不该再开**：`ssl_protocols` 只留 `TLSv1.2 TLSv1.3`，老协议有已知漏洞，且现代浏览器全覆盖。
- **本地开发用 `openssl` 自签然后点「高级→继续访问」**：能跑但每次都被吓一次，且测不了真实行为（如 Service Worker 在不安全上下文直接不可用）。直接 `mkcert -install` 一步到位。
- **HSTS 加得太急**：`Strict-Transport-Security` 一旦被浏览器记住，在有效期内**无法**退回 HTTP（连测试都不行）。上线初期建议先不加或 `max-age=300`（5 分钟）试水，稳定后再拉长到一年。

## 速查表

| 场景 | 命令 / 配置 |
| ---- | ---- |
| 安装 Certbot | `sudo apt install certbot python3-certbot-nginx` |
| 全自动申请+改配置 | `sudo certbot --nginx -d a.com -d www.a.com` |
| 只申请不改配置 | `sudo certbot certonly --webroot -w <目录> -d a.com` |
| 证书存放位置 | `/etc/letsencrypt/live/<域名>/fullchain.pem` |
| 测试自动续期 | `sudo certbot renew --dry-run` |
| 续期后重载 Nginx | `sudo certbot renew --deploy-hook "nginx -s reload"` |
| 指定证书 | `ssl_certificate` + `ssl_certificate_key` |
| 限制 TLS 版本 | `ssl_protocols TLSv1.2 TLSv1.3;` |
| HTTP 跳 HTTPS | `return 301 https://$host$request_uri;` |
| 本地证书 | `mkcert -install` 然后 `mkcert localhost 127.0.0.1` |
| 检查证书有效期 | `sudo openssl x509 -in fullchain.pem -noout -dates` |
| 线上证书链诊断 | https://www.ssllabs.com/ssltest/ 或 `curl -vI https://yoursite.com` |

## 小结

这一章你理解了证书的本质（受信任 CA 给你的域名+公钥盖章），掌握了线上（Certbot 全自动申请 + 90 天自动续期）和本地（mkcert）两套拿证书的方式，配好了 HTTP 301 跳转 HTTPS，并知道了混合内容这个上线后高频踩坑点。至此，一个「带小锁」的网站配置层面已经完整。

下一章进入性能与联调的主场：gzip 压缩、缓存策略（前端性能优化的服务器端半壁江山）和跨域 CORS 的 Nginx 解法。

下一章：[第 6 章：gzip、缓存与跨域配置](06-gzip缓存与跨域配置.md)
