import { neon } from "@neondatabase/serverless";
import postgres from "postgres";
import { safeTimeZone } from "@/lib/football/calendar";
import { parseEndpointIdentity } from "@/lib/db/test-branch";
import { getDirectDatabaseUrl, getPooledDatabaseUrl } from "@/lib/db/urls";

export function disabledScheduleDraft(input: { name: string; frequencyMinutes: number; timeZone: string; requestBudget: number }) {
  const name = input.name.trim().slice(0, 80);
  if (!/^[A-Za-z0-9][A-Za-z0-9 ._-]{1,79}$/.test(name)) return { ok: false as const, reason: "Name must be 2 to 80 letters, numbers, spaces, dots, or hyphens." };
  if (![5, 15, 60, 360, 1440].includes(input.frequencyMinutes)) return { ok: false as const, reason: "Frequency must be 5, 15, 60, 360, or 1440 minutes." };
  const timeZone = safeTimeZone(input.timeZone);
  if (timeZone !== input.timeZone) return { ok: false as const, reason: "Timezone is not recognized." };
  if (!Number.isInteger(input.requestBudget) || input.requestBudget < 1 || input.requestBudget > 500) return { ok: false as const, reason: "Request budget must be from 1 to 500." };
  return { ok: true as const, draft: { name, frequencyMinutes: input.frequencyMinutes, timeZone, requestBudget: input.requestBudget, enabled: false as const } };
}

export function scheduleWriteTarget(env: Record<string, string | undefined> = process.env) {
  const direct = env.DATABASE_DIRECT_URL;
  const test = env.TEST_DATABASE_DIRECT_URL;
  if (!direct || !test) return "refused" as const;
  try {
    const directHost = parseEndpointIdentity(direct).hostFingerprint;
    const testHost = parseEndpointIdentity(test).hostFingerprint;
    if (!directHost || directHost !== testHost) return "refused" as const;
    return "test" as const;
  } catch {
    return "refused" as const;
  }
}

export async function listStoredSchedules() {
  const sql = neon(getPooledDatabaseUrl());
  const present = (await sql`select to_regclass('system.collection_schedules')::text as name`) as { name: string | null }[];
  if (!present[0]?.name) return [];
  const rows = (await sql`
    select name, frequency_minutes::int as frequency_minutes, time_zone, enabled, request_budget::int as request_budget
    from system.collection_schedules
    order by name
    limit 50
  `) as { name: string; frequency_minutes: number; time_zone: string; enabled: boolean; request_budget: number }[];
  return rows;
}

export async function insertDisabledSchedule(draft: { name: string; frequencyMinutes: number; timeZone: string; requestBudget: number }) {
  if (scheduleWriteTarget() !== "test") return { ok: false as const, reason: "Production schedule creation stays disabled." };
  const sql = postgres(getDirectDatabaseUrl(), { max: 1, idle_timeout: 5, connect_timeout: 20, prepare: false, onnotice: () => undefined });
  try {
    const existing = await sql<{ enabled: boolean }[]>`select enabled from system.collection_schedules where name = ${draft.name} limit 1`;
    if (existing[0]) return { ok: true as const, stored: true as const, enabled: existing[0].enabled, created: false as const };
    const inserted = await sql<{ enabled: boolean }[]>`
      insert into system.collection_schedules (name, frequency_minutes, time_zone, request_budget, enabled)
      values (${draft.name}, ${draft.frequencyMinutes}, ${draft.timeZone}, ${draft.requestBudget}, false)
      returning enabled
    `;
    return { ok: true as const, stored: true as const, enabled: inserted[0]?.enabled === true, created: true as const };
  } catch (error) {
    if (typeof error === "object" && error && "code" in error && error.code === "23505") {
      return { ok: true as const, stored: true as const, enabled: false, created: false as const };
    }
    throw error;
  } finally {
    await sql.end({ timeout: 5 });
  }
}
