import { connection } from "next/server";
import { notFound } from "next/navigation";
import { FavoriteBar } from "@/components/football/favorite-bar";
import { StadiumProfile } from "@/components/football/stadium-profile";
import { loadStadium } from "@/lib/football/stadium-centre";

export const instant = false;

export default async function StadiumPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ tab?: string }> }) {
  await connection();
  const { slug } = await params;
  const query = await searchParams;
  const stadium = await loadStadium(slug).catch(() => null);
  if (!stadium) notFound();
  return <StadiumProfile stadium={stadium} tab={query.tab ?? "overview"} favorite={<FavoriteBar kind="stadium" entityId={stadium.id} returnPath={`/stadiums/${stadium.slug}`} />} />;
}
