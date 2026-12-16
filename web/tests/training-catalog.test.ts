import { readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { checkPublished, verifyRemote } from '../scripts/validate-training';
import { getReleaseBundle, sha256Text } from '../src/lib/releases';
import { getTrainingCatalog } from '../src/lib/training-catalog';
import { supportsTransfer } from '../src/lib/training-availability';
import { trainingSchemas, type TrainingProfile } from '../src/lib/training-schema';
import { fixtureCatalog } from './fixtures/generate-training';

type Mutation = NonNullable<Parameters<typeof fixtureCatalog>[1]>;
const mutateReport = (edit: (report: TrainingProfile['report']) => void): Mutation => ({
  beforeHash({ raw }) {
    const path = 'reports/evaluation.json';
    const report = JSON.parse(raw.get(path)!.toString());
    edit(report);
    raw.set(path, Buffer.from(JSON.stringify(report)));
  },
});
const rewrite = (path: string, from: string, to: string): Mutation => ({
  beforeHash({ raw }) {
    const original = raw.get(path)!.toString();
    if (!original.includes(from)) throw new Error('test input mismatch');
    raw.set(path, Buffer.from(original.replace(from, to)));
  },
});

describe('signed v2 catalog and immutable public data', () => {
  it('H01: an empty registry publishes a machine-readable zero and no fake packages', () => {
    const { files, catalog, releases, stats, featured } = fixtureCatalog('train', {}, dir => {
      writeFileSync(join(dir, 'registry.json'), JSON.stringify({
        schema_version: 2, generated_at: '2026-12-15T00:00:00Z', datasets: [],
      }));
    });
    expect(catalog.datasets).toEqual([]);
    expect(releases).toEqual([]);
    expect(featured).toEqual([]);
    expect(stats).toEqual({ reproducible: 0, transferred: 0, profiles: 0 });
    expect(files.map(f => f.path)).toEqual(['v2/catalog.json']);
    expect(JSON.parse(Buffer.from(files[0]!.bytes).toString())).toEqual(catalog);
    expect(getReleaseBundle().manifest.data_mode).toBe('demo');
  });

  it('H02: fine-tuning can be reproduced even with a negative result and a simultaneous v1 demo', () => {
    const { releases, stats, featured } = fixtureCatalog('train');
    expect(stats).toEqual({ reproducible: 1, transferred: 0, profiles: 2 });
    expect(featured).toEqual(releases);
    expect(featured[0]!.profiles[0]).toMatchObject({ canTrain: true, canRecommend: false,
      report: { conclusion: 'regression', metrics: { ungraded: 2, regressions: ['Merged rows'] } } });
    expect(getTrainingCatalog().releases.some(r => r.entry.slug === 'lab-excel')).toBe(false);
  });

  it('keeps workbook verification separate from fine-tuning and transfer evidence', () => {
    const { releases, featured } = getTrainingCatalog();
    const edition = releases.find(r => r.entry.slug === 'xlsx-live-formulas' && r.entry.version === '0.1.0')!;
    expect(edition.entry).toMatchObject({ evidence_level: 'load_verified', license: 'CC-BY-4.0',
      manifest_sha256: 'b1c0b4d2d8e5ecc41dd93d2aceeb3e7b0c333a214226111225ff6669f7751dbe' });
    expect(edition.profiles[0]).toMatchObject({ canTrain: false, canRecommend: false, report: {
      conclusion: 'unmeasured', updated: false, metrics: null,
    } });
    expect(featured).not.toContain(edition);
    const { cases, ...evidence } = edition.workbooks!;
    expect(evidence).toMatchObject({ calls: 37, checks: 542, extra: 94, replays: 26, zh: 13, en: 13 });
    expect(cases.filter(c => c.split === 'train')).toHaveLength(21);
    expect(cases.filter(c => c.split === 'validation')).toHaveLength(5);
    expect(new Set(cases.map(c => c.file.path))).toEqual(new Set(
      edition.manifest.files.filter(f => f.role === 'cases').map(f => f.path)));
    expect(edition.examples).toHaveLength(3);
    for (const { sample, lineage } of edition.examples) {
      expect(cases.some(c => c.id === sample.sample_id && c.split === 'train')).toBe(true);
      expect(lineage).toMatchObject({ skill_id: 'anthropics-skills-xlsx',
        trace_url: 'https://skillflux.app/traces/' + sample.trace_id + '/' });
    }
  });

  it('D01: original file bytes, manifest hash, detached binary signature and public whitelist agree', () => {
    const { files, catalog, releases } = fixtureCatalog();
    expect(new Set(files.map(f => f.path)).size).toBe(files.length);
    for (const { manifest, entry } of releases) {
      const bytes = (url: string) => files.find(f => '/data/' + f.path === new URL(url).pathname)!.bytes;
      expect(sha256Text(bytes(entry.manifest_url))).toBe(entry.manifest_sha256);
      expect(bytes(manifest.signature_url).length).toBe(64);
      expect(JSON.parse(Buffer.from(bytes(entry.manifest_url)).toString())).toEqual(manifest);
      for (const f of manifest.files) {
        expect(sha256Text(bytes(f.url))).toBe(f.sha256);
        expect(bytes(f.url).length).toBe(f.bytes);
      }
    }
    expect(JSON.stringify(catalog)).not.toMatch(/review_ref|public_key|public_scope|lab-review/);
    for (const type of Object.values(trainingSchemas)) expect(z.toJSONSchema(type)).toHaveProperty('$schema');
  });

  it('D02: top-level evidence belongs to the chosen default, not the best profile', () => {
    const { releases, stats } = fixtureCatalog('transfer', {
      beforeSign: ({ manifest }) => { manifest.default_profile_id = 'lab-load'; },
    });
    expect(releases[0]!.entry.evidence_level).toBe('load_verified');
    expect(releases[0]!.entry.profiles_summary.map(p => [p.canTrain, p.canRecommend])).toEqual([[true, true], [false, false]]);
    expect(stats).toEqual({ reproducible: 1, transferred: 1, profiles: 2 });
    expect(releases[1]!.profiles[0]).toMatchObject({ canTrain: true, canRecommend: false });
  });

  it('D04: trace and sample references resolve, with no URL to restricted evidence', () => {
    const { examples } = fixtureCatalog().releases[0]!;
    expect(examples[0]!.lineage.trace_url).toBe('https://skillflux.app/traces/lab-total-run/');
    expect(examples[0]!.lineage).toMatchObject({ source_id: 'lab-excel-source', skill_id: 'lab-excel-skill' });
    expect(examples[1]!.lineage.trace_url).toBeNull();
    expect(examples[1]!.verification).toMatchObject({ originals_public: false, approved: true });
    expect(examples[1]!.sample.messages[0]!.content).toContain('<img');
  });

  it('D04: non-preview lineage still contributes public relations without restricted identifiers or text', () => {
    const release = fixtureCatalog('train', { beforeHash({ manifest, raw }) {
      manifest.splits.preview.unique_samples = 1;
      const first = raw.get('data/preview.jsonl')!.toString().split('\n')[0]!;
      raw.set('data/preview.jsonl', Buffer.from(first + '\n'));
    } }).releases[0]!;
    expect(release.examples).toHaveLength(1);
    expect(release.relations).toEqual([
      { source_id: 'lab-excel-source', skill_id: 'lab-excel-skill', trace_id: 'lab-total-run' },
      { source_id: 'lab-excel-source', skill_id: 'lab-excel-skill', trace_id: null },
    ]);
    expect(JSON.stringify(release.relations)).not.toMatch(/restricted|messages|tool_call/);
  });

  it('D05: teacher success, self-tests, unreviewed and weak independent reports cannot justify transfer', () => {
    const { report } = fixtureCatalog().releases[0]!.profiles[0]!;
    const insufficient = { ...report, metrics: { ...report.metrics!, templates: 4 } };
    expect([supportsTransfer({ ...report, evaluation_scope: 'teacher' }),
      supportsTransfer({ ...report, evaluation_scope: 'public_self_test' }),
      supportsTransfer(insufficient), supportsTransfer(report)]).toEqual([false, false, false, true]);
    for (const weak of [{ stable: false }, { isolated: false }, { preregistered: false },
      { same_conditions: false }, { regressions_checked: false }, { regressions_passed: false }, { seeds: [1, 2] },
      { threshold_pp: 9 }, { ci_pp: [0, 8] as [number, number] }]) {
      expect(supportsTransfer({ ...report, metrics: { ...report.metrics!, ...weak } })).toBe(false);
    }
  });

  it('training and evaluation rights remain independent of distribution permission', () => {
    const { stats, featured, releases } = fixtureCatalog('train', {
      beforeSign: ({ manifest }) => { manifest.allowed_uses.training = false; },
    });
    expect(stats.reproducible).toBe(0);
    expect(featured).toEqual([]);
    expect(releases[0]!.profiles[0]!.canTrain).toBe(false);
  });

  it('A04: withdrawal clears all files and sensitive fields even when stale files exist on disk', () => {
    const { files, catalog, releases } = fixtureCatalog('withdrawn', {}, dir => {
      writeFileSync(join(dir, 'unregistered.json'), 'unpublished');
    });
    const withdrawn = catalog.datasets.find(d => d.version === '1.0.0')!;
    expect(Object.keys(withdrawn).sort()).toEqual(['page_url', 'reason', 'replacement_url', 'slug', 'status', 'version', 'withdrawn_at']);
    expect(files.some(f => f.path.includes('/1.0.0/') || f.path.includes('unregistered'))).toBe(false);
    expect(releases.map(r => r.entry.version)).toEqual(['2.0.0']);
  });
});

describe('A03 and S02: malformed inputs fail closed before yielding a catalog or files', () => {
  const cases: [string, Mutation, RegExp][] = [
    ['candidate', { beforeHash: f => { f.registry.status = 'candidate'; } }, /registry.json/],
    ['expired approval', { beforeHash: f => { f.registry.valid_until = '2020-01-01T00:00:00Z'; } }, /expired/],
    ['missing review', { beforeHash: f => { delete f.registry.review_ref; } }, /registry.json/],
    ['distribution denied', { beforeHash: f => { f.registry.distribution_authorized = false; } }, /registry.json/],
    ['v1 slug collision', { beforeHash: f => { f.registry.slug = getReleaseBundle().datasets[0]!.slug; } }, /v1 slug/],
    ['manifest digest', { afterSign: f => { f.registry.manifest_sha256 = 'a'.repeat(64); } }, /SHA-256/],
    ['invalid signature', { afterSign: f => { f.signature.fill(0); } }, /manifest.sig/],
    ['unknown key', { beforeSign: f => { f.manifest.signing_key_id = 'other'; } }, /signing_key_id/],
    ['corrupted payload', { afterSign: f => { f.raw.set('LICENSE', Buffer.from('bad')); } }, /LICENSE/],
    ['duplicate path', { beforeSign: f => { f.manifest.files.push(f.manifest.files[0]!); } }, /duplicate/],
    ['file authorization absent', { beforeSign: f => { Reflect.deleteProperty(f.manifest.files[0]!, 'authorized'); } }, /authorized/],
    ['invalid path', { beforeSign: f => { f.manifest.files[0]!.path = '../bad'; } }, /path/],
    ['invalid URL', { beforeSign: f => { f.manifest.files[0]!.url = 'https://skillflux.app.evil.invalid/a'; } }, /unapproved/],
    ['missing config', { beforeHash: f => { f.raw.delete('profiles/lab-tune/profile.json'); } }, /profile.json/],
    ['unknown grader', rewrite('evaluation/tasks.jsonl', 'sum.py', 'missing.py'), /grader/],
    ['unpinned alias', { beforeHash: f => { f.registry.slug = 'latest'; } }, /unpinned/],
    ['unknown default', { beforeSign: f => { f.manifest.default_profile_id = 'missing'; } }, /default_profile_id/],
    ['duplicate profile', { beforeSign: f => { f.manifest.profiles.push(f.manifest.profiles[0]!); } }, /duplicate profile_id/],
    ['foreign report', mutateReport(r => { r.dataset_id = 'other@2.0.0'; }), /digest mismatch/],
    ['foreign model', mutateReport(r => { r.revision = 'unknown'; }), /revision/],
    ['no reload', mutateReport(r => { r.reloaded = false; }), /reload/],
    ['weak holdout', mutateReport(r => { r.metrics!.templates = 4; }), /transfer/],
    ['teacher comparison', mutateReport(r => { r.evaluation_scope = 'teacher'; }), /transfer/],
    ['self-test only', mutateReport(r => { r.evaluation_scope = 'public_self_test'; }), /transfer/],
    ['demo row', rewrite('data/train.jsonl', '"fixture":false', '"fixture":true'), /fixture/],
    ['duplicate sample', rewrite('data/train.jsonl', 'lab-restricted', 'lab-total'), /duplicate sample/],
    ['private path', rewrite('README.md', 'Isolated', '/Users/not-for-logs/private'), /restricted/],
    ['hidden test', rewrite('README.md', 'Isolated', 'hidden_test'), /restricted/],
    ['secret', rewrite('README.md', 'Isolated', 'sk-not-for-logs-aaaaaaaaaaaaaa'), /restricted/],
    ['missing link', rewrite('evidence/lineage.jsonl', 'lab-total-run/', 'no-url/'), /trace_url/],
    ['unknown source', rewrite('evidence/lineage.jsonl', 'lab-excel-source', 'other-source'), /source_id/],
    ['private asset', rewrite('data/preview.jsonl', 'formula.txt', 'scripts/recalc.py'), /Skill dependency/],
    ['active file', { beforeHash: f => { f.raw.set('raw.html', Buffer.from('<script>alert(1)</script>')); } }, /active content/],
    ['wrong label', rewrite('labels/supervision.jsonl', '"c2"', '"wrong"'), /supervision/],
    ['oversized preview', rewrite('data/preview.jsonl', 'formula.txt', 'x'.repeat(131072)), /128 KiB/],
  ];
  it.each(cases)('%s', (_label, mutation, expected) => {
    let output;
    try {
      output = fixtureCatalog('transfer', mutation);
      expect.fail('unexpected catalog');
    } catch (error) {
      expect((error as Error).message).toMatch(expected);
      expect((error as Error).message).not.toContain('not-for-logs');
    }
    expect(output).toBeUndefined();
  });
  it('never falls back to an empty registry', () => {
    expect(() => fixtureCatalog('train', {}, dir => unlinkSync(join(dir, 'registry.json')))).toThrow(/registry.json/);
    expect(() => fixtureCatalog('train', {}, dir => writeFileSync(join(dir, 'registry.json'), 'not JSON'))).toThrow(/registry.json/);
    expect(() => fixtureCatalog('train', {}, dir => {
      const path = join(dir, 'registry.json');
      const registry = JSON.parse(readFileSync(path, 'utf8'));
      registry.datasets.push(registry.datasets[0]);
      writeFileSync(path, JSON.stringify(registry));
    })).toThrow(/duplicate version/);
  });
});

it('A04: deploy preflight rejects replacements in place, missing old records and rollback of withdrawals', async () => {
  const { catalog } = fixtureCatalog();
  const live = async () => Response.json(catalog);
  await checkPublished(catalog, live);
  const changed = structuredClone(catalog);
  Object.assign(changed.datasets[0]!, { manifest_sha256: 'f'.repeat(64) });
  await expect(checkPublished(changed, live)).rejects.toThrow(/immutable/);
  await expect(checkPublished({ ...catalog, datasets: [] }, live)).rejects.toThrow(/missing/);
  const after = structuredClone(catalog);
  after.datasets[1] = { ...after.datasets[2]!, version: '1.0.0', page_url: catalog.datasets[1]!.page_url };
  await checkPublished(after, live);
  await expect(checkPublished(catalog, async () => Response.json(after))).rejects.toThrow(/withdrawn/);
  await expect(checkPublished(catalog, async () => new Response('', { status: 404 }))).rejects.toThrow(/unavailable/);
  await expect(checkPublished(catalog, async () => new Response('broken'))).rejects.toThrow(/invalid syntax/);
});

it('D01: publication verifies off-site train bytes, IDs and supervision with redirects disabled', async () => {
  let payload = '';
  const bundle = fixtureCatalog('train', {
    beforeSign({ manifest, raw }) {
      const f = manifest.files.find(f => f.path === 'data/train.jsonl')!;
      f.url = f.url.replace('skillflux.app', 'files.example.org');
      payload = raw.get(f.path)!.toString();
    },
  }, dir => {
    const path = join(dir, '../training-trust.json');
    const trust = JSON.parse(readFileSync(path, 'utf8'));
    trust.origins.push('https://files.example.org');
    writeFileSync(path, JSON.stringify(trust));
  });
  expect(bundle.files.some(f => f.path.endsWith('/data/train.jsonl'))).toBe(false);
  await verifyRemote(bundle, async (url, options) => {
    expect(String(url)).toMatch(/^https:\/\/files\.example\.org/);
    expect(options?.redirect).toBe('error');
    return new Response(payload);
  });
  await expect(verifyRemote(bundle, async () => new Response(payload.trim()))).rejects.toThrow(/SHA-256/);
  await expect(verifyRemote(bundle, async () => new Response('', { status: 403 }))).rejects.toThrow(/unavailable/);
});
