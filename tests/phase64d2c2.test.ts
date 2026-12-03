import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { classifyCopaEdition, observeCopaRules, productionImportAllowed } from "../src/lib/football/copa-edition";
import { resolveAssociation } from "../src/lib/football/fifa-associations";
import { parseOpenFootballText } from "../src/lib/football/openfootball-text";
import { projectCapacity } from "../src/lib/infrastructure/capacity";
import { summarizeFixtures } from "../src/lib/football/tournament-parse-summary";
import { assertPhase64d2c2Approval } from "../scripts/phase64d2c2/approvals";

describe("phase 6.4D.2C.2", () => {
  it("rejects an earlier phase token", () => {
    const key = "OWNER_PHASE64D2C2_API_APPROVAL_TOKEN";
    const previous = process.env[key];
    process.env[key] = "OWNER_PHASE64D2C1R_PARSER_OK";
    expect(() => assertPhase64d2c2Approval("api")).toThrow(/previous phase token/);
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  });

  it("keeps the 1.5 full-inventory projection for the historical inventory", () => {
    const projection = projectCapacity({
      inventoryBytes: 483_442_688,
      authorizedGrowthBytes: 3_145_728 + 3_145_728,
      projectedRestoreBytes: 0,
    });
    expect(projection.projectedBytes).toBe(489_734_144);
    expect(projection.stressedBytes).toBe(734_601_216);
    expect(projection.stressedReserveBytes).toBe(265_398_784);
    expect(projection.accepted).toBe(true);
  });

  it("refuses production writes without fresh console evidence", () => {
    expect(productionImportAllowed({
      targetsIsolated: true,
      backupRecoverable: true,
      capacityAccepted: true,
      consoleFresh: false,
      datasetsAccepted: true,
      testRehearsalPassed: true,
      qualityPassed: true,
    })).toBe(false);
  });

  it("stores a direct shootout apart from regulation and extra time", () => {
    const parsed = parseOpenFootballText({
      text: "▪ Quarter-finals\n\nJul 2 18:00 UTC-3   Peru  4-3 pen. (3-3)  Paraguay\n",
      calendarYear: 2021,
      defaultStage: "group",
    });
    const fixture = parsed.fixtures[0]!;
    expect(fixture.homeName).toBe("Peru");
    expect(fixture.awayName).toBe("Paraguay");
    expect(fixture.scores).toMatchObject({ homeFt: 3, awayFt: 3, homeEt: null, awayEt: null, homePen: 4, awayPen: 3 });
    expect(fixture.kickoffPrecision).toBe("exact");
    expect(fixture.sourceNote).toBe("direct_shootout_without_extra_time");
  });

  it("does not turn a commentary penalty into a shootout", () => {
    const parsed = parseOpenFootballText({
      text: "▪ Group A\n\nJun 14 21:00 UTC-3   Paraguay   3-1   Bolivia\n                      (Saavedra 10' (pen.))\n",
      calendarYear: 2021,
      defaultStage: "group",
    });
    expect(parsed.fixtures).toHaveLength(1);
    expect(parsed.fixtures[0]?.scores).toMatchObject({ homeFt: 3, awayFt: 1, homePen: null, awayPen: null, homeEt: null });
  });

  it("keeps an explicit extra-time result for the world cup layout", () => {
    const parsed = parseOpenFootballText({
      text: "▪ Final\n\nJul 14 18:00 UTC+2   Germany  1-0 a.e.t. (0-0)  Argentina\n",
      calendarYear: 2014,
      defaultStage: "knockout",
    });
    expect(parsed.fixtures[0]?.scores).toMatchObject({ homeFt: 0, awayFt: 0, homeEt: 1, awayEt: 0, homePen: null, awayPen: null });
    expect(parsed.fixtures[0]?.scoreStatus).toBe("verified");
    expect(parsed.fixtures[0]?.sourceNote).toBe("extra_time_with_regulation_parenthetical");
  });

  it("reproduces the retained 2021 file", async () => {
    const body = await readFile(join(process.cwd(), ".tmp", "phase64d2a", "copa-america-2021--brazil_copa.txt"), "utf8");
    const parsed = parseOpenFootballText({ text: body, calendarYear: 2021, defaultStage: "group" });
    const summary = summarizeFixtures(parsed.fixtures);
    const unresolved = summary.participantNames.filter((name) => !resolveAssociation(name));
    const decision = classifyCopaEdition({
      expectedFixtures: 28,
      expectedParticipants: 10,
      expectedGroup: 20,
      expectedKnockout: 8,
      summary,
      unresolvedIdentities: unresolved,
      parseErrors: parsed.errors.length,
      licensePermitsUse: true,
    });
    expect(decision.classification).toBe("verified_complete");
    expect(summary.directShootouts).toBe(3);
    expect(summary.extraTimeScores).toBe(0);
    expect(summary.exactKickoffs).toBe(28);
    const rules = observeCopaRules(parsed.fixtures);
    expect(rules.final?.extraTime).toBeNull();
    expect(rules.final?.regulation).toBe("1-0");
    expect(rules.group.directShootouts).toBe(0);
  });

  it("maps Jamaica only as a verified fixture association", () => {
    expect(resolveAssociation("Jamaica")?.fifaCode).toBe("JAM");
    expect(resolveAssociation("Jamaica")?.confederation).toBe("CONCACAF");
  });

  it("blocks a short edition instead of calling it complete", () => {
    const summary = summarizeFixtures([]);
    expect(classifyCopaEdition({
      expectedFixtures: 32,
      expectedParticipants: 16,
      expectedGroup: 24,
      expectedKnockout: 8,
      summary,
      unresolvedIdentities: [],
      parseErrors: 0,
      licensePermitsUse: true,
    }).classification).toBe("blocked");
  });
});
