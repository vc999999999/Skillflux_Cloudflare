# SkillFlux 网站改版交接方案｜让用户找到能教会小模型的训练数据

2026-12-15 · 面向 `Skillflux_Cloudflare-eng-h2` · 基线 `legion/eng-h2` / `43a96cf` · 交付给网站开发、设计、数据发布和验收人员

> **接手说明**　以本文件为本次网站改版依据。它取代旧《网站改版计划与开发交接书》对首页定位、分类、样本口径和发布方式的约定。本文可单独交付，接手者无需读取聊天记录、另一个工作树或 ROLO 私有仓库。文中新增路径、组件和测试均为待实现要求。

**给实施者的任务**　保留现有网站与静态分发架构，改造“搜索能力 → 选择训练包和学生模型 → 核对效果与依赖 → 复制给 Agent”的全过程。先让现有演示数据可以诚实上线，再用隔离测试验证将来接入正式包的路径。交回代码变更、测试结果和双语手机截图。本次不要求部署、运行真实微调或改动 ROLO。

| 如果你负责 | 建议从这里读起 |
|---|---|
| 产品与设计 | [1 目标](#1-先对齐产品目标) · [2 现状差异](#2-对照目前实现确定修改优先级) · [4 首页](#4-首页和全站导航) · [5 搜索与目录](#5-搜索目录和来源互通) |
| 前端与交互 | [3 发布状态](#3-所有页面共用一套发布判断) · [6 版本详情](#6-固定版本页是核心交付页) · [7 复制给 Agent](#7-复制给-agent-的交互与执行边界) |
| 数据与开发 | [8 数据交接](#8-数据交接与-v2-接口) · [9 具体修改文件](#9-代码修改清单) · [10 实施顺序](#10-实施顺序和交付边界) |
| 测试与发布 | [11 验收用例与命令](#11-验收清单与运行方式) · [12 发布和回退](#12-上线撤回和最终交接) |

## 1. 先对齐产品目标

**SkillFlux 帮开发者找到能训练某项专业能力的数据，判断是否适合自己的小模型，再把一个固定版本链接交给自己的 Agent。** Agent 在用户授权的环境里准备数据、微调、保存、重新加载并自测。网站提供可核查的材料与入口，训练在站外完成。

核心方向是技能内化。教师模型借助 Skill 完成任务，从可验证的执行经验中提取学生可以独立学习的动作。训练输入和部署环境都去掉原 Skill 的正文、示例、专用脚本和隐式依赖。学生仍可使用明确列出的通用工具。验证成效时，比较同一个学生在训练前后都不加载原 Skill 时完成未见任务的表现。

| 用户的决定 | 网站要给的答案 | 对应入口 |
|---|---|---|
| 我想让模型学会什么 | 具体能力、能做与不能做的任务、真实输入输出示例 | 首页、训练数据目录 |
| 值得下载吗 | 适配的基座与修订、依赖、授权、实际成本、未见任务上的训练前后表现 | 固定版本详情页 |
| 我能信这份数据吗 | 哪些动作参与学习、如何验对、从哪次运行加工而来、哪些证据不公开 | 样本预览、执行详情、方法说明 |
| 下一步怎么用 | 带版本和配置的 Agent 指令、训练包、校验、训练与公开自测方法 | 复制给 Agent、下载、机器清单 |
| 我只是想找 Skill 网站 | 目录分类、来源介绍、原站和关联实测 | 来源黄页、来源详情 |

### 1.1 本次必须交付的两种状态

| 当前数据条件 | 首页与目录 | 可以执行的操作 |
|---|---|---|
| 只有现有演示数据，正式训练包为零 | 说明正在准备的能力，主推来源黄页，展示独立的 Excel 演示。正式计数为零 | 浏览网站、查看演示和方法。演示下载仅作格式参考 |
| 以后接入经审核的正式训练包 | 让用户优先按能力找包、查看依赖和实测结果。提供固定版本链接 | 对符合条件的版本和模型显示复制、校验、下载与自测入口 |

**验收需要同时覆盖这两种状态。** 当前仓库可以先交付零正式包的完整网站。正式包页面用隔离测试数据验收，实际数据准备好后由发布方导入。测试数据不得被部署为正式训练包。

### 1.2 保留与范围

- 保留 Astro 静态构建、Cloudflare 分发、品牌与基础视觉组件、双语、来源目录、来源详情、运行时间线、历史评测、固定版本下载、Markdown、SHA-256、Croissant 和原有对外链接。
- 调整导航、首屏、搜索、数据集详情与机器说明。新增训练包元数据读取、展示、校验与发布状态。保留旧轨迹入口和历史归档，避免改变已发布文件的含义。
- 网站与数据分发的云支出目标每月 0 美元，上限 5 美元。外部大文件只引用获准公开的固定版本。开发站内训练、推理、账号、上传、付费队列、模型托管和 Skill 安装功能均不在本次范围。
- ROLO 负责站外采集与验证。数据和训练方负责去依赖、训练标签、运行配置、真实评测和发布审核。网站不推断缺失字段、不替生产方生成运行记录或效果数字。

## 2. 对照目前实现确定修改优先级

下表记录本地基线，便于接手者复查。数值仅用于复现旧版，禁止写成新页面常量。

| 优先级 | 当前行为 | 改完后用户应看到的变化 |
|---|---|---|
| P0 | 首页标题“看一次 Skill 是怎么完成任务的”，主按钮去运行探索 | 标题说明小模型要学的能力。按钮随正式包可用性变化 |
| P0 | 首页 `xlsx` 进入 `/zh/directory/?q=xlsx`，见到报告和 0 个匹配来源 | 进入能力搜索结果，分别列训练包、运行示例和来源。无正式包也能继续浏览 |
| P0 | `demo` 页面仍显示 6 次公开运行、7 条训练样本、2 个可下载数据集、60% 通过率 | 正式指标与演示分开。首页不把演示当成实测、训练规模或收益 |
| P0 | 两个当前版本共 7 行，全部标为 `demo`，其中 2 行来自验证失败的运行。7 行均无结构化工具调用 | 保留历史示例。正式训练数据通过独立 v2 清单交付，具备可核验的学习动作 |
| P0 | 版本页主打复制 Python 等加载代码，机器入口把轨迹目录称为 `Training-ready` | 先讲适用条件、独立评测与使用方式。网页与 Agent 读取相同的发布资格 |
| P0 | 390 × 844 视口中首个数据集详情入口距页面顶部约 2,451 像素，版本页下载入口约 4,202 像素 | 主操作在首屏，正式能力卡提前，长表格和技术细节后置。按真实视口复测 |
| P1 | 运行对照主要比较教师有无 Skill，方法页侧重 Skill 测试 | 教师对照放在数据来源下，训练前后的小模型对照单列，公开自测另列 |

P0 决定首版能否交接。P1 完善来源关联与解释深度。P0 仍须准确标注所有已有页面和机器文件中的演示、依赖、授权与效果状态。

## 3. 所有页面共用一套发布判断

先在构建阶段生成一份经过验证的公开目录。网站、搜索、机器文件和统计读取同一份结果。不能让列表、详情页与 Agent 各自猜测一份数据能否训练。

### 3.1 先看版本，再看具体模型配置

| 记录或配置 | 公开呈现 | 可用操作 |
|---|---|---|
| v1 合成记录或 `data_mode=demo` | 单独的“格式演示”区，明显标注“合成示例，不能据此判断模型效果” | 查看样例、查看示例文件。无正式训练推荐和复制训练指令 |
| `candidate` 或内部测试夹具 | 只进入隔离预览与测试 | 不进入线上静态目录、索引、地图、下载和机器清单 |
| v1 获准公开的历史记录 | “历史运行记录”，保留版本、追溯与原用途 | 按原有授权下载，不自动获得 v2 资格 |
| v2 生产版，`load_verified` | “已验证加载”，说明训练结果未实测 | 允许查看报告与获准的研究数据。不能生成可执行微调指令 |
| v2 生产版，`train_verified` | “已跑通微调”，说明未证实独立迁移，或展示实际退步 | 允许复现训练和下载。复制文案说明仅用于复现，不承诺收益 |
| v2 生产版，`transfer_verified` | “已验证迁移”，列明具体学生修订、任务范围和证据 | 只有具备无原 Skill 复核且通过迁移检验的配置可以进入首页推荐 |
| `superseded` | 历史页提示新版，保留明确版本 | 授权有效时允许按旧版复现，先提示旧版状态。禁止静默换版本 |
| `withdrawn` | 原链接保留撤回说明、日期和获准披露的原因 | 隐藏下载、训练复制与预览，清除发现入口，机器目录保留撤回标记 |

**判断顺序**为撤回与授权限制、生产审核、版本状态、训练视图、具体模型证据。前面的限制优先。缺少审核、签名、完整性证明或实际授权时阻止正式导入。过期或不可确认的发布状态不得用于自动训练。不能从 `published`、`fine_tuning.allowed`、某次产物 `pass` 或“存在下载文件”直接得出训练就绪。

本次首发训练包采用 `view=skill_distilled`、`requires_original_skill=false`。依赖原 Skill 的历史执行、路由示范和带专用脚本的实验分开呈现。即使把原文从消息中删掉，操作仍依赖 `scripts/recalc.py` 这类私有资产时，也不能贴“无需原 Skill”。

### 3.2 明确首页计数与空状态

- **可复现训练包数**按当前获批的正式 `published` 版本统计，同一 `slug` 至多选一个当前版本。至少一个配置实际跑通训练并重新加载，满足上面的 B 路线依赖与授权条件。历史版、演示和仅加载验证的记录不计。
- **已验证迁移的能力**按至少有一个合格配置通过迁移检验的 `capability_id` 去重。**已测模型配置**按基座、修订、模板和配置摘要去重。页面须写清各数字的范围。
- **训练样本与有效监督 token**优先放在固定版本页。样本只统计 `train` 分区的唯一合格 `sample_id`，验证、预览、拒收和镜像不计。有效监督 token 由该配置最终训练批次中参与损失的位置统计。无法跨包去重时不显示全站样本总数，不跨分词器累加 token。
- **来源网站**沿用有效网站去重数，与仓库、清单及待核实条目分开。**执行通过率**只在所属批次或演示区域展示，注明已评分分母和未评分数。教师执行通过率不能出现在“学生训练提升”栏。
- 目录有效且为空时显示“暂未发布正式训练包”。有可复现包但无迁移证据时，展示“可复现训练”列表，不设“效果推荐”。目录损坏、读取失败或审核失败时构建报错，保留上个可用版本。未知费用、显存或效果显示“未实测”及原因，不能填 0。

## 4. 首页和全站导航

### 4.1 统一入口

| 导航项 | 英文 | 中文路径 | 说明 |
|---|---|---|---|
| 首页 | Home | `/zh/` | 讲清能力和使用方式 |
| 训练数据 | Training data | `/zh/data/` | 按能力浏览，兼容历史数据入口 |
| 运行证据 | Run evidence | `/zh/explorer/` | 看任务、工具、反馈与验证 |
| Skill 网站 | Skill directory | `/zh/directory/` | 搜索来源、访问原站 |
| 方法说明 | Methodology | `/zh/methodology/` | 学习标签、评价依据、许可和局限 |

英文 HTML 使用根路径，中文使用 `/zh/`。机器文件沿用统一无语言前缀的地址。桌面导航与手机菜单顺序一致，详情页正确高亮。页眉右侧按钮随首页主动作切换。保留全站搜索快捷键、语言切换、面包屑和可见键盘焦点。

### 4.2 首屏文案可以直接使用

| 位置 | 中文 | English |
|---|---|---|
| 主标题 | 让你的小模型学会专业技能 | Teach your small model a practical skill |
| 有可复现包时 | 从真实任务中学习工具使用和纠错方法。先看适用模型、运行依赖和训练结果，再把数据包交给你的 Agent。 | Explore verified examples of tool use and error recovery. Check model support, dependencies and results before sharing a dataset with your agent. |
| 仅演示时 | 我们正在准备第一批小模型训练数据。先浏览 Skill 网站，或看看一条 Excel 纠错记录如何变成训练示例。 | Our first training datasets are in preparation. Browse skill websites or explore an example of Excel error recovery. |
| 有可复现包时的操作 | 查找训练数据 · 浏览 Skill 网站 | Find training data · Browse skill websites |
| 仅演示时的操作 | 浏览 Skill 网站 · 查看 Excel 演示 | Browse skill websites · View the Excel demo |
| 搜索框 | 想让模型学会什么？试试 Excel、公式检查或错误修复 | What should your model learn? Try Excel, formula checks or error recovery |

仅演示时，如果页面还没有展示“哪些动作可学”，副标题末句改为“或查看 Excel 纠错过程演示”。示例链接从已批准演示集合解析，当前可定位到 `/zh/traces/demo-trace-001/`。样例缺失时改为“了解验证方法”。不允许留下失效按钮。公开页面不出现导入命令、夹具覆盖率、内部字段调试提示或“拿到数据后替换”等开发说明。

### 4.3 页面模块自上而下

1. **首屏**。单个主标题、一句价值说明、一个主操作和一个次操作。搜索框与快捷词直接在下方。仅在有实数时显示少量与决策相关的指标。避免大面积空统计与轮播。
2. **第一组内容**。已有正式包时展示至多三张能力卡。优先显示已验证迁移的包，其余标注“已跑通微调”。尚无正式包时换为来源精选与一张“Excel 纠错演示”，标出演示数据和可学习动作，不生成虚构的正式能力卡。
3. **怎么使用**。按“选能力和模型 → 检查证据与条件 → 交给 Agent 在自己的环境跑”解释，标注需要可训练基座、执行权限与算力。无执行能力的聊天工具只能帮助理解和制定计划。
4. **一条证据**。挑一条允许公开的轨迹，显示任务、问题、修复动作和独立核验。点击进入详情。演示区域使用“合成示例”标签，同屏避免“真实实测”描述。
5. **黄页和内容**。保留来源分类、编辑精选、来源对比和高质量指南。静态体检、历史批次、旧版下载与引用说明移至下半页或页脚，旧链接继续可达。

### 4.4 手机与可访问性

在 390 × 844 视口默认缩放下，首屏完整露出主按钮与第二入口。首页第一张可用能力卡的详情链接或演示入口应在前两屏内。固定版本页首屏可见名称、版本、依赖、证据状态及可用的主要操作。长版本号、路径和校验值可换行，代码块内部滚动，整页无水平溢出。操作按钮至少 44 像素高。状态同时使用文字和图形，不能只靠红绿颜色。复制反馈可被读屏软件读出，键盘可关闭弹层并返回触发按钮。

## 5. 搜索、目录和来源互通

### 5.1 先按能力找，再筛数据类型

首批优先展示 Excel 公式检查与修复。PDF 提取、文档处理、浏览器操作等可以作为词表预留，只有存在真实可用内容才建立对应页面。`SFT`、`LoRA`、工具调用、错误恢复、技能内化分别表示训练方式或数据特征，不用来替代具体任务标题。尚未发布的偏好数据与强化学习环境不列为可用产品。

**目标路径**为 `/zh/` → `/zh/data/?q=xlsx` → 对应固定版本 → 选择学生配置 → 查看证据或复制给 Agent。现有 `/zh/directory/?q=xlsx` 仍保留来源搜索语义。

- 首页搜索提交到同语言 `/data/`。快捷词、回车与全局搜索复用词表，兼容 `Excel`、`xlsx`、`电子表格`、`公式` 及相应英文。按相关性匹配，先列匹配的训练包，再列获准公开的运行证据、Skill 报告和来源。演示另分组，标题写“演示”。
- 目录采用 `q`、`capability`、`task`、`model`、`skill`、`method`、`license`、`evidence`、`language`、`version` 参数。`skill=independent` 表示无需原 Skill，`skill=required` 表示依赖原 Skill。筛选值来自已审核的实际目录。相同模型、证据与训练方法必须匹配同一配置，避免把甲模型的成绩分给乙模型。
- 分享、刷新、前进后退后恢复筛选。空筛选回到干净地址，非法值忽略并可重置。提供“清空筛选”和“查看所有来源”。禁止将用户输入当作 HTML 插入。
- 查询 `xlsx` 暂无正式包时，明确显示“暂时没有可用的 Excel 训练包”，给出 Excel 示例、现有电子表格报告和浏览全部来源。禁止把所有网站 0 命中当成所有类型 0 命中。
- 关闭 JavaScript 时仍能访问静态目录、全部版本和真实链接。筛选依赖脚本时保留可理解的降级说明。浏览器仅加载轻量索引和所选预览。

### 5.2 卡片、版本和关联

| 页面 | 首要内容 | 下一个动作 |
|---|---|---|
| `/data/` | 训练数据、运行示例、历史评测和静态体检分区。每张卡显示能力、任务示例、适用模型、原 Skill 依赖、证据、授权与版本 | 查看固定版本。演示卡只提供查看示例 |
| `/datasets/<slug>/` | 当前版、变更摘要、适用模型与历史版本。明确哪个版本被替代或撤回 | 进入指定版本，复制时始终锁定版本 |
| `/directory/` | 保留网站、仓库与清单分组。原有“有运行数据”与“有训练包”各自独立 | 进入来源详情或相关能力 |
| `/resource/<slug>/`、`/skills/<id>/` | 来源、适用场景、原站、修订与获准的实测关系 | 有对应数据时显示“相关训练包”“运行证据”，否则写“暂未实测”或“暂未发布训练包” |
| `/explorer/`、`/traces/<trace_id>/` | 运行筛选、时间线、产物核验、关联的公开版本 | 从运行查可用样本，再回到同一版本、配置和样本位置 |

用 `source_id`、`skill_id`、`trace_id`、`sample_id` 和 `slug@version` 的显式关系生成双向链接。一个来源允许对应多个包，一次运行也可贡献多条样本。没有公开关联时不猜，不按名称相似度伪造“来自该 Skill”。历史 `/runs/` 继续表示批次，单次执行使用 `/traces/`。

## 6. 固定版本页是核心交付页

沿用 `/datasets/<slug>/<version>/`。首屏帮助判断是否值得用，第二屏解释成效，后续给出样本、操作与审计细节。v1 旧版使用独立的历史模板或明确的历史分支。两种页面不共用“可微调”判断。

### 6.1 页面结构和字段

| 顺序 | 区块 | 最少显示内容与交互 |
|---|---|---|
| 1 | 能力概要 | 面向任务的标题、版本、适用与不适用场景、发布日期、授权摘要、训练证据状态。明确“无需原 Skill，仍需哪些通用工具” |
| 2 | 模型与操作 | 可选基础模型和固定修订、训练方法、所需硬件及实测环境、下载大小。主操作“复制给 Agent”，次操作“下载训练包”“查看训练方法”。不满足条件时显示原因和替代操作 |
| 3 | 实测效果 | 相同学生无原 Skill 的前后对照、样本数、执行预算、区间与退步案例。未实测时给出简短状态，不画零值图 |
| 4 | 数据构成 | 唯一训练样本、独立模板、该配置的有效监督 token、自然纠错数、合成来源比例、拒收原因与去重口径。折叠查看批次和缺失情况 |
| 5 | 一条可读的样本 | 用户任务、可见反馈、学习目标、仅作上下文的内容、验证依据与加工说明。可切换结构化 JSON，点击来源进入公开轨迹 |
| 6 | 怎么使用 | 兼容性预检、依赖、参数说明、环境准备、训练、保存、重新加载和公开自测。命令只展示数据方随本版验证过的示例 |
| 7 | 版本与来源 | 逐文件用途、格式、体积、SHA-256、签名、依赖许可、商业限制、证据范围、修改记录、反馈与引用。保留原有加载代码与 Croissant 入口 |

**配置切换必须整体生效。** 用 `?profile=<profile_id>` 保存选择。切换配置后更新基座、模板、证据、训练 token、费用、命令、下载清单和复制文案。没有指定配置时选审核过的默认项。链接中的配置不存在时提示重新选择，不悄悄套用其他模型。`#sample-<sample_id>` 只定位获准展示的样本，不能借此加载任意私有记录。

首发示例可以叫“Excel 公式检查与修复”。用户看到的描述可以是“学习检查合计范围、定位漏算行，并在修改后核对结果”。Qwen3-4B 与 LoRA 是试点候选。没有对应实测报告时，禁止发布为已支持型号。需要 Python、openpyxl 或 LibreOffice 时分别列出执行依赖与独立评分依赖。无原 Skill 不等于无需工具。

### 6.2 用现有 Excel 案例说明区别

现有演示 `demo-trace-001` 的时间线包含读取 `SKILL.md`、调用专用脚本、发现合计行错误、修改为 `=SUM(B2:B13)`、重新计算。对应下载行 `sample-er-001` 的助手消息只描述执行状态。这两份资料可以解释加工过程，不能直接贴上“已内化”标签。

| 展示层 | 在这个案例中展示什么 | 如何判定 |
|---|---|---|
| 教师执行记录 | 来源、可见反馈、原工具动作和最后验证。必要时只展示脱敏摘要 | 标明这是原始演示，专用脚本是依赖 |
| 面向学生的示范 | 获得授权、去除依赖并在干净环境复核过的具体动作、工具参数和反馈 | 数据方没有提供时写“暂未提供训练示范”，网页禁止自行补写 |
| 参与学习的内容 | 例如用已声明通用工具修复错误范围、复查结果。错误动作与反馈可标“仅作上下文” | 从该样本和配置的监督记录读取。没有标签时不推断 |
| 实验结论 | 换一批表格结构，学生在没有原 Skill 时自主作答 | 只有独立留出评测能支持迁移声明。示例成功不能代替实测 |

若许可限制原件公开，可显示“核验结论可查，原件未公开”。没有公开轨迹页时不生成空链接。将预置错误任务与模型自己出错后修复分开，网络重试不能算自主纠错。

### 6.3 效果区和方法页共用解释

| 对照 | 回答什么 | 展示位置 |
|---|---|---|
| 教师使用 Skill 与未使用 Skill | 这份 Skill 在采样时是否有帮助 | 运行证据与来源说明 |
| 学生训练前和训练后，双方都未加载原 Skill | 这份训练数据是否让该学生在新任务上进步 | 版本页首个效果模块 |
| 未训练学生加载原 Skill 与训练后不加载原 Skill | 用户直接使用 Skill 和微调分别能获得什么 | 有同条件数据时作为补充对照 |
| 用户本机公开自测 | 本机环境是否能重载并完成公开任务 | 使用说明与自测结果 |

- 主效果展示基座修订、训练方法、工具和预算、任务范围、评分器版本、留出模板数、有效尝试数、种子数、训练前后通过率及百分点差、置信区间、未评分量和退步类型。百分点差按训练后减训练前计算。若按模板等权汇总，标明汇总方法并另列原始计数。
- 迁移证据要绑定同版数据、配置和独立实验。数据方先隔离模板、来源和近重复项，预设检验阈值与停止条件，再开展多种子实验。当前产品基准要求至少 5 个独立留出模板、至少 3 个训练种子，收益区间下界超过预设门槛且高于零，并通过稳定性和退步检查。最低数量本身不保证有效。
- `transfer_verified` 必须有经审核的报告与结论。网站核对实验范围、阈值和版本，不从一张通过率图推断。证据不足、结果持平或退步时照实展示，保留“已跑通微调”的事实。不得将某个学生的效果推广到其他模型。
- 在方法说明中增加“数据如何筛选”“运行成功和训练有效有什么区别”“哪些内容学生会学习”“公开自测与私有留出怎么分开”。既有 `/methodology/v1/` 保留，方法变更发布新版本并让新报告链接对应版本。

## 7. 复制给 Agent 的交互与执行边界

**点击复制只把文本放入剪贴板。** 没有聊天集成也能使用，不在网站触发上传、执行或计费。使用当前语言和已选配置生成纯文本。按钮旁提供“查看将复制的内容”，复制成功提供反馈。浏览器不允许复制时显示可全选文本，支持手动复制。

### 7.1 中文模板

> 请用 SkillFlux 数据包 `{{slug}}@{{version}}`，配置 `{{profile_id}}`，目标模型 `{{base_model}}` 的 `{{revision}}` 修订。固定清单为 `{{manifest_url}}`，SHA-256 为 `{{manifest_sha256}}`。请先从 `{{catalog_url}}` 核对版本状态、可信签名、授权、依赖、可用算力与预计费用，再告诉我能否运行、预计用时和输出位置。当前证据为“{{evidence_label}}”。
>
> 先做免费预检。未经我同意，不上传数据或模型，不提交付费任务。付费前确认金额和时长上限，任一上限将到时停止，费用不明时先说明。版本撤回、校验失败、授权或模型不匹配时停止。
>
> 我授权执行后，请按配套说明校验文件、检查训练标签并评测基座，再微调、保存和重新加载适配器。训练前后都不加载原 Skill，用相同工具和公开自测题对照。列出变化、失败案例、实际费用与产物位置。请把这次自测和发布方的独立评测分开报告。

### 7.2 English template

> Use SkillFlux dataset `{{slug}}@{{version}}`, profile `{{profile_id}}`, with `{{base_model}}` at revision `{{revision}}`. The manifest is `{{manifest_url}}` and its SHA-256 is `{{manifest_sha256}}`. Check `{{catalog_url}}` for status. Verify the signature, permissions, dependencies and available hardware. The reported evidence level is “{{evidence_label}}”. Estimate cost and duration and show the output location.
>
> Start with free checks only. Ask before uploading data or models or starting paid work. Confirm cost and time limits before spending. Stop before reaching either limit. Pause on unknown cost, withdrawal, integrity failure, incompatible terms or model mismatch.
>
> Once authorized, verify the files and training labels, evaluate the base model, fine-tune, save and reload the adapter. Use the same tools and public tasks before and after training without the original Skill. Report changes, failures, cost and output paths. Keep public self-tests separate from the publisher’s independent evaluation.

### 7.3 必须处理的异常

- 占位符必须全部替换，使用可信生产域名与固定版本地址。严禁 `localhost`、临时预览域名、`latest`、私有文件路径、凭据、未转义换行或来自数据行的命令进入正式文案。页面允许查看示例文案时明确标记“不可执行示例”，不提供正式复制按钮。
- 只跑通过程的配置，在证据文案附加“仅复现流程，未证实迁移”。有退步报告则一并提示。旧版先注明已被替代以及当前版链接，复现时保持原版本。授权和可用性以 Agent 再次读取目录时为准。
- 所选配置无训练实测、清单字段不全、报告不匹配或授权缺失时，提供解释和“查看证据”“选择其他配置”等操作。不可用的按钮不能成为唯一出口。
- 训练包交付的是数据与训练方法。用户本地训练后得到模型适配器。站方未来提供现成 LoRA 权重时另列实际文件、基座修订、权重授权及加载验证，当前页面不能许诺权重下载。

## 8. 数据交接与 v2 接口

### 8.1 生产方和网站之间只传公开材料

| 交付物 | 提供方 | 网站处理 |
|---|---|---|
| 原始请求、完整输出、文件快照、私有评分器和保密题 | ROLO 受控存储 | 不进网站源码、构建目录、缓存或公开日志 |
| 已获准公开的轨迹和历史文件 | 既有 v1 管线 | 保留 `web/data/releases/current/`、`/data/v1/` 与原来的校验方式 |
| v2 清单、签名、数据说明、配置摘要、报告、预览、公开关联和撤回状态 | 数据发布方 | 建议在 `web/data/training/` 单独接收经审核的轻量材料。构建时验证，生成目录、版本页和机器文件 |
| 训练分片、依赖锁、训练程序、公开自测和完整证据文件 | 数据与训练方 | 小文件可静态托管，大文件放有版本保证的外部托管。网站只引用核验过的 URL、大小与摘要 |

建议新增 `web/data/training/registry.json` 保存版本条目和审核状态，`web/data/training/<slug>/<version>/` 存本地公开材料。测试夹具放 `web/tests/fixtures/`，通过测试参数送入构建，不能扫描该目录自动发布。初次提交提供合法空目录。缺文件、非法数据和空目录要区分，只有显式有效的空目录可以正常构建零包状态。

### 8.2 网页和 Agent 的固定地址

| 地址 | 行为 |
|---|---|
| `/data/v2/catalog.json` | 唯一公开版本目录。每个 `slug + version` 一项，提供配置摘要、状态、清单和页面入口 |
| `/data/v2/datasets/<slug>/<version>/manifest.json` | 生产方签署的固定清单原始字节。客户端先从官方目录读取状态和摘要 |
| `/data/v2/datasets/<slug>/<version>/manifest.sig` | 分离签名。按独立可信公钥验证。密钥轮换与撤销遵循发布方声明，网站不保存私钥 |
| `/datasets/<slug>/<version>/`、`/zh/datasets/<slug>/<version>/` | 同版中英文 HTML，可带 `profile` 参数 |
| `/datasets/<slug>/<version>.md` | 同版机器说明。写明状态、目标配置、依赖、许可、证据、操作边界、清单和公开报告地址 |
| `/data/index.json` | 沿用站内静态文件校验清单，纳入本站实际提供的 v2 文件。外部文件按版本清单记载，不生成虚假的站内路径 |

首次无正式包时，公开目录可返回下列结构。时间为格式示例，实际使用发布方确认的时间。

```json
{
  "schema_version": 2,
  "generated_at": "2026-12-15T00:00:00Z",
  "datasets": []
}
```

### 8.3 接口约定与字段来源

| 所在位置 | 必需信息 | 约束 |
|---|---|---|
| 内部发布登记 | `slug`、`version`、`review_status`、`status`、`manifest_sha256`、审核凭据与公开范围 | 生产须 `approved`，只导出白名单字段。每个 slug 至多一个 `published` 当前版，重名冲突令构建失败 |
| `catalog.datasets[]` | `slug`、`version`、`title`、`capabilities`、`task_types`、`languages`、`view`、`requires_original_skill`、`license`、`allowed_uses`、`data_mode`、`published_at`、`status` | `title` 含 `zh` 和 `en`，能力用稳定 ID 与双语显示名。只有正式版与获准保留的历史状态可进入目录 |
| 同一目录条目 | `profile_ids`、`profiles_summary`、`default_profile_id`、`evidence_level`、`manifest_url`、`manifest_sha256`、`page_url` | 每个配置摘要至少含 `profile_id`、`base_model`、`revision`、`method`、`evidence_level`。顶层等级取默认配置，严禁取全包最高值冒充其他配置 |
| 撤回条目 | `slug`、`version`、`status=withdrawn`、`withdrawn_at`、`reason`、`page_url`，可选 `replacement_url` | 单独的数据结构，不输出旧下载位置、训练入口或受限预览 |
| `manifest.json` 身份与用途 | `schema_version=2`、`slug`、`version`、`published_at`、`data_mode=production`、`view`、`requires_original_skill`、`required_tools`、`runtime_dependencies`、`license`、`allowed_uses` | 训练、评测、商用、再分发分开核对。站方另确认拥有分发授权。对用户的限制如实显示，不继承 v1 的宽松缺省值 |
| `manifest.json` 配置与分区 | `splits`、`profiles[]`、`default_profile_id`、`files[]`、`signing_key_id`、`signature_url`、`catalog_url`、`changelog` | 每个分区有 `paths`、`unique_samples`、`template_count`。每个配置有 ID、基座及修订、`profile_path`、`recipe_path`、`report_path`、证据等级，引用均须存在 |
| `manifest.files[]` | `path`、`url`、`role`、`media_type`、`bytes`、`sha256`、`authorized` | 授权须明确为 `true`。相对路径唯一，无越界，URL 为批准的 HTTPS 位置。摘要为对应文件字节的 64 位小写十六进制 SHA-256 |
| `reports/quality.json` | 运行、通过、可评分、拒收、合格训练样本数及按配置统计的有效监督 token | 训练、验证、预览、自测分列。不得以演示行数或 `members.jsonl` 行数填充 |
| `reports/evaluation.json` | `profile_id`、`experiment_id`、`evaluation_scope`、`dataset_id`、数据摘要、对照、主要指标、置信区间、阈值、种子、限制与结论 | 训练有效性只能引用同版独立实验。可用训练分片摘要绑定实验，避免报告与最终清单彼此包含哈希造成循环 |

`slug` 只用小写字母、数字、连字符，`version` 采用三段数字语义版本。所有版本和配置字符串先校验再拼 URL。目录可以更新状态，清单和已发布文件不可原地换内容。清单不对自己和自己的签名做文件摘要。若提供整包压缩下载，在目录 `archive` 项保存其 `url`、`bytes`、`sha256`，避免清单自引用。没有整包时按钮显示“查看文件与下载”，不得连接不存在的压缩包。

### 8.4 公开训练包最少内容

```text
<slug>/<version>/
  README.md                         使用说明、实跑命令与限制
  LICENSE                           许可、署名及再分发范围
  manifest.json                     固定版本清单
  manifest.sig                      分离签名
  dataset_card.json                 能力、来源、适用任务和双语简介
  data/train.jsonl                  真正的训练行
  data/validation.jsonl             调参验证集
  data/preview.jsonl                获准展示的训练子集，沿用原样本 ID
  labels/supervision.jsonl          按 sample_id 关联要学习的动作
  profiles/<profile_id>/profile.json
  profiles/<profile_id>/recipe.yaml
  profiles/<profile_id>/requirements.lock
  scripts/prepare.py                将消息和监督规则转成训练输入
  scripts/train.py                  微调与保存
  scripts/evaluate.py               加载与公开自测
  evaluation/tasks.jsonl            自测任务
  evaluation/inputs/                可公开的自测输入
  evaluation/graders/               隔离运行的自测验证程序
  evidence/lineage.jsonl            样本到获准来源的映射
  evidence/verification.jsonl       可披露的复核依据
  reports/quality.json              质量与统计
  reports/evaluation.json           指定配置的实测与限制
```

以上是数据方需要交给使用者的内容。网站开发交付读取与呈现能力即可，不要求在网站仓库里实现训练程序。`profile.json` 至少声明固定基座、分词器和聊天模板、上下文限制、工具协议、硬件、运行依赖，以及准备、训练和评测的程序入口、参数与输出位置。`recipe.yaml` 描述训练方法与参数。兼容性来自实测，不按模型名称相似度推断。

### 8.5 预览与完整样本的边界

训练行保留 `sample_id`、`trace_id`、`task_id`、`template_id`、`split`、`view`、`skill_type`、`fixture`、`messages`、`tools`。工具调用用 `tool_calls[].id`、`function.name`、结构化 `function.arguments`，结果用 `tool_call_id` 配对。只有调用的助手消息可以省略 `content`。生产样本必须 `fixture=false`。

下例仅用于演示前端解析，两个 JSON 对象分别属于样本文件和监督文件，不能发布成真实样本。测试时可将对象压成单行 JSONL。

```json
{
  "sample_id": "fixture-01",
  "trace_id": "fixture-trace-01",
  "task_id": "check-total",
  "template_id": "formula-range-example",
  "split": "train",
  "view": "skill_distilled",
  "skill_type": "knowledge_sop",
  "fixture": true,
  "tools": [
    {"type": "function", "function": {"name": "read", "parameters": {"type": "object", "properties": {"path": {"type": "string"}}, "required": ["path"]}}}
  ],
  "messages": [
    {"role": "user", "content": "读取 formulas.txt。明细是 B2 到 B9，哪一行漏算了？"},
    {"role": "assistant", "tool_calls": [{"id": "c1", "type": "function", "function": {"name": "read", "arguments": {"path": "formula.txt"}}}]},
    {"role": "tool", "tool_call_id": "c1", "content": "文件不存在"},
    {"role": "assistant", "tool_calls": [{"id": "c2", "type": "function", "function": {"name": "read", "arguments": {"path": "formulas.txt"}}}]},
    {"role": "tool", "tool_call_id": "c2", "content": "B10 = SUM(B2:B8)"},
    {"role": "assistant", "content": "漏算了第 9 行。合计公式应为 =SUM(B2:B9)。"}
  ]
}
```

```json
{"sample_id":"fixture-01","target_message_indices":[3,5],"target_call_ids":["c2"],"excluded_calls":[{"call_id":"c1","reason":"wrong_path"}],"terminal_supervised":true}
```

消息从 0 编号。上例的错误调用 `c1` 和两次环境反馈只作上下文，修正文件名的 `c2` 与最终正确答复参与学习。若同一消息含好坏两个调用，逐调用显示，不把整条助手消息都标为正确。训练方将非学习位置的标签置为 `-100` 并在实际批次验证，前端不得按角色或关键词猜测。

`evidence/lineage.jsonl` 按样本关联来源、转换版本、独立重放状态和 `verification_id`。若有 `trace_url` 必须是可访问的公开证据。预览独立限制条数和字节，提供对应的小份标签和证据摘要。网页禁止为预览加载整包，禁止把已截断内容伪装成完整对话。下载始终从已签署的原文件获取，不由前端读取 JSON 后再拼装。

## 9. 代码修改清单

路径以本工作树为根。下面的相对链接可直接打开现有源码。新增模块名称为建议，可按团队风格调整。修改生成器和源组件，禁止手工编辑 `web/dist/`。

### 9.1 建议先增加的模块

| 建议路径 | 职责 | 最低交付 |
|---|---|---|
| `web/src/lib/training-schema.ts` | 独立定义 v2 的目录、清单、配置、预览、报告、撤回记录与公开字段类型 | 标出必填、可空、枚举与拒收原因，导出供数据方使用的 JSON Schema 和测试样例 |
| `web/src/lib/training-catalog.ts` | 加载已批准的公开材料，校验关系、版本、分区、路径与哈希 | 返回明确的空目录或有效版本集合。导入失败时报告具体版本、字段和原因 |
| `web/src/lib/training-availability.ts` | 按第 3 节计算可见性、下载、复现、推荐、计数和不可用原因 | 页面、搜索、机器输出共用。按特定配置判断，不依赖当前 v1 的全局 `isDemo` |
| `web/src/lib/training-prompt.ts` | 由已审核字段生成第 7 节双语复制文本 | 给定同一版本、配置和语言，输出内容稳定，可单测，缺字段时拒绝复制 |
| `web/src/components/TrainingCard.astro`、`TrainingVersionPage.astro`、`TrainingExample.astro` | 复用卡片、正式版本页面与样本区，区分演示和生产 | 支持空态、历史、低证据、正式和撤回。浏览器只读公开部分 |
| `web/scripts/validate-training.ts` | 接入构建前验证，校验 v2 清单、授权、签名、配置、公开材料关联及引用 | 本地默认验证公开小文件和签名，另提供发布时核对大文件原始字节的方式。不可用时禁止对外发布 |

签名算法、可信公钥及轮换策略由发布方提供并记录。开发测试使用隔离测试密钥。没有正式签名和授权时仍可交付空目录及演示，禁止把测试密钥或跳过验证的开关带入生产。若新增直接依赖，在 Web 工作区声明并更新仓库锁文件。

### 9.2 改造已有代码

| 现有位置 | 修改任务 |
|---|---|
| [HomePage.astro](../web/src/components/HomePage.astro)、[Header.astro](../web/src/components/Header.astro)、[Footer.astro](../web/src/components/Footer.astro) | 替换双语定位、入口、首页模块顺序、空态和主操作。首页搜索表单及 JSON-LD `SearchAction` 一并改指 `/data/?q=` 的本地化地址。同步移动菜单与当前页高亮 |
| [GlobalSearch.astro](../web/src/components/GlobalSearch.astro)、[global-search.ts](../web/src/lib/global-search.ts)、[search-index.ts](../web/src/lib/search-index.ts) | 扩充 `SearchKind`、`SEARCH_KINDS`、校验白名单、两种语言的结果标签、索引和排序。当前默认截取 12 条，须先分组排序再限量，防止所有包被来源挤出。保留标题精确命中、全角归一化和内部地址检查 |
| [DatasetPage.astro](../web/src/components/DatasetPage.astro) | 增加训练目录筛选与历史分区。`legacyTopLevel` 目前仅排除 v1 等目录，须同时排除 v2，避免将清单和签名列为旧下载。更新 `title`、描述、JSON-LD 和统计 |
| [DatasetSlugPage.astro](../web/src/components/DatasetSlugPage.astro)、[DatasetVersionPage.astro](../web/src/components/DatasetVersionPage.astro) | 版本选择区分当前、已替代与撤回，历史页保留下载与引用。新包按版本类型使用新模板。禁止 v1 的 `authorized !== false` 缺省逻辑决定 v2 是否获准 |
| `web/src/pages/[...lang]/datasets/[slug]/index.astro`、`[version].astro` 与 `web/src/pages/datasets/[slug]/[version].md.ts` | 三处 `getStaticPaths()` 目前分别从 v1 取数据。合并经验证的 v1、v2 路由登记后再分发到各自模板。v2 使用独立 slug，跨格式同 slug 或相同输出路径直接报错。保证中英文与 Markdown 同步 |
| [DirectoryPage.astro](../web/src/components/DirectoryPage.astro)、[ResourceTable.astro](../web/src/components/ResourceTable.astro)、[SitePage.astro](../web/src/components/SitePage.astro)、[SkillReportPage.astro](../web/src/components/SkillReportPage.astro) | 保留原站、来源统计和来源搜索。补明确关联的训练包、实测与无关联状态。报告与来源页面不冒充训练包页 |
| [ExplorerPage.astro](../web/src/components/ExplorerPage.astro)、[TraceDetailPage.astro](../web/src/components/TraceDetailPage.astro) | 清除开发提示，保留有无 Skill 配对、缺口、截断、失败与未评分。增加公开关联及逐动作标签，区分教师实际可见内容和加工后的学生输入 |
| [MethodologyPage.astro](../web/src/components/MethodologyPage.astro)、[methodology.ts](../web/src/lib/methodology.ts)、[ForAiPage.astro](../web/src/components/ForAiPage.astro)、[AboutPage.astro](../web/src/components/AboutPage.astro) | 新增方法版本、机器使用说明、目标用户和站外训练边界。公开例题不进入私有留出结论 |
| [release-schema.ts](../web/src/lib/release-schema.ts)、[releases.ts](../web/src/lib/releases.ts) | 保留 v1 `SampleRowSchema`、原始字节、`computeReleaseStats()` 与底层去重测试。它们仍用于历史数据。新包不经过文本消息格式转换，不把 v1 的 `trainingSamples` 直接显示为正式产量 |
| [dataset.ts](../web/src/lib/dataset.ts)、`web/src/pages/data/[...file].ts`、[croissant.ts](../web/src/lib/croissant.ts) | `getDatasetFiles()` 增加 v2 静态小文件和重复路径检查，同步 `/data/index.json`。保留二进制与文本原始字节，禁止对已签名清单改缩进。Croissant、许可和下载保持同版，不套用旧版固定 CC BY 4.0 |
| [validate-data.ts](../web/scripts/validate-data.ts)、[validate-release.ts](../web/scripts/validate-release.ts)、[scan-release.ts](../web/scripts/scan-release.ts) | 现有构建前验证覆盖 v1。另接入 v2 验证、敏感内容检查和正式产物扫描。v1 的 `release:import` 保持原义，不能拿它直接导入训练包 |

### 9.3 机器发现、搜索收录和 Cloudflare

1. **统一网站介绍**。检查 [config.ts](../web/src/config.ts)、[data-discovery.ts](../web/src/lib/data-discovery.ts)、[ai-layer.ts](../web/src/lib/ai-layer.ts)、[content.ts](../web/src/lib/content.ts) 与 [discovery.ts](../web/src/lib/discovery.ts)。最终检查 `/AGENTS.md`、`/llms.txt`、`/llms-full.txt`、`/index.json`、`/data/index.json`、版本 Markdown、首页元描述及社交分享。保留来源收录不代表实测、网站不提供 Skill 安装包的边界。
2. **告诉 Agent 如何决策**。先读 `/data/v2/catalog.json`，按能力、原 Skill 依赖与准确模型修订选配置，核验版本状态、签名、许可和证据，然后读取固定清单。无正式包时说明暂无可训练数据。单独标记 v1 历史与演示，禁止把其列为训练推荐。`/index.json` 建议新增 `training_v2` 命名空间，保持既有键和来源索引稳定。
3. **收录范围**。沿用 [seo-build.ts](../web/scripts/seo-build.ts) 的 `data` 分组。保留单一 H1、准确 canonical、中英文互链、真实修改日期。可索引的正式数据集页提供与实际授权和下载一致的 Dataset JSON-LD。仅有目录和演示时，可用 CollectionPage 描述目录，原有公开静态数据另列真实 Dataset。空目录或撤回页没有合法 distribution 时按页面类型调整构建校验，不伪造下载，不移除正式数据页校验。
4. **筛选与撤回**。现有 [indexing-policy.ts](../web/src/lib/indexing-policy.ts) 只识别目录和运行探索筛选。扩充 `/data/` 的新筛选键及版本页 `profile` 参数，配合 [indexing.ts](../web/src/lib/indexing.ts) 与 [Worker](../web/edge/worker.ts) 让筛选组合使用 `noindex, follow`，canonical 指向干净页面。演示记录详情、撤回说明、重复筛选与内部测试页不进 sitemap。清除筛选后恢复原始索引规则。
5. **域名和旧链接**。保留主站 `skillflux.app`、`.cn` 中文跳转、`www` 与 HTTPS 规则。查询参数跟随跳转，机器文件不加 `/zh/`。检查 `.md`、`.json`、`.jsonl`、`.sig` 等文件不被强制加斜杠。已有退役路径继续返回 410，不能把它们写进站点地图。静态版本文件可以长缓存，状态目录需及时重验，撤回时主动清理可控缓存。
6. **公开内容安全**。原始工具返回、任务文字、样本代码、文件名和 URL 视作不可信数据，按文本转义。禁止在页面、构建或预览中执行。仅允许可信托管地址和给定文件路径。生成机器资料时采用字段白名单。禁止密钥、私有路径、隐藏题、原 Skill 限制分发内容进入 HTML、下载、预览、搜索索引或构建日志。

## 10. 实施顺序和交付边界

| 顺序 | 交付内容 | 完成条件 |
|---|---|---|
| 1 固定数据边界 | v1 历史回归、v2 空目录、结构校验、配置与状态判断、隔离的演示和正式场景测试样例 | 同一构建可同时出现 v1 演示和 v2 合格测试包，二者相互独立 |
| 2 先交付当前能用的页面 | 双语首屏、导航、能力搜索、零包目录、Excel 演示、来源入口、开发提示清理 | 真实仓库没有正式包时可发布，首页和机器入口均无虚假训练数字 |
| 3 补齐正式包路径 | 固定版本页、配置切换、效果区、样本监督、清单、复制与下载、历史和撤回 | 在隔离环境通过第 11 节的全部网站检查，实际生产构建不含测试数据 |
| 4 接上证据与发现 | 来源和运行双向关联、方法页、机器文件、结构化数据、站点地图、双域名与手机端回归 | 输入同一版本，所有入口一致，旧链接、来源黄页和历史归档不受损 |
| 5 首个真实包上线前 | 发布方签署合规材料，独立机器完成训练、保存、重载和公开自测。附独立迁移报告或准确的未验证说明 | 只有实测层级对应的操作与标记可以开启。无实测包时保持第 2 步公开状态 |

网站改版可用测试数据完成全流程验收。真实包是否已经训练、是否能独立复现、是否观察到迁移收益要另行签收。开发者无需等到 ROLO 生产完成才开始页面工作，也不能为了截图填入虚构的正式结果。

## 11. 验收清单与运行方式

### 11.1 网站交付时逐项检查

测试数据至少覆盖现有 v1 演示加空 v2、隔离环境的多配置包、已替代版本、撤回记录及故意损坏的输入。正向测试使用测试专用来源和签名，构建输出与正式产物物理隔离。下列编号用于开发方回报结果，均为待执行测试。

| 编号 | 操作 | 通过条件 |
|---|---|---|
| H01 | 用当前真实仓库数据构建中英文首页 | 展示黄页和演示，正式训练包数为 0。演示的 6 次运行、7 行样本、60% 通过率没有混入正式指标、分享摘要或结构化推荐 |
| H02 | 在隔离测试中加入一个已跑通训练但未验证迁移的包 | 主入口改为查找训练数据，可复现包数为 1，迁移推荐数为 0。现有 v1 演示不影响 v2 判断 |
| H03 | 依次使用 1440、768、390、320 像素宽度和双语页面 | 无整页横向溢出。390 × 844 下实测主操作底边不超过 844，首张能力卡链接或演示入口底边不超过 1,688。固定版本页主操作在首屏，键盘可达 |
| H04 | 搜 `xlsx`、`Excel`、`电子表格`，分别用首页快捷词、键盘搜索和回车 | 有匹配包时先看到相应能力。无包时看到明确空态、已有示例和报告。原来源搜索仍能单独使用 |
| H05 | 设置模型、方法、依赖和证据筛选，复制 URL，刷新、回退、切换语言、重置 | 条件可恢复，结果数量和配置一致，无匹配时可清除。关闭脚本仍能访问固定版本和来源 |
| D01 | 打开旧下载及新包，核对文件集合、HTTP 类型、大小与哈希 | v1 原始文件与基准一致，v2 只出现一次且未混进旧下载区。下载包的实际字节与登记值一致 |
| D02 | 同一包设两种配置，一种已验证迁移，另一种仅验证加载 | 切换后数字、证据、基座修订、配置、命令和操作同步变化。较低证据配置不能继承推荐或复制资格 |
| D03 | 解析第 8.5 节示例，再加入同消息好坏调用、无文本调用和乱序反馈 | `c1` 显示仅作上下文，`c2` 和第 5 号消息为学习目标。按 ID 配对，无法归属的内容不推断为监督目标 |
| D04 | 在来源、运行详情、样本预览和版本页间往返 | 回到相同版本和样本。原件受限时仅显示获准结论，没有无效链接、源码路径或隐藏题 |
| D05 | 输入教师通过但学生无收益、用户自测提升、独立评测不足和独立迁移达标四组报告 | 仅最后一组获得相应配置的迁移标记。负结果、未评分、样本覆盖和限制可见 |
| D06 | 对比桌面和手机首页、目录及版本页的网络请求 | 首屏不拉取完整训练集、全量轨迹、分词器或权重。只有用户明确下载才获取对应大文件 |
| A01 | 在中英文版本页查看并复制指令，另模拟剪贴板拒绝 | 内容可预览和手动复制，固定版本、配置、清单地址与摘要正确，所有变量均已替换。点击不上传、不执行、不计费 |
| A02 | 直接读取 HTML、版本 Markdown、`AGENTS.md`、两份 llms 文本、`index.json`、v2 目录和清单 | 版本、资格、许可和证据一致。零包时机器入口无法选出演示样本作为训练包 |
| A03 | 模拟同 ID 冲突、损坏哈希、签名失效、配置引用缺失、演示混入、授权缺失 | 均能拒收并指出具体文件或版本。非法目录没有被自动当成空目录发布 |
| A04 | 从已替代版本页跳转新版，再模拟原版本撤回 | 已替代版本保留显式选择，撤回后所有语言、机器入口、预览、直接下载路径和缓存均按撤回策略生效 |
| S01 | 检查 canonical、hreflang、JSON-LD、搜索参数、站点地图和 `.cn` 跳转 | 搜索页不重复收录，地图不含撤回、演示详情或 410 路由。机器文件不加语言前缀和尾斜杠 |
| S02 | 使用带 HTML 测试文本、未授权内容、私有路径标记和异常地址的样例 | 页面不会执行文本。未授权或敏感材料无法出现在正式 HTML、机器文件、下载、预览或日志中 |
| S03 | 对正式构建目录全量检查公开文件和重复路径 | 未发现候选包、测试专用密钥、虚构模型成绩和维护者导入提示。现有允许展示的 v1 演示仅出现在带清晰说明的区域 |

### 11.2 现有自动化检查怎么改

- [v1-release.test.ts](../web/tests/v1-release.test.ts) 保留底层统计、文件摘要、Croissant、导入模式与授权检查。现有“4 次运行、2 通过、1 失败、1 未评分”的测试仍应为已评分通过率 66.7%。新增独立测试验证公开层不计演示。
- [global-search.test.ts](../web/tests/global-search.test.ts)、[public-discovery.test.ts](../web/tests/public-discovery.test.ts)、[ai-layer.test.ts](../web/tests/ai-layer.test.ts) 和 [content.test.ts](../web/tests/content.test.ts) 增加能力匹配、配置差异、空目录与机器文案检查。保留来源完整性、证据范围、双语和内部路径保护。
- [seo-build.test.ts](../web/tests/seo-build.test.ts) 中已有测试例用 `/scenarios/connect-a-project/` 演示可收录页面，而 [seo-routes.ts](../web/src/lib/seo-routes.ts) 将该地址列为 410。若改动此用例，使用有效的 `/scenarios/choose-a-source/`，并交叉核对地图和真实路由。保留 [edge-worker.test.ts](../web/tests/edge-worker.test.ts) 对双语跳转和退役路径的验证。
- [public-ui-check.py](../web/scripts/public-ui-check.py) 目前点击手机菜单第一项后断言进入 `/directory/`。改成按可见名称或目标地址分别检查“训练数据”“Skill 网站”，并增补两种首页、筛选、版本切换、复制回退和无脚本访问。保留原目录搜索、无溢出、单一 H1 和脚本注入回归。
- 新增训练数据校验、公开状态判断、复制模板和跨文件一致性测试，建议放在 `web/tests/training-*.test.ts`。每个异常用例应证明输出里确实没有错误入口或越权内容。

### 11.3 交给开发者的回归命令

从本工作树根目录执行。使用 `.nvmrc` 指定的 Node 版本，干净环境按锁文件执行 `npm ci`。以下命令基于当前 `package.json`，接入 v2 校验后再运行。现有 `release:validate` 和 `release:scan` 主要覆盖旧版，v2 校验必须并入 `validate` 和发布前扫描。

```bash
npm run validate
npm run release:validate
npm run typecheck
npm test
npm run build
npm run release:scan -- --include-dist
```

本地启动静态预览。若端口已占用，以实际地址替换检查命令中的端口。

```bash
npm run preview --workspace @skillflux/web -- --host 127.0.0.1 --port 4440
```

在另一个终端运行更新后的页面检查，需安装 Python Playwright 和相应浏览器。截图与检查记录只存本地，交付时摘取必要证据。

```bash
python3 web/scripts/public-ui-check.py --base http://127.0.0.1:4440 --output artifacts/website-review
```

静态预览只验证构建产物。域名、查询参数、410 与响应头需用 Worker 测试或独立预发布环境验证。交付开发改动时不执行线上部署。不能只以构建成功代替浏览器操作、机器输出检查和真实文件校验。

## 12. 上线、撤回和最终交接

### 12.1 发布前必须拿到的证据

| 交接人 | 交付内容 |
|---|---|
| 网站开发 | 变更文件与新增依赖、两种状态的双语页面、桌面和 390 像素手机截图、可复现测试命令、失败项与已知限制 |
| 数据发布方 | 每个真实版本的公开清单、签名、逐文件许可与校验、预览、证据、配置、训练报告和可用下载位置。确认公开材料无需站主补发私件 |
| 训练验证方 | 在全新环境里仅凭版本链接、用户有权取得的基座和通用工具完成预检、实际参数更新、保存、重新加载和公开自测。宣称迁移时另交独立留出评测 |
| 发布负责人 | 核对权限、预计月成本、Cloudflare 文件和流量额度、回退目录版本与撤回方式。发布审批与代码交付分开 |

### 12.2 发布与回退

1. 先验证零包状态可用。正式文件上传后，从公开分发地址重新检查原始字节和下载限制，核对清单与目录。训练数据和个人模型不得通过网站代传。
2. 先部署可用的固定文件，再对外切换目录与页面。确认正式域名可访问、校验值一致、没有混入测试数据。若使用同一次静态发布，保证页面和机器目录来自同一构建。
3. 新版失败时回退到上一个已验证的静态版本，保留已有固定文件。授权撤回优先于站点回退，任何回滚都不能复活已撤回的入口。
4. 撤回时停止分发文件，删除公开关联中的敏感内容，更新站点、外部托管、机器清单和可控缓存。保留允许披露的撤回说明。已经被第三方下载的副本不能远程收回，应在说明中写清影响范围。

**最终演示只需走两条路径。** 第一条，用现有数据搜索 `xlsx`，找到有用的来源与演示，全程没有被误导为已有可训练包。第二条，在隔离环境里用一份合格测试包，从能力搜索进入固定版本，核对模型、依赖、证据和许可，复制给 Agent，从公开材料中找到完整的使用步骤。实际生产训练与收益按上表单独验收。
