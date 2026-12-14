export const facetKeys = [
  'q', 'search', 'category', 'region', 'trust', 'kind', 'type', 'usecase', 'use-case',
  'agent', 'host', 'recommended', 'has-runs', 'bucket', 'sort', 'ownership',
  'open-source', 'maintenance', 'offset',
  // Explorer query facets
  'skill', 'model', 'verdict', 'source', 'dataset', 'execution', 'coverage', 'arm', 'recovery', 'page',
] as const;

export function isFacetedUrl(url: URL): boolean {
  return /^\/(?:(?:en|zh)\/)?(?:directory|explorer)\/?$/.test(url.pathname)
    && facetKeys.some(key => url.searchParams.has(key));
}

