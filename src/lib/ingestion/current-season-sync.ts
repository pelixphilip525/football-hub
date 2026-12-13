import { createHash } from "node:crypto";
import type postgres from "postgres";
import { normalizeFootballDataMatch } from "./normalizers/football-data";
import { batchInsertClubsWithProfiles } from "./persistence/batch-club-insert";

/**
 * Current-season sync planner. Dry-run by default.
 * Coverage claims come from docs/ops/phase64-historical-source-plan.json.
 * A free-list membership is not proof that the current season is open.
 */

export const SYNC_APPROVAL = "OWNER_FOOTBALL_SYNC_OK";
export const SYNC_PRODUCTION_APPROVAL = "OWNER_FOOTBALL_SYNC_PRODUCTION_OK";
export const PRODUCTION_NEW_MATCH_LIMIT = 50;

const FORBIDDEN_TOKENS = [
  "OWNER_MEDIA_COLLECT_OK",
  "OWNER_PHASE65B1_MEDIA_OK",
  "OWNER_PHASE65B_MEDIA_OK",
  "OWNER_PHASE65A_MEDIA_OK",
  "OWNER_PHASE65A1_MEDIA_OK",
];

export type SyncMode = "plan" | "fixtures" | "results" | "standings" | "all";

export type CompetitionSupport =
  | "football_data_free_list"
  | "football_data_when_listed"
  | "api_football_historical_only"
  | "unverified_free_tier";

export type SeasonStyle = "split" | "calendar";

export type SyncCompetition = {
  slug: string;
  name: string;
  primary: boolean;
  fdCode: string | null;
  afLeagueId: number | null;
  support: CompetitionSupport;
  seasonStyle: SeasonStyle;
  note: string;
};

export const POST_MIGRATION_BACKUP = {
  objectKey: "postgres/2026-12-12/phase16a3-post-migration.dump",
  sha256: "01b0d2a03579538f3c9282df5deeb6c52e0e9802ad482d8aa90a52da1abe255f",
  hashes: [
    "dcce4b48a36d75989077732cb21984a82268144cffe37e8f06587a6df02a73be",
    "4615bb8c052e6bccf0bdb393776d94915b995851bb3e99c2fecdee0097441aeb",
    "73ca31325ccdfceaebaf31960201010ff424e98e22ff1d9a45ba140e63a83625",
    "0a6cd528d7b87175cffb8af89cec9a675d92cb153958c6bf11752bce62b4ea73",
  ],
};

/** Season windows from the 2026-12-12 free-plan competition list. ELC is outside this scope. */
export const LIVE_SEASON_WINDOWS: Record<string, { start: string; end: string; seasonYear: number }> = {
  PL: { start: "2026-08-21", end: "2027-05-30", seasonYear: 2026 },
  PPL: { start: "2026-08-08", end: "2027-05-16", seasonYear: 2026 },
  PD: { start: "2026-08-16", end: "2027-05-30", seasonYear: 2026 },
  SA: { start: "2026-08-23", end: "2027-05-30", seasonYear: 2026 },
  BL1: { start: "2026-08-28", end: "2027-05-22", seasonYear: 2026 },
  FL1: { start: "2026-08-22", end: "2027-05-29", seasonYear: 2026 },
  BSA: { start: "2026-01-28", end: "2026-12-02", seasonYear: 2026 },
  DED: { start: "2026-08-07", end: "2027-05-23", seasonYear: 2026 },
  CL: { start: "2026-09-08", end: "2027-01-27", seasonYear: 2026 },
  CLI: { start: "2026-02-04", end: "2026-11-28", seasonYear: 2026 },
  WC: { start: "2026-06-11", end: "2026-07-19", seasonYear: 2026 },
  EC: { start: "2024-06-14", end: "2024-07-14", seasonYear: 2024 },
};

export const CURRENT_SEASON_COMPETITIONS: SyncCompetition[] = [
  { slug: "premier-league", name: "Premier League", primary: true, fdCode: "PL", afLeagueId: 39, support: "football_data_free_list", seasonStyle: "split", note: "Live-verified fixtures and standings on 2026-12-12." },
  { slug: "primeira-liga", name: "Primeira Liga", primary: false, fdCode: "PPL", afLeagueId: 94, support: "football_data_free_list", seasonStyle: "split", note: "Live-verified fixtures and standings on 2026-12-12." },
  { slug: "primera-division", name: "La Liga", primary: true, fdCode: "PD", afLeagueId: 140, support: "football_data_free_list", seasonStyle: "split", note: "On the 2026-12-12 free-plan list. Canonical slug is primera-division." },
  { slug: "serie-a", name: "Serie A", primary: true, fdCode: "SA", afLeagueId: 135, support: "football_data_free_list", seasonStyle: "split", note: "On the 2026-12-12 free-plan list. Match payloads were not requested." },
  { slug: "bundesliga", name: "Bundesliga", primary: true, fdCode: "BL1", afLeagueId: 78, support: "football_data_free_list", seasonStyle: "split", note: "On the 2026-12-12 free-plan list. Match payloads were not requested." },
  { slug: "ligue-1", name: "Ligue 1", primary: true, fdCode: "FL1", afLeagueId: 61, support: "football_data_free_list", seasonStyle: "split", note: "On the 2026-12-12 free-plan list. Match payloads were not requested." },
  { slug: "campeonato-brasileiro-s-rie-a", name: "Campeonato Brasileiro Série A", primary: true, fdCode: "BSA", afLeagueId: 71, support: "football_data_free_list", seasonStyle: "calendar", note: "Listed season ended 2026-12-02." },
  { slug: "eredivisie", name: "Eredivisie", primary: false, fdCode: "DED", afLeagueId: 88, support: "football_data_free_list", seasonStyle: "split", note: "On the 2026-12-12 free-plan list. Match payloads were not requested." },
  { slug: "uefa-champions-league", name: "UEFA Champions League", primary: false, fdCode: "CL", afLeagueId: 2, support: "football_data_free_list", seasonStyle: "split", note: "On the 2026-12-12 free-plan list. Canonical slug is uefa-champions-league." },
  { slug: "copa-libertadores", name: "Copa Libertadores", primary: false, fdCode: "CLI", afLeagueId: 13, support: "football_data_free_list", seasonStyle: "calendar", note: "CLI season ended 2026-11-28." },
  { slug: "fifa-world-cup", name: "FIFA World Cup", primary: false, fdCode: "WC", afLeagueId: 1, support: "football_data_free_list", seasonStyle: "calendar", note: "Listed season ended 2026-07-19." },
  { slug: "uefa-european-championship", name: "European Championship", primary: false, fdCode: "EC", afLeagueId: 4, support: "football_data_free_list", seasonStyle: "calendar", note: "Listed season ended 2024-07-14." },
  { slug: "saudi-pro-league", name: "Saudi Pro League", primary: true, fdCode: null, afLeagueId: 307, support: "api_football_historical_only", seasonStyle: "calendar", note: "Absent from the Football-Data.org free list. API-Football is not called in this phase." },
];

