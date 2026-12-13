import { connection } from "next/server";
import Link from "next/link";
import { ErrorState } from "@/components/ui/states";
import { StadiumCard } from "@/components/football/stadium-profile";
import { CAPACITY_BANDS, loadStadiumDirectory } from "@/lib/football/stadium-centre";

export const instant = false;

function href(input: Record<string, string | null>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(input)) if (value) params.set(key, value);
  const text = params.toString();
  return text ? `/stadiums?${text}` : "/stadiums";
}

export default async function StadiumsPage({ searchParams }: { searchParams: Promise<{ q?: string; country?: string; city?: string; capacity?: string; club?: string; sort?: string; page?: string }> }) {
  await connection();
  const params = await searchParams;
  const page = Math.max(1, Number(params.page) || 1);
  const sort = params.sort === "capacity" ? "capacity" : "name";
  const data = await loadStadiumDirectory({ q: params.q ?? null, countryId: params.country ?? null, city: params.city ?? null, capacity: params.capacity ?? null, clubId: params.club ?? null, sort, page }).catch(() => null);
  if (!data) return <ErrorState title="Stadiums unavailable" detail="Stored stadiums could not be loaded." />;
  const base = { q: params.q ?? null, country: params.country ?? null, city: params.city ?? null, capacity: params.capacity ?? null, club: params.club ?? null, sort: sort === "name" ? null : sort };
  const featured = data.featured.length > 0 ? data.featured : data.stadiums.filter((item) => item.capacity != null).slice(0, 8);
  return (
    <div className="space-y-5">
      <header>
        <p className="text-xs font-medium tracking-[0.16em] text-primary uppercase">Stadiums</p>
        <h1 className="font-display text-4xl tracking-tight">Stadiums</h1>
        <p className="mt-1 text-sm text-muted">{data.total} stored stadiums. A club profile link is not a confirmed current home.</p>
      </header>
      <form className="flex flex-wrap gap-2" method="get">
        <input className="min-w-48 flex-1 rounded-lg border border-border bg-card px-3 py-1.5 text-sm" name="q" defaultValue={params.q ?? ""} aria-label="Search stadiums" placeholder="Search stadiums" />
        {data.countries.length > 0 ? <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="country" defaultValue={params.country ?? ""} aria-label="Country"><option value="">All countries</option>{data.countries.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select> : null}
        {data.cities.length > 0 ? <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="city" defaultValue={params.city ?? ""} aria-label="City"><option value="">All cities</option>{data.cities.map((city) => <option key={city} value={city}>{city}</option>)}</select> : null}
        {data.capacities ? <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="capacity" defaultValue={params.capacity ?? ""} aria-label="Capacity"><option value="">All capacities</option>{CAPACITY_BANDS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select> : null}
        {data.clubs.length > 0 ? <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="club" defaultValue={params.club ?? ""} aria-label="Recorded club"><option value="">All recorded clubs</option>{data.clubs.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select> : null}
        <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="sort" defaultValue={sort} aria-label="Sort"><option value="name">Name</option><option value="capacity">Capacity</option></select>
        <button className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-background" type="submit">Filter</button>
      </form>
      {page === 1 && !params.q && featured.length > 0 ? (
        <section>
          <h2 className="mb-2 font-display text-xl">{data.featured.length > 0 ? "Verified photographs" : "Largest stored capacities"}</h2>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{featured.map((item) => <StadiumCard key={item.id} href={`/stadiums/${item.slug}`} name={item.name} detail={"capacity" in item && item.capacity ? item.capacity.toLocaleString("en-GB") : "city" in item && item.city ? item.city : "Stored stadium"} />)}</div>
        </section>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {data.stadiums.map((item) => <StadiumCard key={item.id} href={`/stadiums/${item.slug}`} name={item.name} detail={[item.city, item.country, item.capacity ? item.capacity.toLocaleString("en-GB") : null].filter(Boolean).join(" · ") || "Details not stored"} />)}
      </div>
      {data.stadiums.length === 0 ? <p className="text-sm text-muted">No stored stadium matches this search.</p> : null}
      <div className="flex gap-3 text-sm">
        {page > 1 ? <Link className="text-primary" href={href({ ...base, page: String(page - 1) })}>Previous</Link> : null}
        {data.hasNext ? <Link className="text-primary" href={href({ ...base, page: String(page + 1) })}>Next</Link> : null}
      </div>
    </div>
  );
}
