# 第 12 章：设备能力与 Expo 模块

## 本章概述

> 移动应用区别于网页的一大能力，是直接调用设备的相机、相册、定位、通知、震动等原生功能。本章解决的问题是：如何用 Expo 的 expo-\* 模块统一访问这些设备能力，以及如何正确处理移动平台的权限模型。

React Native 本身只内置了少量基础组件和 API（如 `Platform`、`StatusBar`、`Linking`）。绝大多数设备能力通过社区或 Expo 官方提供的原生模块来实现。Expo 维护了一套 `expo-*` 命名的模块库，API 风格统一、文档完善、与 Expo Go 良好集成，是首选方案。

## 12.1 Expo SDK 模块体系

Expo 把常用的原生能力封装成一个个独立的 npm 包，统称为 **Expo modules**。它们有几个共同特点：

- 包名以 `expo-` 开头，如 `expo-camera`、`expo-location`、`expo-notifications`。
- 统一的安装方式：`npx expo install <package>`（不是 `npm install`，因为 `expo install` 会自动选与当前 SDK 版本兼容的版本）。
- API 风格一致：多为 `requestXxxPermissionsAsync()` 请求权限、`launchXxxAsync()` 或 `getXxxAsync()` 调用功能，返回 Promise。
- 大多数在 Expo Go 中可直接运行，少数高级功能需 Development Build。

```bash
# 安装某个模块的标准命令
npx expo install expo-camera expo-image-picker
```

> **为什么用 `npx expo install` 而非 `npm install`**：前者会读取当前项目的 Expo SDK 版本，自动安装与之兼容的模块版本，避免版本不匹配导致的原生 API 报错。

常用模块速览：

| 模块                 | 能力             | Expo Go 支持 |
| :------------------- | :--------------- | :----------- |
| expo-image-picker    | 选相册 / 拍照取图 | 是           |
| expo-camera          | 相机预览与拍照   | 是（高级功能需 Dev Build） |
| expo-location        | 定位             | 是（后台定位需 Dev Build） |
| expo-notifications   | 本地 / 推送通知  | 是           |
| expo-haptics         | 震动反馈         | 是           |
| expo-media-library   | 保存到相册       | 是           |
| expo-file-system     | 文件读写         | 是           |
| expo-secure-store    | 加密存储         | 是           |
| expo-av              | 音视频播放录制   | 是           |
| expo-brightness      | 屏幕亮度         | 是           |

## 12.2 权限模型

iOS 和 Android 都采用**运行时权限**模型：用户在 App 运行到某个功能时才被询问是否授权，而非安装时一次全给。这意味着：

1. 调用需要权限的能力前，必须先请求权限。
2. 用户可能拒绝，App 必须优雅处理。
3. 用户拒绝后再次请求，系统不会弹窗（iOS 尤其如此），需引导用户去系统设置开启。

标准模式如下：

```jsx
import { Alert, Button, View, Text, Linking } from 'react-native';
import * as ImagePicker from 'expo-image-picker';

async function pickImage() {
	// 1. 请求权限
	const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
	if (status !== 'granted') {
		// 2. 被拒绝：引导用户去设置
		Alert.alert('权限不足', '请在设置中开启相册访问权限', [
			{ text: '取消' },
			{ text: '去设置', onPress: () => Linking.openSettings() },
		]);
		return;
	}
	// 3. 已授权：调用功能
	const result = await ImagePicker.launchImageLibraryAsync();
	// ...
}
```

> **关键点**：权限请求的 API 命名因模块而异，但都遵循 `requestXxxPermissionsAsync` 的模式，返回值里有 `status` 字段，值为 `'granted'`（已授权）或 `'denied'`/`'undetermined'` 等。判断时统一用 `status !== 'granted'`。

## 12.3 expo-image-picker：相册与拍照

`expo-image-picker` 让用户从相册选图或拍照，返回图片的本地 `uri`。这是最常用的设备能力之一。

```bash
npx expo install expo-image-picker
```

### 选相册图片

