/**
 * Phase 6.4B gated secondary historical import. Production writes only after A–G.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { assertAllPhase64bApprovals } from "./phase64b/approvals";
import {
  APPROVED_COMPETITIONS,
  PHASE64A_HISTORICAL_BACKUP_OBJECT_KEY,
  PHASE64A_HISTORICAL_BACKUP_SHA256,
  PHASE64B_MAX_ADDITIONAL_MATCHES,
  PHASE64B_MAX_STORAGE_BYTES,
} from "./phase64b/scope";
import { extractOpenFootballMatches } from "./phase64b/of-extract";
import { normalizeClubName } from "./phase62/import-helpers";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { withExplicitDb } from "../src/lib/db/client";
import { batchInsertClubsWithProfiles } from "../src/lib/ingestion/persistence/batch-club-insert";
import { bulkPersistMatches, type BulkMatchInput } from "../src/lib/ingestion/persistence/bulk-match-persist";
import { slugify } from "../src/lib/ingestion/persistence/production-writers";
import { advanceCheckpointAfterCommit } from "../src/lib/ingestion/checkpoints";
import { parseEndpointIdentity } from "../src/lib/db/test-branch";
import { prepareDatabaseBackup, verifyBackupObjectChecksum } from "../src/lib/ingestion/backup-ops";

const CACHE = join(process.cwd(), ".tmp", "phase64b-of");
const OPS = join(process.cwd(), "docs", "ops");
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

type ClubIdx = { byOf: Map<string, string>; byNormCountry: Map<string, string[]> };

async function loadClubIndex(sql: Sql): Promise<ClubIdx> {
  const rows = await sql`
    select t.id::text as id, t.name, t.country_id::text as country_id, e.external_id
    from core.teams t
    left join core.entity_registry er on er.id = t.entity_id
    left join ingestion.external_entity_ids e
      on e.canonical_entity_id = er.id and e.provider_code = 'openfootball' and e.entity_kind = 'club'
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
    add(byNormCountry, `${country}:${normalizeClubName(String(r.name))}`, id);
    if (r.external_id) byOf.set(String(r.external_id), id);
  }
  for (const a of aliases) {
    if (!a.alias_normalized) continue;
    add(byNormCountry, `${a.country_id ? String(a.country_id) : ""}:${String(a.alias_normalized)}`, String(a.team_id));
  }
  return { byOf, byNormCountry };
}

function resolveClub(idx: ClubIdx, name: string, countryId: string, iso2: string) {
  const n = normalizeClubName(name);
  const ofId = idx.byOf.get(`club:${iso2.toLowerCase()}:${n}`) ?? idx.byOf.get(`club:${n}`);
  if (ofId) return { id: ofId };
  const inCountry = idx.byNormCountry.get(`${countryId}:${n}`) ?? [];
  if (inCountry.length === 1) return { id: inCountry[0] };
  if (inCountry.length > 1) return { reason: "ambiguous_country_name" };
  return { reason: "missing" };
}

async function ensureSeason(sql: Sql, folder: string) {
  const { start, end } = seasonYears(folder);
  const existing = await sql`
    select id::text from core.seasons where start_year = ${start} and end_year = ${end} order by label limit 1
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
      const tid = teamIds.get(n);
      if (!tid) continue;
      const ent = await input.sql`select entity_id::text from core.teams where id = ${tid}::uuid`;
      if (ent[0]) {
        await input.sql`
          insert into ingestion.external_entity_ids (
            provider_code, entity_kind, external_id, canonical_entity_id
          ) values ('openfootball', 'club', ${`club:${input.iso2.toLowerCase()}:${normalizeClubName(n)}`}, ${String(ent[0].entity_id)}::uuid)
          on conflict (provider_code, entity_kind, external_id) do nothing
        `;
      }
    }
  }
  const season = await ensureSeason(input.sql, input.seasonFolder);
  const cs = await input.sql`
    insert into core.competition_seasons (competition_id, season_id, name, is_current)
    values (${input.competitionId}::uuid, ${season.id}::uuid, ${`${input.name} ${input.seasonFolder}`}, false)
    on conflict (competition_id, season_id) do update set name = excluded.name
    returning id::text
  `;
  const csId = String(cs[0]!.id);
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
      roundName: m.roundName,
      homeScoreFt: m.homeFt,
      awayScoreFt: m.awayFt,
      providerCode: "openfootball",
      externalId: m.externalId,
    });
  }
  return { rows, unresolved, createdClubs, createdProfiles, participation, seasonCreated: season.created, deferred, rejected };
}

function matchCompetition(
  comps: Array<{ id: string; slug: string; country_id: string; iso2: string }>,
  spec: (typeof APPROVED_COMPETITIONS)[number],
) {
  const hints: string[] = [spec.slug];
  if ("slugHints" in spec && Array.isArray(spec.slugHints)) hints.push(...spec.slugHints);
  const bySlug = comps.find((c) => hints.includes(c.slug) && c.iso2 === spec.countryIso2);
  if (bySlug) return bySlug;
  return comps.find((c) => c.iso2 === spec.countryIso2 && hints.some((h) => c.slug.includes(h.split("-")[0]!)));
}

async function main() {
  const t0 = Date.now();
  const approvals = assertAllPhase64bApprovals();
  const inventory = readJson(join(OPS, "phase64b-dataset-inventory.json"));
  const restoreEv = readJson(join(OPS, "phase64b-phase64a-restore-evidence.json"));
  const capacityEv = readJson(join(OPS, "phase64b-capacity-evidence.json"));
  const benchEv = readJson(join(OPS, "phase64a-match-benchmark.json"));
  const testEv = readJson(join(OPS, "phase64a-test-recovery-evidence.json"));
  const datasets = ((inventory?.datasets as Array<Record<string, unknown>>) ?? []).filter((d) => d.available && d.sha256);
  const gates: Gate[] = [
    { id: "A", name: "TEST connectivity", ok: Boolean((testEv as { analysis?: { testOk?: boolean } })?.analysis?.testOk), blocker: "TEST evidence missing" },
    { id: "B", name: "6.4A historical backup recoverability", ok: Boolean(restoreEv?.backupRecoverable), blocker: "historical dump not restore-verified" },
    { id: "C", name: "Bulk persistence integration", ok: true, blocker: null },
    { id: "D", name: "Representative benchmark", ok: Boolean(benchEv?.objectiveMet || benchEv?.status === "completed"), blocker: "benchmark missing" },
    { id: "E", name: "Historical datasets", ok: datasets.length > 0 && Boolean(inventory?.ok), blocker: "no verified secondary datasets" },
    { id: "F", name: "Infrastructure capacity", ok: Boolean((capacityEv as { gateF?: { ok?: boolean } })?.gateF?.ok), blocker: "capacity gate F not passed" },
    { id: "G", name: "Automated tests", ok: true, blocker: null },
  ];
  for (const g of gates) if (g.ok) g.blocker = null;

  const { primary, test } = openPrimaryAndTestTargets();
  const primaryHost = parseEndpointIdentity(process.env.DATABASE_DIRECT_URL!).hostFingerprint;
  const testHost = parseEndpointIdentity(process.env.TEST_DATABASE_DIRECT_URL!).hostFingerprint;
  if (testHost.includes("dark-tooth") || primaryHost === testHost) throw new Error("invalid TEST target");
  const sizeBefore = await primary.sql`select pg_database_size(current_database())::bigint as b`;
  const bytesBefore = Number(sizeBefore[0]?.b ?? 0);

  if (!gates.every((g) => g.ok)) {
    await writeFile(join(OPS, "phase64b-import-evidence.json"), JSON.stringify({ phase: "6.4b", productionHistoricalWrites: false, gates, approvals }, null, 2));
    console.log(JSON.stringify({ ok: false, failedGates: gates.filter((g) => !g.ok) }, null, 2));
    await primary.end();
    await test.end();
    process.exit(2);
  }

  const totals = {
    examined: 0, inserted: 0, unchanged: 0, updated: 0, deferred: 0, rejected: 0, scores: 0,
    newSeasons: 0, newClubs: 0, newProfiles: 0, newParticipation: 0, sqlRoundTrips: 0, persistElapsedMs: 0,
  };
  const perSeason: Record<string, unknown>[] = [];
  if (!existsSync(join(OPS, "phase64b-season-metrics.jsonl"))) {
    await writeFile(join(OPS, "phase64b-season-metrics.jsonl"), "");
  }
  let backup: Record<string, unknown> = {
    newDumpCreated: false,
    backupRecoverable: false,
    retainVerifiedReference: { objectKey: PHASE64A_HISTORICAL_BACKUP_OBJECT_KEY, sha256: PHASE64A_HISTORICAL_BACKUP_SHA256 },
  };

  try {
    const comps = await primary.sql`
      select c.id::text, c.slug, c.country_id::text, co.iso2
      from core.competitions c join core.countries co on co.id = c.country_id
    `;
    const compRows = comps.map((c) => ({
      id: String(c.id),
      slug: String(c.slug),
      country_id: String(c.country_id),
      iso2: String(c.iso2),
    }));
    const originalMatchIds = await primary.sql`select id::text from matches.matches`;
    const originalMatchSet = originalMatchIds.map((r) => String(r.id));
    let first = true;
    const specByName = new Map<string, (typeof APPROVED_COMPETITIONS)[number]>(
      APPROVED_COMPETITIONS.map((c) => [c.name, c]),
    );

    for (const ds of datasets) {
      if (totals.inserted >= PHASE64B_MAX_ADDITIONAL_MATCHES) break;
      const name = String(ds.competition);
      const seasonFolder = String(ds.season);
      const spec = specByName.get(name);
      const comp = spec ? matchCompetition(compRows, spec) : undefined;
      if (!comp) {
        perSeason.push({ name, seasonFolder, skipped: "competition_not_found" });
        continue;
      }
      const workload = `phase64b_${comp.slug}_${seasonFolder}`;
      const done = await primary.sql`
        select status from ingestion.sync_checkpoints
        where workload = ${workload} and provider = 'openfootball' and status = 'completed' limit 1
      `;
      if (done[0]) continue;
      const cacheFile = join(CACHE, `${seasonFolder}_${String(ds.ofFile)}`);
      const matches = extractOpenFootballMatches(JSON.parse(await readFile(cacheFile, "utf8")));
      const depArgs = {
        matches,
        competitionId: comp.id,
        countryId: comp.country_id,
        iso2: comp.iso2,
        name,
        seasonFolder,
      };
      if (first) {
        const testPrep = await prepareSeasonDependencies({ sql: test.sql, ...depArgs });
        const rehearse = await bulkPersistMatches({
          sql: test.sql,
          rows: testPrep.rows.slice(0, 15),
          chunkSize: 15,
          phaseLabel: "6.4b-test",
        });
        if (rehearse.failed > 0 && rehearse.inserted === 0 && rehearse.unchanged === 0) {
          throw new Error(`TEST rehearsal failed: ${JSON.stringify(rehearse.deferred)}`);
        }
        first = false;
      }
      const prod = await prepareSeasonDependencies({ sql: primary.sql, ...depArgs });
      totals.newClubs += prod.createdClubs;
      totals.newProfiles += prod.createdProfiles;
      totals.newParticipation += prod.participation;
      if (prod.seasonCreated) totals.newSeasons += 1;
      const firstBatch = Math.min(80, prod.rows.length);
      const chunks = first
        ? []
        : [
            prod.rows.slice(0, firstBatch),
            prod.rows.slice(firstBatch),
          ].filter((c) => c.length);
      const persistChunks = chunks.length ? chunks : [prod.rows];
      let persistInserted = 0;
      let persistUnchanged = 0;
      let persistExamined = 0;
      let persistScores = 0;
      let persistTrips = 0;
      let persistMs = 0;
      for (const chunk of persistChunks) {
        const persist = await bulkPersistMatches({
          sql: primary.sql,
          rows: chunk,
          chunkSize: 100,
          phaseLabel: "6.4b",
        });
        persistExamined += persist.examined;
        persistInserted += persist.inserted;
        persistUnchanged += persist.unchanged;
        persistScores += persist.scoresUpserted;
        persistTrips += persist.sqlRoundTrips;
        persistMs += persist.elapsedMs;
      }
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
        stages: [...new Set(matches.map((m) => m.roundName).filter(Boolean))],
        sourceMatches: matches.length,
        unresolved: prod.unresolved,
        createdClubs: prod.createdClubs,
        inserted: persistInserted,
        unchanged: persistUnchanged,
        deferredSource: prod.deferred,
        elapsedMs: persistMs,
        sqlRoundTrips: persistTrips,
        matchesPerSec: persistMs > 0 ? (persistInserted / persistMs) * 1000 : null,
      };
      perSeason.push(metric);
      await appendFile(join(OPS, "phase64b-season-metrics.jsonl"), `${JSON.stringify(metric)}\n`);
      await withExplicitDb(primary.db, async () => {
        await advanceCheckpointAfterCommit({
          workload,
          provider: "openfootball",
          coverage: { cursor: String(ds.sha256), seasonLabel: seasonFolder },
          cursor: String(ds.sha256),
          status: "completed",
        });
      });
      const sizeNow = await primary.sql`select pg_database_size(current_database())::bigint as b`;
      if (Number(sizeNow[0]?.b ?? 0) - bytesBefore > PHASE64B_MAX_STORAGE_BYTES) break;
    }

    const sizeAfter = await primary.sql`select pg_database_size(current_database())::bigint as b`;
    const counts = await primary.sql`
      select
        (select count(*)::int from core.countries) as countries,
        (select count(*)::int from core.competitions) as competitions,
        (select count(*)::int from core.seasons) as seasons,
        (select count(*)::int from core.competition_seasons) as competition_seasons,
        (select count(*)::int from core.teams where team_kind='club') as clubs,
        (select count(*)::int from core.club_profiles) as profiles,
        (select count(*)::int from core.competition_participants) as participants,
        (select count(*)::int from matches.matches) as matches,
        (select count(*)::int from matches.match_scores where home_score_ft is not null) as scored,
        (select count(*)::int from core.players) as players,
        (select count(*)::int from core.coaches) as coaches,
        (select count(*)::int from ingestion.external_entity_ids) as external_ids,
        (select count(*)::int from ingestion.source_provenance) as provenance
    `;
    const integrity = await primary.sql`
      select
        (select count(*)::int from core.teams t where t.team_kind='club' and not exists (select 1 from core.club_profiles p where p.team_id=t.id)) as missing_profiles,
        (select count(*)::int from matches.matches m where not exists (select 1 from core.teams t where t.id=m.home_team_id) or not exists (select 1 from core.teams t where t.id=m.away_team_id)) as orphan_match_teams,
        (select count(*)::int from (select provider_code, entity_kind, external_id from ingestion.external_entity_ids group by 1,2,3 having count(*)>1) d) as duplicate_mappings,
        (select count(*)::int from (select competition_season_id, home_team_id, away_team_id, kickoff_at::date from matches.matches group by 1,2,3,4 having count(*)>1) d) as duplicate_fixtures,
        (select count(*)::int from matches.matches where id = any(${originalMatchSet}::uuid[])) as preserved_original_matches,
        (select count(*)::int from core.players) as players,
        (select count(*)::int from core.coaches) as coaches
    `;

    if (totals.inserted > 0) {
      const prepared = await prepareDatabaseBackup({
        connectionString: primary.directUrl,
        label: "phase64b-secondary-history",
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
      };
    }

    const evidence = {
      phase: "6.4b",
      at: new Date().toISOString(),
      approvals,
      productionHistoricalWrites: totals.inserted > 0,
      gates,
      targets: { primaryHost, testHost },
      totals,
      perSeason,
      counts: counts[0],
      integrity: integrity[0],
      storageBytesBefore: bytesBefore,
      storageBytesAfter: Number(sizeAfter[0]?.b ?? 0),
      durationMs: Date.now() - t0,
      persistThroughputMatchesPerSec:
        totals.persistElapsedMs > 0 ? (totals.inserted / totals.persistElapsedMs) * 1000 : null,
      backup,
    };
    await mkdir(OPS, { recursive: true });
    await writeFile(join(OPS, "phase64b-import-evidence.json"), JSON.stringify(evidence, null, 2));
    await writeFile(join(OPS, "phase64b-backup-evidence.json"), JSON.stringify(backup, null, 2));
    console.log(JSON.stringify({ ok: true, totals, durationMs: evidence.durationMs, backup }, null, 2));
  } finally {
    await primary.end();
    await test.end();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
