import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateCatalog } from '../src/lib/content';
import { DEFAULT_RELEASE_DIR, loadReleaseBundle, validateReleaseBundle } from '../src/lib/releases';
import { getTrainingCatalog } from '../src/lib/training-catalog';
import { trainingCroissant } from '../src/lib/croissant';
import { createHash } from 'node:crypto';

export interface ScanIssue {
  severity: 'error' | 'warning';
  rule: string;
  file: string;
  detail: string;
}

const SECRET_PATTERNS: Array<{ rule: string; regex: RegExp }> = [
  { rule: 'secret-openai-key', regex: /\bsk-[A-Za-z0-9_-]{20,}\b/g },
  { rule: 'secret-github-pat', regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g },
  { rule: 'secret-github-fine-pat', regex: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g },
  { rule: 'secret-aws-key', regex: /\bAKIA[0-9A-Z]{16}\b/g },
  { rule: 'secret-slack-token', regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g },
  { rule: 'secret-private-key', regex: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g },
  { rule: 'secret-bearer-token', regex: /\bBearer\s+[A-Za-z0-9._-]{24,}\b/g },
];

const LOCAL_PATH_PATTERNS: Array<{ rule: string; regex: RegExp }> = [
  { rule: 'local-path-macos', regex: /\/Users\/[A-Za-z0-9._-]+/g },
  { rule: 'local-path-linux', regex: /\/home\/[A-Za-z0-9._-]+/g },
  { rule: 'local-path-windows', regex: /[A-Za-z]:\\(?:Users|Documents and Settings)\\[A-Za-z0-9._-]+/g },
];

const EMAIL_REGEX = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const ALLOWED_EMAIL_DOMAINS = new Set(['skillflux.app', 'skillflux.example', 'example.com', 'example.org']);

// Include extensionless licences, deployment rules and unrecognised text formats.
const BINARY_EXTENSIONS = new Set(['.png', '.woff2', '.sig']);

function walkAllFiles(dir: string, base = dir): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkAllFiles(full, base));
    else if (entry.isFile()) out.push(relative(base, full).replaceAll('\\', '/'));
  }
  return out.sort();
}

export function scanTextContent(file: string, text: string): ScanIssue[] {
  const issues: ScanIssue[] = [];
  if (/private[_-]?holdout|hidden[_-]?(?:task|test|answer)|restricted[_-]?skill|original[_-]?skill[_-]?body/i.test(text)) {
    issues.push({ severity: 'error', rule: 'restricted-content', file, detail: 'Restricted evaluation or source marker detected' });
  }

  for (const { rule, regex } of SECRET_PATTERNS) {
    regex.lastIndex = 0;
    const match = regex.exec(text);
    if (match) {
      issues.push({ severity: 'error', rule, file, detail: 'Potential secret detected' });
    }
  }

  for (const { rule, regex } of LOCAL_PATH_PATTERNS) {
    regex.lastIndex = 0;
    const match = regex.exec(text);
    if (match) {
      issues.push({ severity: 'error', rule, file, detail: 'Local filesystem path leaked' });
    }
  }

  EMAIL_REGEX.lastIndex = 0;
  for (const match of text.matchAll(EMAIL_REGEX)) {
    const email = match[0].toLowerCase();
    const domain = email.split('@')[1] ?? '';
    if (!ALLOWED_EMAIL_DOMAINS.has(domain)) {
      issues.push({ severity: 'error', rule: 'email-leak', file, detail: 'Non-public email address detected' });
    }
  }

  return issues;
}

