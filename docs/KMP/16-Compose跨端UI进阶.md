# 第 16 章：Compose 跨端 UI 进阶

## 本章概述

> 前面章节的 Compose 例子大多跨端「一份代码直接跑」，但真实项目总有平台差异——iOS 要支持暗色模式、桌面要菜单栏、Web 不支持某些 API。本章把跨端 UI 的进阶话题串一遍：平台条件渲染、统一资源管理、主题、自定义组件、各平台特有能力与限制。

第 15 章解决了「怎么调原生 API」，本章聚焦「怎么在 UI 层处理跨端差异」——从识别平台、加载资源、应用主题，到各平台独有的 UI 能力（桌面窗口/菜单栏、Web 限制）。掌握这些，你才能写出在四个平台都「看着像本地」的 Compose 应用。

## 16.1 平台条件：识别当前平台

跨端 UI 第一个问题往往是「在 iOS 上换个间距」「桌面不要状态栏占位」。先用 `expect/actual` 暴露平台信息：

```kotlin
// commonMain - Platform.kt
expect enum class Platform {
    Android, iOS, Desktop, Web
}

expect val currentPlatform: Platform

// androidMain
actual val currentPlatform = Platform.Android

// iosMain
actual val currentPlatform = Platform.iOS

// desktopMain
actual val currentPlatform = Platform.Desktop

// wasmJsMain
actual val currentPlatform = Platform.Web
```

### 条件渲染

```kotlin
@Composable
fun AdaptiveTopBar() {
    when (currentPlatform) {
        Platform.Android -> AndroidStyleTopBar()
        Platform.iOS     -> IOSStyleTopBar()
        Platform.Desktop -> DesktopStyleTopBar()
        Platform.Web     -> WebStyleTopBar()
    }
}
```

```kotlin
// 更细粒度：用扩展属性
expect val isMobile: Boolean   // Android / iOS
expect val isDesktop: Boolean  // Desktop

@Composable
fun ContentPadding(): PaddingValues {
    return if (isMobile) PaddingValues(16.dp) else PaddingValues(24.dp)
}
```

> **类比 React**：`when (currentPlatform)` 像 React 里 `if (isMobile)` 条件渲染，只是 KMP 用编译期常量，理论上能被各平台优化。

## 16.2 资源管理：compose.resources

Compose Multiplatform 1.6+ 引入 `compose.resources`，提供跨端统一的资源访问。资源放在 `composeApp/src/commonMain/composeResources/`：

```
composeApp/src/commonMain/composeResources/
├── drawable/             ← 图片
│   ├── logo.png
│   └── icon_dark.png
├── values/               ← 字符串
│   └── strings.xml
├── font/                 ← 字体
│   └── Inter.ttf
└── files/                ← 原始文件
    └── config.json
```

构建时 Compose 编译器自动生成 `Res` 对象，无需手写。

### 字符串资源

```kotlin
import org.jetbrains.compose.resources.stringResource
import myapp.composeapp.generated.resources.*    // Res 对象包

@Composable
fun Greeting() {
    // stringResource 取字符串，带格式化参数
    val hello = stringResource(Res.string.hello, "KMP")
    Text(hello)
}
```

`values/strings.xml`：

```xml
<resources>
    <string name="hello">你好，%1$s!</string>
</resources>
```

### 图片资源

```kotlin
import org.jetbrains.compose.resources.painterResource

@Composable
fun Logo() {
    Image(
        painter = painterResource(Res.drawable.logo),
        contentDescription = "App logo"
    )
}
```

### 字体资源

```kotlin
import androidx.compose.ui.text.font.Font
import org.jetbrains.compose.resources.Font

@Composable
fun AppTypography(): Typography {
    val inter = Font(Res.font.Inter)
    return Typography(
        bodyLarge = TextStyle(fontFamily = FontFamily(inter), fontSize = 16.sp)
    )
}
```

### 多语言与限定符

资源目录支持 `-zh`、`-night` 等限定符（类似 Android）：

```
composeResources/
├── values/strings.xml           ← 默认
├── values-zh/strings.xml        ← 中文
└── values-night/strings.xml     ← 深色模式
```

> **注意**：`compose.resources` 与平台原生资源系统（Android `R.string`、iOS `.strings`）是两套，前者跨端统一，后者各端独有。优先用 `compose.resources`，只在需要平台特定资源（如 Android 的 `mipmap`）时退回原生。

## 16.3 主题：MaterialTheme 与深色模式

Compose Multiplatform 的 Material 主题 API 与 Android Jetpack Compose 完全一致：