```jsx
import { useState } from 'react';
import { Button, Image, View, StyleSheet, Alert, Linking } from 'react-native';
import * as ImagePicker from 'expo-image-picker';

export default function App() {
	const [imageUri, setImageUri] = useState(null);

	const pickImage = async () => {
		// 请求相册权限
		const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
		if (status !== 'granted') {
			Alert.alert('需要相册权限', '请在设置中开启', [
				{ text: '去设置', onPress: () => Linking.openSettings() },
			]);
			return;
		}
		// 打开相册
		const result = await ImagePicker.launchImageLibraryAsync({
			mediaTypes: ImagePicker.MediaTypeOptions.Images,  // 仅图片
			allowsEditing: true,        // 允许裁剪
			aspect: [1, 1],             // 裁剪框比例
			quality: 0.8,               // 压缩质量 0-1
		});
		if (!result.canceled) {
			setImageUri(result.assets[0].uri);
		}
	};

	return (
		<View style={styles.container}>
			<Button title="选择图片" onPress={pickImage} />
			{imageUri && <Image source={{ uri: imageUri }} style={styles.image} />}
		</View>
	);
}

const styles = StyleSheet.create({
	container: { flex: 1, justifyContent: 'center', alignItems: 'center' },
	image: { width: 200, height: 200, marginTop: 20, borderRadius: 8 },
});
```

> **返回结构**：`launchImageLibraryAsync` 返回 `{ canceled, assets }`。用户取消时 `canceled` 为 `true`；选了图则 `assets` 是数组，每个元素含 `uri`、`width`、`height`、`fileName` 等。注意是数组（可多选），取第一张用 `assets[0]`。

### 调用相机拍照

`launchCameraAsync` 直接调起系统相机：

```jsx
const takePhoto = async () => {
	const { status } = await ImagePicker.requestCameraPermissionsAsync();
	if (status !== 'granted') {
		Alert.alert('需要相机权限');
		return;
	}
	const result = await ImagePicker.launchCameraAsync({
		allowsEditing: true,
		quality: 0.8,
	});
	if (!result.canceled) {
		setImageUri(result.assets[0].uri);
	}
};
```

> **iOS 模拟器没有相机**，`launchCameraAsync` 会报错。需在真机或 Android 模拟器测试。

## 12.4 expo-camera：相机预览

`expo-image-picker` 的 `launchCameraAsync` 只能调起系统相机 App 拍一张。若你想在自己的界面里**实时显示相机预览**（如扫码、自定义拍摄 UI），需要 `expo-camera`。

```bash
npx expo install expo-camera
```

```jsx
import { useState, useRef, useEffect } from 'react';
import { Button, View, Text, StyleSheet } from 'react-native';
import { Camera, CameraType } from 'expo-camera';

export default function App() {
	const [hasPermission, setHasPermission] = useState(null);
	const cameraRef = useRef(null);
	const [type, setType] = useState(CameraType.back);

	// 请求相机权限（挂载时）
	useEffect(() => {
		(async () => {
			const { status } = await Camera.requestCameraPermissionsAsync();
			setHasPermission(status === 'granted');
		})();
	}, []);

	if (hasPermission === null) return <View />;
	if (hasPermission === false) return <Text>无相机权限</Text>;

	const takePicture = async () => {
		if (cameraRef.current) {
			const photo = await cameraRef.current.takePictureAsync();
			console.log(photo.uri);  // 照片本地路径
		}
	};

	return (
		<View style={styles.container}>
			<Camera
				ref={cameraRef}
				style={styles.camera}
				type={type}        // 前置 / 后置
				ratio="16:9"       // 预览比例
			>
				<View style={styles.controls}>
					<Button
						title="切换摄像头"
						onPress={() =>
							setType(type === CameraType.back ? CameraType.front : CameraType.back)
						}
					/>
					<Button title="拍照" onPress={takePicture} />
				</View>
			</Camera>
		</View>
	);
}

const styles = StyleSheet.create({
	container: { flex: 1 },
	camera: { flex: 1 },
	controls: {
		flex: 1,
		backgroundColor: 'transparent',
		flexDirection: 'row',
		justifyContent: 'space-between',
		alignItems: 'flex-end',
		margin: 20,
	},
});
```

> **Expo Go 支持情况**：`expo-camera` 的预览、拍照、扫码在 Expo Go 中可用。但若要用到 `Camera` 的高级功能（如自定义视频录制参数、部分原生配置），需 Development Build。简单拍照/扫码 Expo Go 足够。

### 扫码

