import type postgres from "postgres";
import {
  createApiEngine,
  resolveSecretFromEnv,
  type ApiManagementStore,
  type CredentialEnvMap,
  type HttpTransport,
} from "@/lib/api-management";
import { bulkPersistPlayers, type BulkPlayerInput } from "@/lib/ingestion/persistence/bulk-player-persist";
import { slugify } from "@/lib/ingestion/persistence/slug";
import { createApiFootballClient } from "@/lib/providers/api-football/operations";
import { normalizeTransferType } from "@/lib/transfers/collection";
import { isTransientProviderFailure } from "@/lib/workers/bounded-events";

const JOB_KEY = "catalog:cloud";
const NO_RETRY = { maxRetries: 0, baseDelayMs: 0, maxDelayMs: 0, jitterRatio: 0 };
const ORDER = ["squads", "coaches", "transfers", "teams"] as const;
export type CatalogCategory = (typeof ORDER)[number];

export type CatalogTarget = { externalId: string; teamId: string; teamKind: "club" | "national"; name: string };
export type CatalogCheckpoint = {
  squads?: string[];
  coaches?: string[];
  transfers?: string[];
  teams?: string[];
  seenOn?: Record<string, string>;
  usageDate?: string;
  daily?: Partial<Record<CatalogCategory, number>>;
};

type Payload = { response?: unknown };

export function nextCatalogTarget(rows: CatalogTarget[], checkpoint: CatalogCheckpoint, only?: CatalogCategory): { category: CatalogCategory; target: CatalogTarget } | null {
  const done = {
    squads: new Set(checkpoint.squads ?? []),
    coaches: new Set(checkpoint.coaches ?? []),
    transfers: new Set(checkpoint.transfers ?? []),
    teams: new Set(checkpoint.teams ?? []),
  };
  for (const category of only ? [only] : ORDER) {
    const target = rows.find((row) => {
      if (done[category].has(row.externalId)) return false;
      if (category === "transfers") return done.squads.has(row.externalId);
      return true;
    });
    if (target) return { category, target };
  }
  return null;
}

export function squadRows(payload: Payload, teamId: string, seenOn: string): BulkPlayerInput[] {
  const response = Array.isArray(payload.response) ? payload.response : [];
  const players = response.flatMap((row) => {
    const value = row as { players?: Array<{ id?: number; name?: string; number?: number | null; position?: string | null }> };
    return Array.isArray(value.players) ? value.players : [];
  });
  return players.flatMap((player) => {
    const name = player.name?.trim();
    if (!name || player.id == null) return [];
    return [{
      fullName: name,
      displayName: name,
      slug: slugify(`${name}-${player.id}`, "player"),
      primaryPositionCode: player.position ?? null,
      providerCode: "api_football",
      externalId: String(player.id),
      teamId,
      membershipStartDate: seenOn,
      shirtNumber: player.number ?? null,
    }];
  });
}

export function confirmedToday(rows: Array<{ n?: number | string | null }>) {
  return Number(rows[0]?.n ?? 0);
}

function seenOnFor(checkpoint: CatalogCheckpoint, externalId: string) {
  return checkpoint.seenOn?.[externalId] ?? new Date().toISOString().slice(0, 10);
}

async function saveCatalog(store: ApiManagementStore, checkpoint: CatalogCheckpoint, category: CatalogCategory, externalId: string, seenOn: string, today: string, daily: Partial<Record<CatalogCategory, number>>) {
  await store.upsertJob({
    jobKey: JOB_KEY,
    workload: "catalog",
    status: "completed",
    checkpointJson: {
      ...checkpoint,
      usageDate: today,
      daily: { ...daily, [category]: (daily[category] ?? 0) + 1 },
      seenOn: { ...checkpoint.seenOn, [externalId]: seenOn },
      [category]: [...(checkpoint[category] ?? []), externalId],
    } as Record<string, unknown>,
  });
}

