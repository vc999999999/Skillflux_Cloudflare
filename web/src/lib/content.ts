import sitesData from "../../data/sites.json";
import categoriesData from "../../data/categories.json";
import { ENDPOINTS, SITE } from "../config";
import { getSiteCopy, translateCategory, translateTag } from "./i18n";
import { getGuides } from "./guides";
import { getResourceEditorial, isResourceIndexable, type ResourceEditorial } from "./resource-editorial";
import { getTagEditorial } from "./taxonomy";

export type TrustLevel = "high" | "medium" | "emerging";
export type SiteStatus = "active" | "watching" | "archived";
export type Pricing = "free" | "mixed" | "paid";

export type Faq = {
  q: string;
  a: string;
};

export type ResourceKind = "skill" | "mcp" | "plugin";

const RESOURCE_KIND_RULES: Array<[ResourceKind, RegExp]> = [
  ["skill", /agent[\s-]?skills?|skill/i],
  ["mcp", /\bmcp\b/i],
  ["plugin", /plugin|插件|extension|扩展|add-?on/i]
];

function deriveKinds(tags: string[], type: string): ResourceKind[] {
  const haystack = `${tags.join(" ")} ${type}`;
  return RESOURCE_KIND_RULES.filter(([, rule]) => rule.test(haystack)).map(([kind]) => kind);
}

export type Site = {
  id: string;
  slug: string;
  resourceSlug: string;
  indexable: boolean;
  editorial?: ResourceEditorial;
  name: string;
  canonicalUrl: string;
  displayUrl: string;
  tags: string[];
  category: string;
  language: string[];
  region: string;
  type: string;
  kinds: ResourceKind[];
  scale: string;
  pricing: Pricing;
  tagline: string;
  summary: string;
  // Optional 100-200 word editorial write-up. Falls back to `summary` when absent.
  longSummary?: string;
  aiSummary: string;
  // Optional hand-written FAQ. Falls back to auto-generated questions when absent.
  faqs?: Faq[];
  // Statements about the source that SkillFlux could not verify itself, with where and when they were observed.
  claims?: SourceClaim[];
  featured: boolean;
  recommended: boolean;
  trustLevel: TrustLevel;
  status: SiteStatus;
  sourceUrls: string[];
  addedAt: string;
  updatedAt: string;
};

export type SourceClaim = { en: string; zh: string; sourceUrl: string; observedAt: string; method: "web-search" | "readme" };

export type CatalogLabel = {
  tag: string;
  count: number;
};

export type CategoryMeta = {
  slug: string;
  label: string;
  shortLabel: string;
  description: string;
  priority: number;
};

export type CategoryWithCount = CategoryMeta & { count: number };

export type Catalog = {
  labels: CatalogLabel[];
  sites: Site[];
};

type IndexPayload = {
  schemaVersion: string;
  generatedAt: string;
  site: {
    name: string;
    url: string;
    description: string;
  };
  counts: {
    resources: number;
    labels: number;
    featured: number;
    recommended: number;
  };
  endpoints: typeof ENDPOINTS;
  labels: (CatalogLabel & { label: string })[];
  sites: Site[];
};

const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const allowedPricing = new Set<Pricing>(["free", "mixed", "paid"]);
const allowedTrustLevels = new Set<TrustLevel>(["high", "medium", "emerging"]);
const allowedStatuses = new Set<SiteStatus>(["active", "watching", "archived"]);

let cachedCatalog: Catalog | undefined;
let cachedCategories: CategoryMeta[] | undefined;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}


function loadCategories(): CategoryMeta[] {
  if (cachedCategories) return cachedCategories;
  const raw = categoriesData as unknown[];
  const slugs = new Set<string>();
  const categories = raw.map((item, index) => {
    const context = `categories[${index}]`;
    assert(isRecord(item), `${context} must be an object`);
    const slug = requireString(item, "slug", context);
    const priority = item.priority;
    assert(typeof priority === "number", `${context}.priority must be a number`);
    assert(!slugs.has(slug), `duplicate category slug: ${slug}`);
    slugs.add(slug);
    return {
      slug,
      label: requireString(item, "label", context),
      shortLabel: requireString(item, "shortLabel", context),
      description: requireString(item, "description", context),
      priority
    } satisfies CategoryMeta;
  });
  categories.sort((a, b) => a.priority - b.priority);
  cachedCategories = categories;
  return categories;
}

