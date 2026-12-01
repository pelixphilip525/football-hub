import { describe, expect, it } from "vitest";
import { createMemoryStore } from "@/lib/api-management/store";
import {
  buildEventKey,
  normalizeAliasKey,
  normalizeMatchStatus,
  parseSeasonLabel,
} from "@/lib/ingestion/normalizers/shared";
import { deterministicHash } from "@/lib/ingestion/content-hash";
import { mergeField, mergeRecords } from "@/lib/ingestion/merge-policy";
import {
  scoreClubCandidate,
  scoreMatchCandidate,
  scorePlayerCandidate,
} from "@/lib/ingestion/candidate-matcher";
import { resolveEntity, type EntityResolverDeps } from "@/lib/ingestion/entity-resolver";
import { validateCanonical, mapMatchStatusToDb } from "@/lib/ingestion/validation";
import { shouldWriteProvenance } from "@/lib/ingestion/provenance";
import { decideUpsert } from "@/lib/ingestion/persistence/upsert-helpers";
import {
  canRunWorkload,
  topologicalLayers,
} from "@/lib/ingestion/dependency-graph";
import { createStorageGuard } from "@/lib/ingestion/storage-guard";
import { validateMediaLicense, validateMediaMetadata } from "@/lib/ingestion/media";
import { createIngestionEngine } from "@/lib/ingestion/ingestion-engine";
import { DEFAULT_STORAGE_BUDGET_BYTES } from "@/lib/db/storage-budget";
import {
  assertSynthIdNamespace,
  loadSyntheticDataset,
} from "./fixtures/phase5-synthetic/load";

describe("phase5 synthetic fixture", () => {
  it("uses synth: external id namespace", () => {
    const data = loadSyntheticDataset();
    expect(data.players.every((p) => assertSynthIdNamespace(p.externalId))).toBe(true);
    expect(data.matches[0]?.externalId.startsWith("synth:")).toBe(true);
  });
});

describe("normalizers shared", () => {
  it("normalizes alias keys and seasons", () => {
    expect(normalizeAliasKey("São Paulo F.C.")).toContain("sao paulo");
    expect(parseSeasonLabel("2023/24")).toEqual({
      startYear: 2023,
      endYear: 2024,
      label: "2023/24",
    });
  });

  it("maps match statuses and builds event keys", () => {
    expect(normalizeMatchStatus("NS")).toBe("scheduled");
    expect(mapMatchStatusToDb("halftime")).toBe("live");
    const k1 = buildEventKey({
      provider: "api_football",
      stableId: "e1",
      eventType: "goal",
      minute: 23,
    });
    const k2 = buildEventKey({
      provider: "api_football",
      stableId: "e1",
      eventType: "goal",
      minute: 99,
    });
    expect(k1).toBe("api_football:e1");
    expect(k1).toBe(k2);
    const derived = buildEventKey({
      provider: "api_football",
      eventType: "yellow_card",
      minute: 23,
      playerId: "p1",
    });
    expect(derived.startsWith("api_football:h:")).toBe(true);
  });
});

describe("content hash", () => {
  it("is deterministic and ignores volatile keys", () => {
    const a = deterministicHash({ name: "A", observedAt: "2020-01-01T00:00:00.000Z", n: 1 });
    const b = deterministicHash({ n: 1, name: "A", observedAt: "2099-01-01T00:00:00.000Z" });
    expect(a).toBe(b);
    const c = deterministicHash({ name: "B", n: 1 });
    expect(c).not.toBe(a);
  });
});

describe("merge policy", () => {
  it("never overwrites known values with null", () => {
    const r = mergeField({
      field: "homeScoreFt",
      entityKind: "match",
      incoming: null,
      existing: 2,
      incomingProvider: "api_football",
      existingProvider: "api_football",
      sourcePriorityRankIncoming: 0,
      sourcePriorityRankExisting: 0,
    });
    expect(r.action).toBe("keep_existing");
    expect(r.value).toBe(2);
  });

  it("rejects stale score updates", () => {
    const merged = mergeRecords(
      { homeScoreFt: 2, awayScoreFt: 1 },
      { homeScoreFt: 1, awayScoreFt: 1 },
      {
        entityKind: "match",
        incomingProvider: "api_football",
        existingProvider: "api_football",
        existingObservedAt: "2024-03-11T21:40:00.000Z",
        incomingObservedAt: "2024-03-11T20:00:00.000Z",
      },
    );
    expect(merged.merged.homeScoreFt).toBe(2);
  });

  it("allows verified corrections including score changes", () => {
    const r = mergeField({
      field: "homeScoreFt",
      entityKind: "match",
      incoming: 2,
      existing: 3,
      incomingProvider: "api_football",
      existingProvider: "api_football",
      incomingObservedAt: "2024-03-12T10:00:00.000Z",
      existingObservedAt: "2024-03-11T21:40:00.000Z",
      sourcePriorityRankIncoming: 0,
      sourcePriorityRankExisting: 0,
      verifiedCorrection: true,
    });
    expect(r.action).toBe("take_incoming");
    expect(r.value).toBe(2);
  });
});

