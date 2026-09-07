# 第 3 章：数据加载 Reader 全家桶

> [上一章](/LlamaIndex/02-Document与Node数据模型)我们搞清楚了 Document 和 Node 这两个"容器"，这一章解决"容器里的货从哪来"。LlamaIndex 把所有数据入口统称为 **Reader**（也叫 Data Connector）--本地文件、PDF、Notion、Slack、数据库……只要能变成 Document 的东西，就有一个 Reader 管它。

## 本章概述

用 JS 生态类比：**Reader ≈ 各种 loader 的合家欢**。

- `SimpleDirectoryReader` ≈ Vite 的静态资源加载--本地文件一键吞，按扩展名自动分派解析器；
- LlamaHub 上的几百个 Reader ≈ webpack 那一墙的 `xxx-loader`--PDF、Word、Notion、Slack、SQL 数据库，各回各家各找各 loader；
- 所有 Reader 的输出殊途同归：`Document` 列表（上一章的容器）。

**一句话理解**：Reader 只做一件事--**把任意格式的数据源翻译成 `list[Document]`**。翻译完之后的世界（切分、索引、检索）与来源完全无关。

```text
PDF ─┐
Notion ─┤              ┌─> Document(file_a)
Slack ─┼── 各种 Reader ─┼─> Document(file_b)   ──> 后续流水线不关心来源
MySQL ─┤              └─> Document(file_c)
本地目录 ─┘
```

## 3.1 SimpleDirectoryReader：本地文件的主入口

这是你 90% 时间会用的 Reader，在 Python 核心包里自带：

### 基本用法

```python
# Python
from llama_index.core import SimpleDirectoryReader

# 读整个目录（默认不递归子目录）
documents = SimpleDirectoryReader("./data").load_data()
print(len(documents))          # 文件数 x 每文件页数
print(documents[0].metadata)   # 自带 file_name / file_type / creation_date 等
```

`SimpleDirectoryReader` 原生支持 `.pdf`、`.docx`、`.pptx`、`.md`、`.csv`、`.json`、图片等一批格式（PDF 等需要装 `llama-index-readers-file` 的依赖），纯文本类文件直接按 UTF-8 读取。

### 四个最常用的参数

```python
# Python
reader = SimpleDirectoryReader(
    input_dir="./data",         # 目录……
    input_files=None,           # ……或者直接指定文件列表（指定后覆盖 input_dir）
    required_exts=[".md"],      # 只读这些扩展名（白名单过滤）
    recursive=True,             # 递归子目录
    filename_as_id=True,        # 用文件路径做 Document id（增量更新的钥匙）
    num_files_limit=100,        # 最多读多少个文件（防止事故现场一口气吞 10 万个文件）
)
documents = reader.load_data()
```

对照表（前端同学可以脑补 `fs.readdir` + `path.extname` 过滤，但 Reader 多做了"按格式选解析器"这一步）：

| 参数 | 作用 | 类比 |
|---|---|---|
| `input_files` | 指定具体文件，优先级高于目录 | 显式 import |
| `required_exts` | 扩展名白名单 | `glob("*.md")` |
| `recursive` | 递归子目录 | `fs.readdir(dir, { recursive: true })` |
| `filename_as_id` | 文件路径作 doc id，重复加载可去重/刷新 | 用 path 当缓存 key |

### 用 file_metadata 钩子附加元数据

目录扫描时给每个文件自动打标签--这是给第 2 章的 metadata 过滤供货的最佳位置：

```python
# Python
from llama_index.core import SimpleDirectoryReader

def make_metadata(filename: str) -> dict:
    # filename 是完整路径，按目录结构抽取业务标签
    if "internal" in filename:
        return {"department": "internal", "confidential": "true"}
    return {"department": "public", "confidential": "false"}

documents = SimpleDirectoryReader(
    "./data",
    recursive=True,
    file_metadata=make_metadata,  # 每个文件的 metadata 钩子
).load_data()
```

### 懒加载：iterate 而不是 load

文件很多时，`load_data()` 会一口气全读进内存。用迭代器流式处理：

```python
# Python：生成器风格，读一个处理一个
for doc in SimpleDirectoryReader("./data").iter_data():
    print(doc.metadata["file_name"], len(doc.text))
```

## 3.2 LlamaHub：几百个 Reader 的应用市场

