/**
 * Phase 6.4D.1-F: attach four verified Football-Data.org club mappings
 * and persist the deferred Champions League fixtures. No new clubs.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { assertAllPhase64d1fApprovals } from "./phase64d1f/approvals";
import { decideClubIdentity, type IdentityCandidate } from "./phase64d1f/identity";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { withExplicitDb } from "../src/lib/db/client";
import { bulkPersistMatches, type BulkMatchInput } from "../src/lib/ingestion/persistence/bulk-match-persist";
import { batchInsertClubsWithProfiles } from "../src/lib/ingestion/persistence/batch-club-insert";
import { upsertSyncCheckpoint } from "../src/lib/db/repositories/ingestion-ops";
import { parseEndpointIdentity } from "../src/lib/db/test-branch";
import { prepareDatabaseBackup, verifyBackupObjectChecksum } from "../src/lib/ingestion/backup-ops";
import { insertIdentityProvenance } from "../src/lib/ingestion/identity-provenance";
import { withDatabaseName } from "../src/lib/ingestion/restore-target";
import postgres from "postgres";
import {
  APPROVED_CLUBS,
  BACKUP_OBJECT_KEY,
  BACKUP_SHA256,
  CL_DATASETS,
  EXPECTED_BASELINE,
  EXPECTED_MIGRATION_HASHES,
  MAX_MATCHES,
  MAX_NEW_CLUBS,
  MAX_NEW_MAPPINGS,
  MAX_STORAGE_BYTES,
  RESUME_PHASE,
  RESTORE_DATABASE,
} from "./phase64d1f/scope";

const OPS = join(process.cwd(), "docs", "ops");
const CACHE = join(process.cwd(), ".tmp", "phase64d1");
type Sql = import("postgres").Sql;

type Norm = {
  team1: string;
  team2: string;
  homeProviderId: string | null;
  awayProviderId: string | null;
  externalId: string;
  roundName: string | null;
  kickoffAt: string;
  kickoffPrecision: "exact" | "date";
  homeFt: number | null;
  awayFt: number | null;
  homeEt: number | null;
  awayEt: number | null;
  homePen: number | null;
  awayPen: number | null;
  status: string;
  provider: string;
  neutral: boolean;
  stage: string;
};

function numeric(externalId: string | null) {
  return externalId?.split(":").pop() ?? null;
}

async function cleanupRehearsal(sql: Sql, prefix: string, matchIds: string[]) {
  if (matchIds.length) {
    const entities = await sql`
      select id::text from core.entity_registry
      where metadata->>'matchId' = any(${matchIds}::text[])
    `;
    const entityIds = entities.map((row) => String(row.id));
    if (entityIds.length) {
      await sql`delete from ingestion.source_provenance where canonical_entity_id = any(${entityIds}::uuid[])`;
      await sql`delete from ingestion.external_entity_ids where canonical_entity_id = any(${entityIds}::uuid[])`;
    }
    await sql`delete from matches.match_status_history where match_id = any(${matchIds}::uuid[])`;
    await sql`delete from matches.match_scores where match_id = any(${matchIds}::uuid[])`;
    await sql`delete from matches.matches where id = any(${matchIds}::uuid[])`;
    if (entityIds.length) {
      await sql`delete from core.entity_registry where id = any(${entityIds}::uuid[])`;
    }
  }
  await sql`delete from ingestion.sync_checkpoints where workload like ${`${prefix}%`}`;
  const teams = await sql`select id::text, entity_id::text from core.teams where slug like ${`${prefix}%`}`;
  const teamIds = teams.map((row) => String(row.id));
  const teamEntities = teams.map((row) => String(row.entity_id));
  if (teamEntities.length) {
    await sql`delete from ingestion.source_provenance where canonical_entity_id = any(${teamEntities}::uuid[])`;
    await sql`delete from ingestion.external_entity_ids where canonical_entity_id = any(${teamEntities}::uuid[])`;
  }
  if (teamIds.length) {
    await sql`delete from core.competition_participants where team_id = any(${teamIds}::uuid[])`;
    await sql`delete from core.club_profiles where team_id = any(${teamIds}::uuid[])`;
    await sql`delete from core.teams where id = any(${teamIds}::uuid[])`;
  }
  if (teamEntities.length) {
    await sql`delete from core.entity_registry where id = any(${teamEntities}::uuid[])`;
  }
  await sql`delete from core.competition_seasons where name like ${`${prefix}%`}`;
  const comps = await sql`select entity_id::text from core.competitions where slug like ${`${prefix}%`}`;
  await sql`delete from core.competitions where slug like ${`${prefix}%`}`;
  await sql`delete from core.seasons where label like ${`${prefix}%`}`;
  const compEntities = comps.map((row) => String(row.entity_id));
  if (compEntities.length) {
    await sql`delete from core.entity_registry where id = any(${compEntities}::uuid[])`;
  }
}

async function rehearse(sql: Sql) {
  const suffix = "64d1f";
  await sql.begin(async (tx) => {
    const club = await tx`
      insert into core.entity_registry (entity_kind, canonical_key, slug, display_name, status)
      values ('club', ${`club:phase64d1f-${suffix}`}, ${`phase64d1f-${suffix}`}, 'Phase 64D1F Synthetic', 'active')
      returning id::text
    `;
    const team = await tx`
      insert into core.teams (entity_id, team_kind, slug, name, country_id, status)
      values (${String(club[0]!.id)}::uuid, 'club', ${`phase64d1f-${suffix}`}, 'Phase 64D1F Synthetic', null, 'active')
      returning id::text
    `;
    await tx`
      insert into ingestion.external_entity_ids (provider_code, entity_kind, external_id, canonical_entity_id)
      values ('football_data', 'club', ${`synthetic-${suffix}`}, ${String(club[0]!.id)}::uuid)
    `;
    const replay = await tx`
      insert into ingestion.external_entity_ids (provider_code, entity_kind, external_id, canonical_entity_id)
      values ('football_data', 'club', ${`synthetic-${suffix}`}, ${String(club[0]!.id)}::uuid)
      on conflict (provider_code, entity_kind, external_id) do nothing
      returning id
    `;
    if (replay.length !== 0) throw new Error("duplicate mapping replay inserted a row");
    const other = await tx`
      insert into core.entity_registry (entity_kind, canonical_key, slug, display_name, status)
      values ('club', ${`club:phase64d1f-${suffix}-b`}, ${`phase64d1f-${suffix}-b`}, 'Phase 64D1F Other', 'active')
      returning id::text
    `;
    const stolen = await tx`
      insert into ingestion.external_entity_ids (provider_code, entity_kind, external_id, canonical_entity_id)
      values ('football_data', 'club', ${`synthetic-${suffix}`}, ${String(other[0]!.id)}::uuid)
      on conflict (provider_code, entity_kind, external_id) do nothing
      returning id
    `;
    if (stolen.length !== 0) throw new Error("mapping was reassigned");
    if (!team[0]) throw new Error("synthetic club missing");
    throw new Error("ROLLBACK_REHEARSAL");
  }).catch((error: unknown) => {
    if (error instanceof Error && error.message === "ROLLBACK_REHEARSAL") return;
    throw error;
  });
  const left = await sql`
    select count(*)::int as n from core.teams where slug = ${`phase64d1f-${suffix}`}
  `;
  if (Number(left[0]?.n) !== 0) throw new Error("TEST rollback left a synthetic club");
  const nameOnly = decideClubIdentity({
    fdName: "Example FC",
    fdId: "1",
    expectedIso2: "ES",
    candidates: [{ id: "x", name: "Example FC", iso2: "ES", competitionSlugs: [] }],
    fdIdOwnerId: null,
    openFootballCountry: null,
    domesticExternalId: null,
  });
  const mismatch = decideClubIdentity({
    fdName: "Example FC",
    fdId: "1",
    expectedIso2: "ES",
    candidates: [{ id: "x", name: "Example FC", iso2: "BE", competitionSlugs: ["jupiler-pro-league"] }],
    fdIdOwnerId: null,
    openFootballCountry: "ESP",
    domesticExternalId: "club:be:example fc",
  });
  if (nameOnly.decision !== "defer" || mismatch.reason !== "country_mismatch") {
    throw new Error("identity rehearsal rejected the wrong case");
  }

  const prefix = `p64d1f${Date.now().toString(36)}`;
  const matchIds: string[] = [];
  try {
    const country = await sql`select id::text from core.countries limit 1`;
    const countryId = String(country[0]!.id);
    const season = await sql`
      insert into core.seasons (label, start_year, end_year)
      values (${`${prefix}-s`}, 2091, 2092)
      returning id::text
    `;
    const compEnt = await sql`
      insert into core.entity_registry (entity_kind, canonical_key, display_name)
      values ('competition', ${`competition:${prefix}`}, ${`${prefix} league`})
      returning id::text
    `;
    const comp = await sql`
      insert into core.competitions (entity_id, slug, name, competition_type, country_id)
      values (${String(compEnt[0]!.id)}::uuid, ${`${prefix}-league`}, ${`${prefix} league`}, 'league', ${countryId}::uuid)
      returning id::text
    `;
    const cs = await sql`
      insert into core.competition_seasons (competition_id, season_id, name, is_current)
      values (${String(comp[0]!.id)}::uuid, ${String(season[0]!.id)}::uuid, ${`${prefix} 2091`}, false)
      returning id::text
    `;
    const clubs = await batchInsertClubsWithProfiles({
      sql,
      rows: [
        { name: `${prefix} Home`, slug: `${prefix}-home`, countryId },
        { name: `${prefix} Away`, slug: `${prefix}-away`, countryId },
        { name: `${prefix} Blocked`, slug: `${prefix}-blocked`, countryId },
      ],
    });
    if (clubs.insertedTeams !== 3) throw new Error("TEST rehearsal did not create three synthetic clubs");
    const [homeId, awayId, blockedId] = clubs.teamIds;
    const homeMap = await sql`
      select count(*)::int as n
      from ingestion.external_entity_ids e
      join core.teams t on t.entity_id = e.canonical_entity_id
      where t.id = ${homeId}::uuid and e.provider_code = 'football_data' and e.entity_kind = 'club'
    `;
    if (Number(homeMap[0]?.n) !== 0) throw new Error("synthetic club already had a provider mapping");
    const homeFd = `${prefix}-home-fd`;
    const awayFd = `${prefix}-away-fd`;
    const blockedFd = `${prefix}-blocked-fd`;
    if ((await attachMapping(sql, homeId!, homeFd, { rehearsal: true, club: "home" })) !== 1) {
      throw new Error("correct mapping attachment failed");
    }
    if ((await attachMapping(sql, homeId!, homeFd, { rehearsal: true, club: "home-replay" })) !== 0) {
      throw new Error("duplicate mapping replay inserted a durable row");
    }
    const mapped = new Set([homeFd]);
    const ready = (home: string, away: string) => mapped.has(home) && mapped.has(away);
    const deferredExt = `${prefix}-deferred`;
    const persistedExt = `${prefix}-persisted`;
    if (ready(homeFd, awayFd) || ready(homeFd, blockedFd)) {
      throw new Error("unmapped opponent was treated as resolved");
    }
    await sql`
      insert into ingestion.sync_checkpoints (workload, provider, status, coverage_json, last_success_at)
      values (
        ${`${prefix}_original`},
        'football_data',
        'completed',
        ${sql.json({ remainingDeferredIds: [deferredExt, persistedExt], completedCheckpointIsNotFullSourceCoverage: true })},
        now()
      )
    `;
    const original = await sql`
      select status, coverage_json from ingestion.sync_checkpoints where workload = ${`${prefix}_original`}
    `;
    const remaining = (original[0]?.coverage_json as { remainingDeferredIds?: string[] } | null)?.remainingDeferredIds ?? [];
    if (String(original[0]?.status) !== "completed" || remaining.length !== 2) {
      throw new Error("completed checkpoint was treated as full source coverage");
    }
    if ((await attachMapping(sql, awayId!, awayFd, { rehearsal: true, club: "away" })) !== 1) {
      throw new Error("away mapping attachment failed");
    }
    mapped.add(awayFd);
    if (!ready(homeFd, awayFd) || ready(homeFd, blockedFd)) {
      throw new Error("partial identity resolution was wrong");
    }
    const seasonId = String(cs[0]!.id);
    const row: BulkMatchInput = {
      competitionSeasonId: seasonId,
      homeTeamId: homeId!,
      awayTeamId: awayId!,
      status: "finished",
      kickoffAt: "2091-09-16T19:00:00.000Z",
      kickoffPrecision: "exact",
      roundName: "Rehearsal",
      homeScoreFt: 2,
      awayScoreFt: 1,
      homeScoreEt: 3,
      awayScoreEt: 1,
      homeScorePen: 4,
      awayScorePen: 3,
      providerCode: "football_data",
      externalId: persistedExt,
    };
    const first = await bulkPersistMatches({ sql, rows: [row], chunkSize: 1, phaseLabel: "6.4d1f-rehearse" });
    if (first.inserted !== 1 || !first.matchIds[0]) throw new Error("deferred fixture was not persisted on TEST");
    matchIds.push(first.matchIds[0]);
    const replay = await bulkPersistMatches({ sql, rows: [row], chunkSize: 1, phaseLabel: "6.4d1f-rehearse" });
    if (replay.inserted !== 0 || replay.unchanged !== 1) throw new Error("existing fixture replay was not unchanged");
    const stored = await sql`
      select home_score_ft, away_score_ft, home_score_et, away_score_et, home_score_pen, away_score_pen, winner_team_id
      from matches.match_scores where match_id = ${first.matchIds[0]}::uuid
    `;
    if (
      Number(stored[0]?.home_score_ft) !== 2 ||
      Number(stored[0]?.away_score_ft) !== 1 ||
      Number(stored[0]?.home_score_et) !== 3 ||
      Number(stored[0]?.away_score_et) !== 1 ||
      Number(stored[0]?.home_score_pen) !== 4 ||
      Number(stored[0]?.away_score_pen) !== 3 ||
      stored[0]?.winner_team_id != null
    ) throw new Error("TEST score semantics drifted");
    if (blockedId == null) throw new Error("blocked club missing");
    await sql`
      insert into ingestion.sync_checkpoints (workload, provider, status, coverage_json, last_success_at)
      values (
        ${`${prefix}_finalization`},
        'football_data',
        'completed',
        ${sql.json({
          datasetVersion: "deferred_fixtures_remaining",
          persistedMatchIds: [persistedExt],
          remainingDeferredIds: [deferredExt],
        })},
        now()
      )
    `;
    const finalized = await sql`
      select status, coverage_json from ingestion.sync_checkpoints where workload = ${`${prefix}_finalization`}
    `;
    const stillDeferred = (finalized[0]?.coverage_json as { remainingDeferredIds?: string[] } | null)?.remainingDeferredIds ?? [];
    if (String(finalized[0]?.status) !== "completed" || stillDeferred[0] !== deferredExt) {
      throw new Error("finalization checkpoint was not durable on TEST");
    }
  } finally {
    await cleanupRehearsal(sql, prefix, matchIds);
  }
  const leftover = await sql`select count(*)::int as n from core.teams where slug like ${`${prefix}%`}`;
  if (Number(leftover[0]?.n) !== 0) throw new Error("TEST rehearsal left synthetic clubs");
}

async function attachMapping(sql: Sql, clubId: string, fdId: string, evidence: Record<string, unknown>) {
  const team = await sql`select entity_id::text from core.teams where id = ${clubId}::uuid`;
  const entityId = String(team[0]!.entity_id);
  const owner = await sql`
    select canonical_entity_id::text from ingestion.external_entity_ids
    where provider_code = 'football_data' and entity_kind = 'club' and external_id = ${fdId}
    limit 1
  `;
  if (owner[0] && String(owner[0].canonical_entity_id) !== entityId) {
    throw new Error(`mapping conflict for ${fdId}`);
  }
  return sql.begin(async (tx) => {
    const inserted = await tx`
      insert into ingestion.external_entity_ids (provider_code, entity_kind, external_id, canonical_entity_id)
      values ('football_data', 'club', ${fdId}, ${entityId}::uuid)
      on conflict (provider_code, entity_kind, external_id) do nothing
      returning id
    `;
    await insertIdentityProvenance(tx, {
      canonicalEntityId: entityId,
      recordKind: "club_identity",
      recordId: fdId,
      providerCode: "football_data",
      evidence,
    });
    return inserted.length;
  });
}

async function verifyBatch(sql: Sql, rows: BulkMatchInput[]) {
  const ids = rows.map((row) => row.externalId).filter((id): id is string => Boolean(id));
  const stored = await sql`
    select e.external_id, s.home_score_ft, s.away_score_ft, s.home_score_et, s.away_score_et,
           s.home_score_pen, s.away_score_pen, s.winner_team_id, m.kickoff_precision, m.round_name
    from ingestion.external_entity_ids e
    join core.entity_registry er on er.id = e.canonical_entity_id
    join matches.matches m on m.id = (er.metadata->>'matchId')::uuid
    join matches.match_scores s on s.match_id = m.id
    where e.provider_code = 'football_data' and e.entity_kind = 'match'
      and e.external_id = any(${ids}::text[])
  `;
  const byId = new Map(stored.map((row) => [String(row.external_id), row]));
  const mismatches: string[] = [];
  for (const row of rows) {
    const found = row.externalId ? byId.get(row.externalId) : undefined;
    const same = (left: unknown, right: number | null | undefined) =>
      (left == null ? null : Number(left)) === (right ?? null);
    if (
      !found ||
      !same(found.home_score_ft, row.homeScoreFt) ||
      !same(found.away_score_ft, row.awayScoreFt) ||
      !same(found.home_score_et, row.homeScoreEt) ||
      !same(found.away_score_et, row.awayScoreEt) ||
      !same(found.home_score_pen, row.homeScorePen) ||
      !same(found.away_score_pen, row.awayScorePen) ||
      found.winner_team_id != null
    ) mismatches.push(String(row.externalId));
  }
  return mismatches;
}

async function main() {
  const started = Date.now();
  const approvals = assertAllPhase64d1fApprovals();
  const read = (name: string) => existsSync(join(OPS, name)) ? JSON.parse(readFileSync(join(OPS, name), "utf8")) : null;
  const capacity = read("phase64d1f-capacity-evidence.json") as { gateF?: { ok?: boolean; resume?: string }; gateA?: { ok?: boolean } } | null;
  const restore = read("phase64d1f-restore-evidence.json") as { backupRecoverable?: boolean; checksumSha256?: string } | null;
  const quality = read("phase64d1f-preimport-quality.json") as { ok?: boolean; resume?: string } | null;
  const identity = read("phase64d1f-club-identity-evidence.json") as { decisions?: Array<{ name: string; fdId: string; decision: { decision: string; clubId: string | null } }> } | null;
  const gates = [
    { id: "A", ok: Boolean(capacity?.gateA?.ok) },
    { id: "B", ok: restore?.backupRecoverable === true && restore.checksumSha256 === BACKUP_SHA256 },
    { id: "C", ok: Boolean(identity?.decisions?.length) },
    { id: "D", ok: existsSync(join(OPS, "phase64a-match-benchmark.json")) },
    { id: "E", ok: Boolean(capacity?.gateF?.ok) && (identity?.decisions ?? []).some((row) => row.decision.decision === "attach") },
    { id: "F", ok: capacity?.gateF?.ok === true && capacity.gateF.resume === RESUME_PHASE },
    { id: "G", ok: quality?.ok === true && quality.resume === RESUME_PHASE },
  ];
  if (!gates.every((gate) => gate.ok)) {
    const blocked = { phase: RESUME_PHASE, productionWrites: false, approvals, gates };
    await mkdir(OPS, { recursive: true });
    await writeFile(join(OPS, "phase64d1f-import-evidence.json"), JSON.stringify(blocked, null, 2));
    console.log(JSON.stringify({ ok: false, failedGates: gates.filter((gate) => !gate.ok).map((gate) => gate.id) }, null, 2));
    process.exit(2);
  }
  const { primary, test } = openPrimaryAndTestTargets();
  const primaryHost = parseEndpointIdentity(process.env.DATABASE_DIRECT_URL!).hostFingerprint;
  const testHost = parseEndpointIdentity(process.env.TEST_DATABASE_DIRECT_URL!).hostFingerprint;
  if (primaryHost === testHost || !primaryHost.includes("blue-frog") || !testHost.includes("holy-rice")) {
    throw new Error("invalid targets");
  }
  try {
    const beforeMatches = Number((await primary.sql`select count(*)::int as n from matches.matches`)[0]?.n ?? 0);
    const alreadyCommitted = beforeMatches === EXPECTED_BASELINE.matches + MAX_MATCHES;
    if (!alreadyCommitted && beforeMatches !== EXPECTED_BASELINE.matches) {
      throw new Error(`baseline matches ${beforeMatches}`);
    }
    const phaseBytesBefore = EXPECTED_BASELINE.databaseBytes;
    const runStartBytes = Number((await primary.sql`select pg_database_size(current_database())::bigint as b`)[0]?.b ?? 0);
    await rehearse(test.sql);
    const leaked = await primary.sql`
      select count(*)::int as n from ingestion.sync_checkpoints where workload like 'p64d1f%'
    `;
    if (Number(leaked[0]?.n) !== 0) {
      await primary.sql`delete from ingestion.sync_checkpoints where workload like 'p64d1f%'`;
      throw new Error("TEST rehearsal wrote a checkpoint on primary");
    }
    const testAfter = Number((await primary.sql`select count(*)::int as n from matches.matches`)[0]?.n ?? 0);
    if (testAfter !== beforeMatches) throw new Error("primary changed during TEST rehearsal");

    let mappingsInserted = 0;
    const attached: string[] = [];
    const deferredClubs: string[] = [];
    for (const spec of APPROVED_CLUBS) {
      const clubs = await primary.sql`
        select t.id::text, t.name, c.iso2
        from core.teams t
        left join core.countries c on c.id = t.country_id
        where t.team_kind = 'club' and t.name = ${spec.name}
      `;
      const slugs = await primary.sql`
        select distinct comp.slug
        from core.teams t
        join core.competition_participants cp on cp.team_id = t.id
        join core.competition_seasons cs on cs.id = cp.competition_season_id
        join core.competitions comp on comp.id = cs.competition_id
        where t.name = ${spec.name}
      `;
      const domestic = await primary.sql`
        select e.external_id
        from core.teams t
        join ingestion.external_entity_ids e on e.canonical_entity_id = t.entity_id
        where t.name = ${spec.name} and e.provider_code = 'openfootball'
        limit 1
      `;
      const owner = await primary.sql`
        select t.id::text
        from ingestion.external_entity_ids e
        join core.teams t on t.entity_id = e.canonical_entity_id
        where e.provider_code = 'football_data' and e.entity_kind = 'club' and e.external_id = ${spec.fdId}
        limit 1
      `;
      const candidates: IdentityCandidate[] = clubs.map((club) => ({
        id: String(club.id),
        name: String(club.name),
        iso2: club.iso2 == null ? null : String(club.iso2),
        competitionSlugs: slugs.map((row) => String(row.slug)),
      }));
      const decision = decideClubIdentity({
        fdName: spec.name,
        fdId: spec.fdId,
        expectedIso2: spec.expectedIso2,
        candidates,
        fdIdOwnerId: owner[0] ? String(owner[0].id) : null,
        openFootballCountry: spec.openFootballCountry,
        domesticExternalId: domestic[0] ? String(domestic[0].external_id) : null,
      });
      if (decision.decision !== "attach" || !decision.clubId) {
        deferredClubs.push(`${spec.name}:${decision.reason}`);
        continue;
      }
      if (mappingsInserted >= MAX_NEW_MAPPINGS) break;
      const added = await attachMapping(primary.sql, decision.clubId, spec.fdId, {
        club: spec.name,
        fdId: spec.fdId,
        reason: decision.reason,
        sources: ["cached_champions_league_id", "domestic_participation", "openfootball_country_or_domestic_id"],
      });
      mappingsInserted += added;
      attached.push(spec.name);
    }
    if (mappingsInserted > MAX_NEW_MAPPINGS) throw new Error("mapping ceiling");

    const byExt = new Map<string, string>();
    const mapped = await primary.sql`
      select e.external_id, t.id::text as team_id
      from ingestion.external_entity_ids e
      join core.teams t on t.entity_id = e.canonical_entity_id
      where e.provider_code = 'football_data' and e.entity_kind in ('club', 'team') and t.team_kind = 'club'
    `;
    for (const row of mapped) byExt.set(String(row.external_id), String(row.team_id));
    const approvedNames = new Set(attached);
    const rows: BulkMatchInput[] = [];
    let deferredFixtures = 0;
    const unresolved: string[] = [];
    for (const spec of CL_DATASETS) {
      const fileRows = JSON.parse(await readFile(join(CACHE, `norm-fd-uefa-champions-league-${spec.year}.json`), "utf8")) as Norm[];
      const names = new Set<string>(APPROVED_CLUBS.map((club) => club.name));
      const season = await primary.sql`select id::text from core.seasons where label = ${spec.label} limit 1`;
      const competition = await primary.sql`select id::text from core.competitions where slug = 'uefa-champions-league' limit 1`;
      const cs = await primary.sql`
        select id::text from core.competition_seasons
        where competition_id = ${String(competition[0]!.id)}::uuid and season_id = ${String(season[0]!.id)}::uuid
        limit 1
      `;
      for (const match of fileRows) {
        if (!names.has(match.team1) && !names.has(match.team2)) continue;
        const homeId = numeric(match.homeProviderId);
        const awayId = numeric(match.awayProviderId);
        const home = homeId ? byExt.get(homeId) : undefined;
        const away = awayId ? byExt.get(awayId) : undefined;
        const blocked = [match.team1, match.team2].filter((name) => names.has(name) && !approvedNames.has(name));
        if (!home || !away || blocked.length) {
          deferredFixtures += 1;
          unresolved.push(match.externalId);
          continue;
        }
        rows.push({
          competitionSeasonId: String(cs[0]!.id),
          homeTeamId: home,
          awayTeamId: away,
          status: match.status,
          kickoffAt: match.kickoffAt,
          kickoffPrecision: match.kickoffPrecision,
          roundName: match.roundName,
          isNeutralVenue: match.neutral === true,
          homeScoreFt: match.homeFt,
          awayScoreFt: match.awayFt,
          homeScoreEt: match.homeEt,
          awayScoreEt: match.awayEt,
          homeScorePen: match.homePen,
          awayScorePen: match.awayPen,
          providerCode: "football_data",
          externalId: match.externalId,
        });
      }
    }
    if (rows.length > MAX_MATCHES) throw new Error("match ceiling");
    const participantIds = [...new Set(rows.flatMap((row) => [row.homeTeamId, row.awayTeamId]))];
    const seasonIds = [...new Set(rows.map((row) => row.competitionSeasonId))];
    let participation = 0;
    for (const seasonId of seasonIds) {
      const ids = [...new Set(rows.filter((row) => row.competitionSeasonId === seasonId).flatMap((row) => [row.homeTeamId, row.awayTeamId]))];
      const inserted = await primary.sql`
        insert into core.competition_participants (competition_season_id, team_id, status)
        select ${seasonId}::uuid, x.team_id::uuid, 'active'
        from unnest(${ids}::text[]) as x(team_id)
        on conflict (competition_season_id, team_id) do nothing
        returning team_id
      `;
      participation += inserted.length;
    }
    const first = rows.slice(0, 12);
    const rest = rows.slice(12);
    let inserted = 0;
    let unchanged = 0;
    let sqlRoundTrips = 0;
    let elapsedMs = 0;
    let stopped: string | null = null;
    for (const piece of [first, rest]) {
      if (!piece.length || stopped) continue;
      const persist = await bulkPersistMatches({ sql: primary.sql, rows: piece, chunkSize: 51, phaseLabel: "6.4d1f" });
      inserted += persist.inserted;
      unchanged += persist.unchanged;
      sqlRoundTrips += persist.sqlRoundTrips;
      elapsedMs += persist.elapsedMs;
      const sizeNow = Number((await primary.sql`select pg_database_size(current_database())::bigint as b`)[0]?.b ?? 0);
      if (sizeNow - phaseBytesBefore > MAX_STORAGE_BYTES) {
        stopped = "storage ceiling";
        break;
      }
      if (piece === first) {
        const mismatches = await verifyBatch(primary.sql, piece);
        if (mismatches.length) {
          stopped = `score mismatch ${mismatches.slice(0, 5).join(",")}`;
          break;
        }
      }
    }
    if (alreadyCommitted && inserted !== 0) throw new Error("replay inserted rows that were already committed");
    if (inserted > MAX_MATCHES || MAX_NEW_CLUBS !== 0) throw new Error("budget");
    const phaseInserted = alreadyCommitted ? beforeMatches - EXPECTED_BASELINE.matches : inserted;
    const counts = await primary.sql`
      select
        (select count(*)::int from matches.matches) as matches,
        (select count(*)::int from matches.match_scores where home_score_ft is not null and away_score_ft is not null) as scored,
        (select count(*)::int from core.teams where team_kind='club') as clubs,
        (select count(*)::int from core.club_profiles) as profiles,
        (select count(*)::int from core.competitions) as competitions,
        (select count(*)::int from core.competitions where is_archived = false) as active_competitions,
        (select count(*)::int from core.competition_seasons) as competition_seasons,
        (select count(*)::int from core.competition_participants) as participants,
        (select count(*)::int from core.players) as players,
        (select count(*)::int from core.coaches) as coaches,
        (select count(*)::int from core.player_season_memberships) as memberships,
        (select count(*)::int from core.coach_appointments) as appointments,
        (select count(*)::int from ingestion.external_entity_ids) as external_ids,
        (select count(*)::int from ingestion.source_provenance) as provenance,
        (select count(*)::int from core.countries) as countries
    `;
    const ucl = await primary.sql`
      select s.label, count(m.id)::int as matches,
             count(sc.home_score_et)::int as extra_time,
             count(sc.home_score_pen)::int as penalties
      from core.competitions c
      join core.competition_seasons cs on cs.competition_id = c.id
      join core.seasons s on s.id = cs.season_id
      left join matches.matches m on m.competition_season_id = cs.id
      left join matches.match_scores sc on sc.match_id = m.id
      where c.slug = 'uefa-champions-league'
      group by s.label
      order by s.label
    `;
    const integrity = await primary.sql`
      select
        (select count(*)::int from (
          select provider_code, entity_kind, external_id from ingestion.external_entity_ids
          group by 1,2,3 having count(*)>1
        ) d) as duplicate_mappings,
        (select count(*)::int from (
          select competition_season_id, home_team_id, away_team_id, kickoff_at
          from matches.matches group by 1,2,3,4 having count(*)>1
        ) d) as duplicate_fixtures,
        (select count(*)::int from matches.matches m
          where not exists (select 1 from core.teams t where t.id = m.home_team_id)
             or not exists (select 1 from core.teams t where t.id = m.away_team_id)) as orphan_match_teams,
        (select count(*)::int from core.teams t where t.team_kind='club' and not exists (
          select 1 from core.club_profiles p where p.team_id = t.id)) as missing_profiles
    `;
    if (!stopped) {
      await withExplicitDb(primary.db, async () => {
        await upsertSyncCheckpoint({
          workload: "phase64d1f_ucl_deferred_finalization",
          provider: "football_data",
          status: "completed",
          cursor: CL_DATASETS.map((spec) => spec.sha256).join(","),
          coverage: {
            datasetVersion: unresolved.length ? "deferred_fixtures_remaining" : "dataset_fully_reconciled",
            seasonLabel: "2023/24-2025/26",
            cursor: "phase64d1f",
            persistedMatchIds: rows.map((row) => row.externalId).filter((id) => !unresolved.includes(String(id))),
            remainingDeferredIds: unresolved,
            attachedClubs: attached,
          },
          lastSuccessAt: new Date(),
        });
      });
      await primary.sql`
        update ingestion.sync_checkpoints
        set coverage_json = coalesce(coverage_json, '{}'::jsonb) || jsonb_build_object(
          'completedCheckpointIsNotFullSourceCoverage', true,
          'finalizationWorkload', 'phase64d1f_ucl_deferred_finalization',
          'sourceCoverage', ${unresolved.length ? "deferred_fixtures_remaining" : "dataset_fully_reconciled"}::text
        )
        where workload like 'phase64d1_uefa-champions-league_%'
          and status = 'completed'
      `;
    }
    const restore = postgres(withDatabaseName(process.env.RESTORE_DATABASE_DIRECT_URL!.trim(), RESTORE_DATABASE), {
      max: 1,
      idle_timeout: 20,
      connect_timeout: 30,
    });
    let preserved = 0;
    try {
      const originalIds = (await restore`select id::text as id from matches.matches`).map((row) => String(row.id));
      preserved = Number((await primary.sql`select count(*)::int as n from matches.matches where id = any(${originalIds}::uuid[])`)[0]?.n ?? 0);
      if (preserved !== originalIds.length) throw new Error(`missing original match uuids ${originalIds.length - preserved}`);
    } finally {
      await restore.end({ timeout: 5 });
    }
    const sizeAfter = Number((await primary.sql`select pg_database_size(current_database())::bigint as b`)[0]?.b ?? 0);
    const migrationRows = await primary.sql`select hash from drizzle.__drizzle_migrations order by created_at`;
    const migrationHashes = migrationRows.map((row) => String(row.hash));
    let backup: Record<string, unknown> = { newDumpCreated: false, backupRecoverable: false, retained: { objectKey: BACKUP_OBJECT_KEY, sha256: BACKUP_SHA256 } };
    if (phaseInserted > 0 || mappingsInserted > 0 || alreadyCommitted) {
      const prepared = await prepareDatabaseBackup({
        connectionString: primary.directUrl,
        label: "phase64d1f-uefa-finalized",
        source: "neon_primary",
        databaseBytes: sizeAfter,
        migrationHashes,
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
        migrationHashesMatch: migrationHashes.every((hash, index) => hash === EXPECTED_MIGRATION_HASHES[index]),
        backupRecoverable: false,
        counts: counts[0],
      };
    }
    const evidence = {
      phase: RESUME_PHASE,
      at: new Date().toISOString(),
      approvals,
      gates,
      targets: { primaryHost, testHost },
      httpRequests: 0,
      alreadyCommitted,
      attached,
      deferredClubs,
      mappingsInserted,
      examined: rows.length + deferredFixtures,
      inserted: phaseInserted,
      unchanged,
      updated: 0,
      deferred: deferredFixtures,
      rejected: 0,
      participation,
      participantIds: participantIds.length,
      unresolved,
      preservedOriginalMatches: preserved,
      counts: counts[0],
      ucl,
      integrity: integrity[0],
      storageBytesBefore: phaseBytesBefore,
      storageBytesAtRunStart: runStartBytes,
      storageBytesAfter: sizeAfter,
      storageGrowthBytes: sizeAfter - phaseBytesBefore,
      sqlRoundTrips,
      persistMatchesPerSec: elapsedMs > 0 ? (inserted / elapsedMs) * 1000 : null,
      durationMs: Date.now() - started,
      stopped,
      backup,
    };
    await writeFile(join(OPS, "phase64d1f-import-evidence.json"), JSON.stringify(evidence, null, 2));
    await writeFile(join(OPS, "phase64d1f-backup-evidence.json"), JSON.stringify(backup, null, 2));
    console.log(JSON.stringify({ ok: !stopped, inserted: phaseInserted, replayInserted: inserted, unchanged, deferred: deferredFixtures, mappingsInserted, attached, stopped }, null, 2));
    if (stopped) process.exit(2);
  } finally {
    await primary.end();
    await test.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exit(1);
});
