# 第 12 章：网络请求 Ktor

## 本章概述

> 跨端 App 几乎都要请求 HTTP API。Ktor Client 是 KMP 生态里的事实标准--公共 API 写在 `commonMain`，各端插上对应的网络引擎即可，同一份 `suspend` 代码跑遍 iOS/Android/桌面/Web。本章把 Ktor 的架构、引擎、插件、请求、序列化、错误处理一次讲清。

Ktor 是 JetBrains 官方的 Kotlin HTTP 框架，天然支持协程（基于第 11 章的 `suspend`）和 `kotlinx.serialization`。理解它的「公共 API + 平台引擎 + 插件」三层结构，就能写出一份跨全端的网络层。

## 12.1 Ktor Client 架构：公共 API + 平台引擎

Ktor Client 的核心是「公共 API 写一份，各端提供引擎实现」--这正是 KMP 的标准范式。

```
        ┌───────────────────────────────┐
        │   commonMain: HttpClient 代码  │  ← 你的业务、配置、插件
        │   （依赖 ktor-client-core）    │
        └───────────────┬───────────────┘
                        │ expect/actual
        ┌───────┬───────┼───────┬───────┐
        ▼       ▼       ▼       ▼       ▼
     OkHttp   Darwin   Java   JS/Wasm  CIO
     (Android) (iOS)  (桌面)   (Web)  (纯 Kotlin)
```

- **公共层**（`ktor-client-core`）：`HttpClient`、`HttpRequest`、插件体系，全部跨端可用。
- **引擎层**（各平台依赖）：真正发请求的实现。Android 通常用 OkHttp，iOS 用 Darwin（基于 `NSURLSession`），桌面 JVM 可用 Java 或 OkHttp，JS/Wasm 用浏览器 `fetch`。

> **类比前端**：这就像 axios 是「公共 API」，底层在 Node 走 `http` 模块、浏览器走 `XMLHttpRequest`/`fetch`。Ktor 把这层切换做成了 KMP 的 `expect/actual` 引擎。

## 12.2 引擎选择与依赖配置

各端选哪个引擎，决定了你 `build.gradle.kts` 里要加哪条依赖：

| 平台         | 推荐引擎                | 依赖 artifact                          |
| :----------- | :---------------------- | :------------------------------------- |
| Android      | OkHttp（或 CIO/Darwin） | `ktor-client-okhttp`                   |
| iOS / Native | Darwin                  | `ktor-client-darwin`                   |
| 桌面 JVM     | Java（或 OkHttp/CIO）   | `ktor-client-java` / `ktor-client-okhttp` |
| JS / Wasm    | JS（基于 fetch）         | `ktor-client-js`                       |
| 通用兜底     | CIO（纯 Kotlin 实现）   | `ktor-client-cio`（无原生依赖）         |

`build.gradle.kts` 示例（version catalog 简化）：

```kotlin
// build.gradle.kts
kotlin {
    sourceSets {
        val commonMain by getting {
            dependencies {
                implementation("io.ktor:ktor-client-core:3.0.0")
                implementation("io.ktor:ktor-client-content-negotiation:3.0.0")
                implementation("io.ktor:ktor-serialization-kotlinx-json:3.0.0")
                implementation("io.ktor:ktor-client-logging:3.0.0")
                implementation("io.ktor:ktor-client-auth:3.0.0")
            }
        }
        val androidMain by getting {
            dependencies { implementation("io.ktor:ktor-client-okhttp:3.0.0") }
        }
        val iosMain by getting {
            dependencies { implementation("io.ktor:ktor-client-darwin:3.0.0") }
        }
        val desktopMain by getting {
            dependencies { implementation("io.ktor:ktor-client-okhttp:3.0.0") }
        }
    }
}
```

> **关键**：引擎依赖是**平台专属**的，必须写在对应的 `xxxMain` 源集里；写在 `commonMain` 会编译报错。

## 12.3 创建 HttpClient：engine 与 install 插件

`HttpClient` 是 Ktor 的入口，配置方式是一个高阶 DSL：

