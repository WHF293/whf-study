# 第 4 章：Flexbox 布局

## 本章概述

> RN 里没有 CSS Grid，几乎所有布局都靠 Flexbox 完成。好消息是 RN 的 Flexbox 和 CSS 的几乎一致；坏消息是有一个默认值和 Web 不同，会让初学者布局「意外」地竖着排。本章把 Flexbox 在 RN 里的全部要点讲清，并配上实战布局。

Flexbox 是一维布局模型，它沿一条「主轴」排列子元素，并能在「交叉轴」上对齐。RN 把它作为唯一的布局方式，所以必须熟练掌握。

## 4.1 RN 默认 display:flex

在 RN 里，**所有 `View` 默认就是 flex 容器**，不需要写 `display: 'flex'`：

```jsx
import { View } from 'react-native';

export default function App() {
  return (
    // 默认就是 flex 容器, 无需声明 display
    <View style={{ flex: 1, backgroundColor: '#eee' }}>
      <View style={{ height: 60, backgroundColor: '#f00' }} />
      <View style={{ height: 60, backgroundColor: '#0f0' }} />
      <View style={{ height: 60, backgroundColor: '#00f' }} />
    </View>
  );
}
```

### 关键差异：flexDirection 默认 column

这是 RN 和 Web 最大的布局差异：

| 平台      | `flexDirection` 默认值 | 子元素排列方向 |
| :-------- | :--------------------- | :------------- |
| Web CSS   | `row`                  | 横向排         |
| **RN**    | **`column`**           | **纵向排**     |

```jsx
// RN 默认纵向排列
<View style={{ flex: 1 }}>
  <View style={{ height: 50, backgroundColor: 'red' }} />
  <View style={{ height: 50, backgroundColor: 'green' }} />
  <View style={{ height: 50, backgroundColor: 'blue' }} />
</View>
```

上面三个色块会**从上到下**纵向排列。若想横向排，显式声明 `flexDirection: 'row'`。

> 这个默认值非常容易踩坑：从 Web 转来的开发者常疑惑「为什么我几个元素自动排成竖排了」，原因就在这。

## 4.2 flex:1 占满剩余空间

`flex` 属性控制子元素如何瓜分父容器的剩余空间。

```jsx
<View style={{ flex: 1 }}>
  <View style={{ flex: 1, backgroundColor: 'red' }} />    {/* 占 1 份 */}
  <View style={{ flex: 2, backgroundColor: 'green' }} />  {/* 占 2 份 */}
  <View style={{ flex: 1, backgroundColor: 'blue' }} />   {/* 占 1 份 */}
</View>
```

三个子 View 按 1:2:1 分配父容器的高度（因为主轴是 column）。

`flex` 数值的含义：

| 写法        | 行为                                                       |
| :--------- | :--------------------------------------------------------- |
| `flex: 1`  | 等价于 `flexGrow:1, flexShrink:1, flexBasis:0`，占满剩余 |
| `flex: 2`  | 占剩余空间的两倍比例                                       |
| `flex: 0`  | 不伸缩，按自身尺寸                                         |
| 不写       | 默认 `flex: 0`，不参与瓜分                                 |

> 实战中 `flex: 1` 最常用，意为「把剩余空间全给我」。注意 `flex: 1` 和 `flexBasis: 'auto'` 不同，前者基准是 0，后者基准是元素本身大小。

## 4.3 justifyContent：主轴对齐

`justifyContent` 控制子元素在**主轴**方向上的对齐方式。主轴方向由 `flexDirection` 决定（默认 column 时主轴是纵向）。

```jsx
import { View, Text } from 'react-native';

export default function App() {
  return (
    <View style={{ flex: 1, justifyContent: 'center' }}>
      <View style={{ width: 60, height: 60, backgroundColor: 'red' }} />
    </View>
  );
}
```

| 值               | 行为                                   |
| :--------------- | :------------------------------------- |
| `flex-start`     | 默认。靠主轴起点                       |
| `center`         | 居中                                   |
| `flex-end`       | 靠主轴终点                             |
| `space-between`  | 两端贴边，中间均分                     |
| `space-around`   | 每个元素两侧留相等间距（边缘是半份）   |
| `space-evenly`   | 所有间距完全相等（含边缘）             |

