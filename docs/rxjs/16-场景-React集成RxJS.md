# 第 16 章：场景：React 集成 RxJS

## 本章概述

> React 是 pull 的世界：render 时拉一次 state；RxJS 是 push 的世界：值随时间推过来。两者集成只差一座桥——**订阅时 setState，卸载时退订**。这座桥手写只要几行，封装成 Hook 可以全项目复用；再进一步，BehaviorSubject 天生就是「保存当前值 + 变更通知」的 store，配合 `useSyncExternalStore` 三十行就能手写一个极简状态管理。学完本章，RxJS 在 React 项目里就不是「另类」，而是处理复杂异步/事件编排的瑞士军刀。

> 官方文档：https://react.dev/reference/react/useSyncExternalStore

### 最简模式：useEffect + subscribe + setState + unsubscribe

一切集成的原型只有四步：

```tsx
import { interval, map } from 'rxjs';
import { useState, useEffect } from 'react';

function Clock() {
  const [time, setTime] = useState(() => new Date());

  useEffect(() => {
    // ② 订阅：流每次推值，接给 setState（push 世界 → pull 世界）
    const sub = interval(1000)
      .pipe(map(() => new Date()))
      .subscribe(setTime);
    // ③ 清理：组件卸载即退订——对应 useEffect 的 cleanup
    return () => sub.unsubscribe();
  }, []);  // ① 空依赖：只在挂载时订阅一次
  // ④ 渲染：state 是流推过来的最新值
  return <div>{time.toLocaleTimeString()}</div>;
}
```

对照记忆：

| RxJS 侧 | React 侧 |
| :-- | :-- |
| `subscribe` | `useEffect` 执行阶段 |
| `unsubscribe` / teardown | `useEffect` 清理函数 |
| 流推 next | `setState` 触发重渲染 |
| Subject 的当前值 | `useState` 的当前值 |

### 封装可复用 Hook：useObservable / useSubject

上面四步每个组件写一遍太啰嗦，封装成两个 Hook（可直接复制进项目）：

```tsx
import { Observable, Subject, Subscription } from 'rxjs';
import { useEffect, useRef, useState } from 'react';

/** 订阅一个流，把最新值接进 React state（值变 → 重渲染） */
export function useObservable<T>(
  factory: () => Observable<T>,
  deps: unknown[],
  initialValue: T,
): T {
  const [value, setValue] = useState<T>(initialValue);
  useEffect(() => {
    const sub: Subscription = factory().subscribe(setValue);
    return () => sub.unsubscribe();       // 依赖变化或卸载：退订旧流
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return value;
}

/** 拿一个跨 render 稳定的 Subject，用于往流里推事件（useRef 保实例） */
export function useSubject<T = void>(): Subject<T> {
  const ref = useRef<Subject<T> | null>(null);
  if (ref.current === null) {
    ref.current = new Subject<T>();       // 只在首次 render 创建
  }
  const subject = ref.current;
  useEffect(() => () => subject.complete(), []);  // 卸载时终结流
  return subject;
}
```

实战串起来用——第 12 章的搜索防抖，现在可以整个塞进流里，组件只接最终结果：

```tsx
function SearchBox() {
  // 输入事件推给 input$（ref 稳定，跨 render 是同一个 Subject）
  const input$ = useSubject<string>();

  // 防抖、去重、请求、取消竞态全在流里，组件零逻辑
  const results = useObservable(
    () => input$.pipe(
      debounceTime(300),
      distinctUntilChanged(),
      switchMap((q) => fetchJson$<string[]>(`/api/search?q=${q}`)),
      catchError(() => of([])),
    ),
    [input$],           // Subject 稳定 → effect 只跑一次
    [] as string[],
  );

  return (
    <>
      <input onInput={(e) => input$.next(e.currentTarget.value)} />
      <ul>{results.map((r) => <li key={r}>{r}</li>)}</ul>
    </>
  );
}
```

注意分工：**组件只负责「推事件」和「接结果」，加工逻辑全部住在流的管道里**——这就是 React + RxJS 的理想形态。

### BehaviorSubject 当 store：30 行手写 mini-rxjs-store

BehaviorSubject 天生适合当 store：保存当前值、新订阅者立即拿到最新值、`next` 即变更通知。配合 React 18 的 `useSyncExternalStore`（官方为外部 store 准备的接口），极简状态管理手写如下：