```kotlin
import io.ktor.client.*
import io.ktor.client.engine.okhttp.*
import io.ktor.client.plugins.*
import io.ktor.client.plugins.contentnegotiation.*
import io.ktor.client.plugins.logging.*
import io.ktor.client.request.*
import io.ktor.serialization.kotlinx.json.*
import kotlinx.serialization.json.Json

// commonMain 里写公共配置，engine 由各端工厂提供
expect fun httpClientEngine(): HttpClientEngineFactory<*>

fun createApiClient(): HttpClient = HttpClient(httpClientEngine()) {
    // 1. ContentNegotiation：JSON 自动编解码
    install(ContentNegotiation) {
        json(Json {
            ignoreUnknownKeys = true      // 字段对不上不崩
            encodeDefaults = true         // 默认值也序列化
            prettyPrint = false
        })
    }
    // 2. 超时
    install(HttpTimeout) {
        requestTimeoutMillis = 15_000
        connectTimeoutMillis = 10_000
        socketTimeoutMillis = 15_000
    }
    // 3. 日志（DEBUG 时打开）
    install(Logging) {
        level = LogLevel.HEADERS
        logger = Logger.DEFAULT
    }
    // 4. 默认请求：baseUrl、通用头
    install(DefaultRequest) {
        url("https://api.example.com/")
        header("Accept", "application/json")
    }
}
```

`expect/actual` 提供各端引擎工厂：

```kotlin
// commonMain
expect fun httpClientEngine(): HttpClientEngineFactory<*>

// androidMain
actual fun httpClientEngine(): HttpClientEngineFactory<*> = OkHttp

// iosMain
actual fun httpClientEngine(): HttpClientEngineFactory<*> = Darwin

// desktopMain
actual fun httpClientEngine(): HttpClientEngineFactory<*> = OkHttp
```

## 12.4 常用插件一览

Ktor 用「插件」（plugin）机制扩展能力。常用插件：

| 插件                    | 作用                                    |
| :---------------------- | :-------------------------------------- |
| `ContentNegotiation`    | JSON/ProtoBuf 等自动编解码               |
| `Logging`               | 请求/响应日志                            |
| `HttpTimeouts`          | 连接/请求/socket 超时                    |
| `Auth`                  | Bearer / Basic 认证，自动加 `Authorization` 头 |
| `DefaultRequest`        | 给所有请求加默认 baseUrl、header         |
| `HttpCookies`           | 自动管理 Cookie                          |
| `UserAgent`             | 统一 User-Agent                         |
| `ResponseValidator`     | 自定义响应校验（如状态码非 2xx 抛异常）  |
| `HttpCallValidator`     | 全局异常转换                             |

> **类比前端**：插件机制 ≈ axios 的 `interceptors.request.use / response.use`，每个插件在请求/响应链路上插一道处理。

## 12.5 发请求：get / post / `body<T>()`

Ktor 的请求 API 完全是 `suspend` 的，配 `body<T>()` 自动反序列化：

```kotlin
// GET 请求
suspend fun getUser(id: String): User =
    client.get("users/$id").body<User>()

// POST 带 JSON body
suspend fun createUser(req: CreateUserRequest): User =
    client.post("users") {
        contentType(ContentType.Application.Json)
        setBody(req)
    }.body<User>()

// 带查询参数
suspend fun listUsers(page: Int): List<User> =
    client.get("users") {
        url { parameters.append("page", page.toString()) }
    }.body<List<User>>()

// 拿原始响应：需要状态码/头
suspend fun safeDelete(id: String): Boolean {
    val resp = client.delete("users/$id")
    return resp.status.value in 200..299
}
```

- `body<T>()` 会调用 `ContentNegotiation` 插件，自动把 JSON 字符串解码成 `T`。
- `HttpResponse` 给你访问 `status`、`headers`、原始 `bodyAsText()` 的入口。
- 复杂场景（流式上传、大文件下载）可用 `HttpStatement`，避免一次性把响应缓冲进内存。

## 12.6 与 kotlinx.serialization 集成

Ktor 的 JSON 编解码基于 `kotlinx.serialization`。定义数据模型只需 `@Serializable`：

```kotlin
import kotlinx.serialization.*

@Serializable
data class User(
    val id: String,
    val name: String,
    @SerialName("avatar_url") val avatarUrl: String? = null,  // 后端字段名不同
    val age: Int = 0                                          // 可选字段给默认值
)

@Serializable
data class CreateUserRequest(
    val name: String,
    val email: String
)
```

- `@Serializable`：编译器自动生成序列化器，Ktor 的 `ContentNegotiation` 插件会自动找它。
- `@SerialName`：后端字段名和 Kotlin 命名风格不一致时映射。
- 可选字段必须给**默认值**，否则后端不返回该字段会反序列化失败。

> **类比 TS**：`@Serializable data class` ≈ TS 的 `interface` + zod schema 二合一--既定义类型又带运行时校验/编解码。