export function competitionIsActive(code: string, now: Date) {
  const window = LIVE_SEASON_WINDOWS[code];
  if (!window) return false;
  const day = now.toISOString().slice(0, 10);
  return day >= window.start && day <= window.end;
}

export type PlannedRequest = {
  id: string;
  mode: Exclude<SyncMode, "plan" | "all">;
  provider: "football_data";
  competition: string;
  fdCode: string;
  operation: "matches" | "standings" | "teams";
  path: string;
  query: Record<string, string | number>;
  estimatedRequests: 1;
};

export type SyncPlan = {
  mode: SyncMode;
  dryRun: boolean;
  seasonLabel: string;
  window: { from: string; to: string };
  providers: Array<{ provider: string; role: string }>;
  supported: Array<{ name: string; fdCode: string; note: string }>;
  unsupported: Array<{ name: string; support: CompetitionSupport; note: string }>;
  requests: PlannedRequest[];
  estimatedRequests: number;
  requestLimit: number;
  quota: { footballDataMinuteLimit: 10; footballDataInternalDailyBudget: 100; note: string };
  authorization: string;
  checkpointKey: string;
};

export function assertSyncApproval(token: string | null | undefined) {
  if (token === SYNC_PRODUCTION_APPROVAL || !token || FORBIDDEN_TOKENS.includes(token) || token !== SYNC_APPROVAL) {
    return { ok: false as const, blockers: [`OWNER_FOOTBALL_SYNC_APPROVAL=${SYNC_APPROVAL}`] };
  }
  return { ok: true as const, blockers: [] as string[] };
}

export function assertSyncProductionApproval(token: string | null | undefined) {
  if (token === SYNC_APPROVAL || !token || FORBIDDEN_TOKENS.includes(token) || token !== SYNC_PRODUCTION_APPROVAL) {
    return { ok: false as const, blockers: [`OWNER_FOOTBALL_SYNC_PRODUCTION_APPROVAL=${SYNC_PRODUCTION_APPROVAL}`] };
  }
  return { ok: true as const, blockers: [] as string[] };
}

export function syncCheckpointFile(target: string | null) {
  return target === "production" ? "checkpoint-production.json" : "checkpoint.json";
}

export function seasonFor(style: SeasonStyle, now: Date) {
  const year = now.getUTCFullYear();
  if (style === "calendar") return { year, label: String(year) };
  const start = now.getUTCMonth() + 1 >= 7 ? year : year - 1;
  return { year: start, label: `${start}/${String(start + 1).slice(2)}` };
}

function isoDay(date: Date) {
  return date.toISOString().slice(0, 10);
}

function addDays(date: Date, days: number) {
  return new Date(date.getTime() + days * 86_400_000);
}

/** Request ids confirmed in docs/ops/phase16a5-quota-reconciliation.json. */
export const COMPLETED_FOOTBALL_DATA_REQUESTS = [
  "football_data:PL:results:2026-11-27:2026-12-25",
  "football_data:PL:fixtures:2026-11-28:2026-12-26",
  "football_data:PL:results:2026-11-28:2026-12-26",
  "football_data:PL:standings:2026",
  "football_data:PPL:fixtures:2026-11-28:2026-12-26",
  "football_data:PPL:results:2026-11-28:2026-12-26",
  "football_data:PPL:standings:2026",
  "football_data:PD:fixtures:2026-11-28:2026-12-26",
  "football_data:PD:results:2026-11-28:2026-12-26",
  "football_data:PD:standings:2026",
  "football_data:SA:fixtures:2026-11-28:2026-12-26",
  "football_data:SA:results:2026-11-28:2026-12-26",
  "football_data:SA:standings:2026",
  "football_data:BL1:fixtures:2026-11-28:2026-12-26",
  "football_data:BL1:results:2026-11-28:2026-12-26",
  "football_data:BL1:standings:2026",
  "football_data:FL1:fixtures:2026-11-28:2026-12-26",
  "football_data:FL1:results:2026-11-28:2026-12-26",
  "football_data:FL1:standings:2026",
  "football_data:DED:fixtures:2026-11-28:2026-12-26",
  "football_data:DED:results:2026-11-28:2026-12-26",
  "football_data:DED:standings:2026",
  "football_data:CL:fixtures:2026-11-28:2026-12-26",
  "football_data:CL:results:2026-11-28:2026-12-26",
  "football_data:CL:standings:2026",
];

