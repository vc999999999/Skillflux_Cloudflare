# SkillFlux 数据生产与交付规范｜真实错误轨迹与大模型修复建议

2026-12-17 · 方案定稿 · 适用于 ROLO 生产端与 SkillFlux 网站端

**核心交付物是目标模型实际执行任务时产生的错误轨迹、可独立复现的失败证据，以及大模型事后给出的修复建议。** 首期数据类型为 `failure_analysis`。执行模型与分析模型由部署方选择，按实际运行记录名称和版本。

本文确定数据生产和交付要求。第六、七节列出待实施的代码与页面改造。现有[训练包 v2 规范](./training-v2.md)继续适用于已发布的训练包。

## 一、ROLO 生产流程

1. **准备任务。** 自主编写 Skill 和任务，固定任务版本、输入材料、可用工具、环境与验收条件。可参考真实需求，标明任务和输入的来源。
2. **独立执行。** 目标模型独立完成任务。按时间顺序保存模型当时可见的上下文、公开回复、工具调用、参数、反馈和实际产物。分析模型此时不介入。
3. **独立验收。** 使用程序检查最终文件或业务状态，记录检查项、预期值、实际值和差异。保留成功轨迹。网络中断、服务器故障、环境异常和无法判定的运行单独统计。
4. **复现失败。** 在干净环境中恢复相同输入，重放记录的动作，核对是否出现相同失败。记录具体失败检查项和结果差异。仅得到另一个错误时，不能标记为原失败已复现。
5. **生成诊断。** 分析模型读取任务、原始轨迹、错误产物和独立验收结果，定位问题、引用证据、提出修复建议和复核方法。允许明确说明原因无法确定。
6. **审核与交付。** 核对轨迹、失败证据、诊断依据、公开权限和脱敏结果，生成 JSONL、单案例 ZIP、质量报告、文件哈希与签名清单。

任务可以由 ROLO 自拟。标记为 `model_observed` 的错误必须由目标模型实际产生。人工改错、程序变异及格式示例不计入真实模型失败。目标模型自行尝试纠错时保留全部可公开步骤，最终成功的案例按成功记录，保留中间失败和恢复过程。

## 二、每条案例需要回答的问题

| 问题 | 必须保留的内容 |
|---|---|
| 模型接到什么任务 | 原始需求、约束、输入文件、任务及 Skill 版本 |
| 模型当时看到了什么 | 获准公开的系统提示、用户消息、工具定义、逐步反馈，以及影响理解的删节说明 |
| 模型做了什么 | 执行模型与版本、实际采样配置、按序排列的消息、调用 ID、参数、工具结果和最终答复 |
| 错在哪里 | 实际错误产物、独立判分规则、预期值、实测值、未通过的检查项 |
| 能否复现 | 环境版本、输入摘要、重放结果和相同失败的证据 |
| 大模型如何解释 | 分析模型与版本、疑似出错步骤、原因、证据、建议、复核方法 |
| 建议是否执行 | 明确区分未执行、执行后未通过和执行后通过 |

有同任务成功对照时，通过 `task_id` 和各自的 `trace_id` 关联。仅保存模型实际输出且允许公开的推理文本，不要求额外生成推理过程。首期不强制交付完整修复答案、训练脚本、训练分区或训练效果报告。

## 三、交付目录

### 数据集版本包

```text
dataset-name/
├── README.md
├── LICENSE
├── dataset_card.json
├── manifest.json
├── manifest.sig
├── data/
│   ├── failures.jsonl
│   ├── successes.jsonl
│   └── preview.jsonl
├── cases/
│   ├── case-000001.zip
│   └── case-000002.zip
├── evidence/
│   ├── sources.json
│   ├── models.json
│   ├── environment.json
│   └── verification.jsonl
├── reports/
│   └── quality.json
└── scripts/
    └── replay.py
```

- `failures.jsonl` 每行一条审核通过的失败案例。`successes.jsonl` 保存获准公开的成功记录，无公开成功记录时可省略。
- `preview.jsonl` 复用已发布案例的 `sample_id`，不重复计数。每条 `sample_id` 对应 `cases/<sample_id>.zip`。
- `task_id` 标识任务，`trace_id` 标识一次运行，`sample_id` 标识交付案例。多次尝试分别记录。预览、单题包、核验记录和目录清单应能互相查找。
- `quality.json` 分列总尝试数、成功数、任务失败数、环境异常数、无法判定数、失败复现数及获准公开数。注明按任务还是按尝试计数。
- `manifest.json` 记录版本、许可、来源、交付文件路径、大小和 SHA-256。`manifest.sig` 签署清单原始字节。变更已签名内容时另发版本。

