// The open dataset published under /data/ and /data/v1/. Every file is rendered
// from the same validated data as the pages, and /data/index.json (plus
// /data/v1/release.json) lists each file with its size and sha256.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { HealthRecord, RunRecord, SkillRecord, SourceAudit } from '@skillflux/bench/schema';
import { CHECKER_VERSION, CHECK_REGISTRY } from '@skillflux/bench/checks';
import { SITE } from '../config';
import { absoluteUrl, getSites } from './content';
import { toCsv } from './csv';
import { getRuns, getSkillViews } from './skills';
import { getSourceAudits } from './source-audits';
import { AGENT_RULES, claimsLedger } from './ai-layer';
import type { SkillView } from './skill-data';
import {
  DatasetVersionSchema,
  ReleaseManifestSchema,
  TraceEventSchema,
  TraceRecordSchema,
} from './release-schema';
import {
  buildTimelinePairs,
  computeReleaseStats,
  datasetKey,
  getDatasetsForTrace,
  getReleaseBundle,
  validateReleaseBundle,
} from './releases';
import { buildCroissantMetadata, trainingCroissant } from './croissant';
import { getTrainingCatalog } from './training-catalog';

export const DATASET = {
  name: 'SkillFlux agent skill health and benchmark dataset',
  license: 'https://creativecommons.org/licenses/by/4.0/',
  licenseName: 'CC BY 4.0',
  version: '1.0.0',
} as const;

export interface DatasetFile { path: string; contentType: string; description: string; body: string | Uint8Array }

export function reportPath(id: string): string { return `/skills/${id}/`; }

/** Only listed or benchmarked skills are published; drafts stay out of the dataset. */
function publishedViews(): SkillView[] {
  return getSkillViews().filter(view => view.indexable);
}

function skillRow(view: SkillView) {
  const { skill, health, result, counts } = view;
  const pooled = result?.skill.pooled;
  return {
    id: skill.id,
    name: skill.name,
    displayName: skill.displayName.en,
    category: skill.category,
    status: skill.status,
    repo: skill.source.repo,
    path: skill.source.path,
    commitSha: skill.source.commitSha,
    sourceUrl: `${skill.source.repo}/tree/${skill.source.commitSha}${skill.source.path ? `/${skill.source.path}` : ''}`,
    pinnedAt: skill.source.pinnedAt,
    author: skill.author.name,
    licenseSpdx: skill.license.spdx,
    licenseFile: skill.license.file,
    sourceSite: skill.sourceSiteSlug,
    healthCheckedCommit: health?.commitSha ?? null,
    healthCheckerVersion: health?.checkerVersion ?? null,
    healthChangedAt: health?.changedAt ?? null,
    healthPass: counts.pass,
    healthWarn: counts.warn,
    healthFail: counts.fail,
    flags: health?.flags ?? [],
    latestRun: result?.run.runId ?? null,
    passRateWith: pooled?.with.passRate ?? null,
    passRateWithout: pooled?.without.passRate ?? null,
    passRateDelta: pooled?.comparison.passRateDelta ?? null,
    verdict: pooled?.comparison.verdict ?? null,
    reportUrl: absoluteUrl(reportPath(skill.id)),
    recordUrl: absoluteUrl(`/data/skills/${skill.id}.json`),
  };
}

const SKILL_COLUMNS = ['id', 'name', 'displayName', 'category', 'status', 'repo', 'path', 'commitSha', 'sourceUrl', 'pinnedAt', 'author', 'licenseSpdx', 'licenseFile', 'sourceSite', 'healthCheckedCommit', 'healthCheckerVersion', 'healthChangedAt', 'healthPass', 'healthWarn', 'healthFail', 'flags', 'latestRun', 'passRateWith', 'passRateWithout', 'passRateDelta', 'verdict', 'reportUrl', 'recordUrl'];

function json(value: unknown): string { return `${JSON.stringify(value, null, 2)}\n`; }