export async function collectOneCatalog(
  sql: postgres.Sql,
  store: ApiManagementStore,
  options: { env?: CredentialEnvMap; transport?: HttpTransport; budgetRemaining?: number; category?: CatalogCategory; categoryCap?: number } = {},
) {
  if ((options.budgetRemaining ?? 1) <= 0) {
    return { providerRequests: 0, imported: false as const, reason: "budget_complete" as const };
  }
  const env = options.env ?? process.env;
  const groups = await store.listQuotaGroups("api_football");
  const credentials = await store.listCredentials("api_football");
  const group = groups.find((item) => item.sharedAllowance);
  const enabled = credentials.filter((item) => item.isEnabled && item.quotaGroupId === group?.id);
  if (!group || enabled.length === 0 || !enabled.some((item) => resolveSecretFromEnv(item.secretEnvVar, env))) {
    return { providerRequests: 0, imported: false as const, reason: "api_football_secret_unavailable" as const };
  }
  const prior = await sql<{ checkpoint_json: CatalogCheckpoint | null }[]>`
    select checkpoint_json from system.sync_jobs where job_key = ${JOB_KEY} limit 1`;
  const checkpoint = prior[0]?.checkpoint_json ?? {};
  const today = new Date().toISOString().slice(0, 10);
  const daily = checkpoint.usageDate === today ? checkpoint.daily ?? {} : {};
  if (options.category) {
    const used = options.category === "coaches" || options.category === "transfers"
      ? (daily.coaches ?? 0) + (daily.transfers ?? 0)
      : (daily[options.category] ?? 0);
    if (used >= (options.categoryCap ?? Number.POSITIVE_INFINITY)) {
      return { providerRequests: 0, imported: false as const, reason: "budget_complete" as const, category: options.category };
    }
  }
  const rows = await sql<CatalogTarget[]>`
    select e.external_id as "externalId", t.id::text as "teamId", t.team_kind as "teamKind", t.name
    from ingestion.external_entity_ids e
    join core.teams t on t.entity_id = e.canonical_entity_id
    where e.provider_code = 'api_football' and e.entity_kind in ('club', 'team')
      and e.external_id ~ '^[0-9]+$'
    order by t.id`;
  const next = nextCatalogTarget(rows, checkpoint, options.category);
  if (!next) return { providerRequests: 0, imported: false as const, reason: "no_missing_target" as const };
  const engine = createApiEngine({ store, env, transport: options.transport, retryPolicy: NO_RETRY });
  const client = createApiFootballClient(engine);
  const teamId = Number(next.target.externalId);
  const result = next.category === "squads"
    ? await client.squads(teamId)
    : next.category === "coaches"
      ? await client.coaches({ team: teamId })
      : next.category === "transfers"
        ? await client.transfers({ team: teamId })
        : await client.teams({ id: teamId });
  if (!result.ok) {
    const status = "statusCode" in result ? result.statusCode ?? null : null;
    const retryEligible = isTransientProviderFailure(result.errorClass, status);
    if (!retryEligible) await saveCatalog(store, checkpoint, next.category, next.target.externalId, seenOnFor(checkpoint, next.target.externalId), today, daily);
    return {
      providerRequests: 1,
      imported: false as const,
      reason: result.errorClass,
      category: next.category,
      externalId: next.target.externalId,
      retryEligible,
    };
  }
  const seenOn = seenOnFor(checkpoint, next.target.externalId);
  const written = await persistCatalog(sql, next.category, next.target, result.data as Payload, seenOn);
  await saveCatalog(store, checkpoint, next.category, next.target.externalId, seenOn, today, daily);
  return { providerRequests: 1, imported: true as const, reason: "persisted" as const, category: next.category, teamKind: next.target.teamKind, externalId: next.target.externalId, written };
}

async function persistCatalog(sql: postgres.Sql, category: CatalogCategory, target: CatalogTarget, payload: Payload, seenOn: string) {
  if (category === "squads") {
    const open = await sql<{ external_id: string }[]>`
      select e.external_id from ingestion.external_entity_ids e
      join core.players p on p.entity_id = e.canonical_entity_id
      join core.player_season_memberships m on m.player_id = p.id and m.end_date is null and m.team_id = ${target.teamId}::uuid
      where e.provider_code = 'api_football' and e.entity_kind = 'player'`;
    const skip = new Set(open.map((row) => row.external_id));
    const rows = squadRows(payload, target.teamId, seenOn).map((row) => (
      skip.has(String(row.externalId)) ? { ...row, membershipStartDate: null } : row
    ));
    return bulkPersistPlayers({ sql, rows });
  }
  if (category === "teams") return persistTeam(sql, target, payload);
  if (category === "coaches") return persistCoaches(sql, target, payload);
  return persistTransfers(sql, payload);
}

async function persistTeam(sql: postgres.Sql, target: CatalogTarget, payload: Payload) {
  const row = (Array.isArray(payload.response) ? payload.response[0] : null) as { team?: { code?: string | null; founded?: number | null; national?: boolean } } | null;
  const founded = row?.team?.founded ? `${row.team.founded}-01-01` : null;
  const code = row?.team?.code ?? null;
  const providerNational = row?.team?.national === true;
  const kindMismatch = providerNational !== (target.teamKind === "national");
  if (!kindMismatch) {
    await sql`
      update core.teams
      set founded_date = coalesce(founded_date, ${founded}::date), short_name = coalesce(short_name, ${code}), updated_at = now()
      where id = ${target.teamId}::uuid`;
  }
  return { teamId: target.teamId, kindMismatch };
}

