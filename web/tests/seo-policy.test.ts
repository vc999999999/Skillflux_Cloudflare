import { describe, expect, it } from 'vitest';
import { isFacetedUrl } from '../src/lib/indexing-policy';
import { getGoneRoutes, getLegacyRedirects, getRedirectTarget } from '../src/lib/seo-routes';
import { isGone } from '../src/lib/route-rules';
import { getIndexableSites, getSites, getTagIndex, buildIndexPayload } from '../src/lib/content';
import { isResourceIndexable, resourceDescription, resourceExcerpt } from '../src/lib/resource-editorial';

describe('resource and URL indexing policy', () => {
  it('keeps the unfiltered catalog and base version indexable', () => {
    for (const prefix of ['', '/zh']) {
      const faceted = (path: string) => isFacetedUrl(new URL('https://skillflux.app' + prefix + path));
      expect(faceted('/skills/?category=')).toBe(true);
      expect(faceted('/skills/?category=engineering')).toBe(true);
      expect(faceted('/skills/')).toBe(false);
      expect(faceted('/skills/?utm_source=docs')).toBe(false);
      expect(faceted('/skills/report/?category=engineering')).toBe(false);
      for (const key of ['q', 'capability', 'task', 'model', 'skill', 'method', 'license', 'evidence', 'language', 'version']) {
        expect(faceted('/data/?' + key + '=x')).toBe(true);
      }
      expect(faceted('/datasets/test/1.0.0/?profile=small')).toBe(true);
      expect(faceted('/datasets/test/1.0.0/')).toBe(false);
      expect(faceted('/data/?utm_campaign=link')).toBe(false);
    }
  });
  it('excludes query variants, including blank filters, without excluding tracking or real pagination', () => {
    for (const path of ['/directory/?q=', '/en/directory/?agent=claude&type=mcp', '/directory/?sort=newest', '/explorer/?verdict=pass', '/zh/explorer/?source=github-com-anthropics-skills&page=2']) {
      expect(isFacetedUrl(new URL(path, 'https://skillflux.app'))).toBe(true);
    }
    for (const path of ['/directory/?utm_source=docs', '/en/directory/', '/explorer/?utm_source=docs', '/zh/explorer/', '/resource/anthropic-skills/?q=note']) {
      expect(isFacetedUrl(new URL(path, 'https://skillflux.app'))).toBe(false);
    }
  });
  it('keeps permanent mappings complete, local and specific to known legacy resources', () => {
    const redirects = getLegacyRedirects();
    // Old unprefixed URLs served Chinese; old /en/ URLs served English, which is now the root.
    expect(redirects['/site/github-com-anthropics-skills/']).toBe('/zh/resource/anthropic-skills/');
    for (const site of getSites()) {
      // Only sources listed before the language flip ever had /site/ URLs.
      const legacy = site.addedAt < '2026-10-29';
      expect(getRedirectTarget(`/en/site/${site.slug}`, redirects)).toBe(legacy ? `/resource/${site.resourceSlug}/` : undefined);
      expect(getRedirectTarget(`/site/${site.slug}`, redirects)).toBe(legacy ? `/zh/resource/${site.resourceSlug}/` : undefined);
      expect(getRedirectTarget(`/zh/site/${site.slug}`, redirects)).toBe(legacy ? `/zh/resource/${site.resourceSlug}/` : undefined);
    }
    expect(getRedirectTarget('/site/nonexistent/', redirects)).toBeUndefined();
    for (const [from, to] of Object.entries(redirects)) {
      expect(to).toMatch(/^\/(?!\/)/);
      expect(to).not.toEqual(from);
      expect(redirects[to]).toBeUndefined();
      expect(isGone(to, getGoneRoutes()), `${from} redirects into a retired URL`).toBe(false);
    }
  });
  it('retires every legacy tool skill page and its versions', () => {
    const gone = getGoneRoutes();
    for (const path of ['/install/', '/setup/', '/releases/feed.xml', '/skills-index.json', '/registry/page/2/', '/skills/tdd/', '/skills/tdd/versions/1.0.0/', '/skills/answer-me-with-html/']) {
      expect(isGone(path, gone), path).toBe(true);
    }
    for (const path of ['/', '/directory/', '/skills/', '/registry/', '/scenarios/choose-a-source/']) expect(isGone(path, gone), path).toBe(false);
  });
  it('preserves source names and uses complete sentences for long resource summaries', () => {
    const en = '.NET Skills covers performance. Review the workflow.';
    const zh = '.NET 团队维护这份工具合集。可以检查项目的运行性能。';
    expect(resourceExcerpt(en + ' ' + 'Long '.repeat(45), 'en')).toBe(en);
    expect(resourceExcerpt(zh + '更多信息'.repeat(30), 'zh')).toBe(zh);
    expect(resourceExcerpt('.NET ' + 'long '.repeat(40), 'en')).toBeUndefined();
    expect(resourceExcerpt('Tools for .NET projects ' + 'and more '.repeat(30), 'en')).toBeUndefined();
    expect(resourceExcerpt('Short entry.', 'en')).toBe('Short entry.');
  });
  it('uses a complete editorial tip when it fits, keeping the original definition intact', () => {
    const summary = 'A collection of build tools.';
    const tip = 'Check which compiler version the project supports.';
    expect(resourceDescription(summary, 'en', 'Build tools', tip + ' ' + 'Additional details '.repeat(16), [])).toBe(summary + ' ' + tip);
    expect(resourceDescription(summary, 'en', 'Build tools', 'Too long '.repeat(25), [])).toBe(summary);
    expect(resourceDescription('完整项目介绍'.repeat(24), 'zh', '工具目录', '核对版本。', [])).toBe('工具目录。核对版本。');
  });
  it('shares indexable data while keeping incomplete and archived resources out of the quality gate', () => {
    const site = getSites()[0];
    expect(isResourceIndexable({ ...site, name: '' })).toBe(false);
    expect(isResourceIndexable({ ...site, canonicalUrl: '' })).toBe(false);
    expect(isResourceIndexable({ ...site, status: 'archived' })).toBe(false);
    expect(isResourceIndexable({ ...site, slug: 'missing-editorial' })).toBe(false);
    expect(buildIndexPayload().sites.map(item => item.slug)).toEqual(getIndexableSites().map(item => item.slug));
  });
  it('requires unique editorial content as well as at least three resources for tags', () => {
    const tags = getTagIndex();
    for (const tag of tags.filter(tag => tag.count < 3)) expect(tag.indexable).toBe(false);
    for (const tag of tags.filter(tag => tag.indexable)) {
      expect(tag.count).toBeGreaterThanOrEqual(3);
      expect(tag.intro?.en.length).toBeGreaterThan(150);
      expect(tag.intro?.zh.length).toBeGreaterThan(50);
    }
  });
});