function renderV1Files(): DatasetFile[] {
  const bundle = getReleaseBundle();
  const sites = getSites();
  const validSourceIds = new Set(sites.map(site => site.slug));
  const stats = computeReleaseStats({
    traces: bundle.traces,
    datasets: bundle.datasets,
    membersByDataset: bundle.membersByDataset,
    sites,
  });
  const qualityReport = validateReleaseBundle(bundle, validSourceIds);
  const isDemo = bundle.manifest.data_mode === 'demo';
  const v1Files: DatasetFile[] = [];

  // Lightweight global index for /explorer/ client filtering
  const batchIds = [...new Set(bundle.traces.map(trace => trace.batch_id))].sort();
  const tracesIndex = {
    schema: 'skillflux-traces-index/v1',
    release_id: bundle.manifest.release_id,
    data_mode: bundle.manifest.data_mode,
    is_demo: isDemo,
    published_at: bundle.manifest.published_at,
    stats,
    shards: batchIds.map(batchId => `/data/v1/shards/${batchId}.json`),
    traces: bundle.traces.map(trace => ({
      trace_id: trace.trace_id,
      batch_id: trace.batch_id,
      source_id: trace.source_id,
      task_id: trace.task.id,
      task_version: trace.task.version,
      task_title: trace.task.title,
      task_title_zh: trace.task.title_zh ?? trace.task.title,
      category: trace.task.category,
      synthetic: trace.task.synthetic,
      skill_id: trace.skill.id,
      skill_label: trace.skill.label ?? trace.skill.id,
      skill_usage: trace.skill.usage,
      arm: trace.arm,
      agent: trace.agent.name,
      agent_version: trace.agent.version,
      model: trace.model.name,
      model_version: trace.model.version,
      execution: trace.execution,
      verdict: trace.verification.verdict,
      grader: trace.verification.grader,
      coverage_level: trace.coverage.level,
      has_recovery: Boolean(trace.has_recovery),
      duration_ms: trace.duration_ms,
      tokens_total: trace.tokens_total,
      cost_usd: trace.cost_usd,
      published_at: trace.published_at,
      datasets: getDatasetsForTrace(trace.trace_id).map(ds => `${ds.slug}@${ds.version}`),
      url: `/traces/${trace.trace_id}/`,
      data_url: `/data/v1/traces/${trace.trace_id}.json`,
      markdown_url: `/traces/${trace.trace_id}.md`,
    })),
  };
  v1Files.push({
    path: 'v1/traces-index.json',
    contentType: 'application/json',
    description: 'Lightweight global trace index for /explorer/ filtering and machine consumption.',
    body: json(tracesIndex),
  });

  // Per-batch shards
  for (const batchId of batchIds) {
    const batchTraces = bundle.traces.filter(t => t.batch_id === batchId);
    v1Files.push({
      path: `v1/shards/${batchId}.json`,
      contentType: 'application/json',
      description: `Trace batch shard ${batchId} (${batchTraces.length} traces).`,
      body: json({
        schema: 'skillflux-trace-shard/v1',
        release_id: bundle.manifest.release_id,
        data_mode: bundle.manifest.data_mode,
        is_demo: isDemo,
        batch_id: batchId,
        count: batchTraces.length,
        traces: batchTraces,
      }),
    });
  }

  // Per-trace full detail JSON (with strictly filtered authorized events)
  for (const trace of bundle.traces) {
    const rawEvents = bundle.eventsByTrace.get(trace.trace_id) ?? [];
    const timeline = buildTimelinePairs(rawEvents);
    const safeEvents = timeline.map(entry => ({
      trace_id: entry.event.trace_id,
      seq: entry.event.seq,
      source_seq: entry.event.source_seq ?? null,
      timestamp: entry.event.timestamp ?? null,
      turn_id: entry.event.turn_id ?? null,
      type: entry.event.type,
      call_id: entry.event.call_id ?? null,
      parent_call_id: entry.event.parent_call_id ?? null,
      tool_name: entry.event.tool_name ?? null,
      visibility: entry.event.visibility,
      pair_status: entry.pairStatus,
      paired_seq: entry.pairedSeq ?? null,
      truncated: Boolean(entry.event.truncated),
      truncation_note: entry.event.truncation_note ?? null,
      model_visible_output: entry.displayOutput,
      raw_authorized: Boolean(entry.event.raw_authorized),
      raw_output: entry.authorizedRawOutput,
      payload: entry.event.payload,
    }));
    const linkedDatasets = getDatasetsForTrace(trace.trace_id).map(ds => ({
      slug: ds.slug,
      version: ds.version,
      status: ds.status,
      url: `/datasets/${ds.slug}/${ds.version}/`,
      sample_ids: (bundle.membersByDataset.get(datasetKey(ds.slug, ds.version)) ?? [])
        .filter(m => m.trace_id === trace.trace_id)
        .map(m => m.sample_id),
    }));
    v1Files.push({
      path: `v1/traces/${trace.trace_id}.json`,
      contentType: 'application/json',
      description: `Full public record for trace ${trace.trace_id}.`,
      body: json({
        schema: 'skillflux-trace-detail/v1',
        release_id: bundle.manifest.release_id,
        data_mode: bundle.manifest.data_mode,
        is_demo: isDemo,
        trace,
        events: safeEvents,
        datasets: linkedDatasets,
      }),
    });
  }

  // Datasets catalog, Croissant 1.0, members, and authorized downloads
  v1Files.push({
    path: 'v1/datasets.json',
    contentType: 'application/json',
    description: 'Versioned skill execution trace datasets with licenses, allowed_uses, and file checksums.',
    body: json({
      schema: 'skillflux-datasets-catalog/v1',
      release_id: bundle.manifest.release_id,
      data_mode: bundle.manifest.data_mode,
      is_demo: isDemo,
      training_eligible: false,
      published_at: bundle.manifest.published_at,
      datasets: isDemo ? bundle.datasets.map(dataset => ({
        ...dataset,
        allowed_uses: dataset.allowed_uses.map(use => use.use === 'fine_tuning'
          ? { ...use, note: 'Format reference only. Do not use for training.', note_zh: '仅供格式参考，不可用于正式训练。' }
          : use),
      })) : bundle.datasets,
    }),
  });

  for (const ds of bundle.datasets) {
    if (ds.status === 'withdrawn') continue;

    v1Files.push({
      path: `v1/datasets/${ds.slug}/${ds.version}/croissant.json`,
      contentType: 'application/ld+json',
      description: `MLCommons Croissant 1.0 metadata for ${ds.slug}@${ds.version}.`,
      body: json(buildCroissantMetadata(ds, bundle.manifest.data_mode)),
    });

    const members = bundle.membersByDataset.get(datasetKey(ds.slug, ds.version)) ?? [];
    v1Files.push({
      path: `v1/datasets/${ds.slug}/${ds.version}/members.jsonl`,
      contentType: 'application/x-ndjson',
      description: `Sample-to-trace lineage mapping for ${ds.slug}@${ds.version}.`,
      body: members.map(m => JSON.stringify(m)).join('\n') + (members.length ? '\n' : ''),
    });

    for (const file of ds.files) {
      if (file.authorized === false) continue;
      const disk = bundle.rawFilesOnDisk.get(file.path);
      if (!disk) continue;
      const fileName = file.path.split('/').pop() ?? 'samples.jsonl';
      v1Files.push({
        path: `v1/datasets/${ds.slug}/${ds.version}/${fileName}`,
        contentType: file.format === 'jsonl' ? 'application/x-ndjson' : 'application/octet-stream',
        description: `Authorized downloadable samples for ${ds.slug}@${ds.version}.`,
        body: new Uint8Array(disk.buffer),
      });
    }
  }

  v1Files.push({
    path: 'v1/quality-report.json',
    contentType: 'application/json',
    description: 'Build-time quality and integrity diagnostics for the v1 release bundle.',
    body: json(qualityReport),
  });

  v1Files.push(
    {
      path: 'v1/schema/release.v1.schema.json',
      contentType: 'application/schema+json',
      description: 'JSON Schema for v1 release.json.',
      body: json(z.toJSONSchema(ReleaseManifestSchema)),
    },
    {
      path: 'v1/schema/trace.v1.schema.json',
      contentType: 'application/schema+json',
      description: 'JSON Schema for v1 traces.jsonl rows.',
      body: json(z.toJSONSchema(TraceRecordSchema)),
    },
    {
      path: 'v1/schema/event.v1.schema.json',
      contentType: 'application/schema+json',
      description: 'JSON Schema for v1 events/<trace_id>.jsonl rows.',
      body: json(z.toJSONSchema(TraceEventSchema)),
    },
    {
      path: 'v1/schema/dataset.v1.schema.json',
      contentType: 'application/schema+json',
      description: 'JSON Schema for v1 datasets.json dataset versions.',
      body: json(z.toJSONSchema(DatasetVersionSchema)),
    },
  );

  // Release summary manifest with exact output sizes and sha256 checksums
  const v1ManifestFiles = v1Files.map(file => ({
    path: `/data/${file.path}`,
    url: absoluteUrl(`/data/${file.path}`),
    contentType: file.contentType,
    bytes: Buffer.byteLength(file.body),
    sha256: createHash('sha256').update(file.body).digest('hex'),
    description: file.description,
  }));

  v1Files.push({
    path: 'v1/release.json',
    contentType: 'application/json',
    description: 'v1 trace release manifest with data_mode, summary statistics, and file checksums.',
    body: json({
      schema_version: 1,
      release_id: bundle.manifest.release_id,
      data_mode: bundle.manifest.data_mode,
      is_demo: isDemo,
      published_at: bundle.manifest.published_at,
      review_status: bundle.manifest.review_status,
      methodology_version: bundle.manifest.methodology_version,
      stats,
      files: v1ManifestFiles,
    }),
  });

  return v1Files;
}

