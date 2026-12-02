/**
 * Phase 6.4A approval contracts.
 * Do not reuse Phase 6.3 / 6.3C tokens.
 * Coach appointment correction is NOT authorized.
 */
export const APPROVALS = {
  api: {
    env: "OWNER_PHASE64A_API_APPROVAL_TOKEN",
    token: "OWNER_PHASE64A_API_OK",
  },
  import: {
    env: "OWNER_PHASE64A_IMPORT_APPROVAL_TOKEN",
    token: "OWNER_PHASE64A_IMPORT_OK",
  },
} as const;

export type Phase64aApprovalKind = keyof typeof APPROVALS;

const FORBIDDEN_REUSE = [
  "OWNER_PHASE63C4C_API_OK",
  "OWNER_PHASE63C4C_IMPORT_OK",
  "OWNER_PHASE63C4B_API_OK",
  "OWNER_PHASE63C4B_IMPORT_OK",
  "OWNER_PHASE63C4A_API_OK",
  "OWNER_PHASE63C4A_IMPORT_OK",
] as const;

export function assertPhase64aApproval(kind: Phase64aApprovalKind) {
  const spec = APPROVALS[kind];
  const actual = process.env[spec.env]?.trim() ?? null;
  if (actual && (FORBIDDEN_REUSE as readonly string[]).includes(actual)) {
    throw new Error(
      JSON.stringify({
        ok: false,
        gate: `phase64a_${kind}_approval`,
        envVar: spec.env,
        expectedToken: spec.token,
        message: `Fail-closed: do not reuse Phase 6.3 tokens in ${spec.env}.`,
        receivedPresent: true,
      }),
    );
  }
  if (actual !== spec.token) {
    throw new Error(
      JSON.stringify({
        ok: false,
        gate: `phase64a_${kind}_approval`,
        envVar: spec.env,
        expectedToken: spec.token,
        message: `Fail-closed: set ${spec.env}=${spec.token}. Do not reuse Phase 6.3 tokens.`,
        receivedPresent: Boolean(actual),
        coachCorrectionAuthorized: false,
      }),
    );
  }
  return { ok: true as const, kind, expected: spec.token, envVar: spec.env };
}

export function assertAllPhase64aApprovals(): Record<string, string> {
  if (process.env.OWNER_PHASE63C4C_COACH_APPOINTMENT_CORRECTION_TOKEN?.trim()) {
    throw new Error(
      JSON.stringify({
        ok: false,
        gate: "coach_appointment_correction_not_authorized",
        message:
          "Coach appointment correction is not authorized in Phase 6.4A.",
      }),
    );
  }
  const out: Record<string, string> = {};
  for (const kind of Object.keys(APPROVALS) as Phase64aApprovalKind[]) {
    out[kind] = assertPhase64aApproval(kind).expected;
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
  return out;
}
