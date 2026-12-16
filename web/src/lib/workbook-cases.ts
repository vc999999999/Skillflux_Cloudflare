import { z } from 'zod';
import { parsePublic, requireValid } from './training-validation';
import type { TrainingManifest } from './training-schema';

// Localized labels for the reviewed tasks. Never infer a result from a filename or a model profile.
const titles: Record<string, [string, string]> = {
  'gross-margin': ['Gross margin with zero revenue', '零收入时的毛利率'],
  'late-total': ['Overdue receivables', '逾期应收款汇总'],
  'largest-bid': ['Highest bid', '最高出价'],
  'pack-round': ['Boxes needed', '装箱数量向上取整'],
  'active-orders': ['Orders matching two conditions', '多条件订单计数'],
  'plan-variance': ['Budget variance', '预算差额'],
  'discounted-cost': ['Discounted cost', '折后成本'],
  'rolling-average': ['Three-day moving average', '三日移动平均'],
  'commissions': ['Sales commissions', '销售提成'],
  'cap-refund': ['Refund cap', '退款上限'],
  'missing-shifts': ['Unfilled shifts', '空缺班次'],
  'overdue-threshold': ['Days past due', '超期笔数'],
  'stock-carry': ['Daily stock and minimum balance', '逐日库存与最低结余'],
  'catalog-quote': ['Lookup in a reordered price list', '乱序价目表查价'],
  'meter-bands': ['Tiered billing', '分段计费'],
  'overnight-shifts': ['Hours worked across midnight', '跨午夜工时'],
  'first-paid': ['Unique paid attendees', '已付款人数去重'],
  'rank-with-ties': ['Competition ranking with ties', '并列排名'],
  'warehouse-period': ['Warehouse flows by period', '指定月份的仓库进出量'],
  'night-overlap': ['Nights within the billing period', '结算期内的住宿晚数'],
  'allocation-rounding': ['Cost sharing to the cent', '费用分摊与尾差'],
  'consecutive-readings': ['Consecutive sensor readings', '连续达标读数'],
  'first-goal-day': ['First day to reach a target', '首次达标日期'],
  'pack-label-parse': ['Quantity from a packing label', '提取装箱标签件数'],
  'single-trim': ['Drop one high and one low score', '各去掉一个最高分和最低分'],
  'sensor-scale': ['Sensor calibration', '传感器校准'],
};

const detail = z.object({
  sample_id: z.string(), checks: z.record(z.string(), z.boolean()), replay_checks: z.record(z.string(), z.boolean()),
  post_collection_check: z.object({ expected: z.record(z.string(), z.number()), passed: z.boolean() }),
});
const sources = z.object({
  teacher: z.object({ provider: z.literal('OpenAI'), expected_model: z.literal('gpt-6.3-astra'), reported_model: z.literal('gpt-6.3-astra') }),
  origin: z.object({ url: z.string().regex(/^https:\/\/github\.com\/anthropics\/skills\/tree\/[a-f0-9]{40}\/skills\/xlsx$/), license: z.literal('Apache-2.0') }),
  attribution: z.string(), license_url: z.literal('https://creativecommons.org/licenses/by/4.0/'),
  provider_terms_url: z.literal('https://openai.com/policies/services-agreement/'),
});
const sample = z.object({
  sample_id: z.string(), template_id: z.string(), split: z.enum(['train', 'validation']),
  messages: z.array(z.object({ role: z.string(), content: z.string().optional(), tool_calls: z.array(z.unknown()).optional() })),
});

/** This edition's extra reports are signed assets, separate from the v2 model evaluation. */
export function workbookCases(manifest: TrainingManifest, local: Map<string, Buffer>) {
  if (manifest.slug !== 'xlsx-live-formulas' || manifest.version !== '0.1.0') return;
  const source = parsePublic(sources, local.get('evidence/sources.json')?.toString() ?? '', 'evidence/sources.json');
  const lines = <T>(path: string, schema: z.ZodType<T>) => {
    const content = local.get(path);
    requireValid(content, path + ': missing workbook evidence');
    return content.toString().trim().split(/\r?\n/).map(line => parsePublic(schema, line, path));
  };
  const reports = new Map(lines('evidence/detail.jsonl', detail).map(row => [row.sample_id, row]));
  const { train, validation } = manifest.splits;
  let calls = 0, checks = 0, extra = 0, replays = 0;
  const cases = [...train.paths, ...validation.paths].flatMap(path => lines(path, sample)).map(row => {
    const file = manifest.files.find(f => f.path === 'cases/' + row.sample_id + '.zip');
    const report = reports.get(row.sample_id);
    const title = titles[row.template_id];
    requireValid(file && report && title, row.sample_id + ': incomplete workbook case');
    const values = Object.entries(report.checks).filter(([key]) => key.startsWith('calc-'));
    requireValid(values.length && values.every(([, ok]) => ok) && report.post_collection_check.passed,
      row.sample_id + ': workbook verification failed');
    checks += values.length;
    extra += Object.keys(report.post_collection_check.expected).length;
    if (Object.keys(report.checks).every(key => report.replay_checks[key])) replays++;
    for (const message of row.messages) calls += message.tool_calls?.length ?? 0;
    const prompt = row.messages.find(message => message.role === 'user')?.content;
    requireValid(prompt, row.sample_id + ': missing workbook task');
    return { file, id: row.sample_id, split: row.split, lang: /\p{Script=Han}/u.test(prompt) ? 'zh' : 'en',
      title: { en: title[0], zh: title[1] } };
  });
  const zh = cases.filter(c => c.lang === 'zh').length;
  return { cases, calls, checks, extra, replays, zh, en: cases.length - zh, source, generator: 'OpenAI GPT-6.3 Astra' };
}
