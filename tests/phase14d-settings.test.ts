import { describe, expect, it } from "vitest";
import { formatPreferenceDate, formatPreferenceTime } from "../src/lib/football/settings-store";

describe("phase 14d settings", () => {
  it("formats a stored date without inventing a timezone shift", () => {
    const date = new Date("2026-03-08T04:30:00.000Z");
    expect(formatPreferenceDate(date, "iso")).toBe("2026-03-08");
    expect(formatPreferenceDate(date, "dmy")).toBe("08/03/2026");
    expect(formatPreferenceDate(date, "mdy")).toBe("03/08/2026");
  });

  it("formats a UTC clock in 24-hour and 12-hour form", () => {
    const date = new Date("2026-12-11T15:30:00.000Z");
    expect(formatPreferenceTime(date, "24")).toBe("15:30");
    expect(formatPreferenceTime(date, "12")).toBe("3:30 PM");
  });
});
