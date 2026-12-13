import { connection } from "next/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { loadTransfer } from "@/lib/football/transfer-centre";

export const instant = false;

function fact(label: string, value: string | null) {
  return <p className="rounded-2xl border border-border bg-card p-3 text-sm"><span className="block text-xs text-faint">{label}</span>{value ?? "Not stored"}</p>;
}

function teamLink(team: { slug: string; name: string; kind: string } | null) {
  if (!team) return "Not stored";
  const href = team.kind === "national" ? `/national-teams/${team.slug}` : `/clubs/${team.slug}`;
  return <Link className="hover:text-primary" href={href}>{team.name}</Link>;
}

export default async function TransferPage({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  const transfer = await loadTransfer(id).catch(() => null);
  if (!transfer) notFound();
  return (
    <article className="space-y-5">
      <header className="rounded-3xl border border-border bg-card p-5">
        <p className="text-xs tracking-[0.14em] text-gold uppercase">{transfer.status}</p>
        <h1 className="font-display text-3xl tracking-tight sm:text-4xl"><Link className="hover:text-primary" href={`/players/${transfer.playerSlug}`}>{transfer.player}</Link></h1>
        <p className="mt-1 text-sm capitalize text-muted">{transfer.type.replaceAll("_", " ")}</p>
      </header>
      <section className="grid gap-3 sm:grid-cols-2">
        {fact("Player", transfer.player)}
        <p className="rounded-2xl border border-border bg-card p-3 text-sm"><span className="block text-xs text-faint">Previous club</span>{teamLink(transfer.fromClub)}</p>
        <p className="rounded-2xl border border-border bg-card p-3 text-sm"><span className="block text-xs text-faint">Destination club</span>{teamLink(transfer.toClub)}</p>
        {fact("Type", transfer.type.replaceAll("_", " "))}
        {fact("Announced", transfer.announced)}
        {fact("Effective date", transfer.date)}
        {fact("Fee", transfer.fee.label)}
        {fact("Currency", transfer.fee.currency)}
        {fact("Source", transfer.source)}
        {fact("Verification", transfer.status)}
      </section>
      <p className="text-xs text-faint">Sign in to save this player. This record is not a market value.</p>
    </article>
  );
}
