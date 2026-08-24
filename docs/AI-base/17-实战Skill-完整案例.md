# 第 17 章：实战 Skill--完整案例

## 本章概述

> 第 16 章讲清了 skill 三要素（script、template、resource）各自的分工，但零件认识了一堆，还没组装过一台完整的机器。本章从零做一个真正可复用的技能包--「代码审查报告生成器」：需求分析、目录设计、四件套逐个实现、部署进 Claude Code、实测对话，全流程走一遍。做完这个案例，你就掌握了把任何「团队方法论」沉淀成 skill 的通用套路。

> 本章对应官网：<https://code.claude.com/docs/en/skills>

## 17.1 需求分析：为什么「代码审查」值得做成 Skill

先看一个前端团队天天发生的场景：让 agent 审查代码变更。

```
你：帮我 review 一下这次的改动
AI：（第 1 次）输出了 3 个问题，格式随缘，有标题没行号
你：帮我 review 一下这次的改动
AI：（第 2 次）换了种格式，这次提了 5 个问题，其中 2 个是上次的
你：帮我 review 一下这次的改动
AI：（第 3 次）忘了检查 XSS，把上个月就定稿的「禁止 innerHTML」规范漏了
```

问题的根源不是模型不够聪明，而是**每次对话你都在「口头传授」同一套方法论**。把这套方法论固化下来，就是 skill 的用武之地：

| 痛点 | 没有 skill | 有 skill |
| :--- | :--- | :--- |
| 输出格式 | 每次不一样，无法归档 | 模板固定骨架，每次一致 |
| 检查完整性 | 模型自由发挥，靠运气 | 清单逐项过，不漏项 |
| 获取 diff | 模型现场编 git 命令，可能出错 | 脚本确定性提取，零失误 |
| 团队经验 | 存在某个人的脑子里/聊天记录里 | 沉淀在 references/，人走经验不走 |
| 上下文成本 | 每次都要口头交代一遍 | 按需渐进加载，用多少读多少 |

需求归纳成一句话：**让 agent 审查当前代码变更，按固定格式输出一份「可归档、可比对」的结构化审查报告。**

## 17.2 设计目录结构：四件套各就各位

按照第 15、16 章的渐进式披露结构，设计目录：

```
.claude/skills/review-report/
├── SKILL.md                    # 总纲：触发条件 + 执行流程（常驻上下文，唯一必然被读的文件）
├── scripts/
│   └── extract-diff.sh         # 确定性操作：git diff 提取变更（用到才执行，不占上下文）
├── templates/
│   └── review-report.md        # 报告骨架：固定格式（用到才读，约 40 行）
└── references/
    └── review-checklist.md     # 深度资料：审查要点清单（用到才读，按需加载）
```

每个文件对应三要素中的一种角色：

| 文件 | 角色 | 为什么放这里 |
| :--- | :--- | :--- |
| `SKILL.md` | 入口 + 总纲 | 描述决定「何时触发」，流程决定「怎么做」；必须精简，它是常驻成本 |
| `scripts/extract-diff.sh` | script 要素 | `git diff` 是确定性操作，脚本做比模型「现场编命令」更准更省 token |
| `templates/review-report.md` | template 要素 | 报告要格式固定、可归档，骨架必须预定义，不能让模型即兴发挥 |
| `references/review-checklist.md` | resource 要素 | 审查清单是长篇领域知识，全塞进 SKILL.md 会撑爆上下文，只在执行时加载 |

设计原则回顾：**SKILL.md 管「什么时候、按什么顺序做什么」，scripts 管「机器擅长的事」，templates 管「格式」，references 管「深度知识」。**

## 17.3 实现 SKILL.md：审查流程总纲

SKILL.md 是整个 skill 的大脑。frontmatter 的 `description` 是触发依据（写给模型的「使用时机说明」，第 5 章写工具 description 的经验在这里完全适用）；正文是流程总纲，控制在 100 行以内。

````markdown
---
name: review-report
description: 生成结构化代码审查报告。当用户要求"审查代码"、"review 一下改动"、"做个 code review"、或明确要生成审查报告时使用本技能。支持审查当前未提交变更或指定 commit 范围。
---

