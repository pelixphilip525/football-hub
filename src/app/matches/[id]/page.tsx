import { connection } from "next/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { EntityImage } from "@/components/football/entity-image";
import { FavoriteBar } from "@/components/football/favorite-bar";
import { formatUtcDay } from "@/lib/football/homepage";
import { pairSlug } from "@/lib/football/head-to-head";
import { isMatchId, loadMatchDetail } from "@/lib/football/match-centre";

export const instant = false;

const TABS = ["overview", "timeline", "lineups", "statistics", "head-to-head", "standings", "related"] as const;

export default async function MatchPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  await connection();
  const { id } = await params;
  if (!isMatchId(id)) notFound();
  const query = await searchParams;
  const tab = TABS.includes(query.tab as typeof TABS[number]) ? query.tab! : "overview";
  const match = await loadMatchDetail(id, new Date()).catch(() => null);
  if (!match) notFound();
  return (
    <article className="space-y-5">
      <header className="rounded-3xl border border-border bg-card p-5">
        <p className="text-xs tracking-[0.14em] text-primary uppercase"><Link href={`/competitions/${match.competitionSlug}?season=${encodeURIComponent(match.seasonLabel)}`}>{match.competition}</Link>{match.season ? ` · ${match.season}` : ""}</p>
        <p className="mt-1 text-sm text-muted">{match.round ?? "Round not stored"} · {match.relation === "historical" ? "Historical fixture" : match.relation === "today" ? "Stored for today" : "Future stored fixture"}</p>
        <div className="mt-4 grid grid-cols-[1fr_auto_1fr] items-center gap-3">
          <div className="flex min-w-0 items-center gap-2"><EntityImage asset={null} kind={match.homeKind === "national" ? "national_team" : "club"} name={match.home} size={40} fit="contain" /><h1 className="truncate font-display text-2xl sm:text-3xl"><Link href={`${match.homeKind === "national" ? "/national-teams" : "/clubs"}/${match.homeSlug}`}>{match.home}</Link></h1></div>
          <p className="font-display text-4xl tabular-nums">{match.score ?? "–"}</p>
          <div className="flex min-w-0 items-center justify-end gap-2"><h1 className="truncate text-right font-display text-2xl sm:text-3xl"><Link href={`${match.awayKind === "national" ? "/national-teams" : "/clubs"}/${match.awaySlug}`}>{match.away}</Link></h1><EntityImage asset={null} kind={match.awayKind === "national" ? "national_team" : "club"} name={match.away} size={40} fit="contain" /></div>
        </div>
        <p className="mt-3 text-sm capitalize text-muted">{match.live ? "Live" : match.status} · {match.date ? formatUtcDay(match.date, "long") : "Date unavailable"}{match.time ? ` · ${match.time} UTC` : " · Kickoff time not confirmed"}</p>
        <div className="mt-3"><FavoriteBar kind="match" entityId={match.id} returnPath={`/matches/${match.id}`} /></div>
      </header>
      <nav className="flex gap-2 overflow-x-auto text-sm" aria-label="Match sections">
        {TABS.map((item) => (
          <Link key={item} href={item === "overview" ? `/matches/${match.id}` : `/matches/${match.id}?tab=${item}`} className={`shrink-0 rounded-full border px-3 py-1 capitalize ${tab === item ? "border-primary bg-primary text-background" : "border-border"}`} aria-current={tab === item ? "page" : undefined}>{item.replaceAll("-", " ")}</Link>
        ))}
      </nav>
      {tab === "overview" ? (
        <section className="grid gap-3 md:grid-cols-2">
          <div className="rounded-2xl border border-border bg-card p-4 text-sm">
            <h2 className="font-display text-xl">Score</h2>
            <p className="mt-2">Regulation {match.scores.regulation ?? "not stored"}</p>
            <p>Extra time {match.scores.extraTime ?? "not stored"}</p>
            <p>Penalties {match.scores.penalties ?? "not stored"}</p>
          </div>
          <div className="rounded-2xl border border-border bg-card p-4 text-sm">
            <h2 className="font-display text-xl">Venue</h2>
            <p className="mt-2">{match.stadiumSlug ? <Link className="hover:text-primary" href={`/stadiums/${match.stadiumSlug}`}>{match.stadium}</Link> : (match.stadium ?? "Stadium not stored")}{match.city ? ` · ${match.city}` : ""}</p>
            <p className="mt-2 text-faint">Record updated {match.updatedAt.slice(0, 16).replace("T", " ")} UTC</p>
          </div>
        </section>
      ) : null}
      {tab === "timeline" ? <p className="text-sm text-muted">{match.availability.events === 0 ? "No match events are stored." : `${match.availability.events} events are stored.`}</p> : null}
      {tab === "lineups" ? <p className="text-sm text-muted">{match.availability.lineups === 0 ? "No lineups are stored." : `${match.availability.lineups} lineups are stored.`}</p> : null}
      {tab === "statistics" ? <p className="text-sm text-muted">{match.availability.statistics === 0 ? "No player match statistics are stored." : `${match.availability.statistics} player statistic rows are stored.`}</p> : null}
      {tab === "head-to-head" ? (
        <div className="space-y-2">
          {match.homeSlug && match.awaySlug && match.homeKind === match.awayKind ? <p className="text-sm"><Link className="text-primary" href={`/rivalries/${pairSlug(match.homeSlug, match.awaySlug)}`}>Open the stored head-to-head</Link></p> : null}
          {match.h2h.length === 0 ? <p className="text-sm text-muted">No other finished meeting between these teams is stored.</p> : (
            <ul className="space-y-2 text-sm">{match.h2h.map((item) => <li key={item.id}><Link className="underline" href={`/matches/${item.id}`}>{item.date ?? "Date unavailable"} · {item.label}</Link></li>)}</ul>
          )}
        </div>
      ) : null}
      {tab === "standings" ? <p className="text-sm text-muted">Official standings rows are not stored for this match. <Link className="text-primary" href={`/competitions/${match.competitionSlug}?tab=standings&season=${encodeURIComponent(match.seasonLabel)}`}>Open the competition table</Link>.</p> : null}
      {tab === "related" ? (
        match.related.length === 0 ? <p className="text-sm text-muted">No other match is stored in this season.</p> : (
          <ul className="space-y-2 text-sm">{match.related.map((item) => <li key={item.id}><Link className="underline" href={`/matches/${item.id}`}>{item.date ?? "Date unavailable"} · {item.label}</Link></li>)}</ul>
        )
      ) : null}
    </article>
  );
}
