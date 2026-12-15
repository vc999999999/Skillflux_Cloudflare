import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { getTrainingCatalog, TRAINING_CATALOG_URL } from '../src/lib/training-catalog';
import { trainingSchemas } from '../src/lib/training-schema';
import { trainingRows } from '../src/lib/training-samples';
import { parsePublic, requireValid } from '../src/lib/training-validation';

type Bundle = ReturnType<typeof getTrainingCatalog>;

/** Only the deploy command consults the live catalog. Local builds remain deterministic and offline. */
export async function checkPublished(next: Bundle['catalog'], download = fetch) {
  const response = await download(TRAINING_CATALOG_URL, {
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(30_000),
  });
  if (response.status === 404 && next.datasets.length === 0) {
    console.warn('No live v2 endpoint (404). First publication of the explicitly empty v2 catalog only.');
    return;
  }
  requireValid(response.status === 200, 'Live catalog unavailable. Publish the verified empty site first.');
  const previous = parsePublic(trainingSchemas.catalog, await response.text(), 'live catalog.json');
  const byKey = new Map(next.datasets.map(d => [d.slug + '@' + d.version, d]));
  for (const old of previous.datasets) {
    const key = old.slug + '@' + old.version;
    const current = byKey.get(key);
    requireValid(current, key + ': published history or withdrawal marker missing');
    if (current.status === 'withdrawn') continue;
    requireValid(old.status !== 'withdrawn', key + ': cannot restore withdrawn data');
    requireValid(old.manifest_sha256 === current.manifest_sha256 && old.archive?.sha256 === current.archive?.sha256,
      key + ': immutable release changed');
  }
}

export async function verifyRemote(bundle: Bundle, download = fetch) {
  const unverified = new Set(bundle.remote);
  async function check(file: Bundle['remote'][number], add?: (line: string) => void) {
    const response = await download(file.url, {
      redirect: 'error', headers: { 'Accept-Encoding': 'identity' }, signal: AbortSignal.timeout(30 * 60_000),
    });
    requireValid(response.status === 200 && response.body && !response.headers.has('content-encoding'),
      file.url + ': unavailable or transformed file');
    let bytes = 0;
    const hash = createHash('sha256');
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let pending = '';
    for await (const chunk of response.body) {
      bytes += chunk.byteLength;
      requireValid(bytes <= file.bytes, file.url + ': too many bytes');
      hash.update(chunk);
      if (add) {
        const lines = (pending + decoder.decode(chunk, { stream: true })).split(/\r?\n/);
        pending = lines.pop()!;
        requireValid(pending.length <= 24 * 1024 * 1024, file.url + ': oversized row');
        for (const line of lines) if (line.trim()) add(line);
      }
    }
    if (add) {
      pending += decoder.decode();
      if (pending.trim()) add(pending);
    }
    requireValid(bytes === file.bytes && hash.digest('hex') === file.sha256, file.url + ': size or SHA-256 mismatch');
    unverified.delete(file);
  }
  for (const { manifest } of bundle.releases) {
    const prefix = 'v2/datasets/' + manifest.slug + '/' + manifest.version + '/';
    const local = new Map(bundle.files.filter(f => f.path.startsWith(prefix)).map(f => [f.path.slice(prefix.length), f.bytes]));
    if (manifest.splits.train.paths.every(path => local.has(path))) continue;
    const validator = trainingRows(manifest, local);
    for (const path of manifest.splits.train.paths) {
      if (local.has(path)) {
        for (const line of Buffer.from(local.get(path)!).toString().split(/\r?\n/)) if (line.trim()) validator.add(line, path);
      } else {
        await check(manifest.files.find(f => f.path === path)!, line => validator.add(line, path));
      }
    }
    validator.finish();
  }
  for (const file of unverified) await check(file);
}

export function exportSchemas(directory: string) {
  mkdirSync(directory, { recursive: true });
  for (const [name, type] of Object.entries(trainingSchemas)) {
    writeFileSync(join(directory, name + '.schema.json'), JSON.stringify(z.toJSONSchema(type), null, 2) + '\n');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const target = args.indexOf('--schema-dir');
  if (target >= 0) exportSchemas(resolve(args[target + 1]!));
  const bundle = getTrainingCatalog();
  const remote = args.includes('--remote');
  if (args.includes('--published')) await checkPublished(bundle.catalog);
  if (remote) await verifyRemote(bundle);
  console.log('Validated v2 training catalog: ' + bundle.releases.length + ' visible versions, '
    + bundle.stats.reproducible + ' reproducible releases, ' + bundle.files.length + ' local files, '
    + bundle.remote.length + ' external files' + (remote ? ' verified.' : ' declared.'));
}