function render(): DatasetFile[] {
  const views = publishedViews();
  const rows = views.map(skillRow);
  const runs = getRuns();
  const legacyFiles: DatasetFile[] = [
    { path: 'skills.json', contentType: 'application/json', description: 'One row per published skill: source permalink at the pinned commit, license, health counts with checker version, latest benchmark headline, and links to the report and full record.', body: json({ schema: 'skillflux-dataset-skills/v1', items: rows }) },
    { path: 'skills.csv', contentType: 'text/csv', description: 'skills.json as CSV; flags are separated by semicolons.', body: toCsv(SKILL_COLUMNS, rows.map(row => SKILL_COLUMNS.map(column => { const value = row[column as keyof typeof row]; return Array.isArray(value) ? value.join(';') : value; }))) },
    { path: 'health.json', contentType: 'application/json', description: 'Full static health check records for published skills.', body: json({ schema: 'skillflux-dataset-health/v1', checkerVersion: CHECKER_VERSION, items: views.flatMap(view => view.health ? [view.health] : []) }) },
    { path: 'health.csv', contentType: 'text/csv', description: 'One row per skill and check: status, value and detail.', body: toCsv(['skill_id', 'commit_sha', 'checker_version', 'changed_at', 'check_id', 'status', 'value', 'detail'], views.flatMap(view => (view.health?.checks ?? []).map(check => [view.skill.id, view.health!.commitSha, view.health!.checkerVersion, view.health!.changedAt, check.id, check.status, check.value, check.detail]))) },
    { path: 'checks.json', contentType: 'application/json', description: 'Definitions of every health check id.', body: json({ schema: 'skillflux-dataset-checks/v1', checkerVersion: CHECKER_VERSION, items: CHECK_REGISTRY }) },
    { path: 'trials.csv', contentType: 'text/csv', description: 'Every benchmark trial across published runs, one row per run, skill, task, arm and repetition.', body: toCsv(['run_id', 'skill_id', 'task_id', 'arm', 'rep', 'status', 'passed', 'assertions_passed', 'assertions_total', 'triggered', 'skill_invocations', 'duration_ms', 'num_turns', 'cost_usd', 'input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_write_tokens'], runs.flatMap(run => run.trials.map(trial => [run.runId, trial.skillId, trial.taskId, trial.arm, trial.rep, trial.status, trial.passed, trial.assertions.passed, trial.assertions.total, trial.triggered, trial.skillInvocations, trial.durationMs, trial.numTurns, trial.costUsd, trial.tokens.input, trial.tokens.output, trial.tokens.cacheRead, trial.tokens.cacheWrite]))) },
    { path: 'claims.json', contentType: 'application/json', description: 'Every statement SkillFlux publishes about a skill or source, each with its method, date, evidence URL and whether SkillFlux verified it.', body: json({ schema: 'skillflux-claims/v1', rules: AGENT_RULES, items: claimsLedger() }) },
    { path: 'source-audits.csv', contentType: 'text/csv', description: 'One row per audited directory source: pinned listing commit, sample size and each summary count.', body: toCsv(['site', 'audited_at', 'checker_version', 'method', 'listing_repo', 'listing_commit', 'candidates', 'sampled', 'checked', 'no_skill', 'unreachable', 'with_scripts', 'network_calls', 'destructive_commands', 'no_license', 'missing_trigger', 'over_token_budget', 'failing_any_check', 'stale'], getSourceAudits().map(audit => { const s = audit.summary; return [audit.siteSlug, audit.auditedAt, audit.checkerVersion, audit.method, audit.listing.repo, audit.listing.commitSha, audit.listing.candidates, s.sampled, s.checked, s.noSkill, s.unreachable, s.withScripts, s.networkCalls, s.destructiveCommands, s.noLicense, s.missingTrigger, s.overTokenBudget, s.failingAnyCheck, s.stale]; })) },
    ...getSourceAudits().map(audit => ({ path: `source-audits/${audit.siteSlug}.json`, contentType: 'application/json', description: `Sampled health check of the directory source ${audit.siteSlug}.`, body: json(audit) })),
    ...runs.map(run => ({ path: `runs/${run.runId}.json`, contentType: 'application/json', description: `Benchmark run ${run.runId} (${run.status}).`, body: json(run) })),
    ...views.map(view => ({ path: `skills/${view.skill.id}.json`, contentType: 'application/json', description: `Everything SkillFlux publishes about ${view.skill.displayName.en}.`, body: json({ skill: view.skill, health: view.health, benchmark: view.result ? { runId: view.result.run.runId, result: view.result.skill } : null }) })),
    { path: 'schema/skill.schema.json', contentType: 'application/schema+json', description: 'JSON Schema of a skill record.', body: json(z.toJSONSchema(SkillRecord)) },
    { path: 'schema/health.schema.json', contentType: 'application/schema+json', description: 'JSON Schema of a health record.', body: json(z.toJSONSchema(HealthRecord)) },
    { path: 'schema/run.schema.json', contentType: 'application/schema+json', description: 'JSON Schema of a benchmark run.', body: json(z.toJSONSchema(RunRecord)) },
    { path: 'schema/source-audit.schema.json', contentType: 'application/schema+json', description: 'JSON Schema of a sampled source audit.', body: json(z.toJSONSchema(SourceAudit)) },
  ];

  const v1Files = renderV1Files();
  const training = getTrainingCatalog();
  const files: DatasetFile[] = [
    ...legacyFiles, ...v1Files,
    ...training.files.map(({ path, bytes, mediaType }) => ({
      path, contentType: mediaType, description: 'Training data v2. Verify the catalog status and applicable version license.', body: bytes,
    })),
    ...training.releases.map(release => ({
      path: `v2/datasets/${release.entry.slug}/${release.entry.version}/croissant.json`,
      contentType: 'application/ld+json', description: 'Croissant 1.0 metadata for the signed version.',
      body: json(trainingCroissant(release)),
    })),
  ];

  // Guard against duplicate generated /data/ paths
  const seenPaths = new Set<string>();
  for (const file of files) {
    if (seenPaths.has(file.path.toLowerCase()) || file.path.toLowerCase() === 'index.json') {
      throw new Error(`Duplicate dataset output path detected: /data/${file.path}`);
    }
    seenPaths.add(file.path.toLowerCase());
  }

  const releaseBundle = getReleaseBundle();
  const releaseStats = computeReleaseStats({
    traces: releaseBundle.traces,
    datasets: releaseBundle.datasets,
    membersByDataset: releaseBundle.membersByDataset,
    sites: getSites(),
  });

  const manifest = {
    schema: 'skillflux-dataset-index/v1',
    name: DATASET.name,
    version: DATASET.version,
    license: DATASET.license,
    license_scope: 'Static checks and benchmark measurements only. Read each release license before reuse.',
    training_v2: { catalog: absoluteUrl('/data/v2/catalog.json'), ...training.stats },
    publisher: SITE.name,
    homepage: absoluteUrl('/data/'),
    methodology: absoluteUrl('/methodology/v1/'),
    v1_release: {
      release_id: releaseBundle.manifest.release_id,
      data_mode: releaseBundle.manifest.data_mode,
      is_demo: releaseBundle.manifest.data_mode === 'demo',
      training_eligible: false,
      manifest: absoluteUrl('/data/v1/release.json'),
      traces_index: absoluteUrl('/data/v1/traces-index.json'),
      datasets_catalog: absoluteUrl('/data/v1/datasets.json'),
      quality_report: absoluteUrl('/data/v1/quality-report.json'),
    },
    counts: {
      skills: views.length,
      benchmarked: views.filter(view => view.result).length,
      runs: runs.length,
      sourceAudits: getSourceAudits().length,
      v1PublicRuns: releaseStats.publicRuns,
      v1DownloadableDatasets: releaseStats.downloadableDatasets,
      v1TrainingSamples: releaseStats.trainingSamples,
    },
    files: files.map(file => ({
      path: `/data/${file.path}`,
      url: absoluteUrl(`/data/${file.path}`),
      contentType: file.contentType,
      bytes: Buffer.byteLength(file.body),
      sha256: createHash('sha256').update(file.body).digest('hex'),
      description: file.description,
    })),
  };
  return [...files, { path: 'index.json', contentType: 'application/json', description: 'This manifest.', body: json(manifest) }];
}

let cache: DatasetFile[] | null = null;
export function getDatasetFiles(): DatasetFile[] { return cache ??= render(); }

/** Latest authored date across the dataset, never the build time. */
export function datasetModified(): string {
  const skillLatest = getSkillViews().filter(view => view.indexable).map(view => view.dateModified).sort().at(-1) ?? '2026-10-29';
  const releaseDate = getReleaseBundle().manifest.published_at.slice(0, 10);
  return [releaseDate, skillLatest, getTrainingCatalog().catalog.generated_at.slice(0, 10)].sort().at(-1)!;
}
