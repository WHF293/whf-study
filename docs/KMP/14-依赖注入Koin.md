# 第 14 章：依赖注入 Koin

## 本章概述

> 跨端项目里，Repository、ViewModel、网络客户端、平台服务各种依赖互相缠绕，如果全靠手动 new + 构造传参，代码很快会拧成麻花。本章介绍 KMP 生态最主流的 DI 框架——Koin，看它如何用一套纯 Kotlin DSL 在所有平台统一管理依赖。

Koin 没有反射、没有代码生成，只靠一组 `module { single { } factory { } }` DSL 描述依赖图，运行时按需解析。它天然支持 KMP，在 `commonMain` 写一份模块定义，iOS/Android/桌面都能用。如果你写过 React 的 Context 或前端 IoC 容器，Koin 的思路其实并不陌生——区别在于它更接近一个「全局容器 + 声明式获取」的组合。

## 14.1 为什么需要 DI

假设有个简单的跨端 App：Repository 依赖 HttpClient，ViewModel 依赖 Repository，Composable 依赖 ViewModel。不依赖任何 DI 框架时，代码会是这样：

```kotlin
// 不用 DI：手动构造，层层传递
@Composable
fun HomeScreen() {
    val client = HttpClient()
    val repo = RepositoryImpl(client)
    val vm = HomeViewModel(repo)
    // ...
}
```

问题：
- 每次进 `HomeScreen` 都新建一整套依赖，HttpClient 这种重对象不该反复创建。
- 依赖关系变化（Repository 加一个参数）时，所有调用点都要改。
- 跨端时平台特定实现（如 iOS 的 `UIDevice` 服务）无法统一注入。

> **类比 React**：`HomeScreen` 像在组件里直接 `new` 一个 service，而不是从 Context 拿。组件复用性差，且没法 mock 做测试。

DI 框架解决的就是：**把「依赖如何构造」和「依赖在哪里使用」分开**。容器知道怎么造，使用方只管要。

## 14.2 Koin 是什么

Koin 是一个**纯 Kotlin 的轻量 DI 框架**，特点：

| 特性            | Koin                              | 对比 Dagger/Hilt            |
| :-------------- | :-------------------------------- | :-------------------------- |
| 实现方式        | 运行时 DSL 注册 + 解析            | 编译期代码生成              |
| 反射            | 无（基于 lambda 工厂）            | 无                          |
| 代码生成        | 无                                | 有（KAPT/KSP）              |
| 配置复杂度      | 低，一个 `module { }` 搞定        | 高，需要 `@Module` `@Inject` |
| KMP 支持        | 原生支持                          | 不支持（Dagger 仅 Android/JVM）|
| 启动开销        | 极低                              | 编译期完成，运行时几乎为零  |

> 一句话：**Koin 用运行时解析换来了零代码生成和 KMP 全平台支持**，这是它在 KMP 生态站稳脚跟的根本原因。

```kotlin
// build.gradle.kts（version catalog 引用）
// commonMain 依赖
dependencies {
    implementation(libs.koin.core)                // Koin 核心
    implementation(libs.koin.compose)             // Compose 集成
    implementation(libs.koin.compose.viewmodel)   // ViewModel 集成
}
```

`libs.versions.toml` 片段：

```toml
[versions]
koin = "4.0.0"

[libraries]
koin-core = { module = "io.insert-koin:koin-core", version.ref = "koin" }
koin-compose = { module = "io.insert-koin:koin-compose", version.ref = "koin" }
koin-compose-viewmodel = { module = "io.insert-koin:koin-compose-viewmodel", version.ref = "koin" }
```

## 14.3 模块：声明依赖图

Koin 用 `module { }` 描述依赖图，每个 `single { }` 或 `factory { }` 是一个「定义」。

