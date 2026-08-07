# 第 3 章：Kotlin 语法速览（前端视角）

## 本章概述

> 你写过 JS/TS，那 Kotlin 一晚上就能读懂。本章用 JS/TS 类比把 Kotlin 核心语法过一遍：变量、函数、空安全、类、`when`、集合、lambda、扩展函数、作用域函数。不是语法大全，而是「让你看完就能读懂后面所有 Compose 代码」的最小必要集。

Kotlin 是静态类型语言，类型系统比 TS 更严，但语法上很多地方像现代 JS。本章全程对照 JS/TS，看完即可上手读 KMP 代码。

## 3.1 变量：val 与 var

```kotlin
val a = 10          // 只读引用，类比 const a = 10
var b = 20          // 可变引用，类比 let b = 20
b = 30              // OK
// a = 11           // 编译错误：val 不能重新赋值
```

- `val`（value）：只读引用，对应 JS `const`。注意是**引用只读**，若指向可变对象，对象内部仍可改（和 `const obj = {}` 后改 `obj.x` 一个道理）。
- `var`（variable）：可变引用，对应 JS `let`。
- **类型推断**：`val a = 10` 等价于 `val a: Int = 10`，多数情况不用显式写类型，和 TS 的类型推断一致。

> KMP 代码里 `val` 用得远多于 `var`，因为函数式风格优先。Compose 里状态用 `var count by remember { mutableStateOf(0) }`，是因为状态本身要可变。

## 3.2 基本类型

```kotlin
val i: Int = 1
val l: Long = 1L
val d: Double = 3.14
val b: Boolean = true
val s: String = "hello"
```

| Kotlin       | JS/TS         | 备注                                          |
| :----------- | :------------ | :-------------------------------------------- |
| `Int` / `Long` | `number`      | Kotlin 区分整数位宽，JS 统一 `number`          |
| `Double`     | `number`      | 浮点                                          |
| `Boolean`    | `boolean`     | -                                             |
| `String`     | `string`      | 不可变                                        |
| `Char`       | （无对应）    | 单字符，单引号 `'a'`，JS 里就是长度 1 的 string |

**关键差异：Kotlin 数字不隐式转换**。

```kotlin
val i: Int = 1
// val l: Long = i        // 编译错误：类型不匹配
val l: Long = i.toLong()  // 显式转换
```

JS 里 `1 === 1` 不区分 int/float，但 Kotlin 必须显式 `toInt()` / `toLong()` / `toDouble()`。这点最容易让前端踩坑。

## 3.3 字符串模板

```kotlin
val name = "KMP"
val count = 3
println("你好，$name！点击了 $count 次")          // 简单变量用 $x
println("结果是 ${count * 2}")                    // 表达式用 ${expr}
```

类比 JS 模板字符串：

```js
`你好，${name}！点击了 ${count} 次`
```

Kotlin 用双引号字符串 + `$` 即可，不需要反引号。多行字符串用三引号 `"""..."""`。

## 3.4 函数

```kotlin
// 普通 fun 函数
fun add(a: Int, b: Int): Int {
    return a + b
}

// 单表达式函数，函数体只有一个表达式时可省略 return 和 {}
fun add2(a: Int, b: Int): Int = a + b

// 默认参数
fun greet(name: String, greeting: String = "你好") = "$greeting，$name！"

// 命名参数（调用时可按名传参，顺序自由）
greet(name = "KMP")
greet(greeting = "Hi", name = "KMP")
```

- `fun` 声明函数，参数写 `名: 类型`，返回类型 `: 类型` 写在参数列表后。
- **默认参数**：JS 用 `function f(x = 1)`，Kotlin 用 `fun f(x: Int = 1)`。
- **命名参数**：JS 没有原生支持（要传对象），Kotlin 直接 `f(name = "...")`，这对可读性帮助极大。

> 类比箭头函数：Kotlin 单表达式函数 `fun add(a: Int, b: Int): Int = a + b` 有点像 `const add = (a, b) => a + b`，但 Kotlin 是声明而非赋值。

## 3.5 空安全

Kotlin 的空安全是类型系统级别的，比 TS 的 `strictNullChecks` 更强（编译期保证，运行时几乎不可能 NPE）。

