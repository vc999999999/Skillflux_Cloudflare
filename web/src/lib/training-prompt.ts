import type { Language } from './i18n';
import type { TrainingEntry, TrainingProfile, TrainingRelease } from './training-schema';
import { evidenceLabel } from './training-availability';

// Every interpolation is a signed identifier, a known label or a URL constructed
// from those identifiers. Never interpolate task text, reports or commands.
const origin = 'https://skillflux.app';
const catalog = `${origin}/data/v2/catalog.json`;
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const versionPattern = /^\d+\.\d+\.\d+$/;
const modelPattern = /^[\w-][\w.-]*(?:\/[\w-][\w.-]*)*$/;

export function regressionWarning({ report }: TrainingProfile) {
  return report.conclusion === 'regression' || !!report.metrics?.regressions.length
    || !!(report.metrics && report.metrics.after_rate < report.metrics.before_rate);
}

export function agentPrompt(release: TrainingRelease, profileId: string, lang: Language, current?: TrainingEntry) {
  const { entry, manifest } = release;
  const profile = release.profiles.find(item => item.profile_id === profileId);
  if (!profile?.canTrain || !entry.allowed_uses?.training || !entry.allowed_uses.evaluation
    || !manifest?.allowed_uses?.training || !manifest.allowed_uses.evaluation
    || entry.review_status !== 'approved' || !entry.distribution_authorized
    || entry.requires_original_skill || entry.view !== 'skill_distilled' || entry.data_mode !== 'production'
    || !(Date.parse(entry.valid_until) > Date.now()) || !['published', 'superseded'].includes(entry.status)) return null;

  const { base_model, revision, evidence_level, report } = profile;
  const { slug, version, manifest_url, manifest_sha256 } = entry;
  const dataset = `${slug}@${version}`;
  if (!slug || !version || !base_model || !revision || !profileId || !report
    || !slugPattern.test(slug) || !versionPattern.test(version) || !slugPattern.test(profileId)
    || !modelPattern.test(base_model) || !/^[\w-][\w.-]*$/.test(revision)
    || [slug, base_model, revision, profileId].some(v => /(?:^|[./_-])(?:latest|localhost)(?:$|[./_-])/i.test(v))
    || !/^[a-f0-9]{64}$/.test(manifest_sha256) || manifest.catalog_url !== catalog
    || manifest.slug !== slug || manifest.version !== version || !manifest.signing_key_id
    || manifest.signature_url !== `${origin}/data/v2/datasets/${slug}/${version}/manifest.sig`
    || manifest_url !== `${origin}/data/v2/datasets/${slug}/${version}/manifest.json`
    || !['train_verified', 'transfer_verified'].includes(evidence_level)
    || report.dataset_id !== dataset || report.profile_id !== profileId || report.base_model !== base_model
    || report.revision !== revision || report.method !== profile.method || !report.approved) return null;

  const zh = lang === 'zh';
  let notice = '';
  if (entry.status === 'superseded') {
    if (!current || current.slug !== slug || current.status !== 'published' || !versionPattern.test(current.version)
      || current.version === version) return null;
    const next = `${origin}${zh ? '/zh' : ''}/datasets/${slug}/${current.version}/`;
    notice = zh ? `此版本已被替代，参见当前版 ${next}。复现时保留原版本。\n\n`
      : `Superseded version. See the current version at ${next}. Keep the requested version for reproduction.\n\n`;
  }
  let evidence = evidenceLabel(evidence_level, lang);
  if (evidence_level === 'train_verified') {
    evidence += zh ? '，仅复现流程，未证实迁移' : '. Reproduction only. Transfer is unverified';
  }
  if (regressionWarning(profile)) evidence += zh ? '，报告中有退步案例' : '. The report includes regressions';
  return notice + (zh
    ? `请用 SkillFlux 数据包 ${dataset}，配置 ${profileId}，目标模型 ${base_model} 的 ${revision} 修订。固定清单为 ${manifest_url}，SHA-256 为 ${manifest_sha256}。请先从 ${catalog} 核对版本状态、可信签名、授权、依赖、可用算力与预计费用，再告诉我能否运行、预计用时和输出位置。当前证据为“${evidence}”。

先做免费预检。未经我同意，不上传数据或模型，不提交付费任务。付费前确认金额和时长上限，任一上限将到时停止，费用不明时先说明。版本撤回、状态过期或无法确认、校验失败、授权或模型不匹配时停止。

我授权执行后，请按配套说明校验文件、检查训练标签并评测基座，再微调、保存和重新加载适配器。训练前后都不加载原 Skill，用相同工具和公开自测题对照。列出变化、失败案例、实际费用与产物位置。请把这次自测和发布方的独立评测分开报告。`
    : `Use SkillFlux dataset ${dataset}, profile ${profileId}, with ${base_model} at revision ${revision}. The manifest is ${manifest_url} and its SHA-256 is ${manifest_sha256}. Check ${catalog} for status. Verify the signature, permissions, dependencies and available hardware. The reported evidence level is “${evidence}”. Estimate cost and duration and show the output location.

Start with free checks only. Ask before uploading data or models or starting paid work. Confirm cost and time limits before spending. Stop before reaching either limit. Pause on unknown cost, withdrawal, expired or uncertain status, integrity failure, incompatible terms or model mismatch.

Once authorized, verify the files and training labels, evaluate the base model, fine-tune, save and reload the adapter. Use the same tools and public tasks before and after training without the original Skill. Report changes, failures, cost and output paths. Keep public self-tests separate from the publisher’s independent evaluation.`);
}
