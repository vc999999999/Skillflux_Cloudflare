export interface DirectoryFilters {
  q: string;
  category: string;
  region: string;
  trust: string;
  kind: string;
  usecase: string;
  recommended: string;
  hasRuns: string;
  bucket: 'websites' | 'other' | 'all';
  sort: 'recommended' | 'name' | 'newest';
}
export const directoryFacets = ['category', 'region', 'trust', 'kind', 'usecase', 'recommended', 'hasRuns'] as const;
export function readDirectoryFilters(params: URLSearchParams): DirectoryFilters {
  const sort = params.get('sort');
  const bucket = params.get('bucket');
  const hasRunsParam = params.get('has-runs') ?? params.get('hasRuns');
  return {
    q: (params.get('q') ?? '').slice(0, 200),
    category: params.get('category') ?? 'all',
    region: params.get('region') ?? 'all',
    trust: params.get('trust') ?? 'all',
    kind: params.get('kind') ?? 'all',
    usecase: params.get('usecase') ?? 'all',
    recommended: params.get('recommended') === 'yes' ? 'yes' : 'all',
    hasRuns: hasRunsParam === 'yes' ? 'yes' : 'all',
    bucket: bucket === 'other' || bucket === 'all' ? bucket : 'websites',
    sort: sort === 'name' || sort === 'newest' ? sort : 'recommended',
  };
}
export function writeDirectoryFilters(url: URL, filters: DirectoryFilters): URL {
  const result = new URL(url);
  for (const key of ['q', ...directoryFacets, 'has-runs', 'bucket'] as const) {
    result.searchParams.delete(key);
  }
  for (const key of ['q', 'category', 'region', 'trust', 'kind', 'usecase', 'recommended'] as const) {
    if (filters[key] && (key === 'q' || filters[key] !== 'all')) result.searchParams.set(key, filters[key]);
  }
  if (filters.hasRuns === 'yes') result.searchParams.set('has-runs', 'yes');
  if (filters.bucket !== 'websites') result.searchParams.set('bucket', filters.bucket);
  result.searchParams.delete('sort');
  if (filters.sort !== 'recommended') result.searchParams.set('sort', filters.sort);
  return result;
}
export type DirectoryRow = {
  search: string; category: string; region: string; trust: string;
  kind?: string; usecase?: string; recommended?: string; hasRuns?: string; bucket?: string;
};
export function matchesDirectoryRow(row: DirectoryRow, filters: DirectoryFilters): boolean {
  if (filters.bucket !== 'all' && row.bucket && row.bucket !== filters.bucket) return false;
  const normalized = row.search.normalize('NFKC').toLocaleLowerCase();
  const terms = filters.q.normalize('NFKC').trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return terms.every(term => normalized.includes(term)) && directoryFacets.every(facet => {
    if (filters[facet] === 'all') return true;
    if (facet === 'kind' || facet === 'usecase') return (row[facet] ?? '').split(' ').includes(filters[facet]);
    return row[facet] === filters[facet];
  });
}
