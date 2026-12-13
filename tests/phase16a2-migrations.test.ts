import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { adminIdsFromJson, ADMIN_META_KEY } from "@/lib/admin/access";
import { openPrimaryAndTestTargets } from "@/lib/db/target-client";

class Rollback extends Error {}

function codeOf(error: unknown) {
  return typeof error === "object" && error && "code" in error ? String(error.code) : "";
}

const hash0002 = "73ca31325ccdfceaebaf31960201010ff424e98e22ff1d9a45ba140e63a83625";
const hash0003 = createHash("sha256").update(readFileSync("drizzle/0003_phase16a2_operations.sql")).digest("hex");
const keep = "ca52cee5-4934-4e7a-b25a-50aaefb4742c";
const stale = "92fac6f9-eb5e-42a3-8149-3af44b3f975d";

describe("phase 16a2 TEST migrations", () => {
  it("applies the additive migration on TEST and leaves production unchanged", async () => {
    const { primary, test } = openPrimaryAndTestTargets();
    try {
      expect(test.identity.hostFingerprint).not.toBe(primary.identity.hostFingerprint);
      const primaryHashes = await primary.sql<{ hash: string }[]>`select hash from drizzle.__drizzle_migrations order by created_at`;
      const testHashes = await test.sql<{ hash: string }[]>`select hash from drizzle.__drizzle_migrations order by created_at`;
      expect(primaryHashes.map((row) => row.hash)).toEqual([
        "dcce4b48a36d75989077732cb21984a82268144cffe37e8f06587a6df02a73be",
        "4615bb8c052e6bccf0bdb393776d94915b995851bb3e99c2fecdee0097441aeb",
        hash0002,
        hash0003,
      ]);
      expect(testHashes.map((row) => row.hash)).toContain(hash0002);
      expect(testHashes.map((row) => row.hash)).toContain(hash0003);
      const [primaryCoach] = await primary.sql<{ n: number }[]>`select count(*)::int as n from information_schema.columns where table_schema = 'app' and table_name = 'user_favorites' and column_name = 'coach_id'`;
      const [primaryInvalid] = await primary.sql<{ n: number }[]>`select count(*)::int as n from app.user_favorites where ((team_id is not null)::int + (player_id is not null)::int + (competition_id is not null)::int + (match_id is not null)::int) <> 1`;
      expect(primaryCoach?.n).toBe(1);
      expect(primaryInvalid?.n).toBe(0);
      const [admin] = await test.sql<{ value_json: unknown }[]>`select value_json from system.infrastructure_meta where key = ${ADMIN_META_KEY}`;
      const ids = adminIdsFromJson(admin?.value_json);
      expect(ids).toContain(keep);
      expect(ids).not.toContain(stale);
      const [matchesBefore] = await test.sql<{ n: number }[]>`select count(*)::int as n from matches.matches`;
      const [favoritesBefore] = await test.sql<{ n: number }[]>`select count(*)::int as n from app.user_favorites`;
      try {
        await test.sql.begin(async (tx) => {
          const [competition] = await tx<{ id: string }[]>`select id::text as id from core.competitions limit 1`;
          const [coach] = await tx<{ id: string }[]>`select id::text as id from core.coaches limit 1`;
          const [stadium] = await tx<{ id: string }[]>`select id::text as id from core.stadiums limit 1`;
          const marker = crypto.randomUUID();
          const [owner] = await tx<{ id: string }[]>`insert into app.user_profiles (supabase_user_id, display_name) values (${`phase16a2-${marker}`}, 'Owner') returning id::text as id`;
          const [other] = await tx<{ id: string }[]>`insert into app.user_profiles (supabase_user_id) values (${`phase16a2-${marker}-b`}) returning id::text as id`;
          const [schedule] = await tx<{ enabled: boolean }[]>`insert into system.collection_schedules (name, frequency_minutes, time_zone, request_budget, competition_id) values (${`phase16a2-${marker}`}, 15, 'UTC', 10, ${competition!.id}::uuid) returning enabled`;
          expect(schedule?.enabled).toBe(false);
          await tx`savepoint short_schedule`;
          let shortSchedule = "";
          try {
            await tx`insert into system.collection_schedules (name, frequency_minutes, time_zone, request_budget) values (${`short-${marker}`}, 4, 'UTC', 1)`;
          } catch (error) {
            shortSchedule = codeOf(error);
            await tx`rollback to savepoint short_schedule`;
          }
          expect(shortSchedule).toBe("23514");
          const url = `https://example.test/news/${marker}`;
          await tx`insert into history.news_articles (title, source_name, canonical_url, source_provider, published_at, license) values ('Title', 'Source', ${url}, 'manual', '2026-12-12T00:00:00Z', 'cc')`;
          await tx`savepoint duplicate_news`;
          let duplicateNews = "";
          try {
            await tx`insert into history.news_articles (title, source_name, canonical_url) values ('Other', 'Source', ${url})`;
          } catch (error) {
            duplicateNews = codeOf(error);
            await tx`rollback to savepoint duplicate_news`;
          }
          expect(duplicateNews).toBe("23505");
          const [checkpoint] = await tx<{ cursor: string }[]>`insert into ingestion.sync_checkpoints (workload, provider, cursor, status, coverage_json) values ('media', ${`phase16a2-${marker}`}, 'page-1', 'running', ${tx.json({ assetId: marker })}) returning cursor`;
          const [resumed] = await tx<{ cursor: string }[]>`update ingestion.sync_checkpoints set cursor = 'page-2', status = 'running' where workload = 'media' and provider = ${`phase16a2-${marker}`} and cursor = ${checkpoint!.cursor} returning cursor`;
          expect(resumed?.cursor).toBe("page-2");
          const [group] = await tx<{ id: string }[]>`insert into system.api_quota_groups (provider_code, name) values ('manual', ${`phase16a2-${marker}`}) returning id::text as id`;
          const [credential] = await tx<{ cooldown: string }[]>`insert into system.api_credential_refs (provider_code, secret_env_var, quota_group_id, cooldown_until, last_success_at) values ('manual', ${`PHASE16A2_${marker}`}, ${group!.id}::uuid, now() + interval '5 minutes', now()) returning cooldown_until::text as cooldown`;
          expect(credential?.cooldown).toBeTruthy();
          const [audit] = await tx<{ action: string }[]>`insert into system.admin_audit (actor_id, action, target) values (${keep}, 'revoke-test', 'administrator') returning action`;
          expect(audit?.action).toBe("revoke-test");
          await tx`savepoint secret_audit`;
          let secretAudit = "";
          try {
            await tx`insert into system.admin_audit (actor_id, action) values (${keep}, 'store api_key')`;
          } catch (error) {
            secretAudit = codeOf(error);
            await tx`rollback to savepoint secret_audit`;
          }
          expect(secretAudit).toBe("23514");
          const [squad] = await tx<{ description: string }[]>`insert into app.dream_xi_squads (user_profile_id, name, description) values (${owner!.id}::uuid, 'Phase 16A.2', 'Stored description') returning description`;
          expect(squad?.description).toBe("Stored description");
          await tx`insert into app.user_favorites (user_profile_id, favorite_type, coach_id) values (${owner!.id}::uuid, 'coach', ${coach!.id}::uuid)`;
          await tx`insert into app.user_favorites (user_profile_id, favorite_type, stadium_id) values (${owner!.id}::uuid, 'stadium', ${stadium!.id}::uuid)`;
          const owned = await tx<{ n: number }[]>`select count(*)::int as n from app.user_favorites where user_profile_id = ${owner!.id}::uuid`;
          const foreign = await tx<{ n: number }[]>`select count(*)::int as n from app.user_favorites where user_profile_id = ${other!.id}::uuid`;
          expect(owned[0]?.n).toBe(2);
          expect(foreign[0]?.n).toBe(0);
          throw new Rollback();
        });
      } catch (error) {
        if (!(error instanceof Rollback)) throw error;
      }
      const [matchesAfter] = await test.sql<{ n: number }[]>`select count(*)::int as n from matches.matches`;
      const [favoritesAfter] = await test.sql<{ n: number }[]>`select count(*)::int as n from app.user_favorites`;
      const [schedules] = await test.sql<{ n: number }[]>`select count(*)::int as n from system.collection_schedules`;
      expect(matchesAfter?.n).toBe(matchesBefore?.n);
      expect(favoritesAfter?.n).toBe(favoritesBefore?.n);
      expect(schedules?.n).toBe(0);
      const primaryAfter = await primary.sql<{ hash: string }[]>`select hash from drizzle.__drizzle_migrations order by created_at`;
      expect(primaryAfter.map((row) => row.hash)).toEqual(primaryHashes.map((row) => row.hash));
    } finally {
      await test.end();
      await primary.end();
    }
  }, 60_000);
});
