# 第 4 章：项目结构与 Gradle 构建

## 本章概述

> 第 2 章你跑通了项目，但 `composeApp` 里那些 `commonMain` / `iosMain` / `desktopMain` 是怎么分层的？`build.gradle.kts` 的 `kotlin { }` 块在声明什么？`libs.versions.toml` 又怎么管依赖？本章把 KMP 项目的骨架拆开讲清，让你能看懂构建脚本、能正确加依赖、能诊断「依赖加错源集导致 iOS 编译失败」这类典型问题。

KMP 项目比单端项目多了一层「源集（source set）」抽象。理解了源集层级和 target 声明，后面写 `expect/actual`、加跨端库才会顺。

## 4.1 模块结构总览

一个典型的 Compose Multiplatform 应用项目根目录：

```
MyApp/
├── composeApp/                       ← 多平台模块（核心，所有平台代码都在这里）
│   ├── build.gradle.kts
│   └── src/
│       ├── commonMain/               ← 全平台共享
│       ├── androidMain/              ← Android 专属
│       ├── iosMain/                  ← iOS 专属（中间源集）
│       ├── desktopMain/              ← 桌面专属
│       └── wasmJsMain/               ← Web (Wasm) 专属
├── iosApp/                           ← iOS 入口 Xcode 工程
│   └── iosApp.xcodeproj
├── build.gradle.kts                  ← 根构建脚本
├── settings.gradle.kts               ← 声明项目包含哪些模块
├── gradle/
│   └── libs.versions.toml            ← 版本目录
└── gradle.properties                 ← Gradle 与 Kotlin 配置
```

各模块角色：

| 模块          | 角色                                              | 必需 |
| :------------ | :------------------------------------------------ | :--: |
| `composeApp`  | 多平台模块，承载所有平台 Kotlin 代码 + Compose UI | ✅  |
| `iosApp`      | Xcode 工程，作为 iOS 端入口，引用 `composeApp` 编译出的 framework | iOS 必需 |
| `androidApp`  | （可选）独立 Android 入口模块                       | 否   |
| `desktopApp`  | （可选）独立桌面入口模块                            | 否   |

模板项目里 Android / 桌面 / Web 没有独立入口模块，直接由 `composeApp` 的 Gradle 任务运行；iOS 因为 Xcode 工程的特殊性，必须有独立的 `iosApp`。

> 类比前端 monorepo：`composeApp` 像一个 `packages/shared`，`iosApp` / `androidApp` 像各端 `apps/` 入口。简单项目可以全塞 `composeApp`，复杂项目再拆。

## 4.2 source set 层级

source set（源集）是 KMP 的核心抽象：一份代码归属哪个源集，就只能在哪些平台编译运行。

### 4.2.1 默认层级模板

Kotlin 2.0 内置**默认层级模板**，自动创建常用中间源集。`composeApp` 的源集层级长这样：

```
commonMain                     ← 全平台共享（最顶层）
├── androidMain                ← Android 专属
├── jvmMain                    ← JVM 共享（桌面 + Android，若启用）
│   └── desktopMain            ← 桌面专属
├── nativeMain                 ← Kotlin/Native 共享（所有原生 target）
│   └── iosMain                ← iOS 共享（中间源集）
│       ├── iosX64Main         ← iOS x64 模拟器
│       ├── iosArm64Main       ← iOS 真机
│       └── iosSimulatorArm64Main  ← iOS ARM 模拟器
└── wasmJsMain                 ← Web Wasm 专属
```

要点：

- **`commonMain`**：所有 target 共享。只能用跨平台 API（`kotlinx.*`、Ktor、Compose 等）。
- **中间源集**（`iosMain`、`nativeMain`）：多个 target 共享的实现。例如 `iosMain` 给三个 iOS target 共用，避免在 `iosX64Main` / `iosArm64Main` / `iosSimulatorArm64Main` 各写一份。
- **平台源集**（`iosArm64Main` 等）：单个 target 专属，最细粒度。

