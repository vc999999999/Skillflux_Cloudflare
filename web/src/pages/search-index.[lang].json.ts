import type { APIRoute } from 'astro';
import type { Language } from '../lib/i18n';
import { buildSearchEntries } from '../lib/search-index';

export const prerender = true;

// One file per language, so the search dialog downloads only the language it shows.
export function getStaticPaths() {
  return (['en', 'zh'] as Language[]).map(lang => ({ params: { lang } }));
}

export const GET: APIRoute = ({ params }) => {
  const lang = params.lang as Language;
  return new Response(JSON.stringify({ version: 2, entries: buildSearchEntries(lang) }), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
};