export const RESULTS_REFRESH_LIMIT = 8;

export function footballDataRequestSatisfied(requestId: string, completed = COMPLETED_FOOTBALL_DATA_REQUESTS, now = new Date()) {
  if (completed.includes(requestId)) return true;
  const parts = requestId.split(":");
  if (parts.length !== 5 || parts[0] !== "football_data") return false;
  const [, code, mode, from, to] = parts;
  if (mode !== "results" && mode !== "fixtures") return false;
  const today = now.toISOString().slice(0, 10);
  return completed.some((id) => {
    const other = id.split(":");
    if (other.length !== 5 || other[1] !== code || other[2] !== mode) return false;
    const covers = other[3]! <= from && other[4]! >= to;
    return covers && other[4]! < today;
  });
}

/** Free-list competitions with a scheduled kickoff already in the past, most stale first. */
export function staleResultTargets(
  rows: Array<{ slug: string; stale: number }>,
  now: Date,
  limit = RESULTS_REFRESH_LIMIT,
) {
  const active = new Set(
    CURRENT_SEASON_COMPETITIONS
      .filter((competition) => competition.fdCode != null && competition.support === "football_data_free_list" && competitionIsActive(competition.fdCode, now))
      .map((competition) => competition.slug),
  );
  return rows
    .filter((row) => row.stale > 0 && active.has(row.slug))
    .sort((a, b) => b.stale - a.stale || a.slug.localeCompare(b.slug))
    .slice(0, Math.max(0, limit))
    .map((row) => row.slug);
}

export function syncWindow(now: Date, from: string | null, to: string | null) {
  return {
    from: from ?? isoDay(addDays(now, -14)),
    to: to ?? isoDay(addDays(now, 14)),
  };
}

export async function ensureCompetitionSeason(
  sql: postgres.Sql,
  input: { slug: string; seasonYear: number; seasonStyle: SeasonStyle; fdCode: string },
): Promise<{ id: string } | { id: null; reason: string }> {
  const competitions = await sql<Array<{ id: string }>>`
    select id::text as id from core.competitions
    where slug = ${input.slug} and is_archived = false
    limit 2`;
  if (competitions.length !== 1) return { id: null, reason: competitions.length ? "ambiguous_competition" : "competition_unresolved" };
  const competitionId = competitions[0]!.id;
  const linked = await sql<Array<{ id: string }>>`
    select cs.id::text as id
    from core.competition_seasons cs
    join core.seasons s on s.id = cs.season_id
    where cs.competition_id = ${competitionId}::uuid and s.start_year = ${input.seasonYear}
    limit 2`;
  if (linked.length > 1) return { id: null, reason: "ambiguous_season" };
  if (linked[0]) return { id: linked[0].id };

  const anchor = new Date(Date.UTC(input.seasonYear, input.seasonStyle === "split" ? 7 : 0, 1));
  const season = seasonFor(input.seasonStyle, anchor);
  const endYear = input.seasonStyle === "calendar" ? input.seasonYear : input.seasonYear + 1;
  const window = LIVE_SEASON_WINDOWS[input.fdCode];
  const inserted = await sql<Array<{ id: string }>>`
    insert into core.seasons (label, start_year, end_year)
    values (${season.label}, ${input.seasonYear}, ${endYear})
    on conflict (label) do nothing
    returning id::text`;
  const seasonId = inserted[0]?.id ?? (await sql<Array<{ id: string }>>`
    select id::text as id from core.seasons
    where label = ${season.label} and start_year = ${input.seasonYear} and end_year = ${endYear}
    limit 1`)[0]?.id;
  if (!seasonId) return { id: null, reason: "competition_unresolved" };
  const created = await sql<Array<{ id: string }>>`
    insert into core.competition_seasons (competition_id, season_id, name, start_date, end_date, is_current)
    values (
      ${competitionId}::uuid, ${seasonId}::uuid, ${season.label},
      ${window?.start ?? null}::date, ${window?.end ?? null}::date, true
    )
    on conflict (competition_id, season_id) do update set updated_at = now()
    returning id::text`;
  const id = created[0]?.id;
  if (!id) return { id: null, reason: "competition_unresolved" };
  await sql`
    update core.competition_seasons
    set is_current = false, updated_at = now()
    where competition_id = ${competitionId}::uuid and id <> ${id}::uuid and is_current = true`;
  return { id };
}

function executable(competition: SyncCompetition, now: Date) {
  return competition.support === "football_data_free_list" && competition.fdCode != null && competitionIsActive(competition.fdCode, now);
}