```kotlin
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.foundation.shape.RoundedCornerShape

@Composable
fun AppTheme(content: @Composable () -> Unit) {
    // 系统深色模式检测
    val dark = isSystemInDarkTheme()

    val colors = if (dark) darkColorScheme(
        primary = Color(0xFFBB86FC),
        background = Color(0xFF121212)
    ) else lightColorScheme(
        primary = Color(0xFF6200EE),
        background = Color(0xFFFFFFFF)
    )

    val typography = Typography(
        titleLarge = TextStyle(fontSize = 22.sp, fontWeight = FontWeight.Bold),
        bodyLarge  = TextStyle(fontSize = 16.sp)
    )

    val shapes = Shapes(
        small = RoundedCornerShape(4.dp),
        medium = RoundedCornerShape(8.dp),
        large = RoundedCornerShape(16.dp)
    )

    MaterialTheme(
        colorScheme = colors,
        typography = typography,
        shapes = shapes,
        content = content
    )
}
```

使用主题：

```kotlin
@Composable
fun ThemedCard() {
    // 通过 MaterialTheme.colorScheme / typography / shapes 取主题
    Surface(
        color = MaterialTheme.colorScheme.surface,
        shape = MaterialTheme.shapes.medium
    ) {
        Text(
            text = "主题化卡片",
            style = MaterialTheme.typography.bodyLarge,
            color = MaterialTheme.colorScheme.onSurface
        )
    }
}
```

> **类比 React**：`MaterialTheme` 像 styled-components 的 `ThemeProvider`，`MaterialTheme.colorScheme.primary` 像 `theme.colors.primary`，都是通过隐式 Context（CompositionLocal）传递。

## 16.4 自定义组件：封装复用

跨端组件的核心是「业务无关 + 平台无关」。一个带阴影的 Card：

```kotlin
@Composable
fun PrimaryCard(
    modifier: Modifier = Modifier,
    onClick: (() -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit
) {
    val colors = MaterialTheme.colorScheme
    val shapes = MaterialTheme.shapes

    if (onClick != null) {
        Surface(
            onClick = onClick,
            color = colors.surface,
            shape = shapes.medium,
            modifier = modifier.shadow(2.dp, shapes.medium)
        ) {
            Column(content = content)
        }
    } else {
        Column(
            modifier = modifier
                .background(colors.surface, shapes.medium)
                .shadow(2.dp, shapes.medium)
                .padding(16.dp),
            content = content
        )
    }
}
```

封装原则：
- **必传 `modifier` 参数**：让调用方控制布局，组件内部链式叠加自己的修饰。
- **可选回调传 nullable**：有 `onClick` 用可点版本，无则用普通容器。
- **用 `MaterialTheme` 取色/字/形**：不要硬编码颜色，主题切换自动生效。
- **`@Composable` lambda 末尾**：遵循 Compose 习惯，内容块放最后。

## 16.5 iOS 嵌原生：UIKitView 与 Compose 混排

第 15 章介绍过 `UIKitView`，这里补充「与 Compose 混排」的常见模式：

```kotlin
@Composable
fun MapScreen() {
    Box(Modifier.fillMaxSize()) {
        // 底层：原生地图
        UIKitView(
            factory = { MKMapView() },
            update = { map ->
                map.region = MKCoordinateRegion(...)
            },
            modifier = Modifier.fillMaxSize()
        )

        // 上层：Compose 浮层（搜索框、按钮）
        Column(Modifier.align(Alignment.TopCenter).padding(16.dp)) {
            SearchBar()
            PrimaryButton("定位") { /* ... */ }
        }
    }
}
```

要点：
- 用 `Box` 叠层，Compose 视图天然浮在 `UIKitView` 之上（合成层叠）。
- 原生视图的尺寸由 `modifier` 控制，生命周期跟随 Composable 进入/离开 Composition。
- 频繁更新（如每帧改 `MKMapView` 的 region）会导致合成层反复重绘，性能差——用 `remember` 缓存原生视图引用，在 `update` 内做差量更新。

> **性能警示**：`UIKitView` 的合成层每帧都要 Bridge Compose 与 UIKit，大量动画或滚动场景慎用，详见第 17 章。

## 16.6 桌面特有：Window、MenuBar、Tray

桌面端有 `Window`（单窗口）、`MenuBar`（菜单栏）、`Tray`（系统托盘）等独有 API：

```kotlin
// desktopMain - Main.kt
import androidx.compose.ui.window.Window
import androidx.compose.ui.window.application
import androidx.compose.ui.window.Tray
import androidx.compose.ui.window.MenuBar
import androidx.compose.ui.window.WindowState
import androidx.compose.ui.unit.dp

fun main() = application {
    // 单窗口应用
    Window(
        onCloseRequest = ::exitApplication,
        title = "KMP Desktop",
        state = WindowState(width = 1024.dp, height = 768.dp)
    ) {
        AppTheme { App() }

        // 菜单栏（macOS 顶部菜单 / Windows/Linux 顶部菜单）
        MenuBar {
            Menu("文件") {
                Item("新建", onClick = { /* ... */ })
                Item("退出", onClick = ::exitApplication)
            }
            Menu("帮助") {
                Item("关于", onClick = { /* ... */ })
            }
        }
    }

    // 系统托盘（可选）
    Tray(
        icon = painterResource("tray.png"),
        menu = {
            Item("显示窗口", onClick = { /* ... */ })
            Item("退出", onClick = ::exitApplication)
        }
    )
}
```

