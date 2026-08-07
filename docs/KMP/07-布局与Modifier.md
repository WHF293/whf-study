# 第 7 章：布局与 Modifier

## 本章概述

> 有了 `@Composable` 和状态，下一步是把界面摆出来。Compose 的布局三件套 `Box`/`Column`/`Row` 几乎是 CSS Flexbox 的翻版，而 `Modifier` 链则像 Tailwind 类名串联--每步返回新 `Modifier`，顺序敏感、不可变。本章用 Flexbox 视角讲清布局。

如果你写过 Flexbox，这一章基本是「换名字」。理解三大容器、`Modifier` 链、`Arrangement`/`Alignment`，就能搭出绝大多数界面。

## 7.1 三大容器：Box / Column / Row

Compose 的三个核心布局容器，对应 CSS 的层叠和弹性盒：

| Compose   | CSS 等价                          | 用途               |
| :-------- | :-------------------------------- | :----------------- |
| `Box`     | `position: relative` + 层叠       | 子元素堆叠、定位对齐 |
| `Column`  | `flex-direction: column`          | 子元素竖向排列      |
| `Row`     | `flex-direction: row`             | 子元素横向排列      |

```kotlin
// Box：子元素层叠，默认从左上角起
Box {
    Text("底层")
    Text("上层")  // 覆盖在"底层"之上
}

// Column：竖向排列
Column {
    Text("第一行")
    Text("第二行")
}

// Row：横向排列
Row {
    Text("左")
    Text("右")
}
```

> **类比**：`Box` ≈ `div` 里子元素绝对定位堆叠；`Column`/`Row` ≈ `display: flex` + `flex-direction`。和 Flexbox 不同的是，Compose 没有 `display: grid`，复杂网格用 `LazyVerticalGrid`（第 8 章）。

## 7.2 Modifier：链式样式

`Modifier` 是 Composable 的**样式与行为修饰器**，链式调用、不可变：

```kotlin
Text(
    text = "蜜璃",
    modifier = Modifier
        .background(Color.Pink)
        .padding(16.dp)
        .clip(RoundedCornerShape(8.dp))
)
```

对应 React/CSS：

```jsx
<div style={{
    backgroundColor: 'pink',
    padding: '16px',
    borderRadius: '8px'
}}>蜜璃</div>
```

`Modifier` 的特点：

- **不可变链**：每个修饰符方法返回一个**新的 `Modifier`**，原 `Modifier` 不变（和 `String` 一样）。
- **链式串联**：写法像 Tailwind 类名拼接，但用方法调用。
- **顺序敏感**：后面会讲，`padding` 在 `background` 前还是后，效果完全不同。
- **每个 Composable 都接 `modifier` 参数**：约定第一个参数是 `modifier`，便于外部覆盖。

> **类比**：`Modifier` ≈ CSS-in-JS 链式写法（`styled.div\`...\``）或 Tailwind 的 `className="bg-pink p-4 rounded"`。不可变性让它和 Tailwind 的字符串拼接更接近。

## 7.3 常用 Modifier 速览

| Modifier                          | 作用                       | CSS 近似                |
| :-------------------------------- | :------------------------- | :---------------------- |
| `.padding(16.dp)`                 | 内边距                     | `padding`               |
| `.fillMaxWidth()` / `fillMaxSize()` | 撑满宽 / 撑满            | `width: 100%` / `100%`  |
| `.size(120.dp)`                   | 固定尺寸                   | `width;height`          |
| `.width(80.dp)` / `.height(80.dp)` | 固定宽/高                  | `width` / `height`      |
| `.background(Color.Red)`          | 背景                       | `background-color`      |
| `.clip(RoundedCornerShape(8.dp))` | 圆角裁剪                   | `border-radius`         |
| `.border(1.dp, Color.Gray)`       | 边框                       | `border`                |
| `.clickable { ... }`              | 点击                       | `onClick`               |
| `.align(Alignment.Center)`        | 在父容器内对齐（Box 子元素）| `align-items`/`justify` |

