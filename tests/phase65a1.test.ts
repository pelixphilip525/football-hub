import { describe, expect, it } from "vitest";
import { decideReuseLicense } from "../src/lib/media/policy";
import {
  classifyBrandingImage,
  decideIdentity,
  namesCompatible,
  planWikidataMapping,
  type CanonicalIdentity,
  type TypePolicy,
  type WikidataCandidate,
} from "../src/lib/media/resolution";
import { assertPhase65a1Approvals } from "../scripts/phase65a1/approvals";

const POLICY: TypePolicy = {
  clubClasses: ["association football club"],
  rejectedClubClasses: ["women's association football club", "reserve team", "youth association football team"],
  menNationalClasses: ["men's national association football team"],
  competitionClasses: ["association football league"],
  federationClasses: ["football federation"],
};

function club(overrides: Partial<CanonicalIdentity> = {}): CanonicalIdentity {
  return {
    entityId: "11111111-1111-4111-8111-111111111111",
    entityKind: "club",
    slug: "manchester-united",
    name: "Manchester United",
    countryCode: "GB",
    city: "Manchester",
    foundedYear: 1878,
    websiteHost: "manutd.com",
    stadiumName: "Old Trafford",
    organizerName: null,
    competitionType: null,
    confederationCode: null,
    gender: "men",
    level: "senior",
    archived: false,
    existingWikidataId: null,
    providerIds: [],
    ...overrides,
  };
}

function item(overrides: Partial<WikidataCandidate> = {}): WikidataCandidate {
  return {
    qid: "Q18656",
    classes: ["association football club"],
    countryCode: "GB",
    city: "Manchester",
    foundedYear: 1878,
    websiteHost: "manutd.com",
    stadiumName: "Old Trafford",
    organizerName: null,
    competitionType: null,
    confederationCode: null,
    gender: "men",
    level: "senior",
    defunct: false,
    names: ["Manchester United"],
    logoTitle: "Manchester United FC crest.svg",
    flagTitle: null,
    providerValues: [],
    evidenceUrls: ["https://www.wikidata.org/wiki/Q18656"],
    revision: "123",
    ...overrides,
  };
}