```kotlin
// commonMain - AppModule.kt
import org.koin.dsl.module
import org.koin.core.module.dsl.viewModel

val appModule = module {
    // single：单例，整个容器只造一次
    single<HttpClient> { createHttpClient() }
    single<Repository> { RepositoryImpl(get()) }

    // factory：每次 get() 都造新对象
    factory { GetUsersUseCase(get()) }     // get() 自动按类型解析 Repository

    // viewModel：专属 ViewModel 作用域（由 Compose/Koin 管理生命周期）
    viewModel { HomeViewModel(get()) }     // 注入 Repository
}
```

要点：
- `single { }`：单例，容器首次解析时构造并缓存，后续都拿同一个。
- `factory { }`：每次解析都新建，适合无状态的轻对象（UseCase、Mapper）。
- `get()`：在 lambda 内部递归解析其他依赖，**类型由函数签名推断**。
- `viewModel { }`：声明 ViewModel，Koin 用专门的 ViewModel 作用域管理生命周期。

> **类比 JS 前端容器**：`single` 像 `singleton` scope，`factory` 像 `transient` scope，`module` 像注册表。

### 显式类型 vs 推断

推荐用显式类型参数（面向接口编程）：

```kotlin
// 推荐：绑定到接口
single<Repository> { RepositoryImpl(get()) }

// 不推荐：绑定到实现
single { RepositoryImpl(get()) }   // 后续 get() 也只能拿到 RepositoryImpl
```

## 14.4 启动与解析

### startKoin 启动容器

在应用入口调用 `startKoin { }`，注册所有模块：

```kotlin
// commonMain
fun initKoin(extra: List<Module> = emptyList()) = startKoin {
    modules(appModule, platformModule(), *extra.toTypedArray())
}
```

`startKoin` 全局启动一个 `Koin` 容器，之后任何地方都能用 `GlobalContext` 拿到。

### by inject() 懒加载 vs get() 直接拿

```kotlin
import org.koin.core.context.GlobalContext

class SomeService {
    // 懒加载：第一次访问时才解析
    private val repo: Repository by inject()

    // 直接拿：调用时立即解析
    fun doSomething() {
        val useCase = get<GetUsersUseCase>()
        // ...
    }
}
```

- `by inject()`：委托属性，**懒加载**，适合类成员。
- `get()`：同步直接解析，适合方法内一次取用。
- 两者都是 Koin 扩展函数，需要 `GlobalContext` 已启动。

> **类比 React**：`inject()` 像在组件里用 `useContext` 取值（组件挂载时拿一次），`get()` 像在某个 handler 里临时取值（React 不允许在 handler 里调 hooks，Koin 这里更灵活）。

### 日志与配置

`startKoin` 还支持日志、属性文件等可选项，便于调试：

```kotlin
startKoin {
    // 打印依赖解析日志（开发期打开，生产关掉）
    printLogger(Level.DEBUG)
    // Koin 4.x 也可用 koinLogger()
    koinLogger()

    // 加载属性文件（可选）
    fileProperties("/koin.properties")

    modules(appModule, platformModule())
}
```

`Level.DEBUG` 会在解析每个依赖时打印日志，定位 `NoBeanDefFoundException` 时极为有用；生产环境改成 `Level.INFO` 或 `Level.NONE`。

## 14.5 多平台初始化：各平台各管一段

`startKoin` 在 KMP 里需要各平台在合适时机触发，平台特定依赖通过 `expect/actual` 的 `platformModule()` 提供。

### commonMain：声明 expect

```kotlin
// expect 平台模块
expect fun platformModule(): Module

// 公共启动函数
fun initKoin(config: KoinAppDeclaration? = null) = startKoin {
    config?.invoke(this)
    modules(appModule, platformModule())
}
```

### androidMain：Application 里启动

```kotlin
import org.koin.android.ext.koin.androidContext

actual fun platformModule() = module {
    single<PlatformService> { AndroidPlatformService(androidContext()) }
    // androidContext() 是 koin-android 提供的，需要先 androidContext(this@App)
}

class App : Application() {
    override fun onCreate() {
        super.onCreate()
        startKoin {
            androidContext(this@App)         // 注入 Android Context
            modules(appModule, platformModule())
        }
    }
}
```

### iosMain：ComposeUIViewController 启动

