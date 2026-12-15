import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { ZodError } from 'zod';
import type { Site } from './content';
import {
  DatasetsCatalogSchema,
  MemberRowSchema,
  ReleaseManifestSchema,
  SampleRowSchema,
  TraceEventSchema,
  TraceRecordSchema,
  type DatasetVersion,
  type MemberRow,
  type ReleaseManifest,
  type SampleRow,
  type TraceEvent,
  type TraceRecord,
} from './release-schema';

export function resolveDefaultReleaseDir(): string {
  const candidates = [
    import.meta.dirname ? resolve(import.meta.dirname, '../../data/releases/current') : '',
    resolve(process.cwd(), 'data/releases/current'),
    resolve(process.cwd(), 'web/data/releases/current'),
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (existsSync(join(candidate, 'release.json'))) return candidate;
  }
  return candidates[0]!;
}

export const DEFAULT_RELEASE_DIR = resolveDefaultReleaseDir();

export interface ReleaseBundle {
  dir: string;
  manifest: ReleaseManifest;
  traces: TraceRecord[];
  eventsByTrace: Map<string, TraceEvent[]>;
  datasets: DatasetVersion[];
  membersByDataset: Map<string, MemberRow[]>;
  samplesByDataset: Map<string, SampleRow[]>;
  rawFilesOnDisk: Map<string, { bytes: number; sha256: string; buffer: Buffer }>;
}

export interface ReleaseStats {
  validSourceSites: number;
  otherSourcesCount: number;
  filteredOutSites: number;
  publicRuns: number;
  verifiedPass: number;
  verifiedFail: number;
  ungradedCount: number;
  timeoutCount: number;
  infraErrorCount: number;
  gradedTotal: number;
  gradedPassRate: number | null;
  downloadableDatasets: number;
  trainingSamples: number;
}

export interface TimelineEntry {
  event: TraceEvent;
  pairStatus: 'none' | 'paired' | 'unpaired_call' | 'orphan_result';
  pairedSeq?: number;
  pairedToolName?: string | null;
  displayOutput: string | null;
  authorizedRawOutput: string | null;
  hasVisibleDiff: boolean;
  isError: boolean;
}

export interface ComparablePairSummary {
  key: string;
  taskId: string;
  taskVersion: string;
  taskTitle: string;
  taskTitleZh?: string;
  modelName: string;
  modelVersion: string | null;
  agentName: string;
  agentVersion: string | null;
  grader: string;
  withCount: number;
  withPasses: number;
  withoutCount: number;
  withoutPasses: number;
  totalN: number;
  deltaRate: number;
  traceIds: string[];
}

export interface QualityReport {
  schema: 'skillflux-quality-report/v1';
  release_id: string;
  data_mode: 'demo' | 'production';
  generated_from_published_at: string;
  valid: boolean;
  blocking_errors: string[];
  duplicate_ids: string[];
  invalid_foreign_keys: string[];
  hash_mismatches: string[];
  unauthorized_files: string[];
  unpaired_tool_calls: Array<{ trace_id: string; seq: number; call_id: string | null; kind: 'unpaired_call' | 'orphan_result' }>;
  missing_evidence: Array<{ trace_id: string; coverage_level: string; missing: string[] }>;
  missing_versions: Array<{ trace_id: string; fields: string[] }>;
  ungraded_records: string[];
  summary: {
    traces_total: number;
    datasets_total: number;
    blocking_error_count: number;
    warning_count: number;
  };
}

export function datasetKey(slug: string, version: string): string {
  return `${slug}@${version}`;
}

export function sha256Text(content: string | Uint8Array): string {
  return createHash('sha256').update(content).digest('hex');
}

// Native JSON and schema errors may embed fragments of unreleased records.
function parseReleaseJson<T>(content: string, label: string, parse: (value: unknown) => T): T {
  let value: unknown;
  try {
    value = JSON.parse(content);
  } catch {
    throw new Error(label + ': invalid JSON');
  }
  try {
    return parse(value);
  } catch (error) {
    const issue = error instanceof ZodError ? error.issues[0] : undefined;
    const field = issue?.path.map(key => /^[a-z0-9_]+$/.test(String(key)) ? key : '?').join('.');
    throw new Error(label + ': invalid record' + (field ? ' at ' + field : ''));
  }
}

