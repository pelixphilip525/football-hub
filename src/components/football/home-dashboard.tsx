import Link from "next/link";
import { EntityImage } from "@/components/football/entity-image";
import type { DashboardMatch, HomeEntity } from "@/lib/football/homepage";
import { formatUtcDay } from "@/lib/football/homepage";

function number(value: number) {
  return value.toLocaleString("en-GB");
}

function shiftDay(isoDate: string, days: number) {
  const parsed = new Date(`${isoDate}T00:00:00.000Z`);
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}

function MatchRow({ match, today }: { match: DashboardMatch; today: string }) {
  const stale = match.status === "scheduled" && match.date != null && match.date < today;
  const score = match.score ?? (match.time ? match.time : "–");
  return (
    <Link href={`/matches/${match.id}`} className="grid grid-cols-[1.1fr_1.4fr_auto_1.4fr] items-center gap-2 border-t border-border px-3 py-2.5 text-sm hover:bg-elevated">
      <span className="truncate text-xs text-muted">{match.competition}</span>
      <span className="flex min-w-0 items-center gap-2">
        <EntityImage asset={match.homeAsset} kind={match.homeAsset?.assetType === "national_emblem" ? "national_team" : "club"} name={match.home} size={22} fit="contain" />
        <span className="truncate">{match.home}</span>
      </span>
      <span className={`min-w-14 text-center font-display text-base tabular-nums ${match.live ? "text-danger" : ""}`}>
        {match.live ? "Live" : stale ? "Pending" : score}
      </span>
      <span className="flex min-w-0 items-center justify-end gap-2">
        <span className="truncate text-right">{match.away}</span>
        <EntityImage asset={match.awayAsset} kind={match.awayAsset?.assetType === "national_emblem" ? "national_team" : "club"} name={match.away} size={22} fit="contain" />
      </span>
    </Link>
  );
}

function HeroArt() {
  return (
    <svg viewBox="0 0 960 340" className="h-full w-full" aria-hidden="true">
      <defs>
        <linearGradient id="night" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#17212E" />
          <stop offset="1" stopColor="#0B1018" />
        </linearGradient>
      </defs>
      <rect width="960" height="340" fill="url(#night)" />
      <path d="M0 250h960v90H0z" fill="#111827" />
      <path d="M70 250 180 90h40L110 250zm180 0L360 70h36L286 250zm520 0L650 80h40l120 170z" fill="#263545" />
      <path d="M120 78h18l-40 150h-16zm250-20h16L340 228h-16z" fill="#C5F82A" opacity="0.85" />
      <ellipse cx="760" cy="210" rx="150" ry="28" fill="#C5F82A" opacity="0.16" />
      <path d="M620 228c40-28 90-28 140 0" fill="none" stroke="#F8FAFC" strokeOpacity="0.35" />
    </svg>
  );
}

