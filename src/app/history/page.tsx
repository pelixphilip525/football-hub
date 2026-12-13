import { connection } from "next/server";
import Link from "next/link";
import { ErrorState } from "@/components/ui/states";
import { loadHistoryDirectory } from "@/lib/football/heritage-centre";

export const instant = false;

export default async function HistoryPage({ searchParams }: { searchParams: Promise<{ q?: string; year?: string; page?: string }> }) {
  await connection();
  const params = await searchParams;
  const page = Math.max(1, Number(params.page) || 1);
  const year = /^\d{4}$/.test(params.year ?? "") ? Number(params.year) : null;
  const data = await loadHistoryDirectory({ q: params.q ?? null, year, page }).catch(() => null);
  if (!data) return <ErrorState title="History unavailable" detail="Stored competition history could not be loaded." />;
  return (
    <div className="space-y-5">
      <header>
        <p className="text-xs font-medium tracking-[0.16em] text-gold uppercase">History</p>
        <h1 className="font-display text-4xl tracking-tight">History</h1>
        <p className="mt-1 text-sm text-muted">Stored competition seasons and verified finished matches. A season record is not a trophy.</p>
      </header>
      <form className="flex flex-wrap gap-2" method="get">
        <input className="min-w-48 flex-1 rounded-lg border border-border bg-card px-3 py-1.5 text-sm" name="q" defaultValue={params.q ?? ""} aria-label="Search competitions" placeholder="Search competitions" />
        {data.years.length > 0 ? <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="year" defaultValue={params.year ?? ""} aria-label="Season year"><option value="">All years</option>{data.years.map((item) => <option key={item} value={item}>{item}</option>)}</select> : null}
        <button className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-background" type="submit">Filter</button>
      </form>
      <section>
        <h2 className="font-display text-2xl">Competition archives</h2>
        {data.competitions.length === 0 ? <p className="mt-2 text-sm text-muted">No competition archive is stored.</p> : <ul className="mt-3 space-y-2">{data.competitions.map((row) => <li key={row.slug} className="rounded-2xl border border-border bg-card px-3 py-2 text-sm"><Link className="hover:text-primary" href={`/history/${row.slug}`}>{row.name}</Link><span className="block text-xs text-faint">{row.seasons} stored seasons</span></li>)}</ul>}
      </section>
      <section>
        <h2 className="font-display text-2xl">Timeline</h2>
        {data.milestones.length === 0 ? <p className="mt-2 text-sm text-muted">No historical milestone is stored.</p> : <ul className="mt-3 space-y-2">{data.milestones.map((row) => <li key={row.id} className="text-sm">{row.date ?? "Date not stored"} · {row.title}</li>)}</ul>}
      </section>
      <section>
        <h2 className="font-display text-2xl">Verified matches</h2>
        {year == null ? <p className="mt-2 text-sm text-muted">Choose a season year to list finished matches with both regulation scores.</p> : data.matches.length === 0 ? <p className="mt-2 text-sm text-muted">No verified finished match is stored for {year}.</p> : <ul className="mt-3 space-y-2">{data.matches.map((row) => <li key={row.id}><Link className="text-sm hover:text-primary" href={`/matches/${row.id}`}>{row.kickoff ? new Date(row.kickoff).toISOString().slice(0, 10) : "Date not stored"}</Link></li>)}</ul>}
      </section>
    </div>
  );
}