> 类比 TS 的 `tsconfig` 继承：`commonMain` 像 `tsconfig.base.json`，`iosMain` 像 `tsconfig.ios.json` 继承 base，`iosArm64Main` 像 `tsconfig.ios-arm64.json` 继承 ios。层级模板自动帮你建好继承关系。

### 4.2.2 中间源集怎么来的

你不需要手写 `iosMain`，Kotlin 默认层级模板会**自动创建**：当你声明了 `iosX64` / `iosArm64` / `iosSimulatorArm64` 三个 target，模板自动生成 `iosMain` 中间源集让它们共享代码。

模板生成的源集可以直接在 `sourceSets { }` 里 `getting` 引用：

```kotlin
sourceSets {
    val commonMain by getting
    val iosMain by getting        // 自动存在，不用 creating
}
```

## 4.3 build.gradle.kts 详解

`composeApp/build.gradle.kts` 是多平台构建的核心。分三块看：plugins、kotlin 块、dependencies。

### 4.3.1 plugins 块

```kotlin
plugins {
    alias(libs.plugins.kotlinMultiplatform)      // KMP 插件
    alias(libs.plugins.androidApplication)        // Android 应用插件
    alias(libs.plugins.composeMultiplatform)      // Compose MP 插件
    alias(libs.plugins.composeCompiler)           // Kotlin 2.0 内置 Compose 编译器插件
}
```

> **Kotlin 2.0 起 Compose 编译器插件内置**：旧版要写 `composeOptions { kotlinCompilerExtensionVersion = "..." }` 还要匹配版本号，新版只要 `alias(libs.plugins.composeCompiler)` 一行，版本跟着 Kotlin 走。这是 2.0 的重大改进。

如果是做库（输出 `.klib` / `.framework` 给别人用），`androidApplication` 换成 `androidLibrary`。

### 4.3.2 kotlin { } 块：声明 target

```kotlin
kotlin {
    // === 1. 声明编译目标（target）===
    androidTarget()

    listOf(
        iosX64(),
        iosArm64(),
        iosSimulatorArm64()
    ).forEach { iosTarget ->
        iosTarget.binaries.framework {
            baseName = "ComposeApp"              // 生成给 Xcode 的 framework 名
            isStatic = true                      // 静态 framework（默认 false 动态）
        }
    }

    jvm("desktop")                               // 桌面 JVM target，名为 "desktop"
    wasmJs {                                     // Web Wasm target
        browser()
        binaries.executable()
    }

    // === 2. 启用 Compose ===
    applyHierarchyTemplate {                     // 应用默认层级模板（自动创建中间源集）
        common()
        group("desktop") { with("jvm") }         // 可自定义额外分组（可选）
    }

    // === 3. 配置源集依赖 ===
    sourceSets {
        val commonMain by getting {
            dependencies {
                implementation(compose.runtime)
                implementation(compose.foundation)
                implementation(compose.material3)
                implementation(libs.kotlinx.coroutines.core)
            }
        }
        val androidMain by getting {
            dependencies {
                implementation(libs.androidx.activity.compose)
            }
        }
        val iosMain by getting                   // 自动生成，无需 dependencies 可省略
        val desktopMain by getting {
            dependencies {
                implementation(compose.desktop.currentOs)   // 桌面需要平台 OS 绑定
            }
        }
        val wasmJsMain by getting
    }
}

// === 4. Android 专属配置（因为 Android target 仍走 AGP）===
android {
    namespace = "com.example.myapp"
    compileSdk = 34
    defaultConfig {
        applicationId = "com.example.myapp"
        minSdk = 24
        targetSdk = 34
    }
}

// === 5. 桌面应用入口 ===
compose.desktop {
    application {
        mainClass = "com.example.MainKt"         // desktopMain 里的 main 函数所在类
        nativeDistributions {
            targetFormats(org.jetbrains.compose.desktop.application.dsl.TargetFormat.Dmg,
                          org.jetbrains.compose.desktop.application.dsl.TargetFormat.Msi)
            packageName = "MyApp"
        }
    }
}
```

