import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateCatalog } from '../src/lib/content';
import { computeReleaseStats, DEFAULT_RELEASE_DIR, loadReleaseBundle, validateReleaseBundle } from '../src/lib/releases';

export function runReleaseValidation(releaseDir = DEFAULT_RELEASE_DIR) {
  const catalog = validateCatalog();
  const validSourceIds = new Set(catalog.sites.map(site => site.slug));
  const bundle = loadReleaseBundle(releaseDir);
  const report = validateReleaseBundle(bundle, validSourceIds);
  const stats = computeReleaseStats({
    traces: bundle.traces,
    datasets: bundle.datasets,
    membersByDataset: bundle.membersByDataset,
    sites: catalog.sites,
  });

  if (!report.valid) {
    throw new Error(
      `Release validation failed (${report.blocking_errors.length} errors):\n${report.blocking_errors.map(e => `- ${e}`).join('\n')}`
    );
  }
  return { bundle, report, stats };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dirArg = process.argv[2];
  const { bundle, report, stats } = runReleaseValidation(dirArg ? resolve(dirArg) : DEFAULT_RELEASE_DIR);
  console.log(
    `Validated release "${bundle.manifest.release_id}" (mode=${bundle.manifest.data_mode}): ${stats.publicRuns} unique traces (${stats.verifiedPass} pass, ${stats.verifiedFail} fail, ${stats.ungradedCount} ungraded), ${stats.downloadableDatasets} downloadable datasets, ${stats.trainingSamples} training samples; ${report.summary.warning_count} quality notice(s).`
  );
}
