// Published methodology versions. A version's text never changes after
// publication; a change in method is a new version, and results always link
// to the version they were produced under.
export interface MethodologyVersion { version: string; publishedAt: string; status: 'current' | 'superseded'; changes: { en: string; zh: string } }

export const METHODOLOGY_VERSIONS: MethodologyVersion[] = [
  { version: '2', publishedAt: '2026-12-15', status: 'current', changes: { en: 'Skill distillation, supervision, replication and independent transfer tests.', zh: '技能内化、监督标签、训练复现与独立迁移评测。' } },
  { version: '1', publishedAt: '2026-10-29', status: 'superseded', changes: { en: 'Static checks, teacher benchmarks and execution traces.', zh: '静态体检、教师对照与运行轨迹。' } },
];

export const CURRENT_METHODOLOGY = METHODOLOGY_VERSIONS.find(item => item.status === 'current')!;
