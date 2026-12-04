import { normalizeFootballDataMatch } from "./normalizers/football-data";

/**
 * Current-season sync planner. Dry-run by default.
 * Coverage claims come from docs/ops/phase64-historical-source-plan.json.
 * A free-list membership is not proof that the current season is open.
 */

export const SYNC_APPROVAL = "OWNER_FOOTBALL_SYNC_OK";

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

export const CURRENT_SEASON_COMPETITIONS: SyncCompetition[] = [
  { slug: "premier-league", name: "Premier League", primary: true, fdCode: "PL", afLeagueId: 39, support: "football_data_free_list", seasonStyle: "split", note: "On the verified Football-Data.org free list." },
  { slug: "la-liga", name: "La Liga", primary: true, fdCode: "PD", afLeagueId: 140, support: "football_data_free_list", seasonStyle: "split", note: "On the verified Football-Data.org free list." },
  { slug: "serie-a", name: "Serie A", primary: true, fdCode: "SA", afLeagueId: 135, support: "football_data_free_list", seasonStyle: "split", note: "On the verified Football-Data.org free list." },
  { slug: "bundesliga", name: "Bundesliga", primary: true, fdCode: "BL1", afLeagueId: 78, support: "football_data_free_list", seasonStyle: "split", note: "On the verified Football-Data.org free list." },
  { slug: "ligue-1", name: "Ligue 1", primary: true, fdCode: "FL1", afLeagueId: 61, support: "football_data_free_list", seasonStyle: "split", note: "On the verified Football-Data.org free list." },
  { slug: "brasileirao", name: "Campeonato Brasileiro Série A", primary: true, fdCode: "BSA", afLeagueId: 71, support: "football_data_when_listed", seasonStyle: "calendar", note: "Included only when the free competition list still returns BSA. Not requested until that check passes." },
  { slug: "saudi-pro-league", name: "Saudi Pro League", primary: true, fdCode: null, afLeagueId: 307, support: "api_football_historical_only", seasonStyle: "calendar", note: "Absent from the verified Football-Data.org free list. API-Football free access was observed for 2022–2024, not the current season." },
  { slug: "primeira-liga", name: "Primeira Liga", primary: false, fdCode: "PPL", afLeagueId: 94, support: "football_data_free_list", seasonStyle: "split", note: "On the verified Football-Data.org free list." },
  { slug: "eredivisie", name: "Eredivisie", primary: false, fdCode: "DED", afLeagueId: 88, support: "football_data_free_list", seasonStyle: "split", note: "On the verified Football-Data.org free list." },
  { slug: "champions-league", name: "UEFA Champions League", primary: false, fdCode: "CL", afLeagueId: 2, support: "unverified_free_tier", seasonStyle: "split", note: "Not in the verified free-list includes. Current-season access is not assumed." },
  { slug: "european-championship", name: "European Championship", primary: false, fdCode: "EC", afLeagueId: 4, support: "unverified_free_tier", seasonStyle: "calendar", note: "Not in the verified free-list includes." },
];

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
  if (!token || FORBIDDEN_TOKENS.includes(token) || token !== SYNC_APPROVAL) {
    return { ok: false as const, blockers: [`OWNER_FOOTBALL_SYNC_APPROVAL=${SYNC_APPROVAL}`] };
  }
  return { ok: true as const, blockers: [] as string[] };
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

export function syncWindow(now: Date, from: string | null, to: string | null) {
  return {
    from: from ?? isoDay(addDays(now, -14)),
    to: to ?? isoDay(addDays(now, 14)),
  };
}

function executable(competition: SyncCompetition) {
  return competition.support === "football_data_free_list" && competition.fdCode != null;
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
  const supported = selected.filter(executable);
  const unsupported = selected.filter((competition) => !executable(competition));
  const season = seasonFor("split", input.now);
  const window = syncWindow(input.now, input.from ?? null, input.to ?? null);
  const modes: Array<Exclude<SyncMode, "plan" | "all">> =
    input.mode === "all" || input.mode === "plan"
      ? ["fixtures", "results", "standings"]
      : [input.mode];
  const requests: PlannedRequest[] = [];
  for (const competition of supported) {
    const code = competition.fdCode!;
    for (const mode of modes) {
      if (mode === "standings") {
        requests.push({
          id: `football_data:${code}:standings:${season.year}`,
          mode,
          provider: "football_data",
          competition: competition.name,
          fdCode: code,
          operation: "standings",
          path: `/competitions/${code}/standings`,
          query: {},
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
        query: { season: season.year, status, dateFrom: window.from, dateTo: window.to },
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
};

export function readSyncFixtures(payload: unknown): SyncFixture[] {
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
      homeTeamExternalId: normalized.homeTeamExternalId ?? null,
      awayTeamExternalId: normalized.awayTeamExternalId ?? null,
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

export function assessSyncApply(input: {
  token: string | null | undefined;
  target: string | null;
  branchOk: boolean;
  backupRecoverable: boolean;
  quotaAvailable: boolean;
}) {
  const blockers: string[] = [];
  const approval = assertSyncApproval(input.token);
  if (!approval.ok) blockers.push(...approval.blockers);
  if (input.target !== "isolated_test") blockers.push("isolated_test_target_required");
  if (input.target === "isolated_test" && !input.branchOk) blockers.push("isolated_test_branch_not_verified");
  if (!input.backupRecoverable) blockers.push("backup_not_restore_verified");
  if (!input.quotaAvailable) blockers.push("quota_unavailable");
  return { ok: blockers.length === 0, blockers: [...blockers, "standings_writer_unsupported"] };
}

export async function footballDataSyncFetch(
  client: {
    competitionMatches: (code: string, query?: Record<string, string | number>) => Promise<unknown>;
  },
  request: PlannedRequest,
) {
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
  resolveTeam: (externalId: string) => Promise<string | null>;
  persist: (row: { externalId: string; decision: SyncDecision; homeTeamId: string; awayTeamId: string }) => Promise<{ applied: boolean; reason: string } | void>;
}) {
  const completed: string[] = [];
  const outcomes: Array<{ requestId: string; externalId?: string; action: string; reason: string }> = [];
  let requestsUsed = 0;
  const blockers: string[] = [];
  for (const request of input.requests) {
    if (request.operation === "standings") {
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
      outcomes.push({ requestId: request.id, action: "skip", reason: "provider_request_failed" });
      continue;
    }
    for (const fixture of readSyncFixtures(payload)) {
      const decision = reconcileMatch(await input.loadStored(fixture.externalId), fixture);
      if (!fixture.homeTeamExternalId || !fixture.awayTeamExternalId) {
        outcomes.push({ requestId: request.id, externalId: fixture.externalId, action: "skip", reason: "unresolved_team" });
        continue;
      }
      const homeTeamId = await input.resolveTeam(fixture.homeTeamExternalId);
      const awayTeamId = await input.resolveTeam(fixture.awayTeamExternalId);
      if (!homeTeamId || !awayTeamId) {
        outcomes.push({ requestId: request.id, externalId: fixture.externalId, action: "skip", reason: "unresolved_team" });
        continue;
      }
      if (decision.action === "skip") {
        outcomes.push({ requestId: request.id, externalId: fixture.externalId, action: "skip", reason: decision.reason });
        continue;
      }
      const written = await input.persist({ externalId: fixture.externalId, decision, homeTeamId, awayTeamId });
      const applied = written == null || written.applied !== false;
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
