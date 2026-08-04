# 第 19 章：WebView 与 H5 通信

## 本章概述

> 很多 App 不是纯原生的：活动页、营销页、第三方页面、渐进迁移的旧业务，常常以 H5 形式嵌入 RN 容器。本章解决三个问题：如何嵌入 H5、RN 与 H5 如何双向通信、如何封装一个通用的 WebView 容器与 JSBridge。

`react-native-webview` 是 RN 官方推荐的 WebView 组件（旧版 `WebView` 已从 RN 核心移除）。它提供了基于 `postMessage` 的底层通信能力，但「发消息」语义无法满足「调用原生能力并拿回结果」的业务需求。因此实际工程中会在其之上封装一层 **JSBridge**，把消息收发包装成类似 RPC 的「调用-返回」模型。

> **运行环境**：`react-native-webview` 在 Expo Go 中可直接使用，无需 Development Build。安装：`npx expo install react-native-webview`。

## 19.1 安装与基础使用

```bash
npx expo install react-native-webview
```

最小示例：

```jsx
import { WebView } from 'react-native-webview';
import { StyleSheet } from 'react-native';

export default function App() {
	return (
		// 必须给 style flex:1，否则 WebView 高度为 0，白屏不显示
		<WebView
			source={{ uri: 'https://expo.dev' }}
			style={styles.webview}
		/>
	);
}

const styles = StyleSheet.create({
	webview: { flex: 1 },
});
```

三种加载方式：

```jsx
// 1. 远程 URL
<WebView source={{ uri: 'https://example.com' }} />

// 2. 内联 HTML（适合静态小页面、调试 Bridge）
<WebView source={{ html: '<h1>你好，蜜璃</h1>' }} />

// 3. 本地资源文件（需配合 expo-asset 或平台路径）
<WebView source={{ uri: Platform.select({
	ios: ' mainBundle 路径，Expo 需用 asset',
	android: 'file:///android_asset/web/index.html',
}) }} />
```

常用属性：

| 属性                                    | 作用                                                 |
| :-------------------------------------- | :--------------------------------------------------- |
| `source`                                | 加载内容，`{uri}` / `{html}` / `{uri: 'file://...'}` |
| `style`                                 | 必须有尺寸，通常 `flex:1`                            |
| `originWhitelist`                       | 允许的协议，默认 `['http://','https://']`            |
| `javaScriptEnabled`                     | 是否启用 JS，默认 `true`                             |
| `onMessage`                             | 接收 H5 发来的消息                                   |
| `injectedJavaScript`                    | 页面加载完成后注入并执行一段 JS                      |
| `injectedJavaScriptBeforeContentLoaded` | 页面加载**前**注入 JS（注入 Bridge SDK 用这个）      |
| `onShouldStartLoadWithRequest`          | 拦截 URL 跳转，返回 `false` 阻止                     |

## 19.2 RN 与 H5 双向通信（原生 postMessage）

`react-native-webview` 内置了一个通信通道：H5 端有一个 `window.ReactNativeWebView` 对象（仅 RN 环境有，普通浏览器没有），通过它的 `postMessage` 发消息给 RN；RN 端通过 `onMessage` 接收。反向同理。

### H5 -> RN

```jsx
// RN 端
import { WebView } from 'react-native-webview';

<WebView
	ref={webviewRef}
	source={{ uri: 'https://your-h5.com' }}
	onMessage={event => {
		// event.nativeEvent.data 是字符串
		const data = JSON.parse(event.nativeEvent.data);
		console.log('收到 H5 消息:', data);
	}}
/>;
```

```html
<!-- H5 端 -->
<script>
	// 调用 RN 注入的 postMessage
	window.ReactNativeWebView.postMessage(
		JSON.stringify({
			action: 'log',
			msg: 'H5 向 RN 打招呼',
		})
	);
</script>
```

### RN -> H5

```jsx
// RN 端：通过 ref 主动发消息
const sendToH5 = payload => {
	webviewRef.current?.postMessage(JSON.stringify(payload));
};

// 例：通知 H5 用户已登录
sendToH5({ type: 'event', name: 'loginSuccess', data: { userId: 1 } });
```

```html
<!-- H5 端：监听 message 事件接收 RN 消息 -->
<script>
	window.addEventListener('message', e => {
		const msg = JSON.parse(e.data);
		console.log('收到 RN 消息:', msg);
	});
</script>
```

