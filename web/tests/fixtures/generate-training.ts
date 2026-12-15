/** Synthetic, signed test inputs only. No production key, training or model claims. */
import { generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTrainingCatalog, TRAINING_CATALOG_URL } from '../../src/lib/training-catalog';
import { sha256Text } from '../../src/lib/releases';
import type { TrainingExample, TrainingManifest, TrainingProfile, TrainingRelease } from '../../src/lib/training-schema';

type Scenario = 'train' | 'transfer' | 'withdrawn';
type Fixture = {
  manifest: TrainingManifest;
  raw: Map<string, Buffer>;
  registry: Record<string, unknown>;
  signature: Buffer;
};
type Mutation = Partial<Record<'beforeHash' | 'beforeSign' | 'afterSign', (fixture: Fixture) => void>>;
const slug = 'lab-excel';
const sourceId = 'lab-excel-source';
const skillId = 'lab-excel-skill';
const keyId = 'lab-signing-key';
const origin = 'https://skillflux.app';
const localized = (zh: string, en: string) => ({ zh, en });
const json = (value: unknown) => JSON.stringify(value) + '\n';
const jsonLines = (rows: unknown[]) => rows.map(json).join('');
const approval = { review_status: 'approved', review_ref: 'lab-review', public_scope: 'public' };

function example(id: string, trace: string, publicTrace: boolean): TrainingExample {
  const call = (id: string, path: string) => ({
    id, type: 'function' as const, function: { name: 'read', arguments: { path } },
  });
  return {
    sample: {
      sample_id: id, trace_id: trace, task_id: 'check-total', template_id: 'formula-range',
      split: 'train', view: 'skill_distilled', skill_type: 'knowledge_sop', fixture: false,
      tools: [{ type: 'function', function: { name: 'read', parameters: {
        type: 'object', properties: { path: { type: 'string' } }, required: ['path'],
      } } }],
      messages: [
        { role: 'user', content: publicTrace ? '读取 formulas.txt。明细是 B2 到 B9，哪一行漏算了？'
          : 'Which row is missing from the total of B2:B9? <img src=x onerror="window.labInjected=true">' },
        { role: 'assistant', tool_calls: [call('c1', 'formula.txt')] },
        { role: 'tool', tool_call_id: 'c1', content: '文件不存在' },
        { role: 'assistant', tool_calls: [call('c2', 'formulas.txt')] },
        { role: 'tool', tool_call_id: 'c2', content: 'B10 = SUM(B2:B8)' },
        { role: 'assistant', content: '漏算了第 9 行。合计公式应为 =SUM(B2:B9)。' },
      ],
    },
    labels: { sample_id: id, target_message_indices: [3, 5], target_call_ids: ['c2'],
      excluded_calls: [{ call_id: 'c1', reason: 'wrong_path' }], terminal_supervised: true },
    lineage: { sample_id: id, trace_id: trace, trace_url: publicTrace ? origin + '/traces/' + trace + '/' : null,
      source_id: sourceId, skill_id: skillId, transformation_version: '2.0',
      independent_replay: true, truncated: false, verification_id: id + '-check' },
    verification: { verification_id: id + '-check', approved: true, originals_public: false,
      summary: localized('模拟核验确认修复后合计覆盖第 9 行。', 'Simulated replay confirmed row 9 is included.') },
  };
}

