import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { getReleaseBundle } from './releases';
import { requireValid, checkUnique, parsePublic, checkIndependentInput, read } from './training-validation';
import { trainingSchemas as schema, type TrainingManifest, type TrainingExample, type TrainingRelease } from './training-schema';

type Sample = TrainingExample['sample'];
type LocalFiles = Map<string, Uint8Array>;

function rows<T>(local: LocalFiles, path: string, type: z.ZodType<T>) {
  const bytes = local.get(path);
  requireValid(bytes, path + ': missing JSONL');
  return Buffer.from(bytes).toString('utf8').split(/\r?\n/).filter(line => line.trim()).map((line, index) =>
    parsePublic(type, line, path + ':' + (index + 1)));
}

function keyed<T>(items: T[], key: (row: T) => string, file: string) {
  const index = new Map(items.map(row => [key(row), row]));
  requireValid(index.size === items.length, file + ': duplicate ID');
  return index;
}

function validateSource(line: TrainingExample['lineage'], dir: string, sourceIds: Set<string>) {
  const { source_id, skill_id } = line;
  requireValid(!source_id || sourceIds.has(source_id), 'evidence/lineage.jsonl: unknown source_id');
  if (skill_id) {
    const skill = JSON.parse(read(dir, 'skills/' + skill_id + '.json').toString());
    const health = JSON.parse(read(dir, 'health/' + skill_id + '.json').toString());
    requireValid(skill.id === skill_id && skill.status !== 'draft' && skill.status !== 'delisted'
      && health.commitSha === skill.source.commitSha && (!source_id || skill.sourceSiteSlug === source_id),
      'evidence/lineage.jsonl: unlisted or mismatched skill_id');
  }
}

function checkMessageLinks(sample: Sample, labels?: TrainingExample['labels']) {
  const callIds = new Map<string, number>();
  const feedback = new Set<string>();
  const tools = new Set(sample.tools.map(t => t.function.name));
  requireValid(tools.size === sample.tools.length, 'duplicate tool');
  for (const [idx, msg] of sample.messages.entries()) {
    requireValid(msg.content !== undefined || (msg.role === 'assistant' && msg.tool_calls?.length),
      'messages: content required');
    requireValid((msg.role === 'tool') === !!msg.tool_call_id, 'messages: unexpected or missing tool_call_id');
    if (msg.tool_call_id) {
      requireValid(callIds.has(msg.tool_call_id) && !feedback.has(msg.tool_call_id), 'messages: unmatched feedback');
      feedback.add(msg.tool_call_id);
    }
    for (const call of msg.tool_calls ?? []) {
      requireValid(msg.role === 'assistant' && tools.has(call.function.name) && !callIds.has(call.id),
        'messages: unknown tool or duplicate call');
      callIds.set(call.id, idx);
    }
  }
  if (!labels) return;
  const indices = new Set(labels.target_message_indices);
  const excluded = new Set(labels.excluded_calls.map(call => call.call_id));
  requireValid(indices.size > 0 && indices.size === labels.target_message_indices.length
    && [...indices].every(i => sample.messages[i]?.role === 'assistant')
    && labels.terminal_supervised === (indices.has(sample.messages.length - 1) && !!sample.messages.at(-1)?.content),
    'labels/supervision.jsonl: invalid target_message_indices');
  checkUnique([...labels.target_call_ids, ...labels.excluded_calls.map(call => call.call_id)], 'supervision call');
  requireValid([...excluded].every(c => callIds.has(c)) && labels.target_call_ids.every(c =>
    indices.has(callIds.get(c)!) && feedback.has(c)), 'labels/supervision.jsonl: invalid target or excluded calls');
  for (const index of indices) {
    const message = sample.messages[index]!;
    requireValid(message.content || message.tool_calls?.some(c => labels.target_call_ids.includes(c.id)),
      'labels/supervision.jsonl: no target content or call');
  }
}

