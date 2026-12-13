import { describe, expect, it } from "vitest";
import { qualifies, rate, regulationResult, RATE_SAMPLE } from "../src/lib/football/statistics-centre";

describe("phase 13a statistics rules", () => {
  it("counts regulation goals and excludes missing scores and shootout goals", () => {
    expect(regulationResult({ status: "finished", homeFt: 2, awayFt: 1, homePen: 5, awayPen: 4 })).toMatchObject({ counted: true, goals: 3, outcome: "home", shootout: true });
    expect(regulationResult({ status: "finished", homeFt: null, awayFt: 0 })).toMatchObject({ counted: false, goals: null });
    expect(regulationResult({ status: "abandoned", homeFt: 1, awayFt: 0 })).toMatchObject({ counted: false, goals: null });
    expect(regulationResult({ status: "postponed", homeFt: null, awayFt: null })).toMatchObject({ counted: false });
    expect(regulationResult({ status: "finished", homeFt: 1, awayFt: 1 })).toMatchObject({ outcome: "draw", goals: 2 });
  });

  it("does not turn an empty sample into zero and requires a minimum sample", () => {
    expect(rate(null, 4)).toBeNull();
    expect(rate(3, 0)).toBeNull();
    expect(rate(8, 4)).toBe(2);
    expect(qualifies(RATE_SAMPLE - 1, RATE_SAMPLE)).toBe(false);
    expect(qualifies(RATE_SAMPLE, RATE_SAMPLE)).toBe(true);
  });
});
