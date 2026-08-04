# 第 20 章：JSBridge 通用协议案例集

## 本章概述

> 上一章设计了 JSBridge 的骨架：`window.bridge.call(action, data) -> Promise`，把 `postMessage` 升级为 RPC。但骨架离生产还差一本「协议字典」--到底有哪些 action、参数长什么样、返回什么、RN 端怎么实现。本章就是这本字典，按业务域（用户、存储、路由、设备、媒体）给出常用 action 的标准协议与可落地代码，可直接复用到自己的 Hybrid 容器。

本章是第 19 章的实战补充，所有案例复用同一套消息格式：

```
请求  { kind: 'request',  id, action, data }
响应  { kind: 'response', id, result | error }
事件  { kind: 'event',    name, data }
```

> **运行环境**：Expo SDK 51+ / RN 0.74+ / React 18。本章涉及的原生模块（`expo-haptics`、`expo-clipboard`、`expo-image-picker`、`expo-sharing`、`expo-device`、`expo-camera`、`react-native-view-shot`、`@react-native-async-storage/async-storage`、`@react-native-community/netinfo`）在 Expo Go 中均可直接使用，无需 Development Build。

## 20.1 协议规范回顾

### 三种消息格式

复用 19 章定义，简述如下：

- **请求**（H5 -> RN）：`{ kind: 'request', id, action, data }`，`id` 为自增序号，`action` 为能力名，`data` 为参数对象。
- **响应**（RN -> H5）：`{ kind: 'response', id, result }` 或 `{ kind: 'response', id, error }`，靠 `id` 关联回请求。
- **事件**（RN -> H5 主动推送）：`{ kind: 'event', name, data }`，无对应请求，单向广播。

### action 命名规范

采用 `domain.method` 两段式命名，按业务域分组，避免冲突：

```
user.getInfo      user.getToken      user.logout
storage.get       storage.set        storage.remove
route.navigate    route.back         route.replace
device.vibrate    device.captureScreen  device.getInfo
device.clipboard.write  device.clipboard.read  device.scanCode
media.pickImage   media.share        media.previewImage
app.refresh
```

- `domain` 是能力域（`user`/`storage`/`device`...），`method` 是具体操作。
- 全小写驼峰，避免大小写歧义（`getUserInfo` 与 `getuserinfo` 谁也没法保证一致）。
- 同域内方法聚集，便于按 domain 拆分 handler 模块（见 20.9）。

### 参数与返回值约定

- `data` 永远是对象（`{}`），即使无参数也传空对象，避免 `null`/`undefined` 引起的解析歧义。
- `result` 永远是对象，如 `{ value: 'xxx' }` 而非裸字符串，便于后续扩展字段。
- `error` 统一为 `{ code, message }` 结构（早期可只传 `message` 字符串，但建议直接用结构化对象）。

### 错误码规范

约定一组语义化错误码，H5 端可据此做差异化处理（如权限拒绝时引导用户去设置）：

```
PERMISSION_DENIED    权限被拒（相机、相册等）
NOT_FOUND            资源不存在（storage.get 的 key 不存在）
CANCELLED            用户主动取消（选图、扫码中途退出）
UNAUTHORIZED         未登录或 token 失效（user.getToken 时）
UNSUPPORTED          当前平台/环境不支持该能力
BRIDGE_ERROR         通用业务错误
```

错误响应示例：

```json
{ "kind": "response", "id": 3, "error": { "code": "PERMISSION_DENIED", "message": "用户拒绝相机权限" } }
```

## 20.2 用户与账号

### user.getInfo

**协议定义**

- action：`user.getInfo`
- 请求 data：`{}`
- 响应 result：`{ id: string, name: string, avatar: string }`
- 错误：未登录时返回 `{ code: 'UNAUTHORIZED', message: '未登录' }`

**RN 端 handler**

```jsx
import AsyncStorage from '@react-native-async-storage/async-storage';

// 从 AsyncStorage 读取登录用户信息（生产中通常放 React Context + 内存缓存）
async function getUserInfo() {
	const raw = await AsyncStorage.getItem('currentUser');
	if (!raw) {
		const err = new Error('未登录');
		err.code = 'UNAUTHORIZED';
		throw err;
	}
	return JSON.parse(raw); // { id, name, avatar }
}

// 注册到 handlers
const userHandlers = {
	'user.getInfo': getUserInfo,
};
```

