import { connection } from "next/server";
import { HomeDashboard } from "@/components/football/home-dashboard";
import { ErrorState } from "@/components/ui/states";
import { loadHomepage } from "@/lib/football/homepage";

export const instant = false;

export default async function HomePage({ searchParams }: { searchParams: Promise<{ d?: string }> }) {
  await connection();
  const params = await searchParams;
  const data = await loadHomepage(new Date(), params.d ?? null).catch(() => null);
  if (!data) {
    return <ErrorState title="Homepage unavailable" detail="The football record could not be loaded. Refresh to try again." />;
  }
  return <HomeDashboard data={data} />;
}
