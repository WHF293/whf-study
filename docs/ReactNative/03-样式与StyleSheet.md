# 第 3 章：样式与 StyleSheet

## 本章概述

> 在 Web 上写 CSS 是 `color: red; font-size: 14px;`，在 RN 上怎么写样式？答案是用 JavaScript 对象，配合 `StyleSheet.create`。本章讲清 RN 的样式规则、单位、与 CSS 的关键差异，以及组织样式的几种常见方式。

RN 的样式系统沿用了 CSS 的很多概念（尤其 Flexbox），但写法是 JS 对象，且**不支持全部 CSS 特性**。理解它的边界，能避免大量「为什么这个样式不生效」的困惑。

## 3.1 StyleSheet.create

`StyleSheet.create` 是 RN 推荐的样式创建方式。它接收一个样式对象表（键名是样式名，值是样式对象），返回一个同样结构的引用。

```jsx
import { StyleSheet, View, Text } from 'react-native';

export default function App() {
  return (
    <View style={styles.container}>
      <Text style={styles.title}>标题</Text>
      <Text style={styles.body}>正文内容</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: 16,
    backgroundColor: '#fff',
  },
  title: {
    fontSize: 20,
    fontWeight: 'bold',
  },
  body: {
    fontSize: 14,
    color: '#333',
  },
});
```

### 为什么用 create 而不是直接写对象

`StyleSheet.create` 内部会把样式对象转成**整数 id 引用**，跨组件传递时只传 id，而不是整个对象。这样做有两个好处：

- **性能更好**：原生侧可以通过 id 缓存和复用样式，减少跨 Bridge 的数据量。
- **错误提示更友好**：用了不存在的样式属性时，RN 会直接报警告（如把 `backgroundColor` 误写成 `background-color`）。

> 即使写一个临时样式，也推荐走 `StyleSheet.create`，而非随手 `{}`。

## 3.2 样式属性用 camelCase

RN 的样式属性用**驼峰命名**，不是 CSS 的短横线分隔：

```jsx
// ✅ 正确：camelCase
const styles = StyleSheet.create({
  box: {
    backgroundColor: '#2196F3',  // 不是 background-color
    fontSize: 16,                 // 不是 font-size
    borderRadius: 8,              // 不是 border-radius
    paddingHorizontal: 12,        // 不是 padding-horizontal
  },
});
```

常见的对应关系：

| CSS 写法              | RN 写法                |
| :-------------------- | :--------------------- |
| `background-color`    | `backgroundColor`      |
| `font-size`           | `fontSize`             |
| `font-weight`         | `fontWeight`           |
| `border-radius`       | `borderRadius`         |
| `padding-horizontal`  | `paddingHorizontal`    |
| `margin-vertical`     | `marginVertical`       |
| `border-bottom-width` | `borderBottomWidth`    |
| `text-align`          | `textAlign`            |
| `z-index`             | `zIndex`               |

> RN 还提供了一些复合简写：`paddingHorizontal`（左右内边距）、`marginVertical`（上下外边距）、`borderBottomWidth` 等，比 CSS 更细粒度。

## 3.3 单位：dp 与数字

RN 的尺寸单位是**数字**，代表 dp（density-independent pixels，密度无关像素），不需要加 `px` 后缀：

```jsx
const styles = StyleSheet.create({
  box: {
    width: 200,        // 200 dp
    height: 100,       // 100 dp
    fontSize: 16,      // 字体也是数字
    margin: 12,        // 外边距
    borderRadius: 8,
  },
});
```

- **dp 自动处理屏幕密度**：在高清屏（retina）和普通屏上，1 dp 视觉大小一致。RN 内部根据设备像素密度做换算，你不用操心。
- **字体也用数字**：不像 Web 用 `16px` 或 `1rem`，RN 直接写 `16`。
- **不需要任何单位后缀**：写 `200` 即可，`200px` / `200pt` 都会报错。
- **百分比有限支持**：少数属性（如 `width: '50%'`、`height: '100%'`）支持字符串百分比，主要用在相对父容器布局。

> 字体大小默认会随系统字号设置变化（`allowFontScaling` 默认 true），无障碍场景下建议保持；若需固定字号可设 `allowFontScaling={false}`。

## 3.4 RN 不支持的 CSS 特性

RN 的样式是 CSS 的一个**精简子集**，很多 Web 常用特性**没有**：