```kotlin
Box(
    modifier = Modifier
        .size(200.dp)
        .background(Color.LightGray)
        .padding(12.dp)
        .clip(RoundedCornerShape(12.dp))
) {
    Text("内容", modifier = Modifier.align(Alignment.Center))
}
```

## 7.4 Arrangement：主轴排列

`Column`/`Row` 的子元素沿**主轴**（Column 主轴是竖向，Row 主轴是横向）如何排布，由 `verticalArrangement` / `horizontalArrangement` 决定，对应 Flexbox 的 `justify-content`：

| Arrangement              | Flexbox `justify-content` | 效果                   |
| :----------------------- | :------------------------ | :--------------------- |
| `Arrangement.Start`      | `flex-start`              | 起点对齐，紧贴         |
| `Arrangement.Center`     | `center`                  | 居中                   |
| `Arrangement.End`        | `flex-end`                | 末尾对齐               |
| `Arrangement.SpaceBetween` | `space-between`         | 两端贴边，中间均分     |
| `Arrangement.SpaceEvenly` | `space-evenly`           | 所有间距相等（含两端） |
| `Arrangement.SpaceAround` | `space-around`           | 两端半间距，中间全间距 |
| `Arrangement.spacedBy(8.dp)` | `gap: 8px`             | 固定间距               |

```kotlin
Row(
    modifier = Modifier.fillMaxWidth(),
    horizontalArrangement = Arrangement.SpaceBetween  // 类比 justify-content: space-between
) {
    Text("左")
    Text("中")
    Text("右")
}
```

## 7.5 Alignment：交叉轴对齐

`Column`/`Row` 的子元素在**交叉轴**上如何对齐，由 `horizontalAlignment` / `verticalAlignment` 决定，对应 `align-items`：

| Alignment          | Flexbox `align-items` | 效果                |
| :----------------- | :-------------------- | :------------------ |
| `Alignment.Start`  | `flex-start`          | 交叉轴起点          |
| `Alignment.Center` | `center`              | 交叉轴居中          |
| `Alignment.End`    | `flex-end`            | 交叉轴末尾          |
| `Alignment.Top`    | `flex-start`（竖向）  | 顶部（Row 用）      |
| `Alignment.Bottom` | `flex-end`（竖向）    | 底部（Row 用）      |

```kotlin
Column(
    modifier = Modifier.fillMaxWidth(),
    horizontalAlignment = Alignment.CenterHorizontally  // 类比 align-items: center
) {
    Text("居中的文本")
}
```

> **主轴 vs 交叉轴**：`Column` 竖向排列，主轴竖向 → `verticalArrangement` 控制竖向，`horizontalAlignment` 控制横向；`Row` 反过来。这和 Flexbox 的 `flex-direction` 决定主轴方向是同一回事。

## 7.6 Spacer：留白

容器内显式留白用 `Spacer`：

```kotlin
Column {
    Text("标题")
    Spacer(modifier = Modifier.height(16.dp))  // 16dp 竖向空白
    Text("正文")
}
```

> **类比**：`Spacer` ≈ 一个空的 `<div style=&#123;&#123;height: '16px'&#125;&#125;>`，或者 Flexbox 的 `gap`（但 `gap` 在 Compose 里用 `Arrangement.spacedBy` 更直接）。

## 7.7 Box 的 align：子元素定位

`Box` 里子元素的对齐用 `Modifier.align(Alignment.X)`，因为 Box 是层叠容器，子元素需要明确定位：

```kotlin
Box(modifier = Modifier.size(200.dp)) {
    Text("居中", modifier = Modifier.align(Alignment.Center))
    Text("左上", modifier = Modifier.align(Alignment.TopStart))
    Text("右下", modifier = Modifier.align(Alignment.BottomEnd))
}
```

