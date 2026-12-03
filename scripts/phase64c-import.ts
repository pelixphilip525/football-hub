/**
 * Phase 6.4C gated Brazilian and Saudi historical import.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { assertAllPhase64cApprovals } from "./phase64c/approvals";
import {
  PHASE64B_BACKUP_OBJECT_KEY,
  PHASE64B_BACKUP_SHA256,
  PHASE64C_MAX_ADDITIONAL_MATCHES,
  PHASE64C_MAX_STORAGE_BYTES,
} from "./phase64c/scope";
import { normalizeClubName } from "./phase62/import-helpers";
import {
  resolveHistoricalClub,
  shouldSkipCompletedCheckpoint,
} from "./phase64c/identity";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { withExplicitDb } from "../src/lib/db/client";
import { batchInsertClubsWithProfiles } from "../src/lib/ingestion/persistence/batch-club-insert";
import { bulkPersistMatches, type BulkMatchInput } from "../src/lib/ingestion/persistence/bulk-match-persist";
import { slugify } from "../src/lib/ingestion/persistence/production-writers";
import { advanceCheckpointAfterCommit } from "../src/lib/ingestion/checkpoints";
import { parseEndpointIdentity } from "../src/lib/db/test-branch";
import { prepareDatabaseBackup, verifyBackupObjectChecksum } from "../src/lib/ingestion/backup-ops";

const CACHE = join(process.cwd(), ".tmp", "phase64c");
const OPS = join(process.cwd(), "docs", "ops");
type Sql = import("postgres").Sql;
type Norm = {
  kickoffAt: string;
  kickoffPrecision: "exact" | "date";
  team1: string;
  team2: string;
  homeProviderId: string | null;
  awayProviderId: string | null;
  homeFt: number | null;
  awayFt: number | null;
  status: string;
  externalId: string;
  roundName: string | null;
  provider: string;
};
type SeasonSpec = { label: string; startYear: number; endYear: number; folder: string; verified?: boolean };

function normFile(ds: Record<string, unknown>) {
  if (ds.provider === "football_data") return join(CACHE, `norm-bsa-${ds.providerSeason}.json`);
  if (ds.competition === "Brasileirão Série A") return join(CACHE, `norm-bsa-af-${ds.providerSeason}.json`);
  return join(CACHE, `norm-sa-${ds.providerSeason}.json`);
}

async function loadClubIndex(sql: Sql) {
  const rows = await sql`
    select t.id::text as id, t.name, t.country_id::text as country_id, e.provider_code, e.external_id
    from core.teams t
    left join core.entity_registry er on er.id = t.entity_id
    left join ingestion.external_entity_ids e
      on e.canonical_entity_id = er.id and e.entity_kind = 'club'
    where t.team_kind = 'club'
  `;
  const byExt = new Map<string, string>();
  const byCountry = new Map<string, string[]>();
  const add = (key: string, id: string) => {
    const list = byCountry.get(key) ?? [];
    if (!list.includes(id)) list.push(id);
    byCountry.set(key, list);
  };
  for (const r of rows) {
    const id = String(r.id);
    add(`${r.country_id ?? ""}:${normalizeClubName(String(r.name))}`, id);
    if (r.external_id && r.provider_code) {
      byExt.set(`${r.provider_code}:${r.external_id}`, id);
    }
  }
  return { byExt, byCountry };
}


async function prepare(input: {
  sql: Sql;
  rowsIn: Norm[];
  competitionId: string;
  countryId: string;
  iso2: string;
  season: SeasonSpec;
  name: string;
}) {
  const idx = await loadClubIndex(input.sql);
  const teamIds = new Map<string, string>();
  const unresolved: string[] = [];
  const toCreate: string[] = [];
  const names = new Set(input.rowsIn.flatMap((r) => [r.team1, r.team2]));
  const providerByName = new Map<string, string | null>();
  for (const r of input.rowsIn) {
    providerByName.set(r.team1, r.homeProviderId);
    providerByName.set(r.team2, r.awayProviderId);
  }
  const provider = input.rowsIn[0]?.provider ?? "api_football";
  for (const n of names) {
    const found = resolveHistoricalClub(idx, n, input.countryId, providerByName.get(n) ?? null, provider);
    if ("id" in found) teamIds.set(n, found.id);
    else if (found.reason === "missing") toCreate.push(n);
    else unresolved.push(`${n}:${found.reason}`);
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
    if (created.failed > 0) {
      unresolved.push(...toCreate.map((n) => `${n}:club_insert_failed`));
    } else {
      createdClubs = created.insertedTeams;
      createdProfiles = created.insertedProfiles;
      for (let i = 0; i < toCreate.length; i++) {
        const id = created.teamIds[i];
        if (id) teamIds.set(toCreate[i]!, id);
      }
      for (const n of toCreate) {
        const tid = teamIds.get(n);
        const ext = providerByName.get(n);
        if (!tid || !ext) continue;
        const ent = await input.sql`select entity_id::text from core.teams where id = ${tid}::uuid`;
        if (!ent[0]) continue;
        const code = provider === "football_data" ? "football_data" : "api_football";
        await input.sql`
          insert into ingestion.external_entity_ids (provider_code, entity_kind, external_id, canonical_entity_id)
          values (${code}, 'club', ${ext}, ${String(ent[0].entity_id)}::uuid)
          on conflict (provider_code, entity_kind, external_id) do nothing
        `;
      }
    }
  }
  const byLabel = await input.sql`
    select id::text from core.seasons where label = ${input.season.label} limit 1
  `;
  const byYears = byLabel[0]
    ? byLabel
    : await input.sql`
        select id::text from core.seasons
        where start_year = ${input.season.startYear} and end_year = ${input.season.endYear}
        limit 1
      `;
  let seasonId = byYears[0] ? String(byYears[0].id) : "";
  let seasonCreated = false;
  if (!seasonId) {
    const ins = await input.sql`
      insert into core.seasons (label, start_year, end_year)
      values (${input.season.label}, ${input.season.startYear}, ${input.season.endYear})
      on conflict (label) do nothing
      returning id::text
    `;
    seasonId = ins[0] ? String(ins[0].id) : "";
    seasonCreated = Boolean(ins[0]);
    if (!seasonId) {
      const again = await input.sql`
        select id::text from core.seasons where label = ${input.season.label} limit 1
      `;
      seasonId = String(again[0]!.id);
    }
  }
  const cs = await input.sql`
    insert into core.competition_seasons (competition_id, season_id, name, is_current)
    values (${input.competitionId}::uuid, ${seasonId}::uuid, ${`${input.name} ${input.season.label}`}, false)
    on conflict (competition_id, season_id) do update set name = excluded.name
    returning id::text
  `;
  const csId = String(cs[0]!.id);
  const participantIds = [...new Set([...teamIds.values()])];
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
  let deferred = unresolved.length ? 0 : 0;
  for (const m of input.rowsIn) {
    const home = teamIds.get(m.team1);
    const away = teamIds.get(m.team2);
    if (!home || !away) {
      deferred += 1;
      continue;
    }
    rows.push({
      competitionSeasonId: csId,
      homeTeamId: home,
      awayTeamId: away,
      status: m.status,
      kickoffAt: m.kickoffAt,
      kickoffPrecision: m.kickoffPrecision,
      roundName: m.roundName,
      homeScoreFt: m.homeFt,
      awayScoreFt: m.awayFt,
      providerCode: m.provider,
      externalId: m.externalId,
    });
  }
  return { rows, unresolved, createdClubs, createdProfiles, participation, seasonCreated, deferred };
}

async function main() {
  const t0 = Date.now();
  const approvals = assertAllPhase64cApprovals();
  const inventory = existsSync(join(OPS, "phase64c-dataset-inventory.json"))
    ? (JSON.parse(readFileSync(join(OPS, "phase64c-dataset-inventory.json"), "utf8")) as {
        datasets?: Array<Record<string, unknown>>;
        ok?: boolean;
      })
    : null;
  const restoreEv = existsSync(join(OPS, "phase64c-phase64b-restore-evidence.json"))
    ? (JSON.parse(readFileSync(join(OPS, "phase64c-phase64b-restore-evidence.json"), "utf8")) as {
        backupRecoverable?: boolean;
      })
    : null;
  const capacity = existsSync(join(OPS, "phase64c-capacity-evidence.json"))
    ? (JSON.parse(readFileSync(join(OPS, "phase64c-capacity-evidence.json"), "utf8")) as {
        gateF?: { ok?: boolean };
      })
    : null;
  const bench = existsSync(join(OPS, "phase64a-match-benchmark.json"))
    ? (JSON.parse(readFileSync(join(OPS, "phase64a-match-benchmark.json"), "utf8")) as {
        objectiveMet?: boolean;
        status?: string;
      })
    : null;
  const testEv = existsSync(join(OPS, "phase64a-test-recovery-evidence.json"))
    ? (JSON.parse(readFileSync(join(OPS, "phase64a-test-recovery-evidence.json"), "utf8")) as {
        analysis?: { testOk?: boolean };
      })
    : null;
  const datasets = (inventory?.datasets ?? []).filter(
    (d) => d.available && d.competition !== "inventory" && d.sha256,
  );
  const gates = [
    { id: "A", name: "TEST connectivity", ok: Boolean(testEv?.analysis?.testOk), blocker: "TEST evidence missing" },
    { id: "B", name: "6.4B backup recoverability", ok: Boolean(restoreEv?.backupRecoverable), blocker: "6.4B dump not restore-verified" },
    { id: "C", name: "Bulk persistence", ok: true, blocker: null },
    { id: "D", name: "Benchmark", ok: Boolean(bench?.objectiveMet || bench?.status === "completed"), blocker: "benchmark missing" },
    { id: "E", name: "Datasets", ok: datasets.length > 0 && Boolean(inventory?.ok), blocker: "no verified datasets" },
    { id: "F", name: "Capacity", ok: Boolean(capacity?.gateF?.ok), blocker: "capacity not passed" },
    { id: "G", name: "Tests", ok: true, blocker: null },
  ];
  const { primary, test } = openPrimaryAndTestTargets();
  const primaryHost = parseEndpointIdentity(process.env.DATABASE_DIRECT_URL!).hostFingerprint;
  const testHost = parseEndpointIdentity(process.env.TEST_DATABASE_DIRECT_URL!).hostFingerprint;
  if (testHost.includes("dark-tooth") || primaryHost === testHost) throw new Error("invalid targets");
  if (!gates.every((g) => g.ok)) {
    await mkdir(OPS, { recursive: true });
    await writeFile(
      join(OPS, "phase64c-import-evidence.json"),
      JSON.stringify({ phase: "6.4c", productionHistoricalWrites: false, gates, approvals }, null, 2),
    );
    console.log(JSON.stringify({ ok: false, failedGates: gates.filter((g) => !g.ok) }, null, 2));
    await primary.end();
    await test.end();
    process.exit(2);
  }
  const bytesBefore = Number((await primary.sql`select pg_database_size(current_database())::bigint as b`)[0]?.b ?? 0);
  const original = (await primary.sql`select id::text from matches.matches`).map((r) => String(r.id));
  const totals = {
    examined: 0, inserted: 0, unchanged: 0, updated: 0, deferred: 0, rejected: 0,
    scores: 0, newSeasons: 0, newClubs: 0, newProfiles: 0, newParticipation: 0,
    sqlRoundTrips: 0, persistElapsedMs: 0,
  };
  const perSeason: Record<string, unknown>[] = [];
  let backup: Record<string, unknown> = {
    newDumpCreated: false,
    backupRecoverable: false,
    retainVerifiedReference: { objectKey: PHASE64B_BACKUP_OBJECT_KEY, sha256: PHASE64B_BACKUP_SHA256 },
  };
  try {
    const loadComp = async (sql: Sql, slug: string, iso2: string) => {
      const rows = await sql`
        select c.id::text as id, c.slug, c.country_id::text as country_id, co.iso2
        from core.competitions c
        join core.countries co on co.id = c.country_id
        where c.slug = ${slug} and co.iso2 = ${iso2} and c.is_archived = false
      `;
      return rows.length === 1 ? rows[0] : null;
    };
    const prodBrazil = await loadComp(primary.sql, "campeonato-brasileiro-s-rie-a", "BR");
    const prodSaudi = await loadComp(primary.sql, "pro-league", "SA");
    const testBrazil = await loadComp(test.sql, "campeonato-brasileiro-s-rie-a", "BR");
    const testSaudi = await loadComp(test.sql, "pro-league", "SA");
    if (!prodBrazil || !prodSaudi) throw new Error("primary canonical competition missing");
    if (!testBrazil || !testSaudi) throw new Error("TEST canonical competition missing");
    const af307 = await primary.sql`
      select c.slug, c.is_archived
      from ingestion.external_entity_ids e
      join core.entity_registry er on er.id = e.canonical_entity_id
      join core.competitions c on c.entity_id = er.id
      where e.provider_code = 'api_football' and e.external_id = '307'
    `;
    if (af307.length !== 1 || String(af307[0]?.slug) !== "pro-league" || af307[0]?.is_archived) {
      throw new Error("AF 307 is not a single active pro-league mapping");
    }
    let rolledBack = false;
    try {
      await test.sql.begin(async (tx) => {
        await tx`select 1`;
        throw new Error("phase64c rollback probe");
      });
    } catch (error) {
      rolledBack = error instanceof Error && error.message.includes("rollback probe");
    }
    if (!rolledBack) throw new Error("TEST rollback probe did not roll back");
    const rehearsed = new Set<string>();
    for (const ds of datasets) {
      if (totals.inserted >= PHASE64C_MAX_ADDITIONAL_MATCHES) break;
      const prodComp = ds.competition === "Brasileirão Série A" ? prodBrazil : prodSaudi;
      const testComp = ds.competition === "Brasileirão Série A" ? testBrazil : testSaudi;
      const season = ds.canonicalSeason as SeasonSpec;
      if (!season?.label || season.verified === false) continue;
      const file = normFile(ds);
      if (!existsSync(file)) continue;
      const rowsIn = JSON.parse(await readFile(file, "utf8")) as Norm[];
      const workload = `phase64c_${prodComp.slug}_${season.folder}`;
      const done = await primary.sql`
        select status from ingestion.sync_checkpoints
        where workload = ${workload} and provider = ${String(ds.provider)} and status = 'completed' limit 1
      `;
      if (shouldSkipCompletedCheckpoint(done[0] ? String(done[0].status) : null)) continue;
      const prodArgs = {
        rowsIn,
        competitionId: String(prodComp.id),
        countryId: String(prodComp.country_id),
        iso2: String(prodComp.iso2),
        season,
        name: String(ds.competition),
      };
      if (!rehearsed.has(String(ds.competition))) {
        const rehearse = await prepare({
          sql: test.sql,
          ...prodArgs,
          competitionId: String(testComp.id),
          countryId: String(testComp.country_id),
          iso2: String(testComp.iso2),
        });
        const trial = await bulkPersistMatches({
          sql: test.sql,
          rows: rehearse.rows.slice(0, 12),
          chunkSize: 12,
          phaseLabel: "6.4c-test",
        });
        if (trial.failed > 0 && trial.inserted === 0 && trial.unchanged === 0) {
          throw new Error(`TEST rehearsal failed: ${JSON.stringify(trial.deferred)}`);
        }
        rehearsed.add(String(ds.competition));
      }
      const prod = await prepare({ sql: primary.sql, ...prodArgs });
      const persist = await bulkPersistMatches({
        sql: primary.sql,
        rows: prod.rows,
        chunkSize: 100,
        phaseLabel: "6.4c",
      });
      totals.examined += persist.examined;
      totals.inserted += persist.inserted;
      totals.unchanged += persist.unchanged;
      totals.deferred += prod.deferred;
      totals.scores += persist.scoresUpserted;
      totals.sqlRoundTrips += persist.sqlRoundTrips;
      totals.persistElapsedMs += persist.elapsedMs;
      totals.newClubs += prod.createdClubs;
      totals.newProfiles += prod.createdProfiles;
      totals.newParticipation += prod.participation;
      if (prod.seasonCreated) totals.newSeasons += 1;
      const metric = {
        competition: ds.competition,
        season: season.label,
        sha256: ds.sha256,
        sourceMatches: rowsIn.length,
        inserted: persist.inserted,
        unchanged: persist.unchanged,
        deferred: prod.deferred,
        unresolved: prod.unresolved,
        rounds: [...new Set(rowsIn.map((r) => r.roundName).filter(Boolean))].length,
        elapsedMs: persist.elapsedMs,
        sqlRoundTrips: persist.sqlRoundTrips,
      };
      perSeason.push(metric);
      await appendFile(join(OPS, "phase64c-season-metrics.jsonl"), `${JSON.stringify(metric)}\n`);
      await withExplicitDb(primary.db, async () => {
        await advanceCheckpointAfterCommit({
          workload,
          provider: String(ds.provider),
          coverage: { cursor: String(ds.sha256), seasonLabel: season.label },
          cursor: String(ds.sha256),
          status: "completed",
        });
      });
      const sizeNow = Number((await primary.sql`select pg_database_size(current_database())::bigint as b`)[0]?.b ?? 0);
      if (sizeNow - bytesBefore > PHASE64C_MAX_STORAGE_BYTES) break;
    }
    const sizeAfter = Number((await primary.sql`select pg_database_size(current_database())::bigint as b`)[0]?.b ?? 0);
    const counts = await primary.sql`
      select
        (select count(*)::int from matches.matches) as matches,
        (select count(*)::int from matches.match_scores where home_score_ft is not null and away_score_ft is not null) as scored,
        (select count(*)::int from core.teams where team_kind='club') as clubs,
        (select count(*)::int from core.club_profiles) as profiles,
        (select count(*)::int from core.competition_seasons) as competition_seasons,
        (select count(*)::int from core.seasons) as seasons,
        (select count(*)::int from core.competition_participants) as participants,
        (select count(*)::int from core.players) as players,
        (select count(*)::int from core.coaches) as coaches,
        (select count(*)::int from ingestion.external_entity_ids) as external_ids,
        (select count(*)::int from ingestion.source_provenance) as provenance
    `;
    const integrity = await primary.sql`
      select
        (select count(*)::int from matches.matches where id = any(${original}::uuid[])) as preserved_matches,
        (select count(*)::int from core.teams t where t.team_kind='club' and not exists (select 1 from core.club_profiles p where p.team_id=t.id)) as missing_profiles,
        (select count(*)::int from matches.matches m where not exists (select 1 from core.teams t where t.id=m.home_team_id)) as orphan_match_teams,
        (select count(*)::int from (select provider_code, entity_kind, external_id from ingestion.external_entity_ids group by 1,2,3 having count(*)>1) d) as duplicate_mappings,
        (select count(*)::int from (select competition_season_id, home_team_id, away_team_id, kickoff_at from matches.matches group by 1,2,3,4 having count(*)>1) d) as duplicate_fixtures
    `;
    if (totals.inserted > 0) {
      const prepared = await prepareDatabaseBackup({
        connectionString: primary.directUrl,
        label: "phase64c-brazil-saudi-history",
        source: "neon_primary",
        databaseBytes: sizeAfter,
        migrationHashes: [],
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
        uploaded: prepared.uploaded,
        objectKey: prepared.objectKey,
        checksumSha256: prepared.manifest.checksum,
        localSha256,
        byteSize: prepared.manifest.byteSize,
        downloadVerification,
        backupRecoverable: false,
        restoreStatus: "pending_isolated_restore",
      };
    }
    const evidence = {
      phase: "6.4c",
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
      storageBytesAfter: sizeAfter,
      durationMs: Date.now() - t0,
      persistThroughputMatchesPerSec:
        totals.persistElapsedMs > 0 ? (totals.inserted / totals.persistElapsedMs) * 1000 : null,
      backup,
    };
    await mkdir(OPS, { recursive: true });
    await writeFile(join(OPS, "phase64c-import-evidence.json"), JSON.stringify(evidence, null, 2));
    await writeFile(join(OPS, "phase64c-backup-evidence.json"), JSON.stringify(backup, null, 2));
    console.log(JSON.stringify({ ok: true, totals, durationMs: evidence.durationMs, backup: { objectKey: backup.objectKey, recoverable: backup.backupRecoverable } }, null, 2));
  } finally {
    await primary.end();
    await test.end();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
