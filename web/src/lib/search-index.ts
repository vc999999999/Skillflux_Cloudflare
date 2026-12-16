import { getSites } from './content';
import { getSiteCopy, localizePath, type Language } from './i18n';
import { getIndexableSkillViews } from './skills';
import { getReleaseBundle } from './releases';
import { getTrainingCatalog } from './training-catalog';
import { evidenceLabel } from './training-availability';
import { trainingTraces } from './training-links';
import type { TrainingRelease } from './training-schema';
import type { GlobalSearchEntry } from './global-search';

const PAGES = [
  { path: '/explorer/', zh: '运行证据', en: 'Run evidence', description: { zh: '查看任务、工具调用、纠错和核验结果。', en: 'Inspect tasks, tool calls, corrections and verification.' }, keywords: '运行轨迹 traces runs' },
  { path: '/directory/', zh: 'Skill 网站', en: 'Skill directory', description: { zh: '浏览 Skill 网站和原始来源。', en: 'Browse skill websites and original sources.' }, keywords: '来源 目录 directory websites' },
  { path: '/data/', zh: '训练数据', en: 'Training data', description: { zh: '按能力、模型和训练证据查找数据。', en: 'Find data by capability, student model and evidence.' }, keywords: 'data dataset csv json download 数据 下载' },
  { path: '/methodology/v2/', zh: '技能内化与迁移验证', en: 'Skill internalization and transfer tests', description: { zh: '了解学习目标、公开自测与独立评测的区别。', en: 'Understand supervision, public self-tests and independent evaluations.' }, keywords: 'methodology labels evidence 方法 训练 证据' },
  { path: '/for-ai/', zh: 'Agent 使用说明', en: 'Agent guide', description: { zh: '核对训练目录、版本和授权。', en: 'Check the training catalog, release and permissions.' }, keywords: 'agent llms.txt JSON' },
  { path: '/submit/', zh: '提交资源', en: 'Submit a resource', description: { zh: '推荐值得收录的 Skill 与 AI 工具。', en: 'Suggest a skill source or AI tool for the directory.' }, keywords: '提交 投稿 贡献 submit contribute' },
  { path: '/quality/', zh: '收录标准', en: 'Listing policy', description: { zh: '了解来源如何被收录、复核与下架。', en: 'How sources are listed, reviewed and delisted.' }, keywords: 'quality safety 质量 安全 审核 标准' },
  { path: '/contact/', zh: '联系我们', en: 'Contact', description: { zh: '合作、更正与收录推荐的联系方式。', en: 'How to reach us about cooperation, corrections and suggestions.' }, keywords: 'contact email 联系 邮箱 反馈 feedback' }
];

/** Index each profile separately so terms can never match across models. */
export function trainingEntries({ entry, card, workbooks }: TrainingRelease, lang: Language): GlobalSearchEntry[] {
  const path = localizePath(`/datasets/${entry.slug}/${entry.version}/`, lang);
  const common = [
    entry.slug, entry.version, entry.title.zh, entry.title.en, card.task.zh, card.task.en,
    ...entry.task_types, ...entry.languages, entry.license, card.description.zh, card.description.en,
    ...entry.capabilities.flatMap(cap => [cap.capability_id, cap.name.zh, cap.name.en]),
    ...(workbooks ? ['ROLO', 'Anthropic xlsx', workbooks.generator, ...workbooks.cases.map(c => c.title[lang])] : []),
    ...(!entry.requires_original_skill ? ['技能内化', 'skill internalization'] : []),
  ].join(' ');
  return entry.profiles_summary.map(profile => ({
    id: `training:${entry.slug}@${entry.version}:${profile.profile_id}:${lang}`,
    lang, kind: 'training', title: entry.title[lang],
    href: `${path}?profile=${profile.profile_id}`,
    description: `${profile.base_model} · ${profile.method} · ${evidenceLabel(profile.evidence_level, lang)} · v${entry.version}`,
    keywords: `${common} ${profile.profile_id} ${profile.revision} ${profile.evidence_level}`,
  }));
}

/** Search only current training, evidence and directory content. */
export function buildSearchEntries(lang: Language): GlobalSearchEntry[] {
  const entries: GlobalSearchEntry[] = [];
  for (const release of getTrainingCatalog().releases) {
    if (release.entry.status === 'published') entries.push(...trainingEntries(release, lang));
  }
  for (const trace of trainingTraces()) {
    entries.push({ id: `run:${trace.trace_id}:${lang}`, lang, kind: 'run', title: trace.title[lang],
      description: lang === 'zh' ? '查看公开核验依据与训练样本' : 'View evidence and training examples',
      keywords: [trace.trace_id, trace.skill_id, trace.title.zh, trace.title.en].join(' '),
      href: localizePath(`/traces/${trace.trace_id}/`, lang) });
  }
  const { manifest, traces } = getReleaseBundle();
  for (const trace of traces) {
    const demo = manifest.data_mode === 'demo' || trace.task.synthetic;
    const zh = lang === 'zh';
    const title = zh ? trace.task.title_zh ?? trace.task.title : trace.task.title;
    const arm = trace.arm === 'with' ? (zh ? '使用 Skill' : 'With Skill')
      : trace.arm === 'without' ? (zh ? '未使用 Skill' : 'Without Skill') : trace.trace_id;
    entries.push({ id: `trace:${trace.trace_id}:${lang}`, lang, kind: demo ? 'demo' : 'run',
      title: (demo ? (zh ? '演示 · ' : 'Demo · ') : '') + title + ' · ' + arm,
      description: demo ? (zh ? '合成示例，不能据此判断模型效果' : 'Synthetic example only. No model results can be inferred.') : trace.skill.id,
      href: localizePath(`/traces/${trace.trace_id}/`, lang),
      keywords: [trace.task.title, trace.task.title_zh, trace.skill.id, trace.skill.label, trace.trace_id,
        trace.has_recovery ? '纠错 error recovery' : ''].join(' ') });
  }
  const skills = getIndexableSkillViews();
  for (const site of getSites()) {
    const reports = skills.filter(view => view.skill.sourceSiteSlug === site.slug)
      .flatMap(({ skill }) => [skill.name, skill.displayName.zh, skill.displayName.en]).join(' ');
    const copy = getSiteCopy(site, lang);
    entries.push({ id: `source:${site.slug}:${lang}`, lang, kind: 'source', title: copy.name, description: copy.tagline,
      href: localizePath(`/resource/${site.resourceSlug}/`, lang), keywords: `${site.name} ${site.summary} ${copy.summary} ${site.tags.join(' ')} ${copy.tags.join(' ')} ${site.category} ${site.type} ${reports}` });
  }
  for (const view of skills) entries.push({ id: `skill:${view.skill.id}:${lang}`, lang, kind: 'skill', title: view.skill.displayName[lang], description: view.skill.summary[lang], href: localizePath(`/skills/${view.skill.id}/`, lang), keywords: `${view.skill.name} ${view.skill.author.name} ${view.skill.tags.join(' ')} ${view.category.label.en} ${view.category.label.zh}` });
  for (const page of PAGES) entries.push({ id: `page:${page.path}:${lang}`, lang, kind: 'page', title: page[lang], description: page.description[lang], href: localizePath(page.path, lang), keywords: page.keywords });
  return entries;
}
