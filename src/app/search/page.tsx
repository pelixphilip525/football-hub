import { connection } from "next/server";
import type { Metadata } from "next";
import Link from "next/link";
import { loadGlobalSearch } from "@/lib/football/global-search";

export const instant = false;
export const metadata: Metadata = { title: "Search", description: "Search stored football records." };

export default async function SearchPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string }> }) {
  await connection();
  const params = await searchParams;
  const page = Math.max(1, Number(params.page) || 1);
  const data = await loadGlobalSearch(params.q ?? "", page).catch(() => null);
  if (!data) return <p className="text-sm text-muted">Search could not be loaded.</p>;
  return (
    <div className="space-y-5">
      <header>
        <h1 className="font-display text-4xl tracking-tight">Search</h1>
        <p className="mt-1 text-sm text-muted">Stored records only. Private squads, favorites, and account details are not included.</p>
      </header>
      <form className="flex gap-2" method="get">
        <input className="w-full rounded-lg border border-border bg-card px-3 py-2" name="q" defaultValue={data.query} aria-label="Search Football Hub" placeholder="Club, player, match, competition" />
        <button className="rounded-lg bg-primary px-3 text-sm font-medium text-background" type="submit">Search</button>
      </form>
      {data.query.length < 2 ? <p className="text-sm text-muted">Enter at least two characters.</p> : <p className="text-xs text-faint">Returned in {data.elapsedMs} ms.</p>}
      {data.groups.map((group) => (
        <section key={group.id}>
          <h2 className="font-display text-xl">{group.title}</h2>
          {group.hits.length === 0 ? <p className="text-sm text-muted">{group.empty}</p> : <ul className="mt-1 space-y-1">{group.hits.map((hit) => <li key={hit.id}><Link className="text-sm hover:text-primary" href={hit.href}>{hit.label}</Link></li>)}</ul>}
        </section>
      ))}
      {data.groups.some((group) => group.hasNext) ? <Link className="text-sm text-primary" href={`/search?q=${encodeURIComponent(data.query)}&page=${page + 1}`}>Next page</Link> : null}
      {page > 1 ? <Link className="ml-3 text-sm text-primary" href={`/search?q=${encodeURIComponent(data.query)}&page=${page - 1}`}>Previous page</Link> : null}
    </div>
  );
}
