import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { classifyCopaEdition, observeCopaRules } from "../../src/lib/football/copa-edition";
import { resolveAssociation } from "../../src/lib/football/fifa-associations";
import { parseOpenFootballText, type ParsedFixture } from "../../src/lib/football/openfootball-text";
import { summarizeFixtures } from "../../src/lib/football/tournament-parse-summary";

export type CopaEditionFile = {
  key: "2021" | "2024";
  checkpoint: string;
  edition: string;
  seasonLabel: string;
  startYear: number;
  endYear: number;
  calendarYear: number;
  expectedTeams: number;
  expectedGroup: number;
  expectedKnockout: number;
  expectedFixtures: number;
  relativePath: string;
  sourcePath: string;
};

export const COPA_EDITIONS: CopaEditionFile[] = [
  {
    key: "2021",
    checkpoint: "phase64d2c2_copa_america_2021",
    edition: "2021",
    seasonLabel: "2021",
    startYear: 2021,
    endYear: 2021,
    calendarYear: 2021,
    expectedTeams: 10,
    expectedGroup: 20,
    expectedKnockout: 8,
    expectedFixtures: 28,
    relativePath: ".tmp/phase64d2a/copa-america-2021--brazil_copa.txt",
    sourcePath: "2021--brazil/copa.txt",
  },
  {
    key: "2024",
    checkpoint: "phase64d2c2_copa_america_2024",
    edition: "2024",
    seasonLabel: "2024",
    startYear: 2024,
    endYear: 2024,
    calendarYear: 2024,
    expectedTeams: 16,
    expectedGroup: 24,
    expectedKnockout: 8,
    expectedFixtures: 32,
    relativePath: ".tmp/phase64d2c2/copa-america-2024--usa_copa.txt",
    sourcePath: "2024--usa/copa.txt",
  },
];

export async function readCopaEdition(spec: CopaEditionFile, licensePermitsUse: boolean) {
  const body = await readFile(join(process.cwd(), spec.relativePath));
  const parsed = parseOpenFootballText({
    text: body.toString("utf8"),
    calendarYear: spec.calendarYear,
    defaultStage: "group",
  });
  const summary = summarizeFixtures(parsed.fixtures);
  const unresolved = [...new Set(parsed.fixtures.flatMap((fixture) => [fixture.homeName, fixture.awayName]))]
    .filter((name) => !resolveAssociation(name))
    .sort();
  const decision = classifyCopaEdition({
    expectedFixtures: spec.expectedFixtures,
    expectedParticipants: spec.expectedTeams,
    expectedGroup: spec.expectedGroup,
    expectedKnockout: spec.expectedKnockout,
    summary,
    unresolvedIdentities: unresolved,
    parseErrors: parsed.errors.length,
    licensePermitsUse,
  });
  return {
    sha256: createHash("sha256").update(body).digest("hex"),
    byteSize: body.byteLength,
    fixtures: parsed.fixtures as ParsedFixture[],
    errors: parsed.errors,
    summary,
    unresolved,
    rules: observeCopaRules(parsed.fixtures),
    ...decision,
  };
}
