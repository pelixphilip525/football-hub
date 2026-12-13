import { connection } from "next/server";
import Link from "next/link";
import { dreamViewer } from "@/lib/football/dream-xi-session";
import { listOwnedFavorites } from "@/lib/football/favorites-centre";
import { removeFavoriteAction } from "@/lib/football/favorite-actions";

export const instant = false;

const GROUPS = ["Clubs", "National teams", "Players", "Coaches", "Stadiums", "Competitions", "Matches"] as const;

export default async function FavoritesPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string }> }) {
  await connection();
  const params = await searchParams;
  const viewer = await dreamViewer();
  if (!viewer) return <div className="space-y-3"><h1 className="font-display text-4xl">Favorites</h1><p className="text-sm text-muted">Sign in to save clubs, national teams, players, coaches, stadiums, competitions, and matches.</p><Link className="text-primary" href="/auth/sign-in">Sign in</Link></div>;
  const rows = await listOwnedFavorites(viewer.id).catch(() => null);
  if (!rows) return <p className="text-sm text-muted">Favorites could not be loaded.</p>;
  const q = params.q?.trim().toLowerCase() ?? "";
  const page = Math.max(1, Number(params.page) || 1);
  const filtered = q ? rows.filter((row) => row.label.toLowerCase().includes(q)) : rows;
  return (
    <div className="space-y-5">
      <header>
        <p className="text-xs font-medium tracking-[0.16em] text-gold uppercase">Favorites</p>
        <h1 className="font-display text-4xl tracking-tight">Favorites</h1>
        <p className="mt-1 text-sm text-muted">These belong to the signed-in account. Saving a favorite does not turn on notifications or a live sync.</p>
      </header>
      <form className="flex gap-2" method="get">
        <input className="rounded-lg border border-border bg-card px-3 py-1.5 text-sm" name="q" defaultValue={params.q ?? ""} aria-label="Search favorites" placeholder="Search saved names" />
        <button className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-background" type="submit">Search</button>
      </form>
      <p className="text-xs text-faint">Sorted by name. A favorite belongs only to this account.</p>
      {GROUPS.map((group) => {
        const items = filtered.filter((row) => row.group === group);
        const slice = items.slice((page - 1) * 24, page * 24);
        return (
          <section key={group}>
            <h2 className="font-display text-xl">{group}</h2>
            {items.length === 0 ? <p className="text-sm text-muted">None saved.</p> : slice.length === 0 ? <p className="text-sm text-muted">No more on this page.</p> : <ul className="mt-2 space-y-2">{slice.map((item) => <li key={item.id} className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card px-3 py-2 text-sm"><Link className="hover:text-primary" href={item.href}>{item.label}</Link><form action={removeFavoriteAction}><input type="hidden" name="favoriteId" value={item.id} /><input type="hidden" name="return" value="/favorites" /><button className="text-xs text-primary" type="submit" aria-label={`Remove ${item.label}`}>Remove</button></form></li>)}</ul>}
            {items.length > 24 ? <p className="mt-2 text-xs text-faint"><Link href={`/favorites?page=${page + 1}${q ? `&q=${encodeURIComponent(q)}` : ""}`}>Next</Link></p> : null}
          </section>
        );
      })}
    </div>
  );
}
