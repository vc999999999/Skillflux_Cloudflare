import type { APIRoute } from "astro";
import { traceMarkdown } from "../../lib/ai-layer";
import { getDatasetsForTrace, getReleaseBundle, getTraceEvents, getTraces } from "../../lib/releases";
import type { TraceRecord } from "../../lib/release-schema";

export const prerender = true;

export function getStaticPaths() {
  return getTraces().map(trace => ({ params: { id: trace.trace_id }, props: { trace } }));
}

export const GET: APIRoute = ({ props }) => {
  const { trace } = props as { trace: TraceRecord };
  const bundle = getReleaseBundle();
  const body = traceMarkdown(
    trace,
    getTraceEvents(trace.trace_id),
    getDatasetsForTrace(trace.trace_id),
    bundle.manifest.data_mode
  );
  return new Response(body, { headers: { "Content-Type": "text/markdown; charset=utf-8" } });
};
