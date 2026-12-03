/**
 * Copa América 2021 and 2024 import.
 * Default mode validates files and writes no football rows.
 * --test writes only to the explicit TEST handle.
 * --execute writes production only after every mandatory gate, including fresh Console evidence.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type postgres from "postgres";
import { withExplicitDb } from "../src/lib/db/client";
import { openPrimaryAndTestTargets, type DatabaseTargetHandle } from "../src/lib/db/target-client";
import { upsertSyncCheckpoint } from "../src/lib/db/repositories/ingestion-ops";
import { deriveGroupTable } from "../src/lib/football/international-read-models";
import { productionImportAllowed } from "../src/lib/football/copa-edition";
import { resolveAssociation, type Association } from "../src/lib/football/fifa-associations";
import { prepareDatabaseBackup, verifyBackupObjectChecksum } from "../src/lib/ingestion/backup-ops";
import { insertIdentityProvenance } from "../src/lib/ingestion/identity-provenance";
import { bulkPersistMatches, type BulkMatchInput } from "../src/lib/ingestion/persistence/bulk-match-persist";
import { assertAllPhase64d2c2Approvals } from "./phase64d2c2/approvals";
import { COPA_EDITIONS, readCopaEdition, type CopaEditionFile } from "./phase64d2c2/read-edition";
import {
  COMPETITION,
  EXPECTED,
  MAX_COMPETITIONS,
  MAX_COMPETITION_SEASONS,
  MAX_INGESTION_RECORDS,
  MAX_NATIONAL_TEAMS,
  MAX_NEW_MATCHES,
  MAX_PRIMARY_SQL_BYTES,
  MIGRATION_HASHES,
  PROVIDER,
} from "./phase64d2c2/scope";

const OPS = join(process.cwd(), "docs", "ops");
const HOME_NATIONS = new Set(["ENG", "SCO", "WAL", "NIR"]);

type ParsedEdition = Awaited<ReturnType<typeof readCopaEdition>>;

async function countryMap(sql: postgres.Sql) {
  const rows = await sql<{ id: string; name: string }[]>`select id::text, name from core.countries`;
  return new Map(rows.map((row) => [row.name.trim().toLowerCase(), row.id]));
}

async function persistEdition(
  sql: postgres.Sql,
  spec: CopaEditionFile,
  parsed: ParsedEdition,
  countries: Map<string, string>,
) {
  const started = performance.now();
  let sqlRoundTrips = 0;
  let records = 0;
  const associations = new Map<string, Association>();
  for (const fixture of parsed.fixtures) {
    for (const name of [fixture.homeName, fixture.awayName]) {
      const association = resolveAssociation(name);
      if (association) associations.set(association.fifaCode, association);
    }
  }
  const summary = await sql.begin(async (tx) => {
    const confRows = await tx<{ code: string; id: string }[]>`select upper(code) as code, id::text from core.confederations`;
    sqlRoundTrips += 1;
    const confederations = new Map(confRows.map((row) => [row.code, row.id]));
    const competitionKey = `competition:${COMPETITION.slug}`;
    const existingCompetition = await tx<{ id: string }[]>`
      select id::text from core.competitions where slug = ${COMPETITION.slug} limit 1
    `;
    sqlRoundTrips += 1;
    let competitionId = existingCompetition[0]?.id ?? null;
    let competitionAction: "reused" | "inserted" = "reused";
    if (!competitionId) {
      const registry = await tx<{ id: string }[]>`
        insert into core.entity_registry (entity_kind, canonical_key, slug, display_name, metadata)
        values (
          'competition', ${competitionKey}, ${COMPETITION.slug}, ${COMPETITION.name},
          ${tx.json({ scope: "continental", gender: "male", age: "senior", hostIsNotOwner: true })}
        )
        on conflict (canonical_key) do update set updated_at = now()
        returning id::text
      `;
      const inserted = await tx<{ id: string }[]>`
        insert into core.competitions (
          entity_id, slug, name, short_name, competition_type, format, country_id, confederation_id, gender
        ) values (
          ${registry[0]!.id}::uuid, ${COMPETITION.slug}, ${COMPETITION.name}, 'Copa América',
          'international', 'tournament', null,
          ${confederations.get(COMPETITION.confederationCode) ?? null}::uuid,
          'male'
        )
        on conflict (slug) do nothing
        returning id::text
      `;
      sqlRoundTrips += 2;
      records += 2;
      competitionId = inserted[0]?.id ?? (await tx<{ id: string }[]>`select id::text from core.competitions where slug = ${COMPETITION.slug}`)[0]?.id ?? null;
      if (inserted[0]) competitionAction = "inserted";
    }
    if (!competitionId) throw new Error("copa america competition missing");
    const seasonExisting = await tx<{ id: string }[]>`select id::text from core.seasons where label = ${spec.seasonLabel} limit 1`;
    sqlRoundTrips += 1;
    let seasonId = seasonExisting[0]?.id ?? null;
    let seasonAction: "reused" | "inserted" = "reused";
    if (!seasonId) {
      const season = await tx<{ id: string }[]>`
        insert into core.seasons (label, start_year, end_year)
        values (${spec.seasonLabel}, ${spec.startYear}, ${spec.endYear})
        returning id::text
      `;
      seasonId = season[0]!.id;
      seasonAction = "inserted";
      records += 1;
      sqlRoundTrips += 1;
    }
    const competitionSeason = await tx<{ id: string }[]>`
      insert into core.competition_seasons (competition_id, season_id, name, is_current, rules_json)
      values (
        ${competitionId}::uuid, ${seasonId}::uuid, ${`Copa América ${spec.edition}`}, false,
        ${tx.json({ officialEdition: spec.edition, source: PROVIDER, hostCountryIsNotCompetitionCountry: true })}
      )
      on conflict (competition_id, season_id) do nothing
      returning id::text
    `;
    sqlRoundTrips += 1;
    const competitionSeasonId = competitionSeason[0]?.id ?? (await tx<{ id: string }[]>`
      select id::text from core.competition_seasons
      where competition_id = ${competitionId}::uuid and season_id = ${seasonId}::uuid
    `)[0]!.id;
    if (competitionSeason[0]) records += 1;
    const stageCodes = ["group", "quarterfinal", "semifinal", "third_place", "final"] as const;
    for (const [index, code] of stageCodes.entries()) {
      if (!parsed.fixtures.some((fixture) => fixture.stage === code)) continue;
      const stage = await tx<{ id: string }[]>`
        insert into core.competition_stages (competition_season_id, code, name, stage_type, sort_order)
        values (${competitionSeasonId}::uuid, ${code}, ${code}, ${code === "group" ? "group" : "knockout"}, ${index})
        on conflict (competition_season_id, code) do nothing
        returning id::text
      `;
      sqlRoundTrips += 1;
      if (stage[0]) records += 1;
    }
    const groupStage = await tx<{ id: string }[]>`
      select id::text from core.competition_stages
      where competition_season_id = ${competitionSeasonId}::uuid and code = 'group' limit 1
    `;
    const groupIds = new Map<string, string>();
    if (groupStage[0]) {
      const codes = [...new Set(parsed.fixtures.flatMap((fixture) => fixture.groupCode ? [fixture.groupCode] : []))];
      for (const code of codes) {
        const group = await tx<{ id: string }[]>`
          insert into core.competition_groups (stage_id, code, name)
          values (${groupStage[0].id}::uuid, ${code}, ${`Group ${code}`})
          on conflict (stage_id, code) do nothing
          returning id::text
        `;
        sqlRoundTrips += 1;
        const groupId = group[0]?.id ?? (await tx<{ id: string }[]>`
          select id::text from core.competition_groups where stage_id = ${groupStage[0].id}::uuid and code = ${code}
        `)[0]!.id;
        if (group[0]) records += 1;
        groupIds.set(code, groupId);
      }
    }
    const teamIds = new Map<string, string>();
    let newTeams = 0;
    let newProfiles = 0;
    const countryGaps: string[] = [];
    for (const association of associations.values()) {
      const canonicalKey = `national_team:${association.slug}`;
      const externalId = `association:${association.fifaCode}`;
      const existingMap = await tx<{ canonical_entity_id: string }[]>`
        select canonical_entity_id::text from ingestion.external_entity_ids
        where provider_code = ${PROVIDER} and entity_kind = 'national_team' and external_id = ${externalId}
        limit 1
      `;
      sqlRoundTrips += 1;
      let entityId = existingMap[0]?.canonical_entity_id ?? null;
      if (!entityId) {
        const registry = await tx<{ id: string }[]>`
          insert into core.entity_registry (entity_kind, canonical_key, slug, display_name, metadata)
          values (
            'national_team', ${canonicalKey}, ${association.slug}, ${association.name},
            ${tx.json({ tournamentRole: association.featured ? "featured" : "tournament_participant" })}
          )
          on conflict (canonical_key) do update set updated_at = now()
          returning id::text
        `;
        entityId = registry[0]!.id;
        records += 1;
        sqlRoundTrips += 1;
      }
      const countryId = HOME_NATIONS.has(association.fifaCode) ? null : countries.get(association.name.toLowerCase()) ?? null;
      if (!countryId && !HOME_NATIONS.has(association.fifaCode)) countryGaps.push(association.fifaCode);
      const team = await tx<{ id: string; team_kind: string }[]>`
        select id::text, team_kind from core.teams
        where entity_id = ${entityId}::uuid or slug = ${association.slug}
        order by case when entity_id = ${entityId}::uuid then 0 else 1 end
        limit 1
      `;
      sqlRoundTrips += 1;
      if (team[0]?.team_kind === "club") throw new Error(`club slug collision ${association.slug}`);
      let teamId = team[0]?.id ?? null;
      if (!teamId) {
        const inserted = await tx<{ id: string }[]>`
          insert into core.teams (entity_id, team_kind, slug, name, short_name, country_id, confederation_id, status)
          values (
            ${entityId}::uuid, 'national', ${association.slug}, ${association.name}, ${association.fifaCode},
            ${countryId}::uuid, ${confederations.get(association.confederation) ?? null}::uuid, 'active'
          )
          returning id::text
        `;
        teamId = inserted[0]!.id;
        newTeams += 1;
        records += 1;
        sqlRoundTrips += 1;
      }
      const profile = await tx`
        insert into core.national_team_profiles (team_id, fifa_code, association_name)
        values (${teamId}::uuid, ${association.fifaCode}, ${association.name})
        on conflict (team_id) do nothing
        returning team_id
      `;
      sqlRoundTrips += 1;
      if (profile.length) {
        newProfiles += 1;
        records += 1;
      }
      if (!existingMap[0]) {
        await tx`
          insert into ingestion.external_entity_ids (provider_code, entity_kind, external_id, canonical_entity_id, confidence)
          values (${PROVIDER}, 'national_team', ${externalId}, ${entityId}::uuid, 'high')
          on conflict (provider_code, entity_kind, external_id) do nothing
        `;
        records += 1;
        sqlRoundTrips += 1;
      }
      const provenance = await insertIdentityProvenance(tx, {
        canonicalEntityId: entityId,
        recordKind: "national_team_identity",
        recordId: teamId,
        providerCode: PROVIDER,
        evidence: { fifaCode: association.fifaCode, associationName: association.name, source: "openfootball-copa-america" },
      });
      sqlRoundTrips += 2;
      if (provenance === "inserted") records += 1;
      teamIds.set(association.fifaCode, teamId);
      const groupCode = parsed.fixtures.find((fixture) => fixture.groupCode && [fixture.homeName, fixture.awayName].some((name) => resolveAssociation(name)?.fifaCode === association.fifaCode))?.groupCode ?? null;
      const participant = await tx`
        insert into core.competition_participants (competition_season_id, team_id, group_id, status)
        values (${competitionSeasonId}::uuid, ${teamId}::uuid, ${groupCode ? groupIds.get(groupCode) ?? null : null}::uuid, 'active')
        on conflict (competition_season_id, team_id) do nothing
        returning id
      `;
      sqlRoundTrips += 1;
      if (participant.length) records += 1;
    }
    return { competitionSeasonId, teamIds, newTeams, newProfiles, seasonAction, competitionAction, countryGaps, records, sqlRoundTrips };
  });
  const rows: BulkMatchInput[] = [];
  let rejected = 0;
  const deferred: string[] = [];
  for (const fixture of parsed.fixtures) {
    const home = resolveAssociation(fixture.homeName);
    const away = resolveAssociation(fixture.awayName);
    const homeId = home ? summary.teamIds.get(home.fifaCode) : null;
    const awayId = away ? summary.teamIds.get(away.fifaCode) : null;
    if (!home || !away || !homeId || !awayId || !fixture.date) {
      rejected += 1;
      deferred.push(`${fixture.line}:${fixture.homeName}-${fixture.awayName}`);
      continue;
    }
    const verified = fixture.scoreStatus === "verified";
    if (!verified) deferred.push(`${spec.edition}:${home.fifaCode}:${away.fifaCode}:${fixture.deferReason ?? fixture.scoreStatus}`);
    rows.push({
      competitionSeasonId: summary.competitionSeasonId,
      homeTeamId: homeId,
      awayTeamId: awayId,
      status: "finished",
      kickoffAt: fixture.kickoffAt,
      kickoffPrecision: fixture.kickoffPrecision === "unknown" ? "date" : fixture.kickoffPrecision,
      roundName: fixture.roundName,
      matchday: fixture.matchday,
      homeScoreFt: verified ? fixture.scores.homeFt : null,
      awayScoreFt: verified ? fixture.scores.awayFt : null,
      homeScoreEt: verified ? fixture.scores.homeEt : null,
      awayScoreEt: verified ? fixture.scores.awayEt : null,
      homeScorePen: verified ? fixture.scores.homePen : null,
      awayScorePen: verified ? fixture.scores.awayPen : null,
      isNeutralVenue: null,
      providerCode: PROVIDER,
      externalId: `${PROVIDER}:${COMPETITION.slug}:${spec.edition}:${fixture.date}:${home.fifaCode}:${away.fifaCode}`,
    });
  }
  const persisted = await bulkPersistMatches({ sql, rows, phaseLabel: "6.4d.2c.2" });
  return {
    ...summary,
    rows,
    persisted,
    rejected,
    deferred,
    records: summary.records + persisted.inserted,
    elapsedMs: performance.now() - started,
    sqlRoundTrips: summary.sqlRoundTrips + persisted.sqlRoundTrips,
  };
}

function standings(spec: CopaEditionFile, parsed: ParsedEdition) {
  const fixtures = parsed.fixtures.filter((fixture) => fixture.stage === "group" && fixture.groupCode).map((fixture) => ({
    id: String(fixture.line),
    edition: spec.edition,
    stage: "group",
    group: fixture.groupCode,
    roundName: fixture.roundName,
    homeTeamId: fixture.homeName,
    awayTeamId: fixture.awayName,
    kickoffAt: fixture.kickoffAt,
    kickoffPrecision: fixture.kickoffPrecision,
    homeScoreFt: fixture.scoreStatus === "verified" ? fixture.scores.homeFt : null,
    awayScoreFt: fixture.scoreStatus === "verified" ? fixture.scores.awayFt : null,
    homeScoreEt: null,
    awayScoreEt: null,
    homeScorePen: null,
    awayScorePen: null,
    neutral: null,
  }));
  const groups = [...new Set(fixtures.map((fixture) => fixture.group).filter((group): group is string => Boolean(group)))];
  return Object.fromEntries(groups.map((group) => [group, deriveGroupTable(fixtures, group)]));
}

async function main() {
  const approvals = assertAllPhase64d2c2Approvals();
  const testMode = process.argv.includes("--test");
  const execute = process.argv.includes("--execute");
  const inventory = JSON.parse(await readFile(join(OPS, "phase64d2c2-dataset-inventory.json"), "utf8")) as {
    revision: string | null;
    license: { permitsUse: boolean; path: string | null; sha256: string | null };
    requests: { discovery: number; retrieval: number; failed: number; retries: number; quotaBlocked: number; remaining: number };
    retained2021: { sha256: string; matchesPreviousEvidence: boolean };
    retrieved2024: { sha256: string; url: string; byteSize: number } | null;
  };
  const capacity = JSON.parse(await readFile(join(OPS, "phase64d2c2-capacity-evidence.json"), "utf8")) as {
    gates: { A: boolean; B: boolean; F_sql: boolean; F_console: boolean };
    baseline: { uuidDigests: Record<string, string> };
    remainingTestBytes?: number;
    console: { requiredValues: string[] };
  };
  if (!inventory.license.permitsUse) throw new Error("copa-america license at the pinned revision does not permit use");
  const parsed = [];
  for (const spec of COPA_EDITIONS) parsed.push({ spec, edition: await readCopaEdition(spec, true) });
  await mkdir(OPS, { recursive: true });
  const parserEvidence = {
    phase: "6.4d.2c.2",
    at: new Date().toISOString(),
    productionPersisted: false,
    editions: parsed.map(({ spec, edition }) => ({
      edition: spec.edition,
      classification: edition.classification,
      structureOk: edition.structureOk,
      sha256: edition.sha256,
      byteSize: edition.byteSize,
      summary: edition.summary,
      unresolved: edition.unresolved,
      errors: edition.errors,
      groups: standings(spec, edition),
      statisticsPersisted: false,
    })),
  };
  await writeFile(join(OPS, "phase64d2c2-parser-validation.json"), JSON.stringify(parserEvidence, null, 2));
  await writeFile(join(OPS, "phase64d2c2-tournament-rules.json"), JSON.stringify({
    phase: "6.4d.2c.2",
    source: "Observed from the retained 2021 file and the pinned 2024 file. A shootout does not imply extra time.",
    editions: parsed.map(({ spec, edition }) => ({ edition: spec.edition, rules: edition.rules })),
  }, null, 2));
  await writeFile(join(OPS, "phase64d2c2-score-semantics-evidence.json"), JSON.stringify({
    phase: "6.4d.2c.2",
    productionScoresChanged: false,
    championsLeaguePreserved: true,
    singleMatchRules: [
      "A direct shootout follows a tied regulation score.",
      "A shootout after extra time follows a tied cumulative playing score.",
      "A cumulative extra-time score cannot be lower than regulation.",
      "A completed shootout cannot end tied.",
      "Group matches do not receive invented extra-time or shootout scores.",
    ],
    twoLegClubTies: "These single-match rules are not applied to the existing Champions League rows.",
    editions: parsed.map(({ spec, edition }) => ({
      edition: spec.edition,
      regulation: edition.summary.regulationScores,
      directShootouts: edition.summary.directShootouts,
      extraTime: edition.summary.extraTimeScores,
      ambiguous: edition.summary.ambiguousOrDeferred,
      kickoff: {
        exact: edition.summary.exactKickoffs,
        date: edition.summary.dateKickoffs,
        unknown: edition.summary.unknownKickoffs,
        exactRequiresClockAndVerifiedOffset: true,
      },
    })),
  }, null, 2));
  await writeFile(join(OPS, "phase64d2c2-source-coverage.json"), JSON.stringify({
    phase: "6.4d.2c.2",
    repository: "openfootball/copa-america",
    revision: inventory.revision,
    licensePermitsUse: inventory.license.permitsUse,
    included: parsed.map(({ spec, edition }) => ({
      edition: spec.edition,
      classification: edition.classification,
      fixtures: edition.summary.matches,
      checksum: edition.sha256,
    })),
    excluded: ["2016", "2019", "other editions", "qualification", "friendlies", "nations league", "youth", "women"],
    nationsLeague: "No verified fixture file. Discovery was not repeated.",
  }, null, 2));
  if (!execute && !testMode) {
    const { primary, test } = openPrimaryAndTestTargets();
    try {
      const stored = await primary.sql<{ fifa_code: string }[]>`select fifa_code from core.national_team_profiles`;
      const storedCodes = new Set(stored.map((row) => row.fifa_code));
      const countries = await primary.sql<{ name: string }[]>`select name from core.countries`;
      const countryNames = new Set(countries.map((row) => row.name.trim().toLowerCase()));
      const participants = [...new Set(parsed.flatMap(({ edition }) => edition.summary.participantNames))].sort();
      await writeFile(join(OPS, "phase64d2c2-national-team-identity-evidence.json"), JSON.stringify({
        phase: "6.4d.2c.2",
        productionTeamsCreated: false,
        participants: participants.map((name) => {
          const association = resolveAssociation(name);
          return {
            name,
            fifaCode: association?.fifaCode ?? null,
            confederation: association?.confederation ?? null,
            storedProfile: association ? storedCodes.has(association.fifaCode) : false,
            countryNamePresent: association ? countryNames.has(association.name.toLowerCase()) : false,
            resolution: association ? "fifa_code_and_association" : "unresolved",
          };
        }),
        jamaicaFixtureParticipant: participants.some((name) => name.toLowerCase() === "jamaica"),
        unitedKingdomCreated: false,
        existingProfilesRemapped: false,
      }, null, 2));
    } finally {
      await primary.end();
      await test.end();
    }
    console.log(JSON.stringify({
      ok: parsed.every((item) => item.edition.classification !== "blocked"),
      mode: "validate",
      editions: parsed.map(({ spec, edition }) => ({ edition: spec.edition, classification: edition.classification, summary: edition.summary, unresolved: edition.unresolved })),
    }));
    if (parsed.some((item) => item.edition.classification === "blocked")) process.exit(2);
    return;
  }
  if (execute) {
    const rehearsal = JSON.parse(await readFile(join(OPS, "phase64d2c2-test-rehearsal.json"), "utf8").catch(() => "null")) as { ok?: boolean } | null;
    const quality = JSON.parse(await readFile(join(OPS, "phase64d2c2-quality.json"), "utf8").catch(() => "null")) as { passed?: boolean } | null;
    const importGates = {
      targetsIsolated: capacity.gates.A,
      backupRecoverable: capacity.gates.B,
      capacityAccepted: capacity.gates.F_sql,
      consoleFresh: capacity.gates.F_console,
      datasetsAccepted: parsed.every((item) => item.edition.classification !== "blocked"),
      testRehearsalPassed: rehearsal?.ok === true,
      qualityPassed: quality?.passed === true,
    };
    if (!productionImportAllowed(importGates)) {
      const missingGates = Object.entries(importGates).filter(([, ok]) => !ok).map(([name]) => name);
      await writeFile(join(OPS, "phase64d2c2-import-evidence.json"), JSON.stringify({
        phase: "6.4d.2c.2",
        at: new Date().toISOString(),
        productionFootballWrites: 0,
        stopped: true,
        missingGates,
        reason: "Production football writes stay closed until every mandatory gate passes. Fresh Neon Console evidence is still required.",
        missingConsoleValues: capacity.console.requiredValues,
        approvals,
        datasets: parsed.map(({ spec, edition }) => ({ edition: spec.edition, classification: edition.classification })),
      }, null, 2));
      throw new Error(`production import stopped: ${missingGates.join(", ")}`);
    }
  }
  const { primary, test } = openPrimaryAndTestTargets();
  const target: DatabaseTargetHandle = testMode ? test : primary;
  if (!testMode && target.identity.hostFingerprint.includes("holy-rice")) throw new Error("production target resolved to TEST");
  if (testMode && target.identity.hostFingerprint.includes("blue-frog")) throw new Error("TEST target resolved to primary");
  const started = performance.now();
  const startedAt = new Date().toISOString();
  const sizeBefore = Number((await target.sql`select pg_database_size(current_database())::bigint as b`)[0]?.b ?? 0);
  if (testMode) {
    const beforeProbe = Number((await target.sql`select count(*)::int as c from core.seasons where label = 'phase64d2c2-rollback-probe'`)[0]?.c ?? 0);
    await target.sql.begin(async (tx) => {
      await tx`insert into core.seasons (label, start_year, end_year) values ('phase64d2c2-rollback-probe', 1900, 1900)`;
      throw new Error("rollback-probe");
    }).catch((error: unknown) => {
      if (!(error instanceof Error) || error.message !== "rollback-probe") throw error;
    });
    const afterProbe = Number((await target.sql`select count(*)::int as c from core.seasons where label = 'phase64d2c2-rollback-probe'`)[0]?.c ?? 0);
    if (afterProbe !== beforeProbe) throw new Error("rollback probe left a season row");
  }
  const results = [];
  let insertedMatches = 0;
  let newTeams = 0;
  let newProfiles = 0;
  let records = 0;
  let newCompetitions = 0;
  let newSeasons = 0;
  try {
    const countries = await countryMap(target.sql);
    let batchOnePassed = false;
    for (const item of parsed) {
      if (item.spec.key === "2024" && !batchOnePassed) {
        results.push({ edition: item.spec.edition, imported: false, reason: "batch 1 did not pass" });
        continue;
      }
      if (item.edition.classification === "blocked") {
        results.push({ edition: item.spec.edition, imported: false, classification: item.edition.classification, examined: item.edition.fixtures.length });
        continue;
      }
      if (insertedMatches + item.edition.fixtures.length > MAX_NEW_MATCHES) throw new Error("match ceiling");
      if (newTeams > MAX_NATIONAL_TEAMS) throw new Error("national team ceiling");
      if (records > MAX_INGESTION_RECORDS) throw new Error("ingestion record ceiling");
      const sizeNow = Number((await target.sql`select pg_database_size(current_database())::bigint as b`)[0]?.b ?? 0);
      const growthCeiling = testMode ? (capacity.remainingTestBytes ?? 0) : MAX_PRIMARY_SQL_BYTES;
      if (sizeNow - sizeBefore > growthCeiling) throw new Error("sql growth ceiling");
      const saved = await persistEdition(target.sql, item.spec, item.edition, countries);
      if (saved.competitionAction === "inserted") newCompetitions += 1;
      if (saved.seasonAction === "inserted") newSeasons += 1;
      if (newCompetitions > MAX_COMPETITIONS || newSeasons > MAX_COMPETITION_SEASONS) throw new Error("competition ceiling");
      insertedMatches += saved.persisted.inserted;
      newTeams += saved.newTeams;
      newProfiles += saved.newProfiles;
      records += saved.records;
      const fullCoverage = item.edition.classification === "verified_complete";
      await withExplicitDb(target.db, async () => {
        await upsertSyncCheckpoint({
          workload: item.spec.checkpoint,
          provider: PROVIDER,
          status: "completed",
          cursor: saved.rows.map((row) => row.externalId).join(",").slice(0, 4000),
          coverage: {
            datasetVersion: fullCoverage ? "dataset_fully_reconciled" : "fixtures_persisted_scores_partial",
            seasonLabel: item.spec.edition,
            cursor: item.spec.checkpoint,
            persistedMatchIds: saved.rows.map((row) => row.externalId),
            remainingDeferredIds: saved.deferred,
            completedCheckpointIsNotFullSourceCoverage: !fullCoverage,
          },
          lastSuccessAt: new Date(),
        });
      });
      const check = await target.sql`
        select
          (select count(*)::int from ingestion.external_entity_ids
            where provider_code = ${PROVIDER} and external_id like ${`${PROVIDER}:${COMPETITION.slug}:${item.spec.edition}:%`}) as fixtures,
          (select count(*)::int from core.teams t where t.team_kind = 'national' and not exists (
            select 1 from core.national_team_profiles p where p.team_id = t.id)) as missing_profiles
      `;
      if (Number(check[0]?.missing_profiles) !== 0) throw new Error("national team missing profile");
      if (fullCoverage && Number(check[0]?.fixtures) !== item.spec.expectedFixtures) {
        throw new Error(`fixture coverage ${String(check[0]?.fixtures)} for ${item.spec.edition}`);
      }
      const scores = await target.sql<{ regulation: number; extra_time: number; shootouts: number }[]>`
        select
          count(distinct s.match_id) filter (where s.home_score_ft is not null)::int as regulation,
          count(distinct s.match_id) filter (where s.home_score_et is not null)::int as extra_time,
          count(distinct s.match_id) filter (where s.home_score_pen is not null)::int as shootouts
        from ingestion.external_entity_ids e
        join ingestion.source_provenance p on p.canonical_entity_id = e.canonical_entity_id and p.record_kind = 'match'
        join matches.match_scores s on s.match_id = p.record_id::uuid
        where e.provider_code = ${PROVIDER}
          and e.external_id like ${`${PROVIDER}:${COMPETITION.slug}:${item.spec.edition}:%`}
      `;
      if (
        Number(scores[0]?.regulation) !== item.edition.summary.regulationScores
        || Number(scores[0]?.extra_time) !== item.edition.summary.extraTimeScores
        || Number(scores[0]?.shootouts) !== item.edition.summary.shootoutScores
      ) {
        throw new Error(`score semantics mismatch for ${item.spec.edition}`);
      }
      results.push({
        edition: item.spec.edition,
        imported: true,
        classification: item.edition.classification,
        examined: item.edition.fixtures.length,
        inserted: saved.persisted.inserted,
        unchanged: saved.persisted.unchanged,
        updated: 0,
        deferred: saved.deferred.length,
        rejected: saved.rejected + saved.persisted.failed,
        elapsedMs: saved.elapsedMs,
        sqlRoundTrips: saved.sqlRoundTrips,
        matchesPerSecond: saved.elapsedMs > 0 ? Number(((saved.persisted.inserted / saved.elapsedMs) * 1000).toFixed(2)) : null,
        newTeams: saved.newTeams,
        newProfiles: saved.newProfiles,
        seasonAction: saved.seasonAction,
        competitionAction: saved.competitionAction,
        countryGaps: saved.countryGaps,
      });
      await appendFile(join(OPS, "phase64d2c2-edition-metrics.jsonl"), `${JSON.stringify({ at: new Date().toISOString(), target: testMode ? "test" : "primary", ...results.at(-1) })}\n`);
      if (item.spec.key === "2021") batchOnePassed = true;
    }
    const replaySource = parsed.find((item) => item.edition.classification !== "blocked");
    let replayInserted = 0;
    let replayProfiles = 0;
    if (replaySource) {
      const again = await persistEdition(target.sql, replaySource.spec, replaySource.edition, countries);
      replayInserted = again.persisted.inserted;
      replayProfiles = again.newProfiles;
      if (replayInserted !== 0 || again.newTeams !== 0 || again.newProfiles !== 0) {
        throw new Error(`replay created teams ${again.newTeams}, profiles ${again.newProfiles}, matches ${replayInserted}`);
      }
    }
    const sizeAfter = Number((await target.sql`select pg_database_size(current_database())::bigint as b`)[0]?.b ?? 0);
    const evidence = {
      phase: "6.4d.2c.2",
      at: new Date().toISOString(),
      ok: true,
      mode: testMode ? "test" : "production",
      approvals,
      results,
      replayInserted,
      replayProfiles,
      insertedMatches,
      newTeams,
      newProfiles,
      newCompetitions,
      newSeasons,
      records,
      elapsedMs: performance.now() - started,
      sqlBytesBefore: sizeBefore,
      sqlBytesAfter: sizeAfter,
      sqlGrowthBytes: sizeAfter - sizeBefore,
      neutralVenue: "Source files do not declare neutrality. The boolean column stores false. The read model keeps that state unknown.",
      stageId: "round_name is stored. match.stage_id stays null because the bulk writer has no stage column. Existing international stage_id values were not backfilled.",
      requests: inventory.requests,
    };
    await writeFile(join(OPS, testMode ? "phase64d2c2-test-rehearsal.json" : "phase64d2c2-import-evidence.json"), JSON.stringify(evidence, null, 2));
    if (!testMode) {
      const digests = await primary.sql`
        select
          (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex')
            from matches.matches where created_at < ${startedAt}::timestamptz) as matches,
          (select count(*)::int from matches.matches where created_at < ${startedAt}::timestamptz) as original_matches,
          (select count(*)::int from core.teams where team_kind = 'club') as clubs,
          (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.teams where team_kind = 'club') as club_digest,
          (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.teams where team_kind = 'national' and created_at < ${startedAt}::timestamptz) as national_teams,
          (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.players) as players,
          (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.coaches) as coaches
      `;
      const digest = digests[0] as Record<string, string | number>;
      if (
        digest.matches !== capacity.baseline.uuidDigests.matches
        || digest.club_digest !== capacity.baseline.uuidDigests.clubs
        || digest.national_teams !== capacity.baseline.uuidDigests.national_teams
        || digest.players !== capacity.baseline.uuidDigests.players
        || digest.coaches !== capacity.baseline.uuidDigests.coaches
        || Number(digest.clubs) !== EXPECTED.clubs
        || Number(digest.original_matches) !== EXPECTED.matches
      ) {
        throw new Error("original UUID digest or count changed");
      }
      const finalCounts = await primary.sql<Record<string, number>[]>`
        select
          (select count(*)::int from matches.matches) as matches,
          (select count(*)::int from matches.match_scores where home_score_ft is not null and away_score_ft is not null) as scored,
          (select count(*)::int from matches.matches) - (select count(*)::int from matches.match_scores where home_score_ft is not null and away_score_ft is not null) as without_regulation,
          (select count(*)::int from core.teams where team_kind = 'club') as clubs,
          (select count(*)::int from core.teams where team_kind = 'national') as national_teams,
          (select count(*)::int from core.national_team_profiles) as national_profiles,
          (select count(*)::int from core.competitions) as competitions,
          (select count(*)::int from core.competitions where is_archived = false) as active_competitions,
          (select count(*)::int from core.competition_seasons) as competition_seasons,
          (select count(*)::int from core.seasons) as core_seasons,
          (select count(*)::int from core.competition_participants) as participants,
          (select count(*)::int from matches.match_scores where home_score_et is not null) as extra_time,
          (select count(*)::int from matches.match_scores where home_score_pen is not null) as shootouts,
          (select count(*)::int from core.players) as players,
          (select count(*)::int from core.coaches) as coaches,
          (select count(*)::int from information_schema.tables
            where table_schema in ('app','core','matches','statistics','history','ingestion','system')
              and table_type = 'BASE TABLE') as application_tables
      `;
      const expectedFinal: Record<string, number> = {
        matches: 17_787,
        scored: 17_052,
        without_regulation: 735,
        clubs: 404,
        national_teams: 66,
        national_profiles: 66,
        competitions: 18,
        active_competitions: 17,
        competition_seasons: 78,
        core_seasons: 16,
        participants: 1_480,
        extra_time: 44,
        shootouts: 36,
        players: 951,
        coaches: 68,
        application_tables: 78,
      };
      const countDiffs = Object.entries(expectedFinal).filter(([key, value]) => Number(finalCounts[0]?.[key]) !== value);
      if (countDiffs.length > 0) {
        throw new Error(`post-import counts ${countDiffs.map(([key]) => `${key}:${String(finalCounts[0]?.[key])}`).join(",")}`);
      }
      const integrity = await primary.sql<{ duplicate_fixtures: number; missing_profiles: number; new_codes: number }[]>`
        select
          (select count(*)::int from (
            select external_id from ingestion.external_entity_ids
            where provider_code = ${PROVIDER} and external_id like 'openfootball:copa-america:%'
            group by external_id having count(*) > 1
          ) duplicates) as duplicate_fixtures,
          (select count(*)::int from core.teams t
            where t.team_kind = 'national'
              and not exists (select 1 from core.national_team_profiles p where p.team_id = t.id)) as missing_profiles,
          (select count(*)::int from core.national_team_profiles where fifa_code in ('BOL', 'PAR', 'VEN', 'JAM')) as new_codes
      `;
      if (Number(integrity[0]?.duplicate_fixtures) !== 0 || Number(integrity[0]?.missing_profiles) !== 0 || Number(integrity[0]?.new_codes) !== 4) {
        throw new Error("post-import identity check failed");
      }
      let backup: Record<string, unknown> | null = null;
      if (insertedMatches > 0) {
        const prepared = await prepareDatabaseBackup({
          connectionString: primary.directUrl,
          label: "phase64d2c2-copa-america-history",
          source: "neon_primary",
          databaseBytes: sizeAfter,
          migrationHashes: [...MIGRATION_HASHES],
          uploadToR2: true,
          ownerUploadApproval: true,
        });
        const body = await readFile(prepared.localDumpPath);
        const localSha256 = createHash("sha256").update(body).digest("hex");
        const downloadVerification = await verifyBackupObjectChecksum({
          objectKey: prepared.objectKey,
          expectedSha256: prepared.manifest.checksum,
        });
        backup = {
          newDumpCreated: true,
          objectKey: prepared.objectKey,
          checksumSha256: prepared.manifest.checksum,
          localSha256,
          byteSize: prepared.manifest.byteSize,
          downloadVerification,
          backupRecoverable: false,
          reason: "No isolated restore of this dump is authorized in this phase.",
        };
        await writeFile(join(OPS, "phase64d2c2-backup-evidence.json"), JSON.stringify({ phase: "6.4d.2c.2", at: new Date().toISOString(), ...backup }, null, 2));
      }
      await writeFile(join(OPS, "phase64d2c2-import-evidence.json"), JSON.stringify({
        ...evidence,
        productionFootballWrites: insertedMatches,
        stopped: false,
        counts: finalCounts[0],
        backup,
        originalUuidDigestsPreserved: true,
      }, null, 2));
    }
    console.log(JSON.stringify({
      ok: true,
      mode: testMode ? "test" : "production",
      insertedMatches,
      newTeams,
      newProfiles,
      records,
      growth: sizeAfter - sizeBefore,
      elapsedMs: Math.round(performance.now() - started),
      results,
    }));
  } finally {
    await primary.end();
    await test.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