describe("player and club matching", () => {
  it("never matches players by name alone", () => {
    const score = scorePlayerCandidate(
      { fullName: "Alex Smith" },
      { fullName: "Alex Smith", canonicalId: "x" },
    );
    expect(score).toBeLessThan(0.9);
  });

  it("separates same-name players with different DOB", () => {
    const a = scorePlayerCandidate(
      { fullName: "Alex Smith", dateOfBirth: "1995-04-12" },
      { fullName: "Alex Smith", dateOfBirth: "1995-04-12", canonicalId: "a" },
    );
    const b = scorePlayerCandidate(
      { fullName: "Alex Smith", dateOfBirth: "1995-04-12" },
      { fullName: "Alex Smith", dateOfBirth: "2001-11-03", canonicalId: "b" },
    );
    expect(a).toBeGreaterThan(b);
  });

  it("does not merge club and similarly named women's team by name alone", () => {
    const score = scoreClubCandidate(
      { name: "Arsenal FC", teamKind: "club", countryIso2: "GB" },
      { name: "Arsenal Women", teamKind: "club", countryIso2: "GB", canonicalId: "w" },
    );
    expect(score).toBeLessThan(0.95);
  });
});

describe("match identity", () => {
  it("scores rescheduled fixtures in kickoff window", () => {
    const score = scoreMatchCandidate(
      {
        competitionSeasonId: "s1",
        homeTeamId: "h",
        awayTeamId: "a",
        kickoffAt: "2024-03-10T16:30:00.000Z",
        windowMinutes: 36 * 60,
      },
      {
        canonicalId: "m1",
        competitionSeasonId: "s1",
        homeTeamId: "h",
        awayTeamId: "a",
        kickoffAt: "2024-03-11T19:45:00.000Z",
      },
    );
    expect(score).toBeGreaterThan(0.8);
  });
});

describe("entity resolver", () => {
  it("returns exact external id matches", async () => {
    const deps: EntityResolverDeps = {
      findByExternalId: async () => "canon-1",
      listExternalIds: async () => [],
      findCandidates: async () => [],
    };
    const r = await resolveEntity(deps, {
      entityKind: "player",
      providerCode: "api_football",
      externalId: "synth:player:smith-a",
      record: { fullName: "Alex Smith" },
    });
    expect(r.outcome).toBe("exact_external_id");
    expect(r.canonicalId).toBe("canon-1");
  });

  it("routes name-only players to insufficient/ambiguous path", async () => {
    const deps: EntityResolverDeps = {
      findByExternalId: async () => null,
      listExternalIds: async () => [],
      findCandidates: async () => [
        { canonicalId: "a", score: 0.4 },
        { canonicalId: "b", score: 0.4 },
      ],
    };
    const r = await resolveEntity(deps, {
      entityKind: "player",
      providerCode: "api_football",
      record: { fullName: "Alex Smith" },
    });
    expect(["insufficient", "ambiguous", "new_entity"]).toContain(r.outcome);
    expect(r.outcome).not.toBe("strong_identity");
  });
});

describe("validation and provenance", () => {
  it("flags invalid home=away matches", () => {
    const r = validateCanonical("match", {
      homeTeamId: "11111111-1111-1111-1111-111111111111",
      awayTeamId: "11111111-1111-1111-1111-111111111111",
      status: "scheduled",
    });
    expect(r.status).toBe("invalid");
  });

  it("skips identical provenance hashes", () => {
    expect(
      shouldWriteProvenance({ previousHash: "abc", nextHash: "abc" }),
    ).toBe(false);
    expect(
      shouldWriteProvenance({ previousHash: "abc", nextHash: "def" }),
    ).toBe(true);
  });
});

describe("upsert decision", () => {
  it("skips unchanged content", () => {
    const incoming = { name: "Arsenal", teamKind: "club" };
    const hash = deterministicHash(incoming, {
      excludeKeys: new Set(["observedAt", "fetchedAt", "ingestedAt"]),
    });
    const d = decideUpsert({
      existing: { ...incoming, contentHash: hash },
      incoming,
      entityKind: "club",
      incomingProvider: "api_football",
    });
    expect(d.action).toBe("unchanged");
  });
});

describe("dependency graph and storage", () => {
  it("orders layers without cycles", () => {
    const layers = topologicalLayers();
    expect(layers[0]?.includes("country_discovery")).toBe(true);
    expect(canRunWorkload("fixture_sync", new Set(["season_discovery", "team_sync"]))).toBe(
      true,
    );
  });

  it("restricts nonessential work near storage ceiling", async () => {
    const guard = createStorageGuard({
      budgetBytes: DEFAULT_STORAGE_BUDGET_BYTES,
      measure: async () => Math.floor(DEFAULT_STORAGE_BUDGET_BYTES * 0.92),
      refreshIntervalMs: 1,
    });
    const decision = await guard.evaluate({ essential: false });
    expect(decision.allowed).toBe(false);
  });
});

describe("media license", () => {
  it("validates redistributable licenses", () => {
    expect(validateMediaLicense("CC-BY-SA").ok).toBe(true);
    expect(validateMediaLicense("all-rights-reserved").ok).toBe(false);
    const bad = validateMediaMetadata({
      sourceUrl: "https://example.com/x.png",
      sourceProvider: "wikimedia_commons",
      license: "all-rights-reserved",
      mimeType: "image/png",
    });
    expect(bad.valid).toBe(false);
  });
});

describe("production store guard", () => {
  it("rejects memory store in production mode", () => {
    expect(() =>
      createIngestionEngine({
        mode: "production",
        store: createMemoryStore(),
        resolverDeps: {
          findByExternalId: async () => null,
          listExternalIds: async () => [],
          findCandidates: async () => [],
        },
      }),
    ).toThrow(/SqlStore|durable/i);
  });
});
