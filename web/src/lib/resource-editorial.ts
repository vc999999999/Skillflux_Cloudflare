import editorialData from '../../data/resource-editorial.json';

export type ResourceText = { zh: string; en: string };
export type ResourceEditorial = {
  resourceSlug: string;
  /** Date the editorial content changed, never the build date. */
  updatedAt: string;
  primaryCapability: ResourceText;
  summary: ResourceText;
  bestFor: ResourceText[];
  useCases: string[];
  skillFluxNote: ResourceText;
  limitations: ResourceText[];
  alternativeSlugs: string[];
  alternativeReasons: Record<string, ResourceText>;
  relatedGuideSlugs: string[];
  capabilityBreakdown?: Array<{ title: ResourceText; description: ResourceText; sourceUrl: string }>;
  workflowSteps?: Array<{ title: ResourceText; description: ResourceText }>;
};

const records: Record<string, ResourceEditorial> = editorialData;

export function getResourceEditorial(legacySlug: string): ResourceEditorial | undefined {
  return Object.prototype.hasOwnProperty.call(records, legacySlug) ? records[legacySlug] : undefined;
}

/** Ignore periods inside domains and names like .NET. Never cut a sentence to fit. */
export function resourceExcerpt(summary: string, lang: keyof ResourceText): string | undefined {
  const limit = lang === 'zh' ? 85 : 160;
  if (summary.length <= limit) return summary;
  let end = 0;
  for (const stop of summary.matchAll(/[。！？]|[.!?](?=\s|$)/gu)) {
    if (stop.index >= limit) break;
    end = stop.index + 1;
  }
  return end ? summary.slice(0, end) : undefined;
}

/** Prefer the source's own practical advice when the overview only gives a short definition. */
export function resourceDescription(
  summary: string, lang: keyof ResourceText, fullTitle: string, note: string | undefined, alternatives: string[]
): string {
  const zh = lang === 'zh';
  const excerpt = resourceExcerpt(summary, lang);
  const lead = excerpt ?? fullTitle + (zh ? '。' : '.');
  if (note && lead.length < 70) {
    const withNote = resourceExcerpt(lead + (zh ? '' : ' ') + note, lang);
    if (withNote && withNote.length > lead.length) return withNote;
  }
  if (excerpt) return excerpt;
  const comparison = zh
    ? `${lead}查看使用限制，并与 ${alternatives.join('、')} 对照。`
    : `${lead} Check limitations and compare with ${alternatives.join(' and ')}.`;
  if (alternatives.length && comparison.length <= (zh ? 85 : 160)) return comparison;
  return zh ? `${lead}查看原始来源、适用范围和使用限制。` : `${lead} Review the original source and limitations.`;
}

type ResourceIdentity = {
  slug: string;
  name: string;
  canonicalUrl: string;
  type: string;
  category: string;
  status?: string;
};

function hasBothLanguages(value: ResourceText | undefined): boolean {
  return Boolean(value?.zh?.trim() && value?.en?.trim());
}

/** Incomplete editorial records remain accessible, but must not enter search indexes. */
export function isResourceIndexable(site: ResourceIdentity): boolean {
  const editorial = getResourceEditorial(site.slug);
  if (!editorial || site.status === 'archived') return false;
  return Boolean(
    site.name?.trim() && site.type?.trim() && site.category?.trim() &&
    /^https?:\/\//.test(site.canonicalUrl) &&
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(editorial.resourceSlug) &&
    /^\d{4}-\d{2}-\d{2}$/.test(editorial.updatedAt) &&
    hasBothLanguages(editorial.primaryCapability) && hasBothLanguages(editorial.summary) &&
    editorial.bestFor?.length && editorial.bestFor.every(hasBothLanguages) &&
    editorial.useCases?.length && editorial.useCases.length <= 3 &&
    hasBothLanguages(editorial.skillFluxNote) &&
    editorial.limitations?.length && editorial.limitations.every(hasBothLanguages) &&
    editorial.alternativeSlugs?.length &&
    editorial.alternativeSlugs.every(slug => slug !== site.slug && getResourceEditorial(slug) && hasBothLanguages(editorial.alternativeReasons[slug])) &&
    editorial.relatedGuideSlugs?.length
  );
}