export function HomeDashboard({
  data,
}: {
  data: Awaited<ReturnType<typeof import("@/lib/football/homepage").loadHomepage>>;
}) {
  const today = data.today;
  const tomorrow = shiftDay(today, 1);
  const weekEnd = shiftDay(today, 7);
  const rows = [...data.live, ...data.matchdayMatches, ...data.upcoming, ...data.recent].filter(
    (match, index, all) => all.findIndex((item) => item.id === match.id) === index,
  );
  const groups = [
    ["Live", rows.filter((match) => match.live)],
    ["Today", rows.filter((match) => match.date === today && !match.live)],
    ["Tomorrow", rows.filter((match) => match.date === tomorrow)],
    ["This week", rows.filter((match) => match.date != null && match.date > tomorrow && match.date <= weekEnd)],
  ] as const;
  const visible = groups.find(([, matches]) => matches.length > 0) ?? ["Today", []] as const;
  const counts = [
    ["Competitions", data.archive.competitions, "/competitions"],
    ["Clubs", data.archive.clubs, "/clubs"],
    ["Players", data.archive.players, "/players"],
    ["Coaches", data.archive.coaches, "/coaches"],
    ["Stadiums", data.archive.stadiums, "/stadiums"],
    ["Matches", data.archive.matches, "/matches"],
  ] as const;

  return (
    <div className="space-y-4">
      <section className="relative min-h-[220px] overflow-hidden rounded-2xl border border-border bg-[#0B1018] sm:min-h-[280px]">
        <div className="absolute inset-0"><HeroArt /></div>
        <div className="relative flex min-h-[220px] flex-col justify-end p-5 sm:min-h-[280px] sm:p-8">
          <h1 className="font-display text-4xl leading-none tracking-tight text-white sm:text-6xl">
            THE WORLD OF<br /><span className="text-primary">FOOTBALL</span>
          </h1>
          <p className="mt-3 text-sm text-[#94A3B8] sm:text-base">Matches · Teams · Players · Transfers · History</p>
          <Link href="/matches" className="mt-5 inline-flex w-fit rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-[#0B1018]">Explore Now</Link>
        </div>
      </section>

      <section className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {counts.map(([label, value, href]) => (
          <Link key={label} href={href} className="rounded-xl border border-border bg-card px-3 py-3 hover:border-primary">
            <p className="text-xs text-muted">{label}</p>
            <p className="font-display text-2xl tabular-nums">{number(value)}</p>
          </Link>
        ))}
      </section>

      <div className="grid gap-4 xl:grid-cols-12">
        <section className="rounded-2xl border border-border bg-card xl:col-span-7">
          <div className="flex items-center justify-between px-4 py-3">
            <h2 className="text-lg font-semibold">Live & today&apos;s matches</h2>
            <Link href="/matches" className="text-sm text-primary">View all</Link>
          </div>
          <div className="flex gap-2 overflow-x-auto px-4 pb-3">
            {data.dates.map((day) => (
              <Link key={day} href={day === data.latestDay ? "/" : `/?d=${day}`} aria-current={day === data.matchday ? "date" : undefined} className={`shrink-0 rounded-full px-3 py-1 text-sm ${day === data.matchday ? "bg-primary text-[#0B1018]" : "bg-elevated text-muted"}`}>
                {formatUtcDay(day)}
              </Link>
            ))}
          </div>
          <p className="px-4 pb-2 text-xs text-muted">{data.matchday ? `${formatUtcDay(data.matchday, "long")} · UTC` : "No match day is stored"}{data.archive.live === 0 ? " · No live match is stored" : ""}</p>
          {visible[1].length > 0 ? visible[1].map((match) => <MatchRow key={match.id} match={match} today={today} />) : <p className="px-4 py-6 text-sm text-muted">No stored fixture for this selection. Past fixtures still marked scheduled are not shown as upcoming.</p>}
          {data.archive.pastScheduled > 0 ? <p className="px-4 py-3 text-xs text-muted">{number(data.archive.pastScheduled)} past fixtures are still marked scheduled. Their results are not stored.</p> : null}
        </section>

        <section className="rounded-2xl border border-border bg-card p-4 xl:col-span-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">League standings</h2>
            {data.standingsHref ? <Link href={data.standingsHref} className="text-sm text-primary">View full table</Link> : null}
          </div>
          <p className="mt-1 text-sm text-foreground">{data.standingsTitle}</p>
          <p className="mt-1 text-xs text-muted">{data.standingsNote || "No verified table is available for the selected competition."}</p>
          {data.standings.length > 0 ? (
            <table className="mt-3 w-full text-left text-sm">
              <thead className="text-xs text-muted"><tr><th className="py-2">#</th><th>Club</th><th>P</th><th>W</th><th>D</th><th>L</th><th>GD</th><th>Pts</th></tr></thead>
              <tbody>
                {data.standings.map((row, index) => (
                  <tr key={row.team} className="border-t border-border">
                    <td className="py-2 tabular-nums text-muted">{index + 1}</td>
                    <td className="max-w-32 truncate">{row.team}</td>
                    <td className="tabular-nums">{row.played}</td>
                    <td className="tabular-nums">{row.wins}</td>
                    <td className="tabular-nums">{row.draws}</td>
                    <td className="tabular-nums">{row.losses}</td>
                    <td className="tabular-nums">{row.goalDifference}</td>
                    <td className="font-semibold tabular-nums">{row.points}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </section>

        <section className="rounded-2xl border border-border bg-card p-4 xl:col-span-6">
          <div className="flex items-center justify-between"><h2 className="text-lg font-semibold">Featured players</h2><Link href="/players" className="text-sm text-primary">View all</Link></div>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            {data.players.slice(0, 3).map((player) => <PersonCard key={player.id} item={player} />)}
          </div>
          {data.players.length === 0 ? <p className="mt-3 text-sm text-muted">No player profile is stored.</p> : null}
        </section>

        <section className="rounded-2xl border border-border bg-card p-4 xl:col-span-6">
          <div className="flex items-center justify-between"><h2 className="text-lg font-semibold">Latest transfers</h2><Link href="/transfers" className="text-sm text-primary">View all</Link></div>
          <ul className="mt-3 space-y-2">
            {data.transfers.map((item) => (
              <li key={item.id}><Link href={item.href} className="block rounded-xl border border-border px-3 py-2 hover:border-primary"><span className="text-sm">{item.name}</span><span className="block text-xs text-muted">{item.detail ?? "Date not stored"}</span></Link></li>
            ))}
          </ul>
          {data.transfers.length === 0 ? <p className="mt-3 text-sm text-muted">No verified transfer is stored.</p> : null}
        </section>

        <section className="rounded-2xl border border-border bg-card p-4 xl:col-span-7">
          <div className="flex items-center justify-between"><h2 className="text-lg font-semibold">Featured competitions</h2><Link href="/competitions" className="text-sm text-primary">View all</Link></div>
          <ul className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">
            {data.competitions.map((item) => (
              <li key={item.id}><Link href={item.href ?? "/competitions"} className="flex h-28 flex-col items-center justify-center gap-2 rounded-xl border border-border bg-elevated px-2 text-center hover:border-primary"><EntityImage asset={item.asset} kind="competition" name={item.name} size={42} fit="contain" /><span className="line-clamp-2 text-sm">{item.name}</span></Link></li>
            ))}
          </ul>
        </section>

        <section className="rounded-2xl border border-border bg-card p-4 xl:col-span-5">
          <div className="flex items-center justify-between"><h2 className="text-lg font-semibold">Stadiums</h2><Link href="/stadiums" className="text-sm text-primary">View all</Link></div>
          <ul className="mt-3 space-y-2">
            {data.stadiums.slice(0, 4).map((item) => (
              <li key={item.id}><Link href={item.href ?? "/stadiums"} className="block rounded-xl border border-border px-3 py-2 hover:border-primary"><span className="text-sm">{item.name}</span><span className="block text-xs text-muted">{item.detail ?? "City not stored"} · Photograph not stored</span></Link></li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}

function PersonCard({ item }: { item: HomeEntity }) {
  return (
    <Link href={item.href ?? "/players"} className="overflow-hidden rounded-xl border border-border bg-elevated hover:border-primary">
      <div className="flex h-36 items-end bg-[#17212E] p-3">
        <EntityImage asset={item.asset} kind="player" name={item.name} size={96} fit="cover" />
      </div>
      <p className="px-3 py-2 text-sm font-medium">{item.name}</p>
      {item.detail ? <p className="px-3 pb-3 text-xs text-muted">{item.detail}</p> : null}
    </Link>
  );
}
