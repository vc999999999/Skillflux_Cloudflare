import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateCatalog } from '../src/lib/content';
import { DEFAULT_RELEASE_DIR, loadReleaseBundle, validateReleaseBundle } from '../src/lib/releases';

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

const TEXT_EXTENSIONS = new Set(['.json', '.jsonl', '.md', '.txt', '.xml', '.csv', '.html', '.js', '.mjs', '.css']);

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

  for (const { rule, regex } of SECRET_PATTERNS) {
    regex.lastIndex = 0;
    const match = regex.exec(text);
    if (match) {
      issues.push({ severity: 'error', rule, file, detail: `Potential secret detected (${match[0].slice(0, 12)}...)` });
    }
  }

  for (const { rule, regex } of LOCAL_PATH_PATTERNS) {
    regex.lastIndex = 0;
    const match = regex.exec(text);
    if (match) {
      issues.push({ severity: 'error', rule, file, detail: `Local filesystem path leaked: ${match[0]}` });
    }
  }

  EMAIL_REGEX.lastIndex = 0;
  for (const match of text.matchAll(EMAIL_REGEX)) {
    const email = match[0].toLowerCase();
    const domain = email.split('@')[1] ?? '';
    if (!ALLOWED_EMAIL_DOMAINS.has(domain)) {
      issues.push({ severity: 'error', rule: 'email-leak', file, detail: `Non-public email address detected: ${email}` });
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
      detail: 'Release is marked data_mode="demo" (fixture data active; replace via release:import before production launch).',
    });
  }

  for (const relPath of walkAllFiles(releaseDir)) {
    scannedFiles++;
    const extMatch = relPath.match(/\.[a-z0-9]+$/i);
    const ext = extMatch ? extMatch[0].toLowerCase() : '';
    if (!TEXT_EXTENSIONS.has(ext)) continue;
    const content = readFileSync(join(releaseDir, relPath), 'utf8');
    issues.push(...scanTextContent(`releases/current/${relPath}`, content));
  }

  if (distDir && existsSync(distDir)) {
    for (const relPath of walkAllFiles(distDir)) {
      if (relPath.endsWith('.map')) {
        issues.push({ severity: 'error', rule: 'source-map-in-dist', file: `dist/${relPath}`, detail: 'Source maps must not be published in dist/' });
        continue;
      }
      const extMatch = relPath.match(/\.[a-z0-9]+$/i);
      const ext = extMatch ? extMatch[0].toLowerCase() : '';
      if (!TEXT_EXTENSIONS.has(ext)) continue;
      scannedFiles++;
      const content = readFileSync(join(distDir, relPath), 'utf8');
      issues.push(...scanTextContent(`dist/${relPath}`, content));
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
