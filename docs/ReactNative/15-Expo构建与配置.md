# 第 15 章：Expo 构建与配置

## 本章概述

> 当应用走向发布，配置就不再只是「改几行 JS」。应用名、图标、权限、签名、原生插件、环境变量--这些都需要在 `app.json` 里统一管理。本章把 Expo 的配置体系、原生工程生成（prebuild）、云端构建（EAS Build）和配置插件串成一条线。

Expo 项目的「配置面」由 `app.json`（或 `app.config.js`）统一描述，它既是 JS 层读取的配置来源，也是生成原生 iOS/Android 工程的输入。理解这条「配置 → 原生工程 → 构建产物」的链路，是从开发走向发布的关键。

## 15.1 app.json 配置

`app.json` 是 Expo 项目的核心配置文件，创建项目时自动生成。下面是一个较完整的示例：

```json
{
	"expo": {
		"name": "我的应用",
		"slug": "my-app",
		"version": "1.0.0",
		"orientation": "portrait",
		"icon": "./assets/icon.png",
		"userInterfaceStyle": "automatic",
		"splash": {
			"image": "./assets/splash.png",
			"resizeMode": "contain",
			"backgroundColor": "#ffffff"
		},
		"scheme": "myapp",
		"assetBundlePatterns": ["**/*"],
		"ios": {
			"bundleIdentifier": "com.example.myapp",
			"buildNumber": "1",
			"supportsTablet": true,
			"infoPlist": {
				"NSCameraUsageDescription": "用于拍照上传头像"
			}
		},
		"android": {
			"package": "com.example.myapp",
			"versionCode": 1,
			"permissions": ["CAMERA", "READ_EXTERNAL_STORAGE"]
		},
		"plugins": ["expo-camera"],
		"extra": {
			"apiUrl": "https://api.example.com"
		}
	}
}
```

### 顶层字段

| 字段 | 作用 |
| :-- | :-- |
| `name` | 应用显示名（桌面图标下文字） |
| `slug` | 项目唯一标识，用于 Expo 后台 URL，全小写无空格 |
| `version` | 应用版本号（用户可见，如 `1.0.0`） |
| `icon` | 应用图标路径（建议 1024×1024 PNG） |
| `splash` | 启动屏图片、缩放模式、背景色 |
| `orientation` | 屏幕方向：`portrait` / `landscape` / `default` |
| `scheme` | Deep Link 自定义 URL scheme（如 `myapp://`） |
| `userInterfaceStyle` | 跟随系统深浅色：`automatic` / `light` / `dark` |
| `assetBundlePatterns` | 打包时纳入的静态资源 glob |
| `plugins` | Config Plugins 数组，声明要应用的原生配置插件 |
| `extra` | 任意自定义键值对，可通过 `Constants.expoConfig.extra` 在 JS 中读取 |

### ios 字段

```json
"ios": {
	"bundleIdentifier": "com.example.myapp",  // iOS 应用唯一标识（反向域名）
	"buildNumber": "1",                         // 构建号，每次上架递增
	"supportsTablet": true,                     // 是否支持 iPad
	"infoPlist": {                              // 写入 Info.plist 的键值
		"NSCameraUsageDescription": "用于拍照上传头像",
		"NSPhotoLibraryUsageDescription": "用于选择图片"
	}
}
```

- `bundleIdentifier`：iOS 应用的唯一 ID，上架后不可改，需在 Apple Developer 后台注册。
- `buildNumber`：每次提交 App Store 必须递增（字符串）。
- `infoPlist`：直接写入原生 `Info.plist`。权限类描述（`NS*UsageDescription`）是上架审核必查项，缺失会被拒。

### android 字段

```json
"android": {
	"package": "com.example.myapp",            // Android 应用包名
	"versionCode": 1,                           // 构建版本号，整数递增
	"permissions": ["CAMERA", "READ_EXTERNAL_STORAGE"]
}
```

- `package`：Android 包名，需与各应用商店注册一致。
- `versionCode`：整数，每次发布递增，系统据此判断升级。
- `permissions`：Android 危险权限声明。注意：使用 `expo-camera` 等模块的 Config Plugin 时，权限会自动注入，无需重复手写。

## 15.2 app.config.js / app.config.ts：动态配置

`app.json` 是静态 JSON，无法写逻辑。当需要根据环境（开发/生产）、Git 分支、CI 变量动态生成配置时，改用 `app.config.js`（或 TypeScript 版 `app.config.ts`）。

