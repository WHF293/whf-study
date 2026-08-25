# 09 - Skills 渐进式披露原理

> 🔗 **想看底层原理？** 之前学的 tool 是一次性**全量**塞给 LLM——系统提示里把所有 tool 描述都列出来。但工具数量大到几十上百时，token 爆炸、模型选错。**Skills 渐进式披露**（Progressive Disclosure）是一种「**按需加载**」的工程范式——LLM 看到的是「**薄菜单**」，按需点单才看「**详细菜谱**」。本章讲它的原理、实现、和工具调用的关系。
> - [node-llm/04 - 工具调用与Agent循环](/node-llm/04-工具调用与Agent循环)

## 本章概述

LLM 应用常见的「工具爆炸」问题：

- 客服系统：100 个 tool（订单、退款、物流…）
- 数据分析：50 个 SQL 模板
- IDE 助手：200 个文件操作
- 个人助理：20 个 API 集成

**问题**：

- prompt 里塞 100 个 tool 描述，**几万个 token**
- 模型从 100 个里**选错**（context 干扰）
- **Anthropic prompt cache 命中率低**（每次都变）
- **响应慢、贵**

**Skills 渐进式披露**是一种**解决方案**：

- L1: 极简名称列表（永远在 prompt，几十个 token）
- L2: 每个 skill 的 description（LLM 决策时按需加载）
- L3: skill 完整内容（LLM 决定调用时再加载）

本章讲：

1. **概念**：Skills vs Tools 的区别
2. **三层架构**：L1/L2/L3 渐进披露
3. **实现原理**：动态注入、目录索引、动态工具
4. **与 prompt caching 协同**：哪些层能缓存
5. **实战模式**：从简单到复杂的渐进披露
6. **与 MCP 的关系**：MCP 解决跨进程，Skills 解决 token 爆炸

## 一、Skills 是什么

### 1.1 Skills vs Tools

| 概念 | 性质 | 目的 |
|------|------|------|
| **Tool** | LLM 决定**调用的函数** | 扩展模型能力（查数据、执行操作）|
| **Skill** | LLM 决定**遵循的工作流/知识** | 教模型「怎么思考」「按什么流程做」 |

举例：

- Tool：`get_weather(city)` —— LLM 调一下就知道天气
- Skill：「**分析销售数据时，按以下步骤：1. 看趋势 2. 对比去年同期 3. 找出异常**」—— LLM 知道**怎么想**，不一定调函数

### 1.2 Skills 在 Anthropic / Claude 中的位置

Anthropic 的 **Skills** 概念（在 Claude.ai、Claude Code 中）：

- 预置的「**专家包**」（如 PDF 专家、代码审查、Excel 处理）
- 每个 skill = 一组 instructions + 工具 + 资源
- 用户/系统按需**加载**（active）或不加载

**Claude Code 的 Skills**：

- `~/.claude/skills/` 目录下的 `SKILL.md` 文件
- 每个文件 = 一个 skill，带 frontmatter（name、description）
- **主对话里只显示 skill 名称 + description**（一层披露）
- LLM 用工具（`Skill` 工具）**显式激活**才看到完整 instructions
- 这就是**渐进式披露**

### 1.3 Skills 的核心思想

> **「不要把大象塞进 prompt，让大象站在门口，按需请进来。」**

- 主 prompt 只放**骨架**（几十 token）
- LLM 主动**调工具/查资源**才加载**详情**
- 模型和系统**协同决定**看多少、看哪个

## 二、渐进式披露的三层架构

### 2.1 分层

```
┌──────────────────────────────────────┐
│  L1: 索引层（永远在 prompt）          │  ~50-200 token
│  - skill 名称 + 一句话描述            │
│  - 列表：get_weather, search_db, ...  │
└──────────────────────────────────────┘
                │
                │ LLM 看了 L1，决定要看哪个 skill 的详情
                ▼
┌──────────────────────────────────────┐
│  L2: 详情层（按需加载到 messages）    │  ~500-2000 token / skill
│  - 完整 description                   │
│  - 使用场景、限制、示例               │
└──────────────────────────────────────┘
                │
                │ LLM 决定要执行 skill（实际调函数）
                ▼
┌──────────────────────────────────────┐
│  L3: 执行层（调工具/读资源）         │  token 按需
│  - tool call 参数                    │
│  - 资源文件内容（按需读）             │
└──────────────────────────────────────┘
```

