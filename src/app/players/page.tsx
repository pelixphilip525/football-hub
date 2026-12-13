import { connection } from "next/server";
import Link from "next/link";
import { PersonCard } from "@/components/football/person-profile";
import { ErrorState } from "@/components/ui/states";
import { AGE_BANDS, loadPlayerDirectory } from "@/lib/football/people-centre";

export const instant = false;

function href(input: Record<string, string | null>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(input)) if (value) params.set(key, value);
  const text = params.toString();
  return text ? `/players?${text}` : "/players";
}

export default async function PlayersPage({ searchParams }: { searchParams: Promise<{ q?: string; position?: string; country?: string; club?: string; competition?: string; age?: string; page?: string }> }) {
  await connection();
  const params = await searchParams;
  const page = Math.max(1, Number(params.page) || 1);
  const data = await loadPlayerDirectory({
    q: params.q ?? null,
    position: params.position ?? null,
    countryId: params.country ?? null,
    teamId: params.club ?? null,
    competitionId: params.competition ?? null,
    age: params.age ?? null,
    page,
    now: new Date(),
  }).catch(() => null);
  if (!data) return <ErrorState title="Players unavailable" detail="Stored players could not be loaded." />;
  const base = { q: params.q ?? null, position: params.position ?? null, country: params.country ?? null, club: params.club ?? null, competition: params.competition ?? null, age: params.age ?? null };
  return (
    <div className="space-y-5">
      <header>
        <p className="text-xs font-medium tracking-[0.16em] text-primary uppercase">Players</p>
        <h1 className="font-display text-4xl tracking-tight">Players</h1>
        <p className="mt-1 text-sm text-muted">{data.total} stored players. Open memberships are observed records, not confirmed current clubs.</p>
      </header>
      <form className="flex flex-wrap gap-2" method="get">
        <input className="min-w-48 flex-1 rounded-lg border border-border bg-card px-3 py-1.5 text-sm" name="q" defaultValue={params.q ?? ""} aria-label="Search players" placeholder="Search players" />
        {data.positions.length > 0 ? <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="position" defaultValue={params.position ?? ""} aria-label="Position"><option value="">All positions</option>{data.positions.map((code) => <option key={code} value={code}>{code.replaceAll("_", " ")}</option>)}</select> : null}
        {data.countries.length > 0 ? <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="country" defaultValue={params.country ?? ""} aria-label="Nationality"><option value="">All nationalities</option>{data.countries.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select> : null}
        {data.clubs.length > 0 ? <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="club" defaultValue={params.club ?? ""} aria-label="Recorded club"><option value="">All recorded clubs</option>{data.clubs.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select> : null}
        {data.competitions.length > 0 ? <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="competition" defaultValue={params.competition ?? ""} aria-label="Recorded competition"><option value="">All recorded competitions</option>{data.competitions.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select> : null}
        {data.ages ? <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="age" defaultValue={params.age ?? ""} aria-label="Age"><option value="">All ages</option>{AGE_BANDS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select> : null}
        <button className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-background" type="submit">Filter</button>
      </form>
      {data.featured.length > 0 && page === 1 && !params.q ? (
        <section>
          <h2 className="mb-2 font-display text-xl">Verified portraits</h2>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{data.featured.map((player) => <PersonCard key={player.id} href={`/players/${player.slug}`} name={player.name} detail="Verified portrait" asset={player.asset} kind="player" />)}</div>
        </section>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {data.players.map((player) => <PersonCard key={player.id} href={`/players/${player.slug}`} name={player.name} detail={[player.position?.replaceAll("_", " "), player.country, player.club ? (player.observed ? `Observed · ${player.club}` : `Recorded · ${player.club}`) : null].filter(Boolean).join(" · ") || "Details not stored"} asset={null} kind="player" />)}
      </div>
      {data.players.length === 0 ? <p className="text-sm text-muted">No stored player matches this search.</p> : null}
      <div className="flex gap-3 text-sm">
        {page > 1 ? <Link className="text-primary" href={href({ ...base, page: String(page - 1) })}>Previous</Link> : null}
        {data.hasNext ? <Link className="text-primary" href={href({ ...base, page: String(page + 1) })}>Next</Link> : null}
      </div>
    </div>
  );
}
