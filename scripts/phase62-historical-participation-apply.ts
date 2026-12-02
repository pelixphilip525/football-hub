/**
 * Phase 6.2 — apply historical PL 2024/25 participation repair.
 * Requires OWNER_PHASE62_HISTORICAL_APPROVAL_TOKEN=OWNER_PHASE62_HISTORICAL_OK
 * No external API requests.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openDatabaseTarget } from "../src/lib/db/target-client";
import { parseEndpointIdentity } from "../src/lib/db/test-branch";
import {
  analyzeHistoricalParticipationFromMatches,
  applyHistoricalParticipationRepair,
} from "../src/lib/ingestion/repair/historical-participation";
import { assertPhase62Approval } from "./phase62/approvals";

async function main() {
  try {
    assertPhase62Approval("historical");
  } catch (e) {
    console.log(e instanceof Error ? e.message : e);
    process.exit(2);
  }

  const execute = process.argv.includes("--execute");
  if (!execute) {
    console.log(
      JSON.stringify({
        ok: false,
        message: "Pass --execute after approval token is set (dry-run use phase62-historical-participation-dryrun.ts)",
      }),
    );
    process.exit(2);
  }

  const primary = openDatabaseTarget({
    kind: "primary",
    pooledUrl: process.env.DATABASE_URL!.trim(),
    directUrl: process.env.DATABASE_DIRECT_URL!.trim(),
  });
  const id = parseEndpointIdentity(process.env.DATABASE_DIRECT_URL!.trim());

  try {
    const before = await analyzeHistoricalParticipationFromMatches(primary.sql, {
      competitionSlug: "premier-league",
      seasonLabel: "2024/25",
    });
    if (before.matchCount !== 380 || before.distinctTeamCount !== 20) {
      console.log(
        JSON.stringify({
          ok: false,
          message: "Fail-closed: historical season shape diverged from approved dry-run",
          before,
        }),
      );
      process.exit(1);
    }

    const applied = await applyHistoricalParticipationRepair({
      sql: primary.sql,
      plan: before,
      dryRun: false,
      batchSize: 50,
    });

    const after = await analyzeHistoricalParticipationFromMatches(primary.sql, {
      competitionSlug: "premier-league",
      seasonLabel: "2024/25",
    });

    const totalParticipants = await primary.sql`
      select count(*)::int as n from core.competition_participants
    `;

    const report = {
      ok:
        applied.failed === 0 &&
        after.existingParticipantCount === 20 &&
        after.expectedInserts === 0 &&
        Number(totalParticipants[0]?.n) === 136,
      approval: "OWNER_PHASE62_HISTORICAL_OK",
      target: { host: id.hostFingerprint, database: id.databaseName },
      before: {
        participants: before.existingParticipantCount,
        missing: before.expectedInserts,
        matches: before.matchCount,
        distinctTeams: before.distinctTeamCount,
      },
      applied,
      after: {
        participants: after.existingParticipantCount,
        missing: after.expectedInserts,
        totalCompetitionParticipants: Number(totalParticipants[0]?.n ?? 0),
      },
      apiRequests: 0,
    };

    const outDir = join(process.cwd(), "docs", "ops");
    await mkdir(outDir, { recursive: true });
    await writeFile(
      join(outDir, "phase62-historical-participation-applied.json"),
      JSON.stringify(report, null, 2),
    );
    console.log(JSON.stringify(report, null, 2));
    process.exit(report.ok ? 0 : 1);
  } finally {
    await primary.end();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
