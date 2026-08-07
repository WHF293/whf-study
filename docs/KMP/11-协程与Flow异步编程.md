# 第 11 章：协程与 Flow 异步编程

## 本章概述

> 异步是跨端 App 的命脉--网络、数据库、文件 IO 都不能堵主线程。Kotlin 用协程（coroutine）和 Flow 把异步写成「看起来像同步」的样子，并且完全跨平台。本章把协程和 Flow 与 JS 的 `async/await`、RxJS 的 Observable 对齐着讲，让你快速建立映射。

KMP 里这套异步体系由 `kotlinx.coroutines` 提供，是 `commonMain` 共享代码的标配。理解了 `suspend`、`CoroutineScope`、`Flow`、`StateFlow`，第 12 章的 Ktor 网络层和第 13 章的存储层才能写得自然。

## 11.1 协程是什么：挂起不阻塞线程

协程是一种**轻量级并发原语**。它的核心动作是 `suspend`（挂起）：遇到耗时操作时，协程把当前栈帧保存下来、让出线程，等结果回来再恢复执行。线程没被阻塞，可以继续干别的活。

> **类比 JS/TS**：Kotlin 的 `suspend fun` ≈ TS 的 `async function`，调用 `suspend` 函数 ≈ `await` 一个 Promise。但 Kotlin 协程不依赖 Promise 对象，编译器把 `suspend` 函数翻译成**状态机**，每个挂起点是一个状态分支。

```kotlin
// suspend 函数：类比 async function
suspend fun fetchUser(id: String): User {
    // delay ≈ await new Promise(r => setTimeout(r, 1000))
    delay(1000)
    return User(id, "蜜璃")
}

// 调用方也必须是 suspend 或协程内
suspend fun greet(id: String) {
    val user = fetchUser(id)   // 看起来像同步，实则挂起不阻塞
    println("你好，${user.name}")
}
```

关键点：

- `suspend` 函数**只能**在协程里或其他 `suspend` 函数里调用，就像 `await` 只能在 `async` 函数里。
- 挂起时不阻塞线程，协程把线程让出去给别的协程用。
- 一个线程上可以同时跑成千上万个协程，远比线程廉价。

## 11.2 CoroutineScope：结构化并发的根

每个协程都必须跑在某个 `CoroutineScope` 里。Scope 决定了协程的**生命周期**：scope 取消时，里面所有协程一起取消。这就是 Kotlin 的**结构化并发**--没有「孤儿协程」。

```kotlin
// 构造一个 Scope，指定调度器
val scope = CoroutineScope(Dispatchers.Default)

scope.launch {
    // 这个协程属于 scope
    delay(500)
    println("完成")
}

// 取消 scope，里面的协程全部取消
scope.cancel()
```

结构化并发的两条铁律：

- **父取消则子取消**：父协程取消，所有子协程递归取消。
- **子异常可传父**：子协程未捕获的异常会传播到父，可能取消整个链（默认行为，可用 `SupervisorJob` 改写）。

> **类比前端**：Scope 像一个 React 组件树的生命周期根。组件卸载时（scope cancel），里面的副作用（协程）全部清理；不会留下「游离的 setTimeout」。

## 11.3 构建器：launch / async / withContext

三个最常用的协程构建器：

| 构建器         | 返回值           | 用途                         | JS 类比                          |
| :------------- | :--------------- | :--------------------------- | :------------------------------- |
| `launch`       | `Job`            | fire-and-forget，启动并发任务 | 不 `await` 的 Promise            |
| `async`        | `Deferred<T>`    | 并发执行并取结果，配 `await`  | `new Promise` + `await`          |
| `withContext`  | 直接返回 T        | 切换调度器（同步语义）        | 无直接对应，类似 `await` 后切上下文|

```kotlin
suspend fun loadAll(): Pair<User, List<Order>> = coroutineScope {
    // async 并发拉两份数据，await 汇总
    val userDeferred = async { fetchUser("u1") }
    val ordersDeferred = async { fetchOrders("u1") }
    // 两个并发执行，等最慢的那个
    userDeferred.await() to ordersDeferred.await()
}

// withContext 切调度器
suspend fun saveToDisk(data: ByteArray) {
    // 切到 IO 线程做磁盘操作，完成后自动切回原调度器
    withContext(Dispatchers.IO) {
        writeFile(data)
    }
}
```