```jsx
// space-between: 三个文本两端对齐
<View style={{ flexDirection: 'row', justifyContent: 'space-between', padding: 16 }}>
  <Text>左</Text>
  <Text>中</Text>
  <Text>右</Text>
</View>
```

## 4.4 alignItems：交叉轴对齐

`alignItems` 控制子元素在**交叉轴**（与主轴垂直的方向）上的对齐。

```jsx
<View style={{ flex: 1, flexDirection: 'row', alignItems: 'center' }}>
  <View style={{ width: 60, height: 60, backgroundColor: 'red' }} />
</View>
```

| 值           | 行为                                              |
| :----------- | :------------------------------------------------ |
| `stretch`    | 默认。拉伸填满交叉轴（子元素无交叉轴尺寸时）      |
| `flex-start` | 靠交叉轴起点                                      |
| `center`     | 居中                                              |
| `flex-end`   | 靠交叉轴终点                                      |

> 注意 `stretch` 是默认值，但只对**没有显式交叉轴尺寸**的子元素生效。给了宽度（row 时）或高度（column 时）就不会被拉伸。

## 4.5 flexDirection：主轴方向

四种取值：

```jsx
<View style={{ flex: 1, flexDirection: 'row' }}>
  <View style={{ width: 60, height: 60, backgroundColor: 'red' }} />
  <View style={{ width: 60, height: 60, backgroundColor: 'green' }} />
  <View style={{ width: 60, height: 60, backgroundColor: 'blue' }} />
</View>
```

| 值               | 主轴方向 | 排列顺序           |
| :--------------- | :------- | :----------------- |
| `column`         | 纵向     | 默认，从上到下     |
| `column-reverse` | 纵向     | 从下到上           |
| `row`            | 横向     | 从左到右           |
| `row-reverse`    | 横向     | 从右到左           |

切换 `flexDirection` 时，`justifyContent` 和 `alignItems` 作用的方向也随之切换：`justify` 永远沿主轴，`align` 永远沿交叉轴。

## 4.6 flexWrap 与 gap

### flexWrap：换行

默认情况下，flex 子元素挤在一行/列里，溢出部分会被压缩或裁切。`flexWrap: 'wrap'` 让它们换行：

```jsx
<View style={{ flex: 1, flexDirection: 'row', flexWrap: 'wrap' }}>
  {Array.from({ length: 10 }).map((_, i) => (
    <View
      key={i}
      style={{ width: 80, height: 80, margin: 4, backgroundColor: '#2196F3' }}
    />
  ))}
</View>
```

| 值             | 行为                       |
| :------------- | :------------------------- |
| `nowrap`       | 默认。不换行，可能溢出     |
| `wrap`         | 溢出后换行                 |
| `wrap-reverse` | 换行，且反向排列           |

### gap：间距

新版 RN（0.71+）支持 `gap`、`rowGap`、`columnGap`，给子元素之间统一加间距，比每个子元素写 `margin` 干净：

```jsx
<View style={{ flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
  {Array.from({ length: 12 }).map((_, i) => (
    <View key={i} style={{ width: 80, height: 80, backgroundColor: '#4CAF50' }} />
  ))}
</View>
```

> `gap` 只作用于子元素**之间**，不影响首尾。Expo SDK 51+ / RN 0.74 完全支持。

## 4.7 alignSelf 与 alignContent

### alignSelf：单个子元素交叉轴对齐

覆盖父容器 `alignItems` 对单个子元素的影响：

```jsx
<View style={{ flex: 1, flexDirection: 'row', alignItems: 'center' }}>
  <View style={{ width: 40, height: 40, backgroundColor: 'red' }} />
  {/* 这个单独靠下 */}
  <View style={{ width: 40, height: 40, backgroundColor: 'blue', alignSelf: 'flex-end' }} />
  <View style={{ width: 40, height: 40, backgroundColor: 'green' }} />
</View>
```

### alignContent：多行交叉轴对齐

当 `flexWrap: 'wrap'` 后出现多行时，`alignContent` 控制这些行在交叉轴上的分布：

