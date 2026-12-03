/**
 * TEST-only rehearsal. No production football writes.
 * Club rows are not created from names.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { parseEndpointIdentity } from "../src/lib/db/test-branch";
import { assertPhase64d3aApproval, assertPhase64d3aNotAuthorized } from "./phase64d3a/approvals";
import { BASELINE, MAX_TEST_SQL_BYTES } from "./phase64d3a/scope";

const OPS = join(process.cwd(), "docs", "ops");

async function main() {
  assertPhase64d3aApproval("api");
  const blocked = assertPhase64d3aNotAuthorized();
  const capacity = JSON.parse(await readFile(join(OPS, "phase64d3a-capacity-evidence.json"), "utf8")) as {
    baseline: { testSqlBytes: number; uuidDigests: Record<string, string>; counts: { matches: number } };
  };
  const discovery = JSON.parse(await readFile(join(OPS, "phase64d3a-source-discovery.json"), "utf8")) as {
    datasets: Array<{ classification: string; licensePermitsCommercialUse: boolean; path: string | null; fixtures: number | null }>;
    requests: { discovery: number; retrieval: number; failed: number; remaining: number };
  };
  const primaryHost = parseEndpointIdentity(process.env.DATABASE_DIRECT_URL!).hostFingerprint;
  const testHost = parseEndpointIdentity(process.env.TEST_DATABASE_DIRECT_URL!).hostFingerprint;
  if (testHost.includes("dark-tooth") || testHost === primaryHost) throw new Error("TEST target is not isolated");
  const { primary, test } = openPrimaryAndTestTargets();
  const started = Number(capacity.baseline.testSqlBytes);
  try {
    const before = await test.sql`select current_database() as db, pg_database_size(current_database())::bigint as bytes`;
    const primaryDb = await primary.sql`select current_database() as db, count(*)::int as matches from matches.matches`;
    if (String(before[0]?.db) !== "neondb" || String(primaryDb[0]?.db) !== "neondb") throw new Error("unexpected database name");
    if (Number(primaryDb[0]?.matches) !== BASELINE.matches) throw new Error("production match count changed before rehearsal");
    const marker = `phase64d3a-rollback-${Date.now().toString(36)}`;
    try {
      await test.sql.begin(async (tx) => {
        await tx`
          insert into core.entity_registry (entity_kind, canonical_key, slug, display_name, status)
          values ('club', ${marker}, ${marker}, 'rollback probe', 'active')
        `;
        throw new Error("force rollback");
      });
    } catch (error) {
      if (!(error instanceof Error) || error.message !== "force rollback") throw error;
    }
    const leftover = await test.sql`select 1 from core.entity_registry where canonical_key = ${marker} limit 1`;
    const after = await test.sql`select pg_database_size(current_database())::bigint as bytes`;
    const growth = Number(after[0]?.bytes) - started;
    const digest = await primary.sql`
      select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') as matches
      from matches.matches
    `;
    const permitted = discovery.datasets.filter((row) => row.licensePermitsCommercialUse && (row.fixtures ?? 0) > 0);
    const evidence = {
      phase: "6.4d.3a",
      at: new Date().toISOString(),
      ok: leftover.length === 0 && growth <= MAX_TEST_SQL_BYTES && String(digest[0]?.matches) === capacity.baseline.uuidDigests.matches,
      approvals: blocked,
      productionFootballWrites: 0,
      clubRowsCreated: 0,
      reason: "Candidate club names have no exact provider mapping. No club, competition, or match row was created from a name.",
      representativeDatasets: permitted.length,
      rollbackCommitted: leftover.length !== 0,
      testSqlBytesBefore: started,
      testSqlBytesAfter: Number(after[0]?.bytes),
      sqlGrowthBytes: growth,
      ceilingBytes: MAX_TEST_SQL_BYTES,
      primaryMatches: Number(primaryDb[0]?.matches),
      primaryDigestPreserved: String(digest[0]?.matches) === capacity.baseline.uuidDigests.matches,
    };
    await writeFile(join(OPS, "phase64d3a-test-rehearsal.json"), JSON.stringify(evidence, null, 2));
    await writeFile(join(OPS, "phase64d3a-frontend-readiness.json"), JSON.stringify({
      phase: "6.4d.3a",
      at: evidence.at,
      contract: ["available", "unavailable", "unverified", "not_collected"],
      doNotRenderUnavailableAsZero: true,
      surfaces: {
        dashboard: "available",
        historicalMatchCenter: "available",
        competitionDirectory: "available",
        competitionSeasonPages: "available",
        clubProfiles: "available",
        nationalTeamProfiles: "available",
        playerProfiles: "available",
        coachProfiles: "available",
        derivedStandings: "unverified",
        search: "available",
        favorites: "available",
      },
      fields: {
        matchScores: "17,052 available regulation scores. 735 fixtures have no verified regulation score and must not be shown as 0-0.",
        extraTimeAndShootouts: "available where rows exist. A shootout is not an ordinary score.",
        lineups: "not_collected",
        playerEvents: "not_collected",
        playerStatistics: "not_collected",
        neutralVenue: "unverified",
        additionalClubCompetitions: "not_collected",
      },
      frontendBlockedByMissingCompetitions: false,
    }, null, 2));
    await writeFile(join(OPS, "phase64d3b-import-plan.json"), JSON.stringify({
      phase: "6.4d.3b-plan",
      execute: false,
      ownerApproval: "not_granted",
      productionFootballWrites: 0,
      proposedLimits: {
        maxNewMatches: 0,
        maxNewCompetitions: 0,
        reason: "No candidate edition is verified_complete with resolved club identities. The suggested 2,000-match batch is not proposed.",
      },
      datasetsApprovedForImport: [],
      rankedGaps: discovery.datasets.map((row) => ({ path: row.path, classification: row.classification, fixtures: row.fixtures })),
      requestBudget: discovery.requests,
      backupStrategy: "A production import, when later approved, needs its own dump and a separate isolated restore before that dump is recoverable.",
      gates: ["fresh baseline", "verified license", "verified_complete or explicitly accepted partial coverage", "resolved club identities", "score semantics", "capacity", "green quality suite"],
    }, null, 2));
    console.log(JSON.stringify({ ok: evidence.ok, growth, rollbackCommitted: evidence.rollbackCommitted, clubRowsCreated: 0 }));
    if (!evidence.ok) process.exit(1);
  } finally {
    await primary.end();
    await test.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