`expo-camera` 内置扫码能力，设 `onBarCodeScanned` 回调即可：

```jsx
<Camera
	style={styles.camera}
	onBarCodeScanned={({ data, type }) => {
		console.log('扫到：', data, type);
		// 扫到一个后通常要停止，避免重复触发
	}}
/>
```

## 12.5 expo-location：定位

```bash
npx expo install expo-location
```

```jsx
import { useState } from 'react';
import { Button, Text, View, StyleSheet, Alert, Linking } from 'react-native';
import * as Location from 'expo-location';

export default function App() {
	const [location, setLocation] = useState(null);

	const getLocation = async () => {
		// 请求前台定位权限
		const { status } = await Location.requestForegroundPermissionsAsync();
		if (status !== 'granted') {
			Alert.alert('需要定位权限', '请到设置开启', [
				{ text: '去设置', onPress: () => Linking.openSettings() },
			]);
			return;
		}
		// 获取当前位置
		const pos = await Location.getCurrentPositionAsync({
			accuracy: Location.Accuracy.High,  // 精度
		});
		setLocation({
			latitude: pos.coords.latitude,
			longitude: pos.coords.longitude,
		});
	};

	return (
		<View style={styles.container}>
			<Button title="获取定位" onPress={getLocation} />
			{location && (
				<Text>
					纬度 {location.latitude.toFixed(4)}，经度 {location.longitude.toFixed(4)}
				</Text>
			)}
		</View>
	);
}

const styles = StyleSheet.create({
	container: { flex: 1, justifyContent: 'center', alignItems: 'center' },
});
```

**前台 vs 后台定位**：

- `requestForegroundPermissionsAsync`：App 在前台时定位，Expo Go 支持。
- `requestBackgroundPermissionsAsync`：App 在后台也能定位（如导航类），需在 `app.json` 配 `ios.infoPlist.UIBackgroundModes: ['location']`，且**需 Development Build**（Expo Go 不支持后台定位）。

> **定位精度与耗时**：`accuracy` 越高定位越慢越耗电。仅需大致位置时用 `Location.Accuracy.Balanced`。

### 监听位置变化

```jsx
// 订阅位置更新
const subscription = await Location.watchPositionAsync(
	{ accuracy: Location.Accuracy.High, timeInterval: 5000, distanceInterval: 10 },
	(location) => {
		console.log('新位置：', location.coords);
	}
);
// 不用时取消订阅
subscription.remove();
```

## 12.6 expo-notifications：通知

```bash
npx expo install expo-notifications
```

通知分两种：**本地通知**（App 自己定时触发，无需服务器）和**远程推送通知**（由服务器通过 APNs/FCM 推送）。本地通知足够做闹钟、提醒类功能。

### 请求通知权限

```jsx
import * as Notifications from 'expo-notifications';
import { Alert, Linking } from 'react-native';

async function registerForPushNotifications() {
	const { status: existing } = await Notifications.getPermissionsAsync();
	let finalStatus = existing;
	if (existing !== 'granted') {
		const { status } = await Notifications.requestPermissionsAsync();
		finalStatus = status;
	}
	if (finalStatus !== 'granted') {
		Alert.alert('通知权限被拒绝', '请到设置开启', [
			{ text: '去设置', onPress: () => Linking.openSettings() },
		]);
		return;
	}
	// 获取推送 token（远程推送用）
	const token = (await Notifications.getExpoPushTokenAsync()).data;
	console.log('Push token:', token);
}
```

### 配置通知行为

通知到达时怎么显示，需配置 `setNotificationHandler`（通常在 App 顶层调用一次）：

```jsx
Notifications.setNotificationHandler({
	handleNotification: async () => ({
		shouldShowAlert: true,       // 显示横幅
		shouldPlaySound: true,       // 播放声音
		shouldSetBadge: false,       // 是否设置角标
	}),
});
```

### 调度本地通知

```jsx
async function scheduleReminder() {
	await Notifications.scheduleNotificationAsync({
		content: {
			title: '该喝水了',
			body: '保持水分，每小时一杯',
			sound: true,
		},
		trigger: { seconds: 5 },  // 5 秒后触发
	});
}
```

`trigger` 支持多种形式：`{ seconds: N }` 延迟 N 秒、`{ date: new Date(...) }` 指定时间、`{ repeats: true, ... }` 重复。详细参数见官方文档。

