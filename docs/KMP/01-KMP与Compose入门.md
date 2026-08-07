# 第 1 章：KMP 与 Compose Multiplatform 入门

## 本章概述

> 跨端开发世界里有 RN、有 Flutter，现在又来了 KMP--它凭什么占一席之地？本章带你搞清楚 Kotlin Multiplatform 到底是什么、Compose Multiplatform 和它什么关系，以及它和 RN/Flutter 的根本区别。

你大概写过 React Native--用 JS 写逻辑，渲染成原生组件。KMP 走的是另一条路：**用 Kotlin 写一份代码，直接编译成各平台的原生产物**，逻辑层没有 JS 引擎、没有 Bridge。而 Compose Multiplatform 在此之上，让 UI 也能跨端共享。理解了这一层，后面的语法和架构才会顺。

## 1.1 什么是 Kotlin Multiplatform

Kotlin Multiplatform（KMP）是 Kotlin 语言的**跨平台编译能力**。你把与平台无关的代码写在公共模块 `commonMain`，Kotlin 编译器把它分别编译到各个目标平台：

```
            commonMain（公共 Kotlin 代码）
                  │
        ┌─────────┼─────────┬─────────┐
        ▼         ▼         ▼         ▼
   Kotlin/JVM  Kotlin/Native  Kotlin/JVM  Kotlin/Wasm
   (Android)   (iOS)          (桌面)       (Web)
```

- **不是套壳**：逻辑代码被真正编译成各平台原生字节码/二进制，iOS 上是 Kotlin/Native 编译出的原生框架，Android 上是 JVM 字节码。
- **不是新语言**：还是 Kotlin，只是多了「按平台编译」的能力。
- **共享的是逻辑**：网络、存储、领域模型、业务规则、DI、协程这些与 UI 无关的部分都能共享。

> **类比 JS/TS**：你可以把 `commonMain` 想象成一个「平台无关的 TS 模块」，只是它的「跨端」不是靠运行时（像 Node 和浏览器共用 JS），而是靠编译器把同一份 Kotlin 翻译成不同平台的产物。

## 1.2 Compose Multiplatform 是什么

Compose Multiplatform 是 JetBrains 出的**声明式跨平台 UI 框牌**，基于 Kotlin。它的 API 沿用 Android 的 Jetpack Compose，但把它扩展到了 iOS、桌面（macOS/Windows/Linux）、Web。

> **类比 React**：Compose 的 `@Composable` 函数就像 React 的**函数组件**，`remember { mutableStateOf(...) }` 就像 `useState`，状态变了 UI 自动「重组」（recomposition，对应 React 的 re-render）。

一个最简的 Compose Multiplatform 界面：

```kotlin
// 一份代码，iOS / Android / 桌面 / Web 都能跑
import androidx.compose.material3.*
import androidx.compose.runtime.*

@Composable
fun Greeting(name: String) {
    // 状态：类比 React 的 const [count, setCount] = useState(0)
    var count by remember { mutableStateOf(0) }

    // UI 声明：类比 JSX
    Column {
        Text("你好，$name！点击了 $count 次")
        Button(onClick = { count++ }) {
            Text("点我")
        }
    }
}
```

各平台渲染方式不同，但你的代码只有一份：

| 平台      | 底层渲染                                |
| :-------- | :-------------------------------------- |
| Android   | 原生 Jetpack Compose（Android 原生画布）|
| iOS       | Skiko（Skia + Kotlin/Native）自绘       |
| 桌面      | Skiko（Skia）自绘，跑在 JVM 上          |
| Web       | Kotlin/Wasm + Canvas（实验性 DOM 后端） |

> 注意 iOS 端：Compose Multiplatform 在 iOS 上是 **Skia 自绘**，不是 SwiftUI 原生视图。这是它和 RN（渲染原生视图）的一个本质区别。

## 1.3 KMP 与 Compose Multiplatform 的关系

新手最容易把两者混为一谈。区分清楚：

```
┌─────────────────────────────────────────────┐
│              你的应用                        │
│  ┌───────────────────────────────────────┐  │
│  │      Compose Multiplatform UI         │  │ ← UI 层（可跨端共享）
│  │  ┌─────────────────────────────────┐  │  │
│  │  │         KMP 公共逻辑层           │  │  │ ← 逻辑层（跨端共享）
│  │  │  commonMain: 网络/存储/领域/DI   │  │  │
│  │  └─────────────────────────────────┘  │  │
│  └───────────────────────────────────────┘  │
│  平台特定：iOS Swift / Android Kotlin 互操作 │ ← 各端原生补充
└─────────────────────────────────────────────┘
```