```js
// app.config.js
// 可导出对象，或导出函数（函数接收当前 config，返回最终 config）
module.exports = ({ config }) => {
	return {
		...config,
		name: process.env.NODE_ENV === 'production' ? '我的应用' : '我的应用(dev)',
		version: process.env.APP_VERSION || '0.0.1',
		ios: {
			...config.ios,
			bundleIdentifier:
				process.env.NODE_ENV === 'production'
					? 'com.example.myapp'
					: 'com.example.myapp.dev',
		},
		extra: {
			apiUrl: process.env.API_URL || 'http://localhost:3000',
		},
	};
};
```

> **加载顺序**：Expo 先读 `app.json`（若存在），再以它为参数调用 `app.config.js` 的导出函数。函数返回值才是最终生效的配置。也可以只有 `app.config.js` 不用 `app.json`。

`app.config.ts` 写法类似，但需在 `package.json` 中确保有 TypeScript 支持（Expo 项目默认支持）：

```ts
import { ExpoConfig, ConfigContext } from '@expo/config-types';

export default ({ config }: ConfigContext): ExpoConfig => ({
	...config,
	name: '我的应用',
	extra: {
		apiUrl: process.env.API_URL,
	},
});
```

## 15.3 环境变量管理

环境变量是配置动态化的核心。Expo 的推荐链路是：

1. 用 `.env` 文件存放各环境的变量。
2. `app.config.js` 中通过 `process.env` 读取。
3. 把需要暴露给 JS 运行时的变量放进 `extra` 字段。
4. JS 代码通过 `Constants.expoConfig.extra` 读取。

### .env 文件

```bash
# .env.development
API_URL=http://localhost:3000
APP_VARIANT=dev

# .env.production
API_URL=https://api.example.com
APP_VARIANT=prod
```

> Expo 默认会加载 `.env` 文件。变量名需以 `EXPO_PUBLIC_` 前缀开头才能在 JS 运行时直接通过 `process.env.EXPO_PUBLIC_XXX` 访问（这是 Expo 的「客户端环境变量」机制）。非前缀的变量只能在 `app.config.js` 中读取，不能在 App 代码里直接用。

### app.config.js 读取并暴露

```js
// app.config.js
module.exports = ({ config }) => ({
	...config,
	extra: {
		// 这里读的是 .env 里的任意变量（不限前缀）
		apiUrl: process.env.API_URL,
		appVariant: process.env.APP_VARIANT,
		// 同时暴露给客户端的前缀变量
		eas: {
			projectId: 'your-eas-project-id',
		},
	},
});
```

### JS 中读取

```jsx
import { Constants } from 'expo-constants';

function App() {
	// 读取 app.config.js 里 extra 暴露的值
	const apiUrl = Constants.expoConfig.extra.apiUrl;
	console.log('接口地址：', apiUrl);
}
```

或用客户端环境变量（无需 extra 中转）：

```jsx
// .env 中：EXPO_PUBLIC_API_URL=https://api.example.com
const apiUrl = process.env.EXPO_PUBLIC_API_URL;
```

> **关键区别**：`EXPO_PUBLIC_` 前缀变量在打包时被内联到 JS bundle，客户端可直接读；非前缀变量只在构建时 `app.config.js` 能读到，必须手动放进 `extra` 才能传给 JS。

## 15.4 EAS Build：云端构建

EAS Build 是 Expo 提供的云端构建服务。它解决了「Windows 上没法编译 iOS」「本地配 gradle/Xcode 太麻烦」的痛点--构建在 Expo 云端完成，本地只需一条命令。

### 安装与登录

```bash
# 安装 EAS CLI
npm install -g eas-cli

# 登录 Expo 账号
eas login

# 在项目里初始化 EAS
eas build:configure
# 会生成 eas.json
```

### eas.json 配置

`eas.json` 定义不同的构建 profile（开发、预览、生产）：

```json
{
	"cli": {
		"version": ">= 5.0.0"
	},
	"build": {
		"development": {
			"developmentClient": true,
			"distribution": "internal",
			"android": {
				"gradleCommand": ":app:assembleDebug"
			},
			"ios": {
				"simulator": true
			}
		},
		"preview": {
			"distribution": "internal"
		},
		"production": {
			"autoIncrement": true
		}
	},
	"submit": {
		"production": {}
	}
}
```

| profile | 用途 | 产物 |
| :-- | :-- | :-- |
| `development` | 配合 Development Build 调试 | 含 dev tools 的调试包，装到设备/模拟器 |
| `preview` | 内部测试分发 | 可安装的 apk / ipa，分发给测试人员 |
| `production` | 上架商店 | 签名的 release 包，配合 `eas submit` 提交 |

### 触发构建

