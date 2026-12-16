"""Browser checks for the public build and the separately signed, local review builds."""
from hashlib import sha256
import json
import re
from pathlib import Path
from urllib.parse import urlparse, parse_qs
from playwright.sync_api import expect

DEMO = '/datasets/error-recovery-traces/1.0.0/'
CURRENT = '/datasets/lab-excel/2.0.0/'
PRIOR = '/datasets/lab-excel/1.0.0/'
TRACE = '/traces/demo-trace-001/'
PREFIXES = {'en': '', 'zh': '/zh'}


def check_files(request, base, payload, catalog, worker):
    def fetch(path):
        res = request.get(base + path, max_redirects=0)
        assert res.ok, (path, res.status)
        return res

    data = fetch('/data/index.json').json()
    assert len(data['files']) == len(set(row['path'] for row in data['files']))
    by_path = {row['path']: row for row in data['files']}
    assert data['training_v2']['catalog'].endswith('/data/v2/catalog.json')
    assert data['v1_release']['training_eligible'] is False
    assert payload['training_v2']['datasets'] == catalog['datasets']
    assert payload['v1Release']['training_eligible'] is False
    docs = [fetch(path).text() for path in ['/AGENTS.md', '/llms.txt', '/llms-full.txt']]
    for doc in docs:
        assert 'https://skillflux.app/data/v2/catalog.json' in doc and 'Training-ready' not in doc
        assert 'v1' in doc and 'free' in doc
        if not catalog['datasets']:
            assert 'No current trainable packages' in doc
    files = {}
    for path, row in by_path.items():
        if not path.startswith(('/data/v1/', '/data/v2/')):
            continue
        res = fetch(path)
        body = res.body()
        assert len(body) == row['bytes'] and sha256(body).hexdigest() == row['sha256'], path
        if worker:
            assert res.headers['content-type'].split(';')[0] == row['contentType'], path
        files[path] = body
    source = Path(__file__).resolve().parents[1] / 'data/releases/current'
    original = json.loads((source / 'datasets.json').read_text())
    for item in original['datasets']:
        for row in item['files']:
            if row.get('authorized', True) and item['status'] != 'withdrawn':
                assert files[row['url']] == (source / row['path']).read_bytes(), row['path']
    sitemap = fetch('/sitemap-data.xml').text()
    assert 'demo-trace-' not in sitemap and DEMO not in sitemap and not re.search(r'<loc>[^<]*\?', sitemap)
    assert '/scenarios/connect-a-project/' not in fetch('/sitemap-static.xml').text()
    searches = [fetch('/search-index.' + lang + '.json').json()['entries'] for lang in PREFIXES]
    assert not any(re.search(r'/(best|alternatives|compare|guides|insights|scenarios)/', hit['href'])
                   for entries in searches for hit in entries)
    if worker:
        for prefix in PREFIXES.values():
            for retired in ['/best/', '/alternatives/', '/compare/']:
                path = prefix + retired
                response = request.get(base + path, max_redirects=0)
                assert response.status == 410, (path, response.status)
    for item in catalog['datasets']:
        page = urlparse(item['page_url']).path
        root = '/data/v2' + page
        md = fetch(page.rstrip('/') + '.md').text()
        if item['status'] == 'withdrawn':
            assert 'withdrawn' in md.lower() and 'manifest.json' not in md and page not in sitemap
            assert set(item) <= {'slug', 'version', 'page_url', 'withdrawn_at', 'reason', 'status', 'replacement_url'}
            assert not any(path.startswith(root) for path in files)
            assert not any(page in hit['href'] for entries in searches for hit in entries)
            for name in ['manifest.json', 'manifest.sig', 'data/preview.jsonl', 'data/train.jsonl', 'croissant.json']:
                res = request.get(base + root + name)
                assert res.status in (404, 410), (root, name, res.status)
                if worker:
                    assert res.status == 410 and 'no-store' in res.headers['cache-control']
            continue
        manifest = json.loads(files[root + 'manifest.json'])
        assert sha256(files[root + 'manifest.json']).hexdigest() == item['manifest_sha256']
        assert len(files[root + 'manifest.sig']) == 64
        croissant = json.loads(files[root + 'croissant.json'])
        assert croissant['license'] == item['license'] == manifest['license']
        assert {f['contentUrl']: f['sha256'] for f in croissant['distribution']} == {f['url']: f['sha256'] for f in manifest['files']}
        for file in manifest['files']:
            path = urlparse(file['url']).path
            assert file['authorized'] and all(file[k] == by_path[path][k] for k in ['bytes', 'sha256'])
        for lang in PREFIXES.values():
            html = fetch(lang + page).text()
            assert item['license'] in html and item['version'] in html
            assert item['manifest_sha256'] in html
        assert item['manifest_sha256'] in md and item['license'] in md
        report = {p['profile_id']: p for p in manifest['profiles']}
        assert set(report) == set(item['profile_ids'])
        identifier = item['slug'] + '@' + item['version']
        for profile in item['profiles_summary']:
            pid = profile['profile_id']
            for key in ['base_model', 'method', 'revision', 'evidence_level']:
                assert profile[key] == report[pid][key], (key, page)
            for doc in docs:
                release = doc.split('- ' + identifier + ' (' + item['status'] + ') · ', 1)[1].split('\n- ', 1)[0]
                heading = release.splitlines()[0]
                assert all(item[key] in heading for key in ['manifest_sha256', 'license', 'manifest_url'])
                lines = [line for line in release.splitlines() if line.endswith(item['page_url'] + '?profile=' + pid)]
                assert len(lines) == 1 and lines[0].startswith('  - ' + pid + ' · ')
                assert all(profile[key] in lines[0] for key in ['base_model', 'method', 'revision', 'evidence_level'])
                assert 'canTrain=' + str(profile['canTrain']).lower() in lines[0]
            section = md.split('## ' + pid + ' — ', 1)[1].split('\n## ', 1)[0]
            assert section.startswith(profile['evidence_level'])
            assert all(profile[key] in section for key in ['base_model', 'method', 'revision'])
            assert 'Training eligible: ' + str(profile['canTrain']).lower() in section
            assert 'Homepage recommendation: ' + str(profile['canRecommend']).lower() in section
    return {'v1': sum('/v1/' in k for k in files), 'v2': sum('/v2/' in k for k in files), 'http_types': worker}