### 单案例 ZIP

```text
case-000001.zip
├── README.md
├── task.json
├── trajectory.jsonl
├── tools.json
├── diagnosis.json
├── verification.json
├── environment.json
├── input/
│   └── orders.db
└── output/
    └── result.json
```

`trajectory.jsonl` 按顺序保存执行时的原始可公开消息。工具反馈通过 `tool_call_id` 对应调用。`diagnosis.json` 单独保存事后分析，不回填进目标模型的历史消息。输入和产物按实际任务附带，文件摘要随包记录。

## 四、单条失败数据示例

以下为虚构 SQL 案例，仅演示字段关系。模型名、结果和审核信息均为示意。示例保留 `example` 标记，禁止计入正式数据。正式记录使用真实来源、实际审核结论和可核对的运行版本。下方为了阅读而换行，写入 JSONL 时每条记录占一行。

```json
{
  "schema_version": 1,
  "sample_id": "case-000001",
  "task_id": "sql-001",
  "trace_id": "run-001",
  "record_type": "failure_analysis",
  "language": "zh",
  "task": {
    "category": "sql",
    "instruction": "统计已支付的独立订单数量。",
    "constraints": ["同一订单的多条支付记录只计算一次。"],
    "input_files": ["orders.db"]
  },
  "skill": {
    "id": "sql-analysis",
    "version": "1.0.0"
  },
  "executor": {
    "model": "target-model",
    "revision": "model-revision",
    "temperature": 0.6,
    "seed": 42
  },
  "messages": [
    {
      "role": "user",
      "content": "统计已支付的独立订单数量。同一订单的多条支付记录只计算一次。"
    },
    {
      "role": "assistant",
      "tool_calls": [
        {
          "id": "call-001",
          "type": "function",
          "function": {
            "name": "execute_sql",
            "arguments": {
              "query": "SELECT COUNT(order_id) FROM payments WHERE status='paid'"
            }
          }
        }
      ]
    },
    {
      "role": "tool",
      "tool_call_id": "call-001",
      "content": "128"
    },
    {
      "role": "assistant",
      "content": "共有 128 个已支付订单。"
    }
  ],
  "execution": {
    "status": "completed",
    "tool_calls": 1
  },
  "verification": {
    "verdict": "fail",
    "grader": "sql-check-v1",
    "expected": 120,
    "actual": 128,
    "failure_reproduced": true
  },
  "diagnosis": {
    "model": "reviewer-model",
    "revision": "reviewer-revision",
    "error_type": "missing_deduplication",
    "error_call_ids": ["call-001"],
    "root_cause": "查询按支付记录计数，未按订单编号去重。",
    "evidence": "call-001 使用 COUNT(order_id)，返回 128。独立验收得到 120 个不同的已支付订单。",
    "repair_suggestion": "先筛选支付成功的记录，再按不同的订单编号计数。",
    "verification_suggestion": "为同一订单增加一条支付成功记录，检查独立订单数是否保持不变。",
    "repair_status": "not_executed"
  },
  "provenance": {
    "task_origin": "self_authored",
    "failure_origin": "example",
    "environment_ref": "env-001",
    "review_status": "example"
  }
}
```

## 五、诊断与审核口径

**分析模型提出解释，验收程序提供事实。** 诊断必须指出判断依据，不能把推测写成已验证结论。

| 字段 | 填写规则 |
|---|---|
| `error_type` | 描述具体错误类型，无法判断时填 `unknown` |
| `error_call_ids` | 引用轨迹中真实存在的调用 ID，无法定位到工具调用时填空数组 |
| `root_cause` | 说明可能的原因。证据不足时填 `null`，在 `evidence` 中说明缺少什么 |
| `evidence` | 指向可核查的指令、调用、实际产物或失败检查项 |
| `repair_suggestion` | 具体说明建议修改哪一步、采取什么动作，不要求生成完整修复成品 |
| `verification_suggestion` | 说明用什么输入、检查什么结果来判断修复是否有效 |
| `repair_status` | `not_executed` 未执行，`failed` 已执行但未通过，`verified` 已执行且通过。后两者需关联实测记录 |

