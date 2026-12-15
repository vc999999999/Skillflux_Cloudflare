import { build } from 'esbuild';
import { getGoneRoutes, getLegacyRedirects } from '../src/lib/seo-routes';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it, vi } from 'vitest';

type AssetBinding = { fetch(request: Request): Promise<Response> };
type TestWorker = { fetch(request: Request, env: { ASSETS: AssetBinding }): Promise<Response> };
let worker: TestWorker;

beforeAll(async () => {
  const compiled = await build({
    entryPoints: [fileURLToPath(new URL('../edge/worker.ts', import.meta.url))],
    write: false, bundle: true, format: 'cjs', platform: 'neutral', target: 'es2022',
    define: {
      __DATA_TYPES__: JSON.stringify({ '/data/v2/datasets/example/2.0.0/manifest.sig': 'application/octet-stream', '/data/v2/datasets/example/2.0.0/data/train.jsonl': 'application/x-ndjson' }),
      __WITHDRAWN__: JSON.stringify(['/data/v2/datasets/example/1.0.0/']),
      __SEO_REDIRECTS__: JSON.stringify({ ...getLegacyRedirects(), '/site/legacy/': '/zh/resource/legacy/', '/en/site/legacy/': '/resource/legacy/' }),
      __SEO_PAGES__: JSON.stringify(['/', '/directory/', '/zh/directory/', '/explorer/', '/zh/explorer/', '/guides/', '/404.html', '/zh/404/']),
      __SEO_GONE__: JSON.stringify(getGoneRoutes())
    }
  });
  const FakeHTMLRewriter = class {
    private handlers: Array<{ selector: string; handler: { element(el: { getAttribute(n: string): string | null; setAttribute(n: string, v: string): void }): void } }> = [];
    on(selector: string, handler: { element(el: { getAttribute(n: string): string | null; setAttribute(n: string, v: string): void }): void }) {
      this.handlers.push({ selector, handler });
      return this;
    }
    transform(res: Response) {
      const headers = new Headers(res.headers);
      const bodyPromise = res.text().then(html => {
        let out = html;
        for (const { selector, handler } of this.handlers) {
          if (selector === 'meta[name="robots"]') {
            out = out.replace(/<meta\s+name="robots"\s+content="([^"]*)"/i, (_, content) => {
              let val = content;
              handler.element({ getAttribute: n => n === 'content' ? val : null, setAttribute: (n, v) => { if (n === 'content') val = v; } });
              return `<meta name="robots" content="${val}"`;
            });
          } else if (selector === 'link[rel="canonical"]') {
            out = out.replace(/<link\s+rel="canonical"\s+href="([^"]*)"/i, (_, href) => {
              let val = href;
              handler.element({ getAttribute: n => n === 'href' ? val : null, setAttribute: (n, v) => { if (n === 'href') val = v; } });
              return `<link rel="canonical" href="${val}"`;
            });
          }
        }
        return out;
      });
      return new Response(new ReadableStream({
        async start(controller) {
          controller.enqueue(new TextEncoder().encode(await bodyPromise));
          controller.close();
        },
      }), { status: res.status, statusText: res.statusText, headers });
    }
  };
  const module: { exports: { default?: TestWorker } } = { exports: {} };
  new Function('module', 'HTMLRewriter', compiled.outputFiles[0]!.text)(module, FakeHTMLRewriter);
  if (!module.exports.default) throw new Error('Worker bundle has no default handler');
  worker = module.exports.default;
});

function assets() {
  const fetch = vi.fn(async (request: Request) => {
    const url = new URL(request.url);
    if (url.pathname === '/404/' || url.pathname === '/zh/404/') {
      return new Response(request.method === 'HEAD' ? null : '<h1>Page not found</h1>', {
        headers: { 'Content-Type': 'text/html', 'Cache-Control': 'public, max-age=0, must-revalidate' }
      });
    }
    if (url.pathname === '/missing/') return new Response('Missing page', { status: 404 });
    return new Response('Existing page', { headers: { 'Content-Type': 'text/html' } });
  });
  return { fetch, env: { ASSETS: { fetch } } };
}