```tsx
import { BehaviorSubject, Observable } from 'rxjs';
import { distinctUntilChanged, map } from 'rxjs/operators';
import { useSyncExternalStore } from 'react';

// ---------- ① 极简 Store（核心约 30 行） ----------
class MiniStore<S extends object> {
  private state$: BehaviorSubject<S>;

  constructor(initialState: S) {
    this.state$ = new BehaviorSubject<S>(initialState);
  }

  /** useSyncExternalStore 的 getSnapshot：返回当前快照 */
  getSnapshot = (): S => this.state$.getValue();

  /** useSyncExternalStore 的 subscribe：把 React 的重渲染回调接到流上 */
  subscribe = (onStoreChange: () => void): (() => void) => {
    const sub = this.state$.subscribe(onStoreChange);
    return () => sub.unsubscribe();   // 返回退订函数，React 卸载时调用
  };

  /** 更新状态：不可变更新，等价于 setState 的函数式写法 */
  setState = (patch: Partial<S> | ((prev: S) => Partial<S>)): void => {
    const prev = this.state$.getValue();
    const p = typeof patch === 'function' ? patch(prev) : patch;
    this.state$.next({ ...prev, ...p });
  };

  /** 派生流（类似 selector / computed）：只有选中片段变化才发值 */
  select<K>(selector: (s: S) => K): Observable<K> {
    return this.state$.pipe(map(selector), distinctUntilChanged());
  }
}
```

```tsx
// ---------- ② 定义业务 store ----------
interface AppState { count: number; user: string | null; }
const store = new MiniStore<AppState>({ count: 0, user: null });

// ---------- ③ Hook：把 store 接进 React ----------
function useStore<S extends object>(store: MiniStore<S>): S {
  return useSyncExternalStore(store.subscribe, store.getSnapshot);
}

// ---------- ④ 组件里直接用 ----------
function Counter() {
  const state = useStore(store);
  return (
    <>
      <p>count: {state.count}</p>
      <button onClick={() => store.setState((s) => ({ count: s.count + 1 }))}>+1</button>
      <button onClick={() => store.setState({ count: 0 })}>重置</button>
    </>
  );
}
```

读一下关键接线：`useSyncExternalStore(subscribe, getSnapshot)` 的契约是——store 每次变化调用 `onStoreChange`，React 收到通知后调用 `getSnapshot` 拿新快照、和旧快照做 `Object.is` 比较，不同才重渲染。BehaviorSubject 的 `subscribe` / `getValue` 恰好一一对应，于是「Subject 当 store」零胶水。这个模型就是 Redux/zustand 的「外部 store」模式，只是变更通知换成了 RxJS 流——第 9 章说过：**Subject 就是流世界的 EventEmitter / store**。

想订阅派生片段（避免无关更新），用 `select` 拿到的流再走一遍 `useObservable` 接 state 即可。

### RxJS 适合与不适合 React 的场景

集成不难，难的是知道什么时候该用。判断标准一句话：**状态是「时间的函数」→ RxJS；状态是「服务器数据的缓存」→ react-query / SWR**。

适合 RxJS：

- **复杂异步编排**：竞态取消、重试退避、轮询、WebSocket、请求排队——`switchMap` / `concatMap` 一条管道写完（第 12、13、15 章）。
- **复杂事件编排**：拖拽、画布、多指手势、多事件协作——流拓扑代替状态机（第 14 章）。
- **跨组件事件总线**、动画帧驱动、多种外部数据源汇合。

不适合 RxJS（有更专业的轮子）：

- **简单服务端状态**（fetch + 展示 + 缓存 + 失效）：react-query / SWR 已把缓存、重试、失效、乐观更新做全，别用 RxJS 重造一遍。
- **一次性简单状态**（开关、表单项）：`useState` / `useReducer` 足够，上流是杀鸡用牛刀。
- **复杂表单**：react-hook-form 更专业。

> 一个务实的策略：**RxJS 管「过程」，react-query 管「结果」**。用流编排请求的生命周期，请求完成后把值交给 react-query 或 useState。

### rxjs-hooks：现成的轮子