> **Android 通知渠道**：Android 8+ 要求通知注册到 channel。`expo-notifications` 在调度时会自动创建默认 channel，多数场景无需手动配。需要自定义渠道时用 `Notifications.setNotificationChannelAsync`。

> **远程推送**：本地通知不需要服务器，但若要做「服务端推消息给用户」（如聊天、运营推送），需集成 APNs/FCM 或用 Expo Push Notifications 服务（`getExpoPushTokenAsync` 拿到的 token 配合 Expo 的推送 API，是最简方案）。这部分超出本章范围。

## 12.7 expo-haptics：震动反馈

`expo-haptics` 是少数**不需要权限**的模块--震动反馈属于轻量交互，无需用户授权。

```bash
npx expo install expo-haptics
```

```jsx
import { Button, View, StyleSheet } from 'react-native';
import * as Haptics from 'expo-haptics';

export default function App() {
	return (
		<View style={styles.container}>
			<Button
				title="轻击反馈"
				onPress={() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)}
			/>
			<Button
				title="成功通知"
				onPress={() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)}
			/>
			<Button
				title="选择反馈"
				onPress={() => Haptics.selectionAsync()}
			/>
		</View>
	);
}

const styles = StyleSheet.create({
	container: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12 },
});
```

三类反馈：

| API                      | 用途             | 参数                                |
| :----------------------- | :--------------- | :---------------------------------- |
| `impactAsync(style)`     | 物理碰撞感       | Light / Medium / Heavy / Rigid / Soft |
| `notificationAsync(type)`| 操作结果反馈     | Success / Warning / Error           |
| `selectionAsync()`       | 选项切换轻微反馈 | 无参数                              |

> **震动在 iOS 模拟器上无效**，需真机测试。Android 上震动效果取决于设备振动马达。

## 12.8 权限请求标准模式

把各模块的权限处理归纳成统一模式，可封装成工具函数复用：

```jsx
import { Alert, Linking } from 'react-native';

/**
 * 通用权限请求封装
 * @param requestFn  权限请求函数，返回 { status }
 * @param action      权限通过后执行的操作
 * @param label       权限名称（用于提示文案）
 */
async function withPermission(requestFn, action, label) {
	const { status } = await requestFn();
	if (status !== 'granted') {
		Alert.alert(
			'权限不足',
			`需要${label}权限才能使用此功能，请到设置开启`,
			[
				{ text: '取消' },
				{ text: '去设置', onPress: () => Linking.openSettings() },
			]
		);
		return;
	}
	await action();
}
```

调用示例：

```jsx
withPermission(
	() => ImagePicker.requestCameraPermissionsAsync(),
	() => takePhoto(),
	'相机'
);
```

> **要点回顾**：
> 1. **先请求，再使用**：所有需要权限的能力都必须先调 `requestXxxPermissionsAsync`。
> 2. **判断 status**：`'granted'` 才能继续，否则引导去设置。
> 3. **iOS 拒绝后不弹窗**：用户拒绝过一次，系统不再弹权限对话框，只能引导去 `Linking.openSettings()`。
> 4. **用时请求而非启动时批量请求**：用户触达某功能时才请求，避免一上来弹一堆权限框吓退用户。

## 12.9 Expo Go vs Development Build

Expo Go 内置了一批常用 expo-\* 模块，开箱即用。但有少数能力需要自定义原生代码，Expo Go 无法满足，此时需构建 **Development Build**（含项目所需原生代码的调试包）。

| 能力                                | Expo Go | Development Build |
| :---------------------------------- | :-----: | :---------------: |
| 相册选图（image-picker）            | 是      | 是                |
| 相机基础预览/拍照（camera）         | 是      | 是                |
| 相机高级功能（自定义视频编码等）    | 否      | 是                |
| 前台定位（location）                | 是      | 是                |
| 后台定位（location）                | 否      | 是                |
| 本地通知（notifications）           | 是      | 是                |
| 远程推送（notifications）           | 部分    | 是（完整）        |
| 震动（haptics）                     | 是      | 是                |
| 第三方 SDK（蓝牙、支付等）          | 否      | 是                |

构建 Development Build：

