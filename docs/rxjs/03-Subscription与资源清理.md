# 第 3 章：Subscription 与资源清理

## 本章概述

> `subscribe()` 返回的那个东西，你可能一直随手丢掉不管。但它就是 RxJS 版的 `removeEventListener` 凭据 + `useEffect` 清理函数——组件卸载时不退订，interval 和事件监听就在页面背后永远跑着，这就是无数前端项目内存泄漏的头号来源。这一章教你把「订了就要退」变成肌肉记忆。

> 官方文档：https://rxjs.dev/guide/subscription

### subscribe 返回 Subscription：退订的凭据

类比原生事件监听，你马上就懂了：

```ts
// 原生事件：想退订必须保留函数引用
const onClick = (e: Event) => console.log(e);
document.addEventListener('click', onClick);
document.removeEventListener('click', onClick); // 没保存 onClick 就退不掉了

// RxJS：subscribe 返回 Subscription 对象，拿着它退订
import { fromEvent } from 'rxjs';

const clicks$ = fromEvent(document, 'click');
const sub = clicks$.subscribe((e) => console.log(e)); // 返回 Subscription
sub.unsubscribe(); // 一行退订，不用保存原函数引用
```

`Subscription` 是一个轻量对象，核心就是 `closed`（是否已退订）、`unsubscribe()`（退订：停止收值 + 执行 teardown）和 `add()`（组合多个清理逻辑，见下文）三件事。

### unsubscribe：一行退订，清理一切

```ts
import { interval } from 'rxjs';

const sub = interval(1000).subscribe((n) => console.log(n));
// 输出：0 / 1 / 2 / ...（每秒一次，永不停）

setTimeout(() => {
  sub.unsubscribe(); // 停止一切：不再收值，定时器被清除
  console.log('已退订');
}, 3500);
// 输出：0 / 1 / 2 / 已退订 —— 之后世界安静了
```

退订时 RxJS 帮你做了三件事：

1. **把 Subscription 标记为 `closed`**。
2. **执行流的 teardown 逻辑**（上一章的 `return () => {}`、`interval` 内部的 `clearInterval`、`fromEvent` 内部的 `removeEventListener`，全部自动执行）。
3. **断开下游**：之后生产者再 `next` 也送不到 Observer（下一小节验证）。

### teardown：executor 返回清理函数

上一章埋的伏笔在这里揭晓——`new Observable` 的 executor 可以 return 一个函数，它在退订（或 complete）时自动执行：

```ts
import { Observable } from 'rxjs';

const numbers$ = new Observable<number>((subscriber) => {
  console.log('executor 执行：开定时器');
  let count = 0;
  const timerId = setInterval(() => subscriber.next(count++), 1000);

  // teardown：退订（或 complete）时自动调用
  return () => {
    clearInterval(timerId);
    console.log('teardown 执行：定时器已清');
  };
});

const sub = numbers$.subscribe((n) => console.log('收到', n));
setTimeout(() => sub.unsubscribe(), 3500);
// 输出：
// executor 执行：开定时器
// 收到 0 / 收到 1 / 收到 2
// teardown 执行：定时器已清
```

类比 React——这不是巧合，是同一套思想：

```ts
// useEffect 清理函数                RxJS teardown
useEffect(() => {                    const s = new Observable((s2) => {
  const id = setInterval(fn, 1000);    const id = setInterval(fn2, 1000);
  return () => clearInterval(id);      return () => clearInterval(id);
}, []);                              });
// 组件卸载时执行 return             // 退订时执行 return
```

**complete 也会触发 teardown**。也就是说不管流是「自然结束」还是「被退订」，清理逻辑都会执行——所以把清理写在 teardown 里，比写在 executor 各处手动调，更保险。

### unsubscribe 后 next 不会到达：closed 标志

一个值得亲眼验证的行为——退订后，即使生产者还在推值，下游也收不到：

```ts
import { Observable } from 'rxjs';

const stream$ = new Observable<number>((subscriber) => {
  let n = 0;
  const timerId = setInterval(() => {
    subscriber.next(n++);
    console.log(`[生产者] 推了 ${n - 1}，流 closed=${subscriber.closed}`);
  }, 500);

  return () => clearInterval(timerId);
});

const sub = stream$.subscribe((n) => console.log('[消费者] 收到', n));

setTimeout(() => sub.unsubscribe(), 1200);
// 退订后：teardown 紧跟着同步执行、定时器被清；
// 极端竞态下生产者可能多推一次，但消费者永远收不到——投递通道已被切断
```

要点：

- **退订不「杀死」生产者的代码**，只是切断了投递通道；所以 executor 里如果有很重的副作用（如上传），退订不会取消它本身，要配合 `switchMap`/`takeUntil` 等（第 12、15 章）。
- **`subscriber.closed` 可以用来在 executor 里主动检查是否已被退订**：