- **只用 KMP**：共享逻辑层，UI 各端用原生（SwiftUI / Jetpack Compose）。适合「逻辑共享、UI 各做各的」。
- **KMP + Compose Multiplatform**：逻辑和 UI 都共享，一份代码跨全端。本系列主线。

> 你可以把 Compose Multiplatform 理解为「KMP 的 UI 部分」。KMP 是地基，Compose Multiplatform 是建在上面的跨端 UI 楼。

## 1.4 KMP vs React Native vs Flutter

| 维度       | React Native          | Flutter                 | KMP + Compose MP            |
| :--------- | :-------------------- | :---------------------- | :-------------------------- |
| 语言       | JS/TS                 | Dart                    | Kotlin                      |
| 逻辑跨端   | ✅ JS 运行时          | ✅ Dart 运行时          | ✅ 编译到各平台原生          |
| UI 跨端    | ✅ 渲染原生视图       | ✅ 全自绘（Skia/Impeller）| ✅ Android 原生，iOS/桌面自绘 |
| 通信开销   | Bridge / JSI          | 无（同进程 Dart）       | 无（编译产物，直接调用）     |
| iOS 体验   | 原生视图              | 自绘                    | 自绘（Skia）                 |
| Android 体验| 原生视图             | 自绘                    | 原生 Compose                 |
| 与原生集成 | JS Bridge             | 平台通道 (MethodChannel)| 直接互操作（expect/actual）  |
| 适合复用   | JS 生态               | Dart 生态               | Kotlin/Java 生态             |

**核心区别**：

- **RN** 用 JS 写逻辑，靠运行时 + Bridge/JSI 通信，UI 渲染成原生视图。
- **Flutter** 用 Dart，UI 全部自绘，一套渲染一致性极强。
- **KMP** 用 Kotlin 编译成原生产物，逻辑层没有运行时开销；UI 在 Android 走原生 Compose，iOS/桌面走 Skia 自绘。

> 类比：RN 像「用 JS 远程操控原生 UI」，Flutter 像「自己画一套 UI 覆盖全平台」，KMP+Compose 像「逻辑编译成原生，UI 在能走原生的平台走原生，其余自绘」。

## 1.5 编译原理：KMP 如何实现跨端

KMP 的关键在 **source set（源集）** 和 **target（编译目标）**。一个跨端项目的代码组织如下：

```
项目根
└── composeApp/
    └── src/
        ├── commonMain/       ← 公共代码，所有平台共享
        │   └── kotlin/...    （Kotlin 编译器会把它编译到每个 target）
        ├── androidMain/      ← Android 专属实现
        ├── iosMain/          ← iOS 专属实现
        ├── desktopMain/      ← 桌面专属实现
        └── wasmJsMain/       ← Web 专属实现
```

`commonMain` 里只能用「跨平台 API」（如 `kotlinx.coroutines`、Ktor、kotlinx.serialization）。要用平台专属能力（如 Android 的 `Context`、iOS 的 `UIDevice`），需要通过 `expect/actual` 机制--这是第 5 章的主题。

编译目标在 `build.gradle.kts` 里声明：

```kotlin
// build.gradle.kts（简化）
kotlin {
    androidTarget()                          // 编译到 Android
    listOf(iosX64(), iosArm64(), iosSimulatorArm64()).forEach {  // 编译到 iOS
        it.binaries.framework { baseName = "ComposeApp" }
    }
    jvm("desktop")                           // 编译到桌面 JVM
    wasmJs { browser() }                     // 编译到 Web (Wasm)

    sourceSets {
        val commonMain by getting            // 公共源集
        val androidMain by getting           // Android 源集
        // ...
    }
}
```

> **类比 TS 的 tsconfig**：`commonMain` 像一份被多个 `tsconfig`（各平台）引用的公共源码，只是 KMP 是编译期分流，不是运行时判断。

## 1.6 能共享什么、不能共享什么

