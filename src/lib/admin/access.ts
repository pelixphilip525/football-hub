import { cache } from "react";
import { redirect } from "next/navigation";
import { neon } from "@neondatabase/serverless";
import { getAuthSession } from "@/lib/auth/session";
import { getPooledDatabaseUrl } from "@/lib/db/urls";

export const ADMIN_META_KEY = "auth.admin_supabase_user_ids";

export type AdminAccess = "guest" | "denied" | "admin";

export function adminIdsFromJson(value: unknown): string[] {
  const ids = value && typeof value === "object" && "ids" in value ? (value as { ids: unknown }).ids : null;
  if (!Array.isArray(ids)) return [];
  return [...new Set(ids.filter((id): id is string => typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id)))];
}

export function adminAccess(userId: string | null, ids: readonly string[]): AdminAccess {
  if (!userId) return "guest";
  return ids.includes(userId) ? "admin" : "denied";
}

export const decideAdmin = cache(async (): Promise<AdminAccess> => {
  const session = await getAuthSession();
  if (!session.authenticated || !session.userId) return "guest";
  const sql = neon(getPooledDatabaseUrl());
  const rows = await sql`
    select value_json from system.infrastructure_meta where key = ${ADMIN_META_KEY} limit 1
  ` as { value_json: unknown }[];
  return adminAccess(session.userId, adminIdsFromJson(rows[0]?.value_json));
});

export async function requireAdmin(nextPath: string) {
  const access = await decideAdmin();
  if (access === "guest") redirect(`/auth/sign-in?next=${encodeURIComponent(nextPath)}`);
  return access;
}