def check_workbench(page, base, prefix):
    steps = page.locator('main button[data-step]')
    expect(steps).to_have_count(4)
    panel = page.locator('main [data-view]:visible')
    expect(panel).to_have_count(1)
    expect(panel).to_contain_text('=SUM(B2:B13)')
    page.context.grant_permissions(['clipboard-read', 'clipboard-write'], origin=base)
    panel.locator('[data-copy]').click()
    expect(page.locator('[data-copy-status]')).to_contain_text('已复制' if prefix else 'Copied')
    assert page.evaluate('navigator.clipboard.readText()') == '=SUM(B2:B13)'
    for index in range(4):
        step = steps.nth(index)
        expect(step).to_be_visible()
        if index % 2:
            step.press('Enter')
        else:
            step.click()
        expect(step).to_have_attribute('aria-pressed', 'true')
        expect(page.locator('main [data-step][aria-pressed=true]')).to_have_count(1)
        expect(panel).to_have_count(1)
        expect(panel).to_have_attribute('data-view', step.get_attribute('data-step'))
        expect(panel).to_have_attribute('id', step.get_attribute('aria-controls'))
        assert page.evaluate('document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1')
    if page.viewport_size['width'] == 1440:
        sidebar = page.locator('[data-workbench] .togglebar')
        sidebar.click()
        expect(page.locator('#demo-tools')).to_be_hidden()
        sidebar.click()
        expect(page.locator('#demo-tools')).to_be_visible()
        expand = page.locator('[data-workbench] .expand')
        expand.click()
        expect(page.locator('[data-workbench] dialog[open]')).to_be_visible()
        expect(panel).to_have_attribute('data-view', '3')
        page.keyboard.press('Escape')
        expect(expand).to_be_focused()
        expect(expand).to_have_attribute('aria-pressed', 'false')
    page.locator('[data-workbench] a[href$="#verification"]').click()
    expect(page).to_have_url(base + prefix + TRACE + '#verification')
    expect(page.locator('#verification[open]')).to_be_visible()


