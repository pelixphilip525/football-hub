/**
 * Isolated TEST provenance cases. Synthetic rows are removed before exit.
 * Production is not opened.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import postgres, { type Sql } from "postgres";
import { parseEndpointIdentity } from "../src/lib/db/test-branch";
import { insertIdentityProvenance } from "../src/lib/ingestion/identity-provenance";
import { assertAllPhase64d2c1Approvals } from "./phase64d2c1/approvals";
import { MAX_TEST_SQL_BYTES } from "./phase64d2c1/scope";

async function main() {
  assertAllPhase64d2c1Approvals();
  const url = process.env.TEST_DATABASE_DIRECT_URL?.trim();
  if (!url) throw new Error("TEST direct url missing");
  const host = parseEndpointIdentity(url).hostFingerprint;
  if (!host.includes("holy-rice") || host.includes("dark-tooth") || host.includes("blue-frog")) {
    throw new Error("TEST target rejected");
  }
  const sql = postgres(url, { max: 2, idle_timeout: 20, connect_timeout: 30, onnotice: () => undefined });
  const before = Number((await sql`select pg_database_size(current_database())::bigint as b`)[0]?.b ?? 0);
  const entity = await sql`select id::text from core.entity_registry limit 1`;
  const entityId = String(entity[0]?.id);
  const recordId = `phase64d2c1:${Date.now()}`;
  const results: Record<string, string> = {};
  try {
    await sql.begin(async (tx) => {
      results.first = await insertIdentityProvenance(tx, {
        canonicalEntityId: entityId, recordKind: "phase64d2c1_audit", recordId, providerCode: "audit", evidence: { n: 1 },
      });
      results.identical = await insertIdentityProvenance(tx, {
        canonicalEntityId: entityId, recordKind: "phase64d2c1_audit", recordId, providerCode: "audit", evidence: { n: 1 },
      });
      results.changed = await insertIdentityProvenance(tx, {
        canonicalEntityId: entityId, recordKind: "phase64d2c1_audit", recordId, providerCode: "audit", evidence: { n: 2 },
      });
      results.otherProvider = await insertIdentityProvenance(tx, {
        canonicalEntityId: entityId, recordKind: "phase64d2c1_audit", recordId, providerCode: "audit_other", evidence: { n: 1 },
      });
      throw new Error("rollback");
    });
  } catch (error) {
    results.rollback = error instanceof Error && error.message === "rollback" ? "rolled_back" : "failed";
  }
  const afterRollback = await sql`
    select count(*)::int as c from ingestion.source_provenance
    where record_kind = 'phase64d2c1_audit' and record_id = ${recordId}
  `;
  results.rowsAfterRollback = String(afterRollback[0]?.c ?? 0);
  const committedId = `${recordId}:committed`;
  results.committed = await insertIdentityProvenance(sql, {
    canonicalEntityId: entityId, recordKind: "phase64d2c1_audit", recordId: committedId, providerCode: "audit", evidence: { n: 1 },
  });
  results.resume = await insertIdentityProvenance(sql, {
    canonicalEntityId: entityId, recordKind: "phase64d2c1_audit", recordId: committedId, providerCode: "audit", evidence: { n: 1 },
  });
  const concurrentId = `${recordId}:concurrent`;
  const left = postgres(url, { max: 1, idle_timeout: 20, connect_timeout: 30, onnotice: () => undefined });
  const right = postgres(url, { max: 1, idle_timeout: 20, connect_timeout: 30, onnotice: () => undefined });
  try {
    let release = () => {
      /* set when the promise is created */
    };
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const run = async (client: Sql) => client.begin(async (tx) => {
      const outcome = await insertIdentityProvenance(tx, {
        canonicalEntityId: entityId, recordKind: "phase64d2c1_audit", recordId: concurrentId, providerCode: "audit", evidence: { n: 1 },
      });
      if (outcome === "inserted") release();
      else await gate;
      return outcome;
    });
    const pair = await Promise.all([run(left), run(right)]);
    results.concurrent = pair.slice().sort().join(",");
  } finally {
    await left.end({ timeout: 5 });
    await right.end({ timeout: 5 });
  }
  await sql`
    delete from ingestion.source_provenance
    where record_kind = 'phase64d2c1_audit' and record_id like 'phase64d2c1:%'
  `;
  const after = Number((await sql`select pg_database_size(current_database())::bigint as b`)[0]?.b ?? 0);
  const growth = after - before;
  const ok = results.first === "inserted"
    && results.identical === "skipped_identical"
    && results.changed === "inserted"
    && results.otherProvider === "inserted"
    && results.rollback === "rolled_back"
    && results.rowsAfterRollback === "0"
    && results.committed === "inserted"
    && results.resume === "skipped_identical"
    && results.concurrent === "inserted,skipped_identical"
    && growth <= MAX_TEST_SQL_BYTES;
  await writeFile(join(process.cwd(), "docs", "ops", "phase64d2c1-provenance-evidence.json"), JSON.stringify({
    phase: "6.4d.2c.1",
    target: "test",
    productionProvenanceDeleted: false,
    results,
    testSqlBefore: before,
    testSqlAfter: after,
    growthBytes: growth,
    ok,
  }, null, 2));
  console.log(JSON.stringify({ ok, results, growthBytes: growth }));
  await sql.end({ timeout: 5 });
  if (!ok) process.exit(1);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
