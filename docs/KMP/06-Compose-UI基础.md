# 第 6 章：Compose UI 基础

## 本章概述

> 跨端逻辑层有了 `expect/actual`，现在轮到 UI。Compose Multiplatform 的 UI 范式和 React 函数组件几乎同构：`@Composable` 是函数组件，`remember` 是 `useState`，状态变了就「重组」。本章用 React 视角把 Compose 的核心心智模型一次讲透。

如果你写过 React Hooks，这一章会非常顺--几乎所有概念都能一一对应。理解了状态、重组、副作用三件套，你就拿到了写 Compose UI 的入场券。

## 6.1 @Composable：函数即组件

`@Composable` 注解标记一个**可组合函数**，它描述 UI 长什么样，但不返回 UI 实例。

```kotlin
@Composable
fun Greeting(name: String) {
    Text("Hello, $name!")
}
```

对应 React：

```jsx
// React 等价
function Greeting({ name }) {
    return <Text>Hello, {name}!</Text>;
}
```

关键点：

- `@Composable` 函数**没有返回值**（返回 `Unit`），它通过「调用」其他 `@Composable`（如 `Text`、`Column`）来描述结构，而不是构造返回树。
- 参数是**输入**（props），函数体是**渲染逻辑**，和函数组件同构。
- 可以在任意 `@Composable` 里调用其他 `@Composable`，就像函数组件里嵌函数组件。
- `@Composable` 函数**首字母大写**是约定（和 React 一样），便于和普通函数区分。

> 类比：`@Composable` ≈ React 函数组件，`Text`/`Column` ≈ 内置组件（`div`/`span`），函数体 ≈ JSX 描述。

## 6.2 remember：在重组间记住值

Compose 每次重组会**重新调用**整个 `@Composable` 函数，函数体里的局部变量会被重新初始化。要跨重组保留值，用 `remember`：

```kotlin
@Composable
fun Counter() {
    // remember 在首次组合时执行块，后续重组返回缓存值（≈ useRef / useState 的值容器）
    val counter = remember { 0 }
    Text("Count: $counter")  // 永远显示 0，因为值不会变
}
```

`remember { 0 }` 只在**首次组合**时执行 `{ 0 }`，后续重组直接返回缓存的 `0`。但上面这个例子永远不变--要让它能变并触发重组，需要 `mutableStateOf`。

> **类比 React**：`remember` 本身像 `useRef`（持有一个值，但不触发 re-render）。要触发重组，需要 `remember + mutableStateOf` 组合，等价于 `useState`。

## 6.3 mutableStateOf：可观察状态

`mutableStateOf(value)` 创建一个**可观察的状态容器** `State<T>`。当它的 `.value` 改变时，读取过它的 `@Composable` 会自动重组。

```kotlin
@Composable
fun Counter() {
    // count 是 State<Int>，读 .value 写 .value
    val count = remember { mutableStateOf(0) }
    Column {
        Text("Count: ${count.value}")
        Button(onClick = { count.value++ }) {
            Text("加一")
        }
    }
}
```

更地道的写法是用 `by` 委托，省掉 `.value`：

```kotlin
import androidx.compose.runtime.*

@Composable
fun Counter() {
    // by 委托：count 直接当 Int 用，赋值自动触发重组
    var count by remember { mutableStateOf(0) }
    Column {
        Text("Count: $count")
        Button(onClick = { count++ }) { Text("加一") }
    }
}
```

对应 React：

```jsx
const [count, setCount] = useState(0);
// Compose: var count by remember { mutableStateOf(0) }
// 读 count   ≈ 读 state
// count = x  ≈ setCount(x)
```

| Compose                                       | React                              |
| :-------------------------------------------- | :--------------------------------- |
| `remember { mutableStateOf(0) }`              | `useState(0)`                      |
| `var count by remember { mutableStateOf(0) }` | `const [count, setCount] = useState(0)` |
| `count++` / `count = 5`                       | `setCount(count + 1)` / `setCount(5)` |
| 读取 `count` 触发重组                          | 读取 `count` 触发 re-render         |
| `remember { obj }`（非 State）                | `useRef(obj)`                      |

## 6.4 状态变化触发重组

Compose 的核心机制：**状态变化 → 读取该状态的 Composable 重组**。

```kotlin
@Composable
fun NameAndCount() {
    var name by remember { mutableStateOf("蜜璃") }
    var count by remember { mutableStateOf(0) }

    Column {
        Text("名字：$name")          // 读 name
        Text("计数：$count")          // 读 count
        Button(onClick = { name = "善逸" }) { Text("改名") }
        Button(onClick = { count++ }) { Text("加一") }
    }
}
```

点「改名」时，只有读 `name` 的 `Text` 重组；点「加一」时，只有读 `count` 的 `Text` 重组。Compose 会**尽量跳过没读变化状态的子树**，这是它的性能基础。

整个流程：

```
事件（onClick）
   │
   ▼
状态写入（count.value = newVal）
   │
   ▼
Compose 快照记录"哪个 Composable 读过 count"
   │
   ▼
调度重组：只重跑读取了 count 的代码路径
   │
   ▼
UI 更新（Text 文本变化）
```

