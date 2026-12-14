export interface ExplorerTraceItem {
  trace_id: string;
  batch_id: string;
  source_id: string | null;
  task_id: string;
  task_version: string;
  task_title: string;
  task_title_zh: string;
  category: string;
  synthetic: boolean;
  skill_id: string;
  skill_label: string;
  skill_usage: string;
  arm: string;
  agent: string;
  agent_version: string | null;
  model: string;
  model_version: string | null;
  execution: string;
  verdict: string;
  grader: string | null;
  coverage_level: string;
  has_recovery: boolean;
  duration_ms: number | null;
  tokens_total: number | null;
  cost_usd: number | null;
  published_at: string;
  datasets: string[];
}

export type ExplorerSort = 'newest' | 'duration_asc' | 'duration_desc' | 'tokens_asc' | 'tokens_desc';

export interface ExplorerFilters {
  q: string;
  skill: string;
  category: string;
  model: string;
  agent: string;
  verdict: string;
  source: string;
  dataset: string;
  execution: string;
  coverage: string;
  arm: string;
  recovery: string;
  sort: ExplorerSort;
  page: number;
}

export interface ExplorerFacets {
  skill: Set<string>;
  category: Set<string>;
  model: Set<string>;
  agent: Set<string>;
  verdict: Set<string>;
  source: Set<string>;
  dataset: Set<string>;
  execution: Set<string>;
  coverage: Set<string>;
  arm: Set<string>;
}

export const EXPLORER_PAGE_SIZE = 25;

export const EXPLORER_FACET_KEYS = [
  'skill',
  'category',
  'model',
  'agent',
  'verdict',
  'source',
  'dataset',
  'execution',
  'coverage',
  'arm',
  'recovery',
] as const;

const VALID_SORTS = new Set<ExplorerSort>(['newest', 'duration_asc', 'duration_desc', 'tokens_asc', 'tokens_desc']);

export function buildExplorerFacets(items: ExplorerTraceItem[]): ExplorerFacets {
  const facets: ExplorerFacets = {
    skill: new Set(),
    category: new Set(),
    model: new Set(),
    agent: new Set(),
    verdict: new Set(),
    source: new Set(),
    dataset: new Set(),
    execution: new Set(),
    coverage: new Set(),
    arm: new Set(),
  };
  for (const item of items) {
    facets.skill.add(item.skill_id);
    facets.category.add(item.category);
    facets.model.add(item.model);
    facets.agent.add(item.agent);
    facets.verdict.add(item.verdict);
    if (item.source_id) facets.source.add(item.source_id);
    for (const ds of item.datasets) facets.dataset.add(ds);
    facets.execution.add(item.execution);
    facets.coverage.add(item.coverage_level);
    facets.arm.add(item.arm);
  }
  return facets;
}

export function readExplorerFilters(
  params: URLSearchParams,
  facets?: ExplorerFacets
): { filters: ExplorerFilters; invalidParams: string[] } {
  const invalidParams: string[] = [];

  const readFacet = (key: keyof ExplorerFacets): string => {
    const raw = params.get(key);
    if (!raw || raw === 'all') return 'all';
    if (facets && !facets[key].has(raw)) {
      invalidParams.push(`${key}=${raw}`);
      return 'all';
    }
    return raw;
  };

  const rawRecovery = params.get('recovery');
  let recovery = 'all';
  if (rawRecovery && rawRecovery !== 'all') {
    if (rawRecovery === 'yes' || rawRecovery === 'no') recovery = rawRecovery;
    else invalidParams.push(`recovery=${rawRecovery}`);
  }

  const rawSort = params.get('sort');
  let sort: ExplorerSort = 'newest';
  if (rawSort) {
    if (VALID_SORTS.has(rawSort as ExplorerSort)) sort = rawSort as ExplorerSort;
    else invalidParams.push(`sort=${rawSort}`);
  }

  const rawPage = params.get('page');
  let page = 1;
  if (rawPage !== null && rawPage !== '') {
    const parsed = Number(rawPage);
    if (Number.isInteger(parsed) && parsed >= 1) page = parsed;
    else invalidParams.push(`page=${rawPage}`);
  }

  return {
    filters: {
      q: (params.get('q') ?? '').slice(0, 200),
      skill: readFacet('skill'),
      category: readFacet('category'),
      model: readFacet('model'),
      agent: readFacet('agent'),
      verdict: readFacet('verdict'),
      source: readFacet('source'),
      dataset: readFacet('dataset'),
      execution: readFacet('execution'),
      coverage: readFacet('coverage'),
      arm: readFacet('arm'),
      recovery,
      sort,
      page,
    },
    invalidParams,
  };
}

