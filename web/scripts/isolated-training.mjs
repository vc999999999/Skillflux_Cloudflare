// Build a disposable copy. The real Astro project never reads test registries or keys.
import { cpSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';

const scenario = process.argv[2];
if (!['train', 'transfer', 'withdrawn'].includes(scenario)) throw new Error('Choose train, transfer or withdrawn');
const root = resolve(import.meta.dirname, '../..');
const reviews = join(root, 'artifacts', 'training-builds');
mkdirSync(reviews, { recursive: true });
const dest = mkdtempSync(join(reviews, scenario + '-'));
for (const item of ['package.json', 'package-lock.json', 'CITATION.cff', 'bench', 'web']) {
  cpSync(join(root, item), join(dest, item), {
    recursive: true,
    filter: path => !/(?:^|\/)(?:node_modules|dist|\.astro|\.wrangler|\.env.*|wrangler\.workers\.jsonc|artifacts|\.DS_Store)$/.test(path),
  });
}
writeFileSync(join(dest, '.isolated-training'), scenario);
// Exercise the same asset handling locally, with no production name, routes or account.
writeFileSync(join(dest, 'web', 'wrangler.preview.json'), JSON.stringify({
  name: 'skillflux-local-review', main: './dist/_worker.js', compatibility_date: '2026-09-10',
  assets: { directory: './dist', binding: 'ASSETS', run_worker_first: true,
    html_handling: 'force-trailing-slash', not_found_handling: '404-page' },
}));
symlinkSync(join(root, 'node_modules'), join(dest, 'node_modules'), 'dir');
const options = { cwd: join(dest, 'web'), stdio: 'inherit', env: { ...process.env, CF_BEACON_TOKEN: '' } };
execFileSync(join(dest, 'node_modules/.bin/tsx'), ['tests/fixtures/generate-training.ts', scenario], options);
execFileSync('npm', ['run', 'build'], options);
console.log(join(dest, 'web', 'dist'));
