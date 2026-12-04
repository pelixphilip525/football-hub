import { connection } from "next/server";
import Link from "next/link";
import { EntityImage } from "@/components/football/entity-image";
import { ErrorState } from "@/components/ui/states";
import { loadCompetitionDirectory } from "@/lib/football/competition-centre";

export const instant = false;

const TYPES = ["league", "continental_club", "international"] as const;

export default async function CompetitionsPage({ searchParams }: { searchParams: Promise<{ q?: string; type?: string; country?: string; region?: string }> }) {
  await connection();
  const params = await searchParams;
  const type = TYPES.includes(params.type as typeof TYPES[number]) ? params.type! : null;
  const data = await loadCompetitionDirectory({
    q: params.q?.slice(0, 80) ?? null,
    type,
    countryId: params.country ?? null,
    regionId: params.region ?? null,
  }).catch(() => null);
  if (!data) return <ErrorState title="Competitions unavailable" detail="Stored competitions could not be loaded." />;
  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs font-medium tracking-[0.16em] text-primary uppercase">Competition centre</p>
        <h1 className="font-display text-4xl tracking-tight">Competitions</h1>
        <p className="mt-1 text-sm text-muted">{data.total} of {data.stored} stored competitions match this view. Archived competitions stay separate from active ones.</p>
      </header>
      <form className="flex flex-wrap gap-2" method="get">
        <input className="min-w-48 flex-1 rounded-lg border border-border bg-card px-3 py-1.5 text-sm" name="q" defaultValue={params.q ?? ""} aria-label="Search competitions" placeholder="Search competitions" />
        <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="type" defaultValue={type ?? ""} aria-label="Competition type">
          <option value="">All types</option>
          <option value="league">Domestic league</option>
          <option value="continental_club">Continental club</option>
          <option value="international">International</option>
        </select>
        <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="country" defaultValue={params.country ?? ""} aria-label="Country">
          <option value="">All countries</option>
          {data.countries.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="region" defaultValue={params.region ?? ""} aria-label="Region">
          <option value="">All regions</option>
          {data.regions.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        <button className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-background" type="submit">Filter</button>
        {params.q || type || params.country || params.region ? <Link className="px-2 py-1.5 text-sm text-primary" href="/competitions">Clear</Link> : null}
      </form>
      {data.regions.length === 0 ? <p className="text-xs text-faint">No competition has a stored region.</p> : null}
      {data.featured.length > 0 ? (
        <section>
          <h2 className="mb-2 font-display text-xl">Featured</h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{data.featured.map((item) => <Card key={item.id} item={item} />)}</div>
        </section>
      ) : null}
      {data.sections.map((section) => (
        <section key={section.id}>
          <h2 className="mb-2 font-display text-xl">{section.label}</h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{section.rows.map((item) => <Card key={item.id} item={item} />)}</div>
        </section>
      ))}
      {data.total === 0 ? <p className="text-sm text-muted">No stored competition matches this search.</p> : null}
    </div>
  );
}

function Card({ item }: { item: { slug: string; name: string; country: string | null; confederation: string | null; seasons: number; finished: number; archived: boolean; type: string } }) {
  return (
    <Link href={`/competitions/${item.slug}`} className="flex items-center gap-3 rounded-2xl border border-border bg-card px-3 py-3 hover:border-primary">
      <EntityImage asset={null} kind="competition" name={item.name} size={40} fit="contain" />
      <span className="min-w-0">
        <span className="flex items-center gap-2">
          <span className="truncate font-medium">{item.name}</span>
          {item.archived ? <span className="rounded bg-elevated px-1.5 py-0.5 text-[10px] text-gold">Archived</span> : null}
        </span>
        <span className="block truncate text-xs text-faint">{item.country ?? item.confederation ?? "Organisation not stored"} · {item.type.replaceAll("_", " ")}</span>
        <span className="block text-xs text-muted">{item.seasons > 0 ? `${item.seasons} seasons` : "No season is stored"} · {item.finished} finished</span>
      </span>
    </Link>
  );
}
