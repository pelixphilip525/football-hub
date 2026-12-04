import { connection } from "next/server";
import Link from "next/link";
import { EntityImage } from "@/components/football/entity-image";
import { ErrorState } from "@/components/ui/states";
import { loadClubDirectory } from "@/lib/football/team-centre";

export const instant = false;

function href(input: Record<string, string | null>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(input)) if (value) params.set(key, value);
  const text = params.toString();
  return text ? `/clubs?${text}` : "/clubs";
}

export default async function ClubsPage({ searchParams }: { searchParams: Promise<{ q?: string; country?: string; competition?: string; page?: string }> }) {
  await connection();
  const params = await searchParams;
  const page = Math.max(1, Number(params.page) || 1);
  const data = await loadClubDirectory({ q: params.q ?? null, countryId: params.country ?? null, competitionId: params.competition ?? null, page }).catch(() => null);
  if (!data) return <ErrorState title="Clubs unavailable" detail="Stored clubs could not be loaded." />;
  const base = { q: params.q ?? null, country: params.country ?? null, competition: params.competition ?? null };
  return (
    <div className="space-y-5">
      <header>
        <p className="text-xs font-medium tracking-[0.16em] text-primary uppercase">Clubs</p>
        <h1 className="font-display text-4xl tracking-tight">Clubs</h1>
        <p className="mt-1 text-sm text-muted">{data.total} stored clubs. Competition filters show recorded participation, not current membership.</p>
      </header>
      <form className="flex flex-wrap gap-2" method="get">
        <input className="min-w-48 flex-1 rounded-lg border border-border bg-card px-3 py-1.5 text-sm" name="q" defaultValue={params.q ?? ""} aria-label="Search clubs" placeholder="Search clubs" />
        {data.countries.length > 0 ? <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="country" defaultValue={params.country ?? ""} aria-label="Country"><option value="">All countries</option>{data.countries.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select> : null}
        {data.competitions.length > 0 ? <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="competition" defaultValue={params.competition ?? ""} aria-label="Recorded competition"><option value="">All recorded competitions</option>{data.competitions.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select> : null}
        <button className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-background" type="submit">Filter</button>
      </form>
      {data.featured.length > 0 && page === 1 && !params.q ? (
        <section>
          <h2 className="mb-2 font-display text-xl">Recorded in a primary league</h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{data.featured.map((club) => <Card key={club.id} club={club} />)}</div>
        </section>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{data.clubs.map((club) => <Card key={club.id} club={club} />)}</div>
      {data.clubs.length === 0 ? <p className="text-sm text-muted">No stored club matches this search.</p> : null}
      <div className="flex gap-3 text-sm">
        {page > 1 ? <Link className="text-primary" href={href({ ...base, page: String(page - 1) })}>Previous</Link> : null}
        {data.hasNext ? <Link className="text-primary" href={href({ ...base, page: String(page + 1) })}>Next</Link> : null}
      </div>
    </div>
  );
}

function Card({ club }: { club: { slug: string; name: string; country: string | null } }) {
  return (
    <Link href={`/clubs/${club.slug}`} className="flex items-center gap-3 rounded-2xl border border-border bg-card px-3 py-3 hover:border-primary">
      <EntityImage asset={null} kind="club" name={club.name} size={40} fit="contain" />
      <span className="min-w-0"><span className="block truncate font-medium">{club.name}</span><span className="block truncate text-xs text-faint">{club.country ?? "Country not stored"}</span></span>
    </Link>
  );
}