async function persistCoaches(sql: postgres.Sql, target: CatalogTarget, payload: Payload) {
  const response = Array.isArray(payload.response) ? payload.response : [];
  let coaches = 0;
  let appointments = 0;
  for (const value of response) {
    const coach = value as { id?: number; name?: string | null; birth?: { date?: string | null }; career?: Array<{ team?: { id?: number }; start?: string | null; end?: string | null }> };
    const name = coach.name?.trim();
    if (!name || coach.id == null) continue;
    const slug = slugify(`${name}-${coach.id}`, "coach");
    const key = `coach:api_football:${coach.id}`;
    const [entity] = await sql<{ id: string }[]>`
      insert into core.entity_registry (entity_kind, canonical_key, slug, display_name, status)
      values ('coach', ${key}, ${slug}, ${name}, 'active')
      on conflict (canonical_key) do update set display_name = core.entity_registry.display_name
      returning id::text as id`;
    const entityId = entity?.id;
    if (!entityId) continue;
    const [stored] = await sql<{ id: string }[]>`
      insert into core.coaches (entity_id, slug, full_name, display_name, date_of_birth)
      values (${entityId}::uuid, ${slug}, ${name}, ${name}, ${coach.birth?.date ?? null}::date)
      on conflict (entity_id) do update set full_name = core.coaches.full_name
      returning id::text as id`;
    if (!stored?.id) continue;
    coaches += 1;
    await sql`
      insert into ingestion.external_entity_ids (provider_code, entity_kind, external_id, canonical_entity_id)
      values ('api_football', 'coach', ${String(coach.id)}, ${entityId}::uuid)
      on conflict (provider_code, entity_kind, external_id) do nothing`;
    for (const job of coach.career ?? []) {
      if (!job.start || job.team?.id == null) continue;
      const [team] = await sql<{ id: string }[]>`
        select t.id::text as id from core.teams t
        join ingestion.external_entity_ids e on e.canonical_entity_id = t.entity_id
        where e.provider_code = 'api_football' and e.entity_kind in ('club', 'team') and e.external_id = ${String(job.team.id)}
        limit 1`;
      if (!team?.id) continue;
      await sql`
        insert into core.coach_appointments (coach_id, team_id, role, start_date, end_date)
        select ${stored.id}::uuid, ${team.id}::uuid, 'head_coach', ${job.start}::date, ${job.end ?? null}::date
        where not exists (
          select 1 from core.coach_appointments a
          where a.coach_id = ${stored.id}::uuid and a.team_id = ${team.id}::uuid and a.start_date = ${job.start}::date
        )`;
      appointments += 1;
    }
  }
  return { coaches, appointments, teamId: target.teamId };
}

async function persistTransfers(sql: postgres.Sql, payload: Payload) {
  const response = Array.isArray(payload.response) ? payload.response : [];
  let inserted = 0;
  let unresolved = 0;
  for (const value of response) {
    const row = value as { player?: { id?: number }; transfers?: Array<{ date?: string | null; type?: string | null; teams?: { in?: { id?: number }; out?: { id?: number } } }> };
    if (row.player?.id == null) continue;
    const [player] = await sql<{ id: string }[]>`
      select p.id::text as id from core.players p
      join ingestion.external_entity_ids e on e.canonical_entity_id = p.entity_id
      where e.provider_code = 'api_football' and e.entity_kind = 'player' and e.external_id = ${String(row.player.id)}
      limit 1`;
    if (!player?.id) {
      unresolved += row.transfers?.length ?? 0;
      continue;
    }
    for (const transfer of row.transfers ?? []) {
      if (!transfer.date) continue;
      const type = normalizeTransferType(transfer.type);
      const fromId = await teamId(sql, transfer.teams?.out?.id);
      const toId = await teamId(sql, transfer.teams?.in?.id);
      const written = await sql<{ id: string }[]>`
        insert into history.transfers (player_id, from_team_id, to_team_id, transfer_type, effective_date, fee_undisclosed, confidence, source_ref)
        select ${player.id}::uuid, ${fromId}::uuid, ${toId}::uuid, ${type}, ${transfer.date}::date, false, 'confirmed', ${`api_football:${row.player.id}:${transfer.date}`}
        where not exists (
          select 1 from history.transfers t
          where t.player_id = ${player.id}::uuid
            and t.effective_date = ${transfer.date}::date
            and t.transfer_type = ${type}
            and t.from_team_id is not distinct from ${fromId}::uuid
            and t.to_team_id is not distinct from ${toId}::uuid
        )
        returning id::text as id`;
      if (written[0]?.id) inserted += 1;
    }
  }
  return { inserted, unresolved };
}

async function teamId(sql: postgres.Sql, providerId: number | undefined) {
  if (providerId == null) return null;
  const [row] = await sql<{ id: string }[]>`
    select t.id::text as id from core.teams t
    join ingestion.external_entity_ids e on e.canonical_entity_id = t.entity_id
    where e.provider_code = 'api_football' and e.entity_kind in ('club', 'team') and e.external_id = ${String(providerId)}
    limit 1`;
  return row?.id ?? null;
}