```bash
# 构建 Android 生产包
eas build --platform android --profile production

# 构建 iOS 生产包（需 Apple Developer 账号）
eas build --platform ios --profile production

# 同时构建两端
eas build --platform all --profile production

# 只构建，不自动提交商店
eas build --non-interactive
```

构建完成后会得到一个下载链接（apk / ipa）。生产包可继续用 `eas submit` 提交到应用商店。

> **构建时长**：首次构建约 10-20 分钟（需编译原生依赖），后续有缓存会快些。免费账号每月有构建配额。

## 15.5 prebuild：CNG（Continuous Native Generation）

Expo 项目的源码里默认**没有** `ios/` 和 `android/` 目录。原生工程是在构建时根据 `app.json` + Config Plugins **动态生成**的，这套机制叫 CNG（Continuous Native Generation）。

```bash
# 在本地生成原生工程（默认两端都生成）
npx expo prebuild

# 只生成某一端
npx expo prebuild --platform ios
npx expo prebuild --platform android

# 清理后重新生成（原生目录会被删除重建）
npx expo prebuild --clean
```

生成后项目结构变为：

```
my-app/
├── app.json
├── App.js
├── ios/              # ← prebuild 生成，Xcode 工程
│   ├── MyApp.xcodeproj
│   └── ...
├── android/          # ← prebuild 生成，Gradle 工程
│   ├── app/
│   └── build.gradle
└── ...
```

### 何时需要 prebuild

- 用到 Expo Go 不支持的原生模块（需自定义原生代码）。
- 需要修改原生配置（如自定义 `Info.plist`、添加原生 SDK）。
- 使用 Development Build 时（EAS 会自动 prebuild，也可本地先跑）。

> **核心原则**：原生工程的「事实来源」是 `app.json` + Config Plugins，不是 `ios/` `android/` 目录本身。手改这两个目录的内容，下次 `prebuild --clean` 会被覆盖。

## 15.6 Development Build

Development Build 是 Expo 提供的「可调试的原生包」，替代了 Expo Go 在原生能力上的限制。

- **Expo Go**：通用调试 App，内置常用 expo-* 模块，但**不能加任意原生代码**。
- **Development Build**：为你的项目**量身定制**的原生调试包，含你项目的所有原生依赖，可断点调试 JS、加载任意原生模块。

适用场景：项目用到了 Expo Go 不支持的模块（如某些蓝牙、支付、自定义原生模块），但仍想保留 Fast Refresh 等开发体验。

### 创建 Development Build

```bash
# 1. 在 eas.json 里已有 development profile（见 15.4）

# 2. 构建开发包
eas build --profile development --platform android

# 3. 构建完成后安装到设备，然后启动开发服务器
npx expo start --dev-client
```

手机上打开 Development Build App，会自动连接本地开发服务器，体验与 Expo Go 一致，但能跑任意原生模块。

> 即使你的模块 Expo Go 也支持，Development Build 仍是更接近生产环境的调试方式（原生依赖与生产包一致）。

## 15.7 Config Plugins

Config Plugin 是用 JavaScript 修改原生配置的机制。它让你**不手动改** `Info.plist` / `AndroidManifest.xml`，而是用 JS 函数描述改动，prebuild 时自动应用。

### 为什么需要

比如 `expo-camera` 需要在 `Info.plist` 加相机权限描述、在 `AndroidManifest.xml` 加 `<uses-permission>`。手改这些文件后，下次 prebuild 会被覆盖。Config Plugin 把这些改动写成代码，每次 prebuild 都重新应用，保证原生配置可重现。

### 内置插件：声明即生效

大部分 expo-* 模块自带 Config Plugin，只需在 `app.json` 的 `plugins` 数组里声明：

```json
{
	"expo": {
		"plugins": [
			"expo-camera",
			[
				"expo-location",
				{
					"locationAlwaysAndWhenInUsePermission": "持续获取位置以提供导航服务"
				}
			],
			[
				"expo-notifications",
				{
					"icon": "./assets/notification-icon.png",
					"color": "#ffffff"
				}
			]
		]
	}
}
```

- 字符串形式：`"expo-camera"`，用默认配置。
- 数组形式：`["expo-location", { ... }]`，第二项传配置参数。

声明后，`npx expo prebuild` 会自动把这些模块需要的权限、配置项写入原生工程。

> 安装模块时用 `npx expo install expo-camera` 而非 `npm install`，前者会自动把 plugin 加进 `app.json` 的 `plugins` 数组。

### 自定义 Config Plugin

当需要修改原生配置且没有现成插件时，可写一个本地插件。下面是一个给 `Info.plist` 加自定义键值的简单示例：