export function parseJsonl<T>(content: string, parseLine: (raw: unknown, line: number) => T, label: string): T[] {
  const lines = content.split(/\r?\n/);
  const items: T[] = [];
  for (let idx = 0; idx < lines.length; idx++) {
    const trimmed = lines[idx]!.trim();
    if (!trimmed) continue;
    items.push(parseReleaseJson(trimmed, label + ':' + (idx + 1), raw => parseLine(raw, idx + 1)));
  }
  return items;
}

function walkFiles(dir: string, base = dir): string[] {
  if (!existsSync(dir)) return [];
  const entries = readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkFiles(full, base));
    } else if (entry.isFile()) {
      files.push(relative(base, full).replaceAll('\\', '/'));
    }
  }
  return files.sort();
}

export function createEmptyReleaseBundle(dir = DEFAULT_RELEASE_DIR): ReleaseBundle {
  return {
    dir,
    manifest: {
      schema_version: 1,
      release_id: 'empty-release',
      data_mode: 'production',
      published_at: '2026-12-14T00:00:00Z',
      review_status: 'approved',
      methodology_version: '1',
      files: [],
    },
    traces: [],
    eventsByTrace: new Map(),
    datasets: [],
    membersByDataset: new Map(),
    samplesByDataset: new Map(),
    rawFilesOnDisk: new Map(),
  };
}

export function loadReleaseBundle(releaseDir = resolveDefaultReleaseDir()): ReleaseBundle {
  if (!existsSync(releaseDir)) {
    return createEmptyReleaseBundle(releaseDir);
  }
  const manifestPath = join(releaseDir, 'release.json');
  if (!existsSync(manifestPath)) {
    throw new Error('Missing release.json');
  }
  const manifest = parseReleaseJson(readFileSync(manifestPath, 'utf8'), 'release.json', raw => ReleaseManifestSchema.parse(raw));

  const tracesPath = join(releaseDir, 'traces.jsonl');
  const traces = existsSync(tracesPath)
    ? parseJsonl(readFileSync(tracesPath, 'utf8'), raw => TraceRecordSchema.parse(raw), 'traces.jsonl')
    : [];

  const eventsByTrace = new Map<string, TraceEvent[]>();
  const eventsDir = join(releaseDir, 'events');
  if (existsSync(eventsDir)) {
    for (const file of readdirSync(eventsDir).filter(name => name.endsWith('.jsonl')).sort()) {
      const traceId = file.replace(/\.jsonl$/, '');
      const events = parseJsonl(
        readFileSync(join(eventsDir, file), 'utf8'),
        raw => TraceEventSchema.parse(raw),
        `events/${file}`
      ).sort((a, b) => a.seq - b.seq);
      eventsByTrace.set(traceId, events);
    }
  }

  const datasetsPath = join(releaseDir, 'datasets.json');
  const datasetsCatalog = existsSync(datasetsPath)
    ? parseReleaseJson(readFileSync(datasetsPath, 'utf8'), 'datasets.json', raw => DatasetsCatalogSchema.parse(raw))
    : { schema_version: 1 as const, datasets: [] };

  const membersByDataset = new Map<string, MemberRow[]>();
  const samplesByDataset = new Map<string, SampleRow[]>();

  for (const ds of datasetsCatalog.datasets) {
    const key = datasetKey(ds.slug, ds.version);
    if (ds.version === '.' || ds.version === '..') throw new Error(`Unsafe dataset version in ${key}`);
    const memberPath = join(releaseDir, 'members', ds.slug, `${ds.version}.jsonl`);
    if (existsSync(memberPath)) {
      const members = parseJsonl(
        readFileSync(memberPath, 'utf8'),
        raw => MemberRowSchema.parse(raw),
        `members/${ds.slug}/${ds.version}.jsonl`
      );
      membersByDataset.set(key, members);
    } else {
      membersByDataset.set(key, []);
    }

    const samplePath = join(releaseDir, 'downloads', ds.slug, ds.version, 'samples.jsonl');
    if (existsSync(samplePath)) {
      const samples = parseJsonl(
        readFileSync(samplePath, 'utf8'),
        raw => SampleRowSchema.parse(raw),
        `downloads/${ds.slug}/${ds.version}/samples.jsonl`
      );
      samplesByDataset.set(key, samples);
    }
  }

  const rawFilesOnDisk = new Map<string, { bytes: number; sha256: string; buffer: Buffer }>();
  for (const relPath of walkFiles(releaseDir)) {
    if (relPath === 'release.json') continue;
    const full = join(releaseDir, relPath);
    const buffer = readFileSync(full);
    rawFilesOnDisk.set(relPath, {
      bytes: statSync(full).size,
      sha256: sha256Text(buffer),
      buffer,
    });
  }

  return {
    dir: releaseDir,
    manifest,
    traces,
    eventsByTrace,
    datasets: datasetsCatalog.datasets,
    membersByDataset,
    samplesByDataset,
    rawFilesOnDisk,
  };
}

