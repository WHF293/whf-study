# 第 2 章：Observable 与 Observer

## 本章概述

> 上一章我们知道了「Observable 是惰性的、可推 0~N 次的值流」，但你可能还没意识到：`subscribe()` 那一刻到底发生了什么？传进去的那个函数是什么身份？next/error/complete 三兄弟有没有「合同条款」？这一章把订阅瞬间拆开给你看——理解了 Observer 契约，后面所有的操作符、错误处理、内存泄漏问题你都能自己推导出来。

> 官方文档：https://rxjs.dev/guide/observable 和 https://rxjs.dev/guide/observer

### 用 Promise 类比：executor 与 Observer 是一对

回忆一下 Promise 的两方：

```ts
// Promise：executor（生产者）+ then/catch（消费者）
const p = new Promise<string>((resolve, reject) => {
  // executor：定义"值怎么产生"
  resolve('ok'); // 生产者推值
});
p.then((v) => console.log(v)); // 消费者接收
```

RxJS 完全是同一套结构，只是「多值版」：

```ts
import { Observable, Observer } from 'rxjs';

// Observable：executor（生产者）+ Observer（消费者）
const obs$ = new Observable<string>((subscriber) => {
  // executor：定义"一串值怎么产生"
  subscriber.next('a'); // 生产者推值，可推多次
  subscriber.next('b');
  subscriber.complete(); // 声明"没有更多值了"
});

// 完整 Observer 写法：三个回调
const observer: Observer<string> = {
  next: (v) => console.log('收到', v),    // 收值，可被调用 0~N 次
  error: (err) => console.error('出错', err), // 收错，最多 1 次，之后流死亡
  complete: () => console.log('结束'),     // 收到"完结通知"，最多 1 次
};

obs$.subscribe(observer);
// 输出：收到 a / 收到 b / 结束
```

对应关系一览：

| Promise                          | RxJS                              | 区别                     |
| :------------------------------- | :-------------------------------- | :----------------------- |
| `new Promise(executor)`          | `new Observable(subscriber)`      | Observable 创建时不执行  |
| `resolve(v)`                     | `subscriber.next(v)`              | next 可调用多次          |
| `reject(err)`                    | `subscriber.error(err)`           | 语义相同：终点           |
| ——（Promise 没有显式完结概念）   | `subscriber.complete()`           | Observable 显式声明结束  |
| `p.then(onFulfilled, onRejected)`| `obs$.subscribe(observer)`        | Observer 还多了 complete |

### new Observable 的完整写法：executor 长什么样

```ts
import { Observable } from 'rxjs';

const numbers$ = new Observable<number>((subscriber) => {
  // subscriber 就是"生产者的话筒"，通过它向下游推值
  let count = 0;
  const timerId = setInterval(() => {
    subscriber.next(count++);       // 推值：可以推任意多次
    if (count > 3) {
      clearInterval(timerId);       // 自己清理定时器
      subscriber.complete();        // 推完声明结束
    }
  }, 1000);

  // 可选：返回一个清理函数（teardown），订阅被退订时自动执行
  return () => clearInterval(timerId);
});

const sub = numbers$.subscribe({
  next: (v) => console.log('第', v, '秒'),
  complete: () => console.log('数完了'),
});

setTimeout(() => sub.unsubscribe(), 2500); // 2.5 秒后退订，触发 teardown
```

三件事要记住：

1. **executor 只有在 subscribe 时才执行**（第 1 章讲过的 cold 特性）。
2. **`subscriber.next()` 是推值的唯一方式**，参数就是下游收到的值。
3. **return 一个函数作为 teardown**，退订时自动调用——这是第 3 章的主题，先混个脸熟。

### Observer 的契约：三条「合同条款」

Observer 不是随便的回调集合，它和 Observable 之间有一份严格契约：

**条款一：next 可以被调用 0~N 次，但 error 和 complete 最多一次，且互斥。**

```
合法的生命周期（从上到下任选其一）：
  next* ──> complete     （正常完结）
  next* ──> error        （异常终止）
  （一个值都不发就 complete/error，也合法）
非法：
  complete 之后又 next / error
  error 之后又 next / complete
  complete 和 error 同时出现
```

**条款二：complete/error 之后流死亡，不再接收任何值。**

```ts
import { Observable } from 'rxjs';

const dead$ = new Observable<number>((subscriber) => {
  subscriber.next(1);
  subscriber.complete();
  subscriber.next(2); // 执行了，但下游收不到——契约保证"死后不再递送"
});

dead$.subscribe({
  next: (v) => console.log('收到', v), // 只打印 收到 1
  complete: () => console.log('结束'),
});
// 输出：收到 1 / 结束  —— 2 被静默丢弃
```