**H5 端调用**

```js
const user = await window.bridge.call('user.getInfo');
console.log(user.id, user.name, user.avatar);
```

### user.getToken

**协议定义**

- action：`user.getToken`
- 请求 data：`{ scope?: string }`（可选，标识用途，便于审计）
- 响应 result：`{ token: string, expireAt: number }`
- 错误：未登录 `UNAUTHORIZED`；来源不被信任 `BRIDGE_ERROR`

> **安全提示**：token 是敏感信息，不能任意下发给所有 H5。RN 端必须校验当前 WebView 加载的 URL origin 是否在白名单内（见 20.9 权限控制）。

**RN 端 handler**

```jsx
import * as SecureStore from 'expo-secure-store';

async function getUserToken(data, ctx) {
	// ctx 携带来源信息（当前 WebView 的 uri），用于权限校验
	if (!ctx.trustedOrigin) {
		const err = new Error('来源不可信，拒绝下发 token');
		err.code = 'BRIDGE_ERROR';
		throw err;
	}
	const token = await SecureStore.getItemAsync('userToken');
	if (!token) {
		const err = new Error('未登录');
		err.code = 'UNAUTHORIZED';
		throw err;
	}
	return { token, expireAt: Date.now() + 7200 * 1000 };
}
```

**H5 端调用**

```js
const { token } = await window.bridge.call('user.getToken', { scope: 'order' });
fetch('/api/orders', { headers: { Authorization: `Bearer ${token}` } });
```

### user.logout

**协议定义**

- action：`user.logout`
- 请求 data：`{}`
- 响应 result：`{ success: true }`
- 副作用：RN 清理 token 后，向所有 WebView 广播 `loginChanged` 事件（见 20.6）

**RN 端 handler**

```jsx
import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';

async function userLogout() {
	await SecureStore.deleteItemAsync('userToken');
	await AsyncStorage.removeItem('currentUser');
	return { success: true };
}

// 调用后由容器层 emit('loginChanged', { logged: false })
```

**H5 端调用**

```js
await window.bridge.call('user.logout');
// 后续监听 loginChanged 事件清理本地状态（见 20.6）
```

## 20.3 数据持久化存储

### 为什么 H5 不直接用 localStorage

WebView 自带的 `localStorage` 在 RN 容器中有三个坑：

1. **iOS WKWebView 默认不持久化**：App 重启后 `localStorage` 数据丢失（需配置 `websiteDataStore` 才能持久，Expo 默认不开）。
2. **跨 WebView 不共享**：不同 WebView 实例各自独立存储，无法在多个 H5 页面间共享登录态、配置等。
3. **清缓存即清空**：用户在系统设置里「清除网站数据」会一并清掉。

因此生产中通常**统一走 RN 的 AsyncStorage / SecureStore**，由 Bridge 暴露给 H5，保证持久化、跨页面共享、与原生登录态一致。

### storage.get / storage.set / storage.remove

**协议定义**

```
storage.get     data: { key: string }              result: { value: any | null }
storage.set     data: { key: string, value: any }  result: { success: true }
storage.remove  data: { key: string }              result: { success: true }
```

- key 不存在时 `storage.get` 返回 `{ value: null }`，不报错。
- value 只能是可 JSON 序列化的值（字符串、数字、对象、数组）。

**RN 端 handler**

```jsx
import AsyncStorage from '@react-native-async-storage/async-storage';

const storageHandlers = {
	'storage.get': async ({ key }) => {
		const raw = await AsyncStorage.getItem(key);
		// 存时 stringify，取时 parse，统一为原类型
		return { value: raw ? JSON.parse(raw) : null };
	},
	'storage.set': async ({ key, value }) => {
		await AsyncStorage.setItem(key, JSON.stringify(value));
		return { success: true };
	},
	'storage.remove': async ({ key }) => {
		await AsyncStorage.removeItem(key);
		return { success: true };
	},
};
```

**H5 端调用**

```js
// 写
await window.bridge.call('storage.set', { key: 'cart', value: { items: [1, 2, 3] } });
// 读
const { value } = await window.bridge.call('storage.get', { key: 'cart' });
// 删
await window.bridge.call('storage.remove', { key: 'cart' });
```