export function safeExternalHref(value: string): string | null {
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.toString();
    return null;
  } catch {
    return null;
  }
}

export function normalizeSiteIdentifier(site: Site): string {
  try {
    const u = new URL(site.canonicalUrl);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'github.com') {
      const parts = u.pathname.replace(/^\/+|\/+$/g, '').split('/');
      if (parts.length >= 2) return `github.com/${parts[0]!.toLowerCase()}/${parts[1]!.toLowerCase()}`;
    }
    return host;
  } catch {
    return site.slug;
  }
}

export function isWebsiteSource(site: Site): boolean {
  try {
    const u = new URL(site.canonicalUrl);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'github.com' || host === 'gitlab.com') return false;
  } catch {
    return false;
  }
  return site.category !== 'repo';
}

export interface DirectoryClassification {
  validWebsites: Site[];
  otherSources: Site[];
  inactiveOrWatching: Site[];
  dedupedCount: number;
  aliasesByCanonicalKey: Map<string, string[]>;
}

export function classifyDirectorySites(sites: Site[]): DirectoryClassification {
  const validWebsites: Site[] = [];
  const otherSources: Site[] = [];
  const inactiveOrWatching: Site[] = [];
  const seenWebsiteKeys = new Set<string>();
  const aliasesByCanonicalKey = new Map<string, string[]>();

  for (const site of sites) {
    const key = normalizeSiteIdentifier(site);
    const aliases = aliasesByCanonicalKey.get(key) ?? [];
    aliases.push(site.slug);
    aliasesByCanonicalKey.set(key, aliases);

    if (site.status !== 'active') {
      inactiveOrWatching.push(site);
      otherSources.push(site);
      continue;
    }
    if (isWebsiteSource(site)) {
      if (!seenWebsiteKeys.has(key)) {
        seenWebsiteKeys.add(key);
        validWebsites.push(site);
      } else {
        otherSources.push(site);
      }
    } else {
      otherSources.push(site);
    }
  }

  return {
    validWebsites,
    otherSources,
    inactiveOrWatching,
    dedupedCount: seenWebsiteKeys.size,
    aliasesByCanonicalKey,
  };
}