本地文件之外的数据源，LlamaIndex 官方集中放在 **LlamaHub**（llamahub.ai）--一个类似 npm registry 的集成市场，Python 端有**数百个** Reader 集成。安装模式统一为 `llama-index-readers-<名字>`：

```bash
pip install llama-index-readers-notion    # Notion
pip install llama-index-readers-slack     # Slack
pip install llama-index-readers-database  # SQL 数据库
```

```python
# Python：Notion reader 示例
from llama_index.readers.notion import NotionPageReader

reader = NotionPageReader(integration_token="ntn_xxx")
documents = reader.load_data(page_ids=["<page id>"])

# Slack reader 示例
from llama_index.readers.slack import SlackReader
docs = SlackReader(slack_token="xoxb-xxx").load_data(
    channel_ids=["C123456"], reverse_chronological=True
)

# 数据库 reader 示例：SQL 查询结果直接变 Document
from llama_index.readers.database import DatabaseReader
docs = DatabaseReader(uri="postgresql://user:pw@localhost/db").load_data(
    query="SELECT id, content FROM articles WHERE status = 'published'"
)
```

再感受一下这个生态的覆盖面：Confluence、Jira、GitHub、Google Drive、YouTube 字幕、Reddit、Airtable、MongoDB、Elasticsearch、SharePoint、微信读书导出……基本上"数据在哪，reader 就在哪"。和 LangChain 的 Document Loader 生态相比，LlamaHub 在"企业数据源"这个方向上数量只多不少。

## 3.3 TS 端：Reader 生态的现实

> ⚠️ **仅 Python 支持（生态差异）**：LlamaHub 数百个 Reader 集成**只有 Python 能用**。TS 端的 `@llamaindex/readers` 只提供少量 reader（如 web 目录读取等轻量实现），没有 Notion / Slack / 数据库 / 企业软件这一整层。TS 项目的替代方案有三条路：
>
> 1. **本地文件自己读**：`fs.readFile` + `new Document({ text, metadata })`--最常用，完全够用（上一章和第 1 章的示例就是这么写的）；
> 2. **REST API 自己调**：Notion / Slack / Confluence 都有官方 HTTP API 和官方 JS SDK（`@notionhq/client`、`@slack/web-api`），取回数据后手动拼 `Document`。这其实就是"自己写一个 reader"，只不过用你熟悉的工具；
> 3. **复杂文档走解析服务**：PDF 表格、扫描件这类难啃的格式，用 LlamaParse 云服务（第 18 章）或开源解析库先拿纯文本。

```typescript
// TypeScript：替代方案 1 -- 手动读本地目录（模拟 SimpleDirectoryReader 的常见配置）
import fs from "node:fs/promises";
import path from "node:path";
import { Document } from "llamaindex";

async function loadMarkdownDocs(dir: string): Promise<Document[]> {
  // 递归 + 扩展名过滤，都要自己写
  const entries = await fs.readdir(dir, { recursive: true, withFileTypes: true });
  const files = entries
    .filter((e) => e.isFile() && e.name.endsWith(".md"))
    .map((e) => path.join(e.parentPath ?? e.path, e.name));

  return Promise.all(
    files.map(async (file) => {
      const text = await fs.readFile(file, "utf-8");
      return new Document({
        text,
        id_: file, // filename as id：路径做文档 id，方便增量去重
        metadata: {
          // filename as metadata：手动补上 Python 端自动附带的字段
          file_name: path.basename(file),
          file_path: file,
          extension: path.extname(file),
        },
      });
    }),
  );
}
```

```typescript
// TypeScript：替代方案 2 -- 用官方 SDK 自己调 Notion API
import { Client } from "@notionhq/client"; // npm i @notionhq/client
import { Document } from "llamaindex";

const notion = new Client({ auth: process.env.NOTION_TOKEN });

async function loadNotionPage(pageId: string): Promise<Document> {
  const blocks = await notion.blocks.children.list({
    block_id: pageId,
    page_size: 100,
  });
  const text = blocks.results
    .map((b: any) => b?.[b.type]?.rich_text?.map((r: any) => r.plain_text).join("") ?? "")
    .filter(Boolean)
    .join("\n");
  return new Document({
    text,
    metadata: { source: "notion", page_id: pageId },
  });
}
```

可以看到 TS 端的哲学变化：**LlamaIndex 只负责"容器之后的 world"，装货这一步交还给你和官方 SDK**。对于本来就熟悉这些 SDK 的前端团队，未必是坏事--只是要多写几十行胶水代码。

## 3.4 Reader 的输出验证：永远先 print 一遍