| 能共享（写 commonMain）        | 不宜共享（写各平台 main）        |
| :----------------------------- | :------------------------------- |
| 数据模型 / 领域层              | 平台 UI 控件（用 Compose 则可共享）|
| 网络层（Ktor）                 | 平台特定 API（相机、蓝牙等）     |
| 本地存储（SQLDelight/DataStore）| iOS 的 UIKit / Android 的 Context |
| 序列化（kotlinx.serialization）| 平台特定第三方 SDK               |
| 协程 / Flow 异步               | 需要原生 UI 原语的特效           |
| 依赖注入（Koin）               |                                  |
| 业务规则 / 工具函数            |                                  |

> 原则：**与平台无关的逻辑尽量下沉到 `commonMain`，平台特定能力用 `expect/actual` 桥接**。这是 KMP 架构的核心心法。

## 1.7 适用场景

| 场景                                       | 推荐                         |
| :----------------------------------------- | :--------------------------- |
| 已有 Android 应用，想加 iOS 端             | KMP 共享逻辑 + 各端原生 UI    |
| 想一份代码跨 iOS/Android/桌面              | KMP + Compose Multiplatform   |
| 团队有 Kotlin/Android 背景                 | KMP（学习成本最低）           |
| 需要复用大量 Kotlin/Java 库                | KMP                           |
| 重度依赖原生 UI 体验、不愿自绘             | 纯 KMP（UI 各端原生）或 RN    |
| 团队全是 JS 背景、生态在 npm              | React Native                  |

> **务实建议**：如果你已有 Android Compose 经验，KMP + Compose Multiplatform 是迁移成本最低的跨端方案--几乎不用换语言和 UI 范式。

## 常见陷阱与最佳实践

- **把 KMP 和 Compose Multiplatform 混为一谈**：KMP 是逻辑跨端，Compose MP 是 UI 跨端。可以只用 KMP，UI 各端原生。
- **iOS 端以为是原生视图**：Compose Multiplatform 在 iOS 是 Skia 自绘，不是 SwiftUI。需要 100% 原生 iOS 控件体验的地方，考虑嵌原生或纯 KMP 路线。
- **在 commonMain 直接用平台 API**：`commonMain` 不能直接用 `android.content.Context` 这类平台类型，必须走 `expect/actual`，否则编译报错。
- **以为没有运行时**：逻辑层编译成原生没错，但 Compose Multiplatform UI 运行时仍需 Compose 运行时库；iOS 端 Kotlin/Native 也有自己的运行时。所谓「无运行时开销」是相对 RN 的 Bridge 而言。
- **忽视 iOS 内存模型**：旧 Kotlin/Native 内存模型有强约束，新内存模型（默认开启）已大幅放松，但仍与 JVM GC 有别，第 15、17 章详述。
- **依赖选了不支持跨端的库**：不是所有 Kotlin 库都支持 `commonMain`，选库时要确认它支持 `ios`、`jvm` 等 target。

## 速查表

```
概念                一句话
──────────────────────────────────────────────────────────────
KMP                 Kotlin 的跨平台编译能力，共享逻辑层
Compose MP          基于 Kotlin 的跨端 UI 框架（JetBrains）
commonMain          所有平台共享的公共源集
xxxMain             各平台专属源集（androidMain/iosMain...）
expect/actual       声明公共 API + 各平台提供实现的桥接机制
target              编译目标（androidTarget/iosX64/jvm/wasmJs）
Android UI          原生 Jetpack Compose
iOS/桌面 UI         Skiko (Skia) 自绘
Web UI              Kotlin/Wasm + Canvas（实验性）
```

## 小结

- **KMP** 让你用 Kotlin 写一份逻辑，编译到 Android/iOS/桌面/Web 各端，没有 JS 运行时和 Bridge。
- **Compose Multiplatform** 在 KMP 之上，让 UI 也跨端共享；Android 走原生 Compose，iOS/桌面走 Skia 自绘。
- 与 RN 比：KMP 是编译期跨端、逻辑无运行时开销；与 Flutter 比：Android 端能走原生 Compose。
- 公共逻辑放 `commonMain`，平台特定能力用 `expect/actual` 桥接，这是架构心法。
- 有 Android Compose 背景的团队，KMP + Compose Multiplatform 是迁移成本最低的跨端方案。

下一章我们把环境搭起来，跑通第一个能在 iOS、Android、桌面同时运行的 Compose Multiplatform 项目--[环境搭建与第一个项目](02-环境搭建与第一个项目.md)。
