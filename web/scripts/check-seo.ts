// Read-only release checks. Default to Wrangler so a test never contacts production by accident.
import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { getLegacyRedirects } from '../src/lib/seo-routes';
import { inspectHtml, SITEMAP_GROUPS, unreachablePages, type BuiltPage } from './seo-build';

const { values: { live, full } } = parseArgs({ options: { live: { type: 'boolean' }, full: { type: 'boolean' } } });
const primary = 'https://skillflux.app';
const origin = live ? primary : 'http://127.0.0.1:8873';
const old = 'https://skillflux.cn';
const worker = live ? null : (await import(new URL('../dist/_worker.js', import.meta.url).href)).default;
const failures: string[] = [];
const check = (ok: boolean, message: string) => { if (!ok) failures.push(message); };

async function request(url: string, retry = live): Promise<Response> {
  // Old-domain routing needs a real Host. Exercise the compiled handler locally.
  if (worker && url.startsWith(old + '/')) return worker.fetch(new Request(url), {});
  if (live) await delay(450);
  const start = performance.now();
  let response: Response;
  try {
    response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(20000) });
  } catch (error) {
    if (!retry) throw new Error('Could not fetch ' + url, { cause: error });
    console.warn('Network error, retrying once:', url);
    await delay(2000);
    return request(url, false);
  }
  if (response.status === 429) throw new Error('Rate limited. Stopping checks.');
  if (['/', '/directory/', '/tag/agent-skills/', '/resource/aitmpl/'].some(path => url === origin + path)) {
    console.log(url, response.status, Math.round(performance.now() - start) + ' ms to headers', response.headers.get('cf-cache-status') ?? 'local/unknown', response.headers.get('cache-control'));
  }
  return response;
}

async function read(path: string, status = 200) {
  const response = await request(origin + path);
  check(response.status === status, path + ' expected ' + status + ', got ' + response.status);
  return { html: await response.text(), headers: response.headers };
}

const redirects = new Map([
  ['/', '/zh/'], ['/en/', '/'], ['/en/tag/qoder/', '/tag/qoder/'],
  ['/site/skillsdirectory-com/', '/zh/resource/skills-directory/'], ['/en/site/aitmpl-com/', '/resource/aitmpl/']
]);
if (full) for (const [src, dest] of Object.entries(getLegacyRedirects())) {
  if (/^\/(?:en\/)?(?:site|category)\//.test(src) && !redirects.has(src)) redirects.set(src, dest);
}
for (const [src, dest] of redirects) {
  const res = await request(old + src);
  const location = res.headers.get('location');
  check(res.status === 301 && location === primary + dest, old + src + ' expected 301 to ' + dest + ', got ' + res.status + ' ' + location);
  await res.body?.cancel();
}
if (live && full) console.log('Checked', redirects.size, 'legacy redirects');
// A cached 308 from the old domain can keep sending visitors to this intermediate URL.
const intermediate = '/zh/site/skillsdirectory-com/';
const previous = await read(intermediate, 301);
check(previous.headers.get('location') === new URL('/zh/resource/skills-directory/', origin).href, intermediate + ' wrong redirect destination');

const robots = await read('/robots.txt');
check(robots.html.split(/\r?\n/).includes('Sitemap: ' + primary + '/sitemap.xml'), 'Missing robots.txt sitemap');
const locations = (xml: string) => Array.from(xml.matchAll(/<loc>([^<]+)<\/loc>/g), match => match[1]!);
const index = locations((await read('/sitemap.xml')).html);
const paths = new Set<string>();
check(index.length === SITEMAP_GROUPS.length, 'Unexpected number of child sitemaps');
for (const group of SITEMAP_GROUPS) {
  const file = '/sitemap-' + group + '.xml';
  check(index.includes(primary + file), 'Missing ' + file);
  const xml = await read(file);
  check(xml.headers.get('content-type')?.includes('xml') === true, file + ' expected XML');
  for (const loc of locations(xml.html)) {
    const url = new URL(loc);
    if (url.origin !== primary || url.search || url.hash || !url.pathname.endsWith('/') || paths.has(url.pathname)) {
      failures.push('Invalid or duplicate sitemap URL ' + loc);
      continue;
    }
    paths.add(url.pathname);
  }
}

const required = ['/', '/zh/', '/directory/', '/zh/directory/', '/skills/', '/agents/claude/', '/tag/agent-skills/', '/resource/aitmpl/', '/zh/resource/skills-directory/'];
for (const path of required) check(paths.has(path), 'Missing sitemap entry ' + path);
const pages: BuiltPage[] = [];
for (const path of new Set([...required, ...redirects.values(), ...(full ? paths : [])])) {
  const { html, headers } = await read(path);
  if (!paths.has(path)) continue; // A sparse tag can be a valid, intentionally unindexed destination.
  const page = inspectHtml(path.slice(1) + 'index.html', html);
  check(page.canonical === primary + path && page.indexable && !/\b(noindex|none)\b/i.test(headers.get('x-robots-tag') ?? ''), path + ' check canonical and robots');
  failures.push(...page.issues.map(issue => path + ' ' + issue));
  pages.push(page);
  if (live && full && pages.length % 50 === 0) console.log('Checked', pages.length, 'of', paths.size, 'sitemap pages');
}
if (full) for (const path of unreachablePages(pages)) failures.push(path + ' unreachable from its homepage');
for (const path of ['/skills/?category=media', '/zh/skills/?category=media', '/directory/?q=seo']) {
  const { html, headers } = await read(path);
  const page = inspectHtml(path.split('?')[0]!.slice(1) + 'index.html', html);
  check(headers.get('x-robots-tag')?.includes('noindex') === true && !page.indexable && page.canonical === primary + page.path, path + ' check noindex and canonical');
}
for (const path of ['/404/', '/zh/404/']) {
  const { headers } = await read(path, 404);
  check(headers.get('x-robots-tag')?.includes('noindex') === true, path + ' missing X-Robots-Tag noindex header');
}
console.log(origin, paths.size, 'sitemap URLs,', pages.length, 'canonical pages checked,', redirects.size, 'legacy paths,', failures.length, 'issues');
if (failures.length) {
  console.error(failures.join('\n'));
  process.exitCode = 1;
}