def check_training(page, browser, base, output, evidence, worker):
    request = page.context.request
    payload = request.get(base + '/index.json').json()
    catalog = request.get(base + '/data/v2/catalog.json').json()
    published = [d for d in catalog['datasets'] if d['status'] == 'published']
    current = next((d for d in published if d['slug'] in ('lab-excel', 'xlsx-live-formulas')), None)
    lab = current and current['slug'] == 'lab-excel'
    stats = payload['training_v2']['stats']
    assert catalog['schema_version'] == 2
    assert stats['reproducible'] == sum(any(p['canTrain'] for p in d['profiles_summary']) for d in published)
    assert stats['transferred'] == len({c['capability_id'] for d in published
                                        if any(p['canRecommend'] for p in d['profiles_summary']) for c in d['capabilities']})
    evidence['stats'] = stats
    evidence['files'] = check_files(request, base, payload, catalog, worker)
    evidence['checks'].append('D01 A02 A04 S01 · bytes, file inventory, machine instructions, versions, withdrawal and sitemap')
    requests = []
    page.on('request', lambda req: requests.append((req.method, urlparse(req.url).path)))
    metrics, network = {}, {}
    version = urlparse(current['page_url']).path if current else DEMO
    profile_link = version + '?profile=' + current['default_profile_id'] if current else None
    prior = next((item for item in catalog['datasets'] if item['slug'] == 'lab-excel' and item['version'] == '1.0.0'), None)

    def visit(path):
        response = page.goto(base + path, wait_until='load')
        assert response and response.ok, path
        page.evaluate('document.fonts.ready')
        expect(page.locator('h1')).to_have_count(1)
        expect(page.locator('main#main-content')).to_have_count(1)
        canonical = 'https://skillflux.app' + urlparse(path).path
        expect(page.locator('link[rel=canonical]')).to_have_attribute('href', canonical)
        if path.startswith(('/zh/data', '/data')) and '?' in path:
            expect(page.locator('meta[name=robots]')).to_have_attribute('content', 'noindex, follow')
        for raw in page.locator('script[type="application/ld+json"]').all_text_contents():
            json.loads(raw)
        assert page.evaluate('!window.labInjected && !window.__skillflux_xss'), path
        assert page.evaluate('document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1'), (page.viewport_size, path)

    def capture(lang, label, full=False):
        size = page.viewport_size['width']
        path = output / f'{lang}-{label}-{size}.png'
        page.screenshot(path=str(path), full_page=full, animations='disabled')
        evidence['screenshots'].append(path.name)

    def bottom(selector, limit):
        control = page.locator(selector).first
        expect(control).to_be_visible()
        box = control.bounding_box()
        assert box and box['height'] >= 44 and box['y'] >= 0 and box['y'] + box['height'] <= limit, (page.url, selector, box)
        return round(box['y'] + box['height'], 1)

    def sheet_matches(prefix):
        expect(page.locator('#training-start')).to_be_hidden()
        expect(page.locator('#related-results a[href*="/skills/anthropics-skills-xlsx/"]').first).to_be_visible()
        expect(page.locator('#related-results a[href*="demo-trace-001"]').first).to_be_visible()
        if current:
            expect(page.locator('#training-results [data-version-link]:visible').first).to_have_attribute('href', prefix + profile_link)
        else:
            expect(page.locator('#training-empty')).to_contain_text('Excel')

    for width in [1440, 768, 390, 320]:
        page.set_viewport_size({'width': width, 'height': 844 if width < 500 else 960})
        for lang, prefix in PREFIXES.items():
            requests.clear()
            visit(prefix + '/')
            expect(page.locator('.hero-cta-row .primary')).to_have_attribute('href', prefix + ('/data/' if current else '/directory/'))
            expect(page.locator('.hero-cta-row .secondary')).to_have_attribute('href', prefix + ('/directory/' if current else '/explorer/'))
            expect(page.locator('html')).to_have_attribute('data-theme', 'light')
            html = page.content()
            primary_paths = [prefix + part for part in ['/data/', '/explorer/', '/directory/']]
            for menu in ['.sf-desktop-nav', '#sf-mobile-nav']:
                assert page.locator(menu + ' a').evaluate_all('(a) => a.map(el => el.pathname)') == primary_paths
            assert not page.locator('.sf-header-cta, #tasks-title, #sources-title, #compare-title, #picks-title, '
                                    '#content-updates-title, #findings-title, #guides-title, .machine-section').count()
            demos = page.locator('main a[href*="/traces/demo-trace-"]')
            assert set(demos.evaluate_all('(a) => a.map(el => el.pathname)')) == (set() if current else {prefix + TRACE})
            assert not any(re.search(r'/(best|alternatives|compare|guides|insights|scenarios)/', path)
                           for path in page.locator('a').evaluate_all('(a) => a.map(el => el.pathname)'))
            assert '60.0%' not in html and '7 条训练样本' not in html and '7 training samples' not in html
            assert prefix + '/data/?q={search_term_string}' in html
            if current:
                assert page.locator('.snapshot dd').all_text_contents() == [str(stats[k]) for k in ['reproducible', 'transferred', 'profiles']]
                assert page.locator('.training-card .verified').count() == stats['transferred']
                expect(page.locator('[data-workbench]')).to_have_count(0)
            else:
                expect(page.locator('[data-training-card]')).to_have_count(0)
                expect(page.locator('[data-workbench] .demo')).to_contain_text('合成演示' if prefix else 'Synthetic demo')
                expect(page.locator(f'main a[href^="{prefix}/resource/"]').first).to_be_visible()
            if width in (1440, 390):
                capture(lang, 'home')
                capture(lang, 'home-full', True)
            if width == 390:
                metrics[lang] = {'primary': bottom('.hero-cta-row .primary', 844),
                                 'secondary': bottom('.hero-cta-row .secondary', 844),
                                 'first_card': bottom('[data-version-link]' if current else f'main a[href="{prefix}{TRACE}"]:visible', 1688)}
                metrics[lang]['home_height'] = page.evaluate('document.documentElement.scrollHeight')
                metrics[lang]['footer_height'] = page.locator('.sf-footer').evaluate('el => el.offsetHeight')
                assert metrics[lang]['home_height'] <= 5 * 844, metrics[lang]
                assert metrics[lang]['footer_height'] < 420, metrics[lang]
                visit(prefix + '/data/')
                metrics[lang]['catalog_height'] = page.evaluate('document.documentElement.scrollHeight')
                assert not page.locator('#legacy-health, #benchmark-runs, #how-to-cite').count()
                if not current:
                    expect(page.locator('#training-start')).to_be_visible()
                    expect(page.locator('#training-start a[href*="/traces/"]')).to_have_count(1)
                    expect(page.locator('#training-start details[open]')).to_have_count(0)
                    assert metrics[lang]['catalog_height'] <= 2 * 844, metrics[lang]
            visit(prefix + '/data/?q=xlsx')
            sheet_matches(prefix)
            if width in (1440, 390):
                capture(lang, 'search')
                capture(lang, 'search-full', True)
                visit(prefix + '/directory/')
                capture(lang, 'directory')
                if width == 390:
                    metrics[lang]['directory_height'] = page.evaluate('document.documentElement.scrollHeight')
                    first_row = page.locator('[data-site-row]:visible:has(.row-ext)').first
                    expect(first_row.locator('a[href*="/resource/"]')).to_have_count(1)
                    first_row.locator('.row-ext').click(trial=True)
                    first_row.locator('h3 a').click(trial=True)
            visit(prefix + version)
            if current and not lab:
                expect(page.locator('[data-evidence="load_verified"]')).to_be_visible()
                expect(page.locator('[data-agent-copy]')).to_have_count(0)
                expect(page.locator('#cases a[download]')).to_have_count(26)
                expect(page.locator('#samples [data-trace-link]')).to_have_count(3)
                expect(page.locator('#results')).to_contain_text('636/636')
                expect(page.locator('#results')).to_contain_text('26/26')
            expect(page.locator('link[hreflang="zh-CN"]')).to_have_attribute('href', 'https://skillflux.app/zh' + version)
            expect(page.locator('link[hreflang="en"]')).to_have_attribute('href', 'https://skillflux.app' + version)
            if width in (1440, 390):
                capture(lang, 'version')
                if current:
                    capture(lang, 'version-full', True)
            if width == 390:
                selector = '[data-agent-copy]:visible' if lab else '.chooser [href="#cases"]' if current else '[data-v1-download]'
                metrics[lang]['version_action'] = bottom(selector, 844)
                if current:
                    metrics[lang]['files'] = bottom('.chooser [href="#files"]:visible', 844)
                for _ in range(28):
                    page.keyboard.press('Tab')
                    if page.locator(selector).evaluate('(el) => el === document.activeElement'):
                        break
                expect(page.locator(selector)).to_be_focused()
                if version == DEMO:
                    metrics[lang]['archive_height'] = page.evaluate('document.documentElement.scrollHeight')
                    expect(page.locator('.archive-section[open]')).to_have_count(0)
                    page.goto(base + prefix + DEMO + '#allowed-uses')
                    expect(page.locator('#allowed-uses table')).to_be_visible()
                    page.goto(base + prefix + DEMO + '#sample-sample-er-001')
                    expect(page.locator('#sample-sample-er-001[open] pre')).to_be_visible()
            assert not any(method != 'GET' or re.search(r'\.jsonl|/shards/|/data/v1/traces|train\.|tokenizer|safetensors|\.bin$', path)
                           for method, path in requests), requests
            network[f'{lang}-{width}'] = sorted(set(path for _, path in requests))
            for path in ['/explorer/', TRACE, '/traces/demo-trace-002/', '/traces/demo-trace-004/', '/methodology/v2/', '/resource/anthropic-skills/', '/skills/anthropics-skills-xlsx/']:
                visit(prefix + path)
                if path == '/skills/anthropics-skills-xlsx/' and width == 390:
                    metrics[lang]['report_height'] = page.evaluate('document.documentElement.scrollHeight')
                    expect(page.locator('#related-evidence')).to_be_visible()
                    expect(page.locator('#health[open], #how-to-cite[open], .detail-faq')).to_have_count(0)
                    page.goto(base + prefix + path + '#health')
                    expect(page.locator('#health .checks-table')).to_be_visible()
                    page.goto(base + prefix + path + '#how-to-cite')
                    expect(page.locator('#how-to-cite[open] > div > pre')).to_be_visible()
                if path == '/traces/demo-trace-004/':
                    assert '<script>alert("xss")</script>' in page.locator('main').text_content()
                    assert not page.locator('main img[onerror], main script:not([type])').count()
                if path == TRACE and width in (1440, 390):
                    expect(page.locator('#timeline[open], #overview[open], #coverage[open]')).to_have_count(0)
                    expect(page.locator('#timeline .timeline-step')).to_have_count(10)
                    if width == 390:
                        metrics[lang]['trace_height'] = page.evaluate('document.documentElement.scrollHeight')
                        assert metrics[lang]['trace_height'] < 3000, metrics[lang]
                    capture(lang, 'demo')
                    page.goto(base + prefix + TRACE + '#step-6')
                    expect(page.locator('#timeline[open] #step-6 [data-step-input][open]')).to_be_visible()
                    page.locator('[data-only-errors]').check()
                    expect(page.locator('#step-6')).to_be_hidden()
                    page.goto(base + prefix + TRACE + '#step-2')
                    expect(page.locator('#step-2 [data-step-input][open]')).to_be_visible()
                    expect(page.locator('[data-only-errors]')).not_to_be_checked()
            if prior:
                visit(prefix + PRIOR)
                if width in (1440, 390):
                    capture(lang, prior['status'])
                if prior['status'] == 'withdrawn':
                    expect(page.locator('[data-withdrawn]')).to_be_visible()
                    assert not page.locator('main [download], [data-agent-copy], [data-trace-link], [data-sample]').count()
                    assert 'manifest.json' not in page.locator('main').inner_text()
                    expect(page.locator('meta[name=robots]')).to_have_attribute('content', 'noindex, follow')
                else:
                    expect(page.locator('[data-superseded] a')).to_have_attribute('href', prefix + CURRENT)
                    assert 'lab-excel@1.0.0' in page.locator('[data-agent-preview] textarea').input_value()
                    if width == 390:
                        metrics[lang]['old_action'] = bottom('[data-agent-copy]:visible', 844)
                    page.locator('[data-superseded] a').click()
                    expect(page).to_have_url(base + prefix + CURRENT)
    evidence.update({'bottom_px_390': metrics, 'initial_requests': network})
    home_check = 'H01' if not current else 'H02' if not stats['transferred'] else 'D02'
    evidence['checks'].append(home_check + ' H03 D06 · CTA destinations, release counts, first screen, keyboard access, lightweight requests')
    trigger = page.locator('.sf-search-trigger')
    search = page.locator('#sf-search-input')
    for width, height in [(390, 844), (1440, 960)]:
        page.set_viewport_size({'width': width, 'height': height})
        for lang, prefix in PREFIXES.items():
            visit(prefix + '/')
            toggle = page.locator('.sf-theme-toggle')
            toggle.click()
            expect(page.locator('html')).to_have_attribute('data-theme', 'dark')
            page.reload(wait_until='load')
            page.evaluate('document.fonts.ready')
            expect(page.locator('html')).to_have_attribute('data-theme', 'dark')
            expect(toggle).to_have_attribute('aria-pressed', 'true')
            capture(lang, 'home-dark')
            toggle.press('Enter')
            expect(page.locator('html')).to_have_attribute('data-theme', 'light')
            expect(toggle).to_have_attribute('aria-pressed', 'false')
            if not current:
                check_workbench(page, base, prefix)
                visit(prefix + '/')
            trigger.click()
            expect(search).to_be_focused()
            shortcuts = page.locator('#sf-search-dialog .hero-examples a:visible')
            expect(shortcuts).to_have_count(3)
            shortcuts.filter(has_text='xlsx').click()
            expect(page).to_have_url(base + prefix + '/data/?q=xlsx')
            expect(page.locator('html')).to_have_attribute('data-theme', 'light')
            sheet_matches(prefix)
    evidence['checks'].append('Light and dark themes, persistence after reload and keyboard toggle')
    if not current:
        evidence['checks'].append('Demo step controls, copy, sidebar, zoom, keyboard focus and linked verification')
    page.set_viewport_size({'width': 1440, 'height': 960})
    for lang, prefix in PREFIXES.items():
        visit(prefix + '/')
        first = page.locator('#sf-search-results [role=option]').first
        expected = prefix + profile_link if current else re.compile('^' + prefix + '/traces/demo-trace-')
        trigger.click()
        expect(search).to_be_focused()
        search.fill('Excel')
        expect(first).to_have_attribute('href', expected)
        if not current:
            expect(page.locator('#sf-search-status')).to_contain_text('暂时没有可用的 Excel 训练包' if prefix else 'No Excel training dataset')
        expect(page.locator('#sf-search-dialog .hero-examples a:visible')).to_have_count(0)
        search.press('Enter')
        expect(page).to_have_url(base + prefix + '/data/?q=Excel')
        page.wait_for_load_state('load')
        sheet_matches(prefix)
        trigger.focus()
        page.keyboard.press('Control+k')
        expect(search).to_be_focused()
        search.fill('电子表格')
        expect(first).to_have_attribute('href', expected)
        page.keyboard.press('Escape')
        expect(trigger).to_be_focused()
        page.keyboard.press('Control+k')
        search.fill('电子表格')
        expect(first).to_have_attribute('href', expected)
        search.press('ArrowDown')
        expect(first).to_have_attribute('aria-selected', 'true')
        target = first.get_attribute('href')
        search.press('Enter')
        expect(page).to_have_url(base + target)
        visit(prefix + '/data/?q=电子表格')
        sheet_matches(prefix)
        page.locator('#training-filters [name=q]').fill('<img src=x onerror="window.labInjected=true">')
        page.locator('#training-filters [name=q]').press('Enter')
        assert not page.locator('#related-results img').count()
        expect(page.locator('#related-results a')).to_have_count(0)
        expect(page.locator('#training-start')).to_be_hidden()
        expect(page.locator('#training-empty')).to_be_visible()
        page.locator('#training-filters button[type=reset]').click()
        expect(page).to_have_url(base + prefix + '/data/')
        if not current:
            expect(page.locator('#training-start')).to_be_visible()
        expect(page.locator('meta[name=robots]')).to_have_attribute('content', 'index, follow')
        if lab:
            check_profile(page, prefix, current, capture, requests, visit)
        elif current:
            for source in ['/skills/anthropics-skills-xlsx/', '/resource/anthropic-skills/']:
                visit(prefix + source)
                expect(page.locator(f'[data-related-training][href="{prefix}{version}"]')).to_be_visible()
            visit(prefix + '/data/?evidence=load_verified')
            expect(page.locator(f'[data-version-link][href="{prefix}{profile_link}"]')).to_be_visible()
            visit(prefix + version + '?profile=' + current['default_profile_id'])
            expect(page.locator('[data-evidence="load_verified"]')).to_be_visible()
            expect(page.locator('[data-agent-copy]')).to_have_count(0)
        else:
            visit(prefix + DEMO)
            assert not page.locator('[data-agent-copy]').count()
            expect(page.locator('meta[name=robots]')).to_have_attribute('content', 'noindex, follow')
    evidence['checks'].append('H04 S02 · quick links, Ctrl+K, Enter to catalog, arrow selection to detail, aliases, focus restoration, untrusted content as text')
    if lab:
        check_filters(page, base, current, visit)
        evidence['checks'].append('H05 D02 D03 D04 D05 A01 · same-profile filters, targets, lineage, results, clipboard and fallback')
    no_js = browser.new_context(java_script_enabled=False)
    static = no_js.new_page()
    for prefix in PREFIXES.values():
        static.goto(base + prefix + '/data/')
        assert static.locator('main a[href*="' + version + '"]').count()
        assert static.locator('main a[href="' + prefix + '/directory/"]').count()
        static.goto(base + prefix + version)
        assert static.locator('main a[href*="/data/"]').count()
    no_js.close()
    evidence['checks'].append('H05 · JavaScript disabled, pinned version and directory links')


