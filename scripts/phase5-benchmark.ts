/**
 * Phase 5 synthetic throughput benchmark — in-memory default;
 * optional isolated TEST branch microbench when gated env is present.
 * No primary writes. No live football APIs.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import {
  assertIsolatedTestBranchGate,
  getTestBranchUrls,
} from "../src/lib/db/test-branch";
import { normalizeAliasKey, parseSeasonLabel } from "../src/lib/ingestion/normalizers/shared";
import { deterministicHash } from "../src/lib/ingestion/content-hash";
import { mergeRecords } from "../src/lib/ingestion/merge-policy";
import { decideUpsert } from "../src/lib/ingestion/persistence/upsert-helpers";
import { resolveEntity } from "../src/lib/ingestion/entity-resolver";
import { loadSyntheticDataset } from "../tests/fixtures/phase5-synthetic/load";
import type { ProviderCode } from "../src/types/canonical";

type BenchRow = {
  n: number;
  pass: string;
  ms: number;
  recordsPerSec: number;
};

type BenchJson = {
  ok: boolean;
  target: "in-memory" | "in-memory+test-branch";
  hashSkipUnchanged: boolean;
  benches: BenchRow[];
  dbMicrobench?: { ms: number; detail: string } | null;
};

function synthPlayers(n: number) {
  const base = loadSyntheticDataset().players;
  const out: Array<{
    fullName: string;
    dateOfBirth?: string;
    providerCode: ProviderCode;
    externalId: string;
  }> = [];
  for (let i = 0; i < n; i++) {
    const tpl = base[i % base.length]!;
    out.push({
      fullName: `${tpl.fullName ?? "Player"} ${i}`,
      dateOfBirth: tpl.dateOfBirth ?? undefined,
      providerCode: tpl.providerCode as ProviderCode,
      externalId: `${tpl.externalId}:bench:${i}`,
    });
  }
  return out;
}

async function benchPass(n: number): Promise<{ ms: number; hashSkipOk: boolean }> {
  const players = synthPlayers(n);
  const map = new Map<string, string>();
  for (const p of players) {
    map.set(`${p.providerCode}:${p.externalId}`, crypto.randomUUID());
  }

  const t0 = performance.now();
  for (const p of players) {
    normalizeAliasKey(p.fullName);
    parseSeasonLabel("2023/24");
    const incoming = { fullName: p.fullName, dateOfBirth: p.dateOfBirth };
    const hash = deterministicHash(incoming, {
      excludeKeys: new Set(["observedAt", "fetchedAt", "ingestedAt"]),
    });
    mergeRecords(
      { displayName: p.fullName },
      { displayName: `${p.fullName} Alt` },
      {
        entityKind: "player",
        incomingProvider: p.providerCode,
        existingProvider: "api_football",
      },
    );
    await resolveEntity(
      {
        findByExternalId: async () => map.get(`${p.providerCode}:${p.externalId}`) ?? null,
        listExternalIds: async () => [],
        findCandidates: async () => [],
      },
      {
        entityKind: "player",
        providerCode: p.providerCode,
        externalId: p.externalId,
        record: incoming,
      },
    );
    decideUpsert({
      existing: { ...incoming, contentHash: hash },
      incoming,
      entityKind: "player",
      incomingProvider: p.providerCode,
    });
  }
  const ms = performance.now() - t0;

  let unchanged = 0;
  const t1 = performance.now();
  for (const p of players) {
    const incoming = { fullName: p.fullName, dateOfBirth: p.dateOfBirth };
    const hash = deterministicHash(incoming, {
      excludeKeys: new Set(["observedAt", "fetchedAt", "ingestedAt"]),
    });
    const d = decideUpsert({
      existing: { ...incoming, contentHash: hash },
      incoming,
      entityKind: "player",
      incomingProvider: p.providerCode,
    });
    if (d.action === "unchanged") unchanged += 1;
  }
  const reprocessMs = performance.now() - t1;
  const hashSkipOk = unchanged === players.length;
  return { ms: ms + reprocessMs, hashSkipOk };
}

async function optionalDbMicrobench(): Promise<{ ms: number; detail: string } | null> {
  const gate = assertIsolatedTestBranchGate();
  if (!gate.ok) return null;
  getTestBranchUrls();
  const { resetDbCache } = await import("../src/lib/db/client");
  const { upsertSyncCheckpoint, getSyncCheckpoint } = await import(
    "../src/lib/db/repositories/ingestion-ops"
  );
  const pooled = process.env.TEST_DATABASE_URL!.trim();
  const prev = process.env.DATABASE_URL;
  process.env.DATABASE_URL = pooled;
  resetDbCache();
  const workload = `phase5_bench_${Date.now()}`;
  const provider = "synth_bench";
  const t0 = performance.now();
  try {
    for (let i = 0; i < 20; i++) {
      await upsertSyncCheckpoint({
        workload,
        provider,
        cursor: `c-${i}`,
        status: "running",
        coverage: { i },
        lastSuccessAt: new Date(),
      });
    }
    const last = await getSyncCheckpoint(workload, provider);
    const ms = performance.now() - t0;
    const { getDb } = await import("../src/lib/db/client");
    const { syncCheckpoints } = await import("../src/lib/db/schema");
    const { eq } = await import("drizzle-orm");
    await getDb()
      .delete(syncCheckpoints)
      .where(eq(syncCheckpoints.workload, workload));
    return { ms, detail: last ? `cursor=${last.cursor}` : "no-row" };
  } finally {
    if (prev !== undefined) process.env.DATABASE_URL = prev;
    resetDbCache();
  }
}

async function main() {
  const sizes = [100, 1000, 5000] as const;
  const benches: BenchRow[] = [];
  let hashSkipUnchanged = true;

  for (const n of sizes) {
    if (n === 5000 && process.env.FH_BENCH_SKIP_5K === "1") continue;
    const { ms, hashSkipOk } = await benchPass(n);
    hashSkipUnchanged &&= hashSkipOk;
    benches.push({
      n,
      pass: "normalize_hash_resolve_merge_reprocess",
      ms: Math.round(ms * 100) / 100,
      recordsPerSec: Math.round((n / ms) * 1000 * 100) / 100,
    });
  }

  const dbMicrobench = await optionalDbMicrobench();

  const out: BenchJson = {
    ok: hashSkipUnchanged,
    target: dbMicrobench ? "in-memory+test-branch" : "in-memory",
    hashSkipUnchanged,
    benches,
    dbMicrobench,
  };
  console.log(JSON.stringify(out, null, 2));
  process.exit(out.ok ? 0 : 1);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});