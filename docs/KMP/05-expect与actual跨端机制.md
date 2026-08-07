# 第 5 章：expect/actual 跨端机制

## 本章概述

> `commonMain` 里写公共逻辑很爽，可一旦要用平台 API--拿个设备型号、打条日志、读个时间戳--就卡住了：`commonMain` 看不到 `android.content.Context`，也看不到 iOS 的 `UIDevice`。`expect/actual` 就是 KMP 给的桥：在公共代码里「点菜」，各平台源集「上菜」，编译期绑定、运行时零开销。

这是 KMP 最核心的机制之一，理解了它你才能真正把平台无关逻辑沉到 `commonMain`，又能在需要时无缝接入平台能力。

## 5.1 什么是 expect/actual

`expect/actual` 是 KMP 的**平台声明式桥接机制**：

- 在 `commonMain` 用 `expect` 声明「期望存在的 API」（函数、属性、类、对象）--只声明签名，不写实现。
- 在各平台源集（`androidMain`/`iosMain`/`desktopMain`...）用 `actual` 提供「实际实现」。
- 编译期绑定：Kotlin 编译器把 `expect` 和对应平台的 `actual` 链到一起，运行时直接调用平台实现，**没有虚函数表查找、没有依赖注入、没有运行时开销**。

> **类比 TS 声明合并**：可以把 `expect` 想成 `.d.ts` 里的 `declare`，`actual` 想成具体 `.ts` 里的实现。不同的是 KMP 是编译期分流到各平台，而不是运行时打包。

一个最小例子：

```kotlin
// commonMain：声明"期望"有一个 platformName 函数
expect fun platformName(): String

// androidMain：Android 端实现
actual fun platformName(): String = "Android ${android.os.Build.VERSION.RELEASE}"

// iosMain：iOS 端实现
actual fun platformName(): String {
    val device = platform.UIKit.UIDevice.getDevice()
    return "iOS ${device.systemVersion()}"
}

// desktopMain：桌面端实现
actual fun platformName(): String = "JVM ${System.getProperty("java.version")}"
```

调用方在 `commonMain` 里用 `platformName()`，编译器自动把它替换成当前平台对应的 `actual`。

## 5.2 expect/actual 函数

最常见的用法是声明**平台相关函数**。几个典型场景：

```kotlin
// commonMain：声明一组平台工具函数
expect fun platformName(): String              // 平台名
expect fun currentTimeMillis(): Long           // 当前时间戳（毫秒）
expect fun generateUuid(): String              // 生成 UUID
expect fun debugLog(tag: String, msg: String)  // 平台日志
```

各平台 `actual`：

```kotlin
// androidMain
actual fun currentTimeMillis(): Long = android.os.SystemClock.elapsedRealtime()
actual fun generateUuid(): String = java.util.UUID.randomUUID().toString()
actual fun debugLog(tag: String, msg: String) = android.util.Log.d(tag, msg)

// iosMain
actual fun currentTimeMillis(): Long =
    (platform.Foundation.NSDate().timeIntervalSince1970() * 1000).toLong()
actual fun generateUuid(): String = platform.Foundation.NSUUID().UUIDString()
actual fun debugLog(tag: String, msg: String) = println("[$tag] $msg")

// desktopMain
actual fun currentTimeMillis(): Long = System.currentTimeMillis()
actual fun generateUuid(): String = java.util.UUID.randomUUID().toString()
actual fun debugLog(tag: String, msg: String) = println("[$tag] $msg")
```

> 函数体由各平台自由实现，但**签名必须和 `expect` 完全一致**（参数名、类型、返回类型、可见性），否则编译报错。

## 5.3 expect/actual 属性

属性同样可以 `expect/actual`，常用于暴露平台常量：

```kotlin
// commonMain
expect val platform: String              // 当前平台名
expect val osVersion: String             // 系统版本
expect val lineSeparator: String         // 换行符

// androidMain
actual val platform: String = "Android"
actual val osVersion: String = android.os.Build.VERSION.RELEASE
actual val lineSeparator: String = System.lineSeparator()

// iosMain
actual val platform: String = "iOS"
actual val osVersion: String = platform.UIKit.UIDevice.getDevice().systemVersion()
actual val lineSeparator: String = "\n"
```

> 属性可以是 `val`（不可变）也可以是 `var`（可变），但 `expect val` 不能有 `= 默认值`，只能声明签名。

## 5.4 expect/actual 类与对象

当平台 API 涉及**有状态的对象**（如日期格式化器、文件系统访问器），用 `expect class` 封装更合适：

