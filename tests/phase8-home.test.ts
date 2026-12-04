import { describe, expect, it } from "vitest";
import { parseMatchday, presentDashboardMatch } from "../src/lib/football/homepage";
import { storedMediaAsset } from "../src/lib/media/delivery";

describe("homepage match presentation", () => {
  it("hides midnight and missing scores", () => {
    const match = presentDashboardMatch({
      id: "1",
      competition: "Premier League",
      home: "Arsenal",
      away: "Chelsea",
      status: "finished",
      kickoffAt: "2024-08-17T00:00:00.000Z",
      kickoffPrecision: "exact",
      homeFt: null,
      awayFt: null,
    });
    expect(match.time).toBeNull();
    expect(match.score).toBeNull();
    expect(match.live).toBe(false);
  });

  it("shows a live badge and a verified time", () => {
    const match = presentDashboardMatch({
      id: "2",
      competition: "La Liga",
      home: "Real Madrid",
      away: "Sevilla",
      status: "live",
      kickoffAt: "2024-10-01T19:00:00.000Z",
      kickoffPrecision: "exact",
      homeFt: 1,
      awayFt: 0,
    });
    expect(match.live).toBe(true);
    expect(match.time).toBe("19:00");
    expect(match.score).toBe("1–0");
  });

  it("accepts a real match day and rejects an impossible date", () => {
    expect(parseMatchday("2026-05-24")).toBe("2026-05-24");
    expect(parseMatchday("2026-13-40")).toBeNull();
    expect(parseMatchday("today")).toBeNull();
  });

  it("serves an accepted stored image from this app and rejects an unapproved license", () => {
    const input = {
      entityId: "entity",
      assetId: "11111111-1111-1111-1111-111111111111",
      assetType: "player_photo" as const,
      license: "CC0",
      attribution: "Example",
      contentHash: "abc",
      mimeType: "image/webp",
      width: 10,
      height: 10,
      verifiedAt: null,
    };
    expect(storedMediaAsset(input)?.publicUrl).toBe("/media/assets/11111111-1111-1111-1111-111111111111");
    expect(storedMediaAsset({ ...input, license: "fair-use" })).toBeNull();
  });
});