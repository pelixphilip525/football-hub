import { connection } from "next/server";
import { loadGlobalSearch } from "@/lib/football/global-search";

export async function GET(request: Request) {
  await connection();
  const url = new URL(request.url);
  const data = await loadGlobalSearch(url.searchParams.get("q") ?? "", 1);
  const hits = data.groups.flatMap((group) => group.hits.slice(0, 3).map((hit) => ({ ...hit, group: group.title })));
  return Response.json({ query: data.query, hits, elapsedMs: data.elapsedMs }, { headers: { "Cache-Control": "public, max-age=30" } });
}
