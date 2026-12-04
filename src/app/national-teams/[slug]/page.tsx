import { connection } from "next/server";
import { notFound } from "next/navigation";
import { TeamProfile } from "@/components/football/team-profile";
import { loadTeamProfile } from "@/lib/football/team-centre";

export const instant = false;

export default async function NationalTeamPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ tab?: string; competition?: string; season?: string; side?: string; page?: string }> }) {
  await connection();
  const { slug } = await params;
  const query = await searchParams;
  const team = await loadTeamProfile(slug, "national").catch(() => null);
  if (!team) notFound();
  return <TeamProfile team={team} tab={query.tab ?? "overview"} now={new Date()} query={query} />;
}
