import { connection } from "next/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { loadAward } from "@/lib/football/heritage-centre";

export const instant = false;

function teamHref(kind: string | null, slug: string | null) {
  if (!slug) return null;
  return kind === "national" ? `/national-teams/${slug}` : `/clubs/${slug}`;
}

export default async function AwardPage({ params }: { params: Promise<{ slug: string }> }) {
  await connection();
  const { slug } = await params;
  const award = await loadAward(slug).catch(() => null);
  if (!award) notFound();
  return (
    <article className="space-y-5">
      <header className="rounded-3xl border border-border bg-card p-5">
        <p className="text-xs tracking-[0.14em] text-gold uppercase">{award.kind === "award" ? award.scope : "Trophy"}</p>
        <h1 className="font-display text-3xl tracking-tight sm:text-4xl">{award.name}</h1>
      </header>
      {award.kind === "award" ? (
        award.winners.length === 0 ? <p className="text-sm text-muted">No winner is stored.</p> : <ul className="space-y-2">{award.winners.map((row) => <li key={row.id} className="rounded-2xl border border-border bg-card px-3 py-2 text-sm">{row.year ?? "Year not stored"} · {row.playerSlug ? <Link className="hover:text-primary" href={`/players/${row.playerSlug}`}>{row.player}</Link> : row.teamSlug ? <Link className="hover:text-primary" href={teamHref(row.teamKind, row.teamSlug) ?? "/awards"}>{row.team}</Link> : "Holder not stored"}</li>)}</ul>
      ) : award.rows.length === 0 ? <p className="text-sm text-muted">No team honour is stored for this trophy.</p> : <ul className="space-y-2">{award.rows.map((row) => <li key={row.id} className="text-sm"><Link className="hover:text-primary" href={teamHref(row.teamKind, row.teamSlug) ?? "/awards"}>{row.team}</Link> · {row.date ?? "Date not stored"}</li>)}</ul>}
    </article>
  );
}