function buildVersion(version: string, transfer: boolean, privateKey: ReturnType<typeof generateKeyPairSync>['privateKey'],
  mutate: Mutation) {
  const root = origin + '/data/v2/datasets/' + slug + '/' + version + '/';
  const raw = new Map<string, Buffer>();
  const put = (path: string, value: unknown) => raw.set(path, Buffer.from(typeof value === 'string' ? value : json(value)));
  const examples = [example('lab-total', 'lab-total-run', true)];
  if (version === '2.0.0') examples.push(example('lab-restricted', 'lab-restricted-run', false));
  const n = examples.length;
  const manifest: TrainingManifest = {
    schema_version: 2, slug, version, data_mode: 'production',
    published_at: version === '2.0.0' ? '2026-12-14T00:00:00Z' : '2026-12-01T00:00:00Z',
    view: 'skill_distilled', requires_original_skill: false,
    required_tools: ['read'], runtime_dependencies: ['Python 3.12', 'openpyxl 3.1.5'],
    grading_dependencies: ['LibreOffice 25.2'], dependency_licenses: ['Python PSF', 'openpyxl MIT', 'LibreOffice MPL-2.0'],
    license: 'Lab-Research-Only', license_summary: localized('仅供本地研究，不可商用或再分发。', 'Local research only. No commercial use or redistribution.'),
    allowed_uses: { training: true, evaluation: true, commercial: false, redistribution: false },
    splits: {
      train: { paths: ['data/train.jsonl'], unique_samples: n, template_count: 1 },
      preview: { paths: ['data/preview.jsonl'], unique_samples: n, template_count: 1 },
      validation: { paths: ['data/validation.jsonl'], unique_samples: 1, template_count: 1 },
      self_test: { paths: ['evaluation/tasks.jsonl'], unique_samples: 1, template_count: 1 },
    },
    profiles: [], files: [], default_profile_id: 'lab-tune', signing_key_id: keyId,
    catalog_url: TRAINING_CATALOG_URL, signature_url: root + 'manifest.sig',
    changelog: localized('增加合计行修复示例。', 'Added a total-row repair example.'),
  };
  const card: TrainingRelease['card'] = {
    title: localized('Excel 公式检查与修复', 'Excel formula checks and repair'),
    description: localized('隔离测试数据，所有指标均为模拟值。', 'Isolated test data. All results are simulated.'),
    capabilities: [{ capability_id: 'excel-formulas', name: localized('Excel 公式检查', 'Excel formula checks') }],
    languages: ['zh', 'en'], task_types: ['formula-repair'],
    task: localized('检查合计范围，定位漏算行并核对结果。', 'Check totals, identify omitted rows and verify the correction.'),
    limitations: localized('仅覆盖数字求和，不含宏和外部链接。', 'Numeric sums only. No macros or external links.'),
  };
  put('dataset_card.json', card);
  put('README.md', '# Isolated lab\nSynthetic UI test only. Do not run.\nCheck the locked dependencies, prepare, evaluate the base, train, save, reload and self-test.\n');
  put('LICENSE', 'Lab-Research-Only. No commercial use or redistribution.\n');
  put('data/train.jsonl', jsonLines(examples.map(e => e.sample)));
  put('data/preview.jsonl', jsonLines(examples.map(e => e.sample)));
  put('data/validation.jsonl', { ...examples[0]!.sample, split: 'validation', template_id: 'validation-template', sample_id: 'lab-validation',
    messages: [{ role: 'user', content: 'Sum rows C4 to C8.' }, { role: 'assistant', content: '=SUM(C4:C8)' }] });
  put('labels/supervision.jsonl', jsonLines(examples.map(e => e.labels)));
  put('evidence/lineage.jsonl', jsonLines(examples.map(e => e.lineage)));
  put('evidence/verification.jsonl', jsonLines(examples.map(e => e.verification)));
  put('evaluation/tasks.jsonl', { task_id: 'lab-eval', template_id: 'lab-self-test', input: 'inputs/formulas.txt', grader: 'graders/sum.py' });
  put('evaluation/inputs/formulas.txt', 'D6=SUM(D1:D4)\n');
  for (const path of ['scripts/prepare.py', 'scripts/train.py', 'scripts/evaluate.py', 'evaluation/graders/sum.py']) {
    put(path, '# Isolated lab placeholder for ' + path + '. No actual training or evaluation.\n');
  }
  const quality: TrainingRelease['quality'] = {
    runs: 4, passed: 2, graded: 3, rejected: 1, eligible_train: n, supervised_tokens: { 'lab-tune': 128 * n, 'lab-load': null },
    natural_recoveries: 1, synthetic_fraction: 1, rejection_reasons: ['ungraded'], batches: ['lab-batch'], missing: ['1 ungraded'],
    deduplication: localized('按训练分区样本 ID 去重。', 'Unique sample IDs in train.'),
  };
  put('reports/quality.json', quality);
  for (const trained of [true, false]) {
    const model = trained ? { profile_id: 'lab-tune', base_model: 'Lab/Student-4B', revision: 'abc1234', method: 'LoRA' }
      : { profile_id: 'lab-load', base_model: 'Lab/Student-1B', revision: 'def5678', method: 'SFT' };
    const prefix = 'profiles/' + model.profile_id + '/';
    const profile_path = prefix + 'profile.json';
    const recipe_path = prefix + 'recipe.yaml';
    const report_path = trained ? 'reports/evaluation.json' : 'reports/load.json';
    manifest.profiles.push({ ...model, profile_path, recipe_path, report_path, evidence_level: !trained
      ? 'load_verified' : transfer ? 'transfer_verified' : 'train_verified' });
    const config: TrainingProfile['config'] = {
      ...model, tokenizer: model.base_model + '@' + model.revision, chat_template: trained ? 'lab-chat-4' : 'lab-chat-1',
      context_limit: trained ? 4096 : 2048, tool_protocol: 'JSON function calls', hardware: trained ? '1 × Lab GPU' : 'CPU',
      environment: 'Linux 6.8', dependencies: ['Python 3.12'], output_path: 'outputs/' + model.profile_id,
      cost_usd: trained ? 1.5 : null, vram_gb: trained ? 12 : null, duration_minutes: trained ? 25 : null,
      unknown_reason: trained ? null : localized('仅完成加载验证。', 'Only loading was tested.'),
      commands: {
        prepare: 'python scripts/prepare.py --profile ' + profile_path,
        evaluate_base: trained ? 'python scripts/evaluate.py --profile ' + profile_path + ' --base' : null,
        train: trained ? 'python scripts/train.py --recipe ' + recipe_path + ' --save outputs/lab-tune' : null,
        reload_and_test: trained ? 'python scripts/evaluate.py --adapter outputs/lab-tune --self-test' : null,
      },
    };
    put(profile_path, config);
    put(recipe_path, 'method: ' + model.method + '\nparameters:\n  learning_rate: 0.0001\n  epochs: 2\n');
    put(prefix + 'requirements.lock', 'openpyxl==3.1.5\n');
    const report: TrainingProfile['report'] = {
      ...model, dataset_id: slug + '@' + version, experiment_id: 'lab-' + model.profile_id + '-' + version,
      data_sha256: sha256Text(raw.get('data/train.jsonl')!), profile_sha256: sha256Text(raw.get(profile_path)!),
      recipe_sha256: sha256Text(raw.get(recipe_path)!), approved: true, load_verified: true,
      updated: trained, saved: trained, reloaded: trained, self_tested: trained, independent_replay: true,
      without_original_skill: true, evaluation_scope: trained ? 'independent_holdout' : 'none',
      conclusion: !trained ? 'unmeasured' : transfer ? 'transfer' : 'regression',
      limitations: localized('隔离测试，结果为模拟值。', 'Simulated data for isolated testing.'),
      metrics: !trained ? null : {
        before_passed: 30, after_passed: transfer ? 42 : 27, attempts: 60, ungraded: 2, before_rate: 0.5,
        after_rate: transfer ? 0.7 : 0.45, aggregation: 'pooled', ci_pp: transfer ? [9, 31] : [-12, 2],
        threshold_pp: 5, seeds: [4, 8, 15], templates: 6, grader: 'sum-v2', budget: '5 calls / 60 s',
        tools: ['read'], task_scope: localized('不同结构的表格合计', 'Totals on unseen spreadsheet layouts'),
        regressions: transfer ? [] : ['Merged rows'], stable: transfer, regressions_checked: true, regressions_passed: transfer,
        isolated: true, preregistered: true, same_conditions: true,
      },
    };
    put(report_path, report);
  }
  const registry = { slug, version, ...approval, status: version === '2.0.0' ? 'published' : 'superseded',
    distribution_authorized: true, valid_until: '2099-01-01T00:00:00Z', manifest_sha256: '' };
  const fixture: Fixture = { manifest, raw, registry, signature: Buffer.alloc(0) };
  mutate.beforeHash?.(fixture);
  const types: Record<string, string> = { jsonl: 'application/x-ndjson', json: 'application/json', md: 'text/markdown', yaml: 'application/yaml' };
  for (const [path, bytes] of raw) {
    const role = path.split('/').at(-1)!.split('.')[0]!;
    manifest.files.push({ path, role, url: root + path, media_type: types[path.split('.').at(-1)!] ?? 'text/plain',
      authorized: true, sha256: sha256Text(bytes), bytes: bytes.length });
  }
  mutate.beforeSign?.(fixture);
  const original = Buffer.from(JSON.stringify(manifest, null, 4) + '\n');
  registry.manifest_sha256 = sha256Text(original);
  fixture.signature = sign(null, original, privateKey);
  mutate.afterSign?.(fixture);
  raw.set('manifest.json', original);
  raw.set('manifest.sig', fixture.signature);
  return fixture;
}

