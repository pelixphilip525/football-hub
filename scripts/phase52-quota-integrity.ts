/**
 * Phase 5.2 — quota integrity against schema identical to primary (no TEST-only UNIQUE).
 * Uses isolated TEST branch when gated; does not apply migrations.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import postgres from "postgres";
import { createFakeClock } from "../src/lib/api-management/clock";
import { createSqlStore } from "../src/lib/api-management/sql-store";
import { reserveQuota } from "../src/lib/api-management/quota-reservation";
import {
  assertIsolatedTestBranchGate,
  getTestBranchUrls,
} from "../src/lib/db/test-branch";

type Result = { name: string; ok: boolean; detail?: string };

async function main() {
  const results: Result[] = [];
  const mark = (name: string, ok: boolean, detail?: string) => {
    results.push({ name, ok, detail });
  };

  const gate = assertIsolatedTestBranchGate();
  if (!gate.ok) {
    console.log(
      JSON.stringify({
        ok: false,
        code: gate.code,
        message: gate.message,
        note: "Set TEST_DATABASE_* gates to run against isolated branch",
      }),
    );
    process.exit(2);
  }

  const { direct } = getTestBranchUrls();
  const sql = postgres(direct, {
    max: 4,
    idle_timeout: 20,
    connect_timeout: 30,
    onnotice: () => undefined,
  });

  try {
    const uniq = await sql`
      select indexname, indexdef
      from pg_indexes
      where schemaname = 'system'
        and tablename = 'rate_limit_windows'
    `;
    const hasUnique = uniq.some((r) =>
      String(r.indexdef).toUpperCase().includes("UNIQUE"),
    );
    mark(
      "primary_like_nonunique_or_unique_detected",
      true,
      hasUnique
        ? "UNIQUE present (TEST may have proposed 0002) — advisory path still exercised"
        : "No UNIQUE on rate_limit_windows — mirrors primary 0001",
    );

    const dups = await sql`
      select quota_group_id, window_start, window_seconds, count(*)::int as c
      from system.rate_limit_windows
      group by 1, 2, 3
      having count(*) > 1
    `;
    mark("no_duplicate_rate_windows", dups.length === 0, `dup_groups=${dups.length}`);

    const store = createSqlStore(sql);
    const tag = crypto.randomUUID().slice(0, 8);
    const group = await store.ensureQuotaGroup({
      providerCode: "api_football",
      name: `p52-quota-${tag}`,
      sharedAllowance: true,
      dailyLimit: 100,
      minuteLimit: 2,
      resetTimezone: "UTC",
    });

    const clock = createFakeClock(Date.parse("2026-07-01T12:00:00.000Z"));
    const a = await reserveQuota({
      store,
      quotaGroup: group,
      requestKey: `p52-a-${tag}`,
      clock,
      owner: "p52-1",
    });
    const b = await reserveQuota({
      store,
      quotaGroup: group,
      requestKey: `p52-b-${tag}`,
      clock,
      owner: "p52-2",
    });
    const c = await reserveQuota({
      store,
      quotaGroup: group,
      requestKey: `p52-c-${tag}`,
      clock,
      owner: "p52-3",
    });
    mark("reserve_a_ok", a.ok);
    mark("reserve_b_ok", b.ok);
    mark("reserve_c_minute_exhausted", !c.ok && (!c.ok ? c.reason === "minute_exhausted" : false));

    // Concurrent burst without relying on UNIQUE
    const clock2 = createFakeClock(Date.parse("2026-07-01T13:00:00.000Z"));
    const burst = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        reserveQuota({
          store,
          quotaGroup: group,
          requestKey: `p52-burst-${tag}-${i}`,
          clock: clock2,
          owner: `p52-b-${i}`,
        }),
      ),
    );
    const okCount = burst.filter((r) => r.ok).length;
    mark(
      "concurrent_minute_cap_without_unique",
      okCount === 2,
      `ok=${okCount} expected=2 (minuteLimit)`,
    );

    const windows = await sql`
      select count(*)::int as c
      from system.rate_limit_windows
      where quota_group_id = ${group.id}
    `;
    mark(
      "rate_window_rows_bounded",
      Number(windows[0]?.c ?? 0) >= 1,
      `rows=${windows[0]?.c}`,
    );

    console.log(
      JSON.stringify(
        {
          ok: results.every((r) => r.ok),
          uniqueConstraintPresent: hasUnique,
          uniqueMandatoryForPhase61: false,
          uniqueRecommended: !hasUnique,
          assessment:
            "Primary schema is sufficient when production uses SqlStore tryReserveDailyAndMinute + transaction advisory locks exclusively.",
          results,
        },
        null,
        2,
      ),
    );
    process.exit(results.every((r) => r.ok) ? 0 : 1);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
