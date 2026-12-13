import { prepareMergeProposal } from "@/lib/ingestion/conflict-manager";

export function playerDuplicateCandidate(left: { name: string; dateOfBirth: string | null }, right: { name: string; dateOfBirth: string | null }) {
  if (!left.dateOfBirth || !right.dateOfBirth || left.dateOfBirth !== right.dateOfBirth) {
    return { suspected: false, confirmed: false, reason: "Name-only matching does not declare a duplicate player." };
  }
  if (left.name.trim().toLowerCase() !== right.name.trim().toLowerCase()) {
    return { suspected: false, confirmed: false, reason: "The dates of birth match and the names differ." };
  }
  return { suspected: true, confirmed: false, reason: "Same display name and date of birth. This is a suspected candidate, not a confirmed merge." };
}

export function clubNameCandidate(left: string, right: string) {
  const same = left.trim().toLowerCase() === right.trim().toLowerCase();
  return {
    suspected: same,
    confirmed: false,
    autoMerge: false,
    reason: same
      ? "The same club name in one country is a suspected candidate. Similar names, including PSV and PSV Eindhoven, are not merged."
      : "Different names are not treated as one club.",
  };
}

const ACTIONS = ["identity_merge", "provider_mapping", "record_correction", "dismissal", "verification", "media_association"] as const;

export function previewResolution(input: { action: string; survivingId?: string; sourceId?: string }) {
  if (!ACTIONS.includes(input.action as (typeof ACTIONS)[number])) return { ok: false as const, error: "That resolution is not supported." };
  const uuid = /^[0-9a-f-]{36}$/i;
  const merge = input.action === "identity_merge"
    && input.survivingId && input.sourceId
    && uuid.test(input.survivingId) && uuid.test(input.sourceId)
    && input.survivingId !== input.sourceId
    ? prepareMergeProposal({
      entityKind: "club",
      survivingCanonicalId: input.survivingId,
      sourceCanonicalId: input.sourceId,
      reason: "Administrator preview. Not applied.",
      merged: {},
      previous: {},
      changedFields: [],
    })
    : null;
  return {
    ok: true as const,
    action: input.action,
    production: "disabled" as const,
    reversibleWriter: input.action === "identity_merge" ? "prepareMergeProposal records a reversible proposal and does not write." : "No production writer is connected for this action.",
    merge,
    impact: "No production row, reference, or media object is changed.",
  };
}

export function productionQualityMutation() {
  return { ok: false as const, reason: "production_mutation_disabled" as const };
}

export function discoverQualityIssues(counts: { events: number; lineups: number; media: number; conflicts: number }) {
  const issues: string[] = [];
  if (counts.events === 0) issues.push("missing_events");
  if (counts.lineups === 0) issues.push("missing_lineups");
  if (counts.media === 0) issues.push("missing_media");
  if (counts.conflicts > 0) issues.push("identity_conflict");
  return issues.map((kind) => ({ kind, correction: safeQualityCorrection(kind) }));
}

export function safeQualityCorrection(kind: string) {
  if (kind === "missing_statistic_as_zero") return { automatic: true as const, action: "keep_unknown" as const };
  if (kind === "null_overwrite") return { automatic: true as const, action: "preserve_verified" as const };
  return { automatic: false as const, action: "defer" as const };
}

export function publicConflictValue(value: unknown) {
  const text = JSON.stringify(value ?? null);
  if (/postgres:\/\/|secret|authorization|api[_-]?key|bearer /i.test(text)) return "[redacted]";
  return text.length > 240 ? `${text.slice(0, 240)}…` : text;
}