```bash
# 安装 EAS CLI
npm install -g eas-cli

# 登录 Expo 账号
eas login

# 在项目内初始化 EAS 配置
eas build:configure

# 构建开发包（iOS 需付费 Apple 账号；Android 可直接构建）
eas build --profile development --platform android
```

构建完成后在设备上安装 Development Build，再用 `npx expo start --dev-client` 启动开发服务器连接它。开发体验与 Expo Go 几乎一致，但能跑任意原生模块。

> **何时切换**：先用 Expo Go 开发，遇到某个模块报「native module not found」或文档明确标注「requires development build」时再切。前 14 章的内容基本都能在 Expo Go 跑。

## 常见陷阱与最佳实践

- **忘记请求权限直接调用导致崩溃**：所有需要权限的 API（相机、定位、通知、相册等）必须先 `requestXxxPermissionsAsync`，否则在 iOS 上直接报错。养成「调用前先请求」的习惯。
- **未处理权限拒绝**：用户拒绝权限后 App 没有兜底，要么崩溃要么卡死。一定要判断 `status`，拒绝时给提示并引导去设置。
- **iOS 拒绝后反复请求**：iOS 上用户拒绝一次后，`requestPermissionsAsync` 不再弹窗，直接返回 `denied`。不要再循环请求，直接 `Linking.openSettings()`。
- **在 iOS 模拟器上测相机**：iOS 模拟器没相机硬件，调用 `launchCameraAsync` 或 `<Camera>` 会崩。改用 Android 模拟器或真机。
- **用 `npm install` 而非 `npx expo install`**：导致装的版本与 SDK 不匹配，运行时报原生模块找不到。统一用 `npx expo install`。
- **后台定位未配置 app.json**：后台定位需在 `app.json` 的 `expo.ios.infoPlist` 加 `UIBackgroundModes: ['location']`，Android 加对应权限，且需 Development Build。
- **通知不显示**：前台时通知默认不弹横幅，需配 `Notifications.setNotificationHandler` 让 `shouldShowAlert: true`。Android 还需通知 channel。
- **过度请求权限**：App 一启动就请求全部权限很糟。应在用户触达某功能时再请求，并说明为何需要。

## 速查表

```
模块安装
──────────────────────────────────────────────────
npx expo install expo-camera      # 安装指定模块（自动匹配 SDK 版本）

权限请求标准模式
──────────────────────────────────────────────────
const { status } = await XxxModule.requestXxxPermissionsAsync();
if (status !== 'granted') {
  Alert.alert('去设置开启权限');
  Linking.openSettings();
  return;
}
// 调用功能

常用模块 API
──────────────────────────────────────────────────
expo-image-picker:
  launchImageLibraryAsync()       选相册
  launchCameraAsync()             拍照
  返回 { canceled, assets[] }

expo-camera:
  <Camera ref={...} />            预览组件
  cameraRef.takePictureAsync()    拍照
  onBarCodeScanned                扫码回调

expo-location:
  getCurrentPositionAsync()       单次定位
  watchPositionAsync()            监听位置
  前台 / 后台权限分开请求

expo-notifications:
  scheduleNotificationAsync()     本地通知
  getExpoPushTokenAsync()         推送 token
  setNotificationHandler()        配置显示行为

expo-haptics（免权限）:
  impactAsync(style)              碰撞反馈
  notificationAsync(type)         结果反馈
  selectionAsync()                选择反馈

Expo Go 不支持（需 Development Build）
──────────────────────────────────────────────────
后台定位、相机高级功能、远程推送完整功能、第三方 SDK
```

## 小结

- Expo 把设备能力封装成 `expo-*` 模块，统一用 `npx expo install` 安装，API 风格一致。
- **权限模型**是核心：调用能力前先 `requestXxxPermissionsAsync`，判断 `status === 'granted'`，拒绝时引导用户去 `Linking.openSettings()`。
- 常用模块：`expo-image-picker`（相册/拍照）、`expo-camera`（相机预览/扫码）、`expo-location`（定位）、`expo-notifications`（通知）、`expo-haptics`（震动，免权限）。
- 多数模块 Expo Go 可用；后台定位、相机高级功能、第三方 SDK 需 Development Build。
- 权限要在「用户用到时」请求，而非启动时批量请求。

下一章我们学习如何让界面动起来，进入[动画](13-动画.md)。
