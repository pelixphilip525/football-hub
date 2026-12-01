/**
 * Phase 4 isolated integration — TEST Neon branch only.
 * Concurrent quota reservation + job claim. No primary writes. No live football APIs.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import postgres from "postgres";
import {
  assertIsolatedTestBranchGate,
  getTestBranchUrls,
} from "../src/lib/db/test-branch";

type Result = { name: string; ok: boolean; detail?: string };

async function main() {
  const gate = assertIsolatedTestBranchGate();
  if (!gate.ok) {
    console.error(JSON.stringify({ ok: false, code: gate.code, message: gate.message }));
    process.exit(2);
  }

  const { direct } = getTestBranchUrls();
  const sql = postgres(direct, { max: 4, onnotice: () => undefined });
  const results: Result[] = [];
  const mark = (name: string, ok: boolean, detail?: string) => {
    results.push({ name, ok, detail });
  };

  const groupId = crypto.randomUUID();
  const jobKey = `phase4:test:${crypto.randomUUID()}`;

  try {
    await sql`
      insert into system.api_quota_groups (id, provider_code, name, shared_allowance, daily_limit, minute_limit, reset_timezone)
      values (${groupId}, 'api_football', ${`phase4-${groupId.slice(0, 8)}`}, true, 2, 100, 'UTC')
    `;

    const date = new Date().toISOString().slice(0, 10);
    await sql`
      insert into system.api_usage_daily (quota_group_id, usage_date, reserved_count, confirmed_count)
      values (${groupId}, ${date}, 0, 0)
    `;

    const reserve = async () => {
      const rows = await sql`
        update system.api_usage_daily
        set reserved_count = reserved_count + 1, updated_at = now()
        where quota_group_id = ${groupId}
          and usage_date = ${date}
          and reserved_count + 1 <= 2
        returning reserved_count
      `;
      return rows.length === 1;
    };

    const outcomes = await Promise.all([reserve(), reserve(), reserve()]);
    const successCount = outcomes.filter(Boolean).length;
    mark("concurrent_daily_reservation", successCount === 2, `successes=${successCount}`);

    await sql`
      insert into system.sync_jobs (job_key, workload, status, priority, next_run_at, retry_count)
      values (${jobKey}, 'phase4_test', 'queued', 10, now(), 0)
    `;

    const claim = async (owner: string) => {
      const rows = await sql`
        update system.sync_jobs
        set status = 'running',
            lease_owner = ${owner},
            lease_expires_at = now() + interval '60 seconds',
            updated_at = now()
        where id = (
          select id from system.sync_jobs
          where job_key = ${jobKey}
            and status in ('idle','queued','retry')
            and (lease_expires_at is null or lease_expires_at < now())
          for update skip locked
          limit 1
        )
        returning id, lease_owner
      `;
      return rows[0] ?? null;
    };

    const [c1, c2] = await Promise.all([claim("w1"), claim("w2")]);
    const claimed = [c1, c2].filter(Boolean);
    mark("job_claim_skip_locked", claimed.length === 1, `claimed=${claimed.length}`);

    await sql`delete from system.sync_jobs where job_key = ${jobKey}`;
    await sql`delete from system.api_usage_daily where quota_group_id = ${groupId}`;
    await sql`delete from system.api_quota_groups where id = ${groupId}`;
    mark("cleanup", true);
  } catch (e) {
    mark("fatal", false, e instanceof Error ? e.message : String(e));
  } finally {
    await sql.end({ timeout: 5 });
  }

  const failed = results.filter((r) => !r.ok);
  console.log(
    JSON.stringify(
      {
        ok: failed.length === 0,
        target: "isolated-test-branch",
        passed: results.filter((r) => r.ok).length,
        failed: failed.length,
        results,
      },
      null,
      2,
    ),
  );
  process.exit(failed.length === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
