import { describe, expect, it } from "vitest";
import { openPrimaryAndTestTargets } from "@/lib/db/target-client";
import {
  bulkEnrichPlayers,
  bulkRepairPlayerPositions,
  composeBirthplace,
} from "@/lib/ingestion/persistence/bulk-player-enrich";
import { bulkPersistPlayers } from "@/lib/ingestion/persistence/bulk-player-persist";
import { slugify } from "@/lib/ingestion/persistence/production-writers";
import { assertRestoreTargetGate } from "@/lib/ingestion/restore-target";
import {
  classifyWriteRetry,
  shouldCompleteEnrichmentCheckpoint,
  shouldSkipCompletedClub,
} from "@/lib/ingestion/resume";
import { assertPhase63c4bApproval } from "../scripts/phase63c4b/approvals";

const runLive = Boolean(
  process.env.TEST_DATABASE_URL?.trim() &&
    process.env.TEST_DATABASE_DIRECT_URL?.trim() &&
    process.env.DATABASE_DIRECT_URL?.trim(),
);

describe("phase 6.3c.4b helpers", () => {
  it("does not duplicate country suffixes on birthplace replay", () => {
    expect(composeBirthplace("Madrid", "Spain")).toBe("Madrid, Spain");
    expect(composeBirthplace("Madrid, Spain", "Spain")).toBe("Madrid, Spain");
    expect(composeBirthplace("Spain", "Spain")).toBe("Spain");
    expect(composeBirthplace(null, "Spain")).toBe("Spain");
    expect(composeBirthplace("Madrid", null)).toBe("Madrid");
  });

  it("does not complete checkpoints after failed persist with zero updates", () => {
    expect(
      shouldCompleteEnrichmentCheckpoint({
        persistFailed: true,
        failedCount: 8,
        updatedCount: 0,
        examinedRows: 8,
      }),
    ).toBe(false);
    expect(
      shouldCompleteEnrichmentCheckpoint({
        persistFailed: false,
        failedCount: 8,
        updatedCount: 0,
        examinedRows: 8,
      }),
    ).toBe(false);
    expect(
      shouldCompleteEnrichmentCheckpoint({
        persistFailed: false,
        failedCount: 0,
        updatedCount: 0,
        examinedRows: 8,
      }),
    ).toBe(true);
    expect(
      shouldCompleteEnrichmentCheckpoint({
        persistFailed: false,
        failedCount: 0,
        updatedCount: 5,
        examinedRows: 8,
      }),
    ).toBe(true);
  });

  it("does not skip failed 4B workloads", () => {
    expect(
      shouldSkipCompletedClub({
        completedWorkloads: new Set(["phase63c4b_atletico"]),
        clubKey: "napoli",
        prefix: "phase63c4b_",
      }),
    ).toBe(false);
  });

  it("classifies timeout after commit as skip when durable checkpoint completed", () => {
    expect(
      classifyWriteRetry({
        error: { message: "CONNECT_TIMEOUT", code: "CONNECT_TIMEOUT" },
        durableCheckpointCompleted: true,
        durableRowVerified: null,
      }),
    ).toBe("skip_already_committed");
    expect(
      classifyWriteRetry({
        error: { message: "CONNECT_TIMEOUT", code: "CONNECT_TIMEOUT" },
        durableCheckpointCompleted: false,
        durableRowVerified: null,
      }),
    ).toBe("verify_then_decide");
  });

  it("allows football_hub_phase63c4a_restore and football_hub_phase63c4b_restore", () => {
    for (const name of ["football_hub_phase63c4a_restore", "football_hub_phase63c4b_restore"]) {
      const gate = assertRestoreTargetGate({
        RESTORE_DATABASE_DIRECT_URL: "postgresql://u:p@ep-restore.example.com/neondb",
        DATABASE_DIRECT_URL: "postgresql://u:p@ep-primary.example.com/neondb",
        TEST_DATABASE_DIRECT_URL: "postgresql://u:p@ep-test.example.com/neondb",
        RESTORE_NEON_BRANCH_NAME: "phase53-restore-verify",
        RESTORE_DATABASE_NAME: name,
      });
      expect(gate.ok).toBe(true);
    }
  });

  it("rejects reused 4A approval tokens", () => {
    const prev = process.env.OWNER_PHASE63C4B_API_APPROVAL_TOKEN;
    process.env.OWNER_PHASE63C4B_API_APPROVAL_TOKEN = "OWNER_PHASE63C4_API_OK";
    expect(() => assertPhase63c4bApproval("api")).toThrow(/Fail-closed/);
    if (prev === undefined) delete process.env.OWNER_PHASE63C4B_API_APPROVAL_TOKEN;
    else process.env.OWNER_PHASE63C4B_API_APPROVAL_TOKEN = prev;
  });
});