```jsx
<View
  style={{
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignContent: 'space-between',  // 多行之间均匀分布
  }}
>
  {/* 多个子元素 */}
</View>
```

取值与 `justifyContent` 类似：`flex-start` / `center` / `flex-end` / `stretch` / `space-between` / `space-around`。

> 只有 `flexWrap: 'wrap'` 后多行场景才生效，单行时无效。

## 4.8 经典居中

RN 里最常用的居中写法：

```jsx
import { View, Text } from 'react-native';

export default function App() {
  return (
    <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
      <Text>我在屏幕正中</Text>
    </View>
  );
}
```

三要素：

1. 父容器 `flex: 1`（撑满屏幕，提供居中空间）。
2. `justifyContent: 'center'`（主轴居中）。
3. `alignItems: 'center'`（交叉轴居中）。

> 这套组合是 RN 布局的「Hello World」，记住它就能解决大多数居中需求。

## 4.9 SafeAreaView 与 useSafeAreaInsets

刘海、状态栏、底部手势条会遮挡内容。处理方式有两种。

### SafeAreaView

`react-native` 自带，仅 iOS 生效，自动给安全区加 padding：

```jsx
import { SafeAreaView, Text } from 'react-native';

export default function App() {
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#fff' }}>
      <Text>内容不会被刘海挡住</Text>
    </SafeAreaView>
  );
}
```

### useSafeAreaInsets（推荐，跨平台）

`react-native-safe-area-context` 库提供，跨平台、更精细。Expo SDK 51 默认已包含此库：

```bash
# 若未安装可补装, Expo 项目通常已自带
npx expo install react-native-safe-area-context
```

```jsx
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { View, Text } from 'react-native';

function Content() {
  const insets = useSafeAreaInsets();
  return (
    <View
      style={{
        flex: 1,
        paddingTop: insets.top,           // 顶部状态栏高度
        paddingBottom: insets.bottom,     // 底部手势条高度
        paddingLeft: insets.left,
        paddingRight: insets.right,
      }}
    >
      <Text>跨平台安全区适配</Text>
    </View>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <Content />
    </SafeAreaProvider>
  );
}
```

> `useSafeAreaInsets` 返回 `{ top, bottom, left, right }`，可以精确控制哪一侧留白。`SafeAreaProvider` 必须放在根组件包裹所有需要安全区的页面。

## 4.10 Dimensions 与 useWindowDimensions

响应式布局需要知道屏幕宽高。

### Dimensions（命令式）

```jsx
import { Dimensions } from 'react-native';

const { width, height } = Dimensions.get('window');
console.log('屏幕宽高:', width, height);
```

> `Dimensions.get('window')` 拿到的是应用可视区尺寸（不含状态栏），`'screen'` 是整屏物理尺寸。

### useWindowDimensions（推荐，响应式）

`Dimensions` 是命令式的，**不会在屏幕旋转或窗口变化时自动更新**。RN 0.61+ 提供了响应式的 hook：

```jsx
import { useWindowDimensions, View, Text } from 'react-native';

export default function App() {
  const { width, height } = useWindowDimensions();

  const isLandscape = width > height;
  return (
    <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
      <Text>{isLandscape ? '横屏' : '竖屏'}</Text>
      <Text>宽 {width}, 高 {height}</Text>
    </View>
  );
}
```

`useWindowDimensions` 在屏幕旋转、分屏调整时**自动重渲染**，是做响应式的首选。

```jsx
// 根据宽度决定列数
const numColumns = width > 600 ? 3 : 2;
```

> 它替代了 Web 上 `@media` 媒体查询的角色。第 11 章会进一步讲平台适配。

## 4.11 绝对定位与 zIndex

### position

RN 支持两种定位：

| 值          | 行为                                        |
| :--------- | :------------------------------------------ |
| `relative` | 默认。按正常文档流布局                       |
| `absolute` | 脱离文档流，相对最近的非 static 父容器定位   |

注意 RN **没有 `fixed`**（没有浏览器视口概念），想模拟「固定」效果就把 `absolute` 放在一个 `flex: 1` 的根容器里。

