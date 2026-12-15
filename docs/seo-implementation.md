# SkillFlux SEO 与部署规则

网站由 Astro 生成静态 HTML，通过 Cloudflare Worker 发布。英文在根路径，中文在 `/zh/`。

## 迁移与索引

`web/src/lib/seo-routes.ts` 根据原站 slug 和编辑数据生成旧地址映射。`web/edge/worker.ts` 合并域名、语言、路径和尾斜杠处理，保留查询参数。旧 `.cn` 根路径使用中文，原 `/en/` 路径使用英文。文件和数据接口沿用原始路径。以下是发布后需要核对的 GET / HEAD 请求，目标域名为 `https://skillflux.app`。

| 旧地址 | 首次响应 | 目标路径 |
| --- | --- | --- |
| `skillflux.cn/` | 301 | `/zh/` |
| `skillflux.cn/en/` | 301 | `/` |
| `skillflux.cn/site/skillsdirectory-com/` | 301 | `/zh/resource/skills-directory/` |
| `skillflux.app/zh/site/skillsdirectory-com/` | 301 | `/zh/resource/skills-directory/` |
| `skillflux.cn/en/site/aitmpl-com/` | 301 | `/resource/aitmpl/` |
| `skillflux.cn/en/tag/qoder/` | 301 | `/tag/qoder/` |

每个目标路径应直接返回 200。部分浏览器仍可能使用已缓存的旧跳转，因此需要保留 `/zh/site/*` 和 `/zh/category/*` 对应的历史映射。旧工具和 `/alternatives/`、`/best/`、`/compare/` 系列已下线，继续返回 410。单纯从主域 HTTP 升级到 HTTPS 使用 308。[Google 将 301 和 308 都视为永久跳转](https://developers.google.com/search/docs/crawling-indexing/301-redirects?hl=zh-cn)。此处选择 301 以便按方案统一验收，重点是目标正确并且只跳一次。

搜索、筛选、排序结果的首响应使用 `X-Robots-Tag: noindex, follow` 和相同的 HTML robots 标签，canonical 指向未筛选的页面。保留抓取权限，以便爬虫读取 [Google 的 noindex 指令](https://developers.google.com/search/docs/crawling-indexing/block-indexing?hl=zh-cn)。单独携带 UTM 追踪参数不触发该规则。

## 站点地图与内容

`web/scripts/seo-build.ts` 验证生成的 HTML，检查标题、描述、H1、内部链接、canonical、双向 hreflang、JSON-LD 和详情页必备区块。从各语言首页沿静态链接遍历，仅通过筛选、隐藏内容或语言切换能到达的页面会触发告警。

- 七组站点地图为 skills、data、resources、guides、agents、static、tags。只包含可索引的规范页。`lastmod` 来自真实维护日期，缺失时省略。
- `web/data/sites.json` 保存来源信息。网站自述数量写入 `claims`，附出处和观察日期。修改双语编辑内容时同步更新 `web/data/resource-editorial.json` 中的 `updatedAt`。
- 资源页展示编辑推荐的相关来源与选择理由。Skill 报告引用 `web/data/skills`、`web/data/health` 和 `web/data/benchmarks/runs`。静态检查、任务实测和训练效果分别陈述。未发布的数据集及未经核实的百分制评分不写入摘要。
- [Claude Code 安装指南](https://skillflux.app/zh/guides/how-to-download-claude-skills/)中的本机路径依据 [Claude Code 官方文档](https://code.claude.com/docs/en/skills)。AITmpl 的组件范围依据 [Claude Code Templates 原始项目](https://github.com/davila7/claude-code-templates)。
- 资源页可在 `web/data/resource-editorial.json` 中维护双语 `capabilityBreakdown` 和 `workflowSteps`。来源抽样体检保存在 `web/data/source-audits/<site>.json`。专题通过 `relatedSites` 关联资源。
- 标题和描述应简明、准确。摘要提取完整句子，有空间时补充具体使用建议。长度只用于编辑检查，搜索结果的展示长度随设备和查询变化。参见 Google 的[标题说明](https://developers.google.com/search/docs/appearance/title-link?hl=zh-cn)和[摘要说明](https://developers.google.com/search/docs/appearance/snippet?hl=zh-cn)。

## 缓存与后续决策

- 带内容哈希的 `/_astro/` 文件可缓存一年。筛选结果使用 `private, no-store`，训练状态等动态信息保留重新验证，避免撤回后的旧版本仍可见。
- 目录保留前端筛选和无 JavaScript 时的完整来源列表。若真实用户性能数据仍显示问题，再评估静态分页，并验证每个来源都有直接链接。
- 仅为可核实的官方账号添加 `sameAs`。结构化数据应对应实际页面内容。IndexNow 自动提交、外链徽章和分享图可单独评估。

## RSS

- `/feed.xml` 合并资源更新、Skill 拆解和实测批次。
- `/insights/feed.xml` 只包含拆解文章。
- `/benchmarks/feed.xml` 只包含实测结果。

条目 GUID 由内容与维护日期生成（`isPermaLink="false"`），重新构建不会产生重复条目。`lastBuildDate` 取最新条目的维护日期。静态资源的 MIME 由 `web/public/_headers` 声明。

## 验证与发布

在仓库根目录依次运行类型检查、测试和构建。

```sh
npm run typecheck
npm test
npm run build   # 校验数据 → astro build → SEO 检查 → 生成 Worker 规则
```

Cloudflare Workers Builds 从 main 构建部署，配置在 `web/wrangler.workers.jsonc`。保留 `ASSETS` 绑定和 `run_worker_first`。从仓库根目录启动本地 Worker，显式使用本机上游，避免开发服务器按生产域名处理 HTTP。

```sh
(cd web && ../node_modules/.bin/wrangler dev --local --config wrangler.workers.jsonc --ip 127.0.0.1 --port 8873 --local-upstream 127.0.0.1:8873)
```

在另一终端运行本地验收。默认访问本地 Worker，跨域跳转直接调用编译后的请求处理函数。浏览器回归使用 Python Playwright 和 Chrome。

```sh
npm run seo:check -- --full
python3 web/scripts/public-ui-check.py --worker --base http://127.0.0.1:8873 --output artifacts/seo-ui
```

记录发布时间。若已有搜索数据，先保留新旧两域名发布前 28 个完整日的页面与搜索词数据。发布后在仓库根目录执行以下只读命令。检查失败时进程返回非零状态，每项失败会列出相应路径。

```sh
npm run seo:check -- --live          # 线上抽查跳转、地图、核心页、筛选和 404
npm run seo:check -- --live --full   # 加查完整旧址映射和地图内的所有页面
```

如果旧域名仍跳到中转地址，先排查 Cloudflare 上是否有优先于 Worker 的跳转规则。线上首页已有 Google、Bing 验证标签，仍需核实平台的权限和提交状态。在同一 Google 账号确认新旧两个资源的所有者权限，验收跳转并核对迁移记录后，再按 [Google 地址更改说明](https://support.google.com/webmasters/answer/9370220?hl=zh-Hans)处理。确认新资源已提交[站点地图索引](https://skillflux.app/sitemap.xml)。按迁移表配对新旧网址，比较发布前后各 28 个完整日的曝光和点击，单独核实收录情况。
