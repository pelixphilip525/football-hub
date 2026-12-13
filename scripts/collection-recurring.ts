import { spawnSync } from "node:child_process";
import { evaluateApiStorageGate } from "../src/lib/api-management/storage-gate";
import { openDatabaseTarget } from "../src/lib/db/target-client";
import { loadLocalEnv } from "../src/lib/env/load-local";
import { staleResultTargets } from "../src/lib/ingestion/current-season-sync";
import { recurringGate } from "../src/lib/workers/collection-policy";

loadLocalEnv();

function runOne(mode: "results" | "standings", competition: string) {
  const child = spawnSync(
    "npx",
    ["tsx", "scripts/football-sync.ts", "--target=production", `--mode=${mode}`, "--apply", "--request-limit=1", `--competition=${competition}`],
    { encoding: "utf8", shell: true },
  );
  const text = `${child.stdout ?? ""}\n${child.stderr ?? ""}`.replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]");
  const line = text.trim().split("\n").filter(Boolean).at(-1) ?? "";
  return { mode, competition, status: child.status, summary: line.slice(0, 500) };
}

async function main() {
  const pooled = process.env.DATABASE_URL?.trim();
  const direct = process.env.DATABASE_DIRECT_URL?.trim();
  if (!pooled || !direct) {
    console.log(JSON.stringify({ ok: true, providerRequests: 0, reason: "database_not_configured" }));
    return;
  }
  const primary = openDatabaseTarget({ kind: "primary", pooledUrl: pooled, directUrl: direct });
  try {
    const host = primary.identity.hostFingerprint.replace("-pooler", "");
    if (!host.startsWith("ep-blue-frog-bi1rmaxd") || primary.identity.databaseName !== "neondb") {
      console.log(JSON.stringify({ ok: false, providerRequests: 0, reason: "production_host_not_verified" }));
      process.exitCode = 2;
      return;
    }
    const [size] = await primary.sql<{ bytes: string }[]>`select pg_database_size(current_database())::text as bytes`;
    const storage = evaluateApiStorageGate(Number(size?.bytes ?? 0));
    const gate = recurringGate({
      budgetToken: process.env.OWNER_COLLECTION_BUDGET_APPROVAL,
      syncToken: process.env.OWNER_FOOTBALL_SYNC_PRODUCTION_APPROVAL,
      paused: process.env.OWNER_SCHEDULER_PAUSE === "PAUSE",
      storageAllows: storage.allowNonessentialIngestion,
      footballDataKey: Boolean(process.env.FOOTBALL_DATA_KEY_01?.trim()),
    });
    if (!gate.executeFootballData) {
      console.log(JSON.stringify({
        ok: true,
        providerRequests: 0,
        executeFootballData: false,
        blockers: gate.blockers,
        media: "not_run_checkpoint_is_local",
        batchRetrieval: false,
        slice: gate.slice,
      }));
      return;
    }
    const stale = await primary.sql<{ slug: string; stale: number }[]>`
      select c.slug, count(*)::int as stale
      from matches.matches m
      join core.competition_seasons cs on cs.id = m.competition_season_id
      join core.competitions c on c.id = cs.competition_id
      where m.status = 'scheduled'
        and m.kickoff_at < now()
        and m.kickoff_at >= now() - interval '14 days'
      group by c.slug`;
    const slugs = staleResultTargets(stale, new Date(), gate.slice.footballDataPerRun);
    if (slugs.length === 0) {
      console.log(JSON.stringify({ ok: true, providerRequests: 0, reason: "no_past_scheduled_in_window", approved: gate.approved }));
      return;
    }
    const results = [];
    for (let index = 0; index < slugs.length; index += 1) {
      if (index > 0) await new Promise((resolve) => setTimeout(resolve, 6500));
      results.push(runOne("results", slugs[index]!));
    }
    let standings: { mode: string; status: number | null; summary: string } | null = null;
    if (gate.approved) {
      await new Promise((resolve) => setTimeout(resolve, 6500));
      standings = runOne("standings", slugs[0]!);
    }
    const ok = results.every((item) => item.status === 0) && (standings == null || standings.status === 0);
    console.log(JSON.stringify({
      ok,
      providerRequests: results.length + (standings ? 1 : 0),
      approved: gate.approved,
      competitions: slugs,
      results,
      standings,
    }));
    if (!ok) process.exitCode = 2;
  } finally {
    await primary.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "recurring_collection_failed";
  console.log(JSON.stringify({ ok: false, reason: message.replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]") }));
  process.exit(1);
});
