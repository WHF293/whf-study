# 第 9 章：Subject 与多播

## 本章概述

> 第 1 章说过：普通 Observable 是冷流，每个订阅者独立执行——两个订阅 = 两次请求。但想象一个「当前登录用户」的流：10 个组件订阅它，你不希望发 10 次请求。想共享执行，你其实早就会一个等价物：EventEmitter 的广播——发一次，所有监听者都能收到。Subject 就是 RxJS 里的 EventEmitter，而且它更进一步：既是 Observable 又是 Observer，是手动多播、状态总线、请求缓存的地基。

> 官方文档：https://rxjs.dev/guide/subject

### 冷流 vs 热流：函数调用 vs EventEmitter 广播

先回顾第 1 章的结论，再用你最熟悉的两个东西对照：

| 类型       | 执行时机                     | 多个订阅者                | JS 类比                |
| :--------- | :--------------------------- | :------------------------ | :--------------------- |
| 冷（cold） | 每次订阅都**重新执行**       | 各自独立跑一遍、互不知晓   | 函数调用（调几次跑几次） |
| 热（hot）  | 执行与订阅无关，**值在流动** | 共享同一份执行，只发新到的 | EventEmitter 广播       |

```ts
// 冷流：两个订阅，两个请求
const cold$ = new Observable((s) => {
  fetch('/api/data').then((r) => s.next(r));
});
cold$.subscribe(handler1); // 请求 1
cold$.subscribe(handler2); // 又一个请求 2！

// 热流类比：EventEmitter 发一次，广播给所有监听者
const emitter = new EventEmitter();
emitter.on('data', handler1); // 后注册的收不到之前发过的
emitter.on('data', handler2);
emitter.emit('data', payload); // 只发一次，两个 handler 都收到
```

热流还有两个 EventListener 同款的「迟到一个值就错过」问题：**订阅之前发出的值收不到**。这正是后面 BehaviorSubject / ReplaySubject 要解决的。

### Subject：既是 Observable 又是 Observer

`Subject` 是 RxJS 里唯一「一身二职」的角色：

- **作为 Observer**：它有 `next / error / complete` 方法，你可以手动调用它们向订阅者广播——这就是 `EventEmitter.emit` 的对应物。
- **作为 Observable**：它有 `subscribe` 方法，订阅它的所有 observer 会收到同样的值。

```ts
import { Subject } from 'rxjs';

const subject = new Subject<number>();

// 作为 Observable：可以被任意多个订阅者订阅
subject.subscribe((v) => console.log('A 收到', v));
subject.subscribe((v) => console.log('B 收到', v));

// 作为 Observer：手动 next 广播，两个订阅者同时收到
subject.next(1); // A 收到 1 / B 收到 1
subject.next(2); // A 收到 2 / B 收到 2
```

### 手动多播：source$.subscribe(subject)

Subject 最重要的用法是**把一条冷流变成热流**：让 Subject 订阅冷流，再让大家订阅 Subject。这样冷流只执行一次，值经 Subject 分发给所有订阅者——这就是「多播（multicast）」：

```ts
import { Observable, Subject, from } from 'rxjs';
import { tap } from 'rxjs/operators';

// 冷流：每次订阅都会执行（tap 里能看到执行了几次）
const source$ = from(fetch('/api/user')).pipe(
  tap(() => console.log('—— 冷流执行了一次 ——'))
);

const subject = new Subject<any>();

// 手动多播：Subject 作为 Observer 订阅冷流（冷流只执行这一次）
source$.subscribe(subject);

// 之后所有订阅者都订阅 Subject，共享同一份结果
subject.subscribe((r) => console.log('组件 A:', r));
subject.subscribe((r) => console.log('组件 B:', r));
// 输出：冷流只执行 1 次，A 和 B 拿到同一个响应
```

手动多播要自己管理时机（Subject 订阅太早收不到、complete 后不能再订阅），日常更推荐下面 `share()` 系列的自动写法——但理解了手动版，`share()` 只是一层糖。

### Subject 四兄弟：订阅时机决定你能收到什么

四个 Subject 的差别只有一个维度：**新订阅者能收到哪些历史值**。用 React 概念对照秒懂：

| 类型             | 新订阅者收到什么                     | JS/React 类比                     |
| :--------------- | :----------------------------------- | :-------------------------------- |
| Subject          | 什么都不发，只收订阅之后的值         | EventEmitter（迟到的监听者错过）  |
| BehaviorSubject  | **立即收到最新值**，之后持续收       | `useState` / Redux `useSelector`  |
| ReplaySubject    | 重放最近 N 个（或时间窗口内的）历史值 | 录播回放                          |
| AsyncSubject     | 只在 complete 时收到**最后一个值**   | Promise（只给最终结果）           |