describe.runIf(runLive)("phase 6.3c.4b TEST SQL typing and bulk rollback", () => {
  it("handles empty, single, multi, all-null, and rollback batches", async () => {
    const { primary, test } = openPrimaryAndTestTargets();
    const prefix = `c4b_${Date.now().toString(36)}`;
    try {
      expect(primary.identity.hostFingerprint).not.toBe(test.identity.hostFingerprint);
      const empty = await bulkEnrichPlayers({
        sql: test.sql,
        rows: [],
        phaseLabel: "6.3c.4b",
      });
      expect(empty.examined).toBe(0);
      expect(empty.sqlRoundTrips).toBe(0);

      const created = await bulkPersistPlayers({
        sql: test.sql,
        rows: [
          {
            fullName: `${prefix} One`,
            displayName: `${prefix} One`,
            slug: `${slugify(`${prefix} One`)}-1`,
            providerCode: "manual",
            externalId: `${prefix}-1`,
          },
          {
            fullName: `${prefix} Two`,
            displayName: `${prefix} Two`,
            slug: `${slugify(`${prefix} Two`)}-2`,
            providerCode: "manual",
            externalId: `${prefix}-2`,
          },
        ],
      });
      expect(created.insertedPlayers).toBe(2);
      const ids = created.playerIds;
      const ents = await test.sql`
        select id::text, entity_id::text from core.players
        where id = any(${ids}::uuid[])
      `;
      const byId = new Map(ents.map((e) => [String(e.id), String(e.entity_id)]));

      const single = await bulkEnrichPlayers({
        sql: test.sql,
        rows: [
          {
            playerId: ids[0]!,
            entityId: byId.get(ids[0]!)!,
            dateOfBirth: "1999-02-02",
            placeOfBirth: "Lisbon, Portugal",
            heightCm: 180,
            weightKg: 75,
            providerCode: "manual",
          },
        ],
        phaseLabel: "6.3c.4b",
      });
      expect(single.failed).toBe(0);
      expect(single.updatedPlayers).toBe(1);

      const allNull = await bulkEnrichPlayers({
        sql: test.sql,
        rows: [
          {
            playerId: ids[1]!,
            entityId: byId.get(ids[1]!)!,
            dateOfBirth: null,
            placeOfBirth: null,
            heightCm: null,
            weightKg: null,
            preferredFoot: null,
            providerCode: "manual",
          },
        ],
        phaseLabel: "6.3c.4b",
      });
      expect(allNull.failed).toBe(0);

      const multi = await bulkEnrichPlayers({
        sql: test.sql,
        rows: ids.map((id) => ({
          playerId: id,
          entityId: byId.get(id)!,
          dateOfBirth: "1999-02-02",
          placeOfBirth: "Lisbon, Portugal",
          heightCm: 180,
          weightKg: 75,
          providerCode: "manual",
        })),
        phaseLabel: "6.3c.4b",
      });
      expect(multi.failed).toBe(0);

      const replay = await bulkEnrichPlayers({
        sql: test.sql,
        rows: [
          {
            playerId: ids[0]!,
            entityId: byId.get(ids[0]!)!,
            dateOfBirth: "1999-02-02",
            placeOfBirth: "Lisbon, Portugal",
            heightCm: 180,
            weightKg: 75,
            providerCode: "manual",
          },
        ],
        phaseLabel: "6.3c.4b",
      });
      expect(replay.updatedPlayers).toBe(0);

      const repair = await bulkRepairPlayerPositions({
        sql: test.sql,
        rows: [{ playerId: ids[0]!, positionCode: "MF" }],
      });
      expect(repair.inserted).toBe(1);
      const repairReplay = await bulkRepairPlayerPositions({
        sql: test.sql,
        rows: [{ playerId: ids[0]!, positionCode: "FW" }],
      });
      expect(repairReplay.inserted).toBe(0);
      expect(repairReplay.skippedAlreadyHasPosition).toBe(1);

      let rolledBack = false;
      try {
        await test.sql.begin(async (tx) => {
          await tx`select 1`;
          throw new Error("forced_rollback");
        });
      } catch (e) {
        rolledBack = e instanceof Error && e.message === "forced_rollback";
      }
      expect(rolledBack).toBe(true);
    } finally {
      await primary.end();
      await test.end();
    }
  });
});
