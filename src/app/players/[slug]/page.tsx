import { connection } from "next/server";
import { notFound } from "next/navigation";
import { FavoriteBar } from "@/components/football/favorite-bar";
import { PlayerProfile } from "@/components/football/person-profile";
import { loadPlayer } from "@/lib/football/people-centre";
import { loadPlayerAwards } from "@/lib/football/heritage-centre";
import { loadPlayerTransfers } from "@/lib/football/transfer-centre";

export const instant = false;

export default async function PlayerPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ tab?: string }> }) {
  await connection();
  const { slug } = await params;
  const query = await searchParams;
  const player = await loadPlayer(slug, new Date()).catch(() => null);
  if (!player) notFound();
  const transferRows = query.tab === "transfers" ? await loadPlayerTransfers(player.id).catch(() => []) : [];
  const awardRows = query.tab === "achievements" ? await loadPlayerAwards(player.id).catch(() => []) : [];
  return <PlayerProfile player={player} tab={query.tab ?? "overview"} transferRows={transferRows} awardRows={awardRows} favorite={<FavoriteBar kind="player" entityId={player.id} returnPath={`/players/${player.slug}`} />} />;
}