export function buildSyncPlan(input: {
  mode: SyncMode;
  now: Date;
  competition?: string | null;
  from?: string | null;
  to?: string | null;
  requestLimit?: number;
  completed?: string[];
  dryRun?: boolean;
}): SyncPlan {
  const limit = input.requestLimit ?? 8;
  const completed = new Set(input.completed ?? []);
  const selected = CURRENT_SEASON_COMPETITIONS.filter((competition) => {
    if (!input.competition) return true;
    const needle = input.competition.toLowerCase();
    return competition.slug === needle || competition.fdCode?.toLowerCase() === needle || competition.name.toLowerCase() === needle;
  });
  const supported = selected.filter((competition) => executable(competition, input.now));
  const unsupported = selected.filter((competition) => !executable(competition, input.now));
  const season = seasonFor("split", input.now);
  const window = syncWindow(input.now, input.from ?? null, input.to ?? null);
  const modes: Array<Exclude<SyncMode, "plan" | "all">> =
    input.mode === "all" || input.mode === "plan"
      ? ["fixtures", "results", "standings"]
      : [input.mode];
  const requests: PlannedRequest[] = [];
  for (const competition of supported) {
    const code = competition.fdCode!;
    const seasonYear = LIVE_SEASON_WINDOWS[code]?.seasonYear ?? seasonFor(competition.seasonStyle, input.now).year;
    for (const mode of modes) {
      if (mode === "standings") {
        requests.push({
          id: `football_data:${code}:standings:${seasonYear}`,
          mode,
          provider: "football_data",
          competition: competition.name,
          fdCode: code,
          operation: "standings",
          path: `/competitions/${code}/standings`,
          query: { season: seasonYear },
          estimatedRequests: 1,
        });
        continue;
      }
      const status = mode === "results" ? "FINISHED" : "SCHEDULED";
      requests.push({
        id: `football_data:${code}:${mode}:${window.from}:${window.to}`,
        mode,
        provider: "football_data",
        competition: competition.name,
        fdCode: code,
        operation: "matches",
        path: `/competitions/${code}/matches`,
        query: { season: seasonYear, status, dateFrom: window.from, dateTo: window.to },
        estimatedRequests: 1,
      });
    }
  }
  const pending = requests.filter((request) => !completed.has(request.id)).slice(0, limit);
  return {
    mode: input.mode,
    dryRun: input.dryRun !== false,
    seasonLabel: season.label,
    window,
    providers: [
      { provider: "football_data", role: "Current fixtures, results, and standings for free-list competitions." },
      { provider: "api_football", role: "Not used for the current season. Free access was observed only through 2024." },
    ],
    supported: supported.map((competition) => ({ name: competition.name, fdCode: competition.fdCode!, note: competition.note })),
    unsupported: unsupported.map((competition) => ({ name: competition.name, support: competition.support, note: competition.note })),
    requests: input.mode === "plan" ? requests : pending,
    estimatedRequests: requests.length,
    requestLimit: limit,
    quota: {
      footballDataMinuteLimit: 10,
      footballDataInternalDailyBudget: 100,
      note: "The daily figure is an internal safety budget, not a provider entitlement. Default limit stays under the 10/minute signal.",
    },
    authorization: `OWNER_FOOTBALL_SYNC_APPROVAL=${SYNC_APPROVAL}`,
    checkpointKey: "ingest:fixture_sync:football_data:current",
  };
}

export type StoredScore = {
  status: string;
  homeFt: number | null;
  awayFt: number | null;
};

export type IncomingScore = StoredScore & { externalId: string };

export type SyncDecision = {
  action: "insert" | "update" | "skip";
  status: string;
  homeFt: number | null;
  awayFt: number | null;
  reason: string;
};

export function reconcileMatch(stored: StoredScore | null, incoming: IncomingScore): SyncDecision {
  const verified = incoming.homeFt != null && incoming.awayFt != null;
  if (incoming.status === "finished" && !verified) {
    return {
      action: "skip",
      status: stored?.status ?? "scheduled",
      homeFt: stored?.homeFt ?? null,
      awayFt: stored?.awayFt ?? null,
      reason: "refused_finish_without_scores",
    };
  }
  if (!stored) {
    return {
      action: "insert",
      status: verified && incoming.status === "finished" ? "finished" : incoming.status === "finished" ? "scheduled" : incoming.status,
      homeFt: verified ? incoming.homeFt : null,
      awayFt: verified ? incoming.awayFt : null,
      reason: "new_fixture",
    };
  }
  const verifiedFinished = stored.status === "finished" && stored.homeFt != null && stored.awayFt != null;
  if (verifiedFinished && !verified) {
    return { action: "skip", status: stored.status, homeFt: stored.homeFt, awayFt: stored.awayFt, reason: "kept_verified_score" };
  }
  const homeFt = incoming.homeFt == null ? stored.homeFt : incoming.homeFt;
  const awayFt = incoming.awayFt == null ? stored.awayFt : incoming.awayFt;
  const status = incoming.status;
  if (status === stored.status && homeFt === stored.homeFt && awayFt === stored.awayFt) {
    return { action: "skip", status, homeFt, awayFt, reason: "unchanged" };
  }
  return { action: "update", status, homeFt, awayFt, reason: verified ? "verified_provider_score" : "status_only" };
}

export type SyncFixture = IncomingScore & {
  homeTeamExternalId: string | null;
  awayTeamExternalId: string | null;
  homeName: string | null;
  awayName: string | null;
  homeCountry: string | null;
  awayCountry: string | null;
  kickoffAt: string | null;
};

export function classifyTeamLookup(input: { mapped: boolean; exactNameMatches: number; countryVerified: boolean }) {
  if (input.mapped) return { action: "use" as const, reason: "mapped" };
  if (input.exactNameMatches > 1) return { action: "defer" as const, reason: "ambiguous_team" };
  if (input.exactNameMatches === 1 && !input.countryVerified) return { action: "defer" as const, reason: "name_only_not_accepted" };
  if (input.exactNameMatches === 1 && input.countryVerified) return { action: "use" as const, reason: "recovered" };
  return { action: "create" as const, reason: "new_team" };
}