## 12.7 拦截器与自定义插件

需要全局加 header、打日志、做鉴权时，用拦截器或自定义插件：

```kotlin
// 简单拦截：用 HttpClientPlugin 定义插件
val AuthHeaderPlugin = createClientPlugin("AuthHeader") {
    val token = pluginConfig.getString("token")
    on(Send) { request ->
        request.headers.appendIfAbsent("Authorization", "Bearer $token")
        proceed(request)
    }
}

// 安装
HttpClient(engine) {
    install(AuthHeaderPlugin)
}

// 或用内置 Auth 插件做 Bearer
HttpClient(engine) {
    install(Auth) {
        bearer {
            loadTokens {
                BearerTokens(accessToken = myToken, refreshToken = null)
            }
            refreshTokens { /* 401 时刷新 */ }
        }
    }
}
```

拦截链顺序：请求时按安装顺序「洋葱式」包裹，响应时反向返回。

## 12.8 错误处理：状态码、异常、超时

Ktor 不会自动把非 2xx 状态码抛异常--默认只看 HTTP 层连通。要区分业务错误，需手动处理或装 `HttpCallValidator`：

```kotlin
// 方式 1：手动校验
suspend fun getUserOrThrow(id: String): User {
    val resp = client.get("users/$id")
    if (!resp.status.isSuccess()) {
        throw ApiException(resp.status.value, resp.bodyAsText())
    }
    return resp.body<User>()
}

// 方式 2：全局校验插件
HttpClient(engine) {
    expectSuccess = true   // 非 2xx 自动抛 ResponseException
    install(HttpCallValidator) {
        handleResponseExceptionWithRequest { e, _ ->
            when (e) {
                is ClientRequestException -> throw ApiException(e.response.status.value, "请求错误")
                is ServerResponseException -> throw ApiException(e.response.status.value, "服务器错误")
            }
        }
    }
}

// 调用方：try/catch 包一层
suspend fun loadUser(): Result<User> = runCatching {
    getUserOrThrow("u1")
}.recoverCatching { e ->
    when (e) {
        is SocketTimeoutException -> throw ApiException(-1, "超时")
        is HttpRequestTimeoutException -> throw ApiException(-1, "请求超时")
        is ApiException -> throw e
        else -> throw ApiException(-1, "网络异常")
    }
}
```

异常类型速查：

| 异常                          | 触发场景                       |
| :---------------------------- | :----------------------------- |
| `HttpRequestTimeoutException` | 整体请求超时                   |
| `SocketTimeoutException`      | socket 读写超时                |
| `ConnectTimeoutException`     | 连接建立超时                   |
| `ClientRequestException`      | 4xx（需 `expectSuccess=true`） |
| `ServerResponseException`     | 5xx（需 `expectSuccess=true`） |
| `RedirectResponseException`   | 3xx 异常重定向                 |
| `IOException` 等              | 网络层错误（DNS、断网）        |

## 12.9 完整示例：跨端 ApiClient

```kotlin
// commonMain/Api.kt
@Serializable
data class User(val id: String, val name: String, val email: String? = null)

class ApiException(val code: Int, message: String) : Exception(message)

class ApiClient(private val client: HttpClient) {

    // 配置在 createApiClient() 里完成；这里只写业务请求
    suspend fun getUsers(): List<User> = runCatching {
        client.get("users").body<List<User>>()
    }.getOrElse { e ->
        // 网络层异常 → 统一 ApiException
        throw ApiException(-1, e.message ?: "网络异常")
    }

    suspend fun createUser(name: String, email: String): User =
        client.post("users") {
            contentType(ContentType.Application.Json)
            setBody(mapOf("name" to name, "email" to email))
        }.body<User>()

    suspend fun deleteUser(id: String): Boolean {
        val resp = client.delete("users/$id")
        return resp.status.isSuccess()
    }
}

// commonMain/ClientFactory.kt
expect fun httpClientEngine(): HttpClientEngineFactory<*>

fun createApiClient(tokenProvider: () -> String?): HttpClient =
    HttpClient(httpClientEngine()) {
        install(ContentNegotiation) {
            json(Json { ignoreUnknownKeys = true; encodeDefaults = true })
        }
        install(HttpTimeout) {
            requestTimeoutMillis = 15_000
            connectTimeoutMillis = 10_000
        }
        install(Logging) { level = LogLevel.HEADERS }
        install(DefaultRequest) {
            url("https://api.example.com/")
            header("Accept", "application/json")
            tokenProvider()?.let { header("Authorization", "Bearer $it") }
        }
        expectSuccess = true
    }
```