```kotlin
// commonMain：声明期望的日期格式化器
expect class DateFormatter(pattern: String) {
    fun format(timestamp: Long): String
    fun parse(text: String): Long
}

// androidMain：用 java.text.SimpleDateFormat 实现
actual class DateFormatter actual constructor(pattern: String) {
    private val sdf = java.text.SimpleDateFormat(pattern, java.util.Locale.US)
    actual fun format(timestamp: Long): String = sdf.format(java.util.Date(timestamp))
    actual fun parse(text: String): Long = sdf.parse(text).time
}

// iosMain：用 NSDateFormatter 实现
actual class DateFormatter actual constructor(pattern: String) {
    private val fmt = platform.Foundation.NSDateFormatter().apply {
        dateFormat = pattern
    }
    actual fun format(timestamp: Long): String =
        fmt.stringFromDate(platform.Foundation.NSDate(timestamp / 1000.0))
    actual fun parse(text: String): Long {
        val date = fmt.dateFromString(text) ?: return 0L
        return (date.timeIntervalSince1970() * 1000).toLong()
    }
}
```

`expect class` 的特点：

- `commonMain` 只能声明**主构造函数签名**和**成员签名**，不能有实现。
- 各平台 `actual class` 必须有对应的构造函数和成员实现。
- 可以有**平台私有字段**（如上例的 `sdf`、`fmt`），这些字段在 `commonMain` 不可见。

> **对象（object）也能 expect/actual**，常用于封装平台单例（如全局配置、设备信息提供者）：

```kotlin
// commonMain
expect object DeviceInfo {
    val model: String
    val manufacturer: String
}

// androidMain
actual object DeviceInfo {
    actual val model: String = android.os.Build.MODEL
    actual val manufacturer: String = android.os.Build.MANUFACTURER
}

// iosMain
actual object DeviceInfo {
    actual val model: String = platform.UIKit.UIDevice.getDevice().model()
    actual val manufacturer: String = "Apple"
}
```

## 5.5 expect/actual vs interface：怎么选

新手常问：这不就是 `interface` + 各平台实现吗？为什么需要 `expect/actual`？两者的本质区别：

| 维度          | interface + 注入                | expect/actual                  |
| :------------ | :------------------------------ | :----------------------------- |
| 绑定时机      | 运行时（多态派发）              | 编译期（静态绑定）             |
| 是否需实例    | 需要，需手动构造/注入           | 不需要，直接调用               |
| 运行时开销    | 有虚函数调用                    | 无                             |
| 访问平台 API  | 实现类里才能访问                | `actual` 直接访问              |
| 跨平台抽象    | 一份接口到处实现                | 一份 `expect` + 多份 `actual`  |
| 依赖注入      | 需配合 Koin 等容器              | 无需                           |
| 测试可替换    | 易于 mock                       | 难 mock（编译期已绑定）        |

**选型建议**：

- **纯平台 API 桥接**（拿设备号、打日志、读系统时间）→ `expect/actual`。无需实例、零开销、调用方无感。
- **跨平台业务抽象**（数据源、网络客户端、存储）→ `interface` + 各平台实现 + DI。可测试、可替换。
- **混合**：用 `expect` 提供平台实现细节，再注入到 `interface` 给业务层用。

> 经验法则：**平台相关且无需替换的，用 `expect/actual`；业务抽象且需要测试替换的，用 `interface`**。两者不是二选一，而是互补。

## 5.6 中间源集：iosMain 一份实现覆盖多架构

iOS 实际上有三个 target：`iosX64`（Intel 模拟器）、`iosArm64`（真机）、`iosSimulatorArm64`（M 系列模拟器）。如果每个都写一遍 `actual`，代码会重复三份。

KMP 提供**中间源集**（intermediate source set）：在 `iosMain` 写一份实现，三个 iOS target 共用：

```
commonMain
    │
    ▼
iosMain（中间源集，三个 iOS target 共用）
    │
    ├── iosX64
    ├── iosArm64
    └── iosSimulatorArm64
```

`build.gradle.kts` 里手动声明中间源集时这样写：

```kotlin
kotlin {
    listOf(iosX64(), iosArm64(), iosSimulatorArm64()).forEach { iosTarget ->
        iosTarget.binaries.framework { baseName = "ComposeApp" }
    }
    sourceSets {
        val iosMain by creating {
            dependsOn(commonMain.get())
            iosX64Main.dependsOn(this)
            iosArm64Main.dependsOn(this)
            iosSimulatorArm64Main.dependsOn(this)
        }
    }
}
```

> 新版 KMP 向导生成的项目里，`iosMain` 中间源集由 **hierarchy template** 自动配好，你只需在 `iosMain` 写一份 `actual` 即可，无需手写 `dependsOn`。同理 `desktopMain` 可覆盖 `linuxX64`/`mingwX64`/`macosX64` 等桌面 target。

## 5.7 实战：getPlatform() 与 Logger 封装

把前面串起来，写一个实际可用的跨端工具。

**commonMain**--定义平台信息数据类和 `expect`：

```kotlin
// commonMain：平台信息载体
data class PlatformInfo(val name: String, val version: String)

// commonMain：期望各平台提供获取方式
expect fun getPlatform(): PlatformInfo

// commonMain：跨端日志接口
expect class Logger {
    fun d(tag: String, message: String)
    fun e(tag: String, message: String, throwable: Throwable? = null)
}
```

**androidMain**--用 Android API 实现：

