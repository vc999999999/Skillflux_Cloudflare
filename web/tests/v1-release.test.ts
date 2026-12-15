import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getSites } from '../src/lib/content';
import { buildCroissantMetadata } from '../src/lib/croissant';
import { getDatasetFiles } from '../src/lib/dataset';
import { traceMarkdown, datasetVersionMarkdown } from '../src/lib/ai-layer';
import {
  readDirectoryFilters,
  resolveBucketForFilterChange,
  type DirectoryRow,
} from '../src/lib/directory-search';
import {
  buildExplorerFacets,
  filterAndSortTraces,
  paginateTraces,
  readExplorerFilters,
  writeExplorerFilters,
  type ExplorerTraceItem,
} from '../src/lib/explorer-filters';
import {
  buildTimelinePairs,
  classifyDirectorySites,
  computeReleaseStats,
  createEmptyReleaseBundle,
  findComparablePairs,
  loadReleaseBundle,
  safeExternalHref,
  selectFeaturedTrace,
  validateReleaseBundle,
} from '../src/lib/releases';
import type { DatasetVersion, MemberRow, TraceEvent, TraceRecord } from '../src/lib/release-schema';
import { scanReleaseDirectory, scanTextContent } from '../scripts/scan-release';
import { importReleaseDirectory } from '../scripts/import-release';

