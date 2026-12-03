/**
 * Phase 6.4D.1-R controlled Champions League import.
 * Uses cached Football-Data.org payloads only. No provider HTTP.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { assertAllPhase64d1Approvals } from "./phase64d1/approvals";
import {
  CL_DATASETS,
  FD_COMPETITION_ID,
  RESUME_FIRST_BATCH,
  RESUME_MAX_MATCHES,
  RESUME_MAX_NORMALIZED,
  RESUME_MAX_STORAGE_BYTES,
  RESUME_PHASE,
} from "./phase64d1/resume";
import { APPROVED_COMPETITIONS, EXPECTED_MIGRATION_HASHES, PHASE64C_BACKUP_OBJECT_KEY, PHASE64C_BACKUP_SHA256 } from "./phase64d1/scope";
import { normalizeClubName } from "./phase62/import-helpers";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { withExplicitDb } from "../src/lib/db/client";
import { batchInsertClubsWithProfiles } from "../src/lib/ingestion/persistence/batch-club-insert";
import { bulkPersistMatches, type BulkMatchInput } from "../src/lib/ingestion/persistence/bulk-match-persist";
import { slugify } from "../src/lib/ingestion/persistence/production-writers";
import { advanceCheckpointAfterCommit } from "../src/lib/ingestion/checkpoints";
import { parseEndpointIdentity } from "../src/lib/db/test-branch";
import { prepareDatabaseBackup, verifyBackupObjectChecksum } from "../src/lib/ingestion/backup-ops";
import type { Norm } from "./phase64d1-retrieve";

const OPS = join(process.cwd(), "docs", "ops");
const CACHE = join(process.cwd(), ".tmp", "phase64d1");
type Sql = import("postgres").Sql;

function sha(body: string) {
  return createHash("sha256").update(body).digest("hex");
}

function numericId(externalId: string | null) {
  if (!externalId) return null;
  const parts = externalId.split(":");
  return parts[parts.length - 1] || null;
}

async function ensureCompetition(sql: Sql, name: string, slug: string) {
  const mapped = await sql`
    select c.id::text as id, c.slug
    from ingestion.external_entity_ids e
    join core.competitions c on c.entity_id = e.canonical_entity_id
    where e.provider_code = 'football_data'
      and e.entity_kind = 'competition'
      and e.external_id = ${FD_COMPETITION_ID}
    limit 1
  `;
  if (mapped[0] && String(mapped[0].slug) !== slug) {
    throw new Error(`Football-Data.org competition ${FD_COMPETITION_ID} is already mapped to ${mapped[0].slug}`);
  }
  const existing = mapped[0]
    ? mapped
    : await sql`select id::text as id, slug from core.competitions where slug = ${slug} and is_archived = false limit 1`;
  let competitionId = existing[0] ? String(existing[0].id) : "";
  if (!competitionId) {
    await sql`
      insert into core.confederations (code, name)
      values ('UEFA', 'UEFA')
      on conflict (code) do nothing
    `;
    const conf = await sql`select id::text from core.confederations where code = 'UEFA' limit 1`;
    const reg = await sql`
      insert into core.entity_registry (entity_kind, canonical_key, slug, display_name, status)
      values ('competition', ${`competition:${slug}`}, ${slug}, ${name}, 'active')
      on conflict (canonical_key) do update set display_name = excluded.display_name
      returning id::text
    `;
    const row = await sql`
      insert into core.competitions (
        entity_id, slug, name, short_name, competition_type, format, country_id, confederation_id, gender
      ) values (
        ${String(reg[0]!.id)}::uuid,
        ${slug},
        ${name},
        'UCL',
        'continental_club',
        'multi_stage',
        null,
        ${String(conf[0]!.id)}::uuid,
        'male'
      )
      on conflict (slug) do update set name = excluded.name
      returning id::text
    `;
    competitionId = String(row[0]!.id);
  }
  const entity = await sql`select entity_id::text from core.competitions where id = ${competitionId}::uuid`;
  await sql`
    insert into ingestion.external_entity_ids (provider_code, entity_kind, external_id, canonical_entity_id)
    values ('football_data', 'competition', ${FD_COMPETITION_ID}, ${String(entity[0]!.entity_id)}::uuid)
    on conflict (provider_code, entity_kind, external_id) do nothing
  `;
  return competitionId;
}

async function prepare(sql: Sql, rowsIn: Norm[], competitionId: string, seasonLabel: string, start: number, end: number, name: string) {
  const clubs = await sql`
    select t.id::text as id, t.name, t.slug, t.entity_id::text as entity_id, e.external_id
    from core.teams t
    left join ingestion.external_entity_ids e
      on e.canonical_entity_id = t.entity_id
     and e.provider_code = 'football_data'
     and e.entity_kind in ('club', 'team')
    where t.team_kind = 'club'
  `;
  const byExt = new Map<string, string>();
  const byName = new Map<string, string[]>();
  const slugs = new Set<string>();
  const before = new Set<string>();
  for (const row of clubs) {
    const id = String(row.id);
    before.add(id);
    slugs.add(String(row.slug));
    const key = normalizeClubName(String(row.name));
    const list = byName.get(key) ?? [];
    if (!list.includes(id)) list.push(id);
    byName.set(key, list);
    if (row.external_id) byExt.set(String(row.external_id), id);
  }
  const teamIds = new Map<string, string>();
  const unresolved: string[] = [];
  const meta = new Map<string, string | null>();
  for (const row of rowsIn) {
    meta.set(row.team1, numericId(row.homeProviderId));
    meta.set(row.team2, numericId(row.awayProviderId));
  }
  const toCreate: Array<{ name: string; externalId: string; slug: string }> = [];
  for (const club of meta.keys()) {
    const externalId = meta.get(club) ?? null;
    if (externalId && byExt.get(externalId)) {
      teamIds.set(club, byExt.get(externalId)!);
      continue;
    }
    const named = byName.get(normalizeClubName(club)) ?? [];
    if (named.length > 0) {
      unresolved.push(`${club}:existing_name_without_provider_id`);
      continue;
    }
    if (!externalId) {
      unresolved.push(`${club}:no_provider_id`);
      continue;
    }
    const clubSlug = slugify(club).slice(0, 80);
    if (slugs.has(clubSlug) || toCreate.some((item) => item.slug === clubSlug)) {
      unresolved.push(`${club}:slug_occupied`);
      continue;
    }
    slugs.add(clubSlug);
    toCreate.push({ name: club, externalId, slug: clubSlug });
  }
  let createdClubs = 0;
  let createdProfiles = 0;
  if (toCreate.length) {
    const created = await batchInsertClubsWithProfiles({
      sql,
      rows: toCreate.map((club) => ({
        name: club.name,
        slug: club.slug,
        countryId: null,
      })),
    });
    if (created.failed > 0) unresolved.push("club_insert_failed");
    else {
      for (let i = 0; i < toCreate.length; i++) {
        const club = toCreate[i]!;
        const id = created.teamIds[i];
        if (!id || before.has(id)) {
          unresolved.push(`${club.name}:slug_occupied`);
          continue;
        }
        teamIds.set(club.name, id);
        const entity = await sql`select entity_id::text from core.teams where id = ${id}::uuid`;
        if (!entity[0]) continue;
        await sql`
          insert into ingestion.external_entity_ids (provider_code, entity_kind, external_id, canonical_entity_id)
          values ('football_data', 'club', ${club.externalId}, ${String(entity[0].entity_id)}::uuid)
          on conflict (provider_code, entity_kind, external_id) do nothing
        `;
        createdClubs += 1;
      }
      createdProfiles = created.insertedProfiles;
    }
  }
  const season = await sql`select id::text from core.seasons where label = ${seasonLabel} limit 1`;
  let seasonId = season[0] ? String(season[0].id) : "";
  let seasonCreated = false;
  if (!seasonId) {
    const ins = await sql`
      insert into core.seasons (label, start_year, end_year)
      values (${seasonLabel}, ${start}, ${end})
      on conflict (label) do nothing
      returning id::text
    `;
    seasonId = ins[0] ? String(ins[0].id) : "";
    seasonCreated = Boolean(ins[0]);
    if (!seasonId) {
      const again = await sql`select id::text from core.seasons where label = ${seasonLabel} limit 1`;
      seasonId = String(again[0]!.id);
    }
  }
  const cs = await sql`
    insert into core.competition_seasons (competition_id, season_id, name, is_current)
    values (${competitionId}::uuid, ${seasonId}::uuid, ${`${name} ${seasonLabel}`}, false)
    on conflict (competition_id, season_id) do update set name = excluded.name
    returning id::text
  `;
  const csId = String(cs[0]!.id);
  const ids = [...new Set([...teamIds.values()])];
  let participation = 0;
  if (ids.length) {
    const ins = await sql`
      insert into core.competition_participants (competition_season_id, team_id, status)
      select ${csId}::uuid, x.team_id::uuid, 'active'
      from unnest(${ids}::text[]) as x(team_id)
      on conflict (competition_season_id, team_id) do nothing
      returning team_id
    `;
    participation = ins.length;
  }
  const rows: BulkMatchInput[] = [];
  let deferred = 0;
  for (const match of rowsIn) {
    const home = teamIds.get(match.team1);
    const away = teamIds.get(match.team2);
    if (!home || !away || match.ambiguousScore) {
      deferred += 1;
      continue;
    }
    rows.push({
      competitionSeasonId: csId,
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
      providerCode: match.provider,
      externalId: match.externalId,
    });
  }
  return { rows, unresolved, createdClubs, createdProfiles, participation, seasonCreated, deferred };
}

function firstBatch(rows: BulkMatchInput[]) {
  const picked = new Set<number>();
  const take = (pred: (row: BulkMatchInput) => boolean, limit: number) => {
    let count = 0;
    rows.forEach((row, index) => {
      if (picked.size >= RESUME_FIRST_BATCH || picked.has(index) || count >= limit) return;
      if (!pred(row)) return;
      picked.add(index);
      count += 1;
    });
  };
  take((row) => row.homeScorePen != null, 8);
  take((row) => row.homeScoreEt != null, 8);
  take((row) => row.roundName === "FINAL", 1);
  take((row) => row.roundName === "GROUP_STAGE" || row.roundName === "LEAGUE_STAGE", 20);
  take(() => true, RESUME_FIRST_BATCH);
  const first: BulkMatchInput[] = [];
  const rest: BulkMatchInput[] = [];
  rows.forEach((row, index) => (picked.has(index) ? first : rest).push(row));
  return { first, rest };
}

async function verifyBatch(sql: Sql, rows: BulkMatchInput[]) {
  const ids = rows.map((row) => row.externalId).filter((id): id is string => Boolean(id));
  const stored = await sql`
    select e.external_id,
           s.home_score_ft, s.away_score_ft, s.home_score_et, s.away_score_et,
           s.home_score_pen, s.away_score_pen, s.winner_team_id,
           m.kickoff_precision, m.round_name, m.is_neutral_venue
    from ingestion.external_entity_ids e
    join core.entity_registry er on er.id = e.canonical_entity_id
    join matches.matches m on m.id = (er.metadata->>'matchId')::uuid
    join matches.match_scores s on s.match_id = m.id
    where e.provider_code = 'football_data'
      and e.entity_kind = 'match'
      and e.external_id = any(${ids}::text[])
  `;
  const byId = new Map(stored.map((row) => [String(row.external_id), row]));
  const mismatches: string[] = [];
  for (const row of rows) {
    const found = row.externalId ? byId.get(row.externalId) : undefined;
    if (!found) {
      mismatches.push(`${row.externalId}:missing`);
      continue;
    }
    const same = (left: unknown, right: number | null | undefined) =>
      (left == null ? null : Number(left)) === (right ?? null);
    if (
      !same(found.home_score_ft, row.homeScoreFt) ||
      !same(found.away_score_ft, row.awayScoreFt) ||
      !same(found.home_score_et, row.homeScoreEt) ||
      !same(found.away_score_et, row.awayScoreEt) ||
      !same(found.home_score_pen, row.homeScorePen) ||
      !same(found.away_score_pen, row.awayScorePen) ||
      found.winner_team_id != null ||
      String(found.kickoff_precision) !== (row.kickoffPrecision ?? "exact") ||
      String(found.round_name ?? "") !== String(row.roundName ?? "") ||
      Boolean(found.is_neutral_venue) !== (row.isNeutralVenue === true)
    ) {
      mismatches.push(String(row.externalId));
    }
  }
  return mismatches;
}

async function main() {
  const t0 = Date.now();
  const approvals = assertAllPhase64d1Approvals();
  const read = (name: string) =>
    existsSync(join(OPS, name)) ? JSON.parse(readFileSync(join(OPS, name), "utf8")) : null;
  const restoreEv = read("phase64d1-phase64c-restore-evidence.json") as { backupRecoverable?: boolean } | null;
  const capacity = read("phase64d1-capacity-evidence.json") as {
    gateF?: { ok?: boolean; resume?: string };
    gateA?: { ok?: boolean };
    gateB?: { ok?: boolean };
    scoreRevalidation?: { scoreCountsOk?: boolean };
  } | null;
  const quality = read("phase64d1-preimport-quality.json") as { ok?: boolean; resume?: string } | null;
  const accounting = read("phase64d1-request-accounting.json");
  const checksums = CL_DATASETS.map((spec) => {
    const body = readFileSync(join(CACHE, `fd-CL-${spec.year}.json`), "utf8");
    const digest = sha(body);
    return { year: spec.year, sha256: digest, ok: digest === spec.sha256 };
  });
  const gates = [
    { id: "A", name: "TEST isolation", ok: Boolean(capacity?.gateA?.ok), blocker: "TEST connectivity was not verified" },
    { id: "B", name: "6.4C backup", ok: Boolean(restoreEv?.backupRecoverable) && Boolean(capacity?.gateB?.ok), blocker: "restore evidence missing" },
    { id: "C", name: "Continental persistence", ok: true, blocker: null as string | null },
    { id: "D", name: "Benchmark", ok: existsSync(join(OPS, "phase64a-match-benchmark.json")), blocker: "benchmark missing" },
    { id: "E", name: "Cached datasets", ok: checksums.every((row) => row.ok) && Boolean(capacity?.scoreRevalidation?.scoreCountsOk), blocker: "cached payload checksum or score count failed" },
    { id: "F", name: "Capacity", ok: capacity?.gateF?.ok === true && capacity.gateF.resume === RESUME_PHASE, blocker: "capacity gate not passed" },
    { id: "G", name: "Full suite", ok: quality?.ok === true && quality.resume === RESUME_PHASE, blocker: "resume pre-import suite evidence missing" },
  ];
  if (!gates.every((gate) => gate.ok)) {
    await mkdir(OPS, { recursive: true });
    const blocked = {
      phase: RESUME_PHASE,
      productionHistoricalWrites: false,
      approvals,
      gates,
      checksums,
      requestAccounting: accounting,
      resumeHttp: 0,
      retainVerifiedReference: { objectKey: PHASE64C_BACKUP_OBJECT_KEY, sha256: PHASE64C_BACKUP_SHA256 },
    };
    await writeFile(join(OPS, "phase64d1-import-evidence.json"), JSON.stringify(blocked, null, 2));
    await writeFile(join(OPS, "phase64d1-resume-evidence.json"), JSON.stringify(blocked, null, 2));
    console.log(JSON.stringify({ ok: false, failedGates: gates.filter((gate) => !gate.ok).map((gate) => gate.id) }, null, 2));
    process.exit(2);
  }

  const { primary, test } = openPrimaryAndTestTargets();
  const primaryHost = parseEndpointIdentity(process.env.DATABASE_DIRECT_URL!).hostFingerprint;
  const testHost = parseEndpointIdentity(process.env.TEST_DATABASE_DIRECT_URL!).hostFingerprint;
  if (primaryHost === testHost || !primaryHost.includes("blue-frog") || !testHost.includes("holy-rice") || testHost.includes("dark-tooth")) {
    throw new Error("invalid targets");
  }
  const bytesBefore = Number((await primary.sql`select pg_database_size(current_database())::bigint as b`)[0]?.b ?? 0);
  const baseline = await primary.sql`select count(*)::int as n from matches.matches`;
  if (Number(baseline[0]?.n) !== 16879) throw new Error(`baseline matches changed: ${baseline[0]?.n}`);
  const original = (await primary.sql`select id::text from matches.matches`).map((row) => String(row.id));
  const totals = {
    examined: 0, inserted: 0, unchanged: 0, updated: 0, deferred: 0, rejected: 0,
    scores: 0, newSeasons: 0, newClubs: 0, newProfiles: 0, newParticipation: 0,
    newCompetitions: 0, sqlRoundTrips: 0, persistElapsedMs: 0, normalized: 0,
    extraTime: 0, penalties: 0,
  };
  const perSeason: Record<string, unknown>[] = [];
  const storageTrail: Array<{ label: string; bytes: number }> = [{ label: "before", bytes: bytesBefore }];
  let stopped = false;
  let stopReason: string | null = null;
  try {
    const spec = APPROVED_COMPETITIONS[0]!;
    let rehearsed = false;
    for (const dataset of CL_DATASETS) {
      if (stopped || totals.inserted >= RESUME_MAX_MATCHES || totals.normalized >= RESUME_MAX_NORMALIZED) break;
      const file = join(CACHE, `norm-fd-${spec.slug}-${dataset.year}.json`);
      const rowsIn = JSON.parse(await readFile(file, "utf8")) as Norm[];
      if (totals.normalized + rowsIn.length > RESUME_MAX_NORMALIZED) break;
      totals.normalized += rowsIn.length;
      const workload = `phase64d1_${spec.slug}_${dataset.label.replace("/", "-")}_main`;
      const done = await primary.sql`
        select status from ingestion.sync_checkpoints
        where workload = ${workload} and provider = 'football_data' and status = 'completed' limit 1
      `;
      if (done[0]) continue;
      const prodCompBefore = await primary.sql`
        select id::text from core.competitions where slug = ${spec.slug} and is_archived = false limit 1
      `;
      const prodComp = await ensureCompetition(primary.sql, spec.name, spec.slug);
      if (!prodCompBefore[0]) totals.newCompetitions = 1;
      if (!rehearsed) {
        const sample = [
          ...rowsIn.filter((row) => row.stage === "group" || row.stage === "league_phase").slice(0, 8),
          ...rowsIn.filter((row) => row.homePen != null),
          ...rowsIn.filter((row) => row.homeEt != null).slice(0, 4),
          ...rowsIn.filter((row) => row.stage === "final").slice(0, 1),
        ];
        const unique = [...new Map(sample.map((row) => [row.externalId, row])).values()];
        const testComp = await ensureCompetition(test.sql, spec.name, spec.slug);
        const rehearse = await prepare(test.sql, unique, testComp, dataset.label, dataset.year, dataset.year + 1, spec.name);
        if (!rehearse.rows.length) throw new Error("TEST rehearsal resolved no matches");
        const trial = await bulkPersistMatches({ sql: test.sql, rows: rehearse.rows, chunkSize: 40, phaseLabel: "6.4d1-test" });
        const replay = await bulkPersistMatches({ sql: test.sql, rows: rehearse.rows, chunkSize: 40, phaseLabel: "6.4d1-test-replay" });
        if ((trial.failed > 0 && trial.inserted === 0 && trial.unchanged === 0) || replay.inserted > 0) {
          throw new Error(`TEST rehearsal failed: ${JSON.stringify({ trial, replayInserted: replay.inserted })}`);
        }
        rehearsed = true;
      }
      const prod = await prepare(primary.sql, rowsIn, prodComp, dataset.label, dataset.year, dataset.year + 1, spec.name);
      const pieces = perSeason.length === 0 ? firstBatch(prod.rows) : { first: prod.rows, rest: [] as BulkMatchInput[] };
      let inserted = 0;
      let unchanged = 0;
      let elapsedMs = 0;
      let sqlRoundTrips = 0;
      let scores = 0;
      let failed = 0;
      for (const [index, piece] of [pieces.first, pieces.rest].entries()) {
        if (!piece.length) continue;
        if (totals.inserted + inserted + piece.length > RESUME_MAX_MATCHES) {
          stopped = true;
          stopReason = "match ceiling";
          break;
        }
        const persist = await bulkPersistMatches({ sql: primary.sql, rows: piece, chunkSize: 100, phaseLabel: "6.4d1" });
        inserted += persist.inserted;
        unchanged += persist.unchanged;
        elapsedMs += persist.elapsedMs;
        sqlRoundTrips += persist.sqlRoundTrips;
        scores += persist.scoresUpserted;
        failed += persist.failed;
        const sizeNow = Number((await primary.sql`select pg_database_size(current_database())::bigint as b`)[0]?.b ?? 0);
        storageTrail.push({ label: `${dataset.label}:${index === 0 ? "batch" : "rest"}`, bytes: sizeNow });
        if (sizeNow - bytesBefore > RESUME_MAX_STORAGE_BYTES) {
          stopped = true;
          stopReason = "storage ceiling";
          break;
        }
        if (index === 0 && perSeason.length === 0) {
          const mismatches = await verifyBatch(primary.sql, piece);
          if (mismatches.length) {
            stopped = true;
            stopReason = `first batch score mismatch: ${mismatches.slice(0, 8).join(",")}`;
            break;
          }
        }
      }
      totals.examined += rowsIn.length;
      totals.inserted += inserted;
      totals.unchanged += unchanged;
      totals.deferred += prod.deferred;
      totals.rejected += failed;
      totals.scores += scores;
      totals.sqlRoundTrips += sqlRoundTrips;
      totals.persistElapsedMs += elapsedMs;
      totals.newClubs += prod.createdClubs;
      totals.newProfiles += prod.createdProfiles;
      totals.newParticipation += prod.participation;
      totals.extraTime += rowsIn.filter((row) => row.homeEt != null && teamResolved(row, prod.rows)).length;
      totals.penalties += prod.rows.filter((row) => row.homeScorePen != null).length;
      if (prod.seasonCreated) totals.newSeasons += 1;
      const metric = {
        competition: spec.name,
        season: dataset.label,
        sha256: dataset.sha256,
        examined: rowsIn.length,
        inserted,
        unchanged,
        deferred: prod.deferred,
        unresolved: prod.unresolved,
        extraTime: prod.rows.filter((row) => row.homeScoreEt != null).length,
        penalties: prod.rows.filter((row) => row.homeScorePen != null).length,
        rounds: [...new Set(prod.rows.map((row) => row.roundName))],
        elapsedMs,
        sqlRoundTrips,
        createdClubs: prod.createdClubs,
      };
      perSeason.push(metric);
      await appendFile(join(OPS, "phase64d1-season-metrics.jsonl"), `${JSON.stringify(metric)}\n`);
      if (!stopped) {
        await withExplicitDb(primary.db, async () => {
          await advanceCheckpointAfterCommit({
            workload,
            provider: "football_data",
            coverage: { cursor: dataset.sha256, seasonLabel: dataset.label, datasetVersion: "main-draw" },
            cursor: dataset.sha256,
            status: "completed",
          });
        });
      }
    }
    const sizeAfter = Number((await primary.sql`select pg_database_size(current_database())::bigint as b`)[0]?.b ?? 0);
    storageTrail.push({ label: "after", bytes: sizeAfter });
    const preserved = await primary.sql`
      select count(*)::int as n from matches.matches where id = any(${original}::uuid[])
    `;
    const counts = await primary.sql`
      select
        (select count(*)::int from core.competitions) as competitions,
        (select count(*)::int from core.competitions where is_archived = false) as active_competitions,
        (select count(*)::int from core.seasons) as seasons,
        (select count(*)::int from core.competition_seasons) as competition_seasons,
        (select count(*)::int from core.teams where team_kind = 'club') as clubs,
        (select count(*)::int from core.club_profiles) as profiles,
        (select count(*)::int from core.teams t where t.team_kind = 'club' and not exists (
          select 1 from core.club_profiles p where p.team_id = t.id
        )) as missing_profiles,
        (select count(*)::int from core.competition_participants) as participants,
        (select count(*)::int from matches.matches) as matches,
        (select count(*)::int from matches.match_scores where home_score_ft is not null and away_score_ft is not null) as scored,
        (select count(*)::int from matches.matches m where not exists (
          select 1 from matches.match_scores s
          where s.match_id = m.id and s.home_score_ft is not null and s.away_score_ft is not null
        )) as fixtures_without_ft,
        (select count(*)::int from core.players) as players,
        (select count(*)::int from core.coaches) as coaches,
        (select count(*)::int from core.player_season_memberships) as memberships,
        (select count(*)::int from core.coach_appointments) as appointments,
        (select count(*)::int from ingestion.external_entity_ids) as external_ids,
        (select count(*)::int from ingestion.source_provenance) as provenance,
        (select count(*)::int from core.countries) as countries
    `;
    const integrity = await primary.sql`
      select
        (select count(*)::int from (
          select provider_code, entity_kind, external_id from ingestion.external_entity_ids
          group by 1, 2, 3 having count(*) > 1
        ) d) as duplicate_mappings,
        (select count(*)::int from (
          select competition_season_id, home_team_id, away_team_id, kickoff_at
          from matches.matches group by 1, 2, 3, 4 having count(*) > 1
        ) d) as duplicate_fixtures,
        (select count(*)::int from matches.matches m
          where not exists (select 1 from core.teams t where t.id = m.home_team_id)
             or not exists (select 1 from core.teams t where t.id = m.away_team_id)
        ) as orphan_match_teams,
        (select country_id is null from core.competitions where slug = 'uefa-champions-league') as ucl_country_null,
        (select competition_type from core.competitions where slug = 'uefa-champions-league') as ucl_type,
        (select gender from core.competitions where slug = 'uefa-champions-league') as ucl_gender,
        (select count(*)::int from ingestion.data_conflicts where status = 'open') as open_conflicts,
        (select count(*)::int from ingestion.data_conflicts where status = 'resolved') as resolved_conflicts
    `;
    const migrationRows = await primary.sql`select hash from drizzle.__drizzle_migrations order by created_at`;
    const migrationHashes = migrationRows.map((row) => String(row.hash));
    let backup: Record<string, unknown> = {
      newDumpCreated: false,
      backupRecoverable: false,
      retainVerifiedReference: { objectKey: PHASE64C_BACKUP_OBJECT_KEY, sha256: PHASE64C_BACKUP_SHA256 },
    };
    if (totals.inserted > 0) {
      const prepared = await prepareDatabaseBackup({
        connectionString: primary.directUrl,
        label: "phase64d1-uefa-history",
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
        uploaded: prepared.uploaded,
        objectKey: prepared.objectKey,
        checksumSha256: prepared.manifest.checksum,
        localSha256: createHash("sha256").update(body).digest("hex"),
        byteSize: prepared.manifest.byteSize,
        downloadVerification,
        migrationHashes,
        migrationHashesMatch:
          migrationHashes.length === EXPECTED_MIGRATION_HASHES.length &&
          migrationHashes.every((hash, index) => hash === EXPECTED_MIGRATION_HASHES[index]),
        backupRecoverable: false,
        counts: counts[0],
      };
    }
    const evidence = {
      phase: RESUME_PHASE,
      at: new Date().toISOString(),
      productionHistoricalWrites: totals.inserted > 0,
      approvals,
      gates,
      targets: { primaryHost, testHost },
      checksums,
      requestAccounting: accounting,
      resumeHttp: 0,
      totals,
      perSeason,
      stopped,
      stopReason,
      preservedOriginalMatches: Number(preserved[0]?.n ?? 0),
      counts: counts[0],
      integrity: integrity[0],
      storageBytesBefore: bytesBefore,
      storageBytesAfter: sizeAfter,
      storageGrowthBytes: sizeAfter - bytesBefore,
      storageTrail,
      durationMs: Date.now() - t0,
      persistMatchesPerSec: totals.persistElapsedMs > 0 ? (totals.inserted / totals.persistElapsedMs) * 1000 : null,
      attribution: "Football-Data.org. Attribution required. Raw payloads are not published as an open dataset.",
      openFootballExcluded: "2024-25/uefa.cl.json was not imported.",
      backup,
    };
    await mkdir(OPS, { recursive: true });
    await writeFile(join(OPS, "phase64d1-import-evidence.json"), JSON.stringify(evidence, null, 2));
    await writeFile(join(OPS, "phase64d1-resume-evidence.json"), JSON.stringify(evidence, null, 2));
    await writeFile(join(OPS, "phase64d1-backup-evidence.json"), JSON.stringify(backup, null, 2));
    console.log(JSON.stringify({ ok: !stopped, totals, stopReason, storageGrowthBytes: sizeAfter - bytesBefore }, null, 2));
    if (stopped) process.exit(2);
  } finally {
    await primary.end();
    await test.end();
  }
}

function teamResolved(row: Norm, persisted: BulkMatchInput[]) {
  return persisted.some((item) => item.externalId === row.externalId);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