```kotlin
var a: String = "abc"      // 非空类型，永远不能赋 null
// a = null                // 编译错误

var b: String? = "abc"     // 可空类型，类型后面加 ?
b = null                   // OK

// 安全调用 ?.  类比 TS 的 a?.b
val len: Int? = b?.length

// Elvis 运算符 ?:  类比 JS 的 a ?? fallback
val len2: Int = b?.length ?: 0       // 如果 b 为 null，返回 0

// 非空断言 !!  类比 TS 的 a! （但更危险，运行时抛 NPE）
val len3: Int = b!!.length           // 假设 b 不为 null，否则 NPE
```

| Kotlin       | TS/JS 等价               | 说明                            |
| :----------- | :----------------------- | :------------------------------ |
| `String`     | `string`                 | 非空                            |
| `String?`    | `string \| null`         | 可空                            |
| `?.`         | `?.`                     | 安全调用                        |
| `?:`         | `??`                     | 空合并（Elvis）                 |
| `!!`         | `!`（非空断言）          | 运行时不为空，否则 NPE          |

> KMP 里几乎不写 `!!`，能用 `?.` 和 `?:` 就用。`!!` 是代码坏味道，意味着你假设了某个不会为空的契约。

## 3.6 类与继承

```kotlin
// 默认类是 final 的，不能被继承；要可继承必须加 open
open class Animal(val name: String) {           // 主构造函数参数加 val/var 即属性
    open fun sound() = "$name 发声"
}

class Dog(name: String) : Animal(name) {        // 用 : 继承，调用父类构造
    override fun sound() = "$name 汪汪"          // override 覆盖方法
}

val d = Dog("旺财")
println(d.sound())   // 旺财 汪汪
```

- **`open class`** 才能被继承：Kotlin 默认 `final`，比 JS 严格（JS class 默认可继承）。类比 Java 的 `final`。
- **主构造函数**：写在类名后 `(val name: String)`，参数加 `val`/`var` 自动变成属性。
- **`init` 块**：构造时执行的初始化逻辑。

```kotlin
class Counter(initial: Int) {
    var value = initial
    init {
        require(initial >= 0) { "初始值不能为负" }   // 构造时校验
    }
}
```

### interface（可有默认实现）

```kotlin
interface Greeter {
    fun greet(): String
    fun defaultGreet(): String = "Hello"           // 默认实现，类比 TS interface 的可选方法
}

class EnglishGreeter : Greeter {
    override fun greet() = "Hi"                    // 必须实现抽象方法
    // defaultGreet 用默认实现，可不重写
}
```

### object 单例

```kotlin
object AppConfig {                                 // object = 单例，整个进程一份
    val version = "1.0"
    fun isDebug() = true
}
// 用法
AppConfig.isDebug()
```

类比 JS 模块导出的单例对象 `export const AppConfig = {...}`。

### companion object（伴生对象）

```kotlin
class User(val name: String) {
    companion object {                             // 类似 JS 的静态方法
        fun create(name: String) = User(name)
    }
}
val u = User.create("KMP")                         // 像静态方法调用
```

> `companion object` 是「类内部的单例」，用来放静态方法和常量。类比 TS 的 `static` 方法。

## 3.7 data class

```kotlin
data class User(val name: String, val age: Int)

val u1 = User("KMP", 3)
val u2 = u1.copy(age = 4)               // 不可变拷贝，类比 {...u1, age: 4}
println(u1 == u2)                       // false（内容不同）
println(u1 == User("KMP", 3))           // true（内容相等）

val (name, age) = u1                    // 解构声明，类比 const {name, age} = u1
```

`data class` 自动生成 `equals` / `hashCode` / `copy` / `toString` / `componentN`（解构）。类比 TS 的 `interface` + 手写 `equals`/`clone`，但 Kotlin 编译器全包了。

> KMP 的数据模型几乎都用 `data class`，配合 `kotlinx.serialization` 直接序列化。`copy` 是不可变更新的核心，类似 React 里 `setState({...state, x: 1})`。

## 3.8 扩展函数

给现有类型加方法，**不用修改原类、不污染原型链、静态解析**。

```kotlin
// 给 String 加一个 isEmail 扩展函数
fun String.isEmail(): Boolean = this.contains("@")

val ok = "a@b.com".isEmail()           // 像普通方法一样调用
```

- JS 想给 `String` 加方法只能改 `String.prototype`，全局污染且运行时解析；Kotlin 扩展函数是**静态解析**的语法糖，编译期决定调用哪个，不改原类。
- 类比 TS 的「声明合并 + 模块扩展」，但更安全。

> KMP 里扩展函数用得极多，标准库的 `let`/`run`/`apply` 都是扩展函数，Compose 的 `Modifier.padding(8.dp)` 也是。

## 3.9 when 表达式

