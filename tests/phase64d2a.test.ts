import { describe, expect, it } from "vitest";
import { assertRestoreTargetGate } from "@/lib/ingestion/restore-target";
import { identityEvidenceHash } from "../src/lib/ingestion/identity-provenance";
import { assertPhase64d2aApproval } from "../scripts/phase64d2a/approvals";
import { decideNationalTeamIdentity, tournamentEdition } from "../src/lib/football/national-team-identity";
import { deriveGroupTable, knockoutBracket, nationalTeamCard, normalizeTournamentFixture } from "../src/lib/football/international-read-models";

describe("phase 6.4d.2a preparation", () => {
  it("rejects a Phase 6.4D.1-F token", () => {
    const prev = process.env.OWNER_PHASE64D2A_API_APPROVAL_TOKEN;
    process.env.OWNER_PHASE64D2A_API_APPROVAL_TOKEN = "OWNER_PHASE64D1F_API_OK";
    expect(() => assertPhase64d2aApproval("api")).toThrow(/Fail-closed/);
    if (prev === undefined) delete process.env.OWNER_PHASE64D2A_API_APPROVAL_TOKEN;
    else process.env.OWNER_PHASE64D2A_API_APPROVAL_TOKEN = prev;
  });

  it("accepts the new restore database name", () => {
    const gate = assertRestoreTargetGate({
      ...process.env,
      RESTORE_DATABASE_NAME: "football_hub_phase64d1f_finalized_restore",
    });
    if (!process.env.RESTORE_DATABASE_DIRECT_URL) {
      expect(gate.ok).toBe(false);
      return;
    }
    expect(gate.ok).toBe(true);
  });

  it("rejects name-only and club collisions", () => {
    expect(decideNationalTeamIdentity({
      name: "England", fifaCode: null, associationName: null, externalId: null,
      externalOwnerId: null, candidates: [], successorEvidence: false,
    }).reason).toBe("name_only");
    expect(decideNationalTeamIdentity({
      name: "England", fifaCode: null, associationName: null, externalId: null,
      externalOwnerId: null, candidates: [{ id: "c", teamKind: "club", name: "England", fifaCode: null, associationName: null }],
      successorEvidence: false,
    }).reason).toBe("name_only");
    expect(decideNationalTeamIdentity({
      name: "United Kingdom", fifaCode: "GBR", associationName: "United Kingdom", externalId: "x",
      externalOwnerId: null, candidates: [], successorEvidence: false,
    }).reason).toBe("not_a_single_association");
  });

  it("keeps England and Scotland distinct and ready only with association evidence", () => {
    const england = decideNationalTeamIdentity({
      name: "England", fifaCode: "ENG", associationName: "The Football Association",
      externalId: null, externalOwnerId: null, candidates: [], successorEvidence: false,
    });
    const scotland = decideNationalTeamIdentity({
      name: "Scotland", fifaCode: "SCO", associationName: "Scottish Football Association",
      externalId: null, externalOwnerId: null, candidates: [], successorEvidence: false,
    });
    expect(england).toMatchObject({ decision: "ready", associationCode: "ENG" });
    expect(scotland.associationCode).toBe("SCO");
    expect(england.associationCode).not.toBe(scotland.associationCode);
  });

  it("defers historical associations without successor evidence", () => {
    const decision = decideNationalTeamIdentity({
      name: "West Germany", fifaCode: "FRG", associationName: "DFB",
      externalId: null, externalOwnerId: null,
      candidates: [{ id: "ger", teamKind: "national", name: "Germany", fifaCode: "GER", associationName: "DFB" }],
      successorEvidence: false,
    });
    expect(decision.reason).toBe("historical_association_unresolved");
  });

  it("keeps Euro 2020 when a kickoff is in 2021", () => {
    expect(tournamentEdition({
      competitionSlug: "uefa-european-championship",
      officialEdition: "2020",
      kickoffYear: 2021,
    })).toMatchObject({ edition: "2020", playedAcrossCalendarYear: true, kickoffYearDefinesEdition: false });
  });

  it("hashes identical evidence stably and changes when evidence changes", () => {
    const left = identityEvidenceHash({ club: "Celtic FC", fdId: "732" });
    expect(identityEvidenceHash({ club: "Celtic FC", fdId: "732" })).toBe(left);
    expect(identityEvidenceHash({ club: "Celtic FC", fdId: "732", note: "replay" })).not.toBe(left);
  });

  it("normalizes scores without treating a missing result as 0-0", () => {
    const missing = normalizeTournamentFixture({
      id: "m", edition: "2018", stage: "group", group: "A", roundName: "Group A",
      homeTeamId: "a", awayTeamId: "b", kickoffAt: "2018-06-14", kickoffPrecision: "date",
      homeScoreFt: null, awayScoreFt: null, homeScoreEt: null, awayScoreEt: null,
      homeScorePen: null, awayScorePen: null, neutral: true,
    });
    expect(missing.ok).toBe(true);
    expect(missing.fixture?.homeScoreFt).toBeNull();
  });

  it("derives group points from regulation time and does not rank ties officially", () => {
    const table = deriveGroupTable([
      fixture("1", "A", 2, 0),
      fixture("2", "A", 1, 1),
    ], "A");
    expect(table.official).toBe(false);
    expect(table.tiebreak).toBe("not_applied");
    expect(table.rows.find((row) => row.teamId === "home-1")?.points).toBe(3);
    expect(table.rows.find((row) => row.teamId === "away-2")?.points).toBe(1);
  });

  it("does not infer knockout progression", () => {
    const bracket = knockoutBracket([
      { ...base, id: "f", stage: "final", group: null },
      { ...base, id: "s", stage: "semifinal", group: null },
    ]);
    expect(bracket.progression).toBe("not_inferred");
    expect(bracket.slots.every((slot) => slot.advancesTo === null)).toBe(true);
    expect(bracket.slots[0]?.stage).toBe("semifinal");
  });

  it("leaves squads, trophies and rankings uncollected", () => {
    const card = nationalTeamCard({ id: "eng", displayName: "England", fifaCode: "ENG", associationName: "The FA" });
    expect(card.squad.availability).toBe("not_collected");
    expect(card.trophies.availability).toBe("not_collected");
    expect(card.ranking.availability).toBe("not_collected");
  });
});

const base = {
  edition: "2018",
  stage: "group",
  group: "A",
  roundName: "Group A",
  homeTeamId: "home",
  awayTeamId: "away",
  kickoffAt: "2018-06-14T18:00:00.000Z",
  kickoffPrecision: "exact" as const,
  homeScoreFt: 1,
  awayScoreFt: 0,
  homeScoreEt: null,
  awayScoreEt: null,
  homeScorePen: null,
  awayScorePen: null,
  neutral: true,
};

function fixture(id: string, group: string, home: number, away: number) {
  return {
    ...base,
    id,
    group,
    homeTeamId: `home-${id}`,
    awayTeamId: `away-${id}`,
    homeScoreFt: home,
    awayScoreFt: away,
  };
}