# 代码审查报告生成器

## 目标

审查当前仓库的代码变更，产出一份格式固定、可归档的结构化审查报告。

## 执行流程（严格按顺序）

### 第 1 步：收集变更范围

- 用户指定了 commit 或分支范围（如 `main..HEAD`）时，将其作为参数传给脚本
- 未指定时，直接运行 `scripts/extract-diff.sh` 获取当前全部未提交变更
- diff 为空时，明确告知用户"当前没有可审查的变更"并停止，不要编造审查内容

### 第 2 步：按清单审查

- 读取 `references/review-checklist.md`
- 对照"安全 / 性能 / 可维护性 / 测试与兼容"四个维度逐项检查 diff
- 只记录能指明具体文件和行号的问题；对"感觉不对"但说不出依据的，跳过

### 第 3 步：填写报告

- 以 `templates/review-report.md` 为骨架，逐节填充
- 问题严重级别只允许三种：阻塞 / 建议 / 次要
- 每条问题必须包含三要素：文件:行号、问题描述、建议修复方式
- 没有问题的分节保留"无"字样，不删分节

### 第 4 步：输出

- 以 markdown 输出完整报告
- 结尾询问用户是否需要把报告写入文件（默认 `review-report.md`，存在同名文件时先确认再覆盖）

## 红线

- 只审查 diff 范围内的代码，不扩展到整个文件或整个仓库
- 不为了凑数量编造 diff 中不存在的问题
- 对拿不准的问题标注"待讨论"，不要断言为缺陷
````

三个设计细节值得停下来看一眼：

1. **description 写了触发短语**：「审查代码」「review 一下」--模型靠语义匹配触发 skill，短语越贴近真实说法，触发越稳
2. **流程里写了「停止条件」**：diff 为空就停。不给停止条件，模型可能会硬着头皮「审查」一个空 diff，输出一堆废话
3. **红线部分是负向约束**：正向流程告诉模型「做什么」，红线告诉它「绝对不做什么」-- hallucination 高发场景（审查报告）尤其需要

## 17.4 实现 scripts/extract-diff.sh：确定性操作交给脚本

提取 diff 这件事，模型现场编 git 命令有三个坏处：可能编错参数、可能忘了 untracked 文件、每次都浪费 token。脚本一次写对，永远复用：

```bash
#!/usr/bin/env bash
# extract-diff.sh -- 提取当前仓库的待审查变更
# 用法:
#   ./extract-diff.sh              # 审查所有未提交变更（含新文件）
#   ./extract-diff.sh main..HEAD   # 审查指定 commit 范围

set -euo pipefail

# 1. 指定了范围：直接按范围取 diff
if [ $# -ge 1 ]; then
  git diff "$1"
  exit 0
fi

# 2. 默认模式：已提交到暂存区和工作区的改动
git diff HEAD --

# 3. 未跟踪的新文件不会出现在 git diff 里，需要单独列出
#    （新手最常见的遗漏：新增的文件压根不在 diff 中，review 直接漏审）
untracked=$(git ls-files --others --exclude-standard)
if [ -n "$untracked" ]; then
  echo ""
  echo "===== 以下为新增文件（未跟踪）====="
  for f in $untracked; do
    echo ""
    echo "--- NEW FILE: $f ---"
    cat "$f"
  done
fi
```

`set -euo pipefail` 是 bash 的防御三件套：命令失败即退出、引用未定义变量即退出、管道中任何一环失败都算失败。这正是第 16 章「script 要素」的核心价值：**确定性操作写一次，就不用赌模型每次都编对命令**。

Windows 用户注意：Git Bash 环境下此脚本可直接运行；如果团队统一用 Node，也可以写成 `extract-diff.mjs`（用 `node:child_process` 执行同样的 git 命令），skill 对脚本语言没有要求。

## 17.5 实现 templates/review-report.md：报告固定骨架

模板解决「格式每次不一样」的问题。骨架预定义好分节和占位符，模型只负责填空：

````markdown
# 代码审查报告

