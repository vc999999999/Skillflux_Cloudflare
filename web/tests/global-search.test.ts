import { describe, expect, it } from 'vitest';
import { isGlobalSearchEntry, searchGlobalIndex, type GlobalSearchEntry } from '../src/lib/global-search';
import { buildSearchEntries, trainingEntries } from '../src/lib/search-index';
import { profileIndex, profileRanker, readTrainingFilters } from '../src/lib/training-filters';
import { fixtureCatalog } from './fixtures/generate-training';
import { getSites } from '../src/lib/content';
import { localizePath } from '../src/lib/i18n';

const entry = (id: string, changes: Partial<GlobalSearchEntry> = {}): GlobalSearchEntry => ({ id, lang: 'zh', kind: 'source', title: id, description: 'Agent tools', keywords: '', href: `/resource/${id}/`, ...changes });

describe('global search', () => {
  it('ranks exact titles above keyword matches, normalizes full-width input, and requires all words', () => {
    const items = [entry('keyword', { keywords: 'github code' }), entry('github', { title: 'GitHub', description: 'Code hosting' }), entry('partial', { title: 'GitHub guides' })];
    expect(searchGlobalIndex(items, 'ＧＩＴＨＵＢ', 'zh').map(item => item.id)).toEqual(['github', 'partial', 'keyword']);
    expect(searchGlobalIndex(items, 'github code', 'zh').map(item => item.id)).toEqual(['github', 'keyword']);
    expect(searchGlobalIndex(items, 'missing', 'zh')).toEqual([]);
  });
  it('keeps language-specific links and includes Chinese partial phrase matches', () => {
    const items = [entry('zh', { title: '代码审查', kind: 'page', href: '/scenarios/choose-a-source/' }), entry('en', { title: 'Code review', lang: 'en', href: '/en/scenarios/choose-a-source/', keywords: '代码审查' })];
    expect(searchGlobalIndex(items, '审查', 'zh').map(item => item.href)).toEqual(['/scenarios/choose-a-source/']);
    expect(searchGlobalIndex(items, '审查', 'en').map(item => item.href)).toEqual(['/en/scenarios/choose-a-source/']);
    expect(searchGlobalIndex(items, '', 'en')).toHaveLength(1);
  });
  it('rejects noninternal links and malformed indexes before creating result anchors', () => {
    expect(isGlobalSearchEntry(entry('valid'))).toBe(true);
    for (const href of ['https://evil.test', '//evil.test', '/\\evil.test', '/\nevil.test', 'javascript:alert(1)']) expect(isGlobalSearchEntry(entry('bad', { href }))).toBe(false);
    expect(isGlobalSearchEntry({ ...entry('bad'), title: 4 })).toBe(false);
    expect(isGlobalSearchEntry({ ...entry('bad'), kind: 'unknown' })).toBe(false);
  });
  it('finds the published workbook cases separately from demos, reports and sources in both languages', () => {
    for (const lang of ['zh', 'en'] as const) {
      const entries = buildSearchEntries(lang);
      for (const query of ['xlsx', 'Ｅｘｃｅｌ', '电子表格', '公式检查', 'formulas', 'spreadsheet']) {
        const hits = searchGlobalIndex(entries, query, lang);
        expect(hits.some(item => item.kind === 'demo' && item.href.endsWith('/traces/demo-trace-001/'))).toBe(true);
        expect(hits.some(item => item.kind === 'skill' && item.href.endsWith('/skills/anthropics-skills-xlsx/'))).toBe(true);
        expect(hits[0]).toMatchObject({ kind: 'training',
          href: localizePath('/datasets/xlsx-live-formulas/0.1.0/', lang) + '?profile=qwen3-4b-lora' });
      }
      for (const query of ['xlsx-live-formulas', 'GPT-6.3 Astra', 'ROLO', 'load_verified', lang === 'zh' ? '跨午夜' : 'midnight']) {
        expect(searchGlobalIndex(entries, query, lang)[0]?.id).toContain('training:xlsx-live-formulas@0.1.0');
      }
      const matches = searchGlobalIndex(entries, 'Excel', lang);
      expect(matches.some(item => item.kind === 'source' && item.id.includes('github-com-anthropics-skills'))).toBe(true);
      const demos = matches.filter(item => item.kind === 'demo');
      expect(new Set(demos.map(item => item.title)).size).toBe(demos.length);
    }
  });
  it('ranks the matching release before many sources, pins the matching profile and never combines model evidence', () => {
    const { releases } = fixtureCatalog('transfer');
    const current = releases.find(r => r.entry.status === 'published')!;
    const entries = trainingEntries(current, 'zh');
    const all = [...Array.from({ length: 25 }, (_,i) => entry(String(i), { title: 'xlsx' })), ...entries];
    expect(searchGlobalIndex(all, 'xlsx', 'zh')[0]?.kind).toBe('training');
    expect(searchGlobalIndex(all, '电子表格', 'zh').filter(item => item.kind === 'training')).toHaveLength(1);
    expect(searchGlobalIndex(all, 'excel student-1b', 'zh')[0]?.href.endsWith('?profile=lab-load')).toBe(true);
    expect(searchGlobalIndex(all, 'excel student-1b LoRA', 'zh')).toHaveLength(0);
    const rows = releases.flatMap(release => {
      const links = trainingEntries(release, 'zh');
      return release.entry.profiles_summary.map((profile,i) => profileIndex(release.entry,profile,links[i]!));
    });
    const count = (query: string) => {
      const accepted = readTrainingFilters(new URLSearchParams(query), rows);
      const rank = profileRanker(accepted);
      return rows.filter(row => rank(row) >= 0).length;
    };
    expect(count('q=xlsx&method=LoRA&model=Lab/Student-4B&skill=independent&evidence=transfer_verified')).toEqual(1);
    expect(count('q=xlsx&model=Lab/Student-1B&evidence=transfer_verified')).toEqual(0);
    expect(count('method=LoRA&evidence=load_verified')).toEqual(0);
    expect(count('q=student-4b&method=SFT')).toEqual(0);
    expect(count('version=1.0.0&method=LoRA')).toEqual(1);
    expect(count('model=invalid&method=invalid')).toEqual(2);
    expect(count('q=<img%20src=x>')).toEqual(0);
  });
  it('indexes all sources but no unrelated editorial or comparison sections', () => {
    for (const lang of ['zh', 'en'] as const) {
      const entries = buildSearchEntries(lang);
      expect(entries.every(isGlobalSearchEntry)).toBe(true);
      expect(entries.every(item => item.lang === lang)).toBe(true);
      expect(new Set(entries.map(item => item.id)).size).toBe(entries.length);
      expect(entries.filter(item => item.kind === 'source').map(item => item.href)).toEqual(getSites().map(site => localizePath(`/resource/${site.resourceSlug}/`, lang)));
      expect(entries.some(item => /\/(compare|alternatives|best|guides|insights|scenarios)\//.test(item.href))).toBe(false);
      const main = entries.filter(item => item.kind === 'page').slice(0, 3).map(item => item.href);
      expect(new Set(main)).toEqual(new Set(['/data/', '/explorer/', '/directory/'].map(path => localizePath(path, lang))));
    }
  });
});
