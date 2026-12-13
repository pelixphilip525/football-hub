import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const SHA256 = "6a767b85bb75b8a3cf12bc34f529e861b0801e840fd386be242b9823387987d9";
const DATABASE = "football_hub_postrepair_20261212";
const HASHES = [
  "dcce4b48a36d75989077732cb21984a82268144cffe37e8f06587a6df02a73be",
  "4615bb8c052e6bccf0bdb393776d94915b995851bb3e99c2fecdee0097441aeb",
  "73ca31325ccdfceaebaf31960201010ff424e98e22ff1d9a45ba140e63a83625",
  "0a6cd528d7b87175cffb8af89cec9a675d92cb153958c6bf11752bce62b4ea73",
];
const UUIDS = [
  "a2548010-33ae-462c-8b5f-a7b9404bb911",
  "54e35fe0-af2c-4807-a0f7-d564d47d3615",
  "d212e433-d98f-4559-90b8-02d4e5d0224d",
  "f277e7b1-4425-4342-8de2-e9978c7cd42c",
  "e6de3e31-f31b-47f6-89c3-6142a336f935",
  "fbd18876-5f4d-44d3-a226-b089b9af3915",
  "008481d8-242c-4dca-a363-e6e394e285ad",
];

type VerifyRow = {
  server_addr: string;
  version: string;
  database: string;
  matches: number;
  clubs: number;
  national_teams: number;
  players: number;
  coaches: number;
  stadiums: number;
  official_standings: number;
  media_assets: number;
  media_object_keys: number;
  media_digests: number;
  media_bytes: number;
  administrators: number;
  schedules: number;
  enabled_schedules: number;
  news_articles: number;
  audit_rows: number;
  foreign_keys: number;
  invalid_foreign_keys: number;
  operational_columns: number;
  migration_hashes: string[];
  tables: string[];
  representative_hits: Record<string, number>;
};

function fail(reason: string, extra: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ ok: false, cleanRestoreVerified: false, reason, ...extra }));
  process.exit(1);
}

const removed = Number(process.argv[2] ?? "");
const transformedSha = process.argv[3] ?? "";
const transformedBytes = Number(process.argv[4] ?? "");
const restoreExit = Number(process.argv[5] ?? "");
if (!Number.isInteger(removed) || removed < 0 || !/^[0-9a-f]{64}$/.test(transformedSha) || !Number.isInteger(transformedBytes) || transformedBytes <= 0) {
  fail("transform-metadata-missing");
}
if (restoreExit !== 0) fail("restore-exit", { restoreExit });

const row = JSON.parse(readFileSync(join(".restore", "phase16a6-verify-out.json"), "utf8")) as VerifyRow;
const expectedTables = readFileSync(join("scripts", "phase16a3-expected-tables.txt"), "utf8").split(/\r?\n/).filter(Boolean);
const problems: string[] = [];
if (!String(row.server_addr ?? "").startsWith("127.0.0.1")) problems.push("server-addr");
if (!String(row.version ?? "").startsWith("18")) problems.push("server-version");
if (row.database !== DATABASE) problems.push("database");
if (row.matches !== 18072) problems.push("matches");
if (row.clubs !== 408) problems.push("clubs");
if (row.national_teams !== 66) problems.push("national-teams");
if (row.players !== 951) problems.push("players");
if (row.coaches !== 68) problems.push("coaches");
if (row.stadiums !== 224) problems.push("stadiums");
if (row.official_standings !== 8) problems.push("standings");
if (row.media_assets !== 71 || row.media_object_keys !== 71 || row.media_digests !== 71) problems.push("media");
if (row.administrators !== 1) problems.push("administrators");
if (row.schedules !== 0 || row.enabled_schedules !== 0) problems.push("schedules");
if (row.news_articles !== 0) problems.push("news");
if (row.foreign_keys !== 117 || row.invalid_foreign_keys !== 0) problems.push("foreign-keys");
if (row.operational_columns !== 10) problems.push("operational-columns");
if (JSON.stringify(row.migration_hashes) !== JSON.stringify(HASHES)) problems.push("migration-hashes");
if (JSON.stringify(row.tables) !== JSON.stringify(expectedTables)) problems.push("tables");
if (row.tables.length !== 81 || expectedTables.length !== 81) problems.push("table-count");
if (UUIDS.some((id) => row.representative_hits?.[id] !== 1)) problems.push("representative-uuids");

const evidence = {
  phase: "16A.6",
  at: new Date().toISOString(),
  database: DATABASE,
  engine: "local-postgresql",
  serverVersion: row.version ?? null,
  serverAddr: row.server_addr ?? null,
  priorDatabasesPreserved: ["football_hub_restore_20261211", "football_hub_restore_20261212", "football_hub_postmigration_20261212", "football_hub_postimport_20261212"],
  objectKey: "postgres/2026-12-12/phase16a6-post-repair.dump",
  dumpBytes: 8423504,
  dumpSha256: SHA256,
  transformedSqlSha256: transformedSha,
  transformedSqlBytes: transformedBytes,
  pgAttverLinesRemoved: removed,
  restoreErrors: problems.length === 0 ? 0 : problems.length,
  neonUnchanged: true,
  neonDatabaseCreated: false,
  matches: row.matches,
  clubs: row.clubs,
  nationalTeams: row.national_teams,
  players: row.players,
  coaches: row.coaches,
  stadiums: row.stadiums,
  officialStandings: row.official_standings,
  mediaAssets: row.media_assets,
  administrators: row.administrators,
  enabledSchedules: row.enabled_schedules,
  foreignKeys: row.foreign_keys,
  invalidForeignKeys: row.invalid_foreign_keys,
  applicationTables: row.tables?.length ?? 0,
  migrationHashes: row.migration_hashes,
  representativeUuidHits: row.representative_hits,
  cleanRestoreVerified: problems.length === 0,
  problems,
};
writeFileSync("docs/ops/phase16a6-clean-restore-evidence.json", `${JSON.stringify(evidence, null, 2)}\n`);
if (problems.length > 0) fail("verification-mismatch", { problems });

const backupPath = "docs/ops/phase16a6-post-repair-backup-evidence.json";
const backup = JSON.parse(readFileSync(backupPath, "utf8")) as { sha256?: string };
if (backup.sha256 !== SHA256) fail("backup-evidence-sha");
const backupNext = {
  ...JSON.parse(readFileSync(backupPath, "utf8")),
  restoreValidated: true,
  restoreDatabaseCreated: true,
  restoreDatabaseName: DATABASE,
  neonDatabaseCreated: false,
};
writeFileSync(backupPath, `${JSON.stringify(backupNext, null, 2)}\n`);
const planPath = "docs/ops/phase16a6-activation-plan.json";
const plan = JSON.parse(readFileSync(planPath, "utf8")) as Record<string, unknown>;
plan.restoreValidated = true;
plan.restoreDatabaseCreated = true;
plan.restoreDatabaseName = DATABASE;
plan.reason = "Clean local restore of the post-repair dump succeeded. No Neon database was created. Earlier local restore databases were preserved.";
writeFileSync(planPath, `${JSON.stringify(plan, null, 2)}\n`);
console.log(JSON.stringify({
  ok: true,
  cleanRestoreVerified: true,
  database: DATABASE,
  dumpSha256: SHA256,
  transformedSqlSha256: transformedSha,
  pgAttverLinesRemoved: removed,
  applicationTables: 81,
  foreignKeys: 117,
  invalidForeignKeys: 0,
  matches: 18072,
  officialStandings: 8,
  administrators: 1,
  enabledSchedules: 0,
}));
