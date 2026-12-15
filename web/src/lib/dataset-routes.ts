import { getDatasetGroups } from './releases';
import { getTrainingCatalog } from './training-catalog';
import type { DatasetVersion } from './release-schema';
import type { CatalogEntry, TrainingRelease } from './training-schema';

type Group =
  | { format: 'v1'; slug: string; versions: DatasetVersion[] }
  | { format: 'v2'; slug: string; versions: CatalogEntry[] };

export type DatasetRoute =
  | { format: 'v1'; dataset: DatasetVersion }
  | { format: 'v2'; entry: Extract<CatalogEntry, { status: 'withdrawn' }> }
  | { format: 'v2'; entry: TrainingRelease['entry']; release: TrainingRelease };

/** A single registry owns the slug, both languages and the matching Markdown URL. */
export function datasetRoutes() {
  const { catalog, releases } = getTrainingCatalog();
  const groups = new Map<string, Group>();
  const versions: { params: { slug: string; version: string }; props: { route: DatasetRoute } }[] = [];
  const paths = new Set<string>();
  const addVersion = (slug: string, version: string, route: DatasetRoute) => {
    const path = `/datasets/${slug}/${version}/`;
    if (paths.has(path)) throw new Error(`Duplicate dataset route ${path}`);
    paths.add(path);
    versions.push({ params: { slug, version }, props: { route } });
  };

  for (const { slug, versions } of getDatasetGroups()) {
    groups.set(slug, { format: 'v1', slug, versions });
    for (const dataset of versions) addVersion(slug, dataset.version, { format: 'v1', dataset });
  }
  for (const entry of catalog.datasets) {
    const { slug, version } = entry;
    const group = groups.get(slug) ?? { format: 'v2', slug, versions: [] };
    if (group.format === 'v1') throw new Error(`Conflicting v1 and v2 dataset slug ${slug}`);
    group.versions.push(entry);
    groups.set(slug, group);
    if (entry.status === 'withdrawn') {
      addVersion(slug, version, { format: 'v2', entry });
    } else {
      const release = releases.find(r => r.entry.slug === slug && r.entry.version === version);
      if (!release) throw new Error(`Missing approved release ${slug}@${version}`);
      addVersion(slug, version, { format: 'v2', entry, release });
    }
  }
  return { groups: [...groups.values()], versions };
}
