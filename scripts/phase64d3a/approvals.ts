/** Phase 6.4D.3A approvals. Earlier phase tokens are rejected. */

export const APPROVALS = {
  api: {
    env: "OWNER_PHASE64D3A_API_APPROVAL_TOKEN",
    token: "OWNER_PHASE64D3A_API_OK",
  },
  restore: {
    env: "OWNER_PHASE64D3A_RESTORE_APPROVAL_TOKEN",
    token: "OWNER_PHASE64D3A_RESTORE_OK",
  },
} as const;

const FORBIDDEN_REUSE = [
  "OWNER_PHASE64D2C2_API_OK",
  "OWNER_PHASE64D2C2_IMPORT_OK",
  "OWNER_PHASE64D2C1R_CLEANUP_OK",
  "OWNER_PHASE64D2C1R_RESTORE_OK",
  "OWNER_PHASE64D2C1R_PARSER_OK",
  "OWNER_PHASE64D2C1_RESTORE_OK",
  "OWNER_PHASE64D2C1_AUDIT_OK",
  "OWNER_PHASE64D2B_API_OK",
  "OWNER_PHASE64D2B_IMPORT_OK",
  "OWNER_PHASE64D2A_API_OK",
  "OWNER_PHASE64D2A_RESTORE_OK",
] as const;

export type Phase64d3aApprovalKind = keyof typeof APPROVALS;

export function assertPhase64d3aApproval(kind: Phase64d3aApprovalKind) {
  const spec = APPROVALS[kind];
  const actual = process.env[spec.env]?.trim() ?? null;
  if (actual && (FORBIDDEN_REUSE as readonly string[]).includes(actual)) {
    throw new Error(`Fail-closed: do not reuse a previous phase token in ${spec.env}.`);
  }
  if (actual !== spec.token) {
    throw new Error(`Fail-closed: set ${spec.env}=${spec.token}.`);
  }
  return { ok: true as const, kind, expected: spec.token };
}

export function assertPhase64d3aNotAuthorized() {
  return {
    cleanup: "not_authorized" as const,
    databaseDeletion: "not_authorized" as const,
    productionFootballImport: "not_authorized" as const,
    schemaMigration: "not_authorized" as const,
    unrelatedCorrection: "not_authorized" as const,
  };
}