> 敏感数据（token、密码）应走 `expo-secureStore` 而非 AsyncStorage，对应一个独立的 `secure.get/set` 域，且仅对可信 H5 开放。

## 20.4 路由导航

H5 调原生跳转原生页面，或原生通知 H5 路由变化，双向都要支持。

### route.navigate / route.back / route.replace

**协议定义**

```
route.navigate  data: { name: string, params?: object }  result: { success: true }
route.back      data: {}                                  result: { success: true }
route.replace   data: { name: string, params?: object }  result: { success: true }
```

- `name` 为原生路由名（React Navigation 的 route name）。
- `params` 透传给目标页面。

**RN 端 handler**

```jsx
// navigation 由容器组件通过 props 注入
function makeRouteHandlers(navigation) {
	return {
		'route.navigate': async ({ name, params }) => {
			navigation.navigate(name, params || {});
			return { success: true };
		},
		'route.back': async () => {
			navigation.goBack();
			return { success: true };
		},
		'route.replace': async ({ name, params }) => {
			navigation.replace(name, params || {});
			return { success: true };
		},
	};
}
```

**H5 端调用**

```js
// 跳原生商品详情页
await window.bridge.call('route.navigate', { name: 'ProductDetail', params: { id: 123 } });
// 返回上一页
await window.bridge.call('route.back');
```

### 反向事件：routeChange

**协议定义**

- 事件 name：`routeChange`
- 事件 data：`{ name: string, params: object }`（当前原生路由信息）

**RN 端发射**

```jsx
import { useFocusEffect } from '@react-navigation/native';

// 在容器组件中监听原生路由变化，推给 H5
useFocusEffect(() => {
	emit('routeChange', { name: route.name, params: route.params || {} });
});
```

**H5 端监听**

```js
// H5 内部 SPA 路由可据此联动（如原生切到「消息」tab，H5 同步切到消息列表）
window.bridge.on('routeChange', ({ name, params }) => {
	if (name === 'Message') {
		spaRouter.push('/message');
	}
});
```

## 20.5 设备能力

### device.vibrate

**协议定义**

- action：`device.vibrate`
- 请求 data：`{ pattern: 'light' | 'medium' | 'heavy' | 'selection' | 'success' | 'warning' | 'error' }`
- 响应 result：`{ success: true }`

**RN 端 handler**

```jsx
import * as Haptics from 'expo-haptics';

const PATTERN_MAP = {
	light: Haptics.ImpactFeedbackStyle.Light,
	medium: Haptics.ImpactFeedbackStyle.Medium,
	heavy: Haptics.ImpactFeedbackStyle.Heavy,
};

const deviceHandlers = {
	'device.vibrate': async ({ pattern = 'light' }) => {
		if (pattern === 'selection') {
			await Haptics.selectionAsync();
		} else if (['success', 'warning', 'error'].includes(pattern)) {
			await Haptics.notificationAsync(Haptics.NotificationFeedbackType[pattern]);
		} else {
			await Haptics.impactAsync(PATTERN_MAP[pattern] || PATTERN_MAP.light);
		}
		return { success: true };
	},
};
```

**H5 端调用**

```js
await window.bridge.call('device.vibrate', { pattern: 'medium' });
```

### device.captureScreen

**协议定义**

- action：`device.captureScreen`
- 请求 data：`{ target?: 'screen' | 'view' }`（默认 screen）
- 响应 result：`{ uri: string, width: number, height: number }`
- 错误：`PERMISSION_DENIED`

**RN 端 handler**

```jsx
import { captureScreen } from 'react-native-view-shot';

deviceHandlers['device.captureScreen'] = async () => {
	try {
		const uri = await captureScreen({ format: 'jpg', quality: 0.9 });
		return { uri };
	} catch (e) {
		const err = new Error('截图失败');
		err.code = 'BRIDGE_ERROR';
		throw err;
	}
};
```

**H5 端调用**

```js
const { uri } = await window.bridge.call('device.captureScreen');
// 把截图传给原生分享或上传
```

### device.getInfo

**协议定义**

- action：`device.getInfo`
- 请求 data：`{}`
- 响应 result：`{ os: 'ios'|'android', osVersion: string, brand: string, screenWidth: number, screenHeight: number }`

**RN 端 handler**