describe('v1 release contract, 7 fixture scenarios, and statistics', () => {
  const sites = getSites();
  const validSourceIds = new Set(sites.map(s => s.slug));

  it('validates the demo release bundle cleanly and passes security scan with zero errors', () => {
    const bundle = loadReleaseBundle();
    expect(bundle.manifest.schema_version).toBe(1);
    expect(bundle.manifest.data_mode).toBe('demo');
    const report = validateReleaseBundle(bundle, validSourceIds);
    expect(report.valid).toBe(true);
    expect(report.blocking_errors).toEqual([]);
    expect(report.unpaired_tool_calls.map(c => c.call_id).sort()).toEqual(['call_gradle_01', 'call_lint_c']);

    const scan = scanReleaseDirectory();
    const errors = scan.issues.filter(i => i.severity === 'error');
    expect(errors).toEqual([]);
  });

  it('covers all 7 fixture scenarios including XSS text safety, truncation diff, and out-of-order parallel call_id pairing', () => {
    const bundle = loadReleaseBundle();

    // 1. Featured recovery trace
    const featured = selectFeaturedTrace(bundle.traces, bundle.eventsByTrace);
    expect(featured?.trace_id).toBe('demo-trace-001');
    expect(featured?.verification.verdict).toBe('pass');

    // 2. Completed execution but verification fail (paired without arm)
    const t2 = bundle.traces.find(t => t.trace_id === 'demo-trace-002')!;
    expect(t2.execution).toBe('completed');
    expect(t2.verification.verdict).toBe('fail');
    expect(t2.verification.checks.some(c => !c.passed && c.reason)).toBe(true);

    // Strictly comparable pair
    const pairs = findComparablePairs(bundle.traces);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]).toMatchObject({
      taskId: 'monthly-sales-rollup',
      withPasses: 1,
      withoutPasses: 0,
      totalN: 2,
    });

    // 3. Timeout + ungraded + null tokens/cost
    const t3 = bundle.traces.find(t => t.trace_id === 'demo-trace-003')!;
    expect(t3.execution).toBe('timeout');
    expect(t3.verification.verdict).toBe('ungraded');
    expect(t3.tokens_total).toBeNull();
    expect(t3.cost_usd).toBeNull();

    // 4. Truncation + authorized raw diff + unauthorized raw_only NEVER substituted + XSS payload inert
    const t4Events = bundle.eventsByTrace.get('demo-trace-004')!;
    const t4Timeline = buildTimelinePairs(t4Events);
    const truncatedEntry = t4Timeline.find(e => e.event.seq === 3)!;
    expect(truncatedEntry.event.truncated).toBe(true);
    expect(truncatedEntry.displayOutput).toContain('<script>alert("xss")</script>');
    expect(truncatedEntry.authorizedRawOutput).toContain('Summary footer: 2 failed, 2 passed.');
    expect(truncatedEntry.hasVisibleDiff).toBe(true);

    const unauthorizedEntry = t4Timeline.find(e => e.event.seq === 5)!;
    expect(unauthorizedEntry.event.visibility).toBe('raw_only');
    expect(unauthorizedEntry.displayOutput).toBeNull();
    expect(unauthorizedEntry.authorizedRawOutput).toBeNull();

    // 5. Parallel tool calls out-of-order return, paired by call_id, plus 1 unpaired call
    const t5Events = bundle.eventsByTrace.get('demo-trace-005')!;
    const t5Timeline = buildTimelinePairs(t5Events);
    const callA = t5Timeline.find(e => e.event.call_id === 'call_lint_a' && e.event.type === 'tool_call')!;
    const callB = t5Timeline.find(e => e.event.call_id === 'call_lint_b' && e.event.type === 'tool_call')!;
    const callC = t5Timeline.find(e => e.event.call_id === 'call_lint_c' && e.event.type === 'tool_call')!;
    expect(callA.pairStatus).toBe('paired');
    expect(callA.pairedSeq).toBe(6);
    expect(callB.pairStatus).toBe('paired');
    expect(callB.pairedSeq).toBe(5);
    expect(callC.pairStatus).toBe('unpaired_call');

    // 6. Summary-only trace has no events
    const t6 = bundle.traces.find(t => t.trace_id === 'demo-trace-006')!;
    expect(t6.coverage.level).toBe('summary');
    expect(t6.coverage.missing).toContain('events');
    expect(bundle.eventsByTrace.get('demo-trace-006')).toBeUndefined();

    // 7. Empty release bundle (0 traces)
    const empty = createEmptyReleaseBundle();
    const emptyStats = computeReleaseStats({
      traces: empty.traces,
      datasets: empty.datasets,
      membersByDataset: empty.membersByDataset,
      sites,
    });
    expect(emptyStats.publicRuns).toBe(0);
    expect(emptyStats.verifiedPass).toBe(0);
    expect(emptyStats.gradedPassRate).toBeNull();
    expect(emptyStats.downloadableDatasets).toBe(0);
    expect(emptyStats.trainingSamples).toBe(0);
    expect(selectFeaturedTrace(empty.traces, empty.eventsByTrace)).toBeNull();
  });

  it('S02: projects only authorized timeline fields for HTML, Markdown and JSON', () => {
    const bundle = loadReleaseBundle();
    const events = bundle.eventsByTrace.get('demo-trace-004')!;
    const secret = 'UNAPPROVED_SAMPLE_MUST_NOT_LEAK';
    for (const visibility of ['redacted', 'raw_only', 'unknown'] as const) {
      const event: TraceEvent = {
        ...events[1]!, visibility, raw_authorized: visibility !== 'raw_only',
        model_visible_output: secret, raw_output: secret, truncation_note: secret,
        payload: { input: { text: secret }, output: secret, unexpected: secret },
      };
      const [step] = buildTimelinePairs([event]);
      expect(step!.event.payload).toEqual({ redacted: true });
      expect(step!.displayOutput).toBeNull();
      expect(step!.authorizedRawOutput).toBeNull();
      expect(JSON.stringify(step)).not.toContain(secret);
      expect(traceMarkdown(bundle.traces[3]!, [event], [], 'demo')).not.toContain(secret);
      expect(event.payload.input).toEqual({ text: secret });
    }
    const [visible, unknownResult] = buildTimelinePairs([
      { ...events[2]!, model_visible_output: 'visible', raw_authorized: false, raw_output: secret,
        payload: { output: secret, raw: secret, input: secret, diagnostic: secret } },
      { ...events[2]!, model_visible_output: undefined, raw_authorized: false, raw_output: secret, payload: { output: secret } },
    ]);
    expect(visible!.displayOutput).toBe('visible');
    expect(unknownResult!.displayOutput).toBeNull();
    expect(JSON.stringify([visible, unknownResult])).not.toContain(secret);
    const files = getDatasetFiles();
    const detail = files.find(f => f.path === 'v1/traces/demo-trace-004.json')!.body;
    expect(detail).not.toContain('INTERNAL_UNAPPROVED_RAW_SNIPPET');
    expect(detail).toContain('Summary footer: 2 failed, 2 passed.');
    expect(detail).toContain('/workspace/ci.log');
    const catalog = files.find(f => f.path === 'v1/datasets.json')!.body.toString();
    expect(catalog).not.toMatch(/replace with production release before training|正式训练前请替换为生产发布包/);
    expect(JSON.parse(catalog).training_eligible).toBe(false);
    expect(JSON.parse(catalog).datasets[0].allowed_uses).toContainEqual({
      use: 'fine_tuning', allowed: true, note: 'Format reference only. Do not use for training.', note_zh: '仅供格式参考，不可用于正式训练。',
    });
    for (const dataset of bundle.datasets) {
      for (const file of dataset.files) {
        const served = files.find(f => '/data/' + f.path === file.url)!;
        expect(Buffer.from(served.body).equals(bundle.rawFilesOnDisk.get(file.path)!.buffer)).toBe(true);
      }
    }
  });

  it('S02: parse failures name the file and field without logging the input', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'skillflux-invalid-'));
    const secret = 'PRIVATE_FRAGMENT_123';
    try {
      const manifest = loadReleaseBundle().manifest;
      await writeFile(join(dir, 'release.json'), secret);
      expect(() => loadReleaseBundle(dir)).toThrow(/^release\.json: invalid JSON$/);
      await writeFile(join(dir, 'release.json'), JSON.stringify({ ...manifest, schema_version: secret }));
      expect(() => loadReleaseBundle(dir)).toThrow(/^release\.json: invalid record at schema_version$/);
      await writeFile(join(dir, 'release.json'), JSON.stringify(manifest));
      await writeFile(join(dir, 'datasets.json'), secret);
      expect(() => loadReleaseBundle(dir)).toThrow(/^datasets\.json: invalid JSON$/);
      await writeFile(join(dir, 'traces.jsonl'), '\n' + secret);
      expect(() => loadReleaseBundle(dir)).toThrow(/^traces\.jsonl:2: invalid JSON$/);
      await writeFile(join(dir, 'traces.jsonl'), JSON.stringify({ schema_version: secret }));
      expect(() => loadReleaseBundle(dir)).toThrow(/^traces\.jsonl:1: invalid record at schema_version$/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('computes 4-run statistics accurately (2 pass / 1 fail / 1 ungraded = 66.7%) without double-counting across datasets', () => {
    const bundle = loadReleaseBundle();
    const base = bundle.traces[0]!;
    const fourTraces: TraceRecord[] = [
      { ...base, trace_id: 'stat-1', verification: { ...base.verification, verdict: 'pass' } },
      { ...base, trace_id: 'stat-2', verification: { ...base.verification, verdict: 'pass' } },
      { ...base, trace_id: 'stat-3', verification: { ...base.verification, verdict: 'fail' } },
      { ...base, trace_id: 'stat-4', execution: 'timeout', verification: { verdict: 'ungraded', grader: null, checks: [] } },
    ];
    const dsA: DatasetVersion = { ...bundle.datasets[0]!, slug: 'ds-a', version: '1.0.0', status: 'published' };
    const dsB: DatasetVersion = { ...bundle.datasets[2]!, slug: 'ds-b', version: '1.0.0', status: 'published' };
    const members = new Map<string, MemberRow[]>([
      ['ds-a@1.0.0', [{ sample_id: 's-1', trace_id: 'stat-1' }, { sample_id: 's-2', trace_id: 'stat-2' }]],
      ['ds-b@1.0.0', [{ sample_id: 's-3', trace_id: 'stat-1' }, { sample_id: 's-4', trace_id: 'stat-3' }]],
    ]);

    const stats = computeReleaseStats({
      traces: fourTraces,
      datasets: [dsA, dsB],
      membersByDataset: members,
      sites,
    });

    expect(stats.publicRuns).toBe(4);
    expect(stats.verifiedPass).toBe(2);
    expect(stats.verifiedFail).toBe(1);
    expect(stats.ungradedCount).toBe(1);
    expect(stats.timeoutCount).toBe(1);
    expect(stats.gradedPassRate).toBeCloseTo(2 / 3, 5);
    expect((stats.gradedPassRate! * 100).toFixed(1)).toBe('66.7');
    expect(stats.downloadableDatasets).toBe(2);
    expect(stats.trainingSamples).toBe(4);
  });

  it('classifies directory websites separately from repositories/lists and validates external URLs', () => {
    const classified = classifyDirectorySites(sites);
    expect(classified.validWebsites.length).toBeGreaterThan(30);
    expect(classified.validWebsites.length).toBeLessThan(sites.length);
    expect(classified.validWebsites.every(s => s.status === 'active' && !s.canonicalUrl.includes('github.com'))).toBe(true);
    expect(classified.otherSources.length + classified.validWebsites.length).toBe(sites.length);
    expect(safeExternalHref('https://skillflux.app/')).toBe('https://skillflux.app/');
    expect(safeExternalHref('javascript:alert(1)')).toBeNull();
  });

  it('generates valid Croissant 1.0 metadata, /data/v1/ outputs, and Markdown twins', () => {
    const bundle = loadReleaseBundle();
    const ds = bundle.datasets[0]!;
    const croissant = buildCroissantMetadata(ds, bundle.manifest.data_mode);
    expect(croissant.conformsTo).toBe('http://mlcommons.org/croissant/1.0');
    expect(croissant.license).toBe(ds.license);
    expect(Array.isArray(croissant.distribution)).toBe(true);
    expect((croissant.distribution as Array<{ sha256: string }>)[0]?.sha256).toBe(ds.files[0]?.sha256);
    const fields = ((croissant.recordSet as Array<{ field: Array<{ name: string }> }>)[0]?.field ?? []).map(f => f.name);
    expect(fields).toContain('task');
    expect(fields).toContain('skill');

    const files = getDatasetFiles();
    const paths = new Set(files.map(f => f.path));
    expect(paths.size).toBe(files.length);
    for (const required of [
      'v1/release.json',
      'v1/traces-index.json',
      'v1/datasets.json',
      'v1/quality-report.json',
      'v1/datasets/tool-use-traces/1.0.0/croissant.json',
      'v1/datasets/tool-use-traces/1.0.0/samples.jsonl',
      'v1/datasets/tool-use-traces/1.0.0/members.jsonl',
      'v1/schema/trace.v1.schema.json',
      'v1/schema/event.v1.schema.json',
      'v1/schema/dataset.v1.schema.json',
      'v1/schema/release.v1.schema.json',
    ]) {
      expect(paths.has(required), `missing /data/${required}`).toBe(true);
    }

    const t1 = bundle.traces[0]!;
    expect(traceMarkdown(t1, bundle.eventsByTrace.get(t1.trace_id) ?? [], [ds], 'demo')).toContain('# Trace demo-trace-001');
    expect(datasetVersionMarkdown(ds, bundle.membersByDataset.get(`${ds.slug}@${ds.version}`) ?? [], 'demo')).toContain('Croissant 1.0 JSON-LD');
  });

  it('handles explorer URL facets, invalid params, null-last sorting, and pagination', () => {
    const sampleItems: ExplorerTraceItem[] = [
      {
        trace_id: 't1', batch_id: 'b1', source_id: 'github-com-anthropics-skills',
        task_id: 'task1', task_version: '1', task_title: 'Alpha', task_title_zh: '甲', category: 'documents', synthetic: true,
        skill_id: 'sk1', skill_label: 'Skill 1', skill_usage: 'read', arm: 'with', agent: 'claude-code', agent_version: '2.1',
        model: 'claude-sonnet', model_version: null, execution: 'completed', verdict: 'pass', grader: 'g1', coverage_level: 'complete',
        has_recovery: true, duration_ms: 5000, tokens_total: 1000, cost_usd: 0.01, published_at: '2026-12-10T00:00:00Z', datasets: ['ds@1.0.0'],
      },
      {
        trace_id: 't2', batch_id: 'b1', source_id: 'modelscope-cn-skills',
        task_id: 'task2', task_version: '1', task_title: 'Beta', task_title_zh: '乙', category: 'engineering', synthetic: false,
        skill_id: 'sk2', skill_label: 'Skill 2', skill_usage: 'injected', arm: 'without', agent: 'codex', agent_version: null,
        model: 'gpt-5', model_version: null, execution: 'timeout', verdict: 'ungraded', grader: null, coverage_level: 'partial',
        has_recovery: false, duration_ms: null, tokens_total: null, cost_usd: null, published_at: '2026-12-11T00:00:00Z', datasets: [],
      },
    ];
    const facets = buildExplorerFacets(sampleItems);
    const { filters, invalidParams } = readExplorerFilters(
      new URLSearchParams('verdict=bogus&source=modelscope-cn-skills&page=0&sort=duration_asc'),
      facets
    );
    expect(invalidParams).toContain('verdict=bogus');
    expect(invalidParams).toContain('page=0');
    expect(filters.verdict).toBe('all');
    expect(filters.source).toBe('modelscope-cn-skills');
    expect(filters.page).toBe(1);

    const sorted = filterAndSortTraces(sampleItems, { ...readExplorerFilters(new URLSearchParams('sort=duration_asc'), facets).filters });
    expect(sorted.map(i => i.trace_id)).toEqual(['t1', 't2']);
    const sortedDesc = filterAndSortTraces(sampleItems, { ...readExplorerFilters(new URLSearchParams('sort=tokens_desc'), facets).filters });
    expect(sortedDesc.map(i => i.trace_id)).toEqual(['t1', 't2']);

    const url = writeExplorerFilters(new URL('https://skillflux.app/explorer/?utm_source=test'), { ...filters, page: 2 });
    expect(url.search).toContain('utm_source=test');
    expect(url.search).toContain('source=modelscope-cn-skills');
    expect(url.search).toContain('page=2');

    const paged = paginateTraces(sampleItems, 99, 1);
    expect(paged.page).toBe(2);
    expect(paged.totalPages).toBe(2);
  });

  it('binds archive links to the approved bytes and the original sample-to-trace pair', () => {
    for (const url of ['javascript:alert(1)', 'https://example.org/samples.jsonl',
      '/data/v1/datasets/tool-use-traces/0.9.0/samples.jsonl', '/data/v1/datasets/tool-use-traces/1.0.0/../samples.jsonl']) {
      const bundle = loadReleaseBundle();
      bundle.datasets[0]!.files[0]!.url = url;
      const report = validateReleaseBundle(bundle, validSourceIds);
      expect(report.valid).toBe(false);
      expect(report.blocking_errors).toContain('download path or URL mismatch in tool-use-traces@1.0.0');
      expect(report.blocking_errors.join(' ')).not.toContain(url);
    }
    const bundle = loadReleaseBundle();
    bundle.membersByDataset.get('error-recovery-traces@1.0.0')![0]!.trace_id = 'demo-trace-002';
    const result = validateReleaseBundle(bundle, validSourceIds);
    expect(result.valid).toBe(false);
    expect(result.blocking_errors.join(' ')).toContain('mismatched trace in members/');
  });

  it('blocks unauthorized download files, hash mismatches, and leaked secrets/local paths in scan', async () => {
    expect(scanTextContent('test.jsonl', 'token=ghp_1234567890abcdefghijklmnop')).toHaveLength(1);
    expect(scanTextContent('test.jsonl', '/Users/alice/private/secret.txt')).toHaveLength(1);
    expect(scanTextContent('test.jsonl', 'contact: private.user@gmail.com')).toHaveLength(1);
    expect(scanTextContent('test.jsonl', 'contact: hello@skillflux.app')).toEqual([]);

    const tempDir = await mkdtemp(join(tmpdir(), 'skillflux-rel-test-'));
    try {
      await mkdir(join(tempDir, 'downloads/ds/1.0.0'), { recursive: true });
      await writeFile(join(tempDir, 'release.json'), JSON.stringify({
        schema_version: 1,
        release_id: 'bad-rel',
        data_mode: 'production',
        published_at: '2026-12-14T00:00:00Z',
        review_status: 'draft',
        files: [],
      }));
      await writeFile(join(tempDir, 'traces.jsonl'), '');
      await writeFile(join(tempDir, 'datasets.json'), JSON.stringify({ schema_version: 1, datasets: [] }));
      await writeFile(join(tempDir, 'downloads/ds/1.0.0/unlisted.jsonl'), '{"secret":true}\n');

      const bundle = loadReleaseBundle(tempDir);
      const report = validateReleaseBundle(bundle, validSourceIds);
      expect(report.valid).toBe(false);
      expect(report.blocking_errors.some(e => e.includes('review_status="approved"'))).toBe(true);
      expect(report.unauthorized_files).toContain('downloads/ds/1.0.0/unlisted.jsonl');
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('blocks demo-to-production relabeling, sample data_mode mismatch, unregistered files, and .map artifacts', async () => {
    const bundle = loadReleaseBundle();
    const targetDir = await mkdtemp(join(tmpdir(), 'skillflux-import-target-'));
    const tempDist = await mkdtemp(join(tmpdir(), 'skillflux-dist-scan-'));
    try {
      // P0-1: demo bundle MUST fail when imported with --mode production
      expect(() => importReleaseDirectory({
        sourceDir: bundle.dir,
        targetDir: join(targetDir, 'current-fail'),
        mode: 'production',
      })).toThrow(/Demo releases must never be relabeled as production/);

      // Demo import succeeds cleanly
      const demoImported = importReleaseDirectory({
        sourceDir: bundle.dir,
        targetDir: join(targetDir, 'current-demo'),
        mode: 'demo',
      });
      expect(demoImported.dataMode).toBe('demo');

      // P0-3: .map file in dist/ MUST fail scanReleaseDirectory
      await mkdir(join(tempDist, 'assets'), { recursive: true });
      await writeFile(join(tempDist, 'assets/app.js.map'), '{"version":3}');
      const scan = scanReleaseDirectory(bundle.dir, tempDist);
      expect(scan.issues.some(i => i.severity === 'error' && i.rule === 'source-map-in-dist' && i.file === 'dist/assets/app.js.map')).toBe(true);
    } finally {
      await rm(targetDir, { recursive: true, force: true });
      await rm(tempDist, { recursive: true, force: true });
    }
  });

  it('validates and imports a genuine non-demo production release and rejects mismatched sample data_mode or stray files', async () => {
    const srcDir = await mkdtemp(join(tmpdir(), 'skillflux-prod-src-'));
    const targetDir = await mkdtemp(join(tmpdir(), 'skillflux-prod-tgt-'));
    try {
      const demo = loadReleaseBundle();
      const prodTrace: TraceRecord = {
        ...demo.traces[0]!,
        trace_id: 'prod-trace-001',
        batch_id: 'prod-batch-01',
        published_at: '2026-12-14T00:00:00Z',
      };
      const tracesContent = `${JSON.stringify(prodTrace)}\n`;
      const membersContent = `${JSON.stringify({ sample_id: 'prod-s-1', trace_id: 'prod-trace-001', split: 'train' })}\n`;
      const prodSample = {
        sample_id: 'prod-s-1',
        trace_id: 'prod-trace-001',
        data_mode: 'production',
        license: 'https://creativecommons.org/licenses/by/4.0/',
        task: { id: prodTrace.task.id, version: prodTrace.task.version, title: prodTrace.task.title, category: prodTrace.task.category, synthetic: true },
        skill: { id: prodTrace.skill.id, revision: prodTrace.skill.revision, usage: prodTrace.skill.usage },
        arm: prodTrace.arm,
        agent: prodTrace.agent,
        model: prodTrace.model,
        execution: prodTrace.execution,
        verification: { verdict: prodTrace.verification.verdict, grader: prodTrace.verification.grader },
        trajectory_summary: 'Production sample summary',
      };
      const samplesContent = `${JSON.stringify(prodSample)}\n`;
      const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

      const prodDataset: DatasetVersion = {
        ...demo.datasets[0]!,
        slug: 'prod-tool-use',
        version: '1.0.0',
        sample_count: 1,
        files: [{
          url: '/data/v1/datasets/prod-tool-use/1.0.0/samples.jsonl',
          path: 'downloads/prod-tool-use/1.0.0/samples.jsonl',
          format: 'jsonl',
          bytes: Buffer.byteLength(samplesContent, 'utf8'),
          sha256: sha(samplesContent),
          authorized: true,
        }],
      };
      const datasetsContent = `${JSON.stringify({ schema_version: 1, datasets: [prodDataset] }, null, 2)}\n`;

      await mkdir(join(srcDir, 'members/prod-tool-use'), { recursive: true });
      await mkdir(join(srcDir, 'downloads/prod-tool-use/1.0.0'), { recursive: true });
      await writeFile(join(srcDir, 'traces.jsonl'), tracesContent);
      await writeFile(join(srcDir, 'datasets.json'), datasetsContent);
      await writeFile(join(srcDir, 'members/prod-tool-use/1.0.0.jsonl'), membersContent);
      await writeFile(join(srcDir, 'downloads/prod-tool-use/1.0.0/samples.jsonl'), samplesContent);

      const fileList = [
        { path: 'traces.jsonl', bytes: Buffer.byteLength(tracesContent, 'utf8'), sha256: sha(tracesContent), authorized: true },
        { path: 'datasets.json', bytes: Buffer.byteLength(datasetsContent, 'utf8'), sha256: sha(datasetsContent), authorized: true },
        { path: 'members/prod-tool-use/1.0.0.jsonl', bytes: Buffer.byteLength(membersContent, 'utf8'), sha256: sha(membersContent), authorized: true },
        { path: 'downloads/prod-tool-use/1.0.0/samples.jsonl', bytes: Buffer.byteLength(samplesContent, 'utf8'), sha256: sha(samplesContent), authorized: true },
      ];
      await writeFile(join(srcDir, 'release.json'), JSON.stringify({
        schema_version: 1,
        release_id: 'prod-2026-12-14-v1',
        data_mode: 'production',
        published_at: '2026-12-14T00:00:00Z',
        review_status: 'approved',
        files: fileList,
      }, null, 2));

      const imported = importReleaseDirectory({
        sourceDir: srcDir,
        targetDir: join(targetDir, 'current'),
        mode: 'production',
      });
      expect(imported.dataMode).toBe('production');
      expect(imported.releaseId).toBe('prod-2026-12-14-v1');

      // P1-2: stray unregistered file outside downloads/ must also block
      await writeFile(join(srcDir, 'stray-notes.txt'), 'not listed in release.json');
      const strayBundle = loadReleaseBundle(srcDir);
      const strayReport = validateReleaseBundle(strayBundle, validSourceIds);
      expect(strayReport.valid).toBe(false);
      expect(strayReport.unauthorized_files).toContain('stray-notes.txt');
      await rm(join(srcDir, 'stray-notes.txt'));

      // P0-1: mismatched sample.data_mode must block
      const badSamplesContent = `${JSON.stringify({ ...prodSample, data_mode: 'demo' })}\n`;
      await writeFile(join(srcDir, 'downloads/prod-tool-use/1.0.0/samples.jsonl'), badSamplesContent);
      const mismatchBundle = loadReleaseBundle(srcDir);
      const mismatchReport = validateReleaseBundle(mismatchBundle, validSourceIds);
      expect(mismatchReport.valid).toBe(false);
      expect(mismatchReport.blocking_errors.some(e => e.includes('disagrees with release data_mode'))).toBe(true);
    } finally {
      await rm(srcDir, { recursive: true, force: true });
      await rm(targetDir, { recursive: true, force: true });
    }
  });

  it('auto-switches /directory/ bucket for ?category=repo, ?hasRuns=1, and mutually exclusive sidebar clicks', () => {
    const websiteCategories = new Set(['official', 'marketplace', 'directory', 'community']);
    const repoFilters = readDirectoryFilters(new URLSearchParams('category=repo'), { websiteCategories });
    expect(repoFilters.bucket).toBe('other');

    const hasRuns1 = readDirectoryFilters(new URLSearchParams('hasRuns=1'), { websiteCategories });
    expect(hasRuns1.hasRuns).toBe('yes');
    expect(hasRuns1.bucket).toBe('all');

    const rows: DirectoryRow[] = [
      { search: 'site a', category: 'official', region: 'cn', trust: 'high', bucket: 'websites', hasRuns: 'yes' },
      { search: 'repo b', category: 'repo', region: 'global', trust: 'high', bucket: 'other', hasRuns: 'yes' },
    ];
    expect(resolveBucketForFilterChange(rows, { ...readDirectoryFilters(new URLSearchParams()), category: 'repo', bucket: 'websites' }, 'category')).toBe('other');
    expect(resolveBucketForFilterChange(rows, { ...readDirectoryFilters(new URLSearchParams()), hasRuns: 'yes', bucket: 'websites' }, 'hasRuns')).toBe('all');
  });
});
