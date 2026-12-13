import { describe, expect, it } from "vitest";
import { classifyCoverage, coverageFilters } from "@/lib/admin/coverage";
import { assetPresentation, mediaCollectionPlan, mediaPage, productionMediaMutation, publicSource } from "@/lib/admin/media-library";
import { clubNameCandidate, playerDuplicateCandidate, previewResolution, productionQualityMutation, publicConflictValue } from "@/lib/admin/quality";

describe("phase 15c coverage media and quality", () => {
  it("does not invent a percentage when the expected total is unknown", () => {
    expect(classifyCoverage({ stored: 17817, expected: null }).percent).toBeNull();
    expect(classifyCoverage({ stored: 0, expected: null }).state).toBe("empty");
    expect(classifyCoverage({ stored: null, expected: null, unsupported: true }).state).toBe("unsupported");
    const partial = classifyCoverage({ stored: 60, expected: 951 });
    expect(partial.state).toBe("partial");
    expect(partial.missing).toBe(891);
    expect(classifyCoverage({ stored: 66, expected: 66 }).state).toBe("complete");
    expect(coverageFilters({ country: "gb", competition: "Premier League", season: "2026/27" }).competition).toBeNull();
  });

  it("pages media and redacts private sources", () => {
    expect(mediaPage(2)).toEqual({ page: 2, limit: 24, offset: 24 });
    expect(mediaPage(0).page).toBe(1);
    expect(publicSource("https://bucket.example/object?X-Amz-Signature=abc")).toBe("[redacted]");
    const asset = assetPresentation({
      id: "00000000-0000-0000-0000-000000000001",
      category: "player_portrait",
      license: "CC-BY",
      attribution: "Example author",
      contentHash: "abc",
      mimeType: "image/jpeg",
      byteSize: 10,
      width: 20,
      height: 30,
      verifiedAt: null,
      sourceUrl: "https://commons.wikimedia.org/wiki/File:Example.jpg",
      sourceProvider: "wikimedia_commons",
    });
    expect(asset.preview).toBe("/media/assets/00000000-0000-0000-0000-000000000001");
    expect(asset.state).toBe("verified");
    expect(JSON.stringify(asset)).not.toContain("object_key");
  });

  it("plans media collection without claiming identity discovery or production execution", () => {
    const plan = mediaCollectionPlan("identity_discovery");
    expect(plan.ok && plan.identityDiscoveryImplemented).toBe(false);
    expect(productionMediaMutation().reason).toBe("production_media_collection_disabled");
  });

  it("keeps name-only people and similar clubs unmerged", () => {
    expect(playerDuplicateCandidate({ name: "A", dateOfBirth: null }, { name: "A", dateOfBirth: null }).suspected).toBe(false);
    expect(playerDuplicateCandidate({ name: "A", dateOfBirth: "1990-01-01" }, { name: "A", dateOfBirth: "1990-01-01" })).toMatchObject({ suspected: true, confirmed: false });
    expect(clubNameCandidate("PSV", "PSV Eindhoven").autoMerge).toBe(false);
    expect(clubNameCandidate("PSV", "PSV Eindhoven").confirmed).toBe(false);
    const preview = previewResolution({ action: "dismissal" });
    expect(preview.ok && preview.production).toBe("disabled");
    expect(preview.ok && preview.merge).toBeNull();
    expect(productionQualityMutation().reason).toBe("production_mutation_disabled");
    expect(publicConflictValue({ secret: "postgres://user:pass@host/db" })).toBe("[redacted]");
  });
});
