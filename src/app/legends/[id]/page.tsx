import { connection } from "next/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { loadLegend } from "@/lib/football/heritage-centre";

export const instant = false;

export default async function LegendPage({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  const legend = await loadLegend(id).catch(() => null);
  if (!legend) notFound();
  return (
    <article className="space-y-5">
      <header className="rounded-3xl border border-border bg-card p-5">
        <p className="text-xs tracking-[0.14em] text-gold uppercase">Designated legend</p>
        <h1 className="font-display text-3xl tracking-tight sm:text-4xl">{legend.title}</h1>
      </header>
      <section className="grid gap-3 sm:grid-cols-2">
        <p className="rounded-2xl border border-border bg-card p-3 text-sm"><span className="block text-xs text-faint">Date</span>{legend.date ?? "Not stored"}</p>
        <p className="rounded-2xl border border-border bg-card p-3 text-sm"><span className="block text-xs text-faint">Confidence</span>{legend.confidence ?? "Not stored"}</p>
        <p className="rounded-2xl border border-border bg-card p-3 text-sm"><span className="block text-xs text-faint">Player</span>{legend.player ? <Link className="hover:text-primary" href={`/players/${legend.player.slug}`}>{legend.player.name}</Link> : "Not stored"}</p>
        <p className="rounded-2xl border border-border bg-card p-3 text-sm sm:col-span-2"><span className="block text-xs text-faint">Record</span>{legend.description ?? "Not stored"}</p>
        <p className="rounded-2xl border border-border bg-card p-3 text-sm sm:col-span-2"><span className="block text-xs text-faint">Source</span>{legend.source ?? "Not stored"}</p>
      </section>
    </article>
  );
}
