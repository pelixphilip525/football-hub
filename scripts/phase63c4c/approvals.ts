/**
 * Phase 6.3C.4C approval contracts.
 * Do not reuse Phase 6.3C.4B tokens.
 * Coach appointment correction is NOT authorized.
 * Production historical match imports are NOT authorized.
 */
export const APPROVALS = {
  api: {
    env: "OWNER_PHASE63C4C_API_APPROVAL_TOKEN",
    token: "OWNER_PHASE63C4C_API_OK",
  },
  import: {
    env: "OWNER_PHASE63C4C_IMPORT_APPROVAL_TOKEN",
    token: "OWNER_PHASE63C4C_IMPORT_OK",
  },
} as const;

export type Phase63c4cApprovalKind = keyof typeof APPROVALS;

export function assertPhase63c4cApproval(kind: Phase63c4cApprovalKind) {
  const spec = APPROVALS[kind];
  const actual = process.env[spec.env]?.trim() ?? null;
  if (actual !== spec.token) {
    throw new Error(
      JSON.stringify({
        ok: false,
        gate: `phase63c4c_${kind}_approval`,
        envVar: spec.env,
        expectedToken: spec.token,
        message: `Fail-closed: set ${spec.env}=${spec.token}. Do not reuse Phase 6.3C.4B tokens.`,
        receivedPresent: Boolean(actual),
        coachCorrectionAuthorized: false,
        productionHistoricalMatchesAuthorized: false,
      }),
    );
  }
  return { ok: true as const, kind, expected: spec.token, envVar: spec.env };
}

export function assertAllPhase63c4cApprovals(): Record<string, string> {
  if (process.env.OWNER_PHASE63C4C_COACH_APPOINTMENT_CORRECTION_TOKEN?.trim()) {
    throw new Error(
      JSON.stringify({
        ok: false,
        gate: "coach_appointment_correction_not_authorized",
        message:
          "OWNER_PHASE63C4C_COACH_APPOINTMENT_CORRECTION_TOKEN must not be activated in Phase 6.3C.4C.",
      }),
    );
  }
  if (process.env.OWNER_PHASE64_HISTORICAL_IMPORT_APPROVAL_TOKEN?.trim()) {
    throw new Error(
      JSON.stringify({
        ok: false,
        gate: "historical_import_not_authorized",
        message:
          "Production historical match imports are not authorized in Phase 6.3C.4C.",
      }),
    );
  }
  const out: Record<string, string> = {};
  for (const kind of Object.keys(APPROVALS) as Phase63c4cApprovalKind[]) {
    out[kind] = assertPhase63c4cApproval(kind).expected;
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
  out.productionHistoricalMatches = "not_authorized";
  return out;
}
