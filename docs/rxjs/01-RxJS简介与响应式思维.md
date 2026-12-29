# 第 1 章：RxJS 简介与响应式思维

## 本章概述

> 你有没有写过这样的代码：给输入框绑 `input` 事件，手动加防抖定时器，手动记请求序号防止旧响应覆盖新响应，最后还要在组件卸载时记得 `removeEventListener`——三件事全靠人肉记住，漏一件就是一个线上 bug。RxJS 把这三件事统一成一条「声明式的流」：事件怎么来、怎么加工、怎么取消，全在一行 pipe 里说清楚。

> 官方文档：https://rxjs.dev/ （GitHub：https://github.com/ReactiveX/rxjs）

### 什么是 RxJS

RxJS（Reactive Extensions for JavaScript）是一个**响应式编程库**，官方给它的定义是：

> RxJS 是一个库，它通过使用可观察（Observable）序列来组合异步和基于事件的程序。

拆开这句话，RxJS 只做一件事：**把「随时间到达的一串值」变成一个可以用操作符自由组合的对象**。这串值可以是：

- 一个 DOM 事件（点击、输入）
- 一串异步响应（接口返回）
- 一个定时器（interval）
- 甚至一个同步数组

### 先建立 Pull vs Push 心智

在 JS 世界里，值的传递方式只有两种：**Pull（拉）** 和 **Push（推）**。

| 方式 | 单值       | 多值           | 谁主导节奏                     |
| :--: | :--------- | :------------- | :----------------------------- |
| Pull | 普通函数   | 迭代器/Generator | **消费者**决定什么时候取值     |
| Push | Promise    | Observable     | **生产者**决定什么时候送值过来 |

用你熟悉的概念对照：

- **普通函数**是 Pull：你调用 `getSum()`，代码主动去「拉」一个值回来。
- **Promise** 是 Push：`fetch()` 完成后，值被「推」给你注册的 `then` 回调——但**最多推一次**。
- **Observable** 也是 Push，但解决的是 Promise 的短板：**可以推 0 次、1 次、任意多次**，并且每次到达的时机由生产者决定。

```
Pull:  你问 -> 数据答        （函数、迭代器）
Push:  数据到 -> 你收到      （Promise：单次推送；Observable：多次推送）
```

一句话总结：**Promise 是「未来一个值」，Observable 是「未来一串值」**。Promise 是 Observable 的退化特例（只发一次就 complete）。

### 和事件监听对比：Observable 就是可退订、可加工的事件流

```js
// 原生事件监听：绑上就撤不掉（除非手动 remove），且无法加工
document.addEventListener('click', (e) => console.log(e));

// RxJS：同一个事件，但变成了"可操作的值"
import { fromEvent } from 'rxjs';

const clicks$ = fromEvent(document, 'click');
clicks$.subscribe((e) => console.log(e));
```

两者行为看起来一样，但 `clicks$` 多了三个关键能力：

1. **可退订**：`subscription.unsubscribe()` 一行搞定，不用保存函数引用再 remove。
2. **可加工**：`clicks$.pipe(map(e => e.clientX), filter(x => x > 100))`——像处理数组一样处理事件。
3. **可组合**：多个流可以 merge、zip、串联（后面章节展开）。

> 命名约定：RxJS 社区习惯给流变量加 `$` 后缀（如 `clicks$`、`data$`），表示「这是一个流」，一眼区分普通值和流。本系列全程遵守。

### 第一个 Observable：从「按需执行」说起

先看一个最重要的特性——**Observable 是惰性的（cold）**：

```ts
import { Observable } from 'rxjs';

// 创建时什么都不执行！只是"定义了当有人订阅时会发生什么"
const observable = new Observable<number>((subscriber) => {
  console.log('开始执行');
  subscriber.next(1);
  subscriber.next(2);
  subscriber.next(3);
  subscriber.complete();
});

console.log('创建完了，但上面一行日志还没打');
// 没有任何输出！上面的 console.log 都没执行

// 只有订阅才触发执行——类比：函数定义了不调用就不执行
observable.subscribe((v) => console.log('A 收到', v));
// 输出：开始执行 / A 收到 1 / A 收到 2 / A 收到 3

observable.subscribe((v) => console.log('B 收到', v));
// 输出：开始执行 / B 收到 1 / B 收到 2 / B 收到 3 —— 每个订阅者独立走一遍
```

对照函数理解最直观：

```js
// Observable 就像"返回多个值的函数"
function foo() { console.log('执行了'); return 1; }
foo(); foo(); // 每次调用都重新执行

// Observable: 每次订阅都重新执行
// 函数:       每次调用都重新执行
// 唯一区别：函数 return 一个值就结束了，Observable 可以 next 很多次再 complete
```

