/**
 * Phase 6.1.1 — idempotent club_profiles repair.
 *
 * Default: dry-run against explicit --target=test|primary.
 * Apply requires --execute and, for primary, OWNER_IMPORT_APPROVAL_TOKEN=OWNER_IMPORT_OK.
 * No new external API requests. No team duplicates. No deletions.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import postgres from "postgres";
import {
  assertIsolatedTestBranchGate,
  getTestBranchUrls,
  parseEndpointIdentity,
} from "../src/lib/db/test-branch";
import { resetDbCache } from "../src/lib/db/client";
import { resetServerEnvCache } from "../src/lib/env";
import {
  applyClubProfileRepair,
  collectClubProfileRepairPlan,
  estimateClubProfileStorageBytes,
  fingerprintPlan,
  loadFdTeamMetaFromCache,
  type ClubProfileRepairResult,
} from "../src/lib/ingestion/repair/club-profiles";

const OWNER_EXPECTED = "OWNER_IMPORT_OK";

function parseArgs(argv: string[]): {
  target: "test" | "primary" | null;
  execute: boolean;
  batchSize: number;
} {
  const targetRaw = argv.find((a) => a.startsWith("--target="))?.slice("--target=".length);
  const execute = argv.includes("--execute");
  const batchRaw = argv.find((a) => a.startsWith("--batch-size="))?.slice("--batch-size=".length);
  const target: "test" | "primary" | null =
    targetRaw === "primary" || targetRaw === "test" ? targetRaw : null;
  const batchSize = batchRaw ? Number(batchRaw) : 50;
  return { target, execute, batchSize: Number.isFinite(batchSize) ? batchSize : 50 };
}

function wireDb(pooled: string, direct: string) {
  process.env.DATABASE_URL = pooled;
  process.env.DATABASE_URL_POOLED = pooled;
  process.env.DATABASE_DIRECT_URL = direct;
  resetServerEnvCache();
  resetDbCache();
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.target) {
    console.log(
      JSON.stringify(
        {
          ok: false,
          message:
            "Explicit --target=test|primary required (fail-closed). Default mode is dry-run; add --execute to apply.",
        },
        null,
        2,
      ),
    );
    process.exit(2);
  }

  const dryRun = !args.execute;
  const gate = assertIsolatedTestBranchGate();
  if (!gate.ok) {
    console.log(JSON.stringify({ ok: false, code: gate.code, message: gate.message }, null, 2));
    process.exit(2);
  }

  const testUrls = getTestBranchUrls();
  const prodPooled = process.env.DATABASE_URL!.trim();
  const prodDirect = process.env.DATABASE_DIRECT_URL!.trim();
  // Capture production identity BEFORE any wireDb mutation.
  const prodId = parseEndpointIdentity(prodDirect);
  const testId = parseEndpointIdentity(testUrls.direct);

  let pooled: string;
  let direct: string;
  if (args.target === "test") {
    pooled = testUrls.pooled;
    direct = testUrls.direct;
  } else {
    if (!dryRun && process.env.OWNER_IMPORT_APPROVAL_TOKEN !== OWNER_EXPECTED) {
      console.log(
        JSON.stringify(
          {
            ok: false,
            message:
              "Primary --execute requires OWNER_IMPORT_APPROVAL_TOKEN=OWNER_IMPORT_OK. Dry-run allowed without token.",
          },
          null,
          2,
        ),
      );
      process.exit(2);
    }
    pooled = prodPooled;
    direct = prodDirect;
  }

  wireDb(pooled, direct);
  const expected = parseEndpointIdentity(direct);
  const sql = postgres(direct, {
    max: 4,
    idle_timeout: 20,
    connect_timeout: 30,
    onnotice: () => undefined,
  });

  try {
    const live = await sql`select current_database() as db`;
    const liveDb = String(live[0]?.db ?? "");
    if (liveDb !== expected.databaseName) {
      throw new Error(
        `Fail-closed: connected database name mismatch (expected ${expected.databaseName})`,
      );
    }
    const norm = (h: string) => h.replace("-pooler", "");
    if (args.target === "test") {
      if (norm(expected.hostFingerprint) === norm(prodId.hostFingerprint)) {
        throw new Error("Fail-closed: test target resolved to production host");
      }
      if (norm(expected.hostFingerprint) !== norm(testId.hostFingerprint)) {
        throw new Error("Fail-closed: test target host mismatch");
      }
    } else if (norm(expected.hostFingerprint) !== norm(prodId.hostFingerprint)) {
      throw new Error("Fail-closed: primary target host mismatch");
    }

    const fdMeta = await loadFdTeamMetaFromCache();
    const plan = await collectClubProfileRepairPlan(sql, fdMeta);
    const applyCounts = await applyClubProfileRepair({
      sql,
      rows: plan.rows.filter((r) => !r.hasProfile || r.websiteUrl || r.venueStadiumId || r.city),
      dryRun,
      batchSize: args.batchSize,
    });

    // For dry-run missing-only insert estimate preferred by operators:
    const expectedNewProfiles = plan.counts.missingProfiles;
    const target: "test" | "primary" = args.target;
    const result: ClubProfileRepairResult = {
      ok: applyCounts.failed === 0,
      dryRun,
      target,
      hostFingerprint: expected.hostFingerprint,
      databaseName: expected.databaseName,
      batchSize: args.batchSize,
      counts: {
        ...plan.counts,
        ...applyCounts,
        // Prefer explicit missing→insert expectation on dry-run
        inserted: dryRun ? expectedNewProfiles : applyCounts.inserted,
      },
      planned: plan.rows.filter((r) => !r.hasProfile),
      estimatedStorageBytes: estimateClubProfileStorageBytes(expectedNewProfiles),
      message: dryRun
        ? "Dry-run only — no writes. Owner approval required before primary --execute."
        : "Repair applied.",
    };

    const outDir = join(process.cwd(), "docs", "ops");
    await mkdir(outDir, { recursive: true });
    // Preserve the approved pre-repair dry-run artifact; write post-repair
    // idempotency dry-runs to a separate filename.
    const evidenceKind = !dryRun
      ? "applied"
      : plan.counts.missingProfiles === 0 && plan.counts.existingProfiles > 0
        ? "idempotency-dryrun"
        : "dryrun";
    const outPath = join(
      outDir,
      `phase611-club-profiles-${args.target}-${evidenceKind}.json`,
    );
    await writeFile(
      outPath,
      JSON.stringify(
        {
          ...result,
          planFingerprint: fingerprintPlan(plan.rows),
          fdMetaCached: fdMeta.size,
          executionCommand: {
            dryRunTest:
              "npx tsx scripts/phase611-repair-club-profiles.ts --target=test",
            dryRunPrimary:
              "npx tsx scripts/phase611-repair-club-profiles.ts --target=primary",
            executeTest:
              "npx tsx scripts/phase611-repair-club-profiles.ts --target=test --execute",
            executePrimary:
              "OWNER_IMPORT_APPROVAL_TOKEN=OWNER_IMPORT_OK npx tsx scripts/phase611-repair-club-profiles.ts --target=primary --execute",
          },
          requiredOwnerApproval: args.target === "primary" && !dryRun,
          freshPostImportBackupRequired: true,
        },
        null,
        2,
      ),
    );

    console.log(JSON.stringify({ ...result, evidencePath: outPath }, null, 2));
    process.exit(result.ok ? 0 : 1);
  } finally {
    await sql.end({ timeout: 5 });
    resetDbCache();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
