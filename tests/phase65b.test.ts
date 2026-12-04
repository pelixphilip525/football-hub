import { describe, expect, it } from "vitest";
import { playerPhotographKey } from "../src/lib/media/keys";
import { playerPhotographDto } from "../src/lib/media/read-models";
import { decideReuseLicense } from "../src/lib/media/policy";
import {
  classifyPlayerPhotograph,
  decidePlayerIdentity,
  planPlayerMapping,
  reconcilePlayerUpload,
  type PlayerCanonical,
  type PlayerCandidate,
  type PlayerTypePolicy,
} from "../src/lib/media/player-resolution";
import { assertApprovedImageUrl } from "../src/lib/media/security";
import { assertPhase65bApprovals } from "../scripts/phase65b/approvals";

const POLICY: PlayerTypePolicy = {
  humanClasses: ["human"],
  footballOccupations: ["association football player"],
};

function player(overrides: Partial<PlayerCanonical> = {}): PlayerCanonical {
  return {
    entityId: "11111111-1111-4111-8111-111111111111",
    name: "Mohamed Salah",
    aliases: [],
    dateOfBirth: "1992-06-15",
    nationalityCodes: ["EG"],
    birthplace: "Basyoun",
    clubHistory: [{ clubName: "Liverpool", startDate: "2017-07-01" }],
    existingWikidataId: null,
    providerIds: [],
    ...overrides,
  };
}

function candidate(overrides: Partial<PlayerCandidate> = {}): PlayerCandidate {
  return {
    qid: "Q187965",
    classes: ["human"],
    occupations: ["association football player"],
    dateOfBirth: "1992-06-15",
    birthPrecision: "day",
    nationalityCodes: ["EG"],
    birthplace: "Basyoun",
    teams: ["Liverpool FC"],
    names: ["Mohamed Salah"],
    imageTitle: "Mohamed Salah 2018.jpg",
    providerValues: [],
    evidenceUrls: ["https://www.wikidata.org/wiki/Q187965"],
    revision: "1",
    ...overrides,
  };
}

