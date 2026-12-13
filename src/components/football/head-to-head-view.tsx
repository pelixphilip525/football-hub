import Link from "next/link";
import { EntityImage } from "@/components/football/entity-image";
import type { loadHeadToHead } from "@/lib/football/rivalry-centre";

type Data = NonNullable<Awaited<ReturnType<typeof loadHeadToHead>>>;

function fact(label: string, value: string) {
  return <p className="rounded-2xl border border-border bg-card p-3 text-sm"><span className="block text-xs text-faint">{label}</span><span className="font-display text-2xl tabular-nums">{value}</span></p>;
}

function rate(value: number | null) {
  return value == null ? "Not stored" : value.toLocaleString("en-GB", { maximumFractionDigits: 2, minimumFractionDigits: 2 });
}

export function HeadToHeadView({ data }: { data: Data }) {
  const { left, right, summary: stats } = data;
  const href = (team: { kind: string; slug: string }) => `${team.kind === "national" ? "/national-teams" : "/clubs"}/${team.slug}`;
  const bars = [
    { label: left.name, value: stats.winsA },
    { label: "Draws", value: stats.draws },
    { label: right.name, value: stats.winsB },
  ];
  const max = Math.max(1, ...bars.map((row) => row.value));
  return (
    <article className="space-y-5">
      <header className="rounded-3xl border border-border bg-card p-5">
        <p className="text-xs tracking-[0.14em] text-gold uppercase">{data.designation ? "Verified rivalry" : "Head-to-head"}</p>
        <h1 className="mt-3 grid items-center gap-3 sm:grid-cols-[1fr_auto_1fr]">
          <Link className="flex min-w-0 items-center gap-2 hover:text-primary" href={href(left)}><EntityImage asset={null} kind={left.kind === "national" ? "national_team" : "club"} name={left.name} size={40} fit="contain" /><span className="truncate font-display text-2xl">{left.name}</span></Link>
          <span className="text-center text-xs text-faint">Stored meetings</span>
          <Link className="flex min-w-0 items-center justify-end gap-2 hover:text-primary" href={href(right)}><span className="truncate text-right font-display text-2xl">{right.name}</span><EntityImage asset={null} kind={right.kind === "national" ? "national_team" : "club"} name={right.name} size={40} fit="contain" /></Link>
        </h1>
        <p className="mt-3 text-sm text-muted">{data.designation?.name ?? "No rivalry name is stored."} {left.country ?? "Country not stored"} · {right.country ?? "Country not stored"}</p>
        <p className="mt-1 text-sm text-muted">{data.designation?.description ?? "No historical background is stored."}</p>
        {left.kind === right.kind ? <p className="mt-2 text-sm"><Link className="text-primary" href={`/comparisons/${left.kind === "national" ? "national" : "club"}/${[left.slug, right.slug].sort().join("__vs__")}`}>Compare these teams</Link></p> : null}
      </header>
      {left.kind !== right.kind ? <p className="text-sm text-muted">Choose two clubs or two national teams. Mixed pairs are not compared.</p> : (
        <>
          <p className="text-xs text-faint">Calculated from stored finished matches with both regulation scores. Penalty shootout goals are excluded. Matches with a missing score are excluded from the totals. Coverage {stats.earliest ?? "not stored"} – {stats.latest ?? "not stored"}. This is not a complete all-time record.{data.capped ? " The latest 500 stored meetings are included." : ""}</p>
          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {fact("Recorded meetings", String(stats.recorded))}
            {fact("Eligible matches", String(stats.eligible))}
            {fact("Excluded", String(stats.excluded))}
            {fact("Shootouts noted", String(stats.shootouts))}
            {fact(left.name, String(stats.winsA))}
            {fact("Draws", String(stats.draws))}
            {fact(right.name, String(stats.winsB))}
            {fact("Goals per match", rate(stats.goalsPerMatch))}
            {fact(`${left.name} goals`, String(stats.goalsA))}
            {fact(`${right.name} goals`, String(stats.goalsB))}
            {fact(`${left.name} clean sheets`, String(stats.cleanA))}
            {fact(`${right.name} clean sheets`, String(stats.cleanB))}
          </section>
          <section className="rounded-3xl border border-border bg-card p-4">
            <h2 className="font-display text-xl">Regulation results</h2>
            <table className="mt-3 w-full text-left text-sm"><caption className="sr-only">Regulation wins and draws</caption><tbody>{bars.map((row) => <tr key={row.label} className="border-t border-border"><th className="py-1 font-normal">{row.label}</th><td className="py-1 text-right tabular-nums">{row.value}</td></tr>)}</tbody></table>
            <div className="mt-3 space-y-2" aria-hidden="true">{bars.map((row) => <div key={row.label}><div className="mb-1 text-xs text-faint">{row.label}</div><div className="h-1.5 rounded bg-background"><div className="h-1.5 rounded bg-primary" style={{ width: `${(row.value / max) * 100}%` }} /></div></div>)}</div>
          </section>
          <section className="grid gap-3 md:grid-cols-2">
            <p className="rounded-2xl border border-border bg-card p-3 text-sm"><span className="block text-xs text-faint">{left.name} at home</span>{stats.home.winsA} {stats.home.winsA === 1 ? "win" : "wins"} from {stats.home.playedA} eligible home matches</p>
            <p className="rounded-2xl border border-border bg-card p-3 text-sm"><span className="block text-xs text-faint">{right.name} at home</span>{stats.home.winsB} {stats.home.winsB === 1 ? "win" : "wins"} from {stats.home.playedB} eligible home matches</p>
            <p className="rounded-2xl border border-border bg-card p-3 text-sm"><span className="block text-xs text-faint">{left.name} away</span>{stats.winsA - stats.home.winsA} {stats.winsA - stats.home.winsA === 1 ? "win" : "wins"} from {stats.home.playedB} eligible away matches</p>
            <p className="rounded-2xl border border-border bg-card p-3 text-sm"><span className="block text-xs text-faint">{right.name} away</span>{stats.winsB - stats.home.winsB} {stats.winsB - stats.home.winsB === 1 ? "win" : "wins"} from {stats.home.playedA} eligible away matches</p>
            <p className="rounded-2xl border border-border bg-card p-3 text-sm"><span className="block text-xs text-faint">Biggest {left.name} win</span>{stats.biggestA ? <Link className="hover:text-primary" href={`/matches/${stats.biggestA.id}`}>{stats.biggestA.score}</Link> : "Not stored"}</p>
            <p className="rounded-2xl border border-border bg-card p-3 text-sm"><span className="block text-xs text-faint">Biggest {right.name} win</span>{stats.biggestB ? <Link className="hover:text-primary" href={`/matches/${stats.biggestB.id}`}>{stats.biggestB.score}</Link> : "Not stored"}</p>
            <p className="rounded-2xl border border-border bg-card p-3 text-sm md:col-span-2"><span className="block text-xs text-faint">Highest-scoring meeting</span>{stats.highest ? <Link className="hover:text-primary" href={`/matches/${stats.highest.id}`}>{stats.highest.score} · {stats.highest.goals} regulation goals</Link> : "Not stored"}</p>
          </section>
          <section>
            <h2 className="font-display text-xl">Competition and season</h2>
            {stats.competitions.length === 0 ? <p className="mt-2 text-sm text-muted">No eligible match is stored.</p> : (
              <div className="mt-3 overflow-x-auto rounded-2xl border border-border">
                <table className="w-full min-w-[36rem] text-left text-sm"><thead className="text-xs text-faint"><tr><th className="px-3 py-2">Competition</th><th className="px-3 py-2">Played</th><th className="px-3 py-2">{left.name}</th><th className="px-3 py-2">Draws</th><th className="px-3 py-2">{right.name}</th><th className="px-3 py-2">Goals</th></tr></thead><tbody>{stats.competitions.map((row) => <tr key={`${row.slug}-${row.season}`} className="border-t border-border"><td className="px-3 py-2"><Link className="hover:text-primary" href={`/competitions/${row.slug}?season=${encodeURIComponent(row.season)}`}>{row.competition} · {row.season}</Link></td><td className="px-3 py-2 tabular-nums">{row.played}</td><td className="px-3 py-2 tabular-nums">{row.winsA}</td><td className="px-3 py-2 tabular-nums">{row.draws}</td><td className="px-3 py-2 tabular-nums">{row.winsB}</td><td className="px-3 py-2 tabular-nums">{row.goals}</td></tr>)}</tbody></table>
              </div>
            )}
          </section>
          <section>
            <h2 className="font-display text-xl">Recent stored meetings</h2>
            {data.recent.length === 0 ? <p className="mt-2 text-sm text-muted">No meeting is stored.</p> : <ul className="mt-3 space-y-2">{data.recent.map((row) => <li key={row.id} className="text-sm"><Link className="hover:text-primary" href={`/matches/${row.id}`}>{row.kickoff?.slice(0, 10) ?? "Date not stored"} · {row.homeFt == null || row.awayFt == null ? "Score not stored" : `${row.homeFt}–${row.awayFt}`} · {row.competition}</Link></li>)}</ul>}
          </section>
        </>
      )}
    </article>
  );
}
