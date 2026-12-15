export const facetKeys = [
  'q', 'search', 'category', 'region', 'trust', 'kind', 'type', 'usecase', 'use-case',
  'agent', 'host', 'recommended', 'has-runs', 'hasRuns', 'has-training', 'bucket', 'sort', 'ownership',
  'open-source', 'maintenance', 'offset',
  // Explorer query facets
  'skill', 'model', 'verdict', 'source', 'dataset', 'execution', 'coverage', 'arm', 'recovery', 'page',
  'capability', 'task', 'method', 'license', 'evidence', 'language', 'version',
] as const;

export function isFacetedUrl(url: URL): boolean {
  const path = url.pathname.replace(/^\/(?:en|zh)\//, '/');
  if (/^\/skills\/?$/.test(path)) return url.searchParams.has('category');
  if (/^\/(?:datasets\/[^/]+\/[^/]+|traces\/[^/]+)\/?$/.test(path)) {
    return ['profile', 'dataset', 'version'].some(key => url.searchParams.has(key));
  }
  return /^\/(?:data|directory|explorer)\/?$/.test(path)
    && facetKeys.some(key => url.searchParams.has(key));
}

