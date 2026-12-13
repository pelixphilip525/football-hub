import type { TransactionSql } from "postgres";
import { adminIdsFromJson, ADMIN_META_KEY } from "@/lib/admin/access";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const PRODUCTION_ADMIN_CONFIRMATION = "GRANT-PRODUCTION-ADMIN";

export function mergeAdminIds(existing: readonly string[], userId: string) {
  if (!UUID.test(userId)) return { ok: false as const, reason: "The user id must be a UUID." };
  const kept = [...new Set(existing.filter((id) => UUID.test(id)))];
  const ids = kept.includes(userId) ? kept : [...kept, userId];
  return { ok: true as const, ids, added: !kept.includes(userId), preserved: kept.every((id) => ids.includes(id)) };
}

export function bootstrapDecision(input: {
  target: string;
  userId: string;
  approve: boolean;
  hostsDiffer: boolean;
  userVerified?: boolean;
  productionConfirmation?: string;
}) {
  if (input.target !== "test" && input.target !== "primary") return { ok: false as const, write: false as const, reason: "Choose target test or primary." };
  if (!input.hostsDiffer) return { ok: false as const, write: false as const, reason: "The database targets are not isolated." };
  if (!UUID.test(input.userId)) return { ok: false as const, write: false as const, reason: "The user id must be a UUID." };
  if (!input.approve) return { ok: true as const, write: false as const, reason: "Dry-run. No administrator id was written." };
  if (input.target === "primary" && input.productionConfirmation !== PRODUCTION_ADMIN_CONFIRMATION) {
    return { ok: false as const, write: false as const, reason: "Production administrator grants stay disabled." };
  }
  if (input.userVerified !== true) return { ok: false as const, write: false as const, reason: "The Supabase user was not verified." };
  return {
    ok: true as const,
    write: true as const,
    reason: input.target === "primary" ? "Production grant confirmation accepted." : "TEST administrator addition is approved.",
  };
}

export async function applyAdminGrant(tx: TransactionSql<Record<string, never>>, userId: string) {
  const merged = mergeAdminIds([], userId);
  if (!merged.ok) throw new Error(merged.reason);
  const rows = await tx<{ value_json: unknown; updated_at: string }[]>`
    select value_json, updated_at::text as updated_at
    from system.infrastructure_meta
    where key = ${ADMIN_META_KEY}
    for update
  `;
  const existing = adminIdsFromJson(rows[0]?.value_json);
  const next = mergeAdminIds(existing, userId);
  if (!next.ok) throw new Error(next.reason);
  if (!next.added) return { added: false as const, count: next.ids.length };
  const actorId = userId;
  if (!rows[0]) {
    const inserted = await tx<{ value_json: unknown }[]>`
      insert into system.infrastructure_meta (key, value_json)
      values (${ADMIN_META_KEY}, ${tx.json({ ids: next.ids })})
      on conflict (key) do update
      set value_json = (
        select jsonb_build_object('ids', coalesce(jsonb_agg(distinct item), '[]'::jsonb))
        from (
          select jsonb_array_elements_text(coalesce(system.infrastructure_meta.value_json->'ids', '[]'::jsonb)) as item
          union
          select jsonb_array_elements_text(${tx.json({ ids: next.ids })}->'ids') as item
        ) merged
        where item ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      ),
      updated_at = now()
      returning value_json
    `;
    const ids = adminIdsFromJson(inserted[0]?.value_json);
    if (!ids.includes(userId) || !existing.every((id) => ids.includes(id))) throw new Error("concurrent_admin_list_update");
    await recordAdminAudit(tx, actorId, "grant", userId);
    return { added: true as const, count: ids.length };
  }
  const updated = await tx<{ key: string }[]>`
    update system.infrastructure_meta
    set value_json = ${tx.json({ ids: next.ids })}, updated_at = now()
    where key = ${ADMIN_META_KEY} and updated_at::text = ${rows[0].updated_at}
    returning key
  `;
  if (updated.length !== 1) throw new Error("concurrent_admin_list_update");
  await recordAdminAudit(tx, actorId, "grant", userId);
  return { added: true as const, count: next.ids.length };
}

export function dropAdminId(existing: readonly string[], removeId: string, keepId: string) {
  if (!UUID.test(removeId) || !UUID.test(keepId) || removeId === keepId) {
    return { ok: false as const, reason: "The user id must be a UUID." };
  }
  const kept = [...new Set(existing.filter((id) => UUID.test(id)))];
  if (!kept.includes(keepId)) return { ok: false as const, reason: "The verified administrator is not on the list." };
  const ids = kept.filter((id) => id !== removeId);
  if (!ids.includes(keepId) || ids.length === 0) return { ok: false as const, reason: "The last administrator cannot be removed." };
  return { ok: true as const, ids, removed: kept.includes(removeId) };
}

