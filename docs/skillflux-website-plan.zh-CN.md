# SkillFlux 网站改版计划与开发交接书（第二版 v2）

2026-12-14 · 第二版（v2） · 基于 Skillflux_Cloudflare `4996f92` · 供产品、设计、前端、SEO 与数据生产方共同使用

> **v2 升级摘要**：在保留第一版全部合规边界、Cloudflare 免费档 / 月度预算 ≤ 5 美元约束与 v1 数据契约的基础上，系统补强 **Training-Data-First（训练数据友好）**、**顶级 SEO + AI 双通道发现** 与 **Mock → Real 零改造一键替换方案**，确保网站既是人类研究者直观核验 Skill 运行过程的窗口，也是训练数据团队与 AI Agent 可直接消费、校验和引用的开放数据集门户。

## 1. 项目目标与边界

SkillFlux 聚合提供 Agent Skill 的网站，并发布站主自行生产的 Skill 运行数据。用户可以找到原始来源，看懂一次任务怎么完成、哪里失败、结果有没有经过验证，再决定是否下载数据用于研究、评估或训练。

**核心双路径体验**：
1. **运行与训练数据路径**：首页 → 精选实测预览 / 运行探索（`/explorer/`）→ 单次轨迹详情（`/traces/<trace_id>/`）→ 数据集详情与 Data Card（`/datasets/<slug>/<version>/`）→ 下载 JSONL + SHA-256 校验 / Croissant 1.0 / 一键复制加载代码。
2. **来源目录路径**：首页 → 来源目录（`/directory/`）→ 来源详情（`/resource/<slug>/`）→ 访问原站或直达 `/explorer/?source=<source_id>` 查看关联实测。即使来源没有运行数据，目录也能独立使用。

### 已确定的约束

- 沿用当前 Astro 静态站点与 Cloudflare Workers + Static Assets 部署。网站月度云服务总预算不超过 5 美元，默认严守免费档。站主已有模型与数据生产环境。
- 聚合对象以网站和来源为单位。Skill 名称、版本和链接用来说明运行对象。站内不托管 Skill 安装包，不提供安装、在线运行或交易入口。
- 运行、采集、评分、原始包保管在站外完成。网站开发不包含自研 Agent、改造 Pi 或重写 TrajSeal。数据接入不依赖最终选择哪种 Agent。
- 只发布明确获准公开的衍生数据。禁止把私有仓库、原始会话包、完整工作区、未经审核的日志或凭据放进网站仓库、构建缓存或公开资源。
- **严禁演示数据冒充生产数据**：所有夹具/演示数据必须显式标记 `data_mode: "demo"`，并在 UI 提示条、`/data/v1/release.json`、`croissant.json` 中清晰声明。

### 默认架构选择

保留英文根站（`/`）和中文站（`/zh/`）。主导航收敛为 5 个入口（首页、运行探索、数据集、来源目录、方法说明），其余既有页面全部保留访问路径并纳入页脚/次级入口。采用批次发布、静态文件下载与浏览器端筛选。暂缓登录、收费、实时看板、用户上传、在线推理、数据库及常驻后端。新数据的许可、发布时间和对外下载范围由站主逐版确认。

## 2. 信息架构与现有页面迁移

以下路径以英文站为例，中文页面统一加 `/zh` 前缀；机器文件与 `/data/` 下载产物共用一份。

