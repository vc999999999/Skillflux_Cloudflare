import { getTraces } from './releases';
import { getTrainingCatalog } from './training-catalog';
import type { TrainingEntry } from './training-schema';

export function linkedPackages(field: 'source_id' | 'skill_id' | 'trace_id', id: string) {
  return getTrainingCatalog().releases.filter(({ relations, entry }) =>
    entry.status === 'published' && relations.some(relation => relation[field] === id));
}

export function traceExamples(traceId: string) {
  return getTrainingCatalog().releases.flatMap(({ entry, examples }) =>
    examples.filter(({ lineage }) => lineage.trace_id === traceId && lineage.trace_url)
      .map(example => ({ entry, ...example })));
}

export function trainingTraces() {
  const existing = new Set(getTraces().map(t => t.trace_id));
  const traces = [];
  for (const { entry, examples } of getTrainingCatalog().releases) {
    for (const { lineage } of examples) {
      const { trace_id, source_id, skill_id, trace_url } = lineage;
      if (!trace_url || existing.has(trace_id)) continue;
      existing.add(trace_id);
      traces.push({ trace_id, source_id, skill_id, title: entry.title });
    }
  }
  return traces;
}

export function sampleLinks(entry: TrainingEntry, sample: string) {
  return entry.profile_ids.map(profile => ({
    profile,
    href: `/datasets/${entry.slug}/${entry.version}/?profile=${profile}#sample-${sample}`,
  }));
}
