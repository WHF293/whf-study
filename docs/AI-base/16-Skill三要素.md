# 第 16 章：Skill 三要素

## 本章概述

> 第 15 章的最小 skill 只有「说明书」，够轻，但遇到真实任务就露怯了：让模型自己数 git log 里的提交，它会漏数；让它「按上次的格式」写周报，每次格式都在漂移；写作规范全塞进 SKILL.md，又回到上下文挤兑的老路。生产级 skill 的答案是三要素：**script 管精确、template 管一致、resource 管深度**。本章把三者拆开讲透，再用一个「周报生成 skill」完整组装。

> 本章对应官网：
> - Claude Code Skills 文档：<https://code.claude.com/docs/en/skills>

## 16.1 三要素总览：一次任务里的三种「知识形态」

先想清楚一个问题：完成「写周报」这件事，agent 需要哪些知识？

1. 要**收集事实**（本周提交了什么）--这是确定性操作，模型自己干会出错
2. 要**输出固定结构**（周报长得像上周的周报）--这是格式约束，靠嘴描述会漂移
3. 要**写得符合团队规范**（什么算好的周报）--这是领域知识，量大但不是每次全用

三种知识形态，正好对应三个目录：

```
weekly-report/                 <- 周报生成 skill
├── SKILL.md                   <- 总纲：流程与路由（第 15 章讲的第 2 层）
├── scripts/
│   └── collect-git-log.sh     <- ① script：确定性操作
├── templates/
│   └── weekly-report.md       <- ② template：格式一致性
└── references/
    └── writing-guide.md       <- ③ resource：深度参考资料
```

| 要素 | 目录 | 解决的问题 | 前端类比 |
| :--- | :--- | :--- | :--- |
| script | `scripts/` | 模型不擅长的**精确执行**（统计、转换、校验） | 打包脚本 / CLI 工具 |
| template | `templates/` | 输出**格式一致性**（结构骨架固定） | 组件模板 / JSX 骨架 |
| resource | `references/` | **深度知识**按需加载（渐进式披露第 3 层） | 懒加载的文档站 |
| SKILL.md | 根目录 | 总纲：何时用、流程几步、每步调谁 | 路由表 + README |

**SKILL.md 与三要素的关系是「总纲与分册」**：SKILL.md 正文只写「流程 4 步，第 1 步跑 scripts/xxx.sh，第 2 步照 templates/xxx.md 填，第 3 步细节查 references/xxx.md」--它自己是轻的（几百 token），通过路径引用把三要素「挂」进来。agent 沿着引用按需读取，渐进式披露的第 2 层通往第 3 层的通道就长这样。

## 16.2 script：把「确定性」从模型手里拿走

LLM 的统计学本质决定了它不擅长精确操作（第 1 章那张「能做/不能做」表）。典型如「数一数本周有多少次提交」--模型在长输出里数数，错误率感人；字符串格式转换、日期计算、数据校验同理。

**凡是「对了就是对、错了就是错」的操作，写成脚本。** 模型的职责降级为：判断何时调用、怎么传参、拿到结果后怎么组织语言--这恰好是模型擅长的部分。

用前端类比：模型像「会写代码的实习生」，你不会让他口算订单金额，而是让他调用 `calculateOrderAmount()`--脚本就是 skill 里的那个函数。

script 的三条纪律：

1. **放在 `scripts/` 目录**，可执行权限（bash 脚本注意 shebang）
2. **输出要结构化、可解析**（JSON 或规整的 markdown），模型消费起来不容易错
3. **在 SKILL.md 里写清调用方式**：命令全路径、参数、输出格式--模型不会猜你的脚本用法

## 16.3 template：锁死输出的「形状」

让模型连续生成十份周报，你会得到十种格式--今天「本周完成」是表格，明天变成了列表，后天小标题没了。这不是 bug，是概率采样的天性：**没有硬约束时，输出格式必然漂移。**

