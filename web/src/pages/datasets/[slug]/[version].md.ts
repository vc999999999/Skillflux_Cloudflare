import type { APIRoute } from "astro";
import { datasetVersionMarkdown } from "../../../lib/ai-layer";
import { getDatasetMembers, getDatasetVersions, getReleaseBundle } from "../../../lib/releases";
import type { DatasetVersion } from "../../../lib/release-schema";

export const prerender = true;

export function getStaticPaths() {
  return getDatasetVersions().map(dataset => ({
    params: { slug: dataset.slug, version: dataset.version },
    props: { dataset },
  }));
}

export const GET: APIRoute = ({ props }) => {
  const { dataset } = props as { dataset: DatasetVersion };
  const bundle = getReleaseBundle();
  const body = datasetVersionMarkdown(
    dataset,
    getDatasetMembers(dataset.slug, dataset.version),
    bundle.manifest.data_mode
  );
  return new Response(body, { headers: { "Content-Type": "text/markdown; charset=utf-8" } });
};
