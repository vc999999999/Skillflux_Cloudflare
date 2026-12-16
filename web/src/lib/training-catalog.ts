import { createPublicKey, verify } from 'node:crypto';
import { join, resolve } from 'node:path';
import type { z } from 'zod';
import { requireValid, checkUnique, parsePublic, checkIndependentInput, checkPublicText, read } from './training-validation';
import { getReleaseBundle, resolveDefaultReleaseDir, sha256Text } from './releases';
import { profileAvailability, trainingOverview } from './training-availability';
import { validateSamples } from './training-samples';
import { workbookCases } from './workbook-cases';
import {
  trainingSchemas as schema, type CatalogEntry, type TrainingEntry,
  type TrainingManifest, type TrainingProfile, type TrainingRelease,
} from './training-schema';

export type { TrainingRelease, TrainingProfile, TrainingEntry, CatalogEntry } from './training-schema';
export const TRAINING_CATALOG_URL = 'https://skillflux.app/data/v2/catalog.json';
const dataDir = resolve(resolveDefaultReleaseDir(), '../..');
type Trust = z.infer<typeof schema.trust>;
type RegistryItem = z.infer<typeof schema.registry>['datasets'][number];
type StaticFile = { path: string; bytes: Uint8Array; mediaType: string };
type RemoteFile = { url: string; bytes: number; sha256: string };
const jsonType = 'application/json';

function checkSignature(manifest: TrainingManifest, raw: Buffer, signature: Buffer, trust: Trust) {
  const trusted = trust.keys.find(key => key.id === manifest.signing_key_id);
  requireValid(trusted && !trusted.revoked && Date.parse(trusted.valid_from) <= Date.parse(manifest.published_at)
    && Date.parse(trusted.valid_until) > Date.parse(manifest.published_at), 'manifest.json: untrusted signing_key_id');
  let valid = false;
  try {
    const key = createPublicKey(trusted.public_key);
    valid = key.asymmetricKeyType === 'ed25519' && verify(null, raw, key, signature);
  } catch { /* invalid key or signature */ }
  requireValid(valid, 'manifest.sig: invalid Ed25519 signature');
}

function checkMetrics(report: TrainingProfile['report']) {
  const m = report.metrics;
  requireValid((report.evaluation_scope === 'none') === (m === null), 'report: missing or unscoped metrics');
  if (!m) return;
  checkUnique(m.seeds.map(String), 'report seeds');
  requireValid(m.before_passed <= m.attempts && m.after_passed <= m.attempts
    && m.ci_pp[0] <= m.ci_pp[1] && m.ci_pp[0] >= -100 && m.ci_pp[1] <= 100, 'report: invalid counts or interval');
  if (m.aggregation === 'pooled') {
    requireValid(Math.abs(m.before_passed / m.attempts - m.before_rate) <= 0.0001
      && Math.abs(m.after_passed / m.attempts - m.after_rate) <= 0.0001, 'report: inconsistent rates');
  }
}