iOS 端没有 Application 类，通常在根 Compose 入口用 `KoinApplication`（Compose API）启动，避免依赖全局容器：

```kotlin
actual fun platformModule() = module {
    single<PlatformService> { IOSPlatformService() }
}

// MainViewController.kt
fun MainViewController() = ComposeUIViewController {
    KoinApplication(application = {
        modules(appModule, platformModule())
    }) {
        App()   // Compose 根组件
    }
}
```

> **注意**：`KoinApplication` 是 Compose 作用域的启动器，容器生命周期跟随 Compose 树；Android 因为有 `Application` 单例，更适合全局 `startKoin`。两种方式混用时确保只启动一次。

### desktopMain / wasmJsMain

桌面和 Web 同样在入口处启动：

```kotlin
// desktopMain - main.kt
fun main() = application {
    startKoin { modules(appModule, platformModule()) }
    Window(...) { App() }
}
```

## 14.6 ViewModel 注入

Koin 4.x 把 ViewModel DSL 移到 `org.koin.core.module.dsl.viewModel`，在 `commonMain` 直接可用，无需 Android 专属依赖。

### 声明

```kotlin
import org.koin.core.module.dsl.viewModel

val appModule = module {
    single<Repository> { RepositoryImpl(get()) }
    viewModel { HomeViewModel(get()) }   // 注入 Repository
}
```

### 在 Compose 里获取

```kotlin
import org.koin.compose.viewmodel.koinViewModel

@Composable
fun HomeScreen() {
    // koinViewModel 自动按 ViewModel 作用域管理生命周期
    val vm: HomeViewModel = koinViewModel()
    val state by vm.state.collectAsState()
    // ...
}
```

> **类比 React**：`koinViewModel()` 像 `useContext(ViewModelContext)` + 自动记忆，ViewModel 跟当前 Compose 调用点绑定，离开 Composition 自动释放。

`koinViewModel` 内部会按调用点的 `ViewModelStoreOwner`（Android）或 Compose 调用栈（iOS/桌面）绑定生命周期，无需手动 `dispose`。

### 带参数的 ViewModel

有时 ViewModel 需要运行时参数（如点击进入详情页时传 `itemId`），用 `parametersOf` 传入：

```kotlin
val appModule = module {
    viewModel { params -> DetailViewModel(itemId = params.get(), repo = get()) }
}

@Composable
fun DetailScreen(itemId: String) {
    val vm: DetailViewModel = koinViewModel { parametersOf(itemId) }
    // ...
}
```

- 模块声明侧用 `params ->` 接收 `ParameterList`，按 `get<T>()` 取出。
- Compose 侧 `koinViewModel { parametersOf(...) }` 传参。
- 参数变化时不会重建 ViewModel（ViewModel 生命周期比 Composable 长），需要靠参数初始化的逻辑要在 `init` 里完成；运行时变化的状态用 `SavedStateHandle` 或普通状态管理。

## 14.7 Scope：限定作用域

`single` 是全局单例，`factory` 是无状态短命对象，但有些依赖需要「在某段业务内是单例，结束就释放」——这就是 `scope`。

```kotlin
val appModule = module {
    // 声明一个 scope
    scope<UserSession> {
        // scoped：在同一个 UserSession scope 内单例，scope 关闭即释放
        scoped { UserPrefs(get()) }
        scoped { SessionApi(get()) }
    }
}

// 使用
val scope = koin.getOrCreateScope<UserSession>("session-id")
val prefs = scope.get<UserPrefs>()
// ...
scope.close()   // 关闭后所有 scoped 依赖一起释放
```

使用场景：登录会话、详情页流程、向导式多步操作。Scope 关闭时其内 `scoped` 对象一起释放，避免长生命周期容器持有短期对象。

> **类比 React**：Scope 像一个 `Context.Provider` 限定的子树，子树卸载时其内的状态也被回收。Koin 的 scope 是手动的、跨组件的版本。

## 14.8 与前端容器/Context 的类比

