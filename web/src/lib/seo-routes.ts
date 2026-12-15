import sites from '../../data/sites.json';
import categories from '../../data/categories.json';
import legacyToolUrls from '../../data/legacy-tool-urls.json';
import { getResourceEditorial } from './resource-editorial';
import type { GoneRules } from './route-rules';

/**
 * Legacy identifiers remain data keys; only their public URLs change.
 * Before the language flip Chinese lived at `/` and English at `/en/`, so an
 * old unprefixed URL maps to `/zh/` and an old `/en/` URL maps to the root.
 */
export function getLegacyRedirects(): Record<string, string> {
  const redirects: Record<string, string> = {};
  // Older .cn redirects also exposed /zh/site/ and /zh/category/ on .app.
  for (const [legacyPrefix, prefix] of [['', '/zh'], ['/zh', '/zh'], ['/en', '']] as const) {
    // Only sources that existed before the language flip had /site/ URLs.
    for (const site of sites.filter(item => item.addedAt < '2026-10-29')) {
      const slug = getResourceEditorial(site.slug)?.resourceSlug ?? site.slug;
      redirects[`${legacyPrefix}/site/${site.slug}/`] = `${prefix}/resource/${slug}/`;
    }
    for (const category of categories) {
      redirects[`${legacyPrefix}/category/${category.slug}/`] = `${prefix}/source-type/${category.slug}/`;
    }
  }
  redirects['/registry/'] = '/directory/';
  redirects['/zh/registry/'] = '/zh/directory/';
  redirects['/en/registry/'] = '/directory/';
  redirects['/datasets/'] = '/data/';
  redirects['/zh/datasets/'] = '/zh/data/';
  redirects['/sitemap-index.xml'] = '/sitemap.xml';
  redirects['/sitemap-0.xml'] = '/sitemap.xml';
  return redirects;
}

export function getRedirectTarget(pathname: string, redirects: Record<string, string>): string | undefined {
  return redirects[pathname] ?? redirects[`${pathname.replace(/\/$/, '')}/`];
}

/** Removed installers, comparison pages and superseded guides return HTTP 410. */
export function getGoneRoutes(): GoneRules {
  return {
    exact: [
      '/install/', '/setup/', '/releases/feed.xml', '/skills-index.json',
      '/scenarios/connect-a-project/', '/scenarios/maintain-project-skills/',
      ...legacyToolUrls.skillIds.map(id => `/skills/${id}/`),
    ],
    prefixes: ['/best/', '/compare/', '/alternatives/', '/registry/page/', ...legacyToolUrls.skillIds.map(id => `/skills/${id}/versions/`)],
  };
}

export { isFacetedUrl } from './indexing-policy';