function loadRelease(dir: string, item: Exclude<RegistryItem, {status: 'withdrawn'}>, trust: Trust,
  files: StaticFile[], remote: RemoteFile[]): TrainingRelease {
  const { slug, version, status, valid_until, manifest_sha256, archive } = item;
  const key = slug + '@' + version;
  const folder = slug + '/' + version + '/';
  const base = 'v2/datasets/' + folder;
  const url = 'https://skillflux.app/data/' + base;
  const allowedRemote = (file: RemoteFile, path: string) =>
    trust.origins.some(origin => file.url === origin + '/data/' + base + path);
  const file = (path: string, mediaType: string) => {
    const bytes = read(dir, folder + path);
    files.push({ path: base + path, bytes, mediaType });
    return bytes;
  };
  requireValid(Date.parse(valid_until) > Date.now(), 'registry.json: expired valid_until');
  const raw = file('manifest.json', jsonType);
  requireValid(sha256Text(raw) === manifest_sha256, 'manifest.json: SHA-256 mismatch');
  const manifest = parsePublic(schema.manifest, raw.toString(), 'manifest.json');
  checkSignature(manifest, raw, file('manifest.sig', 'application/octet-stream'), trust);
  requireValid(manifest.slug === slug && manifest.version === version && Date.parse(manifest.published_at) <= Date.now(),
    'manifest.json: version or date mismatch');
  requireValid(manifest.catalog_url === TRAINING_CATALOG_URL && manifest.signature_url === url + 'manifest.sig',
    'manifest.json: invalid catalog_url / signature_url');
  requireValid(manifest.requires_original_skill === (manifest.view === 'skill_required'),
    'manifest.json: inconsistent view and requires_original_skill');
  if (!manifest.requires_original_skill) checkIndependentInput(manifest, 'manifest.json');
  const map = new Map(manifest.files.map(f => [f.path, f]));
  checkUnique(manifest.files.map(f => f.path.toLowerCase()), 'manifest file path');
  checkUnique(manifest.profiles.map(p => p.profile_id), 'profile_id');
  const local = new Map<string, Buffer>();
  for (const f of manifest.files) {
    requireValid(!/^(?:manifest\.(?:json|sig)|croissant\.json)$/i.test(f.path), 'manifest.json: reserved path');
    requireValid(!/\.(?:html?|svg|xml|xhtml|[mc]?js|php|css|map)$/i.test(f.path), 'manifest.json: active content');
    requireValid(['application/json', 'application/x-ndjson', 'application/jsonl', 'application/octet-stream',
      'text/plain', 'text/markdown', 'text/yaml', 'application/yaml', 'text/x-python', 'text/csv'].includes(f.media_type),
      f.path + ': unsafe media_type');
    if (f.url !== url + f.path) {
      requireValid(allowedRemote(f, f.path) && (manifest.splits.train.paths.includes(f.path)
        || f.path.startsWith('evaluation/inputs/')), f.path + ': unapproved URL');
      remote.push(f);
      continue;
    }
    const bytes = file(f.path, f.media_type);
    requireValid(bytes.length === f.bytes && sha256Text(bytes) === f.sha256, f.path + ': SHA-256 or size mismatch');
    checkPublicText(bytes.toString(), f.path);
    local.set(f.path, bytes);
  }
  if (archive) {
    requireValid(allowedRemote(archive, 'dataset.zip'), 'registry.json: invalid archive URL');
    remote.push(archive);
  }
  function required(path: string) {
    const bytes = local.get(path);
    requireValid(bytes, path + ': missing file');
    return bytes.toString('utf8');
  }
  for (const path of ['README.md', 'LICENSE', 'scripts/prepare.py', 'scripts/train.py', 'scripts/evaluate.py']) required(path);
  for (const prefix of ['evaluation/inputs/', 'evaluation/graders/']) {
    requireValid(manifest.files.some(f => f.path.startsWith(prefix)), prefix + ': missing files');
  }
  const card = parsePublic(schema.card, required('dataset_card.json'), 'dataset_card.json');
  checkUnique(card.capabilities.map(c => c.capability_id), 'capability_id');
  const quality = parsePublic(schema.quality, required('reports/quality.json'), 'reports/quality.json');
  requireValid(quality.graded <= quality.runs && quality.passed <= quality.graded
    && quality.eligible_train === manifest.splits.train.unique_samples && quality.eligible_train > 0
    && quality.natural_recoveries <= quality.eligible_train, 'reports/quality.json: inconsistent counts');
  const { examples, relations } = validateSamples(manifest, local, resolve(dir, '..'));
  const hashes = manifest.splits.train.paths.map(path => map.get(path)!.sha256);
  const dataDigest = hashes.length === 1 ? hashes[0] : sha256Text(hashes.join('\n'));
  const profiles = manifest.profiles.map(ref => {
    const { profile_id, profile_path, recipe_path, report_path, evidence_level } = ref;
    const prefix = 'profiles/' + profile_id + '/';
    requireValid(profile_path === prefix + 'profile.json' && recipe_path === prefix + 'recipe.yaml'
      && report_path.startsWith('reports/'), profile_id + ': invalid profile, recipe or report path');
    required(prefix + 'requirements.lock');
    const config = parsePublic(schema.profile, required(profile_path), profile_path);
    if (!manifest.requires_original_skill) checkIndependentInput(config, profile_path);
    const recipe = parsePublic(schema.recipe, required(recipe_path), recipe_path);
    const report = parsePublic(schema.evaluation, required(report_path), report_path);
    for (const field of ['base_model', 'revision', 'profile_id', 'method'] as const) {
      requireValid(config[field] === ref[field] && report[field] === ref[field], profile_id + ': mismatch ' + field);
      requireValid(!/(^|[\/._-])(?:main|master|latest|localhost|head)($|[\/._-])/i.test(ref[field]), profile_id + ': unpinned ' + field);
    }
    requireValid(recipe.method === ref.method && Object.keys(recipe.parameters).length > 0, recipe_path + ': mismatched recipe');
    requireValid(report.dataset_id === key && report.data_sha256 === dataDigest
      && report.profile_sha256 === map.get(profile_path)?.sha256 && report.recipe_sha256 === map.get(recipe_path)?.sha256,
      report_path + ': dataset or profile digest mismatch');
    checkMetrics(report);
    requireValid([config.vram_gb, config.cost_usd, config.duration_minutes].every(n => n !== null) || config.unknown_reason,
      profile_path + ': missing unknown_reason');
    const tokens = quality.supervised_tokens[profile_id];
    requireValid(tokens !== undefined, 'reports/quality.json: missing supervised_tokens');
    if (evidence_level !== 'load_verified') {
      requireValid(tokens && Object.values(config.commands).every(Boolean), profile_id + ': missing training commands or tokens');
    } else {
      requireValid(!config.commands.train && !config.commands.reload_and_test, profile_id + ': unverified commands');
    }
    const profile = { ...ref, config, recipe, report };
    return { ...profile, ...profileAvailability(manifest, status, profile) };
  });
  requireValid(Object.keys(quality.supervised_tokens).length === profiles.length,
    'reports/quality.json: unexpected token counts');
  checkUnique(profiles.map(p => p.report.experiment_id), 'experiment_id');
  const { default_profile_id, allowed_uses, license, published_at, view, requires_original_skill, data_mode } = manifest;
  const primary = profiles.find(p => p.profile_id === default_profile_id);
  requireValid(primary, 'manifest.json: unknown default_profile_id');
  const { title, capabilities, languages, task_types } = card;
  const entry: TrainingEntry = {
    slug, version, status, valid_until, license, allowed_uses, published_at, view, requires_original_skill, data_mode,
    title, capabilities, languages, task_types, default_profile_id, evidence_level: primary.evidence_level,
    profile_ids: profiles.map(p => p.profile_id), profiles_summary: profiles.map(p => ({
      profile_id: p.profile_id, base_model: p.base_model, revision: p.revision, method: p.method,
      evidence_level: p.evidence_level, canTrain: p.canTrain, canRecommend: p.canRecommend,
    })),
    review_status: item.review_status, distribution_authorized: item.distribution_authorized,
    page_url: 'https://skillflux.app/datasets/' + folder, manifest_url: url + 'manifest.json', manifest_sha256,
    ...(archive ? { archive } : {}),
  };
  return { entry, profiles, manifest, quality, examples, relations, card, workbooks: workbookCases(manifest, local) };
}

