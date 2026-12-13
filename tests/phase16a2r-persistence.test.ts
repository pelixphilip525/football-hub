import { describe, expect, it } from "vitest";
import { ADMIN_META_KEY } from "@/lib/admin/access";
import { applyAdminGrant, applyAdminRevoke } from "@/lib/admin/bootstrap";
import { disabledScheduleDraft } from "@/lib/admin/schedule-store";
import { openPrimaryAndTestTargets } from "@/lib/db/target-client";
import { readVisibleSquad, saveOwnedSquad } from "@/lib/football/dream-xi-store";
import { deleteOwnedFavorite, insertOwnedFavorite } from "@/lib/football/favorites-centre";

class Rollback extends Error {}

const keep = "ca52cee5-4934-4e7a-b25a-50aaefb4742c";

describe("phase 16A.2-R TEST persistence", () => {
  it("stores descriptions, favorites, a disabled schedule, and audit rows only inside a rolled-back TEST transaction", async () => {
    const { primary, test } = openPrimaryAndTestTargets();
    try {
      expect(test.identity.hostFingerprint).not.toBe(primary.identity.hostFingerprint);
      const [primaryMatches] = await primary.sql<{ n: number }[]>`select count(*)::int as n from matches.matches`;
      const [primarySchedules] = await primary.sql<{ n: number }[]>`select count(*)::int as n from system.collection_schedules`;
      const [primaryAudit] = await primary.sql<{ n: number }[]>`select count(*)::int as n from system.admin_audit`;
      const [primaryFavorites] = await primary.sql<{ n: number }[]>`select count(*)::int as n from app.user_favorites`;
      const [description] = await test.sql<{ n: number }[]>`select count(*)::int as n from information_schema.columns where table_schema = 'app' and table_name = 'dream_xi_squads' and column_name = 'description'`;
      const [coachColumn] = await test.sql<{ n: number }[]>`select count(*)::int as n from information_schema.columns where table_schema = 'app' and table_name = 'user_favorites' and column_name = 'coach_id'`;
      expect(description?.n).toBe(1);
      expect(coachColumn?.n).toBe(1);
      const [testMatches] = await test.sql<{ n: number }[]>`select count(*)::int as n from matches.matches`;
      const [testSchedules] = await test.sql<{ n: number }[]>`select count(*)::int as n from system.collection_schedules`;
      const [testAudit] = await test.sql<{ n: number }[]>`select count(*)::int as n from system.admin_audit`;
      try {
        await test.sql.begin(async (tx) => {
          const marker = crypto.randomUUID();
          const [player] = await tx<{ id: string }[]>`select id::text as id from core.players where is_archived = false limit 1`;
          const [coach] = await tx<{ id: string }[]>`select id::text as id from core.coaches limit 1`;
          const [stadium] = await tx<{ id: string }[]>`select id::text as id from core.stadiums limit 1`;
          const [owner] = await tx<{ id: string }[]>`insert into app.user_profiles (supabase_user_id, display_name) values (${`phase16a2r-${marker}`}, 'Owner') returning id::text as id`;
          const [other] = await tx<{ id: string }[]>`insert into app.user_profiles (supabase_user_id) values (${`phase16a2r-${marker}-b`}) returning id::text as id`;
          const saved = await saveOwnedSquad(tx, owner!.id, { name: "Phase 16A.2-R", formation: "4-3-3", isPublic: false, captainPlayerId: null, description: "Stored description", picks: player ? [{ playerId: player.id, slot: "st" }] : [] });
          expect(saved.descriptionStored).toBe(true);
          const visible = await readVisibleSquad(tx, saved.id, owner!.id);
          expect(visible?.description).toBe("Stored description");
          expect(await insertOwnedFavorite(tx, owner!.id, "coach", coach!.id)).toBe("created");
          expect(await insertOwnedFavorite(tx, owner!.id, "coach", coach!.id)).toBe("duplicate");
          expect(await insertOwnedFavorite(tx, owner!.id, "stadium", stadium!.id)).toBe("created");
          const [favorite] = await tx<{ id: string }[]>`select id::text as id from app.user_favorites where user_profile_id = ${owner!.id}::uuid and coach_id = ${coach!.id}::uuid`;
          expect(await deleteOwnedFavorite(tx, other!.id, favorite!.id)).toBe(false);
          expect(await deleteOwnedFavorite(tx, owner!.id, favorite!.id)).toBe(true);
          const draft = disabledScheduleDraft({ name: `Phase ${marker.slice(0, 8)}`, frequencyMinutes: 15, timeZone: "UTC", requestBudget: 10 });
          expect(draft.ok).toBe(true);
          if (!draft.ok) return;
          const [schedule] = await tx<{ enabled: boolean }[]>`insert into system.collection_schedules (name, frequency_minutes, time_zone, request_budget, enabled) values (${draft.draft.name}, ${draft.draft.frequencyMinutes}, ${draft.draft.timeZone}, ${draft.draft.requestBudget}, false) returning enabled`;
          expect(schedule?.enabled).toBe(false);
          const [articles] = await tx<{ n: number }[]>`select count(*)::int as n from history.news_articles`;
          expect(articles?.n).toBe(0);
          const granted = await applyAdminGrant(tx, marker);
          const repeated = await applyAdminGrant(tx, marker);
          const revoked = await applyAdminRevoke(tx, marker, keep);
          const [grantAudit] = await tx<{ n: number }[]>`select count(*)::int as n from system.admin_audit where target = ${marker} and action = 'grant'`;
          const [revokeAudit] = await tx<{ n: number }[]>`select count(*)::int as n from system.admin_audit where target = ${marker} and action = 'revoke'`;
          const [admin] = await tx<{ value_json: unknown }[]>`select value_json from system.infrastructure_meta where key = ${ADMIN_META_KEY}`;
          expect(granted.added).toBe(true);
          expect(repeated.added).toBe(false);
          expect(revoked.removed).toBe(true);
          expect(grantAudit?.n).toBe(1);
          expect(revokeAudit?.n).toBe(1);
          expect(JSON.stringify(admin?.value_json)).toContain(keep);
          expect(JSON.stringify(admin?.value_json)).not.toContain(marker);
          throw new Rollback();
        });
      } catch (error) {
        if (!(error instanceof Rollback)) throw error;
      }
      const [matchesAfter] = await test.sql<{ n: number }[]>`select count(*)::int as n from matches.matches`;
      const [schedulesAfter] = await test.sql<{ n: number }[]>`select count(*)::int as n from system.collection_schedules`;
      const [auditAfter] = await test.sql<{ n: number }[]>`select count(*)::int as n from system.admin_audit`;
      const [primaryMatchesAfter] = await primary.sql<{ n: number }[]>`select count(*)::int as n from matches.matches`;
      const [primarySchedulesAfter] = await primary.sql<{ n: number }[]>`select count(*)::int as n from system.collection_schedules`;
      const [primaryAuditAfter] = await primary.sql<{ n: number }[]>`select count(*)::int as n from system.admin_audit`;
      const [primaryFavoritesAfter] = await primary.sql<{ n: number }[]>`select count(*)::int as n from app.user_favorites`;
      expect(matchesAfter?.n).toBe(testMatches?.n);
      expect(schedulesAfter?.n).toBe(testSchedules?.n);
      expect(auditAfter?.n).toBe(testAudit?.n);
      expect(primaryMatchesAfter?.n).toBe(primaryMatches?.n);
      expect(primarySchedulesAfter?.n).toBe(primarySchedules?.n);
      expect(primaryAuditAfter?.n).toBe(primaryAudit?.n);
      expect(primaryFavoritesAfter?.n).toBe(primaryFavorites?.n);
    } finally {
      await test.end();
      await primary.end();
    }
  }, 60_000);
});
