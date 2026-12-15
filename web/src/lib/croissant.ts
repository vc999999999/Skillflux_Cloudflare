import type { TrainingRelease } from './training-schema';
import { SITE } from '../config';
import { absoluteUrl } from './content';
import type { DatasetVersion, ReleaseMode } from './release-schema';

const context = {
  '@language': 'en',
  '@vocab': 'https://schema.org/',
  citeAs: 'cr:citeAs',
  column: 'cr:column',
  conformsTo: 'dct:conformsTo',
  cr: 'http://mlcommons.org/croissant/',
  data: {
    '@id': 'cr:data',
    '@type': '@json',
  },
  dataType: {
    '@id': 'cr:dataType',
    '@type': '@vocab',
  },
  dct: 'http://purl.org/dc/terms/',
  examples: {
    '@id': 'cr:examples',
    '@type': '@json',
  },
  extract: 'cr:extract',
  field: 'cr:field',
  fileObject: 'cr:fileObject',
  fileSet: 'cr:fileSet',
  format: 'cr:format',
  includes: 'cr:includes',
  isLiveDataset: 'cr:isLiveDataset',
  jsonPath: 'cr:jsonPath',
  key: 'cr:key',
  md5: 'cr:md5',
  parentField: 'cr:parentField',
  path: 'cr:path',
  recordSet: 'cr:recordSet',
  references: 'cr:references',
  regex: 'cr:regex',
  repeated: 'cr:repeated',
  replace: 'cr:replace',
  sc: 'https://schema.org/',
  separator: 'cr:separator',
  source: 'cr:source',
  subField: 'cr:subField',
  transform: 'cr:transform',
};

/**
 * Generates an MLCommons Croissant 1.0 JSON-LD document for a dataset version.
 * Specification: https://mlcommons.org/croissant/1.0
 */
