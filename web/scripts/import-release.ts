import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateCatalog } from '../src/lib/content';
import { DEFAULT_RELEASE_DIR, loadReleaseBundle, validateReleaseBundle } from '../src/lib/releases';
import { scanReleaseDirectory } from './scan-release';

export interface ImportOptions {
  sourceDir: string;
  targetDir?: string;
  mode?: 'demo' | 'production';
}

export function importReleaseDirectory(options: ImportOptions): {
  releaseId: string;
  dataMode: 'demo' | 'production';
  traces: number;
  datasets: number;
} {
  const sourceDir = resolve(options.sourceDir);
  const targetDir = resolve(options.targetDir ?? DEFAULT_RELEASE_DIR);
  if (!existsSync(sourceDir)) {
    throw new Error(`Source release directory does not exist: ${sourceDir}`);
  }

  const parentDir = dirname(targetDir);
  mkdirSync(parentDir, { recursive: true });
  const stagingDir = join(parentDir, `.staging-${Date.now()}`);
  const backupDir = join(parentDir, `.backup-${Date.now()}`);

  try {
    cpSync(sourceDir, stagingDir, { recursive: true });

    if (options.mode) {
      const manifestPath = join(stagingDir, 'release.json');
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
      if (options.mode === 'production') {
        if (manifest.data_mode !== 'production') {
          throw new Error(`Cannot import with --mode production: source release.json has data_mode="${String(manifest.data_mode)}". Demo releases must never be relabeled as production.`);
        }
        if (manifest.review_status !== 'approved') {
          throw new Error('Cannot import with --mode production unless release.json review_status is "approved"');
        }
      } else {
        manifest.data_mode = 'demo';
        writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
      }
    }

    const catalog = validateCatalog();
    const validSourceIds = new Set(catalog.sites.map(site => site.slug));
    const bundle = loadReleaseBundle(stagingDir);
    const report = validateReleaseBundle(bundle, validSourceIds);
    if (!report.valid) {
      throw new Error(`Release validation failed:\n${report.blocking_errors.map(e => `- ${e}`).join('\n')}`);
    }

    const scan = scanReleaseDirectory(stagingDir);
    const errors = scan.issues.filter(item => item.severity === 'error');
    if (errors.length > 0) {
      throw new Error(`Release security scan failed:\n${errors.map(e => `- [${e.rule}] ${e.file}: ${e.detail}`).join('\n')}`);
    }

    if (existsSync(targetDir)) {
      renameSync(targetDir, backupDir);
    }
    renameSync(stagingDir, targetDir);
    if (existsSync(backupDir)) {
      rmSync(backupDir, { recursive: true, force: true });
    }

    return {
      releaseId: bundle.manifest.release_id,
      dataMode: bundle.manifest.data_mode,
      traces: bundle.traces.length,
      datasets: bundle.datasets.length,
    };
  } catch (error) {
    if (existsSync(backupDir) && !existsSync(targetDir)) {
      renameSync(backupDir, targetDir);
    }
    rmSync(stagingDir, { recursive: true, force: true });
    throw error;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  let sourceDir = '';
  let mode: 'demo' | 'production' | undefined;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--mode') {
      const next = args[++i];
      if (next !== 'demo' && next !== 'production') {
        console.error('Usage: npm run release:import -- <release-dir> [--mode production|demo]');
        process.exit(1);
      }
      mode = next;
    } else if (!arg.startsWith('--') && !sourceDir) {
      sourceDir = arg;
    }
  }

  if (!sourceDir) {
    console.error('Usage: npm run release:import -- <release-dir> [--mode production|demo]');
    process.exit(1);
  }

  try {
    const result = importReleaseDirectory({ sourceDir, mode });
    console.log(
      `Imported release "${result.releaseId}" (mode=${result.dataMode}, traces=${result.traces}, datasets=${result.datasets}) into web/data/releases/current/.`
    );
  } catch (err) {
    console.error((err as Error).message);
    process.exitCode = 1;
  }
}