export function scanReleaseDirectory(releaseDir = DEFAULT_RELEASE_DIR, distDir?: string): {
  issues: ScanIssue[];
  scannedFiles: number;
} {
  const issues: ScanIssue[] = [];
  let scannedFiles = 0;

  const catalog = validateCatalog();
  const validSourceIds = new Set(catalog.sites.map(site => site.slug));
  const bundle = loadReleaseBundle(releaseDir);
  const report = validateReleaseBundle(bundle, validSourceIds);

  for (const err of report.blocking_errors) {
    issues.push({ severity: 'error', rule: 'release-validation', file: 'release.json', detail: err });
  }
  for (const file of report.unauthorized_files) {
    issues.push({ severity: 'error', rule: 'unauthorized-file', file, detail: 'Unauthorized or unlisted downloadable file' });
  }
  if (bundle.manifest.data_mode === 'demo') {
    issues.push({
      severity: 'warning',
      rule: 'demo-data-mode',
      file: 'release.json',
      detail: 'Synthetic v1 examples are for format reference only.',
    });
  }

  for (const relPath of walkAllFiles(releaseDir)) {
    scannedFiles++;
    const extMatch = relPath.match(/\.[a-z0-9]+$/i);
    const ext = extMatch ? extMatch[0].toLowerCase() : '';
    if (BINARY_EXTENSIONS.has(ext)) continue;
    const content = readFileSync(join(releaseDir, relPath), 'utf8');
    issues.push(...scanTextContent(`releases/current/${relPath}`, content));
  }

  const training = getTrainingCatalog();
  const expected = new Map(training.files.map(f => ['data/' + f.path, Buffer.from(f.bytes)]));
  for (const release of training.releases) {
    expected.set(`data/v2/datasets/${release.entry.slug}/${release.entry.version}/croissant.json`,
      Buffer.from(JSON.stringify(trainingCroissant(release), null, 2) + '\n'));
  }
  for (const [path, bytes] of expected) {
    if (!path.endsWith('.sig')) issues.push(...scanTextContent(path, bytes.toString('utf8')));
  }
  if (distDir) {
    const dataFiles = new Set<string>();
    for (const relPath of walkAllFiles(distDir)) {
      scannedFiles++;
      if (relPath.startsWith('data/') && !relPath.endsWith('/index.html') && relPath !== 'data/index.json') dataFiles.add('/' + relPath);
      if (relPath.startsWith('data/v2/')) {
        if (!expected.get(relPath)?.equals(readFileSync(join(distDir, relPath)))) {
          issues.push({ severity: 'error', rule: 'v2-unapproved', file: relPath, detail: 'Unexpected or altered v2 asset' });
        }
        expected.delete(relPath);
      }
      if (relPath.endsWith('.map')) {
        issues.push({ severity: 'error', rule: 'source-map-in-dist', file: `dist/${relPath}`, detail: 'Source maps must not be published in dist/' });
        continue;
      }
      const extMatch = relPath.match(/\.[a-z0-9]+$/i);
      const ext = extMatch ? extMatch[0].toLowerCase() : '';
      if (BINARY_EXTENSIONS.has(ext)) continue;
      const content = readFileSync(join(distDir, relPath), 'utf8');
      issues.push(...scanTextContent(`dist/${relPath}`, content));
      // The original v1 demo catalog includes provenance text about fixtures.
      if (/lab-(?:excel|tune|load|signing-key|total-run)|Lab\/Student-|release:import|training-ready|replace with production release|正式训练前请替换|["'](?:status|review_status)["']\s*:\s*["']candidate["']/i.test(content)
        || (ext === '.html' && /演示夹具|Demo Fixture Mode/i.test(content))) {
        issues.push({ severity: 'error', rule: 'internal-content', file: relPath, detail: 'Test, candidate or maintainer-only content' });
      }
    }
    for (const path of expected.keys()) issues.push({ severity: 'error', rule: 'v2-missing', file: path, detail: 'Missing v2 asset' });
    const index = join(distDir, 'data/index.json');
    if (!existsSync(index)) issues.push({ severity: 'error', rule: 'index-missing', file: 'data/index.json', detail: 'Build output required' });
    else {
      for (const file of JSON.parse(readFileSync(index, 'utf8')).files) {
        const raw = dataFiles.delete(file.path) ? readFileSync(join(distDir, file.path)) : null;
        if (!raw || raw.length !== file.bytes || createHash('sha256').update(raw).digest('hex') !== file.sha256) {
          issues.push({ severity: 'error', rule: 'invalid-index-entry', file: file.path, detail: 'Missing, duplicate or corrupt asset' });
        }
      }
      for (const path of dataFiles) issues.push({ severity: 'error', rule: 'unindexed-asset', file: path, detail: 'File absent from data/index.json' });
    }
  }

  return { issues, scannedFiles };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const dirArg = args.find(arg => !arg.startsWith('--'));
  const targetReleaseDir = dirArg ? resolve(dirArg) : DEFAULT_RELEASE_DIR;
  const distDir = args.includes('--include-dist') ? resolve(import.meta.dirname, '../dist') : undefined;

  const { issues, scannedFiles } = scanReleaseDirectory(targetReleaseDir, distDir);
  const errors = issues.filter(item => item.severity === 'error');
  const warnings = issues.filter(item => item.severity === 'warning');

  for (const warn of warnings) {
    console.warn(`[WARN] ${warn.rule} (${warn.file}): ${warn.detail}`);
  }
  for (const err of errors) {
    console.error(`[ERROR] ${err.rule} (${err.file}): ${err.detail}`);
  }

  console.log(`Scanned ${scannedFiles} files in ${targetReleaseDir}: ${errors.length} error(s), ${warnings.length} warning(s).`);
  if (errors.length > 0) {
    process.exitCode = 1;
  }
}