> 生成时间：{{DATE}}
> 审查范围：{{SCOPE}}
> 问题统计：共 {{TOTAL}} 项（阻塞 {{BLOCKER_COUNT}} / 建议 {{SUGGESTION_COUNT}} / 次要 {{MINOR_COUNT}}）

## 一、变更概览

{{SUMMARY}}

- 涉及文件数：{{FILE_COUNT}}
- 主要变更类型：{{CHANGE_TYPE}}（功能新增 / 缺陷修复 / 重构 / 配置变更）

## 二、问题清单

### 【阻塞】必须修复后才能合并

<!-- 每条问题的固定三要素格式；本节无问题时保留"无" -->

- **{{FILE}}:{{LINE}}** {{PROBLEM}}
  建议修复：{{FIX}}

无

### 【建议】推荐修复

- **{{FILE}}:{{LINE}}** {{PROBLEM}}
  建议修复：{{FIX}}

无

### 【次要】可以修复，不阻塞合并

- **{{FILE}}:{{LINE}}** {{PROBLEM}}
  建议修复：{{FIX}}

无

## 三、整体建议

{{SUGGESTIONS}}

<!-- 站在整个变更的角度提建议，如架构方向、拆分建议、后续技术债 -->

## 四、结论

{{CONCLUSION}}

- [ ] 可直接合并
- [ ] 修复阻塞问题后合并
- [ ] 建议返工

<!-- 三选一勾选，结论必须与问题清单的统计一致 -->
````

模板里有两处容易被忽略的巧思：

1. **「无」字样和 HTML 注释**：注释是写给模型看的填空说明；「无」的要求保证空分节不被模型随手删掉--报告的**分节稳定**是「可归档、可跨次比对」的前提
2. **结论区做成三选一勾选**：把开放式收尾变成封闭式选择，报告的一致性又多了一层保障

## 17.6 实现 references/review-checklist.md：深度审查清单

这是 skill 的「深度资料」层--团队多年积累的审查经验，平时不占上下文，执行审查时才被加载。清单按维度组织，每项都是可判定的具体检查点（不是「代码要写得优雅」这种空话）：

````markdown
# 前端代码审查清单

> 用途：对照 diff 逐项检查。只记录能指出具体文件与行号的问题，"感觉不对"但给不出依据的跳过。

## 一、安全

- [ ] 是否存在未净化的输入被注入：`dangerouslySetInnerHTML` / `v-html` / `innerHTML` 赋值
- [ ] 用户输入拼接进 URL（跳转、图片 src）时是否编码，防 SSRF 与跳转劫持
- [ ] 是否提交了敏感信息：API Key、密码、私钥、内网域名、测试账号
- [ ] 新增依赖的来源是否可信：包名是否仿冒（typosquatting）、是否有维护、是否与现有依赖重复
- [ ] 新增接口 / 路由是否在鉴权保护范围内，有没有绕过守卫的路径
- [ ] 是否把用户输入直接交给 `eval` / `new Function` / `child_process.exec`

## 二、性能

- [ ] 循环内是否有请求调用（N+1 问题）
- [ ] React `useEffect` 依赖数组是否正确（漏依赖导致读到旧值，多依赖导致反复执行）
- [ ] 长列表渲染是否有分页或虚拟化，还是一次性渲染上千节点
- [ ] 热路径上是否新增了大对象深拷贝（`JSON.parse(JSON.stringify(x))` / `structuredClone`）
- [ ] 新增的 watch / computed 依赖范围是否过大，会不会被无关变更触发

## 三、可维护性

- [ ] 命名：变量与函数名能否表达意图（`data2`、`handleClick2` 一票否决）
- [ ] 单一职责：单函数是否过长（超过 80 行值得提）、嵌套是否超过 3 层
- [ ] 重复：与既有代码高度相似的逻辑是否应该抽取，而不是复制粘贴
- [ ] 死代码：被注释掉的代码块、未使用的变量与 import
- [ ] 异步：`Promise` 是否有 `await` / `.catch`，`async` 函数调用是否被吞掉
- [ ] 魔法值：裸写的数字与字符串是否应提为常量或枚举
- [ ] 注释：核心逻辑是否有解释"为什么"的注释（而不是复述代码的"是什么"）
- [ ] 类型：`any` 的使用是否有充分理由，可空字段是否标注