### 三个关键限制

1. **数据只能是字符串**：传对象必须 `JSON.stringify`，否则报错。
2. **没有请求-响应语义**：`postMessage` 是「发出去就完了」，拿不到对方处理结果，需要自己拼 id 实现「调用-返回」（这正是 JSBridge 要解决的）。
3. **时机问题**：H5 端 `window.ReactNativeWebView` 在页面 JS 执行时已就绪，但 RN 端 `ref` 在组件挂载后才可用，向 H5 发消息要确保 WebView 已加载完成（`onLoad` 后）。

## 19.3 JSBridge 设计（核心）

### 为什么需要 Bridge

直接用 `postMessage`，H5 想调 RN 的相机能力并拿回照片，得这样写：

```
H5 发消息「拍照」 -> RN 收到拍照 -> RN 调相机 -> RN 发消息「照片地址」 -> H5 收到
```

业务代码要自己维护「哪个请求对应哪个响应」，非常繁琐。JSBridge 把它封装成：

```js
// H5 端：一行调用，直接拿结果
const photo = await window.bridge.call('takePhoto');
```

### 协议设计

约定一套消息格式，区分「请求」「响应」「事件」：

```ts
// H5 -> RN 的请求
{ kind: 'request', id: 1, action: 'takePhoto', data: { quality: 'high' } }

// RN -> H5 的响应（与请求 id 对应）
{ kind: 'response', id: 1, result: { uri: 'file://...' } }
// 或失败
{ kind: 'response', id: 1, error: '用户取消' }

// RN -> H5 的主动事件（无请求触发，如登录态变化通知）
{ kind: 'event', name: 'loginChanged', data: { logged: true } }
```

- `id` 是请求唯一标识，用于把响应关联回原始请求。
- `action` 是被调用的能力名，RN 端按它路由到对应 handler。
- `kind` 区分消息类型，避免 H5 把响应误当成请求处理。

### H5 端 Bridge SDK

这段 JS 会被注入到 H5 页面，挂载 `window.bridge`：

```js
// bridge.js —— 注入到 H5 的 Bridge SDK
(function () {
	const callbacks = {}; // id -> { resolve, reject }
	let seq = 0; // 自增请求 id

	// 调用 RN 能力，返回 Promise
	function call(action, data) {
		return new Promise((resolve, reject) => {
			const id = ++seq;
			callbacks[id] = { resolve, reject };
			window.ReactNativeWebView.postMessage(
				JSON.stringify({
					kind: 'request',
					id,
					action,
					data: data || {},
				})
			);
		});
	}

	// 监听 RN 主动事件
	const listeners = {};
	function on(name, handler) {
		(listeners[name] = listeners[name] || []).push(handler);
	}

	// 统一处理 RN 发来的消息
	window.addEventListener('message', function (e) {
		let msg;
		try {
			msg = JSON.parse(e.data);
		} catch (_) {
			return;
		}

		if (msg.kind === 'response') {
			// 响应：找到对应回调
			const cb = callbacks[msg.id];
			if (!cb) return;
			if (msg.error) cb.reject(new Error(msg.error));
			else cb.resolve(msg.result);
			delete callbacks[msg.id];
		} else if (msg.kind === 'event') {
			// 事件：触发监听器
			(listeners[msg.name] || []).forEach(function (h) {
				h(msg.data);
			});
		}
	});

	// 暴露到全局
	window.bridge = { call: call, on: on };
})();
```

### RN 端 Bridge

RN 端接收请求、按 `action` 路由到 handler、把结果回传：

