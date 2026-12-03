import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { parseOpenFootballText, type ParsedFixture } from "../../src/lib/football/openfootball-text";
import { resolveAssociation } from "../../src/lib/football/fifa-associations";

export type EditionFile = {
  role: "group" | "knockout" | "tournament";
  relativePath: string;
  url: string;
  defaultStage: "group" | "knockout";
};

export type EditionSpec = {
  key: string;
  checkpoint: string;
  competitionSlug: "fifa-world-cup" | "uefa-european-championship";
  competitionName: string;
  edition: string;
  seasonLabel: string;
  startYear: number;
  endYear: number;
  calendarYear: number;
  confederationCode: string | null;
  expectedTeams: number;
  expectedGroup: number;
  expectedKnockout: number;
  files: EditionFile[];
};

export const EDITIONS: EditionSpec[] = [
  {
    key: "worldcup-2014",
    checkpoint: "phase64d2b_worldcup_2014",
    competitionSlug: "fifa-world-cup",
    competitionName: "FIFA World Cup",
    edition: "2014",
    seasonLabel: "2014",
    startYear: 2014,
    endYear: 2014,
    calendarYear: 2014,
    confederationCode: null,
    expectedTeams: 32,
    expectedGroup: 48,
    expectedKnockout: 16,
    files: [
      {
        role: "group",
        relativePath: ".tmp/phase64d2a/worldcup-2014--brazil_cup.txt",
        url: "https://raw.githubusercontent.com/openfootball/worldcup/master/2014--brazil/cup.txt",
        defaultStage: "group",
      },
      {
        role: "knockout",
        relativePath: ".tmp/phase64d2a/worldcup-2014--brazil_cup_finals.txt",
        url: "https://raw.githubusercontent.com/openfootball/worldcup/master/2014--brazil/cup_finals.txt",
        defaultStage: "knockout",
      },
    ],
  },
  {
    key: "worldcup-2018",
    checkpoint: "phase64d2b_worldcup_2018",
    competitionSlug: "fifa-world-cup",
    competitionName: "FIFA World Cup",
    edition: "2018",
    seasonLabel: "2018",
    startYear: 2018,
    endYear: 2018,
    calendarYear: 2018,
    confederationCode: null,
    expectedTeams: 32,
    expectedGroup: 48,
    expectedKnockout: 16,
    files: [
      {
        role: "group",
        relativePath: ".tmp/phase64d2a/worldcup-2018--russia_cup.txt",
        url: "https://raw.githubusercontent.com/openfootball/worldcup/master/2018--russia/cup.txt",
        defaultStage: "group",
      },
      {
        role: "knockout",
        relativePath: ".tmp/phase64d2b/worldcup-2018--russia_cup_finals.txt",
        url: "https://raw.githubusercontent.com/openfootball/worldcup/master/2018--russia/cup_finals.txt",
        defaultStage: "knockout",
      },
    ],
  },
  {
    key: "worldcup-2022",
    checkpoint: "phase64d2b_worldcup_2022",
    competitionSlug: "fifa-world-cup",
    competitionName: "FIFA World Cup",
    edition: "2022",
    seasonLabel: "2022",
    startYear: 2022,
    endYear: 2022,
    calendarYear: 2022,
    confederationCode: null,
    expectedTeams: 32,
    expectedGroup: 48,
    expectedKnockout: 16,
    files: [
      {
        role: "group",
        relativePath: ".tmp/phase64d2a/worldcup-2022--qatar_cup.txt",
        url: "https://raw.githubusercontent.com/openfootball/worldcup/master/2022--qatar/cup.txt",
        defaultStage: "group",
      },
      {
        role: "knockout",
        relativePath: ".tmp/phase64d2b/worldcup-2022--qatar_cup_finals.txt",
        url: "https://raw.githubusercontent.com/openfootball/worldcup/master/2022--qatar/cup_finals.txt",
        defaultStage: "knockout",
      },
    ],
  },
  {
    key: "euro-2016",
    checkpoint: "phase64d2b_euro_2016",
    competitionSlug: "uefa-european-championship",
    competitionName: "UEFA European Championship",
    edition: "2016",
    seasonLabel: "2016",
    startYear: 2016,
    endYear: 2016,
    calendarYear: 2016,
    confederationCode: "UEFA",
    expectedTeams: 24,
    expectedGroup: 36,
    expectedKnockout: 15,
    files: [
      {
        role: "tournament",
        relativePath: ".tmp/phase64d2a/euro-2016--france_euro.txt",
        url: "https://raw.githubusercontent.com/openfootball/euro/master/2016--france/euro.txt",
        defaultStage: "group",
      },
    ],
  },
  {
    key: "euro-2020",
    checkpoint: "phase64d2b_euro_2020",
    competitionSlug: "uefa-european-championship",
    competitionName: "UEFA European Championship",
    edition: "2020",
    seasonLabel: "2020",
    startYear: 2020,
    endYear: 2021,
    calendarYear: 2021,
    confederationCode: "UEFA",
    expectedTeams: 24,
    expectedGroup: 36,
    expectedKnockout: 15,
    files: [
      {
        role: "tournament",
        relativePath: ".tmp/phase64d2b/euro-2021--europe_euro.txt",
        url: "https://raw.githubusercontent.com/openfootball/euro/master/2021--europe/euro.txt",
        defaultStage: "group",
      },
    ],
  },
  {
    key: "euro-2024",
    checkpoint: "phase64d2b_euro_2024",
    competitionSlug: "uefa-european-championship",
    competitionName: "UEFA European Championship",
    edition: "2024",
    seasonLabel: "2024",
    startYear: 2024,
    endYear: 2024,
    calendarYear: 2024,
    confederationCode: "UEFA",
    expectedTeams: 24,
    expectedGroup: 36,
    expectedKnockout: 15,
    files: [
      {
        role: "tournament",
        relativePath: ".tmp/phase64d2a/euro-2024--germany_euro.txt",
        url: "https://raw.githubusercontent.com/openfootball/euro/master/2024--germany/euro.txt",
        defaultStage: "group",
      },
    ],
  },
];

