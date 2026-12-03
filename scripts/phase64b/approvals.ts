/**
 * Phase 6.4B approval contracts.
 * Do not reuse Phase 6.4A or 6.3 tokens.
 * Kickoff precision repair requires a dedicated token.
 * Coach appointment correction is NOT authorized.
 */
export const APPROVALS = {
  api: {
    env: "OWNER_PHASE64B_API_APPROVAL_TOKEN",
    token: "OWNER_PHASE64B_API_OK",
  },
  import: {
    env: "OWNER_PHASE64B_IMPORT_APPROVAL_TOKEN",
    token: "OWNER_PHASE64B_IMPORT_OK",
  },
} as const;

export const KICKOFF_REPAIR = {
  env: "OWNER_PHASE64B_KICKOFF_PRECISION_APPROVAL_TOKEN",
  token: "OWNER_PHASE64B_KICKOFF_PRECISION_OK",
} as const;

export type Phase64bApprovalKind = keyof typeof APPROVALS;

const FORBIDDEN_REUSE = [
  "OWNER_PHASE64A_API_OK",
  "OWNER_PHASE64A_IMPORT_OK",
  "OWNER_PHASE63C4C_API_OK",
  "OWNER_PHASE63C4C_IMPORT_OK",
  "OWNER_PHASE63C4B_API_OK",
  "OWNER_PHASE63C4B_IMPORT_OK",
  "OWNER_PHASE63C4A_API_OK",
  "OWNER_PHASE63C4A_IMPORT_OK",
] as const;

export function assertPhase64bApproval(kind: Phase64bApprovalKind) {
  const spec = APPROVALS[kind];
  const actual = process.env[spec.env]?.trim() ?? null;
  if (actual && (FORBIDDEN_REUSE as readonly string[]).includes(actual)) {
    throw new Error(
      JSON.stringify({
        ok: false,
        gate: `phase64b_${kind}_approval`,
        envVar: spec.env,
        expectedToken: spec.token,
        message: `Fail-closed: do not reuse Phase 6.4A or 6.3 tokens in ${spec.env}.`,
        receivedPresent: true,
      }),
    );
  }
  if (actual !== spec.token) {
    throw new Error(
      JSON.stringify({
        ok: false,
        gate: `phase64b_${kind}_approval`,
        envVar: spec.env,
        expectedToken: spec.token,
        message: `Fail-closed: set ${spec.env}=${spec.token}. Do not reuse Phase 6.4A tokens.`,
        receivedPresent: Boolean(actual),
        coachCorrectionAuthorized: false,
        kickoffRepairInferredFromImport: false,
      }),
    );
  }
  return { ok: true as const, kind, expected: spec.token, envVar: spec.env };
}

export function kickoffRepairAuthorized(): boolean {
  return process.env[KICKOFF_REPAIR.env]?.trim() === KICKOFF_REPAIR.token;
}

export function assertAllPhase64bApprovals(): Record<string, string> {
  if (process.env.OWNER_PHASE63C4C_COACH_APPOINTMENT_CORRECTION_TOKEN?.trim()) {
    throw new Error(
      JSON.stringify({
        ok: false,
        gate: "coach_appointment_correction_not_authorized",
        message: "Coach appointment correction is not authorized in Phase 6.4B.",
      }),
    );
  }
  const out: Record<string, string> = {};
  for (const kind of Object.keys(APPROVALS) as Phase64bApprovalKind[]) {
    out[kind] = assertPhase64bApproval(kind).expected;
  }
  if (process.env.OWNER_BACKUP_DUMP_APPROVAL !== "YES") {
    throw new Error(
      JSON.stringify({
        ok: false,
        gate: "backup_dump_approval",
        expected: "OWNER_BACKUP_DUMP_APPROVAL=YES",
      }),
    );
  }
  if (process.env.OWNER_BACKUP_UPLOAD_APPROVAL !== "YES") {
    throw new Error(
      JSON.stringify({
        ok: false,
        gate: "backup_upload_approval",
        expected: "OWNER_BACKUP_UPLOAD_APPROVAL=YES",
      }),
    );
  }
  out.backupDump = "YES";
  out.backupUpload = "YES";
  out.coachCorrection = "not_authorized";
  out.kickoffRepair = kickoffRepairAuthorized() ? KICKOFF_REPAIR.token : "deferred_no_token";
  return out;
}
