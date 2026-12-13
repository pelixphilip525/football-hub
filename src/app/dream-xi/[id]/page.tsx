import { connection } from "next/server";
import { notFound } from "next/navigation";
import { DreamPitch } from "@/components/football/dream-pitch";
import { dreamViewer } from "@/lib/football/dream-xi-session";
import { loadDreamFilters, readVisibleSquad, withSquadSql } from "@/lib/football/dream-xi-store";

export const instant = false;

export default async function DreamSquadPage({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  const viewer = await dreamViewer();
  const [squad, filters] = await Promise.all([
    withSquadSql((sql) => readVisibleSquad(sql, id, viewer?.id ?? null)).catch(() => null),
    loadDreamFilters().catch(() => ({ positions: [], countries: [], clubs: [] })),
  ]);
  if (!squad) notFound();
  return <DreamPitch mode="view" signedIn={Boolean(viewer)} squadId={squad.id} canEdit={viewer?.id === squad.ownerId} filters={filters} initial={{ name: squad.name, formation: squad.formation, description: squad.description, isPublic: squad.isPublic, captainPlayerId: squad.picks.find((pick) => pick.captain)?.id ?? null, picks: squad.picks }} />;
}