function writeFixture(dir: string, scenario: Scenario, mutate: Mutation = {}) {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const save = (path: string, bytes: string | Buffer) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytes);
  };
  // A separate source and report prevent even local builds from attributing test results to a real publisher.
  const sourcePath = join(dir, '../sites.json');
  const sites = existsSync(sourcePath) ? JSON.parse(readFileSync(sourcePath, 'utf8')) : [];
  const date = '2026-12-01';
  const repo = 'https://github.com/skillflux-lab.invalid/sheets';
  const summary = localized('仅用于隔离测试的电子表格来源，不代表任何真实发布方或实测结论。',
    'Synthetic spreadsheet source for isolated testing. No real publisher or measured result is represented.');
  sites.push({ id: sourceId, slug: sourceId, name: 'Lab Sheets · Test only', canonicalUrl: repo, displayUrl: repo.slice(8),
    tags: ['Agent Skills'], category: 'repo', language: ['en', 'zh'], region: 'global', type: 'Skill repository',
    scale: '1 Skill', pricing: 'free', tagline: 'Excel · 隔离测试', summary: summary.zh, aiSummary: summary.en,
    featured: false, recommended: false, trustLevel: 'emerging', status: 'active', sourceUrls: [repo],
    addedAt: date, updatedAt: date });
  save(sourcePath, json(sites));
  const commitSha = sha256Text(skillId).slice(0, 40);
  save(join(dir, '../skills/' + skillId + '.json'), json({
    schema: 'skillflux-skill/v1', id: skillId, name: 'lab-sheet', displayName: localized('表格校验（隔离测试）', 'Sheet checks (test only)'),
    summary, upstreamDescription: summary.en, source: { repo, path: 'lab-sheet', commitSha, pinnedAt: date },
    author: { name: 'Lab Sheets' }, license: { spdx: null, raw: 'Testing only', file: null }, sourceSiteSlug: sourceId,
    category: 'documents', tags: ['xlsx'], status: 'listed', addedAt: date, updatedAt: date,
  }));
  save(join(dir, '../health/' + skillId + '.json'), json({
    schema: 'skillflux-health/v1', skillId, commitSha, checkerVersion: '1.0.0', changedAt: date, resultHash: sha256Text(summary.en),
    checks: [{ id: 'frontmatter.description', status: 'info', value: null, detail: 'Isolated test only.' }],
    flags: [], metrics: { descriptionChars: summary.en.length, bodyTokensApprox: 0, bodyLines: 0, fileCount: 1,
      totalBytes: summary.en.length, scriptCount: 0, lastCommitAt: null, commitsSincePin: null },
    repo: { stars: null, archived: null, checkedAt: date },
  }));
  save(join(dir, '../training-trust.json'), json({ keys: [{
    id: keyId, public_key: publicKey.export({ format: 'pem', type: 'spki' }).toString(),
    valid_from: '2026-01-01T00:00:00Z', valid_until: '2099-01-01T00:00:00Z', revoked: false,
  }], origins: [] }));
  const datasets: Record<string, unknown>[] = [];
  const add = (version: string, transfer: boolean, mutation: Mutation = {}) => {
    const { registry, raw } = buildVersion(version, transfer, privateKey, mutation);
    datasets.push(registry);
    for (const [path, bytes] of raw) save(join(dir, slug, version, path), bytes);
  };
  const withdraw = (version: string) => datasets.push({
    slug, version, ...approval, status: 'withdrawn', withdrawn_at: '2026-12-14T09:30:00Z',
    reason: localized('测试素材授权已撤销。', 'Test material authorization revoked.'),
    replacement_url: origin + '/datasets/' + slug + '/2.0.0/',
  });
  add('2.0.0', scenario !== 'train', mutate);
  if (scenario === 'transfer') add('1.0.0', false);
  if (scenario === 'withdrawn') withdraw('1.0.0');
  if (scenario !== 'train') withdraw('0.9.0');
  save(join(dir, 'registry.json'), json({ schema_version: 2, generated_at: '2026-12-15T00:00:00Z', datasets }));
}

export function fixtureCatalog(scenario: Scenario = 'transfer', mutation: Mutation = {}, prepare?: (dir: string) => void) {
  const parent = mkdtempSync(join(tmpdir(), 'training-test-'));
  try {
    const dir = join(parent, 'training');
    writeFixture(dir, scenario, mutation);
    prepare?.(dir);
    return loadTrainingCatalog(dir);
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(import.meta.dirname, '../../..');
  const scenario = process.argv[2];
  if ((scenario !== 'train' && scenario !== 'transfer' && scenario !== 'withdrawn')
    || existsSync(join(root, '.git')) || readFileSync(join(root, '.isolated-training'), 'utf8') !== scenario) {
    throw new Error('Use the isolated build script.');
  }
  writeFixture(join(root, 'web/data/training'), scenario);
}
