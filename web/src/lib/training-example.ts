import type { TrainingExample } from './training-schema';

/** Keep message numbers from the signed row even if replies arrive out of order.
 * Ambiguous links must never turn a call or its feedback into a target. */
export function exampleSteps({ sample, labels }: Pick<TrainingExample, 'sample' | 'labels'>) {
  const { messages } = sample;
  const sameRow = labels.sample_id === sample.sample_id;
  const callIds = messages.flatMap(m => m.tool_calls?.map(call => call.id) ?? []);
  const steps = messages.map((message, index) => {
    const labeled = sameRow && message.role === 'assistant' && labels.target_message_indices.includes(index);
    const calls = (message.tool_calls ?? []).map(call => {
      const replies = messages.flatMap((m, i) => m.role === 'tool' && m.tool_call_id === call.id
        ? [{ index: i, content: m.content }] : []);
      const reply = callIds.filter(id => id === call.id).length === 1 && replies.length === 1
        && replies[0]!.index > index ? replies[0] : undefined;
      const exclusion = labels.excluded_calls.find(ex => ex.call_id === call.id);
      return { call, reply, exclusion, target: labeled && !!reply && !exclusion && labels.target_call_ids.includes(call.id) };
    });
    const terminal = index === messages.length - 1;
    const target = labeled && !calls.length && (!terminal || labels.terminal_supervised);
    return { message, index, target, calls };
  });
  const paired = new Set(steps.flatMap(step => step.calls.map(item => item.reply?.index)));
  return steps.filter(step => !paired.has(step.index));
}
