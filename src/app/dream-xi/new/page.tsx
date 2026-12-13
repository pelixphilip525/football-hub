import { connection } from "next/server";
import { ErrorState } from "@/components/ui/states";
import { DreamPitch } from "@/components/football/dream-pitch";
import { dreamViewer } from "@/lib/football/dream-xi-session";
import { loadDreamFilters, loadDreamPlayerBySlug } from "@/lib/football/dream-xi-store";

export const instant = false;

export default async function NewDreamSquadPage({ searchParams }: { searchParams: Promise<{ player?: string; q?: string }> }) {
  await connection();
  const params = await searchParams;
  const [filters, viewer, suggested] = await Promise.all([
    loadDreamFilters().catch(() => null),
    dreamViewer(),
    params.player ? loadDreamPlayerBySlug(params.player).catch(() => null) : Promise.resolve(null),
  ]);
  if (!filters) return <ErrorState title="Dream XI unavailable" detail="Stored players could not be loaded." />;
  return <DreamPitch mode="new" signedIn={Boolean(viewer)} canEdit filters={filters} suggested={suggested} initialQuery={params.q?.slice(0, 80) ?? ""} initial={{ name: "My Dream XI", formation: "4-3-3", description: "", isPublic: false, captainPlayerId: null, picks: [] }} />;
}
