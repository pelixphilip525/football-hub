import Link from "next/link";
import { EntityImage } from "@/components/football/entity-image";
import { formatUtcDay } from "@/lib/football/homepage";
import type { MatchCard } from "@/lib/football/match-centre";

export function MatchCardView({ match, scoreDetail, round }: { match: MatchCard; scoreDetail?: string | null; round?: string | null }) {
  return (
    <Link href={`/matches/${match.id}`} className="block rounded-2xl border border-border bg-elevated px-3 py-3 hover:border-primary">
      <div className="flex items-center justify-between gap-2 text-xs text-faint">
        <span className="truncate">{round || match.competition}</span>
        {match.live ? <span className="rounded bg-danger px-1.5 py-0.5 text-white">Live</span> : <span className="capitalize">{match.upcoming ? "Upcoming" : match.status}</span>}
      </div>
      <div className="mt-2 grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-sm">
        <span className="flex min-w-0 items-center gap-2"><EntityImage asset={match.homeAsset} kind="club" name={match.home} size={28} fit="contain" /><span className="truncate">{match.home}</span></span>
        <span className="text-center font-display text-lg tabular-nums">{match.score ?? "–"}{scoreDetail ? <span className="mt-1 block text-[10px] font-sans text-gold">{scoreDetail}</span> : null}</span>
        <span className="flex min-w-0 items-center justify-end gap-2"><span className="truncate text-right">{match.away}</span><EntityImage asset={match.awayAsset} kind="club" name={match.away} size={28} fit="contain" /></span>
      </div>
      <p className="mt-2 text-xs text-muted">{match.date ? formatUtcDay(match.date, "long") : "Date unavailable"}{match.time ? ` · ${match.time} UTC` : ""}</p>
    </Link>
  );
}