function categorySlugSet(): Set<string> {
  return new Set(loadCategories().map((category) => category.slug));
}

function requireCategory(record: Record<string, unknown>, context: string): string {
  const value = requireString(record, "category", context);
  assert(categorySlugSet().has(value), `${context}.category "${value}" is not defined in data/categories.json`);
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireString(record: Record<string, unknown>, key: string, context: string): string {
  const value = record[key];
  assert(typeof value === "string" && value.trim().length > 0, `${context}.${key} must be a non-empty string`);
  return value.trim();
}

function requireBoolean(record: Record<string, unknown>, key: string, context: string): boolean {
  const value = record[key];
  assert(typeof value === "boolean", `${context}.${key} must be boolean`);
  return value;
}

function requireStringArray(record: Record<string, unknown>, key: string, context: string): string[] {
  const value = record[key];
  assert(Array.isArray(value), `${context}.${key} must be an array`);
  assert(value.every((item) => typeof item === "string" && item.trim().length > 0), `${context}.${key} must contain strings`);
  return value.map((item) => item.trim());
}

function optionalString(record: Record<string, unknown>, key: string, context: string): string | undefined {
  if (!(key in record) || record[key] === undefined || record[key] === null) return undefined;
  return requireString(record, key, context);
}

function optionalFaqs(record: Record<string, unknown>, context: string): Faq[] | undefined {
  const value = record.faqs;
  if (value === undefined || value === null) return undefined;
  assert(Array.isArray(value), `${context}.faqs must be an array`);
  return value.map((item, index) => {
    const itemContext = `${context}.faqs[${index}]`;
    assert(isRecord(item), `${itemContext} must be an object`);
    return {
      q: requireString(item, "q", itemContext),
      a: requireString(item, "a", itemContext)
    } satisfies Faq;
  });
}

function optionalClaims(record: Record<string, unknown>, context: string): SourceClaim[] | undefined {
  const value = record.claims;
  if (value === undefined || value === null) return undefined;
  assert(Array.isArray(value), `${context}.claims must be an array`);
  return value.map((item, index) => {
    const itemContext = `${context}.claims[${index}]`;
    assert(isRecord(item), `${itemContext} must be an object`);
    const method = requireString(item, "method", itemContext);
    assert(method === "web-search" || method === "readme", `${itemContext}.method has unsupported value`);
    return {
      en: requireString(item, "en", itemContext),
      zh: requireString(item, "zh", itemContext),
      sourceUrl: requireUrl(requireString(item, "sourceUrl", itemContext), `${itemContext}.sourceUrl`),
      observedAt: requireDate(requireString(item, "observedAt", itemContext), `${itemContext}.observedAt`),
      method
    } satisfies SourceClaim;
  });
}

function requireUrl(value: string, context: string): string {
  try {
    const url = new URL(value);
    assert(url.protocol === "https:", `${context} must use https`);
    return url.toString();
  } catch {
    throw new Error(`${context} must be a valid URL`);
  }
}

function requireDate(value: string, context: string): string {
  assert(datePattern.test(value), `${context} must use YYYY-MM-DD`);
  assert(!Number.isNaN(new Date(`${value}T00:00:00.000Z`).getTime()), `${context} must be a valid date`);
  return value;
}

function normalizeSite(raw: unknown, index: number): Site {
  const context = `sites[${index}]`;
  assert(isRecord(raw), `${context} must be an object`);

  const pricing = requireString(raw, "pricing", context) as Pricing;
  const trustLevel = requireString(raw, "trustLevel", context) as TrustLevel;
  const status = requireString(raw, "status", context) as SiteStatus;
  assert(allowedPricing.has(pricing), `${context}.pricing has unsupported value`);
  assert(allowedTrustLevels.has(trustLevel), `${context}.trustLevel has unsupported value`);
  assert(allowedStatuses.has(status), `${context}.status has unsupported value`);

  const canonicalUrl = requireUrl(requireString(raw, "canonicalUrl", context), `${context}.canonicalUrl`);
  const sourceUrls = requireStringArray(raw, "sourceUrls", context).map((url, urlIndex) =>
    requireUrl(url, `${context}.sourceUrls[${urlIndex}]`)
  );
  const tags = requireStringArray(raw, "tags", context);
  const type = requireString(raw, "type", context);
  const longSummary = optionalString(raw, "longSummary", context);
  const faqs = optionalFaqs(raw, context);
  const claims = optionalClaims(raw, context);

  const slug = requireString(raw, "slug", context);
  const editorial = getResourceEditorial(slug);
  const sourceUpdatedAt = requireDate(requireString(raw, "updatedAt", context), `${context}.updatedAt`);
  const editorialUpdatedAt = editorial
    ? requireDate(editorial.updatedAt, `${context}.editorial.updatedAt`)
    : sourceUpdatedAt;
  const site = {
    id: requireString(raw, "id", context),
    slug,
    resourceSlug: editorial?.resourceSlug ?? slug,
    name: requireString(raw, "name", context),
    canonicalUrl,
    displayUrl: requireString(raw, "displayUrl", context),
    tags,
    category: requireCategory(raw, context),
    language: requireStringArray(raw, "language", context),
    region: requireString(raw, "region", context),
    type,
    kinds: deriveKinds(tags, type),
    scale: requireString(raw, "scale", context),
    pricing,
    tagline: editorial?.primaryCapability.zh ?? requireString(raw, "tagline", context),
    summary: editorial?.summary.zh ?? requireString(raw, "summary", context),
    ...(editorial ? { longSummary: editorial.summary.zh } : longSummary ? { longSummary } : {}),
    aiSummary: editorial?.skillFluxNote.zh ?? requireString(raw, "aiSummary", context),
    ...(!editorial && faqs ? { faqs } : {}),
    ...(claims ? { claims } : {}),
    featured: requireBoolean(raw, "featured", context),
    recommended: requireBoolean(raw, "recommended", context),
    trustLevel,
    status,
    sourceUrls,
    addedAt: requireDate(requireString(raw, "addedAt", context), `${context}.addedAt`),
    // All views and feeds use the latest authored change, never the build time.
    updatedAt: editorialUpdatedAt > sourceUpdatedAt ? editorialUpdatedAt : sourceUpdatedAt,
    ...(editorial ? { editorial } : {})
  };
  return { ...site, indexable: isResourceIndexable(site) };
}

function compareSites(a: Site, b: Site): number {
  if (a.recommended !== b.recommended) return a.recommended ? -1 : 1;
  if (a.featured !== b.featured) return a.featured ? -1 : 1;
  return a.name.localeCompare(b.name, "zh-CN");
}

function buildLabels(sites: Site[]): CatalogLabel[] {
  const counts = new Map<string, number>();
  for (const site of sites) {
    for (const tag of site.tags) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }

  return [...counts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, "zh-CN"));
}

