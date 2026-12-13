import Link from "next/link";
import { EntityImage } from "@/components/football/entity-image";
import type { DashboardMatch, HomeEntity } from "@/lib/football/homepage";
import { formatUtcDay } from "@/lib/football/homepage";

function number(value: number) {
  return value.toLocaleString("en-GB");
}

function MatchCard({ match }: { match: DashboardMatch }) {
  return (
    <Link href={`/matches/${match.id}`} className="block rounded-2xl border border-border bg-elevated px-3 py-3 hover:border-primary">
      <div className="flex items-center justify-between gap-3 text-xs text-faint">
        <span className="truncate">{match.competition}</span>
        {match.live ? <span className="rounded bg-danger px-1.5 py-0.5 font-medium text-white">Live</span> : null}
      </div>
      <div className="mt-2 grid grid-cols-[1fr_auto_1fr] items-center gap-2">
        <span className="flex min-w-0 items-center gap-2 text-sm">
          <EntityImage asset={match.homeAsset} kind={match.homeAsset?.assetType === "national_emblem" ? "national_team" : "club"} name={match.home} size={28} fit="contain" />
          <span className="truncate">{match.home}</span>
        </span>
        <span className="font-display text-lg tabular-nums">{match.score ?? "–"}</span>
        <span className="flex min-w-0 items-center justify-end gap-2 text-sm">
          <span className="truncate text-right">{match.away}</span>
          <EntityImage asset={match.awayAsset} kind={match.awayAsset?.assetType === "national_emblem" ? "national_team" : "club"} name={match.away} size={28} fit="contain" />
        </span>
      </div>
      <p className="mt-2 text-xs text-muted">
        {match.date ? formatUtcDay(match.date, "long") : "Date unavailable"}
        {match.time ? ` · ${match.time} UTC` : ""}
      </p>
    </Link>
  );
}

function EntityCard({ item }: { item: HomeEntity }) {
  const kind = item.kind === "national_team" ? "national_team" : item.kind;
  const body = (
    <>
      <EntityImage asset={item.asset} kind={kind} name={item.name} initials={item.name} size={36} fit={item.kind === "player" ? "cover" : "contain"} />
      <span className="min-w-0">
        <span className="block truncate text-sm">{item.name}</span>
        {item.detail ? <span className="block truncate text-xs text-faint">{item.detail}</span> : null}
      </span>
    </>
  );
  if (item.href) return <li><Link href={item.href} className="flex min-w-0 items-center gap-3 rounded-xl border border-border bg-elevated px-3 py-2 hover:border-primary">{body}</Link></li>;
  return <li className="flex min-w-0 items-center gap-3 rounded-xl border border-border bg-elevated px-3 py-2">{body}</li>;
}

function PitchArt() {
  return (
    <svg viewBox="0 0 420 240" className="h-full w-full" aria-hidden="true">
      <rect width="420" height="240" rx="24" fill="#111827" />
      <rect x="28" y="24" width="364" height="192" rx="8" fill="#0B1018" stroke="#C5F82A" strokeWidth="1.5" />
      <line x1="210" y1="24" x2="210" y2="216" stroke="#C5F82A" strokeOpacity="0.7" />
      <circle cx="210" cy="120" r="32" fill="none" stroke="#C5F82A" strokeOpacity="0.7" />
      <rect x="28" y="72" width="52" height="96" fill="none" stroke="#F8FAFC" strokeOpacity="0.45" />
      <rect x="340" y="72" width="52" height="96" fill="none" stroke="#F8FAFC" strokeOpacity="0.45" />
    </svg>
  );
}