```ts
import { Subject, BehaviorSubject, ReplaySubject, AsyncSubject } from 'rxjs';

// 1. Subject：订阅前的值全部错过
const s1$ = new Subject<number>();
s1$.next(1); // 此刻无人订阅，值凭空消失
s1$.subscribe((v) => console.log('Subject 收到', v));
s1$.next(2); // 输出：Subject 收到 2 —— 1 收不到了

// 2. BehaviorSubject：保存最新值，新订阅立即收到（做全局状态首选）
const s2$ = new BehaviorSubject<number>(0); // 必须给初始值，类比 useState(0)
s2$.next(1);
s2$.subscribe((v) => console.log('BS 收到', v)); // 输出：BS 收到 1 —— 新订阅立刻拿到最新值
s2$.next(2); // 输出：BS 收到 2
s2$.value; // 还能同步读当前值，类比 useRef 读 state

// 3. ReplaySubject(bufferSize, windowTime)：重放最近 N 条历史
const s3$ = new ReplaySubject<number>(2); // 只重放最近 2 条
s3$.next(1);
s3$.next(2);
s3$.next(3);
s3$.subscribe((v) => console.log('Replay 收到', v));
// 输出：Replay 收到 2 / Replay 收到 3 —— 最近 2 条被重放，1 被挤出窗口
// 第二个参数 windowTime 可加时间限制：new ReplaySubject(2, 5000) 表示 5 秒内的最近 2 条

// 4. AsyncSubject：只在 complete 时交出最后一个值（行为 = Promise）
const s4$ = new AsyncSubject<number>();
s4$.next(1);
s4$.next(2);
s4$.subscribe((v) => console.log('Async 收到', v)); // 现在什么都不输出
s4$.next(3);
s4$.complete(); // 输出：Async 收到 3 —— complete 这一刻才发出最后一个值
```

选型口诀：**事件总线用 Subject，全局状态用 BehaviorSubject，缓存/补发历史用 ReplaySubject，把多值流转成「只关心最终结果」用 AsyncSubject**。

### multicast + refCount：多播的「手动挡」

在 `share()` 出现之前，多播的官方姿势是 `multicast(new Subject())`。它返回一条可连接（Connectable）流，要手动 `connect()` 才开始执行；`refCount()` 则把它变成「引用计数」模式——**第一个订阅者出现时自动 connect，最后一个退订时自动断开**，像智能指针：

```ts
import { timer, Subject } from 'rxjs';
import { multicast, refCount } from 'rxjs/operators';

const shared$ = timer(1000).pipe(
  multicast(new Subject()),
  refCount() // 订阅数 > 0 自动 connect；归零自动断开
);

shared$.subscribe((v) => console.log('A:', v)); // 此刻自动 connect，冷流开始执行
shared$.subscribe((v) => console.log('B:', v)); // 只是加入分享，冷流不会重跑
```

`multicast + refCount` 是理解 `share()` 的基石——`share()` 本质上就是它的封装加错误恢复。日常写代码直接用 `share()`，读老代码（尤其 Angular 生态）时要知道这对组合。

### share() 与 shareReplay()：现代多播写法

`share()` 一行顶掉「multicast + refCount」，且更聪明：**上游 error/complete 后，share 会重置内部 Subject，下一位新订阅者会重新订阅上游**（RxJS 7 行为，老版本不会重置、流死了就永远死了）：

```ts
import { from, tap } from 'rxjs';
import { share } from 'rxjs/operators';

const shared$ = from(fetch('/api/data')).pipe(
  tap(() => console.log('请求发起')),
  share() // 等价于 multicast + refCount，且 error 后可自动重置
);

shared$.subscribe(handlerA); // 第一个订阅者触发请求
shared$.subscribe(handlerB); // 加入共享，不触发第二次
// 两者都退订后，再来新订阅者会重新发起请求（重新订阅上游）
```

`shareReplay({ bufferSize, refCount })` 在 share 的基础上**把历史值缓存下来重放给新订阅者**——它就是「请求缓存」的官方答案：

```ts
import { from, shareReplay } from 'rxjs';
import { map } from 'rxjs/operators';

// 请求缓存：无论多少组件订阅，接口只请求一次
const user$ = from(fetch('/api/user')).pipe(
  map((r) => r.json()),
  shareReplay({ bufferSize: 1, refCount: true }) // 缓存最新 1 条结果
);

// 简写 shareReplay(1) 等价于 bufferSize: 1（refCount 默认 false，即缓存常驻）
const cached$ = from(fetch('/api/config')).pipe(shareReplay(1));

cached$.subscribe((r) => console.log('页面 1:', r)); // 发请求
cached$.subscribe((r) => console.log('页面 2:', r)); // 直接吃缓存，不发请求
```

