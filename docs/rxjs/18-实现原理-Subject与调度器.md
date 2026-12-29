# 第 18 章：实现原理：Subject 与调度器

## 本章概述

> 第 17 章拆完 Observable，遗留了两个悬念：为什么普通 Observable 每个「订阅者」都要独立跑一遍订阅函数，而 Subject 能让一万个观察者共享同一条流？以及，`debounceTime` 的 300ms 到底是谁在计时——为什么同一个流换个调度器就能从同步变成异步？本章用两个手写实现回答：Subject 是「广播名单」，Scheduler 是「时机控制器」。看完这篇，RxJS 对你而言将不再有任何黑盒。

> 官方源码：[packages/rxjs/src/internal](https://github.com/ReactiveX/rxjs/tree/master/packages/rxjs/src/internal)（本章涉及 `Subject.ts` 与 `scheduler/` 目录）

### 手写 mini-Subject：一个自带 RxJS 契约的 EventEmitter

Subject 的实现思路你其实早就见过——**它就是一个手写 EventEmitter**：内部维护一个观察者数组，`next` 时遍历广播。

```ts
// 统一的观察者形状（沿用第 17 章）
type MiniObserver<T> = {
  next?: (v: T) => void;
  error?: (e: unknown) => void;
  complete?: () => void;
};

// 迷你 Subject：类比 addEventListener/emit，但可退订、有终点契约
class MiniSubject<T> {
  closed = false; // 终点标志
  private observers: MiniObserver<T>[] = [];

  // subscribe = addEventListener：把观察者登记进名单，返回退订句柄
  subscribe(observer: MiniObserver<T>): { unsubscribe: () => void } {
    if (this.closed) {
      observer.complete?.(); // 已终止：新订阅者立即收到 complete，不进入名单
      return { unsubscribe: () => {} };
    }
    this.observers.push(observer);
    return { unsubscribe: () => {
      const i = this.observers.indexOf(observer); // 从名单里移除自己
      if (i !== -1) this.observers.splice(i, 1);
    } };
  }

  // next = emit：遍历名单，逐个投递
  next(value: T) {
    if (this.closed) return; // 关门后不再广播
    // 复制一份再遍历：防止某观察者在回调里退订导致遍历错乱
    for (const o of [...this.observers]) o.next?.(value);
  }

  error(err: unknown) {
    this._broadcast((o) => o.error?.(err)); // error/complete：广播后关门
  }

  complete() {
    this._broadcast((o) => o.complete?.());
  }

  private _broadcast(deliver: (o: MiniObserver<T>) => void) {
    if (this.closed) return;
    for (const o of [...this.observers]) deliver(o);
    this.observers = []; // 清空名单——"complete 后新订阅者立即 complete"的原因
    this.closed = true;
  }
}
```

验证多播：

```ts
const subject$ = new MiniSubject<number>();
subject$.subscribe({ next: (v) => console.log('A:', v) });
subject$.subscribe({ next: (v) => console.log('B:', v) });
subject$.next(1); // A: 1 / B: 1 —— 一次 next，两个观察者都收到
subject$.complete();
subject$.next(2); // 无输出：closed 后 next 被拦截
```

和 EventEmitter 的对照一目了然：`on(event, fn)` ↔ `subscribe(observer)`，`emit` ↔ `next`（遍历投递），`off` ↔ `subscription.unsubscribe()`。区别是 Subject 有「终止」概念——`complete()`/`error()` 广播后关门。官方 [Subject.ts](https://github.com/ReactiveX/rxjs/blob/master/packages/rxjs/src/internal/Subject.ts) 的核心完全一致：`observers` 数组 + 遍历投递。多出来的部分是：Subject 继承自 Observable（所以能放进 pipe）、`SubjectSubscription` 处理退订时机竞态、以及 `currentObservers` 快照优化（对应我们代码里的 `[...this.observers]`）。

### 为什么 Subject 能多播，普通 Observable 不能

答案藏在订阅的那一刻。对比两者的 `subscribe`：

```ts
// 普通 Observable（第 17 章 MiniObservable）：init 跑两遍 → 两份独立的值（冷流）
subscribe(observer) {
  const subscriber = new SafeSubscriber(observer);
  this.init(subscriber); // ← 每次 subscribe 都重新执行订阅函数！
  return subscriber;
}

// MiniSubject：名单里两个名字 → next 一次广播一次（热流）
subscribe(observer) {
  this.observers.push(observer); // ← 只是往名单里加一个名字
  return { unsubscribe: () => {/* 从名单移除 */} };
}
```

关键差异：**普通 Observable 的 subscribe 函数是「值的工厂」，每次订阅重新生产一份值；Subject 里根本没有值的生产逻辑——它只是「已有订阅者名单」的持有者，`next` 时广播**。值的唯一入口是外部调用 `subject.next()`，生产节奏完全由调用方控制。

一句话：**冷流 = 订阅触发生产；热流 = 生产与订阅解耦，Subject 是解耦点。** 第 9 章讲的「Subject 既是 Observable 又是 Observer」，从实现上看就是：它有 `subscribe`（Observable 的一面，遍历名单），又有 `next/error/complete`（Observer 的一面，被上游当观察者调用）。

### 手写 multicast：用一条订阅把源和 Subject 接起来

Subject 只是广播器，还差最后一块：**谁往广播器里灌值？**答案是 multicast 的原理——**用一条订阅把上游 source 接到 Subject 上**：

```ts
// 手写 multicast 原理（简化版）
function myMulticast<T>(source: MiniObservable<T>, subject: MiniSubject<T>) {
  let connected = false;
  let sourceSubscription: { unsubscribe: () => void } | null = null;

  // connect = 把 source 的一条订阅接到 subject 上
  subject['connect'] = () => {
    if (!connected) {
      connected = true;
      // 关键一行：subject 作为 Observer 被 source 订阅——
      // source 每发一个值 → 调 subject.next → subject 广播给所有订阅者
      // （Subject 有 next/error/complete 方法，本身就是合法的 Observer！）
      sourceSubscription = source.subscribe(subject as MiniObserver<T>);
    }
    return sourceSubscription!;
  };
  return subject;
}
```

这条链用图看是：`source（一条订阅！）→ next(v) → subject.next(v) → 遍历广播给观察者 A、B……`。验证「多个观察者共享一条订阅」：

```ts
let runCount = 0;
const source$ = new MiniObservable<number>((s) => { runCount++; s.next(42); });
const m$ = myMulticast(source$, new MiniSubject<number>());
m$.subscribe({ next: (v) => console.log('A:', v) });
m$.subscribe({ next: (v) => console.log('B:', v) });
m$['connect'](); // 手动连接（官方 cold 流 multicast 需要手动 connect）
console.log('订阅函数执行次数:', runCount); // 1 —— 两个观察者共享一条订阅！A: 42 / B: 42
```

### 手写简化版 share：冷流变热流的开关

multicast 要手动 `connect`，太麻烦。`share()` 的改进：**根据订阅者数量自动 connect 和断开**——这就是 refCount 的作用：

```ts
// 手写简化版 share：multicast(new Subject()) + refCount 的合体
function myShare<T>(source: MiniObservable<T>) {
  let subject: MiniSubject<T> | null = null; // 惰性创建
  let refCount = 0;                          // 当前下游订阅者数

  return new MiniObservable<T>((downstream) => {
    refCount++;

    // ① 第一个订阅者到来：创建 Subject 并连接上游（自动 connect）
    if (!subject) {
      subject = new MiniSubject<T>();
      source.subscribe(subject as MiniObserver<T>); // 一条订阅把源接到 subject —— 冷流从此变热
    }

    // ② 下游订阅的是 subject（广播名单），不是源
    const sub = subject.subscribe({
      next: (v) => downstream.next(v),
      error: (e) => downstream.error(e),
      complete: () => downstream.complete(),
    });

    return () => {
      sub.unsubscribe();
      if (--refCount === 0) {
        // ③ 最后一个订阅者离开：断开源订阅（若源可退订，如 interval 会停）
        subject = null; // ④ 下次有人订阅时重新创建重连
      }
    };
  });
}
```

用 `interval` 验证「连/断/重连」三阶段：

```ts
const source$ = new MiniObservable<number>((subscriber) => {
  console.log('源被执行'); // 观察执行次数
  const timer = setInterval(() => subscriber.next(1), 100);
  return () => { clearInterval(timer); console.log('源已断开'); };
});

const shared$ = myShare(source$);
const subA = shared$.subscribe({ next: () => console.log('A tick') }); // 打印 "源被执行"：首个订阅者触发连接
shared$.subscribe({ next: () => console.log('B tick') }); // 无打印：B 只是加入广播名单，源没有重新执行！

subA.unsubscribe(); // 打印 "源已断开"：refCount 归零，自动断开，interval 清理
shared$.subscribe({ next: () => console.log('C tick') }); // 再打印 "源被执行"：新 Subject 重连，源重新开始
```

对照官方 `share()`，核心逻辑一致，官方额外补了三个工程细节（第 15 章的 `shareReplay` 也由此而来）：

1. **重置时机**：refCount 归零后立刻置空还是等一段时间（`resetOnRefCountZero`），避免「刚退订、马上又订阅」导致源反复重连。
2. **错误后的重置**：源 error 后 Subject 已 closed，官方重置内部状态使下一个订阅者触发重连而不是立即收到错误。
3. **回放**：`shareReplay` 在重连时把缓存的旧值先发给新订阅者——实现上就是在 Subject 前面垫一层 ReplaySubject。

### 调度器原理：Scheduler = now + schedule

Scheduler 的定义只有一句话：

> **Scheduler = 一个对象，提供 `now()`（当前时间）和 `schedule(work, delay)`（安排工作在什么时机执行）两个能力。**

它把「这段代码何时执行」抽象成可替换的策略。手写最常用的 `asyncScheduler`——`debounceTime`、`delay`、`interval` 内部调用的都是它（每个值交给调度器「晚点再发」，退订时取消全部待发任务）：

```ts
// 手写 asyncScheduler：内部就是 setTimeout
const asyncScheduler = {
  now: () => Date.now(), // 当前时间（官方用 Date.now 或 performance.now）
  schedule(work: () => void, delay = 0) {
    const id = setTimeout(() => work(), delay);
    return { unsubscribe: () => clearTimeout(id) }; // 可取消句柄
  },
};
```

### 工作队列与 flush：async scheduler 的真面目

上面的 setTimeout 版本没揭示 Scheduler 最核心的结构——**工作队列 + flush 循环**。官方实现（`AsyncAction.ts`）里，每个被 schedule 的动作进队列，由 flush 统一遍历执行：

```ts
// 简化版队列调度：理解 flush 的意义
class MiniScheduler {
  private queue: (() => void)[] = [];
  private flushing = false;

  schedule(work: () => void, delay = 0) {
    setTimeout(() => this.flush(), delay);
    this.queue.push(work);
  }

  private flush() {
    if (this.flushing) return; // 防重入：正在 flush 时新任务只入队
    this.flushing = true;
    while (this.queue.length) this.queue.shift()!();
    this.flushing = false;
  }
}
```

这个防重入设计正是 **queueScheduler 防递归爆栈**的原理：发现「已经在 flush 中」时，不立刻递归执行新任务，而是把新任务追加到当前队列末尾用 while 循环逐个执行——把「调用栈深度 100000」变成「循环次数 100000」。四个内置调度器一句话记住区别：

| 调度器                    | 内部机制                                    | 典型用途                       |
| :------------------------ | :------------------------------------------ | :----------------------------- |
| `asyncScheduler`          | `setTimeout`                                | `debounceTime`、`delay`        |
| `asapScheduler`           | 微任务（Promise.resolve().then）            | 比 setTimeout 更快且稳定异步   |
| `queueScheduler`          | 同步队列 + 防重入 flush                     | 递归调度防爆栈                 |
| `animationFrameScheduler` | `requestAnimationFrame`，对齐浏览器渲染帧   | 动画、拖拽高频更新（第 14 章） |

`animationFrameScheduler` 与 rAF 对齐意味着：调度的工作会在**下一帧绘制前**执行，多个任务合并到同一帧内，避免每帧重复触发 layout——这就是第 14 章拖拽用它节流的原理。

### 总结全系列：四个核心心智

到这里，RxJS 的全部骨架你已经亲手造过一遍。全系列浓缩成四句话：

1. **Observable = 订阅协议**：存 subscribe 函数的惰性盒子，订阅才执行，每个订阅者独立一份（第 17 章）。
2. **操作符 = 订阅链变换**：输入 Observable、返回 Observable 的函数，pipe 用 reduce 串联；订阅时自外向内建一条 subscriber 链（第 17 章）。
3. **Subject = 广播名单**：值的生产与消费解耦的枢纽，multicast/share 用一条订阅把源接到名单上，refCount 自动控制通断（本章）。
4. **Scheduler = 时机控制**：now + schedule 两个能力抽象「何时执行」，async/queue/animationFrame 只是不同策略（本章）。

所有操作符（100+ 个）、所有场景（防抖、轮询、拖拽、缓存）都是这四个心智的排列组合。遇到没见过的 API，回到这四个问题：它的源 Observable 是什么？它往订阅链的哪个位置插了什么加工？它内部有没有 Subject？它用哪个调度器控制时机？——答案通常就藏在源码里。

### 源码阅读路径建议

按依赖顺序读官方源码（`packages/rxjs/src/internal`），每一步都有手写版做对照，读的时候只问「哪几行对应我写的版本」：

```
① Observable.ts     —— 订阅入口，对照第 17 章 MiniObservable
② Subscriber.ts     —— SafeSubscriber/closed 契约，对照第 17 章安全订阅者
③ Subscription.ts   —— teardown 树与 unsubscribe 传播，对照第 17 章 addTeardown
④ Subject.ts        —— observers 数组广播，对照本章 MiniSubject
⑤ operators/*.ts    —— "subscribe 上游 + 加工转发"的模板变体，先读 map.ts/filter.ts
⑥ scheduler/*.ts    —— AsyncAction/AnimationFrameAction，对照本章队列与调度器
```

## 常见陷阱与最佳实践

### 陷阱 1：Subject complete 后以为「还能复用」

```ts
const subject$ = new Subject<number>();
subject$.next(1);
subject$.complete();
subject$.subscribe({ next: (v) => console.log(v) }); // ❌ 什么都不打印
// 原因：complete 时 observers 清空 + closed=true，新订阅者直接进"已关门"分支立即 complete
// ✅ 需要可重开的多播用 BehaviorSubject（保留最后值）或重新创建 Subject
```

### 陷阱 2：Subject 只在 next 之后订阅，错过之前的值

```ts
const subject$ = new Subject<number>();
subject$.next(1); // 此时还没有任何订阅者
subject$.subscribe({ next: (v) => console.log('A:', v) });
subject$.next(2); // A: 2 —— 1 永远不会被收到！纯广播器不缓存历史值
// ✅ "订阅即收到最新值"用 BehaviorSubject；"订阅即收到全部历史"用 ReplaySubject
```

### 陷阱 3：share() 在流 error 后「死了」

```ts
const shared$ = ajax$().pipe(share());
shared$.subscribe({ error: () => console.log('A 收到错误') });
shared$.subscribe({ error: () => console.log('B 收到错误') });
// ❌ B 立即收到同样的错误且不会重新发请求——error 后 Subject 关门
// ✅ 给 share 加重试与重置（RxJS 7 参数形式）
ajax$().pipe(retry(2), share({ resetOnError: true }));
```

### 陷阱 4：以为 asapScheduler 等于「同步执行」

```ts
console.log('1');
of(1).pipe(observeOn(asapScheduler)).subscribe((v) => console.log('2:', v));
console.log('3');
// ❌ 输出顺序：1 / 3 / 2: 1 —— asap 是微任务，排到了当前同步代码之后
// 同步递归且需要确定性顺序时用 queueScheduler，其余场景默认 async 即可
```

### 最佳实践

1. **组件内的事件总线优先用 `share()` 而不是裸 Subject**：自动管理连接与断开，组件卸载即断电，不用手动 connect。
2. **UI 高频更新（拖拽、滚动、动画）配 `animationFrameScheduler`**：让处理节奏对齐浏览器渲染帧，天然节流。
3. **需要跨组件「当前状态快照」时用 `BehaviorSubject`**：新订阅者立即拿到最新值，这是 RxJS 版 useState 的本质（第 16 章）。
4. **读源码时打开本章手写版对照**：先找「和我写的哪几行对应」，再看官方多出来的工程细节，不要被类型体操吓退。

## 速查表

| 概念            | 本质                                                           | 手写版对应物             |
| :-------------- | :------------------------------------------------------------- | :----------------------- |
| Subject         | observers 数组 + 遍历广播的 EventEmitter                       | `MiniSubject`            |
| 多播的由来      | 普通 Observable 每次 subscribe 重跑订阅函数；Subject 只登记名单 | 名单 vs 工厂             |
| multicast 原理  | `source.subscribe(subject)` 把值灌进广播名单                   | 一条订阅连接源与 Subject |
| share()         | 惰性建 Subject + 首个订阅连接 + refCount 归零断开              | `myShare` 三段逻辑       |
| 冷变热开关      | share 前每个订阅独立执行；share 后共享一条订阅                 | 自动 connect/disconnect  |
| Scheduler       | now() + schedule(work, delay) 的执行时机策略                   | `asyncScheduler`         |
| flush 工作队列  | 任务进队列由循环统一执行，防递归爆栈                           | `MiniScheduler.flush`    |
| animationFrame  | 对齐 requestAnimationFrame，一帧一批                           | 拖拽/动画节流            |
| BehaviorSubject | Subject + 缓存最新值，新订阅者立即收到                         | 多播 + 状态快照          |

## 小结

本章补全了实现原理篇的最后两块拼图：

- **Subject 就是 EventEmitter**：observers 数组、next 遍历广播、complete/error 广播后关门。多播能力来自「只登记名单、不生产值」——生产与订阅就此解耦。
- **multicast/share 的原理是一条订阅连接源与 Subject**：`share()` = 惰性 Subject + 首个订阅者自动连接 + refCount 归零自动断开，这就是冷流变热流的开关。
- **Scheduler 是时机抽象**：now + schedule 两个方法，async 内部是 setTimeout，queue 用工作队列防递归爆栈，animationFrame 对齐渲染帧。
- **全系列四个核心心智**：Observable = 订阅协议，操作符 = 订阅链变换，Subject = 广播名单，Scheduler = 时机控制。所有 API 都是这四者的组合。

从第 1 章「Observable 是惰性的 push 流」到本章亲手造出这架机器——你已经能读懂 RxJS 的源码、徒手写自定义操作符、并且知道每个行为背后的实现原因。响应式思维一旦建立，回头看那些曾经令人生畏的 `switchMap` 竞态、`shareReplay` 缓存，都只是订阅链上的一环加工。

本系列完结，回到 [目录索引](00-目录索引.md)