在 Compose 里调用（结合第 11 章的协程）：

```kotlin
class UserViewModel(private val api: ApiClient) {
    private val _users = MutableStateFlow<List<User>>(emptyList())
    val users: StateFlow<List<User>> = _users.asStateFlow()

    fun load(scope: CoroutineScope) {
        scope.launch {
            try {
                _users.value = api.getUsers()
            } catch (e: ApiException) {
                // 错误状态处理
            }
        }
    }
}
```

## 常见陷阱与最佳实践

- **引擎未加平台依赖**：`commonMain` 引了 `ktor-client-core`，但 `androidMain` 忘了加 `ktor-client-okhttp`，运行时报「找不到引擎」。每端都要补对应引擎 artifact。
- **iOS HTTP 明文被 ATS 拦截**：iOS 默认禁止明文 HTTP（App Transport Security）。开发期连 `http://` 要在 `Info.plist` 配 `NSAppTransportSecurity` → `NSAllowsArbitraryLoads = true`，**上线务必关掉**改回 HTTPS。
- **未处理网络异常导致崩溃**：`get().body<T>()` 在断网/超时会抛异常，UI 层必须 `try/catch` 或 `runCatching`，否则 App 闪退。
- **JSON 字段不匹配**：后端字段命名风格不一致（`avatar_url` vs `avatarUrl`）用 `@SerialName` 映射；可空/可选字段必须给默认值，否则缺字段直接崩。
- **`expectSuccess` 默认 false**：4xx/5xx 不会自动抛异常，你以为 `body<T>()` 拿到的是数据，其实是错误页面被反序列化失败。要么 `expectSuccess = true`，要么手动检查 `status`。
- **超时未配置**：默认无超时，弱网下请求挂死。务必装 `HttpTimeout` 设三档超时。
- **在主线程发请求**：`suspend` 函数要在协程里调，配 `Dispatchers.IO`（Ktor 默认会切，但拦截器里别做重活）。Compose 里用 `rememberCoroutineScope()` 或 `LaunchedEffect`。
- **`HttpClient` 反复创建**：每个请求 `new` 一个 client 会浪费连接池。client 应单例化（Koin 容器里放一个，见第 14 章）。
- **`ContentNegotiation` 装了但 JSON 模块没配**：装插件时必须 `json(Json { ... })` 传入 `Json` 实例，否则 `body<T>()` 找不到序列化器。

## 速查表

```
概念                   一句话
──────────────────────────────────────────────────────────────
HttpClient             Ktor 入口，配置 engine + 插件
engine                 平台引擎（OkHttp/Darwin/Java/JS/CIO）
ContentNegotiation     JSON 自动编解码插件
HttpTimeouts           连接/请求/socket 三档超时
Auth                   Bearer/Basic 认证插件
DefaultRequest         全局默认 baseUrl、header
expectSuccess=true     非 2xx 自动抛 ResponseException
client.get(url)        GET 请求，返回 HttpResponse
body<T>()              反序列化响应体为 T
setBody(obj)           序列化对象为请求体
@Serializable          kotlinx.serialization 标注
@SerialName            后端字段名映射
ClientRequestException 4xx 异常
ServerResponseException 5xx 异常
HttpRequestTimeoutException 请求超时
runCatching            包一层 Result，类比 try/catch 返回
```

## 小结

- Ktor Client 是「公共 API + 平台引擎 + 插件」三层结构，业务代码写一份跨全端。
- 引擎按平台选：Android/桌面用 OkHttp，iOS 用 Darwin，JS/Wasm 用 JS；依赖必须加在对应源集。
- 常用插件 `ContentNegotiation`/`HttpTimeout`/`Logging`/`Auth`/`DefaultRequest` 覆盖 90% 场景。
- 请求 API 全 `suspend`：`client.get/post(url).body<T>()`，配 `@Serializable` 自动编解码。
- 错误处理三件套：装 `HttpTimeout` 防挂死、设 `expectSuccess` 区分 HTTP 错误、`runCatching` 兜底网络异常。
- 字段映射用 `@SerialName`，可选字段给默认值，避免后端缺字段导致崩溃。

下一章我们把数据存到本地，讲 SQLDelight、Room KMP、kotlinx.serialization 和 DataStore--[本地存储与序列化](13-本地存储与序列化.md)。