`refCount` 选项的取舍：`refCount: true` 表示**所有订阅者退订后缓存被丢弃**，下次订阅重新请求（适合跟随组件生命周期的数据）；默认 `false` 表示**缓存常驻内存**，整个应用生命周期内只请求一次（适合全局配置、字典数据）。

## 常见陷阱与最佳实践

### 陷阱 1：Subject 在订阅前发的值会凭空消失

```ts
// ❌ 先 next 后订阅，值没了
const s$ = new Subject<number>();
s$.next(1);
s$.subscribe((v) => console.log(v)); // 收不到 1，永远等不到
```

需要「随时订阅都能拿到当前值」就用 `BehaviorSubject`——这也是它做全局状态的原因：新挂载的组件必须立刻知道当前 state。

### 陷阱 2：Subject complete 或 error 后就「死」了

Subject 走到 complete/error 后不能再 next（静默失效），已死 Subject 上新订阅只会立刻收到 complete/error。需要「可反复触发的总线」确保别对它调 complete；需要「出错后还能继续用」改用 `share()` 的重置语义，或每次重建 Subject。

### 陷阱 3：shareReplay(1) 忘了 refCount，缓存永不失效

`shareReplay(1)`（refCount 默认 false）的缓存**跟到页面刷新为止**。如果数据会变（用户信息、列表），务必 `shareReplay({ bufferSize: 1, refCount: true })` 让缓存跟随订阅者生死，否则「更新了但界面永远旧值」的问题会找上门（第 15 章讲缓存失效策略）。

### 最佳实践

1. **手动 `next` 的 Subject 用于事件总线，BehaviorSubject 用于状态**——和 Redux 单向数据流的心智完全一致：`subject.next(action)` 是 dispatch，`subject.subscribe` 是 useSelector。
2. **请求共享一律 `share()`，请求缓存一律 `shareReplay({ bufferSize: 1, refCount: true })`**，不要手写 `multicast`。
3. **Subject 不要放在组件里 new**——组件销毁 Subject 就没了，订阅它的其他组件全部失联。放在模块级或服务层（React 里配合 useRef / context 持有，第 16 章展开）。
4. **冷热判断口诀**：要不要共享执行，先问「多个订阅者时副作用应该发生几次」——答案是 1 次就加 share，答案是 N 次就保持冷流。

## 速查表

| 概念                      | 一句话                                       | JS/React 类比                    |
| :------------------------ | :------------------------------------------- | :------------------------------- |
| 冷流 cold                 | 每次订阅重新执行                             | 函数调用                         |
| 热流 hot                  | 共享执行，迟到的订阅者错过历史               | EventEmitter 广播                |
| Subject                   | 既是 Observable 又是 Observer，手动广播       | EventEmitter.emit                |
| 手动多播                  | `source$.subscribe(subject)`，上游只跑一次   | 一处 emit，多处监听              |
| BehaviorSubject           | 新订阅立即收到最新值，有 `.value`            | useState / useSelector           |
| ReplaySubject(n, time)    | 重放最近 n 条（可选时间窗口）                 | 录播回放                         |
| AsyncSubject              | complete 时只发最后一个值                    | Promise                          |
| multicast + refCount      | 手动挡多播，引用计数自动 connect             | 智能指针引用计数                 |
| share()                   | 多播 + 引用计数 + 出错自动重置               | 共享单例执行                     |
| shareReplay({bufferSize}) | share + 缓存重放给新订阅者                   | 带缓存的请求函数                 |

## 小结

本章解决了「多订阅者共享一次执行」的问题：

- **冷流 = 函数调用**（每个订阅者独立执行），**热流 = EventEmitter**（共享广播）；Subject 是两者之间的转换器。
- **Subject 四兄弟**按「新订阅者能收到什么」区分：Subject 只发新的、BehaviorSubject 保存最新值（类比 useState）、ReplaySubject 重放历史、AsyncSubject 等价于 Promise。
- `source$.subscribe(subject)` 是手动多播的底层动作；日常用 **`share()`（共享执行）和 `shareReplay({ bufferSize: 1, refCount: true })`（请求缓存）** 这对现代组合。
- 上一章的错误处理在这里依然适用：Subject 手动 `error` 会广播给所有订阅者，`share()` 的重置语义则保证出错后新订阅者能重试上游。

下一章：[第 10 章：调度器 Scheduler](10-调度器Scheduler.md)——控制流的每一个值「什么时候、在哪个执行环境」发出。
