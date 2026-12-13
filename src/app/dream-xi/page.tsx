import { connection } from "next/server";
import Link from "next/link";
import { dreamViewer } from "@/lib/football/dream-xi-session";
import { listOwnedSquads, withSquadSql } from "@/lib/football/dream-xi-store";

export const instant = false;

export default async function DreamXiPage() {
  await connection();
  const viewer = await dreamViewer();
  const squads = viewer ? await withSquadSql((sql) => listOwnedSquads(sql, viewer.id)).catch(() => null) : null;
  return (
    <div className="space-y-5">
      <header>
        <p className="text-xs font-medium tracking-[0.16em] text-primary uppercase">Dream XI</p>
        <h1 className="font-display text-4xl tracking-tight">Dream XI</h1>
        <p className="mt-1 text-sm text-muted">Build a squad from stored players. A guest draft stays in this browser. Sign in to save it. No chemistry, price, or rating is calculated.</p>
      </header>
      <Link className="inline-block rounded-lg bg-primary px-3 py-2 text-sm font-medium text-background" href="/dream-xi/new">New squad</Link>
      {viewer ? (
        squads && squads.length > 0 ? <ul className="space-y-2">{squads.map((squad) => <li key={squad.id}><Link className="hover:text-primary" href={`/dream-xi/${squad.id}`}>{squad.name}</Link> <span className="text-xs text-faint">{squad.formation} · {squad.is_public ? "Public" : "Private"}</span></li>)}</ul> : <p className="text-sm text-muted">No saved squad yet.</p>
      ) : <p className="text-sm text-muted">Sign in to see saved squads. Private squads are not listed for anyone else.</p>}
    </div>
  );
}
