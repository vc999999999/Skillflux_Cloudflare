export interface DirectoryFilters {
  q: string;
  category: string;
  region: string;
  trust: string;
  kind: string;
  usecase: string;
  recommended: string;
  hasRuns: string;
  hasTraining: string;
  bucket: 'websites' | 'other' | 'all';
  sort: 'recommended' | 'name' | 'newest';
}

export const directoryFacets = ['category', 'region', 'trust', 'kind', 'usecase', 'recommended', 'hasRuns', 'hasTraining'] as const;

export function readDirectoryFilters(
  params: URLSearchParams,
  options?: { websiteCategories?: Set<string> }
): DirectoryFilters {
  const sort = params.get('sort');
  const explicitBucket = params.get('bucket');
  const category = params.get('category') ?? 'all';
  const hasRunsParam = params.get('has-runs') ?? params.get('hasRuns');
  const hasRuns = hasRunsParam === 'yes' || hasRunsParam === '1' ? 'yes' : 'all';
  const hasTraining = params.get('has-training') === 'yes' ? 'yes' : 'all';

  let bucket: DirectoryFilters['bucket'] = 'websites';
  if (explicitBucket === 'websites' || explicitBucket === 'other' || explicitBucket === 'all') {
    bucket = explicitBucket;
  } else if (category === 'repo' || (options?.websiteCategories && category !== 'all' && !options.websiteCategories.has(category))) {
    bucket = 'other';
  } else if (hasRuns === 'yes' || hasTraining === 'yes') {
    bucket = 'all';
  }

  return {
    q: (params.get('q') ?? '').slice(0, 200),
    category,
    region: params.get('region') ?? 'all',
    trust: params.get('trust') ?? 'all',
    kind: params.get('kind') ?? 'all',
    usecase: params.get('usecase') ?? 'all',
    recommended: params.get('recommended') === 'yes' ? 'yes' : 'all',
    hasRuns,
    hasTraining,
    bucket,
    sort: sort === 'name' || sort === 'newest' ? sort : 'recommended',
  };
}

export function writeDirectoryFilters(url: URL, filters: DirectoryFilters): URL {
  const result = new URL(url);
  for (const key of ['q', ...directoryFacets, 'has-runs', 'has-training', 'bucket'] as const) {
    result.searchParams.delete(key);
  }
  for (const key of ['q', 'category', 'region', 'trust', 'kind', 'usecase', 'recommended'] as const) {
    if (filters[key] && (key === 'q' || filters[key] !== 'all')) result.searchParams.set(key, filters[key]);
  }
  if (filters.hasRuns === 'yes') result.searchParams.set('has-runs', 'yes');
  if (filters.hasTraining === 'yes') result.searchParams.set('has-training', 'yes');
  if (filters.bucket !== 'websites') result.searchParams.set('bucket', filters.bucket);
  result.searchParams.delete('sort');
  if (filters.sort !== 'recommended') result.searchParams.set('sort', filters.sort);
  return result;
}

export type DirectoryRow = {
  search: string; category: string; region: string; trust: string;
  kind?: string; usecase?: string; recommended?: string; hasRuns?: string; hasTraining?: string; bucket?: string;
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

/**
 * When a user turns on a filter (such as category=repo or hasRuns=yes) that has
 * no matches in the active bucket (or spans all buckets for hasRuns), switch
 * to the matching bucket so non-zero filter buttons never produce 0 results.
 */
export function resolveBucketForFilterChange(
  rows: DirectoryRow[],
  filters: DirectoryFilters,
  changedFacet?: (typeof directoryFacets)[number]
): DirectoryFilters['bucket'] {
  if ((changedFacet === 'hasRuns' || changedFacet === 'hasTraining') && filters[changedFacet] === 'yes') {
    return 'all';
  }
  const currentMatches = rows.filter(row => matchesDirectoryRow(row, filters)).length;
  if (currentMatches > 0) return filters.bucket;

  const otherMatches = rows.filter(row => matchesDirectoryRow(row, { ...filters, bucket: 'other' })).length;
  if (otherMatches > 0) return 'other';

  const allMatches = rows.filter(row => matchesDirectoryRow(row, { ...filters, bucket: 'all' })).length;
  if (allMatches > 0) return 'all';

  return filters.bucket;
}