```jsx
import { View, Text } from 'react-native';

export default function App() {
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flex: 1, backgroundColor: '#f5f5f5' }}>
        <Text>主内容</Text>
      </View>
      {/* 绝对定位悬浮按钮 */}
      <View
        style={{
          position: 'absolute',
          right: 16,
          bottom: 16,
          width: 56,
          height: 56,
          borderRadius: 28,
          backgroundColor: '#2196F3',
          justifyContent: 'center',
          alignItems: 'center',
        }}
      >
        <Text style={{ color: '#fff', fontSize: 24 }}>+</Text>
      </View>
    </View>
  );
}
```

### zIndex

控制同层级兄弟元素的层叠顺序（数字大的在上）：

```jsx
<View>
  <View style={{ position: 'absolute', zIndex: 1, ... }} />
  <View style={{ position: 'absolute', zIndex: 2, ... }} />  {/* 在上 */}
</View>
```

> RN 的 `zIndex` 只在兄弟节点之间生效，不像 CSS 那样有全局层叠上下文。跨层级调节顺序要靠组件结构。

## 4.12 实战示例

### 1. 顶部导航栏布局

左返回 + 中标题 + 右操作的经典三段式：

```jsx
import { View, Text, Pressable, StyleSheet } from 'react-native';

export default function NavBar() {
  return (
    <View style={styles.nav}>
      <Pressable style={styles.side}>
        <Text style={styles.sideText}>返回</Text>
      </Pressable>
      <View style={styles.title}>
        <Text style={styles.titleText} numberOfLines={1}>页面标题</Text>
      </View>
      <Pressable style={styles.side}>
        <Text style={styles.sideText}>更多</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  nav: {
    height: 50,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderColor: '#eee',
  },
  // 左右两侧定宽, 中间 flex:1 占满
  side: { width: 64, alignItems: 'center' },
  sideText: { color: '#2196F3', fontSize: 16 },
  title: { flex: 1, alignItems: 'center' },
  titleText: { fontSize: 17, fontWeight: '600' },
});
```

要点：`flexDirection: 'row'`，中间 `flex: 1` 占满，两侧固定宽度配 `alignItems` 居中。

### 2. 卡片布局

图文混排卡片：

```jsx
import { View, Text, Image, StyleSheet } from 'react-native';

export default function Card() {
  return (
    <View style={styles.card}>
      {/* 横向排列: 图 + 文 */}
      <View style={styles.row}>
        <Image
          source={{ uri: 'https://reactnative.dev/img/tiny_logo.png' }}
          style={styles.avatar}
        />
        <View style={styles.info}>
          <Text style={styles.name} numberOfLines={1}>用户名</Text>
          <Text style={styles.desc} numberOfLines={2}>一段简介文字...</Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 12,
    marginHorizontal: 16,
    marginVertical: 8,
  },
  row: { flexDirection: 'row', alignItems: 'center' },
  avatar: { width: 48, height: 48, borderRadius: 24, marginRight: 12 },
  info: { flex: 1 },  // 占满图片右侧的剩余空间
  name: { fontSize: 16, fontWeight: '600', marginBottom: 4 },
  desc: { fontSize: 13, color: '#666' },
});
```

要点：`flexDirection: 'row'` + `alignItems: 'center'` 让头像和文字垂直居中；文字区 `flex: 1` 占满剩余宽度。

### 3. 底部固定按钮

内容可滚动，底部按钮固定不随内容滚：

```jsx
import { View, Text, ScrollView, Pressable, StyleSheet } from 'react-native';

export default function Screen() {
  return (
    <View style={styles.screen}>
      {/* 可滚动内容区, flex:1 占满除底部外的空间 */}
      <ScrollView style={styles.content}>
        {Array.from({ length: 20 }).map((_, i) => (
          <Text key={i} style={styles.item}>第 {i + 1} 行</Text>
        ))}
      </ScrollView>
      {/* 底部按钮区, 不参与 flex:1 瓜分, 按自身高度贴底 */}
      <View style={styles.footer}>
        <Pressable style={styles.btn}>
          <Text style={styles.btnText}>下一步</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#fff' },
  content: { flex: 1, padding: 16 },   // flex:1 占满剩余
  item: { fontSize: 16, paddingVertical: 12, borderBottomWidth: 1, borderColor: '#eee' },
  footer: { padding: 16, borderTopWidth: 1, borderColor: '#eee' },
  btn: { backgroundColor: '#2196F3', paddingVertical: 14, borderRadius: 8, alignItems: 'center' },
  btnText: { color: '#fff', fontSize: 16, fontWeight: '600' },
});
```