```kotlin
fun describe(x: Any): String = when (x) {
    1             -> "一"
    2, 3          -> "二或三"                          // 多值
    in 4..10      -> "四到十"                          // 范围
    is String     -> "字符串：$x"                      // 类型判断
    else          -> "其他"
}
```

- `when` 类比 JS 的 `switch`，但**可作为表达式返回值**，**无需 `break`**，**支持类型/范围/多值匹配**。
- 当作表达式时必须穷尽（有 `else` 或覆盖所有可能），否则编译错误。

## 3.10 集合

```kotlin
// 只读 List（默认优先）
val nums: List<Int> = listOf(1, 2, 3)
// 可变 List
val mutNums: MutableList<Int> = mutableListOf(1, 2, 3)
mutNums.add(4)

// Set
val set: Set<String> = setOf("a", "b", "a")     // {a, b}

// Map
val map: Map<String, Int> = mapOf("a" to 1, "b" to 2)
println(map["a"])                                // 1
```

| Kotlin               | JS/TS              | 备注                                  |
| :------------------- | :----------------- | :------------------------------------ |
| `List<T>`（只读）    | `readonly T[]`     | 默认不可变                            |
| `MutableList<T>`     | `T[]`              | 可变                                  |
| `Set<T>`             | `Set<T>`           | -                                     |
| `Map<K, V>`          | `Map<K, V>` 或对象 | Kotlin Map 是真正的键值映射           |
| `listOf` / `setOf`   | `[...].asReadOnly()` | 工厂函数                             |

> Kotlin 集合的**只读 / 可变**是类型层面的区分（`List` vs `MutableList`），不像 JS 的 `Object.freeze` 是运行时检查。**优先用只读**，需要改才用 `MutableXxx`，这是 Kotlin 惯用法。

集合操作像 JS 数组方法：

```kotlin
val nums = listOf(1, 2, 3, 4)
val doubled = nums.map { it * 2 }              // [2,4,6,8]，类比 .map
val evens = nums.filter { it % 2 == 0 }        // [2,4]，类比 .filter
val sum = nums.reduce { acc, v -> acc + v }    // 10，类比 .reduce
```

## 3.11 高阶函数与 lambda

函数是一等公民，可以作参数、返回值、赋值给变量。

```kotlin
// 高阶函数：参数是函数类型 (Int, Int) -> Int
fun calc(a: Int, b: Int, op: (Int, Int) -> Int): Int = op(a, b)

// 传 lambda
val result = calc(2, 3) { x, y -> x + y }       // 5

// 单参数 lambda 用 it 简写
listOf(1, 2, 3).forEach { println(it) }         // it = 当前元素
```

- **lambda 语法**：`{ 参数列表 -> 函数体 }`，类比 JS 箭头函数 `(x, y) => x + y`。
- **`it`**：单参数 lambda 的隐式参数名，类比 JS 里省略参数直接用 `x => ...`。
- **尾随 lambda**：如果函数最后一个参数是函数类型，lambda 可以写在括号外 `calc(2, 3) { ... }`。这是 Compose 的核心语法糖，所以你看到 `Column { Text(...) }` 这种写法。

```kotlin
// Compose 里的尾随 lambda
Button(onClick = { count++ }) {        // onClick 是参数，{} 是 content 尾随 lambda
    Text("点我")
}
```

## 3.12 作用域函数速览

Kotlin 标准库的 5 个作用域函数，都是扩展函数，用于在链式调用里方便地操作对象：

| 函数    | 用法               | 返回值        | 类比 JS                          |
| :------ | :----------------- | :------------ | :------------------------------- |
| `let`   | `obj.let { it -> }` | lambda 结果   | 类似可选链后处理 `obj?.let(...)` |
| `run`   | `obj.run { }`       | lambda 结果   | IIFE 包一块逻辑                  |
| `with`  | `with(obj) { }`     | lambda 结果   | 不是扩展，传参形式               |
| `apply` | `obj.apply { }`     | 对象本身      | 配置对象后返回自身               |
| `also`  | `obj.also { it -> }` | 对象本身      | 副作用日志/调试                  |

```kotlin
val user = User("KMP", 3).apply {
    // this 指向 user，配置属性后返回 user 自身
    // 类比 const user = Object.assign(new User(...), {...})
}

val name: String? = getName()
name?.let {
    // 仅在 name 非 null 时执行，类比 if (name) { ... }
    println("名字是 $it")
}
```

> 经验：**`apply` 用于构造/配置对象**（Compose `Modifier` 链常见），**`let` 用于可空值非空时操作**。其他三个用得少，看代码能认出即可。