export function computeReleaseStats(input: {
  traces: TraceRecord[];
  datasets: DatasetVersion[];
  membersByDataset: Map<string, MemberRow[]>;
  sites: Site[];
}): ReleaseStats {
  const classified = classifyDirectorySites(input.sites);
  const uniqueTraces = new Map<string, TraceRecord>();
  for (const trace of input.traces) {
    if (!uniqueTraces.has(trace.trace_id)) uniqueTraces.set(trace.trace_id, trace);
  }
  const traces = [...uniqueTraces.values()];
  const verifiedPass = traces.filter(t => t.verification.verdict === 'pass').length;
  const verifiedFail = traces.filter(t => t.verification.verdict === 'fail').length;
  const ungradedCount = traces.filter(t => t.verification.verdict === 'ungraded').length;
  const timeoutCount = traces.filter(t => t.execution === 'timeout').length;
  const infraErrorCount = traces.filter(t => t.execution === 'infra_error').length;
  const gradedTotal = verifiedPass + verifiedFail;

  const downloadableSlugs = new Set(
    input.datasets
      .filter(ds => ds.status !== 'withdrawn' && ds.files.some(f => f.authorized !== false))
      .map(ds => ds.slug)
  );

  const uniqueSampleIds = new Set<string>();
  for (const ds of input.datasets) {
    if (ds.status !== 'published') continue;
    const members = input.membersByDataset.get(datasetKey(ds.slug, ds.version)) ?? [];
    for (const member of members) uniqueSampleIds.add(member.sample_id);
  }

  return {
    validSourceSites: classified.validWebsites.length,
    otherSourcesCount: classified.otherSources.length,
    filteredOutSites: classified.inactiveOrWatching.length,
    publicRuns: traces.length,
    verifiedPass,
    verifiedFail,
    ungradedCount,
    timeoutCount,
    infraErrorCount,
    gradedTotal,
    gradedPassRate: gradedTotal > 0 ? verifiedPass / gradedTotal : null,
    downloadableDatasets: downloadableSlugs.size,
    trainingSamples: uniqueSampleIds.size,
  };
}

/**
 * Strictly pairs tool_call and tool_result events by call_id (never by adjacent lines),
 * preserves parallel event order, and enforces raw vs model_visible separation.
 */
export function buildTimelinePairs(events: TraceEvent[]): TimelineEntry[] {
  const callsById = new Map<string, TraceEvent>();
  const resultsById = new Map<string, TraceEvent>();

  for (const event of events) {
    if (event.type === 'tool_call' && event.call_id) {
      callsById.set(event.call_id, event);
    } else if (event.type === 'tool_result' && event.call_id) {
      resultsById.set(event.call_id, event);
    }
  }

  return events.map(event => {
    let pairStatus: TimelineEntry['pairStatus'] = 'none';
    let pairedSeq: number | undefined;
    let pairedToolName: string | null | undefined;

    if (event.type === 'tool_call') {
      const match = event.call_id ? resultsById.get(event.call_id) : undefined;
      if (match) {
        pairStatus = 'paired';
        pairedSeq = match.seq;
        pairedToolName = match.tool_name ?? event.tool_name;
      } else {
        pairStatus = 'unpaired_call';
      }
    } else if (event.type === 'tool_result') {
      const match = event.call_id ? callsById.get(event.call_id) : undefined;
      if (match) {
        pairStatus = 'paired';
        pairedSeq = match.seq;
        pairedToolName = match.tool_name ?? event.tool_name;
      } else {
        pairStatus = 'orphan_result';
      }
    }

    // Project once for HTML, Markdown and JSON. Hidden payloads must never
    // reappear as call arguments or as alternate copies of the raw result.
    const visible = event.visibility === 'public' || event.visibility === 'model_visible';
    const rawAllowed = (visible || event.visibility === 'raw_only') && event.raw_authorized === true;
    const authorizedRawOutput = rawAllowed && typeof event.raw_output === 'string'
      ? event.raw_output
      : null;
    const payload: TraceEvent['payload'] = visible ? {} : { redacted: true };
    let displayOutput: string | null = null;
    if (visible) {
      const { input, output, text, error, artifact, is_error } = event.payload;
      const fallback = typeof output === 'string' ? output : typeof text === 'string' ? text : null;
      displayOutput = event.model_visible_output !== undefined ? event.model_visible_output
        : fallback === event.raw_output ? null : fallback;
      if (event.type === 'tool_call' && input !== undefined) payload.input = input;
      if (typeof output === 'string' && displayOutput?.includes(output)) payload.output = output;
      if (typeof text === 'string' && displayOutput?.includes(text)) payload.text = text;
      if (typeof error === 'string' && error !== event.raw_output) payload.error = error;
      if (typeof artifact === 'string' && artifact !== event.raw_output) payload.artifact = artifact;
      if (typeof is_error === 'boolean') payload.is_error = is_error;
    }

    const hasVisibleDiff = Boolean(
      authorizedRawOutput !== null && displayOutput !== authorizedRawOutput
    ) || Boolean(event.truncated);

    const isError = event.type === 'error'
      || event.payload.is_error === true
      || (typeof event.payload.error === 'string' && event.payload.error.length > 0);

    return {
      event: {
        ...event,
        payload,
        model_visible_output: displayOutput,
        raw_authorized: rawAllowed,
        raw_output: authorizedRawOutput,
        truncation_note: visible ? event.truncation_note : null,
      },
      pairStatus,
      pairedSeq,
      pairedToolName,
      displayOutput,
      authorizedRawOutput,
      hasVisibleDiff,
      isError,
    };
  });
}