- `coroutineScope { }` 是个 `suspend` 函数，会等内部所有子协程完成；适合在 `suspend` 函数里开并发。
- `async` 不 `await` 不会触发执行错误，但异常会被吞到 `await` 时才抛（默认）。
- `launch` 适合「触发后不管」的副作用（埋点、刷新 UI）。

## 11.4 调度器 Dispatchers：协程跑在哪个线程

调度器决定协程在哪些线程上调度。KMP 提供三个标准调度器：

| Dispatcher       | 用途                  | 多平台支持说明                          |
| :--------------- | :-------------------- | :-------------------------------------- |
| `Dispatchers.Main` | UI 线程              | 各端通过 `expect/actual` 提供（见下）   |
| `Dispatchers.IO`   | 网络、文件、数据库 IO | 内部用共享线程池                        |
| `Dispatchers.Default` | CPU 密集（计算、排序） | 后台线程池，线程数 ≈ CPU 核数          |

> **多平台关键**：`Main` 调度器依赖各端 UI 线程入口，需要按平台引入依赖并 `expect/actual` 提供。Android 引入 `kotlinx-coroutines-android`，iOS/桌面引入 `kotlinx-coroutines-swing`/`Dispatchers.Main` 由各端模块适配。

```kotlin
// commonMain：声明一个切回主线程的辅助
suspend fun <T> onMain(block: suspend CoroutineScope.() -> T) =
    withContext(Dispatchers.Main, block)

// gradle 依赖（version catalog 简化）
// commonMain: implementation("org.jetbrains.kotlinx:kotlinx-coroutines-core:1.8+")
// androidMain: implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8+")
```

## 11.5 runBlocking 与 runTest：入口与测试

普通代码里很少直接用 `runBlocking`，但它在**入口点**（main 函数）和**测试**里有用。

```kotlin
// 桌面 JVM 入口：阻塞主线程跑协程
fun main() = runBlocking {
    fetchUser("u1")
}

// 测试：用 runTest 自动推进虚拟时间，跳过 delay
class UserRepoTest {
    @Test
    fun fetchesUser() = runTest {
        val user = fetchUser("u1")
        assertEquals("蜜璃", user.name)
    }
}
```

- `runBlocking`：**真阻塞**当前线程，等协程结束。生产代码慎用，主要在 `main` 入口或测试桥接。
- `runTest`：测试专用，跳过 `delay` 等虚拟时间，让测试瞬间完成。需要 `kotlinx-coroutines-test`。

## 11.6 Flow：冷流，RxJS Observable 的表亲

`Flow<T>` 是**冷流**--一段「能多次产出值」的异步序列。冷就冷在：**只有调用 `collect` 时才真正执行**，每次 `collect` 都重新跑一遍。

> **类比 RxJS**：`Flow` ≈ `Observable`。`flow { emit(x) }` ≈ `new Observable(sub => sub.next(x))`，`collect` ≈ `subscribe`。和 Observable 一样是**冷**的：没订阅者就不执行；多个订阅者各自独立执行。

```kotlin
// 构造一个 Flow
fun countdown(from: Int): Flow<Int> = flow {
    var n = from
    while (n >= 0) {
        emit(n)                  // 类比 observer.next(n)
        delay(1000)
        n--
    }
}

// 收集
suspend fun main() = runBlocking {
    countdown(3).collect { value ->
        println(value)           // 3, 2, 1, 0（每秒一个）
    }
}
```

构造 Flow 的几种方式：

| 方式                   | 写法                                  | 用途               |
| :--------------------- | :------------------------------------ | :----------------- |
| `flow { emit(...) }`   | 手写产值得                             | 任意逻辑，可 suspend |
| `flowOf(a, b, c)`      | 固定值                                 | 测试、常量          |
| `listOf(1,2,3).asFlow()` | 集合转流                              | 串行遍历           |
| `channelFlow { send() }` | 可并发发送                            | 需要从别的协程发值  |

## 11.7 Flow 操作符：map / filter / flatMapLatest / combine / zip / debounce

和 RxJS 一样，Flow 支持丰富的操作符链：

```kotlin
fun searchFlow(query: Flow<String>): Flow<List<Item>> = query
    .debounce(300)                          // 防抖 300ms，类比 RxJS debounceTime
    .filter { it.isNotBlank() }             // 过滤空串
    .mapLatest { queryApi(it) }             // 类似 switchMap：新值来取消旧的
    .catch { e -> emit(emptyList()) }       // 捕获异常，类比 catchError
    .flowOn(Dispatchers.IO)                 // 上游切到 IO 调度器

// 组合两个流：combine ≈ combineLatest，zip ≈ zip
val combined = combine(flowA, flowB) { a, b -> a + b }
val zipped = flowA.zip(flowB) { a, b -> Pair(a, b) }
```