export function readSyncFixtures(payload: unknown): SyncFixture[] {
  const matches = payload && typeof payload === "object" && Array.isArray((payload as { matches?: unknown }).matches)
    ? (payload as { matches: unknown[] }).matches
    : [];
  return matches.flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const record = row as Record<string, unknown>;
    const normalized = normalizeFootballDataMatch(record);
    if (!normalized.externalId) return [];
    const home = record.homeTeam as Record<string, unknown> | undefined;
    const away = record.awayTeam as Record<string, unknown> | undefined;
    const homeArea = home?.area as Record<string, unknown> | undefined;
    const awayArea = away?.area as Record<string, unknown> | undefined;
    return [{
      externalId: normalized.externalId,
      status: normalized.status ?? "scheduled",
      homeFt: normalized.homeScoreFt ?? null,
      awayFt: normalized.awayScoreFt ?? null,
      homeTeamExternalId: normalized.homeTeamExternalId ?? null,
      awayTeamExternalId: normalized.awayTeamExternalId ?? null,
      homeName: typeof home?.name === "string" ? home.name : null,
      awayName: typeof away?.name === "string" ? away.name : null,
      homeCountry: typeof homeArea?.code === "string" ? homeArea.code : null,
      awayCountry: typeof awayArea?.code === "string" ? awayArea.code : null,
      kickoffAt: normalized.kickoffAt ?? null,
    }];
  });
}

export function readFootballDataMatches(payload: unknown): IncomingScore[] {
  const matches = payload && typeof payload === "object" && Array.isArray((payload as { matches?: unknown }).matches)
    ? (payload as { matches: unknown[] }).matches
    : [];
  return matches.flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const normalized = normalizeFootballDataMatch(row as Record<string, unknown>);
    if (!normalized.externalId) return [];
    return [{
      externalId: normalized.externalId,
      status: normalized.status ?? "scheduled",
      homeFt: normalized.homeScoreFt ?? null,
      awayFt: normalized.awayScoreFt ?? null,
    }];
  });
}

const RESTORE_HASHES = [
  "dcce4b48a36d75989077732cb21984a82268144cffe37e8f06587a6df02a73be",
  "4615bb8c052e6bccf0bdb393776d94915b995851bb3e99c2fecdee0097441aeb",
];

export function readPostMigrationRecovery(backup: unknown, restore: unknown) {
  const blockers: string[] = [];
  const dump = backup && typeof backup === "object" ? backup as Record<string, unknown> : null;
  const recovered = restore && typeof restore === "object" ? restore as Record<string, unknown> : null;
  if (!dump || !recovered) blockers.push("backup_evidence_missing");
  if (dump?.objectKey !== POST_MIGRATION_BACKUP.objectKey) blockers.push("backup_object_mismatch");
  if (dump?.sha256 !== POST_MIGRATION_BACKUP.sha256 || recovered?.dumpSha256 !== POST_MIGRATION_BACKUP.sha256) blockers.push("backup_checksum_mismatch");
  if (recovered?.cleanRestoreVerified !== true || recovered?.restoreErrors !== 0 || recovered?.database !== "football_hub_postmigration_20261212") {
    blockers.push("backup_not_restore_verified");
  }
  const hashes = Array.isArray(recovered?.migrationHashes) ? recovered.migrationHashes : [];
  if (JSON.stringify(hashes) !== JSON.stringify(POST_MIGRATION_BACKUP.hashes)) blockers.push("migration_hash_mismatch");
  if (recovered?.matches !== 17817) blockers.push("restore_match_count_missing");
  return {
    ok: blockers.length === 0,
    blockers,
    backupRecoverable: blockers.length === 0,
    sha256: POST_MIGRATION_BACKUP.sha256,
    objectKey: POST_MIGRATION_BACKUP.objectKey,
    database: typeof recovered?.database === "string" ? recovered.database : null,
    matches: typeof recovered?.matches === "number" ? recovered.matches : null,
  };
}

export function assessFreshCapacity(input: { planLimitBytes: number; databaseBytes: number; stressMultiplier?: number }) {
  const projected = Math.ceil(input.databaseBytes * (input.stressMultiplier ?? 1.5));
  if (!Number.isFinite(input.planLimitBytes) || projected >= input.planLimitBytes) {
    return { ok: false as const, blockers: ["capacity_exceeded"], projected };
  }
  return { ok: true as const, blockers: [] as string[], projected };
}

export function readSyncBackupEvidence(backup: unknown, restore: unknown) {
  const blockers: string[] = [];
  const dump = backup && typeof backup === "object" ? backup as Record<string, unknown> : null;
  const recovered = restore && typeof restore === "object" ? restore as Record<string, unknown> : null;
  if (!dump || !recovered) blockers.push("backup_evidence_missing");
  const sha = typeof dump?.sha256 === "string" ? dump.sha256 : null;
  if (!sha || sha !== recovered?.checksumSha256) blockers.push("backup_checksum_mismatch");
  if (dump?.backupRecoverable !== true || recovered?.backupRecoverable !== true || recovered?.ok !== true) {
    blockers.push("backup_not_restore_verified");
  }
  const hashes = Array.isArray(recovered?.migrationHashes) ? recovered.migrationHashes : [];
  if (!RESTORE_HASHES.every((hash) => hashes.includes(hash))) blockers.push("migration_hash_mismatch");
  const counts = recovered?.counts && typeof recovered.counts === "object" ? recovered.counts as Record<string, unknown> : null;
  if (typeof counts?.matches !== "number") blockers.push("restore_match_count_missing");
  return {
    ok: blockers.length === 0,
    blockers,
    sha256: sha,
    database: typeof recovered?.database === "string" ? recovered.database : null,
    matches: typeof counts?.matches === "number" ? counts.matches : null,
  };
}

