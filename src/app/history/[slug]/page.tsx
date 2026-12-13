import { connection } from "next/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { loadHistoryCompetition } from "@/lib/football/heritage-centre";

export const instant = false;

export default async function HistoryCompetitionPage({ params }: { params: Promise<{ slug: string }> }) {
  await connection();
  const { slug } = await params;
  const archive = await loadHistoryCompetition(slug).catch(() => null);
  if (!archive) notFound();
  return (
    <article className="space-y-5">
      <header>
        <p className="text-xs tracking-[0.14em] text-gold uppercase">Archive</p>
        <h1 className="font-display text-3xl tracking-tight sm:text-4xl">{archive.name}</h1>
        <p className="mt-1 text-sm text-muted">{archive.seasons.length} stored seasons. A missing champion is not inferred from the table.</p>
      </header>
      {archive.seasons.length === 0 ? <p className="text-sm text-muted">No season is stored.</p> : (
        <ul className="space-y-2">{archive.seasons.map((row) => (
          <li key={row.label} className="rounded-2xl border border-border bg-card px-3 py-2 text-sm">
            <Link className="hover:text-primary" href={`/competitions/${archive.slug}?season=${encodeURIComponent(row.label)}`}>{row.label}</Link>
            <span className="block text-xs text-faint">{row.current ? "Current stored season" : "Historical season"} · {row.champion ? `Champion: ${row.champion}` : "Champion not stored"}</span>
          </li>
        ))}</ul>
      )}
    </article>
  );
}