export async function readEdition(spec: EditionSpec, revisions: { worldcup: string | null; euro: string | null }) {
  const files = [];
  const fixtures: ParsedFixture[] = [];
  for (const file of spec.files) {
    const body = await readFile(join(process.cwd(), file.relativePath));
    const text = body.toString("utf8");
    const parsed = parseOpenFootballText({
      text,
      calendarYear: spec.calendarYear,
      defaultStage: file.defaultStage,
    });
    files.push({
      ...file,
      sha256: createHash("sha256").update(body).digest("hex"),
      byteSize: body.byteLength,
      repository: file.url.includes("/worldcup/") ? "openfootball/worldcup" : "openfootball/euro",
      revision: file.url.includes("/worldcup/") ? revisions.worldcup : revisions.euro,
      license: "CC0-1.0",
      fixtures: parsed.fixtures.length,
      errors: parsed.errors,
    });
    fixtures.push(...parsed.fixtures);
  }
  const names = new Set<string>();
  const unresolved = new Set<string>();
  for (const fixture of fixtures) {
    for (const name of [fixture.homeName, fixture.awayName]) {
      names.add(name);
      if (!resolveAssociation(name)) unresolved.add(name);
    }
  }
  const group = fixtures.filter((fixture) => fixture.stage === "group").length;
  const knockout = fixtures.length - group;
  const verified = fixtures.filter((fixture) => fixture.scoreStatus === "verified").length;
  const regulationUnverified = fixtures.filter((fixture) => fixture.scoreStatus === "regulation_unverified").length;
  const deferred = fixtures.filter((fixture) => fixture.scoreStatus === "deferred" || !fixture.date).length;
  const exactKickoffs = fixtures.filter((fixture) => fixture.kickoffPrecision === "exact").length;
  const dateKickoffs = fixtures.filter((fixture) => fixture.kickoffPrecision === "date").length;
  const extraTime = fixtures.filter((fixture) => fixture.scores.homeEt != null).length;
  const shootouts = fixtures.filter((fixture) => fixture.scores.homePen != null).length;
  const structureOk =
    fixtures.length === spec.expectedGroup + spec.expectedKnockout &&
    group === spec.expectedGroup &&
    knockout === spec.expectedKnockout &&
    names.size === spec.expectedTeams &&
    unresolved.size === 0 &&
    files.every((file) => file.errors.length === 0);
  const classification = !structureOk
    ? "blocked"
    : deferred === 0 && regulationUnverified === 0
      ? "verified_complete"
      : "verified_partial";
  return {
    key: spec.key,
    edition: spec.edition,
    competitionSlug: spec.competitionSlug,
    classification,
    structureOk,
    fixtures,
    files,
    counts: {
      fixtures: fixtures.length,
      teams: names.size,
      unresolvedTeams: [...unresolved],
      group,
      knockout,
      verifiedRegulation: verified,
      regulationUnverified,
      deferredScores: deferred,
      extraTime,
      shootouts,
      exactKickoffs,
      dateKickoffs,
    },
  };
}