| 入口 | 路径 | 页面任务与主要动作 |
|---|---|---|
| 首页 Overview | `/` | 看清站点用途、核心统计、精选实测预览，进入运行探索或来源目录 |
| 运行探索 Explorer | `/explorer/` | 多维度筛选、排序、分页浏览单次轨迹；URL 状态完整可分享 |
| 单次轨迹 Trace | `/traces/<trace_id>/` | 直答做了什么/结果如何/证据在哪；6 区块展示执行时间线、验证与血缘 |
| 数据集门户 Datasets | `/data/` | 区分运行轨迹数据集（按用途分组）、评测结果与历史静态体检数据 |
| 数据集版本页 | `/datasets/<slug>/` | 展示最新版本、历史版本与变更说明 |
| 固定版本 Data Card | `/datasets/<slug>/<version>/` | Datasheet / Data Card、样本预览、加载代码、引用、SHA-256 与 Croissant |
| 来源目录 Directory | `/directory/` | 默认展示有效网站；可切换「其他来源」；支持「有运行数据」筛选 |
| 来源详情 Resource | `/resource/<slug>/` | 查看来源介绍、原站链接、外链安全校验及关联实测直达链接 |
| 方法说明 Methodology | `/methodology/` & `/methodology/v1/` | 理解运行状态、统计口径、校验与签名、缺失/截断与双轨许可 |

**保留既有链接与路由回归防护**：
- 仓库已有 `/runs/` 与 `/runs/<runId>/`，继续承载历史运行批次与报告；`/skills/`、`/skills/<id>/` 继续作为历史静态体检与对照实测报告保留（静态体检分数单列，绝不混入运行成功率）。
- `/benchmarks/`、`/best/`、`/compare/`、`/alternatives/`、`/insights/`、`/guides/`、`/scenarios/`、`/for-ai/` 等有效页面保留完整访问路径，移入页脚或次级导航。
- 构建时通过 `seo-build.ts` 与测试套件核验旧路由清单、301 重定向与 410 Gone 规则，禁止旧链接一律跳首页。

## 3. Training-Data-First 能力规范（v2 新增）

为使训练数据团队（Pretraining / SFT / RL / Eval）和研究者能直接信任并消费 SkillFlux 运行数据，每个数据集版本页与 `/data/v1/` 接口必须原生提供以下能力：

### 3.1 MLCommons Croissant 1.0 元数据
- 每个固定数据集版本生成合法的 `/data/v1/datasets/<slug>/<version>/croissant.json`（JSON-LD，`@context` 使用 `https://mlcommons.org/croissant/1.0` 规范字段）。
- 包含 `sc:Dataset`、`name`、`description`、`license`、`version`、`datePublished`、`citeAs`、`distribution`（`cr:FileObject` + `sha256` + `encodingFormat` + `contentSize`）以及 `recordSet` 字段结构定义（`sample_id`, `trace_id`, `task`, `skill`, `arm`, `execution`, `verification` 等）。
- 数据集版本页（`/datasets/<slug>/<version>/`）的 HTML `<head>` 与正文均显式链接 `croissant.json`。

### 3.2 标准化 Datasheet / Data Card
`/datasets/<slug>/<version>/` 必须包含完整 Data Card 区块：
- **采集范围与构成**：任务来源、时间范围（`temporal_coverage`）、模型分布与 Agent 分布、去重口径（`dedup_policy`）、筛选规则（`filter_rules`）、缺失率与截断情况。
- **许可与允许用途矩阵（`allowed_uses`）**：逐项列明研究、评测、预训练、微调、再分发、商业使用的允许状态与附注。
- **已知偏差与边界**：`known_biases`、`intended_uses`、`out_of_scope_uses`。
- **样本到轨迹血缘（`sample_id ↔ trace_id`）**：提供内联脱敏样本预览、所属 `sample_id` 与来源 `trace_id` 双向跳转链接，以及 `/data/v1/datasets/<slug>/<version>/members.jsonl`。

### 3.3 一键加载代码与学术引用
- **一键复制加载代码**（Tab 切换 + 复制按钮）：
  - Python (`json` / `urllib` 流式读取 JSONL)
  - Hugging Face `datasets` (`load_dataset("json", data_files=...)`)
  - DuckDB (`SELECT * FROM read_json_auto(...)`)
  - `curl` + `sha256sum` 校验下载命令
- **学术引用**：提供一键复制的 BibTeX、纯文本引用格式以及仓库根目录 `CITATION.cff` 链接。

