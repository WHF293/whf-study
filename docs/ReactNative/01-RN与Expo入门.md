# 第 1 章：RN 与 Expo 入门

## 本章概述

> 万事开头难，但 Expo 让 React Native 的开头变得格外简单。本章带你搞清楚 RN 到底是什么、Expo 解决了什么问题，并跑通第一个能在真机上运行的项目。

React Native（简称 RN）让你用 JavaScript 和 React 写出真正的原生移动应用--不是套壳网页，而是渲染为 iOS/Android 原生组件的应用。而 Expo 则是 RN 之上的一套工具链与服务，把环境配置、原生构建、上架发布这些最折磨新手的环节封装成了几条命令。

## 1.1 React Native 是什么

RN 用 React 的开发模式（组件、JSX、hooks），但渲染目标不是浏览器 DOM，而是**原生平台的真实 UI 组件**。

```
你的 React 代码（JS）
        │
        ▼
  JavaScript 引擎（Hermes / JSC）
        │
        ▼  通过 Bridge / JSI 通信
  原生平台（iOS UIKit / Android View）
```

- **不是 Web App**：不是用 WebView 跑网页，而是真正调用平台的 `UIView`、`android.view.View`。
- **不是混合应用**：不是 Ionic 那种 HTML 套壳，UI 是原生的，手感接近纯原生开发。
- **一份代码，两端运行**：同一套 JS 代码可编译出 iOS 和 Android 应用（平台差异处用条件分支处理）。

> **渲染原理简述**：RN 有两个线程--JS 线程跑你的 React 代码，原生线程负责实际渲染。两者通过 **Bridge**（旧架构）或 **JSI**（新架构，直接同步调用）通信。新架构下性能更接近原生。

## 1.2 Expo 是什么

直接用 RN 官方 CLI 开发，需要自己配 Xcode、Android Studio、原生依赖、gradle/cocoapods--对新手是灾难。**Expo** 把这一切托管了：

| 能力     | 裸 RN CLI                   | Expo                         |
| :------- | :-------------------------- | :--------------------------- |
| 环境配置 | 自己装 Xcode/Android Studio | 手机装 Expo Go 即可起步      |
| 原生依赖 | 手动 link、改 gradle/pod    | `npx expo install` 自动处理  |
| 真机调试 | 需要连接、签名              | 扫二维码即可                 |
| 出包构建 | 自己配签名、打包            | `eas build` 一条命令云端出包 |
| OTA 更新 | 自己搭服务                  | `eas update` 内置            |

**Expo 的核心产品**：

- **Expo Go**：手机上的调试 App，扫码就能运行你的项目，无需编译原生代码。开发阶段主力工具。
- **Expo CLI**：命令行工具（`npx expo`），启动开发服务器、安装模块、构建。
- **EAS**（Expo Application Services）：云端的构建、更新、提交服务。
- **expo-\* 模块**：官方维护的常用原生能力包（相机、定位、通知等），API 统一好调用。

## 1.3 Expo vs 裸 RN CLI

| 场景                                     | 推荐                           |
| :--------------------------------------- | :----------------------------- |
| 新手入门、中小型 App                     | Expo                           |
| 只需常用原生能力（相机/定位/推送等）     | Expo（SDK 已覆盖）             |
| 需要深度定制原生代码、集成复杂第三方 SDK | Expo + prebuild（或裸 RN CLI） |
| 快速原型、MVP                            | Expo                           |

> **重要更新**：现在的 Expo 已不再是「封闭沙盒」。通过 `npx expo prebuild`（即 Continuous Native Generation，CNG）可以随时生成原生 iOS/Android 工程并修改原生代码，再复杂的原生需求也能满足。所以**无脑选 Expo 起步即可**，需要时再 prebuild「弹出」。

## 1.4 环境搭建

### 必装