| 概念          | Koin                                  | 前端类比                           |
| :------------ | :------------------------------------ | :--------------------------------- |
| 容器          | Koin 全局容器                         | 全局 store / Redux Store           |
| 模块定义      | `module { single { } }`               | store 注册 reducer / provider      |
| 注入          | `by inject()` / `get()`               | `useContext` / `useStore`          |
| 单例          | `single`                              | app-level 单例                     |
| 多实例        | `factory`                             | 每次 `new`                         |
| 作用域        | `scope { scoped { } }`                | `Context.Provider` 子树            |
| ViewModel     | `viewModel { }` + `koinViewModel()`   | 自定义 hook + 自动 cleanup         |

关键差别：
- React 的 Context 沿**组件树**注入，组件层级决定能拿什么。Koin 是**全局容器 + 声明式获取**，任何能访问 GlobalContext 的地方都能取。
- Koin 更像一个**全局 DI 容器**（类似 Angular 的 Injector），而非组件树注入。
- 测试时，Koin 通过 `koinTest` / `checkModules` 验证依赖图完整性，前端通常靠 mock 整个 Context。

## 常见陷阱与最佳实践

- **模块未注册导致 `NoBeanDefFoundException`**：某个依赖没在 `modules(...)` 里列出，或 `get()` 时类型不匹配。启动前用 `koinApplication { ... }.checkModules()` 做完整性检查。
- **循环依赖**：A 构造需要 B，B 构造需要 A，Koin 无法解析。重构为延迟依赖（`Lazy` 注入）或拆分中间层。
- **平台模块漏加**：`startKoin { modules(appModule) }` 忘了加 `platformModule()`，运行时解析平台服务才崩。建议在公共入口统一注册。
- **初始化时机晚于 UI 渲染**：`koinViewModel()` / `get()` 在容器启动前调用会抛异常。Android 必须在 `Application.onCreate` 里 `startKoin`；iOS 在 `ComposeUIViewController` 内用 `KoinApplication`。
- **`single` 持有短生命周期对象**：把 Activity/Composable 引用塞进 `single`，会导致内存泄漏。短生命周期依赖用 `factory` 或 `scope`。
- **过度注入**：把纯函数工具类也注册成 Koin 定义，徒增复杂度。无状态、无依赖的工具类直接用 `object` 或顶层函数即可。
- **测试时忘了 mock 容器**：单测里如果起 Koin 容器，要么用 `koinTest` 模块替换生产依赖，要么直接构造被测对象传入 mock。

## 速查表

```
概念                一句话
──────────────────────────────────────────────────────────────────
Koin                纯 Kotlin DSL 轻量 DI 框架，无反射无代码生成
module { }          声明一组依赖定义
single { }          单例，容器只造一次
factory { }         每次解析都新建
viewModel { }       声明 ViewModel（由 Koin 管理生命周期）
scope { scoped {} } 限定作用域的单例，scope 关闭即释放
startKoin { }       全局启动容器，注册模块
by inject()         懒加载委托，首次访问时解析
get<T>()            直接同步解析
koinViewModel()     Compose 中获取 ViewModel
KoinApplication     Compose 作用域启动容器（非 Android）
platformModule()    expect/actual 提供的平台特定依赖模块
```

## 小结

- Koin 是 KMP 生态主流 DI 框架，纯 Kotlin DSL、无反射、无代码生成，全平台共享一份模块定义。
- `single` / `factory` / `scoped` / `viewModel` 四种作用域覆盖从单例到 ViewModel 的各种依赖生命周期。
- 多平台初始化要「各平台各管一段」：`commonMain` 声明 `expect platformModule()`，Android 在 `Application` 用 `startKoin`，iOS/桌面在 Compose 入口用 `KoinApplication`。
- ViewModel 通过 `viewModel { }` 声明，在 Compose 里用 `koinViewModel()` 获取，生命周期自动跟随调用点。
- 与前端 Context 比，Koin 更像全局 DI 容器（类比 Angular Injector），而非组件树注入。

下一章我们离开纯 Kotlin 领地，看看 KMP 如何与各平台原生代码互操作——[平台特定代码与互操作](15-平台特定代码与互操作.md)。
