"""Exercise the built public site with native Python Playwright. No production writes."""
import argparse
import json
from pathlib import Path
from urllib.parse import urlparse, parse_qs
from training_ui import check_training
from playwright.sync_api import sync_playwright, expect


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--base', default='http://127.0.0.1:4440')
    parser.add_argument('--output', default='/tmp/skillflux-public-ui')
    parser.add_argument('--worker', action='store_true', help='Require deployed HTTP types and 410 cache policy on the local Worker')
    parser.add_argument('--training-only', action='store_true', help='Run the chapter 11 training scenarios in an isolated build')
    parser.add_argument('--inspect', action='store_true')
    parser.add_argument('--channel', default='chrome', help='Installed Chromium channel; use chromium for the bundled Playwright browser')
    args = parser.parse_args()
    output = Path(args.output)
    output.mkdir(parents=True, exist_ok=True)
    evidence = {'base': args.base, 'checks': [], 'screenshots': [], 'errors': []}
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True, **({} if args.channel == 'chromium' else {'channel': args.channel}))
        try:
            context = browser.new_context(viewport={'width': 1440, 'height': 1000})
            context.route('https://static.cloudflareinsights.com/**', lambda route: route.abort())
            page = context.new_page()
            page.on('pageerror', lambda error: evidence['errors'].append(str(error)))
            page.set_default_timeout(6000)
            if not args.inspect:
                check_training(page, browser, args.base, output, evidence, args.worker)
                assert not evidence['errors'], evidence['errors']
                if args.training_only:
                    return
            page.set_viewport_size({'width': 1440, 'height': 1000})
            page.goto(args.base + '/', wait_until='load')
            print(json.dumps({'title': page.title(), 'headings': page.locator('h1,h2').all_text_contents(), 'buttons': page.get_by_role('button').all_text_contents(), 'navigation': page.locator('header nav a').all_text_contents()}, ensure_ascii=False))
            screenshot = str(output / 'home-desktop.png')
            page.screenshot(path=screenshot, full_page=True)
            evidence['screenshots'].append(screenshot)
            if args.inspect:
                return

            payload = context.request.get(args.base + '/index.json').json()
            source_count = len(payload['sites'])
            evidence.update({'sources': source_count})
            page.goto(args.base + '/directory/?q=anthropics&bucket=all', wait_until='load')
            expect(page.locator('[data-directory-search]')).to_have_value('anthropics')
            assert page.locator('[data-site-row]:visible').count() > 0
            page.locator('[data-directory-search]').fill('no-such-source-34289')
            expect(page.locator('[data-directory-empty]')).to_be_visible()
            assert parse_qs(urlparse(page.url).query)['q'] == ['no-such-source-34289']
            page.locator('[data-directory-reset]:visible').first.click()
            active_count = page.locator('[data-site-row][data-bucket=websites]').count()
            expect(page.locator('[data-site-row]:visible')).to_have_count(active_count)
            first_facet = page.locator('[data-category-filter]:not([data-category-filter="all"])').first
            facet_value = first_facet.get_attribute('data-category-filter')
            first_facet.click()
            assert parse_qs(urlparse(page.url).query)['category'] == [facet_value]
            assert all(value == facet_value for value in page.locator('[data-site-row]:visible').evaluate_all('(rows) => rows.map(row => row.dataset.category)'))
            assert 'category=' in page.locator('[data-language-link][lang="zh-CN"]').get_attribute('href')
            page.reload(wait_until='load')
            expect(page.locator(f'[data-category-filter="{facet_value}"]')).to_have_attribute('aria-pressed', 'true')
            page.locator('[data-language-link][lang="zh-CN"]').click()
            page.wait_for_load_state('networkidle')
            assert '/zh/directory/' in page.url and 'category=' in page.url
            page.locator('[data-directory-reset]:visible').first.click()
            page.go_back(wait_until='load')
            expect(page.locator(f'[data-category-filter="{facet_value}"]')).to_have_attribute('aria-pressed', 'true')
            evidence['checks'].append('directory search, empty, clear, facets, URL reload, language and back navigation')

            for prefix in ['', '/zh']:
                page.goto(args.base + prefix + '/skills/', wait_until='networkidle')
                robots = page.locator('meta[name="robots"]')
                expect(robots).to_have_attribute('content', 'index, follow')
                page.locator('[data-category-link]:not([data-category-link="all"])').first.click()
                expect(robots).to_have_attribute('content', 'noindex, follow')
                expect(page.locator('link[rel="canonical"]')).to_have_attribute('href', 'https://skillflux.app' + prefix + '/skills/')
                page.go_back()
                expect(robots).to_have_attribute('content', 'index, follow')
            evidence['checks'].append('skill category filters update robots and preserve the canonical in both languages')

            routes = ['/', '/zh/', '/directory/', '/zh/directory/', '/scenarios/', '/zh/scenarios/', '/quality/', '/zh/quality/', '/privacy/', '/terms/', '/contact/', '/submit/', '/zh/submit/', '/404.html', '/zh/404/', '/guides/', '/insights/']
            routes += ['/for-ai/', '/zh/for-ai/', '/zh/about/', '/about/', '/zh/methodology/', '/methodology/']
            for prefix in ['', '/zh']:
                routes += [prefix + path for path in ['/agents/claude/', '/guides/how-to-download-claude-skills/', '/resource/aitmpl/', '/resource/anthropic-skills/']]
            for section in ['scenarios']:
                routes += [urlparse(item[key]).path for item in payload[section] for key in ['url', 'chineseUrl']]
            for width in [1440, 768, 390, 320]:
                page.set_viewport_size({'width': width, 'height': 920})
                for route in routes:
                    response = page.goto(args.base + route, wait_until='load')
                    expected_status = 404 if args.worker and route in ('/404.html', '/zh/404/') else 200
                    assert response and response.status == expected_status, (route, response.status if response else None)
                    expect(page.locator('h1')).to_have_count(1)
                    expect(page.locator('main#main-content')).to_have_count(1)
                    assert page.evaluate('window.__skillflux_xss === undefined'), f'Untrusted content executed at {route}'
                    if not page.evaluate('document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1'):
                        page.screenshot(path=str(output / 'overflow.png'), full_page=True)
                        print(json.dumps(page.locator('body *').evaluate_all('(nodes) => nodes.filter(n => n.getBoundingClientRect().right > document.documentElement.clientWidth + 1).map(n => ({tag:n.tagName, cls:n.className, width:n.getBoundingClientRect().width, text:n.textContent.slice(0,100)}))'), ensure_ascii=False), flush=True)
                        raise AssertionError(f'Horizontal overflow at {width}px {route}')
                    for raw in page.locator('script[type="application/ld+json"]').all_text_contents():
                        json.loads(raw)
                page.goto(args.base + '/', wait_until='load')
                screenshot = str(output / f'home-{width}.png')
                page.screenshot(path=screenshot, full_page=True)
                evidence['screenshots'].append(screenshot)
            evidence['checks'].append(f'{len(routes)} routes at desktop/tablet/390px/320px: main, h1, no overflow and JSON-LD')

            page.goto(args.base + '/', wait_until='load')
            page.keyboard.press('Tab')
            expect(page.locator('.skip-link')).to_be_focused()
            page.evaluate('document.activeElement.blur()')
            page.set_viewport_size({'width': 390, 'height': 920})
            for target in ['/data/', '/directory/']:
                page.locator('.sf-menu-toggle').click()
                expect(page.locator('.sf-menu-toggle')).to_have_attribute('aria-expanded', 'true')
                expect(page.locator('#sf-mobile-nav')).to_be_visible()
                page.locator(f'#sf-mobile-nav a[href="{target}"]').click()
                expect(page).to_have_url(args.base + target)
            evidence['checks'].append('keyboard skip link and mobile navigation toggle work')

            nojs = browser.new_context(java_script_enabled=False, viewport={'width': 1280, 'height': 900})
            static_page = nojs.new_page()
            for route in ['/directory/', '/zh/directory/']:
                static_page.goto(args.base + route, wait_until='load')
                expect(static_page.locator('[data-site-row]:visible')).to_have_count(source_count)
                expect(static_page.locator('main#main-content')).to_have_count(1)
            static_page.goto(args.base + '/scenarios/', wait_until='load')
            for item in payload['scenarios']:
                assert item['title']['en'] in static_page.locator('main').inner_text()
            evidence['checks'].append('JavaScript disabled: all source rows and scenarios remain server-rendered')
            nojs.close()

            all_links = set()
            for route in ['/', '/zh/', '/directory/', '/scenarios/', '/for-ai/']:
                page.goto(args.base + route, wait_until='load')
                for href in page.locator('a[href]').evaluate_all('(links) => links.map(link => link.href)'):
                    if href.startswith(args.base):
                        all_links.add(href.split('#')[0])
            for link in sorted(all_links):
                response = context.request.get(link)
                assert response.ok, f'Broken public navigation: {response.status} {link}'
            evidence['checks'].append(f'{len(all_links)} internal navigation links return successful responses')
            assert not evidence['errors'], evidence['errors']
            print(json.dumps(evidence, ensure_ascii=False, indent=2))
        finally:
            (output / 'checks.json').write_text(json.dumps(evidence, ensure_ascii=False, indent=2), encoding='utf-8')
            browser.close()


if __name__ == '__main__':
    main()
