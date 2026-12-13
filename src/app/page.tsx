import { connection } from "next/server";
import Link from "next/link";
import { HomeDashboard } from "@/components/football/home-dashboard";
import { ErrorState } from "@/components/ui/states";
import { dreamViewer } from "@/lib/football/dream-xi-session";
import { loadFavoriteTeamIds, loadUpcomingFavoriteFixtures } from "@/lib/football/calendar-centre";
import { loadHomepage } from "@/lib/football/homepage";

export const instant = false;

export default async function HomePage({ searchParams }: { searchParams: Promise<{ d?: string }> }) {
  await connection();
  const params = await searchParams;
  const data = await loadHomepage(new Date(), params.d ?? null).catch(() => null);
  if (!data) {
    return <ErrorState title="Homepage unavailable" detail="The football record could not be loaded. Refresh to try again." />;
  }
  const viewer = await dreamViewer();
  const fixtures = viewer ? await loadUpcomingFavoriteFixtures(await loadFavoriteTeamIds(viewer.id).catch(() => []), new Date()).catch(() => []) : [];
  return (
    <>
      <HomeDashboard data={data} />
      {fixtures.length > 0 ? (
        <section className="mt-6 space-y-2">
          <h2 className="font-display text-2xl">Upcoming for favorite teams</h2>
          <p className="text-xs text-faint">Stored fixtures only. Saving a team does not turn on notifications.</p>
          <ul className="space-y-2">{fixtures.map((match) => <li key={match.id} className="rounded-xl border border-border bg-card px-3 py-2 text-sm"><Link className="hover:text-primary" href={`/matches/${match.id}`}>{match.home} {match.score ?? "vs"} {match.away}</Link><span className="mt-1 block text-xs text-faint">{match.dateKey}{match.time ? ` · ${match.time} UTC` : " · Time not stored"} · {match.label}</span></li>)}</ul>
          <Link className="text-sm text-primary" href="/calendar?favorites=1">Open the calendar</Link>
        </section>
      ) : null}
    </>
  );
}