常用操作符对照：

| Kotlin Flow         | RxJS 等价          | 作用                          |
| :------------------ | :----------------- | :---------------------------- |
| `map`               | `map`              | 转换每个值                     |
| `filter`            | `filter`           | 过滤                           |
| `flatMapLatest` / `mapLatest` | `switchMap`  | 新值来取消上一个               |
| `flatMapMerge`      | `mergeMap`         | 并发收集                       |
| `flatMapConcat`     | `concatMap`        | 顺序收集                       |
| `combine`           | `combineLatest`    | 任一流来值时合并最新           |
| `zip`               | `zip`              | 一一对应合并                   |
| `debounce`          | `debounceTime`     | 防抖                           |
| `distinctUntilChanged` | `distinctUntilChanged` | 去重连续重复值             |
| `catch`             | `catchError`       | 捕获上游异常                   |
| `flowOn`            | `subscribeOn`      | 切换上游调度器                 |

## 11.8 StateFlow 与 SharedFlow：热流

冷流每次 `collect` 都重新执行；但 UI 状态需要「一个值，多个订阅者共享」--这就是**热流**。

| 特性        | `Flow`        | `StateFlow`              | `SharedFlow`            |
| :---------- | :------------ | :----------------------- | :---------------------- |
| 冷/热       | 冷            | 热                       | 热                      |
| 持有状态值  | 否            | 是（必须有初始值）        | 否                      |
| 重放        | 无            | 最新一个                 | 可配置 `replay`          |
| 新订阅者收到| 重新执行      | 当前最新值               | `replay` 个历史值        |
| 典型场景    | 一次性事件、IO | UI 状态                  | 一次性事件、广播         |

```kotlin
// StateFlow：UI 状态持有。类比 React 的 useReducer / useState + 订阅
class CounterViewModel {
    // 初始值 0
    private val _count = MutableStateFlow(0)
    val count: StateFlow<Int> = _count.asStateFlow()  // 暴露只读

    fun inc() { _count.value++ }
    fun reset() { _count.value = 0 }
}

// SharedFlow：事件总线（无初始值，replay=0 表示新订阅者收不到历史）
private val _events = MutableSharedFlow<String>(extraBufferCapacity = 16)
val events: SharedFlow<String> = _events.asSharedFlow()

suspend fun emitEvent(msg: String) = _events.emit(msg)
```

> 选择口诀：**状态用 StateFlow，事件用 SharedFlow**。一次性导航事件（如「跳转登录页」）用 SharedFlow，避免旋转屏幕时 StateFlow 重放导致重复跳转。

## 11.9 在 Compose 中收集：collectAsState

Flow 是 Kotlin 的，Compose 需要把它转成 `State<T>` 才能触发重组。

```kotlin
@Composable
fun CounterScreen(viewModel: CounterViewModel) {
    // collectAsState ≈ 订阅 observable 到 state，类比 React 用 hook 订阅 store
    val count by viewModel.count.collectAsState()

    Column {
        Text("点击 $count 次")
        Button(onClick = { viewModel.inc() }) { Text("加一") }
    }
}
```

关键约束：**`collectAsState` 必须在受 `remember` 管理的协程作用域里收集**。Compose 提供了 `LaunchedEffect` / `rememberCoroutineScope`：

```kotlin
@Composable
fun EventListener(viewModel: MyViewModel) {
    // LaunchedEffect：进入组合时启动协程，离开组合时取消
    LaunchedEffect(Unit) {
        // 事件流用 collect 监听
        viewModel.events.collect { msg ->
            println("收到事件：$msg")
        }
    }
}

@Composable
fun Toolbar(viewModel: MyViewModel) {
    // 想在事件回调里启动协程，用 rememberCoroutineScope
    val scope = rememberCoroutineScope()
    Button(onClick = {
        scope.launch { viewModel.refresh() }   // 受 Composable 生命周期管
    }) { Text("刷新") }
}
```

> **注意**：在 Composable 里直接 `viewModel.flow.collect { }` 是错误--它没有协程作用域，且每次重组都会重新订阅。务必用 `collectAsState`（取值）或 `LaunchedEffect { collect }`（消费事件）。