几个关键点：

- **`kotlin { }`** 块是 KMP 的核心，里面声明 target、源集、依赖。
- **`compose.runtime` / `compose.foundation` / `compose.material3`**：Compose Multiplatform 提供的依赖访问器，直接在 `commonMain` 引用，自动适配各平台。
- **`compose.desktop.currentOs`**：桌面端必须，包含 Skiko 的平台绑定（Windows/Linux/macOS）。
- **`android { }`**：Android target 仍走 AGP，需要单独配置 `namespace` / `compileSdk` 等。
- **`compose.desktop { }`**：桌面分发配置，打包成 `.dmg` / `.msi` 等。

### 4.3.3 依赖配置：implementation / api

| 配置            | 作用域                                     | 类比 JS                     |
| :-------------- | :----------------------------------------- | :-------------------------- |
| `implementation` | 编译 + 运行时可见，不暴露给上游            | `dependencies` 里普通依赖   |
| `api`           | 编译 + 运行时可见，且暴露给上游            | 类似把依赖 re-export        |
| `testImplementation` | 测试编译 + 运行                       | `devDependencies` 测试依赖  |

> 一般业务模块用 `implementation` 就够；做库想让上游也能用到你的依赖类型，才用 `api`。

## 4.4 依赖加到哪个 source set

这是 KMP 新手最容易踩坑的点。规则：

- **跨端库**（支持 `commonMain`）→ 加到 `commonMain`：`kotlinx.coroutines`、`kotlinx.serialization`、Ktor、Koin、SQLDelight、Compose 各模块。
- **平台专属库** → 加到对应平台 source set：
  - 仅 Android：`androidx.activity.compose`、`androidx.lifecycle.*` 加到 `androidMain`。
  - 仅 iOS：iOS 原生 framework 通过 `cocoapods` 或直接 `framework` 引入，加到 `iosMain`。
  - 仅桌面：`compose.desktop.currentOs` 加到 `desktopMain`。

> **铁律**：把只能 JVM 的库（如 `retrofit2`、`google.gson`）加到 `commonMain`，会导致 iOS / Wasm 编译失败，因为它们没有 JVM 运行时。加依赖前先确认该库是否支持 `commonMain`（Maven Central 上看是否有 `metadata` artifact 或 `iosarm64`、`wasmJs` 等 classifier）。

## 4.5 版本目录 libs.versions.toml

`gradle/libs.versions.toml` 是 Gradle 的**版本目录**（Version Catalog），集中管理依赖版本，避免散落在各 `build.gradle.kts`。

### 4.5.1 文件结构

```toml
# gradle/libs.versions.toml

[versions]
kotlin = "2.0.20"
composeMultiplatform = "1.6.11"
agp = "8.5.0"
androidxActivityCompose = "1.9.1"
kotlinxCoroutines = "1.8.1"
kotlinxSerialization = "1.6.3"

[libraries]
kotlinx-coroutines-core = { module = "org.jetbrains.kotlinx:kotlinx-coroutines-core", version.ref = "kotlinxCoroutines" }
kotlinx-serialization-json = { module = "org.jetbrains.kotlinx:kotlinx-serialization-json", version.ref = "kotlinxSerialization" }
androidx-activity-compose = { module = "androidx.activity:activity-compose", version.ref = "androidxActivityCompose" }

[bundles]
# 把多个相关库打包成一个 bundle，一次性引用
kotlinx-ecosystem = ["kotlinx-coroutines-core", "kotlinx-serialization-json"]

[plugins]
kotlinMultiplatform = { id = "org.jetbrains.kotlin.multiplatform", version.ref = "kotlin" }
androidApplication = { id = "com.android.application", version.ref = "agp" }
composeMultiplatform = { id = "org.jetbrains.compose", version.ref = "composeMultiplatform" }
composeCompiler = { id = "org.jetbrains.kotlin.plugin.compose", version.ref = "kotlin" }
kotlinSerialization = { id = "org.jetbrains.kotlin.plugin.serialization", version.ref = "kotlin" }
```

