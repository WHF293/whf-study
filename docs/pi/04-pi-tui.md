# pi-tui - 终端 UI 库

> 包路径：`packages/tui` ｜ 包名：`@earendil-works/pi-tui` ｜ 依赖：无内部依赖（仅外部 `get-east-asian-width`、`marked`）

## 一、定位

`pi-tui` 是一个**极简终端 UI 框架**，提供差分渲染和同步输出，用于构建无闪烁的交互式 CLI 应用。它是 `coding-agent` 交互模式的渲染底座，也可独立使用。

核心特性：
- **差分渲染**：只更新变化的部分（三策略系统）。
- **同步输出**：用 CSI 2026 包裹更新，原子写入无闪烁。
- **组件化**：简单 `Component` 接口 + 内置组件库。
- **内联图像**：支持 Kitty/iTerm2 图形协议。
- **IME 支持**：中日韩输入法候选窗正确定位。

## 二、差分渲染（核心机制）

TUI 用三种渲染策略：

1. **首次渲染**：输出所有行，不清 scrollback。
2. **宽度变化或变化在视口上方**：清屏 + 全量重渲染。
3. **正常更新**：移到首个变化行，clear to end，渲染变化行。

所有更新包裹在**同步输出**（`\x1b[?2026h` ... `\x1b[?2026l`）内，原子、无闪烁。

## 三、组件接口

```typescript
interface Component {
  render(width: number): string[];   // 每行一个字符串，每行不得超过 width
  handleInput?(data: string): void;  // 有焦点时收键盘输入（含 ANSI 转义）
  invalidate?(): void;               // 清缓存，下次 render 全量重渲染
}
```

**硬约束**：`render` 返回的每行**不得超过 `width`**，否则 TUI 报错。用 `truncateToWidth()` 或手动换行保证。

TUI 在每行末尾追加完整 SGR reset 和 OSC 8 reset，**样式不跨行**。多行带样式文本要每行重新应用样式，或用 `wrapTextWithAnsi()`。

### Focusable 接口（IME）

显示文本光标且需 IME 支持的组件实现 `Focusable`：