## 4. 顶级 SEO + AI 双通道架构（v2 强化）

### 4.1 结构化数据（Schema.org JSON-LD）
- `/data/`：输出 `DataCatalog` + `Dataset`（含 `hasPart`、`license`、`distribution`）+ `BreadcrumbList`。
- `/datasets/<slug>/<version>/`：输出完整 `Dataset`（必含 `license`、`distribution`、`version`、`dateModified`）+ `BreadcrumbList`。
- `/traces/<trace_id>/`：输出 `TechArticle`（含 `datePublished`、`dateModified`、`isBasedOn`）+ `BreadcrumbList`。
- `seo-build.ts` 构建门禁强制校验上述 JSON-LD 存在性与日期合法性，缺失或格式错误直接阻塞构建。

### 4.2 AI 原生 Markdown 替代通道
- 新增 `/traces/<trace_id>.md` 与 `/datasets/<slug>/<version>.md` 端点（纯 `text/markdown; charset=utf-8`）。
- 对应 HTML 页面在 `<head>` 挂载 `<link rel="alternate" type="text/markdown" href="...">`。
- 同步更新 `/data/index.json`、`/llms.txt`、`/llms-full.txt`、`/AGENTS.md`，将 `/data/v1/`、Croissant 1.0 入口、统计口径与引用规则纳入 AI 阅读顺序。

### 4.3 抓取预算保护与分片站点地图
- Edge Worker (`web/edge/worker.ts`) 与 `indexing-policy.ts` 将 `/explorer/` 和 `/zh/explorer/` 含筛选/排序/分页参数的 URL 判定为 `isFacetedUrl`，返回 `X-Robots-Tag: noindex, follow` 并使用 `HTMLRewriter` 将 `canonical` 重写为无参规范页（`/explorer/` 或 `/zh/explorer/`），同时保留跟踪参数或无参访问的可索引性。
- 完整保留 `.cn` → `/zh/`、强制 HTTPS、`www` 规范化、301 历史重定向、410 Gone 与真实 404（含不存在轨迹访问 `/traces/<missing>/` 返回真 404 + `noindex, follow`）。
- `sitemap-data.xml` 纳入 `/explorer/`、`/traces/<trace_id>/`、`/datasets/`、`/datasets/<slug>/`、`/datasets/<slug>/<version>/`，并与 `hreflang` 互链检查、`title` 唯一性检查、内部断链检查联动。

## 5. 页面与交互要求

### 5.1 首页（`/` 与 `/zh/`）
- 首屏文案：**看一次 Skill 是怎么完成任务的。** / **See how agent skills perform on real runs.**
- 双 CTA：主按钮「探索运行数据」（`/explorer/`），次按钮「浏览 Skill 网站」（`/directory/`）。当公开运行数为 0 时，主按钮自动切换为「浏览 Skill 网站」。
- `data_mode === "demo"` 时展示清晰但不刺眼的演示数据提示条，注明当前为夹具演示包，可一键替换为真实生产发布包。
- 4 项数据概览卡片（由同一发布清单驱动）：有效来源网站数、公开运行数、已验证通过数、可下载数据集数，每项可跳转对应页面。
- **精选实测预览卡片**：优先选取 `verification.verdict === "pass"` 且含多轮纠错过程的代表性轨迹，展示任务、模型、Agent、关键动作、反馈、验证结论与「查看完整记录」。0 轨迹时展示「首批运行数据整理中」与方法论链接。
- 保留最近发布的数据集卡片、来源推荐、分类/对比/指南与机器入口区块。

