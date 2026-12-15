import { isFacetedUrl } from '../src/lib/indexing-policy';
import { GONE_HEADERS, renderGonePage, resolveRoute, type GoneRules } from '../src/lib/route-rules';

declare const __SEO_REDIRECTS__: Record<string, string>;
declare const __SEO_PAGES__: string[];
declare const __SEO_GONE__: GoneRules;
declare const __DATA_TYPES__: Record<string, string>;
declare const __WITHDRAWN__: string[];
const redirects = __SEO_REDIRECTS__;
const pages = new Set(__SEO_PAGES__);
const gone = __SEO_GONE__;
const primaryHost = 'skillflux.app';
const machineFile = (path: string) => /\.[a-z][a-z0-9]+$/i.test(path) || path.startsWith('/data/v2/');

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    const fromChina = url.hostname === 'skillflux.cn' || url.hostname === 'www.skillflux.cn';
    const changeHost = fromChina || url.hostname === 'www.skillflux.app';
    const upgrade = url.protocol === 'http:' && !loopback;
    if (/^\/(?:_worker\.js|\.assetsignore)\/?$/.test(url.pathname)) {
      return new Response('Not found', { status: 404, headers: { 'X-Robots-Tag': 'noindex, follow' } });
    }
    let path: string;
    try { path = decodeURIComponent(url.pathname); } catch { return new Response(null, { status: 400 }); }
    if (__WITHDRAWN__.some(prefix => path.startsWith(prefix))) {
      return new Response(null, { status: 410, headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });
    }
    // Resolve language, renamed slugs, index files and host in a single response.
    // The .cn root was Chinese. Machine files have no language prefix.
    const errorPage = /^\/(?:zh\/)?404(?:\.html)?\/?$/.test(url.pathname);
    let target = url.pathname.replace(/\/index\.html$/, '/');
    if (fromChina && !machineFile(target) && !/^\/(?:zh|en)(?:\/|$)/.test(target)) {
      target = `/zh${target}`;
    }
    const decision = resolveRoute(target, redirects, gone);
    if (decision?.kind === 'gone') return new Response(request.method === 'HEAD' ? null : renderGonePage(), { status: 410, statusText: 'Gone', headers: GONE_HEADERS });
    if (decision) target = decision.location;
    if (!errorPage && !target.endsWith('/') && pages.has(`${target}/`)) target += '/';
    const moved = changeHost || target !== url.pathname;
    if (moved || upgrade) {
      if (changeHost) url.hostname = primaryHost;
      if (changeHost || upgrade) url.protocol = 'https:';
      url.pathname = target;
      return Response.redirect(url.href, moved && ['GET', 'HEAD'].includes(request.method) ? 301 : 308);
    }

    // force-trailing-slash serves the 404.html asset at /404/ with status 200.
    // Fetch that canonical asset directly and preserve its body as an actual error.
    const errorAsset = url.pathname.startsWith('/zh/') ? '/zh/404/' : '/404/';
    const assetRequest = errorPage ? new Request(new URL(errorAsset, url), request) : request;
    const response = await env.ASSETS.fetch(assetRequest);
    const result = new Response(response.body, {
      status: errorPage ? 404 : response.status,
      statusText: errorPage ? 'Not Found' : response.statusText,
      headers: response.headers
    });
    if (errorPage) result.headers.delete('Location');
    // The status snapshot can change even when a version is immutable.
    if (/^\/(?:zh\/)?(?:datasets\/|data\/v2\/|data\/index\.json|index\.json|AGENTS\.md|llms(?:-full)?\.txt)/.test(path)) {
      result.headers.set('Cache-Control', 'no-cache, must-revalidate');
    }
    const mediaType = __DATA_TYPES__[path];
    if (result.ok && mediaType) {
      result.headers.set('Content-Type', mediaType + (/^text\/|json/.test(mediaType) ? '; charset=utf-8' : ''));
      if (path.startsWith('/data/v2/datasets/') && !/json|^text\/(?:plain|markdown|csv)$/.test(mediaType)) {
        result.headers.set('Content-Disposition', 'attachment');
      }
    }
    if (result.ok && /^\/(?:AGENTS|datasets\/.+|traces\/.+)\.md$/.test(path)) result.headers.set('Content-Type', 'text/markdown; charset=utf-8');
    if (result.status === 404) result.headers.set('X-Robots-Tag', 'noindex, follow');
    if (isFacetedUrl(url) && result.headers.get('Content-Type')?.includes('text/html')) {
      result.headers.set('X-Robots-Tag', 'noindex, follow');
      result.headers.set('Cache-Control', 'private, no-store');
      const directory = url.pathname.replace(/\/page\/\d+\/$/, '/');
      return new HTMLRewriter()
        .on('meta[name="robots"]', { element(el) { el.setAttribute('content', 'noindex, follow'); } })
        .on('link[rel="canonical"]', { element(el) {
          const href = el.getAttribute('href');
          if (href) el.setAttribute('href', new URL(directory, href).href);
        } })
        .transform(result);
    }
    return result;
  }
} satisfies ExportedHandler<Env>;
