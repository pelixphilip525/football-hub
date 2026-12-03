/** Exact cleanup targets. Names are compared with equality. No prefixes and no wildcards. */

export const RESTORE_HOST_MARK = "tiny-waterfall";
export const FORBIDDEN_HOST_MARKS = ["dark-tooth", "blue-frog", "holy-rice"] as const;

export const CLEANUP_ALLOWLIST = [
  {
    name: "football_hub_phase64a_historical_restore",
    objectKey: "postgres/2026-12-02/phase64a-historical.dump",
    sha256: "e5e98d70a0827cc3a32bb91acd6d9e92266cb035e301a432df1619cddfc74641",
    evidence: "docs/ops/phase64a-backup-evidence.json",
  },
  {
    name: "football_hub_phase64c_restore",
    objectKey: "postgres/2026-12-02/phase64b-secondary-history.dump",
    sha256: "38144d7a082be6c67361282b219b45c23a52f217e042ccbd97e6058871c5b845",
    evidence: "docs/ops/phase64b-backup-evidence.json",
  },
  {
    name: "football_hub_phase64c_history_restore",
    objectKey: "postgres/2026-12-03/phase64c-brazil-saudi-history.dump",
    sha256: "0d66f0ba85318aa21b0c3dfb391fa078551a90cf01bd6479ba8f89f37812622a",
    evidence: "docs/ops/phase64c-backup-evidence.json",
  },
  {
    name: "football_hub_phase64d1_uefa_restore",
    objectKey: "postgres/2026-12-03/phase64d1-uefa-history.dump",
    sha256: "b5dfaacfee2c2be752f63ed8bae075cbab5350befdc69effee8595f51e6d917b",
    evidence: "docs/ops/phase64d1-backup-evidence.json",
  },
] as const;

export const PROTECTED_DATABASES = [
  "neondb",
  "postgres",
  "template0",
  "template1",
  "football_hub_phase64d1f_finalized_restore",
  "football_hub_phase64b_secondary_restore",
] as const;

export function cleanupTargetDecision(input: { name: string; hostFingerprint: string }) {
  const host = input.hostFingerprint;
  if (FORBIDDEN_HOST_MARKS.some((mark) => host.includes(mark)) || !host.includes(RESTORE_HOST_MARK)) {
    return { ok: false as const, reason: "wrong_endpoint" };
  }
  if ((PROTECTED_DATABASES as readonly string[]).includes(input.name)) {
    return { ok: false as const, reason: "protected_database" };
  }
  const allowed = CLEANUP_ALLOWLIST.find((row) => row.name === input.name);
  if (!allowed) return { ok: false as const, reason: "outside_allowlist" };
  return { ok: true as const, target: allowed };
}

/** Existing names that may be deleted, in allowlist order. Absent names are not replaced. */
export function deletionPlan(existingNames: readonly string[]) {
  const existing = new Set(existingNames);
  return CLEANUP_ALLOWLIST.filter((row) => existing.has(row.name)).map((row) => row.name);
}
