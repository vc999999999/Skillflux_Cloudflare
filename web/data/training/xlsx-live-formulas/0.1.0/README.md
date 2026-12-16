# Excel 公式修复 · 改动输入后重算

用 openpyxl 修复工作簿中的目标单元格。通过 LibreOffice Calc 分别对原始输入和变更后的输入重算。

26 个案例均附原表、修复后的工作簿、工具调用记录和重算结果。任务包括隐藏行库存结转、并列排名和跨午夜工时。采集于 2026-12-16（UTC），OpenAI API 请求与返回的模型 ID 均为 gpt-6.3-astra。模型从 5 份指南中选用 xlsx。训练集 21 条，验证集 5 条。

30 道自拟题中，26 道要求修复工作簿，4 道只需回答问题。四道对照题均正确跳过指南，未进入样本。两次响应中断后仅重试未完成的题。公开的 26 份工作簿分别对应 26 个任务模板，中英文各 13 份，含 37 次 openpyxl 调用。训练集与验证集按任务和模板分开，预览复用训练样本。

审核覆盖 94 个目标单元格。原表和变更输入共 131 组，542 项数值检查全部通过。额外复核为每题设置了一组新输入，94 项数值检查全部通过。verification.json 中的 post_collection_check 包含追加输入、期望值、实测值和审核意见。本文所说的重放指在不加载指南的容器里执行已记录的工具调用。公开轨迹省略指南选择与正文，将临时文件链接替换为文件名。

自拟任务，仅收录成功样本。Codex 逐题审核并结合自动校验。重放验证已记录的动作，CPU 加载验证分词与张量。未微调，未测学习收益或指南的因果效果。CC BY 4.0 仅适用于 ROLO / SkillFlux 有权许可的自制内容。按 OpenAI 服务协议第 3.3(e) 条，除协议定义的允许例外外，客户不得使用输出开发与 OpenAI 产品或服务竞争的 AI 模型，也不得允许其最终用户这样做。请核对适用协议。此提示不增加 CC BY 4.0 条件。 https://openai.com/policies/services-agreement/

## Excel · Formulas that survive input changes

Edit a workbook with openpyxl. Check recalculated results on the original data and on changed inputs in LibreOffice Calc.

Each of the 26 cases pairs a broken workbook with a repaired file, the tool calls and recalculation results. Examples include inventory carried across hidden rows, tied rankings and shifts across midnight. On 2026-12-16 UTC, the OpenAI API returned the requested model ID gpt-6.3-astra. It selected the xlsx guide from five choices. The split contains 21 training and 5 validation cases.

The batch contained 26 workbook tasks and 4 controls. All four controls skipped the guide and are excluded. Only unfinished tasks were retried after two interruptions. There are 26 task templates, 13 prompts per language and 37 openpyxl calls. Training and validation templates do not overlap. Preview items repeat training rows.

The 94 target cells passed 542 value checks across 131 original and changed-input scenarios. One additional input change per workbook yielded 94 more passing checks. Each case records those separate inputs, expected values, observations and review notes in verification.json under post_collection_check. Replay runs recorded calls without a guide. Public trajectories omit the guide selection and text and replace temporary file links with file names.

Authored tasks. Only successful examples are included. Codex reviewed each case with automated checks. Replay verifies recorded actions. CPU loading tests the tokenizer and tensors only. No fine-tuning, learning gains or causal effect of the guide were tested. CC BY 4.0 covers only original material ROLO / SkillFlux can license. Under §3.3(e) of the OpenAI Services Agreement, except for a defined Permitted Exception, customers may not use Output to develop AI models that compete with OpenAI products or services or let their end users do so. Check the agreement applicable to your use. This notice adds no term to CC BY 4.0. https://openai.com/policies/services-agreement/

## 从一个案例开始 / Try one case

[库存逐日结转](cases/sf-b002-001.zip)的原表最低结存为 14 件。打开 output/fixed.xlsx，把 B1 改成 3、C4 改成 21、B6 改成 2、C8 改成 19。重算后 D9 应为 −22。输入对照和逐格结果见 verification.json。更改前请保留原件用于校验。

