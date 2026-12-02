import { describe, expect, it } from "vitest";
import { openPrimaryAndTestTargets } from "@/lib/db/target-client";
import { bulkPersistPlayers } from "@/lib/ingestion/persistence/bulk-player-persist";
import { slugify } from "@/lib/ingestion/persistence/production-writers";

const runLive = Boolean(
  process.env.TEST_DATABASE_URL?.trim() &&
    process.env.TEST_DATABASE_DIRECT_URL?.trim() &&
    process.env.DATABASE_DIRECT_URL?.trim(),
);

describe.runIf(runLive)("phase 6.3c.1 bulk multi-row persistence (TEST)", () => {
  it("inserts multiple players with few SQL round trips and preserves on replay", async () => {
    const { primary, test } = openPrimaryAndTestTargets();
    const prefix = `b63c1_${Date.now().toString(36)}`;
    try {
      const rows = Array.from({ length: 25 }, (_, i) => {
        const name = `${prefix} Bulk ${i}`;
        return {
          fullName: name,
          displayName: name,
          slug: `${slugify(name)}-${i}`,
          dateOfBirth: `1995-05-${String((i % 28) + 1).padStart(2, "0")}`,
          primaryPositionCode: "MF",
          providerCode: "manual",
          externalId: `${prefix}-${i}`,
        };
      });
      const first = await bulkPersistPlayers({
        sql: test.sql,
        rows,
        chunkSize: 25,
      });
      expect(first.failed).toBe(0);
      expect(first.insertedPlayers).toBe(25);
      // Prefetch + registry + players + positions + mappings + provenance ≈ 6–8
      expect(first.sqlRoundTrips).toBeLessThan(15);
      expect(first.sqlRoundTrips).toBeLessThan(25); // must beat per-row loops

      const replay = await bulkPersistPlayers({
        sql: test.sql,
        rows,
        chunkSize: 25,
      });
      expect(replay.insertedPlayers).toBe(0);
      expect(replay.unchangedPlayers).toBe(25);
    } finally {
      await primary.end();
      await test.end();
    }
  }, 120_000);

  it("rolls back the transaction when a dependent insert violates FK", async () => {
    const { primary, test } = openPrimaryAndTestTargets();
    const prefix = `b63c1rb_${Date.now().toString(36)}`;
    try {
      const before = await test.sql`
        select count(*)::int as n from core.players where slug like ${`%${prefix}%`}
      `;
      const rows = Array.from({ length: 5 }, (_, i) => {
        const name = `${prefix} RB ${i}`;
        return {
          fullName: name,
          displayName: name,
          slug: `${slugify(name)}-${i}`,
          teamId: "00000000-0000-0000-0000-000000000000",
          membershipStartDate: "2026-12-02",
          providerCode: "manual",
          externalId: `${prefix}-rb-${i}`,
        };
      });
      const result = await bulkPersistPlayers({ sql: test.sql, rows });
      const after = await test.sql`
        select count(*)::int as n from core.players where slug like ${`%${prefix}%`}
      `;
      expect(Number(after[0]?.n)).toBe(Number(before[0]?.n));
      expect(result.insertedPlayers === 0 || result.failed > 0).toBe(true);
    } finally {
      await primary.end();
      await test.end();
    }
  }, 120_000);
});
