# 第 17 章：实现原理：Observable 与操作符管道

## 本章概述

> 用了 16 章的 `pipe`、`map`、`filter`，你有没有想过：`observable.pipe(map(...), filter(...))` 明明一行代码，RxJS 内部到底发生了什么？为什么订阅一次，整条管道的每个环节都「活」了起来？本章亲手写一个 mini-Observable，把黑盒拆开——你会发现 RxJS 的核心原理惊人地简单，剩下的都是工程细节。

> 官方源码：[Observable.ts](https://github.com/ReactiveX/rxjs/blob/master/packages/rxjs/src/internal/Observable.ts)

### 核心洞察：Observable 只是一个「存函数的盒子」

回忆第 1 章的结论：**Observable 是惰性的，订阅才执行**。翻译成代码只有一句话：

> **Observable 构造函数什么都不做，只是把传入的 subscribe 函数存起来，等别人调 `subscribe()` 时再调用它。**

```ts
// 极简版：Observable 的本质
class MinimalObservable<T> {
  constructor(private subscribeFn: (subscriber: { next(v: T): void }) => void) {}

  subscribe(observer: { next: (v: T) => void }) {
    this.subscribeFn(observer); // 订阅 = 调用存好的函数，把 observer 交给它
  }
}

const obs$ = new MinimalObservable<number>((s) => s.next(1));
obs$.subscribe({ next: (v) => console.log(v) }); // 订阅时才执行存好的函数体
```

就这么简单。RxJS 7 源码里 `Observable` 类的核心也不过如此——`constructor(init?)` 存函数、`subscribe` 创建包装后调用。**真正的复杂度不在 Observable，而在「安全 subscriber」**，下面逐步补全。

### 第一步：手写 mini-Observable 类（含安全 subscriber）

裸版有两个致命问题：`complete()` 之后 subscribe 函数里若还有代码在调 `next`，观察者还会收到值（违反「终点后不再发值」的契约，见第 2 章）；订阅者中途 `unsubscribe()` 后，上游异步的 `next` 照样送达（退订失效）。解决方案：给每个订阅者包一层「安全外壳」，用 `closed` 标志位把门：

```ts
// 统一的观察者形状（官方 PartialObserver 的简化版）
type MiniObserver<T> = {
  next?: (v: T) => void;
  error?: (e: unknown) => void;
  complete?: () => void;
};

// 安全订阅者：closed 之后的 next/error/complete 全部静默丢弃
class SafeSubscriber<T> {
  closed = false; // 关键标志位：一旦为 true，所有投递都被拦截
  private teardowns: (() => void)[] = [];

  constructor(private destination: MiniObserver<T>) {}

  next(value: T) {
    if (this.closed) return; // 已关闭：静默丢弃
    this.destination.next?.(value);
  }

  error(err: unknown) {
    if (this.closed) return;
    this.closed = true; // error 是终点，先关门
    this.destination.error?.(err);
    this._teardown();
  }

  complete() {
    if (this.closed) return;
    this.closed = true; // complete 也是终点
    this.destination.complete?.();
    this._teardown();
  }

  unsubscribe() {
    this.closed = true; // 主动退订：同样关门
    this._teardown();
  }

  addTeardown(fn: () => void) {
    if (this.closed) fn(); // 已经关了：立即执行，防止泄漏
    else this.teardowns.push(fn);
  }

  private _teardown() {
    // 倒序执行（后注册的先清理），清空数组防重复执行
    while (this.teardowns.length) this.teardowns.pop()!();
  }
}
```

再加上存放 subscribe 函数的 Observable 主体：

```ts
class MiniObservable<T> {
  constructor(
    private init: (subscriber: SafeSubscriber<T>) => void | (() => void)
  ) {}

  subscribe(observer: MiniObserver<T>): SafeSubscriber<T> {
    // 每次 subscribe 都创建一个全新的 SafeSubscriber
    // ——「每个订阅者独立执行」就是这样实现的：函数重新跑，subscriber 全新造
    const subscriber = new SafeSubscriber(observer);
    try {
      const teardown = this.init(subscriber); // 执行用户逻辑
      if (typeof teardown === 'function') {
        subscriber.addTeardown(teardown); // 接住返回的清理函数，登记备用
      }
    } catch (err) {
      subscriber.error(err); // 同步抛错自动转 error 通道
    }
    return subscriber; // 返回句柄，外面可以 unsubscribe
  }
}
```

验证契约都成立：

```ts
// 契约 1：complete 之后 next 被拦截
const source$ = new MiniObservable<number>((subscriber) => {
  subscriber.next(1);
  subscriber.complete();
  subscriber.next(2); // complete 之后还想发
});
source$.subscribe({ next: (v) => console.log(v) });
// 只输出 1 —— 2 被 SafeSubscriber 拦截，官方行为一致

// 契约 2：teardown 在退订时自动执行
const sub = new MiniObservable<number>((subscriber) => {
  const timer = setInterval(() => subscriber.next(Date.now()), 100);
  return () => {
    clearInterval(timer); // teardown：退订时自动清掉定时器
    console.log('定时器已清理');
  };
}).subscribe({ next: () => console.log('tick') });
setTimeout(() => sub.unsubscribe(), 350);
// 350ms 后打印 "定时器已清理"，interval 不再触发——没有泄漏
```

> 对比官方：RxJS 7 的 `SafeSubscriber`（在 `Subscriber.ts` 中）做了完全相同的事——closed 检查、终点关门、退订拦截。区别只是官方还处理了「observer 只传一个函数」「error 未定义时抛全局」等边界，核心思想一字不差。

### 订阅链：每次 subscribe，沿管道建一串 subscriber

现在回答关键问题：**`source$.pipe(...).subscribe(o)` 时发生了什么？** 先记住图：

```
你的 next 回调
   ▲
[filter 的 SafeSubscriber]  ← 每次订阅新建
   ▲
[map 的 SafeSubscriber]     ← 每次订阅新建
   ▲
[source 的 init 函数]        ← 订阅时才执行
```

三个要点：

1. **每 subscribe 一次，链上每个环节都新建一个 subscriber**——「每个订阅者独立执行」在管道层面的体现。订阅两次，就有两套完全独立的 subscriber 链。
2. **值的流向（push）从上游到下游**，但**订阅的发起是从下游往上游递归**——最外层盒子先被订阅，它再层层向内订阅到真正的源头。
3. **退订同理**：最外层 `unsubscribe()` 会沿链向上游传播 teardown，最终触发源头（如 `fromEvent`）的清理函数。

### 手写 pipe：reduce 操作符数组

`pipe` 的实现是全 RxJS 最短的核心代码之一：

```ts
// MiniObservable 补全 pipe
pipe(
  ...operations: ((obs: MiniObservable<any>) => MiniObservable<any>)[]
): MiniObservable<any> {
  // reduce：把 source 依次穿过每个操作符，上一个的输出是下一个的输入
  return operations.reduce((acc, fn) => fn(acc), this as MiniObservable<any>);
}
```

是的，就这么一行。`pipe(map(f), filter(p))` 等价于 `filter(p)(map(f)(source$))`——pipe 只是把这个套娃过程用 reduce 自动串起来。

这也解释了 pipe 的两个特性：**顺序敏感**（reduce 从左到右）；**无操作符时返回原流**（reduce 空数组初始值是 `this`）。

### 操作符的本质：输入 Observable，返回 Observable 的函数

有了 pipe 的铺垫，操作符的定义水到渠成：

> **操作符 = 一个函数：接收上游 Observable，返回一个新的下游 Observable。**

它**不执行任何逻辑**——返回的 Observable 依然是惰性盒子，只是在盒子外面又包了一层盒子。真正的加工发生在**订阅时**。先手写一个最简单的：

```ts
// 手写 tap：旁路观察，不改值
function myTap<T>(fn: (v: T) => void) {
  // 返回"操作符函数"：输入 Observable，输出 Observable
  return (source: MiniObservable<T>): MiniObservable<T> =>
    new MiniObservable<T>((subscriber) => {
      // 注意：subscribe 的是【上游 source】，不是 this！
      source.subscribe({
        next: (v) => (fn(v), subscriber.next(v)), // 旁路做点事，再原值转发
        error: (e) => subscriber.error(e),
        complete: () => subscriber.complete(),
      });
    });
}
```

看清楚了吗？**新的 Observable 在被订阅时，替你去订阅了上游**，并在上游的事件回调里插入加工逻辑，再把结果推给自己的下游。这就是操作符的全部秘密。

### 手写 map 与 filter

```ts
// 手写 map：subscribe 上游，加工后转发下游
function myMap<T, R>(project: (v: T, index: number) => R) {
  return (source: MiniObservable<T>): MiniObservable<R> =>
    new MiniObservable<R>((subscriber) => {
      let index = 0; // 官方 map 也维护索引
      source.subscribe({
        next: (v) => subscriber.next(project(v, index++)), // 加工再转发
        error: (e) => subscriber.error(e), // 错误原样下传
        complete: () => subscriber.complete(), // 完成原样下传
      });
    });
}

// 手写 filter：不满足条件的值被"跳过"而非"停止流"
function myFilter<T>(predicate: (v: T, index: number) => boolean) {
  return (source: MiniObservable<T>): MiniObservable<T> =>
    new MiniObservable<T>((subscriber) => {
      let index = 0;
      source.subscribe({
        next: (v) => {
          if (predicate(v, index++)) subscriber.next(v); // 通过才转发
          // 注意：被过滤时不调 complete！流还在继续等下一个值
        },
        error: (e) => subscriber.error(e),
        complete: () => subscriber.complete(),
      });
    });
}
```

对比两者：结构一模一样，只是「加工转发」的规则不同——**所有一元转换/过滤操作符都是这个模板**。`scan` 只是多了内部状态，`take` 只是多了「达到次数就 complete 并退订上游」。

### 串联验证：自定义操作符组合等效官方

```ts
import { of } from 'rxjs';
import { map as rxMap, filter as rxFilter } from 'rxjs/operators';

// ---- 官方 ----
of(1, 2, 3, 4)
  .pipe(rxMap((n) => n * 10), rxFilter((n) => n > 20))
  .subscribe((v) => console.log('官方:', v));
// 输出：30 / 40

// ---- mini 版 ----
const myOf = <T>(...values: T[]): MiniObservable<T> =>
  new MiniObservable<T>((subscriber) => {
    values.forEach((v) => subscriber.next(v));
    subscriber.complete();
  });

myOf(1, 2, 3, 4)
  .pipe(myMap((n) => n * 10), myFilter((n) => n > 20))
  .subscribe({
    next: (v) => console.log('mini:', v),
    complete: () => console.log('mini: 完成'),
  });
// 输出：30 / 40 / 完成 —— 与官方完全一致
```

两条流水线的输出逐值相同。你已经从零复刻了 RxJS 的骨架：**Observable 存函数 → subscribe 创建 SafeSubscriber → 操作符嵌套盒子 → pipe 用 reduce 串盒子 → 订阅时自外向内连锁激活**。

### 对比官方源码：核心一致，多的只是工程细节

打开官方 [Observable.ts](https://github.com/ReactiveX/rxjs/blob/master/packages/rxjs/src/internal/Observable.ts)，结构与 mini 版同构，官方多出来的全部是健壮性工程：

| mini 版                          | 官方版                                                   | 差异说明                                     |
| :------------------------------- | :------------------------------------------------------- | :------------------------------------------- |
| `constructor(init)` 存函数        | `constructor(init?)` 存函数                               | 一致                                         |
| `subscribe` 直接 new SafeSubscriber | 先把各种传参形式（函数 / 部分对象 / 空）归一化          | 官方支持 `obs$.subscribe(fn)` 单函数简写     |
| try/catch 包住 init               | 同样 try/catch，错误转 error 通道                         | 一致                                         |
| SafeSubscriber 检查 closed        | `SafeSubscriber extends Subscriber`                       | 官方多处理「error 未定义时上报 unhandledError」|
| teardown 存数组、退订执行         | `Subscription` 类 + `add` 组合父子订阅                    | 官方 Subscription 支持树形组合（第 3 章）    |
| pipe 用 reduce                    | 同样遍历操作符数组                                        | 一致                                         |

**结论：mini 版不是「简化模型」，而是「去掉防御性代码后的官方真身」。** 源码里那些看似复杂的类型体操（`OperatorFunction<T, R>`、泛型推断）只服务于 IDE 提示和类型安全，运行时逻辑就是本章这一套。

## 常见陷阱与最佳实践

### 陷阱 1：以为 pipe 是「预先执行一遍」

```ts
// ❌ 错误理解：调用 pipe 时 map 函数已经跑了
const result$ = of(1, 2, 3).pipe(map((v) => expensiveWork(v)));
console.log('创建了 result$'); // expensiveWork 还没执行！
// pipe 只是包了几层新盒子，订阅后 expensiveWork 才对每个值执行
```

### 陷阱 2：在操作符里 subscribe 两次上游

```ts
// ❌ 错误：手写自定义操作符时不小心订阅了两次 source
source.subscribe((v) => subscriber.next(v));
source.subscribe((v) => subscriber.next(v)); // 每个值发两遍！

// ✅ 正确：一次上游 subscribe，并登记退订（下游退订时连带退订上游）
const sub = source.subscribe((v) => subscriber.next(v));
subscriber.add(() => sub.unsubscribe());
```

**这正是官方用 Operator 工厂模式的原因**：操作符只「声明」订阅关系，订阅动作交给框架统一管理，退订链自动正确。

### 陷阱 3：自定义操作符忘记透传 error/complete

```ts
// ❌ 只处理 next，error 和 complete 被吞掉——下游等不到完成，错误也丢失
source.subscribe({ next: (v) => subscriber.next(transform(v)) });

// ✅ 三条通道都要转发；或直接把 subscriber 本身传给 subscribe（官方大量这样写）
source.subscribe(subscriber);
```

### 最佳实践

1. **写自定义操作符时照抄本章 `myMap` 模板**：三条通道 + `subscriber.add` 登记退订，一行都别省。
2. **理解「操作符返回新 Observable」后，不必担心 pipe「修改原流」**——原流一个字节都没动，操作符是纯函数（这也是 RxJS 能自由组合的根基）。
3. **读源码先读 Observable.ts 和 Subscriber.ts**，看懂「订阅链」再看任何操作符源码都是同一个模板换加工逻辑，阅读成本直线下降。

## 速查表

| 概念           | 本质                                                  | mini 版对应物               |
| :------------- | :---------------------------------------------------- | :-------------------------- |
| Observable     | 存 subscribe 函数的盒子，订阅时执行                   | `MiniObservable`            |
| SafeSubscriber | 带闭门器的观察者，closed 后拦截一切投递               | `SafeSubscriber.closed`     |
| teardown       | subscribe 函数返回的清理函数，终点/退订时执行         | `addTeardown` + 倒序执行    |
| pipe           | `operations.reduce((acc, fn) => fn(acc), this)`       | 一行 reduce                 |
| 操作符         | 输入 Observable、返回新 Observable 的函数             | `myMap` / `myFilter`        |
| 订阅链         | 订阅从最外层盒子自外向内递归，每环节新建 subscriber   | 每次订阅一套全新链          |
| 退订传播       | 最外层 unsubscribe → 沿链向上触发各环节 teardown      | 官方 Subscription 树形组合  |

## 小结

本章拆开了 RxJS 最大的黑盒：

- **Observable = 存函数的惰性盒子**：构造只存不跑，subscribe 才调用存好的函数。
- **SafeSubscriber 是契约的执行者**：closed 标志保证 complete/error/退订后不再收值。
- **teardown 由 Subscription 登记**：退订或流终点自动执行，这就是资源不泄漏的机制。
- **pipe 就是一行 reduce**，操作符就是「输入 Observable、返回 Observable」的函数，内部替你订阅上游、加工转发下游。
- **每次订阅沿管道建一串全新 subscriber**——冷流的独立执行在管道层面就是这样成立的。

你已经能徒手画出任何 `pipe` 链的订阅时序图。下一章解决剩余两块拼图：**Subject 为什么能一条订阅喂多个观察者**，以及 **Scheduler 凭什么控制执行时机**。

下一章：[第 18 章：实现原理：Subject 与调度器](18-实现原理-Subject与调度器.md)
