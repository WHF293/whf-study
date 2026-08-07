# 附录 A：常用库与生态速览

## 概述

> KMP 生态自 Kotlin 2.0 + Compose Multiplatform 1.6 起进入「能用且好用」阶段：网络、存储、序列化、DI、协程这些基础设施层已有官方或事实标准的全端成熟库；UI 组件层也在快速补齐。本附录按类别整理跨端开发常用库，标注跨端支持现状与成熟度，供选型时随手查阅。

选库核心原则：**优先支持 `commonMain`、优先官方/全端成熟库、关注 GitHub 活跃度与维护状态**。Web target（wasmJs/JS）整体仍偏实验性，生产前需逐库确认支持矩阵。

## A.1 网络层

| 库              | 用途                         | 跨端支持                      | 备注/成熟度                                |
| :-------------- | :--------------------------- | :---------------------------- | :----------------------------------------- |
| Ktor Client     | HTTP 客户端、WebSocket、插件 | Android/iOS/桌面/Web 全端     | JetBrains 官方，全端成熟，事实标准          |

> **类比 JS/TS**：Ktor ≈ `axios` / `fetch`，但通过引擎（`Darwin`/`OkHttp`/`JS`/`CIO`）按平台切换底层实现，上层 API 一致。详见 [第 12 章](12-网络请求Ktor.md)。

## A.2 本地存储

| 库                     | 用途                  | 跨端支持                  | 备注/成熟度                                              |
| :--------------------- | :-------------------- | :------------------------ | :------------------------------------------------------- |
| SQLDelight             | 类型安全 SQL、数据库  | 全端（含 iOS/Native）     | Square 出品，全端成熟，生成类型安全查询 API              |
| Room KMP               | ORM、数据库           | Android/iOS/桌面（实验）  | Jetpack，**仍 beta**，API 与 Android Room 一致，迁移友好 |
| multiplatform-datastore | 偏好键值（Proto/Preferences） | 全端              | JetBrains，全端稳定，DataStore 的 KMP 版本              |
| multiplatform-settings | 偏好键值（轻量）      | 全端                      | russhwolf 出品，全端，API 简洁                |

> **类比 JS/TS**：SQLDelight ≈ 类型安全 ORM（如 Prisma 之于 SQL），由 SQL 生成 Kotlin 代码；DataStore/Settings ≈ `localStorage` / `AsyncStorage` 的类型化升级版。详见 [第 13 章](13-本地存储与序列化.md)。

## A.3 序列化

| 库                      | 用途                       | 跨端支持 | 备注/成熟度                                  |
| :---------------------- | :------------------------- | :------- | :------------------------------------------- |
| kotlinx.serialization   | JSON/ProtoBuf/CBOR 序列化  | 全端     | JetBrains 官方，全端成熟，编译期生成无反射   |

> **类比 JS/TS**：kotlinx.serialization ≈ `JSON.parse` + 类型注解，但由编译器生成序列化器，类型安全且无运行时反射。配合 Ktor 的 `ContentNegotiation` 插件即可自动反序列化响应体。

## A.4 依赖注入（DI）

| 库   | 用途             | 跨端支持 | 备注/成熟度                                  |
| :--- | :--------------- | :------- | :------------------------------------------- |
| Koin | 轻量 DI、模块化  | 全端     | 主流选择，全端，无反射，纯 Kotlin DSL        |

> **类比 JS/TS**：Koin ≈ 前端 DI 容器（如 Angular DI / InversifyJS），运行时注册解析，但无注解处理器、无反射，启动开销低。详见 [第 14 章](14-依赖注入Koin.md)。

## A.5 导航

| 库                 | 用途                  | 跨端支持            | 备注/成熟度                                            |
| :----------------- | :-------------------- | :------------------ | :----------------------------------------------------- |
| Navigation Compose | type-safe 路由导航    | 全端（Compose MP）  | JetBrains 官方，类型安全路由，API 与 Android 一致      |
| Voyager            | Screen 模型导航       | 全端（Compose MP）  | Adriel Caye，社区流行，API 简洁，Screen 即页面单元     |
| Decompose          | 组件树 + 状态保留     | 全端（KMP/Compose） | Arkadii Ivanov，生命周期与状态保留强，适合复杂嵌套     |