/** Validate downloaded shards with the same joins as local data, retaining only identifiers and public previews. */
export function trainingRows(manifest: TrainingManifest, local: LocalFiles) {
  const { train, validation, self_test, preview } = manifest.splits;
  const paths = Object.values(manifest.splits).flatMap(split => split.paths);
  checkUnique(paths, 'split path');
  requireValid(paths.every(path => path.endsWith('.jsonl') && manifest.files.some(f => f.path === path)),
    'manifest.json: invalid split paths');
  const testRows = self_test.paths.flatMap(p => rows(local, p, schema.self_test));
  for (const task of testRows) {
    requireValid(task.input.startsWith('inputs/') && task.grader.startsWith('graders/')
      && manifest.files.some(f => f.path === 'evaluation/' + task.input) && local.has('evaluation/' + task.grader),
      'evaluation/tasks: unknown input or grader');
  }
  const validationRows = validation.paths.flatMap(p => rows(local, p, schema.sample));
  const validateRow = (row: Sample, split: Sample['split']) => {
    requireValid(!row.fixture && row.split === split && row.view === manifest.view
      && !/^(?:demo|fixture)-/i.test(row.trace_id) && !/^(?:demo|fixture)-/i.test(row.sample_id),
      'data/' + split + ': demo, fixture or split/view mismatch');
    if (!manifest.requires_original_skill) checkIndependentInput(row, 'data/' + split);
    requireValid(row.tools.every(tool => manifest.required_tools.includes(tool.function.name)), 'data/' + split + ': undeclared tool');
  };
  for (const row of validationRows) {
    validateRow(row, 'validation');
    checkMessageLinks(row);
  }
  const validationIds = new Set(validationRows.map(r => r.sample_id));
  requireValid(validationIds.size === validation.unique_samples && validationRows.length === validation.unique_samples
    && new Set(validationRows.map(r => r.template_id)).size === validation.template_count,
    'data/validation: duplicate or mismatched split counts');
  requireValid(testRows.length === self_test.unique_samples && new Set(testRows.map(r => r.task_id)).size === self_test.unique_samples
    && new Set(testRows.map(r => r.template_id)).size === self_test.template_count,
    'evaluation/tasks: duplicate or mismatched split counts');
  const previewBytes = preview.paths.reduce((total, p) => total + (local.get(p)?.byteLength ?? 0), 0);
  requireValid(previewBytes <= 128 * 1024 && preview.unique_samples > 0 && preview.unique_samples <= 12,
    'data/preview: expected 1–12 examples, at most 128 KiB');
  const previews = preview.paths.flatMap(p => rows(local, p, schema.sample));
  requireValid(previews.length === preview.unique_samples && new Set(previews.map(r => r.template_id)).size === preview.template_count,
    'data/preview: mismatched split counts');
  const previewMap = keyed(previews, r => r.sample_id, 'data/preview');
  const labels = keyed(rows(local, 'labels/supervision.jsonl', schema.supervision), r => r.sample_id, 'labels/supervision.jsonl');
  const lineage = keyed(rows(local, 'evidence/lineage.jsonl', schema.lineage), r => r.sample_id, 'evidence/lineage.jsonl');
  const verifications = keyed(rows(local, 'evidence/verification.jsonl', schema.verification), r => r.verification_id, 'evidence/verification.jsonl');
  requireValid(labels.size === train.unique_samples && lineage.size === labels.size, 'missing labels or lineage');
  requireValid(new Set([...lineage.values()].map(v => v.verification_id)).size === verifications.size,
    'evidence/verification.jsonl: orphan verification');
  const sampleIds = new Set<string>();
  const templates = new Set<string>();
  const join = (sample: Sample): TrainingExample => {
    validateRow(sample, 'train');
    const id = sample.sample_id;
    const label = labels.get(id);
    const line = lineage.get(id);
    const verification = line && verifications.get(line.verification_id);
    requireValid(label && line && verification && sample.trace_id === line.trace_id,
      'evidence/lineage.jsonl: orphan sample or verification');
    requireValid(manifest.requires_original_skill || line.independent_replay, 'evidence/lineage.jsonl: missing independent replay');
    checkMessageLinks(sample, label);
    return { sample, labels: label, lineage: line, verification };
  };
  return {
    lineage,
    examples: previews.map(join),
    add(raw: string, path: string) {
      const sample = parsePublic(schema.sample, raw, path);
      const id = sample.sample_id;
      requireValid(!sampleIds.has(id) && !validationIds.has(id), path + ': duplicate sample_id');
      join(sample);
      const excerpt = previewMap.get(id);
      requireValid(!excerpt || isDeepStrictEqual(excerpt, sample), path + ': preview differs from original');
      sampleIds.add(id);
      templates.add(sample.template_id);
    },
    finish() {
      requireValid(sampleIds.size === train.unique_samples && templates.size === train.template_count
        && previews.every(p => sampleIds.has(p.sample_id)), 'data/train: incomplete preview or mismatched split counts');
    },
  };
}

export function validateSamples(manifest: TrainingManifest, local: LocalFiles, dataDir: string) {
  const validator = trainingRows(manifest, local);
  const sites = JSON.parse(read(dataDir, 'sites.json').toString()) as { slug: string }[];
  const sourceIds = new Set(sites.map(site => site.slug));
  const checkedSources = new Set<string>();
  const relations = new Map<string, TrainingRelease['relations'][number]>();
  const v1 = getReleaseBundle();
  const known = new Map(v1.traces.map(t => [t.trace_id, t]));
  const summaries = new Set(validator.examples.filter(e => e.lineage.trace_url).map(e => e.sample.trace_id));
  for (const line of validator.lineage.values()) {
    const { source_id, skill_id, trace_id, trace_url } = line;
    const source = JSON.stringify([source_id, skill_id]);
    if (!checkedSources.has(source)) validateSource(line, dataDir, sourceIds);
    checkedSources.add(source);
    const trace = known.get(trace_id);
    if (trace) {
      requireValid(v1.manifest.data_mode === 'production' && !trace.task.synthetic
        && (!source_id || trace.source_id === source_id) && (!skill_id || trace.skill.id === skill_id),
        'evidence/lineage.jsonl: demo or mismatched trace');
    }
    requireValid(!trace_url || ((trace || summaries.has(trace_id)) && trace_url === 'https://skillflux.app/traces/' + trace_id + '/'),
      'evidence/lineage.jsonl: invalid trace_url');
    if (source_id || skill_id || trace_url) {
      const relation = { source_id, skill_id, trace_id: trace_url ? trace_id : null };
      relations.set(JSON.stringify(relation), relation);
    }
  }
  for (const path of manifest.splits.train.paths) {
    if (!local.has(path)) continue;
    for (const line of Buffer.from(local.get(path)!).toString().split(/\r?\n/)) {
      if (line.trim()) validator.add(line, path);
    }
  }
  if (manifest.splits.train.paths.every(p => local.has(p))) validator.finish();
  return { examples: validator.examples, relations: [...relations.values()] };
}
