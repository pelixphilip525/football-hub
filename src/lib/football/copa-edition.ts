/**
 * Edition classification for Copa América text files.
 * Expected counts are validation targets. A short file is not completed by invention.
 */
import type { ParsedFixture } from "./openfootball-text";
import type { summarizeFixtures } from "./tournament-parse-summary";

export type CopaClassification = "verified_complete" | "verified_partial" | "blocked";

type Summary = ReturnType<typeof summarizeFixtures>;

export function classifyCopaEdition(input: {
  expectedFixtures: number;
  expectedParticipants: number;
  expectedGroup: number;
  expectedKnockout: number;
  summary: Summary;
  unresolvedIdentities: string[];
  parseErrors: number;
  licensePermitsUse: boolean;
}): { classification: CopaClassification; structureOk: boolean } {
  const summary = input.summary;
  const structureOk = input.licensePermitsUse
    && input.parseErrors === 0
    && input.unresolvedIdentities.length === 0
    && summary.matches === input.expectedFixtures
    && summary.participants === input.expectedParticipants
    && summary.groupMatches === input.expectedGroup
    && summary.knockoutMatches === input.expectedKnockout
    && summary.thirdPlace === 1
    && summary.final === 1
    && summary.duplicateKeys.length === 0;
  if (!structureOk) return { classification: "blocked", structureOk: false };
  if (summary.ambiguousOrDeferred > 0 || summary.unknownKickoffs > 0) {
    return { classification: "verified_partial", structureOk: true };
  }
  return { classification: "verified_complete", structureOk: true };
}

export function observeCopaRules(fixtures: ParsedFixture[]) {
  const byStage = (stage: ParsedFixture["stage"]) => fixtures.filter((fixture) => fixture.stage === stage);
  const describe = (rows: ParsedFixture[]) => ({
    matches: rows.length,
    regulationScores: rows.filter((fixture) => fixture.scores.homeFt != null && fixture.scoreStatus === "verified").length,
    directShootouts: rows.filter((fixture) => fixture.sourceNote === "direct_shootout_without_extra_time").length,
    extraTimeScores: rows.filter((fixture) => fixture.scores.homeEt != null).length,
    deferred: rows.filter((fixture) => fixture.scoreStatus !== "verified").length,
  });
  const final = byStage("final")[0] ?? null;
  return {
    group: describe(byStage("group")),
    quarterfinal: describe(byStage("quarterfinal")),
    semifinal: describe(byStage("semifinal")),
    thirdPlace: describe(byStage("third_place")),
    final: final
      ? {
          ...describe([final]),
          regulation: final.scores.homeFt != null ? `${final.scores.homeFt}-${final.scores.awayFt}` : null,
          extraTime: final.scores.homeEt != null ? `${final.scores.homeEt}-${final.scores.awayEt}` : null,
          shootout: final.scores.homePen != null ? `${final.scores.homePen}-${final.scores.awayPen}` : null,
          sourceNote: final.sourceNote,
          scoreStatus: final.scoreStatus,
        }
      : null,
    inference: "Extra time is recorded only when the source line marks it. A penalty shootout does not create an extra-time row.",
  };
}

export function productionImportAllowed(input: {
  targetsIsolated: boolean;
  backupRecoverable: boolean;
  capacityAccepted: boolean;
  consoleFresh: boolean;
  datasetsAccepted: boolean;
  testRehearsalPassed: boolean;
  qualityPassed: boolean;
}) {
  return Object.values(input).every((value) => value === true);
}
