import { describe, expect, it } from "vitest";
import { adminAccess, adminIdsFromJson, ADMIN_META_KEY } from "@/lib/admin/access";
import { openPrimaryAndTestTargets } from "@/lib/db/target-client";

class Rollback extends Error {}

describe("phase 15a admin record on TEST", () => {
  it("grants only the listed user id and rolls the record back", async () => {
    const { primary, test } = openPrimaryAndTestTargets();
    try {
      expect(test.identity.hostFingerprint).not.toBe(primary.identity.hostFingerprint);
      const [before] = await test.sql<{ n: number }[]>`select count(*)::int as n from system.infrastructure_meta where key = ${ADMIN_META_KEY}`;
      try {
        await test.sql.begin(async (tx) => {
          const listed = crypto.randomUUID();
          const other = crypto.randomUUID();
          await tx`insert into system.infrastructure_meta (key, value_json) values (${ADMIN_META_KEY}, ${tx.json({ ids: [listed, "not-an-id"] })}) on conflict (key) do update set value_json = excluded.value_json`;
          const [row] = await tx<{ value_json: unknown }[]>`select value_json from system.infrastructure_meta where key = ${ADMIN_META_KEY}`;
          const ids = adminIdsFromJson(row?.value_json);
          expect(adminAccess(listed, ids)).toBe("admin");
          expect(adminAccess(other, ids)).toBe("denied");
          expect(ids).toEqual([listed]);
          throw new Rollback();
        });
      } catch (error) {
        if (!(error instanceof Rollback)) throw error;
      }
      const [after] = await test.sql<{ n: number }[]>`select count(*)::int as n from system.infrastructure_meta where key = ${ADMIN_META_KEY}`;
      expect(after?.n).toBe(before?.n);
    } finally {
      await test.end();
      await primary.end();
    }
  }, 60_000);
});