```ts
// 在长任务里主动检查 closed，及时止损
const long$ = new Observable<string>((subscriber) => {
  for (let i = 0; i < 1_000_000; i++) {
    if (subscriber.closed) return () => console.log('中途被退订'); // 已经退订，别白算了
    // ...大量计算后 subscriber.next(结果)
  }
});
```

### subscription.add：组合多个退订

管理多个订阅时，不用挨个保存变量，用 `add()` 把它们挂到同一个「总订阅」上：

```ts
import { interval, fromEvent } from 'rxjs';

const parent = interval(1000).subscribe((n) => console.log('tick', n));
const childA = fromEvent(document, 'click').subscribe(() => console.log('click'));
const childB = fromEvent(window, 'resize').subscribe(() => console.log('resize'));

parent.add(childA); // 挂到 parent 名下
parent.add(childB);

// 退订一次，全家退订
parent.unsubscribe(); // 等价于 parent/childA/childB 全部退订
```

`add()` 还能接收清理函数，退订时一并执行；在 React 里，这让你只需要在 useEffect 里 return 一句退订：

```tsx
// add 自定义清理
const parent = stream$.subscribe(observer);
parent.add(() => document.body.classList.remove('loading'));
parent.unsubscribe(); // 流的 teardown + 自定义清理都执行

// React 场景
function useClock() {
  const [time, setTime] = useState(() => new Date());
  useEffect(() => {
    const sub = interval(1000).subscribe(() => setTime(new Date()));
    return () => sub.unsubscribe(); // 组件卸载 = 退订 = 清定时器
  }, []);
  return time;
}
```

如果用了很多流，可以用 `Subscription` 单独做「总账本」：

```tsx
useEffect(() => {
  const all = new Subscription(); // 空的 Subscription 当容器
  all.add(streamA$.subscribe(setA));
  all.add(streamB$.subscribe(setB));
  all.add(fromEvent(window, 'scroll').subscribe(onScroll));
  return () => all.unsubscribe(); // 一次退光
}, []);
```

### 常见内存泄漏场景：从「谁在续命」找泄漏

内存泄漏的本质是**本该被回收的对象还被活跃的引用链拽着**。RxJS 场景下，泄漏几乎都来自「订阅没退」。

**场景 1：组件卸载不退订**

```ts
// ❌ React 组件里裸订阅：没有 return 清理！组件卸载后：
// 1. setData 还在被调用（对已卸载组件 setState，React 新版直接警告）
// 2. ticker$ 通过 Observer 回调拽着旧的 setData/闭包 → 整个旧组件树无法回收
useEffect(() => {
  ticker$.subscribe((data) => setData(data));
}, []);

// ✅ 正确：return 里退订
useEffect(() => {
  const sub = ticker$.subscribe((data) => setData(data));
  return () => sub.unsubscribe();
}, []);
```

**场景 2：interval / 定时器流泄漏**

```ts
// ❌ 页面级代码里订了永不 complete 的流：每 10 秒切换一次路由，这个 interval 就叠了 10 个！
interval(1000).subscribe((n) => (document.title = `已运行 ${n}s`));

// ✅ 方案 A：手动退订
const sub = interval(1000).subscribe(onTick);
window.addEventListener('beforeunload', () => sub.unsubscribe());

// ✅ 方案 B（更推荐）：声明式限定生命周期——组件卸载/路由切换时自动完
// 用 takeUntil(销毁信号$) 或 take(count)，第 6、15 章展开
```

**场景 3：单页应用路由切换，每次进入都叠一层订阅**

```ts
// ❌ 全局模块顶层（组件外）订阅：每次路由组件初始化都会 subscribe 一次，旧订阅永不释放
location$.subscribe(render);

// ✅ 订阅跟着组件生命周期走：进组件订，出组件退
```

排查口诀：**凡是 subscribe 了「不会自己 complete 的流」（fromEvent、interval、 Subject），必须回答「谁、在什么时候退订它」**。答不上来就是潜在泄漏。

### 对应关系：Angular async pipe / React useEffect

各框架对「订了要退」的落地方式：

**React：useEffect 清理函数**（上面已演示），或者用社区的 `useObservable` Hook 把订阅逻辑封装掉（第 16 章实现一个）。

**Angular：async pipe 自动退订**

```html
<!-- Angular 模板：async pipe 订阅 data$，组件销毁时自动 unsubscribe -->
<div *ngIf="data$ | async as data">{{ data.name }}</div>
```

对应到 React，`useSyncExternalStore` 或 `useObservable` Hook 扮演 async pipe 的角色：**框架替你持有 Subscription，销毁时机退订**。

一张对照表收尾：

| 概念                 | 原生 JS                 | React                       | Angular        |
| :------------------- | :---------------------- | :-------------------------- | :------------- |
| 订阅                 | `addEventListener`      | `useEffect` 里 subscribe    | `async \| subscribe` |
| 退订                 | `removeEventListener`   | useEffect 的 return 清理    | async pipe 自动 |
| 组合退订             | ——（手动逐个 remove）   | `new Subscription().add()`  | takeUntil(destroy$) |
| 泄漏后果             | 监听器叠加、闭包拽内存  | 已卸载组件被 setState       | 组件销毁后回调仍触发 |