```js
// plugins/withCustomPlist.js
// 自定义 Config Plugin：往 iOS Info.plist 写一个自定义键
const { withInfoPlist } = require('@expo/config-plugins');

module.exports = function withCustomPlist(config) {
	return withInfoPlist(config, (config) => {
		config.modResults.MyCustomKey = 'HelloFromPlugin';
		return config;
	});
};
```

在 `app.json` 中引用（本地文件用相对路径）：

```json
{
	"expo": {
		"plugins": ["./plugins/withCustomPlist.js"]
	}
}
```

> 常用的修改入口：`withInfoPlist`（iOS）、`withAndroidManifest`（Android）、`withAppDelegate`（iOS 入口）、`withMainApplication`（Android 入口）。这些是 `@expo/config-plugins` 提供的修饰器函数。

## 15.8 SDK 升级

Expo SDK 每隔几个月发布一个版本，升级流程已高度自动化：

```bash
# 1. 安装最新版 expo 包
npm install expo@latest

# 2. 自动把所有依赖升级到与新版 SDK 兼容的版本
npx expo install --fix

# 3. （若已有 ios/ android/）清理后重新生成原生工程
npx expo prebuild --clean
```

`npx expo install --fix` 会读取新版 SDK 的兼容版本表，把 `react-native`、`react`、`expo-*` 等依赖统一升到兼容版本，避免手动试错。

> 升级前建议用 Git 建分支，升级后跑一遍完整功能回归。大版本 SDK 升级（如 50→51）可能涉及 Breaking Changes，需看官方 `CHANGELOG`。

## 15.9 常见坑与对应解法

- **手改 ios/android 后被 prebuild 覆盖**：原生工程的「事实来源」是 `app.json` + Config Plugins。所有原生改动都要写成 Config Plugin 或在 `app.json` 里配置，不要直接手改原生文件。
- **环境变量在 JS 里读不到**：非 `EXPO_PUBLIC_` 前缀的变量只在 `app.config.js` 中可读，必须放进 `extra` 字段才能在 JS 中通过 `Constants.expoConfig.extra` 访问。
- **改了 app.json 不生效**：纯 JS 配置（如 `name`、`extra`）重启开发服务器即可；涉及原生配置的（`plugins`、`ios`、`android`）需重新 prebuild / 重新构建 Development Build。
- **EAS Build 卡在 iOS 签名**：首次构建 iOS 需登录 Apple Developer 账号并生成签名。按 `eas build` 交互提示操作即可，Expo 会自动管理 provisioning profile。
- **plugins 数组顺序**：某些插件有依赖顺序（如 `expo-notifications` 建议在 `expo-camera` 之前）。遇到冲突时调整顺序或看模块文档。
- **slug 与 bundleIdentifier 后期改不了**：`slug` 关联 Expo 后台项目，`bundleIdentifier`/`package` 关联应用商店记录。上架后改动会被当作新应用。务必在首次发布前确定。

## 速查表

```
配置文件              作用
──────────────────────────────────────────────────────────
app.json              静态配置（应用名、图标、权限、插件等）
app.config.js/.ts     动态配置（读环境变量、按条件生成）
eas.json              EAS Build 的 profile 定义（dev/preview/prod）
.env                  环境变量文件
```

```
任务                         命令
──────────────────────────────────────────────────────────
生成原生工程                 npx expo prebuild
清理后重新生成               npx expo prebuild --clean
构建云端包                   eas build --profile <p> --platform <p>
构建 Development Build       eas build --profile development
升级 SDK                     npm i expo@latest && npx expo install --fix
启动 dev client              npx expo start --dev-client
```

```
环境变量访问方式
──────────────────────────────────────────────────────────
app.config.js 中            process.env.ANY_VAR（不限前缀，仅构建时）
JS 运行时（直接）            process.env.EXPO_PUBLIC_XXX（前缀变量，打包内联）
JS 运行时（经 extra）        Constants.expoConfig.extra.xxx（app.config.js 暴露）
```

## 小结

- `app.json` 是 Expo 配置中心，`app.config.js` 在其上提供动态能力，环境变量通过 `extra` 或 `EXPO_PUBLIC_` 前缀传给 JS。
- `prebuild`（CNG）按配置生成原生工程，原生改动的正确方式是 Config Plugin，不是手改 `ios/` `android/`。
- `EAS Build` 把构建搬到云端，`eas.json` 的 profile 区分开发、预览、生产三种产物。
- Development Build 替代 Expo Go 的原生限制，能跑任意原生模块同时保留 Fast Refresh。

下一章我们学习如何用 [Jest 与 React Native Testing Library](16-测试.md) 为组件写单元测试和集成测试。
