export type SearchLanguage = 'zh' | 'en';
export const SEARCH_KINDS = ['training', 'run', 'demo', 'skill', 'source', 'page'] as const;
export type SearchKind = typeof SEARCH_KINDS[number];
export interface GlobalSearchEntry {
  id: string;
  lang: SearchLanguage;
  kind: SearchKind;
  title: string;
  description: string;
  href: string;
  keywords: string;
}

const normalize = (value: string) => value.normalize('NFKC').toLocaleLowerCase().trim();

const sheets = ['excel', 'xlsx', '电子表格', 'spreadsheet', 'spreadsheets', 'workbook'];
const formulas = ['公式', '公式检查', '公式修复', 'formula', 'formulas', 'formula checks'];
const recovery = ['错误修复', '纠错', '错误恢复', 'error recovery', 'error repair', 'repair', '修复'];
const synonyms = [sheets, formulas, recovery];

export function isExcelQuery(query: string) {
  const value = normalize(query);
  return [...sheets, ...formulas].some(term => value.includes(term));
}

/** Use the same vocabulary and score on the directory and in keyboard search. */
export function rankFor(query: string) {
  const needle = normalize(query.slice(0, 200));
  const terms = (synonyms.some(group => group.includes(needle)) ? [needle] : needle.split(/\s+/).filter(Boolean))
    .map(term => synonyms.find(group => group.includes(term)) ?? [term]);
  return (entry: Pick<GlobalSearchEntry, 'title' | 'keywords' | 'description'>) => {
    if (!needle) return 0;
    const title = normalize(entry.title);
    const keywords = normalize(entry.keywords);
    const description = normalize(entry.description);
    let score = title === needle ? 100 : title.startsWith(needle) ? 60 : title.includes(needle) ? 40 : 0;
    for (const alternatives of terms) {
      const match = (value: string) => alternatives.some(term => value.includes(term));
      if (match(title)) score += 12;
      else if (match(keywords)) score += 4;
      else if (match(description)) score += 1;
      else return -1;
    }
    return score;
  };
}

export function searchGlobalIndex(entries: GlobalSearchEntry[], query: string, lang: SearchLanguage, limit = 12): GlobalSearchEntry[] {
  const rank = rankFor(query);
  const matches = entries.filter(entry => entry.lang === lang)
    .map(entry => ({ entry, score: rank(entry) })).filter(({ score }) => score >= 0)
    .sort((a, b) => SEARCH_KINDS.indexOf(a.entry.kind) - SEARCH_KINDS.indexOf(b.entry.kind) || b.score - a.score);
  const results = new Map<string, GlobalSearchEntry>();
  for (const { entry } of matches) {
    // A profile may match a model name. Keep its pinned link but show one hit per release.
    const key = entry.kind === 'training' ? entry.href.split('?')[0]! : entry.id;
    if (!results.has(key)) results.set(key, entry);
  }
  return [...results.values()].slice(0, Math.max(0, Math.min(limit, 50)));
}

export async function loadSearchIndex(lang: SearchLanguage): Promise<GlobalSearchEntry[]> {
  const response = await fetch(`/search-index.${lang}.json`, { signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error('Search index unavailable');
  const payload: unknown = await response.json();
  if (!payload || typeof payload !== 'object' || !('entries' in payload) || !Array.isArray(payload.entries)
      || !payload.entries.every(isGlobalSearchEntry)) throw new Error('Invalid search index');
  return payload.entries;
}

/** Only internal links are accepted from the static index. */
export function isGlobalSearchEntry(value: unknown): value is GlobalSearchEntry {
  if (!value || typeof value !== 'object') return false;
  const item = value as Record<string, unknown>;
  return ['id', 'title', 'description', 'keywords', 'href'].every(key => typeof item[key] === 'string')
    && (item.lang === 'zh' || item.lang === 'en')
    && typeof item.kind === 'string' && (SEARCH_KINDS as readonly string[]).includes(item.kind)
    && /^\/(?!\/)/.test(String(item.href)) && !/[\\\u0000-\u001f]/.test(String(item.href));
}