四段含义：

| 段           | 内容                                  | 类比                                  |
| :----------- | :------------------------------------ | :------------------------------------ |
| `[versions]` | 版本号变量                            | `package.json` 里写死的版本号          |
| `[libraries]`| 库坐标（group:artifact + 版本）       | `package.json` 的 `dependencies`      |
| `[bundles]`  | 多个库的分组                          | 类似 `pnpm` 分组，JS 原生无对应        |
| `[plugins]`  | Gradle 插件                           | `devDependencies` 里的构建工具         |

### 4.5.2 在 build.gradle.kts 里引用

```kotlin
plugins {
    alias(libs.plugins.kotlinMultiplatform)
    alias(libs.plugins.kotlinSerialization)        // 引用插件
}

dependencies {
    implementation(libs.kotlinx.coroutines.core)            // 引用单个库
    implementation(libs.bundles.kotlinx.ecosystem)          // 引用 bundle
}
```

`libs.xxx` 访问器由 Gradle 自动按 toml 的 key 生成（`-` 转 `.`、驼峰），IDE 有补全。

> **好处**：改版本只动 toml 一处，所有模块同步生效；多模块项目尤其重要，避免版本不一致。类比前端 monorepo 里把依赖版本集中到根 `package.json`。

## 4.6 推荐分层架构

项目变大后，单 `composeApp` 模块会膨胀。推荐按层拆模块：

```
MyApp/
├── app-android/            ← Android 入口（薄壳）
├── app-ios/                ← iosApp（Xcode 工程）
├── app-desktop/            ← 桌面入口（可选）
├── ui/                     ← UI 模块（Compose Multiplatform 跨端 UI）
│   └── commonMain / ...
├── domain/                 ← 领域层（纯 Kotlin，业务模型与规则）
│   └── commonMain
├── data/                   ← 数据层（网络 Ktor + 存储 SQLDelight）
│   └── commonMain / 各平台 main
└── core/                   ← 公共工具
```

依赖方向：`app -> ui -> domain <- data`，`domain` 不依赖任何上层（保持纯净）。这种分层和前端 React 项目里 `pages -> components -> hooks <- services` 思路一致。

> 学习阶段先单模块 `composeApp` 跑通，等代码量上来再拆。第 14 章讲 Koin 时会再涉及分层。

## 4.7 常用 Gradle 任务

| 任务                                       | 作用                              |
| :----------------------------------------- | :-------------------------------- |
| `:composeApp:assembleDebug`               | 构建 Android Debug APK            |
| `:composeApp:assembleRelease`             | 构建 Android Release              |
| `:composeApp:assembleXCFramework`         | 构建 iOS XCFramework（给 Xcode 用）|
| `:composeApp:linkDebugFrameworkIosSimulatorArm64` | 构建 iOS 模拟器 framework（Apple Silicon） |
| `:composeApp:run`                         | 运行桌面应用                       |
| `:composeApp:wasmJsBrowserDevelopmentRun` | 运行 Web dev server                |
| `:composeApp:dependencies`                | 打印依赖树                         |
| `:composeApp:build`                       | 全量构建                           |
| `kotlinUpgrade`                           | 检查 Kotlin / 依赖升级            |

> 看依赖冲突或「为什么这个类找不到」时，`./gradlew :composeApp:dependencies` 是你的好朋友，类比 `npm ls`。

## 常见陷阱与最佳实践

