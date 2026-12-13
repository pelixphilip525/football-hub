import { connection } from "next/server";
import Link from "next/link";
import { ErrorState } from "@/components/ui/states";
import { loadAwardsDirectory } from "@/lib/football/heritage-centre";

export const instant = false;

export default async function AwardsPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  await connection();
  const params = await searchParams;
  const data = await loadAwardsDirectory({ q: params.q ?? null }).catch(() => null);
  if (!data) return <ErrorState title="Awards unavailable" detail="Stored awards could not be loaded." />;
  const searchable = data.awards.length + data.trophies.length > 0 || Boolean(params.q);
  return (
    <div className="space-y-5">
      <header>
        <p className="text-xs font-medium tracking-[0.16em] text-gold uppercase">Awards</p>
        <h1 className="font-display text-4xl tracking-tight">Awards</h1>
        <p className="mt-1 text-sm text-muted">{data.awards.length} awards · {data.trophies.length} trophies · {data.winners} winners · {data.honours} team honours · {data.champions} stored champions.</p>
      </header>
      {searchable ? (
        <form className="flex gap-2" method="get">
          <input className="min-w-48 flex-1 rounded-lg border border-border bg-card px-3 py-1.5 text-sm" name="q" defaultValue={params.q ?? ""} aria-label="Search awards" placeholder="Search awards" />
          <button className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-background" type="submit">Search</button>
        </form>
      ) : null}
      <section>
        <h2 className="font-display text-2xl">Awards</h2>
        {data.awards.length === 0 ? <p className="mt-2 text-sm text-muted">No award is stored.</p> : <ul className="mt-3 space-y-2">{data.awards.map((row) => <li key={row.slug}><Link className="text-sm hover:text-primary" href={`/awards/${row.slug}`}>{row.name}</Link><span className="block text-xs text-faint">{row.scope}</span></li>)}</ul>}
      </section>
      <section>
        <h2 className="font-display text-2xl">Trophies</h2>
        {data.trophies.length === 0 ? <p className="mt-2 text-sm text-muted">No trophy is stored.</p> : <ul className="mt-3 space-y-2">{data.trophies.map((row) => <li key={row.slug}><Link className="text-sm hover:text-primary" href={`/awards/${row.slug}`}>{row.name}</Link></li>)}</ul>}
      </section>
    </div>
  );
}