def check_profile(page, prefix, item, capture, requests, visit):
    lang = 'zh' if prefix else 'en'
    visit(prefix + CURRENT + '?profile=invalid')
    expect(page.locator('[data-profile-error]')).to_be_visible()
    assert not page.locator('[data-agent-copy]:visible').count()
    select = page.locator('[data-profile-select]')
    select.select_option('lab-tune')
    profile = item['profiles_summary'][0]
    expect(page.locator('[data-evidence]:visible')).to_have_attribute('data-evidence', profile['evidence_level'])
    body = page.locator('main').inner_text()
    transfer = item['evidence_level'] == 'transfer_verified'
    for value in ['abc1234', '256', 'scripts/train.py', '42 / 60' if transfer else '27 / 60', '60', 'openpyxl', 'LibreOffice']:
        assert value in body, value
    assert ('+20' if transfer else '-5') in body
    for selector in ['[data-call-id=c1][data-target=false]', '[data-call-id=c2][data-target=true]', '[data-message-index="5"][data-target=true]']:
        expect(page.locator('#sample-lab-total ' + selector)).to_be_visible()
    assert not page.locator('#sample-lab-restricted [data-trace-link], #sample-lab-restricted img').count()
    expect(page.locator('#sample-lab-restricted')).to_contain_text('<img')
    preview = page.locator('[data-agent-preview]:visible')
    preview.locator('summary').click()
    text = preview.locator('textarea').input_value()
    for value in [item['manifest_url'], item['manifest_sha256'], 'lab-excel@2.0.0', 'lab-tune', profile['base_model'], profile['revision'], 'https://skillflux.app/data/v2/catalog.json']:
        assert value in text, value
    assert not re.search(r'localhost|latest|[{}]|/Users/|scripts/|<img', text)
    assert ('免费预检' if prefix else 'free checks') in text
    if not transfer:
        assert ('未证实迁移' if prefix else 'Reproduction only') in text
    for width, height in [(390, 844), (1440, 960)]:
        page.set_viewport_size({'width': width, 'height': height})
        preview.evaluate("el => el.scrollIntoView({block:'center', behavior:'instant'})")
        capture(lang, 'prompt')
    page.keyboard.press('Escape')
    expect(preview.locator('summary')).to_be_focused()
    copy = page.locator('[data-agent-copy]:visible')
    page.context.grant_permissions(['clipboard-read', 'clipboard-write'], origin=urlparse(page.url).scheme + '://' + urlparse(page.url).netloc)
    requests.clear()
    copy.click()
    feedback = page.locator('[data-agent-status]:visible')
    expect(feedback).to_contain_text('已复制' if prefix else 'Copied')
    assert page.evaluate('navigator.clipboard.readText()') == text
    page.evaluate("Object.defineProperty(navigator, 'clipboard', {value:{writeText:async()=>{throw new Error('denied')}}})")
    copy.click()
    expect(feedback).to_contain_text('手动' if prefix else 'manually')
    expect(preview.locator('textarea')).to_be_focused()
    assert preview.locator('textarea').evaluate('e => e.selectionStart === 0 && e.selectionEnd === e.value.length')
    assert not requests, requests
    select.select_option('lab-load')
    assert parse_qs(urlparse(page.url).query) == {'profile': ['lab-load']}
    expect(page.locator('[data-evidence]:visible')).to_have_attribute('data-evidence', 'load_verified')
    assert not page.locator('[data-agent-copy]:visible, [data-agent-preview]:visible').count()
    body = page.locator('main').inner_text()
    assert 'def5678' in body and 'lab-chat-1' in body
    assert all(s not in body for s in ['42 / 60', 'scripts/train.py --recipe', 'abc1234', 'lab-chat-4'])
    assert 'lab-tune' not in page.locator('[data-files]:visible').inner_text()
    page.reload()
    expect(select).to_have_value('lab-load')
    capture(lang, 'load')
    page.set_viewport_size({'width': 390, 'height': 844})
    capture(lang, 'load')
    page.set_viewport_size({'width': 1440, 'height': 960})
    page.locator('#sample-lab-total [data-trace-link]').click()
    expect(page.locator('[data-sample-link][aria-current=true]')).to_have_attribute('href', prefix + CURRENT + '?profile=lab-load#sample-lab-total')
    page.locator('[data-sample-link][aria-current=true]').click()
    expect(select).to_have_value('lab-load')
    assert page.url.endswith('lab-load#sample-lab-total')
    page.locator('#sample-lab-total [data-trace-link]').click()
    targets = page.locator('[data-lineage][data-version="2.0.0"] details:has([data-source-link])').first
    targets.locator('summary').click()
    targets.locator('[data-source-link]').click()
    expect(page.locator('[data-related-training]').first).to_have_attribute('href', prefix + CURRENT)
    page.locator('[data-related-trace]').first.click()
    page.locator('[data-lineage][data-version="2.0.0"] [data-sample-link=lab-tune]').click()
    assert page.url.endswith('lab-tune#sample-lab-total')
    expect(select).to_have_value('lab-tune')
    expect(page.locator('#sample-lab-total')).to_be_in_viewport()


