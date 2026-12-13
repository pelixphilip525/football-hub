import Link from "next/link";
import type { loadStatistics } from "@/lib/football/statistics-centre";
import { RATE_SAMPLE, SIDE_SAMPLE } from "@/lib/football/statistics-centre";

type Data = Awaited<ReturnType<typeof loadStatistics>>;

function number(value: number | null, digits = 0) {
  if (value == null) return "Not stored";
  return value.toLocaleString("en-GB", { maximumFractionDigits: digits, minimumFractionDigits: digits });
}

function fact(label: string, value: string) {
  return <p className="rounded-2xl border border-border bg-card p-3 text-sm"><span className="block text-xs text-faint">{label}</span><span className="font-display text-2xl tabular-nums">{value}</span></p>;
}

function Bars({ title, rows }: { title: string; rows: Array<{ label: string; value: number; href?: string }> }) {
  const max = Math.max(1, ...rows.map((row) => row.value));
  return (
    <section className="rounded-3xl border border-border bg-card p-4">
      <h2 className="font-display text-xl">{title}</h2>
      {rows.length === 0 ? <p className="mt-2 text-sm text-muted">No stored values in this filter.</p> : (
        <>
          <table className="mt-3 w-full text-left text-sm">
            <caption className="sr-only">{title}</caption>
            <tbody>
              {rows.map((row) => <tr key={row.label} className="border-t border-border"><th className="py-1 pr-3 font-normal">{row.href ? <Link className="hover:text-primary" href={row.href}>{row.label}</Link> : row.label}</th><td className="py-1 text-right tabular-nums">{number(row.value)}</td></tr>)}
            </tbody>
          </table>
          <div className="mt-3 space-y-2" aria-hidden="true">
            {rows.map((row) => <div key={row.label}><div className="mb-1 flex justify-between text-xs text-faint"><span className="truncate">{row.label}</span><span>{number(row.value)}</span></div><div className="h-1.5 rounded bg-background"><div className="h-1.5 rounded bg-primary" style={{ width: `${(row.value / max) * 100}%` }} /></div></div>)}
          </div>
        </>
      )}
    </section>
  );
}

function Rank({ title, rows, digits = 0, suffix = "" }: { title: string; rows: Data["rankings"]["goals"]; digits?: number; suffix?: string }) {
  return (
    <section className="rounded-2xl border border-border bg-card p-4">
      <h2 className="font-display text-lg">{title}</h2>
      {rows.length === 0 ? <p className="mt-2 text-sm text-muted">No team reaches the minimum sample.</p> : (
        <ol className="mt-2 space-y-1 text-sm">
          {rows.map((row, index) => <li key={row.slug} className="flex justify-between gap-3 border-t border-border py-1"><span><span className="mr-2 text-faint tabular-nums">{index + 1}</span><Link className="hover:text-primary" href={row.kind === "national" ? `/national-teams/${row.slug}` : `/clubs/${row.slug}`}>{row.name}</Link></span><span className="tabular-nums">{number(row.value, digits)}{suffix}</span></li>)}
        </ol>
      )}
    </section>
  );
}

