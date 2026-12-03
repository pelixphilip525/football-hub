import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { resolveAssociation } from "../src/lib/football/fifa-associations";
import { parseOpenFootballText } from "../src/lib/football/openfootball-text";
import { summarizeFixtures } from "../src/lib/football/tournament-parse-summary";

async function main() {
  const path = join(process.cwd(), ".tmp", "phase64d2a", "copa-america-2021--brazil_copa.txt");
  const body = await readFile(path);
  const parsed = parseOpenFootballText({ text: body.toString("utf8"), calendarYear: 2021, defaultStage: "group" });
  const summary = summarizeFixtures(parsed.fixtures);
  const identity = summary.participantNames.map((name) => ({
    name,
    fifaCode: resolveAssociation(name)?.fifaCode ?? null,
    storedThisPhase: false,
  }));
  await writeFile(join(process.cwd(), "docs", "ops", "phase64d2c1r-copa2021-validation.json"), JSON.stringify({
    phase: "6.4d.2c.1-r",
    productionPersisted: false,
    source: ".tmp/phase64d2a/copa-america-2021--brazil_copa.txt",
    sha256: createHash("sha256").update(body).digest("hex"),
    licenseEvidence: "Phase 6.4D.2A recorded the openfootball/copa-america GitHub repository SPDX id CC0-1.0. That is not the football.json license and is not a LICENSE file read at a pinned revision.",
    summary,
    identity,
    squadListOnlyCandidate: { name: "Jamaica", fifaCode: "JAM", fixtureParticipantIn2021File: false, associationMap: false },
  }, null, 2));
  await writeFile(join(process.cwd(), "docs", "ops", "phase64d2c1r-parser-regression-evidence.json"), JSON.stringify({
    phase: "6.4d.2c.1-r",
    productionRecordsChanged: false,
    rootCause: "The score expression matched 4-3 and left 'pen. (3-3)' in the away name because pen. stood between the shootout score and the regulation parenthetical.",
    contract: "A tied parenthetical score after pen. or pens is the regulation score. The leading pair is the shootout. Extra time stays null. An untied parenthetical is deferred.",
    tests: "tests/phase64d2c1r.test.ts",
  }, null, 2));
  console.log(JSON.stringify({ matches: summary.matches, directShootouts: summary.directShootouts, extraTime: summary.extraTimeScores }));
}

main();