> `Box` 的 `align` 和 `Column`/`Row` 的 `Arrangement`/`Alignment` 不一样：`Box` 子元素各自定位，`Column`/`Row` 是整批子元素统一排列。

## 7.8 Modifier 顺序敏感

`Modifier` 链是**有序**的，顺序不同效果不同。最经典的例子是 `padding` 和 `background`：

```kotlin
// 写法 A：先 padding 再 background
Box(
    modifier = Modifier
        .padding(16.dp)        // 外边距：背景整体内缩
        .background(Color.Red)
        .size(100.dp)
)
// 视觉：背景色块比父容器小 16dp，背景紧贴内容

// 写法 B：先 background 再 padding
Box(
    modifier = Modifier
        .background(Color.Red) // 背景：先铺满
        .padding(16.dp)        // 内边距：内容内缩，背景外延
        .size(100.dp)
)
// 视觉：背景铺满 100dp，内容向内缩 16dp
```

口诀：**先写的在外层，后写的在内层**。`Modifier` 链像洋葱，从外到内依次包裹。

> **类比 CSS**：`padding` 在 `background` 前 ≈ 给元素加了 `margin`（外边距）后再上色；`padding` 在 `background` 后 ≈ 给元素上色后留内边距。Compose 把 margin 和 padding 合并成了一个 `padding`，靠顺序区分内外。

## 7.9 weight：弹性分配

`Column`/`Row` 里子元素可用 `Modifier.weight(float)` 弹性占用剩余空间，对应 Flexbox 的 `flex-grow`：

```kotlin
Row(modifier = Modifier.fillMaxWidth()) {
    Text("左", modifier = Modifier.weight(1f))   // 占 1 份
    Text("中", modifier = Modifier.weight(2f))   // 占 2 份
    Text("右", modifier = Modifier.weight(1f))   // 占 1 份
}
// 三段宽度比例 1:2:1
```

> `weight` 只在 `Row`/`Column` 的直接子元素里有效（作用域是 `RowScope`/`ColumnScope`）。和 Flexbox 的 `flex: 1` 一样，按比例分配**剩余空间**。

## 7.10 实战：登录卡片 + 列表项

把上面拼起来，写一个登录卡片：

```kotlin
@Composable
fun LoginCard() {
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .padding(24.dp)
            .background(Color.White, RoundedCornerShape(16.dp))
            .padding(24.dp)  // 内边距：内容距卡片边缘
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text("登录", style = MaterialTheme.typography.headlineMedium)
            Spacer(modifier = Modifier.height(16.dp))
            TextField(
                value = "", onValueChange = {},
                label = { Text("账号") },
                modifier = Modifier.fillMaxWidth()
            )
            Spacer(modifier = Modifier.height(8.dp))
            TextField(
                value = "", onValueChange = {},
                label = { Text("密码") },
                modifier = Modifier.fillMaxWidth()
            )
            Spacer(modifier = Modifier.height(16.dp))
            Button(
                onClick = {},
                modifier = Modifier.fillMaxWidth()
            ) {
                Text("提交")
            }
        }
    }
}
```

再看一个列表项（左头像 + 中文本 + 右操作）：

```kotlin
@Composable
fun UserListItem(name: String, desc: String) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable { /* 点击事件 */ }
            .padding(16.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp)  // 子元素间距
    ) {
        // 头像
        Box(
            modifier = Modifier
                .size(48.dp)
                .clip(CircleShape)
                .background(Color.Gray)
        )
        // 中间文本，weight 占满剩余空间
        Column(modifier = Modifier.weight(1f)) {
            Text(name, style = MaterialTheme.typography.titleMedium)
            Text(desc, style = MaterialTheme.typography.bodySmall)
        }
        // 右侧操作
        Icon(Icons.Default.MoreVert, contentDescription = "更多")
    }
}
```

这两个例子覆盖了三大容器、`Modifier` 链、对齐、间距、`weight`--真实界面基本都能这么拼出来。