```jsx
import { useRef, useCallback } from 'react';
import { WebView } from 'react-native-webview';

// 注入 H5 的 Bridge SDK 源码（即上面那段 bridge.js）
const BRIDGE_SDK = `(function(){ ...上面那段... })();`;

export default function BridgeWebView({ uri, handlers = {}, ...props }) {
	const webviewRef = useRef(null);

	const handleMessage = useCallback(
		event => {
			let msg;
			try {
				msg = JSON.parse(event.nativeEvent.data);
			} catch {
				return; // 非法 JSON，忽略
			}
			if (msg.kind !== 'request') return; // 只处理请求

			const { id, action, data } = msg;
			const handler = handlers[action];

			// 回传响应的工具函数
			const reply = (result, error) => {
				webviewRef.current?.postMessage(
					JSON.stringify(error ? { kind: 'response', id, error } : { kind: 'response', id, result })
				);
			};

			if (!handler) {
				reply(null, `未注册的 action: ${action}`);
				return;
			}

			// handler 可以是同步或异步（返回 Promise）
			Promise.resolve(handler(data))
				.then(result => reply(result))
				.catch(err => reply(null, err?.message || String(err)));
		},
		[handlers]
	);

	// RN 主动向 H5 发事件
	const emit = useCallback((name, data) => {
		webviewRef.current?.postMessage(
			JSON.stringify({
				kind: 'event',
				name,
				data,
			})
		);
	}, []);

	return (
		<WebView
			ref={webviewRef}
			source={{ uri }}
			style={{ flex: 1 }}
			// 页面加载前注入 Bridge SDK，保证 H5 代码执行时 window.bridge 已就绪
			injectedJavaScriptBeforeContentLoaded={BRIDGE_SDK}
			onMessage={handleMessage}
			{...props}
		/>
	);
}
```

### 使用示例

```jsx
import * as ImagePicker from 'expo-image-picker';

export default function App() {
	const handlers = {
		// 同步：返回对象
		getUserInfo: () => ({ id: 1, name: '蜜璃' }),

		// 异步：调原生能力
		takePhoto: async () => {
			const perm = await ImagePicker.requestCameraPermissionsAsync();
			if (!perm.granted) throw new Error('无相机权限');
			const result = await ImagePicker.launchCameraAsync({
				mediaTypes: ImagePicker.MediaTypeOptions.Images,
			});
			if (result.canceled) throw new Error('用户取消');
			return { uri: result.assets[0].uri };
		},

		// 调原生分享
		share: async data => {
			// 调 expo-sharing 等...
			return { success: true };
		},
	};

	return (
		<BridgeWebView
			uri='https://your-h5.com'
			handlers={handlers}
		/>
	);
}
```

H5 页面里的调用：

```js
// 调用原生能力，像调本地函数一样
const user = await window.bridge.call('getUserInfo');
const photo = await window.bridge.call('takePhoto');

// 监听 RN 主动事件
window.bridge.on('loginChanged', data => {
	console.log('登录态变化', data);
});
```

这套设计把 `postMessage` 的「消息」升级为「RPC 调用」，业务代码清爽且类型清晰。

## 19.4 通用 WebView 容器封装

生产环境的 WebView 容器还要处理：加载态、错误态、进度条、URL 拦截、Android 返回键。把上一节的 Bridge 能力也整合进来，封装成一个通用组件：

