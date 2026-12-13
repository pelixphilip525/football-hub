import { connection } from "next/server";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { teams } from "@/lib/db/schema/core";
import { buildIcs, isDateKey, visibleDays, type CalendarView } from "@/lib/football/calendar";
import { loadExportMatches, loadFavoriteTeamIds } from "@/lib/football/calendar-centre";
import { dreamViewer } from "@/lib/football/dream-xi-session";
import { isMatchId } from "@/lib/football/match-centre";

export async function GET(request: Request) {
  await connection();
  const url = new URL(request.url);
  const now = new Date();
  const view: CalendarView = url.searchParams.get("view") === "week" || url.searchParams.get("view") === "day" ? url.searchParams.get("view") as CalendarView : "month";
  const requested = url.searchParams.get("date");
  const anchor = requested && isDateKey(requested) ? requested : now.toISOString().slice(0, 10);
  const days = visibleDays(anchor, view);
  const start = new Date(`${days[0]}T00:00:00Z`);
  start.setUTCHours(start.getUTCHours() - 36);
  const end = new Date(`${days[days.length - 1]}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + 2);
  const matchId = url.searchParams.get("match");
  const viewer = url.searchParams.get("favorites") === "1" ? await dreamViewer() : null;
  const favoriteTeamIds = url.searchParams.get("favorites") === "1" ? viewer ? await loadFavoriteTeamIds(viewer.id) : [] : null;
  const teamSlug = url.searchParams.get("team");
  const team = teamSlug ? await getDb().select({ id: teams.id }).from(teams).where(and(eq(teams.slug, teamSlug), eq(teams.isArchived, false))).limit(1) : [];
  const events = await loadExportMatches({
    start: matchId && isMatchId(matchId) ? new Date("2000-01-01T00:00:00Z") : start,
    end: matchId && isMatchId(matchId) ? new Date("2100-01-01T00:00:00Z") : end,
    competition: url.searchParams.get("competition"),
    teamId: team[0]?.id ?? null,
    favoriteTeamIds,
    now,
    matchId: matchId && isMatchId(matchId) ? matchId : null,
  });
  return new Response(buildIcs(events, now), {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": "attachment; filename=\"football-hub-fixtures.ics\"",
      "Cache-Control": "private, no-store",
    },
  });
}