export function validateCatalog(): Catalog {
  const sites = (sitesData as unknown[]).map(normalizeSite);
  const ids = new Set<string>();
  const slugs = new Set<string>();
  const urls = new Set<string>();
  const resourceSlugs = new Set<string>();

  for (const site of sites) {
    assert(!ids.has(site.id), `duplicate site id: ${site.id}`);
    assert(!slugs.has(site.slug), `duplicate site slug: ${site.slug}`);
    assert(!urls.has(site.canonicalUrl), `duplicate site URL: ${site.canonicalUrl}`);
    assert(/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(site.resourceSlug), `invalid resource slug: ${site.resourceSlug}`);
    assert(!resourceSlugs.has(site.resourceSlug), `duplicate resource slug: ${site.resourceSlug}`);
    resourceSlugs.add(site.resourceSlug);
    assert(site.tags.length > 0, `${site.slug} must have at least one tag`);
    assert(site.kinds.length > 0, `${site.slug} must map to a resource kind (skill/mcp/plugin)`);
    ids.add(site.id);
    slugs.add(site.slug);
    urls.add(site.canonicalUrl);
  }
  for (const site of sites) {
    for (const slug of site.editorial?.alternativeSlugs ?? []) {
      assert(slug !== site.slug && slugs.has(slug), `${site.slug}: invalid alternative ${slug}`);
    }
  }

  assert(sites.length >= 30, "catalog must contain at least 30 sites");
  assert(sites.some((site) => site.featured), "catalog must contain featured sites");
  assert(sites.some((site) => site.recommended), "catalog must contain a recommended site");

  const sortedSites = [...sites].sort(compareSites);
  cachedCatalog = {
    labels: buildLabels(sortedSites),
    sites: sortedSites
  };
  return cachedCatalog;
}

