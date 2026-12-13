export function workerTick(input: { target: string | null; once: boolean; activationToken?: string | null }) {
  if (input.target === "production") {
    if (input.activationToken !== "OWNER_COLLECTION_WORKER_OK" || !input.once) {
      return { ok: false as const, executed: false, reason: "production_worker_not_activated" };
    }
    return { ok: true as const, executed: false, reason: "production_ready" };
  }
  if (!input.once) return { ok: true as const, executed: false, reason: "worker_idle" };
  if (input.target !== "isolated_test") return { ok: false as const, executed: false, reason: "explicit_target_required" };
  return { ok: true as const, executed: false, reason: "isolated_test_ready" };
}