无论哪种 Reader，接上之后第一件事都是检查输出--中文场景下尤其重要（编码、乱码、空文档高发）：

```python
# Python：Reader 体检三板斧
docs = SimpleDirectoryReader("./data").load_data()
print(len(docs))                          # 1. 数量对不对
print(docs[0].metadata)                   # 2. metadata 全不全
print(docs[0].get_content()[:200])        # 3. 内容是不是人话（乱码/漏页/页眉噪音）
```

```typescript
// TypeScript
const docs = await loadMarkdownDocs("./data");
console.log(docs.length);
console.log(docs[0].metadata);
console.log(docs[0].text.slice(0, 200));
```

类比前端开发中"接口返回先 `console.log` 再写渲染逻辑"--RAG 的效果上限在摄入阶段就已经决定了，垃圾进垃圾出，后面调检索参数救不回来。

## 常见陷阱与最佳实践

1. **PDF 解析质量是最大隐形坑**。双栏论文被读成左右串行、表格碎成渣、扫描件直接空文本。严肃场景用 LlamaParse 或 LiteParse（第 18 章），别赌 `SimpleDirectoryReader` 的默认 PDF 解析。
2. **中文编码**。Python 端 `SimpleDirectoryReader` 默认 UTF-8，遇到 GBK 老文件会乱码，构造时传 `encoding="gbk"`；TS 端 `fs.readFile` 传 `"utf-8"` 之外同样要自己转码（`iconv-lite`）。
3. **`recursive=False` 是默认值**。以为读了子目录其实只读了顶层，数据悄悄少了一半--这是"RAG 答不上来"类 bug 的头号嫌疑人。
4. **Reader 自带 metadata 会污染向量**。`file_name` / `creation_date` / `last_modified_date` 全会进 embedding 文本，配合第 2 章的 `excluded_embed_metadata_keys` 成批排除（官方示例的标准操作）。
5. **大目录一定要 `num_files_limit` 或懒加载**。误指到 `node_modules` 级别的目录时，`load_data()` 会试图把上万文件全读进内存。
6. **TS 端别死等不存在的 reader**。查一下 `@llamaindex/readers` 的当前导出列表，没有就直接走 `fs`/官方 SDK + `new Document` 路线，不要在 npm 上找第三方"llamaindex-xxx-reader"硬凑，多数是过时社区包。
7. **Notion/Slack 这类 reader 的 token 权限要最小化**。集成 token 能读多少页面，你的 RAG 就能泄多少--按 workspace/频道粒度收窄授权。

## 速查表

| 需求 | Python | TS |
|---|---|---|
| 读本地目录 | `SimpleDirectoryReader("./data").load_data()` | 自己 `fs.readdir` + `new Document` |
| 指定文件列表 | `SimpleDirectoryReader(input_files=[...])` | 手动遍历 `fs.readFile` |
| 扩展名过滤 | `required_exts=[".md"]` | `e.name.endsWith(".md")` |
| 递归子目录 | `recursive=True` | `fs.readdir(dir, { recursive: true })` |
| 路径作 id | `filename_as_id=True` | `new Document({ id_: file })` |
| 附加元数据 | `file_metadata=回调` | 构造 Document 时手动塞 |
| 懒加载 | `.iter_data()` 生成器 | 逐文件 `await`（天然异步流） |
| Notion/Slack/数据库 | LlamaHub 数百个 reader | 官方 SDK + `new Document` |
| 复杂 PDF | `llama-index-readers-file` / LlamaParse | LlamaParse REST API（第 18 章） |

## 小结

- Reader 的唯一职责：把任意数据源翻译成 `Document` 列表，之后的世界与来源无关；
- Python 端 `SimpleDirectoryReader` 覆盖本地文件四大常用姿势（`input_files` / `required_exts` / `recursive` / `filename_as_id` + `file_metadata`），LlamaHub 再补上数百种云端与企业数据源；
- TS 端没有这层生态，替代方案是 `fs` + `new Document` 或官方 SDK 手动装货--多写胶水代码，但可控；
- 接任何 Reader 后的第一件事：把数量、metadata、正文各 print 一遍再往下走。

货装进容器了，但一篇 10 万字的年报不能整个塞给 embedding 模型--[下一章：文本切分 NodeParser 与 Transformations](/LlamaIndex/04-文本切分NodeParser与Transformations)，讲怎么把 Document 拆成大小合适、语义完整的 Node。