export function assertSyncTestHost(identity: { hostFingerprint: string; databaseName: string | null }) {
  const host = identity.hostFingerprint.toLowerCase();
  if (host.includes("blue-frog") || host.includes("dark-tooth")) {
    return { ok: false as const, blockers: ["production_or_rejected_host"] };
  }
  if (!host.includes("holy-rice") || identity.databaseName !== "neondb") {
    return { ok: false as const, blockers: ["isolated_test_host_not_verified"] };
  }
  return { ok: true as const, blockers: [] as string[] };
}

export function assertSyncProductionHost(identity: { hostFingerprint: string; databaseName: string | null }) {
  const host = identity.hostFingerprint.toLowerCase();
  if (host.includes("holy-rice") || host.includes("dark-tooth")) {
    return { ok: false as const, blockers: ["test_or_rejected_host"] };
  }
  if (!host.includes("blue-frog") || identity.databaseName !== "neondb") {
    return { ok: false as const, blockers: ["production_host_not_verified"] };
  }
  return { ok: true as const, blockers: [] as string[] };
}

export function assessSyncApply(input: {
  token: string | null | undefined;
  target: string | null;
  branchOk: boolean;
  backupRecoverable: boolean;
  quotaAvailable: boolean;
  capacityAccepted?: boolean;
}) {
  const blockers: string[] = [];
  const production = input.target === "production";
  const approval = production ? assertSyncProductionApproval(input.token) : assertSyncApproval(input.token);
  if (!approval.ok) blockers.push(...approval.blockers);
  if (!production && input.target !== "isolated_test") blockers.push("isolated_test_target_required");
  if (input.target === "isolated_test" && !input.branchOk) blockers.push("isolated_test_branch_not_verified");
  if (production && !input.branchOk) blockers.push("production_host_not_verified");
  if (!input.backupRecoverable) blockers.push("backup_not_restore_verified");
  if (!input.quotaAvailable) blockers.push("quota_unavailable");
  if (production && input.capacityAccepted !== true) blockers.push("capacity_not_accepted");
  return { ok: blockers.length === 0, blockers };
}

export async function footballDataSyncFetch(
  client: {
    competitionMatches: (code: string, query?: Record<string, string | number>) => Promise<unknown>;
    competitionStandings?: (code: string, query?: { season?: number }) => Promise<unknown>;
  },
  request: PlannedRequest,
) {
  if (request.operation === "standings") {
    if (!client.competitionStandings) throw new Error("standings_writer_unsupported");
    const season = typeof request.query.season === "number" ? request.query.season : undefined;
    const table = await client.competitionStandings(request.fdCode, season == null ? undefined : { season });
    if (table && typeof table === "object" && "ok" in table && (table as { ok?: boolean }).ok === false) {
      throw new Error("provider_request_failed");
    }
    return table && typeof table === "object" && "data" in table ? (table as { data?: unknown }).data ?? {} : table;
  }
  if (request.operation !== "matches") throw new Error("standings_writer_unsupported");
  const result = await client.competitionMatches(request.fdCode, request.query);
  if (result && typeof result === "object" && "ok" in result) {
    const wrapped = result as { ok?: boolean; data?: unknown };
    if (wrapped.ok === false) throw new Error("provider_request_failed");
    return wrapped.data ?? {};
  }
  return result;
}

export async function executeCurrentSeasonSync(input: {
  requests: PlannedRequest[];
  quotaRemaining: number;
  fetch: (request: PlannedRequest) => Promise<unknown>;
  loadStored: (externalId: string) => Promise<StoredScore | null>;
  resolveTeam: (externalId: string, hint?: { name: string | null; countryIso2: string | null }) => Promise<{ id: string; reason: string } | { id: null; reason: string }>;
  persist: (row: { externalId: string; decision: SyncDecision; homeTeamId: string; awayTeamId: string; kickoffAt: string | null; fdCode: string; seasonYear: number | null }) => Promise<{ applied: boolean; reason: string } | void>;
  persistStandings?: (request: PlannedRequest, payload: unknown) => Promise<{ applied: boolean; reason: string }>;
  maxInserts?: number;
}) {
  const completed: string[] = [];
  const outcomes: Array<{ requestId: string; externalId?: string; action: string; reason: string }> = [];
  let requestsUsed = 0;
  let inserts = 0;
  const blockers: string[] = [];
  for (const request of input.requests) {
    if (request.operation === "standings" && !input.persistStandings) {
      outcomes.push({ requestId: request.id, action: "blocked", reason: "standings_writer_unsupported" });
      blockers.push("standings_writer_unsupported");
      continue;
    }
    if (requestsUsed >= input.quotaRemaining) {
      blockers.push("quota_exhausted");
      break;
    }
    let payload: unknown;
    try {
      payload = await input.fetch(request);
      requestsUsed += 1;
    } catch {
      requestsUsed += 1;
      outcomes.push({ requestId: request.id, action: "skip", reason: "provider_request_failed" });
      continue;
    }
    if (request.operation === "standings" && input.persistStandings) {
      const written = await input.persistStandings(request, payload);
      outcomes.push({ requestId: request.id, action: written.applied ? "update" : "skip", reason: written.reason });
      if (written.applied) completed.push(request.id);
      continue;
    }
    for (const fixture of readSyncFixtures(payload)) {
      const decision = reconcileMatch(await input.loadStored(fixture.externalId), fixture);
      if (!fixture.homeTeamExternalId || !fixture.awayTeamExternalId) {
        outcomes.push({ requestId: request.id, externalId: fixture.externalId, action: "skip", reason: "unresolved_team" });
        continue;
      }
      const home = await input.resolveTeam(fixture.homeTeamExternalId, { name: fixture.homeName, countryIso2: fixture.homeCountry });
      const away = await input.resolveTeam(fixture.awayTeamExternalId, { name: fixture.awayName, countryIso2: fixture.awayCountry });
      if (!home.id || !away.id) {
        outcomes.push({ requestId: request.id, externalId: fixture.externalId, action: "skip", reason: home.id ? away.reason : home.reason });
        continue;
      }
      if (decision.action === "skip") {
        outcomes.push({ requestId: request.id, externalId: fixture.externalId, action: "skip", reason: decision.reason });
        continue;
      }
      if (decision.action === "insert" && input.maxInserts != null && inserts >= input.maxInserts) {
        outcomes.push({ requestId: request.id, externalId: fixture.externalId, action: "skip", reason: "new_match_limit" });
        continue;
      }
      const written = await input.persist({
        externalId: fixture.externalId,
        decision,
        homeTeamId: home.id,
        awayTeamId: away.id,
        kickoffAt: fixture.kickoffAt,
        fdCode: request.fdCode,
        seasonYear: typeof request.query.season === "number" ? request.query.season : null,
      });
      const applied = written == null || written.applied !== false;
      if (applied && decision.action === "insert") inserts += 1;
      outcomes.push({
        requestId: request.id,
        externalId: fixture.externalId,
        action: applied ? decision.action : "skip",
        reason: applied ? decision.reason : written?.reason ?? "not_persisted",
      });
    }
    completed.push(request.id);
  }
  return { completed, outcomes, requestsUsed, blockers: [...new Set(blockers)] };
}

function finiteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return null;
}

export async function resolveSyncTeam(
  sql: postgres.Sql,
  externalId: string,
  hint?: { name: string | null; countryIso2: string | null },
): Promise<{ id: string; reason: string } | { id: null; reason: string }> {
  const mapped = await sql<Array<{ id: string }>>`
    select t.id::text as id
    from ingestion.external_entity_ids e
    join core.teams t on t.entity_id = e.canonical_entity_id
    where e.provider_code = 'football_data' and e.entity_kind in ('club', 'national_team') and e.external_id = ${externalId}
    limit 2`;
  if (mapped.length > 1) return { id: null, reason: "ambiguous_team" };
  if (mapped[0]) return { id: mapped[0].id, reason: "mapped" };
  const names = hint?.name ? await sql<Array<{ id: string; iso2: string | null }>>`
    select t.id::text as id, c.iso2
    from core.teams t
    left join core.countries c on c.id = t.country_id
    where lower(t.name) = lower(${hint.name}) and t.is_archived = false
    limit 3` : [];
  const countryIso2 = hint?.countryIso2 ?? null;
  const countryVerified = names.length === 1 && countryIso2 != null && names[0]?.iso2?.toLowerCase() === countryIso2.toLowerCase();
  const decision = classifyTeamLookup({ mapped: false, exactNameMatches: names.length, countryVerified });
  if (decision.action === "defer") return { id: null, reason: decision.reason };
  if (decision.action === "use" && names[0]) {
    const entity = await sql<Array<{ entity_id: string }>>`select entity_id::text from core.teams where id = ${names[0].id}::uuid`;
    if (entity[0]) {
      await sql`
        insert into ingestion.external_entity_ids (provider_code, entity_kind, external_id, canonical_entity_id)
        values ('football_data', 'club', ${externalId}, ${entity[0].entity_id}::uuid)
        on conflict (provider_code, entity_kind, external_id) do nothing`;
    }
    return { id: names[0].id, reason: "recovered" };
  }
  if (!hint?.name) return { id: null, reason: "unresolved_team" };
  const created = await batchInsertClubsWithProfiles({ sql, rows: [{ name: hint.name }] });
  const teamId = created.teamIds[0];
  if (!teamId) return { id: null, reason: "team_not_created" };
  const entity = await sql<Array<{ entity_id: string }>>`select entity_id::text from core.teams where id = ${teamId}::uuid`;
  if (!entity[0]) return { id: null, reason: "team_not_created" };
  await sql`
    insert into ingestion.external_entity_ids (provider_code, entity_kind, external_id, canonical_entity_id)
    values ('football_data', 'club', ${externalId}, ${entity[0].entity_id}::uuid)
    on conflict (provider_code, entity_kind, external_id) do nothing`;
  return { id: teamId, reason: "created" };
}

export type OfficialTable = {
  scope: string;
  name: string;
  rows: Array<{
    teamExternalId: string;
    rank: number | null;
    played: number | null;
    won: number | null;
    drawn: number | null;
    lost: number | null;
    goalsFor: number | null;
    goalsAgainst: number | null;
    goalDifference: number | null;
    points: number | null;
    pointsDeduction: number | null;
  }>;
};