/** Only registered, approved bytes are reachable. A missing registry is a hard failure. */
export function loadTrainingCatalog(dir = join(dataDir, 'training')) {
  const registry = parsePublic(schema.registry, read(dir, 'registry.json').toString(), 'registry.json');
  requireValid(Date.parse(registry.generated_at) <= Date.now(), 'registry.json: future timestamp');
  const trust = parsePublic(schema.trust, read(resolve(dir, '..'), 'training-trust.json').toString(), 'training-trust.json');
  checkUnique(trust.keys.map(key => key.id), 'key id');
  for (const origin of trust.origins) {
    requireValid(new URL(origin).origin === origin && origin !== 'https://skillflux.app', 'invalid external origin');
  }
  const v1 = new Set(getReleaseBundle().datasets.map(ds => ds.slug));
  const versions = new Set<string>();
  const current = new Set<string>();
  const datasets: CatalogEntry[] = [];
  const releases: TrainingRelease[] = [];
  const files: StaticFile[] = [];
  const remote: RemoteFile[] = [];
  for (const item of registry.datasets) {
    const { slug, version, status } = item;
    const key = slug + '@' + version;
    requireValid(!/(^|-)latest(-|$)/.test(slug), 'registry.json: unpinned slug');
    requireValid(!v1.has(slug), key + ': v1 slug collision');
    requireValid(!versions.has(key), key + ': duplicate version');
    versions.add(key);
    if (status === 'published') {
      requireValid(!current.has(slug), key + ': multiple published versions');
      current.add(slug);
    }
    if (status === 'withdrawn') {
      const { withdrawn_at, reason, replacement_url } = item;
      requireValid(Date.parse(withdrawn_at) <= Date.parse(registry.generated_at), key + ': invalid withdrawal date');
      const page_url = 'https://skillflux.app/datasets/' + slug + '/' + version + '/';
      datasets.push({ slug, version, status, withdrawn_at, reason, page_url, ...(replacement_url ? { replacement_url } : {}) });
      continue;
    }
    try {
      const release = loadRelease(dir, item, trust, files, remote);
      requireValid(Date.parse(release.entry.published_at) <= Date.parse(registry.generated_at),
        'registry.json: predates release');
      releases.push(release);
      datasets.push(release.entry);
    } catch (err) {
      throw new Error(key + ': ' + (err as Error).message);
    }
  }
  for (const d of datasets) {
    if (d.status === 'withdrawn' && d.replacement_url) {
      requireValid(datasets.some(v => v.status === 'published' && v.page_url === d.replacement_url),
        d.slug + '@' + d.version + ': invalid replacement_url');
    }
    if (d.status === 'superseded') requireValid(current.has(d.slug), d.slug + ': no replacement');
  }
  const catalog = schema.catalog.parse({ schema_version: 2, generated_at: registry.generated_at, datasets });
  files.push({ path: 'v2/catalog.json', bytes: Buffer.from(JSON.stringify(catalog, null, 2) + '\n'), mediaType: jsonType });
  return { catalog, releases, files, remote, ...trainingOverview(releases) };
}

let cached: ReturnType<typeof loadTrainingCatalog> | undefined;
export function getTrainingCatalog() {
  return cached ??= loadTrainingCatalog();
}