```jsx
import { useRef, useCallback, useState, useEffect } from 'react';
import { WebView } from 'react-native-webview';
import { View, ActivityIndicator, BackHandler, StyleSheet } from 'react-native';

const BRIDGE_SDK = `(function(){ ...Bridge SDK... })();`;

export default function HybridWebView({
	uri,
	handlers = {},
	onNavigate, // 自定义 URL 拦截回调
	loadingComponent, // 自定义加载态
	errorComponent, // 自定义错误态
	...props
}) {
	const webviewRef = useRef(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState(null);
	const canGoBackRef = useRef(false);

	// --- Bridge 消息处理（同 19.3）---
	const handleMessage = useCallback(
		event => {
			let msg;
			try {
				msg = JSON.parse(event.nativeEvent.data);
			} catch {
				return;
			}
			if (msg.kind !== 'request') return;
			const { id, action, data } = msg;
			const handler = handlers[action];
			const reply = (result, err) => {
				webviewRef.current?.postMessage(
					JSON.stringify(err ? { kind: 'response', id, error: err } : { kind: 'response', id, result })
				);
			};
			if (!handler) return reply(null, `未注册: ${action}`);
			Promise.resolve(handler(data))
				.then(r => reply(r))
				.catch(e => reply(null, e?.message || String(e)));
		},
		[handlers]
	);

	// --- URL 拦截：拦截特殊 scheme 跳原生 ---
	const shouldStartLoad = useCallback(
		request => {
			const { url } = request;
			// 拦截自定义 scheme，交给原生处理
			if (url.startsWith('myapp://')) {
				onNavigate?.(url);
				return false; // 阻止 WebView 加载
			}
			return true;
		},
		[onNavigate]
	);

	// --- Android 硬件返回键：WebView 内回退历史，而非退出页面 ---
	useEffect(() => {
		const onBackPress = () => {
			if (canGoBackRef.current) {
				webviewRef.current?.goBack();
				return true; // 拦截返回键
			}
			return false; // 交还系统（退出页面）
		};
		BackHandler.addEventListener('hardwareBackPress', onBackPress);
		return () => BackHandler.removeEventListener('hardwareBackPress', onBackPress);
	}, []);

	return (
		<View style={styles.container}>
			<WebView
				ref={webviewRef}
				source={{ uri }}
				style={styles.webview}
				injectedJavaScriptBeforeContentLoaded={BRIDGE_SDK}
				onMessage={handleMessage}
				onShouldStartLoadWithRequest={shouldStartLoad}
				// 加载状态
				onLoadStart={() => {
					setLoading(true);
					setError(null);
				}}
				onLoadEnd={() => setLoading(false)}
				onError={e => setError(e.nativeEvent)}
				renderError={() => errorComponent || <DefaultErrorView />}
				// 记录是否可回退
				onNavigationStateChange={nav => {
					canGoBackRef.current = nav.canGoBack;
				}}
				// 平台配置
				allowsInlineMediaPlayback
				{...props}
			/>
			{loading &&
				(loadingComponent || (
					<View style={styles.loading}>
						<ActivityIndicator size='large' />
					</View>
				))}
		</View>
	);
}

const styles = StyleSheet.create({
	container: { flex: 1 },
	webview: { flex: 1 },
	loading: {
		position: 'absolute',
		top: 0,
		left: 0,
		right: 0,
		bottom: 0,
		justifyContent: 'center',
		alignItems: 'center',
	},
});

function DefaultErrorView() {
	return <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }} />;
}
```

### 安全要点

- **限制 origin**：通过 `originWhitelist` 或 `onShouldStartLoadWithRequest` 只允许信任的域名，防止加载恶意页面。
- **校验消息**：`onMessage` 里务必 `try/catch` 解析 JSON，校验 `action` 是否已注册，不要 `eval` 或直接执行 H5 传来的代码。
- **最小权限**：`handlers` 只注册该页面需要的能力，不同页面给不同 handler 集合。
- **HTTPS 优先**：iOS 默认要求 HTTPS（ATS），混用 HTTP 需在 `app.json` 显式配置豁免（不推荐）。

## 19.5 容器场景：全屏与普通

WebView 在 App 里的布局形态主要分两种，要处理的问题完全不同：**全屏容器**（WebView 占满整屏，承载独立 H5 页面）与**普通容器**（WebView 作为页面一部分，与原生组件混合布局）。选错形态会导致白屏、返回键失灵、布局错乱等问题。

### 全屏容器

典型场景：活动页、营销页、H5 游戏、第三方页面--整个屏幕都是 H5。此时要处理状态栏与安全区域、Android 硬件返回键回退历史、加载进度条、原生导航标题联动。

```jsx
import { useRef, useState, useEffect } from 'react';
import { WebView } from 'react-native-webview';
import { View, BackHandler, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export default function FullscreenWebViewScreen({ route, navigation }) {
	const webviewRef = useRef(null);
	const insets = useSafeAreaInsets();
	const [canGoBack, setCanGoBack] = useState(false);
	const [progress, setProgress] = useState(0);

	// Android 返回键：WebView 可回退时回退，否则退出页面
	useEffect(() => {
		const onBack = () => {
			if (canGoBack) {
				webviewRef.current?.goBack();
				return true;  // 拦截返回键
			}
			return false;     // 交还系统，退出页面
		};
		BackHandler.addEventListener('hardwareBackPress', onBack);
		return () => BackHandler.removeEventListener('hardwareBackPress', onBack);
	}, [canGoBack]);

	return (
		<View style={styles.container}>
			{/* 顶部留出状态栏安全区域 */}
			<View style={{ height: insets.top }} />
			{/* 加载进度条 */}
			{progress < 1 && (
				<View style={[styles.progressBar, { width: `${progress * 100}%` }]} />
			)}
			<WebView
				ref={webviewRef}
				source={{ uri: route.params.uri }}
				style={styles.webview}
				onNavigationStateChange={(nav) => {
					setCanGoBack(nav.canGoBack);
					navigation.setOptions({ title: nav.title }); // 标题联动 H5
				}}
				onLoadingProgress={(e) => setProgress(e.nativeEvent.progress)}
			/>
			{/* 底部留出 Home 指示条安全区域 */}
			<View style={{ height: insets.bottom }} />
		</View>
	);
}

const styles = StyleSheet.create({
	container: { flex: 1, backgroundColor: '#fff' },
	webview: { flex: 1 },
	progressBar: { height: 3, backgroundColor: '#007aff' },
});
```

