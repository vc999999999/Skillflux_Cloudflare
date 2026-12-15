# SkillFlux

SkillFlux 帮开发者按能力查找小模型训练数据，核对配置、授权与证据，再把固定版本交给自己的 Agent。训练、保存、重载和自测在用户授权的环境中完成。

- **训练数据**按任务查找训练包，逐个配置核对基座、授权、依赖和迁移证据。
- **运行证据**先展示任务、修复和核验结果，展开可查完整调用和上下文。合成示例只用于演示。
- **Skill 网站**收录来源、使用边界和关联证据，原 Skill 由原站提供。

英文入口为 `/`，中文为 `/zh/`。接口和隔离验收环境见 [v2 训练数据交接](docs/training-v2.md)。[改版方案](docs/skillflux-website-change-plan.zh-CN.md)中的导航和首页栏目已进一步精简，详见[验收记录](docs/website-acceptance.zh-CN.md)。

全站默认使用浅色主题，顶栏的明暗切换会保存在当前浏览器中。搜索框可用 ⌘ K 或 Ctrl K 打开。首页工作台读取经过审核的 Excel 演示轨迹，在手机上可按步骤查看。

## 两类读者

| 读者 | 入口 | 内容原则 |
| --- | --- | --- |
| 开发者 | 首页、`/data/`、`/datasets/<slug>/<version>/`、`/explorer/`、`/directory/` | 按能力找训练包、模型配置、运行记录和 Skill 来源，检查依赖与证据 |
| Agent | `/AGENTS.md`、`/data/v2/catalog.json`、`/llms.txt`、`/data/index.json` | 复查固定版本、配置和签名，确认授权与预算后才能执行训练 |

没有可复现的训练包时，首页主入口通往来源黄页。Excel 演示独立标注，合成记录不计入训练成果。训练目录在搜索时只显示匹配的结果。

`/best/`、`/compare/` 和 `/alternatives/` 系列页面已停止生成，开发中间件和边缘 Worker 对这些旧地址返回 HTTP 410。历史批次、v1 固定版本和文件保留原地址，体检和历史评测数据沿用 CC BY 4.0，正式训练包以各自许可为准。

### 给 AI 的入口

- `/ai/tasks/index.json` → `/ai/tasks/<task>.json`：按任务列出已体检的 Skill 与来源，每条附证据链接。
- `/data/claims.json`：SkillFlux 发布的每条说法，带方法、日期、证据链接和 `verified`；来源自述标为未核实。
- `/skills/<id>.md`、`/resource/<slug>.md`：页面的精简 Markdown 版本，HTML 页面用 `rel="alternate"` 指向它。

### 来源抽样体检

对每个 GitHub 来源：钉定到当前提交，在它包含（`repo`）或链接到（`list`）的条目中，用 `站点 slug@提交前 12 位` 作为种子抽取最多 20 个，逐个跑 L1 体检。测试、示例、模板目录不计入。抽样只读文件，不运行 Skill。网站类来源（多数市场）无法钉定提交，不做抽样；其自述数量记录在 `sites.json` 的 `claims` 中，标明出处与日期。

SkillFlux 不分发、不安装 Skill。原来的 npm/MCP 分发工具已在 tag `v1.3.0-tool-final` 存档并从主线移除。

```text
web/    Astro 静态网站，包含训练数据、运行证据和来源黄页
bench/  数据工具：导入 Skill、L1 体检、L2 实测 runner、发布；任务定义在 bench/tasks/
docs/   运维、SEO、内容管线说明
```

## 本地运行

使用 `.nvmrc` 指定的 Node.js。运行 Excel 评分回归时，当前 Python 3 环境需安装 openpyxl，且能通过 `python3 -I -c "import openpyxl"`。

```bash
npm ci
npm run dev        # http://127.0.0.1:4321
npm run build      # 校验数据 → astro build → SEO 检查 → 生成 Worker
npm test
npm run typecheck
```

## 数据从哪里来

| 数据 | 位置 | 维护方式 |
| --- | --- | --- |
| 训练包 | `web/data/training/registry.json`、`web/data/training-trust.json` | 发布方审批并签署，构建时核对签名、文件、配置、监督和证据 |
| 轨迹归档 | `web/data/releases/current/` | 依据 v1 清单和授权公开，保留旧下载路径 |
| 来源目录 | `web/data/sites.json`、`resource-editorial.json` | 人工编辑 |
| Skill 记录 | `web/data/skills/<id>.json` | `bench import` 生成草稿，人工写摘要、分类和状态 |
| 体检结果 | `web/data/health/<id>.json` | `npm run health` 生成，每周 CI 重跑 |
| 实测批次 | `web/data/benchmarks/runs/<runId>.json` | `bench publish` 生成，发布后不可修改 |
| 来源抽样体检 | `web/data/source-audits/<site>.json` | `npm run bench -- audit --all`，目标清单在 `source-audit-targets.json`；每月 CI 重跑 |

构建时会校验全部数据：schema、交叉引用、草稿不得公开；每个实测汇总都要能从原始 trial 重新算出。任何一项不通过，构建就会失败。

### 收录一个新 Skill

```bash
GITHUB_TOKEN=$(gh auth token) npm run bench -- import https://github.com/<owner>/<repo> --site <sites.json slug> --category <slug>
GITHUB_TOKEN=$(gh auth token) npm run health
# 编辑 web/data/skills/<id>.json：中英文 summary、tags，status 改为 "listed"
npm run validate
```

### 跑一次实测

步骤和容器要求见 [bench/README.md](bench/README.md)。正式实测只能在容器里运行，并设有预算上限；不花钱的 dry run 用假的 claude 跑通整条流程。

## 部署

```bash
npm run deploy   # SITE_URL=https://skillflux.app 构建后 wrangler deploy（web/dist）
```

更多见 [运维说明](docs/operations.md)、[SEO 说明](docs/seo-implementation.md)、[Skill 拆解管线](docs/insights-pipeline.md)。

## 许可

- 代码：见仓库许可证。
- SkillFlux 的测量数据：CC BY 4.0，引用方式见 [CITATION.cff](CITATION.cff)。
- 第三方 Skill 归原作者所有，遵循其各自的许可证。
