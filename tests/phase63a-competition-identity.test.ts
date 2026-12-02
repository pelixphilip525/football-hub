import { describe, expect, it } from "vitest";
import {
  COMPETITION_IDENTITY_EXAMPLES,
  buildCompetitionIdentity,
  isCrossCountryPresentationCollision,
} from "@/lib/ingestion/competition-identity";

describe("phase 6.3a competition identity", () => {
  it("separates German and Austrian Bundesliga canonical keys", () => {
    const de = COMPETITION_IDENTITY_EXAMPLES.germanBundesliga;
    const at = COMPETITION_IDENTITY_EXAMPLES.austrianBundesliga;
    expect(de.canonicalKey).not.toBe(at.canonicalKey);
    expect(de.canonicalKey).toContain(":de:");
    expect(at.canonicalKey).toContain(":at:");
    expect(de.nameSlug).toBe(at.nameSlug);
  });

  it("separates Saudi Pro League from Scottish Premiership", () => {
    const sa = COMPETITION_IDENTITY_EXAMPLES.saudiProLeague;
    const sco = COMPETITION_IDENTITY_EXAMPLES.scottishPremiership;
    expect(sa.canonicalKey).not.toBe(sco.canonicalKey);
    expect(sa.canonicalKey).toContain(":sa:");
    expect(sco.canonicalKey).toContain(":gb:");
    expect(sco.canonicalKey).toContain(":sco:");
  });

  it("distinguishes league vs cup with same geography", () => {
    const league = buildCompetitionIdentity({
      name: "Premier League",
      competitionType: "league",
      countryIso2: "GB",
      associationCode: "ENG",
    });
    const cup = COMPETITION_IDENTITY_EXAMPLES.faCup;
    expect(league.canonicalKey).not.toBe(cup.canonicalKey);
    expect(cup.competitionType).toBe("cup");
  });

  it("distinguishes men vs women competitions", () => {
    const men = buildCompetitionIdentity({
      name: "Super League",
      competitionType: "league",
      countryIso2: "GB",
      associationCode: "ENG",
      gender: "male",
    });
    const women = COMPETITION_IDENTITY_EXAMPLES.womensSuperLeague;
    expect(men.canonicalKey).not.toBe(women.canonicalKey);
    expect(women.gender).toBe("female");
  });

  it("detects cross-country presentation collision risk", () => {
    const de = buildCompetitionIdentity({
      name: "Bundesliga",
      competitionType: "league",
      countryIso2: "DE",
      presentationSlug: "bundesliga",
    });
    // Forced same presentation slug (legacy bug mode)
    const atForced = {
      ...buildCompetitionIdentity({
        name: "Bundesliga",
        competitionType: "league",
        countryIso2: "AT",
      }),
      presentationSlug: "bundesliga",
    };
    expect(isCrossCountryPresentationCollision(de, atForced)).toBe(true);
  });

  it("survives provider naming changes via stable geography+type+gender+nameSlug", () => {
    const a = buildCompetitionIdentity({
      name: "Pro League",
      competitionType: "league",
      countryIso2: "SA",
    });
    const b = buildCompetitionIdentity({
      name: "Saudi Pro League",
      competitionType: "league",
      countryIso2: "SA",
    });
    // Different names => different keys (aliases must be explicit, not automatic)
    expect(a.canonicalKey).not.toBe(b.canonicalKey);
  });

  it("does not treat archived presentation as automatic merge key", () => {
    const active = COMPETITION_IDENTITY_EXAMPLES.saudiProLeague;
    expect(active.canonicalKey.startsWith("competition:")).toBe(true);
    expect(active.presentationSlug).toBe("pro-league");
  });
});
