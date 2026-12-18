import type { APIRoute } from "astro";

import { buildSparkyProjectFileJsonSchema } from "@sparky/shared/sparkyProjectFile";

export const GET: APIRoute = () =>
  new Response(`${JSON.stringify(buildSparkyProjectFileJsonSchema(), null, 2)}\n`, {
    headers: { "Content-Type": "application/json" },
  });