### 2.2 类比

> **渐进式披露** = **餐厅点餐**：
> - L1：菜单封面（菜名列表）—— 一直摆在桌上
> - L2：翻开菜单看菜的照片、详细描述 —— 想点哪道菜时才看
> - L3：菜端上来（执行）—— 真点了才出现

如果一开始就把**所有菜的完整描述、做法、食材**塞给食客，食客会：
- 看着累（context 爆炸）
- 选不过来（决策质量差）
- 浪费（很多信息根本没用）

## 三、Skills 系统的实现原理

### 3.1 三种实现方式

| 方式 | 描述 | 适合 |
|------|------|------|
| **Skill 工具 + 索引** | LLM 调 `Skill(name)` 工具 → 系统返回详情 | Anthropic Claude Code 模式 |
| **动态 Prompt 注入** | LLM 调 `get_skill(name)` 工具 → 把详情拼进 messages | 自建 |
| **RAG 化** | Skills 存向量库，按 query 检索相关 skill | 大量 skill（100+）|

### 3.2 方式 1：Skill 工具（Claude Code 模式）

这是 Anthropic Claude Code 的标准做法：

```
┌────────────────────────────────────┐
│  System Prompt:                    │
│  ...                               │
│  Available skills:                 │
│  - code-review: 审查代码质量        │
│  - data-analysis: 分析 CSV 数据     │
│  - doc-summary: 总结长文档          │
│                                    │
│  Use the Skill tool to activate.   │
└────────────────────────────────────┘

User: 帮我审查这段代码

LLM thinks: 用户要代码审查 → 我有 code-review skill → 调 Skill("code-review")

LLM: 
  tool_call: Skill(name="code-review")

System: <返回 code-review 的完整 instructions>
  ## Code Review Skill
  
  ### Steps:
  1. Read the code carefully
  2. Check for: security, performance, readability
  3. Use Read, Grep, Glob tools
  4. Provide structured feedback
  
  ### Output format:
  - Critical issues (must fix)
  - Suggestions (nice to have)
  - Praise (good parts)
  
  Begin now.

LLM: 调 Read 工具看代码，Grep 搜模式，然后给反馈
```

**关键**：
- 主 prompt 几十 token（skill 名称 + 简介）
- skill 完整 instructions **只在被激活时进入 context**
- 模型「**按需展开**」

### 3.3 方式 2：动态 Prompt 注入（自建）

不用 `Skill` 工具，自己写「**两层**」：

::: code-group

```typescript
import { tool } from '@langchain/core/tools';
import { ChatOpenAI } from '@langchain/openai';
import { HumanMessage, SystemMessage, ToolMessage } from '@langchain/core/messages';

// 1. L1: 极简 skill 索引（永远在 system prompt）
const SKILL_INDEX = `
【可用技能】（调 load_skill 工具看详情）
- weather: 查询天气
- translate: 翻译文本
- summarize: 总结文档
- code-review: 审查代码
- data-analysis: 分析数据
`.trim();

// 2. load_skill 工具：返回 skill 详情
const loadSkillTool = tool(
  async ({ name }) => {
    const detail = SKILL_DETAILS[name];
    if (!detail) return `Skill ${name} 不存在`;
    return detail;  // 把完整 description 返回
  },
  {
    name: 'load_skill',
    description: '加载指定 skill 的完整使用说明',
    schema: z.object({ name: z.string() }),
  }
);

// 3. skill 详情（L2，按需加载）
const SKILL_DETAILS = {
  weather: `
