import { connection } from "next/server";
import Link from "next/link";
import { EntityImage } from "@/components/football/entity-image";
import { ErrorState } from "@/components/ui/states";
import { formatUtcDay } from "@/lib/football/homepage";
import { loadMatchDirectory, type MatchCard } from "@/lib/football/match-centre";

export const instant = false;

function query(input: Record<string, string | null>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(input)) {
    if (value) params.set(key, value);
  }
  const text = params.toString();
  return text ? `/matches?${text}` : "/matches";
}

function Card({ match }: { match: MatchCard }) {
  return (
    <Link href={`/matches/${match.id}`} className="block rounded-2xl border border-border bg-elevated px-3 py-3">
      <div className="flex items-center justify-between gap-2 text-xs text-faint">
        <span className="truncate">{match.competition}</span>
        {match.live ? <span className="rounded bg-danger px-1.5 py-0.5 text-white">Live</span> : <span className="capitalize">{match.upcoming ? "Upcoming" : match.status}</span>}
      </div>
      <div className="mt-2 grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-sm">
        <span className="flex min-w-0 items-center gap-2"><EntityImage asset={match.homeAsset} kind="club" name={match.home} size={28} fit="contain" /><span className="truncate">{match.home}</span></span>
        <span className="font-display text-lg tabular-nums">{match.score ?? "–"}</span>
        <span className="flex min-w-0 items-center justify-end gap-2"><span className="truncate text-right">{match.away}</span><EntityImage asset={match.awayAsset} kind="club" name={match.away} size={28} fit="contain" /></span>
      </div>
      <p className="mt-2 text-xs text-muted">{match.date ? formatUtcDay(match.date, "long") : "Date unavailable"}{match.time ? ` · ${match.time} UTC` : ""}</p>
    </Link>
  );
}

export default async function MatchesPage({ searchParams }: { searchParams: Promise<{ d?: string; status?: string; competition?: string; country?: string; page?: string }> }) {
  await connection();
  const params = await searchParams;
  const page = Math.max(1, Number(params.page) || 1);
  const status = params.status === "live" || params.status === "upcoming" || params.status === "finished" ? params.status : null;
  const data = await loadMatchDirectory(new Date(), {
    day: params.d ?? null,
    status,
    competitionId: params.competition ?? null,
    countryId: params.country ?? null,
    page,
  }).catch(() => null);
  if (!data) return <ErrorState title="Match centre unavailable" detail="Stored matches could not be loaded." />;
  const groups = new Map<string, MatchCard[]>();
  for (const match of data.matches) {
    groups.set(match.competition, [...(groups.get(match.competition) ?? []), match]);
  }
  const base = { d: data.day, status, competition: params.competition ?? null, country: params.country ?? null };
  return (
    <div className="space-y-5">
      <header>
        <p className="text-xs font-medium tracking-[0.16em] text-primary uppercase">Match centre</p>
        <h1 className="font-display text-4xl tracking-tight">{data.day ? formatUtcDay(data.day, "long") : "No match day"}</h1>
        <p className="mt-1 text-sm text-muted">
          {data.relation === "today" ? "Fixtures stored for today, UTC." : data.relation === "historical" ? "Historical stored fixtures. This is not the current match day." : "Stored fixtures for a future date."}
          {data.latest && data.day !== data.latest ? ` Latest stored match day: ${formatUtcDay(data.latest, "long")}.` : ""}
        </p>
      </header>
      <div className="flex flex-wrap items-center gap-2">
        {data.previousDay ? <Link className="rounded-full border border-border px-3 py-1.5 text-sm" href={query({ ...base, d: data.previousDay, page: null })}>Previous</Link> : null}
        <Link className="rounded-full border border-border px-3 py-1.5 text-sm" href={query({ ...base, d: data.today, page: null })}>Today</Link>
        {data.nextDay ? <Link className="rounded-full border border-border px-3 py-1.5 text-sm" href={query({ ...base, d: data.nextDay, page: null })}>Next</Link> : null}
        <form className="flex flex-wrap gap-2" method="get">
          <input className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" type="date" name="d" defaultValue={data.day ?? ""} aria-label="Match date" />
          {status ? <input type="hidden" name="status" value={status} /> : null}
          <button className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-background" type="submit">Open date</button>
        </form>
      </div>
      <div className="flex flex-wrap gap-2 text-sm">
        {([null, "live", "upcoming", "finished"] as const).map((item) => (
          <Link key={item ?? "all"} className={`rounded-full border px-3 py-1 ${status === item ? "border-primary bg-primary text-background" : "border-border"}`} href={query({ ...base, status: item, page: null })}>
            {item ?? "All"}
          </Link>
        ))}
      </div>
      <form className="flex flex-wrap gap-2" method="get">
        {data.day ? <input type="hidden" name="d" value={data.day} /> : null}
        {status ? <input type="hidden" name="status" value={status} /> : null}
        <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="competition" defaultValue={params.competition ?? ""} aria-label="Competition">
          <option value="">All competitions</option>
          {data.competitions.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="country" defaultValue={params.country ?? ""} aria-label="Country">
          <option value="">All countries</option>
          {data.countries.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        <button className="rounded-lg border border-border px-3 py-1.5 text-sm" type="submit">Filter</button>
      </form>
      <p className="text-xs text-faint">Favorite team filters are available after you sign in. Past scheduled fixtures are not labeled upcoming.</p>
      {data.matches.length === 0 ? <p className="text-sm text-muted">No stored fixture matches this date and filter.</p> : [...groups.entries()].map(([name, rows]) => (
        <section key={name}>
          <h2 className="mb-2 font-display text-xl">{name}</h2>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{rows.map((match) => <Card key={match.id} match={match} />)}</div>
        </section>
      ))}
      <div className="flex gap-2">
        {page > 1 ? <Link className="text-sm text-primary" href={query({ ...base, page: String(page - 1) })}>Previous page</Link> : null}
        {data.hasNext ? <Link className="text-sm text-primary" href={query({ ...base, page: String(page + 1) })}>Next page</Link> : null}
      </div>
    </div>
  );
}
