import { connection } from "next/server";
import { notFound } from "next/navigation";
import { HeadToHeadView } from "@/components/football/head-to-head-view";
import { loadHeadToHead } from "@/lib/football/rivalry-centre";

export const instant = false;

export default async function RivalryPage({ params }: { params: Promise<{ slug: string }> }) {
  await connection();
  const { slug } = await params;
  const data = await loadHeadToHead(slug).catch(() => null);
  if (!data) notFound();
  return <HeadToHeadView data={data} />;
}