## 常见陷阱与最佳实践

- **Modifier 顺序写错效果不对**：`padding` 和 `background` 顺序错了背景范围就变，`clickable` 加在不同位置点击区域不同。调布局先检查顺序。
- **嵌套过深影响性能**：`Box` 里套 `Column` 里套 `Row` 里套 `Box`...Compose 会维护更多节点。能用单层 `Row`/`Column` 解决就别加 `Box`。
- **Column/Row 子元素溢出**：子元素总尺寸超出容器宽度时会被裁剪或报错。要么用 `weight` 分配空间，要么把容器放进 `verticalScroll`/`horizontalScroll`。
- **clickable 加错位置**：`Modifier.padding(16.dp).clickable { }` 点击区域包含 padding；`Modifier.clickable { }.padding(16.dp)` 点击区域不含 padding。前者通常更符合预期。
- **fillMaxSize 导致溢出**：在 `Column` 里给某个子元素 `fillMaxSize()`，会把兄弟元素挤出屏幕。该用 `weight`。
- **忘记给容器尺寸**：`Box(Modifier.background(...))` 没指定尺寸，背景可能不显示（Box 会塌缩到子内容大小）。
- **align 用错地方**：`Modifier.align` 只在 `Box` 内直接生效；在 `Column`/`Row` 里要用 `Arrangement`/`Alignment` 参数。
- **Modifier 传不到子组件**：自定义组件要显式接收 `modifier: Modifier = Modifier` 参数并传给根布局，否则外部 `Modifier` 不生效。
- **用 weight 在非 Row/Column**：`weight` 只在 `RowScope`/`ColumnScope` 内有效，写在普通 `Box` 子元素上会编译报错。
- **dp 和 px 混用**：Compose 里用 `dp` 单位（如 `16.dp`），不要直接传 `Int`/`Float`，否则在不同密度屏幕上显示异常。

## 速查表

```
概念                  一句话 / Flexbox 对应
──────────────────────────────────────────────────────────────
Box                   层叠容器 ≈ position relative + 堆叠
Column                竖向排列 ≈ flex-direction: column
Row                   横向排列 ≈ flex-direction: row
Modifier              不可变链式样式 ≈ Tailwind 类名串联
padding               内/外边距（靠顺序区分）≈ padding/margin
fillMaxWidth/Size     撑满 ≈ width/height: 100%
background            背景 ≈ background-color
clip                  圆角裁剪 ≈ border-radius
clickable             点击 ≈ onClick
Arrangement           主轴排列 ≈ justify-content
  SpaceBetween/Center/Start/SpaceEvenly/SpaceAround/spacedBy
Alignment             交叉轴对齐 ≈ align-items
  Center/Top/Bottom/Start/End
Spacer                显式留白 ≈ 空白 div
weight                弹性分配 ≈ flex-grow
顺序敏感              先写外层后写内层，padding vs background 经典案例
```

## 小结

- 三大容器 `Box`/`Column`/`Row` 对应 Flexbox 的层叠和两个 `flex-direction`，90% 的布局靠它们拼。
- `Modifier` 是不可变链式样式，每个 Composable 第一个参数都是 `modifier`，便于外部覆盖。
- `Arrangement`（主轴 ≈ `justify-content`）和 `Alignment`（交叉轴 ≈ `align-items`）决定子元素排列对齐。
- `Modifier` **顺序敏感**：`padding` 与 `background` 的先后决定是外边距还是内边距效果。
- `weight` 弹性分配剩余空间（≈ `flex-grow`），`Spacer` 显式留白。
- 调布局先查 Modifier 顺序，再查容器嵌套深度，最后查尺寸约束。

下一章我们认识 Compose 的常用组件--`Text`/`Button`/`TextField`/`Image`/`LazyColumn`，并讲清点击与输入交互--[常用组件与用户交互](08-常用组件与用户交互.md)。