这就是为什么官方说 Observable 是 "function that pushes multiple values"。

### 安装与运行

```bash
# Node / 前端项目通用
npm i rxjs

# 推荐用 TS 直接跑示例
npm i -D typescript tsx
npx tsx demo.ts
```

浏览器端（Vite / CRA 等）直接 `import { of } from 'rxjs'`，无需额外配置。Angular 已内置 RxJS；React/Vue 项目需要手动安装。

### 学习路线预告

- **基础篇（01-11）**：Observable、Observer、Subscription、六大类操作符、Subject、Scheduler——学会「写」。
- **场景篇（12-16）**：搜索防抖竞态、轮询刷新、拖拽、请求取消缓存、React 集成——学会「用」。
- **原理篇（17-18）**：手写 mini-Observable、pipe 与操作符本质、Subject 源码——学会「懂」。

## 常见陷阱与最佳实践

### 陷阱 1：把 Observable 当 Promise 用完就丢

```ts
// ❌ 错误理解：以为 subscribe 之前 Observable 就在执行了
const obs$ = new Observable((s) => { console.log('跑起来了'); s.next(1); });
console.log('创建完成'); // 很多人以为这里已经打印了 "跑起来了"——其实没有

// ✅ 正确理解：订阅才执行（cold observable）
obs$.subscribe(); // 此时才打印
```

**后果**：如果你创建了 Observable 但从未 subscribe，**里面的副作用（如请求）根本不会发生**。这是从 Promise 迁移过来最容易踩的坑——`fetch()` 一调用就发请求，而 `from(fetch())` 不订阅也一样发（因为 fetch 本身已经执行），但自己 `new Observable(() => fetch(...))` 包裹的版本不订阅就不发。

### 陷阱 2：以为订阅共享执行（其实每个订阅者独立跑一遍）

```ts
// ❌ cold 流：两个订阅 = 两次执行 = 两个独立请求
const req$ = new Observable((s) => {
  fetch('/api/data').then((r) => s.next(r));
});
req$.subscribe(handler1); // 发起请求 1
req$.subscribe(handler2); // 又发起请求 2！
```

**解决**：需要共享执行时用 `share()` 或 `shareReplay(1)`（第 9 章和第 15 章详解）。

### 陷阱 3：Promise 思维——以为错误后会继续

Promise 的错误是一次性的：`catch` 之后 Promise 就结束了。RxJS 也是同样的语义——**错误会终止整条流**（第 8 章详解），但很多初学者以为 `catchError` 之后流还能继续发值。记住：**error 和 complete 一样，都是流的终点**。

### 最佳实践

1. **流变量加 `$` 后缀**，全团队统一，一眼区分值与流。
2. **优先用操作符创建流**（`fromEvent`、`from`、`timer`），少用 `new Observable` 手写——操作符自带正确的 teardown 逻辑。
3. **在 pipe 里做加工，在 subscribe 里做副作用**。subscribe 回调里只放「渲染 DOM、发请求、写缓存」这类真正做事情的东西。
4. **凡是 subscribe 了 DOM/定时器/网络流，必须考虑退订**（第 3 章展开），React 场景下放在 useEffect 清理函数里。

## 速查表

| 概念           | 一句话                                            | JS 类比                          |
| :------------- | :------------------------------------------------ | :------------------------------- |
| Observable     | 惰性的、可推 0~N 次的值流                          | 返回多值的函数 / 多次版 Promise  |
| Observer       | 订阅者，接收 next/error/complete 三种事件          | `then/onerror` 回调组合          |
| Subscription   | 订阅的句柄，可退订                                 | `removeEventListener` 的凭据     |
| 操作符         | 加工流的纯函数，放在 pipe 里串联                    | `Array.prototype.map`            |
| pipe           | 把操作符串成加工流水线                              | 函数组合 compose                 |
| 冷（cold）流   | 每个订阅者独立触发执行                              | 函数每次调用都重新执行           |
| 热（hot）流    | 所有订阅者共享同一个执行                            | EventEmitter 全局广播            |

## 小结

本章建立了整个系列最核心的心智模型：

- **RxJS = 用 Observable 序列组合异步与事件**，把「随时间到达的一串值」变成可加工的对象。
- **Pull vs Push**：Promise 是单次 push，Observable 是多次 push；普通函数和迭代器是 pull。
- **Observable 是惰性的**：创建不执行，订阅才执行，每个订阅者独立执行（cold）。
- 它就是「可退订、可加工、可组合」的事件监听升级版。

下一章：[第 2 章：Observable 与 Observer](02-Observable与Observer.md)——深入 Observable 三要素与 Observer 的交付契约，看看 next/error/complete 背后的规则。