不想手写 Hook，社区有轻量库 [rxjs-hooks](https://github.com/LeetCode-OpenSource/rxjs-hooks)（约 1KB）：

```bash
npm i rxjs-hooks
```

```ts
import { useObservable, useEventCallback } from 'rxjs-hooks';

// 与本章自制的 useObservable 用法几乎一致
const value = useObservable(() => interval(1000).pipe(map((i) => i * 10)), 0);
// useEventCallback 额外解决「事件回调推流」：返回一个稳定回调，事件源源不断推给它
```

自制的两个 Hook 覆盖 80% 场景，rxjs-hooks 补的是 `useEventCallback` 这类事件回调场景，按需选用。

## 常见陷阱与最佳实践

### 陷阱 1：每次 render 都重新订阅

```tsx
// ❌ 依赖里放了每次 render 都变的引用 → effect 反复执行、反复订阅
const input$ = new Subject<string>();        // 组件体里创建，每次 render 都是新的
useEffect(() => {
  input$.subscribe(setValue);
}, [input$]);                                 // 永远触发
```

修法两步：Subject/流用 `useRef` 保住实例（见 `useSubject`）；订阅放 `useEffect` 里、依赖给稳定引用。

### 陷阱 2：getSnapshot 返回新对象，无限重渲染

```ts
// ❌ 每次 getSnapshot 都 new 一个对象 → Object.is 永不相等 → React 无限重渲染
getSnapshot = () => ({ count: this.state$.getValue().count });

// ✅ 返回 BehaviorSubject 内部保存的同一引用，next() 时才换新引用
getSnapshot = () => this.state$.getValue();
```

`useSyncExternalStore` 的铁律：**快照必须是缓存好的稳定引用**，不能在 getSnapshot 里做计算。

### 陷阱 3：在 render 期间 next()

在组件函数体（render 阶段）里调用 `subject.next(...)` 会「渲染中改外部状态」，轻则 React 告警，重则 `useSyncExternalStore` 死循环。推事件的正确位置是事件回调和 `useEffect`。

### 陷阱 4：忽略清理函数

```tsx
// ❌ 订阅了却不退订：组件卸载后 setState 照旧执行（泄漏 + 告警）
useEffect(() => { obs$.subscribe(setValue); }, []);
```

只要 `subscribe` 了 DOM / 定时器 / 网络流，清理函数必须返回退订（第 3 章的原则在 React 里同样成立）。

### 最佳实践

1. **组件只做「推事件、接结果」**，异步加工逻辑全部写进流的管道。
2. **Subject / 长命流用 useRef 保实例**，保证跨 render 稳定；卸载时 complete 或退订。
3. **接值优先 useSyncExternalStore**（React 官方外部 store 接口），快照保持引用稳定。
4. **简单服务端状态交给 react-query / SWR**，RxJS 只用在复杂异步/事件编排上。
5. 团队内统一 Hook 命名（`useObservable` / `useSubject`），避免每个组件一套写法。

## 速查表

| 需求 | 模式 | React 原生类比 |
| :-- | :-- | :-- |
| 接最新值 | `useEffect` + `subscribe(setValue)` + 返回 `unsubscribe` | `useState` |
| 往流里推事件 | `useSubject()`（useRef 保 Subject） | `useCallback` + 事件回调 |
| 全局状态 | `BehaviorSubject` + `useSyncExternalStore` | zustand / Redux |
| 派生值 | `store.select(selector)` + `distinctUntilChanged` | reselect / useMemo |
| 卸载清理 | 清理函数里 `unsubscribe` / `complete` | `useEffect` cleanup |
| 现成轮子 | rxjs-hooks 的 `useObservable` / `useEventCallback` | usehooks 类库 |

## 小结

- React 与 RxJS 的桥只有一座：**useEffect 里 subscribe + setState，清理函数里 unsubscribe**。
- 封装成 `useObservable` / `useSubject` 两个 Hook，组件退化为「推事件、接结果」，逻辑全在管道里。
- BehaviorSubject 天生是 store：保存当前值 + 变更通知，配合 `useSyncExternalStore` 约 30 行就是 mini 状态管理——这就是 zustand 式外部 store 的流版。
- 选型口诀：**状态是时间的函数 → RxJS；状态是服务器数据缓存 → react-query / SWR**；RxJS 管「过程」，react-query 管「结果」。
- 陷阱集中在「重复订阅」和「快照不稳定」：Subject 用 useRef 保实例，getSnapshot 返回稳定引用。

下一章：[第 17 章：实现原理：Observable 与操作符管道](17-实现原理-Observable与操作符管道.md)——拆开黑盒，手写一个 mini-Observable，看 pipe 和操作符到底是什么。