export function revokeDecision(input: {
  target: string;
  removeId: string;
  keepId: string;
  approve: boolean;
  hostsDiffer: boolean;
  removeUserPresence: "present" | "absent" | "unknown";
}) {
  if (input.target !== "test") return { ok: false as const, write: false as const, reason: "Production administrator changes stay disabled." };
  if (!input.hostsDiffer) return { ok: false as const, write: false as const, reason: "The database targets are not isolated." };
  if (!UUID.test(input.removeId) || !UUID.test(input.keepId) || input.removeId === input.keepId) {
    return { ok: false as const, write: false as const, reason: "The user id must be a UUID." };
  }
  if (!input.approve) return { ok: true as const, write: false as const, reason: "Dry-run. No administrator id was removed." };
  if (input.removeUserPresence !== "absent") {
    return { ok: false as const, write: false as const, reason: "The obsolete Supabase user was not confirmed absent." };
  }
  return { ok: true as const, write: true as const, reason: "TEST administrator removal is approved." };
}

export async function applyAdminRevoke(tx: TransactionSql<Record<string, never>>, removeId: string, keepId: string) {
  const rows = await tx<{ value_json: unknown; updated_at: string }[]>`
    select value_json, updated_at::text as updated_at
    from system.infrastructure_meta
    where key = ${ADMIN_META_KEY}
    for update
  `;
  const next = dropAdminId(adminIdsFromJson(rows[0]?.value_json), removeId, keepId);
  if (!next.ok) throw new Error(next.reason);
  if (!next.removed) return { removed: false as const, count: next.ids.length };
  if (!rows[0]) throw new Error("The administrator list is missing.");
  const updated = await tx<{ key: string }[]>`
    update system.infrastructure_meta
    set value_json = ${tx.json({ ids: next.ids })}, updated_at = now()
    where key = ${ADMIN_META_KEY} and updated_at::text = ${rows[0].updated_at}
    returning key
  `;
  if (updated.length !== 1) throw new Error("concurrent_admin_list_update");
  await recordAdminAudit(tx, keepId, "revoke", removeId);
  return { removed: true as const, count: next.ids.length };
}

async function recordAdminAudit(tx: TransactionSql<Record<string, never>>, actorId: string, action: "grant" | "revoke", target: string) {
  if (!UUID.test(actorId) || !UUID.test(target)) throw new Error("Administrator audit requires UUID actor and target.");
  if (/secret|password|token|api[_-]?key|postgres:\/\//i.test(`${action} ${target}`)) throw new Error("Administrator audit text was rejected.");
  await tx`insert into system.admin_audit (actor_id, action, target) values (${actorId}, ${action}, ${target})`;
}

export async function supabaseUserPresence(userId: string, env?: { NEXT_PUBLIC_SUPABASE_URL?: string; SUPABASE_SECRET_KEY?: string }) {
  const source = env ?? process.env;
  const url = source.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "");
  const secret = source.SUPABASE_SECRET_KEY;
  if (!url || !secret || !UUID.test(userId)) return "unknown" as const;
  const response = await fetch(`${url}/auth/v1/admin/users/${userId}`, {
    headers: { apikey: secret, Authorization: `Bearer ${secret}` },
  });
  if (response.status === 404) return "absent" as const;
  if (!response.ok) return "unknown" as const;
  try {
    const body = await response.json() as { id?: string };
    return body.id === userId ? "present" as const : "unknown" as const;
  } catch {
    return "unknown" as const;
  }
}

export async function verifySupabaseUser(userId: string, env?: { NEXT_PUBLIC_SUPABASE_URL?: string; SUPABASE_SECRET_KEY?: string }) {
  const source = env ?? process.env;
  const url = source.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "");
  const secret = source.SUPABASE_SECRET_KEY;
  if (!url || !secret || !UUID.test(userId)) return false;
  const response = await fetch(`${url}/auth/v1/admin/users/${userId}`, {
    headers: { apikey: secret, Authorization: `Bearer ${secret}` },
  });
  if (!response.ok) return false;
  try {
    const body = await response.json() as { id?: string };
    return body.id === userId;
  } catch {
    return false;
  }
}