function getCatalog(): Catalog {
  return cachedCatalog ?? validateCatalog();
}

export function getPopularTags(limit?: number): CatalogLabel[] {
  const labels = getCatalog().labels;
  return typeof limit === "number" ? labels.slice(0, limit) : labels;
}

// Source-type categories (官方厂商 / 市场 / 开源仓库 / 社区 / 综合目录) with live counts.
export function getCategories(): CategoryWithCount[] {
  const sites = getSites();
  return loadCategories().map((category) => ({
    ...category,
    count: sites.filter((site) => site.category === category.slug).length
  }));
}

export function getSites(): Site[] {
  return getCatalog().sites;
}

export function getIndexableSites(): Site[] {
  return getSites().filter(site => site.indexable);
}

export function getFeaturedSites(limit?: number): Site[] {
  const featured = getSites().filter((site) => site.featured || site.recommended);
  return typeof limit === "number" ? featured.slice(0, limit) : featured;
}

export function getSiteBySlug(slug: string): Site | undefined {
  return getSites().find((site) => site.slug === slug);
}

export function getRelatedSites(site: Site, limit = 4): Site[] {
  const sourceTags = new Set(site.tags);
  return getIndexableSites()
    .filter((candidate) => candidate.slug !== site.slug)
    .map((candidate) => ({
      candidate,
      score: candidate.tags.filter((tag) => sourceTags.has(tag)).length
    }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || compareSites(a.candidate, b.candidate))
    .slice(0, limit)
    .map((item) => item.candidate);
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export type TagIndexEntry = {
  tag: string;
  slug: string;
  count: number;
  sites: Site[];
  indexable: boolean;
  intro?: { zh: string; en: string };
};

let cachedTagIndex: TagIndexEntry[] | undefined;
// Public tag URLs stay stable when an editorial label is clarified.
const stableTagSlugs: Record<string, string> = { 中文: 'chinese', 移动开发: 'mobile-dev' };

// Stable, URL-friendly tag routes. Prefer the English label (e.g. 合集 -> collection);
// fall back to a slug of the raw tag, then to an encoded value so every tag is routable.
export function getTagIndex(): TagIndexEntry[] {
  if (cachedTagIndex) return cachedTagIndex;
  const sites = getIndexableSites();
  const usedSlugs = new Set<string>();
  const entries = getPopularTags().map((label, index) => {
    // Prefer the English label; fall back to a stable ASCII token so every tag stays routable.
    const base = stableTagSlugs[label.tag] || slugify(translateTag(label.tag, "en")) || slugify(label.tag) || `tag-${index + 1}`;
    let slug = base;
    let suffix = 2;
    while (usedSlugs.has(slug)) {
      slug = `${base}-${suffix++}`;
    }
    usedSlugs.add(slug);
    const editorial = getTagEditorial(slug);
    const eligibleSites = sites.filter((site) => site.tags.includes(label.tag));
    return {
      tag: label.tag,
      slug,
      count: eligibleSites.length,
      sites: eligibleSites,
      indexable: eligibleSites.length >= 3 && Boolean(editorial?.searchValue && editorial.intro.zh && editorial.intro.en),
      intro: editorial?.intro
    } satisfies TagIndexEntry;
  });
  cachedTagIndex = entries;
  return entries;
}

export function getTagBySlug(slug: string): TagIndexEntry | undefined {
  return getTagIndex().find((entry) => entry.slug === slug);
}

export function getSitesByCategory(slug: string): Site[] {
  return getSites().filter((site) => site.category === slug);
}

export function getCategoryBySlug(slug: string): CategoryWithCount | undefined {
  return getCategories().find((category) => category.slug === slug);
}

export function getDirectoryStats() {
  const sites = getSites();
  const updatedAt = sites.reduce((latest, site) => (site.updatedAt > latest ? site.updatedAt : latest), "1970-01-01");

  return {
    resourceCount: sites.length,
    labelCount: getPopularTags().length,
    featuredCount: sites.filter((site) => site.featured || site.recommended).length,
    recommendedCount: sites.filter((site) => site.recommended).length,
    updatedAt
  };
}

export function buildIndexPayload(generatedAt = new Date().toISOString()): IndexPayload {
  const sites = getIndexableSites();
  const labels = getPopularTags();

  return {
    schemaVersion: SITE.schemaVersion,
    generatedAt,
    site: {
      name: SITE.name,
      url: SITE.url,
      description: SITE.description
    },
    counts: {
      resources: sites.length,
      labels: labels.length,
      featured: sites.filter((site) => site.featured || site.recommended).length,
      recommended: sites.filter((site) => site.recommended).length
    },
    endpoints: ENDPOINTS,
    // `tag` is the stored (often Chinese) value; `label` is its English display name.
    labels: labels.map((label) => ({ ...label, label: translateTag(label.tag, "en") })),
    sites
  };
}

export function absoluteUrl(path = "/"): string {
  return new URL(path, SITE.url).toString();
}

// Insight summaries are passed in by the endpoint (astro:content is only
// available inside Astro builds; this module is also consumed by tsx/vitest).
export type InsightSummary = {
  title: string;
  tldr: string;
  url: string;
};

export function renderLlmsText(generatedAt = new Date().toISOString(), insights: InsightSummary[] = []): string {
  const stats = getDirectoryStats();
  const featured = getFeaturedSites(12);
  const labels = getPopularTags(16);
  const categories = getCategories();
  const tagIndex = getTagIndex().slice(0, 16);

  return [
    "## Directory of skill sources",
    "",
    "Marketplaces, vendor collections, repositories and community lists where agent skills are published. Listing means a source exists and is reachable; it is not a test result.",
    "",
    `Generated: ${generatedAt}`,
    `Resources: ${stats.resourceCount}`,
    `Labels: ${stats.labelCount}`,
    `Updated: ${stats.updatedAt}`,
    "",
    "## Main labels",
    ...labels.map((label) => `- ${translateTag(label.tag, "en")}: ${label.count}`),
    "",
    "## Featured Entrypoints",
    ...featured.map((site) => { const copy = getSiteCopy(site, "en"); return `- ${site.recommended ? "[Editor's pick] " : ""}${copy.name}: ${copy.tagline} ${absoluteUrl(`/resource/${site.resourceSlug}/`)}`; }),
    "",
    "## Browse by source type",
    ...categories.map((category) => `- ${translateCategory(category.slug, category.label, "en")} (${category.count}): ${absoluteUrl(`/source-type/${category.slug}/`)}`),
    "",
    "## Browse by tag",
    ...tagIndex.map((entry) => `- ${translateTag(entry.tag, "en")} (${entry.count}): ${absoluteUrl(`/tag/${entry.slug}/`)}`),
    "",
    "## Guides",
    ...getGuides().map((guide) => `- ${guide.title.en}: ${guide.description.en} ${absoluteUrl(`/guides/${guide.slug}/`)}`),
    "",
    ...(insights.length > 0
      ? ["## Skill deep-dives (editorial analysis, in Chinese)", ...insights.map((insight) => `- ${insight.title}: ${insight.tldr} ${insight.url}`), ""]
      : []),
    "## Machine-readable endpoints",
    ...ENDPOINTS.map((endpoint) => `- ${endpoint.path}: ${endpoint.description}`),
    "",
    "Use /llms-full.txt for the source directory, /index.json for structured data and /data/v2/catalog.json for training decisions.",
    ""
  ].join("\n");
}

export function renderLlmsFullText(generatedAt = new Date().toISOString()): string {
  const labels = getPopularTags();
  const lines = [
    "## Complete directory of skill sources",
    "",
    `Generated: ${generatedAt}`,
    `Schema Version: ${SITE.schemaVersion}`,
    "",
    "## Labels",
    ...labels.map((label) => `- ${translateTag(label.tag, "en")}: ${label.count}`),
    "",
    "## All sources",
    ""
  ];

  for (const site of getIndexableSites()) {
    const copy = getSiteCopy(site, "en");
    lines.push(
      `### ${site.recommended ? "[Editor's pick] " : ""}${copy.name}`,
      ...(copy.name !== site.name ? [`Original name: ${site.name}`] : []),
      `URL: ${site.canonicalUrl}`,
      `SkillFlux: ${absoluteUrl(`/resource/${site.resourceSlug}/`)}`,
      `Chinese page: ${absoluteUrl(`/zh/resource/${site.resourceSlug}/`)}`,
      `Type: ${copy.type}`,
      `Kinds: ${site.kinds.join(", ")}`,
      `Scale: ${copy.scale}`,
      `Language: ${site.language.join(", ")}`,
      `Tags: ${copy.tags.join(", ")}`,
      `Capability: ${copy.tagline}`,
      `Summary: ${copy.summary}`,
      ...(site.editorial ? [
        `Best for: ${site.editorial.bestFor.map(item => item.en).join("; ")}`,
        `Use cases: ${site.editorial.useCases.join(", ")}`,
        `SkillFlux note: ${site.editorial.skillFluxNote.en}`,
        `Limitations: ${site.editorial.limitations.map(item => item.en).join("; ")}`,
        `Alternatives: ${site.editorial.alternativeSlugs.join(", ")}`
      ] : []),
      `Updated: ${site.updatedAt}`,
      ""
    );
  }

  return lines.join("\n");
}

export function renderRobotsTxt(): string {
  // Explicitly welcome the crawlers that feed CN and global AI search.
  // The wildcard already allows everyone; the named blocks document intent
  // and reassure crawlers that check for their own user-agent.
  const crawlers = [
    // CN search / AI search indexes
    "Baiduspider", // 百度 → 文心 / 百度 AI 搜索
    "Sogou web spider", // 搜狗 → 腾讯元宝 / 微信搜一搜
    "360Spider", // 360 → 360 AI 搜索
    "YisouSpider", // 神马 → 夸克 AI
    "Bytespider", // 字节 → 豆包 / 头条 / 抖音
    // Global AI crawlers
    "GPTBot", // OpenAI / ChatGPT
    "OAI-SearchBot", // ChatGPT search
    "ChatGPT-User", // ChatGPT live fetch
    "ClaudeBot", // Anthropic / Claude
    "Claude-Web",
    "PerplexityBot", // Perplexity
    "Google-Extended", // Gemini / AI Overviews
    "Applebot-Extended", // Apple Intelligence
    "Bingbot", // Bing → Copilot
    "Amazonbot",
    "Meta-ExternalAgent"
  ];

  const privatePaths = ['Disallow: /admin/', 'Disallow: /preview/'];
  const lines = ["User-agent: *", "Allow: /", ...privatePaths, ""];
  for (const agent of crawlers) {
    lines.push(`User-agent: ${agent}`, "Allow: /", ...privatePaths, "");
  }
  lines.push(
    `Sitemap: ${absoluteUrl("/sitemap.xml")}`
  );
  return lines.join("\n");
}