## 常见陷阱与最佳实践

### 陷阱 1：以为 complete 的流不用退订

```ts
// ✅ 这种可以不退：of/from/forkJoin 发完自动 complete，teardown 自动执行
of(1, 2, 3).subscribe(console.log);

// ❌ 这种必须退：不会自动 complete 的流
fromEvent(document, 'click').subscribe(onClick); // 永不 complete！
interval(1000).subscribe(onTick);                // 永不 complete！
```

判断标准只有一条：**这条流会自己 complete 吗？** 会（一次性请求类）可以不管；不会（事件、定时器、Subject）必须安排退订。

### 陷阱 2：退订 ≠ 取消网络请求

```ts
const sub = from(fetch('/api/big-file')).subscribe(onData);
sub.unsubscribe(); // 流不推值了，但 fetch 本身不会被 abort
```

HTTP 请求要真正取消需要 `AbortController` 配合（`from(fetch(url, { signal }))`）或直接用 `switchMap`/`takeUntil`（第 15 章）。退订只是「不再听广播」，广播站还在播。

### 陷阱 3：在 unsubscribe 之后继续调用 next 报错困惑

退订后再手动调用 `subscriber.next()` 不会抛错，只是值被丢弃（closed 保护）。如果你看到「退订后日志还在打」，检查是不是把打日志写在了 executor 里而不是 Observer 回调里。

### 陷阱 4：每个 useEffect 里订 N 个流却只退了一个

```ts
// ❌ 退订了 c，a 和 b 泄漏
useEffect(() => {
  a$.subscribe(setA);
  b$.subscribe(setB);
  const sub = c$.subscribe(setC);
  return () => sub.unsubscribe();
}, []);

// ✅ 用 Subscription 总账本统一退
useEffect(() => {
  const all = new Subscription();
  all.add(a$.subscribe(setA));
  all.add(b$.subscribe(setB));
  all.add(c$.subscribe(setC));
  return () => all.unsubscribe();
}, []);
```

### 最佳实践

1. **subscribe 必留痕**：返回值要么存进变量退订，要么 add 进总 Subscription，要么用 `takeUntil` 声明式终结，三者必占其一。
2. **React 中订阅一律写在 useEffect 里，return 里退订**；多个订阅用 `new Subscription()` 归拢。
3. **清理逻辑写进 executor 的 teardown**，而不是散落在业务代码里手动调——complete 和退订都会触发它。
4. **长任务里用 `subscriber.closed` 主动止损**。
5. 退订语义记住一句话：**退订断投递，不取消副作用**；副作用级取消用 switchMap/takeUntil/AbortController。

## 速查表

| 概念                  | 一句话                                             | JS 类比                          |
| :-------------------- | :------------------------------------------------- | :------------------------------- |
| Subscription          | subscribe 的返回值，退订句柄                       | removeEventListener 的凭据       |
| `unsubscribe()`       | 停止收值 + 执行 teardown + 标记 closed             | removeEventListener              |
| `subscription.closed` | 已退订标志，executor 里可主动检查止损              | ——（原生没有对应物）             |
| teardown              | executor 返回的清理函数，退订/complete 时执行      | useEffect 的 return 清理函数     |
| `subscription.add()`  | 把多个订阅/清理函数挂到一个总订阅上                | 多个 removeEventListener 打包    |
| `new Subscription()`  | 空订阅当「总账本」，归拢多个退订                   | 清理函数集合                     |
| complete 的流         | 自动 teardown，可不退订                            | fetch 一次性的 then              |
| 永不 complete 的流    | fromEvent/interval/Subject，必须安排退订           | addEventListener 必须配 remove   |

## 小结

本章解决了「订了之后怎么撤」：

- **`subscribe()` 返回 Subscription**，`unsubscribe()` 一行完成「断投递 + 执行 teardown + 标记 closed」三件事。
- **teardown 是 executor 返回的清理函数**，退订和 complete 都会触发——把清理逻辑写在这里最保险，和 useEffect 的 return 清理是同一思想。
- **退订后 next 不会到达**，但退订不等于取消副作用本身；网络级取消要靠 AbortController/switchMap。
- **`subscription.add()` 把多个订阅归拢成一个**，React 场景下配 `new Subscription()` 当总账本，useEffect 里一句 return 全退。
- **泄漏只来自一类代码**：订阅了永不 complete 的流且没人退订。判断标准就是「这条流会自己 complete 吗」。

下一章：[第 4 章：创建类操作符](04-创建类操作符.md)——手动 `new Observable` 该退休了，of/from/fromEvent/interval/timer/defer 这套现成的创建工具才是日常主力。