> 三者各有侧重：Navigation Compose 贴官方、Voyager 易上手、Decompose 重状态保留。详见 [第 10 章](10-多平台导航.md)。

## A.6 UI 组件

| 库             | 用途                | 跨端支持            | 备注/成熟度                                  |
| :------------- | :------------------ | :------------------ | :------------------------------------------- |
| Material 3     | Material Design 组件 | 全端（Compose MP） | 官方 `androidx.compose.material3`，全端一致  |
| coil3          | 图片加载            | 全端                | Coil 3.x，全端，基于 KMP，支持网络/本地/资源 |
| compose-icons  | 图标库集合          | 全端                | 社区，Material/Feather/Simple 等多套图标     |
| Kottie         | Lottie 动画         | 全端（Compose MP）  | Lottie 的 Compose MP 封装                    |
| Reveal         | 过渡/揭示动画       | 全端（Compose MP）  | 社区，过渡动画辅助库                         |

> **类比 JS/TS**：coil3 ≈ `react-native-fast-image` / 浏览器的图片懒加载，但内置内存缓存与解码，跨端一致。

## A.7 异步与并发

| 库                  | 用途                  | 跨端支持 | 备注/成熟度                                |
| :------------------ | :-------------------- | :------- | :----------------------------------------- |
| kotlinx.coroutines  | 协程、Flow、异步      | 全端     | JetBrains 官方，全端成熟，`Dispatchers` 按平台切换 |

> **类比 JS/TS**：kotlinx.coroutines ≈ `async/await` + RxJS。`Flow` ≈ RxJS Observable，`StateFlow` ≈ 带当前值的 BehaviorSubject。详见 [第 11 章](11-协程与Flow异步编程.md)。

## A.8 日志

| 库      | 用途         | 跨端支持 | 备注/成熟度                                |
| :------ | :----------- | :------- | :----------------------------------------- |
| Napier  | 轻量日志     | 全端     | AAkiraNakajima 出品，全端，API 极简         |
| Kermit  | 结构化日志   | 全端     | Touchlab 出品，全端，功能全，支持 Loggable/拦截器 |

> Kermit 功能更全（结构化、崩溃捕获集成），由专注 KMP 的 Touchlab 维护；Napier 更轻量，由 AAkiraNakajima 维护。任选其一即可，不建议混用。

## A.9 测试

| 库                | 用途            | 跨端支持             | 备注/成熟度                                  |
| :---------------- | :-------------- | :------------------- | :------------------------------------------- |
| kotlin.test       | 单元测试断言    | 全端                 | JetBrains 官方，全端，`@Test`/`assertEquals` |
| compose-ui-test   | Compose UI 测试 | Android/桌面/iOS（部分）| 官方，UI 语义测试，Web 支持有限              |
| mockk             | Mock 框架       | Android/JVM（部分）  | **不支持 iOS/Native**，仅 JVM 系可用         |

> mockk 在 KMP 项目里只能用于 `jvmMain`/`androidMain` 测试，iOS 端需改用手工 fake 或 `kotlin.test` 的桩。详见 [第 18 章](18-测试.md)。

## A.10 工具库

| 库                              | 用途                | 跨端支持 | 备注/成熟度                                   |
| :------------------------------ | :------------------ | :------- | :-------------------------------------------- |
| kotlinx-datetime                | 日期时间            | 全端     | JetBrains 官方，**全端稳定**，替代 `java.time` |
| kotlinx-collections-immutable   | 不可变集合          | 全端     | 官方，全端稳定，提升 Compose 状态稳定性       |

> `kotlinx-datetime` 解决了各平台日期 API 不一致问题（`java.time` 仅 JVM、`Foundation.NSDate` 仅 iOS），在 `commonMain` 用统一 API。`kotlinx-collections-immutable` 的 `PersistentList`/`PersistentMap` 可避免 Compose 重组时的集合稳定性坑。

## 选型建议

