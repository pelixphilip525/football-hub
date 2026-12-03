/** Phase 6.4D.2C.1-R approvals. Earlier tokens are rejected. */

export const APPROVALS = {
  cleanup: {
    env: "OWNER_PHASE64D2C1R_CLEANUP_APPROVAL_TOKEN",
    token: "OWNER_PHASE64D2C1R_CLEANUP_OK",
  },
  restore: {
    env: "OWNER_PHASE64D2C1R_RESTORE_APPROVAL_TOKEN",
    token: "OWNER_PHASE64D2C1R_RESTORE_OK",
  },
  parser: {
    env: "OWNER_PHASE64D2C1R_PARSER_APPROVAL_TOKEN",
    token: "OWNER_PHASE64D2C1R_PARSER_OK",
  },
} as const;

const FORBIDDEN_REUSE = [
  "OWNER_PHASE64D2C1_RESTORE_OK",
  "OWNER_PHASE64D2C1_AUDIT_OK",
  "OWNER_PHASE64D2B_API_OK",
  "OWNER_PHASE64D2B_IMPORT_OK",
  "OWNER_PHASE64D2A_API_OK",
  "OWNER_PHASE64D2A_RESTORE_OK",
  "OWNER_PHASE64D1F_API_OK",
  "OWNER_PHASE64D1F_IMPORT_OK",
  "OWNER_PHASE64D1_API_OK",
  "OWNER_PHASE64D1_IMPORT_OK",
  "OWNER_PHASE64C_API_OK",
  "OWNER_PHASE64C_IMPORT_OK",
] as const;

export type Phase64d2c1rApprovalKind = keyof typeof APPROVALS;

export function assertPhase64d2c1rApproval(kind: Phase64d2c1rApprovalKind) {
  const spec = APPROVALS[kind];
  const actual = process.env[spec.env]?.trim() ?? null;
  if (actual && (FORBIDDEN_REUSE as readonly string[]).includes(actual)) {
    throw new Error(
      JSON.stringify({
        ok: false,
        gate: `phase64d2c1r_${kind}_approval`,
        message: `Fail-closed: do not reuse a previous phase token in ${spec.env}.`,
      }),
    );
  }
  if (actual !== spec.token) {
    throw new Error(
      JSON.stringify({
        ok: false,
        gate: `phase64d2c1r_${kind}_approval`,
        message: `Fail-closed: set ${spec.env}=${spec.token}.`,
        receivedPresent: Boolean(actual),
      }),
    );
  }
  return { ok: true as const, kind, expected: spec.token };
}

export function assertCleanupAndRestoreApprovals() {
  return {
    cleanup: assertPhase64d2c1rApproval("cleanup").expected,
    restore: assertPhase64d2c1rApproval("restore").expected,
    productionFootballWrites: "not_authorized",
    r2Deletion: "not_authorized",
    branchChanges: "not_authorized",
  };
}
