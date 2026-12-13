import { connection } from "next/server";
import Link from "next/link";
import { ErrorState } from "@/components/ui/states";
import { loadLegends } from "@/lib/football/heritage-centre";

export const instant = false;

export default async function LegendsPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string }> }) {
  await connection();
  const params = await searchParams;
  const page = Math.max(1, Number(params.page) || 1);
  const data = await loadLegends({ q: params.q ?? null, page }).catch(() => null);
  if (!data) return <ErrorState title="Legends unavailable" detail="Stored legend records could not be loaded." />;
  return (
    <div className="space-y-5">
      <header>
        <p className="text-xs font-medium tracking-[0.16em] text-gold uppercase">Legends</p>
        <h1 className="font-display text-4xl tracking-tight">Legends</h1>
        <p className="mt-1 text-sm text-muted">{data.total} designated legends. A stored player, portrait, or appearance is not a legend designation.</p>
      </header>
      {data.total > 0 ? (
        <form className="flex gap-2" method="get">
          <input className="min-w-48 flex-1 rounded-lg border border-border bg-card px-3 py-1.5 text-sm" name="q" defaultValue={params.q ?? ""} aria-label="Search legends" placeholder="Search legends" />
          <button className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-background" type="submit">Search</button>
        </form>
      ) : null}
      {data.legends.length === 0 ? <p className="text-sm text-muted">No legend is designated.</p> : (
        <ul className="space-y-2">{data.legends.map((row) => <li key={row.id} className="rounded-2xl border border-border bg-card px-3 py-2 text-sm"><Link className="hover:text-primary" href={`/legends/${row.id}`}>{row.title}</Link><span className="block text-xs text-faint">{row.date ?? "Date not stored"}</span></li>)}</ul>
      )}
      <div className="flex gap-3 text-sm">
        {page > 1 ? <Link className="text-primary" href={`/legends?page=${page - 1}${params.q ? `&q=${encodeURIComponent(params.q)}` : ""}`}>Previous</Link> : null}
        {data.hasNext ? <Link className="text-primary" href={`/legends?page=${page + 1}${params.q ? `&q=${encodeURIComponent(params.q)}` : ""}`}>Next</Link> : null}
      </div>
    </div>
  );
}
