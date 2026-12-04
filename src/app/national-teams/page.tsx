import { connection } from "next/server";
import Link from "next/link";
import { EntityImage } from "@/components/football/entity-image";
import type { MediaAssetDto } from "@/lib/media/read-models";
import { ErrorState } from "@/components/ui/states";
import { loadNationalDirectory } from "@/lib/football/team-centre";

export const instant = false;

export default async function NationalTeamsPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string; confederation?: string; competition?: string }> }) {
  await connection();
  const params = await searchParams;
  const page = Math.max(1, Number(params.page) || 1);
  const data = await loadNationalDirectory({ q: params.q ?? null, page, confederationId: params.confederation ?? null, competitionId: params.competition ?? null }).catch(() => null);
  if (!data) return <ErrorState title="National teams unavailable" detail="Stored national teams could not be loaded." />;
  return (
    <div className="space-y-5">
      <header>
        <p className="text-xs font-medium tracking-[0.16em] text-primary uppercase">National teams</p>
        <h1 className="font-display text-4xl tracking-tight">National teams</h1>
        <p className="mt-1 text-sm text-muted">{data.total} stored teams. England, Scotland, Wales and Northern Ireland stay separate. A country flag is not used as an emblem.</p>
      </header>
      <form className="flex flex-wrap gap-2" method="get">
        <input className="min-w-48 flex-1 rounded-lg border border-border bg-card px-3 py-1.5 text-sm" name="q" defaultValue={params.q ?? ""} aria-label="Search national teams" placeholder="Search national teams" />
        {data.confederations.length > 0 ? <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="confederation" defaultValue={params.confederation ?? ""} aria-label="Confederation"><option value="">All confederations</option>{data.confederations.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select> : null}
        {data.tournaments.length > 0 ? <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="competition" defaultValue={params.competition ?? ""} aria-label="Recorded tournament"><option value="">All recorded tournaments</option>{data.tournaments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select> : null}
        <button className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-background" type="submit">Search</button>
      </form>
      {data.featured.length > 0 && page === 1 && !params.q ? (
        <section>
          <h2 className="mb-2 font-display text-xl">Verified emblems</h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{data.featured.map((team) => <Card key={team.id} team={team} />)}</div>
        </section>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{data.teams.map((team) => <Card key={team.id} team={team} />)}</div>
      <div className="flex gap-3 text-sm">
        {page > 1 ? <Link className="text-primary" href={nationalHref(params, page - 1)}>Previous</Link> : null}
        {data.hasNext ? <Link className="text-primary" href={nationalHref(params, page + 1)}>Next</Link> : null}
      </div>
    </div>
  );
}

function nationalHref(params: { q?: string; confederation?: string; competition?: string }, page: number) {
  const query = new URLSearchParams();
  if (params.q) query.set("q", params.q);
  if (params.confederation) query.set("confederation", params.confederation);
  if (params.competition) query.set("competition", params.competition);
  if (page > 1) query.set("page", String(page));
  const text = query.toString();
  return text ? `/national-teams?${text}` : "/national-teams";
}

function Card({ team }: { team: { slug: string; name: string; country: string | null; association: string | null; asset: MediaAssetDto | null } }) {
  return (
    <Link href={`/national-teams/${team.slug}`} className="flex items-center gap-3 rounded-2xl border border-border bg-card px-3 py-3 hover:border-primary">
      <EntityImage asset={team.asset} kind="national_team" name={team.name} size={40} fit="contain" />
      <span className="min-w-0"><span className="block truncate font-medium">{team.name}</span><span className="block truncate text-xs text-faint">{team.association ?? team.country ?? "Association not stored"}</span></span>
    </Link>
  );
}
