import { describe, expect, it } from "vitest";
import {
  parseHeightCm,
  parseWeightKg,
} from "@/lib/ingestion/persistence/bulk-player-enrich";
import {
  GERMAN_BUNDESLIGA,
  AUSTRIAN_BUNDESLIGA,
} from "../scripts/phase63c2/scope";

describe("phase 6.3c.2 enrichment helpers", () => {
  it("parses AF height strings and meter floats", () => {
    expect(parseHeightCm("180 cm")).toBe(180);
    expect(parseHeightCm("1.80")).toBe(180);
    expect(parseHeightCm(185)).toBe(185);
    expect(parseHeightCm(null)).toBeNull();
  });

  it("parses AF weight strings", () => {
    expect(parseWeightKg("75 kg")).toBe(75);
    expect(parseWeightKg(80)).toBe(80);
    expect(parseWeightKg("n/a")).toBeNull();
  });

  it("uses implemented competition identity keys without guessed associations", () => {
    expect(GERMAN_BUNDESLIGA.newCanonicalKey).toBe(
      "competition:de:league:male:bundesliga",
    );
    expect(AUSTRIAN_BUNDESLIGA.newCanonicalKey).toBe(
      "competition:at:league:male:austrian-bundesliga",
    );
    expect(GERMAN_BUNDESLIGA.newCanonicalKey.includes(":dfb:")).toBe(false);
    expect(AUSTRIAN_BUNDESLIGA.newCanonicalKey.includes(":oefb:")).toBe(false);
  });
});