## 11.10 完整示例：StateFlow + collectAsState 的倒计时

```kotlin
// commonMain: 一个倒计时 ViewModel
class TimerViewModel {
    private val _remaining = MutableStateFlow(10)
    val remaining: StateFlow<Int> = _remaining.asStateFlow()

    fun start(scope: CoroutineScope) {
        scope.launch {
            while (_remaining.value > 0) {
                delay(1000)
                _remaining.value--
            }
        }
    }
}

// commonMain: Compose UI
@Composable
fun TimerScreen(viewModel: TimerViewModel) {
    val seconds by viewModel.remaining.collectAsState()
    val scope = rememberCoroutineScope()

    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Text(
            if (seconds > 0) "剩余 $seconds 秒" else "时间到！",
            fontSize = 32.sp
        )
        Button(onClick = { viewModel.start(scope) }) {
            Text("开始倒计时")
        }
    }
}
```

## 常见陷阱与最佳实践

- **协程未限定作用域导致泄漏**：永远别用 `GlobalScope`（除非写脚本）。生产代码里用 `rememberCoroutineScope()`、`viewModelScope` 或自建 `CoroutineScope`，确保生命周期可控。
- **Flow 冷热混淆**：`Flow` 是冷流，不 `collect` 不执行；想「先发后收」或「多订阅者共享」用 `StateFlow`/`SharedFlow`。
- **在 Main 线程做 IO**：网络、数据库、磁盘读写要切 `Dispatchers.IO`，否则卡 UI。
- **未切 Dispatcher 跨端崩**：iOS/桌面默认没有 `Dispatchers.Main`，必须引入对应平台依赖，否则 `withContext(Dispatchers.Main)` 直接抛异常。
- **`collect` 写在 Composable 顶层**：直接 `flow.collect { }` 在 `@Composable` 函数体会无限重组或编译错误。用 `collectAsState` 取值，用 `LaunchedEffect` 消费事件流。
- **`StateFlow` 当事件流用**：状态适合 `StateFlow`，一次性事件（导航、Toast）用 `SharedFlow`，否则旋转/重组会重放。
- **`async` 不 `await`**：异常被吞到 `await` 时才抛，调试困难。如果只是 fire-and-forget 用 `launch`。
- **协程取消不响应**：长时间运行的协程要定期 `ensureActive()` 或用 `yield()`，否则取消信号收不到。
- **`runBlocking` 写在 UI 线程**：阻塞主线程导致 ANR/卡顿，只在 `main()` 入口或测试用。

## 速查表

```
概念              一句话
──────────────────────────────────────────────────────────────
suspend fun       挂起函数，类比 async function
CoroutineScope    协程作用域，决定生命周期，结构化并发根
launch            fire-and-forget，返回 Job
async/await       并发取结果，类比 new Promise + await
withContext       切调度器，同步语义返回
Dispatchers.Main  UI 线程（需各端 expect/actual 适配）
Dispatchers.IO    网络/文件 IO 共享线程池
Dispatchers.Default CPU 密集计算
runBlocking       阻塞当前线程，入口/桥接用
runTest           测试专用，虚拟时间跳过 delay
Flow              冷流，类比 RxJS Observable
emit / collect    类比 observer.next / subscribe
flowOn            切上游调度器（类比 subscribeOn）
StateFlow         热流，持有状态值，UI 状态用
SharedFlow        热流，事件广播，一次性事件用
collectAsState    Compose 中收集 Flow 为 State
LaunchedEffect    进入组合启动协程，离开自动取消
```

## 小结

- 协程用 `suspend` 实现「像同步的异步」，编译器把它转成状态机，挂起不阻塞线程。
- `CoroutineScope` 是结构化并发的根：父取消子取消，子异常传父，杜绝游离协程。
- 三大构建器各司其职：`launch` 触发不管、`async/await` 并发取值、`withContext` 切调度器。
- `Flow` 是冷流，类比 RxJS Observable，操作符链 `map/filter/flatMapLatest/combine/zip/debounce` 几乎一一对应。
- `StateFlow` 持状态、`SharedFlow` 发事件，是 UI 与逻辑层搭桥的标配。
- 在 Compose 里收集 Flow：`collectAsState` 取值触发重组，`LaunchedEffect` 消费一次性事件。

下一章我们把协程用起来，封装一个跨端的 Ktor 网络客户端--[网络请求 Ktor](12-网络请求Ktor.md)。