### 5.2 运行探索（`/explorer/` 与 `/zh/explorer/`）
- 桌面端紧凑表格、移动端分层卡片。
- 搜索：任务标题、Skill、运行 ID (`trace_id`)。
- 首层筛选：Skill、任务类别、模型、Agent、验证结果；展开更多筛选：来源、数据集版本、执行状态、采集完整度、对照组、是否存在已确认纠错。**无对应数据的选项自动隐藏**。
- 默认最近发布优先，每页 25 条；耗时与 Token 支持排序（未知值 `null` 永远置后）。
- URL 完整双向同步筛选、排序和页码；参数无效时界面给出清晰提示并忽略无效项；筛选条件变更自动回到第 1 页；支持刷新、分享链接、浏览器前进/后退恢复。
- 明确区分「执行状态 (`execution`)」与「验证结论 (`verification.verdict`)」；仅在 `task.id` + `task.version` + `model` + `agent` + `grader` 严格一致时展示 `with` vs `without` 对照差异并注明样本数 `n`。

### 5.3 单次轨迹详情（`/traces/<trace_id>/` 与 `/zh/traces/<trace_id>/`）
- 顶部直答三问：**做了什么？/ 结果如何？/ 证据在哪里？**
- 完整 6 区块：概览、任务与输入（含合成标记与受限未公开态）、执行时间线、结果验证（验证器版本 + 逐项断言期待/实际/原因）、采集范围矩阵、来源与数据集下载（含 `skill.usage` 精确标记）。
- 执行时间线严格按 `call_id` 配对工具调用与返回（禁止按相邻行配对），保留并行顺序，显式标记未配对调用；支持折叠长输出、仅看错误、展开上下文、复制单步锚点链接。
- 严格区分**原始工具输出**与**模型实际可见反馈**：默认展示模型可见部分及截断说明；仅当 `raw_authorized === true` 时提供可展开原始片段；模型可见内容未知时绝不用原始输出替代。
- 所有日志与文本均作为纯文本转义渲染，禁止执行其中的 HTML/脚本/外部资源。
- 当 `coverage.level === "summary"`（缺失 `events`）时，自动切换为摘要视图，绝不伪造时间线。

### 5.4 来源目录（`/directory/`）与来源详情（`/resource/<slug>/`）
- 默认展示「有效网站」（`status === "active"` 且非仓库/清单），官方仓库与清单放入可切换的「其他来源」标签页；按规范化站点标识去重并保留旧 slug；过滤非活跃状态时显式显示提示。
- 支持「有运行数据」筛选、清空筛选与无结果空态；外链渲染前检查协议（仅允许 `http:` / `https:`）。
- 来源详情页通过 `source_id` 关联实测统计，点击直达 `/explorer/?source=<source_id>`；无实测时中性展示「暂未实测」，不暗示质量高低。

### 5.5 方法说明（`/methodology/` 与 `/methodology/v1/`）
- 完整解释 `execution` 与 `verification.verdict` 的分离、原始包签名 vs 衍生文件 SHA-256、统计口径与分母（`pass / (pass + fail)`）、严格对照可比性、缺失/截断/可见性区分，以及旧版 CC BY 4.0 与新版轨迹数据逐版许可机制。

## 6. v1 数据交接协议与统计口径

发布目录标准结构位于 `web/data/releases/current/`：

| 相对路径 | 内容与约束 |
|---|---|
| `release.json` | `schema_version: 1`、`release_id`、`data_mode: "demo" \| "production"`、`published_at`、`review_status`、`files[]`（path/bytes/sha256/authorized） |
| `traces.jsonl` | 一行一条轨迹摘要，按 `trace_id` 全局唯一；未知字段用 `null`（与 `0` 严格区分） |
| `events/<trace_id>.jsonl` | 可选公开事件流；`seq` 与 `source_seq` 分离；`call_id` 配对；含 `visibility` 与截断说明 |
| `datasets.json` | 数据集版本元数据、许可、`allowed_uses` 矩阵、已知偏差、撤回状态与文件清单 |
| `members/<slug>/<version>.jsonl` | `sample_id ↔ trace_id` 血缘映射；支持同轨迹多样本及跨数据集复用 |
| `downloads/<slug>/<version>/samples.jsonl` | 实际可下载公开样本集；行数、字节数、SHA-256 与 `datasets.json`/`release.json` 严格一致 |