```kotlin
actual fun getPlatform(): PlatformInfo = PlatformInfo(
    name = "Android",
    version = android.os.Build.VERSION.RELEASE,
)

actual class Logger {
    actual fun d(tag: String, message: String) = android.util.Log.d(tag, message)
    actual fun e(tag: String, message: String, throwable: Throwable?) =
        android.util.Log.e(tag, message, throwable)
}
```

**iosMain**--用 UIKit/Foundation 实现：

```kotlin
actual fun getPlatform(): PlatformInfo {
    val device = platform.UIKit.UIDevice.getDevice()
    return PlatformInfo(name = "iOS", version = device.systemVersion())
}

actual class Logger {
    actual fun d(tag: String, message: String) = println("[$tag/D] $message")
    actual fun e(tag: String, message: String, throwable: Throwable?) =
        println("[$tag/E] $message ${throwable?.stackTraceToString() ?: ""}")
}
```

**desktopMain**--用 JVM API 实现：

```kotlin
actual fun getPlatform(): PlatformInfo = PlatformInfo(
    name = "Desktop",
    version = System.getProperty("os.name") + " " + System.getProperty("os.version"),
)

actual class Logger {
    actual fun d(tag: String, message: String) = println("[$tag/D] $message")
    actual fun e(tag: String, message: String, throwable: Throwable?) =
        println("[$tag/E] $message ${throwable?.stackTraceToString() ?: ""}")
}
```

在 `commonMain` 的 Composable 里直接用：

```kotlin
@Composable
fun PlatformBadge() {
    val info = getPlatform()  // commonMain 直接调用，自动绑到当前平台
    Text("Running on ${info.name} ${info.version}")
}
```

> 这个模式是 KMP 项目的标配--`getPlatform()` 几乎是每个 KMP 项目的第一个 `expect/actual`。iOS 端 cinterop 的细节（框架导入、内存管理）留到第 15 章详述。

## 常见陷阱与最佳实践

- **expect 与 actual 签名不一致**：参数名、参数类型、返回类型、泛型参数、可见性都必须完全一致，哪怕参数名不同也会报错（部分编译器版本）。
- **expect 不能有默认实现**：`expect` 是声明，不能写函数体、不能给属性默认值、不能给类成员写实现。所有实现都在 `actual`。
- **actual 可见性必须匹配**：`expect fun` 是 `public`，`actual fun` 也必须是 `public`；`internal` 同理。
- **不能 expect 已有第三方类型**：`expect class` 不能让一个已有的第三方类（如 `java.util.Date`）来 `actual`，必须自己声明同名 class 再包装。
- **跨模块 expect/actual 需同包**：`expect` 在 A 模块，`actual` 在 B 模块时，包名必须完全一致，且 A 模块要导出该声明。
- **忘记写 actual**：声明了 `expect` 但某个平台源集漏了 `actual`，该平台编译会报错。IDE 通常会高亮提示。
- **在 commonMain 用平台类型**：`expect class` 的构造参数不能用平台类型（如 `android.content.Context`），只能用跨平台类型；想用平台类型得封装在 `actual` 内部。
- **滥用 expect/actual**：能用 `interface` 解决的抽象不要硬塞进 `expect/actual`。`expect/actual` 适合平台桥接，不适合业务抽象。
- **中间源集没配 dependsOn**：手动配 `iosMain` 时漏了 `dependsOn`，会导致 `actual` 找不到 `expect`。
- **iOS cinterop 导入不全**：用 UIKit/Foundation 等框架时，`build.gradle.kts` 里要配 `cinterops`（或依赖标准库自带的 system framework），否则 `platform.UIKit.*` 无法引用。

## 速查表

```
概念                  一句话
──────────────────────────────────────────────────────────────
expect                commonMain 声明期望存在的 API（无实现）
actual                各平台源集提供的实际实现
编译期绑定            expect 与 actual 在编译期链接，运行时零开销
expect fun            跨端函数
expect val/var        跨端属性
expect class          跨端类（封装有状态平台对象）
expect object         跨端单例
中间源集              iosMain 覆盖 iosX64/iosArm64/iosSimulatorArm64
vs interface          interface 运行时多态+可注入可 mock
                      expect/actual 编译期绑定+直接访问平台 API
getPlatform()         KMP 项目标配的第一个 expect/actual
```

## 小结

- `expect/actual` 是 KMP 的平台桥接机制：`commonMain` 声明 API，各平台 `actual` 提供实现，编译期绑定、运行时零开销。
- 支持**函数、属性、类、对象**四种声明形式，覆盖从简单工具到有状态对象的各类平台能力封装。
- 与 `interface` 互补：`expect/actual` 适合平台桥接且无需替换的场景，`interface` 适合业务抽象且需要测试 mock 的场景。
- 用**中间源集**（如 `iosMain`）避免多架构（`iosX64`/`iosArm64`/`iosSimulatorArm64`）重复实现。
- `getPlatform()` + `Logger` 是 KMP 项目最常见的 `expect/actual` 实战模板。

下一章我们正式进入 Compose Multiplatform UI 的世界，从 `@Composable`、`remember`、`mutableStateOf` 这些核心概念开始--[Compose UI 基础](06-Compose-UI基础.md)。
