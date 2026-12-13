import { connection } from "next/server";
import Link from "next/link";
import { ErrorState } from "@/components/ui/states";
import { assignRanks } from "@/lib/football/comparison";
import { RATE_SAMPLE, SIDE_SAMPLE, loadStatistics, loadStatisticsOptions, readStatisticsFilters } from "@/lib/football/statistics-centre";

export const instant = false;

function number(value: number, digits = 0, suffix = "") {
  return `${value.toLocaleString("en-GB", { maximumFractionDigits: digits, minimumFractionDigits: digits })}${suffix}`;
}

function List({ title, rows, digits = 0, suffix = "", better = "higher" }: { title: string; rows: Array<{ slug: string; name: string; kind: string; value: number }>; digits?: number; suffix?: string; better?: "higher" | "lower" }) {
  const ranked = assignRanks(rows, better);
  const max = Math.max(...ranked.map((row) => row.value), 1);
  return (
    <section className="rounded-2xl border border-border bg-card p-4">
      <h2 className="font-display text-lg">{title}</h2>
      {ranked.length === 0 ? <p className="mt-2 text-sm text-muted">No team reaches the minimum sample.</p> : (
        <ol className="mt-2 space-y-1 text-sm">
          {ranked.map((row) => (
            <li key={row.slug} className="border-t border-border py-1">
              <div className="flex justify-between gap-3"><span><span className="mr-2 tabular-nums text-faint">{row.rank}</span><Link className="hover:text-primary" href={row.kind === "national" ? `/national-teams/${row.slug}` : `/clubs/${row.slug}`}>{row.name}</Link></span><span className="tabular-nums">{number(row.value, digits, suffix)}</span></div>
              <div className="mt-1 h-1.5 rounded bg-background" aria-hidden="true"><div className="h-1.5 rounded bg-primary" style={{ width: `${Math.max(0, (row.value / max) * 100)}%` }} /></div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export default async function RankingsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await connection();
  const params = await searchParams;
  const filters = readStatisticsFilters(params);
  const [data, options] = await Promise.all([loadStatistics(filters).catch(() => null), loadStatisticsOptions().catch(() => null)]);
  if (!data || !options) return <ErrorState title="Rankings unavailable" detail="Stored rankings could not be calculated." />;
  return (
    <div className="space-y-5">
      <header>
        <p className="text-xs font-medium tracking-[0.16em] text-gold uppercase">Rankings</p>
        <h1 className="font-display text-4xl tracking-tight">Rankings</h1>
        <p className="mt-1 text-sm text-muted">Calculated from stored regulation scores. This is not an official ranking, FIFA ranking, or UEFA coefficient. Tied values share a rank, and the next rank skips.</p>
      </header>
      <form className="flex flex-wrap gap-2" method="get">
        <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="competition" defaultValue={params.competition ?? ""} aria-label="Competition"><option value="">All competitions</option>{options.competitions.map((item) => <option key={item.slug} value={item.slug}>{item.name}</option>)}</select>
        <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="season" defaultValue={params.season ?? ""} aria-label="Season"><option value="">All seasons</option>{options.seasons.map((item) => <option key={item.label} value={item.label}>{item.label}</option>)}</select>
        <button className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-background" type="submit">Filter</button>
      </form>
      <p className="text-xs text-faint">Counting and rate lists need at least {RATE_SAMPLE} scored matches. Home and away lists need at least {SIDE_SAMPLE} scored matches on that side. Goals conceded are ranked per scored match. Missing scores are excluded. Shootout goals are not included.</p>
      <div className="grid gap-3 md:grid-cols-2">
        <List title="Most goals scored" rows={data.rankings.goals} />
        <List title="Fewest goals conceded per match" rows={data.rankings.conceded} digits={2} better="lower" />
        <List title="Goals per match" rows={data.rankings.perMatch} digits={2} />
        <List title="Clean sheets" rows={data.rankings.cleanSheets} />
        <List title="Win percentage" rows={data.rankings.winRate.map((row) => ({ ...row, value: row.value * 100 }))} digits={1} suffix="%" />
        <List title="Home win percentage" rows={data.rankings.home.map((row) => ({ ...row, value: row.value * 100 }))} digits={1} suffix="%" />
        <List title="Away win percentage" rows={data.rankings.away.map((row) => ({ ...row, value: row.value * 100 }))} digits={1} suffix="%" />
      </div>
      <section className="rounded-2xl border border-border bg-card p-4 text-sm text-muted">
        <h2 className="font-display text-xl text-foreground">Unavailable rankings</h2>
        <p className="mt-2">Player ratings, coach ratings, FIFA rankings, and UEFA coefficients are not stored.</p>
      </section>
    </div>
  );
}
