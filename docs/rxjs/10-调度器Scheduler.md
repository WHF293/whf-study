# 第 10 章：调度器 Scheduler

## 本章概述

> 你可能没写过 Scheduler，但你天天在用它：`setTimeout` 把代码推迟到宏任务，`Promise.then` 排进微任务队列，`requestAnimationFrame` 把动画卡在下一帧渲染前。这些都是「改变代码执行时机」的手段。Scheduler 做的就是同一件事，只是把它变成了 RxJS 流上**可插拔的参数**——同一套代码，换个调度器，就能从「立即执行」切换成「微任务」「下一帧」或「同步队列」，不需要改任何业务逻辑。

> 官方文档：https://rxjs.dev/guide/scheduler

### Scheduler 是什么：控制执行时机与场所的上下文

官方定义：Scheduler 是一种决定**何时**、**以何种执行环境**执行任务的数据结构。翻译成你已经会的语言——它就是 `setTimeout / 微任务 / requestAnimationFrame` 的抽象层：

```
你熟悉的三种「延迟执行」           对应的 RxJS Scheduler
─────────────────────────────────────────────────
setTimeout(fn, 0)   （宏任务） ->  asyncScheduler
Promise.resolve().then （微任务）->  asapScheduler
递归 setTimeout 转（宏）任务队列 ->  queueScheduler
requestAnimationFrame       ->  animationFrameScheduler
```

Scheduler 在三个地方生效：

1. **创建流时**：`of(1, 2, 3, asyncScheduler)` 让每个值之间隔一拍发出。
2. **observeOn**：控制**下游**在什么时机收到值。
3. **subscribeOn**：控制**上游的订阅**在什么时机发生。

### 四种内置 Scheduler

```ts
import { of, asyncScheduler, asapScheduler, queueScheduler, observeOn } from 'rxjs';

console.log('同步代码开始');

// asyncScheduler：类比 setTimeout —— 排到宏任务，最慢但最「松」
of('async').subscribeOn(asyncScheduler).subscribe((v) => console.log(v));

// asapScheduler：类比 Promise.then —— 排到微任务，宏任务之前执行
of('asap').subscribeOn(asapScheduler).subscribe((v) => console.log(v));

// queueScheduler：同步递归转队列 —— 防栈溢出（见下文）
of('queue').subscribeOn(queueScheduler).subscribe((v) => console.log(v));

console.log('同步代码结束');

// 输出顺序：
// 同步代码开始
// 同步代码结束
// asap          <- 微任务先于宏任务，和 Promise.then vs setTimeout 的顺序一致
// async
```

逐个解释，重点在 queue 和 animationFrame：

- **asyncScheduler**：用 `setTimeout` 实现，每次发值间隔一个宏任务。`interval()`、`timer()`、`delay()` 默认都用它。
- **asapScheduler**：用微任务实现，类比 `Promise.then`——比 async 快，但仍是异步，不阻塞当前同步代码。
- **queueScheduler**：**同步调度，但用队列代替递归**。普通同步发值时如果操作符层层递归调用（比如 `mergeMap` 嵌套同步流），调用栈可能爆掉；queue 把「下一个任务」放进队列逐个执行，把 O(调用深度) 的栈压成 O(1)。类比：把递归函数改写成显式栈的循环。
- **animationFrameScheduler**：用 `requestAnimationFrame` 实现，值在**下一帧渲染前**发出——做动画专用。

### 创建流时指定 scheduler：把「同步爆发」变成「有节奏地发」

默认情况下 `of(1, 2, 3)` 是同步一次性发完的（你验证过：subscribe 之前连一行输出都不会有，但一旦订阅，三个值瞬间全发）。传入 scheduler 可以改变这个节奏：

```ts
import { of, range, asyncScheduler, animationFrameScheduler } from 'rxjs';

// 默认：同步瞬间发完
of(1, 2, 3).subscribe(console.log); // 1 2 3 同一瞬间打出

// 传入 asyncScheduler：每个值之间隔一拍（用 delay 参数控制间隔）
of(1, 2, 3, asyncScheduler).subscribe((v) => console.log('隔拍发出:', v));
// 约 0ms 打 1，1000ms 打 2，2000ms 打 3 —— 默认间隔 delay 是 0，重载可传间隔
of(1, 2, 3, asyncScheduler).subscribe(console.log);

// range 同理：1 到 5，每 500ms 发一个
range(1, 5, asyncScheduler).subscribe((v) => console.log('500ms 一拍:', v));

// 动画场景：60 个值按帧发出（约 60fps，每帧一个值）
range(0, 60, animationFrameScheduler).subscribe((frame) => {
  // 每一帧渲染前执行一次，天然就是「逐帧更新」，不会掉帧堆积
  box.style.transform = `translateX(${frame * 10}px)`;
});
```

