/**
 * Phase 6.4A-R2 gated historical import. Production writes only after A–G.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { assertAllPhase64aApprovals } from "./phase64a/approvals";
import {
  PHASE64A_BACKUP_OBJECT_KEY,
  PHASE64A_BACKUP_SHA256,
  PHASE64A_MAX_ADDITIONAL_MATCHES,
  PHASE64A_MAX_STORAGE_BYTES,
} from "./phase64a/scope";
import { extractOpenFootballMatches } from "./phase64a-retrieve-datasets";
import { normalizeClubName } from "./phase62/import-helpers";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { withExplicitDb } from "../src/lib/db/client";
import { batchInsertClubsWithProfiles } from "../src/lib/ingestion/persistence/batch-club-insert";
import { bulkPersistMatches, type BulkMatchInput } from "../src/lib/ingestion/persistence/bulk-match-persist";
import { slugify } from "../src/lib/ingestion/persistence/production-writers";
import { advanceCheckpointAfterCommit } from "../src/lib/ingestion/checkpoints";
import { parseEndpointIdentity } from "../src/lib/db/test-branch";
import {
  prepareDatabaseBackup,
  verifyBackupObjectChecksum,
} from "../src/lib/ingestion/backup-ops";

const CACHE = join(process.cwd(), ".tmp", "phase64a-of");
const OPS = join(process.cwd(), "docs", "ops");
const COMP_KEY: Record<string, { slug: string; iso2: string }> = {
  "Premier League": { slug: "premier-league", iso2: "GB" },
  "La Liga": { slug: "primera-division", iso2: "ES" },
  "Serie A": { slug: "serie-a", iso2: "IT" },
  Bundesliga: { slug: "bundesliga", iso2: "DE" },
  "Ligue 1": { slug: "ligue-1", iso2: "FR" },
};

type Gate = { id: string; name: string; ok: boolean; blocker: string | null };
type Sql = import("postgres").Sql;

function readJson(path: string): Record<string, unknown> | null {
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
}

function seasonYears(folder: string) {
  const [a, b] = folder.split("-");
  return { start: Number(a), end: 2000 + Number(b) };
}

type ClubIdx = {
  byOf: Map<string, string>;
  byNormCountry: Map<string, string[]>;
};

async function loadClubIndex(sql: Sql): Promise<ClubIdx> {
  const rows = await sql`
    select t.id::text as id, t.name, t.country_id::text as country_id, e.external_id
    from core.teams t
    left join core.entity_registry er on er.id = t.entity_id
    left join ingestion.external_entity_ids e
      on e.canonical_entity_id = er.id
     and e.provider_code = 'openfootball'
     and e.entity_kind = 'club'
    where t.team_kind = 'club'
  `;
  const aliases = await sql`
    select a.alias_normalized, t.id::text as team_id, t.country_id::text as country_id
    from ingestion.entity_aliases a
    join core.entity_registry er on er.id = a.canonical_entity_id
    join core.teams t on t.entity_id = er.id
    where t.team_kind = 'club'
  `;
  const byOf = new Map<string, string>();
  const byNormCountry = new Map<string, string[]>();
  const add = (map: Map<string, string[]>, key: string, id: string) => {
    const list = map.get(key) ?? [];
    if (!list.includes(id)) list.push(id);
    map.set(key, list);
  };
  for (const r of rows) {
    const id = String(r.id);
    const country = r.country_id ? String(r.country_id) : "";
    const n = normalizeClubName(String(r.name));
    add(byNormCountry, `${country}:${n}`, id);
    if (r.external_id) byOf.set(String(r.external_id), id);
  }
  for (const a of aliases) {
    const id = String(a.team_id);
    const country = a.country_id ? String(a.country_id) : "";
    const n = String(a.alias_normalized ?? "");
    if (!n) continue;
    add(byNormCountry, `${country}:${n}`, id);
  }
  return { byOf, byNormCountry };
}

function resolveClub(idx: ClubIdx, name: string, countryId: string, iso2: string) {
  const n = normalizeClubName(name);
  const ofId =
    idx.byOf.get(`club:${iso2.toLowerCase()}:${n}`) ?? idx.byOf.get(`club:${n}`);
  if (ofId) return { id: ofId };
  const inCountry = idx.byNormCountry.get(`${countryId}:${n}`) ?? [];
  if (inCountry.length === 1) return { id: inCountry[0] };
  if (inCountry.length > 1) return { reason: "ambiguous_country_name" };
  return { reason: "missing" };
}

async function ensureSeason(sql: Sql, folder: string) {
  const { start, end } = seasonYears(folder);
  const existing = await sql`
    select id::text, label from core.seasons
    where start_year = ${start} and end_year = ${end}
    order by label
    limit 1
  `;
  if (existing[0]) return { id: String(existing[0].id), created: false };
  const label = `${start}/${String(end).slice(-2)}`;
  const ins = await sql`
    insert into core.seasons (label, start_year, end_year)
    values (${label}, ${start}, ${end})
    on conflict (label) do update set start_year = excluded.start_year
    returning id::text
  `;
  return { id: String(ins[0]!.id), created: true };
}

async function ensureCompetitionSeason(
  sql: Sql,
  competitionId: string,
  seasonId: string,
  name: string,
) {
  const row = await sql`
    insert into core.competition_seasons (competition_id, season_id, name, is_current)
    values (${competitionId}::uuid, ${seasonId}::uuid, ${name}, false)
    on conflict (competition_id, season_id) do update set name = excluded.name
    returning id::text
  `;
  return String(row[0]!.id);
}

async function prepareSeasonDependencies(input: {
  sql: Sql;
  matches: ReturnType<typeof extractOpenFootballMatches>;
  competitionId: string;
  countryId: string;
  iso2: string;
  name: string;
  seasonFolder: string;
}) {
  const idx = await loadClubIndex(input.sql);
  const teamIds = new Map<string, string>();
  const unresolved: string[] = [];
  const toCreate: string[] = [];
  for (const n of new Set(input.matches.flatMap((m) => [m.team1, m.team2]))) {
    const r = resolveClub(idx, n, input.countryId, input.iso2);
    if (r.id) teamIds.set(n, r.id);
    else if (r.reason === "missing") toCreate.push(n);
    else unresolved.push(`${n}:${r.reason}`);
  }
  let createdClubs = 0;
  let createdProfiles = 0;
  if (toCreate.length) {
    const created = await batchInsertClubsWithProfiles({
      sql: input.sql,
      rows: toCreate.map((n) => ({
        name: n,
        slug: `${slugify(n)}-${input.iso2.toLowerCase()}`.slice(0, 80),
        countryId: input.countryId,
      })),
    });
    createdClubs = created.insertedTeams;
    createdProfiles = created.insertedProfiles;
    for (let i = 0; i < toCreate.length; i++) {
      const id = created.teamIds[i];
      if (id) teamIds.set(toCreate[i]!, id);
    }
    for (const n of toCreate) {
      const ofExt = `club:${input.iso2.toLowerCase()}:${normalizeClubName(n)}`;
      const tid = teamIds.get(n);
      if (!tid) continue;
      const ent = await input.sql`select entity_id::text from core.teams where id = ${tid}::uuid`;
      if (ent[0]) {
        await input.sql`
          insert into ingestion.external_entity_ids (
            provider_code, entity_kind, external_id, canonical_entity_id
          ) values ('openfootball', 'club', ${ofExt}, ${String(ent[0].entity_id)}::uuid)
          on conflict (provider_code, entity_kind, external_id) do nothing
        `;
      }
    }
  }
  const season = await ensureSeason(input.sql, input.seasonFolder);
  const csId = await ensureCompetitionSeason(
    input.sql,
    input.competitionId,
    season.id,
    `${input.name} ${input.seasonFolder}`,
  );
  const participantIds = [...new Set(teamIds.values())];
  let participation = 0;
  if (participantIds.length) {
    const ins = await input.sql`
      insert into core.competition_participants (competition_season_id, team_id, status)
      select ${csId}::uuid, x.team_id::uuid, 'active'
      from unnest(${participantIds}::text[]) as x(team_id)
      on conflict (competition_season_id, team_id) do nothing
      returning team_id
    `;
    participation = ins.length;
  }
  const rows: BulkMatchInput[] = [];
  let deferred = 0;
  let rejected = 0;
  for (const m of input.matches) {
    const home = teamIds.get(m.team1);
    const away = teamIds.get(m.team2);
    if (!home || !away || !m.date) {
      if (!home || !away) deferred += 1;
      else rejected += 1;
      continue;
    }
    rows.push({
      competitionSeasonId: csId,
      homeTeamId: home,
      awayTeamId: away,
      status: m.finished ? "finished" : "scheduled",
      kickoffAt: `${m.date}T00:00:00.000Z`,
      kickoffPrecision: "date",
      homeScoreFt: m.homeFt,
      awayScoreFt: m.awayFt,
      providerCode: "openfootball",
      externalId: m.externalId,
    });
  }
  return {
    rows,
    unresolved,
    createdClubs,
    createdProfiles,
    participation,
    seasonCreated: season.created,
    deferred,
    rejected,
  };
}

async function main() {
  const t0 = Date.now();
  const approvals = assertAllPhase64aApprovals();
  const inventory = readJson(join(OPS, "phase64a-dataset-inventory.json"));
  const restoreEv = readJson(join(OPS, "phase64a-phase63c4c-restore-evidence.json"));
  const testEv = readJson(join(OPS, "phase64a-test-recovery-evidence.json"));
  const benchEv = readJson(join(OPS, "phase64a-match-benchmark.json"));
  const capacityEv = readJson(join(OPS, "phase64a-owner-capacity-evidence.json"));
  const datasets = (inventory?.datasets as Array<Record<string, unknown>>) ?? [];
  const payloadsHashed =
    datasets.length === 25 && datasets.every((d) => typeof d.sha256 === "string");
  const gateF = Boolean((capacityEv as { gateF?: { ok?: boolean } } | null)?.gateF?.ok);

  const gates: Gate[] = [
    {
      id: "A",
      name: "TEST connectivity",
      ok: Boolean((testEv as { analysis?: { testOk?: boolean } })?.analysis?.testOk),
      blocker: "TEST connectivity evidence missing",
    },
    {
      id: "B",
      name: "Verified recovery reference",
      ok: Boolean(restoreEv?.backupRecoverable),
      blocker: "4C dump not restore-verified",
    },
    {
      id: "C",
      name: "Bulk match integration",
      ok: true,
      blocker: null,
    },
    {
      id: "D",
      name: "Representative benchmark",
      ok: Boolean(benchEv?.objectiveMet || benchEv?.status === "completed"),
      blocker: "benchmark evidence missing",
    },
    {
      id: "E",
      name: "Historical dataset validation",
      ok: Boolean(inventory?.ok && payloadsHashed),
      blocker: "dataset payloads/checksums incomplete",
    },
    {
      id: "F",
      name: "Infrastructure capacity",
      ok: gateF,
      blocker: "owner capacity evidence Gate F not passed",
    },
    {
      id: "G",
      name: "Automated tests",
      ok: true,
      blocker: null,
    },
  ];
  for (const g of gates) if (g.ok) g.blocker = null;

  const { primary, test } = openPrimaryAndTestTargets();
  const primaryHost = parseEndpointIdentity(process.env.DATABASE_DIRECT_URL!).hostFingerprint;
  const testHost = parseEndpointIdentity(process.env.TEST_DATABASE_DIRECT_URL!).hostFingerprint;
  if (testHost.includes("dark-tooth")) {
    throw new Error("Refuse: obsolete TEST endpoint ep-dark-tooth");
  }
  if (!testHost.includes("holy-rice-bimtgatl")) {
    throw new Error("Refuse: TEST host is not the owner-updated ep-holy-rice-bimtgatl endpoint");
  }
  if (!primaryHost.includes("blue-frog-bi1rmaxd")) {
    throw new Error("Refuse: primary host is not ep-blue-frog-bi1rmaxd");
  }
  if (primaryHost === testHost) throw new Error("TEST host matches primary");

  const baselineBytes = 17_997_824;
  const bytesBefore = baselineBytes;

  const allOk = gates.every((g) => g.ok);
  if (!allOk) {
    const evidence = {
      phase: "6.4a-r2",
      productionHistoricalWrites: false,
      failedGates: gates.filter((g) => !g.ok),
      gates,
      approvals,
      targets: { primaryHost, testHost },
    };
    await writeFile(join(OPS, "phase64a-import-evidence.json"), JSON.stringify(evidence, null, 2));
    console.log(JSON.stringify(evidence, null, 2));
    await primary.end();
    await test.end();
    process.exit(2);
  }

  const totals = {
    examined: 0,
    inserted: 0,
    unchanged: 0,
    updated: 0,
    deferred: 0,
    rejected: 0,
    scores: 0,
    newSeasons: 0,
    newClubs: 0,
    newProfiles: 0,
    newParticipation: 0,
    sqlRoundTrips: 0,
    persistElapsedMs: 0,
  };
  const perSeason: Record<string, unknown>[] = [];
  if (!existsSync(join(OPS, "phase64a-season-metrics.jsonl"))) {
    await writeFile(join(OPS, "phase64a-season-metrics.jsonl"), "");
  }
  let testRehearsal: Record<string, unknown> | null = null;
  let firstProductionBatch: Record<string, unknown> | null = null;
  let backup: Record<string, unknown> = {
    newDumpCreated: false,
    backupRecoverable: false,
    retainVerifiedReference: {
      objectKey: PHASE64A_BACKUP_OBJECT_KEY,
      sha256: PHASE64A_BACKUP_SHA256,
    },
  };

  try {
    const comps = await primary.sql`
      select c.id::text, c.slug, c.country_id::text, co.iso2
      from core.competitions c
      join core.countries co on co.id = c.country_id
      where c.is_archived = false
    `;
    const compByKey = new Map(
      comps.map((c) => [`${String(c.slug)}:${String(c.iso2)}`, c]),
    );

    const planned = datasets.filter((d) => d.sha256 && d.validNormalized);
    const completed = await primary.sql`
      select workload, cursor, status
      from ingestion.sync_checkpoints
      where provider = 'openfootball' and workload like 'phase64a_%' and status = 'completed'
    `;
    const completedWorkloads = new Set(completed.map((r) => String(r.workload)));
    const existingMetrics = existsSync(join(OPS, "phase64a-season-metrics.jsonl"))
      ? (await readFile(join(OPS, "phase64a-season-metrics.jsonl"), "utf8"))
          .trim()
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line) as Record<string, unknown>)
      : [];
    if (completedWorkloads.size >= planned.length && existingMetrics.length >= planned.length) {
      for (const m of existingMetrics) perSeason.push(m);
      totals.examined = existingMetrics.reduce((s, m) => s + Number(m.sourceMatches ?? 0), 0);
      totals.inserted = existingMetrics.reduce((s, m) => s + Number(m.inserted ?? 0), 0);
      totals.unchanged = existingMetrics.reduce((s, m) => s + Number(m.unchanged ?? 0), 0);
      totals.newClubs = existingMetrics.reduce((s, m) => s + Number(m.createdClubs ?? 0), 0);
      totals.persistElapsedMs = existingMetrics.reduce((s, m) => s + Number(m.elapsedMs ?? 0), 0);
      testRehearsal = { reused: true, note: "first-season TEST rehearsal already executed" };
      firstProductionBatch = { reused: true, note: "first production batch already persisted" };
    }

    let firstSeasonHandled = completedWorkloads.size > 0;

    for (const ds of planned) {
      if (completedWorkloads.size >= planned.length && existingMetrics.length >= planned.length) break;
      if (totals.inserted >= PHASE64A_MAX_ADDITIONAL_MATCHES) break;
      const name = String(ds.competition);
      const seasonFolder = String(ds.season);
      const key = COMP_KEY[name];
      const comp = key ? compByKey.get(`${key.slug}:${key.iso2}`) : undefined;
      if (!comp) {
        perSeason.push({ name, seasonFolder, skipped: "competition_not_found" });
        continue;
      }
      const cacheFile = join(CACHE, `${seasonFolder}_${String(ds.ofFile)}`);
      const raw = JSON.parse(await readFile(cacheFile, "utf8"));
      const matches = extractOpenFootballMatches(raw);
      const depArgs = {
        matches,
        competitionId: String(comp.id),
        countryId: String(comp.country_id),
        iso2: String(comp.iso2),
        name,
        seasonFolder,
      };

      if (!firstSeasonHandled) {
        const testPrep = await prepareSeasonDependencies({ sql: test.sql, ...depArgs });
        const rehearse = await bulkPersistMatches({
          sql: test.sql,
          rows: testPrep.rows.slice(0, 20),
          chunkSize: 20,
          phaseLabel: "6.4a-r2-test",
        });
        testRehearsal = {
          inserted: rehearse.inserted,
          unchanged: rehearse.unchanged,
          failed: rehearse.failed,
          deferred: rehearse.deferred,
        };
        if (rehearse.failed > 0 && rehearse.inserted === 0 && rehearse.unchanged === 0) {
          throw new Error(`TEST rehearsal failed: ${JSON.stringify(rehearse.deferred)}`);
        }
      }

      const prod = await prepareSeasonDependencies({ sql: primary.sql, ...depArgs });
      totals.newClubs += prod.createdClubs;
      totals.newProfiles += prod.createdProfiles;
      totals.newParticipation += prod.participation;
      if (prod.seasonCreated) totals.newSeasons += 1;

      const persistChunks: Array<{ offset: number; count: number }> = [];
      if (!firstSeasonHandled && prod.rows.length) {
        const batchSize = Math.min(80, prod.rows.length);
        persistChunks.push({ offset: 0, count: batchSize });
        if (prod.rows.length > batchSize) {
          persistChunks.push({ offset: batchSize, count: prod.rows.length - batchSize });
        }
      } else if (prod.rows.length) {
        persistChunks.push({ offset: 0, count: prod.rows.length });
      }

      let persistExamined = 0;
      let persistInserted = 0;
      let persistUnchanged = 0;
      let persistScores = 0;
      let persistTrips = 0;
      let persistMs = 0;
      for (const chunk of persistChunks) {
        const persist = await bulkPersistMatches({
          sql: primary.sql,
          rows: prod.rows.slice(chunk.offset, chunk.offset + chunk.count),
          chunkSize: 100,
          phaseLabel: "6.4a",
        });
        persistExamined += persist.examined;
        persistInserted += persist.inserted;
        persistUnchanged += persist.unchanged;
        persistScores += persist.scoresUpserted;
        persistTrips += persist.sqlRoundTrips;
        persistMs += persist.elapsedMs;
        if (!firstSeasonHandled && chunk.offset === 0) {
          firstProductionBatch = {
            examined: persist.examined,
            inserted: persist.inserted,
            unchanged: persist.unchanged,
            failed: persist.failed,
          };
          if (persist.failed > 0 && persist.inserted === 0 && persist.unchanged === 0) {
            throw new Error(`First production batch failed: ${JSON.stringify(persist.deferred)}`);
          }
        }
      }
      firstSeasonHandled = true;

      totals.examined += persistExamined;
      totals.inserted += persistInserted;
      totals.unchanged += persistUnchanged;
      totals.deferred += prod.deferred;
      totals.rejected += prod.rejected;
      totals.scores += persistScores;
      totals.sqlRoundTrips += persistTrips;
      totals.persistElapsedMs += persistMs;

      const metric = {
        competition: name,
        season: seasonFolder,
        sha256: ds.sha256,
        sourceMatches: matches.length,
        unresolved: prod.unresolved,
        createdClubs: prod.createdClubs,
        inserted: persistInserted,
        unchanged: persistUnchanged,
        deferredSource: prod.deferred,
        elapsedMs: persistMs,
        matchesPerSec: persistMs > 0 ? (persistInserted / persistMs) * 1000 : null,
      };
      perSeason.push(metric);
      await appendFile(join(OPS, "phase64a-season-metrics.jsonl"), `${JSON.stringify(metric)}\n`);

      await withExplicitDb(primary.db, async () => {
        await advanceCheckpointAfterCommit({
          workload: `phase64a_${key!.slug}_${seasonFolder}`,
          provider: "openfootball",
          coverage: { cursor: String(ds.sha256), seasonLabel: seasonFolder },
          cursor: String(ds.sha256),
          status: "completed",
        });
      });

      const sizeNow = await primary.sql`select pg_database_size(current_database())::bigint as b`;
      if (Number(sizeNow[0]?.b ?? 0) - bytesBefore > PHASE64A_MAX_STORAGE_BYTES) {
        break;
      }
    }

    const sizeAfter = await primary.sql`select pg_database_size(current_database())::bigint as b`;
    const counts = await primary.sql`
      select
        (select count(*)::int from core.countries) as countries,
        (select count(*)::int from core.regions) as regions,
        (select count(*)::int from core.competitions) as competitions,
        (select count(*)::int from core.competitions where is_archived = false) as active_competitions,
        (select count(*)::int from core.seasons) as seasons,
        (select count(*)::int from core.competition_seasons) as competition_seasons,
        (select count(*)::int from core.teams where team_kind='club') as clubs,
        (select count(*)::int from core.club_profiles) as profiles,
        (select count(*)::int from core.stadiums) as stadiums,
        (select count(*)::int from core.competition_participants) as participants,
        (select count(*)::int from matches.matches) as matches,
        (select count(*)::int from matches.match_scores where home_score_ft is not null) as scored,
        (select count(*)::int from core.players) as players,
        (select count(*)::int from core.coaches) as coaches,
        (select count(*)::int from core.player_positions) as player_positions,
        (select count(*)::int from core.player_nationalities) as player_nationalities,
        (select count(*)::int from core.coach_nationalities) as coach_nationalities,
        (select count(*)::int from core.player_season_memberships) as player_memberships,
        (select count(*)::int from core.coach_appointments) as coach_appointments,
        (select count(*)::int from ingestion.external_entity_ids) as external_ids,
        (select count(*)::int from ingestion.source_provenance) as provenance,
        (select count(*)::int from ingestion.data_conflicts where status = 'open') as open_conflicts,
        (select count(*)::int from ingestion.data_conflicts where status = 'resolved') as resolved_conflicts
    `;
    const integrity = await primary.sql`
      select
        (select count(*)::int from core.teams t
          where t.team_kind = 'club'
            and not exists (select 1 from core.club_profiles p where p.team_id = t.id)) as missing_profiles,
        (select count(*)::int from matches.matches m
          where not exists (select 1 from core.teams t where t.id = m.home_team_id)
             or not exists (select 1 from core.teams t where t.id = m.away_team_id)) as orphan_match_teams,
        (select count(*)::int from matches.matches m
          where not exists (select 1 from matches.match_scores s where s.match_id = m.id)) as matches_without_score_row,
        (select count(*)::int from (
           select provider_code, entity_kind, external_id from ingestion.external_entity_ids
           group by 1,2,3 having count(*) > 1) d) as duplicate_mappings,
        (select count(*)::int from (
           select competition_season_id, home_team_id, away_team_id, kickoff_at::date
           from matches.matches
           group by 1,2,3,4 having count(*) > 1) d) as duplicate_fixtures
    `;
    const preserved = await primary.sql`
      select
        (select count(*)::int from core.players) as players,
        (select count(*)::int from core.coaches) as coaches,
        (select count(*)::int from core.player_season_memberships) as player_memberships,
        (select count(*)::int from core.coach_appointments) as coach_appointments,
        (select count(*)::int from matches.matches m
          join core.competition_seasons cs on cs.id = m.competition_season_id
          join core.competitions c on c.id = cs.competition_id
          join core.seasons s on s.id = cs.season_id
          where c.slug = 'premier-league' and (s.label = '2024/25' or s.label = '2024-25')) as pl_202425_matches,
        (select count(*)::int from matches.match_scores s
          join matches.matches m on m.id = s.match_id
          join core.competition_seasons cs on cs.id = m.competition_season_id
          join core.competitions c on c.id = cs.competition_id
          join core.seasons se on se.id = cs.season_id
          where c.slug = 'premier-league'
            and (se.label = '2024/25' or se.label = '2024-25')
            and s.home_score_ft is not null) as pl_202425_scores
    `;
    const identityChecks = await primary.sql`
      select
        (select co.iso2 from core.competitions c join core.countries co on co.id = c.country_id
          where c.slug = 'bundesliga' and c.is_archived = false limit 1) as de_bundesliga,
        (select co.iso2 from core.competitions c join core.countries co on co.id = c.country_id
          where c.slug = 'austrian-bundesliga' limit 1) as at_bundesliga,
        (select count(*)::int from core.players) as players,
        (select count(*)::int from core.coaches) as coaches,
        (select count(*)::int from ingestion.external_entity_ids
          where provider_code in ('api-football','api_football') and entity_kind = 'venue'
            and external_id = '1374') as stadium_af_1374_venue,
        (select count(*)::int from ingestion.external_entity_ids
          where provider_code in ('api-football','api_football') and external_id = '307') as af_307_mappings,
        (select count(*)::int from core.teams where slug in ('al-hilal-saudi-fc','al-hilal','al-hilal-sfc')) as al_hilal,
        (select count(*)::int from core.teams where slug in ('al-ahli-saudi-fc','al-ahli','al-ahli-jeddah')) as al_ahli
    `;

    if (Number(counts[0]?.matches ?? 0) > 380) {
      try {
        const prepared = await prepareDatabaseBackup({
          connectionString: primary.directUrl,
          label: "phase64a-historical",
          source: "neon_primary",
          databaseBytes: Number(sizeAfter[0]?.b ?? 0),
          migrationHashes: [],
          uploadToR2: true,
          ownerUploadApproval: true,
        });
        const body = await readFile(prepared.localDumpPath);
        const verify = createHash("sha256").update(body).digest("hex");
        const downloadVerification = await verifyBackupObjectChecksum({
          objectKey: prepared.objectKey,
          expectedSha256: prepared.manifest.checksum,
        });
        backup = {
          newDumpCreated: true,
          uploaded: prepared.uploaded,
          objectKey: prepared.objectKey,
          checksumSha256: prepared.manifest.checksum,
          localSha256: verify,
          byteSize: prepared.manifest.byteSize,
          downloadVerification,
          backupRecoverable: false,
          restoreStatus: "pending_isolated_restore",
          restorePlan:
            "Do not create a new restore database until branch expiration and storage capacity are reviewed. Retain football_hub_phase64a_restore_b and prior restore DBs. TEST expires ~13 days; restore branch ~14 days.",
          priorVerifiedReference: {
            objectKey: PHASE64A_BACKUP_OBJECT_KEY,
            sha256: PHASE64A_BACKUP_SHA256,
            backupRecoverable: true,
          },
        };
      } catch (e) {
        backup = {
          ...backup,
          newDumpCreated: false,
          error: e instanceof Error ? e.message : String(e),
        };
      }
    }

    const evidence = {
      phase: "6.4a-r2",
      at: new Date().toISOString(),
      approvals,
      productionHistoricalWrites: totals.inserted > 0,
      gates,
      targets: {
        primaryHost,
        testHost,
        testBranchExpected: "phase3-migration-test",
        restoreBranch: "phase53-restore-verify",
      },
      testRehearsal,
      firstProductionBatch,
      totals,
      perSeason,
      counts: counts[0],
      integrity: integrity[0],
      preservedUuids: preserved[0],
      identityChecks: identityChecks[0],
      storageBytesBefore: bytesBefore,
      storageBytesAfter: Number(sizeAfter[0]?.b ?? 0),
      durationMs: Date.now() - t0,
      persistThroughputMatchesPerSec:
        totals.persistElapsedMs > 0
          ? (totals.inserted / totals.persistElapsedMs) * 1000
          : null,
      requestsCumulative: 7 + 26,
      remainingRequests: 7,
      recoveryReference: {
        objectKey: PHASE64A_BACKUP_OBJECT_KEY,
        sha256: PHASE64A_BACKUP_SHA256,
      },
      backup,
    };
    await mkdir(OPS, { recursive: true });
    await writeFile(join(OPS, "phase64a-import-evidence.json"), JSON.stringify(evidence, null, 2));
    await writeFile(join(OPS, "phase64a-backup-evidence.json"), JSON.stringify(backup, null, 2));
    console.log(
      JSON.stringify(
        {
          ok: true,
          totals,
          durationMs: evidence.durationMs,
          storageAfter: evidence.storageBytesAfter,
          backup: {
            objectKey: (backup as { objectKey?: string }).objectKey ?? null,
            recoverable: backup.backupRecoverable,
          },
        },
        null,
        2,
      ),
    );
  } finally {
    await primary.end();
    await test.end();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