### 枚举契约
- `arm`: `with` | `without` | `unknown`
- `skill.usage`: `available` | `read` | `injected` | `absent` | `unknown`
- `execution`: `completed` | `timeout` | `aborted` | `infra_error` | `invalid` | `unknown`
- `verification.verdict`: `pass` | `fail` | `ungraded`
- `coverage.level`: `complete` | `partial` | `summary` | `unknown`

### 统计口径（唯一真值函数输出）

| 指标 | 计算方式 |
|---|---|
| 有效来源网站数 | `status === "active"` 且类型为网站、按规范化站点标识去重的站点数 |
| 公开运行数 | 已公开唯一 `trace_id` 数（同轨迹出现在多个数据集绝不重复计数） |
| 已验证通过数 | `verification.verdict === "pass"` 的唯一 `trace_id` 数 |
| 已评分通过率 | `pass / (pass + fail)`；分母为 0 显示「暂无评分 / Not yet graded」；另列 `ungraded`、`timeout`、`infra_error` |
| 可下载数据集数 | 至少包含一个 `status !== "withdrawn"` 且有授权可下载文件版本的唯一 `slug` 数 |
| 训练样本数 | 当前 `published` 版本实际发布的唯一 `sample_id` 计数，与运行数严格分开展示 |

## 7. Mock → Real 零改造一键替换方案（v2 新增）

当站主在站外生产出真实脱敏运行数据后，**无需修改任何前端组件、路由或构建配置**，只需按以下流程替换上线：

1. **站外导出发布包**：按第 6 节目录契约输出目录（例如 `/path/to/real-release-2026-12-20/`），确认 `data_mode: "production"`、`review_status: "approved"`。
2. **一键导入（校验 + 安全扫描 + 原子替换）**：
   ```bash
   npm run release:import -- /path/to/real-release-2026-12-20 --mode production
   ```
   该命令自动执行：
   - Schema、外键（`source_id`、`trace_id`、`sample_id`）、文件存在性与 SHA-256 校验（`release:validate`）；
   - 敏感凭据/Token、私有邮箱、本机绝对路径（`/Users/`、`/home/`、`C:\`）及未授权文件扫描（`release:scan`）；
   - 通过后将临时 staging 目录原子替换到 `web/data/releases/current/` 并重新生成 `quality-report.json`。
3. **验证与静态构建**：
   ```bash
   npm run validate && npm run release:scan && npm test && npm run typecheck && npm run build
   ```
4. **Cloudflare 预算与发布检查**：构建日志自动输出总文件数、最大单文件体积、首页/探索页 HTML 体积与 `/data/v1/` 文件数，确认满足 Cloudflare Workers Static Assets 免费档限额后部署。

## 8. 自动化测试与构建门禁

- **数据与发布校验**：`npm run validate`（含 `release:validate`）校验目录、Skill、健康检查、审计与 v1 发布包全量字段、外键、SHA-256 与未授权拦截。
- **安全泄露扫描**：`npm run release:scan` 扫描发布包及构建/机器产物中的密钥、邮箱、本机路径与未授权文件。
- **单元测试**：`npm test` 覆盖 4 轨迹统计口径（2 pass / 1 fail / 1 ungraded = 66.7% 且跨数据集不重复计数）、7 种夹具场景（含 0 轨迹空态、XSS 转义、乱序并行 `call_id` 配对）、Croissant 1.0 JSON-LD、Edge Worker 参数 `noindex` + `.cn` + 真 404，以及全部旧路由回归。
- **类型与 SEO 构建门禁**：`npm run typecheck` + `npm run build` 验证 `astro check`、Worker TS、全站 JSON-LD、HREFLANG 互链、无断链、无重复标题及 `sitemap-data.xml` 完整性。
