/**
 * Phase 6.4D.2B international tournament import.
 * --test writes only to the explicit TEST handle.
 * --execute writes production after the capacity evidence gates pass.
 * Without either flag, the command validates datasets and writes no football rows.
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
import { insertIdentityProvenance } from "../src/lib/ingestion/identity-provenance";
import { bulkPersistMatches, type BulkMatchInput } from "../src/lib/ingestion/persistence/bulk-match-persist";
import { prepareDatabaseBackup, verifyBackupObjectChecksum } from "../src/lib/ingestion/backup-ops";
import { resolveAssociation, type Association } from "../src/lib/football/fifa-associations";
import { assertAllPhase64d2bApprovals } from "./phase64d2b/approvals";
import { EDITIONS, readEdition, type EditionSpec } from "./phase64d2b/editions";
import {
  EXPECTED_BASELINE,
  MAX_INGESTION_RECORDS,
  MAX_NATIONAL_TEAMS,
  MAX_PRIMARY_SQL_BYTES,
  MAX_PRODUCTION_MATCHES,
  MAX_TEST_SQL_BYTES,
  PRIOR_BACKUP,
  PROVIDER,
} from "./phase64d2b/scope";

const OPS = join(process.cwd(), "docs", "ops");
const HOME_NATIONS = new Set(["ENG", "SCO", "WAL", "NIR"]);

type EditionResult = {
  key: string;
  classification: string;
  imported: boolean;
  examined: number;
  inserted: number;
  unchanged: number;
  deferred: number;
  rejected: number;
  elapsedMs: number;
  sqlRoundTrips: number;
  counts: Record<string, unknown>;
};

async function countryMap(sql: postgres.Sql) {
  const rows = await sql<{ id: string; name: string }[]>`select id::text, name from core.countries`;
  return new Map(rows.map((row) => [row.name.trim().toLowerCase(), row.id]));
}

async function persistEdition(sql: postgres.Sql, spec: EditionSpec, parsed: Awaited<ReturnType<typeof readEdition>>, countries: Map<string, string>) {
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
  const teamIds = new Map<string, string>();
  const summary = await sql.begin(async (tx) => {
    const confRows = await tx<{ code: string; id: string }[]>`select upper(code) as code, id::text from core.confederations`;
    sqlRoundTrips += 1;
    const confederations = new Map(confRows.map((row) => [row.code, row.id]));
    const competitionKey = `competition:${spec.competitionSlug}`;
    const existingCompetition = await tx<{ id: string; entity_id: string }[]>`
      select id::text, entity_id::text from core.competitions where slug = ${spec.competitionSlug} limit 1
    `;
    sqlRoundTrips += 1;
    let competitionId = existingCompetition[0]?.id ?? null;
    if (!competitionId) {
      const registry = await tx<{ id: string }[]>`
        insert into core.entity_registry (entity_kind, canonical_key, slug, display_name, metadata)
        values (
          'competition', ${competitionKey}, ${spec.competitionSlug}, ${spec.competitionName},
          ${tx.json({ scope: "international", gender: "male", age: "senior" })}
        )
        on conflict (canonical_key) do update set updated_at = now()
        returning id::text
      `;
      const inserted = await tx<{ id: string }[]>`
        insert into core.competitions (
          entity_id, slug, name, short_name, competition_type, format, country_id, confederation_id, gender
        ) values (
          ${registry[0]!.id}::uuid, ${spec.competitionSlug}, ${spec.competitionName}, ${spec.edition === "2014" ? spec.competitionName : spec.competitionName},
          'international', 'tournament', null,
          ${spec.confederationCode ? confederations.get(spec.confederationCode) ?? null : null}::uuid,
          'male'
        )
        on conflict (slug) do nothing
        returning id::text
      `;
      sqlRoundTrips += 2;
      records += 2;
      competitionId = inserted[0]?.id ?? (await tx<{ id: string }[]>`select id::text from core.competitions where slug = ${spec.competitionSlug}`)[0]?.id ?? null;
    }
    if (!competitionId) throw new Error(`competition missing ${spec.competitionSlug}`);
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
    const seasonName = spec.competitionSlug === "fifa-world-cup" ? `FIFA World Cup ${spec.edition}` : `UEFA Euro ${spec.edition}`;
    const competitionSeason = await tx<{ id: string }[]>`
      insert into core.competition_seasons (competition_id, season_id, name, is_current, rules_json)
      values (
        ${competitionId}::uuid, ${seasonId}::uuid, ${seasonName}, false,
        ${tx.json({ officialEdition: spec.edition, kickoffYearDefinesEdition: false, source: PROVIDER })}
      )
      on conflict (competition_id, season_id) do nothing
      returning id::text
    `;
    sqlRoundTrips += 1;
    const competitionSeasonId = competitionSeason[0]?.id ?? (await tx<{ id: string }[]>`
      select id::text from core.competition_seasons where competition_id = ${competitionId}::uuid and season_id = ${seasonId}::uuid
    `)[0]!.id;
    if (competitionSeason[0]) records += 1;
    const stageCodes = ["group", "round_of_16", "quarterfinal", "semifinal", "third_place", "final"];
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
    let newTeams = 0;
    let newProfiles = 0;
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
        evidence: { fifaCode: association.fifaCode, associationName: association.name, source: "openfootball-text" },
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
    return { competitionSeasonId, teamIds, newTeams, newProfiles, seasonAction, records, sqlRoundTrips };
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
    if (fixture.scoreStatus === "deferred") deferred.push(`${spec.edition}:${home.fifaCode}:${away.fifaCode}:${fixture.deferReason}`);
    rows.push({
      competitionSeasonId: summary.competitionSeasonId,
      homeTeamId: homeId,
      awayTeamId: awayId,
      status: "finished",
      kickoffAt: fixture.kickoffAt,
      kickoffPrecision: fixture.kickoffPrecision === "unknown" ? "date" : fixture.kickoffPrecision,
      roundName: fixture.roundName,
      matchday: fixture.matchday,
      homeScoreFt: fixture.scores.homeFt,
      awayScoreFt: fixture.scores.awayFt,
      homeScoreEt: fixture.scores.homeEt,
      awayScoreEt: fixture.scores.awayEt,
      homeScorePen: fixture.scores.homePen,
      awayScorePen: fixture.scores.awayPen,
      isNeutralVenue: null,
      providerCode: PROVIDER,
      externalId: `${PROVIDER}:${spec.competitionSlug}:${spec.edition}:${fixture.date}:${home.fifaCode}:${away.fifaCode}`,
    });
  }
  const persisted = await bulkPersistMatches({ sql, rows, phaseLabel: "6.4d.2b" });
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

async function main() {
  const approvals = assertAllPhase64d2bApprovals();
  const testMode = process.argv.includes("--test");
  const execute = process.argv.includes("--execute");
  const inventory = JSON.parse(await readFile(join(OPS, "phase64d2b-dataset-inventory.json"), "utf8")) as {
    revisions: { worldcup: string | null; euro: string | null };
  };
  const capacity = JSON.parse(await readFile(join(OPS, "phase64d2b-capacity-evidence.json"), "utf8")) as {
    gates: { A: boolean; B: boolean; F: boolean };
    uuidDigests: { matches: string; clubs: string; players: string; coaches: string };
  };
  if (!capacity.gates.A || !capacity.gates.B || !capacity.gates.F) throw new Error("preflight gates A, B or F failed");
  const revisions = inventory.revisions;
  const parsed = [];
  for (const spec of EDITIONS) parsed.push({ spec, edition: await readEdition(spec, revisions) });
  await mkdir(OPS, { recursive: true });
  await writeFile(join(OPS, "phase64d2b-parser-validation.json"), JSON.stringify({
    phase: "6.4d.2b",
    at: new Date().toISOString(),
    editions: parsed.map(({ spec, edition }) => ({
      key: spec.key,
      classification: edition.classification,
      counts: edition.counts,
      files: edition.files.map(({ relativePath, sha256, byteSize, revision, fixtures, errors }) => ({
        relativePath, sha256, byteSize, revision, license: "CC0-1.0", fixtures, errors,
      })),
    })),
  }, null, 2));
  if (!execute && !testMode) {
    console.log(JSON.stringify({ ok: true, mode: "validate", editions: parsed.map(({ edition }) => ({ key: edition.key, classification: edition.classification, counts: edition.counts })) }));
    return;
  }
  const { primary, test } = openPrimaryAndTestTargets();
  const target: DatabaseTargetHandle = testMode ? test : primary;
  if (!testMode && target.identity.hostFingerprint.includes("holy-rice")) throw new Error("production target resolved to TEST");
  if (testMode && target.identity.hostFingerprint.includes("blue-frog")) throw new Error("TEST target resolved to primary");
  const started = performance.now();
  const startedAt = new Date().toISOString();
  const sizeBefore = Number((await target.sql`select pg_database_size(current_database())::bigint as b`)[0]?.b ?? 0);
  const results: EditionResult[] = [];
  let insertedMatches = 0;
  let newTeams = 0;
  let records = 0;
  try {
    const countries = await countryMap(target.sql);
    let batchOneChecked = false;
    for (const item of parsed) {
      if (!item.edition.structureOk || item.edition.classification === "blocked") {
        results.push({
          key: item.spec.key, classification: item.edition.classification, imported: false,
          examined: item.edition.fixtures.length, inserted: 0, unchanged: 0, deferred: item.edition.fixtures.length,
          rejected: item.edition.fixtures.length, elapsedMs: 0, sqlRoundTrips: 0, counts: item.edition.counts,
        });
        continue;
      }
      if (insertedMatches + item.edition.fixtures.length > MAX_PRODUCTION_MATCHES) throw new Error("match ceiling");
      if (newTeams > MAX_NATIONAL_TEAMS) throw new Error("national team ceiling");
      if (records > MAX_INGESTION_RECORDS) throw new Error("ingestion ceiling");
      const sizeNow = Number((await target.sql`select pg_database_size(current_database())::bigint as b`)[0]?.b ?? 0);
      const ceiling = testMode ? MAX_TEST_SQL_BYTES : MAX_PRIMARY_SQL_BYTES;
      if (sizeNow - sizeBefore > ceiling) throw new Error("sql growth ceiling");
      const saved = await persistEdition(target.sql, item.spec, item.edition, countries);
      insertedMatches += saved.persisted.inserted;
      newTeams += saved.newTeams;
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
      results.push({
        key: item.spec.key,
        classification: item.edition.classification,
        imported: true,
        examined: item.edition.fixtures.length,
        inserted: saved.persisted.inserted,
        unchanged: saved.persisted.unchanged,
        deferred: saved.deferred.length,
        rejected: saved.rejected + saved.persisted.failed,
        elapsedMs: saved.elapsedMs,
        sqlRoundTrips: saved.sqlRoundTrips,
        counts: { ...item.edition.counts, newTeams: saved.newTeams, newProfiles: saved.newProfiles, seasonAction: saved.seasonAction },
      });
      await appendFile(join(OPS, "phase64d2b-edition-metrics.jsonl"), `${JSON.stringify({ at: new Date().toISOString(), target: testMode ? "test" : "primary", ...results.at(-1) })}\n`);
      if (!batchOneChecked && item.spec.key === "worldcup-2014") {
        batchOneChecked = true;
        const check = await target.sql`
          select
            (select count(*)::int from core.teams where team_kind = 'national') as national_teams,
            (select count(*)::int from core.national_team_profiles) as profiles,
            (select count(*)::int from core.teams t where t.team_kind = 'national' and not exists (
              select 1 from core.national_team_profiles p where p.team_id = t.id)) as missing_profiles
        `;
        if (Number(check[0]?.missing_profiles) !== 0) throw new Error("national team missing profile after batch 1");
      }
    }
    const replay = results.find((result) => result.imported);
    let replayInserted = 0;
    if (replay) {
      const first = parsed.find((item) => item.spec.key === replay.key)!;
      const again = await persistEdition(target.sql, first.spec, first.edition, countries);
      replayInserted = again.persisted.inserted;
      if (replayInserted !== 0) throw new Error(`replay inserted ${replayInserted}`);
    }
    const sizeAfter = Number((await target.sql`select pg_database_size(current_database())::bigint as b`)[0]?.b ?? 0);
    const evidence = {
      phase: "6.4d.2b",
      at: new Date().toISOString(),
      mode: testMode ? "test" : "production",
      approvals,
      results,
      replayInserted,
      insertedMatches,
      newTeams,
      records,
      elapsedMs: performance.now() - started,
      sqlBytesBefore: sizeBefore,
      sqlBytesAfter: sizeAfter,
      sqlGrowthBytes: sizeAfter - sizeBefore,
      neutralVenue: "Source files do not mark neutrality. is_neutral_venue stays false because that column cannot store unknown.",
    };
    await writeFile(join(OPS, testMode ? "phase64d2b-test-rehearsal.json" : "phase64d2b-import-evidence.json"), JSON.stringify(evidence, null, 2));
    if (!testMode) {
      const digests = await primary.sql`
        select
          (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex')
            from matches.matches where created_at < ${startedAt}::timestamptz) as matches,
          (select count(*)::int from matches.matches where created_at < ${startedAt}::timestamptz) as original_matches,
          (select count(*)::int from core.teams where team_kind = 'club') as clubs,
          (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.teams where team_kind = 'club') as club_digest,
          (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.players) as players,
          (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.coaches) as coaches
      `;
      const digest = digests[0] as { matches: string; original_matches: number; clubs: number; club_digest: string; players: string; coaches: string };
      if (digest.matches !== capacity.uuidDigests.matches || digest.club_digest !== capacity.uuidDigests.clubs || digest.players !== capacity.uuidDigests.players || digest.coaches !== capacity.uuidDigests.coaches) {
        throw new Error("original match, club, player or coach UUIDs changed");
      }
      if (Number(digest.clubs) !== EXPECTED_BASELINE.clubs || Number(digest.original_matches) !== EXPECTED_BASELINE.matches) {
        throw new Error("original club or match count changed");
      }
      let backup: Record<string, unknown> = { newDumpCreated: false, backupRecoverable: false, retained: PRIOR_BACKUP };
      if (insertedMatches > 0) {
        const migrationRows = await primary.sql`select hash from drizzle.__drizzle_migrations order by created_at`;
        const prepared = await prepareDatabaseBackup({
          connectionString: primary.directUrl,
          label: "phase64d2b-international-history",
          source: "neon_primary",
          databaseBytes: sizeAfter,
          migrationHashes: migrationRows.map((row) => String(row.hash)),
          uploadToR2: true,
          ownerUploadApproval: true,
        });
        const body = await readFile(prepared.localDumpPath);
        const downloadVerification = await verifyBackupObjectChecksum({
          objectKey: prepared.objectKey,
          expectedSha256: prepared.manifest.checksum,
        });
        backup = {
          newDumpCreated: true,
          objectKey: prepared.objectKey,
          checksumSha256: prepared.manifest.checksum,
          localSha256: createHash("sha256").update(body).digest("hex"),
          byteSize: prepared.manifest.byteSize,
          downloadVerification,
          backupRecoverable: false,
        };
        await writeFile(join(OPS, "phase64d2b-backup-evidence.json"), JSON.stringify({ phase: "6.4d.2b", ...backup }, null, 2));
      }
      await writeFile(join(OPS, "phase64d2b-import-evidence.json"), JSON.stringify({ ...evidence, backup, digests: digest }, null, 2));
    }
    console.log(JSON.stringify({ ok: true, mode: testMode ? "test" : "production", insertedMatches, newTeams, records, growth: sizeAfter - sizeBefore, results: results.map((result) => ({ key: result.key, classification: result.classification, inserted: result.inserted, unchanged: result.unchanged, deferred: result.deferred })) }));
  } finally {
    await primary.end();
    await test.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