| 不支持的特性                | 说明 / 替代方案                                       |
| :-------------------------- | :---------------------------------------------------- |
| **CSS Grid**                | 只能用 Flexbox 布局（第 4 章详讲）                    |
| **样式级联与继承**          | 仅 `Text` 嵌套 `Text` 时继承，其他不继承              |
| **伪类 `::hover` / `:focus`** | 用 `Pressable` 的 `style` 函数感知交互态            |
| **全局样式表**              | 没有 `*`、没有 `body`、没有 CSS 文件                  |
| **媒体查询 `@media`**       | 用 `useWindowDimensions` 做响应式（第 4 章）          |
| **`calc()` / CSS 变量**     | 用 JS 计算后传入                                       |
| **`transition` / `animation`** | 用 `Animated` API（第 13 章）                      |
| **`box-shadow`**            | 仅支持 `shadowColor/shadowOffset/shadowOpacity/shadowRadius`，且仅 iOS；Android 用 `elevation` |
| **`overflow: scroll`**      | 滚动要用 `ScrollView` 组件，不是样式                  |

> 不要把 CSS 的全部心智模型搬过来。RN 里布局 = Flexbox，交互态 = 组件状态驱动样式，动画 = `Animated`。

## 3.5 内联 style vs StyleSheet.create

两种写法都能用：

```jsx
// 内联：每次渲染都创建新对象
<View style={{ flex: 1, backgroundColor: '#fff' }} />

// create：复用引用
<View style={styles.container} />
```

**为什么 `create` 更优**：

1. **避免每次渲染创建新对象**：内联 <code v-pre>{{ }}</code> 每次组件渲染都会新建一个对象，造成无谓的 GC 压力，还可能触发子组件不必要的重渲染。
2. **减少跨 Bridge 数据**：`create` 后传的是 id，内联传的是整个对象。
3. **可读性与复用**：样式集中管理，多处复用同一个样式引用。

> 临时调试、一次性样式可以内联；正式代码尽量 `create`。

## 3.6 样式组合：数组与条件样式

`style` 属性接收**样式对象数组**，按顺序合并，后者覆盖前者同名属性：

```jsx
import { View, StyleSheet } from 'react-native';

export default function App() {
  return (
    // 数组合并：extra 覆盖 base 的同名属性
    <View style={[styles.base, styles.extra]} />
  );
}

const styles = StyleSheet.create({
  base: { padding: 12, backgroundColor: '#fff', borderRadius: 8 },
  extra: { backgroundColor: '#f5f5f5' },  // 覆盖 base 的 backgroundColor
});
```

### 条件样式

利用数组和短路运算实现条件样式：

```jsx
<View style={[styles.card, isActive && styles.cardActive, isDark && styles.cardDark]} />
```

- `isActive` 为 `true` 时加入 `styles.cardActive`；`false` 时 `false && ...` 结果是 `false`，被 RN 忽略。
- 多个条件可叠加，最终合并。

### 内联与 create 混用

```jsx
// 基础样式走 create, 动态值用内联覆盖
<View style={[styles.box, { width: dynamicWidth }]} />
```

这种写法很常见：静态部分用 `create`，动态部分用内联对象覆盖。

## 3.7 共享样式与组件封装

样式表可以在模块间共享。常见做法是把样式抽到单独文件：

```jsx
// styles/shared.js
import { StyleSheet } from 'react-native';

export const shared = StyleSheet.create({
  card: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 16,
    shadowColor: '#000',
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 2,
  },
  title: { fontSize: 18, fontWeight: 'bold' },
  subtitle: { fontSize: 14, color: '#666' },
});
```

```jsx
// 在组件中引用
import { View, Text } from 'react-native';
import { shared } from '../styles/shared';

export default function Card() {
  return (
    <View style={shared.card}>
      <Text style={shared.title}>卡片标题</Text>
      <Text style={shared.subtitle}>副标题</Text>
    </View>
  );
}
```

> 推荐做法：与特定组件强绑定的样式放组件文件内；跨组件复用的设计 token（颜色、间距、字号）抽到共享文件或常量。设计 token 也可不经过 `StyleSheet.create`，直接导出颜色/间距常量供样式对象引用。

## 3.8 平台特定样式：Platform.select

需要给 iOS 和 Android 不同的样式时，用 `Platform` API：