最后一例是 animationFrameScheduler 的核心价值：**把「循环 60 次」变成「每帧执行一次」**，效果等价于手写 rAF 循环，但整个循环变成了可订阅、可退订的一条流。

### observeOn：控制下游「接收」值的时机

`observeOn(scheduler)` 插在 pipe 中间：**它上游的值照常产生，但下游的订阅回调改由 scheduler 执行**。类比：生产者照常发货，但快递改走另一条运输线：

```ts
import { of, asyncScheduler, observeOn } from 'rxjs';

console.log('A: 订阅前');

of('值').pipe(
  observeOn(asyncScheduler) // 下游收到值的时间点被推迟到宏任务
).subscribe(() => console.log('C: 下游收到值'));

console.log('B: 订阅后（同步部分）');

// 输出顺序：
// A: 订阅前
// B: 订阅后（同步部分）
// C: 下游收到值          <- observeOn 把「值到达下游」推迟了一拍
```

最常见的用途：**把重的下游计算踢出当前调用栈**，避免长任务阻塞交互——比如把 `map` 里的大计算放在 asyncScheduler 之后，让 UI 先渲染。

### subscribeOn：控制上游「订阅」的时机

`subscribeOn(scheduler)` 改变的是**订阅动作本身**发生的时机——即上游 Observable 内部的执行逻辑（副作用）何时开始跑。类比：不是快递变慢，而是**工厂推迟开工**：

```ts
import { of, asyncScheduler, subscribeOn } from 'rxjs';

console.log('A: 订阅前');

of('副作用结果').pipe(
  subscribeOn(asyncScheduler) // 上游的「执行」被推迟到宏任务
).subscribe((v) => console.log('C:', v));

console.log('B: 订阅后（同步部分）');

// 输出顺序与 observeOn 相同（单值场景下），但语义不同：
// observeOn：上游立即执行，只是「投递」推迟
// subscribeOn：上游的执行本身被推迟 —— 对 new Observable 包裹的副作用流尤其明显
```

一个能看出区别的例子：

```ts
import { Observable, asapScheduler, observeOn, subscribeOn } from 'rxjs';

const sideEffect$ = new Observable((subscriber) => {
  console.log('副作用开始执行'); // subscribeOn 能推迟这一行；observeOn 不能
  subscriber.next(1);
});

// version 1：observeOn —— 副作用立即执行
sideEffect$.pipe(observeOn(asapScheduler)).subscribe();
// 输出：副作用开始执行（同步） / 下游异步收值

// version 2：subscribeOn —— 副作用本身被推迟
sideEffect$.pipe(subscribeOn(asapScheduler)).subscribe();
// 输出：下游同步订阅完成 -> 副作用开始执行（微任务时）
```

记忆口诀：**observeOn 管「值什么时候到」，subscribeOn 管「事什么时候开始干」**。

### ASCII 时序：一个完整执行模型

```
同步代码          微任务队列(asap)      宏任务队列(async/rAF)
─────────────    ─────────────────    ─────────────────────
subscribe()  ─┐
  下游链建立   │
  上游副作用   │  <- subscribeOn     <- subscribeOn(asap/async)
    决定在这里执行    决定从这里排进哪个队列
      │
      ▼ next(1)
   操作符加工  ─┐
     下游收到值 │  <- observeOn       <- observeOn(asap/async)
       决定下游回调何时执行   决定投递排进哪个队列

执行优先级：当前同步栈 > 微任务(asap) > 宏任务(async) > 下一帧(animationFrame)
```

### 实际用途

**用途 1：动画用 animationFrameScheduler 节流**。高频事件（scroll/resize/mousemove）直接驱动 DOM 会掉帧，用 animationFrameScheduler 把值「对齐到帧」——每帧最多消费一个值，效果与 lodash throttle 到 16ms 相同，且天然与浏览器渲染同步：

