import type { APIRoute } from "astro";
import { traceMarkdown } from "../../lib/ai-layer";
import { getDatasetsForTrace, getReleaseBundle, getTraceEvents, getTraces } from "../../lib/releases";
import type { TraceRecord } from "../../lib/release-schema";
import { trainingTraces, sampleLinks, traceExamples } from "../../lib/training-links";
import { absoluteUrl } from "../../lib/content";

export const prerender = true;

export function getStaticPaths() {
  return [...getTraces(), ...trainingTraces()].map(({trace_id}) => ({ params: { id: trace_id } }));
}

export const GET: APIRoute = ({ params }) => {
  const id = params.id!;
  const trace: TraceRecord | undefined = getTraces().find(t => t.trace_id === id);
  const bundle = getReleaseBundle();
  const body = trace ? traceMarkdown(
    trace,
    getTraceEvents(trace.trace_id),
    getDatasetsForTrace(trace.trace_id),
    bundle.manifest.data_mode
  ) : '# Run verification summary · ' + id + '\n\nOriginal teacher record omitted.\n';
  const samples = traceExamples(id).flatMap(({entry, lineage}) => sampleLinks(entry, lineage.sample_id)
    .map(link => `- ${entry.slug}@${entry.version} (${entry.status}) · ${lineage.sample_id} · ${absoluteUrl(link.href)}`));
  return new Response([body, ...samples].join('\n'), { headers: { "Content-Type": "text/markdown; charset=utf-8" } });
};