export function writeExplorerFilters(url: URL, filters: ExplorerFilters): URL {
  const result = new URL(url);
  for (const key of ['q', ...EXPLORER_FACET_KEYS, 'sort', 'page'] as const) {
    result.searchParams.delete(key);
  }
  if (filters.q.trim()) result.searchParams.set('q', filters.q.trim());
  for (const key of EXPLORER_FACET_KEYS) {
    if (filters[key] && filters[key] !== 'all') {
      result.searchParams.set(key, filters[key]);
    }
  }
  if (filters.sort !== 'newest') result.searchParams.set('sort', filters.sort);
  if (filters.page > 1) result.searchParams.set('page', String(filters.page));
  return result;
}

function compareNullableAsc(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a - b;
}

function compareNullableDesc(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return b - a;
}

export function filterAndSortTraces(items: ExplorerTraceItem[], filters: ExplorerFilters): ExplorerTraceItem[] {
  const terms = filters.q.normalize('NFKC').trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const filtered = items.filter(item => {
    if (terms.length > 0) {
      const haystack = [
        item.trace_id,
        item.task_id,
        item.task_title,
        item.task_title_zh,
        item.skill_id,
        item.skill_label,
        item.model,
        item.agent,
        item.source_id ?? '',
      ].join(' ').normalize('NFKC').toLocaleLowerCase();
      if (!terms.every(term => haystack.includes(term))) return false;
    }
    if (filters.skill !== 'all' && item.skill_id !== filters.skill) return false;
    if (filters.category !== 'all' && item.category !== filters.category) return false;
    if (filters.model !== 'all' && item.model !== filters.model) return false;
    if (filters.agent !== 'all' && item.agent !== filters.agent) return false;
    if (filters.verdict !== 'all' && item.verdict !== filters.verdict) return false;
    if (filters.source !== 'all' && item.source_id !== filters.source) return false;
    if (filters.dataset !== 'all' && !item.datasets.includes(filters.dataset)) return false;
    if (filters.execution !== 'all' && item.execution !== filters.execution) return false;
    if (filters.coverage !== 'all' && item.coverage_level !== filters.coverage) return false;
    if (filters.arm !== 'all' && item.arm !== filters.arm) return false;
    if (filters.recovery === 'yes' && !item.has_recovery) return false;
    if (filters.recovery === 'no' && item.has_recovery) return false;
    return true;
  });

  return [...filtered].sort((a, b) => {
    if (filters.sort === 'duration_asc') return compareNullableAsc(a.duration_ms, b.duration_ms) || b.published_at.localeCompare(a.published_at);
    if (filters.sort === 'duration_desc') return compareNullableDesc(a.duration_ms, b.duration_ms) || b.published_at.localeCompare(a.published_at);
    if (filters.sort === 'tokens_asc') return compareNullableAsc(a.tokens_total, b.tokens_total) || b.published_at.localeCompare(a.published_at);
    if (filters.sort === 'tokens_desc') return compareNullableDesc(a.tokens_total, b.tokens_total) || b.published_at.localeCompare(a.published_at);
    return b.published_at.localeCompare(a.published_at) || a.trace_id.localeCompare(b.trace_id);
  });
}

export function paginateTraces<T>(items: T[], page: number, pageSize = EXPLORER_PAGE_SIZE): {
  items: T[];
  page: number;
  totalPages: number;
  totalItems: number;
} {
  const totalItems = items.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = (safePage - 1) * pageSize;
  return {
    items: items.slice(start, start + pageSize),
    page: safePage,
    totalPages,
    totalItems,
  };
}