```jsx
import * as Device from 'expo-device';
import { Dimensions, Platform } from 'react-native';

deviceHandlers['device.getInfo'] = async () => {
	const { width, height } = Dimensions.get('window');
	return {
		os: Platform.OS,
		osVersion: Device.osVersion || 'unknown',
		brand: Device.brand || 'unknown',
		screenWidth: width,
		screenHeight: height,
	};
};
```

**H5 端调用**

```js
const info = await window.bridge.call('device.getInfo');
if (info.os === 'ios' && parseFloat(info.osVersion) < 14) {
	// 低版本走降级样式
}
```

### device.clipboard.write / device.clipboard.read

**协议定义**

```
device.clipboard.write  data: { text: string }  result: { success: true }
device.clipboard.read   data: {}                result: { text: string }
```

**RN 端 handler**

```jsx
import * as Clipboard from 'expo-clipboard';

deviceHandlers['device.clipboard.write'] = async ({ text }) => {
	await Clipboard.setStringAsync(text);
	return { success: true };
};
deviceHandlers['device.clipboard.read'] = async () => {
	const text = await Clipboard.getStringAsync();
	return { text };
};
```

**H5 端调用**

```js
await window.bridge.call('device.clipboard.write', { text: '复制内容' });
const { text } = await window.bridge.call('device.clipboard.read');
```

> iOS 14+ 读取剪贴板会触发系统顶部「XX 粘贴自 YY」提示，频繁读取会影响体验，能写则不读。

### device.scanCode

**协议定义**

- action：`device.scanCode`
- 请求 data：`{ types?: string[] }`（可选，限制条码类型，如 `['qr']`）
- 响应 result：`{ data: string, type: string }`
- 错误：`PERMISSION_DENIED`（无相机权限）、`CANCELLED`（用户退出扫码页）

**RN 端 handler**

```jsx
import { launchCameraAsync } from 'expo-image-picker';
// 简化实现：用 expo-camera 的扫码页面，或封装一个原生扫码路由
// 这里演示通过路由跳到扫码页，扫码页扫码后回传结果

deviceHandlers['device.scanCode'] = async ({ types }, ctx) => {
	// 跳转到原生扫码页，等待结果（需导航注入）
	const result = await ctx.navigation.navigate('Scanner', { types });
	if (!result) {
		const err = new Error('用户取消');
		err.code = 'CANCELLED';
		throw err;
	}
	return { data: result.data, type: result.type };
};
```

**H5 端调用**

```js
try {
	const { data } = await window.bridge.call('device.scanCode');
	console.log('扫码结果:', data);
} catch (e) {
	if (e.code === 'CANCELLED') return; // 用户取消，静默
}
```

## 20.6 通知与刷新

这一节的 action 与事件用于 RN 与 H5 之间的状态同步，是 Hybrid 架构中最常用的「粘合剂」。

### RN -> H5 事件：refresh

**协议定义**

- 事件 name：`refresh`
- 事件 data：`{ scope?: string }`（可选，标识刷新范围，如 `'user'`、`'cart'`）

**RN 端发射**

```jsx
// 场景：原生登录成功后通知 H5 刷新用户信息
emit('refresh', { scope: 'user' });
```

**H5 端监听**

```js
window.bridge.on('refresh', ({ scope }) => {
	if (scope === 'user' || !scope) {
		fetchUserInfo(); // 重新拉用户信息
	}
});
```

### H5 -> RN action：app.refresh

**协议定义**

- action：`app.refresh`
- 请求 data：`{ scope: string }`（如 `'cart'`、`'message'`）
- 响应 result：`{ success: true }`

**RN 端 handler**

```jsx
const appHandlers = {
	'app.refresh': async ({ scope }) => {
		// 通过事件总线通知原生对应模块刷新
		// 例如更新购物车角标、消息未读数
		eventBus.emit('refresh:' + scope);
		return { success: true };
	},
};
```

**H5 端调用**

```js
// H5 加购后通知原生刷新购物车角标
await window.bridge.call('app.refresh', { scope: 'cart' });
```

### 事件：loginChanged

**协议定义**

- 事件 name：`loginChanged`
- 事件 data：`{ logged: boolean, user?: { id, name, avatar } }`

**RN 端发射**

```jsx
// 登录或退出后，向所有存活的 WebView 广播
emit('loginChanged', { logged: true, user: currentUser });
```

