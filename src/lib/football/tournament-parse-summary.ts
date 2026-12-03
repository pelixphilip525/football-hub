import type { ParsedFixture } from "./openfootball-text";

export function summarizeFixtures(fixtures: ParsedFixture[]) {
  const names = new Set(fixtures.flatMap((fixture) => [fixture.homeName, fixture.awayName]));
  const keys = new Map<string, number>();
  for (const fixture of fixtures) {
    const key = `${fixture.date ?? "undated"}|${fixture.homeName}|${fixture.awayName}`;
    keys.set(key, (keys.get(key) ?? 0) + 1);
  }
  return {
    matches: fixtures.length,
    participants: names.size,
    participantNames: [...names].sort(),
    groupMatches: fixtures.filter((fixture) => fixture.stageKind === "group").length,
    knockoutMatches: fixtures.filter((fixture) => fixture.stageKind === "knockout").length,
    thirdPlace: fixtures.filter((fixture) => fixture.stage === "third_place").length,
    final: fixtures.filter((fixture) => fixture.stage === "final").length,
    regulationScores: fixtures.filter((fixture) => fixture.scores.homeFt != null).length,
    extraTimeScores: fixtures.filter((fixture) => fixture.scores.homeEt != null).length,
    directShootouts: fixtures.filter((fixture) => fixture.sourceNote === "direct_shootout_without_extra_time").length,
    shootoutScores: fixtures.filter((fixture) => fixture.scores.homePen != null).length,
    ambiguousOrDeferred: fixtures.filter((fixture) => fixture.scoreStatus !== "verified").length,
    exactKickoffs: fixtures.filter((fixture) => fixture.kickoffPrecision === "exact").length,
    dateKickoffs: fixtures.filter((fixture) => fixture.kickoffPrecision === "date").length,
    unknownKickoffs: fixtures.filter((fixture) => fixture.kickoffPrecision === "unknown").length,
    duplicateKeys: [...keys.entries()].filter(([, count]) => count > 1).map(([key]) => key),
  };
}