describe('production edge routing', () => {
  it('revalidates v2, serves stamped media types and rejects withdrawn bytes before the asset cache', async () => {
    const { fetch, env } = assets();
    const request = (path: string) => worker.fetch(new Request('https://skillflux.app/data/v2/' + path), env);
    const gone = await request('datasets/example/1.0.0/data/train.jsonl');
    expect(gone.status).toBe(410);
    expect(gone.headers.get('Cache-Control')).toBe('no-store');
    expect(fetch).not.toHaveBeenCalled();
    expect((await request('catalog.json')).headers.get('Cache-Control')).toContain('must-revalidate');
    expect((await request('datasets/example/2.0.0/manifest.sig')).headers.get('Content-Type')).toBe('application/octet-stream');
    expect((await request('datasets/example/2.0.0/data/train.jsonl')).headers.get('Content-Type')).toContain('application/x-ndjson');
  });
  it.each(['skillflux.app', 'www.skillflux.app'])('sends public HTTP on %s to the primary HTTPS domain', async host => {
    for (const path of ['/directory/', '/guides/?utm_source=docs']) {
      const { fetch, env } = assets();
      const response = await worker.fetch(new Request(`http://${host}${path}`), env);
      expect(response.status).toBe(host === 'skillflux.app' ? 308 : 301);
      expect(response.headers.get('Location')).toBe(`https://skillflux.app${path}`);
      expect(fetch).not.toHaveBeenCalled();
    }
  });

  it('redirects www.skillflux.app to the primary domain without fetching assets', async () => {
    const { fetch, env } = assets();
    const response = await worker.fetch(new Request('https://www.skillflux.app/directory/?q=agent'), env);
    expect(response.status).toBe(301);
    expect(response.headers.get('Location')).toBe('https://skillflux.app/directory/?q=agent');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['skillflux.cn', 'www.skillflux.cn'])('keeps %s readers on Chinese pages and machine files on their path', async host => {
    for (const [from, to] of [
      ['/', '/zh/'],
      ['/directory/?q=agent', '/zh/directory/?q=agent'],
      ['/resource/anthropic-skills/', '/zh/resource/anthropic-skills/'],
      ['/zh/guides/', '/zh/guides/'],
      ['/directory', '/zh/directory/'],
      ['/en/', '/'],
      ['/en/guides/', '/guides/'],
      ['/en/tag/qoder/', '/tag/qoder/'],
      ['/site/skillsdirectory-com/', '/zh/resource/skills-directory/'],
      ['/zh/site/skillsdirectory-com', '/zh/resource/skills-directory/'],
      ['/en/site/aitmpl-com/?ref=legacy', '/resource/aitmpl/?ref=legacy'],
      ['/category/directory/', '/zh/source-type/directory/'],
      ['/registry/', '/zh/directory/'],
      ['/en/registry/', '/directory/'],
      ['/sitemap-index.xml', '/sitemap.xml'],
      ['/llms.txt', '/llms.txt'],
      ['/datasets/example/2.0.0?profile=p', '/zh/datasets/example/2.0.0?profile=p'],
      ['/datasets/example/2.0.0.md', '/datasets/example/2.0.0.md'],
      ['/data/v2/catalog.json', '/data/v2/catalog.json'],
      ['/data/v2/datasets/a/1.0.0/manifest.sig', '/data/v2/datasets/a/1.0.0/manifest.sig'],
      ['/data/v2/datasets/a/1.0.0/LICENSE', '/data/v2/datasets/a/1.0.0/LICENSE'],
      ['/data/v2/datasets/a/1.0.0/train.jsonl', '/data/v2/datasets/a/1.0.0/train.jsonl'],
      ['/feed.xml', '/feed.xml']
    ]) {
      for (const scheme of ['http', 'https']) {
        const { fetch, env } = assets();
        const response = await worker.fetch(new Request(`${scheme}://${host}${from}`), env);
        expect(response.status).toBe(301);
        expect(response.headers.get('Location')).toBe(`https://skillflux.app${to}`);
        expect(fetch).not.toHaveBeenCalled();
      }
    }
  });

  it('resolves migrated paths even on the primary host and preserves request methods', async () => {
    const { fetch, env } = assets();
    for (const host of ['skillflux.app', 'www.skillflux.app']) {
      const res = await worker.fetch(new Request(`http://${host}/zh/site/skillsdirectory-com/?x=1`, { method: 'HEAD' }), env);
      expect(res.status).toBe(301);
      expect(res.headers.get('Location')).toBe('https://skillflux.app/zh/resource/skills-directory/?x=1');
    }
    const post = await worker.fetch(new Request('https://skillflux.cn/en/site/aitmpl-com', { method: 'POST' }), env);
    expect(post.status).toBe(308);
    expect(post.headers.get('Location')).toBe('https://skillflux.app/resource/aitmpl/');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['localhost', '127.0.0.1', '[::1]'])('keeps local HTTP development working on %s', async host => {
    const { fetch, env } = assets();
    const response = await worker.fetch(new Request(`http://${host}:4321/directory/`), env);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('Existing page');
    expect(fetch).toHaveBeenCalledOnce();
  });

  it.each(['/404', '/404/', '/404.html', '/zh/404', '/zh/404/', '/zh/404.html'])('serves %s as a real 404 without the asset redirect or soft 404', async path => {
    const { fetch, env } = assets();
    const response = await worker.fetch(new Request(`https://skillflux.app${path}?test=1`), env);
    expect(response.status).toBe(404);
    expect(response.headers.get('X-Robots-Tag')).toBe('noindex, follow');
    expect(response.headers.get('Location')).toBeNull();
    expect(response.headers.get('Content-Type')).toBe('text/html');
    expect(await response.text()).toBe('<h1>Page not found</h1>');
    expect(new URL(fetch.mock.calls[0]![0].url).pathname).toBe(path.startsWith('/zh/') ? '/zh/404/' : '/404/');
  });

  it('keeps error HEAD responses bodyless and ordinary missing pages at 404', async () => {
    const { env } = assets();
    const head = await worker.fetch(new Request('https://skillflux.app/404/', { method: 'HEAD' }), env);
    expect(head.status).toBe(404);
    expect(await head.text()).toBe('');
    const missing = await worker.fetch(new Request('https://skillflux.app/missing/'), env);
    expect(missing.status).toBe(404);
    expect(missing.headers.get('X-Robots-Tag')).toBe('noindex, follow');
    expect(await missing.text()).toBe('Missing page');
  });

  it('preserves legacy, extension and trailing-slash redirects', async () => {
    for (const [from, to] of [
      ['/registry/?utm_source=docs', '/directory/?utm_source=docs'],
      ['/site/legacy', '/zh/resource/legacy/'],
      ['/guides', '/guides/'],
      ['/guides/index.html', '/guides/'],
      ['/en/', '/'],
      ['/en', '/'],
      ['/en/guides/', '/guides/'],
      ['/en/directory/?category=repo', '/directory/?category=repo'],
      ['/en/registry/', '/directory/'],
      ['/en/site/legacy/', '/resource/legacy/']
    ]) {
      const { fetch, env } = assets();
      const response = await worker.fetch(new Request(`https://skillflux.app${from}`), env);
      expect(response.status).toBe(301);
      expect(response.headers.get('Location')).toBe(`https://skillflux.app${to}`);
      expect(fetch).not.toHaveBeenCalled();
    }
  });

  it('answers retired tool and comparison URLs with 410 Gone in both locales without fetching assets', async () => {
    for (const path of ['/best/', '/zh/best/authoring/', '/zh/compare', '/compare/x-vs-y/', '/en/alternatives/x/', '/install/', '/install', '/en/install/', '/setup/?utm_source=docs', '/releases/feed.xml', '/registry/page/3/', '/en/registry/page/2/', '/skills/tdd/', '/skills/tdd/versions/1.0.0/']) {
      const { fetch, env } = assets();
      const response = await worker.fetch(new Request(`https://skillflux.app${path}`), env);
      expect(response.status, path).toBe(410);
      expect(response.headers.get('X-Robots-Tag')).toBe('noindex, follow');
      expect(await response.text()).toContain('This page has been retired.');
      expect(fetch).not.toHaveBeenCalled();
    }
    const { env } = assets();
    const head = await worker.fetch(new Request('https://skillflux.app/install/', { method: 'HEAD' }), env);
    expect(head.status).toBe(410);
    expect(await head.text()).toBe('');
    const unrelated = await worker.fetch(new Request('https://skillflux.app/skills/tddx/'), env);
    expect(unrelated.status).toBe(200);
  });

  it('marks faceted /explorer/ and /zh/explorer/ URLs as noindex and keeps .cn & missing traces accurate', async () => {
    const htmlEnv = {
      ASSETS: {
        fetch: vi.fn(async (request: Request) => {
          const url = new URL(request.url);
          if (url.pathname === '/traces/does-not-exist/') {
            return new Response('Not Found', { status: 404, headers: { 'Content-Type': 'text/html' } });
          }
          return new Response(
            '<!doctype html><html><head><meta name="robots" content="index, follow"><link rel="canonical" href="https://skillflux.app' + url.pathname + '"></head><body>Explorer</body></html>',
            { headers: { 'Content-Type': 'text/html' } }
          );
        }),
      },
    };

    for (const [path, expectedCanonical] of [
      ['/explorer/?verdict=pass&page=2', 'https://skillflux.app/explorer/'],
      ['/skills/?category=media', 'https://skillflux.app/skills/'],
      ['/zh/skills/?category=design', 'https://skillflux.app/zh/skills/'],
      ['/data/?q=xlsx&method=LoRA', 'https://skillflux.app/data/'],
      ['/zh/data/?capability=excel&task=repair', 'https://skillflux.app/zh/data/'],
      ['/zh/datasets/example/1.0.0/?profile=test', 'https://skillflux.app/zh/datasets/example/1.0.0/'],
      ['/zh/explorer/?source=demo&verdict=fail', 'https://skillflux.app/zh/explorer/'],
    ] as const) {
      const res = await worker.fetch(new Request(`https://skillflux.app${path}`), htmlEnv);
      expect(res.status).toBe(200);
      expect(res.headers.get('X-Robots-Tag')).toBe('noindex, follow');
      const body = await res.text();
      expect(body).toContain('<meta name="robots" content="noindex, follow"');
      expect(body).toContain(`<link rel="canonical" href="${expectedCanonical}"`);
    }

    const cleanExplorer = await worker.fetch(new Request('https://skillflux.app/explorer/?utm_source=paper'), htmlEnv);
    expect(cleanExplorer.status).toBe(200);
    expect(cleanExplorer.headers.get('X-Robots-Tag')).toBeNull();

    const cnExplorer = await worker.fetch(new Request('https://skillflux.cn/explorer/?verdict=pass'), htmlEnv);
    expect(cnExplorer.status).toBe(301);
    expect(cnExplorer.headers.get('Location')).toBe('https://skillflux.app/zh/explorer/?verdict=pass');

    const missingTrace = await worker.fetch(new Request('https://skillflux.app/traces/does-not-exist/'), htmlEnv);
    expect(missingTrace.status).toBe(404);
    expect(missingTrace.headers.get('X-Robots-Tag')).toBe('noindex, follow');
  });

});