【Weather Skill 详情】
适用：用户问任何地点的天气
工具：调用 get_weather(city) 获取实时数据
输出：温度、湿度、天气状况
注意：最多查 3 个城市
`,
  // ... 其他 skill
};

// 4. agent 循环
async function runAgent(userMessage) {
  const messages = [
    new SystemMessage('你是一个助手。' + SKILL_INDEX),
    new HumanMessage(userMessage),
  ];

  for (let i = 0; i < 5; i++) {
    const response = await model.bindTools([loadSkillTool, ...realTools]).invoke(messages);

    if (!response.tool_calls) {
      return response.content;  // 最终回答
    }

    messages.push(response);
    for (const tc of response.tool_calls) {
      if (tc.name === 'load_skill') {
        const detail = await loadSkillTool.invoke(tc.args);
        messages.push(new ToolMessage(detail, tc.id));
        // 关键：skill 详情作为 ToolMessage 进入 context
      } else {
        const result = await realToolsMap[tc.name].invoke(tc.args);
        messages.push(new ToolMessage(result, tc.id));
      }
    }
  }
}
```

```python
from langchain_core.tools import tool
from langchain_core.messages import SystemMessage, HumanMessage, ToolMessage
from langchain_openai import ChatOpenAI

# 1. L1: skill 索引
SKILL_INDEX = """
【可用技能】（调 load_skill 工具看详情）
- weather: 查询天气
- translate: 翻译文本
- summarize: 总结文档
- code-review: 审查代码
- data-analysis: 分析数据
""".strip()

# 2. load_skill 工具
@tool
def load_skill(name: str) -> str:
    """加载指定 skill 的完整使用说明。"""
    return SKILL_DETAILS.get(name, f'Skill {name} 不存在')

# 3. skill 详情（L2）
SKILL_DETAILS = {
    'weather': """
【Weather Skill 详情】
适用：用户问任何地点的天气
工具：调用 get_weather(city)
""",
}

# 4. agent 循环（手写）
def run_agent(user_message):
    messages = [
        SystemMessage('你是助手。' + SKILL_INDEX),
        HumanMessage(user_message),
    ]
    for _ in range(5):
        response = model.bind_tools([load_skill, *real_tools]).invoke(messages)
        if not response.tool_calls:
            return response.content
        messages.append(response)
        for tc in response.tool_calls:
            if tc.name == 'load_skill':
                detail = load_skill.invoke(tc.args)
                messages.append(ToolMessage(detail, tool_call_id=tc.id))
            else:
                result = real_tools_map[tc.name].invoke(tc.args)
                messages.append(ToolMessage(result, tool_call_id=tc.id))
```

:::

### 3.4 方式 3：RAG 化（大量 skill 时）

如果 skill 有几百上千个，**L1 索引都塞不进 prompt**——用 RAG：

```
1. skill 库存向量库（skill name + description 做嵌入）
2. 用户 query → 检索 top-K 相关 skill
3. 把 top-K 注入 L1
4. LLM 在 top-K 里选 → 调 load_skill 看 L2
5. 真要用时再调实际工具
```

**优势**：技能库可扩展到几千。
**代价**：检索引入新错误（漏召、错召）。

## 四、与 Tool 的关系

### 4.1 Skill = Tool + 知识

```
Skill = Workflow（怎么做）+ Tools（用什么工具）+ Knowledge（参考什么）
```

举例：「**Code Review**」skill：

| 组件 | 内容 |
|------|------|
| **Workflow** | 1. 读代码 2. 检查 3 类问题 3. 写反馈 |
| **Tools** | Read, Grep, Glob |
| **Knowledge** | 编码规范、最佳实践清单 |

LLM 激活 skill 后，**获得了一整套工作流**——既知道**做什么**（workflow），也知道**怎么做**（tools + knowledge）。

### 4.2 Skill 激活 = 加载 instructions

Skill 激活的本质是**把 instructions 注入 context**。等价于：

```typescript
// 伪代码
function activateSkill(name) {
  const skill = SKILLS[name];
  // 把 instructions 拼进 messages
  messages.push(new SystemMessage(skill.instructions));
  // 工具列表可能变化（加新 tool）
  availableTools = [...availableTools, ...skill.tools];
}
```

## 五、与 Prompt Caching 协同