### 普通容器

典型场景：商品详情页下半部分嵌 H5 评价模块、卡片里嵌 H5 小组件--WebView 只是页面的一块。此时要给**明确高度**（不能用 `flex:1`，否则会挤压或撑开兄弟组件），不处理返回键，SafeArea 交给外层页面。

```jsx
import { WebView } from 'react-native-webview';
import { View, Text, StyleSheet } from 'react-native';

export default function ProductDetailScreen() {
	return (
		<View style={styles.container}>
			{/* 原生部分：商品信息 */}
			<View style={styles.header}>
				<Text>商品名称</Text>
			</View>

			{/* H5 部分：评价模块，必须给确定高度 */}
			<WebView
				source={{ uri: 'https://h5.com/reviews/123' }}
				style={styles.reviews}
			/>

			{/* 原生部分：底部操作栏 */}
			<View style={styles.footer}>
				<Text>加入购物车</Text>
			</View>
		</View>
	);
}

const styles = StyleSheet.create({
	container: { flex: 1 },
	header: { padding: 16 },
	reviews: { height: 300 },  // 普通容器必须给确定高度
	footer: { padding: 16 },
});
```

### 动态高度：H5 内容自适应

普通容器最常见的痛点：H5 内容高度不固定，写死高度会出现内部滚动条或下方空白。解决思路是让 H5 测量自身高度，通过消息通知 RN 动态调整容器：

```jsx
import { useState } from 'react';
import { WebView } from 'react-native-webview';

export default function AutoHeightWebView({ uri }) {
	const [height, setHeight] = useState(1);

	return (
		<WebView
			source={{ uri }}
			style={{ height }}  // 高度跟随 H5 内容
			injectedJavaScript={`
				function reportHeight() {
					var h = document.documentElement.scrollHeight;
					window.ReactNativeWebView.postMessage(JSON.stringify({
						kind: 'event', name: 'heightChange', data: { height: h }
					}));
				}
				window.addEventListener('load', reportHeight);
				// 图片加载、折叠展开导致高度变化时重新上报
				new ResizeObserver(reportHeight).observe(document.body);
				true;
			`}
			onMessage={(e) => {
				const msg = JSON.parse(e.nativeEvent.data);
				if (msg.name === 'heightChange') {
					setHeight(msg.data.height);
				}
			}}
		/>
	);
}
```

> **注意**：动态高度方案在超长内容（如万字长文）下仍有性能问题，因为 WebView 一次性渲染全部内容。超长列表仍建议用原生 `FlatList`。

### 两种场景对比

| 维度 | 全屏容器 | 普通容器 |
| :-- | :-- | :-- |
| 布局 | `flex:1` 占满整屏 | 固定高度 / 百分比 / 动态 |
| SafeArea | 自己处理 | 外层页面处理 |
| 返回键 | 处理 `goBack` | 不处理 |
| 标题联动 | 通常需要 | 通常不需要 |
| 典型场景 | 活动页、独立 H5 页 | 详情页内嵌模块、卡片组件 |

## 19.6 进阶场景

### URL Scheme 拦截跳原生

H5 里点 `<a href="myapp://detail/123">`，RN 拦截后跳原生详情页：

```jsx
const shouldStartLoad = request => {
	if (request.url.startsWith('myapp://detail/')) {
		const id = request.url.split('/').pop();
		navigation.navigate('Detail', { id }); // 跳原生页
		return false;
	}
	return true;
};
```

### 登录态同步

RN 登录后把 token 注入 H5，避免 H5 重新登录：

```jsx
// 方式一：页面加载前通过 Bridge 推送 token
<WebView
	injectedJavaScriptBeforeContentLoaded={`window.__TOKEN__='${token}';${BRIDGE_SDK}`}
	source={{ uri: 'https://h5.com' }}
/>

// 方式二：Cookie 同步（WebView 与 RN 共享 cookie 存储）
// iOS/Android 的 WebView 默认共享系统 cookie 容器
```