这和 Promise 一模一样：`resolve` 之后再 `resolve`，后面的也被忽略。**complete 之于 Observable，就像 resolve 之于 Promise——终结点。**

**条款三：error 是流的心脏骤停。**

```ts
import { Observable } from 'rxjs';

const risky$ = new Observable<number>((subscriber) => {
  subscriber.next(1);
  subscriber.error(new Error('爆炸了'));
  subscriber.next(2); // 收不到，流已死
});

risky$.subscribe({
  next: (v) => console.log('收到', v),
  error: (err) => console.error('捕获', err.message),
  complete: () => console.log('这句永远不会执行'),
});
// 输出：收到 1 / 捕获 爆炸了
```

一旦 error，整条流（包括 pipe 里所有操作符）都终止，且**不会自动重试或恢复**——想恢复要靠 `catchError`/`retry`（第 8 章）。

### 传给 next 的必须是「纯数据」，不要塞回调

```ts
// ❌ 反面教材：往流里塞函数/回调
const bad$ = new Observable<() => void>((subscriber) => {
  subscriber.next(() => fetch('/api/a')); // 把"做什么"塞进流里
});

// ✅ 正确做法：流里只放数据，"做什么"放在 pipe/subscribe 里
const good$ = from([1, 2, 3]).pipe(map((n) => fetch(`/api/item/${n}`)));
```

原因类比 React：这就像在 `setState` 里塞函数而不是状态——**流的值应该是「事实」（数据），而不是「指令」（回调）**。指令混进数据会导致：类型难以约束、无法用操作符加工（map/filter 对回调无意义）、调试时 console 出来一堆函数体。

例外：RxJS 官方某些地方允许推函数（如 `bindCallback` 的产物），但那是工具帮你生成的。手写时遵守「推数据」。

### 订阅即执行：subscribe 就是「调用函数」

第 1 章的结论在这里落地成代码事实：

```ts
import { Observable } from 'rxjs';

const lazy$ = new Observable<string>((subscriber) => {
  console.log('executor 执行了！');
  subscriber.next('hello');
});

console.log('1. 创建完成'); // 到这里 executor 还没执行——创建 ≈ 定义函数

lazy$.subscribe((v) => console.log('A:', v)); // subscribe 那一刻同步执行
lazy$.subscribe((v) => console.log('B:', v)); // B 独立又执行一遍
```

用函数类比：

```ts
// Observable 就是"能返回多个值的函数"
// new Observable(...)      ≈ function lazy$() {...}   （只定义不调用）
// obs$.subscribe(observer) ≈ lazy$()                  （调用才执行）
// complete()               ≈ return                   （执行到头了）
// error(err)               ≈ throw err                （执行出错了）
```

这个心智模型精确到你能在脑内模拟任何 RxJS 代码的执行顺序。

### Observer 的简写形式：只传 next 函数

实践中 90% 的场景只关心 next，所以 RxJS 允许直接传一个函数：

```ts
import { of, throwError } from 'rxjs';

const obs$ = of(1, 2, 3);

// 简写：等价于 { next: fn }
obs$.subscribe((v) => console.log(v));

// 完整形式
obs$.subscribe({
  next: (v) => console.log(v),
  error: (err) => console.error(err),
  complete: () => console.log('done'),
});

// ❌ 简写没给 error 回调 → 错误走 RxJS 默认的 reportError
throwError(() => new Error('boom')).subscribe((v) => console.log(v));
// 控制台抛出未捕获异常 Uncaught Error: boom

// ✅ 只关心 next 也要补上 error（哪怕只打个 log）
throwError(() => new Error('boom')).subscribe({
  next: (v) => console.log(v),
  error: (err) => console.error('处理了:', err.message),
});
```

类比 Promise：`p.then(fn)` 不带 onRejected 时，错误会沿 Promise 链传到 `unhandledrejection`——你没处理，浏览器替你「喊一嗓子」。RxJS 同理，没给 error 回调，异常直接抛到全局。**规则：凡是不确定流不会出错（实际上没人能确定），就写完整 Observer，至少带上 error。**

### 错误不处理会「吞」还是「炸」？——搞清楚默认行为

executor 里直接 `throw`（而不是调用 `error()`），RxJS 会把同步抛出的异常转发给 error 回调；但没提供 error 回调时，异常向上抛到 `subscribe()` 的调用栈——在 React 组件里就是直接红屏。真正难排查的是**异步 executor 里的异常**：既到不了 error 回调，也抛不回调用方，只能在 `window.onerror` 里看到。