> **类比 React**：React 用 `Object.is` 比较新旧 state 决定是否 re-render 整个组件；Compose 更细粒度，**只重组读取了变化状态的代码路径**。可以理解为「自动 memo 到每一行」。这也是为什么 Compose 不太需要 `React.memo`--它的重组单位本就比组件小。

## 6.5 LaunchedEffect：副作用与协程

`@Composable` 函数体应保持「纯描述」，网络请求、定时器、订阅这类**副作用**要放进 `LaunchedEffect`：

```kotlin
@Composable
fun DataLoader() {
    var data by remember { mutableStateOf<String?>(null) }

    // 首次组合时启动协程，类比 useEffect(() => { fetchData() }, [])
    LaunchedEffect(Unit) {
        data = fetchData()  // suspend 函数
    }

    Text(data ?: "加载中...")
}
```

`LaunchedEffect(key)` 的行为：

- 首次组合时启动一个**协程**执行块（块是 `suspend` 的）。
- `key` 变化时取消旧协程、启动新协程（≈ `useEffect` 依赖数组变化重新运行）。
- Composable 离开组合时自动取消协程（≈ cleanup）。

```kotlin
// key 变化时重启：每次 userId 变化都重新拉数据
LaunchedEffect(userId) {
    data = fetchUser(userId)
}
```

| Compose                            | React                                  |
| :--------------------------------- | :------------------------------------- |
| `LaunchedEffect(Unit) { ... }`     | `useEffect(() => { ... }, [])`         |
| `LaunchedEffect(key) { ... }`      | `useEffect(() => { ... }, [key])`      |
| 离开组合自动取消协程                | `return () => cleanup`                 |

## 6.6 DisposableEffect：带清理的副作用

需要显式清理（注销监听、关资源）时用 `DisposableEffect`：

```kotlin
@Composable
fun LocationTracker() {
    DisposableEffect(Unit) {
        val listener = startLocationListening()
        onDispose {
            listener.stop()  // 离开组合时调用，类比 useEffect 的 cleanup
        }
    }
}
```

> **类比**：`DisposableEffect` ≈ `useEffect` 带 `return () => cleanup`。`LaunchedEffect` 因为协程会自动取消，所以多数异步场景不需要手动清理。

## 6.7 rememberSaveable：跨配置变更保留

`remember` 在**重组**间保留，但 Android 上**旋转屏幕、进程被杀恢复**时也会丢失（重组不是配置变更）。要跨这些场景保留，用 `rememberSaveable`：

```kotlin
@Composable
fun LoginForm() {
    // rememberSaveable：旋转屏幕/进程恢复后仍保留（自动走 Bundle/Parcelable）
    var username by rememberSaveable { mutableStateOf("") }
    var password by rememberSaveable { mutableStateOf("") }
    // ...
}
```

`rememberSaveable` 自动把可序列化的基本类型（`String`/`Int`/`Boolean` 等）保存到 Android 的 `Bundle`，配置变更或进程恢复后恢复。iOS/桌面端则用平台各自的持久化机制（在 Compose Multiplatform 中已统一抽象）。

> **类比 React**：相当于把 state 持久化到 `sessionStorage` 或 `localStorage`，刷新后仍保留。Android 上尤其重要--不写 `rememberSaveable`，用户填了一半表单旋转屏幕就清空。

## 6.7b rememberCoroutineScope：在事件回调里启动协程

`LaunchedEffect` 适合「进入界面就跑」的副作用，但有时你想在**点击按钮**等事件回调里启动协程（如提交表单）。`@Composable` 函数体里不能直接 `launch`，需要先拿到协程作用域：

```kotlin
@Composable
fun SubmitButton() {
    val scope = rememberCoroutineScope()  // 拿到一个绑定当前组合的协程作用域
    var submitting by remember { mutableStateOf(false) }

    Button(
        onClick = {
            scope.launch {  // 在事件回调里启动协程
                submitting = true
                submitForm()  // suspend
                submitting = false
            }
        },
        enabled = !submitting,
    ) {
        Text(if (submitting) "提交中..." else "提交")
    }
}
```

> **区别**：`LaunchedEffect` 是 Composable 进入组合时自动启动的协程；`rememberCoroutineScope` 是给你在事件回调里手动 `launch` 用的句柄，离开组合时也会自动取消其中所有协程。类比 React：前者像 `useEffect` 里自动跑的逻辑，后者像 `useRef` 存一个能随时触发异步操作的入口。

## 6.8 完整示例：计数器 + 输入 + 拉数据

把三件套合到一个例子：

```kotlin
@Composable
fun UserProfileScreen(userId: String) {
    // 1. 本地状态：用户名输入
    var name by rememberSaveable { mutableStateOf("") }

    // 2. 远程状态：用户数据
    var user by remember { mutableStateOf<User?>(null) }
    var loading by remember { mutableStateOf(true) }

    // 3. 副作用：userId 变化时重新拉数据
    LaunchedEffect(userId) {
        loading = true
        user = fetchUser(userId)  // suspend
        loading = false
    }

    Column {
        // 输入框双向绑定
        TextField(
            value = name,
            onValueChange = { name = it },
            label = { Text("用户名") },
        )

        // 根据状态显示不同 UI
        when {
            loading -> Text("加载中...")
            user != null -> Text("用户：${user!!.name}")
            else -> Text("无数据")
        }
    }
}
```