### H5 调起原生选择器

通过 Bridge 调 `expo-image-picker`，把结果回传 H5（见 19.3 的 `takePhoto` handler）--H5 无需自己处理原生相册差异。

### 调试 WebView 内的 H5

- **iOS**：Safari -> 开发 -> 模拟器/设备 -> 选中 WebView 页面，打开 Web Inspector。
- **Android**：Chrome 地址栏输入 `chrome://inspect`，选中 WebView 调试。需 WebView 开启调试：`WebView` 在 debug 构建默认可调试。

## 常见陷阱与最佳实践

- **WebView 白屏**：高度为 0 导致。**全屏容器**用 <code v-pre>style={{ flex: 1 }}</code>；**普通容器**必须给确定高度（如 `height: 300`），误用 `flex:1` 会挤压兄弟组件。
- **postMessage 传对象报错**：必须 `JSON.stringify`，H5 和 RN 两端都要。
- **Bridge 注入时机**：用 `injectedJavaScriptBeforeContentLoaded`（加载前注入），而非 `injectedJavaScript`（加载后），否则 H5 首行代码执行时 `window.bridge` 还不存在。
- **iOS Cookie/LocalStorage 丢失**：WKWebView 默认不持久化，需配置 `webviewDebuggingEnabled` 或用 `react-native-cookie` 库。
- **Android 返回键直接退出**：未处理 `BackHandler`，按返回键退出整个页面而非回退 WebView 历史。
- **内存泄漏**：WebView 较重，页面卸载时务必 `null` 掉 ref，避免组件未释放。
- **消息无限触发**：H5 的 `window.addEventListener('message')` 会收到页面内部 `postMessage`，Bridge 协议用 `kind` 字段过滤，只处理 RN 回传的 `response`/`event`。
- **安全：信任边界**：嵌入第三方 H5 时，Bridge 能力要最小化，防止恶意 H5 通过 `call('takePhoto')` 等盗用原生能力。

## 速查表

```
通信方向           方法
──────────────────────────────────────────────────────
H5 -> RN          window.ReactNativeWebView.postMessage(str)
RN 接收           onMessage={e => e.nativeEvent.data}
RN -> H5          webviewRef.current.postMessage(str)
H5 接收           window.addEventListener('message', e => e.data)
注入 JS（加载前）  injectedJavaScriptBeforeContentLoaded
注入 JS（加载后）  injectedJavaScript
URL 拦截           onShouldStartLoadWithRequest 返回 false 阻止
回退历史           webviewRef.current.goBack()
```

Bridge 协议格式：

```
请求  { kind:'request',  id, action, data }
响应  { kind:'response', id, result | error }
事件  { kind:'event',    name, data }
```

容器场景选择：

```
全屏容器（独立 H5 页）   flex:1 + SafeArea + BackHandler 返回键 + 标题联动
普通容器（页面内嵌模块）  固定高度 / 动态高度，不处理返回键，SafeArea 交外层
动态高度                H5 上报 scrollHeight，RN setHeight 调整容器
```

## 小结

- `react-native-webview` 提供 `postMessage` 双向通信，但只有「消息」语义，无「调用-返回」。
- **JSBridge** 在其上封装 RPC：H5 端 `window.bridge.call(action, data) -> Promise`，RN 端按 `action` 路由 handler 并回传结果，靠 `id` 关联请求与响应。
- **容器分全屏与普通**：全屏用 `flex:1` 并处理返回键/SafeArea/标题联动；普通容器给确定高度或动态自适应，不处理返回键。
- **通用容器**整合加载态、错误态、URL 拦截、Android 返回键、Bridge 注入，是生产级混合 App 的标配。
- 安全核心：限制 origin、最小权限注册 handler、校验消息格式，嵌入第三方 H5 时尤其重要。

至此，WebView 专题补充完成。常用 action（存储、震动、截图、路由、用户信息等）的标准协议与实现见[第 20 章](20-JSBridge通用协议案例集.md)；线上错误与性能监控见[第 21 章](21-异常监控与性能监控.md)。结合前 18 章的内容，你现在可以在 RN App 中自如地嵌入 H5 并与之双向通信了。
