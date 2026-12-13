import { connection } from "next/server";
import Link from "next/link";
import { ErrorState } from "@/components/ui/states";
import { PersonCard } from "@/components/football/person-profile";
import { loadCoachDirectory } from "@/lib/football/people-centre";

export const instant = false;

function href(input: Record<string, string | null>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(input)) if (value) params.set(key, value);
  const text = params.toString();
  return text ? `/coaches?${text}` : "/coaches";
}

export default async function CoachesPage({ searchParams }: { searchParams: Promise<{ q?: string; country?: string; club?: string; team?: string; page?: string }> }) {
  await connection();
  const params = await searchParams;
  const page = Math.max(1, Number(params.page) || 1);
  const data = await loadCoachDirectory({ q: params.q ?? null, countryId: params.country ?? null, clubId: params.club ?? null, nationalId: params.team ?? null, page }).catch(() => null);
  if (!data) return <ErrorState title="Coaches unavailable" detail="Stored coaches could not be loaded." />;
  const base = { q: params.q ?? null, country: params.country ?? null, club: params.club ?? null, team: params.team ?? null };
  const featured = data.featured.length > 0 ? data.featured : data.coaches.slice(0, 8).map((coach) => ({ ...coach, asset: null }));
  return (
    <div className="space-y-5">
      <header>
        <p className="text-xs font-medium tracking-[0.16em] text-gold uppercase">Coaches</p>
        <h1 className="font-display text-4xl tracking-tight">Coaches</h1>
        <p className="mt-1 text-sm text-muted">{data.total} stored coaches. An open appointment is not a confirmed current manager.</p>
      </header>
      <form className="flex flex-wrap gap-2" method="get">
        <input className="min-w-48 flex-1 rounded-lg border border-border bg-card px-3 py-1.5 text-sm" name="q" defaultValue={params.q ?? ""} aria-label="Search coaches" placeholder="Search coaches" />
        {data.countries.length > 0 ? <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="country" defaultValue={params.country ?? ""} aria-label="Nationality"><option value="">All nationalities</option>{data.countries.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select> : null}
        {data.clubs.length > 0 ? <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="club" defaultValue={params.club ?? ""} aria-label="Recorded club"><option value="">All recorded clubs</option>{data.clubs.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select> : null}
        {data.nationals.length > 0 ? <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="team" defaultValue={params.team ?? ""} aria-label="Recorded national team"><option value="">All recorded national teams</option>{data.nationals.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select> : null}
        <button className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-background" type="submit">Filter</button>
      </form>
      {page === 1 && !params.q ? (
        <section>
          <h2 className="mb-2 font-display text-xl">{data.featured.length > 0 ? "Verified portraits" : "Recorded appointments"}</h2>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{featured.map((coach) => <PersonCard key={coach.id} href={`/coaches/${coach.slug}`} name={coach.name} detail={data.featured.length > 0 ? "Verified portrait" : "Stored coach"} asset={coach.asset} kind="coach" />)}</div>
        </section>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {data.coaches.map((coach) => <PersonCard key={coach.id} href={`/coaches/${coach.slug}`} name={coach.name} detail={coach.country ?? "Nationality not stored"} asset={null} kind="coach" />)}
      </div>
      {data.coaches.length === 0 ? <p className="text-sm text-muted">No stored coach matches this search.</p> : null}
      <div className="flex gap-3 text-sm">
        {page > 1 ? <Link className="text-primary" href={href({ ...base, page: String(page - 1) })}>Previous</Link> : null}
        {data.hasNext ? <Link className="text-primary" href={href({ ...base, page: String(page + 1) })}>Next</Link> : null}
      </div>
    </div>
  );
}
