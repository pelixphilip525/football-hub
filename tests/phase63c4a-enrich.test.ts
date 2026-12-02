import { describe, expect, it } from "vitest";
import { openPrimaryAndTestTargets } from "@/lib/db/target-client";
import { normalizePosition } from "@/lib/ingestion/normalizers/shared";
import {
  bulkEnrichPlayers,
  bulkRepairPlayerPositions,
} from "@/lib/ingestion/persistence/bulk-player-enrich";
import { bulkPersistPlayers } from "@/lib/ingestion/persistence/bulk-player-persist";
import { slugify } from "@/lib/ingestion/persistence/production-writers";
import { assertRestoreTargetGate } from "@/lib/ingestion/restore-target";
import { shouldSkipCompletedClub } from "@/lib/ingestion/resume";

const runLive = Boolean(
  process.env.TEST_DATABASE_URL?.trim() &&
    process.env.TEST_DATABASE_DIRECT_URL?.trim() &&
    process.env.DATABASE_DIRECT_URL?.trim(),
);

describe("phase 6.3c.4a helpers", () => {
  it("normalizes AF Attacker and FD Defence vocabularies", () => {
    expect(normalizePosition("Attacker")).toBe("FW");
    expect(normalizePosition("Defence")).toBe("DF");
    expect(normalizePosition("Midfield")).toBe("MF");
    expect(normalizePosition("Goalkeeper")).toBe("GK");
    expect(normalizePosition(null)).toBeNull();
  });

  it("skips completed enrichment checkpoints", () => {
    expect(
      shouldSkipCompletedClub({
        completedWorkloads: new Set(["phase63c4a_al_nassr"]),
        clubKey: "al_nassr",
        prefix: "phase63c4a_",
      }),
    ).toBe(true);
  });

  it("allows football_hub_phase63c3b_restore_b", () => {
    const gate = assertRestoreTargetGate({
      RESTORE_DATABASE_DIRECT_URL:
        "postgresql://u:p@ep-restore.example.com/neondb",
      DATABASE_DIRECT_URL: "postgresql://u:p@ep-primary.example.com/neondb",
      TEST_DATABASE_DIRECT_URL: "postgresql://u:p@ep-test.example.com/neondb",
      RESTORE_NEON_BRANCH_NAME: "phase53-restore-verify",
      RESTORE_DATABASE_NAME: "football_hub_phase63c3b_restore_b",
    });
    expect(gate.ok).toBe(true);
  });
});

describe.runIf(runLive)("phase 6.3c.4a TEST enrichment and position repair", () => {
  it("enriches existing identity without creating a player and repairs missing position", async () => {
    const { primary, test } = openPrimaryAndTestTargets();
    const prefix = `c4a_${Date.now().toString(36)}`;
    try {
      const name = `${prefix} Bio`;
      const created = await bulkPersistPlayers({
        sql: test.sql,
        rows: [
          {
            fullName: name,
            displayName: name,
            slug: `${slugify(name)}-1`,
            providerCode: "manual",
            externalId: `${prefix}-1`,
          },
        ],
      });
      expect(created.insertedPlayers).toBe(1);
      const playerId = created.playerIds[0]!;
      const ent = await test.sql`
        select entity_id::text from core.players where id = ${playerId}::uuid
      `;
      const entityId = String(ent[0]?.entity_id);

      const enrich = await bulkEnrichPlayers({
        sql: test.sql,
        rows: [
          {
            playerId,
            entityId,
            dateOfBirth: "1998-04-12",
            placeOfBirth: "Testville",
            heightCm: 181,
            weightKg: 74,
            providerCode: "manual",
          },
        ],
        phaseLabel: "6.3c.4a",
      });
      expect(enrich.updatedPlayers).toBe(1);
      expect(enrich.failed).toBe(0);

      const replay = await bulkEnrichPlayers({
        sql: test.sql,
        rows: [
          {
            playerId,
            entityId,
            dateOfBirth: "1998-04-12",
            placeOfBirth: "Testville",
            heightCm: 181,
            weightKg: 74,
            providerCode: "manual",
          },
        ],
        phaseLabel: "6.3c.4a",
      });
      expect(replay.updatedPlayers).toBe(0);

      const conflict = await bulkEnrichPlayers({
        sql: test.sql,
        rows: [
          {
            playerId,
            entityId,
            dateOfBirth: "1990-01-01",
            providerCode: "manual",
          },
        ],
        phaseLabel: "6.3c.4a",
      });
      expect(conflict.deferred.some((d) => d.reason === "dob_conflict")).toBe(true);

      const repair = await bulkRepairPlayerPositions({
        sql: test.sql,
        rows: [{ playerId, positionCode: "FW" }],
      });
      expect(repair.inserted).toBe(1);
      const repairReplay = await bulkRepairPlayerPositions({
        sql: test.sql,
        rows: [{ playerId, positionCode: "MF" }],
      });
      expect(repairReplay.inserted).toBe(0);
      expect(repairReplay.skippedAlreadyHasPosition).toBe(1);
    } finally {
      await primary.end();
      await test.end();
    }
  });
});
