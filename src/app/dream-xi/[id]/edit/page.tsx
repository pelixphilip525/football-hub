import { connection } from "next/server";
import { notFound } from "next/navigation";
import { DreamPitch } from "@/components/football/dream-pitch";
import { dreamViewer } from "@/lib/football/dream-xi-session";
import { loadDreamFilters, readVisibleSquad, withSquadSql } from "@/lib/football/dream-xi-store";

export const instant = false;

export default async function EditDreamSquadPage({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  const viewer = await dreamViewer();
  if (!viewer) notFound();
  const [squad, filters] = await Promise.all([
    withSquadSql((sql) => readVisibleSquad(sql, id, viewer.id)).catch(() => null),
    loadDreamFilters().catch(() => null),
  ]);
  if (!squad || squad.ownerId !== viewer.id || !filters) notFound();
  return <DreamPitch mode="edit" signedIn canEdit squadId={squad.id} filters={filters} initial={{ name: squad.name, formation: squad.formation, description: squad.description, isPublic: squad.isPublic, captainPlayerId: squad.picks.find((pick) => pick.captain)?.id ?? null, picks: squad.picks }} />;
}
