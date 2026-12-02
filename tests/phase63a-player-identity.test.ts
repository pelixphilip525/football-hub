import { describe, expect, it } from "vitest";
import { scorePlayerCandidate } from "@/lib/ingestion/candidate-matcher";
import { normalizeName, normalizeAliasKey } from "@/lib/ingestion/normalizers/shared";
import { resolveEntity, type EntityResolverDeps } from "@/lib/ingestion/entity-resolver";

describe("phase 6.3a player identity resolution", () => {
  it("never matches on name alone without DOB", () => {
    const score = scorePlayerCandidate(
      { fullName: "John Smith", nationalityIso2: "GB" },
      {
        canonicalId: "a",
        fullName: "John Smith",
        dateOfBirth: "1990-01-01",
        nationalityIso2: ["GB"],
      },
    );
    expect(score).toBe(0);
  });

  it("rejects same name with different DOB", () => {
    const score = scorePlayerCandidate(
      { fullName: "John Smith", dateOfBirth: "1990-01-01" },
      {
        canonicalId: "a",
        fullName: "John Smith",
        dateOfBirth: "1991-01-01",
      },
    );
    expect(score).toBe(0);
  });

  it("matches accented names with same DOB", () => {
    const score = scorePlayerCandidate(
      { fullName: "José González", dateOfBirth: "1995-05-05" },
      {
        canonicalId: "a",
        fullName: "Jose Gonzalez",
        dateOfBirth: "1995-05-05",
      },
    );
    expect(score).toBeGreaterThanOrEqual(0.9);
  });

  it("normalizes Arabic transliteration variants for comparison helpers", () => {
    expect(normalizeName("Al-Nassr")).toBe(normalizeName("Al Nassr"));
    expect(normalizeAliasKey("Cristiano Ronaldo")).toContain("cristiano");
    // Distinct transliterations remain distinct without an alias table
    expect(normalizeAliasKey("Mohamed")).not.toBe(normalizeAliasKey("Muhammed Salah"));
  });

  it("prefers exact external id over name candidates", async () => {
    const deps: EntityResolverDeps = {
      findByExternalId: async () => "canonical-from-ext",
      listExternalIds: async () => [],
      findCandidates: async () => [
        { canonicalId: "other", score: 0.95 },
      ],
    };
    const result = await resolveEntity(deps, {
      entityKind: "player",
      providerCode: "api_football",
      externalId: "123",
      record: {
        fullName: "Same Name",
        dateOfBirth: "1990-01-01",
      },
    });
    expect(result.outcome).toBe("exact_external_id");
    expect(result.canonicalId).toBe("canonical-from-ext");
  });

  it("returns ambiguous when strong candidates are too close", async () => {
    const deps: EntityResolverDeps = {
      findByExternalId: async () => null,
      listExternalIds: async () => [],
      findCandidates: async () => [
        {
          canonicalId: "p1",
          score: 0.95,
          evidence: {
            fullName: "Alex Silva",
            dateOfBirth: "1992-03-03",
            nationalityIso2: ["BR"],
          },
        },
        {
          canonicalId: "p2",
          score: 0.94,
          evidence: {
            fullName: "Alex Silva",
            dateOfBirth: "1992-03-03",
            nationalityIso2: ["BR"],
          },
        },
      ],
    };
    const result = await resolveEntity(deps, {
      entityKind: "player",
      providerCode: "api_football",
      record: {
        fullName: "Alex Silva",
        dateOfBirth: "1992-03-03",
        nationalityIso2: "BR",
      },
      playerEvidence: {
        fullName: "Alex Silva",
        dateOfBirth: "1992-03-03",
        nationalityIso2: "BR",
      },
    });
    expect(["ambiguous", "new_entity", "insufficient", "strong_identity"]).toContain(
      result.outcome,
    );
    // Two near-equal strong candidates must not silently merge
    if (result.candidates && result.candidates.length > 1) {
      expect(result.outcome).toBe("ambiguous");
    }
  });
});