export function findComparablePairs(traces: TraceRecord[]): ComparablePairSummary[] {
  const groups = new Map<string, TraceRecord[]>();
  for (const trace of traces) {
    if (!trace.verification.grader || (trace.arm !== 'with' && trace.arm !== 'without')) continue;
    const key = [
      trace.task.id,
      trace.task.version,
      trace.model.name,
      trace.model.version ?? '',
      trace.agent.name,
      trace.agent.version ?? '',
      trace.verification.grader,
    ].join('||');
    const list = groups.get(key) ?? [];
    list.push(trace);
    groups.set(key, list);
  }

  const summaries: ComparablePairSummary[] = [];
  for (const [key, list] of groups.entries()) {
    const withArms = list.filter(t => t.arm === 'with' && t.verification.verdict !== 'ungraded');
    const withoutArms = list.filter(t => t.arm === 'without' && t.verification.verdict !== 'ungraded');
    if (withArms.length === 0 || withoutArms.length === 0) continue;
    const first = list[0]!;
    const withPasses = withArms.filter(t => t.verification.verdict === 'pass').length;
    const withoutPasses = withoutArms.filter(t => t.verification.verdict === 'pass').length;
    summaries.push({
      key,
      taskId: first.task.id,
      taskVersion: first.task.version,
      taskTitle: first.task.title,
      taskTitleZh: first.task.title_zh,
      modelName: first.model.name,
      modelVersion: first.model.version,
      agentName: first.agent.name,
      agentVersion: first.agent.version,
      grader: first.verification.grader!,
      withCount: withArms.length,
      withPasses,
      withoutCount: withoutArms.length,
      withoutPasses,
      totalN: withArms.length + withoutArms.length,
      deltaRate: withPasses / withArms.length - withoutPasses / withoutArms.length,
      traceIds: list.map(t => t.trace_id),
    });
  }
  return summaries.sort((a, b) => a.taskId.localeCompare(b.taskId));
}

export function selectFeaturedTrace(
  traces: TraceRecord[],
  eventsByTrace: Map<string, TraceEvent[]>
): TraceRecord | null {
  if (traces.length === 0) return null;
  const hasTimelineRecovery = (trace: TraceRecord) => {
    if (trace.has_recovery) return true;
    const events = eventsByTrace.get(trace.trace_id) ?? [];
    const firstErrorIdx = events.findIndex(e => e.type === 'error' || e.payload.is_error === true);
    return firstErrorIdx >= 0 && firstErrorIdx < events.length - 1;
  };
  const sorted = [...traces].sort((a, b) => b.published_at.localeCompare(a.published_at) || a.trace_id.localeCompare(b.trace_id));
  return sorted.find(t => t.verification.verdict === 'pass' && t.coverage.level !== 'summary' && hasTimelineRecovery(t))
    ?? sorted.find(t => t.verification.verdict === 'pass' && t.coverage.level !== 'summary')
    ?? sorted.find(t => t.verification.verdict === 'pass')
    ?? sorted[0]!;
}

