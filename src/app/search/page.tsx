import { connection } from "next/server";
import Link from "next/link";
import { loadCompetitionDirectory } from "@/lib/football/competition-centre";
import { loadClubDirectory, loadNationalDirectory } from "@/lib/football/team-centre";

export const instant = false;

export default async function SearchPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  await connection();
  const params = await searchParams;
  const q = params.q?.slice(0, 80) ?? "";
  if (!q) return <p className="text-sm text-muted">Enter a competition, club, or national team.</p>;
  const [competitions, clubs, nations] = await Promise.all([
    loadCompetitionDirectory({ q, type: null, countryId: null, regionId: null }).catch(() => null),
    loadClubDirectory({ q, countryId: null, competitionId: null, page: 1 }).catch(() => null),
    loadNationalDirectory({ q, page: 1 }).catch(() => null),
  ]);
  return (
    <div className="space-y-4">
      <h1 className="font-display text-3xl">Search</h1>
      <section><h2 className="font-display text-xl">Competitions</h2>{competitions && competitions.sections.flatMap((section) => section.rows).slice(0, 8).map((item) => <Link key={item.id} className="block text-sm hover:text-primary" href={`/competitions/${item.slug}`}>{item.name}</Link>)}{competitions?.total === 0 ? <p className="text-sm text-muted">No competition found.</p> : null}</section>
      <section><h2 className="font-display text-xl">Clubs</h2>{clubs?.clubs.slice(0, 8).map((item) => <Link key={item.id} className="block text-sm hover:text-primary" href={`/clubs/${item.slug}`}>{item.name}</Link>)}{clubs?.clubs.length === 0 ? <p className="text-sm text-muted">No club found.</p> : null}</section>
      <section><h2 className="font-display text-xl">National teams</h2>{nations?.teams.slice(0, 8).map((item) => <Link key={item.id} className="block text-sm hover:text-primary" href={`/national-teams/${item.slug}`}>{item.name}</Link>)}{nations?.teams.length === 0 ? <p className="text-sm text-muted">No national team found.</p> : null}</section>
    </div>
  );
}