describe("phase 6.5B player photographs", () => {
  it("rejects a Phase 6.5A.1 token", () => {
    const key = "OWNER_PHASE65B_MEDIA_APPROVAL_TOKEN";
    const previous = process.env[key];
    process.env[key] = "OWNER_PHASE65A1_MEDIA_OK";
    expect(() => assertPhase65bApprovals()).toThrow(/previous phase token/);
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  });

  it("accepts an exact provider identifier and rejects name-only evidence", () => {
    const exact = decidePlayerIdentity({
      canonical: player({ providerIds: [{ provider: "api_football", externalId: "306", propertyId: "P10000" }] }),
      candidates: [candidate({ providerValues: [{ propertyId: "P10000", value: "306" }] })],
      policy: POLICY,
    });
    expect(exact.status).toBe("verified_exact");
    const nameOnly = decidePlayerIdentity({
      canonical: player({ dateOfBirth: null, nationalityCodes: [], birthplace: null, clubHistory: [] }),
      candidates: [candidate({ dateOfBirth: null, birthPrecision: "unknown", nationalityCodes: [], birthplace: null, teams: [] })],
      policy: POLICY,
    });
    expect(nameOnly.status).toBe("insufficient_evidence");
  });

  it("separates same-name players and requires an exact birth date", () => {
    const sameName = decidePlayerIdentity({
      canonical: player(),
      candidates: [
        candidate(),
        candidate({ qid: "Q2", dateOfBirth: "1998-01-01", names: ["Mohamed Salah"], nationalityCodes: ["EG"] }),
      ],
      policy: POLICY,
    });
    expect(sameName.status).toBe("verified_composite");
    const yearOnly = decidePlayerIdentity({
      canonical: player(),
      candidates: [candidate({ dateOfBirth: "1992", birthPrecision: "year" })],
      policy: POLICY,
    });
    expect(yearOnly.status).toBe("insufficient_evidence");
    const conflict = decidePlayerIdentity({
      canonical: player(),
      candidates: [candidate({ dateOfBirth: "1990-01-01" })],
      policy: POLICY,
    });
    expect(conflict.status).toBe("conflicting");
  });

  it("allows multiple nationalities and dated club history without treating a missing nationality as a conflict", () => {
    const dual = decidePlayerIdentity({
      canonical: player({ nationalityCodes: ["BR", "IT"], birthplace: null }),
      candidates: [candidate({ nationalityCodes: ["IT"], birthplace: null, teams: ["Liverpool FC"] })],
      policy: POLICY,
    });
    expect(dual.status).toBe("verified_composite");
    expect(dual.contradictory).not.toContain("nationality");
    const clubOnly = decidePlayerIdentity({
      canonical: player({ dateOfBirth: null, nationalityCodes: [], birthplace: null }),
      candidates: [candidate({ dateOfBirth: null, birthPrecision: "unknown", nationalityCodes: [], birthplace: null })],
      policy: POLICY,
    });
    expect(clubOnly.status).toBe("insufficient_evidence");
  });

  it("rejects duplicate mappings, ambiguous candidates, the wrong subject, and a restricted license", () => {
    const decision = decidePlayerIdentity({ canonical: player(), candidates: [candidate()], policy: POLICY });
    expect(planPlayerMapping({
      decision,
      existing: [{ providerCode: "wikidata", entityKind: "player", externalId: "Q187965", canonicalEntityId: player().entityId }],
    }).action).toBe("replay");
    expect(planPlayerMapping({
      decision,
      existing: [{ providerCode: "wikidata", entityKind: "player", externalId: "Q187965", canonicalEntityId: "22222222-2222-4222-8222-222222222222" }],
    }).action).toBe("reject");
    const ambiguous = decidePlayerIdentity({
      canonical: player(),
      candidates: [candidate({ qid: "Q1" }), candidate({ qid: "Q2" })],
      policy: POLICY,
    });
    expect(ambiguous.status).toBe("ambiguous");
    const differentPerson = decidePlayerIdentity({
      canonical: player(),
      candidates: [candidate(), candidate({ qid: "Q9", names: ["Alex Iwobi"], nationalityCodes: ["NG"], birthplace: "Lagos", teams: [] })],
      policy: POLICY,
    });
    expect(differentPerson.status).toBe("verified_composite");
    expect(differentPerson.proposedQid).toBe("Q187965");
    expect(classifyPlayerPhotograph({ title: "Mohamed Salah 2018.jpg", description: "Mohamed Salah", playerName: "Mohamed Salah" })).toBe("individual_portrait");
    expect(classifyPlayerPhotograph({ title: "Liverpool squad 2019.jpg", description: "team photo", playerName: "Mohamed Salah" })).toBe("not_an_individual_portrait");
    expect(decideReuseLicense({ shortName: "CC BY-NC 4.0", licenseUrl: "https://creativecommons.org/licenses/by-nc/4.0/", author: "Holder" }).accepted).toBe(false);
    expect(assertApprovedImageUrl("https://upload.wikimedia.org/wikipedia/commons/a.jpg").hostname).toBe("upload.wikimedia.org");
    expect(playerPhotographKey({ entityId: player().entityId, contentHash: "a".repeat(64) })).toBe(`players/${player().entityId}/portrait/${"a".repeat(64)}.webp`);
    const failedAfterUpload = reconcilePlayerUpload({
      uploaded: true,
      persisted: false,
      key: "players/example/portrait/hash.webp",
      hash: "a".repeat(64),
    });
    expect(failedAfterUpload).toEqual({ status: "unassociated", deleteObject: false, key: "players/example/portrait/hash.webp", hash: "a".repeat(64) });
    const hidden = playerPhotographDto({
      assetId: null,
      entityId: player().entityId,
      publicUrl: "https://media.example/other.webp",
      width: null,
      height: null,
      mimeType: null,
      attribution: "Someone else",
      license: null,
      licenseUrl: null,
      sourceFilePage: null,
      verifiedAt: null,
      objectVerified: false,
      trademarkNotice: null,
      initials: "MS",
    });
    expect(hidden.availability).toBe("not_collected");
    expect(hidden.publicUrl).toBeNull();
    expect(hidden.placeholder.usesAnotherEntityAsset).toBe(false);
    expect(hidden.usesAnotherPlayer).toBe(false);
  });
});
