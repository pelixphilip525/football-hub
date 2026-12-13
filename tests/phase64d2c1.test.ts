import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { assertPhase64d2c1Approval } from "../scripts/phase64d2c1/approvals";
import { parseOpenFootballText } from "../src/lib/football/openfootball-text";
import {
  DECIMAL_GB_BYTES,
  BINARY_GIB_BYTES,
  dedupeInventory,
  projectCapacity,
} from "../src/lib/infrastructure/capacity";
import { venueNeutrality } from "../src/lib/football/venue-neutrality";

describe("phase 6.4d.2c.1 capacity and parser regressions", () => {
  it("rejects a Phase 6.4D.2B token", () => {
    const previous = process.env.OWNER_PHASE64D2C1_RESTORE_APPROVAL_TOKEN;
    process.env.OWNER_PHASE64D2C1_RESTORE_APPROVAL_TOKEN = "OWNER_PHASE64D2B_IMPORT_OK";
    expect(() => assertPhase64d2c1Approval("restore")).toThrow(/Fail-closed/);
    if (previous === undefined) delete process.env.OWNER_PHASE64D2C1_RESTORE_APPROVAL_TOKEN;
    else process.env.OWNER_PHASE64D2C1_RESTORE_APPROVAL_TOKEN = previous;
  });

  it("uses 1 decimal GB and applies the stress multiplier to the whole projection", () => {
    expect(DECIMAL_GB_BYTES).toBe(1_000_000_000);
    expect(DECIMAL_GB_BYTES).not.toBe(BINARY_GIB_BYTES);
    const corrected = projectCapacity({
      inventoryBytes: 553_304_064,
      authorizedGrowthBytes: 5 * 1024 * 1024 + 5 * 1024 * 1024,
      projectedRestoreBytes: 0,
    });
    expect(corrected.projectedBytes).toBe(563_789_824);
    expect(corrected.stressedBytes).toBe(845_684_736);
    expect(corrected.stressedReserveBytes).toBe(154_315_264);
    const growthOnly = 553_304_064 + Math.round(1.5 * (5 * 1024 * 1024 + 5 * 1024 * 1024));
    expect(1_000_000_000 - growthOnly).toBe(430_967_296);
  });

  it("includes restore and TEST growth and rejects a negative reserve", () => {
    const base = projectCapacity({ inventoryBytes: 1000, authorizedGrowthBytes: 0, projectedRestoreBytes: 0 });
    const withGrowth = projectCapacity({ inventoryBytes: 1000, authorizedGrowthBytes: 400, projectedRestoreBytes: 600 });
    expect(withGrowth.projectedBytes - base.projectedBytes).toBe(1000);
    expect(withGrowth.stressedBytes).toBe(Math.ceil(2000 * 1.5));
    const rejected = projectCapacity({
      inventoryBytes: 900_000_000,
      authorizedGrowthBytes: 0,
      projectedRestoreBytes: 0,
    });
    expect(rejected.stressedReserveBytes).toBeLessThan(0);
    expect(rejected.accepted).toBe(false);
  });

  it("does not count one database twice", () => {
    const inventory = dedupeInventory([
      { endpoint: "primary", name: "neondb", bytes: 10 },
      { endpoint: "primary", name: "neondb", bytes: 10 },
      { endpoint: "test", name: "neondb", bytes: 4 },
    ]);
    expect(inventory.duplicateCount).toBe(1);
    expect(inventory.totalBytes).toBe(14);
  });

  it("keeps a squad substitution from erasing a regulation score", () => {
    const parsed = parseOpenFootballText({
      text: "Austria  0-1 (0-1)  France  @ Düsseldorf\nAustria: Pentz - Posch (Schmid 91')\n",
      calendarYear: 2024,
      defaultStage: "group",
    });
    expect(parsed.fixtures).toHaveLength(1);
    expect(parsed.fixtures[0]?.scores).toMatchObject({ homeFt: 0, awayFt: 1 });
    expect(parsed.fixtures[0]?.scoreStatus).toBe("verified");
  });

  it("defers a scorer minute after 90 when extra time is not marked and keeps stoppage time", () => {
    const deferred = parseOpenFootballText({
      text: "England  2-1 (0-1)  Slovakia\n(Bellingham 90+5' Kane 91')\n",
      calendarYear: 2024,
      defaultStage: "knockout",
    });
    expect(deferred.fixtures[0]?.scoreStatus).toBe("deferred");
    expect(deferred.fixtures[0]?.scores.homeFt).toBeNull();
    const stoppage = parseOpenFootballText({
      text: "Brazil  2-1  Colombia\n(Casemiro 90+10')\n",
      calendarYear: 2014,
      defaultStage: "group",
    });
    expect(stoppage.fixtures[0]?.scoreStatus).toBe("verified");
    expect(stoppage.fixtures[0]?.scores).toMatchObject({ homeFt: 2, awayFt: 1 });
  });

  it("stores an explicit offset as exact and a clock without an offset as date", () => {
    const exact = parseOpenFootballText({
      text: "Jun 12\n17:00 UTC-3 Brazil v Croatia 3-1\n",
      calendarYear: 2014,
      defaultStage: "group",
    });
    expect(exact.fixtures[0]?.kickoffPrecision).toBe("exact");
    const dateOnly = parseOpenFootballText({
      text: "Nov 20\n19:00 Qatar v Ecuador 0-2\n",
      calendarYear: 2022,
      defaultStage: "group",
    });
    expect(dateOnly.fixtures[0]?.kickoffPrecision).toBe("date");
    expect(dateOnly.fixtures[0]?.kickoffAt).toBe("2022-11-20T00:00:00.000Z");
  });

  it("ignores commentary and keeps Euro 2020 dates in the supplied calendar year", () => {
    const commentary = parseOpenFootballText({
      text: "# Brazil 3-1 Croatia was the opener\nGroup winner advanced\n",
      calendarYear: 2014,
      defaultStage: "group",
    });
    expect(commentary.fixtures).toHaveLength(0);
    const euro = parseOpenFootballText({
      text: "June 11\n21:00 Turkey 0-3 Italy\n",
      calendarYear: 2021,
      defaultStage: "group",
    });
    expect(euro.fixtures[0]?.date).toBe("2021-06-11");
  });

  it("stores a Copa América direct shootout apart from the regulation score", () => {
    const copa = parseOpenFootballText({
      text: "Jul 2\n18:00 UTC-3 Peru 4-3 pen. (3-3) Paraguay\n",
      calendarYear: 2021,
      defaultStage: "knockout",
    });
    expect(copa.fixtures[0]?.awayName).toBe("Paraguay");
    expect(copa.fixtures[0]?.scores).toMatchObject({
      homeFt: 3, awayFt: 3, homeEt: null, awayEt: null, homePen: 4, awayPen: 3,
    });
  });

  const euro2024 = join(process.cwd(), ".tmp", "phase64d2a", "euro-2024--germany_euro.txt");
  it.skipIf(!existsSync(euro2024))("reads the retained Euro 2024 file for the squad-line and late-goal cases", () => {
    const text = readFileSync(euro2024, "utf8");
    const parsed = parseOpenFootballText({ text, calendarYear: 2024, defaultStage: "group" });
    const austria = parsed.fixtures.find((fixture) => fixture.homeName === "Austria" && fixture.awayName.startsWith("France"));
    const england = parsed.fixtures.find((fixture) => fixture.homeName === "England" && fixture.awayName.startsWith("Slovakia"));
    const spain = parsed.fixtures.find((fixture) => fixture.homeName === "Spain" && fixture.awayName.startsWith("Germany"));
    expect(austria?.scores).toMatchObject({ homeFt: 0, awayFt: 1 });
    expect(england?.scoreStatus).toBe("deferred");
    expect(spain?.scoreStatus).toBe("deferred");
  });

  it("treats a missing neutrality declaration as unknown", () => {
    expect(venueNeutrality({ sourceDeclared: null })).toBe("unknown");
    expect(venueNeutrality({ sourceDeclared: true })).toBe("verified_neutral");
    expect(venueNeutrality({ sourceDeclared: false })).toBe("verified_non_neutral");
  });
});
