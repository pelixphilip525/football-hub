import { connection } from "next/server";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ErrorState } from "@/components/ui/states";
import { isCompetitionSlug } from "@/lib/football/competition-centre";
import { pairSlug } from "@/lib/football/head-to-head";
import { loadRivalryDirectory } from "@/lib/football/rivalry-centre";

export const instant = false;

export default async function RivalriesPage({ searchParams }: { searchParams: Promise<{ q?: string; kind?: string; country?: string; a?: string; b?: string; page?: string }> }) {
  await connection();
  const params = await searchParams;
  const kind = params.kind === "national" ? "national" : "club";
  if (params.a && params.b && params.a !== params.b && isCompetitionSlug(params.a) && isCompetitionSlug(params.b)) redirect(`/rivalries/${pairSlug(params.a, params.b)}`);
  const page = Math.max(1, Number(params.page) || 1);
  const data = await loadRivalryDirectory({ q: params.q ?? null, kind, countryId: params.country ?? null, page }).catch(() => null);
  if (!data) return <ErrorState title="Rivalries unavailable" detail="Stored rivalries could not be loaded." />;
  return (
    <div className="space-y-5">
      <header>
        <p className="text-xs font-medium tracking-[0.16em] text-gold uppercase">Rivalries</p>
        <h1 className="font-display text-4xl tracking-tight">Rivalries</h1>
        <p className="mt-1 text-sm text-muted">{data.total} verified rivalry designations. A stored match is not a rivalry name. Categories are not stored, so that filter stays hidden.</p>
      </header>
      {data.total === 0 ? <p className="text-sm text-muted">No verified rivalry is stored. Compare two stored clubs, or two stored national teams, from the meetings below.</p> : null}
      <form className="flex flex-wrap gap-2" method="get">
        <input className="min-w-48 flex-1 rounded-lg border border-border bg-card px-3 py-1.5 text-sm" name="q" defaultValue={params.q ?? ""} aria-label="Search teams" placeholder="Search teams" />
        <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="kind" defaultValue={kind} aria-label="Team type"><option value="club">Clubs</option><option value="national">National teams</option></select>
        {data.countries.length > 0 ? <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="country" defaultValue={params.country ?? ""} aria-label="Country"><option value="">All countries</option>{data.countries.map((country) => <option key={country.id} value={country.id}>{country.name}</option>)}</select> : null}
        <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="a" defaultValue={params.a ?? ""} aria-label="First team"><option value="">First team</option>{data.teams.map((team) => <option key={team.slug} value={team.slug}>{team.name}</option>)}</select>
        <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="b" defaultValue={params.b ?? ""} aria-label="Second team"><option value="">Second team</option>{data.teams.map((team) => <option key={team.slug} value={team.slug}>{team.name}</option>)}</select>
        <button className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-background" type="submit">Compare</button>
      </form>
      <div className="flex gap-3 text-sm">{page > 1 && data.total > 0 ? <Link className="text-primary" href={`/rivalries?page=${page - 1}`}>Previous</Link> : null}{data.hasNext ? <Link className="text-primary" href={`/rivalries?page=${page + 1}`}>Next</Link> : null}</div>
    </div>
  );
}
