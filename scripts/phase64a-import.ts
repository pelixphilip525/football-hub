/**
 * Phase 6.4A historical import orchestrator.
 * Production writes only after gates A–G pass. Never bypass.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { existsSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { assertAllPhase64aApprovals } from "./phase64a/approvals";

type Gate = { id: string; name: string; ok: boolean; blocker: string | null };

function readJson(path: string): Record<string, unknown> | null {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function main() {
  const started = Date.now();
  const approvals = assertAllPhase64aApprovals();
  const ops = join(process.cwd(), "docs/ops");
  const testEv = readJson(join(ops, "phase64a-test-recovery-evidence.json"));
  const restoreEv = readJson(join(ops, "phase64a-phase63c4c-restore-evidence.json"));
  const benchEv = readJson(join(ops, "phase64a-match-benchmark.json"));
  const inventory = readJson(join(ops, "phase64a-dataset-inventory.json"));

  const gates: Gate[] = [
    {
      id: "A",
      name: "TEST connectivity recovered",
      ok: Boolean((testEv as { analysis?: { testOk?: boolean } } | null)?.analysis?.testOk),
      blocker: "TEST 28P01 on ep-dark-tooth-bi64z5tf; owner must refresh TEST_* URLs from Neon branch connection details without rotating the shared primary role.",
    },
    {
      id: "B",
      name: "Latest production backup restored and verified",
      ok: Boolean(restoreEv?.backupRecoverable),
      blocker: restoreEv
        ? "Restore evidence present but backupRecoverable is not true."
        : "Restore evidence missing.",
    },
    {
      id: "C",
      name: "Bulk match integration tests passed",
      ok: false,
      blocker: "TEST unavailable; isolated bulk match integration tests did not run successfully.",
    },
    {
      id: "D",
      name: "Representative historical match benchmarks completed",
      ok: Boolean(benchEv && benchEv.target === "test" && !benchEv.status),
      blocker: "npm run db:phase64-match-benchmark did not complete on TEST.",
    },
    {
      id: "E",
      name: "Historical dataset scope, license and identities verified",
      ok: Boolean(inventory?.ok),
      blocker: "Dataset inventory not verified.",
    },
    {
      id: "F",
      name: "Storage and compute capacity confirmed sufficient",
      ok: false,
      blocker:
        "TEST benchmark storage growth not measured. Project-wide Neon remaining capacity is not equal to primary pg_database_size; owner confirmation required if TEST remains down.",
    },
    {
      id: "G",
      name: "All relevant automated tests passed",
      ok: false,
      blocker: "Full suite not green while TEST-dependent tests fail authentication.",
    },
  ];
  for (const g of gates) {
    if (g.ok) g.blocker = null;
  }

  const allOk = gates.every((g) => g.ok);
  const evidence = {
    phase: "6.4a",
    at: new Date().toISOString(),
    approvals,
    productionHistoricalWrites: false,
    reason: allOk
      ? "gates_passed"
      : "mandatory_gate_failed",
    failedGates: gates.filter((g) => !g.ok).map((g) => ({ id: g.id, name: g.name, blocker: g.blocker })),
    gates,
    matchesExamined: 0,
    matchesInserted: 0,
    matchesUnchanged: 0,
    matchesUpdated: 0,
    matchesDeferred: 0,
    matchesRejected: 0,
    fullTimeScoresInserted: 0,
    newSeasons: 0,
    newClubs: 0,
    newProfiles: 0,
    newParticipation: 0,
    liveHttpRequests: 0,
    durationMs: Date.now() - started,
    note: "No production historical writes. Existing 380 match UUIDs preserved.",
  };
  await mkdir(ops, { recursive: true });
  await writeFile(join(ops, "phase64a-import-evidence.json"), JSON.stringify(evidence, null, 2));
  await writeFile(join(ops, "phase64a-season-metrics.jsonl"), "");
  await writeFile(
    join(ops, "phase64a-backup-evidence.json"),
    JSON.stringify(
      {
        phase: "6.4a",
        productionDataChanged: false,
        newDumpCreated: false,
        retainVerifiedReference: {
          objectKey: "postgres/2026-12-02/phase63c4c-post-enrich.dump",
          sha256: "e40b063a0b1c7dc7b2dacf1dcfa8f2097d9932401545e565816450dccffd2bf7",
        },
      },
      null,
      2,
    ),
  );
  console.log(
    JSON.stringify(
      {
        ok: allOk,
        productionHistoricalWrites: false,
        failedGates: evidence.failedGates,
      },
      null,
      2,
    ),
  );
  if (!allOk) process.exit(2);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
