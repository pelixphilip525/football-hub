import { connection } from "next/server";
import Link from "next/link";
import { ErrorState } from "@/components/ui/states";
import { dreamViewer } from "@/lib/football/dream-xi-session";
import { isDateKey, safeTimeZone, shiftAnchor, todayInZone, visibleDays, type CalendarView } from "@/lib/football/calendar";
import { loadCalendar, loadFavoriteTeamIds } from "@/lib/football/calendar-centre";
import { getDb } from "@/lib/db/client";
import { competitions, teams } from "@/lib/db/schema/core";
import { and, asc, eq } from "drizzle-orm";
import { TimezoneCapture } from "@/components/football/timezone-capture";

export const instant = false;

function viewOf(value: string | undefined): CalendarView {
  return value === "week" || value === "day" ? value : "month";
}

function link(input: Record<string, string | null>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(input)) if (value) params.set(key, value);
  const text = params.toString();
  return text ? `/calendar?${text}` : "/calendar";
}

export default async function CalendarPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await connection();
  const params = await searchParams;
  const timeZone = safeTimeZone(params.tz);
  const now = new Date();
  const view = viewOf(params.view);
  const anchor = params.date && isDateKey(params.date) ? params.date : todayInZone(now, timeZone);
  const days = visibleDays(anchor, view);
  const start = new Date(`${days[0]}T00:00:00Z`);
  start.setUTCHours(start.getUTCHours() - 36);
  const end = new Date(`${days[days.length - 1]}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + 2);
  const viewer = await dreamViewer();
  const favoriteTeamIds = params.favorites === "1" ? viewer ? await loadFavoriteTeamIds(viewer.id).catch(() => []) : [] : null;
  const db = getDb();
  const team = params.team ? await db.select({ id: teams.id }).from(teams).where(and(eq(teams.slug, params.team), eq(teams.isArchived, false))).limit(1) : [];
  const [data, options] = await Promise.all([
    loadCalendar({ start, end, days, timeZone, competition: params.competition ?? null, teamId: team[0]?.id ?? null, favoriteTeamIds, now }).catch(() => null),
    db.select({ slug: competitions.slug, name: competitions.name }).from(competitions).where(eq(competitions.isArchived, false)).orderBy(asc(competitions.name)).limit(80).catch(() => []),
  ]);
  if (!data) return <ErrorState title="Calendar unavailable" detail="Stored matches could not be loaded." />;
  const base = { view, date: anchor, tz: params.tz ?? timeZone, competition: params.competition ?? null, team: params.team ?? null, favorites: params.favorites === "1" ? "1" : null };
  const byDay = new Map(days.map((day) => [day, data.matches.filter((match) => match.dateKey === day)]));
  return (
    <div className="space-y-4">
      {!params.tz ? <TimezoneCapture /> : null}
      <header>
        <p className="text-xs font-medium tracking-[0.16em] text-primary uppercase">Calendar</p>
        <h1 className="font-display text-4xl tracking-tight">Calendar</h1>
        <p className="mt-1 text-sm text-muted">Stored matches only. A past scheduled kickoff is not shown as upcoming. Times use {timeZone}. Date-only fixtures keep their stored date and have no invented kickoff time.</p>
      </header>
      <nav className="flex flex-wrap gap-2 text-sm" aria-label="Calendar range">
        {(["month", "week", "day"] as const).map((item) => <Link key={item} className={`rounded-full border px-3 py-1 capitalize ${view === item ? "border-primary bg-primary text-background" : "border-border"}`} href={link({ ...base, view: item })}>{item}</Link>)}
        <Link className="rounded-full border border-border px-3 py-1" href={link({ ...base, date: shiftAnchor(anchor, view, -1) })}>Previous</Link>
        <Link className="rounded-full border border-border px-3 py-1" href={link({ ...base, date: todayInZone(now, timeZone) })}>Today</Link>
        <Link className="rounded-full border border-border px-3 py-1" href={link({ ...base, date: shiftAnchor(anchor, view, 1) })}>Next</Link>
      </nav>
      <form className="flex flex-wrap gap-2" method="get">
        <input type="hidden" name="view" value={view} />
        <input type="hidden" name="date" value={anchor} />
        <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="competition" defaultValue={params.competition ?? ""} aria-label="Competition"><option value="">All competitions</option>{options.map((item) => <option key={item.slug} value={item.slug}>{item.name}</option>)}</select>
        <input className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="team" defaultValue={params.team ?? ""} aria-label="Team slug" placeholder="Team slug" />
        <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="tz" defaultValue={timeZone} aria-label="Timezone"><option value="UTC">UTC</option><option value="Europe/London">London</option><option value="Europe/Paris">Paris</option><option value="America/New_York">New York</option><option value="America/Los_Angeles">Los Angeles</option><option value="Asia/Riyadh">Riyadh</option>{!["UTC", "Europe/London", "Europe/Paris", "America/New_York", "America/Los_Angeles", "Asia/Riyadh"].includes(timeZone) ? <option value={timeZone}>{timeZone}</option> : null}</select>
        {viewer ? <label className="text-sm"><input className="mr-2" type="checkbox" name="favorites" value="1" defaultChecked={params.favorites === "1"} />Favorites only</label> : <Link className="text-sm text-primary" href="/auth/sign-in">Sign in for favorites</Link>}
        <button className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-background" type="submit">Filter</button>
      </form>
      {params.favorites === "1" && !viewer ? <p className="text-sm text-muted">Favorites stay with a signed-in account.</p> : null}
      {params.team && !team[0] ? <p className="text-sm text-muted">That team slug is not stored, so the team filter is not applied.</p> : null}
      {data.capped ? <p className="text-xs text-faint">Showing the first 800 stored matches in this range.</p> : null}
      <p className="text-sm"><Link className="text-primary" href={`/calendar/export?${new URLSearchParams(Object.entries(base).flatMap(([key, value]) => value ? [[key, value]] : [])).toString()}`}>Download ICS for eligible upcoming fixtures</Link></p>
      <p className="text-xs text-faint">The ICS file is a download of stored fixtures. It is not a continuously synchronized subscription.</p>
      {view === "month" ? (
        <div className="grid grid-cols-7 gap-1">
          {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day) => <div key={day} className="px-1 text-xs text-faint">{day}</div>)}
          {days.map((day) => <section key={day} className={`min-h-24 rounded-xl border p-1 ${day.slice(0, 7) === anchor.slice(0, 7) ? "border-border bg-card" : "border-transparent bg-background"}`}><h2 className="text-xs"><Link href={link({ ...base, view: "day", date: day })}>{day.slice(8)}</Link></h2>{(byDay.get(day) ?? []).slice(0, 3).map((match) => <MatchLine key={match.id} match={match} />)}{(byDay.get(day)?.length ?? 0) > 3 ? <p className="text-[10px] text-faint">+{(byDay.get(day)?.length ?? 0) - 3}</p> : null}{(byDay.get(day)?.length ?? 0) === 0 ? <p className="text-[10px] text-faint">No match</p> : null}</section>)}
        </div>
      ) : (
        <div className="space-y-4">{days.map((day) => <section key={day}><h2 className="font-display text-xl">{day}</h2>{(byDay.get(day) ?? []).length === 0 ? <p className="text-sm text-muted">No stored match on this date.</p> : <ul className="space-y-2">{byDay.get(day)?.map((match) => <li key={match.id}><MatchLine match={match} detailed /></li>)}</ul>}</section>)}</div>
      )}
    </div>
  );
}

function MatchLine({ match, detailed = false }: { match: { id: string; home: string; away: string; competition: string; label: string; score: string | null; time: string | null; exportable: boolean }; detailed?: boolean }) {
  return (
    <p className={detailed ? "rounded-xl border border-border bg-card p-2 text-sm" : "truncate text-[10px]"}>
      <Link className="hover:text-primary" href={`/matches/${match.id}`}>{match.home} {match.score ?? "vs"} {match.away}{detailed ? "" : ` · ${match.label}`}</Link>
      {detailed ? <span className="mt-1 block text-xs text-faint">{match.competition} · {match.time ?? "Time not stored"} · {match.label}{match.exportable ? <> · <Link className="text-primary" href={`/calendar/export?match=${match.id}`}>ICS</Link></> : null}</span> : null}
    </p>
  );
}