export function StatisticsDashboard({ data }: { data: Data }) {
  const summary = data.summary;
  return (
    <div className="space-y-5">
      <p className="text-sm text-muted">Calculated from stored regulation scores. Penalty shootout goals are not included. Missing scores are excluded, not treated as zero. This is not an official provider ranking{data.singleCompetition ? " for the selected competition." : ", and stored competitions are not combined into one official table."}</p>
      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {fact("Stored matches", number(summary.matches))}
        {fact("Finished", number(summary.finished))}
        {fact("Scored matches", number(summary.scored))}
        {fact("Regulation goals", summary.goals == null ? "Not stored" : number(summary.goals))}
        {fact("Goals per scored match", summary.goalsPerMatch == null ? "Not stored" : number(summary.goalsPerMatch, 2))}
        {fact("Home wins", number(summary.homeWins))}
        {fact("Away wins", number(summary.awayWins))}
        {fact("Draws", number(summary.draws))}
      </section>
      <p className="text-xs text-faint">{summary.competitions} competitions · {summary.seasons} seasons · {summary.clubs} clubs · {summary.nationals} national teams. {summary.finishedUnscored} finished matches have a missing regulation score and are excluded. {summary.notPlayed} postponed, abandoned, cancelled, or suspended matches are excluded. {summary.shootouts} matches have a stored shootout, which is not added to the goal total. Denominator for rates is {number(summary.scored)} scored matches.</p>
      <div className="grid gap-4 lg:grid-cols-2">
        <Bars title="Competition coverage" rows={data.competitions.map((row) => ({ label: row.label, value: row.scored, href: row.slug ? `/competitions/${row.slug}` : undefined }))} />
        <Bars title="Season coverage" rows={data.seasons.map((row) => ({ label: row.label, value: row.scored }))} />
        <Bars title="Goals in a match" rows={data.goals.map((row) => ({ label: row.bucket, value: row.n }))} />
        <Bars title="Home, away, and draws" rows={[{ label: "Home wins", value: summary.homeWins }, { label: "Away wins", value: summary.awayWins }, { label: "Draws", value: summary.draws }]} />
      </div>
      <Bars title="Goals by season" rows={data.trend.map((row) => ({ label: row.label, value: row.goals }))} />
      <section>
        <h2 className="font-display text-xl">Highest-scoring stored matches</h2>
        {data.highest.length === 0 ? <p className="mt-2 text-sm text-muted">No scored match is stored for this filter.</p> : <ul className="mt-2 space-y-1 text-sm">{data.highest.map((match) => <li key={match.id}><Link className="hover:text-primary" href={`/matches/${match.id}`}>{match.label}</Link><span className="text-faint"> · {match.goals} regulation goals · {match.competition}</span></li>)}</ul>}
      </section>
      <section className="space-y-2">
        <h2 className="font-display text-xl">Calculated rankings</h2>
        <p className="text-xs text-faint">Counting and rate lists need at least {RATE_SAMPLE} scored matches. Home and away lists need at least {SIDE_SAMPLE} scored matches on that side. Goals conceded are compared per scored match so a short record is not ranked ahead of a longer one.</p>
        <div className="grid gap-3 md:grid-cols-2">
          <Rank title="Most goals scored" rows={data.rankings.goals} />
          <Rank title="Fewest goals conceded per match" rows={data.rankings.conceded} digits={2} />
          <Rank title="Goals per match" rows={data.rankings.perMatch} digits={2} />
          <Rank title="Clean sheets" rows={data.rankings.cleanSheets} />
          <Rank title="Wins" rows={data.rankings.wins} />
          <Rank title="Win percentage" rows={data.rankings.winRate.map((row) => ({ ...row, value: row.value * 100 }))} digits={1} suffix="%" />
          <Rank title="Home win percentage" rows={data.rankings.home.map((row) => ({ ...row, value: row.value * 100 }))} digits={1} suffix="%" />
          <Rank title="Away win percentage" rows={data.rankings.away.map((row) => ({ ...row, value: row.value * 100 }))} digits={1} suffix="%" />
        </div>
      </section>
      <section className="rounded-2xl border border-border bg-card p-4">
        <h2 className="font-display text-xl">Recent form</h2>
        {data.form.length === 0 ? <p className="mt-2 text-sm text-muted">Choose a club or national team to see its latest stored results. A missing score is not shown as a win, draw, or loss.</p> : <ul className="mt-2 space-y-1 text-sm">{data.form.map((item) => <li key={item.id}><span className="mr-2 inline-block w-4 text-gold">{item.mark ?? "–"}</span><Link className="hover:text-primary" href={`/matches/${item.id}`}>{item.label}</Link></li>)}</ul>}
      </section>
      <section className="rounded-2xl border border-border bg-card p-4 text-sm text-muted">
        <h2 className="font-display text-xl text-foreground">Player and coach statistics</h2>
        <p className="mt-2">{data.people.players === 0 ? "No player statistics are stored. Appearances are not calculated from squad memberships." : `${data.people.players} player statistic rows are stored.`}</p>
        <p>{data.people.coaches === 0 ? "No coaching record is stored. Club results are not counted as a coaching record." : `${data.people.coaches} coaching statistic rows are stored.`}</p>
      </section>
    </div>
  );
}