```ts
import { Observable } from 'rxjs';

// 同步 throw：会被转发给 error 回调
const sync$ = new Observable<number>((subscriber) => {
  subscriber.next(1);
  throw new Error('executor 同步炸了');
});
sync$.subscribe({ next: console.log, error: (err) => console.error('接住了:', err.message) });
// 输出：1 / 接住了: executor 同步炸了

// ❌ 异步回调里 throw：error 回调接不到，也抛不回调用方——彻底失踪
const async$ = new Observable<number>((subscriber) => {
  setTimeout(() => { throw new Error('异步炸了'); }, 100);
});

// ✅ 正确姿势：异步逻辑里显式调用 error()
const ok$ = new Observable<number>((subscriber) => {
  setTimeout(() => subscriber.error(new Error('异步出错了')), 100);
});
```

**规则：executor 里永远用 `subscriber.error(err)` 报错，不要 throw；异步回调里尤其如此。**

## 常见陷阱与最佳实践

### 陷阱 1：在 complete/error 之后继续 next

```ts
subscriber.complete();
subscriber.next('彩蛋'); // ❌ 静默丢弃，还会被 RxJS 警告
```

虽然契约保证下游收不到，但这种代码说明你对流的生命周期没有掌控，往往意味着 executor 里有未处理的分支逻辑。

### 陷阱 2：忘了给 error 回调，线上异常「失踪」

```ts
// ❌ 简写订阅，流一出错就变成全局未捕获异常
data$.subscribe((data) => render(data));

// ✅ 至少补 error
data$.subscribe({
  next: (data) => render(data),
  error: (err) => showErrorToast(err),
});
```

### 陷阱 3：把 error 当「可恢复的中间状态」

Promise 思维残留：以为像 `try/catch` 一样接住错误后流还能继续。实际上 **error 之后流就死了**，`catchError` 的作用是「接住错误并返回一条新流续命」，而不是恢复原流（第 8 章展开）。

### 陷阱 4：往流里塞回调/大对象

推出去的值应该是轻量、可序列化的数据。塞回调等于把「怎么做」混进「是什么」，破坏了数据与行为的分离（类比 Redux action 只描述发生了什么，不携带执行逻辑）。

### 最佳实践

1. **手写 executor 时，报错一律 `subscriber.error()`，完成一律 `subscriber.complete()`**，不要依赖 throw 的隐式转发，更不要在异步回调里 throw。
2. **subscribe 时优先写完整 Observer**（next/error/complete 都给，哪怕 error 只打日志）。
3. **complete 前确保 executor 里的资源清理逻辑已安排**——要么手动清（clearInterval），要么通过 teardown（第 3 章展开）。
4. **next 推纯数据**，加工逻辑放 pipe。
5. 优先用 `of/from/fromEvent` 等创建操作符，它们的 executor 已经正确处理了契约和清理，手写 `new Observable` 是最后的手段。

## 速查表

| 概念               | 一句话                                          | JS 类比                          |
| :----------------- | :---------------------------------------------- | :------------------------------- |
| `new Observable`   | 定义「订阅时怎么推值」，创建不执行              | 定义函数（不调用）               |
| `subscribe()`      | 触发 executor 执行，返回 Subscription           | 调用函数                         |
| `subscriber.next`  | 向下游推值，可 0~N 次                           | `resolve`（多次版）              |
| `subscriber.error` | 异常终止，最多 1 次，之后流死亡                 | `reject` / `throw`               |
| `subscriber.complete` | 正常完结，最多 1 次，之后流死亡              | `return`                         |
| Observer           | 消费者，三回调 next/error/complete              | `then(onF, onR)` 的三回调扩展版  |
| 简写 subscribe(fn) | 等价于只给 next，**出错会变未捕获异常**         | `then(fn)` 不带 onRejected       |
| teardown           | executor 返回的清理函数，退订时执行             | useEffect 的 return 清理函数     |

## 小结

本章拆开了订阅瞬间的黑白盒：

- **Observable 与 Observer 是生产者/消费者契约**：`new Observable(executor)` 定义生产，`subscribe(observer)` 触发生产并注册消费回调。
- **契约三条款**：next 可 0~N 次；error/complete 最多一次且互斥；两者之后流死亡，任何后续 next 都被丢弃。
- **订阅即执行**：`subscribe` 就是「调用函数」，每个订阅者独立跑一遍 executor（cold）。
- **报错要用 `subscriber.error()`**，尤其是异步回调里 throw 会「失踪」；subscribe 时务必提供 error 回调，否则异常抛到全局。
- **next 只推纯数据**，行为逻辑留在 pipe 和 subscribe 里。

下一章：[第 3 章：Subscription 与资源清理](03-Subscription与资源清理.md)——subscribe 的返回值不只是个「句柄」，它掌握着 interval、事件监听不会泄漏你内存的秘密。
