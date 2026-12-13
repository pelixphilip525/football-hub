import { describe, expect, it } from "vitest";
import { ageBandBounds } from "../src/lib/football/people-centre";
import { appointmentState } from "../src/lib/football/team-centre";

describe("phase 12 players and coaches", () => {
  it("calculates age bands from the supplied date", () => {
    const now = new Date("2026-12-11T00:00:00.000Z");
    expect(ageBandBounds("under-21", now)).toEqual({ after: "2005-12-11", through: "2026-12-11" });
    expect(ageBandBounds("21-25", now)).toEqual({ after: "2000-12-11", through: "2005-12-11" });
    expect(ageBandBounds("31-plus", now)?.through).toBe("1995-12-11");
    expect(ageBandBounds("unknown", now)).toBeNull();
  });

  it("does not treat one open appointment as a confirmed current manager", () => {
    expect(appointmentState([{ endDate: null }])).toBe("open");
    expect(appointmentState([{ endDate: null }, { endDate: null }])).toBe("overlapping");
    expect(appointmentState([{ endDate: "2024-06-01" }])).toBe("historical");
  });
});