## 四、测试与兼容

- [ ] 新逻辑是否有测试覆盖，边界条件（空值、超长、并发）是否测到
- [ ] 对外 API / 组件 props 的变更是否向后兼容
- [ ] 是否使用了需要 polyfill 的新语法 / 新 API（`structuredClone`、`Array.at`）
- [ ] 新增文案是否进了 i18n 资源文件，有没有硬编码中文散落各处

## 严重级别判定标准

| 级别 | 判定标准 | 典型例子 |
| :--- | :--- | :--- |
| 阻塞 | 会造成安全风险、数据错误或线上故障 | XSS 注入、敏感信息提交、必现 bug |
| 建议 | 不影响功能，但影响性能或长期维护 | N+1 请求、重复代码、命名混乱 |
| 次要 | 风格与规范层面 | 魔法数字、缺失注释、多余空行 |
````

到这里四件套就齐了。注意各文件的体量分布：SKILL.md 约 50 行（常驻），模板约 45 行，清单约 60 行，脚本约 30 行。**渐进式披露的本质是成本分配**：必读的部分越短越好，重资产全部后置到按需加载的层。

## 17.7 部署到 Claude Code 与实测

### 部署：放进目录即生效

Claude Code 的 skill 发现机制是约定式的，不需要任何注册命令：

```
# 项目级（只对当前项目生效，可随仓库共享给团队 -- 推荐）
<项目根目录>/.claude/skills/review-report/
├── SKILL.md
├── scripts/extract-diff.sh
├── templates/review-report.md
└── references/review-checklist.md

# 用户级（对你机器上所有项目生效）
~/.claude/skills/review-report/
```

项目级放 Git 里，整个团队 clone 下来就自带这套审查方法论--这是 skill 相比「口口相传的团队规范」最大的复用优势。部署后开一个**新会话**（skill 清单在会话启动时加载），不用重启 Claude Code 主程序。

### 实测：一次真实的审查对话

制造一个「问题现场」--故意提交一段带问题的代码：

```javascript
// src/utils/render.jsx -- 待审查的问题代码
function renderComment(text) {
  // 问题 1（安全）：用户输入直接 innerHTML，XSS
  const el = document.createElement('div');
  el.innerHTML = text;
  return el;
}

// 问题 2（性能）：循环内发请求，N+1
async function loadAllComments(ids) {
  const result = [];
  for (const id of ids) {
    const res = await fetch(`/api/comments/${id}`);
    result.push(await res.json());
  }
  return result;
}

// 问题 3（可维护性）：魔法数字
export const MAX_RETRY = 3;
export function retry(fn) {
  for (let i = 0; i < MAX_RETRY; i++) { /* ... */ }
}
```

在项目里对 Claude Code 说一句：

```
你：帮我 review 一下当前的改动
```

观察 agent 的实际执行轨迹（这就是 SKILL.md 流程总纲的落地）：

```
AI：（触发 review-report skill -- description 命中"review 一下改动"）

  [读 SKILL.md]      确认执行流程：收集 diff -> 按清单审查 -> 填模板 -> 输出
  [执行 script]      运行 scripts/extract-diff.sh，拿到 src/utils/render.jsx 的 diff
  [读 references]    读入 review-checklist.md，按四个维度逐项对照
  [读 templates]     读入 review-report.md 骨架
  [填模板输出]       生成完整报告

# 代码审查报告
> 生成时间：2026-08-24
> 审查范围：未提交变更（src/utils/render.jsx）
> 问题统计：共 3 项（阻塞 1 / 建议 1 / 次要 1）

## 一、变更概览
新增评论渲染与批量加载工具函数，涉及文件 1 个，主要变更类型为功能新增。

## 二、问题清单

### 【阻塞】必须修复后才能合并
- **src/utils/render.jsx:4** 用户输入 `text` 未经净化直接赋给 `innerHTML`，存在 XSS 风险
  建议修复：改用 `el.textContent = text`；确需富文本时先经 DOMPurify 净化

### 【建议】推荐修复
- **src/utils/render.jsx:13** `loadAllComments` 在循环内逐个 await 请求，形成 N+1 调用
  建议修复：改为 `Promise.all(ids.map(id => fetch(...)))` 并发请求，或提供批量接口

### 【次要】可以修复，不阻塞合并
- **src/utils/render.jsx:11** `MAX_RETRY` 已提出为常量（好），但函数体为空占位，建议补充实现或删除

## 三、整体建议
渲染与加载可拆为独立模块；批量加载建议统一封装带并发的请求层。

## 四、结论
- [ ] 修复阻塞问题后合并

需要我把这份报告写入 review-report.md 文件吗？

你：写入吧
AI：已写入 review-report.md。
```

