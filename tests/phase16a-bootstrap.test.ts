import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { adminIdsFromJson, ADMIN_META_KEY } from "@/lib/admin/access";
import { applyAdminGrant, bootstrapDecision, mergeAdminIds, PRODUCTION_ADMIN_CONFIRMATION, verifySupabaseUser } from "@/lib/admin/bootstrap";
import { openDatabaseTarget, openPrimaryAndTestTargets } from "@/lib/db/target-client";
import { recoveryPlan, redactOperationalText } from "@/lib/admin/operations";

const ID = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

class Rollback extends Error {}

describe("phase 16a bootstrap", () => {
  it("writes only a verified TEST grant and keeps production behind a separate confirmation", async () => {
    expect(bootstrapDecision({ target: "test", userId: ID, approve: false, hostsDiffer: true }).write).toBe(false);
    expect(bootstrapDecision({ target: "test", userId: ID, approve: true, hostsDiffer: true, userVerified: true })).toMatchObject({ ok: true, write: true });
    expect(bootstrapDecision({ target: "test", userId: ID, approve: true, hostsDiffer: true }).write).toBe(false);
    expect(bootstrapDecision({ target: "primary", userId: ID, approve: true, hostsDiffer: true, userVerified: true }).write).toBe(false);
    expect(bootstrapDecision({
      target: "primary",
      userId: ID,
      approve: true,
      hostsDiffer: true,
      userVerified: true,
      productionConfirmation: PRODUCTION_ADMIN_CONFIRMATION,
    }).write).toBe(true);
    expect(mergeAdminIds([ID], OTHER)).toMatchObject({ ids: [ID, OTHER], added: true, preserved: true });
    expect(mergeAdminIds([ID], ID)).toMatchObject({ ids: [ID], added: false });
    await expect(verifySupabaseUser(ID, {})).resolves.toBe(false);
    expect(redactOperationalText("postgres://user:secret@host/db token=abc")).not.toContain("secret");
  });

  it("records the local restore without treating image bytes or SQL inventory as a Neon copy", () => {
    const evidence = JSON.parse(readFileSync("docs/ops/football-sync-backup-evidence.json", "utf8")) as { sha256: string; restoreVerified: boolean; backupRecoverable: boolean; postgresBackupVerifiesImageBytes: boolean; databaseBytes: number };
    const capacity = JSON.parse(readFileSync("docs/ops/football-sync-capacity.json", "utf8")) as { stressedReserveBytes: number; sqlInventoryBytes: number };
    expect(evidence.sha256).toBe("39342d96fc78eb7ae1c5eda68542260306dc53eebe76e652e5987bd14d80bab6");
    expect(evidence.restoreVerified).toBe(true);
    expect(evidence.backupRecoverable).toBe(true);
    expect(evidence.postgresBackupVerifiesImageBytes).toBe(false);
    expect(capacity.stressedReserveBytes).toBeLessThan(evidence.databaseBytes);
    expect(capacity.sqlInventoryBytes).not.toBe(evidence.databaseBytes);
    expect(recoveryPlan({ checksumVerified: true, restoreVerified: false }).createDatabase).toBe(false);
  });

  it("adds an administrator on TEST without dropping an existing id, then rolls back", async () => {
    const { primary, test } = openPrimaryAndTestTargets();
    const second = openDatabaseTarget({
      kind: "test",
      pooledUrl: process.env.TEST_DATABASE_URL ?? "",
      directUrl: process.env.TEST_DATABASE_DIRECT_URL ?? "",
    });
    try {
      expect(test.identity.hostFingerprint).not.toBe(primary.identity.hostFingerprint);
      const [before] = await test.sql<{ n: number }[]>`select count(*)::int as n from system.infrastructure_meta where key = ${ADMIN_META_KEY}`;
      let blocked = true;
      const first = test.sql.begin(async (tx) => {
        await tx`insert into system.infrastructure_meta (key, value_json) values (${ADMIN_META_KEY}, ${tx.json({ ids: [ID] })}) on conflict (key) do update set value_json = excluded.value_json, updated_at = now()`;
        await tx`select key from system.infrastructure_meta where key = ${ADMIN_META_KEY} for update`;
        blocked = false;
        await new Promise((resolve) => setTimeout(resolve, 400));
        throw new Rollback();
      });
      while (blocked) await new Promise((resolve) => setTimeout(resolve, 20));
      let secondFinished = false;
      const concurrent = second.sql.begin(async (tx) => {
        await applyAdminGrant(tx, OTHER);
        secondFinished = true;
        throw new Rollback();
      });
      await new Promise((resolve) => setTimeout(resolve, 120));
      expect(secondFinished).toBe(false);
      await expect(first).rejects.toBeInstanceOf(Rollback);
      await expect(concurrent).rejects.toBeInstanceOf(Rollback);
      expect(secondFinished).toBe(true);

      try {
        await test.sql.begin(async (tx) => {
          await tx`insert into system.infrastructure_meta (key, value_json) values (${ADMIN_META_KEY}, ${tx.json({ ids: [ID] })}) on conflict (key) do update set value_json = excluded.value_json, updated_at = now()`;
          const firstGrant = await applyAdminGrant(tx, OTHER);
          const [stamp] = await tx<{ updated_at: string }[]>`select updated_at::text as updated_at from system.infrastructure_meta where key = ${ADMIN_META_KEY}`;
          await tx`update system.infrastructure_meta set updated_at = clock_timestamp() where key = ${ADMIN_META_KEY}`;
          const stale = await tx<{ key: string }[]>`update system.infrastructure_meta set value_json = value_json where key = ${ADMIN_META_KEY} and updated_at::text = ${stamp?.updated_at ?? ""} returning key`;
          const repeat = await applyAdminGrant(tx, OTHER);
          const [row] = await tx<{ value_json: unknown }[]>`select value_json from system.infrastructure_meta where key = ${ADMIN_META_KEY}`;
          const ids = adminIdsFromJson(row?.value_json);
          expect(firstGrant).toMatchObject({ added: true });
          expect(repeat).toMatchObject({ added: false, count: 2 });
          expect(stale).toEqual([]);
          expect(ids).toEqual([ID, OTHER]);
          await tx`delete from system.infrastructure_meta where key = ${ADMIN_META_KEY}`;
          const created = await applyAdminGrant(tx, ID);
          const [createdRow] = await tx<{ value_json: unknown }[]>`select value_json from system.infrastructure_meta where key = ${ADMIN_META_KEY}`;
          expect(created).toMatchObject({ added: true, count: 1 });
          expect(adminIdsFromJson(createdRow?.value_json)).toEqual([ID]);
          throw new Rollback();
        });
      } catch (error) {
        if (!(error instanceof Rollback)) throw error;
      }
      const [after] = await test.sql<{ n: number }[]>`select count(*)::int as n from system.infrastructure_meta where key = ${ADMIN_META_KEY}`;
      expect(after?.n).toBe(before?.n);
    } finally {
      await second.end();
      await test.end();
      await primary.end();
    }
  }, 60_000);
});