**H5 端监听**

```js
window.bridge.on('loginChanged', ({ logged, user }) => {
	if (!logged) {
		spaRouter.replace('/login'); // 退出后跳登录页
	} else {
		updateUser(user);
	}
});
```

### 事件：networkChange

**协议定义**

- 事件 name：`networkChange`
- 事件 data：`{ type: 'wifi' | 'cellular' | 'none' | 'unknown', isConnected: boolean }`

**RN 端发射**

```jsx
import NetInfo from '@react-native-community/netinfo';

// 全局订阅一次，变化时推给当前 WebView
useEffect(() => {
	const unsub = NetInfo.addEventListener(state => {
		emit('networkChange', {
			type: state.type, // 'wifi' | 'cellular' | 'none' | ...
			isConnected: !!state.isConnected,
		});
	});
	return unsub;
}, []);
```

**H5 端监听**

```js
window.bridge.on('networkChange', ({ isConnected }) => {
	if (!isConnected) {
		showOfflineBanner();
	} else {
		hideOfflineBanner();
	}
});
```

## 20.7 媒体与分享

### media.pickImage

**协议定义**

- action：`media.pickImage`
- 请求 data：`{ allowsEditing?: boolean, aspect?: [number, number], quality?: number }`
- 响应 result：`{ uri: string, width: number, height: number }`
- 错误：`PERMISSION_DENIED`、`CANCELLED`

**RN 端 handler**

```jsx
import * as ImagePicker from 'expo-image-picker';

const mediaHandlers = {
	'media.pickImage': async ({ allowsEditing = false, aspect = [4, 3], quality = 0.8 }) => {
		const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
		if (!perm.granted) {
			const err = new Error('无相册权限');
			err.code = 'PERMISSION_DENIED';
			throw err;
		}
		const result = await ImagePicker.launchImageLibraryAsync({
			mediaTypes: ImagePicker.MediaTypeOptions.Images,
			allowsEditing,
			aspect,
			quality,
		});
		if (result.canceled) {
			const err = new Error('用户取消');
			err.code = 'CANCELLED';
			throw err;
		}
		const asset = result.assets[0];
		return { uri: asset.uri, width: asset.width, height: asset.height };
	},
};
```

**H5 端调用**

```js
const { uri } = await window.bridge.call('media.pickImage', { allowsEditing: true, aspect: [1, 1] });
preview(uri);
```

### media.share

**协议定义**

- action：`media.share`
- 请求 data：`{ url?: string, message?: string, mimeType?: string }`
- 响应 result：`{ success: true }`
- 错误：`CANCELLED`、`UNSUPPORTED`（无可用分享目标）

**RN 端 handler**

```jsx
import * as Sharing from 'expo-sharing';

mediaHandlers['media.share'] = async ({ url, message }) => {
	if (!url && !message) {
		const err = new Error('分享内容为空');
		err.code = 'BRIDGE_ERROR';
		throw err;
	}
	const isAvailable = await Sharing.isAvailableAsync();
	if (!isAvailable) {
		const err = new Error('当前环境不支持分享');
		err.code = 'UNSUPPORTED';
		throw err;
	}
	await Sharing.shareAsync(url, { mimeType: 'text/plain', dialogTitle: '分享' });
	return { success: true };
};
```

**H5 端调用**

```js
await window.bridge.call('media.share', { url: 'https://example.com/p/123', message: '看看这个' });
```

### media.previewImage

**协议定义**

- action：`media.previewImage`
- 请求 data：`{ urls: string[], index?: number }`
- 响应 result：`{ success: true }`

**RN 端 handler**

```jsx
// 简单实现：跳原生预览页（用 react-native-image-viewing 或自建 Swiper 页）
mediaHandlers['media.previewImage'] = async ({ urls, index = 0 }, ctx) => {
	ctx.navigation.navigate('ImagePreview', { urls, index });
	return { success: true };
};
```

**H5 端调用**

```js
await window.bridge.call('media.previewImage', {
	urls: ['https://a.com/1.jpg', 'https://a.com/2.jpg'],
	index: 0,
});
```

## 20.8 H5 端统一封装

`window.bridge.call('user.getInfo')` 这种字符串调用方式缺乏类型提示，容易拼错 action 名。用 TypeScript 按域封装一层，既安全又好用。

