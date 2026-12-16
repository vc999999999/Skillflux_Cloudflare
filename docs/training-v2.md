# SkillFlux v2 训练数据交接

本说明配合[改版方案第 8 章](skillflux-website-change-plan.zh-CN.md)使用。正式版本以 [v2 目录](https://skillflux.app/data/v2/catalog.json)为准。已发布但仅验证加载的数据集可以在首页和目录中查看，不计入可复现训练或已验证迁移。v1 继续走原有流程。v2 只接收已经审核的公开材料。生产方保留原始轨迹、私钥和留出题。

## 从项目根目录导出契约和测试样例

使用 `.nvmrc` 指定的 Node.js 版本和仓库锁文件。

```bash
npm run training:validate --workspace @skillflux/web -- --schema-dir ../artifacts/training-schemas
node web/scripts/isolated-training.mjs transfer
```

第一条命令将 [Zod 契约](../web/src/lib/training-schema.ts)导出为 14 份 JSON Schema，涵盖登记、信任配置、目录、清单、说明卡、模型配置、配方、质量、评测、样本、监督、来源、核验和公开自测。JSONL 每行独立校验。配方按 YAML 1.2 解析后校验。跨文件规则还需运行校验器。

第二条命令在 `artifacts/training-builds/` 下生成一次性副本，最后输出该副本的静态目录。测试登记、签署清单和全套示例在同一副本的 `web/data/training/`。可把参数换成 `train` 检查已跑通但效果退步的状态，或 `withdrawn` 检查旧版本撤回。测试来源、提交、模型、成本、评测和程序内容均为模拟数据。签名使用每次生成的独立 Ed25519 密钥，私钥只在进程内使用。副本没有线上部署配置，禁止将其发布。

## 准备一次真实发布

1. 由发布负责人独立核实签名算法、公钥和授权。当前实现支持 Ed25519。把获准公钥写入 `web/data/training-trust.json` 的 `keys` 数组，提供唯一 `id`、PEM 格式的 SPKI `public_key`、UTC `valid_from`、`valid_until` 和布尔 `revoked`。通过独立渠道向使用者交付公钥和撤销公告。清单自报的 key ID 只能指向受信列表。
2. 在 `web/data/training/<slug>/<version>/` 放置第 8.4 节规定的材料。清单列出逐文件授权、许可范围、大小、媒体类型和小写 SHA-256。所有固定地址形如 `https://skillflux.app/data/v2/datasets/<slug>/<version>/<path>`。本地文件逐一校验，单文件限 24 MiB。大训练分片和大型自测输入可使用受信配置 `origins` 中的 HTTPS 源，路径须与本站同构。外部源只写协议和主机，不带尾斜杠、凭据、查询串或片段。
3. 各配置的 `profile.json` 固定基座、分词器、模板、硬件、执行命令和输出位置，配方位于同目录的 `recipe.yaml`。对每份实验报告填写同版 `dataset_id=slug@version` 和准确的模型修订、方法、配置及配方文件摘要。单分片的 `data_sha256` 取原文件 SHA-256。多分片按 `splits.train.paths` 顺序把各分片的小写 SHA-256 用一个 LF 连接，不加末尾换行，再计算 UTF-8 字节的 SHA-256。
4. 先确定所有公开文件，再对 `manifest.json` 原始字节做 Ed25519 分离签名，`manifest.sig` 保存 64 字节原始签名。清单不列自身、签名或网站生成的 Croissant。若另提供完整归档，登记中的 `archive` 记录获准外部源对应版本 `dataset.zip` 的 URL、大小与 SHA-256。
5. 更新 `web/data/training/registry.json` 的 `generated_at` 和 `datasets`。普通条目需 `review_status=approved`、`review_ref`、`public_scope=public`、`distribution_authorized=true`、`valid_until`、`manifest_sha256`、状态及版本标识。审核凭据留在站内。每个 slug 仅可有一个 `published` 版本，`superseded` 必须有可访问的当前版。只按登记读取，不会自动收录目录中的其他文件。

## 内容和证据核对

- 训练和验证样本须 `fixture=false`。每个训练样本都需同 ID 的监督记录、来源及可公开复核摘要。样本和模板按分区去重。训练样本 ID 不能与验证分区重合。预览从训练集中原样选取 1 至 12 条，合计至多 128 KiB。`trace_url` 只可指向同 ID 的获准公开轨迹或配套预览生成的证据页。原件受限时只提供公开说明。
- `splits.self_test` 使用公开自测文件。每行 `input` 和 `grader` 都相对 `evaluation/`，分别位于 `inputs/` 和 `graders/`。网页和构建均不执行数据方的程序或模型输出。
- 调用及反馈通过 ID 关联，消息下标从 0 开始。监督调用必须有唯一反馈并位于获准的助手消息内。错误调用列入 `excluded_calls`，工具输出保留为上下文。独立视图需提供去掉原 Skill 后的复核。数据方负责在干净环境检查依赖、实跑并核对最终批次中的有效监督 token。
- 加载验证不会开启训练。可复现需完成更新、保存、重新加载、公开自测、无原 Skill 复核和训练及评测授权。只有同配置、同数据的独立留出报告满足第 6.3 节的全部条件才允许申报迁移。`before_rate` 与 `after_rate` 使用 0 至 1 的比率，区间和阈值使用百分点。未知测量值填写 `null` 并附原因。已测配置计入当前版本的加载实测，复现与迁移计数单独判断。

## 发布检查与撤回

```bash
npm run validate
npm run training:validate --workspace @skillflux/web -- --remote
npm run build
npm run release:scan -- --include-dist
```

本地常规校验不访问外网。`--remote` 流式复核外部原始字节、大小、散列和训练分片关联，拒绝跳转。发布前还要用 `--published` 读取线上目录，拒绝丢失旧版本、覆盖已发布内容或复活撤回版本。首次建站若官方目录明确返回 404，仅允许经校验的空目录初始化并打印提示。线上读取失败或内容损坏时停止发布。已有部署命令会执行两项检查、构建和成品扫描。

轮换密钥使用新 ID，保留仍被有效历史版本引用的公钥。签署时间按清单的 `published_at` 判断，须落在公钥授权期内。发生泄漏时立即将旧密钥标为撤销，所有依赖该密钥的版本停止分发并登记撤回。重新发布须使用新版本号。

撤回时把原登记替换为撤回结构，只保留版本标识、审核信息、`status=withdrawn`、`withdrawn_at`、双语 `reason` 和可选的现行替代页面地址。删除本地及外部受限材料，重新构建并清理可控制的缓存。核对所有语言、机器目录、直接文件路径与旧收藏链接。任何回滚都要保留撤回记录。已经由第三方保存的副本无法远程收回。