```typescript
class MyInput implements Component, Focusable {
  focused = false;  // TUI 设焦点时设
  render(width) {
    const marker = this.focused ? CURSOR_MARKER : "";
    return [`> ${before}${marker}\x1b[7m${atCursor}\x1b[27m${afterCursor}`];
  }
}
```

TUI 扫描 `CURSOR_MARKER`（零宽 APC 转义），把硬件光标定位到该处。光标默认隐藏（保留假光标渲染），某些终端需要可见硬件光标做 IME 定位，用 `setShowHardwareCursor(true)` 或 `PI_HARDWARE_CURSOR=1`。

**容器组件含 Input/Editor 子组件时**：容器必须实现 `Focusable` 并把 `focused` 传播给子组件，否则 IME 候选窗位置错误。

## 四、内置组件

| 组件 | 作用 |
|------|------|
| `Container` | 分组子组件 |
| `Box` | 带 padding 和背景色的容器 |
| `Text` | 多行文本，自动换行 + padding |
| `TruncatedText` | 单行文本，按视口宽度截断（状态行/标题用） |
| `Input` | 单行输入，水平滚动 |
| `Editor` | 多行编辑器，自动补全/文件补全/粘贴处理/超屏滚动 |
| `Markdown` | 渲染 markdown，语法高亮 + 主题 |
| `Loader` / `CancellableLoader` | 加载动画；后者带 Escape 取消 + AbortSignal |
| `SelectList` | 键盘导航选择列表 |
| `SettingsList` | 设置面板，值循环切换 + 子菜单 |
| `Spacer` | 垂直空白 |
| `Image` | 内联图像（Kitty/iTerm2 协议，不支持则文本占位） |

### Editor 关键能力

- 多行编辑 + 自动换行
- `/` 触发斜杠命令自动补全
- `Tab` 文件路径补全
- 大段粘贴（>10 行）生成 `[paste #1 +50 lines]` 标记
- 假光标渲染（隐藏真实光标）
- 上下水平线边框

### Editor 快捷键（部分）

| 键 | 动作 |
|----|------|
| `Enter` | 提交 |
| `Shift+Enter`/`Ctrl+Enter`/`Alt+Enter` | 换行（Alt+Enter 最可靠） |
| `Tab` | 自动补全 |
| `Ctrl+K`/`Ctrl+U` | 删到行尾/行首 |
| `Ctrl+W`/`Alt+Backspace` | 向前删词 |
| `Ctrl+]` | 跳到下一个指定字符 |
| `Ctrl+A`/`Ctrl+E` | 行首/行尾 |

## 五、Overlay 系统

Overlay 在现有内容之上渲染组件，不替换底层--用于对话框、菜单、模态 UI。

```typescript
const handle = tui.showOverlay(component, {
  width: "80%",          // 数字=绝对列数，字符串=百分比
  maxHeight: 20,
  anchor: 'bottom-right',
  offsetX: 2, offsetY: -1,
  row: "25%", col: "50%",   // 百分比定位（anchor 的替代）
  margin: 2,                 // 距终端边缘
  visible: (w, h) => w >= 100,  // 响应式可见性
  nonCapturing: true,        // 不自动获焦
});

handle.hide();           // 永久移除
handle.setHidden(true);  // 临时隐藏，可再 show
handle.focus();          // 获焦并置顶
handle.unfocus({ target: baseComponent }); // 释放焦点给指定组件
```

**解析顺序**：
1. `minWidth` 作为 width 计算后的下限
2. 位置：绝对 `row`/`col` > 百分比 `row`/`col` > `anchor`
3. `margin` 把最终位置 clamp 到终端边界内
4. `visible` 回调每帧调用，控制是否渲染

## 六、自动补全

`CombinedAutocompleteProvider` 同时支持斜杠命令和文件路径：

```typescript
const provider = new CombinedAutocompleteProvider(
  [{ name: 'help', description: 'Show help' }, { name: 'clear', ... }],
  process.cwd()
);
editor.setAutocompleteProvider(provider);
```

- 输 `/` 看斜杠命令
- `Tab` 文件路径补全，支持 `~/`、`./`、`../`、`@` 前缀
- `@` 前缀过滤为可附加文件

## 七、按键检测

用 `matchesKey()` + `Key` 助手（支持 Kitty keyboard 协议）：

```typescript
import { matchesKey, Key } from '@earendil-works/pi-tui';
if (matchesKey(data, Key.ctrl("c"))) process.exit(0);
if (matchesKey(data, Key.shift("tab"))) { /* ... */ }
// 字符串形式也行："enter"、"ctrl+c"、"shift+tab"
```

## 八、Terminal 接口

TUI 与任何实现 `Terminal` 接口的对象工作：

```typescript
interface Terminal {
  start(onInput, onResize): void;
  stop(): void;
  write(data): void;
  get columns(): number;
  get rows(): number;
  moveBy(lines): void;
  hideCursor(): void; showCursor(): void;
  clearLine(): void; clearFromCursor(): void; clearScreen(): void;
}
```

内置实现：
- `ProcessTerminal`：用 `process.stdin/stdout`。
- `VirtualTerminal`：测试用（基于 `@xterm/headless`）。

## 九、工具函数

```typescript
import { visibleWidth, truncateToWidth, wrapTextWithAnsi } from '@earendil-works/pi-tui';

visibleWidth("\x1b[31mHello\x1b[0m");     // 5（忽略 ANSI）
truncateToWidth("Hello World", 8);         // "Hello..."（保留 ANSI，加省略号）
truncateToWidth("Hello World", 8, "");     // "Hello Wo"（不加省略号）
wrapTextWithAnsi("长文本...", 20);          // 按宽度换行，ANSI 跨行保留
```

## 十、源码结构

```
packages/tui/src/
├── index.ts              # 导出
├── tui.ts                # TUI 主容器（组件管理、渲染、焦点、Overlay）
├── terminal.ts           # Terminal 接口 + ProcessTerminal
├── editor-component.ts   # Editor 多行编辑器
├── components/           # 内置组件库（Text/Input/Markdown/...）
├── keybindings.ts        # 默认键绑定
├── keys.ts               # Key 助手 + matchesKey
├── autocomplete.ts       # 自动补全
├── fuzzy.ts              # 模糊搜索
├── kill-ring.ts          # 剪贴板环
├── undo-stack.ts         # 撤销栈
├── word-navigation.ts    # 词导航
├── stdin-buffer.ts       # stdin 缓冲
├── terminal-colors.ts    # 终端颜色
├── terminal-image.ts     # 内联图像
├── native-modifiers.ts   # 原生修饰键
└── utils.ts
```

## 十一、调试

设 `PI_TUI_WRITE_LOG` 捕获写到 stdout 的原始 ANSI 流：

```bash
PI_TUI_WRITE_LOG=/tmp/tui-ansi.log npx tsx test/chat-simple.ts
```

## 十二、自定义组件要点

1. 每行不超 `width`（用 `truncateToWidth`）。
2. 用 `matchesKey` 处理输入。
3. 缓存渲染结果，仅在必要时重渲染（实现 `invalidate`）。
4. 含子 Input/Editor 的容器要实现 `Focusable` 并传播 `focused`。

完整示例见 `test/chat-simple.ts`（Markdown 消息 + 加载动画 + 带补全的 Editor）。
