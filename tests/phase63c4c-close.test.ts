import { describe, expect, it } from "vitest";
import { ageYearsFromDob, fieldFromValue, statisticPresence } from "@/lib/frontend/data-availability";
import { bulkPersistMatches } from "@/lib/ingestion/persistence/bulk-match-persist";
import { buildMatchIdentityLockKey } from "@/lib/ingestion/persistence/match-identity";
import { assertRestoreTargetGate } from "@/lib/ingestion/restore-target";
import { assertPhase63c4cApproval } from "../scripts/phase63c4c/approvals";

describe("phase 6.3c.4c helpers", () => {
  it("does not treat missing statistics as zero", () => {
    expect(statisticPresence(null)).toEqual({ availability: "not_collected", value: null });
    expect(statisticPresence(0)).toEqual({ availability: "available", value: 0 });
    expect(fieldFromValue(null).availability).toBe("not_collected");
  });

  it("derives age only from verified DOB", () => {
    expect(ageYearsFromDob(null).availability).toBe("not_collected");
    expect(ageYearsFromDob("not-a-date").availability).toBe("not_collected");
    const age = ageYearsFromDob("1995-06-15", new Date("2026-12-02T00:00:00Z"));
    expect(age.availability).toBe("available");
    expect(age.value).toBe(31);
  });

  it("does not merge unknown kickoff into timed identity buckets", () => {
    const timed = buildMatchIdentityLockKey({
      competitionSeasonId: "s",
      homeTeamId: "h",
      awayTeamId: "a",
      kickoffAt: "2024-08-17T15:00:00.000Z",
    });
    const unknown = buildMatchIdentityLockKey({
      competitionSeasonId: "s",
      homeTeamId: "h",
      awayTeamId: "a",
      kickoffAt: null,
    });
    expect(timed).not.toBe(unknown);
    expect(unknown.endsWith(":unknown")).toBe(true);
  });

  it("allows football_hub_phase63c4b_restore and football_hub_phase63c4c_restore", () => {
    for (const name of ["football_hub_phase63c4b_restore", "football_hub_phase63c4c_restore"]) {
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

  it("rejects reused 4B approval tokens", () => {
    const prev = process.env.OWNER_PHASE63C4C_API_APPROVAL_TOKEN;
    process.env.OWNER_PHASE63C4C_API_APPROVAL_TOKEN = "OWNER_PHASE63C4B_API_OK";
    expect(() => assertPhase63c4cApproval("api")).toThrow(/Fail-closed/);
    if (prev === undefined) delete process.env.OWNER_PHASE63C4C_API_APPROVAL_TOKEN;
    else process.env.OWNER_PHASE63C4C_API_APPROVAL_TOKEN = prev;
  });

  it("returns empty bulk match result without SQL", async () => {
    const fake = { begin: async () => undefined } as unknown as import("postgres").Sql;
    const empty = await bulkPersistMatches({ sql: fake, rows: [] });
    expect(empty.examined).toBe(0);
    expect(empty.sqlRoundTrips).toBe(0);
  });
});
