import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';

// Do not include raw input, user-controlled keys or parser messages in build logs.
export function requireValid(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

export function checkPublicText(value: string, label: string) {
  const secret = /\b(?:sk-|gh[pousr]_|github_pat_|AKIA|xox[baprs]-|Bearer\s+)[A-Za-z0-9._-]{12,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:api[_-]?key|password|secret|access[_-]?token)\s*["']?\s*[:=]\s*["']?[^\s,]{5}/i;
  const restricted = /(?:^|[\s"'=:])\/(?:Users|home|private|root|tmp|var\/folders)\/|[A-Z]:\\+Users\\+|(?:private[_-]?holdout|hidden[_-]?(?:task|test|answer)|restricted[_-]?skill|original[_-]?skill[_-]?body)|\b(?:file:\/\/|localhost|127\.0\.0\.1|169\.254\.)/i;
  requireValid(!secret.test(value) && !restricted.test(value), label + ': restricted or sensitive content');
}

/** Secondary check alongside the publisher's mandatory clean-room replay attestation. */
export function checkIndependentInput(value: unknown, label: string) {
  requireValid(!/\b(?:SKILL\.md|scripts[\\/]+recalc\.py)\b/i.test(JSON.stringify(value)), label + ': original Skill dependency');
}

export function read(dir: string, path: string, maxBytes = 24 * 1024 * 1024): Buffer {
  let file = dir;
  try {
    for (const part of path.split('/')) {
      file = join(file, part);
      if (lstatSync(file).isSymbolicLink()) throw new Error();
    }
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.size > maxBytes) throw new Error();
    return readFileSync(file);
  } catch {
    throw new Error(path + ': missing, oversized or unsafe file');
  }
}

export function parsePublic<T>(type: z.ZodType<T>, raw: string, path: string): T {
  checkPublicText(raw, path);
  let value: unknown;
  try {
    value = path.endsWith('.yaml') ? parseYaml(raw, { maxAliasCount: 0, logLevel: 'silent' }) : JSON.parse(raw);
  } catch {
    throw new Error(path + ': invalid syntax');
  }
  checkPublicText(JSON.stringify(value), path);
  const result = type.safeParse(value);
  if (result.success) return result.data;
  const first = result.error.issues[0]!;
  const problem = first.code === 'invalid_union' ? first.errors.flat().at(0) ?? first : first;
  const field = [...first.path, ...(first === problem ? [] : problem.path)].map(x =>
    /^[A-Za-z0-9_]+$/.test(String(x)) ? x : '?').join('.');
  throw new Error(path + ': ' + field + ' ' + problem.code);
}

export function checkUnique(keys: string[], label: string) {
  requireValid(new Set(keys).size === keys.length, 'duplicate ' + label);
}
