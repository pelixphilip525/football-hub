import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadLocalEnv } from "../src/lib/env/load-local";
import { openDatabaseTarget } from "../src/lib/db/target-client";

loadLocalEnv();

const PLAN = "docs/ops/phase16a5-quota-reconciliation.json";
const DELTA = 24;
const DATE = "2026-12-12";

function fail(reason: string, extra: Record<string, unknown> = {}): never {
  console.log(JSON.stringify({ ok: false, applied: false, reason, ...extra }));
  process.exit(1);
}

async function main() {
  const plan = JSON.parse(readFileSync(PLAN, "utf8")) as { applied?: boolean; requests?: unknown[] };
  if (plan.applied === true) fail("already-applied");
  if (!Array.isArray(plan.requests) || plan.requests.length !== DELTA) fail("request-list");
  const pooled = process.env.DATABASE_URL?.trim();
  const direct = process.env.DATABASE_DIRECT_URL?.trim();
  if (!pooled || !direct) fail("database-urls-missing");
  const primary = openDatabaseTarget({ kind: "primary", pooledUrl: pooled, directUrl: direct });
  try {
    const host = primary.identity.hostFingerprint.replace("-pooler", "");
    if (!host.startsWith("ep-blue-frog-bi1rmaxd") || primary.identity.databaseName !== "neondb") fail("wrong-target");
    const rows = await primary.sql<{ reserved_count: number; confirmed_count: number }[]>`
      select d.reserved_count, d.confirmed_count
      from system.api_usage_daily d
      join system.api_quota_groups g on g.id = d.quota_group_id
      where g.provider_code = 'football_data'
        and g.name = 'shared-default'
        and g.shared_allowance = true
        and d.usage_date = ${DATE}`;
    if (rows.length !== 1) fail("usage-row-count", { rows: rows.length });
    const before = rows[0]!;
    if (before.reserved_count !== 5 || before.confirmed_count !== 5) {
      fail("unexpected-baseline", { reserved: before.reserved_count, confirmed: before.confirmed_count });
    }
    const updated = await primary.sql<{ reserved_count: number; confirmed_count: number }[]>`
      update system.api_usage_daily d
      set reserved_count = d.reserved_count + ${DELTA},
          confirmed_count = d.confirmed_count + ${DELTA},
          updated_at = now()
      from system.api_quota_groups g
      where d.quota_group_id = g.id
        and g.provider_code = 'football_data'
        and g.name = 'shared-default'
        and g.shared_allowance = true
        and d.usage_date = ${DATE}
        and d.reserved_count = 5
        and d.confirmed_count = 5
      returning d.reserved_count, d.confirmed_count`;
    if (updated.length !== 1 || updated[0]?.reserved_count !== 29 || updated[0]?.confirmed_count !== 29) {
      fail("update-mismatch", { updated: updated.length });
    }
    const next = {
      ...plan,
      approved: true,
      applied: true,
      usageDate: DATE,
      before: { reserved: 5, confirmed: 5 },
      after: { reserved: 29, confirmed: 29 },
      proposedDelta: { reserved: DELTA, confirmed: DELTA },
    };
    writeFileSync(join(process.cwd(), PLAN), JSON.stringify(next, null, 2));
    console.log(JSON.stringify({ ok: true, applied: true, before: { reserved: 5, confirmed: 5 }, after: { reserved: 29, confirmed: 29 } }));
  } finally {
    await primary.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "reconcile failed";
  console.log(JSON.stringify({ ok: false, applied: false, reason: message.replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]") }));
  process.exit(1);
});