要点：
- `application { }` 是桌面端入口，管理窗口生命周期。
- `Window` 是单窗口；多窗口用 `Window` + 状态控制 `visible`。
- `MenuBar` 在 macOS 上是全局菜单，Windows/Linux 是窗口菜单。
- `Tray` 提供系统托盘图标和右键菜单，关闭窗口后可驻留。

## 16.7 Web 限制：实验性能力清单

Web（Wasm）端目前还是**实验性**的，能力受限：

| 能力                 | Web 支持情况                                |
| :------------------- | :------------------------------------------ |
| 基础 UI 组件         | ✅ 大部分 Material3 组件可用                |
| 动画                 | ⚠️ 部分 API 不支持，性能受限                |
| 文件 IO              | ❌ 无法直接访问本地文件系统                 |
| 网络请求（Ktor）     | ✅ 支持（Fetch 后端）                       |
| 本地存储             | ⚠️ 通过 `expect/actual` 走 localStorage     |
| 多线程               | ⚠️ Web Worker，协程支持受限                 |
| 字体加载             | ⚠️ 字体需打包或 CDN，加载延迟明显           |
| 互操作 DOM           | ⚠️ 实验性 API，不建议生产依赖               |

```kotlin
// Web 端条件降级
@Composable
fun FilePicker() {
    if (currentPlatform == Platform.Web) {
        Text("Web 端暂不支持文件选择")
    } else {
        NativeFilePicker()
    }
}
```

> **静默失败陷阱**：Web 端不支持的 API 有时不会编译报错，而是运行时静默返回空/默认值。开发时务必在 Web 端实测，别只看 Android 模拟器。

## 常见陷阱与最佳实践

- **资源路径与命名**：`compose.resources` 资源路径区分大小写，文件名用小写下划线（`logo_dark.png`），否则 iOS/桌面构建报错。
- **iOS 嵌原生视图性能**：`UIKitView` 合成层每帧有开销，大量动画场景掉帧明显；能用 Compose 自绘替代就替代。
- **桌面窗口生命周期**：`Window` 关闭后未调用 `exitApplication`，进程会驻留（尤其 macOS）；用 `onCloseRequest = ::exitApplication` 处理。
- **Web 不支持的 API 静默失败**：不要假设 Web 端会编译报错，能力清单要逐项测，关键功能用 `currentPlatform` 做降级。
- **主题颜色硬编码**：写死 `Color(0xFF000000)` 会让深色模式失效，优先用 `MaterialTheme.colorScheme`。
- **modifier 链顺序错乱**：`padding().background()` 与 `background().padding()` 视觉不同——背景是否延伸到 padding 区域。封装组件时仔细确认顺序。
- **资源重复打包**：`compose.resources` 与原生资源系统混用时，同一图片可能被打包两次，注意去重。
- **深色模式未覆盖所有页面**：只在根 `App` 套 `AppTheme` 不够，所有 `@Composable` 都要走 `MaterialTheme.colorScheme` 才能跟随切换。

## 速查表

```
概念                         一句话
──────────────────────────────────────────────────────────────────
expect val currentPlatform   各平台 actual 提供当前平台枚举
compose.resources            跨端统一资源系统（图片/字符串/字体/文件）
Res.drawable.* / Res.string.*   自动生成的资源引用
painterResource              取图片资源
stringResource               取字符串资源（带格式化）
Font(Res.font.*)             取字体资源
MaterialTheme                主题容器（colorScheme/typography/shapes）
isSystemInDarkTheme()        系统深色模式检测
darkColorScheme/lightColorScheme   深/浅色配色
UIKitView                    Compose 嵌 iOS UIView
AndroidView                  Compose 嵌 Android View
Window / application         桌面端单窗口入口
MenuBar / Tray               桌面端菜单栏与系统托盘
currentPlatform == Platform.Web   Web 端降级判断
```

## 小结

- 平台差异用 `expect/actual` 暴露 `currentPlatform`，`when` 条件渲染做差异化。
- `compose.resources` 提供跨端统一的图片/字符串/字体/文件资源，自动生成 `Res` 对象。
- 主题用 `MaterialTheme` + `colorScheme`/`typography`/`shapes`，深色模式靠 `isSystemInDarkTheme()` 切换。
- 自定义组件遵循「`modifier` 必传、用 `MaterialTheme` 取色、内容 lambda 末尾」三原则。
- 桌面端有 `Window`/`MenuBar`/`Tray` 独有能力；Web 端实验性，部分 API 静默失败，关键功能要做降级。

下一章我们进入工程化的深水区——重组优化、稳定性、iOS 内存与 GC，把跨端 UI 的性能问题逐个击破——[性能优化](17-性能优化.md)。
