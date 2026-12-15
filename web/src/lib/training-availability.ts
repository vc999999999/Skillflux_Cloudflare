import type { Language } from './i18n';
import type { EvidenceLevel, TrainingManifest, TrainingProfile, TrainingRelease } from './training-schema';

const labels = {
  load_verified: { zh: '已验证加载', en: 'Loading verified' },
  train_verified: { zh: '已跑通微调', en: 'Fine-tuning verified' },
  transfer_verified: { zh: '已验证迁移', en: 'Transfer verified' },
};

export function evidenceLabel(level: EvidenceLevel, lang: Language) {
  return labels[level][lang];
}

/** Never promote a profile from its score. A claimed level also requires matching evidence. */
export function supportsTransfer(report: TrainingProfile['report']): boolean {
  const m = report.metrics;
  return !!m && report.approved && report.evaluation_scope === 'independent_holdout'
    && report.conclusion === 'transfer' && report.without_original_skill && report.independent_replay
    && m.same_conditions && m.preregistered && m.isolated && m.stable && m.regressions_checked && m.regressions_passed
    && m.templates >= 5 && new Set(m.seeds).size >= 3 && m.attempts >= m.templates
    && m.after_rate > m.before_rate && m.ci_pp[0] > Math.max(0, m.threshold_pp);
}

export function profileAvailability(manifest: TrainingManifest, status: TrainingRelease['entry']['status'],
  profile: Omit<TrainingProfile, 'canTrain' | 'canRecommend'>) {
  const { report: r, evidence_level } = profile;
  const trained = r.approved && r.load_verified && r.updated && r.saved && r.reloaded && r.self_tested;
  const independent = manifest.view === 'skill_distilled' && !manifest.requires_original_skill
    && r.without_original_skill && r.independent_replay;
  if (evidence_level !== 'load_verified' && !trained) throw new Error('incomplete training / reload evidence');
  if (evidence_level === 'transfer_verified' && !(trained && independent && supportsTransfer(r))) {
    throw new Error('insufficient independent transfer evidence');
  }
  const canTrain = independent && trained && manifest.allowed_uses.training && manifest.allowed_uses.evaluation
    && evidence_level !== 'load_verified';
  return { canTrain, canRecommend: canTrain && status === 'published' && evidence_level === 'transfer_verified' };
}

export function trainingOverview(releases: TrainingRelease[]) {
  const available = releases.filter(r => r.entry.status === 'published' && r.profiles.some(p => p.canTrain));
  const recommended = (r: TrainingRelease) => r.profiles.some(p => p.canRecommend);
  const capabilities = new Set(available.filter(recommended).flatMap(r => r.entry.capabilities.map(c => c.capability_id)));
  const profiles = new Set<string>();
  for (const r of releases.filter(r => r.entry.status === 'published')) {
    for (const p of r.profiles) {
      const digest = r.manifest.files.find(f => f.path === p.profile_path)!.sha256;
      profiles.add(JSON.stringify([p.base_model, p.revision, p.config.chat_template, digest]));
    }
  }
  const featured = available.sort((a, b) => Number(recommended(b)) - Number(recommended(a))
    || b.entry.published_at.localeCompare(a.entry.published_at)).slice(0, 3);
  return { stats: { reproducible: available.length, transferred: capabilities.size, profiles: profiles.size }, featured };
}
