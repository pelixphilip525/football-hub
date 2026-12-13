import { openDatabaseTarget } from "../src/lib/db/target-client";
import { loadLocalEnv } from "../src/lib/env/load-local";

loadLocalEnv();

async function main() {
  const pooled = process.env.DATABASE_URL?.trim();
  const direct = process.env.DATABASE_DIRECT_URL?.trim();
  if (!pooled || !direct) process.exit(2);
  const primary = openDatabaseTarget({ kind: "primary", pooledUrl: pooled, directUrl: direct });
  try {
    const host = primary.identity.hostFingerprint.replace("-pooler", "");
    if (!host.startsWith("ep-blue-frog-bi1rmaxd") || primary.identity.databaseName !== "neondb") process.exit(2);
    const events = await primary.sql<{ events: number; matches: number; duplicate_keys: number }[]>`
      select count(*)::int as events,
        count(distinct match_id)::int as matches,
        (select count(*)::int from (
          select match_id, event_key
          from matches.match_events
          group by 1, 2
          having count(*) > 1
        ) d) as duplicate_keys
      from matches.match_events`;
    const usage = await primary.sql<{ usage_date: string; reserved_count: number; confirmed_count: number; provider_code: string }[]>`
      select d.usage_date, d.reserved_count, d.confirmed_count, g.provider_code
      from system.api_usage_daily d
      join system.api_quota_groups g on g.id = d.quota_group_id
      where g.provider_code = 'api_football' and d.usage_date >= '2026-12-12'
      order by d.usage_date`;
    const jobs = await primary.sql<{ job_key: string; status: string; checkpoint_json: unknown }[]>`
      select job_key, status, checkpoint_json
      from system.sync_jobs
      where job_key like 'events_lineups_statistics%'
      order by job_key`;
    const sample = await primary.sql<{ match_id: string; events: number }[]>`
      select match_id::text, count(*)::int as events
      from matches.match_events
      group by match_id
      order by count(*) desc
      limit 1`;
    console.log(JSON.stringify({ events: events[0], usage, jobs, sample: sample[0] ?? null }));
  } finally {
    await primary.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "status_failed";
  console.log(message.replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]"));
  process.exit(1);
});
