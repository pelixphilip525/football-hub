import { connection } from "next/server";
import { notFound } from "next/navigation";
import { FavoriteBar } from "@/components/football/favorite-bar";
import { CoachProfile } from "@/components/football/person-profile";
import { loadCoach } from "@/lib/football/people-centre";

export const instant = false;

export default async function CoachPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ tab?: string }> }) {
  await connection();
  const { slug } = await params;
  const query = await searchParams;
  const coach = await loadCoach(slug, new Date()).catch(() => null);
  if (!coach) notFound();
  return <CoachProfile coach={coach} tab={query.tab ?? "overview"} favorite={<FavoriteBar kind="coach" entityId={coach.id} returnPath={`/coaches/${coach.slug}`} />} />;
}
