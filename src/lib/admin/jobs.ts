import { getJobCatalogEntry, makeJobKey } from "@/lib/ingestion/job-catalog";
import type { IngestionWorkload } from "@/lib/ingestion/dependency-graph";
import { safeTimeZone } from "@/lib/football/calendar";

export const JOB_STATES = ["draft", "planned", "queued", "running", "paused", "completed", "failed", "cancelled", "blocked"] as const;
export type JobState = (typeof JOB_STATES)[number];

const ACTIVE = new Set<JobState>(["queued", "running", "paused"]);

const TRANSITIONS: Record<JobState, JobState[]> = {
  draft: ["planned", "cancelled"],
  planned: ["queued", "cancelled", "blocked"],
  queued: ["paused", "cancelled", "blocked"],
  running: ["paused", "completed", "failed"],
  paused: ["queued", "cancelled"],
  completed: [],
  failed: ["planned"],
  cancelled: [],
  blocked: ["planned"],
};

export type CollectionKind = {
  id: string;
  label: string;
  workload: IngestionWorkload | null;
  state: "dry-run" | "disabled" | "unsupported";
  detail: string;
};

export const COLLECTION_KINDS: CollectionKind[] = [
  { id: "current_season_fixtures", label: "Current-season fixtures", workload: "fixture_sync", state: "dry-run", detail: "Catalog workload exists. Production execution is disabled." },
  { id: "match_results", label: "Match results", workload: "match_detail_sync", state: "dry-run", detail: "Catalog workload exists. Production execution is disabled." },
  { id: "live_scores", label: "Live scores", workload: null, state: "disabled", detail: "No live collector is running." },
  { id: "standings", label: "Official standings", workload: "standings_sync", state: "dry-run", detail: "Writer exists. This plan does not call the provider." },
  { id: "events", label: "Match events", workload: "event_sync", state: "disabled", detail: "Workload is catalogued. Collection is not authorized." },
  { id: "lineups", label: "Lineups", workload: "lineup_sync", state: "disabled", detail: "Workload is catalogued. Collection is not authorized." },
  { id: "statistics", label: "Player and coach statistics", workload: "statistics_sync", state: "disabled", detail: "Statistic tables are empty. Collection is not authorized." },
  { id: "squads", label: "Squads", workload: "squad_sync", state: "dry-run", detail: "Catalog workload exists. Production execution is disabled." },
  { id: "transfers", label: "Transfers", workload: "transfer_sync", state: "dry-run", detail: "Collector defaults to dry-run. Zero transfers are stored." },
  { id: "news", label: "News", workload: null, state: "disabled", detail: "Article storage is available. The collector is disabled." },
  { id: "historical", label: "Historical records", workload: "historical_backfill", state: "disabled", detail: "Historical imports are closed. No collector is running." },
  { id: "media", label: "Media", workload: "media_metadata_sync", state: "disabled", detail: "Media recovery is closed. No collector is running." },
];

const PROVIDERS = ["api_football", "football_data", "wikidata", "wikimedia_commons", "openfootball", "statsbomb"] as const;

export type JobPlanInput = {
  kind: string;
  competitionId: string;
  season: string;
  from: string;
  to: string;
  provider: string;
  requestBudget: number;
  byteBudget: number;
  concurrency: number;
};