### 5.1 哪些层能缓存

| 层 | 缓存 | 原因 |
|----|------|------|
| L1（索引）| ✅ **强缓存** | 几乎不变 |
| L2（详情）| ⚠️ 弱缓存 | 经常变（不同 skill 加载）|
| L3（执行）| ❌ 不缓存 | 每次 invoke 都不同 |

### 5.2 实战：Anthropic Prompt Cache

::: code-group

```typescript
import { ChatAnthropic } from '@langchain/anthropic';
import { SystemMessage } from '@langchain/core/messages';

const model = new ChatAnthropic({ model: 'claude-sonnet-4-5' });

// 把 skill 索引（L1）放在 system prompt 开头
// Anthropic 自动缓存重复出现的 system 内容
const systemPrompt = `你是助手。\n\n${SKILL_INDEX}`;

const messages = [
  new SystemMessage(systemPrompt),  // 缓存
  ...userMessages,                  // 每次不同
];

// 多轮对话，system 不变 → 命中缓存
for (const userMsg of userMessages) {
  const response = await model.invoke(messages);
  messages.push(response, new HumanMessage(userMsg));
}
```

```python
from langchain_anthropic import ChatAnthropic
from langchain_core.messages import SystemMessage

model = ChatAnthropic(model='claude-sonnet-4-5')

# 把 skill 索引放在 system prompt 开头 → 自动缓存
system_prompt = f'你是助手。\n\n{SKILL_INDEX}'
messages = [SystemMessage(system_prompt), *user_messages]

# 多轮对话，system 不变 → 命中缓存
for user_msg in user_messages:
    response = model.invoke(messages)
    messages.extend([response, HumanMessage(user_msg)])
```

:::

> **关键**：L1 放稳定的 system prompt，**Anthropic 自动缓存**。重复调用成本降 90%。

## 六、实战模式：从简单到复杂

### 6.1 模式 1：L1 + 真实工具（最简）

**适合**：10 个以下 tool

```
System: 你有以下工具：weather, search, calc
LLM: 直接调工具
```

**不**用 Skills——直接给工具。**这是默认做法**。

### 6.2 模式 2：L1 + L2（中等）

**适合**：10-50 个 tool，**按场景分组**

```
System: 你有以下 skill: weather, code, data
        调 load_skill(name) 看详情
LLM: load_skill("code") → 看到 Read/Write/Grep 工具 + 编程 workflow
LLM: 调 Read 工具
```

### 6.3 模式 3：L1 + L2 + L3 RAG（大量）

**适合**：100+ skill / 跨产品线

```
向量库: 1000 个 skill 描述
↓
用户 query → 检索 top 5
↓
L1: top 5 注入 prompt
↓
LLM: load_skill → L2
↓
执行
```

### 6.4 模式 4：分层多轮

**适合**：复杂多步任务

```
L1: skill 索引
   ↓
LLM 选 skill A
   ↓
L2: skill A 详情 + L3: skill A 的工具
   ↓
LLM 用 skill A 干活
   ↓
L4: skill A 产生新需求 → 选 skill B
   ↓
L2': skill B 详情（skill A 仍在 context）
   ↓
...
```

## 七、与 MCP 的关系

| 概念 | 解决问题 |
|------|---------|
| **MCP** | 工具**跨进程、跨语言、跨团队**（架构层）|
| **Skills** | 工具**token 爆炸、模型选错**（context 层）|

**两者正交**，可以叠加：

```
LLM
  ↓
[Skills 渐进式披露]  ← 解决 token 爆炸
  ↓ (L1 索引, L2 详情)
[本地 Tools + MCP Tools]  ← 解决跨进程
  ↓
实际执行
```

例如：
- L1 系统提示：30 个 skill 名称
- L2 skill 详情：「code-review」skill 包含 Read/Grep 工具
- L2 skill 详情：「database」skill 包含一个 **MCP 服务器**（远程数据库工具）
- L3：模型调 MCP 工具 → JSON-RPC 转发

## 八、Skills 设计最佳实践

### 8.1 L1 索引的写法