export function validateReleaseBundle(bundle: ReleaseBundle, validSourceIds: Set<string>): QualityReport {
  const blockingErrors: string[] = [];
  const duplicateIds: string[] = [];
  const invalidForeignKeys: string[] = [];
  const hashMismatches: string[] = [];
  const unauthorizedFiles: string[] = [];
  const unpairedToolCalls: QualityReport['unpaired_tool_calls'] = [];
  const missingEvidence: QualityReport['missing_evidence'] = [];
  const missingVersions: QualityReport['missing_versions'] = [];
  const ungradedRecords: string[] = [];

  if (bundle.manifest.data_mode === 'production') {
    if (bundle.manifest.review_status !== 'approved') {
      blockingErrors.push(`production release requires review_status="approved", got "${bundle.manifest.review_status}"`);
    }
    if (bundle.manifest.release_id.startsWith('demo-')) {
      blockingErrors.push(`production release_id must not start with "demo-": ${bundle.manifest.release_id}`);
    }
  }

  const seenTraceIds = new Set<string>();
  for (const trace of bundle.traces) {
    if (bundle.manifest.data_mode === 'production' && trace.trace_id.startsWith('demo-')) {
      blockingErrors.push(`production release cannot include demo trace_id "${trace.trace_id}"`);
    }
    if (seenTraceIds.has(trace.trace_id)) {
      duplicateIds.push(`trace:${trace.trace_id}`);
      blockingErrors.push(`duplicate trace_id: ${trace.trace_id}`);
    }
    seenTraceIds.add(trace.trace_id);

    if (trace.source_id !== null && !validSourceIds.has(trace.source_id)) {
      invalidForeignKeys.push(`trace:${trace.trace_id}->source:${trace.source_id}`);
      blockingErrors.push(`trace ${trace.trace_id} references unknown source_id "${trace.source_id}"`);
    }

    const events = bundle.eventsByTrace.get(trace.trace_id) ?? [];
    for (const ev of events) {
      if (ev.trace_id !== trace.trace_id) {
        invalidForeignKeys.push(`event:${ev.trace_id}#${ev.seq}->trace:${trace.trace_id}`);
        blockingErrors.push(`event file for ${trace.trace_id} contains mismatched trace_id "${ev.trace_id}"`);
      }
    }

    const timeline = buildTimelinePairs(events);
    for (const entry of timeline) {
      if (entry.pairStatus === 'unpaired_call' || entry.pairStatus === 'orphan_result') {
        unpairedToolCalls.push({
          trace_id: trace.trace_id,
          seq: entry.event.seq,
          call_id: entry.event.call_id ?? null,
          kind: entry.pairStatus,
        });
      }
    }

    if (trace.coverage.level === 'summary' || trace.coverage.missing.length > 0) {
      missingEvidence.push({
        trace_id: trace.trace_id,
        coverage_level: trace.coverage.level,
        missing: trace.coverage.missing,
      });
    }

    const missingVersionFields: string[] = [];
    if (!trace.model.version) missingVersionFields.push('model.version');
    if (!trace.agent.version) missingVersionFields.push('agent.version');
    if (!trace.skill.revision) missingVersionFields.push('skill.revision');
    if (missingVersionFields.length > 0) {
      missingVersions.push({ trace_id: trace.trace_id, fields: missingVersionFields });
    }

    if (trace.verification.verdict === 'ungraded') {
      ungradedRecords.push(trace.trace_id);
    }
  }

  for (const [traceId] of bundle.eventsByTrace) {
    if (!seenTraceIds.has(traceId)) {
      invalidForeignKeys.push(`events/${traceId}.jsonl->trace:${traceId}`);
      blockingErrors.push(`events/${traceId}.jsonl has no matching trace in traces.jsonl`);
    }
  }

  const seenDatasetVersions = new Set<string>();
  const declaredDownloadPaths = new Set<string>();

  for (const ds of bundle.datasets) {
    const key = datasetKey(ds.slug, ds.version);
    if (seenDatasetVersions.has(key)) {
      duplicateIds.push(`dataset:${key}`);
      blockingErrors.push(`duplicate dataset version: ${key}`);
    }
    seenDatasetVersions.add(key);

    const members = bundle.membersByDataset.get(key) ?? [];
    const seenSampleIds = new Set<string>();
    for (const member of members) {
      if (seenSampleIds.has(member.sample_id)) {
        duplicateIds.push(`sample:${key}:${member.sample_id}`);
        blockingErrors.push(`duplicate sample_id "${member.sample_id}" in ${key}`);
      }
      seenSampleIds.add(member.sample_id);
      if (!seenTraceIds.has(member.trace_id)) {
        invalidForeignKeys.push(`member:${key}:${member.sample_id}->trace:${member.trace_id}`);
        blockingErrors.push(`member ${member.sample_id} in ${key} references unknown trace_id "${member.trace_id}"`);
      }
    }

    if (ds.status === 'withdrawn' && ds.files.length > 0) {
      unauthorizedFiles.push(...ds.files.map(f => f.path));
      blockingErrors.push(`withdrawn dataset ${key} must not expose downloadable files`);
    }

    for (const file of ds.files) {
      // A valid digest cannot authorize an unrelated URL or another version's file.
      const name = file.path.split('/').at(-1)!;
      const expectedUrl = `/data/v1/datasets/${ds.slug}/${ds.version}/${name}`;
      if (!/^[a-zA-Z0-9_][a-zA-Z0-9._-]*$/.test(name) || !name.endsWith(`.${file.format}`)
        || file.path !== `downloads/${ds.slug}/${ds.version}/${name}`
        || (file.url !== expectedUrl && file.url !== `https://skillflux.app${expectedUrl}`)) {
        blockingErrors.push(`download path or URL mismatch in ${key}`);
      }
      if (file.authorized === false) {
        unauthorizedFiles.push(file.path);
        blockingErrors.push(`unauthorized dataset file in datasets.json: ${file.path}`);
      }
      declaredDownloadPaths.add(file.path);
      const disk = bundle.rawFilesOnDisk.get(file.path);
      if (!disk) {
        blockingErrors.push(`missing dataset download file: ${file.path}`);
        continue;
      }
      if (disk.bytes !== file.bytes || disk.sha256 !== file.sha256) {
        hashMismatches.push(file.path);
        blockingErrors.push(`checksum/size mismatch for ${file.path} (expected ${file.sha256}, got ${disk.sha256})`);
      }
    }

    if (ds.status !== 'withdrawn') {
      const samples = bundle.samplesByDataset.get(key);
      if (samples) {
        if (samples.length !== ds.sample_count) {
          blockingErrors.push(`sample_count mismatch in ${key}: datasets.json declares ${ds.sample_count}, samples.jsonl has ${samples.length}`);
        }
        if (members.length > 0 && members.length !== samples.length) {
          blockingErrors.push(`members count (${members.length}) disagrees with samples.jsonl (${samples.length}) in ${key}`);
        }
        const memberTraces = new Map(members.map(m => [m.sample_id, m.trace_id]));
        for (const s of samples) {
          if (s.data_mode !== bundle.manifest.data_mode) {
            blockingErrors.push(`sample ${s.sample_id} in ${key} has data_mode="${s.data_mode}" which disagrees with release data_mode="${bundle.manifest.data_mode}"`);
          }
          if (!seenTraceIds.has(s.trace_id)) {
            invalidForeignKeys.push(`sample:${key}:${s.sample_id}->trace:${s.trace_id}`);
            blockingErrors.push(`sample ${s.sample_id} in ${key} references unknown trace_id "${s.trace_id}"`);
          }
          if (members.length > 0 && memberTraces.get(s.sample_id) !== s.trace_id) {
            invalidForeignKeys.push(`sample:${key}:${s.sample_id}->members`);
            blockingErrors.push(`sample ${s.sample_id} in ${key} has missing or mismatched trace in members/${ds.slug}/${ds.version}.jsonl`);
          }
        }
      }
    }
  }

  const registeredManifestPaths = new Set(bundle.manifest.files.map(f => f.path));

  for (const fileEntry of bundle.manifest.files) {
    if (fileEntry.authorized === false) {
      unauthorizedFiles.push(fileEntry.path);
      blockingErrors.push(`unauthorized file listed in release.json: ${fileEntry.path}`);
    }
    const disk = bundle.rawFilesOnDisk.get(fileEntry.path);
    if (!disk) {
      blockingErrors.push(`release.json references missing file: ${fileEntry.path}`);
    } else if (disk.bytes !== fileEntry.bytes || disk.sha256 !== fileEntry.sha256) {
      hashMismatches.push(fileEntry.path);
      blockingErrors.push(`release.json hash/size mismatch for ${fileEntry.path}`);
    }
  }

  for (const relPath of bundle.rawFilesOnDisk.keys()) {
    if (!registeredManifestPaths.has(relPath)) {
      unauthorizedFiles.push(relPath);
      blockingErrors.push(`unregistered file in release directory is blocked from publishing: ${relPath}`);
    } else if (relPath.startsWith('downloads/') && !declaredDownloadPaths.has(relPath)) {
      unauthorizedFiles.push(relPath);
      blockingErrors.push(`unlisted file in downloads/ directory is blocked from publishing: ${relPath}`);
    }
  }

  const warningCount = unpairedToolCalls.length + missingEvidence.length + missingVersions.length + ungradedRecords.length;

  return {
    schema: 'skillflux-quality-report/v1',
    release_id: bundle.manifest.release_id,
    data_mode: bundle.manifest.data_mode,
    generated_from_published_at: bundle.manifest.published_at,
    valid: blockingErrors.length === 0,
    blocking_errors: blockingErrors,
    duplicate_ids: duplicateIds,
    invalid_foreign_keys: invalidForeignKeys,
    hash_mismatches: hashMismatches,
    unauthorized_files: [...new Set(unauthorizedFiles)],
    unpaired_tool_calls: unpairedToolCalls,
    missing_evidence: missingEvidence,
    missing_versions: missingVersions,
    ungraded_records: ungradedRecords,
    summary: {
      traces_total: bundle.traces.length,
      datasets_total: bundle.datasets.length,
      blocking_error_count: blockingErrors.length,
      warning_count: warningCount,
    },
  };
}