1. **Node.js 18+**：前往 [nodejs.org](https://nodejs.org/) 下载 LTS 版本。验证：`node -v`
2. **Expo CLI**：无需全局安装，通过 `npx expo` 直接使用。
3. **Expo Go**：手机应用商店搜索「Expo Go」安装（iOS / Android 均有）。

### 可选（想用模拟器时）

- **iOS Simulator**：仅 macOS，需安装 Xcode（App Store 下载）。
- **Android Studio**：任意系统，安装后配置 AVD（安卓虚拟设备）。

> **新手建议**：先用手机 + Expo Go 跑通，体验最顺，零配置。模拟器等需要时再装。

## 1.5 创建第一个项目

打开终端，执行：

```bash
# 创建项目（默认使用 Expo SDK 最新版）
npx create-expo-app@latest my-app

# 进入项目目录
cd my-app

# 启动开发服务器
npx expo start
```

启动后会显示一个二维码和菜单：

```
› Metro waiting on exp://192.168.x.x:8081
› Scan the QR code above with Expo Go (Android) or the Camera app (iOS)

› Press a │ open Android
› Press i │ open iOS simulator
› Press r │ reload app
```

### 真机运行

- **iOS**：用系统相机扫二维码，自动跳转 Expo Go。
- **Android**：在 Expo Go App 内扫二维码。

> **手机和电脑必须同一 Wi-Fi**。若连不上，可在菜单按 `s` 切换到「Tunnel」模式（需网络，但能跨网络调试）。

## 1.6 项目结构一览

```
my-app/
├── app.json          # Expo 配置（应用名、图标、启动屏、权限等）
├── package.json      # 依赖与脚本
├── babel.config.js   # Babel 配置（Expo 预设）
├── App.js            # 应用入口组件
├── assets/           # 图标、启动图等静态资源
│   ├── icon.png
│   └── splash.png
└── node_modules/
```

打开 `App.js`，你会看到默认代码。把它改成最简版：

```jsx
// App.js
import { StyleSheet, Text, View } from 'react-native';

export default function App() {
	return (
		<View style={styles.container}>
			<Text>你好，React Native！</Text>
		</View>
	);
}

const styles = StyleSheet.create({
	container: {
		flex: 1,
		backgroundColor: '#fff',
		alignItems: 'center',
		justifyContent: 'center',
	},
});
```

保存后，**Fast Refresh** 会自动刷新手机上的应用，你立刻看到「你好，React Native！」。

## 1.7 开发体验要点

- **Fast Refresh**：保存文件即时更新，且保留组件 state，调试体验极佳。
- **Expo Go 限制**：少数需要深度定制的原生模块 Expo Go 不支持，此时改用「Development Build」（开发构建，含自定义原生代码的调试包）。本系列前 14 章的内容 Expo Go 基本都能跑。
- **Metro bundler**：RN 的打包工具，类似 Webpack/Vite，开发时负责把 JS 打包推送到设备。

## 常见陷阱与最佳实践

- **Expo Go 不支持所有原生模块**：用到需自建原生的模块时（如某些蓝牙、支付 SDK），需切换到 Development Build。报错信息里出现「native module cannot be found」多半是这个问题。
- **localhost 连不上**：手机访问的是电脑的局域网 IP，不是 localhost。确保同一 Wi-Fi，且电脑防火墙未拦截 8081 端口。
- **iOS 真机需同一 Apple ID**：Expo Go 在 iOS 上要求设备和开发账号满足苹果的签名限制，偶尔需重启 Expo Go。
- **Node 版本过低**：Expo SDK 51+ 要求 Node 18+，用 `node -v` 确认，必要时用 nvm 升级。
- **改了 app.json 不生效**：部分配置（如权限、原生包）需要重启开发服务器甚至重新构建，改完按 `r` 重载试试。
- **不要手动改 ios/ 和 android/**：用 Expo 时这两个目录不存在（prebuild 才生成）。配置应写在 `app.json` 里。

## 速查表

```
任务                         命令
──────────────────────────────────────────────────
创建项目                     npx create-expo-app@latest my-app
启动开发服务器               npx expo start
重载应用（终端）             按 r
切换 Tunnel 模式             按 s
安装 Expo 模块               npx expo install expo-camera
查看 Expo 版本               npx expo --version
打开 iOS 模拟器              按 i
打开 Android 模拟器          按 a
```

## 小结

- React Native 用 React 写**原生**移动应用，不是网页套壳。
- **Expo** 托管了原生开发最繁琐的环境、构建、发布环节，新手无脑选它。
- 通过 `npx create-expo-app` 建项目，`npx expo start` 启动，Expo Go 扫码即可真机调试。
- Fast Refresh 让开发体验接近 Web，保存即见。
- 需要深度原生定制时，用 `prebuild` 随时「弹出」原生工程，不会被困住。

下一章我们正式进入语法，学习 RN 的[核心组件](02-核心组件.md)。