export function buildCroissantMetadata(
  dataset: DatasetVersion,
  dataMode: ReleaseMode
): Record<string, unknown> {
  const versionPath = `/datasets/${dataset.slug}/${dataset.version}/`;
  const croissantUrl = absoluteUrl(`/data/v1/datasets/${dataset.slug}/${dataset.version}/croissant.json`);
  const authorizedFiles = dataset.status === 'withdrawn'
    ? []
    : dataset.files.filter(file => file.authorized !== false);

  const fileObjects = authorizedFiles.map((file, index) => {
    const id = `${dataset.slug}-${dataset.version}-file-${index + 1}`;
    return {
      '@type': 'cr:FileObject',
      '@id': id,
      name: file.path.split('/').pop() ?? `samples-${index + 1}.jsonl`,
      contentUrl: absoluteUrl(file.url),
      encodingFormat: file.format === 'parquet'
        ? 'application/vnd.apache.parquet'
        : file.format === 'jsonl.gz'
          ? 'application/gzip'
          : 'application/jsonl',
      contentSize: `${file.bytes} B`,
      sha256: file.sha256,
    };
  });

  const primaryFileId = fileObjects[0]?.['@id'] ?? `${dataset.slug}-${dataset.version}-file-1`;

  return {
    '@context': context,
    '@type': 'sc:Dataset',
    '@id': croissantUrl,
    conformsTo: 'http://mlcommons.org/croissant/1.0',
    name: `${dataset.title}${dataMode === 'demo' ? ' [FORMAT DEMO]' : ''}`,
    description: dataMode === 'demo' ? 'Synthetic format example only. No student performance evidence.' : dataset.description,
    url: absoluteUrl(versionPath),
    version: dataset.version,
    license: dataset.license,
    datePublished: dataset.published_at,
    isAccessibleForFree: true,
    isLiveDataset: false,
    creator: {
      '@type': 'sc:Organization',
      name: SITE.name,
      url: SITE.url,
    },
    publisher: {
      '@type': 'sc:Organization',
      name: SITE.name,
      url: SITE.url,
    },
    citeAs: `@dataset{skillflux_${dataset.slug.replaceAll('-', '_')}_${dataset.version.replaceAll('.', '_')}, author = {SkillFlux}, title = {${dataset.title}}, year = {${dataset.published_at.slice(0, 4)}}, version = {${dataset.version}}, url = {${absoluteUrl(versionPath)}}}`,
    keywords: ['agent skills', 'skill execution traces', dataset.purpose, dataMode],
    distribution: fileObjects,
    recordSet: authorizedFiles.length > 0 ? [
      {
        '@type': 'cr:RecordSet',
        '@id': `${dataset.slug}-${dataset.version}-samples`,
        name: 'samples',
        description: `JSONL sample records (${dataset.sample_count} samples) with sample_id to trace_id lineage.`,
        key: { '@id': `${dataset.slug}-${dataset.version}-samples/sample_id` },
        field: [
          {
            '@type': 'cr:Field',
            '@id': `${dataset.slug}-${dataset.version}-samples/sample_id`,
            name: 'sample_id',
            description: 'Unique training/evaluation sample identifier.',
            dataType: 'sc:Text',
            source: { fileObject: { '@id': primaryFileId }, extract: { jsonPath: '$.sample_id' } },
          },
          {
            '@type': 'cr:Field',
            '@id': `${dataset.slug}-${dataset.version}-samples/trace_id`,
            name: 'trace_id',
            description: 'Source execution trace identifier linking back to /traces/<trace_id>/.',
            dataType: 'sc:Text',
            source: { fileObject: { '@id': primaryFileId }, extract: { jsonPath: '$.trace_id' } },
          },
          {
            '@type': 'cr:Field',
            '@id': `${dataset.slug}-${dataset.version}-samples/task`,
            name: 'task',
            description: 'Task metadata object (id, version, title, category, synthetic).',
            dataType: 'sc:Text',
            source: { fileObject: { '@id': primaryFileId }, extract: { jsonPath: '$.task' } },
          },
          {
            '@type': 'cr:Field',
            '@id': `${dataset.slug}-${dataset.version}-samples/skill`,
            name: 'skill',
            description: 'Skill metadata object (id, revision, usage).',
            dataType: 'sc:Text',
            source: { fileObject: { '@id': primaryFileId }, extract: { jsonPath: '$.skill' } },
          },
          {
            '@type': 'cr:Field',
            '@id': `${dataset.slug}-${dataset.version}-samples/arm`,
            name: 'arm',
            description: 'Experimental arm: with, without, or unknown.',
            dataType: 'sc:Text',
            source: { fileObject: { '@id': primaryFileId }, extract: { jsonPath: '$.arm' } },
          },
          {
            '@type': 'cr:Field',
            '@id': `${dataset.slug}-${dataset.version}-samples/execution`,
            name: 'execution',
            description: 'Execution outcome: completed, timeout, aborted, infra_error, invalid, or unknown.',
            dataType: 'sc:Text',
            source: { fileObject: { '@id': primaryFileId }, extract: { jsonPath: '$.execution' } },
          },
          {
            '@type': 'cr:Field',
            '@id': `${dataset.slug}-${dataset.version}-samples/verdict`,
            name: 'verification.verdict',
            description: 'Independent grader verdict: pass, fail, or ungraded.',
            dataType: 'sc:Text',
            source: { fileObject: { '@id': primaryFileId }, extract: { jsonPath: '$.verification.verdict' } },
          },
          {
            '@type': 'cr:Field',
            '@id': `${dataset.slug}-${dataset.version}-samples/trajectory_summary`,
            name: 'trajectory_summary',
            description: 'Human- and machine-readable summary of actions, tool calls, and verification outcome.',
            dataType: 'sc:Text',
            source: { fileObject: { '@id': primaryFileId }, extract: { jsonPath: '$.trajectory_summary' } },
          },
        ],
      },
    ] : [],
  };
}

export function trainingCroissant({ entry, manifest, card }: TrainingRelease) {
  const files = manifest.files.map((file, index) => ({
    '@type': 'cr:FileObject', '@id': `file-${index + 1}`,
    name: file.path, contentUrl: file.url, encodingFormat: file.media_type,
    contentSize: `${file.bytes} B`, sha256: file.sha256,
  }));
  return {
    '@context': context, '@type': 'sc:Dataset',
    '@id': new URL('croissant.json', entry.manifest_url).href,
    conformsTo: 'http://mlcommons.org/croissant/1.0',
    name: entry.title.en, description: card.description.en, url: entry.page_url,
    version: entry.version, datePublished: entry.published_at, license: entry.license,
    isLiveDataset: false, publisher: { '@type': 'sc:Organization', name: SITE.name, url: SITE.url },
    distribution: files,
    recordSet: manifest.splits.train.paths.map((path, index) => {
      const file = files.find(item => item.name === path)!;
      const name = `train-${index + 1}`;
      return {
        '@type': 'cr:RecordSet', '@id': name, name,
        description: 'Approved student training records with sample and trace identifiers.',
        key: { '@id': `${name}/sample_id` },
        field: ['sample_id', 'trace_id', 'task_id', 'template_id', 'split', 'view', 'skill_type'].map(field => ({
          '@type': 'cr:Field', '@id': `${name}/${field}`, name: field, dataType: 'sc:Text',
          source: { fileObject: { '@id': file['@id'] }, extract: { jsonPath: `$.${field}` } },
        })),
      };
    }),
  };
}
