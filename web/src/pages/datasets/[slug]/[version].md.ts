import type { APIRoute } from "astro";
import { datasetVersionMarkdown } from "../../../lib/ai-layer";
import { getDatasetMembers, getReleaseBundle } from "../../../lib/releases";
import { datasetRoutes, type DatasetRoute } from "../../../lib/dataset-routes";
import { trainingMarkdown } from "../../../lib/training-markdown";

export const prerender = true;

export function getStaticPaths() {
  return datasetRoutes().versions;
}

export const GET: APIRoute = ({ props }) => {
  const { route } = props as { route: DatasetRoute };
  const body = route.format === 'v2' ? trainingMarkdown(route) : datasetVersionMarkdown(
    route.dataset,
    getDatasetMembers(route.dataset.slug, route.dataset.version),
    getReleaseBundle().manifest.data_mode
  );
  return new Response(body, { headers: { "Content-Type": "text/markdown; charset=utf-8" } });
};
