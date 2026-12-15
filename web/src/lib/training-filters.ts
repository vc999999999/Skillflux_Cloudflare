import { rankFor, type GlobalSearchEntry } from './global-search';
import type { TrainingEntry } from './training-schema';

export const filterKeys = ['capability', 'task', 'model', 'skill', 'method', 'license', 'evidence', 'language', 'version'] as const;
type FilterKey = typeof filterKeys[number];
type Filters = Partial<Record<FilterKey | 'q', string>>;
type Facets = Record<FilterKey, string[]>;
export type ProfileIndex = {
  facets: Facets;
  search: Pick<GlobalSearchEntry, 'title' | 'description' | 'keywords'>;
  current: boolean;
};

export function profileIndex(entry: TrainingEntry, profile: TrainingEntry['profiles_summary'][number],
  { title, description, keywords }: GlobalSearchEntry): ProfileIndex {
  return {
    facets: {
      capability: entry.capabilities.map(cap => cap.capability_id), task: entry.task_types,
      model: [profile.base_model], skill: [entry.requires_original_skill ? 'required' : 'independent'],
      method: [profile.method], license: [entry.license], evidence: [profile.evidence_level],
      language: entry.languages, version: [entry.version],
    },
    search: { title, description, keywords },
    current: entry.status === 'published',
  };
}

/** Every filter, including free text, must match the same profile. */
export function profileRanker(filters: Filters) {
  const rank = rankFor(filters.q ?? '');
  return (index: ProfileIndex) => {
    if (!index.current && !filters.version) return -1;
    return filterKeys.every(key => !filters[key] || index.facets[key].includes(filters[key]!))
      ? rank(index.search) : -1;
  };
}

export function readTrainingFilters(params: URLSearchParams, profiles: ProfileIndex[]): Filters {
  const filters: Filters = {};
  const query = params.get('q')?.trim().slice(0, 200);
  if (query) filters.q = query;
  for (const key of filterKeys) {
    const value = params.get(key);
    if (value && profiles.some(profile => profile.facets[key].includes(value))) filters[key] = value;
  }
  return filters;
}