正式失败样本要求目标模型真实执行、任务判定为失败、同一失败可独立复现、公开审核通过。原始任务的 `verification.verdict` 保持为 `fail`。后续若有修复运行，单独记录，不能覆盖原始失败。

公开前分别核对任务输入、Skill、执行模型输出、分析模型建议和附件的权限。原始请求、API 回执、密钥、内部审核意见、未公开留出题和敏感信息留在本地。记录删节范围，保留足够的公开证据供读者理解失败。

## 六、ROLO 改造清单

复用模型接入、Skill 加载、工具调用记录、文件快照、隔离沙盒、哈希和签名机制。以下路径相对于 ROLO 项目根目录。

| 模块 | 需要调整的内容 |
|---|---|
| `rolo/production/audit.py` | 当前验收失败会提前停止候选样本生成。增加失败案例路径，保留完整轨迹，分别判断任务是否通过和失败是否可复现 |
| `rolo/production/judge.py` | 在通过与否之外输出具体检查项、预期值、实测值及差异 |
| `rolo/production/diagnose.py`（新增） | 在失败复现后调用分析模型，输出结构化诊断，核对引用的调用 ID |
| `rolo/production/review.py` | 允许审核已复现的失败案例，将审核决定绑定到轨迹、验收证据和诊断摘要 |
| `rolo/production/release.py` | 按 `failure_analysis` 导出 JSONL、单题 ZIP、预览、质量报告和签名清单，分别记录执行与分析模型 |

保留现有成功训练样本的准入条件。失败案例按自己的审核规则交付，不能自动成为正向监督样本。

## 七、SkillFlux 网站改造清单

保留现有域名、数据集版本 URL、中英文页面、Skill 关联、搜索、SEO、签名验签与版本管理。新增数据类型，首期只需打通 `failure_analysis` 的读取、校验与展示。

| 类型 | 内容 |
|---|---|
| `failure_analysis` | 真实错误轨迹、失败证据和大模型修复建议，首期重点 |
| `success_trace` | 成功执行轨迹 |
| `verified_recovery` | 具备实际修复及复核证据的恢复轨迹 |
| `training_pack` | 现有训练数据包，按原规范验收 |

| 现有代码 | 调整建议 |
|---|---|
| [training-schema.ts](../web/src/lib/training-schema.ts) | 当前要求训练分区和模型训练配置。为失败分析包定义独立字段校验，保留训练包约束 |
| [training-catalog.ts](../web/src/lib/training-catalog.ts) | 当前要求有效训练样本数大于零。按类型加载和核验，失败案例检查复现证据、诊断及附件 |
| [release-schema.ts](../web/src/lib/release-schema.ts) | 复用执行状态、失败判定、检查项、预期值和实测值的表达方式 |
| [DatasetPage.astro](../web/src/components/DatasetPage.astro) | 数据目录加入类型筛选，允许检索执行模型、分析模型和错误类别 |
| [TraceDetailPage.astro](../web/src/components/TraceDetailPage.astro) | 复用工具调用时间线，突出诊断引用的步骤，分区展示客观证据及事后建议 |

**数据集详情页** 展示任务与案例数量、模型及版本、错误分布、复现结果、来源与许可、预览和下载。失败案例数量与已验证修复数量分开统计。

**单案例详情页** 按原始任务、输入附件、执行时间线、出错步骤、预期与实际差异、大模型诊断、修复建议、复核状态和案例下载的顺序展示。未执行的建议明确标注“尚未执行修复”。

## 八、交付验收

- [ ] 公开案例可以通过 ID 串联任务、执行轨迹、失败证据和事后诊断。
- [ ] 工具调用与反馈逐一对应，诊断引用的步骤可定位，删节范围明确。
- [ ] 失败由目标模型实际产生，在固定输入和环境中重放出了同样的错误。
- [ ] 失败复现、修复结果、训练收益分别表述，无实测依据的结论不对外宣称。
- [ ] 预览不重复计数，单题 ZIP 与 JSONL 对应，文件摘要和签名可核对。
- [ ] 公开内容已完成授权与隐私审核，旧版签名文件保持不变。
- [ ] 网站中英文目录、详情、轨迹预览和下载均可用，失败分析包无需虚构训练配置。
