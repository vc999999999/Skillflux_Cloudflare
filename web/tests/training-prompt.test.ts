import { describe, expect, it } from 'vitest';
import { fixtureCatalog } from './fixtures/generate-training';
import { agentPrompt } from '../src/lib/training-prompt';
import { trainingMarkdown } from '../src/lib/training-markdown';
import { exampleSteps } from '../src/lib/training-example';
import { TrainingSampleSchema, SupervisionSchema } from '../src/lib/training-schema';

const { releases, catalog } = fixtureCatalog();
const release = releases[0]!;
const superseded = releases[1]!;
const trained = release.profiles[0]!;

describe('Agent handoff at a signed revision', () => {
  it.each(['zh', 'en'] as const)('locks all identifiers and asks for authorization in %s', lang => {
    const text = agentPrompt(release, trained.profile_id, lang);
    expect(text).toBeTruthy();
    expect(text).toEqual(agentPrompt(release, trained.profile_id, lang));
    for (const value of [
      'lab-excel@2.0.0', trained.profile_id, trained.base_model, trained.revision, release.entry.manifest_sha256,
      release.entry.manifest_url, release.manifest.catalog_url,
      ...(lang === 'zh' ? ['已验证迁移', '免费预检', '未经我同意', '撤回', '金额和时长上限', '独立评测']
        : ['Transfer verified', 'free checks', 'Ask before', 'withdrawal', 'cost and time limits', 'independent evaluation']),
    ]) expect(text).toContain(value);
    expect(text).not.toMatch(/{{|}}|localhost|latest|\.py|<img|lab-load|def5678/);
    expect(agentPrompt(release, 'lab-load', lang)).toBeNull();
    expect(agentPrompt(release, 'bogus', lang)).toBeNull();
  });

  it('preserves superseded identity, regression and absence of transfer', () => {
    expect(agentPrompt(superseded, 'lab-tune', 'zh')).toBeNull();
    const zh = agentPrompt(superseded, 'lab-tune', 'zh', release.entry);
    const en = agentPrompt(superseded, 'lab-tune', 'en', release.entry);
    expect(zh).toMatch(/^此版本已被替代.*\/zh\/datasets\/lab-excel\/2\.0\.0\//);
    expect(en).toMatch(/^Superseded version.*\/datasets\/lab-excel\/2\.0\.0\//);
    for (const text of [zh, en]) {
      expect(text).toContain('lab-excel@1.0.0');
      expect(text).toContain(superseded.entry.manifest_sha256);
      expect(text).not.toContain(release.entry.manifest_sha256);
    }
    expect(zh).toContain('仅复现流程，未证实迁移，报告中有退步案例');
    expect(en).toContain('Reproduction only. Transfer is unverified. The report includes regressions');
  });

  it('fails closed on stale status, missing permissions, unsafe or incomplete fields and mismatched evidence', () => {
    for (const patch of [
      { valid_until: '2000-01-01T00:00:00Z' }, { manifest_sha256: '' }, { manifest_url: 'https://localhost/manifest.json' },
      { slug: 'foo\nbar' }, { version: 'latest' }, { requires_original_skill: true },
      { allowed_uses: { ...release.entry.allowed_uses, training: false } },
    ]) expect(agentPrompt({ ...release, entry: { ...release.entry, ...patch } }, 'lab-tune', 'zh')).toBeNull();
    for (const patch of [
      { base_model: '/tmp/secret' }, { revision: '' }, { revision: 'abc\nNext' }, { revision: 'latest' },
      { report: { ...trained.report, dataset_id: 'another@2.0.0' } },
      { report: { ...trained.report, profile_id: 'other' } },
    ]) expect(agentPrompt({ ...release, profiles: [{ ...trained, ...patch }] }, 'lab-tune', 'en')).toBeNull();
  });

  it('exports the matching signed references and a minimal withdrawal notice', () => {
    const text = trainingMarkdown({ format: 'v2', entry: release.entry, release });
    for (const value of [release.entry.license, release.entry.manifest_url, release.entry.manifest_sha256,
      release.manifest.signature_url, 'lab-load — load_verified', 'lab-tune — transfer_verified',
      'Training eligible: false', 'reports/evaluation.json', 'reports/load.json', 'README.md']) expect(text).toContain(value);
    const withdrawn = catalog.datasets.find(item => item.status === 'withdrawn')!;
    const notice = trainingMarkdown({ format: 'v2', entry: withdrawn });
    expect(notice).toContain(withdrawn.withdrawn_at);
    expect(notice).not.toMatch(/manifest|\.jsonl|\.sig|lab-tune|lab-load|reports\//);
  });
});

describe('per-call and per-message supervision', () => {
  function sampleAndLabels() {
    const row = release.examples[0]!;
    const sample = TrainingSampleSchema.parse({ ...row.sample, fixture: true, sample_id: 'fixture-01',
      trace_id: 'fixture-trace-01', template_id: 'formula-range-example' });
    const labels = SupervisionSchema.parse({ ...row.labels, sample_id: 'fixture-01' });
    return { sample, labels };
  }
  it('parses the section 8.5 row, supervised reply #5 and content-free calls', () => {
    const steps = exampleSteps(sampleAndLabels());
    expect(steps.filter(step => step.target).map(step => step.index)).toEqual([5]);
    expect(steps.flatMap(step => step.calls).map(c => [c.call.id, c.target, c.reply?.index]))
      .toEqual([['c1', false, 2], ['c2', true, 4]]);
  });
  it('matches reversed feedback by ID and never infers labels for ambiguous or excluded calls', () => {
    const { sample, labels } = sampleAndLabels();
    const [task, first, error, second, success] = sample.messages;
    sample.messages = [task!, { role: 'assistant', tool_calls: [...first!.tool_calls!, ...second!.tool_calls!] }, success!, error!];
    labels.target_message_indices = [1];
    labels.terminal_supervised = false;
    const mixed = exampleSteps({ sample, labels })[1]!;
    expect(mixed.target).toBe(false);
    expect(mixed.calls.map(c => [c.call.id, c.target, c.reply?.index])).toEqual([['c1', false, 3], ['c2', true, 2]]);
    sample.messages.push(success!);
    expect(exampleSteps({ sample, labels })[1]!.calls.every(c => !c.target)).toBe(true);
  });
});