对照 17.1 的痛点表逐项验收：格式固定、清单全过、diff 由脚本提取、行号齐备、每次执行流程一致。**同一句话「帮我 review 一下」，从「随缘输出」变成了「流水线产出」--这就是 skill 的价值。**

## 常见陷阱与最佳实践

**陷阱一：SKILL.md 越写越长**

> 总纲写到 300 行，等于每次触发都预付 300 行上下文。SKILL.md 只留「流程与红线」，深度知识全部下沉到 references/。判断标准：删掉这段内容，流程还能跑通吗？能，就该挪下去。

**陷阱二：把不确定性操作写进 script**

> 脚本只做确定性操作（git 命令、文件解析、数据格式转换）。需要「理解、判断、取舍」的环节（比如判断哪条问题算阻塞）留给模型。script 是手脚不是脑子。

**陷阱三：模板不给「空值指引」**

> 模板分节没写「无问题时保留'无'」，模型遇到空分节大概率直接删节，报告结构就飘了。模板的每一步都要有确定行为。

**陷阱四：清单检查项写成空话**

> 「代码要优雅」「注意性能」这种检查项模型无法执行。每条必须是可判定的：出现 `innerHTML` 赋值、循环内有 await 请求、函数超过 80 行--可判定才可审查。

**最佳实践：**

- skill 目录名与 frontmatter 的 `name` 保持一致（`review-report`）
- description 写「何时使用」而不是「这是什么」：模型靠它决定触发时机
- 团队共享走项目级 `.claude/skills/`（进 Git），个人偏好走用户级 `~/.claude/skills/`
- 新 skill 先在一个真实 PR 上实测一轮，红线和停止条件往往是实测后才补出来的

## 速查表

```
四件套职责        内容                        加载时机
────────────────────────────────────────────────────────────
SKILL.md         触发条件 + 执行流程 + 红线     触发即读（常驻）
scripts/         确定性操作（提取/解析/转换）     用到才执行
templates/       输出的固定骨架               填充前读
references/      深度领域知识（清单/规范）       按需读

部署路径          作用域
项目 .claude/skills/   当前项目，可随 Git 共享给团队
~/.claude/skills/      本机所有项目

SKILL.md 铁律     description 写"何时用"；正文写流程与红线；控制在百行内
模板铁律          分节固定 + 空值指引 + 封闭式结论
清单铁律          每条检查项必须可判定（能指出文件与行号）
```

## 小结

- skill 的开发流程：需求分析（固化什么方法论）-> 目录设计（四件套分工）-> 逐个实现 -> 部署实测
- 四件套各司其职：SKILL.md 管流程与触发、scripts 管确定性操作、templates 管输出格式、references 管深度知识
- 渐进式披露的本质是成本分配：常驻的 SKILL.md 精简，重资产后置按需加载
- 部署是约定式的：目录放对位置即生效，项目级进 Git 就能团队共享

到这里，Function Calling、MCP、Skill 三大体系都已实战完毕。但一个自然的疑问浮出来了：这三者到底什么关系？什么时候该用哪个？下一章把整个系列拉到最高视角收网：[第 18 章：三者关系与选型](18-三者关系与选型.md) -- 一张层级图、一张对比表、一棵决策树，讲清「机制、协议、封装」的分工。
