import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { assertPhase64d2c1rApproval } from "../scripts/phase64d2c1r/approvals";
import { cleanupTargetDecision, deletionPlan } from "../scripts/phase64d2c1r/allowlist";
import { resolveAssociation } from "../src/lib/football/fifa-associations";
import { parseOpenFootballText } from "../src/lib/football/openfootball-text";
import { summarizeFixtures } from "../src/lib/football/tournament-parse-summary";
import { minimumReclamationBytes, projectCapacity } from "../src/lib/infrastructure/capacity";

describe("phase 6.4d.2c.1-r cleanup safeguards and copa parser", () => {
  it("rejects an earlier phase token", () => {
    const previous = process.env.OWNER_PHASE64D2C1R_CLEANUP_APPROVAL_TOKEN;
    process.env.OWNER_PHASE64D2C1R_CLEANUP_APPROVAL_TOKEN = "OWNER_PHASE64D2C1_AUDIT_OK";
    expect(() => assertPhase64d2c1rApproval("cleanup")).toThrow(/Fail-closed/);
    if (previous === undefined) delete process.env.OWNER_PHASE64D2C1R_CLEANUP_APPROVAL_TOKEN;
    else process.env.OWNER_PHASE64D2C1R_CLEANUP_APPROVAL_TOKEN = previous;
  });

  it("rejects the wrong endpoint, a protected database, and names outside the allowlist", () => {
    expect(cleanupTargetDecision({
      name: "football_hub_phase64a_historical_restore",
      hostFingerprint: "ep-blue-frog-bi1rmaxd",
    }).ok).toBe(false);
    expect(cleanupTargetDecision({
      name: "football_hub_phase64d1f_finalized_restore",
      hostFingerprint: "ep-tiny-waterfall-bin0r4v4",
    }).reason).toBe("protected_database");
    expect(cleanupTargetDecision({
      name: "football_hub_phase64a_historical_restore_extra",
      hostFingerprint: "ep-tiny-waterfall-bin0r4v4",
    }).reason).toBe("outside_allowlist");
    expect(cleanupTargetDecision({
      name: "neondb",
      hostFingerprint: "ep-tiny-waterfall-bin0r4v4",
    }).reason).toBe("protected_database");
  });

  it("plans only exact allowlisted databases that still exist", () => {
    const plan = deletionPlan([
      "neondb",
      "football_hub_phase64c_restore",
      "football_hub_phase64a_historical_restore_copy",
      "football_hub_phase64d1_uefa_restore",
    ]);
    expect(plan).toEqual([
      "football_hub_phase64c_restore",
      "football_hub_phase64d1_uefa_restore",
    ]);
  });

  it("uses unstressed reclamation rather than the stressed overage", () => {
    const projected = projectCapacity({
      inventoryBytes: 610_533_376,
      authorizedGrowthBytes: 5 * 1024 * 1024,
      projectedRestoreBytes: 58_490_880,
    });
    expect(projected.projectedBytes).toBe(674_267_136);
    expect(projected.stressedBytes).toBe(1_011_400_704);
    expect(minimumReclamationBytes(projected.projectedBytes)).toBe(7_600_470);
    expect(Math.max(0, -projected.stressedReserveBytes)).not.toBe(minimumReclamationBytes(projected.projectedBytes));
  });

  it("stores a direct 4-3 shootout after a tied 3-3 without extra time", () => {
    const parsed = parseOpenFootballText({
      text: "▪ Quarter-finals\nJul 2 18:00 UTC-3 Peru 4-3 pen. (3-3) Paraguay @ Goiania\n",
      calendarYear: 2021,
      defaultStage: "knockout",
    });
    expect(parsed.fixtures[0]).toMatchObject({
      homeName: "Peru",
      awayName: "Paraguay",
      kickoffPrecision: "exact",
      date: "2021-07-02",
      scores: { homeFt: 3, awayFt: 3, homeEt: null, awayEt: null, homePen: 4, awayPen: 3 },
      sourceNote: "direct_shootout_without_extra_time",
    });
  });

  it("accepts pens notation and a trailing shootout, and defers an untied direct shootout", () => {
    const pens = parseOpenFootballText({
      text: "Jul 3 19:00 UTC-3 Uruguay 2-4 pens (0-0) Colombia\n",
      calendarYear: 2021,
      defaultStage: "knockout",
    });
    expect(pens.fixtures[0]?.scores).toMatchObject({ homeFt: 0, awayFt: 0, homeEt: null, homePen: 2, awayPen: 4 });
    const trailing = parseOpenFootballText({
      text: "Jul 6 Brazil 1-1, 3-2 pen. Peru\n",
      calendarYear: 2021,
      defaultStage: "knockout",
    });
    expect(trailing.fixtures[0]?.scores).toMatchObject({ homeFt: 1, awayFt: 1, homeEt: null, homePen: 3, awayPen: 2 });
    const untied = parseOpenFootballText({
      text: "Jul 6 Brazil 4-3 pen. (2-1) Chile\n",
      calendarYear: 2021,
      defaultStage: "knockout",
    });
    expect(untied.fixtures[0]?.scoreStatus).toBe("deferred");
    expect(untied.fixtures[0]?.scores.homeEt).toBeNull();
  });

  it("keeps World Cup extra time and hyphenated team names", () => {
    const parsed = parseOpenFootballText({
      text: "▪ Round of 16\nSat Jun 28\n13:00 UTC-3 Bosnia-Herzegovina 1-1 a.e.t. (1-1, 1-1), 3-2 pen. Nigeria\n",
      calendarYear: 2014,
      defaultStage: "knockout",
    });
    expect(parsed.fixtures[0]?.homeName).toBe("Bosnia-Herzegovina");
    expect(parsed.fixtures[0]?.scores).toMatchObject({ homeFt: 1, awayFt: 1, homeEt: 1, awayEt: 1, homePen: 3, awayPen: 2 });
  });

  it("keeps stoppage time, squad lines, commentary, date-only clocks and unknown zones", () => {
    const parsed = parseOpenFootballText({
      text: [
        "# the score was 3-1 in commentary",
        "Nov 20",
        "19:00 Qatar v Ecuador 0-2",
        "(Valencia 90+3')",
        "Qatar: substitute 91'",
      ].join("\n"),
      calendarYear: 2022,
      defaultStage: "group",
    });
    expect(parsed.fixtures).toHaveLength(1);
    expect(parsed.fixtures[0]).toMatchObject({
      homeName: "Qatar",
      awayName: "Ecuador",
      kickoffPrecision: "date",
      scoreStatus: "verified",
      scores: { homeFt: 0, awayFt: 2, homeEt: null },
    });
  });

  const copa2021 = join(process.cwd(), ".tmp", "phase64d2a", "copa-america-2021--brazil_copa.txt");
  it.skipIf(!existsSync(copa2021))("normalizes the retained Copa América 2021 file without manufacturing fixtures", () => {
    const text = readFileSync(copa2021);
    expect(createHash("sha256").update(text).digest("hex")).toBe("bb76760d901ae009ff0f77b30324dc8f9d00bcf5f47fec5c4bfc5f7752b3c6a4");
    const parsed = parseOpenFootballText({ text: text.toString("utf8"), calendarYear: 2021, defaultStage: "group" });
    const summary = summarizeFixtures(parsed.fixtures);
    expect(summary).toMatchObject({
      matches: 28,
      participants: 10,
      groupMatches: 20,
      knockoutMatches: 8,
      thirdPlace: 1,
      final: 1,
      regulationScores: 28,
      extraTimeScores: 0,
      directShootouts: 3,
      ambiguousOrDeferred: 0,
      duplicateKeys: [],
    });
    expect(resolveAssociation("Bolivia")?.fifaCode).toBe("BOL");
    expect(resolveAssociation("Paraguay")?.fifaCode).toBe("PAR");
    expect(resolveAssociation("Venezuela")?.fifaCode).toBe("VEN");
    expect(summary.participantNames).not.toContain("Jamaica");
    expect(resolveAssociation("Jamaica")?.fifaCode).toBe("JAM");
    for (const name of summary.participantNames) expect(resolveAssociation(name)?.fifaCode).toBeTruthy();
  });
});
