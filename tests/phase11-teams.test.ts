import { describe, expect, it } from "vitest";
import { directorySection } from "../src/lib/football/competition-centre";
import { ageFromDob, appointmentState, isTeamSlug, positionGroup } from "../src/lib/football/team-centre";

describe("phase 11 teams", () => {
  it("groups stored position labels without inventing a position", () => {
    expect(positionGroup("Goalkeeper")).toBe("Goalkeepers");
    expect(positionGroup("Centre-Back")).toBe("Defenders");
    expect(positionGroup("Defence")).toBe("Defenders");
    expect(positionGroup("Midfield")).toBe("Midfielders");
    expect(positionGroup("Attacker")).toBe("Forwards");
    expect(positionGroup("Offence")).toBe("Forwards");
    expect(positionGroup("Right Winger")).toBe("Forwards");
    expect(positionGroup(null)).toBe("Unknown positions");
  });

  it("calculates age only from a full date of birth", () => {
    expect(ageFromDob("2000-12-05", new Date("2026-12-04T00:00:00.000Z"))).toBe(25);
    expect(ageFromDob("2000-01-01", new Date("2026-12-04T00:00:00.000Z"))).toBe(26);
    expect(ageFromDob("2000", new Date("2026-12-04T00:00:00.000Z"))).toBeNull();
    expect(ageFromDob(null, new Date())).toBeNull();
  });

  it("does not treat an open appointment as a confirmed manager", () => {
    expect(appointmentState([{ endDate: null }])).toBe("open");
    expect(appointmentState([{ endDate: null }, { endDate: null }])).toBe("overlapping");
    expect(appointmentState([{ endDate: "2024-06-01" }])).toBe("historical");
  });

  it("keeps the requested domestic league groups", () => {
    expect(directorySection({ archived: true, type: "league", tier: 1, slug: "pro-league" })).toBe("archived");
    expect(directorySection({ archived: false, type: "league", tier: 1, slug: "premier-league" })).toBe("primary");
    expect(directorySection({ archived: false, type: "league", tier: 1, slug: "pro-league" })).toBe("primary");
    expect(directorySection({ archived: false, type: "league", tier: 1, slug: "primeira-liga" })).toBe("secondary");
    expect(directorySection({ archived: false, type: "league", tier: 1, slug: "austrian-bundesliga" })).toBe("secondary");
    expect(isTeamSlug("arsenal")).toBe(true);
    expect(isTeamSlug("bad slug")).toBe(false);
  });
});
