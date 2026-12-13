import { describe, expect, it } from "vitest";
import { openPrimaryAndTestTargets } from "@/lib/db/target-client";
import { previewResolution } from "@/lib/admin/quality";

class Rollback extends Error {}

describe("phase 15c conflict preview on TEST", () => {
  it("stores a conflict preview and rolls the row back", async () => {
    const { primary, test } = openPrimaryAndTestTargets();
    try {
      expect(test.identity.hostFingerprint).not.toBe(primary.identity.hostFingerprint);
      const [before] = await test.sql<{ n: number }[]>`select count(*)::int as n from ingestion.data_conflicts`;
      try {
        await test.sql.begin(async (tx) => {
          const [row] = await tx<{ id: string }[]>`
            insert into ingestion.data_conflicts (entity_kind, field_name, status, left_provider, right_provider, left_value, right_value)
            values ('club', 'name', 'open', 'api_football', 'football_data', ${tx.json("PSV")}, ${tx.json("PSV Eindhoven")})
            returning id::text as id
          `;
          const preview = previewResolution({ action: "identity_merge", survivingId: crypto.randomUUID(), sourceId: crypto.randomUUID() });
          expect(preview.ok && preview.production).toBe("disabled");
          expect(preview.ok && preview.merge?.reversible).toBe(true);
          const [stored] = await tx<{ status: string }[]>`select status from ingestion.data_conflicts where id = ${row!.id}::uuid`;
          expect(stored?.status).toBe("open");
          throw new Rollback();
        });
      } catch (error) {
        if (!(error instanceof Rollback)) throw error;
      }
      const [after] = await test.sql<{ n: number }[]>`select count(*)::int as n from ingestion.data_conflicts`;
      expect(after?.n).toBe(before?.n);
    } finally {
      await test.end();
      await primary.end();
    }
  }, 60_000);
});