describe("phase 6.5A.1 identity resolution", () => {
  it("rejects a Phase 6.5A token for the new operations", () => {
    const key = "OWNER_PHASE65A1_MEDIA_APPROVAL_TOKEN";
    const previous = process.env[key];
    process.env[key] = "OWNER_PHASE65A_MEDIA_OK";
    expect(() => assertPhase65a1Approvals()).toThrow(/previous phase token/);
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  });

  it("accepts an existing QID and a verified provider identifier", () => {
    const byQid = decideIdentity({
      canonical: club({ existingWikidataId: "Q18656" }),
      candidates: [item()],
      policy: POLICY,
    });
    expect(byQid.status).toBe("verified_exact");
    expect(byQid.method).toBe("existing_qid");
    const byProvider = decideIdentity({
      canonical: club({ providerIds: [{ provider: "football_data", externalId: "66", propertyId: "P9999" }] }),
      candidates: [item({ providerValues: [{ propertyId: "P9999", value: "66" }] })],
      policy: POLICY,
    });
    expect(byProvider.status).toBe("verified_exact");
    expect(byProvider.method).toBe("provider_identifier");
  });

  it("accepts an official website only with an independent attribute", () => {
    const accepted = decideIdentity({
      canonical: club({ foundedYear: null, city: null, stadiumName: null }),
      candidates: [item({ foundedYear: null, city: null, stadiumName: null, countryCode: "GB" })],
      policy: POLICY,
    });
    expect(accepted.status).toBe("verified_composite");
    expect(accepted.method).toBe("official_website");
    const websiteOnly = decideIdentity({
      canonical: club({ countryCode: null, foundedYear: null, city: null, stadiumName: null }),
      candidates: [item({ countryCode: null, foundedYear: null, city: null, stadiumName: null })],
      policy: POLICY,
    });
    expect(websiteOnly.status).toBe("insufficient_evidence");
  });

  it("does not treat a shared name, city, or stadium as identity", () => {
    expect(namesCompatible("Manchester United", "Manchester City")).toBe(false);
    const sameName = decideIdentity({
      canonical: club({ countryCode: "GB", city: null, stadiumName: null, foundedYear: null, websiteHost: null }),
      candidates: [item({ qid: "Q1", countryCode: "GB", city: null, stadiumName: null, foundedYear: null, websiteHost: null })],
      policy: POLICY,
    });
    expect(sameName.status).toBe("insufficient_evidence");
    const sharedStadium = decideIdentity({
      canonical: club({ websiteHost: null, foundedYear: null }),
      candidates: [
        item({ qid: "Q1", websiteHost: null, foundedYear: null, names: ["Manchester United"] }),
        item({ qid: "Q2", names: ["Manchester City"], websiteHost: null, foundedYear: null, stadiumName: "Old Trafford" }),
      ],
      policy: POLICY,
    });
    expect(sharedStadium.status).toBe("ambiguous");
    expect(sharedStadium.reviewScore).toBeNull();
  });

  it("separates women's, reserve, and conflicting founding years", () => {
    const women = decideIdentity({
      canonical: club(),
      candidates: [item({ classes: ["women's association football club"], gender: "women" })],
      policy: POLICY,
    });
    expect(women.status).toBe("insufficient_evidence");
    const years = decideIdentity({
      canonical: club(),
      candidates: [item({ foundedYear: 1899 })],
      policy: POLICY,
    });
    expect(years.status).toBe("conflicting");
    expect(years.contradictory).toContain("founded_year");
  });

  it("rejects a duplicate QID and does not replace provider mappings", () => {
    const duplicate = decideIdentity({
      canonical: club(),
      candidates: [item()],
      policy: POLICY,
      qidOwners: { Q18656: "22222222-2222-4222-8222-222222222222" },
    });
    expect(duplicate.status).toBe("conflicting");
    const decision = decideIdentity({ canonical: club(), candidates: [item()], policy: POLICY });
    expect(planWikidataMapping({
      decision,
      entityKind: "club",
      existing: [{ providerCode: "wikidata", entityKind: "club", externalId: "Q18656", canonicalEntityId: club().entityId }],
    }).action).toBe("replay");
    expect(planWikidataMapping({
      decision,
      entityKind: "club",
      existing: [{ providerCode: "wikidata", entityKind: "club", externalId: "Q9", canonicalEntityId: club().entityId }],
    }).action).toBe("reject");
    expect(planWikidataMapping({
      decision,
      entityKind: "club",
      existing: [{ providerCode: "football_data", entityKind: "club", externalId: "66", canonicalEntityId: club().entityId }],
    }).action).toBe("insert");
  });

  it("keeps German and Austrian leagues, and the active Saudi league, apart", () => {
    const austria = decideIdentity({
      canonical: club({
        entityKind: "competition",
        slug: "bundesliga",
        name: "Bundesliga",
        countryCode: "DE",
        city: null,
        foundedYear: null,
        websiteHost: null,
        stadiumName: null,
        organizerName: "German Football Association",
        competitionType: "league",
        confederationCode: "UEFA",
      }),
      candidates: [item({
        classes: ["association football league"],
        countryCode: "AT",
        names: ["Austrian Football Bundesliga"],
        websiteHost: null,
        city: null,
        stadiumName: null,
        foundedYear: null,
        organizerName: "Austrian Football Association",
        competitionType: "league",
        confederationCode: "UEFA",
      })],
      policy: POLICY,
    });
    expect(austria.status).toBe("conflicting");
    const archived = decideIdentity({
      canonical: club({
        entityKind: "competition",
        slug: "pro-league",
        name: "Saudi Pro League",
        countryCode: "SA",
        archived: false,
        city: null,
        foundedYear: null,
        websiteHost: "spl.com.sa",
        stadiumName: null,
        organizerName: "Saudi Arabian Football Federation",
        competitionType: "league",
      }),
      candidates: [item({
        classes: ["association football league"],
        countryCode: "SA",
        defunct: true,
        names: ["Saudi Pro League"],
        websiteHost: "spl.com.sa",
        organizerName: "Saudi Arabian Football Federation",
        competitionType: "league",
        city: null,
        stadiumName: null,
        foundedYear: null,
      })],
      policy: POLICY,
    });
    expect(archived.status).toBe("conflicting");
    expect(archived.contradictory).toContain("archived_state");
  });

  it("does not classify a flag as a logo and still rejects a restricted license", () => {
    expect(classifyBrandingImage({ logoTitle: "Flag of Mexico.svg", flagTitle: "Flag of Mexico.svg" })).toBe("country_flag_not_an_emblem");
    expect(classifyBrandingImage({ logoTitle: null, flagTitle: "Flag of Saudi Arabia.svg" })).toBe("flag_is_not_an_emblem");
    const identity = decideIdentity({ canonical: club(), candidates: [item()], policy: POLICY });
    expect(identity.status).toBe("verified_composite");
    expect(decideReuseLicense({ shortName: "CC BY-NC 4.0", licenseUrl: "https://creativecommons.org/licenses/by-nc/4.0/", author: "Holder" }).accepted).toBe(false);
  });
});