template 的作用就是提供硬约束：**输出骨架完全固定，模型只负责往骨架里填内容。** 这就是 JSX 的思路--结构由模板锁定，数据由 `{}` 插值，渲染结果形状永远一致。

template 的三条纪律：

1. 放在 `templates/` 目录，**模板里用占位符标出「模型填写的空位」**（如 <span v-pre><code>{{本周完成}}</code></span>）
2. 模板即验收标准：模型输出应能在结构上与模板逐段对应
3. SKILL.md 里明确「先读模板再动笔」，别让模型凭记忆复述结构

## 16.4 resource：深度知识的「第 3 层仓库」

resource 放领域知识：写作规范、API 细则、edge case 清单、好坏示例。它的价值不在「有」，而在「平时不加载」：

- 会话开始：只加载 SKILL.md 的 name + description（第 1 层）--writing-guide.md 的存在感为零
- 任务命中：加载 SKILL.md 正文（第 2 层）--正文里只有一行「写作规范见 references/writing-guide.md」
- 真要落笔：agent 读 writing-guide.md（第 3 层）--几千 token 只在这一个时刻进场

**这就是渐进式披露第 3 层的实体。** 判断一段内容该进 SKILL.md 正文还是 references/ 的标准：**「每次执行这个 skill 都需要」的进正文；「写好它才需要」的进 references/**。

resource 的三条纪律：

1. 按「单一主题」拆文件（`writing-guide.md`、`format-rules.md`），别做一个万金油大文件
2. 写「怎么判断做得好不好」（清单、正反例），少写抽象原则
3. SKILL.md 正文里的引用要指明「什么情况下读哪个文件」，给模型一张索引

## 16.5 判断表：这个内容该放哪

写 skill 时最常问的问题，一张表回答：

| 内容 | 放哪 | 理由 |
| :--- | :--- | :--- |
| 任务流程（先做什么后做什么） | SKILL.md 正文 | 每次命中都需要，第 2 层核心 |
| 统计、转换、校验类操作 | `scripts/` | 确定性操作，模型口算必错 |
| 需要调用的外部命令写法 | SKILL.md 正文（简单）/ `scripts/`（复杂） | 一行命令写正文，多步逻辑进脚本 |
| 输出的固定结构 | `templates/` | 锁死格式，防漂移 |
| 领域规范、细则、正反例 | `references/` | 大而低频，第 3 层按需加载 |
| 何时使用本技能的描述 | frontmatter `description` | 第 1 层路由表条目 |
| 该技能可用的工具授权 | frontmatter `allowed-tools` | 权限随技能走 |

一句话版本：**「每次都要」进总纲，「必须精确」进脚本，「格式要稳」进模板，「偶尔查」进资料。**

## 16.6 完整案例：周报生成 skill

现在组装。目标：用户说「帮我写周报」，agent 收集 git 提交、按团队模板、符合团队写作规范地产出周报。

### 16.6.1 目录结构

```
.claude/skills/weekly-report/
├── SKILL.md                    <- 总纲：流程 4 步
├── scripts/
│   └── collect-git-log.sh      <- 确定性：收集本周提交
├── templates/
│   └── weekly-report.md        <- 模板：周报固定结构
└── references/
    └── writing-guide.md        <- 资料：写作规范与示例
```

### 16.6.2 SKILL.md（总纲）

```markdown
---
name: weekly-report
description: 生成团队周报。当用户要求写周报、总结本周工作、
  生成 weekly report 时使用。基于 git log 自动收集提交记录，
  按团队模板与写作规范输出。
license: MIT
allowed-tools:
  - Bash(bash scripts/*:*)
  - Bash(git log:*)
metadata:
  version: 1.0.0
---

# 周报生成

## 流程（严格按顺序执行）

1. **收集提交**：运行 `bash scripts/collect-git-log.sh`（在当前仓库根目录），
   得到本周提交的结构化列表。**不要自己运行 git log 拼凑**，脚本输出才是事实来源。
2. **读取模板**：读取 `templates/weekly-report.md`，输出必须逐段对应模板结构，
   不得增删章节、不得改变小标题。
3. **查阅规范**：动笔前读取 `references/writing-guide.md`，遵守其中的
   写作规范与正反示例。
4. **生成周报**：将脚本输出的事实填入模板骨架，按规范润色措辞。
   提交信息中已能体现意图的，归入「本周完成」；有明确下步计划的，归入「下周计划」；
   脚本输出为空时如实说明「本周无提交记录」，不得编造。

## 边界情况

- 用户指定了统计范围（如「只算 xx 仓库」）：以用户指定为准
- 脚本运行失败：向用户展示 stderr 报错，不要凭记忆生成提交列表
```

注意 SKILL.md 里三处对要素的「路由」：步骤 1 指向 script、步骤 2 指向 template、步骤 3 指向 resource--总纲自己不装细节，只做调度。

### 16.6.3 scripts/collect-git-log.sh（确定性）

```bash
#!/usr/bin/env bash
# collect-git-log.sh -- 收集本周（周一至今）的 git 提交，输出结构化 markdown
# 用法：在仓库根目录执行 bash scripts/collect-git-log.sh
# Windows 用户：请在 Git Bash 中运行

set -euo pipefail

# 周报统计口径：本周一 00:00 至今（macOS 与 GNU date 兼容写法）
if date -d "last monday" >/dev/null 2>&1; then
  # GNU date（Linux / Git Bash）
  SINCE=$(date -d "last monday" +%Y-%m-%d 2>/dev/null || date -d "monday" +%Y-%m-%d)
else
  # BSD date（macOS）
  SINCE=$(date -v -Mon +%Y-%m-%d)
fi

# 前置校验：不在 git 仓库里就明确报错退出（错误信息走 stderr，别吞掉）
if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "错误：当前目录不是 git 仓库" >&2
  exit 1
fi

# 提交计数：交给 wc -l，不劳模型数数
COUNT=$(git log --since="${SINCE} 00:00" --oneline | wc -l | tr -d ' ')

echo "# 本周提交记录（${SINCE} 至今，共 ${COUNT} 次）"
echo ""

# 按天分组输出，方便模型归并同类项
git log --since="${SINCE} 00:00" \
  --pretty=format:"%ad|%s|%an" --date=format:"%Y-%m-%d" \
  | sort -r \
  | awk -F'|' '
    {
      day = $1; msg = $2; author = $3;
      if (day != prev) { print "\n## " day "\n"; prev = day }
      print "- " msg "（" author "）"
    }'

echo ""
echo "# 汇总"
echo "- 提交总数：${COUNT}"
echo "- 涉及作者：$(git log --since="${SINCE} 00:00" --pretty=format:"%an" | sort -u | paste -sd、 -)"
```

模型拿到的是「已分好组、已计数、已去重」的事实清单--它只需做归并与润色，这正是概率模型擅长的。

### 16.6.4 templates/weekly-report.md（模板）

```markdown
<!--
周报输出模板：小节顺序与标题不可改动，只替换 {{占位符}} 内容。
如某节无内容，保留标题并写「无」。
-->

# 周报（{{年份}} 第 {{周数}} 周 / {{日期范围}}）

## 一、本周完成

{{按主题归并的完成事项，每条一行，动词开头}}

## 二、数据与结果

- 提交次数：{{次数}}
- 主要变更领域：{{如：API 层 / 前端组件 / 文档}}

## 三、下周计划

{{明确的下一步，可执行、可验收}}

## 四、风险与求助

{{阻塞项与需要的支持；无则写「无」}}
```

### 16.6.5 references/writing-guide.md（资料）

```markdown
# 周报写作规范

## 原则

1. **写结果，不写动作**：「完成登录接口联调」优于「参加了登录接口联调会议」
2. **可量化则量化**：带上「3 个接口」「延迟从 800ms 降到 200ms」这类数字
3. **下周计划可验收**：写「完成 X」，不写「推进 X」

## 好的写法

- 完成订单导出功能，支持 10 万行级 CSV 流式导出，峰值内存 < 200MB

## 坏的写法（与修正）

| 坏 | 问题 | 修正 |
| :--- | :--- | :--- |
| 推进了导出功能 | 「推进」不可验收 | 完成导出功能的流式输出改造 |
| 修了一些 bug | 无信息量 | 修复导出中文乱码等 3 个缺陷 |
| 和后端讨论了方案 | 写的是动作不是结果 | 与后端确定导出走流式接口的分页协议 v2 |
```

### 16.6.6 运行效果

技能就位后，在项目里对 Claude Code 说「帮我写周报」，agent 的执行轨迹：

```
1. 命中技能（第 1 层 description 匹配「写周报」）
2. 读取 SKILL.md，得到 4 步流程（第 2 层）
3. 执行 bash scripts/collect-git-log.sh -> 拿到分组的提交事实
4. 读取 templates/weekly-report.md -> 锁定输出结构
5. 读取 references/writing-guide.md -> 加载写作规范（第 3 层）
6. 事实填模板 + 规范润色 -> 输出周报
```

四步里模型只做了一次「判断」（命中技能）和两次「组织」（归并、润色），精确活全在脚本里，格式全在模板里，规范只在实际写作时才进场--三要素各司其职。

## 常见陷阱与最佳实践

**陷阱一：把脚本逻辑「描述」给模型而不是给脚本**

> SKILL.md 里写「运行 git log 然后按天分组统计」--模型自己执行时仍会数错、漏分组。多步逻辑必须物化为脚本，SKILL.md 只写「跑哪个脚本」。

**陷阱二：模板只给一次，后续靠模型记忆**

> 生成第二份周报时模型已「忘记」模板细节，格式漂移回归。流程里必须显式包含「读取 templates/」这一步，每次执行都重新读。

**陷阱三：references/ 里的文件在 SKILL.md 正文里被全文粘贴**

> 相当于把第 3 层降级成第 2 层，渐进式披露白做了。正文只放引用（「见 references/xxx.md」），内容留在原文件。

**最佳实践：**

- 脚本遵循第 12 章的安全设计：不执行用户输入的任意命令、错误走 stderr、`set -euo pipefail` 快速失败
- 模板占位符用双花括号 <span v-pre><code>{{...}}</code></span>，与前端模板引擎习惯一致，也不易与 markdown 语法冲突
- skill 的迭代靠版本：`metadata.version` 递增，模板结构变更时在 SKILL.md 里注明
- 三要素都用相对路径互相引用（相对于 skill 根目录），保证 skill 整体拷贝到任何项目都能用

## 速查表

| 要素 | 目录 | 一句话职责 | 判断口诀 |
| :--- | :--- | :--- | :--- |
| script | `scripts/` | 确定性操作的事实来源 | 必须精确的 |
| template | `templates/` | 锁死输出结构 | 格式要稳的 |
| resource | `references/` | 深度知识按需加载 | 偶尔要查的 |
| SKILL.md | 根目录 | 流程总纲 + 三要素路由表 | 每次都用的 |
| frontmatter | SKILL.md 顶部 | name/description 路由与授权 | 让模型找到的 |

## 小结

- 三要素对应三种知识形态：script 接管确定性、template 锁定格式、resource 承载深度知识（渐进式披露第 3 层）
- SKILL.md 是总纲/路由表：自己保持轻量，通过路径引用调度三要素
- 判断口诀：「必须精确」进脚本，「格式要稳」进模板，「偶尔要查」进资料，「每次都用」进总纲
- 周报案例的四步流程可复用为通用骨架：收集事实（脚本）-> 读取结构（模板）-> 查阅规范（资料）-> 组织输出（模型）

下一章：[第 17 章：实战 Skill--完整案例](17-实战Skill-完整案例.md) -- 三要素的理论已经齐了，下一章从零打造一个更贴近日常开发的完整技能包，走完「设计、实现、测试、分享」全流程。
