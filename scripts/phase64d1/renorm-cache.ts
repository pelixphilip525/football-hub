/**
 * Rebuild normalized rows from cached payloads. Does not make HTTP requests.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { classifyStage, parseFootballDataScore, parseOpenFootballScore } from "./semantics";

const CACHE = join(process.cwd(), ".tmp", "phase64d1");
const inventoryPath = join(process.cwd(), "docs", "ops", "phase64d1-dataset-inventory.json");

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function coverage(rows: Array<Record<string, unknown>>) {
  const stages = rows.map((r) => String(r.stage));
  const count = (stage: string) => stages.filter((s) => s === stage).length;
  return {
    rawMatchCount: rows.length,
    validNormalized: rows.filter((r) => !r.ambiguousScore).length,
    uniqueTeams: new Set(rows.flatMap((r) => [r.team1, r.team2])).size,
    qualification: count("qualification"),
    group: count("group"),
    leaguePhase: count("league_phase"),
    knockout: stages.filter((s) => ["playoff", "round_of_16", "quarterfinal", "semifinal", "knockout"].includes(s)).length,
    final: count("final"),
    otherStage: count("other") + count("unspecified"),
    fixturesWithFt: rows.filter((r) => r.homeFt != null && r.awayFt != null).length,
    extraTime: rows.filter((r) => r.homeEt != null).length,
    penalties: rows.filter((r) => r.homePen != null).length,
    ambiguousScores: rows.filter((r) => r.ambiguousScore).length,
  };
}

function fromFd(year: number) {
  const payload = JSON.parse(readFileSync(join(CACHE, `fd-CL-${year}.json`), "utf8")) as { matches?: unknown[] };
  const rows = [];
  for (const item of payload.matches ?? []) {
    const m = asRecord(item);
    if (!m) continue;
    const home = asRecord(m.homeTeam);
    const away = asRecord(m.awayTeam);
    const utc = m.utcDate != null ? String(m.utcDate) : null;
    if (!home?.name || !away?.name || !utc || m.id == null) continue;
    const scores = parseFootballDataScore(m.score);
    if (scores.homeFt == null) continue;
    const round = m.stage != null ? String(m.stage) : null;
    rows.push({
      kickoffAt: new Date(utc).toISOString(),
      kickoffPrecision: "exact",
      team1: String(home.name),
      team2: String(away.name),
      homeCountry: asRecord(home.area)?.name != null ? String(asRecord(home.area)?.name) : null,
      awayCountry: asRecord(away.area)?.name != null ? String(asRecord(away.area)?.name) : null,
      homeProviderId: home.id != null ? `fd:${home.id}` : null,
      awayProviderId: away.id != null ? `fd:${away.id}` : null,
      homeFt: scores.homeFt,
      awayFt: scores.awayFt,
      homeEt: scores.homeEt,
      awayEt: scores.awayEt,
      homePen: scores.homePen,
      awayPen: scores.awayPen,
      ambiguousScore: scores.ambiguous,
      status: "finished",
      externalId: `fd:${m.id}`,
      roundName: round,
      stage: classifyStage(round),
      neutral: false,
      provider: "football_data",
    });
  }
  writeFileSync(join(CACHE, `norm-fd-uefa-champions-league-${year}.json`), JSON.stringify(rows));
  return coverage(rows);
}

function fromOf() {
  const payload = JSON.parse(readFileSync(join(CACHE, "of-uefa.cl-2024-25.json"), "utf8")) as {
    matches?: unknown[];
  };
  const rows = [];
  for (const item of payload.matches ?? []) {
    const m = asRecord(item);
    if (!m?.team1 || !m.team2 || !m.date) continue;
    const scores = parseOpenFootballScore(m.score);
    const round = m.round != null ? String(m.round) : null;
    rows.push({
      stage: classifyStage(round),
      homeFt: scores.homeFt,
      homeEt: scores.homeEt,
      homePen: scores.homePen,
      ambiguousScore: scores.ambiguous,
      team1: m.team1,
      team2: m.team2,
    });
  }
  return coverage(rows);
}

const inventory = JSON.parse(readFileSync(inventoryPath, "utf8")) as { datasets: Array<Record<string, unknown>> };
for (const year of [2023, 2024, 2025]) {
  const cov = fromFd(year);
  const row = inventory.datasets.find((d) => d.provider === "football_data" && d.providerSeason === year);
  if (row) Object.assign(row, cov, { qualificationIncluded: false, seasonComplete: cov.final > 0 });
}
const of = inventory.datasets.find((d) => d.provider === "openfootball" && d.providerSeason === "2024-25");
if (of) {
  Object.assign(of, fromOf(), {
    available: false,
    selectedForImport: false,
    note: "CC0 file covers the 2024/25 league phase and knockout. Not selected because the Football-Data.org 2024/25 dataset is the single source for that season. Importing both would duplicate fixtures.",
  });
}
writeFileSync(inventoryPath, JSON.stringify(inventory, null, 2));
console.log("renormalized");
