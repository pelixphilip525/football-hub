/**
 * Phase 6.4C approval contracts. Previous phase tokens are rejected.
 * Import approval does not authorize kickoff repair, result reconciliation,
 * round backfill, coach correction, or stadium conflict resolution.
 */
export const APPROVALS = {
  api: {
    env: "OWNER_PHASE64C_API_APPROVAL_TOKEN",
    token: "OWNER_PHASE64C_API_OK",
  },
  import: {
    env: "OWNER_PHASE64C_IMPORT_APPROVAL_TOKEN",
    token: "OWNER_PHASE64C_IMPORT_OK",
  },
} as const;

const FORBIDDEN_REUSE = [
  "OWNER_PHASE64B_API_OK",
  "OWNER_PHASE64B_IMPORT_OK",
  "OWNER_PHASE64A_API_OK",
  "OWNER_PHASE64A_IMPORT_OK",
  "OWNER_PHASE63C4C_API_OK",
  "OWNER_PHASE63C4C_IMPORT_OK",
] as const;

export type Phase64cApprovalKind = keyof typeof APPROVALS;

export function assertPhase64cApproval(kind: Phase64cApprovalKind) {
  const spec = APPROVALS[kind];
  const actual = process.env[spec.env]?.trim() ?? null;
  if (actual && (FORBIDDEN_REUSE as readonly string[]).includes(actual)) {
    throw new Error(
      JSON.stringify({
        ok: false,
        gate: `phase64c_${kind}_approval`,
        message: `Fail-closed: do not reuse a previous phase token in ${spec.env}.`,
      }),
    );
  }
  if (actual !== spec.token) {
    throw new Error(
      JSON.stringify({
        ok: false,
        gate: `phase64c_${kind}_approval`,
        message: `Fail-closed: set ${spec.env}=${spec.token}.`,
        receivedPresent: Boolean(actual),
      }),
    );
  }
  return { ok: true as const, kind, expected: spec.token };
}

export function assertAllPhase64cApprovals(): Record<string, string> {
  if (process.env.OWNER_PHASE63C4C_COACH_APPOINTMENT_CORRECTION_TOKEN?.trim()) {
    throw new Error(
      JSON.stringify({
        ok: false,
        gate: "coach_appointment_correction_not_authorized",
      }),
    );
  }
  const out: Record<string, string> = {};
  for (const kind of Object.keys(APPROVALS) as Phase64cApprovalKind[]) {
    out[kind] = assertPhase64cApproval(kind).expected;
  }
  if (process.env.OWNER_BACKUP_DUMP_APPROVAL !== "YES") {
    throw new Error(JSON.stringify({ ok: false, gate: "backup_dump_approval" }));
  }
  if (process.env.OWNER_BACKUP_UPLOAD_APPROVAL !== "YES") {
    throw new Error(JSON.stringify({ ok: false, gate: "backup_upload_approval" }));
  }
  out.backupDump = "YES";
  out.backupUpload = "YES";
  out.kickoffRepair = "not_authorized";
  out.resultReconciliation = "not_authorized";
  out.roundBackfill = "not_authorized";
  out.coachCorrection = "not_authorized";
  out.stadiumConflict = "not_authorized";
  return out;
}