def check_filters(page, base, item, visit):
    visit('/zh/data/?q=xlsx&model=invalid&skill=bad')
    assert 'invalid' not in page.url and 'bad' not in page.url
    profile = item['profiles_summary'][0]
    filters = {'model': profile['base_model'], 'method': profile['method'], 'skill': 'independent', 'evidence': item['evidence_level']}
    for key, value in filters.items():
        page.locator(f'#training-filters select[name={key}]').select_option(value)
    matches = page.locator('#training-results [data-version-link]:visible')
    expect(matches).to_have_count(1)
    url = page.url
    page.reload()
    page.locator('#training-filters select[name=model]').select_option('Lab/Student-1B')
    expect(matches).to_have_count(0)
    expect(page.locator('#training-empty')).to_be_visible()
    page.go_back()
    expect(page).to_have_url(url)
    expect(matches).to_have_count(1)
    page.go_forward()
    expect(matches).to_have_count(0)
    page.go_back()
    page.locator('[data-language-link][lang=en]').click()
    expect(page).to_have_url(url.replace('/zh/data/', '/data/'))
    for key, value in filters.items():
        expect(page.locator(f'#training-filters select[name={key}]')).to_have_value(value)
    page.locator('#training-filters button[type=reset]').click()
    expect(page).to_have_url(base + '/data/')
    expect(matches).to_have_count(2)
    visit('/directory/?has-training=yes')
    expect(page.locator('[data-site-row]:visible')).to_have_count(1)
    assert page.locator('[data-site-row]:visible').get_attribute('data-has-training') == 'yes'
