import { connection } from "next/server";
import Link from "next/link";
import { ErrorState } from "@/components/ui/states";
import { StatisticsDashboard } from "@/components/football/statistics-dashboard";
import { loadStatistics, loadStatisticsOptions, readStatisticsFilters } from "@/lib/football/statistics-centre";

export const instant = false;

export default async function StatisticsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await connection();
  const params = await searchParams;
  const filters = readStatisticsFilters(params);
  const [data, options] = await Promise.all([
    loadStatistics(filters).catch(() => null),
    loadStatisticsOptions().catch(() => null),
  ]);
  if (!data || !options) return <ErrorState title="Statistics unavailable" detail="Stored match statistics could not be calculated." />;
  return (
    <div className="space-y-5">
      <header>
        <p className="text-xs font-medium tracking-[0.16em] text-gold uppercase">Statistics</p>
        <h1 className="font-display text-4xl tracking-tight">Statistics</h1>
        <p className="mt-1 text-sm"><Link className="text-primary" href={`/rankings${params.competition || params.season ? `?${new URLSearchParams({ ...(params.competition ? { competition: params.competition } : {}), ...(params.season ? { season: params.season } : {}) }).toString()}` : ""}`}>Calculated rankings</Link></p>
      </header>
      <form className="flex flex-wrap gap-2" method="get">
        {options.competitions.length > 0 ? <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="competition" defaultValue={params.competition ?? ""} aria-label="Competition"><option value="">All competitions</option>{options.competitions.map((item) => <option key={item.slug} value={item.slug}>{item.name}</option>)}</select> : null}
        {options.seasons.length > 0 ? <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="season" defaultValue={params.season ?? ""} aria-label="Season"><option value="">All seasons</option>{options.seasons.map((item) => <option key={item.label} value={item.label}>{item.label}</option>)}</select> : null}
        {options.countries.length > 0 ? <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="country" defaultValue={params.country ?? ""} aria-label="Country"><option value="">All countries</option>{options.countries.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select> : null}
        {options.clubs.length > 0 ? <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="club" defaultValue={params.club ?? ""} aria-label="Club"><option value="">All clubs</option>{options.clubs.map((item) => <option key={item.slug} value={item.slug}>{item.name}</option>)}</select> : null}
        {options.nationals.length > 0 ? <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="team" defaultValue={params.team ?? ""} aria-label="National team"><option value="">All national teams</option>{options.nationals.map((item) => <option key={item.slug} value={item.slug}>{item.name}</option>)}</select> : null}
        <input className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" type="date" name="from" defaultValue={params.from ?? ""} aria-label="From date" />
        <input className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" type="date" name="to" defaultValue={params.to ?? ""} aria-label="To date" />
        <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="side" defaultValue={params.side ?? ""} aria-label="Home or away"><option value="">Home and away</option><option value="home">Home</option><option value="away">Away</option></select>
        <button className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-background" type="submit">Filter</button>
      </form>
      <StatisticsDashboard data={data} />
    </div>
  );
}