let cachedBundle: ReleaseBundle | undefined;

export function getReleaseBundle(): ReleaseBundle {
  return cachedBundle ??= loadReleaseBundle();
}

export function getTraces(): TraceRecord[] {
  return getReleaseBundle().traces;
}

export function getTraceById(traceId: string): TraceRecord | undefined {
  return getReleaseBundle().traces.find(t => t.trace_id === traceId);
}

export function getTraceEvents(traceId: string): TraceEvent[] {
  return getReleaseBundle().eventsByTrace.get(traceId) ?? [];
}

export function getDatasetVersions(): DatasetVersion[] {
  return getReleaseBundle().datasets;
}

export function getDatasetGroups(): Array<{ slug: string; latest: DatasetVersion; versions: DatasetVersion[] }> {
  const bySlug = new Map<string, DatasetVersion[]>();
  for (const ds of getDatasetVersions()) {
    const list = bySlug.get(ds.slug) ?? [];
    list.push(ds);
    bySlug.set(ds.slug, list);
  }
  return [...bySlug.entries()].map(([slug, versions]) => {
    const sorted = [...versions].sort((a, b) => b.published_at.localeCompare(a.published_at) || b.version.localeCompare(a.version));
    const latest = sorted.find(v => v.status === 'published') ?? sorted[0]!;
    return { slug, latest, versions: sorted };
  });
}

export function getDatasetVersion(slug: string, version: string): DatasetVersion | undefined {
  return getDatasetVersions().find(ds => ds.slug === slug && ds.version === version);
}

export function getDatasetMembers(slug: string, version: string): MemberRow[] {
  return getReleaseBundle().membersByDataset.get(datasetKey(slug, version)) ?? [];
}

export function getDatasetSamples(slug: string, version: string): SampleRow[] {
  return getReleaseBundle().samplesByDataset.get(datasetKey(slug, version)) ?? [];
}

export function getDatasetsForTrace(traceId: string): DatasetVersion[] {
  const bundle = getReleaseBundle();
  return bundle.datasets.filter(ds => {
    const members = bundle.membersByDataset.get(datasetKey(ds.slug, ds.version)) ?? [];
    return members.some(m => m.trace_id === traceId);
  });
}

export function getTracesForSource(sourceId: string): TraceRecord[] {
  return getTraces().filter(t => t.source_id === sourceId);
}

export function datasetVersionModified(): string {
  const bundle = getReleaseBundle();
  return bundle.manifest.published_at.slice(0, 10);
}
