import { describe, expect, it } from "vitest";
import { assertRestoreTargetGate } from "@/lib/ingestion/restore-target";
import { formatMatchKickoff } from "@/lib/football/kickoff-display";
import {
  assertAllPhase64cApprovals,
  assertPhase64cApproval,
} from "../scripts/phase64c/approvals";
import { mapBrazilCalendarSeason, mapSaudiFromFixtureSpan } from "../scripts/phase64c/seasons";
import {
  resolveHistoricalClub,
  selectActiveCompetition,
  shouldSkipCompletedCheckpoint,
  verifiedFullTime,
} from "../scripts/phase64c/identity";
import { classifyWriteRetry } from "@/lib/ingestion/resume";

describe("phase 6.4c helpers", () => {
  it("allows the 6.4B secondary restore database", () => {
    const gate = assertRestoreTargetGate({
      RESTORE_DATABASE_DIRECT_URL: "postgresql://u:p@ep-restore.example.com/neondb",
      DATABASE_DIRECT_URL: "postgresql://u:p@ep-primary.example.com/neondb",
      TEST_DATABASE_DIRECT_URL: "postgresql://u:p@ep-test.example.com/neondb",
      RESTORE_NEON_BRANCH_NAME: "phase53-restore-verify",
      RESTORE_DATABASE_NAME: "football_hub_phase64b_secondary_restore",
    });
    expect(gate.ok).toBe(true);
  });

  it("rejects Phase 6.4B tokens as 6.4C authorization", () => {
    const prev = process.env.OWNER_PHASE64C_API_APPROVAL_TOKEN;
    process.env.OWNER_PHASE64C_API_APPROVAL_TOKEN = "OWNER_PHASE64B_API_OK";
    expect(() => assertPhase64cApproval("api")).toThrow(/Fail-closed/);
    if (prev === undefined) delete process.env.OWNER_PHASE64C_API_APPROVAL_TOKEN;
    else process.env.OWNER_PHASE64C_API_APPROVAL_TOKEN = prev;
  });

  it("does not authorize repairs from import approval", () => {
    const keys = [
      "OWNER_PHASE64C_API_APPROVAL_TOKEN",
      "OWNER_PHASE64C_IMPORT_APPROVAL_TOKEN",
      "OWNER_BACKUP_DUMP_APPROVAL",
      "OWNER_BACKUP_UPLOAD_APPROVAL",
    ] as const;
    const prev: Record<string, string | undefined> = {};
    for (const k of keys) prev[k] = process.env[k];
    process.env.OWNER_PHASE64C_API_APPROVAL_TOKEN = "OWNER_PHASE64C_API_OK";
    process.env.OWNER_PHASE64C_IMPORT_APPROVAL_TOKEN = "OWNER_PHASE64C_IMPORT_OK";
    process.env.OWNER_BACKUP_DUMP_APPROVAL = "YES";
    process.env.OWNER_BACKUP_UPLOAD_APPROVAL = "YES";
    const all = assertAllPhase64cApprovals();
    expect(all.kickoffRepair).toBe("not_authorized");
    expect(all.resultReconciliation).toBe("not_authorized");
    expect(all.roundBackfill).toBe("not_authorized");
    for (const k of keys) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  });

  it("maps Brazilian calendar years and refuses 2026", () => {
    expect(mapBrazilCalendarSeason(2024)?.label).toBe("2024");
    expect(mapBrazilCalendarSeason(2024)?.endYear).toBe(2024);
    expect(mapBrazilCalendarSeason(2026)).toBeNull();
  });

  it("maps Saudi provider season only from observed kickoff span", () => {
    const cross = mapSaudiFromFixtureSpan({
      providerSeason: 2024,
      kickoffIsos: ["2024-08-22T18:00:00.000Z", "2025-05-26T18:00:00.000Z"],
    });
    expect(cross.verified).toBe(true);
    if (cross.verified) expect(cross.label).toBe("2024/25");
    const mismatch = mapSaudiFromFixtureSpan({
      providerSeason: 2024,
      kickoffIsos: ["2023-08-01T18:00:00.000Z"],
    });
    expect(mismatch.verified).toBe(false);
  });

  it("does not show a date-only midnight as a confirmed kickoff", () => {
    expect(
      formatMatchKickoff({
        kickoffAt: "2024-08-16T00:00:00.000Z",
        kickoffPrecision: "date",
      }).confirmedTime,
    ).toBe(false);
    expect(
      formatMatchKickoff({
        kickoffAt: "2024-08-16T18:00:00.000Z",
        kickoffPrecision: "exact",
      }).showTime,
    ).toBe(true);
  });

  it("does not blindly retry unknown commits", () => {
    expect(
      classifyWriteRetry({
        error: new Error("CONNECT_TIMEOUT"),
        durableCheckpointCompleted: false,
        durableRowVerified: null,
      }),
    ).toBe("verify_then_decide");
  });

  it("defers transliterated Saudi names that collide inside the country", () => {
    const idx = {
      byExt: new Map<string, string>(),
      byCountry: new Map<string, string[]>([["sa:al ahli", ["uuid-a", "uuid-b"]]]),
    };
    const hit = resolveHistoricalClub(idx, "Al-Ahli", "sa", null, "api_football");
    expect("reason" in hit && hit.reason).toBe("ambiguous_country_name");
  });

  it("prefers an exact provider id over a same-country name", () => {
    const idx = {
      byExt: new Map<string, string>([["api_football:2932", "hilal-uuid"]]),
      byCountry: new Map<string, string[]>([["sa:al hilal", ["other-uuid"]]]),
    };
    const hit = resolveHistoricalClub(idx, "Al Hilal SFC", "sa", "af:2932", "api_football");
    expect("id" in hit && hit.id).toBe("hilal-uuid");
  });

  it("keeps a missing score null instead of 0-0", () => {
    expect(verifiedFullTime({ status: "finished", home: null, away: 1 })).toEqual({
      home: null,
      away: null,
    });
    expect(verifiedFullTime({ status: "scheduled", home: 0, away: 0 })).toEqual({
      home: null,
      away: null,
    });
  });

  it("selects only the active Saudi Pro League", () => {
    const rows = [
      { slug: "pro-league", iso2: "SA", isArchived: true, id: "archived" },
      { slug: "pro-league", iso2: "SA", isArchived: false, id: "active" },
      { slug: "pro-league", iso2: "BE", isArchived: false, id: "belgium" },
    ];
    expect(selectActiveCompetition(rows, "pro-league", "SA")?.id).toBe("active");
  });

  it("skips a completed dataset checkpoint", () => {
    expect(shouldSkipCompletedCheckpoint("completed")).toBe(true);
    expect(shouldSkipCompletedCheckpoint("running")).toBe(false);
  });

  it("refuses to restore into primary or TEST", () => {
    const gate = assertRestoreTargetGate({
      RESTORE_DATABASE_DIRECT_URL: "postgresql://u:p@ep-primary.example.com/neondb",
      DATABASE_DIRECT_URL: "postgresql://u:p@ep-primary.example.com/neondb",
      TEST_DATABASE_DIRECT_URL: "postgresql://u:p@ep-test.example.com/neondb",
      RESTORE_NEON_BRANCH_NAME: "phase53-restore-verify",
      RESTORE_DATABASE_NAME: "football_hub_phase64c_restore",
    });
    expect(gate.ok).toBe(false);
  });
});
