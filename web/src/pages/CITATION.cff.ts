import type { APIRoute } from "astro";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

export const prerender = true;

function readRootCitationCff(): string {
  const candidates = [
    import.meta.dirname ? resolve(import.meta.dirname, "../../../CITATION.cff") : "",
    resolve(process.cwd(), "../CITATION.cff"),
    resolve(process.cwd(), "CITATION.cff"),
  ].filter(Boolean);
  for (const path of candidates) {
    if (existsSync(path)) return readFileSync(path, "utf8");
  }
  throw new Error("CITATION.cff not found");
}

export const GET: APIRoute = () =>
  new Response(readRootCitationCff(), {
    headers: { "Content-Type": "text/yaml; charset=utf-8" },
  });