export function parseJobPlan(input: JobPlanInput) {
  const kind = COLLECTION_KINDS.find((item) => item.id === input.kind);
  if (!kind) return { ok: false as const, error: "That collection is not in the catalog." };
  if (!PROVIDERS.includes(input.provider as (typeof PROVIDERS)[number])) return { ok: false as const, error: "That provider is not allowlisted." };
  if (!Number.isInteger(input.requestBudget) || input.requestBudget < 1 || input.requestBudget > 500) return { ok: false as const, error: "Request budget must be from 1 to 500." };
  if (!Number.isInteger(input.byteBudget) || input.byteBudget < 1 || input.byteBudget > 50_000_000) return { ok: false as const, error: "Byte budget must be from 1 to 50000000." };
  if (input.concurrency !== 1 && input.concurrency !== 2) return { ok: false as const, error: "Concurrency must be 1 or 2." };
  if (input.competitionId && !/^[0-9a-f-]{36}$/i.test(input.competitionId)) return { ok: false as const, error: "Competition id must be a UUID." };
  if (input.season && !/^[0-9]{4}([-/][0-9]{2,4})?$/.test(input.season)) return { ok: false as const, error: "Season must look like 2026 or 2026/27." };
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(input.from) || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(input.to) || input.from > input.to) {
    return { ok: false as const, error: "Use a valid date range." };
  }
  const days = Math.round((Date.parse(`${input.to}T00:00:00Z`) - Date.parse(`${input.from}T00:00:00Z`)) / 86_400_000) + 1;
  const estimatedRequests = kind.workload ? Math.min(input.requestBudget, days) : 0;
  const catalog = kind.workload ? getJobCatalogEntry(kind.workload) : null;
  const scope = kind.workload ? makeJobKey(kind.workload, { provider: input.provider, competitionId: input.competitionId || undefined, seasonLabel: input.season || undefined }) : null;
  return {
    ok: true as const,
    plan: {
      kind: kind.id,
      label: kind.label,
      state: kind.state,
      detail: kind.detail,
      workload: kind.workload,
      prerequisites: catalog?.prerequisites ?? [],
      provider: input.provider,
      requestBudget: input.requestBudget,
      byteBudget: input.byteBudget,
      concurrency: input.concurrency,
      estimatedRequests,
      estimateNote: "This is a planning estimate, not a guaranteed request count, cost, or coverage.",
      scope,
      execution: "disabled" as const,
    },
  };
}

export function canTransition(from: JobState, to: JobState) {
  return TRANSITIONS[from].includes(to);
}

export function duplicateActiveJob(existing: { scope: string; state: JobState }[], scope: string) {
  return existing.some((job) => job.scope === scope && ACTIVE.has(job.state));
}

export function cancelWithoutInterrupting(state: JobState) {
  if (state === "running") return { ok: false as const, reason: "A running job is left to finish its current transaction." };
  if (!canTransition(state, "cancelled")) return { ok: false as const, reason: "This job cannot be cancelled from its current state." };
  return { ok: true as const, next: "cancelled" as const };
}

export function resumeFromCheckpoint(state: JobState, checkpoint: { cursor: string } | null) {
  if (state !== "paused" && state !== "failed") return { ok: false as const, reason: "Resume starts only from a paused or failed job." };
  if (!checkpoint?.cursor) return { ok: false as const, reason: "No checkpoint is stored." };
  return { ok: true as const, next: state === "failed" ? "planned" as const : "queued" as const, cursor: checkpoint.cursor };
}

export function publicCheckpoint(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "No checkpoint is stored.";
  const copy: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    copy[key] = /secret|token|authorization|password|credential|api[-_]?key/i.test(key) ? "[redacted]" : item;
  }
  return JSON.stringify(copy);
}

export function productionExecutionDecision() {
  return { ok: false as const, reason: "production_execution_disabled" as const };
}

export function scheduleDecision(input: {
  frequencyMinutes: number;
  timeZone: string;
  requestBudget: number;
  runsAlreadyPlanned: number;
  dailyLimit: number | null;
  permissionKnown: boolean;
}) {
  if (input.frequencyMinutes < 5) return { ok: false as const, reason: "Intervals under 5 minutes, including 15-second polling, are not supported." };
  if (![5, 15, 60, 360, 1440].includes(input.frequencyMinutes)) return { ok: false as const, reason: "Frequency must be 5, 15, 60, 360, or 1440 minutes." };
  const timeZone = safeTimeZone(input.timeZone);
  if (timeZone !== input.timeZone) return { ok: false as const, reason: "Timezone is not recognized." };
  if (!Number.isInteger(input.requestBudget) || input.requestBudget < 1 || input.requestBudget > 500) return { ok: false as const, reason: "Request budget must be from 1 to 500." };
  if (input.dailyLimit != null && !Number.isInteger(input.dailyLimit)) return { ok: false as const, reason: "Unknown quota or permission blocks activation." };
  if (!input.permissionKnown || input.dailyLimit == null) return { ok: false as const, reason: "Unknown quota or permission blocks activation." };
  const runsPerDay = Math.ceil(1440 / input.frequencyMinutes);
  const estimated = (runsPerDay + input.runsAlreadyPlanned) * input.requestBudget;
  if (estimated > input.dailyLimit) return { ok: false as const, reason: "The estimate exceeds the known daily allowance.", estimated, dailyLimit: input.dailyLimit };
  return { ok: true as const, estimated, timeZone, activation: "disabled" as const, reason: "The scheduler is not enabled in this phase." };
}