## 3.13 综合示例

把上面这些综合到一个能跑的小例子：

```kotlin
// 1. data class：数据模型
data class Task(val id: Int, val title: String, val done: Boolean = false)

// 2. 扩展函数：给 Task 加方法
fun Task.markDone() = copy(done = true)          // 不可变更新

// 3. when + 高阶函数 + 集合操作
fun summarize(tasks: List<Task>): String {
    val pending = tasks.count { !it.done }       // 待办数
    return when {
        pending == 0   -> "全部完成！"
        pending in 1..3 -> "还剩少量：$pending 个"
        else            -> "还有 $pending 个未完成"
    }
}

fun main() {
    val tasks = listOf(
        Task(1, "学 KMP"),
        Task(2, "装环境", done = true),
        Task(3, "写第一个 Demo")
    )
    val updated = tasks.map { task ->
        if (task.title.contains("KMP")) task.markDone() else task
    }
    println(summarize(updated))                  // 输出：全部完成！
}
```

这段代码用到了：`data class`、扩展函数、`copy`、`when` 表达式、`List` + `map` + `count`、lambda 与 `it`、字符串模板--KMP 日常代码的典型组合。

## 常见陷阱与最佳实践

- **`==` 与 `===` 语义反直觉**：Kotlin `==` 是**内容相等**（调用 `equals`，类比 JS `===` 对值类型的作用），Kotlin `===` 是**引用相等**（类比 JS `===` 对引用类型的作用）。前端最容易写反。
- **数字类型不隐式转换**：`Int` 给 `Long` 参数要 `toLong()`，不写编译报错。不是 bug，是 Kotlin 设计。
- **可空误用**：能声明非空就别 `String?`。过度用 `?` 等于关掉空安全红利；过度用 `!!` 等于退回 JS。
- **`var` 用太多**：函数式风格优先 `val`，状态可变才用 `var`。Compose 里 `var` 只用在 `remember` 的状态上。
- **忘了 `open`**：想继承的类必须 `open`，否则编译报 `This type is final`。
- **lambda 写法陌生**：Compose 大量用尾随 lambda，看到 `Foo(...) { ... }` 就知道最后一个参数是函数。
- **集合混淆只读/可变**：`List` 是只读接口但底层可能是可变实现，跨模块传值时不要强转 `MutableList`，应显式 `mutableListOf`。

## 速查表

```
Kotlin 概念            JS/TS 等价                          一句话
─────────────────────────────────────────────────────────────────────────
val / var             const / let                          只读 / 可变
String?               string | null                        可空类型
?.  ?:  !!            ?.  ??  !                            安全调用 / Elvis / 断言
fun f(x: Int = 1)     function f(x = 1)                    默认参数
open class            (默认可继承的 class)                  必须显式 open 才能继承
object                模块单例                             单例对象
companion object      static 方法                          类内静态
data class            interface + equals/clone             自动生成 equals/copy/toString
扩展函数              prototype 方法（但静态解析）          给类型加方法不改原类
when                  switch（但可作表达式）                模式匹配
List / MutableList    readonly array / array               只读 / 可变
{ a, b -> a + b }     (a, b) => a + b                      lambda
it                    箭头函数的单参数                      单参数 lambda 简写
apply / let           Object.assign / 可选链处理           作用域函数
```

## 小结

- `val` / `var` 对应 `const` / `let`；Kotlin 是静态类型但类型推断强，多数情况不写类型。
- 空安全是类型系统级的（`String` vs `String?`），比 TS `strictNullChecks` 更严，尽量用 `?.` / `?:`，少用 `!!`。
- `open class` 才能继承；`object` 是单例；`companion object` 是类内静态；`data class` 自动生成 `equals`/`copy`/`toString`，是数据模型首选。
- 扩展函数让现有类型「长出新方法」，静态解析、不污染原型链，Compose 和标准库大量使用。
- `when` 是增强版 `switch`，可作表达式、支持类型/范围匹配；集合分只读 / 可变，优先只读。
- lambda `{ a, b -> ... }` 类比箭头函数，单参数用 `it`，尾随 lambda 是 Compose 的核心写法。
- **`==` 是内容相等、`===` 是引用相等**，和 JS 反着来，这是最容易踩的坑。

下一章我们拆开 KMP 项目，看清 `commonMain` / 各平台源集如何分层，`build.gradle.kts` 和版本目录如何组织依赖--[项目结构与 Gradle 构建](04-项目结构与Gradle构建.md)。
