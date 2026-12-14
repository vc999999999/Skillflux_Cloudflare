import { z } from 'zod';

export const ISO_UTC_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
export const SHA256_REGEX = /^[0-9a-f]{64}$/;

export const ReleaseModeSchema = z.enum(['demo', 'production']);
export type ReleaseMode = z.infer<typeof ReleaseModeSchema>;

export const ReleaseReviewStatusSchema = z.enum(['approved', 'draft', 'withdrawn']);
export type ReleaseReviewStatus = z.infer<typeof ReleaseReviewStatusSchema>;

export const ReleaseFileEntrySchema = z.object({
  path: z.string().min(1),
  bytes: z.number().int().nonnegative(),
  sha256: z.string().regex(SHA256_REGEX, 'sha256 must be 64 lowercase hex chars'),
  authorized: z.boolean().default(true),
});
export type ReleaseFileEntry = z.infer<typeof ReleaseFileEntrySchema>;

export const ReleaseManifestSchema = z.object({
  schema_version: z.literal(1),
  release_id: z.string().min(1),
  data_mode: ReleaseModeSchema,
  published_at: z.string().regex(ISO_UTC_REGEX, 'published_at must be ISO 8601 UTC'),
  review_status: ReleaseReviewStatusSchema,
  methodology_version: z.string().default('1'),
  notes: z.string().optional(),
  notes_zh: z.string().optional(),
  files: z.array(ReleaseFileEntrySchema),
});
export type ReleaseManifest = z.infer<typeof ReleaseManifestSchema>;

export const ArmSchema = z.enum(['with', 'without', 'unknown']);
export type Arm = z.infer<typeof ArmSchema>;

export const SkillUsageSchema = z.enum(['available', 'read', 'injected', 'absent', 'unknown']);
export type SkillUsage = z.infer<typeof SkillUsageSchema>;

export const ExecutionStatusSchema = z.enum(['completed', 'timeout', 'aborted', 'infra_error', 'invalid', 'unknown']);
export type ExecutionStatus = z.infer<typeof ExecutionStatusSchema>;

export const VerificationVerdictSchema = z.enum(['pass', 'fail', 'ungraded']);
export type VerificationVerdict = z.infer<typeof VerificationVerdictSchema>;

export const CoverageLevelSchema = z.enum(['complete', 'partial', 'summary', 'unknown']);
export type CoverageLevel = z.infer<typeof CoverageLevelSchema>;

export const VerificationCheckSchema = z.object({
  name: z.string().min(1),
  passed: z.boolean(),
  expected: z.string().nullable().optional(),
  actual: z.string().nullable().optional(),
  reason: z.string().nullable().optional(),
});
export type VerificationCheck = z.infer<typeof VerificationCheckSchema>;

export const TraceRecordSchema = z.object({
  schema_version: z.literal(1),
  trace_id: z.string().regex(/^[a-zA-Z0-9._-]+$/, 'trace_id must contain only URL-safe characters'),
  batch_id: z.string().min(1),
  source_id: z.string().min(1).nullable(),
  task: z.object({
    id: z.string().min(1),
    version: z.string().min(1),
    title: z.string().min(1),
    title_zh: z.string().optional(),
    category: z.string().min(1),
    synthetic: z.boolean(),
    description: z.string().optional(),
    description_zh: z.string().optional(),
    constraints: z.array(z.string()).optional(),
    input_summary: z.string().optional(),
    input_summary_zh: z.string().optional(),
    restricted_fields: z.array(z.string()).optional(),
  }),
  skill: z.object({
    id: z.string().min(1),
    revision: z.string().nullable(),
    usage: SkillUsageSchema,
    label: z.string().optional(),
  }),
  arm: ArmSchema,
  agent: z.object({
    name: z.string().min(1),
    version: z.string().nullable(),
  }),
  model: z.object({
    name: z.string().min(1),
    version: z.string().nullable(),
  }),
  execution: ExecutionStatusSchema,
  verification: z.object({
    verdict: VerificationVerdictSchema,
    grader: z.string().nullable(),
    checks: z.array(VerificationCheckSchema),
  }),
  coverage: z.object({
    level: CoverageLevelSchema,
    missing: z.array(z.string()),
    redacted: z.array(z.string()),
    truncated: z.array(z.string()).optional(),
    raw_authorized: z.boolean().optional(),
  }),
  duration_ms: z.number().int().nonnegative().nullable(),
  tokens_total: z.number().int().nonnegative().nullable(),
  cost_usd: z.number().nonnegative().nullable(),
  started_at: z.string().regex(ISO_UTC_REGEX).nullable(),
  published_at: z.string().regex(ISO_UTC_REGEX),
  has_recovery: z.boolean().optional(),
  summary_note: z.string().optional(),
  summary_note_zh: z.string().optional(),
});
export type TraceRecord = z.infer<typeof TraceRecordSchema>;

export const EventVisibilitySchema = z.enum(['model_visible', 'raw_only', 'public', 'redacted', 'unknown']);
export type EventVisibility = z.infer<typeof EventVisibilitySchema>;