In the [inventory case](cases/sf-b002-001.zip), the original minimum closing balance is 14. In a copy of output/fixed.xlsx set B1 to 3, C4 to 21, B6 to 2 and C8 to 19. Recalculate the sheet. The new minimum in D9 should be −22. Compare each result with the extra check in verification.json.

## 文件与口径 / Reading the files

- data/train.jsonl and data/validation.jsonl contain disjoint tasks. The preview repeats train examples.
- Other examples include [competition ranking](cases/sf-b002-006.zip) or [sensor streaks](cases/sf-b002-010.zip).
- OpenAI Responses API. Recorded model gpt-6.3-astra, medium reasoning effort, maximum 4096 output tokens per response. The collection supplied no generation seed. The routing seed shuffled the five available guides only.
- Each case ZIP contains the inputs, final deliverables, checks, guide provenance and detached session trace.
- We used only the Qwen/Qwen3-4B-Instruct-2507 tokenizer and CPU tensors for loading checks. No weights were loaded.
- inputs/tasks.jsonl joins sample_id to original task files encoded in Base64. Generated code is untrusted. Run it only in an isolated environment.
- labels/supervision.jsonl covers training examples. labels/validation.jsonl covers validation. Only assistant tool calls are supervision targets. User text, tool results and the final replies are masked.
- evidence/detail.jsonl records original and replay checks. The additional post_collection_check is separate from these counts. Timestamps inside spreadsheets can change. Formulas and recalculated values are checked separately.
- reports/quality.json counts positive attempts including retries. Passed counts outcomes before routing, replay and editorial checks. Rejected counts attempts absent from both splits. Controls are excluded. These are authored tasks. No natural recovery annotations were collected.
- reports/loader.json is the CPU loading record. The profile and training script are references only. No training command is endorsed.

## 验证加载 / Check loading

Use Python 3.12. From https://modelscope.cn/models/Qwen/Qwen3-4B-Instruct-2507 revision 2de2439ea21be1dc5cb21f22f88af07e43393cbb, place the seven files listed in profiles/qwen3-4b-lora/tokenizer.lock.json in a clean tokenizer directory. No weights are needed. The hashes are checked before tokenization.

~~~sh
python -m pip install -r profiles/qwen3-4b-lora/requirements.lock
python scripts/prepare.py --tokenizer-dir tokenizer --out-dir prepared
python scripts/loadcheck.py --prepared-dir prepared
~~~

## 工具重放与独立练习 / Replay and separate exercise

Build the evaluation environment with Docker. The exercise is disjoint from both data splits. Supply your own solution in submission after extracting the task. The evaluator checks the files. It cannot certify the order of your actions. This separate exercise is excluded from the 26 cases.

~~~sh
docker build -t rolo-p0:1 -f runtime/Dockerfile runtime
python scripts/replay.py --image rolo-p0:1
python scripts/evaluate.py --extract submission
# Complete the printed task before the next command.
python scripts/evaluate.py --submission submission --image rolo-p0:1
~~~

工具重放会在断网、无宿主目录挂载的新容器中逐条执行已记录的调用。先核验包的签名和文件摘要。重放核对反馈与产物，不调用模型。独立练习另有输入和评分程序。

Replay checks tool feedback and file hashes without the original guide, an API key or a model. It ignores unittest timing and spreadsheet container timestamps. Use --sample-id to check one record. Verify the signature and file hashes before running any scripts.

## 署名 / Attribution

ROLO / SkillFlux, xlsx-live-formulas v0.1.0 · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). 注明出处、版本、许可链接和改动。许可范围及服务协议提示详见 [LICENSE](LICENSE)。

[Upstream xlsx](https://github.com/anthropics/skills/tree/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/xlsx) · Apache-2.0. See LICENSE, licenses/upstream.txt and evidence/sources.json.