- **优先官方/全端成熟库**：Ktor、kotlinx.serialization、kotlinx.coroutines、kotlinx-datetime、kotlin.test 是 JetBrains 官方出品，跨端稳定，闭眼选。
- **存储按场景选**：关系型数据用 SQLDelight（成熟、类型安全）；偏好键值用 multiplatform-datastore（官方）；已有 Android Room 代码迁移可试 Room KMP（**仍 beta**，生产谨慎）。
- **DI 选 Koin**：全端、无反射、DSL 简洁，几乎是事实标准。
- **导航按团队偏好**：要官方一致性选 Navigation Compose，要简洁选 Voyager，要强状态保留选 Decompose。
- **Web target 谨慎评估**：wasmJs 整体仍实验性，UI 组件、图片加载、原生互操作在 Web 端多有缺口，生产前逐库确认支持矩阵。
- **关注活跃度**：GitHub star/issue 响应速度、最近 release 时间。KMP 生态迭代快，长期不维护的库可能跟不上 Kotlin 版本。
- **避免选不支持 `commonMain` 的库**：不是所有 Kotlin 库都跨端，选库时务必确认其 `target` 包含 `ios`、`jvm` 等，否则会污染公共层。

## 速查表

```
类别          库                            一句话
──────────────────────────────────────────────────────────────────
网络          Ktor Client                   全端 HTTP 客户端，JetBrains 官方，事实标准
存储          SQLDelight                    类型安全 SQL，全端成熟，由 SQL 生成 Kotlin
存储          Room KMP                      Jetpack ORM，仍 beta，API 与 Android 一致
存储          multiplatform-datastore       偏好键值（Proto），JetBrains，全端稳定
存储          multiplatform-settings        偏好键值（轻量），全端
序列化        kotlinx.serialization          JSON/ProtoBuf，JetBrains 官方，全端成熟
DI            Koin                          轻量 DI，全端，无反射，事实标准
导航          Navigation Compose            type-safe 路由，JetBrains 官方
导航          Voyager                       Screen 模型，社区流行，API 简洁
导航          Decompose                     组件树 + 状态保留，生命周期强
UI 组件       Material 3                    官方 Material Design 组件，全端一致
UI 组件       coil3                         图片加载，Coil 3.x，全端
UI 组件       compose-icons                 图标库集合，多套图标
UI 组件       Kottie                        Lottie 动画的 Compose MP 封装
UI 组件       Reveal                        过渡/揭示动画
异步          kotlinx.coroutines            协程 + Flow，JetBrains 官方，全端成熟
日志          Napier                        轻量日志，全端，API 极简
日志          Kermit                        结构化日志，Touchlab，全端功能全
测试          kotlin.test                   官方单元测试断言，全端
测试          compose-ui-test               Compose UI 语义测试，Web 支持有限
测试          mockk                         Mock 框架，仅 JVM/Android，不支持 iOS
工具          kotlinx-datetime              日期时间，JetBrains 官方，全端稳定
工具          kotlinx-collections-immutable 不可变集合，提升 Compose 稳定性
```

## 小结

- KMP 生态的「基础设施层」（网络/存储/序列化/DI/协程）已全端成熟，可以放心用于生产；UI 组件层在快速补齐，但 Web 端缺口仍多。
- 选库三原则：**官方优先、全端成熟优先、活跃度优先**；对 beta 库（Room KMP）和实验性 target（wasmJs）保持克制。
- 这张表是「地图」，不是「答案」--实际选型还要结合团队技术栈、已有代码资产、性能要求与平台覆盖范围。遇到不确定的库，回到它的 GitHub README 与 issue 区看支持矩阵。

---

全系列至此完结。从 KMP 与 Compose Multiplatform 的关系、Kotlin 语法、项目结构、`expect/actual`，到 Compose UI、状态管理、导航、协程 Flow、Ktor、存储序列化、Koin、平台互操作，再到跨端 UI 进阶、性能优化、测试与发布--跨端开发的完整链路已经走完。剩下的，是把这些地图变成你手上的代码。

> 祝你写出一份代码、跑遍全端的应用。