### 类型定义

```ts
// bridge.d.ts -- 按域定义所有 action 的签名
interface UserDomain {
	getInfo(): Promise<{ id: string; name: string; avatar: string }>;
	getToken(scope?: string): Promise<{ token: string; expireAt: number }>;
	logout(): Promise<{ success: true }>;
}

interface StorageDomain {
	get<T = unknown>(key: string): Promise<{ value: T | null }>;
	set(key: string, value: unknown): Promise<{ success: true }>;
	remove(key: string): Promise<{ success: true }>;
}

interface DeviceDomain {
	vibrate(pattern: 'light' | 'medium' | 'heavy' | 'selection' | 'success' | 'warning' | 'error'): Promise<{ success: true }>;
	captureScreen(): Promise<{ uri: string }>;
	getInfo(): Promise<{ os: string; osVersion: string; brand: string; screenWidth: number; screenHeight: number }>;
	clipboard: {
		write(text: string): Promise<{ success: true }>;
		read(): Promise<{ text: string }>;
	};
	scanCode(): Promise<{ data: string; type: string }>;
}

interface MediaDomain {
	pickImage(opts?: { allowsEditing?: boolean; aspect?: [number, number]; quality?: number }): Promise<{ uri: string; width: number; height: number }>;
	share(content: { url?: string; message?: string }): Promise<{ success: true }>;
	previewImage(opts: { urls: string[]; index?: number }): Promise<{ success: true }>;
}

interface RouteDomain {
	navigate(name: string, params?: object): Promise<{ success: true }>;
	back(): Promise<{ success: true }>;
	replace(name: string, params?: object): Promise<{ success: true }>;
}

// 事件监听
interface BridgeEvents {
	on(name: 'refresh', handler: (data: { scope?: string }) => void): void;
	on(name: 'loginChanged', handler: (data: { logged: boolean; user?: object }) => void): void;
	on(name: 'networkChange', handler: (data: { type: string; isConnected: boolean }) => void): void;
	on(name: 'routeChange', handler: (data: { name: string; params: object }) => void): void;
}

interface Bridge extends BridgeEvents {
	call(action: string, data?: object): Promise<any>;
	user: UserDomain;
	storage: StorageDomain;
	device: DeviceDomain;
	media: MediaDomain;
	route: RouteDomain;
}
```

### 分组方法封装

```ts
// bridge.ts -- 把 call 包装成按域分组的方法
const rawCall = window.bridge.call.bind(window.bridge);

export const bridge: Bridge = {
	...window.bridge,
	call: rawCall,
	user: {
		getInfo: () => rawCall('user.getInfo'),
		getToken: (scope) => rawCall('user.getToken', { scope }),
		logout: () => rawCall('user.logout'),
	},
	storage: {
		get: (key) => rawCall('storage.get', { key }),
		set: (key, value) => rawCall('storage.set', { key, value }),
		remove: (key) => rawCall('storage.remove', { key }),
	},
	device: {
		vibrate: (pattern) => rawCall('device.vibrate', { pattern }),
		captureScreen: () => rawCall('device.captureScreen'),
		getInfo: () => rawCall('device.getInfo'),
		clipboard: {
			write: (text) => rawCall('device.clipboard.write', { text }),
			read: () => rawCall('device.clipboard.read'),
		},
		scanCode: () => rawCall('device.scanCode'),
	},
	media: {
		pickImage: (opts) => rawCall('media.pickImage', opts || {}),
		share: (content) => rawCall('media.share', content),
		previewImage: (opts) => rawCall('media.previewImage', opts),
	},
	route: {
		navigate: (name, params) => rawCall('route.navigate', { name, params }),
		back: () => rawCall('route.back'),
		replace: (name, params) => rawCall('route.replace', { name, params }),
	},
};
```

业务侧调用从 `window.bridge.call('user.getInfo')` 升级为类型安全的 `bridge.user.getInfo()`，IDE 自动补全、拼写检查全有了。

## 20.9 RN 端 handlers 组织

随着 action 增多，把所有 handler 塞在一个对象里会变得难维护。按 domain 拆分模块，再合并成总 handlers，是标准做法。

### 按 domain 拆分

