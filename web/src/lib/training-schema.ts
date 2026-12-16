import { z } from 'zod';
import { SHA256_REGEX } from './release-schema';

const id = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}$/);
const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(100);
const version = z.string().regex(/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/).max(48);
const sha = z.string().regex(SHA256_REGEX);
const path = z.string().regex(/^[a-zA-Z0-9_][\w.-]*(?:\/[a-zA-Z0-9_][\w.-]*)*$/).max(250);
const text = z.string().min(1).max(2000).regex(/\S/);
const bilingual = z.strictObject({ en: text, zh: text });
const timestamp = z.iso.datetime();
const count = z.int().nonnegative();
const https = z.url({ protocol: /^https$/ });
const scope = { slug, version };
const identity = { ...scope, published_at: timestamp, data_mode: z.literal('production'),
  view: z.enum(['skill_distilled', 'skill_required']), requires_original_skill: z.boolean(),
  license: text.regex(/^[^\r\n<>]+$/), allowed_uses: z.strictObject({ training: z.boolean(), evaluation: z.boolean(),
    commercial: z.boolean(), redistribution: z.boolean() }) };
const capability = z.strictObject({ capability_id: slug, name: bilingual });
const card = { title: bilingual, capabilities: z.array(capability).min(1),
  task_types: z.array(id).min(1), languages: z.array(id).min(1) };
export const TrainingCardSchema = z.strictObject({ ...card, description: bilingual, task: bilingual, limitations: bilingual });
const archive = z.strictObject({ url: https, bytes: z.int().positive(), sha256: sha });
const withdrawn = { ...scope, status: z.literal('withdrawn'), withdrawn_at: timestamp,
  reason: bilingual, replacement_url: https.optional() };
const approval = { review_status: z.literal('approved'), review_ref: id, public_scope: z.literal('public') };
export const TrainingRegistrySchema = z.strictObject({
  schema_version: z.literal(2), generated_at: timestamp,
  datasets: z.array(z.union([
    z.strictObject({ ...scope, ...approval, status: z.enum(['published', 'superseded']), manifest_sha256: sha,
      distribution_authorized: z.literal(true), valid_until: timestamp, archive: archive.optional() }),
    z.strictObject({ ...withdrawn, ...approval }),
  ])),
});
export const TrustSchema = z.strictObject({
  keys: z.array(z.strictObject({ id, public_key: text, valid_from: timestamp, valid_until: timestamp,
    revoked: z.boolean() })),
  origins: z.array(https),
});
const level = z.enum(['load_verified', 'train_verified', 'transfer_verified']);
export type EvidenceLevel = z.infer<typeof level>;
const model = { profile_id: slug, base_model: path, revision: id, method: id };
const summary = z.strictObject({ ...model, evidence_level: level, canTrain: z.boolean(), canRecommend: z.boolean() });
const entry = z.strictObject({
  ...identity, ...card, status: z.enum(['published', 'superseded']), valid_until: timestamp,
  review_status: z.literal('approved'), distribution_authorized: z.literal(true),
  profile_ids: z.array(slug).min(1), profiles_summary: z.array(summary).min(1), default_profile_id: slug,
  evidence_level: level, manifest_url: https, manifest_sha256: sha, page_url: https, archive: archive.optional(),
});
const catalogEntry = z.union([entry, z.strictObject({ ...withdrawn, page_url: https })]);
export type TrainingEntry = z.infer<typeof entry>;
export type CatalogEntry = z.infer<typeof catalogEntry>;
export const TrainingCatalogSchema = z.strictObject({
  schema_version: z.literal(2), generated_at: timestamp, datasets: z.array(catalogEntry),
});
const file = archive.extend({
  path, role: id, media_type: z.string().regex(/^[\w.+-]+\/[\w.+-]+$/), authorized: z.literal(true),
});
const split = z.strictObject({ paths: z.array(path).min(1), unique_samples: count, template_count: count });
const profileRef = z.strictObject({ ...model, profile_path: path, recipe_path: path, report_path: path, evidence_level: level });
export const TrainingManifestSchema = z.strictObject({
  ...identity, schema_version: z.literal(2), required_tools: z.array(text), runtime_dependencies: z.array(text),
  grading_dependencies: z.array(text), dependency_licenses: z.array(text), license_summary: bilingual,
  splits: z.strictObject({ train: split, validation: split, preview: split, self_test: split }),
  profiles: z.array(profileRef).min(1), default_profile_id: slug, files: z.array(file).min(1),
  signing_key_id: id, signature_url: https, catalog_url: https, changelog: bilingual,
});
export type TrainingManifest = z.infer<typeof TrainingManifestSchema>;
export const ProfileConfigSchema = z.strictObject({
  ...model, tokenizer: text, chat_template: text, context_limit: z.int().positive(), tool_protocol: text,
  hardware: text, environment: text, dependencies: z.array(text), output_path: path,
  cost_usd: z.number().nonnegative().nullable(), vram_gb: z.number().positive().nullable(),
  duration_minutes: z.number().positive().nullable(), unknown_reason: bilingual.nullable(),
  commands: z.strictObject({ prepare: text, evaluate_base: text.nullable(), train: text.nullable(),
    reload_and_test: text.nullable() }),
});
export const RecipeSchema = z.strictObject({ method: id, parameters: z.record(id, z.union([text, z.number(), z.boolean()])) });
export const TrainingQualitySchema = z.strictObject({
  runs: count, passed: count, graded: count, rejected: count, eligible_train: count,
  supervised_tokens: z.record(slug, count.nullable()), natural_recoveries: count,
  synthetic_fraction: z.number().min(0).max(1), rejection_reasons: z.array(text),
  batches: z.array(id), missing: z.array(text), deduplication: bilingual,
});
export const TrainingReportSchema = z.strictObject({
  ...model, experiment_id: id, dataset_id: text, data_sha256: sha, profile_sha256: sha, recipe_sha256: sha,
  evaluation_scope: z.enum(['teacher', 'public_self_test', 'independent_holdout', 'none']),
  approved: z.literal(true), load_verified: z.literal(true), updated: z.boolean(), saved: z.boolean(),
  reloaded: z.boolean(), self_tested: z.boolean(), without_original_skill: z.boolean(),
  independent_replay: z.boolean(), conclusion: z.enum(['unmeasured', 'inconclusive', 'regression', 'transfer']),
  limitations: bilingual, metrics: z.strictObject({
    before_passed: count, after_passed: count, attempts: z.int().positive(), ungraded: count,
    before_rate: z.number().min(0).max(1), after_rate: z.number().min(0).max(1),
    aggregation: z.enum(['pooled', 'equal_template']), ci_pp: z.tuple([z.number(), z.number()]), threshold_pp: z.number(),
    seeds: z.array(count), templates: count, grader: text, budget: text, tools: z.array(text), task_scope: bilingual,
    regressions: z.array(text), stable: z.boolean(), regressions_checked: z.boolean(), regressions_passed: z.boolean(),
    isolated: z.boolean(), preregistered: z.boolean(), same_conditions: z.boolean(),
  }).nullable(),
});
export type TrainingProfile = z.infer<typeof profileRef> & {
  config: z.infer<typeof ProfileConfigSchema>;
  recipe: z.infer<typeof RecipeSchema>;
  report: z.infer<typeof TrainingReportSchema>;
  canTrain: boolean;
  canRecommend: boolean;
};

