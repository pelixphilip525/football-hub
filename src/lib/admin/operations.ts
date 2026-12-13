const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function pageWindow(page: number) {
  const safe = Number.isInteger(page) && page >= 1 && page <= 200 ? page : 1;
  return { page: safe, limit: 24, offset: (safe - 1) * 24 };
}

export function redactOperationalText(value: string) {
  return value
    .replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]")
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\S*/g, "[redacted]")
    .replace(/https?:\/\/\S*(?:X-Amz-|signature=|token=|access_key=)[^)\s]*/gi, "[redacted]")
    .replace(/((?:secret|password|authorization|token|api[_-]?key)\s*[:=]\s*)\S+/gi, "$1[redacted]");
}

export function planAdminChange(input: { action: "grant" | "revoke"; targetId: string; currentIds: readonly string[]; actorIsAdmin: boolean }) {
  if (!input.actorIsAdmin) return { ok: false as const, reason: "An administrator check is required." };
  if (!UUID.test(input.targetId)) return { ok: false as const, reason: "The user id must be a UUID." };
  const current = [...new Set(input.currentIds.filter((id) => UUID.test(id)))];
  if (input.action === "grant") {
    const nextIds = current.includes(input.targetId) ? current : [...current, input.targetId];
    return { ok: true as const, nextIds, applied: false as const, reason: current.includes(input.targetId) ? "That id is already listed." : "Production grants stay disabled." };
  }
  if (input.action !== "revoke") return { ok: false as const, reason: "That action is not supported." };
  if (!current.includes(input.targetId)) return { ok: true as const, nextIds: current, applied: false as const, reason: "That id is not an administrator." };
  if (current.length <= 1) return { ok: false as const, reason: "The last administrator cannot be removed." };
  return { ok: true as const, nextIds: current.filter((id) => id !== input.targetId), applied: false as const, reason: "Production revokes stay disabled." };
}

export { bootstrapDecision } from "@/lib/admin/bootstrap";

export function recoveryPlan(input: { checksumVerified: boolean; restoreVerified: boolean }) {
  return {
    ready: false as const,
    createDatabase: false as const,
    checksumVerified: input.checksumVerified,
    restoreVerified: input.restoreVerified,
    steps: [
      "Compare the stored checksum with the object before any restore.",
      "Do not create a restore database while the recorded capacity reserve cannot hold another full copy.",
      "Treat a checksum match as download verification, not as a restore.",
      "Remember that image bytes stay in R2 and are not inside the PostgreSQL dump.",
    ],
  };
}

export function evidenceFreshness(recordedAt: string | null, now = Date.now()) {
  if (!recordedAt) return "unavailable" as const;
  const time = Date.parse(recordedAt);
  if (!Number.isFinite(time)) return "unavailable" as const;
  return now - time > 86_400_000 ? "stale" as const : "recorded" as const;
}

export const MISSING_AUDIT = [
  "Future administrator grants and revokes write system.admin_audit in the same transaction. The earlier production grant has no backfilled history row.",
  "Provider cooldown and last-success columns are available. Provider HTTP requests stay in daily usage and rate windows. A per-request journal is not stored.",
  "Media resume state uses ingestion.sync_checkpoints. Collection stays disabled.",
] as const;

export function productionOperationsMutation() {
  return { ok: false as const, reason: "production_mutation_disabled" as const };
}
