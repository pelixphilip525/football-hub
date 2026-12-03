import { describe, expect, it } from "vitest";
import { assertRestoreTargetGate } from "@/lib/ingestion/restore-target";
import { assertPhase64d1fApproval } from "../scripts/phase64d1f/approvals";
import { decideClubIdentity } from "../scripts/phase64d1f/identity";

describe("phase 6.4d.1-f identity", () => {
  it("rejects a Phase 6.4D.1 token", () => {
    const prev = process.env.OWNER_PHASE64D1F_API_APPROVAL_TOKEN;
    process.env.OWNER_PHASE64D1F_API_APPROVAL_TOKEN = "OWNER_PHASE64D1_API_OK";
    expect(() => assertPhase64d1fApproval("api")).toThrow(/Fail-closed/);
    if (prev === undefined) delete process.env.OWNER_PHASE64D1F_API_APPROVAL_TOKEN;
    else process.env.OWNER_PHASE64D1F_API_APPROVAL_TOKEN = prev;
  });

  it("rejects name-only identity", () => {
    const decision = decideClubIdentity({
      fdName: "Celtic FC",
      fdId: "732",
      expectedIso2: "SCT",
      candidates: [{ id: "club-1", name: "Celtic FC", iso2: "GB", competitionSlugs: [] }],
      fdIdOwnerId: null,
      openFootballCountry: null,
      domesticExternalId: null,
    });
    expect(decision.decision).toBe("defer");
    expect(decision.reason).toBe("name_only");
  });

  it("rejects a country mismatch", () => {
    const decision = decideClubIdentity({
      fdName: "Girona FC",
      fdId: "298",
      expectedIso2: "ES",
      candidates: [{ id: "club-1", name: "Girona FC", iso2: "BE", competitionSlugs: ["jupiler-pro-league"] }],
      fdIdOwnerId: null,
      openFootballCountry: "ESP",
      domesticExternalId: "club:be:girona fc",
    });
    expect(decision.reason).toBe("country_mismatch");
  });

  it("accepts Girona from Spain, La Liga, and the OpenFootball country tag", () => {
    const decision = decideClubIdentity({
      fdName: "Girona FC",
      fdId: "298",
      expectedIso2: "ES",
      candidates: [{ id: "club-1", name: "Girona FC", iso2: "ES", competitionSlugs: ["primera-division"] }],
      fdIdOwnerId: null,
      openFootballCountry: "ESP",
      domesticExternalId: "club:es:girona fc",
    });
    expect(decision).toMatchObject({ decision: "attach", clubId: "club-1" });
  });

  it("accepts Celtic only with the Scottish Premiership and an SCO tag", () => {
    const accepted = decideClubIdentity({
      fdName: "Celtic FC",
      fdId: "732",
      expectedIso2: "SCT",
      candidates: [{ id: "celtic", name: "Celtic FC", iso2: "GB", competitionSlugs: ["premiership"] }],
      fdIdOwnerId: null,
      openFootballCountry: "SCO",
      domesticExternalId: "club:gb:celtic fc",
    });
    const english = decideClubIdentity({
      fdName: "Celtic FC",
      fdId: "732",
      expectedIso2: "SCT",
      candidates: [{ id: "celtic", name: "Celtic FC", iso2: "GB", competitionSlugs: ["premier-league"] }],
      fdIdOwnerId: null,
      openFootballCountry: "SCO",
      domesticExternalId: null,
    });
    expect(accepted.decision).toBe("attach");
    expect(english.decision).toBe("defer");
  });

  it("does not reassign a Football-Data.org id owned by another club", () => {
    const decision = decideClubIdentity({
      fdName: "Club Brugge KV",
      fdId: "851",
      expectedIso2: "BE",
      candidates: [{ id: "brugge", name: "Club Brugge KV", iso2: "BE", competitionSlugs: ["jupiler-pro-league"] }],
      fdIdOwnerId: "someone-else",
      openFootballCountry: "BEL",
      domesticExternalId: null,
    });
    expect(decision.reason).toBe("mapping_owned_by_another_club");
  });

  it("allows the new restore database name", () => {
    expect(
      assertRestoreTargetGate({
        RESTORE_DATABASE_DIRECT_URL: "postgresql://u:p@ep-restore.example.com/neondb",
        DATABASE_DIRECT_URL: "postgresql://u:p@ep-primary.example.com/neondb",
        TEST_DATABASE_DIRECT_URL: "postgresql://u:p@ep-test.example.com/neondb",
        RESTORE_NEON_BRANCH_NAME: "phase53-restore-verify",
        RESTORE_DATABASE_NAME: "football_hub_phase64d1_uefa_restore",
      }).ok,
    ).toBe(true);
  });
});