export function officialStandingGroups(payload: unknown): { ok: true; tables: OfficialTable[] } | { ok: false; reason: "standings_empty" | "standings_not_applicable" } {
  const groups = payload && typeof payload === "object" && Array.isArray((payload as { standings?: unknown }).standings)
    ? (payload as { standings: Array<Record<string, unknown>> }).standings
    : [];
  const tables: OfficialTable[] = [];
  for (const group of groups) {
    const type = typeof group.type === "string" ? group.type : "TOTAL";
    if (type !== "TOTAL") continue;
    const stage = typeof group.stage === "string" ? group.stage : "";
    if (/knockout/i.test(stage) && !Array.isArray(group.table)) continue;
    const rows = Array.isArray(group.table) ? group.table : [];
    if (rows.length === 0) continue;
    const parsed = rows.map((item) => {
      const row = item && typeof item === "object" ? item as Record<string, unknown> : {};
      const team = row.team && typeof row.team === "object" ? row.team as Record<string, unknown> : {};
      return {
        teamExternalId: team.id == null ? "" : String(team.id),
        rank: finiteNumber(row.position),
        played: finiteNumber(row.playedGames),
        won: finiteNumber(row.won),
        drawn: finiteNumber(row.draw),
        lost: finiteNumber(row.lost),
        goalsFor: finiteNumber(row.goalsFor),
        goalsAgainst: finiteNumber(row.goalsAgainst),
        goalDifference: finiteNumber(row.goalDifference),
        points: finiteNumber(row.points),
        pointsDeduction: finiteNumber(row.pointsDeduction),
      };
    });
    const scope = typeof group.group === "string" && group.group ? group.group : "overall";
    tables.push({ scope, name: stage ? `Official ${stage}` : "Official", rows: parsed });
  }
  if (tables.length === 0) return { ok: false, reason: groups.length === 0 ? "standings_empty" : "standings_not_applicable" };
  return { ok: true, tables };
}

export async function persistOfficialStandings(
  sql: postgres.Sql,
  input: { competitionSeasonId: string; payload: unknown; resolveTeamId: (externalId: string) => Promise<string | null> },
): Promise<{ applied: boolean; reason: string }> {
  const grouped = officialStandingGroups(input.payload);
  if (!grouped.ok) return { applied: false, reason: grouped.reason };
  let wrote = false;
  for (const table of grouped.tables) {
    const teamIds: string[] = [];
    for (const item of table.rows) {
      if (!item.teamExternalId) return { applied: false, reason: "unresolved_team" };
      const teamId = await input.resolveTeamId(item.teamExternalId);
      if (!teamId) return { applied: false, reason: "unresolved_team" };
      teamIds.push(teamId);
    }
    const existing = await sql<Array<{ id: string }>>`
      select id::text as id from statistics.standings
      where competition_season_id = ${input.competitionSeasonId}::uuid and scope = ${table.scope} and name = ${table.name} and stage_id is null
      limit 1`;
    const standingsId = existing[0]?.id ?? (await sql<Array<{ id: string }>>`
      insert into statistics.standings (competition_season_id, scope, name)
      values (${input.competitionSeasonId}::uuid, ${table.scope}, ${table.name})
      returning id::text`)[0]?.id;
    if (!standingsId) return { applied: false, reason: "standings_not_stored" };
    for (let index = 0; index < table.rows.length; index += 1) {
      const item = table.rows[index]!;
      await sql`
        insert into statistics.standing_rows (
          standings_id, team_id, rank, played, won, drawn, lost, goals_for, goals_against, goal_difference, points, points_deduction
        ) values (
          ${standingsId}::uuid, ${teamIds[index]}::uuid, ${item.rank}, ${item.played},
          ${item.won}, ${item.drawn}, ${item.lost}, ${item.goalsFor},
          ${item.goalsAgainst}, ${item.goalDifference}, ${item.points}, ${item.pointsDeduction}
        )
        on conflict (standings_id, team_id) do update set
          rank = excluded.rank, played = excluded.played, won = excluded.won, drawn = excluded.drawn,
          lost = excluded.lost, goals_for = excluded.goals_for, goals_against = excluded.goals_against,
          goal_difference = excluded.goal_difference, points = excluded.points,
          points_deduction = coalesce(excluded.points_deduction, statistics.standing_rows.points_deduction),
          updated_at = now()`;
    }
    const marked = await sql`
      update ingestion.source_provenance
      set fetched_at = now(), updated_at = now()
      where record_kind = 'standings' and record_id = ${standingsId} and provider_code = 'football_data'
      returning id`;
    if (marked.length === 0) {
      await sql`
        insert into ingestion.source_provenance (record_kind, record_id, provider_code, fetched_at)
        values ('standings', ${standingsId}, 'football_data', now())`;
    }
    wrote = true;
  }
  return { applied: wrote, reason: "official_standings" };
}

const SECRET_KEY = /token|authorization|api[-_]?key|secret|password/i;

export function redactProviderPayload(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactProviderPayload);
  if (!value || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    out[key] = SECRET_KEY.test(key) ? "[redacted]" : redactProviderPayload(item);
  }
  return out;
}

export function buildRetainedSyncResponse(input: { requestId: string; provider: string; retrievedAt: string; payload: unknown }) {
  const payload = redactProviderPayload(input.payload);
  const encoded = JSON.stringify(payload);
  return {
    requestId: input.requestId,
    provider: input.provider,
    retrievedAt: input.retrievedAt,
    source: "football-data.org",
    sha256: createHash("sha256").update(encoded).digest("hex"),
    byteSize: Buffer.byteLength(encoded),
    payload,
  };
}

export function verifyRetainedSyncResponse(record: unknown) {
  if (!record || typeof record !== "object") return { ok: false as const, reason: "retained_response_missing" };
  const row = record as { requestId?: unknown; sha256?: unknown; payload?: unknown };
  if (typeof row.requestId !== "string" || typeof row.sha256 !== "string") return { ok: false as const, reason: "retained_response_invalid" };
  const encoded = JSON.stringify(row.payload ?? null);
  const sha256 = createHash("sha256").update(encoded).digest("hex");
  if (sha256 !== row.sha256) return { ok: false as const, reason: "retained_checksum_mismatch" };
  if (/postgres(?:ql)?:\/\//i.test(encoded)) return { ok: false as const, reason: "retained_response_has_secret" };
  return { ok: true as const, requestId: row.requestId, payload: row.payload };
}
