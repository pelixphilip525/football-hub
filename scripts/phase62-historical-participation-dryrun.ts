/**
 * Phase 6.2 — historical PL participation dry-run (read-only / no apply on primary).
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openDatabaseTarget } from "../src/lib/db/target-client";
import {
  analyzeHistoricalParticipationFromMatches,
  applyHistoricalParticipationRepair,
} from "../src/lib/ingestion/repair/historical-participation";
import { parseEndpointIdentity } from "../src/lib/db/test-branch";

async function main() {
  const prodPooled = process.env.DATABASE_URL!.trim();
  const prodDirect = process.env.DATABASE_DIRECT_URL!.trim();
  const primary = openDatabaseTarget({
    kind: "primary",
    pooledUrl: prodPooled,
    directUrl: prodDirect,
  });

  try {
    const id = parseEndpointIdentity(prodDirect);
    const plan = await analyzeHistoricalParticipationFromMatches(primary.sql, {
      competitionSlug: "premier-league",
      seasonLabel: "2024/25",
    });
    const dry = await applyHistoricalParticipationRepair({
      sql: primary.sql,
      plan,
      dryRun: true,
    });

    // Names for missing teams (read-only)
    let missingNames: Array<{ id: string; name: string }> = [];
    if (plan.missingTeamIds.length > 0) {
      const rows = await primary.sql`
        select id::text as id, name
        from core.teams
        where id = any(${plan.missingTeamIds}::uuid[])
        order by name
      `;
      missingNames = rows.map((r) => ({ id: String(r.id), name: String(r.name) }));
    }

    const report = {
      ok: true,
      dryRun: true,
      target: { host: id.hostFingerprint, database: id.databaseName },
      plan,
      dryRunCounts: dry,
      missingTeamNames: missingNames,
      notes: [
        "Derived solely from imported matches — no API requests.",
        "Does not assume current-season participants equal historical participants.",
        "Production apply requires explicit owner approval (separate token).",
      ],
      executeCommand:
        "OWNER approval required — not authorized in Phase 6.2 preparation",
    };

    const outDir = join(process.cwd(), "docs", "ops");
    await mkdir(outDir, { recursive: true });
    await writeFile(
      join(outDir, "phase62-historical-participation-dryrun.json"),
      JSON.stringify(report, null, 2),
    );
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await primary.end();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