`TextField` 的 `value` + `onValueChange` 是 Compose 双向绑定的标准模式（≈ React 的受控组件）。

> 注意上面三个状态各自分工：`name` 用 `rememberSaveable`（要跨旋转保留），`user`/`loading` 用 `remember`（远程数据丢了无所谓，重新拉即可）；`LaunchedEffect(userId)` 的 key 是 `userId`，确保用户切换时重拉。这种「按生命周期选 remember 变体」的思路，是写好 Compose 状态的关键。

## 6.9 Composable 函数的规则

写 `@Composable` 函数有几条铁律，违反会出各种诡异 bug：

- **纯函数倾向**：同样的输入应描述同样的 UI，不要在函数体里直接做副作用（网络请求、改全局变量）。
- **副作用放 Effect**：`LaunchedEffect`/`DisposableEffect` 是放置点，不要在函数体顶层直接 `fetchData()`。
- **状态读取决定重组范围**：读 `State` 的代码才会重组，没读的不动。
- **可被任意次数调用**：Compose 可能因为状态变化**多次甚至并发**调用你的 Composable（重组），别假设它只跑一次。
- **不要在体里直接 mutate 状态**：`var x by remember { mutableStateOf(0) }; x = 5` 直接写在函数体顶层会触发重组循环，状态变更要放到事件回调（`onClick`）或 Effect 里。

> **类比 React**：这些规则和函数组件的「纯渲染、副作用进 `useEffect`、别在渲染中改 state」一模一样。React 的经验直接迁移过来。

## 常见陷阱与最佳实践

- **在 Composable 体里直接 mutate 状态**：`@Composable fun Foo() { count++; ... }` 会触发无限重组循环。状态变更必须放进 `onClick`、`LaunchedEffect` 等回调。
- **remember 不带 key 导致旧值复用**：`remember { compute(it) }` 里如果依赖了外部参数 `it`，应写成 `remember(it) { compute(it) }`，否则 `it` 变了仍返回旧结果。
- **把 mutableState 当普通变量传给子组件**：`Child(count.value)` 取值后传，子组件不会随状态变化重组。应传 `State` 或用状态提升（第 9 章）。
- **LaunchedEffect 忘记写 key**：`LaunchedEffect(Unit)` 只跑一次；如果依赖变化要重跑，必须把依赖作为 key。
- **用 remember 想触发重组**：`remember { 0 }` 不会触发重组，必须 `remember { mutableStateOf(0) }`。
- **在 remember 里做副作用**：`remember { fetchData() }` 的块可能在重组时执行（不保证只一次），副作用要放 `LaunchedEffect`。
- **跨配置变更丢状态（Android）**：旋转屏幕后表单清空，多半是用了 `remember` 而不是 `rememberSaveable`。
- **状态提升过度或不足**：所有状态都堆在顶层组件会导致过度重组；都留在子组件又难同步。第 9 章详述状态提升。
- **Composable 函数假设只调用一次**：Compose 会重组、会跳过、会并发调用，任何依赖「只跑一次」的逻辑都错。

## 速查表

```
概念                  一句话 / React 对应
──────────────────────────────────────────────────────────────
@Composable           标记可组合函数 ≈ React 函数组件
remember { x }        重组间记住值 ≈ useRef
mutableStateOf(v)     可观察状态容器 State<T>
var x by remember     委托写法 ≈ useState
  { mutableStateOf }
x = newVal            触发重组 ≈ setX(newVal)
重组 recomposition    状态变化重跑读取该状态的 Composable ≈ re-render
LaunchedEffect(key)   副作用协程，key 变重启 ≈ useEffect
DisposableEffect      带清理的副作用 ≈ useEffect + return cleanup
rememberSaveable      跨配置变更/进程恢复保留 ≈ localStorage 持久化
TextField 双向绑定    value + onValueChange ≈ 受控组件
```

## 小结

- `@Composable` 标记函数组件，无返回值，描述 UI 结构，和 React 函数组件同构。
- `remember { mutableStateOf(v) }` 是 Compose 的 `useState`；`by` 委托让读写像普通变量。
- 状态变化触发**重组**，且只重组读取了变化状态的代码路径，比 React 的组件级 re-render 更细粒度。
- 副作用放 `LaunchedEffect`（≈ `useEffect`）和 `DisposableEffect`（≈ 带 cleanup 的 `useEffect`）。
- `rememberSaveable` 跨配置变更保留状态，Android 端尤其关键。
- 函数体保持纯、状态变更进回调、`remember` 带 key--这三条是写好 Composable 的底线。

下一章我们用 Box/Column/Row 搭出真实界面，并认识 Compose 的样式核心--`Modifier`--[布局与 Modifier](07-布局与Modifier.md)。