要点：根容器 `flex: 1`，内容区 `flex: 1` 占满剩余高度，底部 `footer` 不写 `flex`，按自身高度贴底。这种「弹性内容 + 固定底部」是 RN 最常见的页面骨架。

> 想让底部按钮悬浮在内容之上（不挤压内容），把 `footer` 改为 `position: 'absolute', bottom: 0, left: 0, right: 0`，同时给 `ScrollView` 加 `paddingBottom` 留出避让空间。

## 常见陷阱与最佳实践

- **flexDirection 默认 column**：从 Web 过来最容易踩的坑，想横排必须显式写 `flexDirection: 'row'`。
- **alignItems 默认 stretch**：子元素若没设交叉轴尺寸会被拉伸，想保持原大小要显式设尺寸或改 `alignItems`。
- **flex:1 不等于 height:100%**：`flex: 1` 是「占满父容器剩余空间」，父容器必须有确定高度（如本身 `flex: 1`）才生效。
- **Dimensions 不响应旋转**：`Dimensions.get` 是一次性快照，屏幕旋转后不自动更新；用 `useWindowDimensions`。
- **SafeAreaView 仅 iOS 生效**：跨平台用 `react-native-safe-area-context` 的 `useSafeAreaInsets`。
- **没有 position: fixed**：用 `absolute` 放在 `flex:1` 根容器内模拟固定效果。
- **zIndex 仅兄弟节点生效**：跨层级调顺序要重组组件结构，不能光靠 zIndex。
- **gap 在旧版 RN 不支持**：Expo SDK 51+ / RN 0.71+ 才支持 `gap`，老项目用 `margin` 替代。
- **flexWrap 后高度可能塌陷**：`wrap` 模式下若父容器没固定高度，子元素行高可能不可预期，必要时给父容器明确高度。

## 速查表

```
属性              作用                     常用值
──────────────────────────────────────────────────────────
flexDirection     主轴方向(默认 column)    row / column / row-reverse / column-reverse
justifyContent    主轴对齐(默认 start)     center / flex-end / space-between / space-around / space-evenly
alignItems        交叉轴对齐(默认 stretch) flex-start / center / flex-end / stretch
flexWrap          换行(默认 nowrap)        wrap / nowrap
gap               子元素间距               数字
flex              占剩余空间比例           1 / 2 / 0
alignSelf         单元素交叉轴对齐         flex-start / center / flex-end / stretch
alignContent      多行交叉轴对齐           space-between / center / ...
position          定位(默认 relative)      absolute / relative
zIndex            层叠顺序                 数字
```

```
居中三件套                  flex:1 + justifyContent:center + alignItems:center
横排                        flexDirection:'row'
等分                        子元素都 flex:1
底部固定                    内容 flex:1 + 底部不写 flex
安全区                      useSafeAreaInsets (跨平台) / SafeAreaView (仅 iOS)
响应式宽高                  useWindowDimensions
```

## 小结

- RN 默认 `display: flex`，且 **`flexDirection` 默认 `column`**（与 Web 不同），想横排要显式声明。
- `flex: 1` 让子元素占满父容器剩余空间，是布局的核心工具。
- `justifyContent`（主轴）+ `alignItems`（交叉轴）+ `flex: 1` 是居中三件套。
- 跨平台安全区用 `react-native-safe-area-context` 的 `useSafeAreaInsets`，响应式尺寸用 `useWindowDimensions`。
- 绝对定位用 `position: 'absolute'`（没有 `fixed`），`zIndex` 仅在兄弟节点间生效。

下一章进入交互，学习 [文本输入与用户交互](05-文本输入与用户交互.md)。