```jsx
import { Platform, StyleSheet } from 'react-native';

const styles = StyleSheet.create({
  header: {
    height: 50,
    // Platform.select 按平台返回不同值, 用展开运算符合并
    ...Platform.select({
      ios: { shadowColor: '#000', shadowOpacity: 0.1, shadowRadius: 4 },
      android: { elevation: 4 },
      default: {},
    }),
  },
});
```

`Platform.select({ ios, android, default })` 返回当前平台对应的对象，配合展开运算符 `...` 合并到样式里。

### Platform.OS 判断

也可以直接判断平台：

```jsx
import { Platform } from 'react-native';

const marginTop = Platform.OS === 'ios' ? 50 : 0;
```

> 更复杂的平台差异可以拆成单独文件：`Component.ios.js` 和 `Component.android.js`，RN 打包时自动选对应文件（第 11 章详讲）。

## 3.9 颜色写法

RN 支持多种颜色格式：

```jsx
const styles = StyleSheet.create({
  hex: { backgroundColor: '#2196F3' },                  // 十六进制
  hexShort: { backgroundColor: '#fff' },                // 简写
  rgb: { backgroundColor: 'rgb(33, 150, 243)' },        // rgb
  rgba: { backgroundColor: 'rgba(33, 150, 243, 0.5)' }, // 带透明度
  named: { backgroundColor: 'steelblue' },              // CSS 命名色
  transparent: { backgroundColor: 'transparent' },      // 透明
});
```

| 写法            | 示例                          |
| :-------------- | :---------------------------- |
| 十六进制         | `'#2196F3'` / `'#fff'`        |
| rgb             | `'rgb(33, 150, 243)'`         |
| rgba            | `'rgba(33, 150, 243, 0.5)'`   |
| 命名色           | `'steelblue'` / `'red'`       |
| 透明             | `'transparent'`               |

> RN 也支持 `hsl()` 和 `hsla()`，但不支持 `currentColor` 关键字。

## 常见陷阱与最佳实践

- **属性名写错不报错只警告**：`background-color` 会被静默忽略，要养成用驼峰的习惯。`StyleSheet.create` 会打警告，但内联对象不会。
- **不要加 px 单位**：`width: 200px` 会报错或被忽略，直接写 `200`。
- **View 不能直接继承文字样式**：给 `View` 加 `fontSize` 不会影响里面的 `Text`，文字样式要加到 `Text` 本身。
- **阴影仅 iOS 生效**：`shadowColor` 等只在 iOS 上显示，Android 上要用 `elevation`。跨平台阴影用 `Platform.select` 同时给两套。
- **百分比支持有限**：`width: '50%'` 可以，但 `padding: '10%'` 在不同平台行为不一致，尽量用数字。
- **避免把整个内联对象当 prop 频繁传递**：每次渲染新建对象会触发子组件不必要的重渲染，能用 `create` 就用。
- **样式数组里的 `false`/`null`/`undefined` 会被忽略**：这特性正好用来做条件样式，但注意别误传非样式对象。
- **Expo Go 中字体需手动加载**：用自定义字体要 `expo-font` 的 `useFonts` 加载完再渲染，否则文字不显示（第 11 章详讲）。

## 速查表

```
任务                     写法
─────────────────────────────────────────────────────
创建样式表               StyleSheet.create({ name: {...} })
使用样式                 style={styles.name}
组合样式                 style={[styles.a, styles.b]}
条件样式                 style={[styles.a, cond && styles.b]}
内联覆盖                 style={[styles.a, { width: 100 }]}
平台差异                 ...Platform.select({ ios:{}, android:{} })
判断平台                 Platform.OS === 'ios'
```

```
单位 / 写法        说明
──────────────────────────────────────
数字 200           200 dp, 自动处理密度
'50%'              字符串百分比, 受限支持
'#fff'             十六进制颜色
'rgba(0,0,0,0.5)'  带透明度颜色
fontSize: 16       字体也是数字, 无 px
```

## 小结

- 用 `StyleSheet.create` 创建样式表，性能优于内联对象，是 RN 推荐写法。
- 样式属性用 **camelCase**，单位用**数字（dp）**无后缀，字体也用数字。
- RN 是 CSS 的精简子集：**无 CSS Grid、无样式继承（Text 嵌套除外）、无伪类、无全局样式表**。
- `style` 支持数组组合与条件样式：`[styles.a, cond && styles.b]`。
- 平台差异用 `Platform.select` 处理，尤其阴影（iOS shadow / Android elevation）。

下一章深入布局，学习 [Flexbox 布局](04-Flexbox布局.md)。