```jsx
// handlers/userHandlers.js
export const userHandlers = {
	'user.getInfo': getUserInfo,
	'user.getToken': getUserToken,
	'user.logout': userLogout,
};

// handlers/storageHandlers.js
export const storageHandlers = {
	'storage.get': storageGet,
	'storage.set': storageSet,
	'storage.remove': storageRemove,
};

// handlers/deviceHandlers.js
export const deviceHandlers = {
	'device.vibrate': deviceVibrate,
	'device.captureScreen': deviceCaptureScreen,
	'device.getInfo': deviceGetInfo,
	'device.clipboard.write': clipboardWrite,
	'device.clipboard.read': clipboardRead,
	'device.scanCode': deviceScanCode,
};

// handlers/routeHandlers.js -- 需要 navigation，用工厂函数
export const makeRouteHandlers = (navigation) => ({
	'route.navigate': ({ name, params }) => { navigation.navigate(name, params); return { success: true }; },
	'route.back': () => { navigation.goBack(); return { success: true }; },
	'route.replace': ({ name, params }) => { navigation.replace(name, params); return { success: true }; },
});

// handlers/mediaHandlers.js
export const mediaHandlers = {
	'media.pickImage': mediaPickImage,
	'media.share': mediaShare,
	'media.previewImage': mediaPreviewImage,
};
```

### 合并总 handlers

```jsx
// handlers/index.js
import { userHandlers } from './userHandlers';
import { storageHandlers } from './storageHandlers';
import { deviceHandlers } from './deviceHandlers';
import { makeRouteHandlers } from './routeHandlers';
import { mediaHandlers } from './mediaHandlers';

// navigation 由容器组件传入
export function buildHandlers(navigation) {
	return {
		...userHandlers,
		...storageHandlers,
		...deviceHandlers,
		...makeRouteHandlers(navigation),
		...mediaHandlers,
		'app.refresh': appRefresh,
	};
}
```

### 权限控制：不同页面注册不同子集

并非所有 H5 都该拿到全部能力。一个活动页不需要 `user.getToken`，一个第三方页面连 `storage.set` 都不该给。按页面配置 handler 子集：

```jsx
// 权限配置：每个页面 URL 对应可用的 domain 列表
const PERMISSIONS = {
	// 自家域名：全量
	'https://m.myapp.com': ['user', 'storage', 'route', 'device', 'media', 'app'],
	// 活动页（自家但简化）：只给基础
	'https://promo.myapp.com': ['user', 'route'],
	// 第三方页面：只读
	'https://partner.example.com': ['device.getInfo'],
};

// 根据当前 uri 过滤 handlers
function filterHandlers(allHandlers, uri) {
	const allowedDomains = Object.entries(PERMISSIONS)
		.find(([origin]) => uri.startsWith(origin))?.[1] || [];
	const filtered = {};
	for (const [action, handler] of Object.entries(allHandlers)) {
		const domain = action.split('.')[0];
		if (allowedDomains.includes(domain)) {
			filtered[action] = handler;
		}
	}
	return filtered;
}

// 容器组件中使用
<BridgeWebView
	uri={uri}
	handlers={filterHandlers(buildHandlers(navigation), uri)}
/>
```

这样即使恶意 H5 调 `user.getToken`，因为 handler 未注册，会直接收到 `未注册的 action` 错误，无法获取 token。

## 常见陷阱与最佳实践