export function HomeDashboard({
  data,
}: {
  data: Awaited<ReturnType<typeof import("@/lib/football/homepage").loadHomepage>>;
}) {
  const span = data.archive.earliest && data.archive.latest
    ? `${formatUtcDay(data.archive.earliest, "long")} – ${formatUtcDay(data.archive.latest, "long")}`
    : "Dates unavailable";
  const showRecent = data.matchdayMatches.length < 4 && data.recent.length > 0;

  return (
    <div className="space-y-6">
      <section className="overflow-hidden rounded-3xl border border-border bg-card">
        <div className="grid lg:grid-cols-[1.3fr_0.7fr]">
          <div className="p-5 sm:p-8">
            <p className="text-xs font-medium tracking-[0.18em] text-primary uppercase">Football Hub</p>
            <h1 className="mt-2 max-w-xl font-display text-4xl leading-none tracking-tight sm:text-6xl">The football record</h1>
            <p className="mt-4 max-w-xl text-sm text-muted sm:text-base">
              {`${number(data.archive.finished)} finished matches, ${span}. Dates use UTC.${data.archive.live === 0 ? " No live match is stored." : ""}`}
            </p>
            <dl className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                ["Competitions", data.archive.competitions],
                ["Clubs", data.archive.clubs],
                ["Players", data.archive.players],
                ["Stadiums", data.archive.stadiums],
              ].map(([label, value]) => (
                <div key={label} className="rounded-2xl border border-border bg-elevated px-3 py-3">
                  <dt className="text-xs text-faint">{label}</dt>
                  <dd className="font-display text-2xl tabular-nums">{typeof value === "number" ? number(value) : value}</dd>
                </div>
              ))}
            </dl>
          </div>
          <div className="hidden p-4 lg:block">
            <PitchArt />
          </div>
        </div>
      </section>

      <section className="rounded-3xl border border-border bg-card p-4 sm:p-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="font-display text-2xl tracking-tight">Match centre</h2>
            <p className="text-sm text-muted">
              {data.matchday ? formatUtcDay(data.matchday, "long") : "No match day is stored"}
              {data.archive.future === 0 ? " · No future fixture is stored" : ""}
            </p>
          </div>
        </div>
        <div className="mt-4 flex gap-2 overflow-x-auto pb-1">
          {data.dates.map((day) => {
            const selected = day === data.matchday;
            const href = day === data.latestDay ? "/" : `/?d=${day}`;
            return (
              <Link
                key={day}
                href={href}
                aria-current={selected ? "date" : undefined}
                className={`shrink-0 rounded-full border px-3 py-1.5 text-sm ${selected ? "border-primary bg-primary text-background" : "border-border text-muted"}`}
              >
                {formatUtcDay(day)}
              </Link>
            );
          })}
        </div>
        {data.live.length > 0 ? (
          <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {data.live.map((match) => <MatchCard key={match.id} match={match} />)}
          </div>
        ) : null}
        {data.upcoming.length > 0 ? (
          <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {data.upcoming.map((match) => <MatchCard key={match.id} match={match} />)}
          </div>
        ) : null}
        <div className={`mt-4 grid gap-3 ${showRecent ? "xl:grid-cols-[1.4fr_0.8fr]" : "md:grid-cols-2 xl:grid-cols-3"}`}>
          <div className={showRecent ? "grid gap-3 md:grid-cols-2" : "contents"}>
            {data.matchdayMatches.map((match) => <MatchCard key={match.id} match={match} />)}
          </div>
          {showRecent ? (
            <div>
              <h3 className="mb-2 font-display text-lg">Recent results</h3>
              <div className="grid gap-3">
                {data.recent.slice(0, 4).map((match) => <MatchCard key={match.id} match={match} />)}
              </div>
            </div>
          ) : null}
        </div>
        {data.matchdayMatches.length === 0 ? <p className="mt-4 text-sm text-muted">No stored fixture uses this date.</p> : null}
        {data.archive.pastScheduled > 0 ? (
          <p className="mt-4 text-xs text-faint">
            {number(data.archive.pastScheduled)} fixtures remain marked scheduled even though their kickoff dates have passed. They are not shown as upcoming.
          </p>
        ) : null}
      </section>

      <div className="grid gap-6 xl:grid-cols-12">
        {data.standings.length > 0 ? (
          <section className="rounded-3xl border border-border bg-card p-5 xl:col-span-7">
            <h2 className="font-display text-2xl tracking-tight">{data.standingsHref ? <Link href={data.standingsHref}>{data.standingsTitle}</Link> : data.standingsTitle}</h2>
            <p className="mt-1 text-xs text-faint">{data.standingsNote}</p>
            <table className="mt-4 w-full text-left text-sm">
              <thead className="text-xs tracking-wide text-faint uppercase">
                <tr><th className="py-2">Club</th><th>P</th><th>GD</th><th>Pts</th></tr>
              </thead>
              <tbody>
                {data.standings.map((row, index) => (
                  <tr key={row.team} className="border-t border-border">
                    <td className="py-2"><span className="mr-2 text-faint tabular-nums">{index + 1}</span>{row.team}</td>
                    <td className="tabular-nums">{row.played}</td>
                    <td className="tabular-nums">{row.goalDifference}</td>
                    <td className="font-medium tabular-nums">{row.points}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ) : null}
        <section className={`rounded-3xl border border-border bg-card p-5 ${data.standings.length > 0 ? "xl:col-span-5" : "xl:col-span-12"}`}>
          <h2 className="font-display text-2xl tracking-tight">Competitions</h2>
          <ul className="mt-4 grid gap-2 sm:grid-cols-2">
            {data.competitions.map((item) => <EntityCard key={item.id} item={item} />)}
          </ul>
        </section>
        <section className="rounded-3xl border border-border bg-card p-5 xl:col-span-4">
          <h2 className="font-display text-2xl tracking-tight">Clubs</h2>
          <ul className="mt-4 grid gap-2">{data.clubs.map((item) => <EntityCard key={item.id} item={item} />)}</ul>
        </section>
        <section className="rounded-3xl border border-border bg-card p-5 xl:col-span-4">
          <h2 className="font-display text-2xl tracking-tight">National teams</h2>
          <ul className="mt-4 grid gap-2">{data.nationalTeams.map((item) => <EntityCard key={item.id} item={item} />)}</ul>
        </section>
        <section className="rounded-3xl border border-border bg-card p-5 xl:col-span-4">
          <h2 className="font-display text-2xl tracking-tight">Players</h2>
          <ul className="mt-4 grid gap-2">{data.players.map((item) => <EntityCard key={item.id} item={item} />)}</ul>
        </section>
        <section className="rounded-3xl border border-border bg-card p-5 xl:col-span-7">
          <h2 className="font-display text-2xl tracking-tight">Stadiums</h2>
          <ul className="mt-4 grid gap-2 sm:grid-cols-2">{data.stadiums.map((item) => <EntityCard key={item.id} item={item} />)}</ul>
        </section>
        {data.transfers.length > 0 ? (
          <section className="rounded-3xl border border-border bg-card p-5 xl:col-span-12">
            <h2 className="font-display text-2xl tracking-tight">Transfers</h2>
            <ul className="mt-4 space-y-2">{data.transfers.map((item) => <li key={item.id}><Link className="text-sm hover:text-primary" href={item.href}>{item.name}</Link><span className="block text-xs text-faint">{item.detail}</span></li>)}</ul>
          </section>
        ) : null}
        <section className="rounded-3xl border border-border bg-card p-5 xl:col-span-5">
          <h2 className="font-display text-2xl tracking-tight">Archive</h2>
          <p className="mt-1 text-sm text-muted">{number(data.archive.matches)} stored fixtures · {data.archive.nationalTeams} national teams</p>
          <ul className="mt-4 space-y-2">
            {data.archiveCompetitions.map((item) => (
              <li key={item.name} className="flex items-center justify-between gap-3 border-t border-border py-2 text-sm">
                <span className="truncate">{item.name}</span>
                <span className="tabular-nums text-muted">{number(item.total)}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