```ts
import { fromEvent, animationFrameScheduler, map, observeOn } from 'rxjs';

fromEvent(window, 'scroll')
  .pipe(
    map((e) => window.scrollY),
    observeOn(animationFrameScheduler) // 每帧最多放行一个 scrollY
  )
  .subscribe((y) => {
    header.style.transform = `translateY(${y * 0.5}px)`; // 帧同步更新，不掉帧
  });
```

**用途 2：测试用 TestScheduler**（这里只提一句，详情看第 18 章）。RxJS 自带一个虚拟时钟调度器，把「时间」变成弹珠图（marble diagram）字符串，`--1s--a|` 这样一写就能断言「1 秒后发出 a」——不用真的等 1 秒，测试快且稳定。它是 `rxjs/testing` 包里的 `TestScheduler.run()`。

## 常见陷阱与最佳实践

### 陷阱 1：以为 asap 比 async「更快所以更好」

asapScheduler（微任务）只是**执行时机更早**，不代表性能更好。微任务会阻塞渲染前的关键路径，大量值灌进微任务队列反而比宏任务更伤体验。原则：**UI 交互相关用 async 或 animationFrame，与 Promise 衔接的逻辑才用 asap**。

### 陷阱 2：subscribeOn 和 observeOn 放错位置

两者都只影响**各自位置之后**的链路，而且 subscribeOn 只对「上游执行」生效一次（多个 subscribeOn 只有第一个有效）。调不出期望时序时，先确认操作符在 pipe 里的位置——和第 8 章 catchError 的「位置决定范围」是同一个道理。

### 陷阱 3：在 queueScheduler 里再排同步任务造成死循环

queueScheduler 是同步的：如果你在 queue 调度里同步地再调度 queue 任务，任务会插队执行。实际项目里你极少手写 queue——它主要供 RxJS 内部（`recurse` 场景）和某些操作符默认使用，别主动用它写业务。

### 最佳实践

1. **动画/滚动/拖拽统一 `observeOn(animationFrameScheduler)`**，一行顶替手写 rAF 节流，且与渲染节奏天然同步。
2. **默认不指定 scheduler**——RxJS 大部分操作符的默认调度已经是最优解（定时器用 async，同步流用同步），显式指定只发生在「我明确要改节奏」的时刻。
3. **写单元测试用 TestScheduler**，把时间断言写成弹珠图，不要用真实 `timer(1000)` + sleep。
4. **优先用 `delay` / `debounceTime` 等操作符表达「延后」**，它们内部已选好合适的 scheduler；只有在「批量改时机」「换执行环境」时才直接操作 Scheduler 本体。

## 速查表

| Scheduler            | 执行时机               | JS 类比                        | 典型用途               |
| :------------------- | :--------------------- | :----------------------------- | :--------------------- |
| asyncScheduler       | 宏任务                 | setTimeout                     | interval/timer/delay   |
| asapScheduler        | 微任务                 | Promise.then                   | 与 Promise 衔接的时序  |
| queueScheduler       | 同步 + 队列（防栈溢出）| 递归改显式队列                 | RxJS 内部递归场景      |
| animationFrameScheduler | 下一帧渲染前        | requestAnimationFrame          | 动画、滚动节流         |
| TestScheduler        | 虚拟时钟               | 测试专用假时钟                 | 弹珠图单元测试         |

| 操作符      | 控制什么                       | 一句话口诀             |
| :---------- | :----------------------------- | :--------------------- |
| observeOn   | 下游**收到值**的时机           | 值什么时候到           |
| subscribeOn | 上游**订阅/副作用**开始的时机  | 事什么时候开始干       |

## 小结

本章掌握了流的「时间维度」控制权：

- **Scheduler = setTimeout/微任务/rAF 的抽象层**，决定任务何时、以何种执行环境运行；同一个流换 scheduler 即换节奏，业务代码零改动。
- 四种内置：**async（宏任务）、asap（微任务）、queue（同步队列防栈溢出）、animationFrame（帧同步）**，执行优先级从快到慢依次是同步 > asap > async > animationFrame。
- **observeOn 管值到达的时机，subscribeOn 管订阅执行的时机**——位置都在 pipe 里，作用范围随位置变化。
- 实战两板斧：高频事件接 `observeOn(animationFrameScheduler)` 做帧同步节流；测试用 TestScheduler 弹珠图断言时序。

下一章：[第 11 章：工具类操作符与自定义操作符](11-工具类操作符与自定义操作符.md)——tap、delay、toArray 等杂项利器，以及如何把自己的常用逻辑封装成一条 pipe 可用的操作符。
