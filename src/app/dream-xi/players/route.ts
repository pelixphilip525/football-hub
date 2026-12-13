import { connection } from "next/server";
import { searchDreamPlayers } from "@/lib/football/dream-xi-store";

export async function GET(request: Request) {
  await connection();
  const url = new URL(request.url);
  const page = Number(url.searchParams.get("page") ?? "1");
  const data = await searchDreamPlayers({
    q: url.searchParams.get("q"),
    position: url.searchParams.get("position"),
    countryId: url.searchParams.get("country"),
    clubId: url.searchParams.get("club"),
    page: Number.isFinite(page) ? page : 1,
  });
  return Response.json(data, { headers: { "Cache-Control": "no-store" } });
}