- **依赖加错 source set**：把仅 JVM 的库（如 `com.google.code.gson:gson`、`org.jetbrains.exposed`）加到 `commonMain`，会导致 iOS / Wasm 编译报「unresolved reference」或 `ClassNotFoundException`。加依赖前确认库支持哪些 target，不确定就放平台 source set。
- **版本冲突**：同一库被多个传递依赖引入不同版本，Gradle 默认取最高版本，但偶尔会不兼容。用 `./gradlew :composeApp:dependencies` 查树，必要时用 `dependencyResolutionManagement { enforceResolution }` 强制版本。
- **Kotlin/Native 首次编译极慢**：3-10 分钟正常。别中断。`~/.konan` 是 Kotlin/Native 缓存目录，清掉会重新下载编译工具链，慎删。
- **Gradle JVM 与项目 JDK 不匹配**：Gradle 守护进程用的 JDK 和项目 JDK 不是一回事。在 `gradle.properties` 设 `org.gradle.java.home=...` 指向 JDK 17+，或在 IDE Settings 里改 Gradle JDK。
- **改了 toml 但 IDE 没刷新**：改完 `libs.versions.toml` 点 Gradle 工具窗的 Sync，否则 `libs.xxx` 可能飘红。
- **`commonMain` 里用了平台类型**：如直接用 `android.content.Context`，编译报错。必须走 `expect/actual`（第 5 章主题）。
- **iOS framework 名字与 Xcode 不匹配**：`build.gradle.kts` 里 `baseName = "ComposeApp"` 必须和 `iosApp` 里 `import ComposeApp` 一致，改了一边要同步另一边。
- **Web target 实验性**：`wasmJs` 仍实验性，依赖可能没出 wasm 版本，加依赖前确认 `wasmJs` 支持。

## 速查表

```
概念 / 任务                          一句话
──────────────────────────────────────────────────────────────────
commonMain                          全平台共享源集，只能用跨平台 API
iosMain / nativeMain                中间源集，多个 target 共享
androidMain / desktopMain / wasmJsMain  平台专属源集
target                              编译目标（androidTarget / iosX64 / jvm / wasmJs）
applyHierarchyTemplate              应用默认层级模板，自动创建中间源集
compose.runtime / foundation / material3  Compose MP 依赖访问器
implementation / api                编译可见 / 暴露给上游
libs.versions.toml                  版本目录，集中管理依赖与插件
[versions]/[libraries]/[bundles]/[plugins]  toml 的四段
:composeApp:assembleXCFramework     构建 iOS framework
:composeApp:run                     运行桌面
:composeApp:dependencies            查看依赖树
```

## 小结

- KMP 项目核心是 `composeApp` 多平台模块（按 `commonMain` + 各平台 `xxxMain` 分流）+ `iosApp`（Xcode 工程）+ `libs.versions.toml`（版本目录）。
- **源集有层级**：`commonMain` → 中间源集（`iosMain`、`nativeMain`）→ 平台源集（`iosArm64Main` 等），层级由 Kotlin 默认层级模板自动创建。
- `build.gradle.kts` 的 `kotlin { }` 块声明 target、配置源集依赖；`android { }` 配 Android、`compose.desktop { }` 配桌面分发。
- **Kotlin 2.0 内置 Compose 编译器插件**，`alias(libs.plugins.composeCompiler)` 一行启用，无需手配 `composeOptions`。
- 依赖规则：跨端库加 `commonMain`，平台库加对应平台 source set；把仅 JVM 的库放 `commonMain` 是典型翻车点。
- `libs.versions.toml` 分 `[versions]` / `[libraries]` / `[bundles]` / `[plugins]` 四段，改版本只动 toml，类比前端的 `package.json` 集中管理。
- 项目变大后按 `app -> ui -> domain <- data` 分层拆模块，`domain` 保持纯净不依赖上层。

下一章我们进入 KMP 的核心机制：`expect/actual` 如何让一份公共声明对应各平台不同实现--[expect/actual 跨端机制](05-expect与actual跨端机制.md)。