- **action 命名不统一导致冲突**：早期 19 章用扁平名（`getUserInfo`、`takePhoto`），多人协作时极易重名或拼错。务必采用 `domain.method` 两段式命名（见 20.1），并维护一份 action 字典。
- **异步 handler 忘记 return Promise**：handler 写成 `async` 但忘了 `return` 结果，或同步 handler 返回 `undefined`，Bridge 会拿到 `result: undefined`，H5 端 `await` 永远得到 `undefined` 而非报错。所有 handler 必须显式 `return` 结果对象。
- **未处理权限拒绝**：用户拒绝相机/相册权限时，原生 API 抛错或返回空结果，handler 不包装直接 `throw e`，H5 收到原始错误信息无法区分原因。应捕获并转成 `{ code: 'PERMISSION_DENIED' }` 结构化错误。
- **敏感 action 未做来源校验**：`user.getToken`、`storage.get` 等若对所有 H5 开放，恶意页面可窃取 token。必须按 origin 过滤 handler 子集（见 20.9），敏感操作额外校验来源。
- **截图/震动等原生能力的环境差异**：`expo-haptics` 在模拟器上震动无效（真机才生效）；`react-native-view-shot` 在 Expo Go 中支持 `captureRef` 但 `captureScreen` 受限，需 Development Build；扫码在 Expo Go 中可用但自定义 UI 受限。
- **事件广播时机**：`loginChanged`、`networkChange` 等事件若在 WebView 未加载完成时发射，H5 监听器还没注册会丢失。容器层应缓存最近一次事件状态，在 WebView `onLoad` 后补发一次。
- **localStorage 误用**：H5 团队习惯用 `localStorage`，迁到容器后忘了改用 `storage.set`，结果数据重启丢失。应在 Bridge SDK 注入时拦截 `localStorage`，或文档明确禁止。
- **handler 闭包过期**：把 `navigation`、`currentUser` 等直接闭包进 handler，当这些值变化时 handler 仍引用旧值。应用 `useRef` 保存最新值，或用 `useCallback` 依赖项重建 handler。

## 速查表

全部 action 一览：

```
域        action                     参数                              返回                          依赖库
─────────────────────────────────────────────────────────────────────────────────────────────────────────
user      user.getInfo               {}                                { id, name, avatar }          AsyncStorage
user      user.getToken              { scope? }                        { token, expireAt }           expo-secure-store
user      user.logout                {}                                { success: true }             expo-secure-store + AsyncStorage
storage   storage.get                { key }                           { value }                     @react-native-async-storage/async-storage
storage   storage.set                { key, value }                    { success: true }             同上
storage   storage.remove             { key }                           { success: true }             同上
route     route.navigate             { name, params? }                 { success: true }             @react-navigation/native
route     route.back                 {}                                { success: true }             同上
route     route.replace              { name, params? }                 { success: true }             同上
device    device.vibrate             { pattern }                       { success: true }             expo-haptics
device    device.captureScreen       { target? }                       { uri }                       react-native-view-shot
device    device.getInfo             {}                                { os, osVersion, ... }        expo-device + Dimensions
device    device.clipboard.write     { text }                          { success: true }             expo-clipboard
device    device.clipboard.read      {}                                { text }                      expo-clipboard
device    device.scanCode            { types? }                        { data, type }                expo-camera / 自建扫码页
media     media.pickImage            { allowsEditing?, aspect?, ... }  { uri, width, height }        expo-image-picker
media     media.share                { url?, message? }                { success: true }             expo-sharing
media     media.previewImage         { urls, index? }                  { success: true }             react-native-image-viewing 等
app       app.refresh                { scope }                         { success: true }             内部事件总线
```

事件一览：

```
事件名           方向        数据                                        触发时机
─────────────────────────────────────────────────────────────────────────────────────
refresh          RN -> H5   { scope? }                                  原生登录后/手动刷新
loginChanged     RN -> H5   { logged, user? }                           登录态变化
networkChange    RN -> H5   { type, isConnected }                       网络切换
routeChange      RN -> H5   { name, params }                            原生路由切换
```

错误码一览：

```
PERMISSION_DENIED    权限被拒
NOT_FOUND            资源不存在
CANCELLED            用户取消
UNAUTHORIZED         未登录
UNSUPPORTED          环境不支持
BRIDGE_ERROR         通用业务错误
```

## 小结

- 本章是第 19 章 JSBridge 的协议字典，给出用户、存储、路由、设备、媒体、通知六大业务域的常用 action 标准协议与可落地实现。
- **action 命名统一为 `domain.method`**，便于分组管理、权限控制与类型推导；`data`/`result` 永远是对象，`error` 用 `{ code, message }` 结构化。
- **存储统一走 RN 的 AsyncStorage / SecureStore**，避免 WebView localStorage 在 iOS 不持久、跨页面不共享的问题。
- **H5 端用 TypeScript 按域封装**，把 `bridge.call('user.getInfo')` 升级为 `bridge.user.getInfo()`，获得类型安全与自动补全。
- **RN 端按 domain 拆分 handler 模块**，按页面 origin 过滤注册子集，实现最小权限--敏感 action 不对不可信 H5 开放。
- 下一章将进入测试与发布专题，讨论如何为 Hybrid 容器写单元测试与 E2E 测试。