export const TraceEventSchema = z.object({
  trace_id: z.string().min(1),
  seq: z.number().int().positive(),
  source_seq: z.number().int().nonnegative().nullable().optional(),
  timestamp: z.string().regex(ISO_UTC_REGEX).nullable().optional(),
  turn_id: z.string().nullable().optional(),
  type: z.enum(['prompt', 'thought', 'tool_call', 'tool_result', 'assistant_message', 'verification', 'error', 'system']),
  call_id: z.string().nullable().optional(),
  parent_call_id: z.string().nullable().optional(),
  tool_name: z.string().nullable().optional(),
  visibility: EventVisibilitySchema.default('public'),
  truncated: z.boolean().optional(),
  truncation_note: z.string().nullable().optional(),
  raw_authorized: z.boolean().optional(),
  raw_output: z.string().nullable().optional(),
  model_visible_output: z.string().nullable().optional(),
  payload: z.record(z.string(), z.unknown()),
});
export type TraceEvent = z.infer<typeof TraceEventSchema>;

export const DatasetPurposeSchema = z.enum(['tool_use', 'error_recovery', 'success_exemplars', 'paired_comparison']);
export type DatasetPurpose = z.infer<typeof DatasetPurposeSchema>;

export const DatasetAllowedUseSchema = z.object({
  use: z.string().min(1),
  allowed: z.boolean(),
  note: z.string().optional(),
  note_zh: z.string().optional(),
});
export type DatasetAllowedUse = z.infer<typeof DatasetAllowedUseSchema>;

export const DatasetFileSchema = z.object({
  url: z.string().min(1),
  path: z.string().min(1),
  format: z.enum(['jsonl', 'jsonl.gz', 'parquet']),
  bytes: z.number().int().nonnegative(),
  sha256: z.string().regex(SHA256_REGEX),
  authorized: z.boolean().default(true),
});
export type DatasetFileEntry = z.infer<typeof DatasetFileSchema>;

export const DatasetVersionSchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]+$/),
  version: z.string().regex(/^[a-zA-Z0-9._-]+$/),
  title: z.string().min(1),
  title_zh: z.string().optional(),
  purpose: DatasetPurposeSchema,
  description: z.string().min(1),
  description_zh: z.string().optional(),
  published_at: z.string().regex(ISO_UTC_REGEX),
  status: z.enum(['published', 'superseded', 'withdrawn']),
  withdrawn_reason: z.string().optional(),
  withdrawn_reason_zh: z.string().optional(),
  changelog: z.string().optional(),
  changelog_zh: z.string().optional(),
  license: z.string().min(1),
  license_name: z.string().optional(),
  allowed_uses: z.array(DatasetAllowedUseSchema),
  sample_count: z.number().int().nonnegative(),
  dedup_policy: z.string().min(1),
  dedup_policy_zh: z.string().optional(),
  filter_rules: z.string().min(1),
  filter_rules_zh: z.string().optional(),
  known_biases: z.array(z.string()),
  known_biases_zh: z.array(z.string()).optional(),
  intended_uses: z.array(z.string()),
  intended_uses_zh: z.array(z.string()).optional(),
  out_of_scope_uses: z.array(z.string()),
  out_of_scope_uses_zh: z.array(z.string()).optional(),
  temporal_coverage: z.object({ start: z.string(), end: z.string() }).optional(),
  files: z.array(DatasetFileSchema),
});
export type DatasetVersion = z.infer<typeof DatasetVersionSchema>;

export const DatasetsCatalogSchema = z.object({
  schema_version: z.literal(1),
  datasets: z.array(DatasetVersionSchema),
});
export type DatasetsCatalog = z.infer<typeof DatasetsCatalogSchema>;

export const MemberRowSchema = z.object({
  sample_id: z.string().min(1),
  trace_id: z.string().min(1),
  split: z.enum(['train', 'eval', 'dev']).optional(),
  task_id: z.string().optional(),
  note: z.string().optional(),
});
export type MemberRow = z.infer<typeof MemberRowSchema>;

export const SampleRowSchema = z.object({
  sample_id: z.string().min(1),
  trace_id: z.string().min(1),
  data_mode: ReleaseModeSchema,
  license: z.string().min(1),
  task: z.object({
    id: z.string().min(1),
    version: z.string().min(1),
    title: z.string().min(1),
    category: z.string().min(1),
    synthetic: z.boolean(),
  }),
  skill: z.object({
    id: z.string().min(1),
    revision: z.string().nullable(),
    usage: SkillUsageSchema,
  }),
  arm: ArmSchema,
  agent: z.object({ name: z.string().min(1), version: z.string().nullable() }),
  model: z.object({ name: z.string().min(1), version: z.string().nullable() }),
  execution: ExecutionStatusSchema,
  verification: z.object({
    verdict: VerificationVerdictSchema,
    grader: z.string().nullable(),
  }),
  trajectory_summary: z.string().min(1),
  messages: z.array(z.object({ role: z.string(), content: z.string() })).optional(),
});
export type SampleRow = z.infer<typeof SampleRowSchema>;