```markdown
# ✅ 好的 skill 描述（一句话 + 场景）
- weather: 查询实时天气（用户问温度/降水/空气质量时用）
- code-review: 审查代码质量（含安全/性能/可读性，给出结构化反馈）
- data-analysis: 分析 CSV/Excel 数据（生成图表和洞察）

# ❌ 不好的（太笼统）
- weather: 天气相关
- code-review: 审代码
```

**关键**：让 LLM 知道**什么场景用**。

### 8.2 L2 详情的结构

```markdown
# Skill: data-analysis

## When to use
用户问「分析这份销售数据」「生成月度报表」时激活。

## Tools
- read_file(path): 读 CSV/Excel
- run_sql(query): 跑 SQL
- generate_chart(type, data): 生成图表

## Workflow
1. 先 read_file 拿数据
2. 用 run_sql 做聚合
3. 调用 generate_chart 可视化
4. 输出 Markdown 报告

## Output format
- 关键数字
- 趋势分析
- 建议

## Constraints
- 数据文件不超过 100MB
- 最多生成 5 个图表
```

### 8.3 何时拆 skill / 何时合并

| 场景 | 做法 |
|------|------|
| 两个 skill **几乎不同时用** | 拆 |
| 两个 skill **总是一起用** | 合并 |
| 一个 skill **token > 2000** | 拆 |
| 一个 skill **没有自己的工具** | 合并到 workflow skill |

## 九、常见陷阱

- **❌ L1 索引写得太详细**：等于把 L2 放 L1，token 又爆了。
- **❌ Skill 描述不写「什么场景用」**：LLM 不知道何时激活，激活错。
- **❌ 所有 skill 永远激活**：等于没用 skills。
- **❌ 拆得太细**：100 个 skill，每个 50 token，LLM 反而选错（选择困难）。
- **❌ 拆得太粗**：一个 skill 5000 token，激活后 context 还是爆。
- **❌ 不用 RAG 处理 100+ skill**：L1 索引直接超 prompt 上限。
- **❌ 不测激活率**：上线后看 skill 激活日志，**激活错 / 不激活**都说明 L1 描述有问题。

## 速查表

| 任务 | 实现 |
|------|------|
| L1 索引 | system prompt 一句话列表（~50-200 token）|
| L2 详情 | `load_skill` 工具按需返回（~500-2000 token）|
| L3 RAG | 向量库 + top-K 检索 |
| Anthropic 实现 | SKILL.md + Skill 工具 + 自动激活 |
| 自建实现 | `load_skill` 工具 + ToolMessage 注入 |
| 缓存 L1 | 放 system prompt 开头（Anthropic prompt cache）|

## 与原生实现对比

| 概念 | node-llm 手写 | LangChain Skills |
|------|---------------|------------------|
| 工具列表 | 全量塞 prompt | L1 索引 |
| 工作流 | 人写死的 if/else | Skill 激活的 instructions |
| 选择工具 | LLM 全量看 schema | LLM 索引后按需看 |
| 跨工具工作流 | 自己串 | Skill 内的 workflow |
| Token 效率 | 差 | 极优（按需加载）|

## 小结

- **Skills 渐进式披露** = 「**菜单点餐**」式按需加载，避免 LLM context 爆炸。
- **三层架构**：L1 索引（永远）→ L2 详情（按需）→ L3 执行（按需）。
- **实现方式**：Skill 工具（Anthropic 模式）/ 动态 prompt 注入（自建）/ RAG 化（大量 skill）。
- **与 Tool 关系**：Skill = Workflow + Tools + Knowledge。
- **与 Prompt Caching 协同**：L1 放稳定 system，自动缓存，**成本降 90%**。
- **与 MCP 正交**：MCP 解决跨进程，Skills 解决 token 爆炸，**可以叠加**。
- **设计原则**：L1 一句话带场景、L2 写清工作流、拆合要平衡。

下一篇讲 RAG 进阶——混合检索、重排、查询改写、上传优化，详见 [10 - RAG 进阶与优化](/langchainjs/10-RAG进阶与优化)。