const call = z.strictObject({ id, type: z.literal('function'),
  function: z.strictObject({ name: id, arguments: z.record(z.string(), z.json()) }) });
const message = z.strictObject({
  role: z.enum(['user', 'assistant', 'system', 'tool']),
  content: z.string().optional(), tool_calls: z.array(call).min(1).optional(), tool_call_id: id.optional(),
});
export const TrainingSampleSchema = z.strictObject({
  sample_id: id, trace_id: id, task_id: id, template_id: id,
  split: z.enum(['train', 'validation']), view: identity.view,
  skill_type: id, fixture: z.boolean(), messages: z.array(message).min(1),
  tools: z.array(z.strictObject({ type: z.literal('function'),
    function: z.strictObject({ name: id, parameters: z.record(z.string(), z.json()), description: text.optional() }) })),
});
export const SupervisionSchema = z.strictObject({
  sample_id: id, target_message_indices: z.array(count), target_call_ids: z.array(id),
  excluded_calls: z.array(z.strictObject({ call_id: id, reason: text })), terminal_supervised: z.boolean(),
});
export const LineageSchema = z.strictObject({
  sample_id: id, trace_id: id, source_id: slug.nullable(), skill_id: slug.nullable(),
  trace_url: https.nullable(), verification_id: id, transformation_version: id,
  independent_replay: z.boolean(), truncated: z.boolean(),
});
export const VerificationSchema = z.strictObject({
  verification_id: id, summary: bilingual, originals_public: z.boolean(), approved: z.literal(true),
});
export const SelfTestSchema = z.strictObject({
  task_id: id, template_id: id, input: path, grader: path, prompt: text.optional(),
});
export type TrainingExample = {
  sample: z.infer<typeof TrainingSampleSchema>;
  labels: z.infer<typeof SupervisionSchema>;
  lineage: z.infer<typeof LineageSchema>;
  verification: z.infer<typeof VerificationSchema>;
};
export type TrainingRelease = {
  entry: TrainingEntry;
  workbooks?: ReturnType<typeof import('./workbook-cases').workbookCases>;
  manifest: TrainingManifest;
  profiles: TrainingProfile[];
  quality: z.infer<typeof TrainingQualitySchema>;
  examples: TrainingExample[];
  relations: { source_id: string | null; skill_id: string | null; trace_id: string | null }[];
  card: z.infer<typeof TrainingCardSchema>;
};

export const trainingSchemas = {
  registry: TrainingRegistrySchema, trust: TrustSchema, catalog: TrainingCatalogSchema,
  manifest: TrainingManifestSchema, card: TrainingCardSchema, profile: ProfileConfigSchema,
  recipe: RecipeSchema, quality: TrainingQualitySchema, evaluation: TrainingReportSchema,
  sample: TrainingSampleSchema.extend({ fixture: z.literal(false) }), supervision: SupervisionSchema,
  lineage: LineageSchema, verification: VerificationSchema, self_test: SelfTestSchema,
};
