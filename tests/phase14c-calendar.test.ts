import { describe, expect, it } from "vitest";
import { bucketDate, buildIcs, calendarRole, icsEligible, localDateKey, roleLabel } from "../src/lib/football/calendar";

describe("phase 14c calendar", () => {
  it("keeps a date-only fixture on the stored date in a western timezone", () => {
    const kickoff = new Date("2026-06-15T00:00:00.000Z");
    expect(bucketDate({ kickoff, precision: "date", timeZone: "America/Los_Angeles" })).toBe("2026-06-15");
    expect(bucketDate({ kickoff, precision: "exact", timeZone: "America/Los_Angeles" })).toBe("2026-06-15");
    expect(icsEligible("scheduled", kickoff, "date", new Date("2026-06-01T00:00:00Z"))).toBe(false);
  });

  it("places an exact kickoff before the New York daylight-saving change on the previous local date", () => {
    const kickoff = new Date("2026-03-08T04:30:00.000Z");
    expect(localDateKey(kickoff, "America/New_York")).toBe("2026-03-07");
    expect(bucketDate({ kickoff, precision: "exact", timeZone: "America/New_York" })).toBe("2026-03-07");
  });

  it("does not treat a past scheduled match as upcoming", () => {
    const now = new Date("2026-12-11T12:00:00Z");
    const past = new Date("2026-12-01T18:00:00Z");
    const future = new Date("2026-12-20T18:00:00Z");
    expect(calendarRole("scheduled", past, now)).toBe("historical");
    expect(roleLabel("historical", "scheduled")).toBe("Scheduled, kickoff passed");
    expect(calendarRole("scheduled", future, now)).toBe("upcoming");
    expect(calendarRole("scheduled", null, now)).toBe("historical");
    expect(calendarRole("live", past, now)).toBe("live");
    expect(calendarRole("postponed", future, now)).toBe("postponed");
    expect(calendarRole("cancelled", future, now)).toBe("cancelled");
    expect(calendarRole("suspended", future, now)).toBe("unavailable");
  });

  it("exports only a confirmed upcoming kickoff, without a duration or stadium", () => {
    const now = new Date("2026-12-11T12:00:00Z");
    const kickoff = new Date("2026-12-20T18:00:00Z");
    const file = buildIcs([{ id: "11111111-1111-1111-1111-111111111111", home: "Home, FC", away: "Away", kickoff }], now);
    expect(file).toContain("UID:match-11111111-1111-1111-1111-111111111111@football-hub");
    expect(file).toContain("DTSTART:20261220T180000Z");
    expect(file).toContain("SUMMARY:Home\\, FC vs Away");
    expect(file).not.toContain("DTEND");
    expect(file).not.toContain("LOCATION");
    expect(file).toContain("not a live calendar subscription");
    expect(icsEligible("scheduled", kickoff, "exact", now)).toBe(true);
    expect(icsEligible("scheduled", new Date("2026-12-01T18:00:00Z"), "exact", now)).toBe(false);
    expect(icsEligible("finished", kickoff, "exact", now)).toBe(false);
  });
});
